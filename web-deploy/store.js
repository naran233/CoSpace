/* CoSpace P0 存储层：Node 内置 node:sqlite（零第三方依赖）
   设计要点：
   1. WAL 模式 + synchronous=NORMAL + 事务写入，读不阻塞写，断电不破坏整库；
   2. 每个集合一张表 (id TEXT PRIMARY KEY, data TEXT)，按记录增量 upsert/delete；
   3. 变更检测用「对象引用 + JSON 内容」双层快照：未变化的对象连 stringify 都不做，
      因此消息量增长到万级时，发一条消息仍只写一行，而不是重写整库；
   4. 保留 db.json 作为一次性迁移来源，迁移后以 SQLite 为准。 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const COLLECTIONS = [
  'users', 'sessions', 'teams', 'projects', 'tasks', 'kbs', 'folders', 'documents',
  'circles', 'posts', 'likes', 'comments', 'notifications', 'chats', 'messages',
  'logs', 'signals', 'rtcRooms'
];
const ID_FIELD = {
  users: 'user_id', sessions: 'token', teams: 'team_id', projects: 'project_id',
  tasks: 'task_id', kbs: 'kb_id', folders: 'folder_id', documents: 'doc_id',
  circles: 'circle_id', posts: 'post_id', comments: 'comment_id',
  notifications: 'notify_id', chats: 'chat_id', messages: 'msg_id',
  logs: 'log_id', signals: 'id', rtcRooms: 'room_id'
};
function recordId(collection, item) {
  if (collection === 'likes') return `${item.post_id || ''}|${item.user_id || ''}`;
  const field = ID_FIELD[collection];
  if (field && item && item[field] !== undefined && item[field] !== null && item[field] !== '') return String(item[field]);
  // 兜底：无主键集合按 JSON 内容做稳定键（极少触发）
  return 'k:' + JSON.stringify(item);
}

class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dbPath = path.join(dataDir, 'cospace.db');
    this.jsonPath = path.join(dataDir, 'db.json');
    this.db = null;
    this.snapshots = new Map();
    this.stmts = {};
    this.dirty = new Map();     // collection -> Set<id>：高频集合的显式脏标记
    this.removed = new Map();
    this.lastFlush = { at: 0, upserts: 0, deletes: 0, scanned: 0, ms: 0 };
  }

  open() {
    if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode=WAL');
    this.db.exec('PRAGMA synchronous=NORMAL');
    this.db.exec('PRAGMA busy_timeout=5000');
    for (const c of COLLECTIONS) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS "${c}" (id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
      this.stmts[c] = {
        up: this.db.prepare(`INSERT INTO "${c}" (id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`),
        del: this.db.prepare(`DELETE FROM "${c}" WHERE id=?`)
      };
    }
    return this;
  }

  /* 从 SQLite 读取全部集合到内存（业务层仍以 state 数组方式访问） */
  load() {
    const state = {};
    for (const c of COLLECTIONS) {
      const rows = this.db.prepare(`SELECT data FROM "${c}"`).all();
      state[c] = rows.map(r => JSON.parse(r.data));
    }
    // 记录快照，首次 flush 不会重复写盘
    for (const c of COLLECTIONS) {
      const m = new Map();
      for (const item of state[c]) {
        const id = recordId(c, item);
        m.set(id, { ref: item, json: JSON.stringify(item) });
      }
      this.snapshots.set(c, m);
    }
    return state;
  }

  /* 建立/重建快照（迁移后调用，避免首次 flush 全表重写） */
  rebuildSnapshots(state) {
    for (const c of COLLECTIONS) {
      const m = new Map();
      for (const item of (Array.isArray(state[c]) ? state[c] : [])) {
        m.set(recordId(c, item), { ref: item, json: JSON.stringify(item) });
      }
      this.snapshots.set(c, m);
    }
  }

  /* 判定是否需要迁移：SQLite 无数据且存在旧 db.json */
  needsMigration() {
    const n = this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    return n === 0 && fs.existsSync(this.jsonPath);
  }

  migrateFromJson() {
    const old = JSON.parse(fs.readFileSync(this.jsonPath, 'utf8'));
    const state = {};
    for (const c of COLLECTIONS) state[c] = Array.isArray(old[c]) ? old[c] : [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const c of COLLECTIONS) {
        this.db.exec(`DELETE FROM "${c}"`);
        for (const item of state[c]) this.stmts[c].up.run(recordId(c, item), JSON.stringify(item));
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    this.rebuildSnapshots(state);
    // 备份旧文件，避免被误认为仍生效
    try { fs.copyFileSync(this.jsonPath, this.jsonPath + '.migrated'); } catch (_) {}
    return state;
  }

  /* 高频集合显式打标：server.js 在消息增删/属性修改处调用，避免每轮全库扫描 */
  mark(collection, id) {
    if (!id) return;
    if (!this.dirty.has(collection)) this.dirty.set(collection, new Set());
    this.dirty.get(collection).add(String(id));
  }
  markRemoved(collection, id) {
    if (!id) return;
    if (!this.removed.has(collection)) this.removed.set(collection, new Set());
    this.removed.get(collection).add(String(id));
  }

  /* 按记录增量写：
     - messages 有显式标记时只写这些 id（O(变化量)）；
     - 其他集合/未打标时用「JSON 内容比对」兜底，保证不漏写。 */
  flush() {
    const t0 = performance.now();
    let upserts = 0, deletes = 0, scanned = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const c of COLLECTIONS) {
        const arr = Array.isArray(global.__cospaceState && global.__cospaceState[c]) ? global.__cospaceState[c] : null;
        if (!arr) continue;
        const cur = new Map();
        for (const item of arr) cur.set(recordId(c, item), item);
        const prev = this.snapshots.get(c) || new Map();
        const s = this.stmts[c];
        const dirty = this.dirty.get(c);
        const removed = this.removed.get(c);
        if (c === 'messages' && dirty && dirty.size) {
          for (const id of dirty) {
            const item = cur.get(id);
            if (!item) continue;
            const json = JSON.stringify(item);
            const old = prev.get(id);
            if (old && old.json === json) continue;
            s.up.run(id, json); prev.set(id, { ref:item, json }); upserts++;
          }
          if (removed) for (const id of removed) { s.del.run(id); prev.delete(id); deletes++; }
          scanned = dirty.size;
        } else {
          for (const [id, item] of cur) {
            const json = JSON.stringify(item);
            scanned++;
            const old = prev.get(id);
            if (old && old.json === json) { old.ref = item; continue; }
            s.up.run(id, json);
            prev.set(id, { ref: item, json });
            upserts++;
          }
          for (const [id] of prev) {
            if (!cur.has(id)) { s.del.run(id); prev.delete(id); deletes++; }
          }
        }
        this.snapshots.set(c, prev);
      }
      this.dirty.clear(); this.removed.clear();
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (_) {}
      throw e;
    }
    this.lastFlush = { at: Date.now(), upserts, deletes, scanned, ms: Math.round((performance.now() - t0) * 100) / 100 };
    return this.lastFlush;
  }

  stats() {
    const out = {};
    for (const c of COLLECTIONS) out[c] = this.db.prepare(`SELECT COUNT(*) AS n FROM "${c}"`).get().n;
    return out;
  }

  close() { if (this.db) { try { this.db.close(); } catch (_) {} this.db = null; } }
}

module.exports = { Store, COLLECTIONS, recordId };
