/* CoSpace 数据层：真实后端 API 客户端（统一后端 JSON 落盘） */
const API = {
  base: '',
  token: localStorage.getItem('cospace_token') || '',

  async req(path, method = 'GET', body, retry = 1) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const teamId = localStorage.getItem('cospace_team') || '';
    if (teamId) headers['X-Team-Id'] = teamId;
    try {
      const res = await fetch(this.base + path, {
        method, headers, body: body !== undefined ? JSON.stringify(body) : undefined
      });
      let data;
      try { data = await res.json(); } catch { data = {}; }
      if (res.status === 401 && this.token) {
        this.token = ''; localStorage.removeItem('cospace_token');
        throw new Error('会话已过期，请重新登录');
      }
      if (!res.ok) throw new Error(data.error || ('请求失败 ' + res.status));
      return data;
    } catch (e) {
      if (retry > 0 && /网络|fetch|Failed|ECONN/i.test(e.message)) {
        await new Promise(r => setTimeout(r, 800));
        return this.req(path, method, body, retry - 1);
      }
      throw e;
    }
  },

  async login(account, password) {
    const d = await this.req('/api/auth/login', 'POST', { account, password });
    this.token = d.token; localStorage.setItem('cospace_token', d.token); return d.user;
  },
  async register(name, account, password, extra) {
    return this.req('/api/auth/register', 'POST', Object.assign({ name, account, password }, extra || {}));
  },
  async checkAccount(account) { return this.req('/api/auth/check-account?account=' + encodeURIComponent(account)); },
  setSession(token) { this.token = token || ''; if (token) localStorage.setItem('cospace_token', token); else localStorage.removeItem('cospace_token'); },
  async logout() { try { await this.req('/api/auth/logout', 'POST'); } catch(e){} this.token=''; localStorage.removeItem('cospace_token'); localStorage.removeItem('cospace_team'); },
  async me() { return (await this.req('/api/auth/me')).user; },

  /* 多团队 */
  async teams() { return this.req('/api/teams'); },
  async createTeam(name, desc) { return this.req('/api/teams', 'POST', { name, desc }); },
  async updateTeam(id, data) { return this.req('/api/teams/' + id, 'PUT', data); },
  async deleteTeam(id) { return this.req('/api/teams/' + id, 'DELETE'); },
  async switchTeam(id) { const r = await this.req('/api/teams/' + id + '/switch', 'POST'); localStorage.setItem('cospace_team', id); return r; },
  async resetTeamInvite(id) { return this.req('/api/teams/' + id + '/invite-code', 'POST'); },
  async addTeamMembers(id, userIds, duty) { return this.req('/api/teams/' + id + '/members', 'POST', duty ? { userIds, duty } : { userIds }); },
  async removeTeamMember(id, userId) { return this.req('/api/teams/' + id + '/members/' + userId, 'DELETE'); },
  async setTeamAdmin(id, userId, action) { return this.req('/api/teams/' + id + '/admins', 'POST', { userId, action }); },
  async setTeamDuty(teamId, userId, duty) { return this.req('/api/teams/' + teamId + '/members/' + userId, 'PUT', { duty }); },
  async lookupUser(account) { return this.req('/api/users/lookup?account=' + encodeURIComponent(account)); },
  async updateProject(id, data) { return this.req('/api/projects/' + id, 'PUT', data); },
  async deleteProject(id) { return this.req('/api/projects/' + id, 'DELETE'); },
  async updateChat(chatId, data) { return this.req('/api/chats/' + chatId, 'PUT', data); },
  async removeChatMember(chatId, userId) { return this.req('/api/chats/' + chatId + '/members/' + userId, 'DELETE'); },
  async setChatAdmin(chatId, userId, action) { return this.req('/api/chats/' + chatId + '/admins', 'POST', { userId, action }); },
  async bootstrap() { return this.req('/api/bootstrap/lite'); },
  async stats() { return this.req('/api/stats'); },
  async search(q) { return this.req('/api/search?q=' + encodeURIComponent(q)); },
  async logs() { return (await this.req('/api/logs')).rows; },
  exportUrl() { return this.base + '/api/export'; },

  /* 个人主页与偏好 */
  async profile() { return this.req('/api/profile'); },
  async updateProfile(data) { return this.req('/api/profile', 'PUT', data); },
  async savePrefs(prefs) { return this.req('/api/preferences', 'PUT', { prefs }); },

  async createProject(name, status) { return this.req('/api/projects', 'POST', { name, status }); },
  async createKb(name) { return this.req('/api/kbs', 'POST', { name }); },

  /* 文件夹 */
  async createFolder(name, kbId, parentId) { return this.req('/api/folders', 'POST', { name, kbId, parentId }); },
  async updateFolder(id, data) { return this.req('/api/folders/' + id, 'PUT', data); },
  async deleteFolder(id) { return this.req('/api/folders/' + id, 'DELETE'); },

  /* 文档 */
  async createDoc(doc) { return this.req('/api/documents', 'POST', doc); },
  async updateDoc(id, data) { return this.req('/api/documents/' + id, 'PUT', data); },
  async deleteDoc(id) { return this.req('/api/documents/' + id, 'DELETE'); },
  async toggleFav(id) { return this.req('/api/documents/' + id + '/favorite', 'POST'); },
  async restoreDoc(id) { return this.req('/api/documents/' + id + '/restore', 'POST'); },
  async shareDoc(id) { return this.req('/api/documents/' + id + '/share'); },
  async docSummary(id) { return this.req('/api/documents/' + id + '/summary'); },
  /* P0：正文按需加载 + 文档列表分页 */
  async doc(id) { return this.req('/api/documents/' + id); },
  async docList(params = {}) {
    const q = Object.entries(params).filter(([,v]) => v !== undefined && v !== '').map(([k,v]) => k + '=' + encodeURIComponent(v)).join('&');
    return this.req('/api/documents' + (q ? '?' + q : ''));
  },

  /* 任务 */
  async createTask(task) { return this.req('/api/tasks', 'POST', task); },
  async taskAction(id, action, extra) { return this.req(`/api/tasks/${id}/${action}`, 'POST', extra || {}); },
  async addSubtask(id, title) { return this.req(`/api/tasks/${id}/subtasks`, 'POST', { title }); },
  async toggleSubtask(taskId, subId) { return this.req(`/api/tasks/${taskId}/subtasks/${subId}`, 'POST'); },

  /* 社区 */
  async createPost(post) { return this.req('/api/posts', 'POST', post); },
  async likePost(id) { return this.req(`/api/posts/${id}/like`, 'POST'); },
  async commentPost(id, content, parentId) { return this.req(`/api/posts/${id}/comments`, 'POST', { content, parentId }); },
  async deleteComment(id) { return this.req(`/api/comments/${id}`, 'DELETE'); },
  async createCircle(name) { return this.req('/api/circles', 'POST', { name }); },
  async joinCircle(id) { return this.req(`/api/circles/${id}/join`, 'POST'); },
  async uploadImage(dataUrl) { return this.req('/api/upload', 'POST', { data: dataUrl }); },
  async uploadFile(name, dataUrl, mime) { return this.req('/api/upload/file', 'POST', { name, data:dataUrl, mime:mime || 'application/octet-stream' }); },
  /* 实时通信信令 */
  async rtcOnline() { return this.req('/api/rtc/online'); },
  async rtcSignal(to, type, data, room) { return this.req('/api/rtc/signal', 'POST', { to, type, data:data || {}, room:room || '' }); },
  async rtcSignals(after) { return this.req('/api/rtc/signal?after=' + (after || 0)); },
  async rtcRooms() { return this.req('/api/rtc/rooms'); },
  async rtcCreateRoom(name, members, chatId, agenda) { return this.req('/api/rtc/rooms', 'POST', { name, members:members || [], chatId:chatId || '', agenda:agenda || '' }); },
  async rtcEvent(chatId, kind, action, extra) { return this.req('/api/chats/' + chatId + '/rtc-event', 'POST', Object.assign({ kind, action }, extra || {})); },
  async rtcJoinRoom(id) { return this.req('/api/rtc/rooms/' + id + '/join', 'POST'); },
  async rtcLeaveRoom(id) { return this.req('/api/rtc/rooms/' + id + '/leave', 'POST'); },
  async rtcInviteRoom(id, members) { return this.req('/api/rtc/rooms/' + id + '/invite', 'POST', { members:members || [] }); },
  async rtcMuteAllRoom(id) { return this.req('/api/rtc/rooms/' + id + '/mute-all', 'POST'); },
  async rtcEndRoom(id) { return this.req('/api/rtc/rooms/' + id + '/end', 'POST'); },
  async markAllRead(upto) { return this.req('/api/notifications/read-all', 'POST', { upto }); },
  async readNotification(id) { return this.req(`/api/notifications/${id}/read`, 'POST'); },

  /* 团队成员管理 */
  async members() { return this.req('/api/members'); },
  async inviteMember(data) { return this.req('/api/members', 'POST', data); },
  async updateMember(id, data) { return this.req(`/api/members/${id}`, 'PUT', data); },
  async removeMember(id) { return this.req(`/api/members/${id}`, 'DELETE'); },
  async resetMemberPassword(id) { return this.req(`/api/members/${id}/reset-password`, 'POST'); },
  async setProjectMembers(projectId, userIds) { return this.req(`/api/projects/${projectId}/members`, 'PUT', { userIds }); },
  async setProjectAdmins(projectId, userIds) { return this.req(`/api/projects/${projectId}/admins`, 'POST', { userIds }); },
  async setProjectAdmin(projectId, userId, action) { return this.req(`/api/projects/${projectId}/admins`, 'POST', { userId, action }); },
  async memberWork(id) { return this.req(`/api/members/${id}/work`); },
  async adminOverview() { return this.req('/api/admin/overview'); },
  async contacts() { return this.req('/api/contacts'); },

  /* 即时通讯 */
  async chats() { return (await this.req('/api/chats')).rows; },
  async createChat(data) { return this.req('/api/chats', 'POST', data); },
  async messages(chatId, after, opts = {}) { const qs = [`after=${after || 0}`]; if (opts.limit) qs.push('limit=' + opts.limit); if (opts.before) qs.push('before=' + opts.before); return this.req(`/api/chats/${chatId}/messages?` + qs.join('&')); },
  async sendMessage(chatId, data) { return this.req(`/api/chats/${chatId}/messages`, 'POST', data); },
  async readChat(chatId, upto) { return this.req(`/api/chats/${chatId}/read`, 'POST', { upto }); },
  async addChatMembers(chatId, userIds) { return this.req(`/api/chats/${chatId}/members`, 'POST', { userIds }); },
  async deleteMessage(chatId, msgId) { return this.req(`/api/chats/${chatId}/messages/${msgId}`, 'DELETE'); },
  async deleteChat(chatId) { return this.req(`/api/chats/${chatId}`, 'DELETE'); }
};
