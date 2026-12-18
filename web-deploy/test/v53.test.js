/* CoSpace V5.3 团队大群 / 项目群自动同步、通讯录、成员工作明细、超管控制台测试（零依赖，Node 18+ fetch）
   用法：先在隔离数据目录启动后端，再运行：
     PORT=3116 COSPACE_DATA_DIR=<临时目录> node server.js
     TEST_BASE=http://127.0.0.1:3116 node test/v53.test.js
   覆盖：
     1. 团队大群自动创建与成员同步（建团队 / 注册邀请码加入 / 添加成员 / 移出成员 / 团队改名）
     2. 项目群自动创建与同步（建项目 / 调整成员 / 改项目名 / 删除项目）
     3. 系统群保护：不能手动改成员、改名、设管理员、退出或解散
     4. 团队管理员在团队大群拥有管理权（可撤回成员消息）
     5. 通讯录：本团队所有成员自动成为联系人，已有私聊回填 chatId，不包含外团队成员
     6. 成员工作明细：按项目分类的已完成 / 未完成，团队内可查看、外团队 403
     7. 成员统计按当前团队过滤
     8. 超管控制台概览（全站计数、全部团队、未加入团队标记），普通用户 403
     9. 切换团队仅显示自己已加入的团队（含超管） */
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
  /* ---------- 准备：超管 + 创建者 O + 成员 A1 / A2 + 外部用户 X（自己的团队） ---------- */
  const sup = await ok('/api/auth/login', 'POST', { account: 'memberA', password: PWD }, '');
  const superToken = sup.token;
  const teamName = `协作测试组-${tag}`;
  const oAcc = 'v53o' + tag, a1Acc = 'v53a' + tag, a2Acc = 'v53b' + tag, xAcc = 'v53x' + tag;
  const ro = await ok('/api/auth/register', 'POST', { name: '创建者O' + tag, account: oAcc, password: PWD, teamName }, '');
  const owner = { token: ro.token, id: ro.user.userId };
  const teamId = ro.team.team_id;
  const inviteCode = ro.team.invite_code;
  const r1 = await ok('/api/auth/register', 'POST', { name: '成员A1' + tag, account: a1Acc, password: PWD, inviteCode }, '');
  const r2 = await ok('/api/auth/register', 'POST', { name: '成员A2' + tag, account: a2Acc, password: PWD }, '');
  const rx = await ok('/api/auth/register', 'POST', { name: '外部X' + tag, account: xAcc, password: PWD, teamName: `外部团队-${tag}` }, '');
  const A1 = { token: r1.token, id: r1.user.userId }, A2 = { token: r2.token, id: r2.user.userId }, X = { token: rx.token, id: rx.user.userId };
  let pg1 = '', pg2 = '';

  console.log('\n[一、团队大群自动创建与成员同步]');
  await test('创建团队自动生成「团队大群」，创建者（及已通过邀请码加入的成员）在群内', async () => {
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const g = b.chats.find(c => c.kind === 'team');
    assert.ok(g, '应自动创建团队大群');
    assert.equal(g.name, `${teamName} · 团队大群`);
    assert.ok(g.members.includes(owner.id) && g.members.includes(A1.id), '创建者与已加入成员应在群内');
    assert.equal(g.members.length, 2);
    assert.equal(g.owner_id, owner.id);
  });
  await test('新成员通过邀请码注册加入 → 自动进入团队大群并出现系统消息', async () => {
    const b = await ok('/api/bootstrap', 'GET', undefined, r1.token, teamId);
    assert.equal(b.currentTeamId, teamId);
    const g = b.chats.find(c => c.kind === 'team');
    assert.ok(g, '新成员应自动看到团队大群');
    assert.ok(g.members.includes(A1.id) && g.members.includes(owner.id));
    const msgs = await ok(`/api/chats/${g.chat_id}/messages`, 'GET', undefined, owner.token, teamId);
    assert.ok(msgs.rows.some(m => m.msg_type === 'system' && /加入了团队/.test(m.content)), '应有加入团队的提示消息');
  });
  await test('管理员添加成员 A2 → 大群成员自动 +1 并产生系统消息', async () => {
    await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: [A2.id] }, owner.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const g = b.chats.find(c => c.kind === 'team');
    assert.equal(g.members.length, 3);
    assert.ok(g.members.includes(A2.id));
    const msgs = await ok(`/api/chats/${g.chat_id}/messages`, 'GET', undefined, owner.token, teamId);
    assert.equal(msgs.rows.filter(m => m.msg_type === 'system' && /加入了团队/.test(m.content)).length, 2);
  });
  await test('团队改名 → 团队大群名称自动同步', async () => {
    const nn = `${teamName}·改名`;
    await ok(`/api/teams/${teamId}`, 'PUT', { name: nn }, owner.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    assert.equal(b.chats.find(c => c.kind === 'team').name, `${nn} · 团队大群`);
    await ok(`/api/teams/${teamId}`, 'PUT', { name: teamName }, owner.token, teamId);
  });

  console.log('\n[二、项目群自动创建与同步]');
  await test('创建项目自动生成「项目群」，成员包含创建者与项目成员', async () => {
    pg1 = (await ok('/api/projects', 'POST', { name: `P1-研发-${tag}`, memberIds: [A1.id] }, owner.token, teamId)).projectId;
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const g = b.chats.find(c => c.kind === 'project' && c.project_id === pg1);
    assert.ok(g, '应自动创建项目群');
    assert.equal(g.name, `P1-研发-${tag} · 项目群`);
    assert.ok(g.members.includes(owner.id) && g.members.includes(A1.id) && !g.members.includes(A2.id));
  });
  await test('调整项目成员 → 项目群成员自动同步并产生系统消息', async () => {
    await ok(`/api/projects/${pg1}/members`, 'PUT', { userIds: [A1.id, A2.id] }, owner.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const g = b.chats.find(c => c.kind === 'project' && c.project_id === pg1);
    assert.equal(g.members.length, 3);
    assert.ok(g.members.includes(A2.id), '新项目成员应自动入项目群');
    const msgs = await ok(`/api/chats/${g.chat_id}/messages`, 'GET', undefined, owner.token, teamId);
    assert.ok(msgs.rows.some(m => m.msg_type === 'system' && /加入了项目群/.test(m.content)));
  });
  await test('修改项目名称 → 项目群名称同步；删除项目 → 项目群与消息级联清理', async () => {
    pg2 = (await ok('/api/projects', 'POST', { name: `P2-临时-${tag}`, memberIds: [A1.id] }, owner.token, teamId)).projectId;
    await ok(`/api/projects/${pg2}`, 'PUT', { name: `P2-改名-${tag}` }, owner.token, teamId);
    let b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const g2 = b.chats.find(c => c.kind === 'project' && c.project_id === pg2);
    assert.equal(g2.name, `P2-改名-${tag} · 项目群`);
    await ok(`/api/chats/${g2.chat_id}/messages`, 'POST', { content: '项目群临时消息' }, owner.token, teamId);
    await ok(`/api/projects/${pg2}`, 'DELETE', undefined, owner.token, teamId);
    b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    assert.ok(!b.chats.some(c => c.chat_id === g2.chat_id), '项目删除后项目群应移除');
  });

  console.log('\n[三、系统群保护与团队管理员的管理权]');
  await test('系统群不能手动加人、移出、改名、设管理员、退出或解散（400）', async () => {
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const gt = b.chats.find(c => c.kind === 'team');
    const gp = b.chats.find(c => c.kind === 'project' && c.project_id === pg1);
    for (const c of [gt, gp]) {
      assert.equal(await code(`/api/chats/${c.chat_id}/members`, 'POST', { userIds: [A2.id] }, owner.token, teamId), 400);
      assert.equal(await code(`/api/chats/${c.chat_id}/members/${A1.id}`, 'DELETE', undefined, owner.token, teamId), 400);
      assert.equal(await code(`/api/chats/${c.chat_id}`, 'PUT', { name: 'hack' }, owner.token, teamId), 400);
      assert.equal(await code(`/api/chats/${c.chat_id}/admins`, 'POST', { userId: A1.id, action: 'add' }, owner.token, teamId), 400);
      assert.equal(await code(`/api/chats/${c.chat_id}`, 'DELETE', undefined, owner.token, teamId), 400);
      assert.equal(await code(`/api/chats/${c.chat_id}`, 'DELETE', undefined, A1.token, teamId), 400);
    }
  });
  await test('团队管理员可在团队大群撤回他人消息（无需手动设为群管理员）', async () => {
    await ok(`/api/teams/${teamId}/admins`, 'POST', { userId: A1.id, action: 'add' }, owner.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const gt = b.chats.find(c => c.kind === 'team');
    const m = (await ok(`/api/chats/${gt.chat_id}/messages`, 'POST', { content: `管理员撤回测试-${tag}` }, owner.token, teamId)).message;
    const h = await ok(`/api/chats/${gt.chat_id}/messages`, 'GET', undefined, A1.token, teamId);
    assert.equal(h.chat.isAdmin, true, '团队管理员在团队大群应具有管理权限');
    assert.equal(await code(`/api/chats/${gt.chat_id}/messages/${m.msg_id}`, 'DELETE', undefined, A1.token, teamId), 200);
  });
  await test('移出团队成员 → 自动退出团队大群与项目群，回落到无团队', async () => {
    await ok(`/api/teams/${teamId}/members/${A2.id}`, 'DELETE', undefined, owner.token, teamId);
    const b = await ok('/api/bootstrap', 'GET', undefined, owner.token, teamId);
    const gt = b.chats.find(c => c.kind === 'team');
    const gp = b.chats.find(c => c.kind === 'project' && c.project_id === pg1);
    assert.ok(!gt.members.includes(A2.id), '团队大群应移除被移出成员');
    assert.ok(!gp.members.includes(A2.id), '项目群应移除被移出成员');
    const b2 = await ok('/api/bootstrap', 'GET', undefined, A2.token);
    assert.equal(b2.currentTeamId, '');
    assert.equal(b2.chats.length, 0, '被移出后不再看到该团队任何群聊');
  });

  console.log('\n[四、通讯录（本团队联系人自动建立）]');
  await test('通讯录自动包含本团队其他成员（含角色 / 在线），不包含外团队成员', async () => {
    const c = await ok('/api/contacts', 'GET', undefined, A1.token, teamId);
    const names = c.rows.map(u => u.account);
    assert.ok(names.includes(oAcc), '应包含创建者');
    assert.ok(!names.includes(a2Acc), '已移出的成员不应出现');
    assert.ok(!names.includes(a1Acc), '不包含自己');
    const o = c.rows.find(u => u.account === oAcc);
    assert.equal(o.teamRole, 'owner');
    assert.equal(o.online, true);
    assert.equal(o.chatId, '');
    const cx = await ok('/api/contacts', 'GET', undefined, X.token);
    assert.ok(!cx.rows.some(u => u.account === oAcc || u.account === a1Acc), '外部团队通讯录不包含本团队成员');
  });
  await test('发起私聊后通讯录回填 chatId，再次发起复用同一会话', async () => {
    const d = await ok('/api/chats', 'POST', { chatType: 'direct', memberIds: [owner.id] }, A1.token, teamId);
    const c = await ok('/api/contacts', 'GET', undefined, A1.token, teamId);
    assert.equal(c.rows.find(u => u.account === oAcc).chatId, d.chatId);
    const again = await ok('/api/chats', 'POST', { chatType: 'direct', memberIds: [owner.id] }, A1.token, teamId);
    assert.equal(again.existed, true);
    assert.equal(again.chatId, d.chatId);
  });

  console.log('\n[五、成员工作明细（按项目分类 完成 / 未完成）]');
  let tDone = '', tDoing = '', tTodo = '';
  await test('准备任务：P1 完成 1 + 进行中 1，P2 进行中 1', async () => {
    tDone = (await ok('/api/tasks', 'POST', { title: `已完成任务-${tag}`, projectId: pg1 }, owner.token, teamId)).taskId;
    tDoing = (await ok('/api/tasks', 'POST', { title: `进行中任务-${tag}`, projectId: pg1 }, owner.token, teamId)).taskId;
    // 新建 P3 用于第三类任务，避免与已删除的 P2 冲突
    const p3 = (await ok('/api/projects', 'POST', { name: `P3-专项-${tag}`, memberIds: [A1.id] }, owner.token, teamId)).projectId;
    tTodo = (await ok('/api/tasks', 'POST', { title: `专项任务-${tag}`, projectId: p3 }, owner.token, teamId)).taskId;
    await ok(`/api/tasks/${tDone}/claim`, 'POST', {}, A1.token, teamId);
    await ok(`/api/tasks/${tDone}/submit`, 'POST', {}, A1.token, teamId);
    await ok(`/api/tasks/${tDoing}/claim`, 'POST', {}, A1.token, teamId);
    await ok(`/api/tasks/${tTodo}/claim`, 'POST', {}, A1.token, teamId);
  });
  await test('工作明细：按项目分组，正确区分已完成 / 未完成并汇总', async () => {
    const w = await ok(`/api/members/${A1.id}/work`, 'GET', undefined, owner.token, teamId);
    assert.equal(w.summary.done, 1);
    assert.equal(w.summary.undone, 2);
    assert.equal(w.summary.total, 3);
    const g1 = w.projects.find(p => p.project_id === pg1);
    assert.ok(g1, '应包含 P1 分组');
    assert.deepEqual(g1.done.map(t => t.task_id), [tDone]);
    assert.deepEqual(g1.undone.map(t => t.task_id).sort(), [tDoing].sort());
    const g3 = w.projects.find(p => p.name === `P3-专项-${tag}`);
    assert.ok(g3 && g3.undone.some(t => t.task_id === tTodo));
    assert.ok(!w.projects.some(p => p.name.includes('P2-改名')), '已删除项目不应出现');
    assert.equal(w.user.account, a1Acc);
  });
  await test('工作明细权限：同团队成员可查看；其他团队 403；不在团队的成员 404/403', async () => {
    const self = await ok(`/api/members/${A1.id}/work`, 'GET', undefined, A1.token, teamId);
    assert.equal(self.summary.total, 3);
    assert.equal(await code(`/api/members/${A1.id}/work`, 'GET', undefined, X.token, rx.team.team_id), 403, '目标不在自己团队时返回 403');
    // 外部用户试图带本团队 ID 访问会被回落到自己的团队，目标不在其团队 → 403/404
    const c1 = await code(`/api/members/${A1.id}/work`, 'GET', undefined, X.token, teamId);
    assert.ok(c1 === 403 || c1 === 404, '外团队用户不得查看本团队成员工作，实际 ' + c1);
    const c2 = await code(`/api/members/${A1.id}/work`, 'GET', undefined, A2.token, teamId);
    assert.ok(c2 === 400 || c2 === 403, '已不在团队的成员不得查看，实际 ' + c2);
  });
  await test('成员列表统计按当前团队过滤（不混入其他团队数据）', async () => {
    const m = await ok('/api/members', 'GET', undefined, owner.token, teamId);
    const row = m.rows.find(u => u.user_id === A1.id);
    assert.equal(row.taskCount, 3, '本团队任务数应为 3');
    assert.equal(row.doneTaskCount, 1);
    assert.ok(m.rows.every(u => u.teamRole), '当前团队成员列表只包含本团队成员');
    assert.ok(!m.rows.some(u => u.user_id === X.id), '不应包含外团队用户');
  });

  console.log('\n[六、超管控制台与「仅已加入团队」]');
  await test('切换列表仅显示已加入团队：创建者只看到自己的团队，超管未加入时看不到该测试团队', async () => {
    const mine = await ok('/api/teams', 'GET', undefined, owner.token);
    assert.ok(mine.rows.some(t => t.team_id === teamId));
    assert.equal(mine.rows.length, 1);
    const ts = await ok('/api/teams', 'GET', undefined, superToken);
    assert.ok(!ts.rows.some(t => t.team_id === teamId), '超管未加入的团队不应出现在切换列表');
    const boot = await ok('/api/bootstrap', 'GET', undefined, superToken, teamId);
    assert.ok(!boot.teams.some(t => t.team_id === teamId));
    assert.notEqual(boot.currentTeamId, teamId);
  });
  await test('超管控制台概览：全站计数与全部团队（含未加入标记、创建者、管理员、成员/项目/任务/文档/群聊统计）', async () => {
    const ov = await ok('/api/admin/overview', 'GET', undefined, superToken);
    assert.ok(ov.counts.users >= 5 && ov.counts.teams >= 3);
    assert.ok(ov.counts.projects >= 2 && ov.counts.tasks >= 3 && ov.counts.messages >= 1);
    assert.ok(typeof ov.counts.online === 'number' && typeof ov.counts.groupChats === 'number');
    const t = ov.teams.find(x => x.team_id === teamId);
    assert.ok(t, '超管控制台应列出未加入的团队');
    assert.equal(t.name, teamName);
    assert.equal(t.joined, false);
    assert.equal(t.owner_account, oAcc);
    assert.equal(t.memberCount, 2, '当前成员：创建者 + A1（A2 已移出）');
    assert.equal(t.projectCount, 2, 'P1 与 P3');
    assert.equal(t.taskCount, 3);
    assert.equal(t.admins.length, 1);
    assert.equal(t.admins[0].name, '成员A1' + tag);
    assert.ok(t.chatCount >= 4, '应含团队大群 + 项目群 + 私聊等');
    assert.equal(t.invite_code, inviteCode);
  });
  await test('超管控制台仅超管可访问（普通用户 403）', async () => {
    assert.equal(await code('/api/admin/overview', 'GET', undefined, owner.token, teamId), 403);
    assert.equal(await code('/api/admin/overview', 'GET', undefined, A1.token, teamId), 403);
  });
  await test('超管在控制台加入团队后即可切换进入；退出后再次不可见', async () => {
    await ok(`/api/teams/${teamId}/members`, 'POST', { userIds: ['u1'] }, superToken, teamId);
    const ts = await ok('/api/teams', 'GET', undefined, superToken);
    assert.ok(ts.rows.some(t => t.team_id === teamId), '加入后出现在切换列表');
    const boot = await ok('/api/bootstrap', 'GET', undefined, superToken, teamId);
    assert.equal(boot.currentTeamId, teamId);
    assert.ok(boot.projects.some(p => p.project_id === pg1));
    const ov = await ok('/api/admin/overview', 'GET', undefined, superToken);
    assert.equal(ov.teams.find(x => x.team_id === teamId).joined, true);
    await ok(`/api/teams/${teamId}/members/u1`, 'DELETE', undefined, owner.token, teamId);
    assert.ok(!(await ok('/api/teams', 'GET', undefined, superToken)).rows.some(t => t.team_id === teamId));
  });
  await test('删除团队 → 系统群聊与项目群一并级联清理', async () => {
    const t2Name = `临时清理团队-${tag}`;
    const rt = await ok('/api/auth/register', 'POST', { name: '临时创建者' + tag, account: 'v53t' + tag, password: PWD, teamName: t2Name }, '');
    const td = rt.team.team_id;
    const p = (await ok('/api/projects', 'POST', { name: '临时项目' }, rt.token, td)).projectId;
    await ok('/api/tasks', 'POST', { title: '临时任务', projectId: p }, rt.token, td);
    let b = await ok('/api/bootstrap', 'GET', undefined, rt.token, td);
    assert.ok(b.chats.some(c => c.kind === 'team') && b.chats.some(c => c.kind === 'project'));
    await ok(`/api/teams/${td}`, 'DELETE', undefined, rt.token, td);
    const ov = await ok('/api/admin/overview', 'GET', undefined, superToken);
    assert.ok(!ov.teams.some(x => x.team_id === td), '团队应从全站团队列表消失');
  });

  console.log('\n=== 结果 ===');
  console.log(`通过 ${passed} / ${passed + failed}，失败 ${failed}，总耗时 ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('\n测试初始化失败：' + e.stack); process.exit(1); });
