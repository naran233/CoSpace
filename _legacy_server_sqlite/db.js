/* 数据访问层：node:sqlite 落盘数据库，含建表与种子数据 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = path.join(__dirname, 'data', 'cospace.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  color TEXT DEFAULT '#3b6ef5',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS projects (
  project_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT DEFAULT '进行中',
  creator_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '待领取',
  priority TEXT DEFAULT '中',
  deadline TEXT,
  owner_id TEXT,
  project_id TEXT,
  doc_ref TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS knowledge_bases (
  kb_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS documents (
  doc_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT,
  version INTEGER DEFAULT 1,
  kb_id TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS circles (
  circle_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS posts (
  post_id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  time TEXT,
  circle_id TEXT,
  user_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS post_likes (
  post_id TEXT, user_id TEXT,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments (
  comment_id TEXT PRIMARY KEY,
  post_id TEXT, user_id TEXT, content TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
  notify_id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  time TEXT,
  user_id TEXT,
  is_read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

function hashPassword(pwd) {
  return crypto.createHash('sha256').update('cospace$' + pwd).digest('hex');
}
function uid(p) { return p + crypto.randomBytes(5).toString('hex'); }

function seed() {
  const n = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (n > 0) return;
  const insertUser = db.prepare('INSERT INTO users(user_id,name,account,password_hash,role,color) VALUES(?,?,?,?,?,?)');
  insertUser.run('u1','成员A','memberA',hashPassword('123456'),'leader','#3b6ef5');
  insertUser.run('u2','成员B','memberB',hashPassword('123456'),'member','#1aa874');

  const insProj = db.prepare('INSERT INTO projects(project_id,name,status,creator_id) VALUES(?,?,?,?)');
  insProj.run('p1','CoSpace 研发项目','进行中','u1');

  const insTask = db.prepare('INSERT INTO tasks(task_id,title,status,priority,deadline,owner_id,project_id,doc_ref) VALUES(?,?,?,?,?,?,?,?)');
  [
    ['t1','编写竞品分析报告','已完成','高','2026-12-10','u1','p1','d1'],
    ['t2','绘制系统分析 UML 图','进行中','高','2026-12-18','u2','p1','d2'],
    ['t3','完成数据库设计','待领取','中','2026-12-20','','p1','d3'],
    ['t4','实现 Web 应用原型','进行中','高','2026-12-25','u2','p1',''],
    ['t5','实现微信小程序原型','待领取','中','2026-12-28','','p1','']
  ].forEach(r => insTask.run(...r));

  const insKb = db.prepare('INSERT INTO knowledge_bases(kb_id,name,owner_id) VALUES(?,?,?)');
  insKb.run('kb1','项目文档库','u1');
  insKb.run('kb2','技术知识库','u2');

  const insDoc = db.prepare('INSERT INTO documents(doc_id,title,content,version,kb_id) VALUES(?,?,?,?,?)');
  insDoc.run('d1','竞品分析报告','一、分析目的\n对 Notion、语雀等六款竞品进行实际运行与功能拆解。\n\n二、结论\n竞品普遍只覆盖单一能力，三合一协作平台存在市场空档。',3,'kb1');
  insDoc.run('d2','系统分析报告','系统分析三视角：\n1. 外部视角——用例图\n2. 内部视角——时序图\n3. 过程视角——流程图/活动图\n\n铁律：不能有计算机概念。',2,'kb1');
  insDoc.run('d3','系统设计报告','架构选型：分层架构。\n数据库：9 张表，满足第三范式。\n部署：Web + 小程序双端。',1,'kb1');
  insDoc.run('d4','UML 建模笔记','StarUML 使用要点：\n- 用例图分角色\n- 时序图要有信息回路\n- 类图用继承实现复用',1,'kb2');

  const insCircle = db.prepare('INSERT INTO circles(circle_id,name,owner_id) VALUES(?,?,?)');
  insCircle.run('c1','项目讨论圈','u1');
  insCircle.run('c2','技术交流圈','u2');

  const insPost = db.prepare('INSERT INTO posts(post_id,content,time,circle_id,user_id) VALUES(?,?,?,?,?)');
  insPost.run('ps1','竞品分析报告完成啦！六款产品全部实际运行过，功能集细化到按钮级别。大家有空看看，欢迎反馈～','2026-12-12 10:30','c1','u1');
  insPost.run('ps2','分享一个小技巧：时序图一定要检查信息回路是否封闭，每条消息链都要有去有回。','2026-12-13 15:20','c2','u2');
  insPost.run('ps3','系统设计阶段的分层架构图已经画好，前端/中台/后端分包清晰，方便两人分工。','2026-12-14 09:10','c1','u1');
  db.prepare('INSERT INTO post_likes(post_id,user_id) VALUES(?,?)').run('ps1','u2');
  db.prepare('INSERT INTO post_likes(post_id,user_id) VALUES(?,?)').run('ps2','u1');
  db.prepare('INSERT INTO comments(comment_id,post_id,user_id,content) VALUES(?,?,?,?)').run('cm1','ps1','u2','很详细，学习了！');

  const insN = db.prepare('INSERT INTO notifications(notify_id,content,time,user_id,is_read) VALUES(?,?,?,?,?)');
  insN.run('n1','成员B 领取了任务「绘制系统分析 UML 图」','2026-12-13 14:00','u1',0);
  insN.run('n2','成员A 在「项目讨论圈」发布了新动态','2026-12-14 09:10','u2',0);
  insN.run('n3','任务「完成数据库设计」等待领取','2026-12-14 11:00','u1',1);
}

seed();

module.exports = { db, hashPassword, uid };
