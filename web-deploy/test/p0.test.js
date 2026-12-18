/* CoSpace P0 专项验收（零依赖，Node 18+ fetch）
   用法：
     PORT=3131 COSPACE_DATA_DIR=<临时目录> node server.js
     TEST_BASE=http://127.0.0.1:3131 COSPACE_DATA_DIR=<同一临时目录> node test/p0.test.js
   覆盖：SQLite/WAL、分页与 bootstrap 拆分、SSE/WS、scrypt/token 哈希/吊销、CORS、上传校验、限流、备份。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const DATA = process.env.COSPACE_DATA_DIR || path.resolve(__dirname, '..', 'data');
const H = { 'Content-Type':'application/json' };
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + ' → ' + e.message); }
}
async function call(p, method = 'GET', body, token, headers = {}) {
  const h = { ...H, ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method, headers:h, body: body !== undefined ? JSON.stringify(body) : undefined });
  let d; try { d = await r.json(); } catch (_) { d = {}; }
  return { status:r.status, data:d, res:r };
}

(async () => {
  console.log('\n=== CoSpace P0 专项验收 ===\n');
  const login = await call('/api/auth/login', 'POST', { account:'memberA', password:'123456' });
  assert.equal(login.status, 200);
  const token = login.data.token;
  const db = new DatabaseSync(path.join(DATA, 'cospace.db'));

  console.log('[存储]');
  await test('SQLite 已启用 WAL 模式', () => {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  });
  await test('迁移后各集合行数完整（users/messages/chats）', () => {
    for (const c of ['users','messages','chats']) assert.ok(db.prepare(`SELECT COUNT(*) n FROM ${c}`).get().n > 0, c);
  });
  await test('密码哈希为 scrypt 方案（旧账号已升级）', () => {
    const row = db.prepare("SELECT data FROM users WHERE id='u1'").get();
    assert.ok(row && JSON.parse(row.data).password_hash.startsWith('scrypt$'));
  });
  await test('会话只存 token 哈希，不存明文', () => {
    const rows = db.prepare('SELECT data FROM sessions').all().map(r => JSON.parse(r.data));
    assert.ok(rows.length > 0);
    assert.ok(rows.every(s => !s.token));
  });

  console.log('[分页与按需加载]');
  await test('/api/bootstrap/lite 不返回正文但给出摘要', async () => {
    const r = await call('/api/bootstrap/lite', 'GET', undefined, token);
    assert.equal(r.status, 200);
    const d = r.data.documents[0];
    assert.equal(d.content, '');
    assert.equal(typeof d.contentTruncated, 'boolean');
    assert.ok(typeof d.excerpt === 'string');
  });
  await test('/api/bootstrap 原接口仍返回完整正文（向后兼容）', async () => {
    const r = await call('/api/bootstrap', 'GET', undefined, token);
    assert.ok(r.data.documents.length === 0 || typeof r.data.documents[0].content === 'string');
  });
  await test('文档列表分页只返回元数据', async () => {
    const r = await call('/api/documents?limit=2&offset=0', 'GET', undefined, token);
    assert.equal(r.status, 200);
    assert.ok(r.data.rows.length <= 2);
    assert.ok(r.data.rows.every(x => !('content' in x)));
    assert.ok(typeof r.data.total === 'number');
  });
  await test('文档详情按需返回正文', async () => {
    const list = await call('/api/documents?limit=1', 'GET', undefined, token);
    const id = list.data.rows[0].doc_id;
    const r = await call('/api/documents/' + id, 'GET', undefined, token);
    assert.equal(r.status, 200);
    assert.ok(typeof r.data.doc.content === 'string');
  });
  await test('消息接口支持 limit 游标分页', async () => {
    const boot = await call('/api/bootstrap', 'GET', undefined, token);
    const id = boot.data.chats[0].chat_id;
    const r = await call(`/api/chats/${id}/messages?limit=2`, 'GET', undefined, token);
    assert.equal(r.status, 200);
    assert.ok(r.data.rows.length <= 2);
    assert.ok(typeof r.data.hasMore === 'boolean');
  });

  console.log('[实时推送]');
  let boot, chatId;
  await test('SSE 能收到新消息推送', async () => {
    boot = await call('/api/bootstrap', 'GET', undefined, token);
    chatId = boot.data.chats[0].chat_id;
    const ac = new AbortController();
    const res = await fetch(BASE + '/api/events?token=' + encodeURIComponent(token), { signal:ac.signal });
    assert.equal(res.headers.get('content-type').includes('text/event-stream'), true);
    const reader = res.body.getReader();
    await reader.read();
    await call(`/api/chats/${chatId}/messages`, 'POST', { content:'p0-sse-test' }, token);
    const chunk = await Promise.race([
      reader.read().then(c => new TextDecoder().decode(c.value)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('SSE 超时')), 1500))
    ]);
    ac.abort();
    assert.ok(chunk.includes('p0-sse-test'), chunk.slice(0,120));
  });
  await test('WebSocket 能收到新消息推送', async () => {
    const ws = new WebSocket('ws://' + new URL(BASE).host + '/ws?token=' + encodeURIComponent(token));
    let got = '';
    ws.onmessage = e => { got += e.data; };
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('WS 连接失败')); });
    await call(`/api/chats/${chatId}/messages`, 'POST', { content:'p0-ws-test' }, token);
    await new Promise(r => setTimeout(r, 400));
    ws.close();
    assert.ok(got.includes('p0-ws-test'), '未收到推送');
  });

  console.log('[安全]');
  await test('错误密码返回 401', async () => {
    assert.equal((await call('/api/auth/login', 'POST', { account:'memberA', password:'wrong' })).status, 401);
  });
  await test('会话列表与吊销生效', async () => {
    const r = await call('/api/auth/sessions', 'GET', undefined, token);
    assert.equal(r.status, 200);
    assert.ok(r.data.rows.some(x => x.current));
    const t2 = (await call('/api/auth/login', 'POST', { account:'memberA', password:'123456' })).data.token;
    assert.equal((await call('/api/auth/revoke', 'POST', { token:t2 }, token)).status, 200);
    assert.equal((await call('/api/auth/me', 'GET', undefined, t2)).status, 401);
  });
  await test('CORS 白名单拒绝外部 Origin', async () => {
    const r = await call('/api/stats', 'GET', undefined, token, { Origin:'http://evil.example.com' });
    assert.equal(r.res.headers.get('access-control-allow-origin'), 'null');
  });
  await test('伪造图片上传被 magic bytes 拒绝', async () => {
    const r = await call('/api/upload', 'POST', { data:'data:image/png;base64,SGVsbG8=' });
    assert.equal(r.status, 400);
    assert.ok(r.data.error.includes('格式'));
  });
  await test('合法 PNG 上传成功', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    const r = await call('/api/upload', 'POST', { data:'data:image/png;base64,' + png });
    assert.equal(r.status, 200);
    assert.ok(r.data.url.includes('.png'));
  });
  await test('登录限流（>60 次/分钟返回 429）', async () => {
    let hit = false;
    for (let i = 0; i < 65; i++) {
      const r = await call('/api/auth/login', 'POST', { account:'memberA', password:'wrong' });
      if (r.status === 429) { hit = true; break; }
    }
    assert.ok(hit, '未触发限流');
  });

  console.log('[备份]');
  await test('备份脚本可生成一致性快照', () => {
    const dir = path.join(DATA, 'backups');
    assert.ok(fs.existsSync(dir) && fs.readdirSync(dir).some(f => /^cospace-\d{8}-\d{6}\.db$/.test(f)));
  });

  db.close();
  console.log(`\n=== 结果：通过 ${passed} / ${passed+failed}，失败 ${failed} ===\n`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('测试异常：', e); process.exit(1); });
