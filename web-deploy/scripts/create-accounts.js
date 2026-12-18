/* CoSpace V5.2 批量演示账号与任务生成脚本（幂等，走真实 HTTP API）
   用途：通过真实「注册流程」创建多个账号（创建团队 / 邀请码加入团队 / 暂不加入），
         并为新团队和既有团队补充项目与任务，便于测试多团队、多项目和多人群聊。
   用法：先启动后端（默认 http://127.0.0.1:3000），再运行：
     node scripts/create-accounts.js
   可选环境变量：SEED_BASE=http://127.0.0.1:3000
   所有新账号初始密码统一为 123456 */
const BASE = process.env.SEED_BASE || 'http://127.0.0.1:3000';
const PWD = '123456';

async function call(path, method = 'GET', body, token, teamId) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (teamId) headers['X-Team-Id'] = teamId;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
function must(r, codes, label) {
  if (!codes.includes(r.status)) throw new Error(label + ' 失败：HTTP ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
  return r.data;
}
async function login(account, password = PWD) {
  const r = await call('/api/auth/login', 'POST', { account, password });
  return r.status === 200 ? r.data : null;
}

/* 通过注册流程创建的账号计划：create=创建团队（成为创建者），join=用邀请码加入已有团队，none=暂不加入 */
const ACCOUNTS = [
  { name:'林夕', account:'linxi',   mode:'create', teamName:'晨星设计组' },
  { name:'高远', account:'gaoyuan', mode:'create', teamName:'开源硬件实验室' },
  { name:'秦岚', account:'qinlan',  mode:'create', teamName:'法务合规小组' },
  { name:'萧涵', account:'xiaohan', mode:'join', team:'星火产品组' },
  { name:'文博', account:'wenbo',   mode:'join', team:'星火产品组' },
  { name:'孟琪', account:'mengqi',  mode:'join', team:'数据科学研究组' },
  { name:'雨婷', account:'yuting',  mode:'join', team:'蓝鲸市场部' },
  { name:'子墨', account:'zimo',    mode:'join', team:'极光项目组' },
  { name:'安然', account:'anran',   mode:'join', team:'CoSpace 团队' },
  { name:'贝叶', account:'beiye',   mode:'join', team:'晨星设计组' },
  { name:'顾北', account:'gubei',   mode:'none' }
];

/* 新建团队的项目与任务（claim: owner=创建者领取；member=新加入成员领取；done=提交为已完成） */
const NEW_TEAM_WORK = {
  '晨星设计组': {
    project: '品牌视觉焕新计划',
    tasks: [
      { title:'完成竞品视觉风格调研', priority:'中', deadline:'2026-12-18', claim:'owner', done:true },
      { title:'梳理品牌视觉规范 v1', priority:'高', deadline:'2026-12-22', claim:'owner' },
      { title:'完成首页视觉稿与切图', priority:'高', deadline:'2026-12-24' },
      { title:'设计团队素材库目录结构', priority:'中', deadline:'2026-12-26' },
      { title:'搭建设计走查清单模板', priority:'中', deadline:'2026-12-28', claim:'member' },
      { title:'输出发布会主视觉海报 3 版', priority:'中', deadline:'2026-12-30' },
      { title:'整理图标与字体授权清单', priority:'低', deadline:'2027-01-05' }
    ]
  },
  '开源硬件实验室': {
    project: '物联网节点原型机',
    tasks: [
      { title:'选型主控板与传感器清单', priority:'高', deadline:'2026-12-21' },
      { title:'搭建实验室元件库存表', priority:'低', deadline:'2026-12-25', claim:'owner', done:true },
      { title:'绘制电路原理图 v1', priority:'高', deadline:'2026-12-29' },
      { title:'编写固件驱动框架', priority:'中', deadline:'2027-01-08' },
      { title:'设计 3D 打印外壳模型', priority:'中', deadline:'2027-01-12' },
      { title:'编写硬件测试用例与记录模板', priority:'低', deadline:'2027-01-06' }
    ]
  },
  '法务合规小组': {
    project: '2026 合规体系梳理',
    tasks: [
      { title:'更新隐私政策与用户协议', priority:'高', deadline:'2026-12-23' },
      { title:'梳理开源组件许可证清单', priority:'中', deadline:'2026-12-27' },
      { title:'输出合同模板评审意见', priority:'低', deadline:'2026-12-30', claim:'owner', done:true },
      { title:'制定数据分级与留存规范', priority:'高', deadline:'2027-01-05' },
      { title:'完成商标注册材料准备', priority:'中', deadline:'2027-01-10' },
      { title:'组织全员合规培训', priority:'低', deadline:'2027-01-15' }
    ]
  }
};

/* 既有团队补充任务：由各团队管理员在团队首个项目下创建 */
const EXISTING_WORK = {
  'CoSpace 团队': { admin:'memberA', tasks:[
    { title:'复盘 V5 多团队上线后的使用反馈', priority:'中', deadline:'2026-12-22' },
    { title:'补充 Web 端注册流程操作截图到使用说明', priority:'低', deadline:'2026-12-24' },
    { title:'走查移动端团队切换体验', priority:'中', deadline:'2026-12-28' }
  ]},
  '星火产品组': { admin:'zhaoyun', tasks:[
    { title:'整理新成员入职引导文档', priority:'低', deadline:'2026-12-25' },
    { title:'评审 2027 Q1 产品路线图', priority:'高', deadline:'2026-12-29' },
    { title:'收集用户访谈反馈并归类', priority:'中', deadline:'2027-01-06' }
  ]},
  '数据科学研究组': { admin:'zhouyu', tasks:[
    { title:'清洗推荐系统样本数据', priority:'中', deadline:'2026-12-24' },
    { title:'复现基线模型实验结果', priority:'高', deadline:'2027-01-04' },
    { title:'编写实验记录规范', priority:'低', deadline:'2026-12-30' }
  ]},
  '蓝鲸市场部': { admin:'sujing', tasks:[
    { title:'制定年终促销活动排期', priority:'高', deadline:'2026-12-22' },
    { title:'撰写渠道合作伙伴招募文案', priority:'中', deadline:'2026-12-27' },
    { title:'汇总月度社媒数据周报模板', priority:'低', deadline:'2027-01-03' }
  ]},
  '极光项目组': { admin:'zhangfan', tasks:[
    { title:'整理产品演示脚本', priority:'中', deadline:'2026-12-23' },
    { title:'录制小程序功能演示视频', priority:'高', deadline:'2026-12-28' },
    { title:'检查提交文档格式与引用规范', priority:'低', deadline:'2026-12-26' }
  ]}
};

(async () => {
  const sup = must(await call('/api/auth/login', 'POST', { account: 'memberA', password: PWD }), [200], '超管 memberA 登录');
  const supToken = sup.token;
  const listTeams = async () => must(await call('/api/teams', 'GET', undefined, supToken), [200], '获取团队列表').rows;
  const byName = {}, byId = {};
  (await listTeams()).forEach(t => { byName[t.name] = t; byId[t.team_id] = t; });

  /* ---------- 1. 创建 / 检查账号 ---------- */
  const byUser = {}; // userId -> { token, account, user }
  const rows = [];
  for (const a of ACCOUNTS) {
    const exist = await login(a.account, PWD);
    if (exist) {
      const b = await call('/api/bootstrap', 'GET', undefined, exist.token);
      const tm = b.data && b.data.team;
      byUser[exist.user.userId] = { token: exist.token, account: a.account, user: exist.user };
      rows.push({ account:a.account, name:a.name, action:'已存在，跳过', team:tm ? tm.name : '无', role:tm ? tm.myRole : '', invite:'' });
      continue;
    }
    const body = { name:a.name, account:a.account, password:PWD };
    if (a.mode === 'create') body.teamName = a.teamName;
    if (a.mode === 'join') {
      const t = byName[a.team];
      if (!t) throw new Error('未找到团队：' + a.team);
      body.inviteCode = t.invite_code;
    }
    const d = must(await call('/api/auth/register', 'POST', body), [201], '注册 ' + a.account);
    byUser[d.user.userId] = { token: d.token, account: a.account, user: d.user };
    if (d.team) { byName[d.team.name] = d.team; byId[d.team.team_id] = d.team; }
    rows.push({ account:a.account, name:a.name, action: a.mode === 'create' ? '注册并创建团队' : (a.mode === 'join' ? '注册并用邀请码加入' : '注册（暂不加入）'),
      team: d.team ? d.team.name : '无', role: d.team ? d.team.myRole : '', invite: d.team && d.team.myRole === 'owner' ? d.team.invite_code : '' });
  }

  /* ---------- 2. 新团队：创建项目并写入任务 ---------- */
  const taskLog = [];
  for (const [teamName, work] of Object.entries(NEW_TEAM_WORK)) {
    const team = byName[teamName];
    const ownerPlan = ACCOUNTS.find(a => a.mode === 'create' && a.teamName === teamName);
    const owner = ownerPlan ? (rows.some(r => r.account === ownerPlan.account) ? await login(ownerPlan.account, PWD) : null) : null;
    if (!team || !owner) { console.log('跳过（缺团队或创建者）：' + teamName); continue; }
    const tk = owner.token, teamId = team.team_id;
    const boot = must(await call('/api/bootstrap', 'GET', undefined, tk, teamId), [200], 'bootstrap ' + teamName);
    let project = (boot.projects || [])[0];
    if (!project) {
      const memberIds = (boot.users || []).map(u => u.user_id);
      const p = must(await call('/api/projects', 'POST', { name: work.project, status:'进行中', memberIds }, tk, teamId), [201], '创建项目 ' + work.project);
      project = { project_id: p.projectId };
    }
    const existing = new Set((boot.tasks || []).filter(t => t.project_id === project.project_id).map(t => t.title));
    const members = (boot.users || []).filter(u => u.user_id !== owner.user.userId);
    for (const def of work.tasks) {
      if (existing.has(def.title)) continue;
      const c = must(await call('/api/tasks', 'POST', { title: def.title, priority: def.priority, deadline: def.deadline, projectId: project.project_id }, tk, teamId), [201], '创建任务');
      let actor = tk;
      if (def.claim === 'owner') actor = tk;
      else if (def.claim === 'member') {
        const m = members[0];
        const mu = m && byUser[m.user_id];
        if (mu && mu.token) actor = mu.token; else actor = null;
      } else actor = null;
      if (actor) {
        const cl = await call('/api/tasks/' + c.taskId + '/claim', 'POST', {}, actor, teamId);
        if (cl.status === 200 && def.done) await call('/api/tasks/' + c.taskId + '/submit', 'POST', {}, actor, teamId);
      }
      taskLog.push({ team: teamName, title: def.title, status: actor ? (def.done ? '已完成' : '进行中') : '待领取' });
    }
  }

  /* ---------- 3. 既有团队：由管理员在首个项目下补充任务 ---------- */
  for (const [teamName, cfg] of Object.entries(EXISTING_WORK)) {
    const team = byName[teamName];
    const adm = await login(cfg.admin, PWD);
    if (!team || !adm) { console.log('跳过（缺团队或管理员）：' + teamName); continue; }
    const tk = adm.token, teamId = team.team_id;
    const boot = must(await call('/api/bootstrap', 'GET', undefined, tk, teamId), [200], 'bootstrap ' + teamName);
    const project = (boot.projects || [])[0];
    if (!project) { console.log('跳过（团队暂无项目）：' + teamName); continue; }
    const existing = new Set((boot.tasks || []).map(t => t.title));
    for (const def of cfg.tasks) {
      if (existing.has(def.title)) continue;
      must(await call('/api/tasks', 'POST', { title: def.title, priority: def.priority, deadline: def.deadline, projectId: project.project_id }, tk, teamId), [201], '创建任务');
      taskLog.push({ team: teamName, title: def.title, status: '待领取' });
    }
  }

  /* ---------- 汇总 ---------- */
  console.log('\n=== 账号创建结果（密码统一 ' + PWD + '）===');
  console.table(rows.map(r => ({ 账号:r.account, 姓名:r.name, 处理:r.action, 团队:r.team, 团队角色:r.role, 邀请码:r.invite || '' })));
  console.log('\n=== 新增任务（' + taskLog.length + ' 个）===');
  console.table(taskLog.reduce((m, x) => { const k = x.team; m[k] = m[k] || { 团队:k, 新增任务:0, 进行中:0, 已完成:0 }; m[k].新增任务++; if (x.status === '进行中') m[k].进行中++; if (x.status === '已完成') m[k].已完成++; return m; }, {}));
  const all = must(await call('/api/members', 'GET', undefined, supToken), [200], '成员列表');
  console.log('\n全站账号数：' + all.rows.length + '，团队数：' + (await listTeams()).length);
})().catch(e => { console.error('执行失败：' + e.message); process.exit(1); });
