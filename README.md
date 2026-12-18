# 协作空间 CoSpace · 项目说明

> 文档知识库 + 任务协作 + 团队社区 + 即时通讯四合一协作平台
> 版本：**V5.5**

CoSpace 面向小团队，把「知识沉淀（文档）— 工作执行（任务）— 团队互动（社区）— 日常沟通（即时通讯）」放在同一个平台，支持一个账号加入多个团队并担任不同角色、多团队与多项目数据隔离、站点 / 团队 / 项目 / 群组四级权限，以及 Web 端与微信小程序双端数据共通。

---

## 一、项目结构

```
协作空间项目/
├── web-deploy/                   ★ 唯一统一后端 + Web 前端（Web 与小程序共用，数据共通）
│   ├── server.js                 统一后端（Node 零第三方依赖，REST API + 静态托管 + 鉴权 + 权限 + 上传）
│   ├── store.js                  SQLite（WAL）存储层：按记录增量事务写、旧 db.json 自动迁移
│   ├── realtime.js               SSE + WebSocket 事件总线（消息 / 通知 / 通话邀请即时推送）
│   ├── public/                   Web 前端（原生 HTML/CSS/JS，无构建步骤）
│   │   ├── index.html
│   │   ├── css/style.css
│   │   └── js/{data.js, markdown.js, rtc.js, app.js}
│   ├── data/                     运行数据目录（SQLite 主库、上传文件、日志、备份；不进仓库）
│   ├── scripts/
│   │   ├── seed-demo.js          多团队演示数据（通过真实 API 幂等写入）
│   │   ├── create-accounts.js    批量注册账号并补充任务（幂等）
│   │   ├── guardian.js           进程守护（异常退出自动拉起）
│   │   └── backup.js             定时备份（VACUUM INTO 一致性快照，保留最近 14 份）
│   ├── test/                     7 套自动化测试（共 218 项）
│   │   ├── api.test.js           81 项 基础 API
│   │   ├── auth.test.js          10 项 登录注册与邀请码
│   │   ├── multiteam.test.js     54 项 多团队隔离与多人群聊（含并发与性能）
│   │   ├── v53.test.js           21 项 自动大群 / 通讯录 / 工作明细 / 超管控制台
│   │   ├── v54.test.js           19 项 多级权限 / 项目管理员 / 成员分工
│   │   ├── p0.test.js            18 项 SQLite / 分页 / SSE-WS / 安全 / 备份
│   │   └── rtc.test.js           15 项 通话 / 会议 / 共享屏幕
│   └── package.json
├── deploy/
│   ├── nginx.conf.example        Nginx 反代示例（HTTPS / gzip / 限流 / SSE-WS）
│   ├── gen-cert.sh               自签证书生成脚本
│   └── p0.env.example            生产环境变量示例
├── miniprogram/                  微信小程序（原生 13 个页面，与 Web 共用同一后端与数据）
├── web/                          Web 前端源码（与 web-deploy/public 保持一致）
├── _legacy_server_sqlite/        早期后端归档（不再运行，仅作参考）
├── 启动Web应用.bat                Windows 一键启动（等价于 cd web-deploy && node server.js）
├── 启动Web应用-守护.bat           Windows 守护模式启动（guardian.js 自动重启）
└── README.md
```

> Web 端与小程序共用 `web-deploy/server.js` 与同一份 SQLite 数据库（`web-deploy/data/cospace.db`）。任一端写入，另一端立即可见。

---

## 二、快速开始

### 1. 启动统一后端（Web + 小程序都用它）

环境要求：Node.js 18+（推荐 22，内置 `node:sqlite`）。零第三方依赖，无需 `npm install`。

**最简单**：双击项目根目录的 `启动Web应用.bat`，浏览器访问 **http://localhost:3000**。
多人/演示场景用 `启动Web应用-守护.bat`（异常退出自动拉起）。

**命令行**：

```bash
cd web-deploy
node server.js
# 看到 CoSpace running at http://0.0.0.0:3000 即成功
```

数据默认存放在 `web-deploy/data/cospace.db`（SQLite WAL）。如果存在旧版 `data/db.json`，首次启动会自动迁移并备份为 `db.json.migrated`。

**初始化演示数据**（可选，幂等）：服务启动后，另开终端执行：

```bash
cd web-deploy
node scripts/seed-demo.js
node scripts/create-accounts.js
```

将写入 8 个团队、29 个账号（统一密码 `123456`）、16 个项目、91 个任务、25 篇文档、6 个圈子 / 19 条动态、41 个会话 / 114 条消息等演示数据。

### 2. 演示账号

| 账号 | 姓名 | 默认团队 | 角色 |
| --- | --- | --- | --- |
| `memberA` | 成员A | CoSpace 团队 | 全站超级管理员（唯一） |
| `memberB` | 成员B | CoSpace 团队 | 团队管理员 / 项目创建者 |
| `zhaoyun` | 赵云 | 星火产品组 | 星火产品组创建者 |
| `sunqi` | 孙琪 | 星火产品组 | 团队管理员 |
| `zhouyu` | 周瑜 | 数据科学研究组 | 团队创建者 |
| `sujing` | 苏静 | 蓝鲸市场部 | 团队创建者 |
| `luchen` | 陆晨 | 蓝鲸市场部 | 团队管理员 |
| `hejing` | 何婧 | 极光项目组 | 团队管理员 |
| `zhangfan` | 张帆 | 极光项目组 | 团队创建者 |
| `liuyang` | 刘洋 | 星火产品组 | 普通成员 |

另有 `wangli`、`chenxi`、`linyue`、`qianhao` 等演示账号，密码均为 `123456`（仅用于演示环境，正式使用请修改为强密码）。

### 3. 启动微信小程序端

1. 先启动统一后端（见上）。
2. 用微信开发者工具导入 `miniprogram/` 目录。
3. 在「详情 → 本地设置」勾选 **不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书**。
4. 后端地址配置在 `miniprogram/app.js` 顶部的 `DEFAULT_BASE`（当前 `http://192.168.1.100:3000`（示例占位））：真机调试时确保手机与电脑在同一 Wi-Fi，并将其改为电脑当前的局域网 IP；仅在电脑模拟器调试时可改为 `http://localhost:3000`。

---

## 三、功能概览（V5.5 终版）

- **文档知识库**：云盘式目录树（多级文件夹）、标签分类、Markdown 编辑 / 分栏 / 预览、版本记录、收藏、搜索、回收站。
- **任务协作**：项目与任务、看板 / 列表 / 日历 / 甘特多视图、子任务、优先级、截止时间、领取—提交—审核流转、文档引用。
- **团队社区**：圈子、动态发布（图文）、点赞、评论与回复、话题分类。
- **即时通讯**：群聊 / 私聊、团队大群与项目群自动同步、通讯录、图片 / 文件 / 语音消息、@成员、已读未读、撤回、消息实时推送（SSE / WebSocket，轮询兜底）。
- **多团队多项目与四级权限**：站点超管 → 团队（负责人 > 管理员 > 成员）→ 项目（负责人 > 项目管理员 > 成员）→ 群组（群主 > 群管理员 > 成员）；治理权与日常管理权分离；成员分工 / 岗位；点击成员名片查看工作明细；超管控制台与全站数据导出。
- **通话 / 视频 / 会议 / 共享屏幕**：会话内系统提示消息；群聊发起前选人目录（单选 / 多选 / 全选）；共享屏幕并入视频通话与会议；会议议程、会议信息栏、会中邀请、全员静音、主持人结束会议；主持人退出自动转移主持权、最后一人退出才销毁会议；点击成员画面放大 / 还原、共享期间可开关摄像头。
- **双端同步**：Web 端（原生 SPA）+ 微信小程序（13 页），共用同一后端与同一数据库。
- **P0 工程加固**：SQLite WAL 增量事务、bootstrap 拆分与按需加载、消息游标分页、SSE / WebSocket 实时推送、scrypt 密码与可吊销会话（仅存 token 哈希）、CORS 白名单、上传扩展名 + magic bytes 校验、登录 / 注册 / 上传限流、Nginx 示例、进程守护、定时备份。

---

## 四、测试与验证

7 套自动化测试共 **218 项**，全部在独立隔离实例（独立端口 + 独立数据目录）中运行，不污染正式库：

| 测试脚本 | 覆盖范围 | 项数 |
| --- | --- | --- |
| `test/api.test.js` | 基础 API：认证、文档、任务、评论、通知、聊天、多级权限基础 | 81 |
| `test/auth.test.js` | 三步注册、账号查重、邀请码加入与重置 | 10 |
| `test/multiteam.test.js` | 多团队隔离、跨团队角色独立、项目隔离、多人群聊、并发与性能 | 54 |
| `test/v53.test.js` | 自动大群与项目群、通讯录、工作明细、超管控制台 | 21 |
| `test/v54.test.js` | 团队 / 项目管理员任免、权限边界、自动清理、成员分工 | 19 |
| `test/p0.test.js` | SQLite WAL、分页与按需加载、SSE / WS、安全加固、备份 | 18 |
| `test/rtc.test.js` | 系统消息、选人、加入 / 退出、主持权、议程、会中邀请、全员静音、结束会议 | 15 |

**运行方式（Bash）**：

```bash
# 终端 A：启动隔离实例
cd web-deploy
PORT=3116 COSPACE_DATA_DIR=/tmp/cospace-test node server.js

# 终端 B：依次运行（p0 建议单独使用干净实例，并先执行一次备份）
cd web-deploy
TEST_BASE=http://127.0.0.1:3116 node test/api.test.js
TEST_BASE=http://127.0.0.1:3116 node test/auth.test.js
TEST_BASE=http://127.0.0.1:3116 node test/multiteam.test.js
TEST_BASE=http://127.0.0.1:3116 node test/v53.test.js
TEST_BASE=http://127.0.0.1:3116 node test/v54.test.js
TEST_BASE=http://127.0.0.1:3116 node test/rtc.test.js
# 干净实例 + 备份 + P0 专项（含登录限流 429 用例）
COSPACE_DATA_DIR=/tmp/cospace-p0 node scripts/backup.js --once
TEST_BASE=http://127.0.0.1:3117 COSPACE_DATA_DIR=/tmp/cospace-p0 node test/p0.test.js
```

**PowerShell** 同理，用 `$env:PORT=3116; $env:COSPACE_DATA_DIR="C:\Temp\cospace-test"; node server.js`。

Web 端界面验收使用无头 Chrome（1440×960）分别以超管、团队负责人、团队管理员、普通成员视角检查，JS 异常 0；小程序端用 `node --check` 与 WXML 标签配对校验。各测试脚本内含完整断言与预期输出。

---

## 五、版本演进

| 版本 | 主线 | 关键内容 |
| --- | --- | --- |
| V2.0 | 基础能力 | 真实后端与数据、文档 / 任务 / 社区三模块、搜索、任务多视图与子任务 |
| V3.0 | 体验与结构 | 工作台模块化与悬停预览、多级文件夹、个人主页、设置中心与多主题 |
| V4.0 | 四合一平台 | 文档知识库重构（目录树 + 标签 + Markdown 编辑器）、新增即时通讯、成员管理 |
| V4.1 | 双端同步 | 小程序端全功能同步（会话、聊天、成员、通知等 13 页） |
| V4.2 | 富媒体与实时 | 文件 / 语音消息、WebRTC 语音视频通话、会议与共享屏幕 |
| V5.0 | 权限收敛与多租户 | 超管 + 团队 / 群组管理员；多团队多项目隔离；通话弹窗修复 |
| V5.2 | 注册与邀请码 | 登录注册改版、三步注册、团队 6 位邀请码、批量账号与任务 |
| V5.3 | 自动大群与运营 | 已加入团队可见、超管控制台、团队大群 / 项目群自动同步、通讯录、工作明细 |
| V5.4 | 四级权限与分工 | 团队管理员任免、项目管理员、治理权与日常管理权分离、成员分工、点击名片看工作 |
| **V5.5** | **工程加固与实时协作** | **P0：SQLite WAL / 分页按需加载 / SSE-WS / scrypt 与会话吊销 / CORS / 上传校验 / 限流 / Nginx·守护·备份；通话会议：系统消息、选人目录、共享屏幕并入、主持人转移、议程、会中邀请、全员静音、结束会议、画面缩放、共享时摄像头、选人 UI 修复** |

---

## 六、部署与安全说明

- **生产化部署（可选）**：使用 `deploy/nginx.conf.example` 配置 Nginx（HTTPS 终止、gzip、静态缓存、限流、`/api/events` 与 `/ws` 反代），后端由 `scripts/guardian.js` 守护并仅监听本机 3000 端口；`scripts/backup.js` 每日 02:00 备份 SQLite 至 `data/backups/`（保留 14 份）；环境变量样例见 `deploy/p0.env.example`。
- **账号安全**：密码使用随机盐 + scrypt 哈希，不存明文；会话仅保存 token 哈希，支持列表与吊销；演示密码 `123456` 仅用于本地演示，正式使用请修改强密码并设置 `COSPACE_CORS_ORIGIN`。
- **上传安全**：限制大小与扩展名白名单，并校验文件头（magic bytes）；上传文件保存在 `web-deploy/data/uploads/`。
- **数据**：`web-deploy/data/` 为运行数据目录，不纳入版本库；克隆仓库后首次启动会自动建库，按需执行演示数据脚本。

---

*协作空间 CoSpace V5.5 ｜ 2026-12-19*
