const app = getApp();
const EMOJIS = ['😀','😂','🥰','😎','🤔','👍','👏','🎉','❤️','🙏','💪','✅','📌','🚀','☕','🌈'];

function fmtSize(n){ n=Number(n||0); return n>1048576 ? (n/1048576).toFixed(1)+' MB' : n>1024 ? (n/1024).toFixed(0)+' KB' : n+' B'; }
function fmtDuration(n){ n=Number(n||0); return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'); }

Page({
  data: {
    chatId:'', me:null, chat:null, users:[], rows:[], messages:[],
    text:'', toView:'', showEmoji:false, showPanel:false, recording:false, voiceSec:0,
    emojis:EMOJIS, isOwner:false, isAdmin:false, canDissolve:false, isGroup:false,
    isSystem:false, kindTxt:'', showRtcPanel:false, rtcPicked:[], activeRtc:null,
    inviteCandidates:[], inviteIds:[], title:''
  },

  onLoad(options){
    this.chatId = options.id;
    this.lastTs = 0;
    this.messages = [];            /* 历史消息只存一份在实例上，渲染与追加都以它为准 */
    app.restore((me)=>{
      if(!me){ wx.switchTab({url:'/pages/profile/profile'}); return; }
      this.setData({ me });
      app.api('/api/users','GET',{},(err,d)=>{
        this.setData({ users:(d && d.rows) || [] });
        this.load(true);
      });
      this.startPolling();
    });
  },

  /* P0：wss 可用时走长连接；局域网/真机无 wss 时保持 3s 轮询 */
  onRealtimeEvent(ev){
    const d = ev.data || {};
    if (ev.type === 'rtc-invite' && d.chatId === this.chatId) {
      wx.showModal({ title:'通话 / 会议邀请', content:d.text || '有人邀请你加入', confirmText:'加入', cancelText:'稍后',
        success:(r)=>{ if(r.confirm) this.setData({ activeRtc:{ kind:d.kind || 'meeting', roomId:d.roomId || '', targets:[] } }); } });
      return;
    }
    if (ev.type === 'message' && d.chatId === this.chatId && d.message) {
      if (this.appendMessage(d.message)) {
        this.setData({ messages:this.messages }, ()=>this.scrollToBottom && this.scrollToBottom());
        this.load(false);
      }
    } else if (ev.type === 'message-deleted' && d.chatId === this.chatId) {
      this.messages = (this.messages || []).filter(m => m.msg_id !== d.msgId);
      this.setData({ messages:this.messages });
    }
  },
  startPolling(){ clearInterval(this.timer); this.timer = setInterval(()=>this.load(false), 3000); },
  onShow(){ if(this.data.me) this.startPolling(); },
  onHide(){ clearInterval(this.timer); this.timer = null; },
  onUnload(){ clearInterval(this.timer); this.timer = null; clearInterval(this.voiceTimer); if(this.recorder && this.data.recording && typeof this.recorder.stop === 'function') this.recorder.stop(); },

  /* 把一条新消息并入本地历史（去重 + 按时间排序），供发送/上传/轮询共用 */
  appendMessage(msg){
    if(!msg || !msg.msg_id) return false;
    const list = this.messages || (this.messages = []);
    if(list.some(m => m.msg_id === msg.msg_id)) return false;
    list.push(msg);
    list.sort((a,b)=>(a.ts||0)-(b.ts||0));
    this.lastTs = Math.max(this.lastTs || 0, msg.ts || 0);
    return true;
  },

  load(initial){
    const after = initial ? 0 : (this.lastTs || 0);
    app.api('/api/chats/'+this.chatId+'/messages?after='+after,'GET',{},(err,d)=>{
      if(err){ if(initial) wx.showToast({title:err,icon:'none'}); return; }
      const chat = d.chat || {};
      const me = this.data.me || {};
      const isOwner = !!chat.isOwner || chat.owner_id === me.userId;
      /* V5.3 系统群（团队大群 / 项目群）：成员由后端自动同步，只读 */
      const isSystem = !!chat.kind;
      const kindTxt = chat.kind === 'team' ? '团队大群' : (chat.kind === 'project' ? '项目群' : '');
      this.setData({
        chat, title:chat.title || chat.name || '聊天',
        isGroup:chat.chat_type === 'group',
        isOwner, isSystem, kindTxt,
        /* 群管理权限以后端返回的 chat.isAdmin 为准（超级管理员 / 群主 / 群管理员） */
        isAdmin: !!chat.isAdmin || isOwner,
        canDissolve: isOwner || me.role === 'super'
      });
      if (typeof wx.setNavigationBarTitle === 'function') {
        wx.setNavigationBarTitle({ title: ((chat.title || chat.name || '聊天') + (kindTxt ? ' · ' + kindTxt : '')).slice(0, 20) });
      }
      const fresh = d.rows || [];
      let added = 0;
      if(initial){
        /* 首次加载：直接用服务端返回的完整历史重建，避免旧轮询数据残留 */
        this.messages = [];
        this.lastTs = 0;
        fresh.forEach(m => { if(this.appendMessage(m)) added++; });
        this.renderRows();
        this.scrollBottom();
      } else if(fresh.length){
        fresh.forEach(m => { if(this.appendMessage(m)) added++; });
        if(added){ this.renderRows(); this.scrollBottom(); }
      }
      app.api('/api/chats/'+this.chatId+'/read','POST',{upto:Date.now()},()=>{});
    });
  },

  renderRows(){
    const users = this.data.users, meId = this.data.me && this.data.me.userId;
    const chat = this.data.chat || {};
    const rows = []; let lastDay = '';
    (this.messages || []).forEach(m=>{
      const d = new Date(m.ts || Date.now()), p = x=>String(x).padStart(2,'0');
      const day = d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
      if(day !== lastDay){
        lastDay = day;
        const today = new Date(), yes = new Date(Date.now()-86400000);
        const td = today.getFullYear()+'-'+p(today.getMonth()+1)+'-'+p(today.getDate());
        const yd = yes.getFullYear()+'-'+p(yes.getMonth()+1)+'-'+p(yes.getDate());
        rows.push({ kind:'date', key:'d-'+day, label:day === td ? '今天' : (day === yd ? '昨天' : day) });
      }
      const u = users.find(x => (x.user_id || x.userId) === m.user_id) || {};
      rows.push({
        kind:'msg', key:m.msg_id, ...m,
        attachment:(m.attachments || [])[0] || null,
        fileSize:m.attachments && m.attachments[0] ? fmtSize(m.attachments[0].size) : '',
        voiceDur:fmtDuration(m.duration),
        mine:m.user_id === meId,
        senderName:u.name || '成员',
        letter:app.initial(u.name || '?'),
        color:u.color || '#6b7688',
        time:app.chatTime(m.ts)
      });
    });
    const memberIds = (chat && chat.members) || [];
    const adminIds = (chat && chat.admins) || [];
    const memberList = users.map(u => {
      const uid = u.user_id || u.userId;
      return { ...u, uid, letter:app.initial(u.name), isMember:memberIds.includes(uid),
        isGroupAdmin: adminIds.includes(uid) && uid !== chat.owner_id };
    });
    this.setData({ rows, memberList });
  },

  noop(){},

  scrollBottom(){
    this.setData({ toView:'' }, ()=>setTimeout(()=>this.setData({toView:'bottom'}), 30));
  },

  onInput(e){ this.setData({text:e.detail.value}); },
  send(){
    const content = this.data.text.trim();
    if(!content) return;
    app.api('/api/chats/'+this.chatId+'/messages','POST',{content},(err,d)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      this.setData({text:'', showEmoji:false});
      if(this.appendMessage(d.message)){ this.renderRows(); this.scrollBottom(); }
      app.api('/api/chats/'+this.chatId+'/read','POST',{upto:Date.now()},()=>{});
    });
  },

  chooseImage(){
    if(typeof wx.chooseMedia !== 'function'){ wx.showToast({title:'当前预览环境不支持选图',icon:'none'}); return; }
    wx.chooseMedia({
      count:1, mediaType:['image'], sourceType:['album','camera'],
      success:(res)=>{
        const file = (res.tempFiles || [])[0];
        if(!file) return;
        wx.showLoading({title:'上传中'});
        app.uploadImage(file.tempFilePath,(err,r)=>{
          wx.hideLoading();
          if(err){ wx.showToast({title:err,icon:'none'}); return; }
          app.api('/api/chats/'+this.chatId+'/messages','POST',{content:'[图片]',images:[r.url]},(e,d)=>{
            if(e){ wx.showToast({title:e,icon:'none'}); return; }
            if(this.appendMessage(d.message)){ this.renderRows(); this.scrollBottom(); }
          });
        });
      },
      fail(){}
    });
  },
  previewImage(e){
    const url = e.currentTarget.dataset.url;
    wx.previewImage({ current:url, urls:[url] });
  },

  toggleEmoji(){ this.setData({showEmoji:!this.data.showEmoji, showPanel:false}); },
  pickEmoji(e){ this.setData({ text:this.data.text + e.currentTarget.dataset.e, showEmoji:false }); },
  /* ===== 通话 / 会议：小程序负责邀请、加入、退出与系统消息；音视频在 Web 端参与 ===== */
  showRtc(){ this.setData({ showRtcPanel:!this.data.showRtcPanel, showPanel:false, showEmoji:false, rtcPicked:[] }); },
  pickRtcMember(e){
    const id = e.currentTarget.dataset.id;
    const arr = (this.data.rtcPicked || []).slice();
    const i = arr.indexOf(id);
    if (i >= 0) arr.splice(i,1); else arr.push(id);
    this.setData({ rtcPicked:arr });
  },
  pickRtcAll(){
    const ids = (this.data.users || []).map(u=>u.user_id || u.userId).filter(id=>id !== (this.data.me && this.data.me.userId));
    this.setData({ rtcPicked: this.data.rtcPicked.length === ids.length ? [] : ids });
  },
  rtcAction(e){
    const kind = e.currentTarget.dataset.kind;
    const targets = (this.data.rtcPicked || []).slice();
    if (this.data.isGroup && !targets.length) { wx.showToast({title:'请先选择参与者',icon:'none'}); return; }
    app.api('/api/chats/'+this.chatId+'/rtc-event','POST',{ kind, action:'start', targets },(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      if (kind === 'meeting') app.api('/api/rtc/rooms','POST',{ name:'CoSpace 会议', members:targets, chatId:this.chatId },(e2,d2)=>{
        if(!e2 && d2 && d2.room){ this.setData({ activeRtc:{ kind, roomId:d2.room.room_id, targets }, showRtcPanel:false }); }
      });
      else {
        targets.forEach(id=>app.api('/api/rtc/signal','POST',{ to:id, type:'call-offer', data:{ chatId:this.chatId, video:kind==='video' }, room:'' },()=>{}));
        this.setData({ activeRtc:{ kind, targets }, showRtcPanel:false });
      }
      wx.showModal({ title:'已发起'+({audio:'语音通话',video:'视频通话',meeting:'会议'}[kind]), content:'小程序端负责邀请与状态同步；请在电脑端 Web 应用加入音视频。会话内已生成系统提示。', showCancel:false });
      this.load(false);
    });
  },
  joinRtc(){
    const rtc = this.data.activeRtc;
    if(!rtc || !rtc.roomId) return;
    app.api('/api/rtc/rooms/'+rtc.roomId+'/join','POST',{},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      app.api('/api/chats/'+this.chatId+'/rtc-event','POST',{ kind:rtc.kind, action:'join' },()=>{});
      wx.showToast({title:'已进入会议',icon:'success'});
      this.load(false);
    });
  },
  leaveRtc(){
    const rtc = this.data.activeRtc;
    if(!rtc) return;
    const done = ()=>{
      app.api('/api/chats/'+this.chatId+'/rtc-event','POST',{ kind:rtc.kind, action:'end' },()=>{});
      this.setData({ activeRtc:null });
      wx.showToast({title:'已退出，其他人可继续使用',icon:'success'});
      this.load(false);
    };
    if(rtc.roomId) app.api('/api/rtc/rooms/'+rtc.roomId+'/leave','POST',{},done);
    else done();
  },

  mention(){
    const meId = (this.data.me && (this.data.me.userId || this.data.me.user_id)) || '';
    const others = (this.data.users || []).filter(u => (u.user_id || u.userId) !== meId).slice(0, 6);
    if (!others.length) { wx.showToast({ title:'群里暂无其他成员', icon:'none' }); return; }
    wx.showActionSheet({
      itemList: others.map(u => u.name),
      success: (res) => {
        const u = others[res.tapIndex];
        if (u) this.setData({ text: this.data.text + '@' + u.name + ' ' });
      },
      fail(){}
    });
  },

  chooseFile(){
    if(typeof wx.chooseMessageFile !== 'function'){ wx.showToast({title:'当前预览环境不支持选文件',icon:'none'}); return; }
    wx.chooseMessageFile({ count:1, type:'file', success:(res)=>{
      const f = (res.tempFiles || [])[0]; if(!f) return;
      wx.showLoading({title:'上传中'});
      app.uploadFile(f.path, f.name, 'application/octet-stream', (err,up)=>{
        wx.hideLoading();
        if(err){ wx.showToast({title:err,icon:'none'}); return; }
        const audio = /\.(mp3|wav|m4a|aac|ogg)$/i.test(f.name);
        app.api('/api/chats/'+this.chatId+'/messages','POST',{
          content:audio?'[语音]':'', attachments:[up], msgType:audio?'audio':'file', duration:0
        },(e,d)=>{
          if(e){ wx.showToast({title:e,icon:'none'}); return; }
          if(this.appendMessage(d.message)){ this.renderRows(); this.scrollBottom(); }
        });
      });
    }, fail(){} });
  },

  toggleVoice(){
    if(typeof wx.getRecorderManager !== 'function'){ wx.showToast({title:'当前预览环境不支持录音',icon:'none'}); return; }
    if(!this.recorder){
      this.recorder = wx.getRecorderManager();
      this.recorder.onStop((r)=>{
        this.setData({recording:false, voiceSec:0});
        clearInterval(this.voiceTimer); this.voiceTimer = null;
        if(!r || !r.tempFilePath) return;
        wx.showLoading({title:'发送中'});
        app.uploadFile(r.tempFilePath, '语音消息.mp3', 'audio/mpeg', (err,up)=>{
          wx.hideLoading();
          if(err){ wx.showToast({title:err,icon:'none'}); return; }
          const sec = Math.max(1, Math.round((r.duration || 1000) / 1000));
          app.api('/api/chats/'+this.chatId+'/messages','POST',{ content:'[语音]', attachments:[up], msgType:'audio', duration:sec },(e,d)=>{
            if(e){ wx.showToast({title:e,icon:'none'}); return; }
            if(this.appendMessage(d.message)){ this.renderRows(); this.scrollBottom(); }
          });
        });
      });
      /* 录音失败（无麦克风权限、参数不合法、被系统打断等）时复位状态，避免界面卡在“正在录音” */
      this.recorder.onError((err)=>{
        clearInterval(this.voiceTimer); this.voiceTimer = null;
        this.setData({recording:false, voiceSec:0});
        const msg = String((err && (err.errMsg || err.message)) || '');
        wx.showToast({ title:/auth|permission|deny/i.test(msg) ? '请先在设置中允许使用麦克风' : '录音失败，请重试', icon:'none' });
      });
    }
    if(this.data.recording){
      clearInterval(this.voiceTimer); this.voiceTimer = null;
      this.recorder.stop(); return;
    }
    /* 微信要求：60000 < duration < 1200000，且 64000 < encodeBitRate < 320000，参数必须显式给出 */
    let started = false;
    const opts = { duration:120000, format:'mp3', sampleRate:44100, numberOfChannels:1, encodeBitRate:96000 };
    try {
      if(typeof this.recorder.start === 'function'){ this.recorder.start(opts); started = true; }
    } catch(e){ started = false; }
    if(!started){ wx.showToast({title:'录音启动失败，请检查麦克风权限',icon:'none'}); return; }
    this.setData({recording:true, voiceSec:0});
    /* 界面按 60 秒上限倒计时，到点自动停止并发送 */
    this.voiceTimer = setInterval(()=>{
      const s = (this.data.voiceSec || 0) + 1;
      this.setData({voiceSec:s});
      if(s >= 60){
        clearInterval(this.voiceTimer); this.voiceTimer = null;
        try { this.recorder.stop(); } catch(e){}
      }
    },1000);
  },
  playVoice(e){
    if(typeof wx.createInnerAudioContext !== 'function'){ wx.showToast({title:'当前预览环境不支持播放',icon:'none'}); return; }
    const url = e.currentTarget.dataset.url;
    if(!this.audio) this.audio = wx.createInnerAudioContext();
    this.audio.src = url; this.audio.play();
  },
  openFile(e){
    const url = e.currentTarget.dataset.url;
    wx.showModal({ title:'打开文件', content:'是否在新页面预览该文件？如不支持预览可复制链接后用浏览器打开。', success:(r)=>{
      if(!r.confirm) return;
      wx.setClipboardData({ data:(app.globalData.apiBase || '') + url, success:()=>wx.showToast({title:'链接已复制',icon:'none'}) });
    }});
  },

  /* 长按气泡：弹出操作菜单（复制 / 撤回），不再一按就弹确认框 */
  messageAction(e){
    const id = e.currentTarget.dataset.id;
    const msg = (this.messages || []).find(m => m.msg_id === id);
    if(!msg) return;
    if(msg.msg_type === 'system' || msg.user_id === 'system') return;
    if(typeof wx.vibrateShort === 'function'){ try { wx.vibrateShort({ type:'light' }); } catch(e){} }
    const meId = this.data.me && this.data.me.userId;
    const isMine = msg.user_id === meId;
    const canRecall = isMine || !!this.data.isAdmin;
    const menu = [];
    if(msg.msg_type === 'text' && msg.content) menu.push('复制文本');
    else if(msg.msg_type === 'image') menu.push('复制图片链接');
    else if(msg.msg_type === 'file') menu.push('复制文件链接');
    else if(msg.msg_type === 'audio') menu.push('复制语音链接');
    if(canRecall) menu.push(isMine ? '撤回消息' : '撤回该成员消息');
    if(!menu.length) return;

    const handle = (label)=>{
      if(label.indexOf('复制') === 0){
        let data = msg.content || '';
        if(msg.msg_type === 'image') data = (msg.images && msg.images[0]) || '';
        if(msg.msg_type === 'file' || msg.msg_type === 'audio') data = (msg.attachments && msg.attachments[0] && msg.attachments[0].url) || '';
        if((msg.msg_type === 'image' || msg.msg_type === 'file' || msg.msg_type === 'audio') && data && !/^https?:/i.test(data)) data = (app.globalData.apiBase || '') + data;
        if(!data){ wx.showToast({title:'没有可复制的内容',icon:'none'}); return; }
        wx.setClipboardData({ data, success:()=>wx.showToast({title:'已复制',icon:'none'}) });
        return;
      }
      if(label.indexOf('撤回') === 0) this.confirmRecall(msg, isMine);
    };

    if(menu.length === 1){ handle(menu[0]); return; }
    wx.showActionSheet({
      itemList: menu,
      success:(res)=>{ if(res && typeof res.tapIndex === 'number' && menu[res.tapIndex]) handle(menu[res.tapIndex]); },
      fail:()=>{}
    });
  },

  confirmRecall(msg, isMine){
    wx.showModal({
      title: isMine ? '撤回消息' : '撤回他人消息',
      content: isMine ? '撤回后对方将看不到这条消息，确认撤回？' : '你正在撤回其他成员发出的消息，撤回后所有人将看不到它，确认撤回？',
      confirmText:'撤回', confirmColor:'#e5484d',
      success:(r)=>{
        if(!r.confirm) return;
        app.api('/api/chats/'+this.chatId+'/messages/'+msg.msg_id,'DELETE',{},(err)=>{
          if(err){ wx.showToast({title:err,icon:'none'}); return; }
          this.messages = (this.messages || []).filter(m=>m.msg_id !== msg.msg_id);
          this.renderRows();
          wx.showToast({title:'已撤回',icon:'none'});
        });
      }
    });
  },

  togglePanel(){
    this.setData({showPanel:!this.data.showPanel, showEmoji:false});
    if(!this.data.showPanel && this.data.isGroup && !this.data.isSystem) this.loadCandidates();
  },
  loadCandidates(){
    app.api('/api/users','GET',{},(err,d)=>{
      if(err) return;
      const memberIds = (this.data.chat.members || []);
      const list = (d.rows || []).filter(u=>!memberIds.includes(u.user_id || u.userId))
        .map(u=>({...u, uid:u.user_id || u.userId, letter:app.initial(u.name), checked:false}));
      this.setData({ inviteCandidates:list, inviteIds:[] });
    });
  },
  toggleInvite(e){
    const id = e.currentTarget.dataset.id, ids = this.data.inviteIds.slice();
    const i = ids.indexOf(id);
    if(i >= 0) ids.splice(i,1); else ids.push(id);
    this.setData({
      inviteIds:ids,
      inviteCandidates:this.data.inviteCandidates.map(u=>({...u, checked:ids.includes(u.uid)}))
    });
  },
  addMembers(){
    if(!this.data.inviteIds.length){ wx.showToast({title:'请先选择成员',icon:'none'}); return; }
    app.api('/api/chats/'+this.chatId+'/members','POST',{userIds:this.data.inviteIds},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      wx.showToast({title:'已添加'}); this.setData({showPanel:false}); this.load(true);
    });
  },
  closeChat(){
    if(this.data.isSystem){
      wx.showToast({ title: this.data.chat.kind === 'team' ? '团队大群随团队自动创建，如需离开请退出团队' : '项目群随项目自动创建，成员随项目成员自动同步', icon:'none' });
      return;
    }
    const group = this.data.isGroup, dissolve = this.data.canDissolve;
    wx.showModal({ title:group ? (dissolve?'解散群聊':'退出群聊') : '删除会话',
      content: dissolve ? '解散后该群的所有消息将被删除，且不可恢复，确认解散？' : (group ? '退出后你将不再收到该群消息，确认退出？' : '确认后将从你的会话列表移除。'),
      confirmColor: dissolve ? '#e5484d' : '#3b6ef5',
      success:(r)=>{
      if(!r.confirm) return;
      app.api('/api/chats/'+this.chatId,'DELETE',{},(err)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); return; }
        wx.showToast({title:'已处理'}); setTimeout(()=>wx.navigateBack(),500);
      });
    }});
  }
});
