const app = getApp();
Page({
  data: {
    user:null, account:'', password:'', mode:'login', formMsg:'',
    regName:'', regAccount:'', regPassword:'', regPassword2:'', regTeam:'',
    stats: { tasks:0, posts:0, unread:0, docs:0, comments:0, likes:0 },
    isSuper:false, teamName:'', canManageTeam:false
  },
  onShow() {
    if (typeof wx.removeTabBarBadge === 'function') wx.removeTabBarBadge({ index:4, fail(){} });
    this.check();
  },
  /* 未登录（登录/注册界面）隐藏底部快捷菜单栏，登录后恢复显示 */
  syncTabBar(loggedIn){
    const fn = loggedIn ? wx.showTabBar : wx.hideTabBar;
    if (typeof fn === 'function') { try { fn({ animation:false, fail(){} }); } catch(e){} }
  },
  onHide(){
    /* 离开「我的」页时确保底部菜单栏处于显示状态，避免影响其他 Tab 页 */
    this.syncTabBar(true);
  },
  check(){
    app.restore((user)=>{
      if(user){
        this.syncTabBar(true);
        this.setData({ user:{...user, letter:app.initial(user.name)}, isSuper:user.role==='super' });
        this.loadStats();
        app.bootstrap((err, db)=>{
          if(err || !db) return;
          this.setData({ teamName:(db.team && db.team.name) || '', canManageTeam:!!(db.permissions && db.permissions.canManageTeam) });
        });
      } else { this.syncTabBar(false); this.setData({user:null}); }
    });
  },
  loadStats(){
    app.restore((user)=>{
      if (!user) return;
      app.api('/api/profile','GET',{},(err,d)=>{
        if(err) return;
        this.setData({ stats: d.stats });
      });
    });
  },
  onAccount(e){ this.setData({account:e.detail.value, formMsg:''}); },
  onPassword(e){ this.setData({password:e.detail.value, formMsg:''}); },
  setMode(e){ this.setData({ mode:e.currentTarget.dataset.m, formMsg:'' }); },
  fillDemo(e){ this.setData({ mode:'login', account:e.currentTarget.dataset.acc, password:'123456', formMsg:'' }); },
  onRegName(e){ this.setData({regName:e.detail.value, formMsg:''}); },
  onRegAccount(e){ this.setData({regAccount:e.detail.value, formMsg:''}); },
  onRegPassword(e){ this.setData({regPassword:e.detail.value, formMsg:''}); },
  onRegPassword2(e){ this.setData({regPassword2:e.detail.value, formMsg:''}); },
  onRegTeam(e){ this.setData({regTeam:e.detail.value, formMsg:''}); },
  doLogin(){
    const acc=this.data.account.trim(), pwd=this.data.password;
    if(!acc||!pwd){ this.setData({formMsg:'请输入账号和密码'}); return; }
    this.setData({formMsg:''});
    app.login(acc,pwd,(err,user)=>{
      if(err){ this.setData({formMsg:err}); return; }
      this.syncTabBar(true);
      this.setData({user:{...user, letter:app.initial(user.name)}, isSuper:user.role==='super'});
      this.loadStats(); wx.showToast({title:'登录成功'});
    });
  },
  doRegister(){
    const name=this.data.regName.trim(), account=this.data.regAccount.trim();
    const pwd=this.data.regPassword, pwd2=this.data.regPassword2, teamName=this.data.regTeam.trim();
    if(name.length<2||name.length>20){ this.setData({formMsg:'请输入 2-20 个字符的姓名'}); return; }
    if(!/^[a-zA-Z][a-zA-Z0-9_]{2,19}$/.test(account)){ this.setData({formMsg:'账号需以字母开头，3-20 位字母、数字或下划线'}); return; }
    if(pwd.length<6){ this.setData({formMsg:'密码长度至少 6 位'}); return; }
    if(pwd!==pwd2){ this.setData({formMsg:'两次输入的密码不一致'}); return; }
    this.setData({formMsg:''});
    wx.showLoading({ title:'正在注册…', mask:true });
    app.register(name, account, pwd, teamName ? { teamName } : {}, (err, d)=>{
      wx.hideLoading();
      if(err){ this.setData({formMsg:err}); return; }
      const user=d.user;
      this.syncTabBar(true);
      this.setData({ user:{...user, letter:app.initial(user.name)}, isSuper:user.role==='super',
        account:'', password:'', regName:'', regAccount:'', regPassword:'', regPassword2:'', regTeam:'', mode:'login' });
      this.loadStats();
      app.bootstrap((e2, db)=>{ if(!e2 && db) this.setData({ teamName:(db.team && db.team.name)||'', canManageTeam:!!(db.permissions && db.permissions.canManageTeam) }); });
      wx.showToast({ title: d.team ? ('注册成功，已加入「'+d.team.name+'」') : '注册成功', icon:'none' });
    });
  },
  doLogout(){
    wx.showModal({title:'退出登录',content:'确定退出？',success:(r)=>{
      if(!r.confirm) return;
      app.logout(); this.setData({user:null, teamName:'', canManageTeam:false}); this.syncTabBar(false);
    }});
  },
  goChats(){ wx.navigateTo({url:'/pages/chats/chats'}); },
  goMembers(){ wx.navigateTo({url:'/pages/members/members'}); },
  goNotifications(){ wx.navigateTo({url:'/pages/notifications/notifications'}); },
  goAdmin(){ wx.navigateTo({url:'/pages/admin/admin'}); }
});
