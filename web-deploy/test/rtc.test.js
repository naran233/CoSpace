/* CoSpace 通话/会议专项测试（零依赖）
   用法：PORT=3150 COSPACE_DATA_DIR=<临时目录> node server.js
        TEST_BASE=http://127.0.0.1:3150 node test/rtc.test.js */
const assert = require('node:assert/strict');
const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log('  ✓ ' + name); } catch (e) { failed++; console.log('  ✗ ' + name + ' → ' + e.message); } }
async function call(p, method, body, token, teamId) {
  const h = { 'Content-Type':'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  if (teamId) h['X-Team-Id'] = teamId;
  const r = await fetch(BASE + p, { method, headers:h, body: body !== undefined ? JSON.stringify(body) : undefined });
  let d; try { d = await r.json(); } catch (_) { d = {}; }
  return { status:r.status, data:d };
}
const CODE = ['a','b','c','d'];
(async () => {
  console.log('\n=== CoSpace 通话 / 会议专项测试 ===\n');
  const tokens = {};
  for (let i = 0; i < 4; i++) {
    const acc = 'rtc' + CODE[i] + Date.now().toString(36).slice(-5);
    const r = await call('/api/auth/register', 'POST', { name:'RTC成员' + i, account:acc, password:'abc12345', teamName:i ? undefined : 'RTC 测试团队', inviteCode:i ? (tokens.invite || undefined) : undefined });
    if (r.status !== 201) { console.log('注册失败', r.status, r.data); process.exit(1); }
    tokens[CODE[i]] = r.data.token;
    if (!i) tokens.invite = r.data.team.invite_code;
  }
  const boot = await call('/api/bootstrap', 'GET', undefined, tokens.a);
  const chatId = boot.data.chats.find(c => c.chat_type === 'group')?.chat_id;
  assert.ok(chatId, '没有群聊');
  const members = boot.data.chats.find(c => c.chat_id === chatId).members;

  console.log('[系统消息]');
  await test('语音通话发起/加入/结束都写入会话系统消息', async () => {
    for (const action of ['start','join','end']) {
      const r = await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'audio', action, targets:[members[1]] }, tokens.a);
      assert.equal(r.status, 201);
      assert.ok(r.data.message.msg_type === 'system');
    }
  });
  await test('视频通话与会议的文案各不相同', async () => {
    const a = await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'video', action:'start', targets:members.slice(1,3) }, tokens.a);
    const b = await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'meeting', action:'start', topic:'版本评审演练', targets:members.slice(1,3) }, tokens.a);
    assert.ok(a.data.message.content.includes('视频通话'));
    assert.ok(b.data.message.content.includes('会议「版本评审演练」'));
    assert.ok(b.data.message.content.includes('邀请'));
  });
  await test('共享屏幕开启/停止生成对应系统消息', async () => {
    const a = await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'video', action:'screen-start' }, tokens.a);
    const b = await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'video', action:'screen-stop' }, tokens.a);
    assert.ok(a.data.message.content.includes('开启了屏幕共享'));
    assert.ok(b.data.message.content.includes('停止了屏幕共享'));
  });
  await test('非会话成员不能写入通话系统消息', async () => {
    const outsider = 'rtc_out_' + Date.now().toString(36);
    const reg = await call('/api/auth/register', 'POST', { name:'外部用户', account:outsider, password:'abc12345' });
    assert.equal(reg.status, 201);
    const r = await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'audio', action:'start' }, reg.data.token);
    assert.ok([403,404].includes(r.status));
  });
  await test('非法类型/动作返回 400', async () => {
    assert.equal((await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'bogus', action:'start' }, tokens.a)).status, 400);
    assert.equal((await call(`/api/chats/${chatId}/rtc-event`, 'POST', { kind:'audio', action:'bogus' }, tokens.a)).status, 400);
  });

  console.log('[会议加入退出]');
  let roomId;
  await test('创建会议并按选定成员邀请（不邀请团队全员）', async () => {
    const r = await call('/api/rtc/rooms', 'POST', { name:'专项会议', members:[members[1]], chatId }, tokens.a);
    assert.equal(r.status, 201); roomId = r.data.room.room_id;
    assert.equal(r.data.room.members.length, 2);
  });
  await test('被邀请成员可随时加入会议', async () => {
    const r = await call(`/api/rtc/rooms/${roomId}/join`, 'POST', {}, tokens.b);
    assert.equal(r.status, 200);
    const rooms = await call('/api/rtc/rooms', 'GET', undefined, tokens.b);
    assert.ok(rooms.data.rows.some(x => x.room_id === roomId));
  });
  await test('主持人退出后会议仍存在且主持权转移', async () => {
    const leave = await call(`/api/rtc/rooms/${roomId}/leave`, 'POST', {}, tokens.a);
    assert.equal(leave.status, 200);
    const rooms = await call('/api/rtc/rooms', 'GET', undefined, tokens.b);
    const room = rooms.data.rows.find(x => x.room_id === roomId);
    assert.ok(room, '会议被销毁了');
    assert.ok(room.owner_id !== members[0], '主持权未转移');
  });
  await test('其余成员可继续使用会议并再邀请他人', async () => {
    const join = await call(`/api/rtc/rooms/${roomId}/join`, 'POST', {}, tokens.c);
    assert.equal(join.status, 200);
    const rooms = await call('/api/rtc/rooms', 'GET', undefined, tokens.c);
    const room = rooms.data.rows.find(x => x.room_id === roomId);
    assert.ok(room.members.length >= 2);
  });
  await test('最后一人退出才销毁会议', async () => {
    for (const k of ['b','c','d']) await call(`/api/rtc/rooms/${roomId}/leave`, 'POST', {}, tokens[k]);
    const rooms = await call('/api/rtc/rooms', 'GET', undefined, tokens.b);
    assert.ok(!rooms.data.rows.some(x => x.room_id === roomId));
  });
  await test('其他团队账号不能加入会议', async () => {
    const reg = await call('/api/auth/register', 'POST', { name:'其他团队', account:'rtc_other_' + Date.now().toString(36), password:'abc12345', teamName:'其他团队' });
    const r2 = await call('/api/rtc/rooms', 'POST', { name:'私会', members:[] }, tokens.a);
    const r = await call(`/api/rtc/rooms/${r2.data.room.room_id}/join`, 'POST', {}, reg.data.token);
    assert.equal(r.status, 403);
  });

  console.log('[会议专属能力]');
  let roomId2;
  const chatMsgs = async () => {
    const r = await call(`/api/chats/${chatId}/messages`, 'GET', undefined, tokens.a);
    return r.data.rows || [];
  };
  await test('创建会议保存议程与会话关联', async () => {
    const r = await call('/api/rtc/rooms', 'POST', { name:'迭代评审会', agenda:'1. 评审需求 2. 确认分工', members:[members[1]], chatId }, tokens.a);
    assert.equal(r.status, 201); roomId2 = r.data.room.room_id;
    assert.equal(r.data.room.agenda, '1. 评审需求 2. 确认分工');
    assert.equal(r.data.room.chat_id, chatId);
    assert.equal(r.data.room.owner_id, members[0]);
  });
  await test('会中邀请更多成员：生成邀请信令、系统提示并可在随后加入', async () => {
    const r = await call(`/api/rtc/rooms/${roomId2}/invite`, 'POST', { members:[members[2]] }, tokens.a);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.invited, [members[2]]);
    assert.ok((r.data.room.members || []).includes(members[2]));
    const sig = await call('/api/rtc/signal?after=0', 'GET', undefined, tokens.c);
    assert.ok((sig.data.rows || []).some(x => x.type === 'room-invite' && x.to === members[2] && x.data.roomId === roomId2 && x.data.invitedBy === members[0]));
    const msgs = await chatMsgs();
    assert.ok(msgs.some(m => m.msg_type === 'system' && m.content.includes('邀请了') && m.content.includes('加入会议「迭代评审会」')));
    const dup = await call(`/api/rtc/rooms/${roomId2}/invite`, 'POST', { members:[members[2]] }, tokens.a);
    assert.equal(dup.status, 400);
    const join = await call(`/api/rtc/rooms/${roomId2}/join`, 'POST', {}, tokens.c);
    assert.equal(join.status, 200);
  });
  await test('全员静音仅主持人可用，并广播 room-mute-all 与系统提示', async () => {
    const forbid = await call(`/api/rtc/rooms/${roomId2}/mute-all`, 'POST', {}, tokens.b);
    assert.equal(forbid.status, 403);
    const ok = await call(`/api/rtc/rooms/${roomId2}/mute-all`, 'POST', {}, tokens.a);
    assert.equal(ok.status, 200);
    const sig = await call('/api/rtc/signal?after=0', 'GET', undefined, tokens.b);
    assert.ok((sig.data.rows || []).some(x => x.type === 'room-mute-all' && x.room === roomId2 && x.from === members[0]));
    const msgs = await chatMsgs();
    assert.ok(msgs.some(m => m.msg_type === 'system' && m.content.includes('开启了全员静音')));
  });
  await test('结束会议仅主持人可用：房间销毁、成员收到 room-end、系统提示写入', async () => {
    const forbid = await call(`/api/rtc/rooms/${roomId2}/end`, 'POST', {}, tokens.b);
    assert.equal(forbid.status, 403);
    const ok = await call(`/api/rtc/rooms/${roomId2}/end`, 'POST', {}, tokens.a);
    assert.equal(ok.status, 200);
    const rooms = await call('/api/rtc/rooms', 'GET', undefined, tokens.a);
    assert.ok(!(rooms.data.rows || []).some(x => x.room_id === roomId2));
    const sig = await call('/api/rtc/signal?after=0', 'GET', undefined, tokens.c);
    assert.ok((sig.data.rows || []).some(x => x.type === 'room-end' && x.to === members[2] && x.room === roomId2));
    const join = await call(`/api/rtc/rooms/${roomId2}/join`, 'POST', {}, tokens.d);
    assert.equal(join.status, 404);
    const msgs = await chatMsgs();
    assert.ok(msgs.some(m => m.msg_type === 'system' && m.content.includes('结束了会议「迭代评审会」')));
  });

  console.log(`\n=== 结果：通过 ${passed} / ${passed+failed}，失败 ${failed} ===\n`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(1); });
