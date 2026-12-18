/* CoSpace 真实后端：Node 内置 http + SQLite RESTful API，零第三方依赖 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, hashPassword, uid } = require('./db');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const WEB_DIR = path.join(__dirname, '..', 'web');

/* ---------- 工具 ---------- */
function send(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS'
  });
  res.end(body);
}
function bodyOf(req) {
  return new Promise(resolve => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
  });
}
function now() {
  const d = new Date();
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function userFromToken(req) {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return null;
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.user_id=s.user_id WHERE s.token=?`).get(token);
  return row || null;
}
function publicUser(u) {
  if (!u) return null;
  return { userId: u.user_id, name: u.name, account: u.account, role: u.role, color: u.color };
}
function notify(userId, content) {
  db.prepare('INSERT INTO notifications(notify_id,content,time,user_id,is_read) VALUES(?,?,?,?,0)')
    .run(uid('n'), content, now(), userId);
}

/* ---------- 路由 ---------- */
async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  const method = req.method;
  if (method === 'OPTIONS') return send(res, 204, {});

  // 静态资源：直接托管 web 目录
  if (method === 'GET' && !p.startsWith('/api/')) {
    let rel = p === '/' ? '/index.html' : p;
    const full = path.join(WEB_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!full.startsWith(WEB_DIR)) return send(res, 403, { error: 'forbidden' });
    fs.readFile(full, (err, data) => {
      if (err) return send(res, 404, { error: 'not found' });
      const ext = path.extname(full);
      const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'application/javascript; charset=utf-8' };
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
      res.end(data);
    });
    return;
  }

  const body = ['POST','PUT','PATCH'].includes(method) ? await bodyOf(req) : {};

  /* 认证 */
  if (p === '/api/auth/login' && method === 'POST') {
    const u = db.prepare('SELECT * FROM users WHERE account=? AND password_hash=?').get(body.account, hashPassword(body.password || ''));
    if (!u) return send(res, 401, { error: '账号或密码错误' });
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions(token,user_id) VALUES(?,?)').run(token, u.user_id);
    return send(res, 200, { token, user: publicUser(u) });
  }
  if (p === '/api/auth/register' && method === 'POST') {
    const { name, account, password } = body;
    if (!name || !account || !password) return send(res, 400, { error: '缺少必填项' });
    if (db.prepare('SELECT 1 FROM users WHERE account=?').get(account)) return send(res, 409, { error: '账号已存在' });
    const id = uid('u');
    db.prepare('INSERT INTO users(user_id,name,account,password_hash,role) VALUES(?,?,?,?,?)')
      .run(id, name, account, hashPassword(password), 'member');
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions(token,user_id) VALUES(?,?)').run(token, id);
    return send(res, 201, { token, user: publicUser(db.prepare('SELECT * FROM users WHERE user_id=?').get(id)) });
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    const auth = req.headers['authorization'] || '';
    if (auth.startsWith('Bearer ')) db.prepare('DELETE FROM sessions WHERE token=?').run(auth.slice(7));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/auth/me') {
    const u = userFromToken(req);
    return u ? send(res, 200, { user: publicUser(u) }) : send(res, 401, { error: '未登录' });
  }

  // 其余接口都需要登录
  const me = userFromToken(req);
  if (!me) return send(res, 401, { error: '未登录或会话过期' });

  /* 用户列表（用于展示负责人姓名）*/
  if (p === '/api/users' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM users').all().map(publicUser);
    return send(res, 200, { rows });
  }

  /* 看板聚合：一次性返回所有业务数据 */
  if (p === '/api/bootstrap' && method === 'GET') {
    const users = db.prepare('SELECT * FROM users').all().map(publicUser);
    const projects = db.prepare('SELECT * FROM projects').all();
    const tasks = db.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all();
    const kbs = db.prepare('SELECT * FROM knowledge_bases').all();
    const documents = db.prepare('SELECT * FROM documents ORDER BY updated_at DESC').all();
    const circles = db.prepare('SELECT * FROM circles').all();
    const posts = db.prepare('SELECT * FROM posts ORDER BY created_at DESC').all();
    const likes = db.prepare('SELECT * FROM post_likes').all();
    const comments = db.prepare('SELECT * FROM comments').all();
    const notifications = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC').all(me.user_id);
    return send(res, 200, { user: publicUser(me), users, projects, tasks, kbs, documents, circles, posts, likes, comments, notifications });
  }

  /* 文档 */
  if (p === '/api/documents' && method === 'POST') {
    const id = uid('d');
    db.prepare('INSERT INTO documents(doc_id,title,content,version,kb_id) VALUES(?,?,?,?,?)')
      .run(id, body.title || '未命名文档', body.content || '', 1, body.kbId || 'kb1');
    return send(res, 201, { docId: id });
  }
  let m = p.match(/^\/api\/documents\/([^/]+)$/);
  if (m && method === 'PUT') {
    const old = db.prepare('SELECT version FROM documents WHERE doc_id=?').get(m[1]);
    if (!old) return send(res, 404, { error: '文档不存在' });
    db.prepare('UPDATE documents SET title=?,content=?,version=?,updated_at=? WHERE doc_id=?')
      .run(body.title, body.content || '', old.version + 1, now(), m[1]);
    return send(res, 200, { ok: true, version: old.version + 1 });
  }
  if (m && method === 'DELETE') {
    db.prepare('DELETE FROM documents WHERE doc_id=?').run(m[1]);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/kbs' && method === 'POST') {
    const id = uid('kb');
    db.prepare('INSERT INTO knowledge_bases(kb_id,name,owner_id) VALUES(?,?,?)').run(id, body.name, me.user_id);
    return send(res, 201, { kbId: id });
  }

  /* 任务 */
  if (p === '/api/tasks' && method === 'POST') {
    if (me.role !== 'leader') return send(res, 403, { error: '只有组长可以创建任务' });
    const id = uid('t');
    db.prepare('INSERT INTO tasks(task_id,title,status,priority,deadline,owner_id,project_id,doc_ref) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, body.title, '待领取', body.priority || '中', body.deadline || '', '', body.projectId || 'p1', body.docRef || '');
    return send(res, 201, { taskId: id });
  }
  m = p.match(/^\/api\/tasks\/([^/]+)\/(claim|submit|review)$/);
  if (m && method === 'POST') {
    const t = db.prepare('SELECT * FROM tasks WHERE task_id=?').get(m[1]);
    if (!t) return send(res, 404, { error: '任务不存在' });
    const action = m[2];
    if (action === 'claim') {
      if (t.owner_id) return send(res, 400, { error: '任务已被领取' });
      db.prepare('UPDATE tasks SET owner_id=?,status=? WHERE task_id=?').run(me.user_id, '进行中', m[1]);
      notify(me.user_id, `你领取了任务「${t.title}」`);
    } else if (action === 'submit') {
      if (t.owner_id !== me.user_id) return send(res, 403, { error: '只能提交自己的任务' });
      db.prepare('UPDATE tasks SET status=? WHERE task_id=?').run('已完成', m[1]);
      db.prepare('SELECT user_id FROM users WHERE role=?').all('leader').forEach(u => notify(u.user_id, `${me.name} 提交了任务「${t.title}」，请审核`));
    } else if (action === 'review') {
      if (me.role !== 'leader') return send(res, 403, { error: '只有组长可以审核' });
      notify(t.owner_id, `任务「${t.title}」已通过审核：${body.comment || '已完成'}`);
    }
    return send(res, 200, { ok: true });
  }

  /* 圈子与动态 */
  if (p === '/api/posts' && method === 'POST') {
    const id = uid('ps');
    db.prepare('INSERT INTO posts(post_id,content,time,circle_id,user_id) VALUES(?,?,?,?,?)')
      .run(id, body.content, now(), body.circleId || 'c1', me.user_id);
    db.prepare('SELECT user_id FROM users WHERE user_id<>?').all(me.user_id).forEach(u => notify(u.user_id, `${me.name} 发布了新动态`));
    return send(res, 201, { postId: id });
  }
  m = p.match(/^\/api\/posts\/([^/]+)\/like$/);
  if (m && method === 'POST') {
    const exists = db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(m[1], me.user_id);
    if (exists) db.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').run(m[1], me.user_id);
    else db.prepare('INSERT INTO post_likes(post_id,user_id) VALUES(?,?)').run(m[1], me.user_id);
    return send(res, 200, { ok: true });
  }
  m = p.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (m && method === 'POST') {
    if (!body.content) return send(res, 400, { error: '评论不能为空' });
    db.prepare('INSERT INTO comments(comment_id,post_id,user_id,content) VALUES(?,?,?,?)')
      .run(uid('cm'), m[1], me.user_id, body.content);
    return send(res, 201, { ok: true });
  }
  if (p === '/api/circles' && method === 'POST') {
    const id = uid('c');
    db.prepare('INSERT INTO circles(circle_id,name,owner_id) VALUES(?,?,?)').run(id, body.name, me.user_id);
    return send(res, 201, { circleId: id });
  }

  /* 通知 */
  m = p.match(/^\/api\/notifications\/read-all$/);
  if (m && method === 'POST') {
    db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(me.user_id);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: '接口不存在' });
}

http.createServer((req, res) => {
  handle(req, res).catch(e => {
    console.error(e);
    send(res, 500, { error: '服务器内部错误' });
  });
}).listen(PORT, HOST, () => {
  console.log(`CoSpace API server running at http://${HOST}:${PORT}`);
});
