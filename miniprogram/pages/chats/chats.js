const app = getApp();
const ROLE_TXT = { super:'超级管理员', owner:'团队创建者', admin:'团队管理员', member:'成员' };
const KIND_TXT = { team:'团队大群', project:'项目群' };

Page({
  data: {
    me:null, chats:[], totalUnread:0, loading:true,
    /* V5.3：统一「发起会话」面板（私聊 / 群聊） */
    showNew:false, newMode:'group', contacts:[], contactView:[], selectedUsers:[],
    newQ:'', newSelected:[], newName:'', creating:false
  },

  onShow(){ this.load(); },

  load(){
    app.restore((me)=>{
      if(!me){ wx.switchTab({url:'/pages/profile/profile'}); return; }
      app.api('/api/chats','GET',{},(err,d)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); this.setData({loading:false}); return; }
        const chats = (d.rows || []).map(c=>{
          const last = c.last || {};
          let title = c.chat_type === 'group' ? c.name : '';
          if(c.chat_type === 'direct'){
            const other = (c.memberUsers || []).find(u => (u.user_id || u.userId) !== me.userId);
            title = other ? other.name : '私聊';
          }
          const sender = (c.memberUsers || []).find(u => (u.user_id || u.userId) === last.user_id);
          const isSystemMsg = last.msg_type === 'system' || last.user_id === 'system';
          const preview = !last.content && !last.msg_type ? '开始聊天吧'
            : last.msg_type === 'image' ? '[图片]'
            : last.msg_type === 'audio' ? '[语音]'
            : last.msg_type === 'file' ? '[文件]'
            : (last.content || '开始聊天吧');
          return {
            ...c, title,
            kindLabel: KIND_TXT[c.kind] || '',
            isSystem: !!c.kind,
            letter: app.initial(title),
            color: c.chat_type === 'group' ? (c.kind ? '#3b6ef5' : '#a855f7') : (sender ? sender.color : '#0b78d0'),
            time: app.chatTime(last.ts || c.ts),
            preview,
            senderName: c.chat_type === 'group' && !isSystemMsg && last.user_id !== me.userId ? (sender ? sender.name + '：' : '') : ''
          };
        });
        this.setData({ me, chats, totalUnread:chats.reduce((s,c)=>s+(c.unread||0),0), loading:false });
      });
    });
  },

  noop(){},
  openChat(e){ wx.navigateTo({ url:'/pages/chat/chat?id=' + e.currentTarget.dataset.id }); },

  /* ===== V5.3 发起会话：私聊 / 群聊统一底部面板，通讯录 = 本团队全员 ===== */
  newChat(){
    app.restore((me)=>{
      if(!me){ wx.switchTab({url:'/pages/profile/profile'}); return; }
      this.setData({ me });
      app.api('/api/contacts','GET',{},(err,d)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); return; }
        const contacts = (d.rows || []).map(u=>({
          ...u, uid: u.user_id || u.userId, letter: app.initial(u.name),
          roleText: ROLE_TXT[u.teamRole] || '成员'
        }));
        if(!contacts.length){ wx.showToast({title:'当前团队还没有其他成员，可到成员管理中添加',icon:'none'}); return; }
        this.setData({ showNew:true, newMode:'group', contacts, contactView:contacts, selectedUsers:[], newQ:'', newSelected:[], newName:'', creating:false });
      });
    });
  },
  closeNew(){ this.setData({ showNew:false, contacts:[], contactView:[], selectedUsers:[], newSelected:[], newQ:'' }); },
  switchNewMode(e){
    const mode = e.currentTarget.dataset.m === 'direct' ? 'direct' : 'group';
    if(mode === this.data.newMode) return;
    this.setData({ newMode:mode, newSelected:[] }, ()=>this.refreshView());
  },
  refreshView(){
    const q = (this.data.newQ || '').trim().toLowerCase();
    const sel = this.data.newSelected || [];
    const view = (this.data.contacts || []).filter(u => !q || ((u.name || '') + ' ' + (u.account || '')).toLowerCase().indexOf(q) >= 0)
      .map(u => ({ ...u, checked: sel.indexOf(u.uid) >= 0 }));
    const selectedUsers = (this.data.contacts || []).filter(u => sel.indexOf(u.uid) >= 0);
    this.setData({ contactView:view, selectedUsers });
  },
  onNewSearch(e){ this.setData({ newQ:e.detail.value }, ()=>this.refreshView()); },
  toggleNew(e){
    const uid = e.currentTarget.dataset.id;
    let sel;
    if(this.data.newMode === 'direct'){
      sel = [uid];
    } else {
      sel = (this.data.newSelected || []).slice();
      const i = sel.indexOf(uid);
      if(i >= 0) sel.splice(i,1); else sel.push(uid);
    }
    this.setData({ newSelected: sel }, ()=>this.refreshView());
  },
  removeSelected(e){
    const uid = e.currentTarget.dataset.id;
    this.setData({ newSelected:(this.data.newSelected || []).filter(x => x !== uid) }, ()=>this.refreshView());
  },
  selectAllNew(){
    const ids = (this.data.contactView || []).map(u => u.uid);
    this.setData({ newSelected:ids }, ()=>this.refreshView());
  },
  clearNew(){ this.setData({ newSelected:[] }, ()=>this.refreshView()); },
  onNewName(e){ this.setData({ newName:e.detail.value }); },
  confirmNew(){
    if(this.data.creating) return;
    const mode = this.data.newMode, ids = this.data.newSelected || [];
    if(!ids.length){ wx.showToast({ title: mode === 'direct' ? '请选择一位成员' : '请至少选择一位成员', icon:'none' }); return; }
    const name = mode === 'group' ? ((this.data.newName || '').trim() || '新建群聊') : '';
    this.setData({ creating:true });
    app.api('/api/chats','POST',{ chatType:mode, memberIds:ids, name },(err,r)=>{
      this.setData({ creating:false });
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      this.closeNew();
      wx.navigateTo({ url:'/pages/chat/chat?id=' + r.chatId });
    });
  },

  chatAction(e){
    const c = e.currentTarget.dataset;
    if(c.kind || c.system === true || c.system === 'true'){
      app.api('/api/chats/'+c.id+'/read','POST',{upto:Date.now()},(err)=>{
        if(err) return wx.showToast({title:err,icon:'none'});
        wx.showToast({title:'已标为已读'}); this.load();
      });
      return;
    }
    wx.showActionSheet({
      itemList:['标记为已读','删除会话'],
      success:(r)=>{
        if(r.tapIndex === 0){
          app.api('/api/chats/'+c.id+'/read','POST',{upto:Date.now()},(err)=>{
            if(err) return wx.showToast({title:err,icon:'none'});
            wx.showToast({title:'已标为已读'}); this.load();
          });
        } else if(r.tapIndex === 1){
          wx.showModal({ title:'删除会话', content:'群主将解散群聊，其他人只是从自己的列表中移除。确认？', success:(s)=>{
            if(!s.confirm) return;
            app.api('/api/chats/'+c.id,'DELETE',{},(err)=>{
              if(err) return wx.showToast({title:err,icon:'none'});
              wx.showToast({title:'已删除'}); this.load();
            });
          }});
        }
      },
      fail(){}
    });
  }
});
