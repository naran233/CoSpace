const app = getApp();

/* V5.4 多级权限：站点（超管）→ 团队（负责人 > 管理员 > 成员）→ 项目（负责人 > 管理员 > 成员）→ 群组（群主 > 群管理员 > 成员） */
Page({
  data: {
    me: null, isSuper: false, canManageTeam: false, canSetTeamAdmin: false,
    myTeamRole: '', roleLabel: '',
    team: null, teams: [], teamNames: [], teamIndex: 0,
    rows: [], rowsView: [], memQuery: '', projects: [], stats: { total: 0, admins: 0, online: 0 },
    tab: 'members', loading: true,
    showInvite: false, form: { name: '', account: '', password: '', title: '' },
    showTeamForm: false, teamForm: { name: '', desc: '', editing: false },
    showAddMember: false, addAccount: '', addDuty: '', addResult: null, addSearching: false,
    showAssign: false, assignProject: null, assignList: [],
    showProjAdmins: false, adminProject: null, adminList: [],
    showWork: false, work: null
  },

  onShow() { this.load(); },
  onPullDownRefresh() { this.load(); wx.stopPullDownRefresh(); },

  load() {
    app.restore((me) => {
      if (!me) { wx.switchTab({ url: '/pages/profile/profile' }); return; }
      app.api('/api/members', 'GET', {}, (err, d) => {
        if (err) { wx.showToast({ title: err, icon: 'none' }); this.setData({ loading: false }); return; }
        const meId = d.meId || me.userId;
        const team = d.team || null;
        if (team && team.team_id) app.setTeamId(team.team_id);
        const teams = d.teams || [];
        const rawProjects = d.projects || [];
        const myTeamRole = d.myTeamRole || (team ? (team.myRole || '') : '');
        const ownerActor = !!d.isSuper || myTeamRole === 'owner';
        const rows = (d.rows || []).map(u => {
          const uid = u.user_id || u.userId;
          const tr = u.teamRole || '';
          const isSuperRow = u.role === 'super';
          const label = isSuperRow ? '超级管理员'
            : tr === 'owner' ? '团队负责人'
            : tr === 'admin' ? '团队管理员'
            : tr === 'member' ? '普通成员' : '未加入本团队';
          const tagClass = isSuperRow || tr === 'owner' || tr === 'admin' ? 'tag-orange' : 'tag-gray';
          const isTeamOwnerRow = !!(team && uid === team.owner_id);
          /* 卡片操作按钮按身份与对象直接展示（不再藏进 ··· 菜单）：分工 / 设为或撤销管理员 / 移出团队 */
          const canDuty = !!d.canManageTeam && !!tr;
          const canSetAdmin = !!d.canSetTeamAdmin && !!tr && uid !== meId && !isTeamOwnerRow && u.role !== 'super';
          const canKick = !!d.canManageTeam && !!tr && uid !== meId && !isTeamOwnerRow && (tr !== 'admin' || ownerActor);
          return {
            ...u, letter: app.initial(u.name), uid, teamRole: tr, duty: u.duty || u.title || '',
            roleLabel: label, roleTagClass: tagClass, isSelf: uid === meId, canDuty, canSetAdmin, canKick,
            projectNames: (u.projects || []).map(id => rawProjects.find(p => p.project_id === id)).filter(Boolean).map(p => p.name)
          };
        });
        const inTeam = rows.filter(u => !!u.teamRole);
        const projects = rawProjects.map(p => {
          const admins = p.admins || [];
          const canManage = p.canManage !== undefined ? !!p.canManage : (!!d.isSuper || !!d.canManageTeam || p.creator_id === meId || admins.includes(meId));
          const canAdmin = p.canAdmin !== undefined ? !!p.canAdmin : (!!d.isSuper || !!d.canManageTeam || p.creator_id === meId);
          const memberRows = (p.members || []).map(id => rows.find(u => u.uid === id)).filter(Boolean);
          return {
            ...p, admins,
            memberNames: memberRows.map(u => u.name),
            memberDuties: memberRows.map(u => u.name + (u.duty ? '（' + u.duty + '）' : '')),
            creatorName: (rows.find(u => u.uid === p.creator_id) || {}).name || '',
            adminNames: admins.map(id => rows.find(u => u.uid === id)).filter(Boolean).map(u => u.name),
            canAssign: canManage, canAdmin
          };
        });
        const roleLabel = d.isSuper ? '超级管理员'
          : myTeamRole === 'owner' ? '团队负责人'
          : myTeamRole === 'admin' ? '团队管理员'
          : myTeamRole === 'member' ? '普通成员' : '未加入团队';
        const memQuery = this.data.memQuery || '';
        const q = memQuery.trim().toLowerCase();
        const rowsView = q ? rows.filter(u => ((u.name || '') + ' ' + (u.account || '') + ' ' + (u.duty || '')).toLowerCase().includes(q)) : rows;
        this.setData({
          me, isSuper: !!d.isSuper, canManageTeam: !!d.canManageTeam,
          canSetTeamAdmin: d.canSetTeamAdmin !== undefined ? !!d.canSetTeamAdmin : (!!d.isSuper || myTeamRole === 'owner'),
          myTeamRole, roleLabel, team, teams,
          teamNames: teams.map(t => t.name),
          teamIndex: Math.max(0, teams.findIndex(t => team && t.team_id === team.team_id)),
          rows, rowsView, projects,
          stats: {
            total: inTeam.length || rows.length,
            admins: rows.filter(u => u.role === 'super' || u.teamRole === 'owner' || u.teamRole === 'admin').length,
            online: inTeam.filter(u => u.online).length
          },
          loading: false
        });
      });
    });
  },

  noop() {},
  switchTab(e) { this.setData({ tab: e.currentTarget.dataset.tab }); },
  onMemSearch(e) {
    const q = (e.detail.value || '').trim().toLowerCase();
    const rowsView = q ? this.data.rows.filter(u => ((u.name || '') + ' ' + (u.account || '') + ' ' + (u.duty || '')).toLowerCase().includes(q)) : this.data.rows;
    this.setData({ memQuery: e.detail.value || '', rowsView });
  },
  /* V5.3 超级管理员：进入独立的超管控制台（全站账号治理 / 全部团队总览） */
  goAdmin() { wx.navigateTo({ url: '/pages/admin/admin' }); },

  /* ===== V5.3 成员工作明细：点击成员名片或头像打开，当前团队内全部任务按项目分类 ===== */
  openWork(e) {
    const uid = e.currentTarget.dataset.id;
    if (!uid) return;
    wx.showLoading({ title: '加载中' });
    app.api('/api/members/' + uid + '/work', 'GET', {}, (err, d) => {
      wx.hideLoading();
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      const roleText = d.teamRole === 'owner' ? '团队负责人' : d.teamRole === 'admin' ? '团队管理员' : (d.teamRole === 'super' ? '超级管理员' : '普通成员');
      const fmt = (t, done) => {
        const meta = [t.status || (done ? '已完成' : '进行中'), (t.priority || '中') + '优先级'];
        if (t.deadline) meta.push((done ? '完成于 ' : '截止 ') + (done ? String(t.done_at || '').slice(5, 16) : t.deadline));
        return { ...t, meta: meta.filter(Boolean).join(' · ') };
      };
      const projects = (d.projects || []).map(p => ({
        ...p,
        done: (p.done || []).map(t => fmt(t, true)),
        undone: (p.undone || []).map(t => fmt(t, false))
      }));
      const s = d.summary || { done: 0, undone: 0, total: 0, projectCount: 0 };
      const summary = { ...s, pct: s.total ? Math.round(s.done / s.total * 100) : 0 };
      const user = d.user || {};
      this.setData({
        showWork: true,
        work: {
          user: { ...user, letter: app.initial(user.name) },
          roleText, team: d.team || {}, projects, summary
        }
      });
    });
  },
  closeWork() { this.setData({ showWork: false }); },

  /* ===== 团队切换 / 新建 / 编辑 / 删除 ===== */
  onSwitchTeam(e) {
    const idx = Number(e.detail.value);
    const t = this.data.teams[idx];
    if (!t) return;
    if (this.data.team && t.team_id === this.data.team.team_id) return;
    app.switchTeam(t.team_id, (err) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      wx.showToast({ title: '已切换到「' + t.name + '」', icon: 'none' });
      this.load();
    });
  },
  openTeamCreate() {
    if (!this.data.me) return;
    this.setData({ showTeamForm: true, teamForm: { name: '', desc: '', editing: false } });
  },
  openTeamEdit() {
    if (!this.data.canManageTeam || !this.data.team) { wx.showToast({ title: '只有团队负责人或管理员可以修改', icon: 'none' }); return; }
    this.setData({ showTeamForm: true, teamForm: { name: this.data.team.name || '', desc: this.data.team.desc || '', editing: true } });
  },
  closeTeamForm() { this.setData({ showTeamForm: false }); },
  teamFormInput(e) {
    const key = e.currentTarget.dataset.k;
    this.setData({ teamForm: { ...this.data.teamForm, [key]: e.detail.value } });
  },
  submitTeamForm() {
    const f = this.data.teamForm, name = (f.name || '').trim();
    if (!name) { wx.showToast({ title: '请填写团队名称', icon: 'none' }); return; }
    if (f.editing) {
      app.api('/api/teams/' + this.data.team.team_id, 'PUT', { name, desc: f.desc || '' }, (err) => {
        if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
        wx.showToast({ title: '已保存' });
        this.setData({ showTeamForm: false }); this.load();
      });
      return;
    }
    app.api('/api/teams', 'POST', { name, desc: f.desc || '' }, (err, d) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      app.switchTeam(d.teamId || (d.team && d.team.team_id), () => {
        wx.showToast({ title: '团队已创建' });
        this.setData({ showTeamForm: false }); this.load();
      });
    });
  },
  deleteTeam() {
    if (!this.data.canSetTeamAdmin || !this.data.team) { wx.showToast({ title: '只有团队负责人或超级管理员可以删除团队', icon: 'none' }); return; }
    const team = this.data.team;
    wx.showModal({
      title: '删除团队', content: '将同时删除「' + team.name + '」下的项目、任务、知识库、圈子与群聊，且不可恢复，确认删除？',
      confirmText: '删除', confirmColor: '#e5484d',
      success: (r) => {
        if (!r.confirm) return;
        app.api('/api/teams/' + team.team_id, 'DELETE', {}, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          if (app.teamId() === team.team_id) wx.removeStorageSync('cospace_team');
          wx.showToast({ title: '团队已删除', icon: 'none' });
          this.load();
        });
      }
    });
  },

  /* ===== 超级管理员：创建账号（可直接加入当前团队，岗位写入团队分工） ===== */
  addMember() {
    if (!this.data.isSuper) { wx.showToast({ title: '只有超级管理员可以创建账号', icon: 'none' }); return; }
    this.setData({ showInvite: true });
  },
  closeInvite() { this.setData({ showInvite: false }); },
  formInput(e) {
    const key = e.currentTarget.dataset.k;
    this.setData({ form: { ...this.data.form, [key]: e.detail.value } });
  },
  submitInvite() {
    const f = this.data.form;
    if (!f.name.trim() || !f.account.trim() || !f.password.trim()) {
      wx.showToast({ title: '请填写姓名、账号和初始密码', icon: 'none' }); return;
    }
    app.api('/api/members', 'POST', {
      name: f.name.trim(), account: f.account.trim(), password: f.password.trim(),
      title: f.title.trim(), teamId: this.data.team ? this.data.team.team_id : ''
    }, (err, d) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      this.setData({ showInvite: false, form: { name: '', account: '', password: '', title: '' } });
      wx.showModal({ title: '创建成功', content: '账号：' + d.user.account + '\n初始密码：' + d.initPassword + '\n已加入当前团队，岗位已写入成员分工，请告知该成员并及时修改密码。', showCancel: false });
      this.load();
    });
  },

  /* ===== 团队负责人 / 管理员：按账号查找并加入当前团队（可同时填写分工 / 岗位） ===== */
  addTeamMember() {
    if (!this.data.canManageTeam || !this.data.team) { wx.showToast({ title: '只有团队负责人或管理员可以添加成员', icon: 'none' }); return; }
    this.setData({ showAddMember: true, addAccount: '', addDuty: '', addResult: null });
  },
  closeAddMember() { this.setData({ showAddMember: false }); },
  onAddAccount(e) { this.setData({ addAccount: e.detail.value }); },
  onAddDuty(e) { this.setData({ addDuty: e.detail.value }); },
  searchAccount() {
    const acc = (this.data.addAccount || '').trim();
    if (!acc) { wx.showToast({ title: '请输入账号', icon: 'none' }); return; }
    this.setData({ addSearching: true, addResult: null });
    app.api('/api/users/lookup?account=' + encodeURIComponent(acc), 'GET', {}, (err, d) => {
      if (err) { this.setData({ addSearching: false }); wx.showToast({ title: err, icon: 'none' }); return; }
      const u = d.user || {};
      const inTeam = ((this.data.team && this.data.team.members) || []).includes(u.user_id);
      this.setData({ addSearching: false, addResult: { ...u, letter: app.initial(u.name), inTeam } });
    });
  },
  confirmAddMember() {
    const u = this.data.addResult, team = this.data.team;
    if (!u || !team) return;
    if (u.inTeam) { wx.showToast({ title: '该用户已在团队中', icon: 'none' }); return; }
    const duty = (this.data.addDuty || '').trim();
    app.api('/api/teams/' + team.team_id + '/members', 'POST', { userIds: [u.user_id], duty }, (err) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      wx.showToast({ title: duty ? '已加入并设置分工' : '已加入团队', icon: 'none' });
      this.setData({ showAddMember: false, addResult: null, addAccount: '', addDuty: '' });
      this.load();
    });
  },

  /* ===== 名片操作按钮：全部平铺展示，点击时弹确认框 ===== */
  toggleAdminTap(e) {
    const id = e.currentTarget.dataset.id;
    const u = this.data.rows.find(x => x.uid === id);
    if (!u) return;
    this.toggleTeamAdmin(u);
  },
  kickTap(e) {
    const id = e.currentTarget.dataset.id;
    const u = this.data.rows.find(x => x.uid === id);
    if (!u) return;
    this.kickTeamMember(u);
  },

  /* 设置 / 修改成员在团队内的分工（V5.4） */
  editDutyTap(e) {
    const id = e.currentTarget.dataset.id;
    const u = this.data.rows.find(x => x.uid === id);
    if (!u) return;
    if (!this.data.canManageTeam) { wx.showToast({ title: '只有团队负责人或管理员可以设置成员分工', icon: 'none' }); return; }
    this.editDuty(u);
  },
  editDuty(u) {
    const team = this.data.team;
    if (!team) return;
    wx.showModal({
      title: (u.duty ? '修改分工 · ' : '设置分工 · ') + u.name, editable: true, placeholderText: '如：前端开发 / 测试验收 / 文档撰写',
      content: u.duty || '',
      success: (r) => {
        if (!r.confirm) return;
        const duty = (r.content || '').trim();
        app.api('/api/teams/' + team.team_id + '/members/' + u.uid, 'PUT', { duty }, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: duty ? '分工已保存' : '分工已清空', icon: 'none' }); this.load();
        });
      }
    });
  },

  toggleTeamAdmin(u) {
    const team = this.data.team;
    if (!team) return;
    const makeAdmin = u.teamRole !== 'admin';
    wx.showModal({
      title: makeAdmin ? '设为团队管理员' : '撤销团队管理员',
      content: makeAdmin ? '设为管理员后，' + u.name + ' 可以修改团队信息、添加/移出普通成员、创建项目并管理团队内所有项目。确认？' : '撤销后，' + u.name + ' 将失去本团队的管理权限。确认？',
      success: (r) => {
        if (!r.confirm) return;
        app.api('/api/teams/' + team.team_id + '/admins', 'POST', { userId: u.uid, action: makeAdmin ? 'add' : 'remove' }, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: makeAdmin ? '已设为管理员' : '已撤销管理员', icon: 'none' }); this.load();
        });
      }
    });
  },
  kickTeamMember(u) {
    const team = this.data.team;
    if (!team) return;
    wx.showModal({
      title: '移出团队', content: '移出后 ' + u.name + ' 将不再能看到本团队的数据，并从本团队项目与项目群中移除，确认？',
      confirmText: '移出', confirmColor: '#e5484d',
      success: (r) => {
        if (!r.confirm) return;
        app.api('/api/teams/' + team.team_id + '/members/' + u.uid, 'DELETE', {}, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: '已移出团队', icon: 'none' }); this.load();
        });
      }
    });
  },

  /* ===== 项目：新建 / 成员分配 / 项目管理员任免（V5.4） ===== */
  newProject() {
    if (!this.data.canManageTeam || !this.data.team) { wx.showToast({ title: '只有团队负责人或管理员可以创建项目', icon: 'none' }); return; }
    wx.showModal({
      title: '新建项目', editable: true, placeholderText: '请输入项目名称',
      success: (r) => {
        if (!r.confirm || !(r.content || '').trim()) return;
        app.api('/api/projects', 'POST', { name: r.content.trim() }, (err) => {
          if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
          wx.showToast({ title: '项目已创建' }); this.load();
        });
      }
    });
  },
  assignMembers(e) {
    const id = e.currentTarget.dataset.id;
    const pr = this.data.projects.find(p => p.project_id === id);
    if (!pr) return;
    if (!pr.canAssign) { wx.showToast({ title: '只有项目负责人、项目管理员或团队管理员可以调整成员', icon: 'none' }); return; }
    const adminSet = pr.admins || [];
    const list = this.data.rows.filter(u => !!u.teamRole).map(u => {
      const locked = u.uid === pr.creator_id;
      return { ...u, locked, isProjAdmin: adminSet.includes(u.uid), checked: locked || (pr.members || []).includes(u.uid) };
    });
    this.setData({ assignProject: pr, assignList: list, showAssign: true });
  },
  closeAssign() { this.setData({ showAssign: false }); },
  toggleAssign(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ assignList: this.data.assignList.map(u => (u.uid === id && !u.locked) ? { ...u, checked: !u.checked } : u) });
  },
  submitAssign() {
    const ids = this.data.assignList.filter(u => u.checked).map(u => u.uid);
    app.api('/api/projects/' + this.data.assignProject.project_id + '/members', 'PUT', { userIds: ids }, (err) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      wx.showToast({ title: '已保存' }); this.setData({ showAssign: false }); this.load();
    });
  },
  /* 项目管理员：仅项目负责人、团队管理员、超管可任免；仅在项目成员中选择，项目负责人锁定 */
  openProjAdmins(e) {
    const id = e.currentTarget.dataset.id;
    const pr = this.data.projects.find(p => p.project_id === id);
    if (!pr) return;
    if (!pr.canAdmin) { wx.showToast({ title: '只有项目负责人或团队管理员可以任免项目管理员', icon: 'none' }); return; }
    const memSet = {};
    (pr.members || []).forEach(x => { memSet[x] = 1; });
    if (pr.creator_id) memSet[pr.creator_id] = 1;
    const adminSet = pr.admins || [];
    const list = this.data.rows.filter(u => memSet[u.uid]).map(u => {
      const locked = u.uid === pr.creator_id;
      return { ...u, locked, checked: locked || adminSet.includes(u.uid) };
    });
    this.setData({ adminProject: pr, adminList: list, showProjAdmins: true });
  },
  closeProjAdmins() { this.setData({ showProjAdmins: false }); },
  toggleProjAdmin(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ adminList: this.data.adminList.map(u => (u.uid === id && !u.locked) ? { ...u, checked: !u.checked } : u) });
  },
  submitProjAdmins() {
    const pr = this.data.adminProject;
    if (!pr) return;
    const ids = this.data.adminList.filter(u => u.checked && !u.locked).map(u => u.uid);
    app.api('/api/projects/' + pr.project_id + '/admins', 'POST', { userIds: ids }, (err) => {
      if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
      wx.showToast({ title: '管理员已更新', icon: 'none' });
      this.setData({ showProjAdmins: false }); this.load();
    });
  }
});
