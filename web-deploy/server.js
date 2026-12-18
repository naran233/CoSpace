/* CoSpace 增强版统一后端：零依赖，数据落盘 data/db.json
   保留原有 API，新增：搜索、收藏/标签/回收站/分享、子任务、话题/@/图片、操作日志、多项目、导出、统计、加盐密码、Token 过期 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Store } = require('./store');
const { Realtime } = require('./realtime');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.COSPACE_DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000; // 7 天过期

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* P0 安全：scrypt 加盐哈希（旧 sha256 账号在登录时自动升级） */
function hashPassword(pwd, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + s + '$' + crypto.scryptSync(String(pwd || ''), s, 64).toString('hex');
}
function verifyPassword(u, pwd) {
  const h = String(u.password_hash || '');
  if (h.startsWith('scrypt$')) {
    const parts = h.split('$');
    if (parts.length !== 3) return false;
    try {
      const calc = crypto.scryptSync(String(pwd || ''), parts[1], 64).toString('hex');
      const a = Buffer.from(parts[2], 'hex'), b = Buffer.from(calc, 'hex');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (_) { return false; }
  }
  const legacy = crypto.createHash('sha256').update((u.salt||'') + 'cospace$' + (pwd||'')).digest('hex');
  if (legacy === h) { u.password_hash = hashPassword(pwd, u.salt); return true; } // 自动升级，调用方 persist
  return false;
}
function tokenHash(t) { return crypto.createHash('sha256').update(String(t||'')).digest('hex'); }
/* P0：内存令牌桶限流（重启清零；Nginx 侧另有限流兜底） */
const rateBuckets = new Map();
function rateHit(key, max, windowMs) {
  const now = Date.now();
  let b = rateBuckets.get(key);
  if (!b || now >= b.reset) { b = { count:0, reset:now + windowMs }; rateBuckets.set(key, b); }
  b.count++;
  return b.count <= max;
}
function cleanRateBuckets() { const now = Date.now(); for (const [k,v] of rateBuckets) if (now >= v.reset) rateBuckets.delete(k); }
setInterval(cleanRateBuckets, 60000).unref();
/* P0：CORS 白名单——同源 / localhost / COSPACE_CORS_ORIGIN 配置；小程序无 Origin 不受限 */
function allowedOrigin(req) {
  const origin = req.headers.origin || '';
  if (!origin) return '*';
  let host = ''; try { host = new URL(origin).host; } catch (_) {}
  const same = host && host === req.headers.host;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const list = String(process.env.COSPACE_CORS_ORIGIN||'').split(',').map(x=>x.trim()).filter(Boolean);
  return (same || local || list.includes(origin)) ? origin : 'null';
}
/* P0：上传 magic bytes 校验，防止伪装扩展名 */
const MAGIC = {
  png: b => b.length>8 && b[0]===0x89 && b[1]===0x50 && b[2]===0x4e && b[3]===0x47,
  jpg: b => b.length>3 && b[0]===0xff && b[1]===0xd8 && b[2]===0xff,
  gif: b => b.length>6 && b.toString('ascii',0,3)==='GIF',
  webp: b => b.length>12 && b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP',
  pdf: b => b.length>4 && b.toString('ascii',0,4)==='%PDF',
  zip: b => b.length>4 && b[0]===0x50 && b[1]===0x4b,
  doc: b => b.length>4 && b[0]===0xd0 && b[1]===0xcf,
  mp3: b => b.length>3 && (b.toString('ascii',0,3)==='ID3' || (b[0]===0xff && (b[1]&0xe0)===0xe0)),
  mp4: b => b.length>12 && b.toString('ascii',4,8)==='ftyp'
};
const UPLOAD_EXT = {
  image: ['png','jpg','jpeg','gif','webp'],
  file: ['png','jpg','jpeg','gif','webp','pdf','doc','docx','xls','xlsx','ppt','pptx','txt','md','csv','zip','mp3','mp4','webm','ogg','wav','m4a']
};
function magicOk(buf, ext) {
  const key = ext === 'jpeg' ? 'jpg' : ext;
  const check = MAGIC[key];
  if (!check) return true; // 文本类（txt/md/csv）与未知安全类型不校验
  return check(buf);
}
function uid(p) { return p + crypto.randomBytes(5).toString('hex'); }
function now() {
  const d = new Date(), p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function today() { return now().slice(0, 10); }

function seed() {
  return {
    users: [
      { user_id:'u1', name:'成员A', account:'memberA', password_hash:hashPassword('123456',''), salt:'', role:'super', title:'系统管理员', status:'在职', color:'#3b6ef5', bio:'超级管理员 · 负责团队与系统管理', preferences:{}, created_at:now() },
      { user_id:'u2', name:'成员B', account:'memberB', password_hash:hashPassword('123456',''), salt:'', role:'user', title:'前端与文档', status:'在职', color:'#1aa874', bio:'成员 · 负责文档整理与前端实现', preferences:{}, created_at:now() }
    ],
    sessions: [],
    teams: [
      { team_id:'t1', name:'CoSpace 团队', desc:'默认团队', owner_id:'u1', admins:[], members:['u1','u2'], created_at:now() }
    ],
    projects: [
      { project_id:'p1', team_id:'t1', name:'CoSpace 研发项目', status:'进行中', creator_id:'u1', members:['u1','u2'], created_at:now() },
      { project_id:'p2', team_id:'t1', name:'需求评审准备', status:'规划中', creator_id:'u1', members:['u1'], created_at:now() }
    ],
    tasks: [
      { task_id:'t1', title:'编写竞品分析报告', status:'已完成', priority:'高', deadline:'2026-12-10', owner_id:'u1', project_id:'p1', doc_ref:'d1', subtasks:[], created_at:'2026-12-08 09:00', done_at:'2026-12-10 16:00' },
      { task_id:'t2', title:'绘制系统分析 UML 图', status:'进行中', priority:'高', deadline:'2026-12-18', owner_id:'u2', project_id:'p1', doc_ref:'d2', subtasks:[{id:'st1',title:'用例图',done:true},{id:'st2',title:'时序图',done:false}], created_at:'2026-12-11 09:00' },
      { task_id:'t3', title:'完成数据库设计', status:'待领取', priority:'中', deadline:'2026-12-20', owner_id:'', project_id:'p1', doc_ref:'d3', subtasks:[], created_at:'2026-12-12 09:00' },
      { task_id:'t4', title:'实现 Web 应用原型', status:'进行中', priority:'高', deadline:'2026-12-25', owner_id:'u2', project_id:'p1', doc_ref:'', subtasks:[], created_at:'2026-12-13 09:00' },
      { task_id:'t5', title:'实现微信小程序原型', status:'待领取', priority:'中', deadline:'2026-12-28', owner_id:'', project_id:'p1', doc_ref:'', subtasks:[], created_at:'2026-12-13 10:00' }
    ],
    kbs: [ { kb_id:'kb1', team_id:'t1', name:'项目文档库', owner_id:'u1' }, { kb_id:'kb2', team_id:'t1', name:'技术知识库', owner_id:'u2' } ],
    folders: [
      { folder_id:'f1', kb_id:'kb1', name:'01 需求与调研', parent_id:'', created_at:now() },
      { folder_id:'f2', kb_id:'kb1', name:'竞品调研', parent_id:'f1', created_at:now() },
      { folder_id:'f3', kb_id:'kb1', name:'02 分析与设计', parent_id:'', created_at:now() },
      { folder_id:'f4', kb_id:'kb2', name:'技术方案', parent_id:'', created_at:now() }
    ],
    documents: [
      { doc_id:'d1', title:'竞品分析报告', kb_id:'kb1', folder_id:'f2', creator_id:'u1', content:'# 竞品分析报告\n\n## 一、分析目的\n对 Notion、语雀等六款竞品进行实际运行与功能拆解。\n\n- 竞品普遍只覆盖单一能力\n- 三合一协作平台存在市场空档', tags:['竞品','分析'], favorite:true, deleted:false, version:3, updated_at:now() },
      { doc_id:'d2', title:'系统分析报告', kb_id:'kb1', folder_id:'f3', creator_id:'u2', content:'# 系统分析报告\n\n三视角：\n1. 外部视角——用例图\n2. 内部视角——时序图\n3. 过程视角——流程图/活动图\n\n**铁律：不能有计算机概念。**', tags:['UML','分析'], favorite:false, deleted:false, version:2, updated_at:now() },
      { doc_id:'d3', title:'系统设计报告', kb_id:'kb1', folder_id:'f3', creator_id:'u1', content:'# 系统设计报告\n\n架构选型：分层架构。\n数据库：9 张表，满足第三范式。', tags:['设计'], favorite:false, deleted:false, version:1, updated_at:now() },
      { doc_id:'d4', title:'UML 建模笔记', kb_id:'kb2', folder_id:'f4', creator_id:'u2', content:'# UML 建模笔记\n\n- 用例图分角色\n- 时序图要有信息回路\n- 类图用继承实现复用', tags:['笔记'], favorite:false, deleted:false, version:1, updated_at:now() }
    ],
    circles: [
      { circle_id:'c1', team_id:'t1', name:'项目讨论圈', owner_id:'u1', members:['u1','u2'], topics:['general','需求','设计'] },
      { circle_id:'c2', team_id:'t1', name:'技术交流圈', owner_id:'u2', members:['u1','u2'], topics:['general','技术'] }
    ],
    posts: [
      { post_id:'ps1', content:'竞品分析报告完成啦！六款产品全部实际运行过，功能集细化到按钮级别。@成员B 有空看看～', time:'2026-12-12 10:30', circle_id:'c1', user_id:'u1', topic:'需求', images:[], mentions:['u2'], created_at:'2026-12-12 10:30' },
      { post_id:'ps2', content:'分享一个小技巧：时序图一定要检查信息回路是否封闭，每条消息链都要有去有回。', time:'2026-12-13 15:20', circle_id:'c2', user_id:'u2', topic:'技术', images:[], mentions:[], created_at:'2026-12-13 15:20' },
      { post_id:'ps3', content:'系统设计阶段的分层架构图已经画好，前端/中台/后端分包清晰，方便两人分工。', time:'2026-12-14 09:10', circle_id:'c1', user_id:'u1', topic:'设计', images:[], mentions:[], created_at:'2026-12-14 09:10' }
    ],
    likes: [ { post_id:'ps1', user_id:'u2' }, { post_id:'ps2', user_id:'u1' } ],
    comments: [ { comment_id:'cm1', post_id:'ps1', user_id:'u2', content:'很详细，学习了！', parent_id:'', created_at:'2026-12-12 11:00' } ],
    notifications: [
      { notify_id:'n1', content:'成员B 领取了任务「绘制系统分析 UML 图」', time:'2026-12-13 14:00', ts:1765605600000, kind:'task', user_id:'u1', is_read:0 },
      { notify_id:'n2', content:'成员A 在「项目讨论圈」发布了新动态', time:'2026-12-14 09:10', ts:1765674600000, kind:'community', user_id:'u2', is_read:0 }
    ],
    chats: [
      { chat_id:'ch1', team_id:'t1', chat_type:'group', name:'CoSpace 项目组', owner_id:'u1', admins:[], members:['u1','u2'], created_at:'2026-12-10 09:00', ts:1765328400000 }
    ],
    messages: [
      { msg_id:'mg1', chat_id:'ch1', user_id:'u1', msg_type:'text', content:'竞品分析报告已经放进「01 需求与调研 / 竞品调研」文件夹了，你有空看一下。', images:[], ts:1765609200000, created_at:'2026-12-13 15:00', read_by:['u1'] },
      { msg_id:'mg2', chat_id:'ch1', user_id:'u2', msg_type:'text', content:'收到，我今晚把时序图补上。', images:[], ts:1765609800000, created_at:'2026-12-13 15:10', read_by:['u2'] },
      { msg_id:'mg3', chat_id:'ch1', user_id:'u1', msg_type:'text', content:'好，子任务已经拆在任务详情里了，勾掉就行。', images:[], ts:1765610400000, created_at:'2026-12-13 15:20', read_by:['u1'] }
    ],
    logs: [
      { log_id:'lg1', user_id:'u1', action:'创建项目', detail:'CoSpace 研发项目', time:now() }
    ]
  };
}

/* ===== P0 存储层：SQLite(WAL) 增量事务写，db.json 仅在首次运行时迁移 ===== */
const store = new Store(DATA_DIR).open();
let state;
if (store.needsMigration()) {
  console.log('[store] 检测到旧 db.json，正在迁移到 SQLite（WAL）…');
  state = store.migrateFromJson();
  console.log('[store] 迁移完成，旧文件已备份为 db.json.migrated');
} else {
  state = store.load();
}
if (!state.users || !state.users.length) { state = seed(); }
global.__cospaceState = state;
const realtime = new Realtime();

/* 数据迁移：给旧记录补新增字段，不丢数据 */
function migrate() {
  const def = {
    users: u => ({ salt:u.salt||'', bio:u.bio||'', title:u.title||'', status:u.status||'在职', preferences:u.preferences||{}, created_at:u.created_at||now() }),
    projects: p => ({ status:p.status||'进行中', members:p.members||[], created_at:p.created_at||now() }),
    tasks: t => ({ subtasks:t.subtasks||[], project_id:t.project_id||'p1', category:t.category||classifyTask(t.title), created_at:t.created_at||now() }),
    documents: d => ({ tags:d.tags||[], favorite:!!d.favorite, deleted:!!d.deleted, content:d.content||'', folder_id:d.folder_id||'', creator_id:d.creator_id||'u1' }),
    folders: f => ({ parent_id:f.parent_id||'', kb_id:f.kb_id||'kb1', created_at:f.created_at||now() }),
    circles: c => ({ members:c.members||['u1','u2'], topics:c.topics||['general','需求','设计','技术'] }),
    posts: p => ({ topic:p.topic||'general', images:p.images||[], mentions:p.mentions||[], created_at:p.created_at||p.time||now() }),
    comments: c => ({ parent_id:c.parent_id||'' }),
    notifications: n => ({ ts:n.ts||Date.parse(String(n.time||'').replace(/-/g,'/'))||Date.now(), is_read:n.is_read||0 }),
    chats: c => ({ chat_type:c.chat_type||'group', owner_id:c.owner_id||'u1', members:c.members||[], ts:c.ts||Date.now(), created_at:c.created_at||now() }),
    messages: m => ({ msg_type:m.msg_type||'text', images:m.images||[], attachments:m.attachments||[], duration:Number(m.duration||0), read_by:m.read_by||[], ts:m.ts||Date.now(), created_at:m.created_at||now() }),
    sessions: s => ({ expires:s.expires||Date.now()+TOKEN_TTL })
  };
  Object.keys(def).forEach(key => {
    if (Array.isArray(state[key])) state[key] = state[key].map(item => ({ ...def[key](item), ...item }));
  });
  /* ===== 角色升级：全站只保留一个超级管理员，其余一律普通用户 ===== */
  if (!Array.isArray(state.users)) state.users = [];
  const legacySuper = state.users.find(u => u.role === 'super') || state.users.find(u => u.role === 'leader') || state.users[0];
  state.users.forEach(u => {
    u.role = (legacySuper && u.user_id === legacySuper.user_id) ? 'super' : 'user';
    if (u.last_team_id === undefined) u.last_team_id = '';
  });
  /* ===== 多团队：首次迁移创建默认团队，把历史数据全部归入其中 ===== */
  if (!Array.isArray(state.teams) || state.teams.length === 0) {
    const owner = (state.users.find(u => u.role === 'super') || {}).user_id || 'u1';
    state.teams = [{ team_id:'t1', name:'CoSpace 团队', desc:'默认团队', owner_id:owner, admins:[], members: state.users.map(u => u.user_id), created_at:now() }];
  }
  state.teams.forEach(t => {
    t.owner_id = t.owner_id || 'u1';
    t.members = Array.isArray(t.members) ? t.members : [];
    t.admins = Array.isArray(t.admins) ? t.admins : [];
    if (!t.members.includes(t.owner_id)) t.members.push(t.owner_id);
    t.admins = t.admins.filter(id => id !== t.owner_id && t.members.includes(id));
    if (t.desc === undefined) t.desc = '';
    if (!t.invite_code) t.invite_code = genInviteCode();
    /* V5.4：团队内成员分工 / 岗位（按团队独立，键为成员 user_id） */
    t.duties = (t.duties && typeof t.duties === 'object' && !Array.isArray(t.duties)) ? t.duties : {};
    Object.keys(t.duties).forEach(id => { if (!t.members.includes(id)) delete t.duties[id]; });
  });
  const defaultTeamId = state.teams[0].team_id;
  state.projects.forEach(p => { if (!p.team_id) p.team_id = defaultTeamId; });
  if (Array.isArray(state.kbs)) state.kbs.forEach(k => { if (!k.team_id) k.team_id = defaultTeamId; });
  if (Array.isArray(state.circles)) state.circles.forEach(c => { if (!c.team_id) c.team_id = defaultTeamId; if (!Array.isArray(c.members)) c.members = []; });
  if (Array.isArray(state.chats)) state.chats.forEach(c => { if (c.chat_type === 'group') { if (!c.team_id) c.team_id = defaultTeamId; if (!Array.isArray(c.admins)) c.admins = []; } else if (c.team_id === undefined) c.team_id = defaultTeamId; });
  state.users.forEach(u => { if (!u.last_team_id || !state.teams.some(t => t.team_id === u.last_team_id && t.members.includes(u.user_id))) u.last_team_id = ''; });
  ['likes','comments','notifications','chats','messages','signals','rtcRooms'].forEach(k => { if (!Array.isArray(state[k])) state[k] = []; });
  /* 首次出现聊天体系时建立示例群聊，保证新模块一进去就有内容 */
  if (state.chats.length === 0) {
    const s = seed();
    state.chats = s.chats.map(c => ({ ...c }));
    state.messages = s.messages.map(m => ({ ...m }));
  }
  /* 项目成员兜底：老数据没有 members 时按创建者 + 负责人补齐 */
  state.projects.forEach(p => {
    if (!Array.isArray(p.members) || p.members.length === 0) {
      const ids = new Set([p.creator_id || 'u1']);
      state.tasks.filter(t => t.project_id === p.project_id && t.owner_id).forEach(t => ids.add(t.owner_id));
      p.members = Array.from(ids);
    }
  });
  /* V5.4：项目管理员（project.admins）只保留项目内的成员，项目负责人不在管理员数组中 */
  state.projects.forEach(p => {
    p.admins = Array.isArray(p.admins) ? [...new Set(p.admins)].filter(id => (p.members || []).includes(id) && id !== p.creator_id) : [];
  });
  if (!Array.isArray(state.logs)) state.logs = [];
  if (!Array.isArray(state.projects) || state.projects.length === 0) state.projects = seed().projects;
  /* 首次出现文件夹体系时，建立示例目录结构并归档已有文档 */
  if (!Array.isArray(state.folders) || state.folders.length === 0) {
    const s = seed();
    state.folders = s.folders.map(f => ({ ...f }));
    const map = { d1:'f2', d2:'f3', d3:'f3', d4:'f4' };
    state.documents.forEach((d, i) => {
      if (!d.folder_id) d.folder_id = map[d.doc_id] || '';
      if (!d.creator_id) d.creator_id = i % 2 === 0 ? 'u1' : 'u2';
    });
  }
  /* V5.3：为已有团队与项目补齐自动大群（团队大群 / 项目群），成员随团队、项目自动同步 */
  if (!Array.isArray(state.chats)) state.chats = [];
  state.chats.forEach(c => { if (c.kind === undefined) c.kind = ''; });
  state.teams.forEach(t => syncTeamGroups(t));
  /* 为尚无任何消息的系统群补一条说明，便于成员了解群用途与同步机制 */
  state.chats.forEach(c => {
    if ((c.kind === 'team' || c.kind === 'project') && !state.messages.some(m => m.chat_id === c.chat_id)) {
      addChatSystemMessage(c, c.kind === 'team' ? '本群为团队大群，成员随团队成员自动同步' : '本群为项目群，成员随项目成员自动同步');
    }
  });
  persistNow();
}
migrate();
/* P0：按记录增量写入 SQLite 事务；替代原来的整文件同步写盘 */
function persistNow() { return store.flush(); }
function persist() { return store.flush(); }
/* 高频消息写入显式打标：只写变化行，避免 10 万条消息时每轮全库比对 */
function dropMessages(pred) {
  const gone = state.messages.filter(pred);
  if (!gone.length) return gone;
  const ids = new Set(gone.map(m => m.msg_id));
  gone.forEach(m => store.markRemoved('messages', m.msg_id));
  state.messages = state.messages.filter(m => !ids.has(m.msg_id));
  return gone;
}

function logAction(user, action, detail) {
  state.logs.unshift({ log_id:uid('lg'), user_id:user ? user.user_id : '', action, detail:detail||'', time:now() });
  if (state.logs.length > 500) state.logs.length = 500;
}
function send(res, code, data) {
  res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
function bodyOf(req) {
  return new Promise(r => { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ try{ r(b?JSON.parse(b):{}); }catch{ r({}); } }); });
}
function findSession(t) {
  const h = tokenHash(t);
  return state.sessions.find(x => x.token_hash === h || x.token === t);
}
function revokeSession(t) {
  const h = tokenHash(t);
  state.sessions = state.sessions.filter(x => x.token_hash !== h && x.token !== t);
}
function userFromToken(req) {
  const a = req.headers['authorization'] || '';
  const t = a.startsWith('Bearer ') ? a.slice(7) : '';
  const s = findSession(t);
  if (!s) return null;
  if (s.expires && Date.now() > s.expires) { revokeSession(t); persist(); return null; }
  return state.users.find(u => u.user_id === s.user_id) || null;
}
function publicUser(u) { return u ? { userId:u.user_id, user_id:u.user_id, name:u.name, account:u.account, role:u.role, title:u.title||'', status:u.status||'在职', color:u.color, bio:u.bio||'', created_at:u.created_at||'', preferences:u.preferences||{} } : null; }

/* ===== 多团队 / 权限核心 =====
   全站唯一超级管理员（role==='super'）负责账号与全局运营；
   普通用户（role==='user'）只有在所属团队/群组里被设为创建者或管理员时才拥有对应管理权。 */
function isSuper(u) { return !!u && u.role === 'super'; }
function superUser() { return state.users.find(u => u.role === 'super') || null; }
/* 仅返回用户已加入（创建者 / 成员）的团队：切换团队与团队列表都不展示未加入的团队 */
function teamsOf(u) {
  if (!u) return [];
  return state.teams.filter(t => t.owner_id === u.user_id || (t.members || []).includes(u.user_id));
}
function teamById(id) { return state.teams.find(t => t.team_id === id) || null; }
/* 团队邀请码：6 位大写字母/数字（去除易混淆的 I/O/0/1），全局唯一 */
function genInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const used = new Set(state.teams.map(t => String(t.invite_code || '').toUpperCase()).filter(Boolean));
  for (let tries = 0; tries < 50; tries++) {
    const b = crypto.randomBytes(6); let c = '';
    for (let i = 0; i < 6; i++) c += chars[b[i] % chars.length];
    if (!used.has(c)) return c;
  }
  return 'T' + Date.now().toString(36).toUpperCase().slice(-5);
}
function accountFormatError(account) {
  if (!account) return '请输入账号';
  if (!/^[a-zA-Z][a-zA-Z0-9_]{2,19}$/.test(account)) return '账号需以字母开头，长度 3-20 位，仅可包含字母、数字和下划线';
  return '';
}
function passwordFormatError(pwd) {
  if (!pwd) return '请输入密码';
  if (String(pwd).length < 6 || String(pwd).length > 64) return '密码长度需为 6-64 位';
  return '';
}
function teamRole(u, teamId) {
  const t = teamById(teamId);
  if (!t || !u) return '';
  if (isSuper(u)) return 'super';
  if (t.owner_id === u.user_id) return 'owner';
  if ((t.admins || []).includes(u.user_id)) return 'admin';
  if ((t.members || []).includes(u.user_id)) return 'member';
  return '';
}
function teamAdmin(u, teamId) { const r = teamRole(u, teamId); return r === 'super' || r === 'owner' || r === 'admin'; }
function teamOwner(u, teamId) { const r = teamRole(u, teamId); return r === 'super' || r === 'owner'; }
function teamMember(u, teamId) { return !!teamRole(u, teamId); }
function resolveCurrentTeam(u, requestedId) {
  const list = teamsOf(u);
  if (!list.length) return null;
  if (requestedId) { const hit = list.find(t => t.team_id === requestedId); if (hit) return hit; }
  if (u.last_team_id) { const hit = list.find(t => t.team_id === u.last_team_id); if (hit) return hit; }
  return list[0];
}
function teamSummary(t, u) {
  return { ...t, myRole: teamRole(u, t.team_id), canManage: teamAdmin(u, t.team_id),
    memberCount: (t.members || []).length, projectCount: state.projects.filter(p => p.team_id === t.team_id).length };
}
function teamProjectIds(teamId) { return state.projects.filter(p => p.team_id === teamId).map(p => p.project_id); }
function teamKbIds(teamId) { return state.kbs.filter(k => k.team_id === teamId).map(k => k.kb_id); }
function projectOf(projectId) { return state.projects.find(p => p.project_id === projectId) || null; }
/* ===== V5.4 多级权限：站点（超管）→ 团队（负责人 > 管理员 > 成员）→ 项目（负责人 > 管理员 > 成员）→ 群组（群主 > 群管理员 > 成员） =====
   projectRole: super | owner（创建者/项目负责人） | admin（项目管理员） | member（项目成员） | ''
   canManageProject：项目日常管理权（改项目信息、调整项目成员、建/审任务、管理项目群）
   canAdminProject：项目治理权（任免项目管理员、删除项目），仅超管 / 团队负责人与管理员 / 项目负责人拥有 */
function projectRole(u, pr) {
  if (!pr || !u) return '';
  if (isSuper(u)) return 'super';
  if (pr.creator_id === u.user_id) return 'owner';
  if ((pr.admins || []).includes(u.user_id)) return 'admin';
  if ((pr.members || []).includes(u.user_id)) return 'member';
  return '';
}
function canManageProject(u, pr) {
  if (!pr || !u) return false;
  if (isSuper(u) || teamAdmin(u, pr.team_id) || pr.creator_id === u.user_id) return true;
  return (pr.admins || []).includes(u.user_id) && (pr.members || []).includes(u.user_id);
}
function canAdminProject(u, pr) {
  if (!pr || !u) return false;
  return isSuper(u) || teamAdmin(u, pr.team_id) || pr.creator_id === u.user_id;
}
function chatAdmin(u, chat) {
  if (!chat || chat.chat_type !== 'group') return false;
  if (isSuper(u) || chat.owner_id === u.user_id || (chat.admins || []).includes(u.user_id)) return true;
  /* 自动大群：团队管理员可管理团队大群，项目创建者/团队管理员可管理项目群 */
  if (chat.kind === 'team' && teamAdmin(u, chat.team_id)) return true;
  if (chat.kind === 'project' && chat.project_id) { const pr = projectOf(chat.project_id); if (pr && canManageProject(u, pr)) return true; }
  return false;
}
/* ===== 系统自动大群：团队大群 & 项目群（成员随团队 / 项目自动同步，不接受手动改人/解散） ===== */
function nextChatTs(chatId) {
  let lastTs = 0;
  for (const x of state.messages) { if (x.chat_id === chatId && (x.ts || 0) > lastTs) lastTs = x.ts; }
  return Math.max(Date.now(), lastTs + 1);
}
function addChatSystemMessage(chat, content) {
  const ts = nextChatTs(chat.chat_id);
  const msg = { msg_id: uid('mg'), chat_id: chat.chat_id, user_id: 'system', msg_type: 'system', content: String(content).slice(0, 200),
    images: [], attachments: [], duration: 0, ts, created_at: now(), read_by: [...new Set(chat.members || [])] };
  state.messages.push(msg); store.mark('messages', msg.msg_id); chat.ts = ts; return msg;
}
function ensureTeamGroup(team) {
  const ids = [...new Set([...(team.members || []), team.owner_id].filter(Boolean))];
  let c = state.chats.find(x => x.chat_type === 'group' && x.kind === 'team' && x.team_id === team.team_id);
  const name = ((team.name || '团队') + ' · 团队大群').slice(0, 40);
  if (!c) {
    c = { chat_id: uid('ch'), team_id: team.team_id, chat_type: 'group', kind: 'team', name, owner_id: team.owner_id,
      admins: [], members: ids, created_at: now(), ts: Date.now() };
    state.chats.push(c);
    addChatSystemMessage(c, '本群为团队大群，成员随团队成员自动同步');
  } else {
    c.name = name; c.owner_id = team.owner_id; c.members = ids; c.admins = [];
  }
  return c;
}
function ensureProjectGroup(pr) {
  const team = teamById(pr.team_id) || { members: [] };
  const allow = new Set([...(team.members || []), pr.creator_id].filter(Boolean));
  const members = [...new Set([...(pr.members || []), pr.creator_id].filter(id => id && allow.has(id)))];
  let c = state.chats.find(x => x.chat_type === 'group' && x.kind === 'project' && x.project_id === pr.project_id);
  const name = ((pr.name || '项目') + ' · 项目群').slice(0, 40);
  const owner = pr.creator_id || team.owner_id || '';
  if (!c) {
    c = { chat_id: uid('ch'), team_id: pr.team_id, chat_type: 'group', kind: 'project', project_id: pr.project_id, name, owner_id: owner,
      admins: [], members, created_at: now(), ts: Date.now() };
    state.chats.push(c);
    addChatSystemMessage(c, '本群为项目群，成员随项目成员自动同步');
  } else {
    c.name = name; c.team_id = pr.team_id; c.owner_id = owner; c.members = members; c.admins = [];
  }
  return c;
}
function syncTeamGroups(team) {
  ensureTeamGroup(team);
  state.projects.filter(p => p.team_id === team.team_id).forEach(ensureProjectGroup);
}
function syncProjectGroup(pr) { return ensureProjectGroup(pr); }
function visibleUsersOfTeam(teamId) {
  const t = teamById(teamId);
  const ids = new Set(t ? t.members : []);
  return state.users.filter(u => ids.has(u.user_id));
}
function notify(userId, content, kind) {
  if (!userId) return;
  const n = { notify_id:uid('n'), content, kind:kind||'system', time:now(), ts:Date.now(), user_id:userId, is_read:0 };
  state.notifications.unshift(n);
  realtime.emitTo([userId], 'notification', n);
}
function userName(id) { const u = state.users.find(x=>x.user_id===id); return u ? u.name : '未知'; }
function makeSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  state.sessions.push({ token_hash:tokenHash(token), user_id:user.user_id, expires:Date.now()+TOKEN_TTL, created_at:now() });
  return token;
}

/* 简易摘要：取正文前 N 句/前 N 字（本地规则，无需外部模型） */
function summarize(text, n) {
  if (!text) return '';
  const clean = String(text).replace(/[#*>`]/g,'').replace(/\s+/g,' ').trim();
  const sentences = clean.split(/[。！？\n]/).filter(Boolean);
  return sentences.slice(0, n||2).join('。').slice(0, 120) + (clean.length>120?'…':'');
}
/* 智能分类：按关键词给任务打标签 */
function classifyTask(title) {
  const t = String(title||'');
  if (/文档|报告|写作|说明/.test(t)) return '文档';
  if (/图|UML|设计|分析/.test(t)) return '设计';
  if (/实现|开发|编码|小程序|web/i.test(t)) return '开发';
  if (/测试|审核|验收|调试/.test(t)) return '测试';
  return '其他';
}

/* 会话摘要：最后一条消息 + 我的未读数 + 成员资料 */
function chatSummary(chat, meId) {
  const msgs = state.messages.filter(m => m.chat_id === chat.chat_id).sort((a,b)=>(a.ts||0)-(b.ts||0));
  const last = msgs[msgs.length - 1] || null;
  const unread = msgs.filter(m => m.user_id !== meId && !(m.read_by || []).includes(meId)).length;
  return {
    ...chat,
    last: last ? { content:last.content, user_id:last.user_id, msg_type:last.msg_type, attachments:last.attachments||[], duration:last.duration||0, ts:last.ts, created_at:last.created_at } : null,
    unread,
    memberUsers: (chat.members || []).map(id => publicUser(state.users.find(u => u.user_id === id))).filter(Boolean)
  };
}
function chatTitle(chat, me) {
  if (chat.chat_type === 'group') return chat.name || '群聊';
  const other = (chat.members || []).find(id => id !== me.user_id);
  return userName(other) || '私聊';
}

async function handle(req, res) {
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin(req));
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Team-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname, method = req.method;
  if (method === 'OPTIONS') return send(res, 204, {});

  /* 图片上传（multipart 简化：前端以 base64 JSON 提交） */
  if (p === '/api/upload' && method === 'POST') {
    if (!rateHit('upload:' + (req.socket.remoteAddress||''), 30, 60000)) return send(res, 429, { error:'上传过于频繁，请稍后再试' });
    const b = await bodyOf(req);
    if (!b.data || !/^data:image\//.test(b.data)) return send(res, 400, { error:'仅支持图片 base64' });
    let ext = String((b.data.match(/^data:image\/(\w+)/)||[])[1] || 'png').toLowerCase().replace('jpeg','jpg');
    if (!UPLOAD_EXT.image.includes(ext)) return send(res, 400, { error:'不支持的图片格式' });
    const buf = Buffer.from(b.data.split(',')[1], 'base64');
    if (buf.length > 5*1024*1024) return send(res, 400, { error:'图片不能超过 5MB' });
    if (!magicOk(buf, ext)) return send(res, 400, { error:'图片内容与格式不符' });
    const name = uid('img') + '.' + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    return send(res, 200, { url:'/api/file/' + name });
  }
  /* 通用文件：任意类型 base64 上传（附件/语音/文档） */
  if (p === '/api/upload/file' && method === 'POST') {
    const b = await bodyOf(req);
    if (!b.data || !/^data:[^;]+;base64,/.test(b.data)) return send(res, 400, { error:'文件格式不正确' });
    if (!rateHit('upload:' + (req.socket.remoteAddress||''), 30, 60000)) return send(res, 429, { error:'上传过于频繁，请稍后再试' });
    const rawName = String(b.name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    const ext = (path.extname(rawName) || '.bin').toLowerCase().slice(1);
    if (!UPLOAD_EXT.file.includes(ext)) return send(res, 400, { error:'不支持的文件类型：' + ext });
    const name = uid('f') + '.' + ext;
    const buf = Buffer.from(b.data.split(',')[1] || '', 'base64');
    if (!buf.length || buf.length > 20 * 1024 * 1024) return send(res, 400, { error:'文件不能为空且不能超过 20MB' });
    if (!magicOk(buf, ext)) return send(res, 400, { error:'文件内容与扩展名不符' });
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    const info = { url:'/api/file/' + name, name:rawName, size:buf.length, mime:b.mime || 'application/octet-stream' };
    logAction(userFromToken(req), '上传文件', rawName); persist();
    return send(res, 200, info);
  }
  if (p.startsWith('/api/file/') && method === 'GET') {
    const u = new URL(req.url, `http://${req.headers.host}`);
    const name = path.basename(p);
    const full = path.join(UPLOAD_DIR, name);
    if (!fs.existsSync(full)) return send(res, 404, { error:'文件不存在' });
    const ext = path.extname(full).toLowerCase();
    const t = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp',
      '.pdf':'application/pdf', '.txt':'text/plain; charset=utf-8', '.webm':'audio/webm', '.ogg':'audio/ogg',
      '.mp3':'audio/mpeg', '.wav':'audio/wav', '.zip':'application/zip', '.doc':'application/msword',
      '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.xls':'application/vnd.ms-excel', '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[ext] || 'application/octet-stream';
    const dl = u.searchParams.get('download') === '1' ? 'attachment; filename="' + encodeURIComponent(name) + '"' : 'inline';
    res.writeHead(200, { 'Content-Type':t, 'Content-Disposition':dl }); fs.createReadStream(full).pipe(res); return;
  }

  if (method === 'GET' && !p.startsWith('/api/')) {
    let rel = p === '/' ? '/index.html' : p;
    const full = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!full.startsWith(PUBLIC_DIR)) return send(res, 403, { error:'forbidden' });
    fs.readFile(full, (err, data) => {
      if (err) return send(res, 404, { error:'not found' });
      const ext = path.extname(full);
      const t = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'application/javascript; charset=utf-8' };
      res.writeHead(200, { 'Content-Type': t[ext] || 'application/octet-stream' });
      res.end(data);
    });
    return;
  }

  const body = ['POST','PUT','PATCH'].includes(method) ? await bodyOf(req) : {};

  /* ===== 认证 ===== */
  if (p === '/api/auth/login' && method === 'POST') {
    const ip = req.socket.remoteAddress || '';
    if (!rateHit('login:' + ip, 60, 60000)) return send(res, 429, { error:'登录尝试过于频繁，请稍后再试' });
    const u = state.users.find(x => x.account === body.account);
    if (!u || !verifyPassword(u, body.password||'')) return send(res, 401, { error:'账号或密码错误' });
    const token = makeSession(u); logAction(u,'登录'); persist();
    return send(res, 200, { token, user:publicUser(u) });
  }
  /* 注册时的账号可用性实时校验（无需登录） */
  if (p === '/api/auth/check-account' && method === 'GET') {
    const account = String(url.searchParams.get('account') || '').trim();
    const fmt = accountFormatError(account);
    if (fmt) return send(res, 200, { available:false, reason:fmt });
    if (state.users.some(x => x.account === account)) return send(res, 200, { available:false, reason:'该账号已被注册，请换一个' });
    return send(res, 200, { available:true, reason:'' });
  }
  if (p === '/api/auth/register' && method === 'POST') {
    if (!rateHit('register:' + (req.socket.remoteAddress||''), 100, 3600000)) return send(res, 429, { error:'注册过于频繁，请稍后再试' });
    const name = String(body.name || '').trim();
    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    const teamName = String(body.teamName || '').trim();
    const inviteCode = String(body.inviteCode || '').trim().toUpperCase();
    if (!name || !account || !password) return send(res, 400, { error:'缺少必填项' });
    if (name.length > 20) return send(res, 400, { error:'姓名不能超过 20 个字符' });
    const accErr = accountFormatError(account);
    if (accErr) return send(res, 400, { error:accErr });
    const pwdErr = passwordFormatError(password);
    if (pwdErr) return send(res, 400, { error:pwdErr });
    if (state.users.some(x => x.account === account)) return send(res, 409, { error:'账号已存在' });
    if (teamName && inviteCode) return send(res, 400, { error:'创建团队与加入团队只能二选一' });
    if (teamName.length > 40) return send(res, 400, { error:'团队名称不能超过 40 字' });
    let joinTeam = null;
    if (inviteCode) {
      joinTeam = state.teams.find(t => String(t.invite_code || '').toUpperCase() === inviteCode);
      if (!joinTeam) return send(res, 400, { error:'团队邀请码无效，请核对后重试' });
    }
    const id = uid('u'), salt = crypto.randomBytes(8).toString('hex');
    const palette = ['#3b6ef5','#1aa874','#a855f7','#f0a020','#e5484d','#0ea5e9','#f97316','#14b8a6'];
    const u = { user_id:id, name, account, password_hash:hashPassword(password,salt), salt, role:'user', title:teamName ? '团队创建者' : (joinTeam ? '团队成员' : ''),
      status:'在职', last_team_id:'', color:palette[state.users.length % palette.length], bio:'', preferences:{}, created_at:now() };
    state.users.push(u);
    let outTeam = null;
    if (joinTeam) {
      joinTeam.members = joinTeam.members || [];
      if (!joinTeam.members.includes(id)) joinTeam.members.push(id);
      u.last_team_id = joinTeam.team_id;
      outTeam = teamSummary(joinTeam, u);
      syncTeamGroups(joinTeam);
      addChatSystemMessage(ensureTeamGroup(joinTeam), `${u.name} 加入了团队`);
    } else if (teamName) {
      const team = { team_id:uid('tm'), name:teamName, desc:'', owner_id:id, admins:[], members:[id], invite_code:genInviteCode(), created_at:now() };
      state.teams.push(team);
      u.last_team_id = team.team_id;
      outTeam = teamSummary(team, u);
      syncTeamGroups(team);
    }
    const token = makeSession(u);
    logAction(u, '注册新账号', teamName ? ('创建团队：' + teamName) : (joinTeam ? ('加入团队：' + joinTeam.name) : '')); persist();
    return send(res, 201, { token, user:publicUser(u), team:outTeam });
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    const a = req.headers['authorization'] || '';
    if (a.startsWith('Bearer ')) { revokeSession(a.slice(7)); persist(); }
    return send(res, 200, { ok:true });
  }
  if (p === '/api/auth/me') {
    const u = userFromToken(req);
    return u ? send(res, 200, { user:publicUser(u) }) : send(res, 401, { error:'未登录或会话已过期' });
  }
  /* P0：会话管理——token 只以哈希落库，支持单会话/全部吊销 */
  if (p === '/api/auth/sessions' && method === 'GET') {
    const u = userFromToken(req);
    if (!u) return send(res, 401, { error:'未登录或会话已过期' });
    const a = req.headers['authorization'] || '';
    const cur = a.startsWith('Bearer ') ? a.slice(7) : '';
    const curHash = tokenHash(cur);
    const rows = state.sessions.filter(s => s.user_id === u.user_id && (!s.expires || s.expires > Date.now()))
      .map(s => ({ userId:s.user_id, expires:s.expires, createdAt:s.created_at||'', current:!!(s.token_hash===curHash || s.token===cur) }));
    return send(res, 200, { rows });
  }
  if (p === '/api/auth/revoke' && method === 'POST') {
    const u = userFromToken(req);
    if (!u) return send(res, 401, { error:'未登录或会话已过期' });
    if (body.all) state.sessions = state.sessions.filter(s => s.user_id !== u.user_id);
    else if (body.token) revokeSession(body.token);
    else return send(res, 400, { error:'请指定 token 或 all' });
    persist(); return send(res, 200, { ok:true });
  }

  const me = userFromToken(req);
  if (!me) return send(res, 401, { error:'未登录或会话过期' });
  if (me.status === '停用') return send(res, 403, { error:'账号已停用，请联系超级管理员' });

  /* 当前团队：优先请求头 X-Team-Id / ?teamId / body.teamId，其次用户上次所在团队；无团队时为 null */
  const reqTeamId = String(req.headers['x-team-id'] || url.searchParams.get('teamId') || body.teamId || '').trim();
  const activeTeam = resolveCurrentTeam(me, reqTeamId);
  const activeTeamId = activeTeam ? activeTeam.team_id : '';
  const perms = { isSuper: isSuper(me), canManageTeam: !!activeTeam && teamAdmin(me, activeTeamId), canManageMembers: isSuper(me),
    isTeamOwner: !!activeTeam && (isSuper(me) || activeTeam.owner_id === me.user_id), myTeamRole: activeTeam ? teamRole(me, activeTeamId) : '' };

  if (p === '/api/users' && method === 'GET') {
    const rows = activeTeam ? visibleUsersOfTeam(activeTeamId) : state.users.filter(u => u.user_id === me.user_id);
    return send(res, 200, { rows: rows.map(publicUser) });
  }
  if (p === '/api/all-documents' && method === 'GET') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以查看全部文档' });
    return send(res, 200, { rows: state.documents });
  }

  /* ===== 聚合/统计 ===== */
  /* P0：/api/bootstrap/lite 为轻量聚合——不返回文档正文、动态正文截断；
     原 /api/bootstrap 保持全量以兼容已发布小程序与旧版 Web 客户端。 */
  if ((p === '/api/bootstrap' || p === '/api/bootstrap/lite') && method === 'GET') {
    const lite = p === '/api/bootstrap/lite';
    const pids = new Set(teamProjectIds(activeTeamId));
    const kids = new Set(teamKbIds(activeTeamId));
    const cids = new Set(state.circles.filter(c => c.team_id === activeTeamId).map(c => c.circle_id));
    const postIds = new Set(state.posts.filter(x => cids.has(x.circle_id)).map(x => x.post_id));
    const teamUsers = activeTeam ? visibleUsersOfTeam(activeTeamId) : [];
    const teamUserIds = new Set(teamUsers.map(u => u.user_id));
    const myChats = state.chats.filter(c => (c.members || []).includes(me.user_id) && (c.chat_type === 'group' ? c.team_id === activeTeamId : (c.team_id === activeTeamId || !c.team_id)))
      .map(c => chatSummary(c, me.user_id));
    return send(res, 200, {
      user: publicUser(me), users: teamUsers.map(publicUser),
      teams: teamsOf(me).map(t => teamSummary(t, me)),
      currentTeamId: activeTeamId,
      team: activeTeam ? teamSummary(activeTeam, me) : null,
      permissions: perms,
      projects: state.projects.filter(p => p.team_id === activeTeamId).map(pr => ({
        ...pr, admins: pr.admins || [], myRole: projectRole(me, pr),
        canManage: canManageProject(me, pr), canAdmin: canAdminProject(me, pr)
      })),
      tasks: state.tasks.filter(t => pids.has(t.project_id)).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))),
      kbs: state.kbs.filter(k => k.team_id === activeTeamId),
      folders: state.folders.filter(f => kids.has(f.kb_id)),
      documents: state.documents.filter(d => !d.deleted && kids.has(d.kb_id)).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)))
        .map(d => lite ? { ...d, content: '', contentTruncated: !!d.content, excerpt: String(d.content||'').slice(0,120) } : d),
      circles: state.circles.filter(c => c.team_id === activeTeamId),
      posts: state.posts.filter(x => cids.has(x.circle_id)).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))
        .map(x => lite ? { ...x, content: String(x.content||'').slice(0,200), contentTruncated: String(x.content||'').length>200 } : x),
      likes: state.likes.filter(l => postIds.has(l.post_id)),
      comments: state.comments.filter(c => postIds.has(c.post_id)),
      notifications: state.notifications.filter(n=>n.user_id===me.user_id),
      chats: myChats.sort((a,b)=>(b.last?b.last.ts:b.ts||0)-(a.last?a.last.ts:a.ts||0)),
      onlineUsers: teamUsers.filter(u => state.sessions.some(x => x.user_id===u.user_id && (!x.expires || x.expires>Date.now()))).map(publicUser),
      rtcRooms: state.rtcRooms.filter(r=>(r.members||[]).includes(me.user_id)),
      logs: isSuper(me) ? state.logs.slice(0,50) : []
    });
  }
  if (p === '/api/stats' && method === 'GET') {
    const pids = new Set(teamProjectIds(activeTeamId));
    const kids = new Set(teamKbIds(activeTeamId));
    const cids = new Set(state.circles.filter(c => c.team_id === activeTeamId).map(c => c.circle_id));
    const tasks = state.tasks.filter(t => pids.has(t.project_id));
    const done = tasks.filter(t=>t.status==='已完成').length;
    const days = [];
    for (let i=6;i>=0;i--) {
      const d = new Date(); d.setDate(d.getDate()-i);
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      days.push({ date:key, tasks: tasks.filter(t=>(t.created_at||'').startsWith(key)).length, posts: state.posts.filter(x=>cids.has(x.circle_id) && (x.created_at||'').startsWith(key)).length });
    }
    return send(res, 200, {
      totalTasks: tasks.length, doneTasks: done, doingTasks: tasks.filter(t=>t.status==='进行中').length,
      overdueTasks: tasks.filter(t=>t.status!=='已完成' && t.deadline && t.deadline < today()).length,
      docCount: state.documents.filter(d=>!d.deleted && kids.has(d.kb_id)).length,
      postCount: state.posts.filter(x => cids.has(x.circle_id)).length,
      completionRate: tasks.length ? Math.round(done/tasks.length*100) : 0,
      trend: days
    });
  }

  /* ===== 个人主页 / 偏好设置 ===== */
  if (p === '/api/profile' && method === 'GET') {
    const myDocs = state.documents.filter(d => !d.deleted && d.creator_id === me.user_id);
    const myTasks = state.tasks.filter(t => t.owner_id === me.user_id);
    const myPosts = state.posts.filter(x => x.user_id === me.user_id);
    const myPostIds = myPosts.map(x => x.post_id);
    return send(res, 200, {
      user: publicUser(me),
      stats: {
        docs: myDocs.length,
        doneTasks: myTasks.filter(t => t.status === '已完成').length,
        doingTasks: myTasks.filter(t => t.status === '进行中').length,
        totalTasks: myTasks.length,
        posts: myPosts.length,
        comments: state.comments.filter(c => c.user_id === me.user_id).length,
        likesReceived: state.likes.filter(l => myPostIds.includes(l.post_id)).length,
        circles: state.circles.filter(c => (c.members||[]).includes(me.user_id)).length
      },
      myDocs: myDocs.map(d => ({ doc_id:d.doc_id, title:d.title, kb_id:d.kb_id, folder_id:d.folder_id, tags:d.tags, version:d.version, updated_at:d.updated_at, favorite:!!d.favorite })),
      myTasks: myTasks.map(t => ({ task_id:t.task_id, title:t.title, status:t.status, priority:t.priority, deadline:t.deadline, project_id:t.project_id })),
      myPosts: myPosts.map(x => ({ post_id:x.post_id, content:x.content, time:x.time, circle_id:x.circle_id, topic:x.topic,
        likes: state.likes.filter(l => l.post_id === x.post_id).length,
        comments: state.comments.filter(c => c.post_id === x.post_id).length }))
    });
  }
  if (p === '/api/profile' && method === 'PUT') {
    if (body.name !== undefined) { const n = String(body.name).trim(); if (!n) return send(res, 400, { error:'姓名不能为空' }); me.name = n; }
    if (body.bio !== undefined) me.bio = String(body.bio).slice(0, 120);
    if (body.color !== undefined) me.color = String(body.color);
    logAction(me, '更新个人资料'); persist();
    return send(res, 200, { ok:true, user: publicUser(me) });
  }
  if (p === '/api/preferences' && method === 'PUT') {
    me.preferences = (body.prefs && typeof body.prefs === 'object') ? body.prefs : {};
    persist(); return send(res, 200, { ok:true, preferences: me.preferences });
  }

  /* ===== 搜索（含正文）===== */
  if (p === '/api/search' && method === 'GET') {
    const q = (url.searchParams.get('q')||'').toLowerCase().trim();
    if (!q) return send(res, 200, { docs:[], tasks:[], posts:[] });
    const pids = new Set(teamProjectIds(activeTeamId)), kids = new Set(teamKbIds(activeTeamId));
    const cids = new Set(state.circles.filter(c => c.team_id === activeTeamId).map(c => c.circle_id));
    const docs = state.documents.filter(d=>!d.deleted && kids.has(d.kb_id) && (String(d.title).toLowerCase().includes(q) || String(d.content||'').toLowerCase().includes(q) || (d.tags||[]).some(t=>t.toLowerCase().includes(q))))
      .map(d=>({ doc_id:d.doc_id, title:d.title, excerpt:summarize(d.content,1) }));
    const tasks = state.tasks.filter(t=>pids.has(t.project_id) && (String(t.title).toLowerCase().includes(q) || (t.subtasks||[]).some(s=>String(s.title).toLowerCase().includes(q))))
      .map(t=>({ task_id:t.task_id, title:t.title, status:t.status }));
    const posts = state.posts.filter(x=>cids.has(x.circle_id) && String(x.content).toLowerCase().includes(q))
      .map(x=>({ post_id:x.post_id, content:String(x.content).slice(0,60), user_id:x.user_id }));
    return send(res, 200, { docs, tasks, posts });
  }

  /* ===== 导出 / 日志 ===== */
  if (p === '/api/export' && method === 'GET') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以导出全站数据' });
    logAction(me,'导出数据'); persist();
    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Content-Disposition':'attachment; filename="cospace-export.json"' });
    res.end(JSON.stringify(state, null, 2)); return;
  }
  if (p === '/api/logs' && method === 'GET') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以查看操作日志' });
    return send(res, 200, { rows: state.logs.slice(0,100) });
  }
  /* 超管控制台：全站总览 + 全部团队（不依赖是否已加入，用于超管统一治理） */
  if (p === '/api/admin/overview' && method === 'GET') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可访问超管控制台' });
    const onlineSet = new Set(state.sessions.filter(s => !s.expires || s.expires > Date.now()).map(s => s.user_id));
    const teams = state.teams.map(t => {
      const pids = new Set(teamProjectIds(t.team_id)), kids = new Set(teamKbIds(t.team_id));
      const chatIds = new Set(state.chats.filter(c => c.team_id === t.team_id).map(c => c.chat_id));
      const owner = state.users.find(u => u.user_id === t.owner_id);
      return {
        team_id:t.team_id, name:t.name, desc:t.desc || '', owner_id:t.owner_id,
        owner_name: owner ? owner.name : '—', owner_account: owner ? owner.account : '',
        admins: (t.admins || []).map(id => { const u = state.users.find(x => x.user_id === id); return u ? { user_id:u.user_id, name:u.name, account:u.account } : null; }).filter(Boolean),
        memberCount:(t.members || []).length, projectCount:pids.size,
        taskCount: state.tasks.filter(x => pids.has(x.project_id)).length,
        docCount: state.documents.filter(d => !d.deleted && kids.has(d.kb_id)).length,
        chatCount: chatIds.size, messageCount: state.messages.filter(m => chatIds.has(m.chat_id)).length,
        joined: (t.members || []).includes(me.user_id) || t.owner_id === me.user_id,
        isOwner: t.owner_id === me.user_id, invite_code:t.invite_code || '', created_at:t.created_at || ''
      };
    });
    return send(res, 200, {
      counts: {
        users: state.users.length, online: state.users.filter(u => onlineSet.has(u.user_id)).length, teams: state.teams.length,
        projects: state.projects.length, tasks: state.tasks.length, doneTasks: state.tasks.filter(t => t.status === '已完成').length,
        documents: state.documents.filter(d => !d.deleted).length, kbs: state.kbs.length,
        circles: state.circles.length, posts: state.posts.length, groupChats: state.chats.filter(c => c.chat_type === 'group').length,
        messages: state.messages.length
      },
      teams
    });
  }

  /* ===== 团队（Team 作为租户边界：团队 1..N 项目） ===== */
  if (p === '/api/teams' && method === 'GET') {
    return send(res, 200, { rows: teamsOf(me).map(t => teamSummary(t, me)), currentTeamId: activeTeamId });
  }
  if (p === '/api/teams' && method === 'POST') {
    const name = String(body.name || '').trim();
    if (!name) return send(res, 400, { error:'团队名称不能为空' });
    if (name.length > 40) return send(res, 400, { error:'团队名称不能超过 40 字' });
    const id = uid('tm');
    const team = { team_id:id, name, desc:String(body.desc || '').slice(0, 120), owner_id:me.user_id, admins:[], members:[me.user_id], invite_code:genInviteCode(), created_at:now() };
    state.teams.push(team);
    me.last_team_id = id;
    syncTeamGroups(team); /* 自动创建团队大群（当前仅创建者） */
    logAction(me, '创建团队', name); persist();
    return send(res, 201, { teamId:id, team: teamSummary(team, me) });
  }
  const tm = p.match(/^\/api\/teams\/([^/]+)(\/admins|\/members|\/switch|\/invite-code)?(?:\/([^/]+))?$/);
  if (tm) {
    const team = teamById(tm[1]);
    if (!team) return send(res, 404, { error:'团队不存在' });
    const isOwner = team.owner_id === me.user_id;
    const canAdmin = teamAdmin(me, team.team_id);
    const canSee = teamMember(me, team.team_id);
    if (tm[2] === '/switch' && method === 'POST') {
      if (!canSee) return send(res, 403, { error:'你不在该团队中' });
      me.last_team_id = team.team_id; persist();
      return send(res, 200, { ok:true, currentTeamId: team.team_id });
    }
    if (!tm[2] && method === 'PUT') {
      if (!canAdmin) return send(res, 403, { error:'只有团队创建者或管理员可以修改团队信息' });
      if (body.name !== undefined) { const n = String(body.name).trim(); if (!n) return send(res, 400, { error:'团队名称不能为空' }); team.name = n.slice(0, 40); }
      if (body.desc !== undefined) team.desc = String(body.desc).slice(0, 120);
      syncTeamGroups(team); /* 团队大群/项目群名称随团队信息同步 */
      logAction(me, '修改团队', team.name); persist();
      return send(res, 200, { ok:true, team: teamSummary(team, me) });
    }
    if (!tm[2] && method === 'DELETE') {
      if (!(isOwner || isSuper(me))) return send(res, 403, { error:'只有团队创建者或超级管理员可以删除团队' });
      const pids = new Set(teamProjectIds(team.team_id)), kids = new Set(teamKbIds(team.team_id));
      const cids = new Set(state.circles.filter(c => c.team_id === team.team_id).map(c => c.circle_id));
      const postIds = new Set(state.posts.filter(x => cids.has(x.circle_id)).map(x => x.post_id));
      const chatIds = new Set(state.chats.filter(c => c.team_id === team.team_id).map(c => c.chat_id));
      state.tasks = state.tasks.filter(t => !pids.has(t.project_id));
      state.projects = state.projects.filter(pr => pr.team_id !== team.team_id);
      state.documents = state.documents.filter(d => !kids.has(d.kb_id));
      state.folders = state.folders.filter(f => !kids.has(f.kb_id));
      state.kbs = state.kbs.filter(k => k.team_id !== team.team_id);
      state.comments = state.comments.filter(c => !postIds.has(c.post_id));
      state.likes = state.likes.filter(l => !postIds.has(l.post_id));
      state.posts = state.posts.filter(x => !postIds.has(x.post_id));
      state.circles = state.circles.filter(c => c.team_id !== team.team_id);
      dropMessages(m => chatIds.has(m.chat_id));
      state.chats = state.chats.filter(c => c.team_id !== team.team_id);
      state.rtcRooms = state.rtcRooms.filter(r => r.team_id !== team.team_id);
      state.teams = state.teams.filter(t => t.team_id !== team.team_id);
      state.users.forEach(u => { if (u.last_team_id === team.team_id) u.last_team_id = ''; });
      logAction(me, '删除团队', team.name); persist();
      return send(res, 200, { ok:true });
    }
    if (tm[2] === '/invite-code' && method === 'POST') {
      if (!canAdmin) return send(res, 403, { error:'只有团队创建者或管理员可以重置邀请码' });
      team.invite_code = genInviteCode();
      logAction(me, '重置团队邀请码', team.name); persist();
      return send(res, 200, { ok:true, inviteCode:team.invite_code, team:teamSummary(team, me) });
    }
    if (tm[2] === '/admins' && method === 'POST') {
      if (!(isOwner || isSuper(me))) return send(res, 403, { error:'只有团队创建者或超级管理员可以设置团队管理员' });
      const uid2 = String(body.userId || tm[3] || '');
      if (!uid2 || !(team.members || []).includes(uid2)) return send(res, 400, { error:'只能设置团队内的成员为管理员' });
      if (uid2 === team.owner_id) return send(res, 400, { error:'创建者已拥有全部管理权限' });
      team.admins = team.admins || [];
      if (body.action === 'remove') team.admins = team.admins.filter(id => id !== uid2);
      else if (!team.admins.includes(uid2)) team.admins.push(uid2);
      logAction(me, '设置团队管理员', userName(uid2)); persist();
      return send(res, 200, { ok:true, team: teamSummary(team, me) });
    }
    /* V5.4：设置 / 修改团队成员在本团队内的分工或岗位（仅团队创建者与管理员） */
    if (tm[2] === '/members' && tm[3] && method === 'PUT') {
      if (!canAdmin) return send(res, 403, { error:'只有团队创建者或管理员可以设置成员分工' });
      const targetId = tm[3];
      if (!(team.members || []).includes(targetId)) return send(res, 400, { error:'该成员不在当前团队' });
      team.duties = team.duties || {};
      const duty = String(body.duty === undefined ? '' : body.duty).trim().slice(0, 30);
      if (duty) team.duties[targetId] = duty; else delete team.duties[targetId];
      logAction(me, '设置成员分工', `${userName(targetId)} · ${duty || '未设置'}`); persist();
      return send(res, 200, { ok:true, duty, duties: team.duties, team: teamSummary(team, me) });
    }
    if (tm[2] === '/members' && method === 'POST') {
      if (!canAdmin) return send(res, 403, { error:'只有团队创建者或管理员可以添加团队成员' });
      const ids = Array.isArray(body.userIds) ? body.userIds : (body.userId ? [body.userId] : []);
      const valid = ids.filter(id => state.users.some(u => u.user_id === id));
      if (!valid.length) return send(res, 400, { error:'请选择要添加的成员' });
      team.members = team.members || [];
      const duty = String(body.duty === undefined ? '' : body.duty).trim().slice(0, 30);
      const added = valid.filter(id => !team.members.includes(id));
      added.forEach(id => {
        team.members.push(id);
        /* 邀请成员时同时记录分工 / 岗位 */
        if (duty) { team.duties = team.duties || {}; team.duties[id] = duty; }
      });
      syncTeamGroups(team); /* 新成员自动进入团队大群与相关项目群 */
      added.forEach(id => { addChatSystemMessage(ensureTeamGroup(team), `${userName(id)} 加入了团队`); });
      logAction(me, '添加团队成员', valid.map(userName).join('、') + (duty ? `（${duty}）` : '')); persist();
      return send(res, 200, { ok:true, members: team.members, duties: team.duties || {}, team: teamSummary(team, me) });
    }
    if (tm[2] === '/members' && tm[3] && method === 'DELETE') {
      const target = tm[3];
      if (target !== me.user_id && !canAdmin) return send(res, 403, { error:'只有团队创建者或管理员可以移出成员' });
      if (target === team.owner_id) return send(res, 400, { error:'不能移出团队创建者' });
      /* V5.4 多级权限：团队管理员只能移出普通成员，移出其他管理员需团队创建者或超级管理员 */
      if ((team.admins || []).includes(target) && !(isOwner || isSuper(me))) {
        return send(res, 403, { error:'只有团队创建者或超级管理员可以移出团队管理员，请先撤销其管理员身份' });
      }
      team.members = (team.members || []).filter(id => id !== target);
      team.admins = (team.admins || []).filter(id => id !== target);
      if (team.duties) delete team.duties[target];
      /* 移出团队后，该成员不再属于该团队下的项目，并同步撤销其项目管理员身份 */
      state.projects.filter(pr => pr.team_id === team.team_id).forEach(pr => {
        pr.members = (pr.members || []).filter(id => id !== target);
        pr.admins = (pr.admins || []).filter(id => id !== target && (pr.members || []).includes(id));
      });
      /* 同时从该团队的群聊中移除，避免"已移出团队仍留在群聊"的隔离缺口 */
      const drop = [];
      state.chats.filter(c => c.chat_type === 'group' && c.team_id === team.team_id).forEach(c => {
        c.members = (c.members || []).filter(id => id !== target);
        c.admins = (c.admins || []).filter(id => id !== target);
        if (!c.members.length) drop.push(c.chat_id);
      });
      if (drop.length) {
        dropMessages(m => drop.includes(m.chat_id));
        state.chats = state.chats.filter(c => !drop.includes(c.chat_id));
      }
      syncTeamGroups(team); /* 被移出者同步退出团队大群与项目群 */
      addChatSystemMessage(ensureTeamGroup(team), `${userName(target)} 已退出团队`);
      logAction(me, '移出团队成员', userName(target)); persist();
      return send(res, 200, { ok:true, team: teamSummary(team, me) });
    }
    return send(res, 404, { error:'接口不存在' });
  }

  /* ===== 项目（必须属于某个团队） ===== */
  if (p === '/api/projects' && method === 'POST') {
    if (!activeTeam) return send(res, 400, { error:'请先创建或加入一个团队' });
    if (!teamAdmin(me, activeTeamId)) return send(res, 403, { error:'只有团队创建者或管理员可以创建项目' });
    const name = String(body.name || '').trim();
    if (!name) return send(res, 400, { error:'项目名称不能为空' });
    const id = uid('p');
    let members = Array.isArray(body.memberIds) ? body.memberIds.filter(x => (activeTeam.members || []).includes(x)) : [];
    if (!members.includes(me.user_id)) members.push(me.user_id);
    state.projects.push({ project_id:id, team_id:activeTeamId, name, status:body.status||'进行中', creator_id:me.user_id, admins:[], members, created_at:now() });
    syncProjectGroup(state.projects[state.projects.length - 1]); /* 自动创建项目群 */
    logAction(me,'创建项目',name); persist(); return send(res, 201, { projectId:id });
  }

  /* ===== 文档（按团队隔离：知识库属于团队，文件夹/文档随知识库归属） ===== */
  const kbInTeam = (kbId) => !!state.kbs.find(k => k.kb_id === kbId && (k.team_id === activeTeamId || isSuper(me)));
  const docInTeam = (d) => !!d && (isSuper(me) || kbInTeam(d.kb_id));
  if (p === '/api/kbs' && method === 'POST') {
    if (!activeTeam) return send(res, 400, { error:'请先创建或加入一个团队' });
    const name = String(body.name || '').trim();
    if (!name) return send(res, 400, { error:'知识库名称不能为空' });
    const id = uid('kb'); state.kbs.push({ kb_id:id, team_id:activeTeamId, name, owner_id:me.user_id });
    logAction(me,'创建知识库',name); persist(); return send(res, 201, { kbId:id });
  }
  /* ===== 文件夹（无限级分类）===== */
  if (p === '/api/folders' && method === 'POST') {
    if (!body.name || !String(body.name).trim()) return send(res, 400, { error:'文件夹名称不能为空' });
    const kbId = body.kbId || (state.kbs.find(k => k.team_id === activeTeamId) || {}).kb_id;
    if (!kbId || !kbInTeam(kbId)) return send(res, 403, { error:'无权在该知识库中创建文件夹' });
    const id = uid('f');
    state.folders.push({ folder_id:id, kb_id:kbId, name:String(body.name).trim(), parent_id:body.parentId||'', created_at:now() });
    logAction(me,'创建文件夹',body.name); persist(); return send(res, 201, { folderId:id });
  }
  const fm = p.match(/^\/api\/folders\/([^/]+)$/);
  if (fm && method === 'PUT') {
    const f = state.folders.find(x=>x.folder_id===fm[1]); if(!f) return send(res,404,{error:'文件夹不存在'});
    if (!kbInTeam(f.kb_id)) return send(res, 403, { error:'无权操作其他团队的文件夹' });
    if (body.name !== undefined) { const n = String(body.name).trim(); if(!n) return send(res,400,{error:'名称不能为空'}); f.name = n; }
    if (body.parentId !== undefined) {
      if (body.parentId === f.folder_id) return send(res,400,{error:'不能移动到自身'});
      /* 防止移动到自己的子孙节点形成环 */
      let cur = body.parentId||'', guard = 0;
      while (cur && guard++ < 50) { if (cur === f.folder_id) return send(res,400,{error:'不能移动到子文件夹内'}); cur = (state.folders.find(x=>x.folder_id===cur)||{}).parent_id || ''; }
      f.parent_id = body.parentId||'';
    }
    logAction(me,'修改文件夹',f.name); persist(); return send(res, 200, { ok:true });
  }
  if (fm && method === 'DELETE') {
    const f = state.folders.find(x=>x.folder_id===fm[1]); if(!f) return send(res,404,{error:'文件夹不存在'});
    if (!kbInTeam(f.kb_id)) return send(res, 403, { error:'无权操作其他团队的文件夹' });
    state.folders.filter(x=>x.parent_id===f.folder_id).forEach(x=>x.parent_id = f.parent_id||'');
    state.documents.filter(d=>d.folder_id===f.folder_id).forEach(d=>d.folder_id = f.parent_id||'');
    state.folders = state.folders.filter(x=>x.folder_id!==f.folder_id);
    logAction(me,'删除文件夹',f.name); persist(); return send(res, 200, { ok:true });
  }

  /* P0：文档列表分页（只返回元数据 + 摘要，正文走 /api/documents/:id 按需加载） */
  if (p === '/api/documents' && method === 'GET') {
    const kbId = String(url.searchParams.get('kbId') || '');
    const folderId = String(url.searchParams.get('folderId') || '');
    const q = String(url.searchParams.get('q') || '').toLowerCase();
    const limit = Math.max(1, Math.min(Number(url.searchParams.get('limit') || 100), 200));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    let rows = state.documents.filter(d => !d.deleted && docInTeam(d));
    if (kbId) rows = rows.filter(d => d.kb_id === kbId);
    if (folderId) rows = rows.filter(d => d.folder_id === folderId);
    if (q) rows = rows.filter(d => String(d.title||'').toLowerCase().includes(q) || (d.tags||[]).some(t => String(t).toLowerCase().includes(q)));
    rows.sort((a,b) => String(b.updated_at||'').localeCompare(String(a.updated_at||'')));
    const total = rows.length;
    const page = rows.slice(offset, offset + limit).map(d => {
      const o = { ...d }; delete o.content; o.excerpt = String(d.content||'').slice(0,120); return o;
    });
    return send(res, 200, { rows:page, total, limit, offset, hasMore: offset + page.length < total });
  }
  if (p === '/api/documents' && method === 'POST') {
    const kbId = body.kbId || (state.kbs.find(k => k.team_id === activeTeamId) || {}).kb_id;
    if (!kbId || !kbInTeam(kbId)) return send(res, 403, { error:'无权在该知识库中创建文档' });
    const id = uid('d');
    state.documents.push({ doc_id:id, title:body.title||'未命名文档', content:body.content||'', tags:body.tags||[], favorite:false, deleted:false, version:1, kb_id:kbId, folder_id:body.folderId||'', creator_id:me.user_id, updated_at:now() });
    logAction(me,'创建文档',body.title); persist(); return send(res, 201, { docId:id });
  }
  let m = p.match(/^\/api\/documents\/([^/]+)\/favorite$/);
  if (m && method === 'POST') {
    const d = state.documents.find(x=>x.doc_id===m[1]); if(!d) return send(res,404,{error:'文档不存在'});
    if (!docInTeam(d)) return send(res, 403, { error:'无权访问其他团队的文档' });
    d.favorite = !d.favorite; persist(); return send(res, 200, { favorite:d.favorite });
  }
  m = p.match(/^\/api\/documents\/([^/]+)\/restore$/);
  if (m && method === 'POST') {
    const d = state.documents.find(x=>x.doc_id===m[1]); if(!d) return send(res,404,{error:'文档不存在'});
    if (!docInTeam(d)) return send(res, 403, { error:'无权访问其他团队的文档' });
    d.deleted = false; persist(); return send(res, 200, { ok:true });
  }
  m = p.match(/^\/api\/documents\/([^/]+)\/share$/);
  if (m && method === 'GET') {
    const d = state.documents.find(x=>x.doc_id===m[1]); if(!d) return send(res,404,{error:'文档不存在'});
    if (!d.share_token) { d.share_token = uid('s'); persist(); }
    return send(res, 200, { token:d.share_token });
  }
  if (p.startsWith('/api/share/') && method === 'GET') {
    const token = p.slice('/api/share/'.length);
    const d = state.documents.find(x=>x.share_token===token && !x.deleted);
    return d ? send(res,200,{ title:d.title, content:d.content, version:d.version, owner:userName(d.kb_id?'u1':'') }) : send(res,404,{error:'分享不存在或已失效'});
  }
  m = p.match(/^\/api\/documents\/([^/]+)\/summary$/);
  if (m && method === 'GET') {
    const d = state.documents.find(x=>x.doc_id===m[1]); if(!d) return send(res,404,{error:'文档不存在'});
    return send(res, 200, { summary: summarize(d.content, 3), tags: (d.tags||[]).concat(classifyTask(d.title)).filter((v,i,a)=>a.indexOf(v)===i) });
  }
  m = p.match(/^\/api\/documents\/([^/]+)$/);
  if (m && method === 'GET') {
    const d = state.documents.find(x => x.doc_id === m[1]);
    if (!d) return send(res, 404, { error:'文档不存在' });
    if (!docInTeam(d)) return send(res, 403, { error:'无权访问其他团队的文档' });
    return send(res, 200, { doc:d });
  }
  if (m && method === 'PUT') {
    const d = state.documents.find(x=>x.doc_id===m[1]);
    if (!d) return send(res, 404, { error:'文档不存在' });
    if (!docInTeam(d)) return send(res, 403, { error:'无权访问其他团队的文档' });
    const contentChanged = body.title !== undefined || body.content !== undefined || body.tags !== undefined;
    if (body.title !== undefined) d.title = body.title;
    if (body.content !== undefined) d.content = body.content;
    if (body.tags !== undefined) d.tags = body.tags;
    if (body.folderId !== undefined) d.folder_id = body.folderId || '';
    if (body.kbId !== undefined) d.kb_id = body.kbId || d.kb_id;
    if (contentChanged) d.version++;
    d.updated_at = now();
    logAction(me, contentChanged ? '编辑文档' : '调整文档位置', d.title); persist();
    return send(res, 200, { ok:true, version:d.version });
  }
  if (m && method === 'DELETE') {
    const d = state.documents.find(x=>x.doc_id===m[1]);
    if (d && !docInTeam(d)) return send(res, 403, { error:'无权访问其他团队的文档' });
    if (d) { d.deleted = true; logAction(me,'删除文档',d.title); persist(); }
    return send(res, 200, { ok:true });
  }

  /* ===== 任务（归属项目，继承团队边界；创建/审核权归团队管理员与项目创建者） ===== */
  const taskProject = (t) => projectOf(t.project_id) || null;
  if (p === '/api/tasks' && method === 'POST') {
    const pr = projectOf(body.projectId || ((state.projects.find(x => x.team_id === activeTeamId) || {}).project_id) || '');
    if (!pr || pr.team_id !== activeTeamId) return send(res, 403, { error:'项目不存在或不属于当前团队' });
    if (!canManageProject(me, pr)) return send(res, 403, { error:'只有项目负责人、项目管理员或团队管理员可以创建任务' });
    const title = String(body.title || '').trim();
    if (!title) return send(res, 400, { error:'任务标题不能为空' });
    const id = uid('t');
    state.tasks.push({ task_id:id, title, status:'待领取', priority:body.priority||'中', deadline:body.deadline||'', owner_id:'', project_id:pr.project_id, doc_ref:body.docRef||'', subtasks:[], category:classifyTask(title), created_at:now() });
    logAction(me,'创建任务',title); persist(); return send(res, 201, { taskId:id });
  }
  m = p.match(/^\/api\/tasks\/([^/]+)\/subtasks$/);
  if (m && method === 'POST') {
    const t = state.tasks.find(x=>x.task_id===m[1]); if(!t) return send(res,404,{error:'任务不存在'});
    const pr = taskProject(t); if (!pr || pr.team_id !== activeTeamId) return send(res, 403, { error:'无权操作其他团队的任务' });
    t.subtasks = t.subtasks||[]; t.subtasks.push({ id:uid('st'), title:body.title, done:false });
    persist(); return send(res, 201, { ok:true });
  }
  m = p.match(/^\/api\/tasks\/([^/]+)\/subtasks\/([^/]+)$/);
  if (m && method === 'POST') {
    const t = state.tasks.find(x=>x.task_id===m[1]); if(!t) return send(res,404,{error:'任务不存在'});
    const pr = taskProject(t); if (!pr || pr.team_id !== activeTeamId) return send(res, 403, { error:'无权操作其他团队的任务' });
    const s = (t.subtasks||[]).find(x=>x.id===m[2]); if(!s) return send(res,404,{error:'子任务不存在'});
    s.done = !s.done; persist(); return send(res, 200, { done:s.done });
  }
  m = p.match(/^\/api\/tasks\/([^/]+)\/(claim|submit|review)$/);
  if (m && method === 'POST') {
    const t = state.tasks.find(x=>x.task_id===m[1]);
    if (!t) return send(res, 404, { error:'任务不存在' });
    const pr = taskProject(t); if (!pr || pr.team_id !== activeTeamId) return send(res, 403, { error:'无权操作其他团队的任务' });
    if (m[2] === 'claim') {
      if (t.owner_id) return send(res, 400, { error:'任务已被领取' });
      if (!canManageProject(me, pr) && !(pr.members || []).includes(me.user_id)) return send(res, 403, { error:'只有项目成员可以领取任务' });
      t.owner_id = me.user_id; t.status = '进行中'; notify(me.user_id, `你领取了任务「${t.title}」`, 'task'); logAction(me,'领取任务',t.title);
    } else if (m[2] === 'submit') {
      if (t.owner_id !== me.user_id) return send(res, 403, { error:'只能提交自己的任务' });
      t.status = '已完成'; t.done_at = now();
      const reviewers = new Set([pr.creator_id, ...((pr.admins) || []), (teamById(pr.team_id) || {}).owner_id, ...(((teamById(pr.team_id) || {}).admins) || [])].filter(Boolean));
      reviewers.forEach(id => { if (id !== me.user_id) notify(id, `${me.name} 提交了任务「${t.title}」，请审核`, 'task'); });
      logAction(me,'提交任务',t.title);
    } else if (m[2] === 'review') {
      if (!canManageProject(me, pr)) return send(res, 403, { error:'只有项目负责人、项目管理员或团队管理员可以审核' });
      if (t.owner_id) notify(t.owner_id, `任务「${t.title}」已通过审核：${body.comment||'已完成'}`, 'task'); logAction(me,'审核任务',t.title);
    }
    persist(); return send(res, 200, { ok:true });
  }

  /* ===== 圈子与动态（按团队隔离，圈子管理权归团队管理员） ===== */
  if (p === '/api/posts' && method === 'POST') {
    const circle = state.circles.find(c => c.circle_id === (body.circleId || '') && c.team_id === activeTeamId)
      || (!body.circleId ? state.circles.find(c => c.team_id === activeTeamId && (c.members || []).includes(me.user_id)) : null);
    if (!circle) return send(res, 403, { error:'圈子不存在或不属于当前团队' });
    const content = String(body.content || '').trim();
    if (!content) return send(res, 400, { error:'动态内容不能为空' });
    const id = uid('ps');
    const mentions = Array.isArray(body.mentions) ? body.mentions : [];
    state.posts.push({ post_id:id, content, time:now(), circle_id:circle.circle_id, user_id:me.user_id, topic:body.topic||'general', images:Array.isArray(body.images)?body.images:[], mentions, created_at:now() });
    (circle.members || []).filter(uid2 => uid2 !== me.user_id).forEach(uid2 => notify(uid2, `${me.name} 在「${circle.name}」发布了新动态`, 'community'));
    mentions.forEach(uid2=>notify(uid2, `${me.name} 在动态中 @了你`, 'mention'));
    logAction(me,'发布动态'); persist(); return send(res, 201, { postId:id });
  }
  if (p === '/api/circles' && method === 'POST') {
    if (!activeTeam) return send(res, 400, { error:'请先创建或加入一个团队' });
    if (!teamAdmin(me, activeTeamId)) return send(res, 403, { error:'只有团队创建者或管理员可以创建圈子' });
    const name = String(body.name || '').trim();
    if (!name) return send(res, 400, { error:'圈子名称不能为空' });
    const id = uid('c');
    state.circles.push({ circle_id:id, team_id:activeTeamId, name, owner_id:me.user_id, admins:[], members:[me.user_id], topics:['general'] });
    persist(); return send(res, 201, { circleId:id });
  }
  m = p.match(/^\/api\/circles\/([^/]+)\/join$/);
  if (m && method === 'POST') {
    const c = state.circles.find(x=>x.circle_id===m[1]); if(!c) return send(res,404,{error:'圈子不存在'});
    if (c.team_id !== activeTeamId) return send(res, 403, { error:'无权加入其他团队的圈子' });
    c.members = c.members||[]; if(!c.members.includes(me.user_id)) c.members.push(me.user_id);
    persist(); return send(res, 200, { ok:true });
  }
  m = p.match(/^\/api\/posts\/([^/]+)\/like$/);
  if (m && method === 'POST') {
    const i = state.likes.findIndex(l=>l.post_id===m[1]&&l.user_id===me.user_id);
    if (i>=0) state.likes.splice(i,1); else state.likes.push({ post_id:m[1], user_id:me.user_id });
    persist();
    return send(res, 200, { ok:true, liked:i<0, count: state.likes.filter(l=>l.post_id===m[1]).length });
  }
  m = p.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (m && method === 'POST') {
    const content = String(body.content||'').trim();
    if (!content) return send(res, 400, { error:'评论不能为空' });
    const post = state.posts.find(x=>x.post_id===m[1]);
    if (!post) return send(res, 404, { error:'动态不存在' });
    let parent = String(body.parentId||'');
    if (parent && !state.comments.find(c=>c.comment_id===parent && c.post_id===m[1])) parent = '';
    const c = { comment_id:uid('cm'), post_id:m[1], user_id:me.user_id, content:content.slice(0,500), parent_id:parent, created_at:now() };
    state.comments.push(c);
    if (post.user_id !== me.user_id) notify(post.user_id, `${me.name} 评论了你的动态：${content.slice(0,20)}`, 'community');
    if (parent) { const pc = state.comments.find(x=>x.comment_id===parent); if (pc && pc.user_id !== me.user_id && pc.user_id !== post.user_id) notify(pc.user_id, `${me.name} 回复了你的评论`, 'community'); }
    persist(); return send(res, 201, { ok:true, commentId:c.comment_id });
  }
  m = p.match(/^\/api\/comments\/([^/]+)$/);
  if (m && method === 'DELETE') {
    const c = state.comments.find(x=>x.comment_id===m[1]);
    if (!c) return send(res, 404, { error:'评论不存在' });
    const post0 = state.posts.find(x => x.post_id === c.post_id) || {};
    const circle0 = state.circles.find(x => x.circle_id === post0.circle_id) || {};
    const canDel = c.user_id === me.user_id || post0.user_id === me.user_id || isSuper(me) || teamAdmin(me, circle0.team_id);
    if (!canDel) return send(res, 403, { error:'只能删除自己的评论' });
    const ids = [c.comment_id];
    state.comments.filter(x=>x.parent_id===c.comment_id).forEach(x=>ids.push(x.comment_id));
    state.comments = state.comments.filter(x=>!ids.includes(x.comment_id));
    persist(); return send(res, 200, { ok:true });
  }

  /* ===== 账号目录（按账号精确查找，用于团队管理员邀请已有用户加入本团队） ===== */
  if (p === '/api/users/lookup' && method === 'GET') {
    const account = String(url.searchParams.get('account') || '').trim();
    if (!account) return send(res, 400, { error:'请输入要查找的账号' });
    const u = state.users.find(x => x.account === account);
    if (!u) return send(res, 404, { error:'未找到该账号的用户' });
    return send(res, 200, { user: publicUser(u) });
  }

  /* ===== 成员管理：账号增删改仅超级管理员；团队管理员只管理自己团队的成员 ===== */
  if (p === '/api/members' && method === 'GET') {
    const rows0 = isSuper(me) ? state.users : (activeTeam ? visibleUsersOfTeam(activeTeamId) : state.users.filter(u => u.user_id === me.user_id));
    const tPids = new Set(teamProjectIds(activeTeamId)), tKids = new Set(teamKbIds(activeTeamId));
    const tCids = new Set(state.circles.filter(c => c.team_id === activeTeamId).map(c => c.circle_id));
    const rows = rows0.map(u => ({
      ...publicUser(u),
      taskCount: state.tasks.filter(t => t.owner_id === u.user_id && tPids.has(t.project_id)).length,
      doneTaskCount: state.tasks.filter(t => t.owner_id === u.user_id && tPids.has(t.project_id) && t.status === '已完成').length,
      docCount: state.documents.filter(d => !d.deleted && d.creator_id === u.user_id && tKids.has(d.kb_id)).length,
      postCount: state.posts.filter(x => x.user_id === u.user_id && tCids.has(x.circle_id)).length,
      projects: state.projects.filter(pr => pr.team_id === activeTeamId && (pr.members || []).includes(u.user_id)).map(pr => pr.project_id),
      teams: state.teams.filter(t => (t.members || []).includes(u.user_id)).map(t => ({ team_id:t.team_id, name:t.name, role:t.owner_id === u.user_id ? 'owner' : ((t.admins || []).includes(u.user_id) ? 'admin' : 'member') })),
      teamRole: activeTeam ? (activeTeam.owner_id === u.user_id ? 'owner' : ((activeTeam.admins || []).includes(u.user_id) ? 'admin' : ((activeTeam.members || []).includes(u.user_id) ? 'member' : ''))) : '',
      duty: activeTeam ? ((activeTeam.duties || {})[u.user_id] || '') : '',
      online: !!state.sessions.find(s => s.user_id === u.user_id && (!s.expires || s.expires > Date.now()))
    }));
    return send(res, 200, { rows, projects: state.projects.filter(pr => pr.team_id === activeTeamId).map(pr => ({
        ...pr, admins: pr.admins || [], myRole: projectRole(me, pr), canManage: canManageProject(me, pr), canAdmin: canAdminProject(me, pr)
      })), meId: me.user_id, meRole: me.role,
      isSuper: isSuper(me), canManageTeam: teamAdmin(me, activeTeamId),
      canSetTeamAdmin: !!activeTeam && (isSuper(me) || activeTeam.owner_id === me.user_id),
      myTeamRole: activeTeam ? teamRole(me, activeTeamId) : '',
      team: activeTeam ? teamSummary(activeTeam, me) : null, teams: teamsOf(me).map(t => teamSummary(t, me)) });
  }
  /* 成员工作明细：该成员在本团队内全部已完成 / 未完成任务，按项目分类 */
  const mw = p.match(/^\/api\/members\/([^/]+)\/work$/);
  if (mw && method === 'GET') {
    if (!activeTeam) return send(res, 400, { error:'请先选择团队' });
    const target = state.users.find(u => u.user_id === mw[1]);
    if (!target) return send(res, 404, { error:'成员不存在' });
    if (!(activeTeam.members || []).includes(target.user_id)) return send(res, 403, { error:'该成员不在当前团队' });
    const prs = state.projects.filter(pr => pr.team_id === activeTeamId);
    const groups = prs.map(pr => {
      const tasks = state.tasks.filter(t => t.project_id === pr.project_id && t.owner_id === target.user_id);
      const done = tasks.filter(t => t.status === '已完成');
      const undone = tasks.filter(t => t.status !== '已完成');
      return { project_id:pr.project_id, name:pr.name, status:pr.status || '进行中', creator_id:pr.creator_id || '', isMember:(pr.members || []).includes(target.user_id), done, undone };
    }).filter(g => g.done.length || g.undone.length || g.isMember);
    const doneCount = groups.reduce((s, g) => s + g.done.length, 0);
    const undoneCount = groups.reduce((s, g) => s + g.undone.length, 0);
    const role = activeTeam.owner_id === target.user_id ? 'owner' : ((activeTeam.admins || []).includes(target.user_id) ? 'admin' : 'member');
    return send(res, 200, {
      user: publicUser(target), teamRole: role, team: teamSummary(activeTeam, me), projects: groups,
      summary: { done: doneCount, undone: undoneCount, total: doneCount + undoneCount, projectCount: groups.filter(g => g.done.length + g.undone.length).length }
    });
  }
  if (p === '/api/members' && method === 'POST') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以创建账号' });
    const { name, account, password } = body;
    if (!name || !account || !password) return send(res, 400, { error:'姓名、账号、初始密码都不能为空' });
    if (String(account).length < 3) return send(res, 400, { error:'账号至少 3 个字符' });
    if (state.users.some(x => x.account === account)) return send(res, 409, { error:'账号已存在' });
    const salt = crypto.randomBytes(8).toString('hex'), id = uid('u');
    const u = { user_id:id, name:String(name).trim(), account:String(account).trim(), password_hash:hashPassword(password, salt), salt,
      role:'user', title:body.title||'', status:'在职', last_team_id:'', color:['#3b6ef5','#1aa874','#a855f7','#f0a020','#e5484d','#0b78d0'][state.users.length % 6],
      bio:body.bio||'', preferences:{}, created_at:now() };
    state.users.push(u);
    if (body.teamId) {
      const tm = teamById(body.teamId);
      if (tm) {
        tm.members = tm.members || [];
        if (!tm.members.includes(id)) {
          tm.members.push(id);
          /* 创建账号并加入团队时，岗位 / 分工同时写入该团队成员分工 */
          if (body.title) { tm.duties = tm.duties || {}; tm.duties[id] = String(body.title).trim().slice(0, 30); }
          syncTeamGroups(tm);
          addChatSystemMessage(ensureTeamGroup(tm), `${u.name} 加入了团队`);
        }
      }
    }
    logAction(me,'创建账号', u.name); persist();
    return send(res, 201, { user: publicUser(u), initPassword: password });
  }
  const mm = p.match(/^\/api\/members\/([^/]+)(\/reset-password)?$/);
  if (mm && method === 'PUT') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以修改账号信息' });
    const u = state.users.find(x => x.user_id === mm[1]);
    if (!u) return send(res, 404, { error:'成员不存在' });
    /* 角色固定：全站仅保留一个超级管理员，其余均为普通用户，不接受接口提升权限 */
    if (body.role !== undefined && body.role !== u.role) return send(res, 400, { error:'系统只保留一个超级管理员，不能在此调整角色，请通过团队管理员设置授权' });
    if (body.title !== undefined) u.title = String(body.title).slice(0, 30);
    if (body.bio !== undefined) u.bio = String(body.bio).slice(0, 120);
    /* 超级管理员可直接指定初始/新密码（便于批量初始化演示账号） */
    if (body.password !== undefined) {
      const pwd = String(body.password || '');
      if (pwd.length < 6) return send(res, 400, { error:'密码至少 6 位' });
      u.salt = crypto.randomBytes(8).toString('hex');
      u.password_hash = hashPassword(pwd, u.salt);
      state.sessions = state.sessions.filter(s => s.user_id !== u.user_id);
    }
    if (body.status !== undefined) {
      const st = body.status === '停用' ? '停用' : '在职';
      if (u.role === 'super' && st === '停用') return send(res, 400, { error:'超级管理员账号不能被停用' });
      u.status = st;
      if (st === '停用') state.sessions = state.sessions.filter(s => s.user_id !== u.user_id);
    }
    logAction(me,'修改成员', u.name); persist();
    return send(res, 200, { ok:true, user: publicUser(u) });
  }
  if (mm && mm[2] && method === 'POST') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以重置密码' });
    const u = state.users.find(x => x.user_id === mm[1]);
    if (!u) return send(res, 404, { error:'成员不存在' });
    const pwd = String(crypto.randomBytes(3).toString('hex'));
    u.salt = crypto.randomBytes(8).toString('hex');
    u.password_hash = hashPassword(pwd, u.salt);
    state.sessions = state.sessions.filter(s => s.user_id !== u.user_id);
    logAction(me,'重置密码', u.name); persist();
    return send(res, 200, { ok:true, password: pwd });
  }
  if (mm && !mm[2] && method === 'DELETE') {
    if (!isSuper(me)) return send(res, 403, { error:'只有超级管理员可以删除账号' });
    if (mm[1] === me.user_id) return send(res, 400, { error:'不能删除自己' });
    const u = state.users.find(x => x.user_id === mm[1]);
    if (!u) return send(res, 404, { error:'成员不存在' });
    if (u.role === 'super') return send(res, 400, { error:'超级管理员账号不能删除' });
    /* 该用户创建的团队移交超级管理员 */
    const sup = superUser();
    state.teams.forEach(t => {
      t.members = (t.members || []).filter(id => id !== u.user_id);
      t.admins = (t.admins || []).filter(id => id !== u.user_id);
      if (t.owner_id === u.user_id && sup) { t.owner_id = sup.user_id; if (!t.members.includes(sup.user_id)) t.members.push(sup.user_id); }
    });
    state.users = state.users.filter(x => x.user_id !== u.user_id);
    state.sessions = state.sessions.filter(s => s.user_id !== u.user_id);
    state.tasks.filter(t => t.owner_id === u.user_id).forEach(t => { t.owner_id = ''; if (t.status === '进行中') t.status = '待领取'; });
    state.projects.forEach(pr => {
      pr.members = (pr.members || []).filter(id => id !== u.user_id);
      pr.admins = (pr.admins || []).filter(id => id !== u.user_id);
      /* 项目负责人账号被删除：项目移交给所在团队负责人（团队不存在时移交超级管理员） */
      if (pr.creator_id === u.user_id) {
        const tk = state.teams.find(t => t.team_id === pr.team_id);
        const newOwner = (tk && tk.owner_id && tk.owner_id !== u.user_id) ? tk.owner_id : (sup ? sup.user_id : '');
        pr.creator_id = newOwner;
        if (newOwner && !pr.members.includes(newOwner)) pr.members.push(newOwner);
      }
      pr.admins = pr.admins.filter(id => (pr.members || []).includes(id) && id !== pr.creator_id);
    });
    state.chats.forEach(c => { c.members = (c.members || []).filter(id => id !== u.user_id); c.admins = (c.admins || []).filter(id => id !== u.user_id); });
    state.circles.forEach(c => { c.members = (c.members || []).filter(id => id !== u.user_id); });
    state.teams.forEach(t => syncTeamGroups(t));
    logAction(me,'删除账号', u.name); persist();
    return send(res, 200, { ok:true });
  }
  /* 项目成员分配：超级管理员 / 团队负责人与管理员 / 项目负责人 / 项目管理员可调整，且只能选本团队成员 */
  m = p.match(/^\/api\/projects\/([^/]+)\/members$/);
  if (m && method === 'PUT') {
    const pr = state.projects.find(x => x.project_id === m[1]);
    if (!pr) return send(res, 404, { error:'项目不存在' });
    if (pr.team_id !== activeTeamId && !isSuper(me)) return send(res, 403, { error:'无权管理其他团队的项目' });
    if (!canManageProject(me, pr)) return send(res, 403, { error:'只有项目负责人、项目管理员或团队管理员可以调整项目成员' });
    const team = teamById(pr.team_id) || { members: [] };
    const before = new Set(pr.members || []);
    pr.members = Array.isArray(body.userIds) ? body.userIds.filter(id => (team.members || []).includes(id)) : [];
    if (pr.creator_id && !pr.members.includes(pr.creator_id) && (team.members || []).includes(pr.creator_id)) pr.members.push(pr.creator_id);
    pr.admins = (pr.admins || []).filter(id => pr.members.includes(id) && id !== pr.creator_id);
    const added = pr.members.filter(id => !before.has(id));
    const pg = syncProjectGroup(pr); /* 项目群成员随项目成员自动同步 */
    if (added.length) addChatSystemMessage(pg, `${added.map(userName).join('、')} 加入了项目群`);
    logAction(me,'调整项目成员', pr.name); persist();
    return send(res, 200, { ok:true, members: pr.members, admins: pr.admins });
  }
  /* 项目管理员任免（V5.4）：支持单个 { userId, action:'add'|'remove' } 或批量 { userIds:[...] }（覆盖式）
     有权者：超级管理员 / 团队负责人与管理员 / 项目负责人；项目管理员不能任免其他管理员 */
  m = p.match(/^\/api\/projects\/([^/]+)\/admins$/);
  if (m && method === 'POST') {
    const pr = state.projects.find(x => x.project_id === m[1]);
    if (!pr) return send(res, 404, { error:'项目不存在' });
    if (pr.team_id !== activeTeamId && !isSuper(me)) return send(res, 403, { error:'无权管理其他团队的项目' });
    if (!canAdminProject(me, pr)) return send(res, 403, { error:'只有项目负责人、团队管理员或超级管理员可以任免项目管理员' });
    const team = teamById(pr.team_id) || { members: [] };
    const allow = new Set([...(pr.members || []), pr.creator_id].filter(id => id && ((team.members || []).includes(id) || id === pr.creator_id)));
    pr.admins = Array.isArray(pr.admins) ? pr.admins : [];
    if (Array.isArray(body.userIds)) {
      const next = [...new Set(body.userIds.map(String))].filter(id => allow.has(id) && id !== pr.creator_id);
      const added = next.filter(id => !pr.admins.includes(id));
      const removed = pr.admins.filter(id => !next.includes(id));
      pr.admins = next;
      if (added.length || removed.length) logAction(me, '调整项目管理员', pr.name);
    } else {
      const uid2 = String(body.userId || '');
      if (!uid2 || !allow.has(uid2)) return send(res, 400, { error:'只能设置项目成员为项目管理员' });
      if (uid2 === pr.creator_id) return send(res, 400, { error:'项目负责人已拥有全部项目管理权限' });
      if (body.action === 'remove') pr.admins = pr.admins.filter(id => id !== uid2);
      else if (!pr.admins.includes(uid2)) pr.admins.push(uid2);
      logAction(me, '设置项目管理员', `${pr.name} · ${userName(uid2)}`);
    }
    persist();
    return send(res, 200, { ok:true, admins: pr.admins, project: { ...pr, myRole: projectRole(me, pr), canManage: canManageProject(me, pr), canAdmin: canAdminProject(me, pr) } });
  }
  /* 项目信息修改：超级管理员 / 团队管理员 / 项目负责人 / 项目管理员 */
  m = p.match(/^\/api\/projects\/([^/]+)$/);
  if (m && method === 'PUT') {
    const pr = state.projects.find(x => x.project_id === m[1]);
    if (!pr) return send(res, 404, { error:'项目不存在' });
    if (!canManageProject(me, pr)) return send(res, 403, { error:'只有项目负责人、项目管理员或团队管理员可以修改项目' });
    if (body.name !== undefined) { const n = String(body.name).trim(); if (!n) return send(res, 400, { error:'项目名称不能为空' }); pr.name = n.slice(0, 60); }
    if (body.status !== undefined) pr.status = String(body.status || '进行中').slice(0, 20);
    syncProjectGroup(pr); /* 项目群名称随项目同步 */
    logAction(me,'修改项目',pr.name); persist();
    return send(res, 200, { ok:true });
  }
  if (m && method === 'DELETE') {
    const pr = state.projects.find(x => x.project_id === m[1]);
    if (!pr) return send(res, 404, { error:'项目不存在' });
    /* 删除项目属于项目治理权：仅超级管理员 / 团队负责人与管理员 / 项目负责人 */
    if (!canAdminProject(me, pr)) return send(res, 403, { error:'只有项目负责人、团队管理员或超级管理员可以删除项目' });
    state.tasks = state.tasks.filter(t => t.project_id !== pr.project_id);
    const dropPg = state.chats.filter(c => c.kind === 'project' && c.project_id === pr.project_id).map(c => c.chat_id);
    if (dropPg.length) { dropMessages(m => dropPg.includes(m.chat_id)); state.chats = state.chats.filter(c => !dropPg.includes(c.chat_id)); }
    state.projects = state.projects.filter(x => x.project_id !== pr.project_id);
    logAction(me,'删除项目',pr.name); persist();
    return send(res, 200, { ok:true });
  }

  /* ===== 即时通讯（群聊归属团队；群管理权仅限群主与群管理员） ===== */
  /* 通讯录：当前团队所有成员即自动成为联系人（无需手动加好友），并附带已有私聊会话 */
  if (p === '/api/contacts' && method === 'GET') {
    if (!activeTeam) return send(res, 200, { team:null, rows: [] });
    const onlineSet = new Set(state.sessions.filter(s => !s.expires || s.expires > Date.now()).map(s => s.user_id));
    const rows = visibleUsersOfTeam(activeTeamId).filter(u => u.user_id !== me.user_id).map(u => {
      const direct = state.chats.find(c => c.chat_type === 'direct' && c.team_id === activeTeamId && (c.members || []).includes(me.user_id) && (c.members || []).includes(u.user_id));
      return { ...publicUser(u), teamRole: teamRole(u, activeTeamId), duty: (activeTeam.duties || {})[u.user_id] || '', online: onlineSet.has(u.user_id), chatId: direct ? direct.chat_id : '' };
    });
    return send(res, 200, { team: { team_id:activeTeam.team_id, name:activeTeam.name }, rows });
  }
  const chatVisibleInTeam = (c) => (c.members || []).includes(me.user_id) && (c.chat_type === 'group' ? c.team_id === activeTeamId : (c.team_id === activeTeamId || !c.team_id));
  if (p === '/api/chats' && method === 'GET') {
    const rows = state.chats.filter(chatVisibleInTeam).map(c => chatSummary(c, me.user_id));
    return send(res, 200, { rows });
  }
  if (p === '/api/chats' && method === 'POST') {
    const type = body.chatType === 'direct' ? 'direct' : 'group';
    const teamUserIds = new Set(activeTeam ? (activeTeam.members || []) : []);
    let memberIds = Array.isArray(body.memberIds) ? body.memberIds.filter(id => teamUserIds.has(id)) : [];
    if (!memberIds.includes(me.user_id)) memberIds.push(me.user_id);
    if (type === 'direct') {
      if (memberIds.length !== 2) return send(res, 400, { error:'私聊需要选择一位同团队成员' });
      const exist = state.chats.find(c => c.chat_type === 'direct' && c.team_id === activeTeamId && (c.members || []).length === 2 && memberIds.every(id => c.members.includes(id)));
      if (exist) return send(res, 200, { chatId: exist.chat_id, existed: true });
    } else {
      if (!activeTeam) return send(res, 400, { error:'请先创建或加入一个团队' });
      if (memberIds.length < 2) return send(res, 400, { error:'群聊至少需要 2 位同团队成员' });
    }
    const id = uid('ch');
    state.chats.push({ chat_id:id, team_id:activeTeamId, chat_type:type, kind:'', name:type === 'group' ? (String(body.name||'').trim() || '新建群聊') : '', owner_id:me.user_id, admins:[], members:memberIds, created_at:now(), ts:Date.now() });
    logAction(me, type === 'group' ? '创建群聊' : '发起私聊', body.name || ''); persist();
    return send(res, 201, { chatId:id });
  }
  const cm = p.match(/^\/api\/chats\/([^/]+)(\/messages|\/read|\/members|\/admins|\/rtc-event)?(\/([^/]+))?$/);
  if (cm) {
    const chat = state.chats.find(c => c.chat_id === cm[1]);
    const mine = chat && (chat.members || []).includes(me.user_id);
    if (chat && chat.team_id && chat.team_id !== activeTeamId && !isSuper(me)) return send(res, 403, { error:'无权访问其他团队的会话' });
    if (cm[2] === '/messages' && !cm[4] && method === 'GET') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      const after = Number(url.searchParams.get('after') || 0);
      const before = Number(url.searchParams.get('before') || 0);
      const limit = Math.max(0, Math.min(Number(url.searchParams.get('limit') || 0), 200));
      let rows = state.messages.filter(x => x.chat_id === chat.chat_id && (x.ts || 0) > after && (!before || (x.ts || 0) < before)).sort((a,b)=>(a.ts||0)-(b.ts||0));
      const total = rows.length;
      /* 不传 limit 时保持原行为（兼容旧客户端）；传 limit 时按游标分页 */
      const hasMore = limit > 0 && total > limit;
      if (limit > 0) rows = hasMore ? rows.slice(total - limit) : rows;
      const nextCursor = rows.length ? rows[0].ts : 0;
      return send(res, 200, { rows, chat: { ...chat, title: chatTitle(chat, me), isAdmin: chatAdmin(me, chat), isOwner: chat.owner_id === me.user_id }, total, hasMore, nextCursor });
    }
    if (cm[2] === '/messages' && !cm[4] && method === 'POST') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      const content = String(body.content || '').trim();
      const images = Array.isArray(body.images) ? body.images : [];
      const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 5).map(a => ({
        url:String(a.url||''), name:String(a.name||'文件').slice(0,80), size:Number(a.size||0),
        mime:String(a.mime||'application/octet-stream')
      })).filter(a => a.url) : [];
      const duration = Math.max(0, Math.min(600, Number(body.duration||0)));
      if (!content && !images.length && !attachments.length) return send(res, 400, { error:'消息不能为空' });
      if (content.length > 2000) return send(res, 400, { error:'单条消息不能超过 2000 字' });
      const kind = body.msgType || (attachments.length && attachments[0].mime.startsWith('audio/') ? 'audio' : attachments.length ? 'file' : images.length && !content ? 'image' : 'text');
      /* 同一会话内时间戳严格递增：多人并发发送可能落在同一毫秒，若 ts 相同，
         客户端用 ?after=<最后一条 ts> 增量拉取会漏掉同毫秒的后续消息 */
      let lastTs = 0;
      for (const x of state.messages) { if (x.chat_id === chat.chat_id && (x.ts || 0) > lastTs) lastTs = x.ts; }
      const msgTs = nextChatTs(chat.chat_id);
      const msg = { msg_id:uid('mg'), chat_id:chat.chat_id, user_id:me.user_id, msg_type:kind,
        content:content.slice(0, 2000), images, attachments, duration, ts:msgTs, created_at:now(), read_by:[me.user_id] };
      state.messages.push(msg); store.mark('messages', msg.msg_id); chat.ts = msg.ts;
      /* 私聊与 @ 提及才推送通知，避免群聊刷屏 */
      const others = (chat.members || []).filter(id => id !== me.user_id);
      if (chat.chat_type === 'direct') others.forEach(id => notify(id, `${me.name} 给你发来一条私聊消息`, 'chat'));
      else if (/@\s*\S+/.test(content)) others.filter(id => content.includes('@' + userName(id))).forEach(id => notify(id, `${me.name} 在群聊「${chat.name}」@了你`, 'mention'));
      logAction(me, '发送消息', chatTitle(chat, me)); persist();
      realtime.emitTo(chat.members, 'message', { chatId: chat.chat_id, message: msg });
      return send(res, 201, { message: msg });
    }
    if (cm[2] === '/messages' && cm[4] && method === 'DELETE') {
      const msg = state.messages.find(x => x.msg_id === cm[4] && x.chat_id === cm[1]);
      if (!msg) return send(res, 404, { error:'消息不存在' });
      if (msg.user_id !== me.user_id && !chatAdmin(me, chat)) return send(res, 403, { error:'只能撤回自己的消息，群主或群管理员可撤回群内消息' });
      dropMessages(x => x.msg_id === msg.msg_id);
      persist(); realtime.emitTo(chat.members, 'message-deleted', { chatId: chat.chat_id, msgId: msg.msg_id });
      return send(res, 200, { ok:true });
    }
    if (cm[2] === '/read' && method === 'POST') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      /* 前端传的 upto 是"此刻"（Date.now）或会话最后一条 ts。由于同一会话 ts 严格递增，
         并发高峰时最新消息 ts 可能比 Date.now 略大几毫秒，故"此刻"语义下按全部已存在消息标记已读 */
      const raw = body.upto !== undefined ? Number(body.upto || 0) : Date.now();
      const upto = raw >= Date.now() - 5000 ? Infinity : raw;
      state.messages.filter(x => x.chat_id === chat.chat_id && x.user_id !== me.user_id && (x.ts || 0) <= upto)
        .forEach(x => { x.read_by = x.read_by || []; if (!x.read_by.includes(me.user_id)) { x.read_by.push(me.user_id); store.mark('messages', x.msg_id); } });
      persist(); return send(res, 200, { ok:true });
    }
    if (cm[2] === '/members' && method === 'POST') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      if (chat.chat_type !== 'group') return send(res, 400, { error:'私聊不能添加成员' });
      if (chat.kind === 'team') return send(res, 400, { error:'团队大群的成员由团队成员自动同步，请到团队管理中添加或移出成员' });
      if (chat.kind === 'project') return send(res, 400, { error:'项目群的成员由项目成员自动同步，请到项目成员中调整' });
      if (!chatAdmin(me, chat)) return send(res, 403, { error:'只有群主或群管理员可以添加成员' });
      const team = teamById(chat.team_id) || { members: [] };
      const ids = Array.isArray(body.userIds) ? body.userIds : [];
      chat.members = chat.members || [];
      ids.filter(id => (team.members || []).includes(id)).forEach(id => { if (!chat.members.includes(id)) chat.members.push(id); });
      persist(); return send(res, 200, { ok:true, members: chat.members });
    }
    if (cm[2] === '/members' && cm[4] && method === 'DELETE') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      if (chat.kind) return send(res, 400, { error:'团队大群 / 项目群的成员由团队与项目自动同步，不能手动移出' });
      const target = cm[4];
      if (target !== me.user_id && !chatAdmin(me, chat)) return send(res, 403, { error:'只有群主或群管理员可以移出成员' });
      if (chat.chat_type === 'group' && target === chat.owner_id) return send(res, 400, { error:'不能移出群主' });
      chat.members = (chat.members || []).filter(id => id !== target);
      chat.admins = (chat.admins || []).filter(id => id !== target);
      if (chat.chat_type === 'group' && !chat.members.length) {
        state.chats = state.chats.filter(c => c.chat_id !== chat.chat_id);
        dropMessages(x => x.chat_id === chat.chat_id);
      }
      persist(); return send(res, 200, { ok:true, members: chat.members });
    }
    if (cm[2] === '/admins' && method === 'POST') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      if (chat.chat_type !== 'group') return send(res, 400, { error:'私聊没有群管理员' });
      if (chat.kind) return send(res, 400, { error:'团队大群 / 项目群的管理权限随团队角色与项目创建者自动确定，无需手动设置群管理员' });
      if (!(chat.owner_id === me.user_id || isSuper(me))) return send(res, 403, { error:'只有群主可以设置群管理员' });
      const target = String(body.userId || '');
      if (!target || !(chat.members || []).includes(target)) return send(res, 400, { error:'只能设置群成员为管理员' });
      if (target === chat.owner_id) return send(res, 400, { error:'群主已拥有全部管理权限' });
      chat.admins = chat.admins || [];
      if (body.action === 'remove') chat.admins = chat.admins.filter(id => id !== target);
      else if (!chat.admins.includes(target)) chat.admins.push(target);
      persist(); return send(res, 200, { ok:true, admins: chat.admins });
    }
    if (!cm[2] && method === 'PUT') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      if (chat.kind === 'team') return send(res, 400, { error:'团队大群名称随团队名称自动同步，请在团队管理中修改团队名称' });
      if (chat.kind === 'project') return send(res, 400, { error:'项目群名称随项目名称自动同步，请在项目中修改名称' });
      if (!chatAdmin(me, chat)) return send(res, 403, { error:'只有群主或群管理员可以修改群信息' });
      const name = String(body.name || '').trim();
      if (!name) return send(res, 400, { error:'群名称不能为空' });
      chat.name = name.slice(0, 40);
      logAction(me, '修改群名称', chat.name); persist();
      return send(res, 200, { ok:true, name: chat.name });
    }
    if (!cm[2] && method === 'DELETE') {
      if (!mine) return send(res, 404, { error:'会话不存在' });
      if (chat.kind === 'team') return send(res, 400, { error:'团队大群随团队自动创建，不能退出或解散；如需离开请前往团队管理退出团队' });
      if (chat.kind === 'project') return send(res, 400, { error:'项目群随项目自动创建，不能退出或解散；成员随项目成员自动同步' });
      if (chat.chat_type === 'group' && (chat.owner_id === me.user_id || isSuper(me))) {
        state.chats = state.chats.filter(c => c.chat_id !== chat.chat_id);
        dropMessages(x => x.chat_id === chat.chat_id);
        logAction(me, '解散群聊', chat.name);
      } else {
        chat.members = (chat.members || []).filter(id => id !== me.user_id);
        chat.admins = (chat.admins || []).filter(id => id !== me.user_id);
      }
      persist(); return send(res, 200, { ok:true });
    }
  }

  /* ===== P0+：通话/会议事件 → 会话内系统提示消息 =====
     action: start | join | end | screen-start | screen-stop
     文案统一由服务端生成，避免双端不一致；只有会话成员可写。 */
  if (cm && cm[2] === '/rtc-event' && method === 'POST') {
    const rtcChat = state.chats.find(c => c.chat_id === cm[1]);
    if (!rtcChat || !(rtcChat.members || []).includes(me.user_id)) return send(res, 404, { error:'会话不存在' });
    if (rtcChat.team_id && rtcChat.team_id !== activeTeamId && !isSuper(me)) return send(res, 403, { error:'无权访问其他团队的会话' });
    const chat = rtcChat;
    const kind = String(body.kind || 'audio');
    const action = String(body.action || 'start');
    if (!['audio','video','meeting'].includes(kind)) return send(res, 400, { error:'通话类型无效' });
    if (!['start','join','end','screen-start','screen-stop'].includes(action)) return send(res, 400, { error:'事件类型无效' });
    const label = { audio:'语音通话', video:'视频通话', meeting:'会议' }[kind];
    const targets = (Array.isArray(body.targets) ? body.targets : []).filter(id => (chat.members || []).includes(id));
    const topic = String(body.topic || '').trim().slice(0, 40);
    const who = targets.map(userName).join('、');
    let content;
    if (action === 'start') {
      content = kind === 'meeting'
        ? `${me.name} 发起了会议${topic ? '「' + topic + '」' : ''}${who ? '，邀请 ' + who + ' 参加' : ''}`
        : `${me.name} 发起了${label}${who ? '，邀请 ' + who + ' 参加' : ''}`;
    } else if (action === 'join') content = `${me.name} 加入了${label}${kind === 'meeting' && topic ? '「' + topic + '」' : ''}`;
    else if (action === 'end') content = kind === 'meeting' ? `会议${topic ? '「' + topic + '」' : ''}已结束` : `${label}已结束`;
    else if (action === 'screen-start') content = `${me.name} 开启了屏幕共享`;
    else content = `${me.name} 停止了屏幕共享`;
    const msg = addChatSystemMessage(chat, content);
    persist();
    realtime.emitTo(chat.members, 'message', { chatId:chat.chat_id, message:msg });
    realtime.emitTo(chat.members.filter(id => id !== me.user_id), 'rtc-invite',
      { chatId:chat.chat_id, kind, action, text:content, targets, topic });
    return send(res, 201, { message:msg });
  }

  /* ===== 实时通信信令（HTTP 轮询，零依赖） ===== */
  if (p === '/api/rtc/online' && method === 'GET') {
    const rows = (activeTeam ? visibleUsersOfTeam(activeTeamId) : [me]).filter(u => state.sessions.some(x => x.user_id === u.user_id && (!x.expires || x.expires > Date.now())))
      .map(u => publicUser(u));
    return send(res, 200, { rows });
  }
  if (p === '/api/rtc/signal' && method === 'POST') {
    const to = String(body.to||'');
    const signal = { id:uid('sg'), from:me.user_id, to, room:body.room||'', type:String(body.type||''),
      data:body.data||{}, ts:Date.now() };
    state.signals.push(signal);
    if (state.signals.length > 500) state.signals = state.signals.slice(-500);
    persist(); return send(res, 200, { ok:true, id:signal.id });
  }
  if (p === '/api/rtc/signal' && method === 'GET') {
    const after = Number(url.searchParams.get('after')||0);
    const rows = state.signals.filter(x => (x.ts||0) > after && (x.to === me.user_id || (x.room && ((state.rtcRooms.find(r=>r.room_id===x.room)||{}).members||[]).includes(me.user_id))));
    return send(res, 200, { rows, now:Date.now() });
  }
  if (p === '/api/rtc/rooms' && method === 'POST') {
    if (!activeTeam) return send(res, 400, { error:'请先创建或加入一个团队' });
    const room = { room_id:uid('rm'), team_id:activeTeamId, name:String(body.name||'团队会议').slice(0,40),
      agenda:String(body.agenda||'').trim().slice(0,200), owner_id:me.user_id,
      chat_id:String(body.chatId||''), members:[me.user_id], created_at:now(), ts:Date.now() };
    state.rtcRooms.push(room);
    /* P0+：群聊发起会议时按选定成员邀请；未指定则沿用团队全员 */
    const requested = (Array.isArray(body.members) ? body.members : []).filter(id => (activeTeam.members || []).includes(id));
    const inviteIds = (requested.length ? requested : (activeTeam.members || []).filter(id => id !== me.user_id)).slice(0, 5);
    const nowTs = Date.now();
    inviteIds.filter(id => id !== me.user_id).forEach(id => {
      room.members.push(id);
      state.signals.push({ id:uid('sg'), from:me.user_id, to:id, room:room.room_id, type:'room-invite',
        data:{ roomId:room.room_id, name:room.name, from:me.name, chatId:String(body.chatId||'') }, ts:nowTs });
    });
    persist(); return send(res, 201, { room });
  }
  if (p === '/api/rtc/rooms' && method === 'GET') return send(res, 200, { rows:state.rtcRooms.filter(r=>(r.members||[]).includes(me.user_id)) });
  const rm = p.match(/^\/api\/rtc\/rooms\/([^/]+)(\/join|\/leave|\/invite|\/mute-all|\/end)?$/);
  if (rm) {
    const room = state.rtcRooms.find(r=>r.room_id===rm[1]);
    if (!room) return send(res, 404, { error:'会议不存在' });
    if (room.team_id && room.team_id !== activeTeamId && !isSuper(me)) return send(res, 403, { error:'无权加入其他团队的会议' });
    /* ===== 会议专属能力：会中邀请更多成员 / 主持人全员静音 / 主持人结束会议 ===== */
    if (rm[2] === '/invite' && method === 'POST') {
      if (!(room.members||[]).includes(me.user_id)) return send(res, 403, { error:'仅会议成员可邀请新成员' });
      const roomTeam = state.teams.find(t => t.team_id === room.team_id) || activeTeam;
      const pool = (roomTeam && roomTeam.members) || [];
      const want = [...new Set((Array.isArray(body.members) ? body.members : [])
        .filter(id => pool.includes(id) && id !== me.user_id && !(room.members||[]).includes(id)))];
      if (!want.length) return send(res, 400, { error:'没有可邀请的新成员' });
      if ((room.members||[]).length + want.length > 6) return send(res, 400, { error:'会议人数已满（最多 6 人）' });
      const nowTs = Date.now();
      want.forEach(id => {
        room.members.push(id);
        state.signals.push({ id:uid('sg'), from:me.user_id, to:id, room:room.room_id, type:'room-invite',
          data:{ roomId:room.room_id, name:room.name, from:me.name, chatId:room.chat_id || '', invitedBy:me.user_id }, ts:nowTs });
      });
      const rtcChatInv = state.chats.find(c => c.chat_id === room.chat_id);
      if (rtcChatInv) {
        const msg = addChatSystemMessage(rtcChatInv, `${me.name} 邀请了 ${want.map(userName).join('、')} 加入会议${room.name ? '「' + room.name + '」' : ''}`);
        realtime.emitTo(rtcChatInv.members, 'message', { chatId:rtcChatInv.chat_id, message:msg });
      }
      persist();
      return send(res, 200, { ok:true, room, invited:want });
    }
    if (rm[2] === '/mute-all' && method === 'POST') {
      if (room.owner_id !== me.user_id) return send(res, 403, { error:'只有主持人可以全员静音' });
      state.signals.push({ id:uid('sg'), from:me.user_id, to:'', room:room.room_id, type:'room-mute-all',
        data:{ by:me.user_id, name:me.name }, ts:Date.now() });
      const rtcChatMute = state.chats.find(c => c.chat_id === room.chat_id);
      if (rtcChatMute) {
        const msg = addChatSystemMessage(rtcChatMute, `${me.name} 开启了全员静音`);
        realtime.emitTo(rtcChatMute.members, 'message', { chatId:rtcChatMute.chat_id, message:msg });
      }
      persist();
      return send(res, 200, { ok:true });
    }
    if (rm[2] === '/end' && method === 'POST') {
      if (room.owner_id !== me.user_id) return send(res, 403, { error:'只有主持人可以结束会议' });
      const others = (room.members||[]).filter(id => id !== me.user_id);
      const endTs = Date.now();
      /* 结束信号按成员定向写入（to），房间删除后接收者仍能拉取到 */
      others.forEach(id => state.signals.push({ id:uid('sg'), from:me.user_id, to:id, room:room.room_id, type:'room-end',
        data:{ roomId:room.room_id, topic:room.name, chatId:room.chat_id || '', by:me.user_id, name:me.name }, ts:endTs }));
      const rtcChatEnd = state.chats.find(c => c.chat_id === room.chat_id);
      state.rtcRooms = state.rtcRooms.filter(r => r.room_id !== room.room_id);
      if (rtcChatEnd) {
        const msg = addChatSystemMessage(rtcChatEnd, `${me.name} 结束了会议${room.name ? '「' + room.name + '」' : ''}`);
        realtime.emitTo(rtcChatEnd.members, 'message', { chatId:rtcChatEnd.chat_id, message:msg });
      }
      persist();
      return send(res, 200, { ok:true });
    }
    if (rm[2] === '/join' && method === 'POST') {
      if (!(room.members||[]).includes(me.user_id)) {
        if ((room.members||[]).length >= 6) return send(res, 400, { error:'会议人数已满（最多 6 人）' });
        room.members.push(me.user_id);
      }
      const joinedAlready = (room.members||[]).includes(me.user_id);
      state.signals.push({ id:uid('sg'), from:me.user_id, to:'', room:room.room_id, type:'room-join',
        data:{ roomId:room.room_id, name:me.name }, ts:Date.now() });
      persist();
    } else if (rm[2] === '/leave' && method === 'POST') {
      /* 成员可随时退出；主持人退出时把主持权转给仍在会成员，会议继续。
         只有最后一人退出才销毁会议，保证其他人不受影响。 */
      const wasOwner = room.owner_id === me.user_id;
      room.members = (room.members||[]).filter(id=>id!==me.user_id);
      if (wasOwner && room.members.length) room.owner_id = room.members[0];
      if (!room.members.length) state.rtcRooms = state.rtcRooms.filter(r=>r.room_id!==room.room_id);
      state.signals.push({ id:uid('sg'), from:me.user_id, to:'', room:room.room_id, type:'room-leave',
        data:{ roomId:room.room_id, name:me.name, newOwner:wasOwner && room.members.length ? room.owner_id : '' }, ts:Date.now() });
      persist();
    } else if (!rm[2] && method === 'GET') return send(res, 200, { room });
    else return send(res, 404, { error:'接口不存在' });
    return send(res, 200, { ok:true, room });
  }

  /* ===== 通知 ===== */
  if (p === '/api/notifications/read-all' && method === 'POST') {
    const upto = Number(body.upto || Date.now());
    state.notifications.filter(n=>n.user_id===me.user_id && (n.ts||0) <= upto).forEach(n=>n.is_read=1); persist();
    return send(res, 200, { ok:true });
  }
  const nm = p.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (nm && method === 'POST') {
    const n = state.notifications.find(x => x.notify_id === nm[1] && x.user_id === me.user_id);
    if (!n) return send(res, 404, { error:'通知不存在' });
    n.is_read = 1; persist(); return send(res, 200, { ok:true });
  }

  return send(res, 404, { error:'接口不存在' });
}

/* P0 实时通道：SSE（Web EventSource）+ WebSocket（小程序 wx.connectSocket） */
realtime.setAuth(token => {
  const h = tokenHash(token);
  const s = state.sessions.find(x => x.token_hash === h || x.token === token);
  if (!s || (s.expires && Date.now() > s.expires)) return null;
  return state.users.find(u => u.user_id === s.user_id) || null;
});
const server = http.createServer((req,res) => {
  if (req.url && req.url.startsWith('/api/events')) return realtime.sse(req, res);
  handle(req,res).catch(e => { console.error(e); send(res,500,{error:'服务器内部错误'}); });
});
realtime.attach(server);
server.listen(PORT, '0.0.0.0', () => console.log(`CoSpace P0 running at http://0.0.0.0:${PORT} (SQLite WAL + SSE + WS)`));
