const app = getApp();
const KIND = {
  task:{ label:'任务', color:'#f0a020' },
  community:{ label:'社区', color:'#1aa874' },
  mention:{ label:'@我', color:'#a855f7' },
  chat:{ label:'私聊', color:'#3b6ef5' },
  system:{ label:'系统', color:'#6b7688' }
};

Page({
  data: { list:[], unread:0, loading:true },

  onShow(){
    app.restore((user)=>{
      if(!user){ wx.switchTab({url:'/pages/profile/profile'}); return; }
      app.bootstrap((err,db)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); this.setData({loading:false}); return; }
        const list = (db.notifications || []).map(n=>({
          ...n,
          kindInfo:KIND[n.kind] || KIND.system,
          stamp:app.fullTime(n.ts),
          preview:String(n.content || '').slice(0,42)
        }));
        this.setData({ list, unread:app.notifyUnread(db.notifications), loading:false });
        /* 看到即消：进入页面 0.6 秒后把水位线推到现在 */
        clearTimeout(this._seenTimer);
        this._seenTimer = setTimeout(()=>{ app.markNotifySeen(); this.setData({unread:0}); }, 600);
      });
    });
  },
  onHide(){ clearTimeout(this._seenTimer); },

  tapItem(e){
    const id = e.currentTarget.dataset.id, kind = e.currentTarget.dataset.kind;
    app.api('/api/notifications/'+id+'/read','POST',{},()=>{});
    const list = this.data.list.map(n=>n.notify_id === id ? {...n, is_read:1} : n);
    this.setData({ list });
    if(kind === 'task') wx.switchTab({url:'/pages/tasks/tasks'});
    else if(kind === 'chat') wx.navigateTo({url:'/pages/chats/chats'});
    else wx.switchTab({url:'/pages/circles/circles'});
  },

  readAll(){
    app.api('/api/notifications/read-all','POST',{upto:Date.now()},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      app.markNotifySeen();
      this.setData({ list:this.data.list.map(n=>({...n, is_read:1})), unread:0 });
      wx.showToast({title:'已全部标为已读'});
    });
  }
});
