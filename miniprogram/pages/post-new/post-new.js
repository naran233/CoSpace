const app = getApp();
Page({
  data: { circle:'', circles:[], topics:[], topic:'general', content:'', images:[], users:[] },
  onLoad(options){
    this.setData({circle:options.circle||'c1'});
    app.bootstrap((err,db)=>{
      if(err) return;
      const c=db.circles.find(x=>x.circle_id===options.circle)||db.circles[0];
      this.setData({ circles:db.circles, topics:(c&&c.topics)||['general'], users:db.users });
    });
  },
  onContent(e){ this.setData({content:e.detail.value}); },
  setTopic(e){ this.setData({topic:e.currentTarget.dataset.t}); },
  setCircle(e){ this.setData({circle:e.currentTarget.dataset.id}); },
  chooseImage(){
    wx.chooseImage({ count:3, sizeType:['compressed'], sourceType:['album','camera'], success:(res)=>{
      wx.showLoading({title:'上传中'});
      let done=0; const urls=[];
      res.tempFilePaths.forEach(path=>{
        wx.getFileSystemManager().readFile({
          filePath:path, encoding:'base64',
          success:(r)=>{
            app.api('/api/upload','POST',{data:'data:image/jpeg;base64,'+r.data},(err,d)=>{
              if(!err && d.url) urls.push(d.url);
              if(++done===res.tempFilePaths.length){ wx.hideLoading(); this.setData({images:this.data.images.concat(urls)}); }
            });
          },
          fail:()=>{ if(++done===res.tempFilePaths.length) wx.hideLoading(); }
        });
      });
    }});
  },
  removeImg(e){ const i=e.currentTarget.dataset.i; const imgs=this.data.images.slice(); imgs.splice(i,1); this.setData({images:imgs}); },
  atSomeone(){
    const that=this;
    wx.showActionSheet({
      itemList:this.data.users.map(u=>'@'+u.name),
      success(r){ that.setData({content:that.data.content+'@'+that.data.users[r.tapIndex].name+' '}); }
    });
  },
  publish(){
    const content=this.data.content.trim();
    if(!content){ wx.showToast({title:'请输入内容',icon:'none'}); return; }
    const mentions=[]; this.data.users.forEach(u=>{ if(content.indexOf('@'+u.name)>=0) mentions.push(u.user_id); });
    app.api('/api/posts','POST',{content,circleId:this.data.circle,topic:this.data.topic,images:this.data.images,mentions},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      wx.showToast({title:'发布成功'}); setTimeout(()=>wx.navigateBack(),600);
    });
  }
});
