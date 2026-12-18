/* CoSpace V5 多团队隔离 & 多人群组即时通讯测试（零依赖，Node 18+ fetch）
   用法：先在隔离数据目录启动后端，再运行：
     PORT=3112 COSPACE_DATA_DIR=<临时目录> node server.js
     TEST_BASE=http://127.0.0.1:3112 node test/multiteam.test.js
   测试自带数据构建（随机后缀账号，可在任意实例上重复运行，不依赖演示数据）。
   覆盖：
     1. 多团队（租户）数据隔离：bootstrap / 搜索 / 统计 / 跨团队写 403 / 伪造 X-Team-Id
     2. 同一用户多团队角色互不影响（owner / admin / member）
     3. 项目级隔离：项目成员、任务创建与审核、成员调整、项目删除级联
     4. 多人群组即时通讯：8 人群并发发送 24 条、增量游标、已读未读、撤回
     5. 群管理权限：群主 / 群管理员 / 普通成员，退群 vs 解散
     6. 跨团队群聊隔离、群成员必须为本团队成员、私聊按团队独立
     7. 规模与性能：7 人 × 30 轮 = 210 条并发消息、列表与聚合耗时
     8. 团队管理：管理员加人/移人、不能移出创建者、移除成员连带清理项目与群聊、删除团队级联 */
const assert = require('node:assert/strict');

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const T0 = Date.now();
const tag = Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
let passed = 0, failed = 0;
const perf = {};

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
  assert.ok(expect.includes(r.status), `${method} ${path} 期望 ${expect.join('/')} 实际 ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  return r.data;
}
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '  → ' + e.message); }
}
const code = async (path, method, body, token, teamId) => (await call(path, method, body, token, teamId)).status;

/* ================= 准备：注册 10 个用户，构建 3 个团队 / 6 个项目 ================= */
const U = {}; // 1..10 -> { id, token, account, name }
let superToken = '';
let teamA = '', teamB = '', teamC = '';
let A1 = '', A2 = '', A3 = '', B1 = '', B2 = '', C1 = '';
let kbA = '', docA = '', kbB = '', docB = '', circleA = '', circleB = '';
let G1 = '', G2 = '', Gtmp = '', Gperf = '', dA = '', dB = '';
let TA1 = '', TA2 = '', TA3 = '', TA4 = '', TB1 = '';

async function prepare() {
  const sup = await call('/api/auth/login', 'POST', { account: 'memberA', password: '123456' }, '');
  assert.equal(sup.status, 200, '超管 memberA 登录失败：' + JSON.stringify(sup.data));
  superToken = sup.data.token;

  for (let i = 1; i <= 10; i++) {
    const account = `mt${tag}u${i}`;
    const r = await call('/api/auth/register', 'POST', { name: `测试用户${i}`, account, password: '123456' }, '');
    assert.equal(r.status, 201, `注册 ${account} 失败：${JSON.stringify(r.data)}`);
    U[i] = { id: r.data.user.userId, token: r.data.token, account, name: `测试用户${i}` };
  }

  /* 团队：A(U1 owner, U3 admin; 成员 U1,U2,U3,U4,U5,U6,U9,U10 共 8 人)
          B(U2 owner, U5 admin; 成员 U2,U3,U5,U6,U7 共 5 人)
          C(U8 owner; 仅 U8) */
  teamA = (await ok('/api/teams', 'POST', { name: `隔离测试A-${tag}`, desc: '团队 A' }, U[1].token)).teamId;
  await ok(`/api/teams/${teamA}/members`, 'POST', { userIds: [U[2].id, U[3].id, U[4].id, U[5].id, U[6].id, U[9].id, U[10].id] }, U[1].token, teamA);
  await ok(`/api/teams/${teamA}/admins`, 'POST', { userId: U[3].id, action: 'add' }, U[1].token, teamA);

  teamB = (await ok('/api/teams', 'POST', { name: `隔离测试B-${tag}`, desc: '团队 B' }, U[2].token)).teamId;
  await ok(`/api/teams/${teamB}/members`, 'POST', { userIds: [U[3].id, U[5].id, U[6].id, U[7].id] }, U[2].token, teamB);
  await ok(`/api/teams/${teamB}/admins`, 'POST', { userId: U[5].id, action: 'add' }, U[2].token, teamB);

  teamC = (await ok('/api/teams', 'POST', { name: `隔离测试C-${tag}`, desc: '团队 C' }, U[8].token)).teamId;

  /* 项目 */
  A1 = (await ok('/api/projects', 'POST', { name: `A1-核心研发-${tag}`, status: '进行中', memberIds: [U[1].id, U[2].id, U[4].id] }, U[1].token, teamA)).projectId;
  A2 = (await ok('/api/projects', 'POST', { name: `A2-市场活动-${tag}`, status: '进行中', memberIds: [U[3].id, U[5].id] }, U[3].token, teamA)).projectId;
  A3 = (await ok('/api/projects', 'POST', { name: `A3-数据专项-${tag}`, status: '规划中', memberIds: [U[1].id, U[3].id] }, U[1].token, teamA)).projectId;
  B1 = (await ok('/api/projects', 'POST', { name: `B1-支付重构-${tag}`, status: '进行中', memberIds: [U[2].id, U[3].id, U[6].id, U[7].id] }, U[2].token, teamB)).projectId;
  B2 = (await ok('/api/projects', 'POST', { name: `B2-增长实验-${tag}`, status: '进行中', memberIds: [U[5].id, U[6].id] }, U[5].token, teamB)).projectId;
  C1 = (await ok('/api/projects', 'POST', { name: `C1-独立项目-${tag}`, status: '进行中', memberIds: [U[8].id] }, U[8].token, teamC)).projectId;

  /* 任务 */
  TA1 = (await ok('/api/tasks', 'POST', { title: `TA1-待验证-${tag}`, projectId: A1 }, U[1].token, teamA)).taskId;
  TA2 = (await ok('/api/tasks', 'POST', { title: `TA2-待领取-${tag}`, projectId: A1 }, U[1].token, teamA)).taskId;
  TA3 = (await ok('/api/tasks', 'POST', { title: `TA3-项目外领取-${tag}`, projectId: A1 }, U[1].token, teamA)).taskId;
  TA4 = (await ok('/api/tasks', 'POST', { title: `TA4-市场任务-${tag}`, projectId: A2 }, U[3].token, teamA)).taskId;
  TB1 = (await ok('/api/tasks', 'POST', { title: `TB1-支付任务-${tag}`, projectId: B1 }, U[2].token, teamB)).taskId;

  /* A 团队知识库、文档、圈子（供隔离断言使用） */
  kbA = (await ok('/api/kbs', 'POST', { name: `A-知识库-${tag}` }, U[1].token, teamA)).kbId;
  docA = (await ok('/api/documents', 'POST', { title: `隔离词${tag}-A-文档`, content: `团队A的隔离测试内容 ${tag}`, kbId: kbA }, U[1].token, teamA)).docId;
  circleA = (await ok('/api/circles', 'POST', { name: `A-圈子-${tag}` }, U[1].token, teamA)).circleId;

  /* B 团队知识库、文档、圈子 */
  kbB = (await ok('/api/kbs', 'POST', { name: `B-知识库-${tag}` }, U[2].token, teamB)).kbId;
  docB = (await ok('/api/documents', 'POST', { title: `隔离词${tag}-B-文档`, content: `团队B的隔离测试内容 ${tag}`, kbId: kbB }, U[2].token, teamB)).docId;
  circleB = (await ok('/api/circles', 'POST', { name: `B-圈子-${tag}` }, U[2].token, teamB)).circleId;
}

/* ================= 测试主体 ================= */
(async () => {
  console.log('\n=== CoSpace 多团队隔离 & 多人群组即时通讯测试 ===');
  console.log('后端：' + BASE + '  数据标记：' + tag + '\n');
  await prepare();
  console.log('准备完成：3 个测试团队（A 8 人 / B 5 人 / C 1 人）、6 个项目、6 个任务、2 个知识库与文档\n');

  /* ---------- 一、多团队数据隔离 ---------- */
  console.log('[一、多团队（租户）数据隔离]');
  await test('A 团队 bootstrap 只返回 A 的项目/用户/任务，不含 B、C 数据', async () => {
    const r = await call('/api/bootstrap', 'GET', undefined, U[1].token, teamA);
    assert.equal(r.status, 200);
    const b = r.data;
    assert.equal(b.currentTeamId, teamA);
    const pids = b.projects.map(p => p.project_id);
    assert.ok(pids.includes(A1) && pids.includes(A2) && pids.includes(A3), 'A 应包含自己的 3 个项目');
    assert.ok(!pids.includes(B1) && !pids.includes(B2) && !pids.includes(C1), 'A 不应出现 B/C 的项目');
    assert.ok(!b.users.some(u => u.user_id === U[7].id || u.user_id === U[8].id), 'A 的成员列表不应含仅属于 B/C 的用户');
    assert.ok(b.users.some(u => u.user_id === U[9].id), 'A 的成员列表应含 U9');
    assert.equal(b.permissions.canManageTeam, true, 'U1 是 A 的创建者');
    const tids = b.tasks.map(t => t.task_id);
    assert.ok(tids.includes(TA1) && tids.includes(TA4));
    assert.ok(!tids.includes(TB1), 'A 的任务列表不应含 B 团队任务');
  });
  await test('B 团队 bootstrap 不含 A 团队的项目、任务与 A 独有成员', async () => {
    const b = (await ok('/api/bootstrap', 'GET', undefined, U[7].token, teamB));
    assert.equal(b.currentTeamId, teamB);
    const pids = b.projects.map(p => p.project_id);
    assert.ok(pids.includes(B1) && pids.includes(B2));
    assert.ok(!pids.includes(A1) && !pids.includes(C1));
    assert.ok(!b.users.some(u => [U[1].id, U[4].id, U[9].id, U[10].id].includes(u.user_id)), 'B 的成员不应含仅属于 A 的用户');
    assert.ok(b.users.some(u => u.user_id === U[1].id) === false);
    assert.ok(b.tasks.some(t => t.task_id === TB1));
    assert.ok(!b.tasks.some(t => t.task_id === TA1));
  });
  await test('各团队成员数正确（A=8、B=5、C=1）', async () => {
    for (const [user, tid, n] of [[U[1], teamA, 8], [U[2], teamB, 5], [U[8], teamC, 1]]) {
      const b = await ok('/api/bootstrap', 'GET', undefined, user.token, tid);
      assert.equal(b.users.length, n, `团队 ${tid} 成员数`);
    }
  });
  await test('伪造 X-Team-Id 不会返回其他团队数据（U8 请求 A → 回落到 C）', async () => {
    const boot = await ok('/api/bootstrap', 'GET', undefined, U[8].token, teamA);
    assert.equal(boot.currentTeamId, teamC, 'U8 不属于 A，应回落到自己的团队 C');
    const pids = boot.projects.map(p => p.project_id);
    assert.ok(pids.includes(C1));
    assert.ok(!pids.includes(A1) && !pids.includes(B1), '不得泄露 A/B 项目');
    assert.ok(!boot.users.some(u => u.user_id === U[1].id));
  });
  await test('伪造 X-Team-Id 不会返回其他团队数据（U1 请求 B → 回落 A）', async () => {
    const boot = await ok('/api/bootstrap', 'GET', undefined, U[1].token, teamB);
    assert.equal(boot.currentTeamId, teamA);
    assert.ok(!boot.projects.some(p => p.project_id === B1));
  });
  await test('跨团队文档读取/修改/删除/收藏全部 403（U7 仅属 B）', async () => {
    assert.equal(await code(`/api/documents/${docA}/favorite`, 'POST', {}, U[7].token, teamA), 403);
    assert.equal(await code(`/api/documents/${docA}`, 'PUT', { title: 'hacked' }, U[7].token, teamA), 403);
    assert.equal(await code(`/api/documents/${docA}`, 'DELETE', undefined, U[7].token, teamA), 403);
    assert.equal(await code('/api/folders', 'POST', { name: 'hack', kbId: kbA }, U[7].token, teamA), 403);
  });
  await test('跨团队建任务 / 改项目 / 删项目 403', async () => {
    assert.equal(await code('/api/tasks', 'POST', { title: 'hack-task', projectId: A1 }, U[7].token, teamA), 403);
    assert.equal(await code(`/api/projects/${A1}`, 'PUT', { name: 'hack' }, U[7].token, teamA), 403);
    assert.equal(await code(`/api/projects/${A1}`, 'DELETE', undefined, U[7].token, teamA), 403);
    assert.equal(await code(`/api/projects/${A1}/members`, 'PUT', { userIds: [U[7].id] }, U[7].token, teamA), 403);
  });
  await test('跨团队发动态（引用 A 圈子）403', async () => {
    assert.equal(await code('/api/posts', 'POST', { circleId: circleA, content: 'hack post' }, U[7].token, teamA), 403);
  });
  await test('伪造团队头写知识库不会污染 A：实际落在 U7 自己的 B 团队', async () => {
    const kbId = (await ok('/api/kbs', 'POST', { name: `U7-伪造写入-${tag}` }, U[7].token, teamA)).kbId;
    const bA = await ok('/api/bootstrap', 'GET', undefined, U[1].token, teamA);
    const bB = await ok('/api/bootstrap', 'GET', undefined, U[7].token, teamB);
    assert.ok(!bA.kbs.some(k => k.kb_id === kbId), 'A 团队不应出现该知识库');
    assert.ok(bB.kbs.some(k => k.kb_id === kbId), '应落在 U7 所在的 B 团队');
  });
  await test('普通用户不能管理其他团队（改团队/加人/设管理员/删团队 403）', async () => {
    assert.equal(await code(`/api/teams/${teamA}`, 'PUT', { name: 'hacked' }, U[7].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}/members`, 'POST', { userIds: [U[7].id] }, U[7].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}/admins`, 'POST', { userId: U[7].id }, U[7].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}`, 'DELETE', undefined, U[7].token, teamA), 403);
  });
  await test('成员目录 / 在线列表 / 会话列表按团队过滤', async () => {
    const m = await ok('/api/members', 'GET', undefined, U[7].token, teamB);
    assert.ok(!m.rows.some(u => u.user_id === U[1].id), 'B 团队成员目录不应含 U1');
    assert.ok(m.rows.some(u => u.user_id === U[7].id));
    const on = await ok('/api/rtc/online', 'GET', undefined, U[7].token, teamB);
    assert.ok(!on.rows.some(u => u.user_id === U[1].id));
    assert.ok(on.rows.some(u => u.user_id === U[2].id));
  });
  await test('搜索按团队隔离：同一关键词在 A / B 只命中各自文档', async () => {
    const q = encodeURIComponent(`隔离词${tag}`);
    const sA = await ok(`/api/search?q=${q}`, 'GET', undefined, U[1].token, teamA);
    const sB = await ok(`/api/search?q=${q}`, 'GET', undefined, U[7].token, teamB);
    assert.ok(sA.docs.some(d => d.doc_id === docA), 'A 搜索应命中 docA');
    assert.ok(!sA.docs.some(d => d.doc_id === docB), 'A 搜索不应命中 B 的文档');
    assert.ok(sB.docs.some(d => d.doc_id === docB), 'B 搜索应命中 docB');
    assert.ok(!sB.docs.some(d => d.doc_id === docA), 'B 搜索不应命中 A 的文档');
  });
  await test('统计按团队隔离：A / B 统计与各自 bootstrap 数据一致', async () => {
    const stA = await ok('/api/stats', 'GET', undefined, U[1].token, teamA);
    const stB = await ok('/api/stats', 'GET', undefined, U[7].token, teamB);
    const bA = await ok('/api/bootstrap', 'GET', undefined, U[1].token, teamA);
    const bB = await ok('/api/bootstrap', 'GET', undefined, U[7].token, teamB);
    assert.equal(stA.totalTasks, bA.tasks.length);
    assert.equal(stB.totalTasks, bB.tasks.length);
    assert.ok(stA.totalTasks > stB.totalTasks, 'A 团队任务数应多于 B（A 有 4 个基础任务，B 有 1 个）');
    assert.ok(stA.docCount >= 1 && stB.docCount >= 1);
  });
  await test('V5.3 团队切换仅显示已加入团队；超管通过控制台查看全部团队，加入后可进入；导出/日志 403', async () => {
    const ts = await ok('/api/teams', 'GET', undefined, superToken);
    const names = ts.rows.map(t => t.name);
    assert.ok(!names.includes(`隔离测试A-${tag}`) && !names.includes(`隔离测试B-${tag}`), '未加入的团队不应出现在切换列表');
    const ov = await ok('/api/admin/overview', 'GET', undefined, superToken);
    const names2 = ov.teams.map(t => t.name);
    assert.ok(names2.includes(`隔离测试A-${tag}`) && names2.includes(`隔离测试B-${tag}`) && names2.includes(`隔离测试C-${tag}`), '超管控制台应能看到全站所有团队');
    assert.equal(await code('/api/admin/overview', 'GET', undefined, U[1].token, teamA), 403);
    const bsBefore = await ok('/api/bootstrap', 'GET', undefined, superToken, teamA);
    assert.notEqual(bsBefore.currentTeamId, teamA, '超管未加入前不能直接切到 A 团队');
    await ok(`/api/teams/${teamA}/members`, 'POST', { userIds: ['u1'] }, superToken, teamA);
    const bsA = await ok('/api/bootstrap', 'GET', undefined, superToken, teamA);
    assert.ok(bsA.projects.some(p => p.project_id === A1));
    assert.ok((await ok('/api/teams', 'GET', undefined, superToken)).rows.some(t => t.team_id === teamA), '加入后出现在切换列表');
    await ok(`/api/teams/${teamA}/members/u1`, 'DELETE', undefined, U[1].token, teamA);
    assert.ok(!(await ok('/api/teams', 'GET', undefined, superToken)).rows.some(t => t.team_id === teamA), '退出后不再出现在切换列表');
    assert.equal(await code('/api/export', 'GET', undefined, U[1].token, teamA), 403);
    assert.equal(await code('/api/logs', 'GET', undefined, U[1].token, teamA), 403);
    assert.equal(await code('/api/all-documents', 'GET', undefined, U[1].token, teamA), 403);
    const exp = await call('/api/export', 'GET', undefined, superToken, teamA);
    assert.equal(exp.status, 200);
  });

  /* ---------- 二、多团队用户的角色互不影响 ---------- */
  console.log('\n[二、同一用户多团队角色互不影响]');
  await test('U3：在 A 是管理员（可建项目），在 B 是普通成员（403）', async () => {
    const a4 = await call('/api/projects', 'POST', { name: `A4-管理员创建-${tag}` }, U[3].token, teamA);
    assert.equal(a4.status, 201);
    const b3 = await call('/api/projects', 'POST', { name: `B3-越权创建-${tag}` }, U[3].token, teamB);
    assert.equal(b3.status, 403);
  });
  await test('U5：在 B 是管理员（可建项目），在 A 是普通成员（403）', async () => {
    const b4 = await call('/api/projects', 'POST', { name: `B4-管理员创建-${tag}` }, U[5].token, teamB);
    assert.equal(b4.status, 201);
    const inA = await call('/api/projects', 'POST', { name: `A-越权创建-${tag}` }, U[5].token, teamA);
    assert.equal(inA.status, 403);
  });
  await test('U3 在 A / B 的 bootstrap 项目集不同，permissions 随团队变化', async () => {
    const bA = await ok('/api/bootstrap', 'GET', undefined, U[3].token, teamA);
    const bB = await ok('/api/bootstrap', 'GET', undefined, U[3].token, teamB);
    assert.equal(bA.permissions.canManageTeam, true);
    assert.equal(bB.permissions.canManageTeam, false);
    assert.ok(bA.projects.some(p => p.project_id === A1) && !bA.projects.some(p => p.project_id === B1));
    assert.ok(bB.projects.some(p => p.project_id === B1) && !bB.projects.some(p => p.project_id === A1));
  });
  await test('U3 切换默认团队：switch 后不带 X-Team-Id 的请求落到新团队', async () => {
    await ok(`/api/teams/${teamB}/switch`, 'POST', {}, U[3].token);
    const b = await ok('/api/bootstrap', 'GET', undefined, U[3].token);
    assert.equal(b.currentTeamId, teamB);
    assert.equal(b.permissions.canManageTeam, false);
    await ok(`/api/teams/${teamA}/switch`, 'POST', {}, U[3].token);
    const b2 = await ok('/api/bootstrap', 'GET', undefined, U[3].token);
    assert.equal(b2.currentTeamId, teamA);
    assert.equal(b2.permissions.canManageTeam, true);
  });
  await test('U3 在 A 可对任意项目建任务（团队管理员），在 B 对非自己创建的项目建任务 403', async () => {
    const rA = await call('/api/tasks', 'POST', { title: `TA-A3-管理员建-${tag}`, projectId: A3 }, U[3].token, teamA);
    assert.equal(rA.status, 201);
    const rB = await call('/api/tasks', 'POST', { title: `TB-越权建-${tag}`, projectId: B1 }, U[3].token, teamB);
    assert.equal(rB.status, 403);
  });
  await test('U2（B 创建者 / A 普通成员）：B 可建任务，A 不可建任务', async () => {
    const rB = await call('/api/tasks', 'POST', { title: `TB2-创建者建-${tag}`, projectId: B1 }, U[2].token, teamB);
    assert.equal(rB.status, 201);
    const rA = await call('/api/tasks', 'POST', { title: `TA-普通成员越权-${tag}`, projectId: A1 }, U[2].token, teamA);
    assert.equal(rA.status, 403);
  });

  /* ---------- 三、项目级隔离与管理 ---------- */
  console.log('\n[三、项目级隔离：成员 / 任务 / 审核 / 成员调整 / 删除级联]');
  await test('项目成员可领取任务（U4 领 TA1，U2 领 TA2）', async () => {
    assert.equal(await code(`/api/tasks/${TA1}/claim`, 'POST', {}, U[4].token, teamA), 200);
    assert.equal(await code(`/api/tasks/${TA2}/claim`, 'POST', {}, U[2].token, teamA), 200);
  });
  await test('非项目成员不能领取任务（U5、U9 领 A1 任务 403）', async () => {
    assert.equal(await code(`/api/tasks/${TA3}/claim`, 'POST', {}, U[5].token, teamA), 403);
    assert.equal(await code(`/api/tasks/${TA3}/claim`, 'POST', {}, U[9].token, teamA), 403);
  });
  await test('跨项目领取被拒（U4 非 A2 成员，领取 A2 任务 403）；A2 成员 U5 可领取', async () => {
    assert.equal(await code(`/api/tasks/${TA4}/claim`, 'POST', {}, U[4].token, teamA), 403);
    assert.equal(await code(`/api/tasks/${TA4}/claim`, 'POST', {}, U[5].token, teamA), 200);
  });
  await test('B 项目成员 U6 在 B 团队可领取任务，在 A 团队不能领取 A1 任务', async () => {
    assert.equal(await code(`/api/tasks/${TB1}/claim`, 'POST', {}, U[6].token, teamB), 200);
    assert.equal(await code(`/api/tasks/${TA3}/claim`, 'POST', {}, U[6].token, teamA), 403);
  });
  await test('任务提交与审核：本人提交成功；普通成员/项目成员不可审核；创建者可审核', async () => {
    assert.equal(await code(`/api/tasks/${TA1}/submit`, 'POST', {}, U[4].token, teamA), 200);
    assert.equal(await code(`/api/tasks/${TA1}/review`, 'POST', { comment: 'x' }, U[4].token, teamA), 403);
    assert.equal(await code(`/api/tasks/${TA1}/review`, 'POST', { comment: 'x' }, U[2].token, teamA), 403, 'A1 普通成员不能审核');
    assert.equal(await code(`/api/tasks/${TA1}/review`, 'POST', { comment: '通过' }, U[1].token, teamA), 200);
    const b = await ok('/api/bootstrap', 'GET', undefined, U[1].token, teamA);
    assert.equal(b.tasks.find(t => t.task_id === TA1).status, '已完成');
  });
  await test('项目成员调整：非管理员 403；创建者可调整，且只能选本团队成员（U7 被过滤）', async () => {
    assert.equal(await code(`/api/projects/${A1}/members`, 'PUT', { userIds: [U[1].id, U[2].id] }, U[4].token, teamA), 403);
    const r = await ok(`/api/projects/${A1}/members`, 'PUT', { userIds: [U[1].id, U[2].id, U[4].id, U[3].id, U[7].id] }, U[1].token, teamA);
    assert.ok(r.members.includes(U[3].id), '本团队成员 U3 应加入');
    assert.ok(!r.members.includes(U[7].id), '非 A 团队成员 U7 应被过滤');
  });
  await test('项目删除级联：普通成员 403；管理员删除后项目与任务一起消失', async () => {
    const p = (await ok('/api/projects', 'POST', { name: `A-del-${tag}`, memberIds: [U[3].id] }, U[3].token, teamA)).projectId;
    const t = (await ok('/api/tasks', 'POST', { title: `T-del-${tag}`, projectId: p }, U[3].token, teamA)).taskId;
    assert.equal(await code(`/api/projects/${p}`, 'DELETE', undefined, U[4].token, teamA), 403);
    assert.equal(await code(`/api/projects/${p}`, 'DELETE', undefined, U[3].token, teamA), 200);
    const b = await ok('/api/bootstrap', 'GET', undefined, U[1].token, teamA);
    assert.ok(!b.projects.some(x => x.project_id === p));
    assert.ok(!b.tasks.some(x => x.task_id === t));
  });

  /* ---------- 四、多人群组即时通讯 ---------- */
  console.log('\n[四、多人群组即时通讯（8 人群 G1）]');
  const groupMembers = [U[1], U[2], U[3], U[4], U[5], U[6], U[9], U[10]]; // A 团队 8 人
  await test('创建 8 人群聊：成员 8 人、群主为创建者、普通成员 isAdmin=false', async () => {
    const r = await call('/api/chats', 'POST', { chatType: 'group', name: `A-全员群-${tag}`, memberIds: groupMembers.map(u => u.id) }, U[1].token, teamA);
    assert.equal(r.status, 201);
    G1 = r.data.chatId;
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[9].token, teamA);
    assert.equal(h.chat.members.length, 8);
    assert.equal(h.chat.isOwner, false);
    assert.equal(h.chat.isAdmin, false);
    const h1 = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[1].token, teamA);
    assert.equal(h1.chat.isOwner, true);
    assert.equal(h1.chat.isAdmin, true);
  });

  let concurrent24Ms = 0, inc8Ms = 0;
  const concurrentContents = [];
  await test('8 人并发各发 3 条（共 24 条）：全部成功、无丢无重、ts 严格递增', async () => {
    const jobs = [];
    for (let round = 0; round < 3; round++) {
      for (const u of groupMembers) {
        const content = `并发-${tag}-r${round}-${u.name}`;
        concurrentContents.push(content);
        jobs.push({ u, content });
      }
    }
    const t0 = Date.now();
    const rs = await Promise.all(jobs.map(j => call(`/api/chats/${G1}/messages`, 'POST', { content: j.content }, j.u.token, teamA)));
    concurrent24Ms = Date.now() - t0;
    perf['8人并发 24 条发送总耗时(ms)'] = concurrent24Ms;
    rs.forEach((r, i) => assert.equal(r.status, 201, `第 ${i} 条发送失败 ${r.status} ${JSON.stringify(r.data)}`));
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[3].token, teamA);
    assert.equal(h.rows.length, 24, '应恰好 24 条消息');
    assert.equal(new Set(h.rows.map(m => m.msg_id)).size, 24, 'msg_id 不应重复');
    assert.equal(new Set(h.rows.map(m => m.content)).size, 24, 'content 不应重复');
    const got = new Set(h.rows.map(m => m.content));
    for (const c of concurrentContents) assert.ok(got.has(c), '缺少消息：' + c);
    for (let i = 1; i < h.rows.length; i++) assert.ok(h.rows[i].ts > h.rows[i - 1].ts, `ts 必须严格递增（第 ${i} 条 ${h.rows[i].ts} <= ${h.rows[i - 1].ts}）`);
  });
  await test('增量游标 after=最后一条 ts：并发再发 8 条，恰好拉回 8 条且不漏不重', async () => {
    const before = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[9].token, teamA);
    const maxTs = before.rows[before.rows.length - 1].ts;
    const expect = groupMembers.map(u => `增量-${tag}-${u.name}`);
    const t0 = Date.now();
    const rs = await Promise.all(groupMembers.map((u, i) => call(`/api/chats/${G1}/messages`, 'POST', { content: expect[i] }, u.token, teamA)));
    inc8Ms = Date.now() - t0;
    perf['8人并发 8 条 + 增量拉取(ms)'] = inc8Ms;
    rs.forEach(r => assert.equal(r.status, 201));
    const inc = await ok(`/api/chats/${G1}/messages?after=${maxTs}`, 'GET', undefined, U[9].token, teamA);
    assert.equal(inc.rows.length, 8, '增量应恰好 8 条');
    assert.equal(new Set(inc.rows.map(m => m.content)).size, 8);
    for (const c of expect) assert.ok(inc.rows.some(m => m.content === c), '增量缺少：' + c);
    for (const m of inc.rows) assert.ok(m.ts > maxTs, '增量消息 ts 必须大于游标');
  });
  await test('未读数与已读：U9 未读 28 → read 后 0 → 新消息 2 → 自己再发仍为 2', async () => {
    const unreadOf = async () => {
      const cs = await ok('/api/chats', 'GET', undefined, U[9].token, teamA);
      return cs.rows.find(c => c.chat_id === G1).unread;
    };
    assert.equal(await unreadOf(), 28, 'U9 发了 4 条，其余 28 条应为未读');
    await ok(`/api/chats/${G1}/read`, 'POST', {}, U[9].token, teamA);
    assert.equal(await unreadOf(), 0);
    await ok(`/api/chats/${G1}/messages`, 'POST', { content: `已读后-${tag}-1` }, U[1].token, teamA);
    await ok(`/api/chats/${G1}/messages`, 'POST', { content: `已读后-${tag}-2` }, U[1].token, teamA);
    assert.equal(await unreadOf(), 2);
    await ok(`/api/chats/${G1}/messages`, 'POST', { content: `自己发不算未读-${tag}` }, U[9].token, teamA);
    assert.equal(await unreadOf(), 2);
  });
  await test('撤回：只能撤回自己的消息；空消息/超长消息被拒；其他团队成员访问群 403', async () => {
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[9].token, teamA);
    const mine = h.rows.find(m => m.user_id === U[9].id);
    assert.ok(mine, '应能找到 U9 的消息');
    assert.equal(await code(`/api/chats/${G1}/messages/${mine.msg_id}`, 'DELETE', undefined, U[2].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/messages/${mine.msg_id}`, 'DELETE', undefined, U[9].token, teamA), 200);
    const h2 = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[9].token, teamA);
    assert.ok(!h2.rows.some(m => m.msg_id === mine.msg_id), '撤回后消息应消失');
    assert.equal(await code(`/api/chats/${G1}/messages`, 'POST', { content: '   ' }, U[9].token, teamA), 400);
    assert.equal(await code(`/api/chats/${G1}/messages`, 'POST', { content: '长'.repeat(2001) }, U[9].token, teamA), 400);
    assert.equal(await code(`/api/chats/${G1}/messages`, 'POST', { content: 'hi' }, U[7].token, teamA), 403, '其他团队成员访问该群消息应 403');
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[7].token, teamA), 403);
  });

  /* ---------- 五、群管理权限 ---------- */
  console.log('\n[五、群管理权限：群主 / 群管理员 / 普通成员]');
  await test('普通成员（即使团队管理员 U3）无群管理权：改名/加人/移人/设管理员/撤回他人全部 403', async () => {
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[1].token, teamA);
    const msgU2 = h.rows.find(m => m.user_id === U[2].id);
    assert.ok(msgU2);
    assert.equal(await code(`/api/chats/${G1}`, 'PUT', { name: 'hack' }, U[3].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/members`, 'POST', { userIds: [U[7].id] }, U[3].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/members/${U[10].id}`, 'DELETE', undefined, U[3].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/admins`, 'POST', { userId: U[2].id }, U[3].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/messages/${msgU2.msg_id}`, 'DELETE', undefined, U[3].token, teamA), 403);
  });
  await test('群主任命 U3 为群管理员，U3 的 chat.isAdmin 变为 true', async () => {
    await ok(`/api/chats/${G1}/admins`, 'POST', { userId: U[3].id, action: 'add' }, U[1].token, teamA);
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[3].token, teamA);
    assert.equal(h.chat.isAdmin, true);
    assert.equal(h.chat.isOwner, false);
  });
  await test('群管理员：可改群名、可撤回他人消息、可移出成员；跨团队成员 U7 无法被拉入', async () => {
    await ok(`/api/chats/${G1}`, 'PUT', { name: `A-全员群-改名-${tag}` }, U[3].token, teamA);
    const add = await ok(`/api/chats/${G1}/members`, 'POST', { userIds: [U[7].id] }, U[3].token, teamA);
    assert.ok(!add.members.includes(U[7].id), '非 A 团队成员 U7 应被过滤，不能入群');
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[3].token, teamA);
    const msgU2 = h.rows.find(m => m.user_id === U[2].id);
    assert.equal(await code(`/api/chats/${G1}/messages/${msgU2.msg_id}`, 'DELETE', undefined, U[3].token, teamA), 200, '群管理员可撤回普通成员消息');
    const kick = await ok(`/api/chats/${G1}/members/${U[10].id}`, 'DELETE', undefined, U[3].token, teamA);
    assert.ok(!kick.members.includes(U[10].id));
    assert.equal(kick.members.length, 7);
    assert.equal(await code(`/api/chats/${G1}/messages`, 'POST', { content: 'kicked' }, U[10].token, teamA), 404);
  });
  await test('群管理员不能设管理员（403），不能解散群：DELETE 只退出，群仍存在', async () => {
    assert.equal(await code(`/api/chats/${G1}/admins`, 'POST', { userId: U[2].id }, U[3].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}`, 'DELETE', undefined, U[3].token, teamA), 200);
    const h = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[1].token, teamA);
    assert.ok(!h.chat.members.includes(U[3].id), '管理员退出后不在成员列表');
    assert.ok(h.chat.members.includes(U[1].id), '群仍然存在，群主仍在群内');
  });
  await test('群主重新加回成员（U3、U10），成员恢复 8 人', async () => {
    const r = await ok(`/api/chats/${G1}/members`, 'POST', { userIds: [U[3].id, U[10].id] }, U[1].token, teamA);
    assert.equal(r.members.length, 8);
    assert.ok(r.members.includes(U[3].id) && r.members.includes(U[10].id));
  });
  await test('普通成员退群只退出自己（群仍在）；群主解散临时群后会话与消息全部消失', async () => {
    const tmp = (await ok('/api/chats', 'POST', { chatType: 'group', name: `临时群-${tag}`, memberIds: [U[1].id, U[2].id, U[3].id] }, U[1].token, teamA)).chatId;
    await ok(`/api/chats/${tmp}/messages`, 'POST', { content: '临时群消息 1' }, U[1].token, teamA);
    await ok(`/api/chats/${tmp}/messages`, 'POST', { content: '临时群消息 2' }, U[2].token, teamA);
    assert.equal(await code(`/api/chats/${tmp}`, 'DELETE', undefined, U[2].token, teamA), 200, '普通成员 DELETE = 退群');
    const still = await ok(`/api/chats/${tmp}/messages`, 'GET', undefined, U[1].token, teamA);
    assert.equal(still.rows.length, 2, '成员退群后群与消息仍在');
    assert.equal(await code(`/api/chats/${tmp}`, 'DELETE', undefined, U[1].token, teamA), 200, '群主 DELETE = 解散');
    assert.equal(await code(`/api/chats/${tmp}/messages`, 'GET', undefined, U[1].token, teamA), 404, '解散后会话不可访问');
    const cs = await ok('/api/chats', 'GET', undefined, U[1].token, teamA);
    assert.ok(!cs.rows.some(c => c.chat_id === tmp), '解散后会话列表不再出现');
  });

  /* ---------- 六、跨团队群聊与私聊隔离 ---------- */
  console.log('\n[六、跨团队群聊隔离与私聊按团队独立]');
  await test('非群成员访问群消息 403（U7 属 B / U8 属 C，均非 G1 成员）', async () => {
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[7].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[8].token, teamA), 403);
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[8].token, teamC), 403);
  });
  await test('双重成员 U6：在 A 团队可看 G1，切到 B 团队后访问 G1 被 403 且群列表不含 G1', async () => {
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[6].token, teamA), 200);
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[6].token, teamB), 403);
    const csB = await ok('/api/chats', 'GET', undefined, U[6].token, teamB);
    assert.ok(!csB.rows.some(c => c.chat_id === G1));
    const bootB = await ok('/api/bootstrap', 'GET', undefined, U[6].token, teamB);
    assert.ok(!bootB.chats.some(c => c.chat_id === G1));
  });
  await test('B 团队 5 人群 G2：A 团队视图看不到，B 团队视图可见', async () => {
    G2 = (await ok('/api/chats', 'POST', { chatType: 'group', name: `B-项目群-${tag}`, memberIds: [U[2].id, U[3].id, U[5].id, U[6].id, U[7].id] }, U[2].token, teamB)).chatId;
    const bootA = await ok('/api/bootstrap', 'GET', undefined, U[6].token, teamA);
    assert.ok(!bootA.chats.some(c => c.chat_id === G2), 'A 团队不应出现 B 团队的群');
    const bootB = await ok('/api/bootstrap', 'GET', undefined, U[6].token, teamB);
    assert.ok(bootB.chats.some(c => c.chat_id === G2));
    await ok(`/api/chats/${G2}/messages`, 'POST', { content: `B 团队群消息-${tag}` }, U[7].token, teamB);
    const h = await ok(`/api/chats/${G2}/messages`, 'GET', undefined, U[2].token, teamB);
    assert.equal(h.rows.length, 1);
    assert.equal(h.chat.members.length, 5);
  });
  await test('群聊加人只能拉本团队成员：U2 尝试把 A 成员 U1 拉进 B 群，被过滤', async () => {
    const r = await ok(`/api/chats/${G2}/members`, 'POST', { userIds: [U[1].id, U[4].id] }, U[2].token, teamB);
    assert.equal(r.members.length, 5, '外团队成员不应入群');
    assert.ok(!r.members.includes(U[1].id) && !r.members.includes(U[4].id));
  });
  await test('私聊按团队独立：U2↔U3 在 A / B 各建私聊，chat_id 不同、消息互不串', async () => {
    dA = (await ok('/api/chats', 'POST', { chatType: 'direct', memberIds: [U[2].id, U[3].id] }, U[2].token, teamA)).chatId;
    dB = (await ok('/api/chats', 'POST', { chatType: 'direct', memberIds: [U[2].id, U[3].id] }, U[2].token, teamB)).chatId;
    assert.ok(dA && dB && dA !== dB, '同一对用户在不同团队的私聊应互相独立');
    await ok(`/api/chats/${dA}/messages`, 'POST', { content: `A 团队私聊消息-${tag}` }, U[2].token, teamA);
    await ok(`/api/chats/${dB}/messages`, 'POST', { content: `B 团队私聊消息-${tag}` }, U[3].token, teamB);
    const mA = await ok(`/api/chats/${dA}/messages`, 'GET', undefined, U[3].token, teamA);
    const mB = await ok(`/api/chats/${dB}/messages`, 'GET', undefined, U[2].token, teamB);
    assert.equal(mA.rows.length, 1);
    assert.equal(mA.rows[0].content, `A 团队私聊消息-${tag}`);
    assert.equal(mB.rows.length, 1);
    assert.equal(mB.rows[0].content, `B 团队私聊消息-${tag}`);
    const csA = await ok('/api/chats', 'GET', undefined, U[2].token, teamA);
    const csB = await ok('/api/chats', 'GET', undefined, U[2].token, teamB);
    assert.ok(csA.rows.some(c => c.chat_id === dA) && !csA.rows.some(c => c.chat_id === dB));
    assert.ok(csB.rows.some(c => c.chat_id === dB) && !csB.rows.some(c => c.chat_id === dA));
  });
  await test('同团队私聊复用：U3 再次对 U2 发起私聊返回同一个会话', async () => {
    const r = await call('/api/chats', 'POST', { chatType: 'direct', memberIds: [U[2].id, U[3].id] }, U[3].token, teamA);
    assert.equal(r.status, 200);
    assert.equal(r.data.chatId, dA);
    assert.equal(r.data.existed, true);
  });

  /* ---------- 七、规模与性能 ---------- */
  console.log('\n[七、规模与性能：7 人 × 30 轮 = 210 条并发消息]');
  await test('创建压测群（8 人，U10 只收不发）', async () => {
    Gperf = (await ok('/api/chats', 'POST', { chatType: 'group', name: `压测群-${tag}`, memberIds: groupMembers.map(u => u.id) }, U[1].token, teamA)).chatId;
    const h = await ok(`/api/chats/${Gperf}/messages`, 'GET', undefined, U[1].token, teamA);
    assert.equal(h.chat.members.length, 8);
  });
  await test('7 人并发 × 30 轮 = 210 条消息全部成功，无丢无重、ts 严格递增', async () => {
    const senders = [U[1], U[2], U[3], U[4], U[5], U[6], U[9]];
    const durations = [];
    const t0 = Date.now();
    for (let round = 0; round < 30; round++) {
      const rs = await Promise.all(senders.map(async (u) => {
        const s = Date.now();
        const r = await call(`/api/chats/${Gperf}/messages`, 'POST', { content: `压测-${tag}-r${round}-${u.name}` }, u.token, teamA);
        durations.push(Date.now() - s);
        return r;
      }));
      rs.forEach(r => assert.equal(r.status, 201));
    }
    const totalMs = Date.now() - t0;
    const sorted = durations.slice().sort((a, b) => a - b);
    perf['压测 210 条发送总耗时(ms)'] = totalMs;
    perf['压测单条平均延迟(ms)'] = +(durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(1);
    perf['压测单条 P95 延迟(ms)'] = sorted[Math.floor(sorted.length * 0.95)];
    perf['压测单条最大延迟(ms)'] = sorted[sorted.length - 1];
    const s0 = Date.now();
    const h = await ok(`/api/chats/${Gperf}/messages`, 'GET', undefined, U[10].token, teamA);
    perf['拉取 210 条消息耗时(ms)'] = Date.now() - s0;
    assert.equal(h.rows.length, 210);
    assert.equal(new Set(h.rows.map(m => m.msg_id)).size, 210);
    assert.equal(new Set(h.rows.map(m => m.content)).size, 210);
    for (let i = 1; i < h.rows.length; i++) assert.ok(h.rows[i].ts > h.rows[i - 1].ts, `第 ${i} 条 ts 未递增`);
  });
  await test('未读数准确：U10（未发言）未读 210；U1（发 30 条）未读 180；read 后归零', async () => {
    const unread = async (u) => (await ok('/api/chats', 'GET', undefined, u.token, teamA)).rows.find(c => c.chat_id === Gperf).unread;
    assert.equal(await unread(U[10]), 210);
    assert.equal(await unread(U[1]), 180);
    await ok(`/api/chats/${Gperf}/read`, 'POST', {}, U[10].token, teamA);
    assert.equal(await unread(U[10]), 0);
    await ok(`/api/chats/${Gperf}/read`, 'POST', {}, U[1].token, teamA);
    assert.equal(await unread(U[1]), 0);
  });
  await test('会话列表与 bootstrap 在 210+ 消息规模下响应正常（记录耗时）', async () => {
    const s0 = Date.now();
    const cs = await ok('/api/chats', 'GET', undefined, U[10].token, teamA);
    perf['会话列表耗时(ms)'] = Date.now() - s0;
    assert.ok(cs.rows.length >= 2);
    const s1 = Date.now();
    const boot = await ok('/api/bootstrap', 'GET', undefined, U[10].token, teamA);
    perf['bootstrap 聚合耗时(ms)'] = Date.now() - s1;
    assert.ok(boot.chats.some(c => c.chat_id === Gperf && c.unread === 0));
    assert.ok(perf['会话列表耗时(ms)'] < 1000, '会话列表应 < 1s');
    assert.ok(perf['bootstrap 聚合耗时(ms)'] < 1500, 'bootstrap 应 < 1.5s');
  });
  await test('不同团队同时收发不串：B 团队 G2 新消息不会进入 A 团队任何会话', async () => {
    const before = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[1].token, teamA);
    await ok(`/api/chats/${G2}/messages`, 'POST', { content: `B 团队补充消息-${tag}` }, U[5].token, teamB);
    const after = await ok(`/api/chats/${G1}/messages`, 'GET', undefined, U[1].token, teamA);
    assert.equal(after.rows.length, before.rows.length, 'A 团队的 G1 消息数不应变化');
    const g2 = await ok(`/api/chats/${G2}/messages`, 'GET', undefined, U[2].token, teamB);
    assert.equal(g2.rows.length, 2);
  });

  /* ---------- 八、团队管理：加人 / 移人 / 级联清理 ---------- */
  console.log('\n[八、团队管理权与成员移除的级联清理]');
  await test('普通成员不能管理团队（403）；团队管理员不能删除团队（403）', async () => {
    assert.equal(await code(`/api/teams/${teamA}`, 'PUT', { desc: 'hack' }, U[9].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}/members`, 'POST', { userIds: [U[7].id] }, U[9].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}/admins`, 'POST', { userId: U[9].id }, U[9].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}`, 'DELETE', undefined, U[9].token, teamA), 403);
    assert.equal(await code(`/api/teams/${teamA}`, 'DELETE', undefined, U[3].token, teamA), 403, '团队管理员不能删除团队');
  });
  await test('管理员加人/移人：U3 把 U8 加入 A → U8 可见 A 项目；移出后立即回落到自己的 C 团队', async () => {
    await ok(`/api/teams/${teamA}/members`, 'POST', { userIds: [U[8].id] }, U[3].token, teamA);
    const inA = await ok('/api/bootstrap', 'GET', undefined, U[8].token, teamA);
    assert.equal(inA.currentTeamId, teamA);
    assert.ok(inA.projects.some(p => p.project_id === A1));
    await ok(`/api/teams/${teamA}/members/${U[8].id}`, 'DELETE', undefined, U[3].token, teamA);
    const fallback = await ok('/api/bootstrap', 'GET', undefined, U[8].token, teamA);
    assert.equal(fallback.currentTeamId, teamC, '被移出 A 后应回落到自己的 C 团队');
    assert.ok(fallback.projects.some(p => p.project_id === C1));
    assert.ok(!fallback.projects.some(p => p.project_id === A1));
  });
  await test('不能移出团队创建者（400）', async () => {
    assert.equal(await code(`/api/teams/${teamA}/members/${U[1].id}`, 'DELETE', undefined, U[3].token, teamA), 400);
  });
  await test('移出成员 U4：项目成员、群聊成员同步清理，U4 不再看到 A 的任何数据', async () => {
    await ok(`/api/teams/${teamA}/members/${U[4].id}`, 'DELETE', undefined, U[3].token, teamA);
    const b4 = await ok('/api/bootstrap', 'GET', undefined, U[4].token);
    assert.equal(b4.currentTeamId, '', 'U4 只有 A 一个团队，被移出后无当前团队');
    assert.equal(b4.projects.length, 0);
    assert.equal(b4.chats.length, 0);
    assert.equal(b4.users.length, 0, '无团队时成员目录为空');
    const b1 = await ok('/api/bootstrap', 'GET', undefined, U[1].token, teamA);
    assert.ok(!b1.projects.find(p => p.project_id === A1).members.includes(U[4].id), '项目成员应移除 U4');
    assert.ok(!b1.chats.find(c => c.chat_id === G1).members.includes(U[4].id), '群聊 G1 成员应移除 U4');
    assert.ok(!b1.chats.find(c => c.chat_id === Gperf).members.includes(U[4].id), '压测群成员应移除 U4');
    assert.equal(await code(`/api/chats/${G1}/messages`, 'GET', undefined, U[4].token, teamA), 403);
  });
  await test('删除团队级联清理该项目/任务/群聊/消息，成员回落到其他团队', async () => {
    const td = (await ok('/api/teams', 'POST', { name: `临时团队D-${tag}`, desc: '级联删除测试' }, U[9].token)).teamId;
    await ok(`/api/teams/${td}/members`, 'POST', { userIds: [U[10].id] }, U[9].token, td);
    const pD = (await ok('/api/projects', 'POST', { name: `D1-临时项目-${tag}`, memberIds: [U[9].id, U[10].id] }, U[9].token, td)).projectId;
    const tD = (await ok('/api/tasks', 'POST', { title: `TD1-临时任务-${tag}`, projectId: pD }, U[9].token, td)).taskId;
    const gD = (await ok('/api/chats', 'POST', { chatType: 'group', name: `D-临时群-${tag}`, memberIds: [U[9].id, U[10].id] }, U[9].token, td)).chatId;
    await ok(`/api/chats/${gD}/messages`, 'POST', { content: '临时团队消息' }, U[9].token, td);
    const before = await ok('/api/bootstrap', 'GET', undefined, U[9].token, td);
    assert.equal(before.currentTeamId, td);
    assert.ok(before.projects.some(p => p.project_id === pD));
    assert.ok(before.tasks.some(t => t.task_id === tD));
    assert.ok(before.chats.some(c => c.chat_id === gD));
    assert.equal(await code(`/api/teams/${td}`, 'DELETE', undefined, U[10].token, td), 403, '非创建者且非超管不能删团队');
    assert.equal(await code(`/api/teams/${td}`, 'DELETE', undefined, U[9].token, td), 200);
    const afterBoot = await ok('/api/bootstrap', 'GET', undefined, U[9].token, td);
    assert.equal(afterBoot.currentTeamId, teamA, '删除临时团队后回落到 A');
    assert.ok(!afterBoot.projects.some(p => p.project_id === pD));
    assert.ok(!afterBoot.tasks.some(t => t.task_id === tD));
    assert.ok(!afterBoot.chats.some(c => c.chat_id === gD));
    const teams9 = await ok('/api/teams', 'GET', undefined, U[9].token);
    assert.ok(!teams9.rows.some(t => t.team_id === td), '已删除团队不应再出现在列表');
    const b10 = await ok('/api/bootstrap', 'GET', undefined, U[10].token, td);
    assert.equal(b10.currentTeamId, teamA, 'U10 也回落到 A');
    assert.ok(!b10.projects.some(p => p.project_id === pD));
  });

  /* ---------- 汇总 ---------- */
  console.log('\n=== 结果 ===');
  console.log(`通过 ${passed} / ${passed + failed}，失败 ${failed}，总耗时 ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  if (Object.keys(perf).length) { console.log('\n性能指标（本机隔离实例）：'); console.table(perf); }
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('\n测试初始化失败：' + e.message); process.exit(1); });
