const app = getApp();

/* V5.3 超级管理员独立管理界面：全站账号治理 / 全部团队总览 / 数据导出与操作日志 */
Page({
  data: {
    me: null, ready: false, loading: true,
    tab: 'accounts',
    counts: {}, teams: [], accounts: [], accountView: [],
    logs: [], logsLoaded: false,
    search: ''
  },

  onLoad() { this.loadAll(); },
  onPullDownRefresh() { this.loadAll(() => wx.stopPullDownRefresh()); },

  loadAll(done) {
    app.restore((me) => {
      if (!me) { wx.switchTab({ url: '/pages/profile/profile' }); return; }
      if (me.role !== 'super') {
        wx.showToast({ title: '仅超级管理员可访问超管控制台', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 700);
        return;
      }
      this.setData({ me });
      app.api('/api/admin/overview', 'GET', {}, (err, ov) => {
        if (err) { wx.showToast({ title: err, icon: 'none' }); this.setData({ loading: false }); if (done) done(); return; }
        app.api('/api/members', 'GET', {}, (e2, m) => {
          const rows = (m && m.rows) || [];
          const accounts = rows.map(u => {
            const uid = u.user_id || u.userId;
            const isSup = u.role === 'super';
            const teamsText = (u.teams || []).map(t => t.name + (t.role === 'owner' ? '(创建者)' : (t.role === 'admin' ? '(管理员)' : ''))).join('、') || '未加入任何团队';
            return {
              ...u, uid, letter: app.initial(u.name), isSup,
              roleText: isSup ? '超级管理员' : '普通用户',
              teamsText, canAct: !isSup, isSelf: uid === me.userId
            };
          });
          const teams = (ov.teams || []).map(t => ({
            ...t, joinedText: t.joined ? '已加入' : '未加入',
            adminsText: (t.admins || []).map(a => a.name).join('、') || '无'
          }));
          this.setData({
            counts: ov.counts || {}, teams, accounts, accountView: accounts,
            loading: false, ready: true
          }, () => { this.filterAccounts(); if (done) done(); });
        });
      });
    });
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.t;
    this.setData({ tab }, () => { if (tab === 'data' && !this.data.logsLoaded) this.loadLogs(); });
  },

  /* ===== 账号管理 ===== */
  onSearch(e) { this.setData({ search: e.detail.value }, () => this.filterAccounts()); },
  filterAccounts() {
    const q = (this.data.search || '').trim().toLowerCase();
    const list = (this.data.accounts || []).filter(u => !q || ((u.name || '') + ' ' + (u.account || '') + ' ' + (u.title || '')).toLowerCase().indexOf(q) >= 0);
    this.setData({ accountView: list });
  },
  accountAction(e) {
    const uid = e.currentTarget.dataset.id;
    const u = (this.data.accounts || []).find(x => x.uid === uid);
    if (!u) return;
    if (!u.canAct) { wx.showToast({ title: '超级管理员账号受保护', icon: 'none' }); return; }
    wx.showActionSheet({
      itemList: [u.status === '停用' ? '启用账号' : '停用账号', '重置密码', '删除账号'],
      success: (r) => {
        if (r.tapIndex === 0) this.toggleAccountStatus(u);
        else if (r.tapIndex === 1) this.resetAccountPwd(u);
        else if (r.tapIndex === 2) this.deleteAccount(u);
      },
      fail() {}
    });
  },
  toggleAccountStatus(u) {
    const next = u.status === '停用' ? '在职' : '停用';
    wx.showModal({
      title: next === '停用' ? '停用账号' : '启用账号',
      content: next === '停用' ? '停用后 ' + u.name + ' 会被立即踢下线，且无法登录，确认？' : '确认恢复 ' + u.name + ' 的账号？',
      success: (r) => {
        if (!r.confirm) return;
        app.api('/api/members/' + u.uid, 'PUT', { status: next }, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: next === '停用' ? '账号已停用' : '账号已启用', icon: 'none' });
          this.loadAll();
        });
      }
    });
  },
  resetAccountPwd(u) {
    wx.showModal({
      title: '重置密码', content: '确定重置 ' + u.name + '（' + u.account + '）的密码？', success: (r) => {
        if (!r.confirm) return;
        app.api('/api/members/' + u.uid + '/reset-password', 'POST', {}, (err, d) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showModal({ title: '新密码', content: d.password + '\n请复制并告知该成员。', showCancel: false });
          this.loadAll();
        });
      }
    });
  },
  deleteAccount(u) {
    wx.showModal({
      title: '删除账号',
      content: '将永久删除 ' + u.name + '（' + u.account + '）的账号，并同步从所有团队、项目群中移除，不可恢复，确认删除？',
      confirmText: '删除', confirmColor: '#e5484d',
      success: (r) => {
        if (!r.confirm) return;
        app.api('/api/members/' + u.uid, 'DELETE', {}, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: '账号已删除', icon: 'none' });
          this.loadAll();
        });
      }
    });
  },

  /* ===== 团队总览：已加入的团队可直接进入；未加入的团队需「加入并进入」 ===== */
  adminEnterTeam(e) {
    const id = e.currentTarget.dataset.id;
    const manage = e.currentTarget.dataset.manage === '1';
    const t = this.data.teams.find(x => x.team_id === id);
    if (!t) return;
    const go = () => {
      app.switchTeam(id, (err) => {
        if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
        if (manage) wx.navigateTo({ url: '/pages/members/members' });
        else wx.switchTab({ url: '/pages/index/index' });
      });
    };
    if (t.joined) { go(); return; }
    wx.showModal({
      title: '加入并进入团队',
      content: '你尚未加入「' + t.name + '」，加入后该团队会出现在你的团队切换列表中，并自动进入团队大群与项目群。确认加入并进入？',
      success: (r) => {
        if (!r.confirm) return;
        const me = this.data.me;
        app.api('/api/teams/' + id + '/members', 'POST', { userIds: [me.userId] }, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: '已加入团队', icon: 'none' });
          go();
        });
      }
    });
  },
  adminManageTeam(e) { this.adminEnterTeam({ currentTarget: { dataset: { id: e.currentTarget.dataset.id, manage: '1' } } }); },

  /* ===== 数据与日志 ===== */
  copyExportUrl() {
    const url = (app.globalData.apiBase || '') + '/api/export';
    wx.setClipboardData({
      data: url,
      success: () => wx.showModal({ title: '导出地址已复制', content: url + '\n\n可在浏览器中打开该地址下载全站数据（JSON）。', showCancel: false })
    });
  },
  loadLogs() {
    app.api('/api/logs', 'GET', {}, (err, d) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      const nameOf = (id) => {
        if (id === 'system') return '系统';
        const u = (this.data.accounts || []).find(x => x.uid === id);
        return u ? u.name : (id || '系统');
      };
      const logs = ((d && d.rows) || []).slice(0, 60).map(l => ({ ...l, who: nameOf(l.user_id) }));
      this.setData({ logs, logsLoaded: true });
    });
  }
});
