/* P0 写盘性能基准：同一数据集对比「旧方案 JSON 整文件写」与「新方案 SQLite WAL 增量事务」
   用法：node test/p0-bench.js   （只在临时目录写数据，不动正式库） */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store, COLLECTIONS } = require('../store');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cospace-bench-'));
const state = {}; for (const c of COLLECTIONS) state[c] = [];
global.__cospaceState = state;
const store = new Store(dir).open();
const counts = [114, 2000, 10000, 50000, 100000];
const src = { chat_id:'ch1', user_id:'u1', msg_type:'text', ts:1, created_at:'2026-01-01 00:00', images:[], attachments:[], read_by:[] };
function gen(n) { const a=[]; for(let i=0;i<n;i++) a.push({...src, msg_id:'mg'+i, content:'压测消息内容 '+i}); return a; }
const tmp = path.join(dir, 'old.json');
console.log('\n消息量        库大小      旧方案(JSON整文件)  新方案(SQLite增量)   加速比');
console.log('─────────────────────────────────────────────────────────────────────');
for (const n of counts) {
  state.messages = gen(n);
  store.rebuildSnapshots(state);
  const flushAll = store.flush();
  // 新方案：发一条消息
  state.messages.push({ ...src, msg_id:'mg-new', content:'new message', ts:Date.now() });
  store.mark('messages', 'mg-new');
  let t = performance.now(); store.flush(); const neo = performance.now() - t;
  // 旧方案：整库 stringify + 同步写盘
  t = performance.now(); const json = JSON.stringify(state, null, 2); fs.writeFileSync(tmp, json); const old = performance.now() - t;
  console.log(String(n).padEnd(12) + (Buffer.byteLength(json)/1048576).toFixed(1).padEnd(9)+'MB' + old.toFixed(1).padStart(12)+'ms' + neo.toFixed(2).padStart(18)+'ms' + ('×'+(old/neo).toFixed(0)).padStart(10));
  store.db.exec('DELETE FROM messages');
  state.messages = []; store.rebuildSnapshots(state); store.flush();
}
store.close(); fs.rmSync(dir, { recursive:true, force:true });
console.log('\n说明：新方案只写变化的 1 行（WAL 事务），且 stringify 逐条比对；旧方案每次重写整个 db.json。\n');
