/* CoSpace API 单元测试（零依赖，Node 内置 assert + fetch）
   用法：先启动后端（node server.js），再执行 node test/api.test.js
   作为系统"实现与验收"阶段的测试证据。 */
const assert = require('node:assert/strict');

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
let tokenA = '', tokenB = '', tokenAUserId = 'u1';
let passed = 0, failed = 0;

async function req(path, method = 'GET', body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token || tokenA) headers['Authorization'] = 'Bearer ' + (token || tokenA);
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
async function reqTeam(path, method = 'GET', body, token, teamId) {
  const headers = { 'Content-Type': 'application/json' };
  if (token || tokenA) headers['Authorization'] = 'Bearer ' + (token || tokenA);
  if (teamId) headers['X-Team-Id'] = teamId;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data; try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '  → ' + e.message); }
}

(async () => {
  console.log('\n=== CoSpace API 测试 ===\n');

  console.log('[认证]');
  await test('错误密码登录失败', async () => {
    const r = await req('/api/auth/login', 'POST', { account: 'memberA', password: 'wrong' }, '');
    assert.equal(r.status, 401);
  });
  await test('超级管理员 A 登录成功（全站唯一）', async () => {
    const r = await req('/api/auth/login', 'POST', { account: 'memberA', password: '123456' }, '');
    assert.equal(r.status, 200); assert.ok(r.data.token); tokenA = r.data.token;
    assert.equal(r.data.user.role, 'super');
    tokenAUserId = r.data.user.userId || r.data.user.user_id;
  });
  await test('普通用户 B 登录成功', async () => {
    const r = await req('/api/auth/login', 'POST', { account: 'memberB', password: '123456' }, '');
    assert.equal(r.status, 200); tokenB = r.data.token;
    assert.equal(r.data.user.role, 'user');
  });
  await test('当前用户信息（含双字段 id）', async () => {
    const r = await req('/api/auth/me');
    assert.equal(r.status, 200); assert.ok(r.data.user.user_id && r.data.user.userId);
  });

  console.log('[数据聚合与统计]');
  await test('bootstrap 返回全部实体', async () => {
    const r = await req('/api/bootstrap');
    ['users','projects','tasks','documents','circles','posts','notifications','logs'].forEach(k => assert.ok(Array.isArray(r.data[k]), k));
  });
  await test('统计接口字段完整', async () => {
    const r = await req('/api/stats');
    assert.equal(typeof r.data.completionRate, 'number');
    assert.equal(r.data.trend.length, 7);
  });

  console.log('[文档与增强功能]');
  let docId = '';
  await test('创建文档', async () => {
    const r = await req('/api/documents', 'POST', { title: '测试文档', content: '这是一段用于搜索测试的正文内容', tags: ['测试'] });
    assert.equal(r.status, 201); docId = r.data.docId;
  });
  await test('更新文档版本递增', async () => {
    const r = await req('/api/documents/' + docId, 'PUT', { title: '测试文档2', content: '更新后的正文', tags: ['测试','更新'] });
    assert.equal(r.status, 200); assert.ok(r.data.version >= 2);
  });
  await test('正文搜索命中', async () => {
    const r = await req('/api/search?q=' + encodeURIComponent('更新后的正文'));
    assert.ok(r.data.docs.some(d => d.doc_id === docId));
  });
  await test('收藏切换', async () => {
    const r = await req('/api/documents/' + docId + '/favorite', 'POST');
    assert.equal(r.status, 200); assert.equal(typeof r.data.favorite, 'boolean');
  });
  await test('生成分享链接', async () => {
    const r = await req('/api/documents/' + docId + '/share');
    assert.ok(r.data.token);
  });
  await test('AI 摘要生成', async () => {
    const r = await req('/api/documents/' + docId + '/summary');
    assert.ok(r.data.summary && r.data.tags.length > 0);
  });
  await test('软删除进入回收站', async () => {
    const r = await req('/api/documents/' + docId, 'DELETE');
    assert.equal(r.status, 200);
    const all = await req('/api/all-documents');
    assert.ok(all.data.rows.find(d => d.doc_id === docId && d.deleted === true));
  });
  await test('回收站恢复', async () => {
    const r = await req('/api/documents/' + docId + '/restore', 'POST');
    assert.equal(r.status, 200);
  });

  console.log('[文件夹分级]');
  let folderId = '', subFolderId = '';
  await test('创建文件夹', async () => {
    const r = await req('/api/folders', 'POST', { name: '测试文件夹', kbId: 'kb1', parentId: '' });
    assert.equal(r.status, 201); folderId = r.data.folderId;
  });
  await test('创建子文件夹（多级）', async () => {
    const r = await req('/api/folders', 'POST', { name: '测试子文件夹', kbId: 'kb1', parentId: folderId });
    assert.equal(r.status, 201); subFolderId = r.data.folderId;
    const b = await req('/api/bootstrap');
    const f = b.data.folders.find(x => x.folder_id === subFolderId);
    assert.equal(f.parent_id, folderId);
  });
  await test('重命名文件夹', async () => {
    const r = await req('/api/folders/' + subFolderId, 'PUT', { name: '测试子文件夹-改' });
    assert.equal(r.status, 200);
  });
  await test('文档移入文件夹', async () => {
    const r = await req('/api/documents/' + docId, 'PUT', { folderId: subFolderId });
    assert.equal(r.status, 200);
    const b = await req('/api/bootstrap');
    assert.equal(b.data.documents.find(d => d.doc_id === docId).folder_id, subFolderId);
  });
  await test('禁止移动到自身子级（防环）', async () => {
    const r = await req('/api/folders/' + folderId, 'PUT', { parentId: subFolderId });
    assert.equal(r.status, 400);
  });
  await test('删除父文件夹后子文件夹上移', async () => {
    const r = await req('/api/folders/' + folderId, 'DELETE');
    assert.equal(r.status, 200);
    const b = await req('/api/bootstrap');
    const f = b.data.folders.find(x => x.folder_id === subFolderId);
    assert.ok(f && f.parent_id === '');
    assert.equal(b.data.documents.find(d => d.doc_id === docId).folder_id, subFolderId);
  });
  await test('删除文件夹后文档回到根目录', async () => {
    await req('/api/folders/' + subFolderId, 'DELETE');
    const b = await req('/api/bootstrap');
    assert.equal(b.data.documents.find(d => d.doc_id === docId).folder_id, '');
  });

  console.log('[个人主页与偏好]');
  await test('个人主页返回统计与内容', async () => {
    const r = await req('/api/profile');
    assert.equal(r.status, 200);
    ['docs','doneTasks','posts','likesReceived','comments','circles'].forEach(k => assert.equal(typeof r.data.stats[k], 'number', k));
    assert.ok(r.data.user.name && Array.isArray(r.data.myDocs) && Array.isArray(r.data.myTasks) && Array.isArray(r.data.myPosts));
  });
  await test('更新个人资料', async () => {
    const p = await req('/api/profile');
    const r = await req('/api/profile', 'PUT', { name: p.data.user.name, bio: p.data.user.bio, color: p.data.user.color });
    assert.equal(r.status, 200); assert.equal(r.data.user.name, p.data.user.name);
  });
  await test('保存偏好设置', async () => {
    const r = await req('/api/preferences', 'PUT', { prefs: { theme: 'dark', fontSize: 'large' } });
    assert.equal(r.status, 200); assert.equal(r.data.preferences.theme, 'dark');
  });

  console.log('[任务与权限]');
  let taskId = '';
  await test('超级管理员创建任务（指定项目）', async () => {
    const r = await req('/api/tasks', 'POST', { title: '测试任务', priority: '中', deadline: '2026-12-30', projectId: 'p1' });
    assert.equal(r.status, 201); taskId = r.data.taskId;
  });
  await test('普通用户不能创建任务（权限 403）', async () => {
    const r = await req('/api/tasks', 'POST', { title: '越权任务', projectId: 'p1' }, tokenB);
    assert.equal(r.status, 403);
  });
  await test('添加子任务', async () => {
    const r = await req('/api/tasks/' + taskId + '/subtasks', 'POST', { title: '子任务1' });
    assert.equal(r.status, 201);
  });
  await test('领取任务', async () => {
    const r = await req('/api/tasks/' + taskId + '/claim', 'POST', {}, tokenB);
    assert.equal(r.status, 200);
  });
  await test('提交任务', async () => {
    const r = await req('/api/tasks/' + taskId + '/submit', 'POST', {}, tokenB);
    assert.equal(r.status, 200);
  });
  await test('组长审核任务', async () => {
    const r = await req('/api/tasks/' + taskId + '/review', 'POST', { comment: '测试通过' });
    assert.equal(r.status, 200);
  });

  console.log('[社区]');
  await test('发布动态（含 @ 与话题）', async () => {
    const r = await req('/api/posts', 'POST', { content: '测试动态 @成员B', topic: '技术', mentions: ['u2'] });
    assert.equal(r.status, 201);
  });
  await test('点赞切换', async () => {
    const r = await req('/api/posts/ps1/like', 'POST');
    assert.equal(r.status, 200);
  });
  let commentId = '';
  await test('发表评论', async () => {
    const r = await req('/api/posts/ps1/comments', 'POST', { content: '测试评论' });
    assert.equal(r.status, 201); commentId = r.data.commentId;
  });
  await test('回复评论（二级）', async () => {
    const r = await req('/api/posts/ps1/comments', 'POST', { content: '测试回复', parentId: commentId });
    assert.equal(r.status, 201);
    const b = await req('/api/bootstrap');
    assert.ok(b.data.comments.some(c => c.content === '测试回复' && c.parent_id === commentId));
  });
  await test('删除评论并级联删除回复', async () => {
    const r = await req('/api/comments/' + commentId, 'DELETE');
    assert.equal(r.status, 200);
    const b = await req('/api/bootstrap');
    assert.ok(!b.data.comments.some(c => c.content === '测试评论' || c.content === '测试回复'));
  });

  console.log('[成员管理]');
  let invitedId = '';
  const invitedAccount = 'test' + String(Date.now()).slice(-6);
  await test('成员列表含统计字段', async () => {
    const r = await req('/api/members');
    assert.equal(r.status, 200);
    assert.ok(r.data.rows.length >= 2);
    const u = r.data.rows[0];
    ['taskCount','doneTaskCount','docCount','postCount','projects','online'].forEach(k => assert.ok(k in u, k));
  });
  await test('超级管理员创建账号（新账号默认普通用户）', async () => {
    const r = await req('/api/members', 'POST', { name: '测试成员', account: invitedAccount, password: '123456', title: '测试岗位' });
    assert.equal(r.status, 201); invitedId = r.data.user.user_id;
    assert.equal(r.data.user.status, '在职');
    assert.equal(r.data.user.role, 'user');
  });
  await test('账号重复被拒绝（409）', async () => {
    const r = await req('/api/members', 'POST', { name: '重复账号', account: invitedAccount, password: '123456' });
    assert.equal(r.status, 409);
  });
  await test('普通用户无权创建账号（403）', async () => {
    const r = await req('/api/members', 'POST', { name: '越权', account: 'x' + Date.now(), password: '123456' }, tokenB);
    assert.equal(r.status, 403);
  });
  await test('修改成员岗位', async () => {
    const r = await req('/api/members/' + invitedId, 'PUT', { title: '前端开发' });
    assert.equal(r.status, 200); assert.equal(r.data.user.title, '前端开发');
  });
  await test('系统只保留一个超级管理员，不能提升角色（400）', async () => {
    const r = await req('/api/members/u2', 'PUT', { role: 'super' });
    assert.equal(r.status, 400);
  });
  await test('不能变更超级管理员角色（400）', async () => {
    const r = await req('/api/members/u1', 'PUT', { role: 'member' });
    assert.equal(r.status, 400);
  });
  await test('重置密码返回新密码且旧密码失效', async () => {
    const r = await req('/api/members/' + invitedId + '/reset-password', 'POST');
    assert.equal(r.status, 200); assert.ok(r.data.password.length >= 6);
    const old = await req('/api/auth/login', 'POST', { account: invitedAccount, password: '123456' }, '');
    assert.equal(old.status, 401);
    const ok = await req('/api/auth/login', 'POST', { account: invitedAccount, password: r.data.password }, '');
    assert.equal(ok.status, 200);
  });
  await test('团队管理员把成员加入团队后才能分配项目', async () => {
    const add = await req('/api/teams/t1/members', 'POST', { userIds: [invitedId] });
    assert.equal(add.status, 200);
    const r = await req('/api/projects/p1/members', 'PUT', { userIds: ['u1', 'u2', invitedId] });
    assert.equal(r.status, 200); assert.equal(r.data.members.length, 3);
    await req('/api/projects/p1/members', 'PUT', { userIds: ['u1', 'u2'] });
  });
  await test('移出成员（删除账号）并从名单消失', async () => {
    const r = await req('/api/members/' + invitedId, 'DELETE');
    assert.equal(r.status, 200);
    const m = await req('/api/members');
    assert.ok(!m.data.rows.some(u => u.user_id === invitedId));
  });

  console.log('[即时通讯]');
  let chatId = '', msgId = '';
  await test('创建群聊', async () => {
    const r = await req('/api/chats', 'POST', { chatType: 'group', name: '测试群聊', memberIds: ['u2'] });
    assert.equal(r.status, 201); chatId = r.data.chatId;
  });
  await test('群聊至少 2 人校验（400）', async () => {
    const r = await req('/api/chats', 'POST', { chatType: 'group', name: '空群', memberIds: [] });
    assert.equal(r.status, 400);
  });
  await test('发送消息并写入会话', async () => {
    const r = await req('/api/chats/' + chatId + '/messages', 'POST', { content: '测试群消息' });
    assert.equal(r.status, 201); msgId = r.data.message.msg_id;
    const list = await req('/api/chats/' + chatId + '/messages');
    assert.ok(list.data.rows.some(m => m.content === '测试群消息'));
  });
  await test('空消息被拒绝（400）', async () => {
    const r = await req('/api/chats/' + chatId + '/messages', 'POST', { content: '   ' });
    assert.equal(r.status, 400);
  });
  await test('对方存在未读数', async () => {
    const r = await req('/api/chats', 'GET', undefined, tokenB);
    const c = r.data.rows.find(x => x.chat_id === chatId);
    assert.ok(c && c.unread >= 1, '成员B 应有未读消息');
  });
  await test('标记已读后未读归零', async () => {
    await req('/api/chats/' + chatId + '/read', 'POST', {}, tokenB);
    const r = await req('/api/chats', 'GET', undefined, tokenB);
    assert.equal(r.data.rows.find(x => x.chat_id === chatId).unread, 0);
  });
  await test('增量拉取（after 游标）返回空', async () => {
    const all = await req('/api/chats/' + chatId + '/messages');
    const last = Math.max(...all.data.rows.map(m => m.ts || 0));
    const r = await req('/api/chats/' + chatId + '/messages?after=' + last);
    assert.equal(r.data.rows.length, 0);
  });
  await test('私聊复用已有会话', async () => {
    const a = await req('/api/chats', 'POST', { chatType: 'direct', memberIds: ['u2'] });
    const b = await req('/api/chats', 'POST', { chatType: 'direct', memberIds: ['u2'] });
    assert.equal(a.status, 201);
    assert.equal(b.status, 200); assert.equal(b.data.existed, true);
    assert.equal(a.data.chatId, b.data.chatId);
    await req('/api/chats/' + a.data.chatId, 'DELETE');
  });
  await test('不能撤回他人消息（403）', async () => {
    const r = await req('/api/chats/' + chatId + '/messages/' + msgId, 'DELETE', undefined, tokenB);
    assert.equal(r.status, 403);
  });
  await test('撤回自己的消息', async () => {
    const r = await req('/api/chats/' + chatId + '/messages/' + msgId, 'DELETE');
    assert.equal(r.status, 200);
    const list = await req('/api/chats/' + chatId + '/messages');
    assert.ok(!list.data.rows.some(m => m.msg_id === msgId));
  });
  await test('解散测试群聊', async () => {
    const r = await req('/api/chats/' + chatId, 'DELETE');
    assert.equal(r.status, 200);
    const list = await req('/api/chats');
    assert.ok(!list.data.rows.some(c => c.chat_id === chatId));
  });

  console.log('[通知]');
  await test('通知带时间戳字段', async () => {
    const r = await req('/api/bootstrap');
    assert.ok(r.data.notifications.length > 0);
    r.data.notifications.forEach(n => assert.equal(typeof n.ts, 'number'));
  });
  await test('单条标记已读', async () => {
    const b = await req('/api/bootstrap');
    const n = b.data.notifications[0];
    const r = await req('/api/notifications/' + n.notify_id + '/read', 'POST');
    assert.equal(r.status, 200);
    const b2 = await req('/api/bootstrap');
    assert.equal(b2.data.notifications.find(x => x.notify_id === n.notify_id).is_read, 1);
  });
  await test('按时间点批量已读', async () => {
    const r = await req('/api/notifications/read-all', 'POST', { upto: Date.now() });
    assert.equal(r.status, 200);
  });

  console.log('[V4.2 文件附件与实时通信]');
  let attachUrl = '', attachChatId = '';
  await test('通用文件上传（任意类型）', async () => {
    const r = await req('/api/upload/file', 'POST', { name:'smoke.txt', mime:'text/plain', data:'data:text/plain;base64,aGVsbG8gY29zcGFjZQ==' });
    assert.equal(r.status, 200);
    assert.ok(r.data.url && r.data.url.startsWith('/api/file/'));
    assert.equal(r.data.name, 'smoke.txt');
    attachUrl = r.data.url;
  });
  await test('上传文件可下载且类型正确', async () => {
    const res = await fetch(BASE + attachUrl);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/plain/);
    assert.equal(await res.text(), 'hello cospace');
  });
  await test('在线用户列表包含当前登录者', async () => {
    const r = await req('/api/rtc/online');
    assert.equal(r.status, 200);
    assert.ok(r.data.rows.some(u => u.userId === tokenAUserId));
  });
  await test('发送文件附件消息（字段完整）', async () => {
    const b = await req('/api/bootstrap');
    const other = b.data.users.find(u => (u.userId || u.user_id) !== tokenAUserId);
    const c = await req('/api/chats', 'POST', { chatType:'direct', memberIds:[other.userId || other.user_id] });
    assert.ok(c.status === 200 || c.status === 201);
    attachChatId = c.data.chatId;
    const m = await req('/api/chats/' + attachChatId + '/messages', 'POST', {
      content:'', msgType:'file', attachments:[{ url:attachUrl, name:'smoke.txt', size:13, mime:'text/plain' }]
    });
    assert.equal(m.status, 201);
    assert.equal(m.data.message.msg_type, 'file');
    assert.equal(m.data.message.attachments[0].name, 'smoke.txt');
  });
  await test('发送语音消息（时长与音频类型）', async () => {
    const m = await req('/api/chats/' + attachChatId + '/messages', 'POST', {
      content:'[语音]', msgType:'audio', duration:5,
      attachments:[{ url:attachUrl, name:'voice.webm', size:13, mime:'audio/webm' }]
    });
    assert.equal(m.status, 201);
    assert.equal(m.data.message.msg_type, 'audio');
    assert.equal(m.data.message.duration, 5);
  });
  await test('会话摘要显示附件预览', async () => {
    const r = await req('/api/chats');
    const c = r.data.rows.find(x => x.chat_id === attachChatId);
    assert.equal(c.last.msg_type, 'audio');
    assert.ok(c.last.attachments.length > 0);
  });
  await test('实时信令可投递给指定用户', async () => {
    const b = await req('/api/bootstrap');
    const other = b.data.users.find(u => (u.userId || u.user_id) !== tokenAUserId);
    const oid = other.userId || other.user_id;
    const r = await req('/api/rtc/signal', 'POST', { to:oid, type:'call-offer', data:{ sdp:'fake' } });
    assert.equal(r.status, 200);
    const list = await req('/api/rtc/signal', 'GET', undefined, tokenB);
    assert.ok(list.data.rows.some(x => x.type === 'call-offer' && x.to === oid));
  });
  await test('会议创建、加入与退出', async () => {
    const c = await req('/api/rtc/rooms', 'POST', { name:'冒烟会议' });
    assert.equal(c.status, 201);
    const id = c.data.room.room_id;
    const j = await req('/api/rtc/rooms/' + id + '/join', 'POST');
    assert.equal(j.status, 200);
    const g = await req('/api/rtc/rooms/' + id);
    assert.equal(g.data.room.room_id, id);
    const l = await req('/api/rtc/rooms/' + id + '/leave', 'POST');
    assert.equal(l.status, 200);
  });
  await test('清理冒烟会话', async () => {
    const r = await req('/api/chats/' + attachChatId, 'DELETE');
    assert.equal(r.status, 200);
  });

  console.log('[V5 多团队、权限与隔离]');
  let teamBId = '', teamBProject = '', teamBChat = '';
  await test('普通用户可创建团队并成为创建者（管理员）', async () => {
    const r = await req('/api/teams', 'POST', { name: '成员B 的团队', desc: '隔离测试' }, tokenB);
    assert.equal(r.status, 201); teamBId = r.data.teamId;
    assert.equal(r.data.team.myRole, 'owner'); assert.equal(r.data.team.canManage, true);
  });
  await test('普通用户在自己的团队中可创建项目', async () => {
    const r = await reqTeam('/api/projects', 'POST', { name: 'B 的项目' }, tokenB, teamBId);
    assert.equal(r.status, 201); teamBProject = r.data.projectId;
  });
  await test('普通用户不是团队管理员时不能创建项目（403）', async () => {
    const r = await reqTeam('/api/projects', 'POST', { name: '越权项目' }, tokenB, 't1');
    assert.equal(r.status, 403);
  });
  await test('不同团队的数据完全隔离（bootstrap 只返回当前团队数据）', async () => {
    const a = await reqTeam('/api/bootstrap', 'GET', undefined, tokenB, teamBId);
    assert.equal(a.data.currentTeamId, teamBId);
    assert.equal(a.data.projects.length, 1);
    assert.ok(!a.data.projects.some(p => p.project_id === 'p1'));
    assert.ok(!a.data.documents.some(d => d.doc_id === 'd1'));
    const t1 = await reqTeam('/api/bootstrap', 'GET', undefined, tokenB, 't1');
    assert.ok(t1.data.projects.some(p => p.project_id === 'p1'));
    assert.ok(!t1.data.projects.some(p => p.project_id === teamBProject));
    assert.ok(!t1.data.tasks.some(t => t.project_id === teamBProject));
  });
  await test('向其他团队的项目创建任务被拒绝（403）', async () => {
    const r = await reqTeam('/api/tasks', 'POST', { title: '跨团队任务', projectId: teamBProject }, tokenB, 't1');
    assert.equal(r.status, 403);
  });
  await test('团队创建者可添加成员并任命团队管理员', async () => {
    const add = await reqTeam('/api/teams/' + teamBId + '/members', 'POST', { userIds: ['u1'] }, tokenB, teamBId);
    assert.equal(add.status, 200);
    const adm = await reqTeam('/api/teams/' + teamBId + '/admins', 'POST', { userId: 'u1', action: 'add' }, tokenB, teamBId);
    assert.equal(adm.status, 200);
    const pr = await reqTeam('/api/projects', 'POST', { name: '管理员共建项目' }, tokenA, teamBId);
    assert.equal(pr.status, 201);
  });
  await test('团队管理员可添加成员，普通成员不可', async () => {
    const acc = 'tmpc' + String(Date.now()).slice(-5);
    const mk = await req('/api/members', 'POST', { name: '临时成员C', account: acc, password: '123456' });
    assert.equal(mk.status, 201); let cId = mk.data.user.user_id;
    const r = await reqTeam('/api/teams/' + teamBId + '/members', 'POST', { userIds: [cId] }, tokenA, teamBId);
    assert.equal(r.status, 200);
    const deny = await reqTeam('/api/projects/p1/members', 'PUT', { userIds: ['u1'] }, tokenB, 't1');
    assert.equal(deny.status, 403);
    await req('/api/members/' + cId, 'DELETE');
  });
  await test('群聊管理：非管理员不能加人，群主可设群管理员', async () => {
    const acc = 'tmpg' + String(Date.now()).slice(-5);
    const mk = await req('/api/members', 'POST', { name: '群成员C', account: acc, password: '123456' });
    assert.equal(mk.status, 201); const cId = mk.data.user.user_id;
    await reqTeam('/api/teams/' + teamBId + '/members', 'POST', { userIds: [cId] }, tokenB, teamBId);
    const lg = await req('/api/auth/login', 'POST', { account: acc, password: '123456' }, '');
    const tokenC = lg.data.token;
    const c = await reqTeam('/api/chats', 'POST', { chatType: 'group', name: 'B 团队群', memberIds: [cId] }, tokenB, teamBId);
    assert.equal(c.status, 201); teamBChat = c.data.chatId;
    /* C 只是普通群成员，不能加人 */
    const deny = await reqTeam('/api/chats/' + teamBChat + '/members', 'POST', { userIds: [cId] }, tokenC, teamBId);
    assert.equal(deny.status, 403);
    /* 群主 B 任命 C 为群管理员 */
    const setAdm = await reqTeam('/api/chats/' + teamBChat + '/admins', 'POST', { userId: cId, action: 'add' }, tokenB, teamBId);
    assert.equal(setAdm.status, 200);
    /* 非群主不能设置管理员 */
    const denyAdm = await reqTeam('/api/chats/' + teamBChat + '/admins', 'POST', { userId: cId, action: 'remove' }, tokenC, teamBId);
    assert.equal(denyAdm.status, 403);
    /* 群管理员可以改群名、移出/添加成员 */
    const rename = await reqTeam('/api/chats/' + teamBChat, 'PUT', { name: 'B 团队群-改' }, tokenC, teamBId);
    assert.equal(rename.status, 200);
    const okAdd = await reqTeam('/api/chats/' + teamBChat + '/members', 'POST', { userIds: [cId] }, tokenC, teamBId);
    assert.equal(okAdd.status, 200);
    /* 群管理员退出只是退群，不解散；群主才可解散 */
    const leave = await reqTeam('/api/chats/' + teamBChat, 'DELETE', undefined, tokenC, teamBId);
    assert.equal(leave.status, 200);
    const still = await reqTeam('/api/chats', 'GET', undefined, tokenB, teamBId);
    assert.ok(still.data.rows.some(x => x.chat_id === teamBChat), '群管理员退出不应解散群聊');
    const dissolve = await reqTeam('/api/chats/' + teamBChat, 'DELETE', undefined, tokenB, teamBId);
    assert.equal(dissolve.status, 200);
    await req('/api/members/' + cId, 'DELETE');
  });
  await test('群主解散群聊后会话消失', async () => {
    const list = await reqTeam('/api/chats', 'GET', undefined, tokenB, teamBId);
    assert.ok(!list.data.rows.some(c => c.chat_id === teamBChat));
  });
  await test('团队创建者删除团队后数据随团队清理', async () => {
    const r = await reqTeam('/api/teams/' + teamBId, 'DELETE', undefined, tokenB, teamBId);
    assert.equal(r.status, 200);
    const t = await req('/api/teams', 'GET', undefined, tokenB);
    assert.ok(!t.data.rows.some(x => x.team_id === teamBId));
    const b = await reqTeam('/api/bootstrap', 'GET', undefined, tokenB, teamBId);
    assert.ok(!b.data.projects.some(p => p.project_id === teamBProject));
  });
  await test('普通用户不能查看全站导出与日志（403）', async () => {
    const e = await req('/api/export', 'GET', undefined, tokenB); assert.equal(e.status, 403);
    const l = await req('/api/logs', 'GET', undefined, tokenB); assert.equal(l.status, 403);
  });

  console.log('[系统]');
  await test('操作日志可读', async () => {
    const r = await req('/api/logs');
    assert.ok(Array.isArray(r.data.rows) && r.data.rows.length > 0);
  });
  await test('数据导出（JSON）', async () => {
    const res = await fetch(BASE + '/api/export', { headers: { 'Authorization': 'Bearer ' + tokenA } });
    assert.equal(res.status, 200);
    const text = await res.text(); assert.ok(text.includes('"users"'));
  });

  console.log('\n=== 测试结果 ===');
  console.log(`通过 ${passed} / ${passed + failed}`);
  if (failed > 0) { console.log(`失败 ${failed}`); process.exit(1); }
  else console.log('全部通过 ✓');
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
