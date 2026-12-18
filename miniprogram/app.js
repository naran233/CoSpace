/* CoSpace 小程序全局：真实后端 API 客户端（与 Web 端共用同一后端与数据）
   真机调试：将 DEFAULT_BASE 改为电脑局域网 IP（占位示例 http://192.168.1.100:3000），需与手机处于同一 Wi-Fi */
const DEFAULT_BASE = 'http://192.168.1.100:3000';

App({
  globalData: {
    appName: '协作空间 CoSpace',
    currentUser: null,
    token: '',
    apiBase: DEFAULT_BASE
  },

  onLaunch() {
    const token = wx.getStorageSync('cospace_token');
    if (token) this.globalData.token = token;
    /* 先读取用户保存的 API 地址，再建立长连接，否则 WebSocket 会连到默认地址 */
    const base = wx.getStorageSync('cospace_api_base');
    if (base) this.globalData.apiBase = base;
    this.connectRealtime();
  },

  /* 当前团队（租户）：随请求头 X-Team-Id 发送，后端按团队隔离数据 */
  teamId() { return wx.getStorageSync('cospace_team') || ''; },
  setTeamId(id) { if (id) wx.setStorageSync('cospace_team', id); },

  req(path, method, data, cb) {
    method = method || 'GET';
    const header = { 'Content-Type': 'application/json' };
    if (this.globalData.token) header['Authorization'] = 'Bearer ' + this.globalData.token;
    const tid = this.teamId();
    if (tid) header['X-Team-Id'] = tid;
    wx.request({
      url: this.globalData.apiBase + path,
      method: method,
      data: data || {},
      header: header,
      success: (res) => {
        const d = res.data;
        if (res.statusCode >= 200 && res.statusCode < 300) cb(null, d);
        else cb(d ? (d.error || '请求失败') : ('请求失败 ' + res.statusCode));
      },
      fail: (err) => cb('无法连接服务器，请确认后端已启动（' + (err.errMsg || '网络错误') + '）')
    });
  },

  login(account, password, cb) {
    this.req('/api/auth/login', 'POST', { account, password }, (err, d) => {
      if (err) return cb(err);
      this.globalData.token = d.token;
      this.globalData.currentUser = d.user;
      wx.setStorageSync('cospace_token', d.token);
      wx.removeStorageSync('cospace_team');
      this.connectRealtime();
      cb(null, d.user);
    });
  },

  /* 注册：可选传 teamName（创建团队）或 inviteCode（加入团队） */
  register(name, account, password, extra, cb) {
    this.req('/api/auth/register', 'POST', Object.assign({ name, account, password }, extra || {}), (err, d) => {
      if (err) return cb(err);
      this.globalData.token = d.token;
      this.globalData.currentUser = d.user;
      wx.setStorageSync('cospace_token', d.token);
      wx.removeStorageSync('cospace_team');
      this.connectRealtime();
      cb(null, d);
    });
  },

  /* P0：WebSocket 长连接（小程序 EventSource 不可用），消息即时推送；轮询仅作兜底 */
  connectRealtime(){
    const token = this.globalData.token;
    if(!token) return;
    /* 小程序要求 socket 必须是 wss 且域名备案配置；局域网 http 环境直接走 3s 轮询兜底 */
    if (!/^https:\/\//i.test(this.globalData.apiBase || '')) return;
    try {
      if(this._socket){ try{ this._socket.close(); }catch(e){} this._socket = null; }
      const url = this.globalData.apiBase.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(token);
      const ws = wx.connectSocket({ url });
      this._socket = ws;
      ws.onMessage((res)=>{
        let ev; try{ ev = JSON.parse(res.data); }catch(e){ return; }
        if(ev.type === 'hello') return;
        const pages = getCurrentPages();
        const page = pages[pages.length-1];
        if(page && typeof page.onRealtimeEvent === 'function') page.onRealtimeEvent(ev);
      });
      ws.onError(()=>{ /* 保留页面轮询作为兜底 */ });
    }catch(e){}
  },

  logout() {
    if(this._socket){ try{ this._socket.close(); }catch(e){} this._socket = null; }
    this.globalData.token = '';
    this.globalData.currentUser = null;
    wx.removeStorageSync('cospace_token');
    wx.removeStorageSync('cospace_team');
  },

  restore(cb) {
    if (this.globalData.currentUser) return cb(this.globalData.currentUser);
    if (!this.globalData.token) return cb(null);
    this.req('/api/auth/me', 'GET', {}, (err, d) => {
      if (err) return cb(null);
      this.globalData.currentUser = d.user;
      cb(d.user);
    });
  },

  /* 启动数据：同时把后端认定的当前团队写回本地，保证后续请求的 X-Team-Id 有效 */
  bootstrap(cb) {
    this.req('/api/bootstrap/lite', 'GET', {}, (err, d) => {
      if (!err && d && d.currentTeamId) this.setTeamId(d.currentTeamId);
      cb(err, d);
    });
  },
  /* 切换团队：后端写入 last_team_id，本地同步缓存 */
  switchTeam(teamId, cb) {
    this.req('/api/teams/' + teamId + '/switch', 'POST', {}, (err, d) => {
      if (err) return cb(err);
      this.setTeamId(teamId);
      cb(null, d);
    });
  },
  stats(cb) { this.req('/api/stats', 'GET', {}, cb); },
  search(q, cb) { this.req('/api/search?q=' + encodeURIComponent(q), 'GET', {}, cb); },
  api(path, method, data, cb) { this.req(path, method || 'GET', data || {}, cb); },

  /* 图片：本地文件 → base64 → 后端统一上传接口 */
  uploadImage(filePath, cb) {
    if(!wx.getFileSystemManager || !wx.getFileSystemManager().readFile) return cb('当前环境不支持图片读取');
    const ext = (filePath.match(/\.(\w+)(?:\?|$)/) || [,'png'])[1].toLowerCase();
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      encoding: 'base64',
      success: (r) => this.req('/api/upload', 'POST', { data: 'data:image/' + ext + ';base64,' + r.data }, cb),
      fail: (e) => cb(e.errMsg || '图片读取失败')
    });
  },

  /* 通用文件：本地路径 → base64 → 后端文件接口（附件 / 语音） */
  uploadFile(filePath, name, mime, cb) {
    if(!wx.getFileSystemManager || !wx.getFileSystemManager().readFile) return cb('当前环境不支持文件读取');
    const realName = name || (filePath.split('/').pop() || 'file');
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      encoding: 'base64',
      success: (r) => this.req('/api/upload/file', 'POST', { name:realName, data:'data:' + (mime || 'application/octet-stream') + ';base64,' + r.data, mime:mime || 'application/octet-stream' }, cb),
      fail: (e) => cb(e.errMsg || '文件读取失败')
    });
  },

  /* 会话未读总数（用于工作台 / Tab 角标） */
  chatUnread(cb) {
    this.req('/api/chats', 'GET', {}, (err, d) => {
      if (err) return cb(0);
      cb((d.rows || []).reduce((s, c) => s + (c.unread || 0), 0));
    });
  },

  /* 通知未读：以本地“上次查看水位线”计算，看到即消 */
  notifySeenTs() { return Number(wx.getStorageSync('cospace_notify_seen') || 0); },
  markNotifySeen() { wx.setStorageSync('cospace_notify_seen', Date.now()); },
  notifyUnread(list) {
    const seen = this.notifySeenTs();
    return (list || []).filter(n => n.is_read === 0 && (n.ts || 0) > seen).length;
  },

  userName(id, users) {
    const u = (users || []).find(x => x.user_id === id || x.userId === id);
    return u ? u.name : '未知';
  },
  userColor(id, users) {
    const u = (users || []).find(x => x.user_id === id || x.userId === id);
    return u ? u.color : '#3b6ef5';
  },
  initial(name) { return String(name || '?').slice(-1); },

  /* 聊天时间：今天显示 HH:mm，昨天显示“昨天”，更早显示 M/D */
  chatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts), n = new Date();
    const p = x => String(x).padStart(2, '0');
    const hm = p(d.getHours()) + ':' + p(d.getMinutes());
    const day = x => x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate());
    if (day(d) === day(n)) return hm;
    const y = new Date(n.getTime() - 86400000);
    if (day(d) === day(y)) return '昨天';
    return (d.getMonth() + 1) + '/' + d.getDate();
  },
  fullTime(ts) {
    if (!ts) return '';
    const d = new Date(ts), p = x => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
});
