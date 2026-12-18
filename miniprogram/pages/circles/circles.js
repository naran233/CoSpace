const app = getApp();
Page({
  data: { user:null, circles:[], posts:[], activeCircle:'', activeTopic:'all', topics:[] },
  onShow(){ this.load(); },
  load(){
    app.restore((user)=>{
      if(!user){ wx.switchTab({url:'/pages/profile/profile'}); return; }
      app.bootstrap((err, db)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); return; }
        const activeCircle = this.data.activeCircle || (db.circles[0] && db.circles[0].circle_id) || '';
        const circle = db.circles.find(c=>c.circle_id===activeCircle);
        let posts = db.posts.filter(p=>p.circle_id===activeCircle);
        if(this.data.activeTopic!=='all') posts = posts.filter(p=>(p.topic||'general')===this.data.activeTopic);
        this.setData({
          user, circles: db.circles, activeCircle,
          topics: (circle && circle.topics) || ['general'],
          posts: posts.map(p=>({
            ...p,
            who: app.userName(p.user_id, db.users),
            letter: app.userName(p.user_id, db.users).slice(0,1),
            liked: db.likes.some(l=>l.post_id===p.post_id && l.user_id===user.userId),
            likeCount: db.likes.filter(l=>l.post_id===p.post_id).length,
            comments: db.comments.filter(c=>c.post_id===p.post_id).map(c=>({...c, who: app.userName(c.user_id, db.users)}))
          }))
        });
      });
    });
  },
  switchCircle(e){ this.setData({activeCircle:e.currentTarget.dataset.id,activeTopic:'all'},()=>this.load()); },
  setTopic(e){ this.setData({activeTopic:e.currentTarget.dataset.t},()=>this.load()); },
  newPost(){ wx.navigateTo({url:'/pages/post-new/post-new?circle='+this.data.activeCircle}); },
  like(e){
    app.api('/api/posts/'+e.currentTarget.dataset.id+'/like','POST',{},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      this.load();
    });
  },
  comment(e){
    const id=e.currentTarget.dataset.id;
    wx.showModal({
      title:'发表评论', editable:true, placeholderText:'写下评论',
      success:(r)=>{
        if(!r.confirm||!r.content) return;
        app.api('/api/posts/'+id+'/comments','POST',{content:r.content},(err)=>{
          if(err){ wx.showToast({title:err,icon:'none'}); return; }
          wx.showToast({title:'评论成功'}); this.load();
        });
      }
    });
  },
  preview(e){
    const url=e.currentTarget.dataset.url;
    if(url) wx.previewImage({urls:[url],current:url});
  }
});
