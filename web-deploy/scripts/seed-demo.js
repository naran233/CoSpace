/* CoSpace V5 多团队演示数据脚本（零依赖，Node 18+ fetch）
   用途：通过真实 HTTP API（走权限校验）批量写入多团队、多项目、多成员、多群聊数据，
        用于演示与验证"多人团队 / 多人群组即时通讯 / 多团队多项目隔离"。
   用法：先启动后端（node server.js），再执行  node scripts/seed-demo.js
        SEED_BASE=http://127.0.0.1:3000 可指定后端地址（默认 3000）
   特性：幂等，可重复执行（已存在的用户/团队/项目/任务/文档/圈子/群聊/消息均复用，不重复写入）
   演示账号统一密码：123456 */
const BASE = process.env.SEED_BASE || 'http://127.0.0.1:3000';
const PWD = '123456';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const stats = { usersNew: 0, teamsNew: 0, projectsNew: 0, tasksNew: 0, kbsNew: 0, docsNew: 0, circlesNew: 0, postsNew: 0, chatsNew: 0, directsNew: 0, msgsNew: 0 };

/* ================= 演示账号 ================= */
const USERS = [
  { account: 'zhaoyun', name: '赵云', title: '产品经理', bio: '星火产品组创建者 · 负责产品规划' },
  { account: 'sunqi', name: '孙琪', title: '产品运营', bio: '星火/数据团队管理员 · 负责增长与数据运营' },
  { account: 'zhouyu', name: '周瑜', title: '算法工程师', bio: '数据科学研究组创建者 · 推荐算法方向' },
  { account: 'sujing', name: '苏静', title: '市场总监', bio: '蓝鲸市场部创建者 · 负责品牌与活动' },
  { account: 'luchen', name: '陆晨', title: '品牌策划', bio: '蓝鲸市场部管理员 · 负责官网与活动落地' },
  { account: 'hejing', name: '何婧', title: '后端开发', bio: '极光项目组管理员 · 负责权限与接口设计' },
  { account: 'zhangfan', name: '张帆', title: '项目项目负责人', bio: '极光项目组创建者 · 负责整体进度' },
  { account: 'wangli', name: '王莉', title: '内容运营', bio: '星火/蓝鲸成员 · 负责内容与数据日报' },
  { account: 'liuyang', name: '刘洋', title: '前端工程师', bio: '星火/极光项目组成员 · 负责 Web 与小程序前端' },
  { account: 'chenxi', name: '陈曦', title: '视觉设计师', bio: '星火/蓝鲸成员 · 负责设计系统与主视觉' },
  { account: 'linyue', name: '林悦', title: '数据分析师', bio: '数据科学成员 · 负责离线评估与指标口径' },
  { account: 'qianhao', name: '钱浩', title: '数据工程师', bio: '数据科学/极光项目组成员 · 负责数仓与部署' },
  { account: 'zhoumin', name: '周敏', title: '测试工程师', bio: '数据科学/极光项目组成员 · 负责自动化测试' },
  { account: 'tangyu', name: '唐宇', title: '增长运营', bio: '星火/蓝鲸成员 · 负责渠道与增长实验' },
  { account: 'xujing', name: '徐静', title: '市场专员', bio: '蓝鲸市场部成员 · 负责投放与渠道' },
  { account: 'yangfan', name: '杨帆', title: '算法实习生', bio: '星火/数据科学成员 · 负责实验与特征分析' }
];

/* ================= 团队（租户） ================= */
const TEAMS = [
  { key: 't1', name: 'CoSpace 团队', desc: '产品研发主团队 · Web 与小程序共用后端', owner: 'memberA', admins: ['memberB'],
    members: ['memberA', 'memberB', 'hejing', 'luchen', 'wangli', 'liuyang', 'chenxi', 'tangyu'] },
  { key: 'spark', name: '星火产品组', desc: '面向 C 端的星火 App 产品研发团队', owner: 'zhaoyun', admins: ['sunqi'],
    members: ['zhaoyun', 'sunqi', 'wangli', 'liuyang', 'chenxi', 'tangyu', 'yangfan'] },
  { key: 'data', name: '数据科学研究组', desc: '推荐算法、数据仓库与 A/B 实验平台', owner: 'zhouyu', admins: ['sunqi'],
    members: ['zhouyu', 'sunqi', 'zhaoyun', 'linyue', 'qianhao', 'zhoumin', 'yangfan'] },
  { key: 'mkt', name: '蓝鲸市场部', desc: '品牌、活动策划与增长运营', owner: 'sujing', admins: ['luchen'],
    members: ['sujing', 'luchen', 'hejing', 'wangli', 'chenxi', 'tangyu', 'xujing'] },
  { key: 'course', name: '极光项目组', desc: '产品协作研发团队', owner: 'zhangfan', admins: ['hejing'],
    members: ['zhangfan', 'hejing', 'zhoumin', 'qianhao', 'liuyang'] }
];

/* 演示账号默认进入的团队（last_team_id） */
const PRIMARY = {
  zhaoyun: 'spark', sunqi: 'spark', zhouyu: 'data', sujing: 'mkt', luchen: 'mkt', hejing: 'course', zhangfan: 'course',
  wangli: 'spark', liuyang: 'spark', chenxi: 'mkt', linyue: 'data', qianhao: 'data', zhoumin: 'data',
  tangyu: 'spark', xujing: 'mkt', yangfan: 'data', memberB: 't1'
};

/* ================= 项目（团队 1..N 项目） ================= */
const PROJECTS = [
  /* t1：p1/p2 为系统初始项目，按同名复用并补全成员 */
  { key: 't1-cs', team: 't1', name: 'CoSpace 研发项目', status: '进行中', creator: 'memberA',
    members: ['memberA', 'memberB', 'liuyang', 'chenxi', 'hejing', 'tangyu'] },
  { key: 't1-course', team: 't1', name: '需求评审准备', status: '规划中', creator: 'memberA',
    members: ['memberA', 'memberB', 'hejing'] },
  { key: 't1-mp', team: 't1', name: '小程序体验优化', status: '进行中', creator: 'memberB',
    members: ['memberB', 'liuyang', 'chenxi', 'tangyu', 'wangli'] },
  { key: 't1-def', team: 't1', name: '版本发布准备', status: '规划中', creator: 'memberA',
    members: ['memberA', 'memberB', 'hejing'] },
  /* spark */
  { key: 'spark-app', team: 'spark', name: '星火 App 2.0', status: '进行中', creator: 'zhaoyun',
    members: ['zhaoyun', 'sunqi', 'liuyang', 'chenxi', 'tangyu', 'wangli'] },
  { key: 'spark-growth', team: 'spark', name: '用户增长实验', status: '进行中', creator: 'sunqi',
    members: ['sunqi', 'tangyu', 'wangli', 'yangfan'] },
  { key: 'spark-ds', team: 'spark', name: '设计系统升级', status: '规划中', creator: 'zhaoyun',
    members: ['zhaoyun', 'chenxi', 'liuyang', 'sunqi'] },
  /* data */
  { key: 'data-rec', team: 'data', name: '推荐算法优化', status: '进行中', creator: 'zhouyu',
    members: ['zhouyu', 'sunqi', 'linyue', 'yangfan'] },
  { key: 'data-dw', team: 'data', name: '数据仓库迁移', status: '进行中', creator: 'sunqi',
    members: ['sunqi', 'qianhao', 'linyue', 'zhoumin'] },
  { key: 'data-ab', team: 'data', name: 'A/B 实验平台', status: '规划中', creator: 'zhouyu',
    members: ['zhouyu', 'qianhao', 'yangfan', 'zhaoyun', 'linyue'] },
  /* mkt */
  { key: 'mkt-1212', team: 'mkt', name: '双十二活动', status: '进行中', creator: 'sujing',
    members: ['sujing', 'luchen', 'xujing', 'wangli', 'chenxi', 'tangyu'] },
  { key: 'mkt-web', team: 'mkt', name: '品牌官网改版', status: '规划中', creator: 'luchen',
    members: ['luchen', 'chenxi', 'hejing', 'sujing'] },
  /* course */
  { key: 'course-hw', team: 'course', name: '产品迭代计划', status: '进行中', creator: 'zhangfan',
    members: ['zhangfan', 'hejing', 'zhoumin', 'qianhao', 'liuyang'] }
];

/* ================= 任务 ================= */
const TASKS = [
  /* t1-cs：初始已有 5 个任务，补充 3 个 */
  { proj: 't1-cs', title: '接入多团队与权限模型', priority: '高', deadline: '2026-12-22', status: '进行中', assignee: 'liuyang' },
  { proj: 't1-cs', title: '实现群聊管理后台接口', priority: '中', deadline: '2026-12-23', status: '待领取', assignee: '' },
  { proj: 't1-cs', title: '多团队隔离回归测试', priority: '高', deadline: '2026-12-24', status: '待领取', assignee: '' },
  /* t1-course */
  { proj: 't1-course', title: '整理 16 周周报', priority: '中', deadline: '2026-12-12', status: '已完成', assignee: 'memberB' },
  { proj: 't1-course', title: '准备课堂演示脚本', priority: '中', deadline: '2026-12-26', status: '待领取', assignee: '' },
  /* t1-mp */
  { proj: 't1-mp', title: '优化聊天页滚动与历史消息加载', priority: '高', deadline: '2026-12-15', status: '已完成', assignee: 'memberB' },
  { proj: 't1-mp', title: '音频录制参数兼容性修复', priority: '高', deadline: '2026-12-16', status: '已完成', assignee: 'liuyang' },
  { proj: 't1-mp', title: '成员页团队切换交互改版', priority: '中', deadline: '2026-12-24', status: '进行中', assignee: 'tangyu' },
  { proj: 't1-mp', title: '真机联调与内测分发', priority: '中', deadline: '2026-12-27', status: '待领取', assignee: '' },
  /* t1-def */
  { proj: 't1-def', title: '录制系统演示视频', priority: '中', deadline: '2026-12-28', status: '待领取', assignee: '' },
  { proj: 't1-def', title: '整理评审 PPT', priority: '中', deadline: '2026-12-27', status: '进行中', assignee: 'hejing' },
  { proj: 't1-def', title: '编写部署与验收清单', priority: '低', deadline: '2026-12-29', status: '待领取', assignee: '' },
  /* spark-app */
  { proj: 'spark-app', title: '首页信息流改版方案', priority: '高', deadline: '2026-12-10', status: '已完成', assignee: 'sunqi' },
  { proj: 'spark-app', title: '消息中心 2.0 交互设计', priority: '高', deadline: '2026-12-20', status: '进行中', assignee: 'chenxi' },
  { proj: 'spark-app', title: '支付链路重构', priority: '高', deadline: '2026-12-24', status: '进行中', assignee: 'liuyang' },
  { proj: 'spark-app', title: '会员体系需求评审', priority: '中', deadline: '2026-12-12', status: '已完成', assignee: 'zhaoyun' },
  { proj: 'spark-app', title: '灰度发布与监控看板', priority: '中', deadline: '2026-12-26', status: '待领取', assignee: '' },
  { proj: 'spark-app', title: '2.0 版本发布检查清单', priority: '低', deadline: '2026-12-29', status: '待领取', assignee: '' },
  /* spark-growth */
  { proj: 'spark-growth', title: '邀请有礼实验方案', priority: '高', deadline: '2026-12-11', status: '已完成', assignee: 'sunqi' },
  { proj: 'spark-growth', title: '新用户 7 日留存分析', priority: '高', deadline: '2026-12-21', status: '进行中', assignee: 'yangfan' },
  { proj: 'spark-growth', title: '推送文案 A/B 实验', priority: '中', deadline: '2026-12-25', status: '待领取', assignee: '' },
  { proj: 'spark-growth', title: '渠道归因埋点核对', priority: '中', deadline: '2026-12-14', status: '已完成', assignee: 'tangyu' },
  /* spark-ds */
  { proj: 'spark-ds', title: '整理组件库清单', priority: '中', deadline: '2026-12-13', status: '已完成', assignee: 'chenxi' },
  { proj: 'spark-ds', title: '统一色板与字号规范', priority: '中', deadline: '2026-12-23', status: '进行中', assignee: 'chenxi' },
  { proj: 'spark-ds', title: '组件文档站点搭建', priority: '低', deadline: '2026-12-30', status: '待领取', assignee: '' },
  /* data-rec */
  { proj: 'data-rec', title: '召回通道离线评估', priority: '高', deadline: '2026-12-12', status: '已完成', assignee: 'linyue' },
  { proj: 'data-rec', title: '冷启动策略优化', priority: '高', deadline: '2026-12-22', status: '进行中', assignee: 'yangfan' },
  { proj: 'data-rec', title: '排序模型特征重要性分析', priority: '中', deadline: '2026-12-23', status: '进行中', assignee: 'zhouyu' },
  { proj: 'data-rec', title: '线上 A/B 指标回收', priority: '中', deadline: '2026-12-27', status: '待领取', assignee: '' },
  { proj: 'data-rec', title: 'badcase 归因报告', priority: '低', deadline: '2026-12-30', status: '待领取', assignee: '' },
  /* data-dw */
  { proj: 'data-dw', title: '盘点存量 ODS 表', priority: '高', deadline: '2026-12-13', status: '已完成', assignee: 'qianhao' },
  { proj: 'data-dw', title: '设计 DWD 分层规范', priority: '高', deadline: '2026-12-20', status: '进行中', assignee: 'sunqi' },
  { proj: 'data-dw', title: '历史数据回刷脚本', priority: '中', deadline: '2026-12-26', status: '待领取', assignee: '' },
  { proj: 'data-dw', title: '迁移后数据一致性校验', priority: '高', deadline: '2026-12-28', status: '待领取', assignee: '' },
  /* data-ab */
  { proj: 'data-ab', title: '实验分流服务选型', priority: '中', deadline: '2026-12-14', status: '已完成', assignee: 'zhouyu' },
  { proj: 'data-ab', title: '指标口径梳理', priority: '中', deadline: '2026-12-22', status: '进行中', assignee: 'linyue' },
  { proj: 'data-ab', title: '实验报告模板设计', priority: '低', deadline: '2026-12-30', status: '待领取', assignee: '' },
  /* mkt-1212 */
  { proj: 'mkt-1212', title: '活动主视觉定稿', priority: '高', deadline: '2026-12-10', status: '已完成', assignee: 'chenxi' },
  { proj: 'mkt-1212', title: '会场页面开发', priority: '高', deadline: '2026-12-18', status: '进行中', assignee: 'luchen' },
  { proj: 'mkt-1212', title: '投放渠道排期确认', priority: '高', deadline: '2026-12-11', status: '已完成', assignee: 'xujing' },
  { proj: 'mkt-1212', title: '实时数据日报模板', priority: '中', deadline: '2026-12-18', status: '进行中', assignee: 'wangli' },
  { proj: 'mkt-1212', title: '活动复盘报告', priority: '中', deadline: '2026-12-31', status: '待领取', assignee: '' },
  { proj: 'mkt-1212', title: '客服话术与 FAQ', priority: '低', deadline: '2026-12-19', status: '待领取', assignee: '' },
  /* mkt-web */
  { proj: 'mkt-web', title: '官网信息架构梳理', priority: '中', deadline: '2026-12-12', status: '已完成', assignee: 'luchen' },
  { proj: 'mkt-web', title: '首页视觉方案', priority: '中', deadline: '2026-12-22', status: '进行中', assignee: 'chenxi' },
  { proj: 'mkt-web', title: '旧站内容迁移清单', priority: '低', deadline: '2026-12-30', status: '待领取', assignee: '' },
  /* course-hw */
  { proj: 'course-hw', title: '完成竞品分析报告', priority: '高', deadline: '2026-12-05', status: '已完成', assignee: 'zhangfan' },
  { proj: 'course-hw', title: '完成系统分析报告', priority: '高', deadline: '2026-12-09', status: '已完成', assignee: 'hejing' },
  { proj: 'course-hw', title: '完成系统设计报告', priority: '高', deadline: '2026-12-14', status: '已完成', assignee: 'liuyang' },
  { proj: 'course-hw', title: '实现 Web 端与小程序端', priority: '高', deadline: '2026-12-20', status: '进行中', assignee: 'liuyang' },
  { proj: 'course-hw', title: 'API 自动化测试与验收', priority: '中', deadline: '2026-12-20', status: '进行中', assignee: 'zhoumin' },
  { proj: 'course-hw', title: '准备评审材料', priority: '中', deadline: '2026-12-26', status: '待领取', assignee: '' }
];

/* ================= 知识库与文档 ================= */
const KBS = [
  { team: 't1', kb: '项目文档库', owner: 'memberA', reuse: true, folders: ['03 评审材料'], docs: [
    { title: '小程序发布与联调记录', folder: '01 需求与调研', creator: 'memberB', tags: ['小程序', '发布'],
      content: '# 小程序发布与联调记录\n\n## 联调环境\n- 后端：`http://<局域网IP>:3000`，与 Web 端共用同一份 data/db.json\n- 页面：12 个原生页面，统一通过 app.req 调用 API\n\n## 本轮修复\n1. 聊天页滚动：消息列表改为 flex 独立滚动区\n2. 语音录制：参数调整为 duration 120000 / encodeBitRate 96000\n3. 撤回：长按消息弹出 ActionSheet\n4. 团队切换：请求头携带 X-Team-Id\n' },
    { title: '多团队与权限模型设计', folder: '02 分析与设计', creator: 'memberA', tags: ['权限', '多团队'],
      content: '# 多团队与权限模型设计\n\n## 角色分层\n- 系统级：全站唯一超级管理员（super），管理账号与全局运营\n- 团队级：团队创建者 owner、团队管理员 admin、普通成员 member\n- 群组级：群主、群管理员、普通群成员\n- 项目级：项目创建者、项目成员；建任务/审核需团队管理员或项目创建者\n\n## 路线选择\n采用「团队 1..N 项目」：团队是租户与隔离边界，项目是团队内协作单元，任务/文档/圈子/群聊继承团队边界。\n' },
    { title: '评审讲稿提纲', folder: '03 评审材料', creator: 'hejing', tags: ['评审'],
      content: '# 评审讲稿提纲\n\n1. 背景与竞品：六款竞品实机拆解，三合一协作空档\n2. 系统分析：用例图（多角色）、时序图、活动图\n3. 系统设计：分层架构、数据模型、权限矩阵、部署图\n4. 现场演示：Web 端多团队切换 + 小程序多人协作\n5. 测试证据：81 项 API 回归 + 多团队隔离与群聊测试\n' }
  ] },
  { team: 'spark', kb: '星火产品知识库', owner: 'zhaoyun', folders: ['01 产品需求', '02 增长实验', '03 设计规范'], docs: [
    { title: '星火 App 2.0 PRD', folder: '01 产品需求', creator: 'zhaoyun', tags: ['PRD', '2.0'],
      content: '# 星火 App 2.0 PRD\n\n## 目标\n- 首页信息流改版，提升首屏点击率 ≥ 8%\n- 新增会员体系，打通积分与权益\n- 消息中心 2.0：聚合通知、支持已读回执\n\n## 范围\n本次迭代覆盖 iOS / Android / 小程序三端，灰度 10% → 50% → 100%。\n' },
    { title: '会员体系需求说明', folder: '01 产品需求', creator: 'sunqi', tags: ['会员'],
      content: '# 会员体系需求说明\n\n- 等级：普通 / 银卡 / 金卡 / 黑卡，按成长值升级\n- 权益：生日礼、专属客服、免运费券\n- 数据：会员 30 日复购率目标提升 15%\n' },
    { title: '邀请有礼实验方案', folder: '02 增长实验', creator: 'sunqi', tags: ['实验', '增长'],
      content: '# 邀请有礼实验方案\n\n## 假设\n老客邀请好友首单，双方各得 10 元无门槛券，可提升邀请转化率。\n\n## 指标\n- 主指标：邀请转化率（邀请注册 / 发起邀请）\n- 护栏：补贴成本、新客次留\n\n## 结果\n首周邀请转化率 +12%，新客次留持平，灰度扩量至 50%。\n' },
    { title: '新用户 7 日留存分析', folder: '02 增长实验', creator: 'yangfan', tags: ['留存', '分析'],
      content: '# 新用户 7 日留存分析\n\n按渠道拆解新用户 7 日留存，自然量 > 投放量 > 活动量；\n关键路径：首日完成「浏览商品 + 加购」的用户，7 日留存高出 23 个百分点。\n' },
    { title: '设计系统组件清单', folder: '03 设计规范', creator: 'chenxi', tags: ['设计系统'],
      content: '# 设计系统组件清单\n\n- 基础组件 22 个：按钮、输入框、弹窗、Toast、标签、头像…\n- 业务组件 6 个：商品卡片、订单条目、消息气泡…\n- 待补齐 6 个：日期选择器、级联选择、表格、上传、评分、步骤条\n' }
  ] },
  { team: 'data', kb: '数据科学知识库', owner: 'zhouyu', folders: ['01 算法方案', '02 数据仓库', '03 实验平台'], docs: [
    { title: '推荐算法优化方案', folder: '01 算法方案', creator: 'zhouyu', tags: ['推荐', '算法'],
      content: '# 推荐算法优化方案\n\n## 背景\n线上召回通道单一，长尾用户点击率偏低。\n\n## 改动\n1. 新增向量召回通道，覆盖长尾兴趣\n2. 排序模型加入实时点击特征\n3. 冷启动采用 HOT + 类目热门兜底\n\n## 评估\nAUC 0.72 → 0.74，样本量 200 万。\n' },
    { title: '冷启动策略对比', folder: '01 算法方案', creator: 'yangfan', tags: ['冷启动'],
      content: '# 冷启动策略对比\n\n- 热门兜底：覆盖率 100%，转化率基线\n- 类目热门：转化率 +3.2%\n- 探索流量：次日留存 +1.1%，需要控制曝光比例 ≤ 5%\n' },
    { title: 'DWD 分层规范 v3', folder: '02 数据仓库', creator: 'sunqi', tags: ['数仓', '规范'],
      content: '# DWD 分层规范 v3\n\n1. 表名：`dwd_<业务域>_<主题>_<粒度>_di/df`\n2. 主键唯一、分区字段统一 dt\n3. 禁止跨层依赖 ODS，明细层不得聚合\n4. 更新时间：每日 06:00 前产出\n' },
    { title: 'ODS 表盘点清单', folder: '02 数据仓库', creator: 'qianhao', tags: ['ODS', '盘点'],
      content: '# ODS 表盘点清单\n\n- 存量 ODS 表共 132 张，其中 27 张可下线\n- 迁移优先级：交易域 > 商品域 > 营销域 > 日志类\n- 回刷脚本按周分片执行，单批 ≤ 5000 万行\n' },
    { title: 'A/B 实验平台设计', folder: '03 实验平台', creator: 'zhouyu', tags: ['实验平台', '设计'],
      content: '# A/B 实验平台设计\n\n- 分流：按 uid 哈希 + 实验盐值，保证同一用户分层正交\n- 指标：统一指标口径服务，支持 T+1 与实时指标\n- 报告：自动生成实验结论与置信区间\n' }
  ] },
  { team: 'mkt', kb: '市场运营知识库', owner: 'sujing', folders: ['01 活动策划', '02 品牌与内容'], docs: [
    { title: '双十二活动策划案', folder: '01 活动策划', creator: 'sujing', tags: ['双十二', '活动'],
      content: '# 双十二活动策划案\n\n## 节奏\n- 预热期：12.08 - 12.11，主推满减与券包\n- 爆发期：12.12 全天，直播 + 会场秒杀\n- 返场期：12.13 - 12.15\n\n## 目标\nGMV 同比 +30%，会场 UV 200 万。\n' },
    { title: '渠道投放排期表', folder: '01 活动策划', creator: 'xujing', tags: ['投放', '渠道'],
      content: '# 渠道投放排期表\n\n| 渠道 | 预算 | 档期 | 预估 ROI |\n| --- | --- | --- | --- |\n| 信息流 A | 30% | 12.08-12.12 | 3.2 |\n| 短视频 B | 40% | 12.10-12.12 | 2.8 |\n| 社群 C | 30% | 12.01-12.15 | 4.1 |\n' },
    { title: '品牌官网改版方案', folder: '02 品牌与内容', creator: 'luchen', tags: ['官网', '改版'],
      content: '# 品牌官网改版方案\n\n- 信息架构：首页 / 产品 / 解决方案 / 客户案例 / 关于我们\n- 首页首屏突出品牌主张与核心数据\n- 旧站 46 篇内容迁移，统一 SEO 与 301 重定向\n' },
    { title: '社媒文案风格指南', folder: '02 品牌与内容', creator: 'wangli', tags: ['文案', '规范'],
      content: '# 社媒文案风格指南\n\n1. 一句话只说一件事，控制在 40 字以内\n2. 标题用数字或具体场景开头\n3. 语气亲切但不卖萌，少用感叹号\n4. 活动文案必须包含时间、门槛、利益点\n' }
  ] },
  { team: 'course', kb: '项目知识库', owner: 'zhangfan', folders: ['01 报告', '02 测试与评审'], docs: [
    { title: '系统设计报告（项目组）', folder: '01 报告', creator: 'hejing', tags: ['项目', '设计报告'],
      content: '# 系统设计报告（第三组）\n\n- 架构：浏览器/小程序 —— Node 单进程 HTTP 服务 —— data/db.json\n- 权限：唯一超级管理员 + 团队/群组管理员两级授权\n- 数据隔离：团队为租户边界，项目、文档库、圈子、群聊均带 team_id\n' },
    { title: '分工与进度安排', folder: '01 报告', creator: 'zhangfan', tags: ['分工'],
      content: '# 分工与进度安排\n\n- 张帆：项目管理、需求与系统分析\n- 何婧：权限模型、后端接口、设计报告\n- 刘洋：Web 与小程序前端实现\n- 周敏：测试用例、回归与验收\n- 钱浩：数据设计、部署与演示环境\n' },
    { title: '多团队隔离测试计划', folder: '02 测试与评审', creator: 'zhoumin', tags: ['测试', '隔离'],
      content: '# 多团队隔离测试计划\n\n1. 数据隔离：跨团队读/写/改/删全部应 403 或不可见\n2. 权限隔离：同一用户在不同团队角色不同，互不影响\n3. 项目隔离：非项目成员不能领取任务，普通成员不能建任务\n4. 群聊隔离：群成员与团队边界一致，跨团队群不可见\n5. 并发消息：8 人群并发发送不丢不重，增量游标不漏\n' },
    { title: '评审流程与分工', folder: '02 测试与评审', creator: 'zhangfan', tags: ['评审'],
      content: '# 评审流程与分工\n\n1. 开场 1 分钟（张帆）\n2. 竞品与系统分析 3 分钟（何婧）\n3. 系统设计与演示 4 分钟（刘洋、何婧）\n4. 测试与总结 2 分钟（周敏、张帆）\n' }
  ] }
];

/* ================= 圈子与动态 ================= */
const CIRCLES = [
  { team: 'spark', name: '星火产品社区', owner: 'zhaoyun', members: ['zhaoyun', 'sunqi', 'wangli', 'liuyang', 'chenxi', 'tangyu', 'yangfan'],
    posts: [
      { author: 'zhaoyun', content: '2.0 版本的需求评审材料已经整理到知识库，@孙琪 @陈曦 重点看下消息中心和会员体系两块。', mentions: ['sunqi', 'chenxi'],
        comments: [{ author: 'sunqi', content: '收到，会员权益部分我补一页成本测算。' }, { author: 'chenxi', content: '交互稿今晚更新到设计系统目录。' }], likes: ['sunqi', 'tangyu', 'chenxi'] },
      { author: 'chenxi', content: '设计系统升级的组件清单初版完成，一共 28 个基础组件，缺口 6 个。', mentions: [],
        comments: [{ author: 'liuyang', content: '日期选择器和表格组件我们项目正好要用，可以优先排期。' }], likes: ['zhaoyun', 'liuyang'] },
      { author: 'sunqi', content: '邀请有礼实验第一周数据出来了：邀请转化率 +12%，新客次留持平，建议扩量到 50%。', mentions: [],
        comments: [], likes: ['zhaoyun', 'wangli', 'tangyu', 'yangfan'] }
    ] },
  { team: 'data', name: '数据科学茶话会', owner: 'zhouyu', members: ['zhouyu', 'sunqi', 'zhaoyun', 'linyue', 'qianhao', 'zhoumin', 'yangfan'],
    posts: [
      { author: 'zhouyu', content: '本周五下午算法评审，主题：排序模型实时特征的泄漏检查，欢迎大家带 badcase 来。', mentions: [],
        comments: [{ author: 'yangfan', content: '我带两个冷启动的 badcase。' }], likes: ['sunqi', 'linyue'] },
      { author: 'linyue', content: '指标口径文档更新了，「有效播放」改成播放 ≥ 3 秒，@周瑜 已同步。', mentions: ['zhouyu'],
        comments: [], likes: ['zhouyu'] },
      { author: 'qianhao', content: '数仓迁移进度 60%，ODS 已盘完，DWD 规范评审通过。', mentions: [],
        comments: [{ author: 'sunqi', content: '回刷脚本记得按周分片。' }], likes: ['zhouyu', 'zhoumin'] }
    ] },
  { team: 'mkt', name: '蓝鲸市场部圈', owner: 'sujing', members: ['sujing', 'luchen', 'hejing', 'wangli', 'chenxi', 'tangyu', 'xujing'],
    posts: [
      { author: 'sujing', content: '双十二倒计时 3 天，主视觉和会场页面都已就绪，冲刺！', mentions: [],
        comments: [{ author: 'luchen', content: '会场页面今晚提测，明天可以走验收。' }, { author: 'xujing', content: '投放排期已全部确认。' }], likes: ['luchen', 'xujing', 'wangli', 'chenxi'] },
      { author: 'luchen', content: '官网改版的信息架构梳理完成，@陈曦 首页视觉方案周四评审。', mentions: ['chenxi'],
        comments: [], likes: ['sujing'] },
      { author: 'wangli', content: '社媒文案风格指南 v1 发布，欢迎大家提意见。', mentions: [],
        comments: [], likes: ['sujing', 'xujing'] }
    ] },
  { team: 'course', name: '第三组学习圈', owner: 'zhangfan', members: ['zhangfan', 'hejing', 'zhoumin', 'qianhao', 'liuyang'],
    posts: [
      { author: 'zhangfan', content: '我们的多团队隔离测试今天跑通了，8 人群并发发消息 24 条，一条不丢！', mentions: [],
        comments: [{ author: 'hejing', content: '并发 ts 单调递增那个修复很关键。' }], likes: ['hejing', 'zhoumin', 'qianhao', 'liuyang'] },
      { author: 'hejing', content: '权限模型图已经画好：超管 → 团队创建者/管理员 → 群主/群管理员。', mentions: [],
        comments: [], likes: ['zhangfan', 'zhoumin'] },
      { author: 'zhoumin', content: '测试报告已放知识库，评审前大家再过一遍。', mentions: [],
        comments: [], likes: ['zhangfan'] },
      { author: 'liuyang', content: 'Web 端和小程序的团队切换都联调完了。', mentions: [],
        comments: [], likes: ['hejing'] }
    ] }
];

/* 已有 t1 圈子（项目讨论圈 c1 / 技术交流圈 c2）补充成员与动态 */
const T1_CIRCLE_JOIN = ['hejing', 'luchen', 'wangli', 'liuyang', 'chenxi', 'tangyu'];
const T1_POSTS = [
  { circle: '项目讨论圈', author: 'memberB', content: '多团队版本上线了，大家可以在侧栏切换团队，欢迎反馈问题～', topic: '设计' },
  { circle: '项目讨论圈', author: 'hejing', content: '新同学记得在「团队与项目成员」里看看自己属于哪些团队。', topic: '需求' },
  { circle: '技术交流圈', author: 'liuyang', content: '分享一个坑：并发发消息时同一毫秒的 ts 会导致增量拉取漏消息，已修复为会话内严格递增。', topic: '技术' }
];

/* ================= 群聊（多人群组） ================= */
const CHATS = [
  { team: 't1', name: 'CoSpace 项目组', owner: 'memberA', admins: ['memberB'], readers: ['memberB', 'liuyang', 'chenxi'],
    members: ['memberA', 'memberB', 'liuyang', 'chenxi', 'hejing', 'tangyu'],
    msgs: [
      ['liuyang', '多团队权限这块后端已经合入，接口在 /api/teams 下，团队管理员才能建项目。'],
      ['chenxi', '群聊里 ⚙ 入口我看到了，群主可以设管理员，管理员能改群名和加人。'],
      ['memberB', '我把小程序聊天页的撤回逻辑改成用后端返回的 isAdmin 了，管理员也能撤回别人的消息。'],
      ['hejing', '回归测试 81 项全过，我再补一批多团队隔离的用例。'],
      ['tangyu', '@成员B 团队切换后群列表只显示当前团队的群对吧？'],
      ['memberB', '@唐宇 对的，切到哪个团队就只看得到那个团队的群聊和项目。']
    ] },
  { team: 't1', name: 'CoSpace 全员群', owner: 'memberA', admins: ['memberB'], readers: ['memberA', 'memberB', 'hejing', 'liuyang', 'chenxi'],
    members: ['memberA', 'memberB', 'hejing', 'luchen', 'wangli', 'liuyang', 'chenxi', 'tangyu'],
    msgs: [
      ['memberA', '欢迎大家加入 CoSpace 团队！新同学可以在左侧「团队管理」里查看和切换自己所在的团队。'],
      ['memberB', '收到，小程序端已经同步了团队切换和群管理。'],
      ['hejing', '大家记得在「团队与项目成员」页确认一下自己的项目分组，有问题在群里说～'],
      ['liuyang', 'Web 端多人群聊我测了一下，8 个人同时发消息也没问题 👍'],
      ['tangyu', '测试账号我都登过一遍了，@成员B 新成员默认进的是上次所在的团队吗？'],
      ['memberB', '@唐宇 默认进上次所在的团队，没记录的话进列表里的第一个，可以随时切换。'],
      ['chenxi', '设计稿里群管理弹窗的样式我晚点补一版。'],
      ['luchen', '市场部这周也要用这个群做双十二同步，我先拉人。'],
      ['wangli', '我把演示账号表整理到 README 里了，统一密码 123456。'],
      ['hejing', '好，大家把各自团队的项目和任务都跑一遍，有问题随时反馈。']
    ] },
  { team: 'spark', name: '星火产品作战室', owner: 'zhaoyun', admins: ['sunqi'], readers: ['zhaoyun', 'sunqi', 'chenxi', 'liuyang'],
    members: ['zhaoyun', 'sunqi', 'wangli', 'liuyang', 'chenxi', 'tangyu', 'yangfan'],
    msgs: [
      ['zhaoyun', '2.0 的需求评审定在周四下午，大家提前看一下 PRD v2。'],
      ['sunqi', '收到，增长实验那批数据我今晚同步到看板。'],
      ['chenxi', '消息中心 2.0 的交互稿已上传到知识库，@赵云 有空评审一下～'],
      ['liuyang', '支付链路重构这周能提测，灰度发布方案我同步写一下。'],
      ['tangyu', '邀请有礼实验的渠道归因已经核对完，数据没有差异。'],
      ['wangli', '我这边整理了一份 2.0 版本的发布检查清单，放到文档库了。'],
      ['yangfan', '新用户 7 日留存分析我周五前给初版。'],
      ['zhaoyun', '辛苦大家，周五前把各自任务的进度更新一下。']
    ] },
  { team: 'spark', name: '设计评审群', owner: 'zhaoyun', admins: ['chenxi'], readers: ['zhaoyun', 'chenxi', 'liuyang'],
    members: ['zhaoyun', 'sunqi', 'chenxi', 'liuyang', 'wangli'],
    msgs: [
      ['chenxi', '这版主色板我把对比度调到 4.5:1 以上，深色模式也一起验证了。'],
      ['liuyang', '按钮组件圆角从 6px 改到 8px 会不会影响现有页面？'],
      ['chenxi', '会有一点，我在设计系统文档里列了迁移清单。'],
      ['zhaoyun', '@陈曦 组件文档站点搭建排到下个迭代可以吗？'],
      ['sunqi', '没问题，我先在群里同步一版评审结论。'],
      ['wangli', '文案规范里按钮用词我也一起更新了。']
    ] },
  { team: 'data', name: '数据科学讨论群', owner: 'zhouyu', admins: ['sunqi'], readers: ['zhouyu', 'sunqi', 'linyue', 'yangfan'],
    members: ['zhouyu', 'sunqi', 'zhaoyun', 'linyue', 'qianhao', 'zhoumin', 'yangfan'],
    msgs: [
      ['zhouyu', '召回通道离线评估结论出来了，向量召回在长尾用户上提升明显。'],
      ['linyue', '对照组和新策略的 AUC 分别是 0.72 和 0.74，样本量 200 万。'],
      ['sunqi', 'DWD 分层规范我写到第三版了，@钱浩 帮忙看下命名规范。'],
      ['qianhao', '收到，ODS 表盘点到 132 张，历史回刷脚本下周开始写。'],
      ['yangfan', '冷启动策略我做了两版对比，类目热门的转化率提升 3.2%。'],
      ['zhoumin', '数据一致性校验的测试方案我放进知识库了，大家看看有没有漏的。'],
      ['zhaoyun', 'A/B 实验平台的项目成员我已经拉好了，跨团队协作没有问题。'],
      ['zhouyu', '好，周五评审前大家把实验分流和指标口径再看一遍。']
    ] },
  { team: 'data', name: '算法评审小组', owner: 'zhouyu', admins: ['linyue'], readers: ['zhouyu', 'linyue', 'sunqi'],
    members: ['zhouyu', 'sunqi', 'linyue', 'yangfan', 'qianhao'],
    msgs: [
      ['zhouyu', '这次主要过一下排序模型新增的实时特征，有没有泄漏风险。'],
      ['sunqi', '时间窗口按曝光前 5 分钟算的话应该没问题，线上要做 AA 实验。'],
      ['yangfan', '我把特征重要性排序跑了一遍，实时点击率排第一。'],
      ['linyue', '指标口径里「有效播放」的定义要和产品再确认一下。'],
      ['qianhao', '特征回刷任务我加了依赖校验，不会读到未来数据。']
    ] },
  { team: 'mkt', name: '蓝鲸市场部全员群', owner: 'sujing', admins: ['luchen'], readers: ['sujing', 'luchen', 'xujing', 'wangli'],
    members: ['sujing', 'luchen', 'hejing', 'wangli', 'chenxi', 'tangyu', 'xujing'],
    msgs: [
      ['sujing', '双十二活动进入最后倒计时，大家都在群里报一下进度。'],
      ['luchen', '会场页面开发 70%，今晚会提测。'],
      ['xujing', '投放排期已经和三家渠道确认，预算表在文档库里。'],
      ['wangli', '实时数据日报模板我做好了，每天上午 9 点更新。'],
      ['chenxi', '主视觉定稿，切图已经上传到共享文件夹。'],
      ['tangyu', '增长这边会配合做一轮老客回流，@苏静 方案晚点发你。'],
      ['hejing', '官网改版的旧站内容迁移清单需要运营同学一起确认一下。']
    ] },
  { team: 'mkt', name: '双十二作战群', owner: 'luchen', admins: ['xujing'], readers: ['luchen', 'xujing', 'chenxi'],
    members: ['sujing', 'luchen', 'xujing', 'wangli', 'chenxi', 'tangyu'],
    msgs: [
      ['luchen', '今晚 8 点开始灰度，大家盯一下监控看板。'],
      ['sujing', '好的，投放渠道的数据我来对。'],
      ['chenxi', '会场视觉在移动端有点溢出，我马上修复。'],
      ['xujing', '渠道 2 的 ROI 和预估有差距，我加急拉一下明细。'],
      ['wangli', '日报模板已经更新到最新版本了。'],
      ['luchen', '大家辛苦了，晚上 11 点群里同步一轮结果。']
    ] },
  { team: 'course', name: '极光项目群', owner: 'zhangfan', admins: ['hejing'], readers: ['zhangfan', 'hejing', 'zhoumin', 'liuyang'],
    members: ['zhangfan', 'hejing', 'zhoumin', 'qianhao', 'liuyang'],
    msgs: [
      ['zhangfan', '系统设计报告还差数据库和第 13 章权限模型，大家认领一下。'],
      ['hejing', '我来写多团队权限那部分，昨天已经把数据模型画好了。'],
      ['zhoumin', '测试用例按 81 + 新增 20 项来写，覆盖多团队隔离。'],
      ['qianhao', '部署图我补一版，后端只有一个 node 进程。'],
      ['liuyang', 'Web 端和小程序端本周末前全部联调完。'],
      ['zhangfan', '下周二评审，@何婧 @钱浩 提前把讲稿对齐一下。']
    ] },
  { team: 'course', name: '评审筹备群', owner: 'hejing', admins: ['zhangfan'], readers: ['hejing', 'zhangfan', 'zhoumin'],
    members: ['zhangfan', 'hejing', 'zhoumin', 'qianhao'],
    msgs: [
      ['hejing', '讲稿我分了三部分：背景与竞品、系统分析、系统设计与演示。'],
      ['zhangfan', '我负责开场和总结，演示部分交给你和刘洋。'],
      ['zhoumin', '我准备了测试结果截图，包括 81 项回归和多团队隔离测试。'],
      ['qianhao', '演示环境的演示账号表我发到群里了，统一用 123456。'],
      ['hejing', '好，周四晚上我们完整彩排一遍。']
    ] }
];

/* ================= 私聊（同一对用户在不同团队各自独立） ================= */
const DIRECTS = [
  { team: 't1', a: 'memberA', b: 'memberB', msgs: [
    ['memberA', '多团队的数据我批量灌了一批，你看下演示效果。'],
    ['memberB', '刚看了，侧栏切团队挺顺的，群聊也都有历史消息了。'],
    ['memberA', '好，有问题随时说。']
  ] },
  { team: 'spark', a: 'zhaoyun', b: 'sunqi', msgs: [
    ['zhaoyun', '星火 2.0 的 PRD 你更新到文档库了吗？'],
    ['sunqi', '更新了，在「星火产品知识库 / 01 产品需求」里，版本号 v2.3。'],
    ['zhaoyun', '好，评审前我看完给意见。']
  ] },
  { team: 'data', a: 'zhouyu', b: 'sunqi', msgs: [
    ['zhouyu', '数仓分层规范的评审我约了周五上午。'],
    ['sunqi', '好的，我把 DWD 那部分再补一下。'],
    ['zhouyu', '记得把回刷脚本的排期也带上。']
  ] },
  { team: 'data', a: 'zhaoyun', b: 'zhouyu', msgs: [
    ['zhaoyun', '我帮你们把 A/B 实验平台的成员拉到项目里了。'],
    ['zhouyu', '好，谢谢赵云，跨团队协作没问题。']
  ] },
  { team: 'mkt', a: 'sujing', b: 'luchen', msgs: [
    ['sujing', '双十二的主视觉 C 版定了吗？'],
    ['luchen', '定了，陈曦已经出完切图，我放到共享文件夹了。'],
    ['sujing', '收到，辛苦。']
  ] },
  { team: 'course', a: 'hejing', b: 'zhangfan', msgs: [
    ['hejing', '评审 PPT 我先搭了目录，你看下顺序。'],
    ['zhangfan', '收到，我补一页团队分工和权限设计的亮点。']
  ] }
];

/* ================= HTTP 工具 ================= */
async function call(path, method = 'GET', body, token, teamId) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  if (teamId) headers['X-Team-Id'] = teamId;
  let res;
  try { res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); }
  catch (e) { throw new Error(`无法连接后端 ${BASE}：${e.message}`); }
  let data; try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
async function ok(path, method, body, token, teamId) {
  const r = await call(path, method, body, token, teamId);
  if (r.status !== 200 && r.status !== 201) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

const tokens = {};      // account -> token
const uidOf = {};       // account -> user_id
const teamIds = {};     // team key -> team_id
const projectIds = {};  // project key -> project_id

async function login(account) {
  const r = await call('/api/auth/login', 'POST', { account, password: PWD }, '');
  if (r.status !== 200) throw new Error(`登录失败 ${account}: ${r.status} ${JSON.stringify(r.data)}`);
  tokens[account] = r.data.token;
  uidOf[account] = r.data.user.userId;
  return r.data.user;
}

/* ================= 各步骤 ================= */
async function ensureUsers() {
  await login('memberA'); await login('memberB');
  for (const u of USERS) {
    const lk = await call('/api/users/lookup?account=' + encodeURIComponent(u.account), 'GET', undefined, tokens.memberA);
    if (lk.status === 404) {
      const c = await ok('/api/members', 'POST', { name: u.name, account: u.account, password: PWD, title: u.title, bio: u.bio }, tokens.memberA);
      uidOf[u.account] = c.user.user_id; stats.usersNew++;
    } else if (lk.status === 200) {
      uidOf[u.account] = lk.data.user.user_id;
    } else throw new Error(`lookup ${u.account} -> ${lk.status} ${JSON.stringify(lk.data)}`);
  }
  /* 统一登录：若历史账号密码被改过，超管重置为 123456 后重新登录 */
  for (const u of USERS) {
    const r = await call('/api/auth/login', 'POST', { account: u.account, password: PWD }, '');
    if (r.status === 200) { tokens[u.account] = r.data.token; uidOf[u.account] = r.data.user.userId; }
    else { await ok('/api/members/' + uidOf[u.account], 'PUT', { password: PWD }, tokens.memberA); await login(u.account); }
  }
}

async function ensureTeams() {
  const list = (await ok('/api/teams', 'GET', undefined, tokens.memberA)).rows;
  for (const t of TEAMS) {
    const hit = list.find(x => x.name === t.name);
    let id;
    if (!hit) { const r = await ok('/api/teams', 'POST', { name: t.name, desc: t.desc }, tokens[t.owner]); id = r.teamId; stats.teamsNew++; }
    else id = hit.team_id;
    teamIds[t.key] = id;
    const others = t.members.filter(a => a !== t.owner).map(a => uidOf[a]);
    if (others.length) await ok(`/api/teams/${id}/members`, 'POST', { userIds: others }, tokens[t.owner], id);
    for (const a of (t.admins || [])) await ok(`/api/teams/${id}/admins`, 'POST', { userId: uidOf[a], action: 'add' }, tokens[t.owner], id);
  }
  /* 演示账号默认落点：切到自己的主团队（幂等） */
  for (const [account, key] of Object.entries(PRIMARY)) {
    await ok(`/api/teams/${teamIds[key]}/switch`, 'POST', {}, tokens[account], teamIds[key]);
  }
}

async function ensureProjects() {
  for (const p of PROJECTS) {
    const tid = teamIds[p.team];
    const boot = await ok('/api/bootstrap', 'GET', undefined, tokens[p.creator], tid);
    const hit = boot.projects.find(x => x.name === p.name);
    if (hit) {
      projectIds[p.key] = hit.project_id;
      const want = Array.from(new Set(p.members.map(a => uidOf[a])));
      await ok(`/api/projects/${hit.project_id}/members`, 'PUT', { userIds: want }, tokens[p.creator], tid);
    } else {
      const r = await ok('/api/projects', 'POST', { name: p.name, status: p.status, memberIds: p.members.map(a => uidOf[a]) }, tokens[p.creator], tid);
      projectIds[p.key] = r.projectId; stats.projectsNew++;
    }
  }
}

async function ensureTasks() {
  const cache = {}; // projectKey -> existing task titles
  for (const t of TASKS) {
    const prj = PROJECTS.find(x => x.key === t.proj);
    const tid = teamIds[prj.team];
    const pid = projectIds[t.proj];
    if (!cache[t.proj]) {
      const boot = await ok('/api/bootstrap', 'GET', undefined, tokens[prj.creator], tid);
      cache[t.proj] = new Set(boot.tasks.filter(x => x.project_id === pid).map(x => x.title));
    }
    if (cache[t.proj].has(t.title)) continue;
    const r = await ok('/api/tasks', 'POST', { title: t.title, priority: t.priority, deadline: t.deadline, projectId: pid }, tokens[prj.creator], tid);
    const taskId = r.taskId; stats.tasksNew++;
    if (t.status === '待领取' || !t.assignee) continue;
    await ok(`/api/tasks/${taskId}/claim`, 'POST', {}, tokens[t.assignee], tid);
    if (t.status === '已完成') {
      await ok(`/api/tasks/${taskId}/submit`, 'POST', {}, tokens[t.assignee], tid);
      await ok(`/api/tasks/${taskId}/review`, 'POST', { comment: '验收通过' }, tokens[prj.creator], tid);
    }
  }
}

async function ensureDocs() {
  for (const k of KBS) {
    const tid = teamIds[k.team];
    const boot = await ok('/api/bootstrap', 'GET', undefined, tokens[k.owner], tid);
    let kb = boot.kbs.find(x => x.name === k.kb);
    let kbId;
    if (!kb) {
      const r = await ok('/api/kbs', 'POST', { name: k.kb }, tokens[k.owner], tid);
      kbId = r.kbId; stats.kbsNew++;
    } else kbId = kb.kb_id;
    const folderIds = {};
    for (const fn of (k.folders || [])) {
      const ex = boot.folders.find(f => f.kb_id === kbId && f.name === fn);
      if (ex) folderIds[fn] = ex.folder_id;
      else { const r = await ok('/api/folders', 'POST', { name: fn, kbId }, tokens[k.owner], tid); folderIds[fn] = r.folderId; }
    }
    const existingDocs = new Set(boot.documents.filter(d => boot.kbs.some(x => x.kb_id === d.kb_id && x.name === k.kb)).map(d => d.title));
    for (const d of k.docs) {
      if (existingDocs.has(d.title)) continue;
      await ok('/api/documents', 'POST', { title: d.title, content: d.content, tags: d.tags || [], kbId, folderId: folderIds[d.folder] || '' }, tokens[d.creator], tid);
      stats.docsNew++;
    }
  }
}

async function ensureCircles() {
  for (const c of CIRCLES) {
    const tid = teamIds[c.team];
    let boot = await ok('/api/bootstrap', 'GET', undefined, tokens[c.owner], tid);
    let circle = boot.circles.find(x => x.name === c.name);
    if (!circle) {
      const r = await ok('/api/circles', 'POST', { name: c.name }, tokens[c.owner], tid);
      stats.circlesNew++;
      circle = { circle_id: r.circleId, name: c.name, members: [uidOf[c.owner]] };
    }
    /* 成员加入 */
    for (const a of c.members) {
      if (a === c.owner) continue;
      const mb = await ok('/api/bootstrap', 'GET', undefined, tokens[a], tid);
      const cur = mb.circles.find(x => x.circle_id === circle.circle_id);
      if (!cur || !(cur.members || []).includes(uidOf[a])) {
        await ok(`/api/circles/${circle.circle_id}/join`, 'POST', {}, tokens[a], tid);
      }
    }
    for (const post of c.posts) {
      const cur = await ok('/api/bootstrap', 'GET', undefined, tokens[post.author], tid);
      const found = cur.posts.find(p => p.circle_id === circle.circle_id && p.user_id === uidOf[post.author] && p.content === post.content);
      if (found) continue;
      const r = await ok('/api/posts', 'POST', { circleId: circle.circle_id, content: post.content, mentions: (post.mentions || []).map(a => uidOf[a]) }, tokens[post.author], tid);
      stats.postsNew++;
      const postId = r.postId;
      for (const cm of (post.comments || [])) await ok(`/api/posts/${postId}/comments`, 'POST', { content: cm.content }, tokens[cm.author], tid);
      for (const la of (post.likes || [])) await ok(`/api/posts/${postId}/like`, 'POST', {}, tokens[la], tid);
    }
  }
  /* t1 初始圈子：补成员与动态 */
  const tid = teamIds.t1;
  for (const a of T1_CIRCLE_JOIN) {
    const boot = await ok('/api/bootstrap', 'GET', undefined, tokens[a], tid);
    for (const cn of ['项目讨论圈', '技术交流圈']) {
      const c = boot.circles.find(x => x.name === cn);
      if (c && !(c.members || []).includes(uidOf[a])) await ok(`/api/circles/${c.circle_id}/join`, 'POST', {}, tokens[a], tid);
    }
  }
  for (const post of T1_POSTS) {
    const boot = await ok('/api/bootstrap', 'GET', undefined, tokens[post.author], tid);
    const circle = boot.circles.find(x => x.name === post.circle);
    if (!circle) continue;
    if (boot.posts.some(p => p.circle_id === circle.circle_id && p.content === post.content)) continue;
    await ok('/api/posts', 'POST', { circleId: circle.circle_id, content: post.content, topic: post.topic }, tokens[post.author], tid);
    stats.postsNew++;
  }
}

async function ensureChats() {
  for (const g of CHATS) {
    const tid = teamIds[g.team];
    const boot = await ok('/api/bootstrap', 'GET', undefined, tokens[g.owner], tid);
    let chat = boot.chats.find(x => x.chat_type === 'group' && x.name === g.name);
    if (!chat) {
      const r = await ok('/api/chats', 'POST', { chatType: 'group', name: g.name, memberIds: g.members.map(a => uidOf[a]) }, tokens[g.owner], tid);
      stats.chatsNew++;
      chat = { chat_id: r.chatId };
      /* 重新拉一次拿到完整成员 */
      const b2 = await ok('/api/bootstrap', 'GET', undefined, tokens[g.owner], tid);
      chat = b2.chats.find(x => x.chat_id === chat.chat_id) || chat;
    } else {
      /* 补全成员（幂等） */
      const missing = g.members.map(a => uidOf[a]).filter(id => !(chat.members || []).includes(id));
      if (missing.length) await ok(`/api/chats/${chat.chat_id}/members`, 'POST', { userIds: missing }, tokens[g.owner], tid);
    }
    for (const a of (g.admins || [])) {
      await ok(`/api/chats/${chat.chat_id}/admins`, 'POST', { userId: uidOf[a], action: 'add' }, tokens[g.owner], tid);
    }
    /* 发消息：已存在同内容的消息则跳过，保证幂等 */
    const hist = await ok(`/api/chats/${chat.chat_id}/messages`, 'GET', undefined, tokens[g.owner], tid);
    const seen = new Set(hist.rows.map(m => m.user_id + '|' + m.content));
    for (const [account, content] of g.msgs) {
      if (seen.has(uidOf[account] + '|' + content)) continue;
      await ok(`/api/chats/${chat.chat_id}/messages`, 'POST', { content }, tokens[account], tid);
      stats.msgsNew++;
      await sleep(12);
    }
    /* 已读状态：readers 成员读到当前最新消息，其余成员保留未读 */
    for (const a of (g.readers || [])) {
      if (a === g.owner) continue;
      await ok(`/api/chats/${chat.chat_id}/read`, 'POST', { upto: Date.now() + 60000 }, tokens[a], tid);
    }
  }
}

async function ensureDirects() {
  for (const d of DIRECTS) {
    const tid = teamIds[d.team];
    const r = await call('/api/chats', 'POST', { chatType: 'direct', memberIds: [uidOf[d.a], uidOf[d.b]] }, tokens[d.a], tid);
    if (r.status !== 200 && r.status !== 201) throw new Error(`创建私聊失败 ${d.a}-${d.b}: ${r.status} ${JSON.stringify(r.data)}`);
    const chatId = r.data.chatId;
    if (r.status === 201) stats.directsNew++;
    const hist = await ok(`/api/chats/${chatId}/messages`, 'GET', undefined, tokens[d.a], tid);
    const seen = new Set(hist.rows.map(m => m.user_id + '|' + m.content));
    for (const [account, content] of d.msgs) {
      if (seen.has(uidOf[account] + '|' + content)) continue;
      await ok(`/api/chats/${chatId}/messages`, 'POST', { content }, tokens[account], tid);
      stats.msgsNew++;
      await sleep(12);
    }
  }
}

(async () => {
  console.log('\n=== CoSpace 演示数据写入 ===\n后端：' + BASE);
  await ensureUsers();   console.log('✓ 演示账号（新增 ' + stats.usersNew + '）');
  await ensureTeams();   console.log('✓ 团队与成员（新增 ' + stats.teamsNew + '）');
  await ensureProjects(); console.log('✓ 项目与成员（新增 ' + stats.projectsNew + '）');
  await ensureTasks();   console.log('✓ 任务（新增 ' + stats.tasksNew + '）');
  await ensureDocs();    console.log('✓ 知识库与文档（新知识库 ' + stats.kbsNew + '，新文档 ' + stats.docsNew + '）');
  await ensureCircles(); console.log('✓ 圈子与动态（新圈子 ' + stats.circlesNew + '，新动态 ' + stats.postsNew + '）');
  await ensureChats();   console.log('✓ 群聊与消息（新群 ' + stats.chatsNew + '，新消息 ' + stats.msgsNew + '）');
  await ensureDirects(); console.log('✓ 私聊（新会话 ' + stats.directsNew + '）');

  /* 输出最终规模（用超管视角统计全站） */
  const all = [];
  const supTeams = (await ok('/api/teams', 'GET', undefined, tokens.memberA)).rows;
  for (const t of supTeams) {
    const b = await ok('/api/bootstrap', 'GET', undefined, tokens.memberA, t.team_id);
    all.push({ team: t.name, members: b.users.length, projects: b.projects.length, tasks: b.tasks.length, docs: b.documents.length, circles: b.circles.length, posts: b.posts.length });
  }
  console.log('\n--- 当前全站规模（超管视角） ---');
  console.log('团队数：' + supTeams.length + '，全站账号数：' + (await ok('/api/members', 'GET', undefined, tokens.memberA)).rows.length);
  console.table(all);
  console.log('演示账号统一密码：' + PWD + '；超管 memberA（可切换查看全部团队），普通用户 memberB 及 ' + USERS.map(u => u.account).join('、'));
  console.log('\n完成。\n');
})().catch(e => { console.error('\n✗ 写入失败：' + e.message + '\n'); process.exit(1); });
