const app = getApp();
Page({
  data: {
    user: null,
    stats: { docs:0, tasks:0, unread:0 },
    chatUnread: 0, notifyUnread: 0, isSuper: false, teamName: '', canManageTeam: false,
    teams: [], teamNames: [], teamIndex: 0, currentTeamId: '', teamRoleLabel: '',
    completionRate: 0, overdue: 0,
    myTasks: [], latestPosts: [], loading: true
  },
  onShow() {
    app.restore((user) => {
      if (!user) { wx.switchTab({ url: '/pages/profile/profile' }); return; }
      this.setData({ user, isSuper: user.role === 'super' });
      app.bootstrap((err, db) => {
        if (err) { wx.showToast({ title: err, icon:'none' }); this.setData({loading:false}); return; }
        const myTasks = db.tasks.filter(t => t.owner_id === user.userId && (t.status==='进行中'||t.status==='待领取'));
        const notifyUnread = app.notifyUnread(db.notifications);
        const teams = db.teams || [];
        const cur = db.team || null;
        const roleLabels = { super:'超级管理员', owner:'团队创建者', admin:'团队管理员', member:'普通成员' };
        this.setData({
          teamName: (cur && cur.name) || '',
          canManageTeam: !!(db.permissions && db.permissions.canManageTeam),
          teams, teamNames: teams.map(t => t.name),
          teamIndex: Math.max(0, teams.findIndex(t => cur && t.team_id === cur.team_id)),
          currentTeamId: cur ? cur.team_id : '',
          teamRoleLabel: cur ? (roleLabels[cur.myRole] || '团队成员') : '',
          stats: { docs: db.documents.length, tasks: myTasks.length, unread: notifyUnread },
          notifyUnread,
          myTasks: myTasks.slice(0,5).map(t=>({...t, ownerName: app.userName(t.owner_id, db.users)})),
          latestPosts: db.posts.slice(0,4).map(p=>{ const w=app.userName(p.user_id, db.users); return {...p, who:w, letter:app.initial(w)}; }),
          loading: false
        });
        app.chatUnread(n => { this.setData({ chatUnread:n }); this.syncTabBadge(n + notifyUnread); });
        app.stats((err,s)=>{ if(!err) this.setData({ completionRate:s.completionRate, overdue:s.overdueTasks }); });
      });
    });
  },
  syncTabBadge(n) {
    if (typeof wx.setTabBarBadge !== 'function' || typeof wx.removeTabBarBadge !== 'function') return;
    if (n > 0) wx.setTabBarBadge({ index:4, text: n > 99 ? '99+' : String(n), fail(){} });
    else wx.removeTabBarBadge({ index:4, fail(){} });
  },
  goDocs(){ wx.switchTab({ url:'/pages/docs/docs' }); },
  goTasks(){ wx.switchTab({ url:'/pages/tasks/tasks' }); },
  goCircles(){ wx.switchTab({ url:'/pages/circles/circles' }); },
  goChats(){ wx.navigateTo({ url:'/pages/chats/chats' }); },
  onSwitchTeam(e) {
    const idx = Number(e.detail.value);
    const t = (this.data.teams || [])[idx];
    if (!t || t.team_id === this.data.currentTeamId) return;
    wx.showLoading({ title: '切换团队中…', mask: true });
    app.switchTeam(t.team_id, (err) => {
      wx.hideLoading();
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      wx.showToast({ title: '已切换到「' + t.name + '」', icon: 'none' });
      this.setData({ teamIndex: idx });
      this.onShow();
    });
  },
  goNotifications(){ wx.navigateTo({ url:'/pages/notifications/notifications' }); },
  goMembers(){ wx.navigateTo({ url:'/pages/members/members' }); }
});
