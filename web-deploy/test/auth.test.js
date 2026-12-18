/* CoSpace V5.2 登录 / 注册流程测试（零依赖，Node 18+ fetch）
   用法：先在隔离数据目录启动后端，再运行：
     PORT=3114 COSPACE_DATA_DIR=<临时目录> node server.js
     TEST_BASE=http://127.0.0.1:3114 node test/auth.test.js
   覆盖：
     1. 账号可用性实时校验 /api/auth/check-account（格式错误、已占用、可用）
     2. 注册参数校验（必填、姓名长度、账号格式、密码长度）
     3. 重复账号 409；注册成功后为普通用户、无团队时数据为空
     4. 注册并创建团队（teamName）→ 成为团队创建者，获得 6 位邀请码，可管理团队
     5. 注册并加入团队（inviteCode）→ 成为普通成员，立即可见团队数据，但不可管理
     6. 无效邀请码 400；teamName 与 inviteCode 互斥 400
     7. 邀请码重置：创建者/管理员可重置，旧码失效、新码可用；普通成员 403
     8. 新账号可正常登录；普通用户不能调用超管接口 */
const assert = require('node:assert/strict');

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const T0 = Date.now();
const tag = Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
const PWD = 'abc12345';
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
  assert.ok(expect.includes(r.status), `${method} ${path} 期望 ${expect.join('/')} 实际 ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  return r.data;
}
const code = async (path, method, body, token, teamId) => (await call(path, method, body, token, teamId)).status;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '  → ' + e.message); }
}

(async () => {
  console.log('=== V5.2 登录 / 注册流程测试 ===  目标：' + BASE);
  const accOwner = 'own' + tag;      // 注册并创建团队
  const accJoin  = 'jnd' + tag;      // 用邀请码加入团队
  const accSolo  = 'slo' + tag;      // 暂不加入团队
  const accExtra = 'ext' + tag;      // 重置邀请码后加入
  let ownerToken = '', ownerTeam = '', firstCode = '', newCode = '';

  await test('check-account：格式非法返回不可用及原因', async () => {
    for (const bad of ['', 'ab', '1abc', 'ab-c', '中文账号', 'a'.repeat(21)]) {
      const r = await ok('/api/auth/check-account?account=' + encodeURIComponent(bad), 'GET');
      assert.equal(r.available, false, `「${bad}」不应可用`);
      assert.ok(r.reason, '应返回原因');
    }
    const r = await ok('/api/auth/check-account?account=ab_cd', 'GET');
    assert.equal(r.available, true, 'ab_cd 应可用（但下划线不能在开头，a 开头）');
  });

  await test('check-account：不存在的账号可用；已有账号不可用', async () => {
    const free = await ok('/api/auth/check-account?account=' + accOwner, 'GET');
    assert.equal(free.available, true);
    const taken = await ok('/api/auth/check-account?account=memberA', 'GET');
    assert.equal(taken.available, false);
    assert.ok(/已/.test(taken.reason));
  });

  await test('注册参数校验：必填 / 姓名过长 / 账号格式 / 密码过短', async () => {
    assert.equal(await code('/api/auth/register', 'POST', { name: '', account: 'abc_' + tag, password: PWD }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '张三', account: '', password: PWD }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '张三', account: 'abc_' + tag, password: '' }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '名'.repeat(21), account: 'abc_' + tag, password: PWD }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '张三', account: 'ab', password: PWD }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '张三', account: '9abc' + tag, password: PWD }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '张三', account: 'ab-c' + tag, password: PWD }), 400);
    assert.equal(await code('/api/auth/register', 'POST', { name: '张三', account: 'abc_' + tag, password: '12345' }), 400);
    const err = (await call('/api/auth/register', 'POST', { name: '张三', account: '9abc' + tag, password: PWD })).data.error;
    assert.ok(/字母开头/.test(err), '应提示账号格式，实际：' + err);
  });

  await test('注册：账号已存在返回 409', async () => {
    assert.equal(await code('/api/auth/register', 'POST', { name: '成员A', account: 'memberA', password: PWD }), 409);
  });

  await test('注册：暂不加入团队 → 普通用户、无团队、数据为空但可自建团队', async () => {
    const r = await ok('/api/auth/register', 'POST', { name: '独立用户' + tag, account: accSolo, password: PWD });
    assert.equal(r.user.role, 'user', '新用户必须是普通用户');
    assert.equal(r.team, null);
    assert.ok(r.token);
    const boot = await ok('/api/bootstrap', 'GET', undefined, r.token);
    assert.equal(boot.currentTeamId, '');
    assert.equal(boot.projects.length, 0);
    assert.equal(boot.chats.length, 0);
    assert.equal(boot.users.length, 0, '无团队时成员目录为空');
    const allUsers = await ok('/api/users', 'GET', undefined, r.token);
    assert.equal(allUsers.rows.length, 1, '无团队时 /api/users 只返回自己');
    assert.equal(await code('/api/export', 'GET', undefined, r.token), 403, '普通用户不能导出全站数据');
    assert.equal(await code('/api/members', 'POST', { name: '越权账号', account: 'hack' + tag, password: PWD }, r.token), 403, '普通用户不能创建账号');
    assert.equal(await code('/api/logs', 'GET', undefined, r.token), 403, '普通用户不能查看操作日志');
  });

  await test('注册并创建团队：成为团队创建者，自动生成 6 位邀请码', async () => {
    const teamName = '晨星设计组-' + tag;
    const r = await ok('/api/auth/register', 'POST', { name: '林夕' + tag, account: accOwner, password: PWD, teamName });
    assert.equal(r.user.role, 'user');
    assert.ok(r.team, '应返回创建的团队');
    assert.equal(r.team.myRole, 'owner');
    assert.equal(r.team.canManage, true);
    assert.match(r.team.invite_code, /^[A-Z0-9]{6}$/, '邀请码应为 6 位大写字母/数字');
    ownerToken = r.token; ownerTeam = r.team.team_id; firstCode = r.team.invite_code;
    const boot = await ok('/api/bootstrap', 'GET', undefined, r.token);
    assert.equal(boot.currentTeamId, ownerTeam, '注册后当前团队即为新团队');
    assert.equal(boot.team.myRole, 'owner');
    assert.equal(boot.permissions.canManageTeam, true);
    assert.equal(boot.team.invite_code, firstCode);
    const p = await ok('/api/projects', 'POST', { name: '品牌视觉升级', status: '进行中' }, r.token, ownerTeam);
    assert.ok(p.projectId);
  });

  await test('邀请码加入：注册即成为团队成员，立刻可见团队项目，但不能管理', async () => {
    const r = await ok('/api/auth/register', 'POST', { name: '萧涵' + tag, account: accJoin, password: PWD, inviteCode: firstCode.toLowerCase() });
    assert.equal(r.user.role, 'user');
    assert.equal(r.team.myRole, 'member');
    assert.equal(r.team.canManage, false);
    assert.equal(r.team.team_id, ownerTeam);
    const boot = await ok('/api/bootstrap', 'GET', undefined, r.token);
    assert.equal(boot.currentTeamId, ownerTeam);
    assert.equal(boot.permissions.canManageTeam, false);
    assert.equal(boot.projects.length, 1, '应看到团队已有项目');
    assert.equal(boot.projects[0].name, '品牌视觉升级');
    assert.equal(await code('/api/projects', 'POST', { name: '越权项目' }, r.token, ownerTeam), 403);
    assert.equal(await code('/api/teams/' + ownerTeam + '/invite-code', 'POST', {}, r.token, ownerTeam), 403, '普通成员不能重置邀请码');
  });

  await test('无效邀请码返回 400；创建团队与邀请码互斥', async () => {
    const bad = await call('/api/auth/register', 'POST', { name: '错码用户' + tag, account: 'bad' + tag, password: PWD, inviteCode: 'ZZZZZZ' });
    assert.equal(bad.status, 400);
    assert.ok(/邀请码无效/.test(bad.data.error));
    const both = await call('/api/auth/register', 'POST', { name: '双选用户' + tag, account: 'bth' + tag, password: PWD, teamName: '某团队', inviteCode: firstCode });
    assert.equal(both.status, 400);
  });

  await test('邀请码重置：创建者可重置，旧码失效、新码可用；普通成员不可重置', async () => {
    const r = await ok('/api/teams/' + ownerTeam + '/invite-code', 'POST', {}, ownerToken, ownerTeam);
    newCode = r.inviteCode;
    assert.match(newCode, /^[A-Z0-9]{6}$/);
    assert.notEqual(newCode, firstCode, '重置后邀请码应变化');
    const old = await call('/api/auth/register', 'POST', { name: '旧码用户' + tag, account: 'old' + tag, password: PWD, inviteCode: firstCode });
    assert.equal(old.status, 400, '旧邀请码应失效');
    const nr = await ok('/api/auth/register', 'POST', { name: '安然' + tag, account: accExtra, password: PWD, inviteCode: newCode });
    assert.equal(nr.team.team_id, ownerTeam);
    assert.equal(nr.team.myRole, 'member');
  });

  await test('新注册账号可以正常登录，且默认密码校验生效', async () => {
    const wrong = await call('/api/auth/login', 'POST', { account: accOwner, password: 'wrongpwd' });
    assert.equal(wrong.status, 401);
    const good = await call('/api/auth/login', 'POST', { account: accOwner, password: PWD });
    assert.equal(good.status, 200);
    assert.equal(good.data.user.role, 'user');
    assert.equal(good.data.user.account, accOwner);
    const boot = await ok('/api/bootstrap', 'GET', undefined, good.data.token);
    assert.equal(boot.currentTeamId, ownerTeam);
  });

  console.log('\n=== 结果 ===');
  console.log(`通过 ${passed} / ${passed + failed}，失败 ${failed}，总耗时 ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('\n测试初始化失败：' + e.message); process.exit(1); });
