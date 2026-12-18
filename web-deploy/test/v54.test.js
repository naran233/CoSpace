/* CoSpace V5.4 多级权限（团队管理员任免 / 项目管理员任免 / 成员分工）测试（零依赖，Node 18+ fetch）
   用法：先在隔离数据目录启动后端，再运行：
     PORT=3116 COSPACE_DATA_DIR=<临时目录> node server.js
     TEST_BASE=http://127.0.0.1:3116 node test/v54.test.js
   覆盖：
     1. 团队负责人任命 / 撤销团队管理员；团队管理员的管理边界（不能任免管理员、不能移出管理员、不能删团队）
     2. 项目负责人 / 团队管理员任免项目管理员；项目管理员可管理项目信息、成员、任务、项目群，但不可任免管理员或删除项目
     3. 撤销项目管理员后权限即时收回；非项目成员不能当项目管理员；项目负责人不可被设为管理员
     4. 移出项目成员 / 移出团队成员 / 删除项目时项目管理员与项目群自动清理
     5. 成员分工 / 岗位：添加成员时设置、单独修改 / 清空、创建账号并加入团队时写入、通讯录与成员列表返回
     6. 越权访问与数据隔离 */
const assert = require('node:assert/strict');

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const T0 = Date.now();
const tag = Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
let passed = 0, failed = 0;

async function call(path, method = 'GET', body, token, teamId) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (teamId) headers['X-Team-Id'] = teamId;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
async function ok(path, method, body, token, teamId, expect = [200, 201]) {
  const r = await call(path, method, body, token, teamId);
  assert.ok(expect.includes(r.status), `${method} ${path} 期望 ${expect.join('/')} 实际 ${r.status} ${JSON.stringify(r.data).slice(0, 180)}`);
  return r.data;
}
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '  → ' + e.message); }
}
const code = async (path, method, body, token, teamId) => (await call(path, method, body, token, teamId)).status;

(async () => {
  const PWD = '123456';
  const sup = await ok('/api/auth/login', 'POST', { account: 'memberA', password: PWD }, '');
  const superToken = sup.token;

  const teamName = `权限测试组-${tag}`;
  const ro = await ok('/api/auth/register', 'POST', { name: '负责人O' + tag, account: 'v54o' + tag, password: PWD, teamName }, '');
  const O = { token: ro.token, id: ro.user.userId };
  const teamId = ro.team.team_id;
  const inviteCode = ro.team.invite_code;
  const r1 = await ok('/api/auth/register', 'POST', { name: '成员M1' + tag, account: 'v54a' + tag, password: PWD, inviteCode }, '');
  const M1 = { token: r1.token, id: r1.user.userId };
  const reg = async (prefix, name) => {
    const r = await ok('/api/auth/register', 'POST', { name: name + tag, account: prefix + tag, password: PWD }, '');
    return { token: r.token, id: r.user.userId };
  };
  const M2 = await reg('v54b', '成员M2');
  const M3 = await reg('v54c', '成员M3');
  const M4 = await reg('v54d', '成员M4');
  /* 把 M2 / M3 / M4 加入团队（M2 带分工，M3 / M4 无分工） */
  await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [M2.id], duty: '后端开发' }, O.token, teamId);
  await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [M3.id, M4.id] }, O.token, teamId);

  console.log('\n[一、团队管理员任免与管理边界]');
  await test('团队负责人可任命团队管理员，管理员立即获得团队管理权', async () => {
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'add' }, O.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, M1.token, teamId);
    assert.equal(b.team.myRole, 'admin');
    assert.equal(b.permissions.canManageTeam, true);
    assert.equal(b.permissions.isTeamOwner, false);
    const t = await ok('/api/teams', 'GET', undefined, O.token);
    assert.ok((t.rows.find(x => x.team_id === teamId).admins || []).includes(M1.id));
  });
  await test('团队管理员可改团队信息 / 重置邀请码 / 创建项目', async () => {
    await ok(`/api/teams/${teamId}`, 'PUT', { name: teamName + '（改）', desc: '团队管理员修改' }, M1.token, teamId);
    await ok(`/api/teams/${teamId}/invite-code`, 'POST', {}, M1.token, teamId);
    const pr = await ok('/api/projects', 'POST', { name: '管理员创建的项目' }, M1.token, teamId);
    assert.ok(pr.projectId);
  });
  await test('团队管理员不能任命 / 撤销团队管理员（403），不能删除团队（403）', async () => {
    assert.equal(await code(`/api/teams/${teamId}/admins`, 'POST', { userId: M2.id, action: 'add' }, M1.token, teamId), 403);
    assert.equal(await code(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, O.token, teamId), 200);
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'add' }, O.token, teamId);
    assert.equal(await code(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, M1.token, teamId), 403);
    assert.equal(await code(`/api/teams/${teamId}`, 'DELETE', undefined, M1.token, teamId), 403);
  });
  await test('团队管理员可移出普通成员，但不能移出其他团队管理员或负责人', async () => {
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M2.id, action: 'add' }, O.token, teamId);
    assert.equal(await code(`/api/teams/${teamId}/members/${M2.id}`, 'DELETE', undefined, M1.token, teamId), 403);
    assert.equal(await code(`/api/teams/${teamId}/members/${O.id}`, 'DELETE', undefined, M1.token, teamId), 400);
    /* 普通成员 M4 可被管理员移出 */
    await ok(`/api/teams/${teamId}/members/${M4.id}`, 'DELETE', undefined, M1.token, teamId);
    const t = await ok('/api/teams', 'GET', undefined, O.token);
    assert.ok(!(t.rows.find(x => x.team_id === teamId).members || []).includes(M4.id));
    /* 重新加回，供后续测试使用 */
    await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [M4.id] }, O.token, teamId);
  });
  await test('团队负责人可撤销团队管理员、可直接移出团队管理员；超管也可任免', async () => {
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, O.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, M1.token, teamId);
    assert.equal(b.permissions.canManageTeam, false);
    assert.equal(await code(`/api/teams/${teamId}`, 'PUT', { desc: 'x' }, M1.token, teamId), 403);
    await ok(`/api/teams/${teamId}/members/${M2.id}`, 'DELETE', undefined, O.token, teamId);
    const t = await ok('/api/teams', 'GET', undefined, O.token);
    assert.ok(!(t.rows.find(x => x.team_id === teamId).admins || []).includes(M2.id));
    await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [M2.id], duty: '后端开发' }, O.token, teamId);
    /* 超管任免团队管理员 */
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'add' }, superToken, teamId);
    assert.equal((await ok('/api/bootstrap', 'GET', undefined, M1.token, teamId)).permissions.canManageTeam, true);
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, superToken, teamId);
  });

  console.log('\n[二、项目管理员任免与权限边界]');
  let projId = '';
  let projGroupId = '';
  await test('项目创建时自动带 admins 空数组，项目负责人 myRole=owner', async () => {
    const r = await ok('/api/projects', 'POST', { name: '权限项目A', memberIds: [M1.id, M2.id] }, O.token, teamId);
    projId = r.projectId;
    const b = await ok('/api/bootstrap', 'GET', undefined, O.token, teamId);
    const pr = b.projects.find(p => p.project_id === projId);
    assert.deepEqual(pr.admins, []);
    assert.equal(pr.myRole, 'owner');
    assert.equal(pr.canManage, true);
    assert.equal(pr.canAdmin, true);
    const pg = b.chats.find(c => c.kind === 'project' && c.project_id === projId);
    assert.ok(pg, '项目群应自动创建');
    projGroupId = pg.chat_id;
  });
  await test('普通项目成员不能任免项目管理员（403）；项目负责人可任命', async () => {
    assert.equal(await code(`/api/projects/${projId}/admins`, 'POST', { userId: M1.id, action: 'add' }, M1.token, teamId), 403);
    const r = await ok(`/api/projects/${projId}/admins`, 'POST', { userId: M1.id, action: 'add' }, O.token, teamId);
    assert.deepEqual(r.admins, [M1.id]);
    const b = await ok('/api/bootstrap', 'GET', undefined, M1.token, teamId);
    const pr = b.projects.find(p => p.project_id === projId);
    assert.equal(pr.myRole, 'admin');
    assert.equal(pr.canManage, true);
    assert.equal(pr.canAdmin, false);
  });
  await test('项目管理员可改项目信息、调整成员、创建任务，并拥有项目群管理权', async () => {
    await ok(`/api/projects/${projId}`, 'PUT', { name: '权限项目A（管理员改名）', status: '进行中' }, M1.token, teamId);
    await ok(`/api/projects/${projId}/members`, 'PUT', { userIds: [O.id, M1.id, M2.id, M3.id] }, M1.token, teamId);
    const tk = await ok('/api/tasks', 'POST', { title: '管理员创建的任务', projectId: projId }, M1.token, teamId);
    assert.ok(tk.taskId);
    /* 项目群管理权 */
    const ms = await ok(`/api/chats/${projGroupId}/messages`, 'GET', undefined, M1.token, teamId);
    assert.equal(ms.chat.isAdmin, true);
    /* 项目管理员可撤回项目群里其他成员的消息 */
    const sent = await ok(`/api/chats/${projGroupId}/messages`, 'POST', { content: '普通成员消息' }, M2.token, teamId);
    await ok(`/api/chats/${projGroupId}/messages/${sent.message.msg_id}`, 'DELETE', undefined, M1.token, teamId);
    /* 成员加入项目群产生系统消息 */
    const msgs = await ok(`/api/chats/${projGroupId}/messages`, 'GET', undefined, O.token, teamId);
    assert.ok(msgs.rows.some(m => m.msg_type === 'system' && /加入了项目群/.test(m.content)));
  });
  await test('项目管理员不能任免其他项目管理员（403），不能删除项目（403）', async () => {
    assert.equal(await code(`/api/projects/${projId}/admins`, 'POST', { userId: M2.id, action: 'add' }, M1.token, teamId), 403);
    assert.equal(await code(`/api/projects/${projId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, M1.token, teamId), 403);
    assert.equal(await code(`/api/projects/${projId}`, 'DELETE', undefined, M1.token, teamId), 403);
  });
  await test('项目负责人可批量设置 / 撤销项目管理员，撤销后权限即时收回', async () => {
    const r = await ok(`/api/projects/${projId}/admins`, 'POST', { userIds: [M1.id, M2.id] }, O.token, teamId);
    assert.deepEqual(r.admins.sort(), [M1.id, M2.id].sort());
    await ok(`/api/projects/${projId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, O.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, M1.token, teamId);
    const pr = b.projects.find(p => p.project_id === projId);
    assert.equal(pr.myRole, 'member');
    assert.equal(pr.canManage, false);
    assert.equal(await code(`/api/projects/${projId}`, 'PUT', { name: 'x' }, M1.token, teamId), 403);
    assert.equal(await code('/api/tasks', 'POST', { title: '越权任务', projectId: projId }, M1.token, teamId), 403);
    const ms = await ok(`/api/chats/${projGroupId}/messages`, 'GET', undefined, M1.token, teamId);
    assert.equal(ms.chat.isAdmin, false);
  });
  await test('非项目成员不能当项目管理员（400）；项目负责人不能被设为管理员（400）', async () => {
    /* M4 是团队成员但不在项目里 */
    assert.equal(await code(`/api/projects/${projId}/admins`, 'POST', { userId: M4.id, action: 'add' }, O.token, teamId), 400);
    assert.equal(await code(`/api/projects/${projId}/admins`, 'POST', { userId: O.id, action: 'add' }, O.token, teamId), 400);
    const bad = await call(`/api/projects/${projId}/admins`, 'POST', { userIds: [O.id, M4.id, 'not-exist'] }, O.token, teamId);
    assert.equal(bad.status, 200);
    assert.deepEqual(bad.data.admins, []);
  });
  await test('项目管理员被移出项目成员后自动撤销项目管理员身份', async () => {
    /* 当前 M2 是项目管理员，M1 是普通项目成员 */
    await ok(`/api/projects/${projId}/members`, 'PUT', { userIds: [O.id, M1.id, M3.id] }, O.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, O.token, teamId);
    const pr = b.projects.find(p => p.project_id === projId);
    assert.ok(!(pr.admins || []).includes(M2.id), 'M2 已不在项目成员中，应从项目管理员移除');
    assert.deepEqual(pr.admins, []);
    const pg = b.chats.find(c => c.kind === 'project' && c.project_id === projId);
    assert.ok(!pg.members.includes(M2.id), 'M2 应已退出项目群');
  });
  await test('项目管理员被移出团队后自动撤销项目管理员身份', async () => {
    await ok(`/api/projects/${projId}/admins`, 'POST', { userId: M3.id, action: 'add' }, O.token, teamId);
    assert.ok((await ok('/api/bootstrap', 'GET', undefined, O.token, teamId)).projects.find(p => p.project_id === projId).admins.includes(M3.id));
    await ok(`/api/teams/${teamId}/members/${M3.id}`, 'DELETE', undefined, O.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, O.token, teamId);
    const pr = b.projects.find(p => p.project_id === projId);
    assert.ok(!(pr.admins || []).includes(M3.id));
    assert.ok(!(pr.members || []).includes(M3.id));
    await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [M3.id] }, O.token, teamId);
  });
  await test('团队管理员（上级管理权）可管理非本人项目：改信息、任免项目管理员、删除项目', async () => {
    const r = await ok('/api/projects', 'POST', { name: '团队管理员管理测试', memberIds: [M2.id] }, O.token, teamId);
    const pid = r.projectId;
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'add' }, O.token, teamId);
    await ok(`/api/projects/${pid}`, 'PUT', { name: '团队管理员改名' }, M1.token, teamId);
    const a = await ok(`/api/projects/${pid}/admins`, 'POST', { userId: M2.id, action: 'add' }, M1.token, teamId);
    assert.deepEqual(a.admins, [M2.id]);
    await ok(`/api/projects/${pid}`, 'DELETE', undefined, M1.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, O.token, teamId);
    assert.ok(!b.projects.some(p => p.project_id === pid));
    assert.ok(!b.chats.some(c => c.kind === 'project' && c.project_id === pid));
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, O.token, teamId);
  });
  await test('项目负责人可删除项目，项目群一并清理', async () => {
    await ok(`/api/projects/${projId}`, 'DELETE', undefined, O.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, O.token, teamId);
    assert.ok(!b.projects.some(p => p.project_id === projId));
    assert.ok(!b.chats.some(c => c.chat_id === projGroupId));
  });

  console.log('\n[三、成员分工 / 岗位]');
  await test('添加成员时带分工写入；成员列表返回 duty', async () => {
    const m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    const row = m.rows.find(u => u.user_id === M2.id);
    assert.equal(row.duty, '后端开发');
    const other = m.rows.find(u => u.user_id === M4.id);
    assert.equal(other.duty, '');
  });
  await test('团队负责人 / 管理员可修改与清空成员分工；普通成员 403；非团队 400', async () => {
    await ok(`/api/teams/${teamId}/members/${M2.id}`, 'PUT', { duty: '测试验收' }, O.token, teamId);
    let m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    assert.equal(m.rows.find(u => u.user_id === M2.id).duty, '测试验收');
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'add' }, O.token, teamId);
    await ok(`/api/teams/${teamId}/members/${M3.id}`, 'PUT', { duty: '前端开发' }, M1.token, teamId);
    m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    assert.equal(m.rows.find(u => u.user_id === M3.id).duty, '前端开发');
    assert.equal(await code(`/api/teams/${teamId}/members/${M4.id}`, 'PUT', { duty: '越权' }, M2.token, teamId), 403);
    assert.equal(await code(`/api/teams/${teamId}/members/not-in-team`, 'PUT', { duty: 'x' }, O.token, teamId), 400);
    /* 清空分工 */
    await ok(`/api/teams/${teamId}/members/${M3.id}`, 'PUT', { duty: '   ' }, O.token, teamId);
    m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    assert.equal(m.rows.find(u => u.user_id === M3.id).duty, '');
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, O.token, teamId);
    /* 团队管理员可设置分工 */
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'add' }, O.token, teamId);
    await ok(`/api/teams/${teamId}/members/${M3.id}`, 'PUT', { duty: '文档与验收' }, M1.token, teamId);
    m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    assert.equal(m.rows.find(u => u.user_id === M3.id).duty, '文档与验收');
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: M1.id, action: 'remove' }, O.token, teamId);
  });
  await test('超管创建账号并加入团队时，岗位 / 分工写入团队分工；通讯录返回 duty', async () => {
    const acc = 'v54e' + tag;
    const r = await ok('/api/members', 'POST', { name: '新成员N' + tag, account: acc, password: PWD, title: '产品设计', teamId }, superToken, teamId);
    const m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    const row = m.rows.find(u => u.user_id === r.user.user_id);
    assert.equal(row.duty, '产品设计');
    assert.equal(row.teamRole, 'member');
    const c = await ok('/api/contacts', 'GET', undefined, O.token, teamId);
    const cm = c.rows.find(u => u.user_id === r.user.user_id);
    assert.ok(cm, '新成员应出现在本团队通讯录');
    assert.equal(cm.duty, '产品设计');
    assert.equal(c.rows.find(u => u.user_id === M2.id).duty, '测试验收');
    /* 新成员应已自动进入团队大群 */
    const b = await ok('/api/bootstrap', 'GET', undefined, O.token, teamId);
    assert.ok(b.chats.find(c2 => c2.kind === 'team').members.includes(r.user.user_id));
  });
  await test('移出成员后其分工不再保留，重新加入不会带出旧分工', async () => {
    await ok(`/api/teams/${teamId}/members/${M4.id}`, 'PUT', { duty: '临时分工' }, O.token, teamId);
    await ok(`/api/teams/${teamId}/members/${M4.id}`, 'DELETE', undefined, O.token, teamId);
    await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [M4.id] }, O.token, teamId);
    const m = await ok('/api/members', 'GET', undefined, O.token, teamId);
    assert.equal(m.rows.find(u => u.user_id === M4.id).duty, '');
  });

  console.log('\n=== 结果 ===');
  console.log(`通过 ${passed} / ${passed + failed}，失败 ${failed}，总耗时 ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('\n测试初始化失败：' + e.stack); process.exit(1); });
