const app = getApp();
function todayStr(){ const d=new Date(),p=x=>String(x).padStart(2,'0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; }
Page({
  data: { user:null, tasks:[], filter:'全部', counts:{}, projects:[], activeProject:'全部', canCreate:false, perms:{} },
  onShow(){ this.load(); },
  load(){
    app.restore((user)=>{
      if(!user){ wx.switchTab({url:'/pages/profile/profile'}); return; }
      app.bootstrap((err, db)=>{
        if(err){ wx.showToast({title:err,icon:'none'}); return; }
        const t=todayStr();
        const tasks = db.tasks.map(x=>({
          ...x,
          ownerName: app.userName(x.owner_id, db.users),
          overdue: x.status!=='已完成' && x.deadline && x.deadline < t,
          subDone: (x.subtasks||[]).filter(s=>s.done).length,
          subTotal: (x.subtasks||[]).length
        }));
        /* 创建任务：超级管理员、团队负责人/管理员、项目负责人、项目管理员 */
        const meId = user.userId || user.user_id;
        const perms = db.permissions || {};
        const canManageProject = (p) => p.canManage !== undefined ? !!p.canManage : (p.creator_id === meId || (p.admins || []).includes(meId));
        const creatable = (db.projects || []).filter(p => !!perms.isSuper || !!perms.canManageTeam || canManageProject(p));
        const canCreate = creatable.length > 0 || !!perms.isSuper || !!perms.canManageTeam;
        this.setData({
          user, tasks, projects: db.projects, canCreate, perms,
          counts: {
            pending: tasks.filter(x=>x.status==='待领取').length,
            doing: tasks.filter(x=>x.status==='进行中').length,
            done: tasks.filter(x=>x.status==='已完成').length
          }
        });
      });
    });
  },
  setFilter(e){ this.setData({filter:e.currentTarget.dataset.f}); },
  setProject(e){ this.setData({activeProject:e.currentTarget.dataset.id}); },
  action(e){
    const id=e.currentTarget.dataset.id, act=e.currentTarget.dataset.act;
    app.api('/api/tasks/'+id+'/'+act,'POST',{},(err)=>{
      if(err){ wx.showToast({title:err,icon:'none'}); return; }
      wx.showToast({title: act==='claim'?'领取成功':'已提交'}); this.load();
    });
  },
  openDetail(e){
    const id=e.currentTarget.dataset.id;
    wx.navigateTo({ url:'/pages/task-detail/task-detail?id='+id });
  },
  newTask(){
    if(!this.data.canCreate){ wx.showToast({title:'只有项目负责人、项目管理员或团队管理员可创建任务',icon:'none'}); return; }
    const meId = (this.data.user && (this.data.user.userId || this.data.user.user_id)) || '';
    const perms = this.data.perms || {};
    const canManageProject = (p) => p.canManage !== undefined ? !!p.canManage : (p.creator_id === meId || (p.admins || []).includes(meId));
    const creatable = (this.data.projects || []).filter(p => !!perms.isSuper || !!perms.canManageTeam || canManageProject(p));
    const cur = this.data.activeProject;
    const curOk = cur && cur !== '全部' && creatable.some(p => p.project_id === cur);
    const pid = curOk ? cur : ((creatable[0] && creatable[0].project_id) || '');
    wx.showModal({
      title:'新建任务'+(pid?' · '+((creatable.find(p=>p.project_id===pid)||{}).name||''):''), editable:true, placeholderText:'请输入任务标题',
      success:(r)=>{
        if(!r.confirm||!r.content) return;
        app.api('/api/tasks','POST',{title:r.content,priority:'中',deadline:'',projectId:pid},(err)=>{
          if(err){ wx.showToast({title:err,icon:'none'}); return; }
          wx.showToast({title:'已创建'}); this.load();
        });
      }
    });
  }
});
