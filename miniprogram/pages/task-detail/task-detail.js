const app = getApp();
Page({
  data: { task:null, subs:[], title:'' },
  onLoad(options){ this.id=options.id; this.load(); },
  load(){
    app.bootstrap((err, db)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      const task = db.tasks.find(x=>x.task_id===this.id);
      if(!task) return;
      this.setData({
        task: { ...task, ownerName: app.userName(task.owner_id, db.users) },
        subs: (task.subtasks||[]).map(s=>({...s}))
      });
    });
  },
  toggle(e){
    const sid=e.currentTarget.dataset.id;
    app.api('/api/tasks/'+this.id+'/subtasks/'+sid,'POST',{},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      this.load();
    });
  },
  add(){
    if(!this.data.title.trim()){ wx.showToast({title:'请输入子任务',icon:'none'}); return; }
    app.api('/api/tasks/'+this.id+'/subtasks','POST',{title:this.data.title.trim()},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      this.setData({title:''}); this.load(); wx.showToast({title:'已添加'});
    });
  },
  onInput(e){ this.setData({title:e.detail.value}); }
});
