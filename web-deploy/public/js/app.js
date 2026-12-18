/* ================= CoSpace 协作空间 · 前端主逻辑 ================= */
let db = { users:[], projects:[], tasks:[], kbs:[], folders:[], documents:[], circles:[], posts:[], likes:[], comments:[], notifications:[], chats:[], logs:[] };
let currentUser = null, currentPage = 'dashboard';
let activeKb = 'kb1', expandedFolders = new Set();
let activeCircle = 'c1', activePostFilter = 'all', activeTopic = 'all';
let taskView = 'board', taskFilter = '全部', activeProject = '全部', taskSort = 'deadline', mineOnly = false, overdueOnly = false;
let calOffset = 0, currentDocFilter = 'all';
let previewMode = false, currentDocId = null, currentDocDraft = null;
let stats = null, profileData = null, profileTab = 'docs', previewTimer = null, foldersInit = false;
/* 即时通讯 */
let activeChat = null, chatMessages = [], chatPoll = null, chatDraftText = '', chatShowEmoji = false, lastMsgTs = 0;
let eventSource = null;  /* P0：SSE 长连接，失败时回退轮询 */
/* 成员管理 */
let memberData = null;
/* 多团队 */
let currentTeamId = localStorage.getItem('cospace_team') || '';
const isSuperUser = () => !!currentUser && currentUser.role === 'super';
const teamCanManage = () => !!(db.permissions && db.permissions.canManageTeam);
const teamIsOwner = () => !!(db.team && db.team.myRole === 'owner') || isSuperUser();
const teamIsAdmin = () => isSuperUser() || teamIsOwner() || !!(db.team && db.team.myRole === 'admin');
const projectOf = (pid) => (db.projects || []).find(p => p.project_id === pid) || null;
const canManageProject = (pid) => {
  const pr = projectOf(pid);
  return isSuperUser() || teamCanManage() || !!(pr && currentUser && (pr.creator_id === currentUser.userId || (pr.admins || []).includes(currentUser.userId)));
};
const canAdminProject = (pid) => {
  const pr = projectOf(pid);
  return isSuperUser() || teamCanManage() || !!(pr && currentUser && pr.creator_id === currentUser.userId);
};
const taskCanCreate = () => teamCanManage() || (db.projects || []).some(p => canManageProject(p.project_id));
const ROLE_TXT_PROJECT = { super:'超级管理员', owner:'项目负责人', admin:'项目管理员', member:'项目成员', '':'非项目成员' };
const chatCanAdmin = (c) => isSuperUser() || !!(c && c.chat_type === 'group' && (
  c.owner_id === currentUser.userId || (c.admins || []).includes(currentUser.userId) ||
  (c.kind === 'team' && teamCanManage()) || (c.kind === 'project' && canManageProject(c.project_id))
));
/* 系统自动大群（团队大群 / 项目群）：成员与名称随团队、项目自动同步，不可手动改人/退出/解散 */
const chatIsSystem = (c) => !!(c && c.kind);
const CHAT_KIND_LABEL = { team:'团队大群', project:'项目群' };

const $ = s => document.querySelector(s), $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const THEMES = [
  { id:'light',    name:'明亮白', side:'#ffffff', card:'#f4f6fa', line:'#dbe1ec', accent:'#3b6ef5' },
  { id:'dark',     name:'深邃黑', side:'#171a21', card:'#1a1d25', line:'#3a4150', accent:'#5b8cff' },
  { id:'midnight', name:'午夜蓝', side:'#0d1729', card:'#101a2e', line:'#25334d', accent:'#4f9dff' },
  { id:'ocean',    name:'海洋蓝', side:'#ffffff', card:'#eef7ff', line:'#cbdfef', accent:'#0b78d0' },
  { id:'forest',   name:'森林绿', side:'#ffffff', card:'#f0f7f2', line:'#cfe2d7', accent:'#1f9d63' },
  { id:'sunset',   name:'暖阳橙', side:'#fffdfa', card:'#fdf6ee', line:'#e8d5c2', accent:'#e0782f' }
];
const DEFAULT_PREFS = { theme:'light', fontSize:'normal', compact:false, sidebarCollapsed:false, animations:true, defaultPage:'dashboard', notifyTask:true, notifyCommunity:true, notifyMention:true, notifyChat:true, notifySeenTs:0 };
let prefs = loadPrefs();

/* ================= 通用工具 ================= */
function loadPrefs() { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('cospace_prefs') || '{}') }; } catch (e) { return { ...DEFAULT_PREFS }; } }
function persistPrefs(sync) {
  localStorage.setItem('cospace_prefs', JSON.stringify(prefs));
  if (sync !== false && currentUser) API.savePrefs(prefs).catch(() => {});
}
function applyPrefs() {
  document.body.dataset.theme = prefs.theme;
  document.documentElement.style.setProperty('--fs', prefs.fontSize === 'small' ? '13px' : prefs.fontSize === 'large' ? '16px' : '14px');
  document.body.classList.toggle('compact', !!prefs.compact);
  document.body.classList.toggle('no-anim', !prefs.animations);
  document.body.classList.toggle('sb-collapsed', !!prefs.sidebarCollapsed);
  const btn = $('#theme-btn'); if (btn) btn.textContent = prefs.theme === 'light' ? '◐' : prefs.theme === 'dark' ? '☾' : '◑';
}
function setPref(key, val, rerender) { prefs[key] = val; persistPrefs(); applyPrefs(); if (rerender) renderSettings(); }
function togglePref(key, el) { prefs[key] = !prefs[key]; if (el) el.classList.toggle('on', prefs[key]); persistPrefs(); applyPrefs(); }
function setTheme(id) { prefs.theme = id; persistPrefs(); applyPrefs(); closeThemeMenu(); if (currentPage === 'settings') renderSettings(); toast('已切换主题：' + (THEMES.find(t => t.id === id) || {}).name); }
function toggleSidebar(force) {
  prefs.sidebarCollapsed = typeof force === 'boolean' ? force : !prefs.sidebarCollapsed;
  persistPrefs(); applyPrefs();
  if (currentPage === 'settings') renderSettings();
  toast(prefs.sidebarCollapsed ? '侧边栏已收起 · Ctrl+B 可展开' : '侧边栏已展开');
}

function toast(msg, type) { const t = $('#toast'); t.textContent = msg; t.className = 'toast ' + (type || ''); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2400); }
function loading(on) { $('#loading').classList.toggle('hidden', !on); }
/* 未读通知：只有"比上次查看时间更新"的未读才算红点，看到即消 */
function unseenNotifs() {
  const seen = prefs.notifySeenTs || 0;
  return (db.notifications || []).filter(n => n.is_read === 0 && (n.ts || 0) > seen);
}
function chatUnreadTotal() { return (db.chats || []).reduce((a, c) => a + (c.unread || 0), 0); }
function updateBadge() {
  const n = unseenNotifs().length, b = $('#nav-badge');
  if (b) { b.textContent = n > 99 ? '99+' : n; b.style.display = n ? '' : 'none'; }
  const cu = chatUnreadTotal(), cb = $('#chat-badge');
  if (cb) { cb.textContent = cu > 99 ? '99+' : cu; cb.style.display = cu ? '' : 'none'; }
}
function users() { return db.users || []; }
function userName(id) { const u = users().find(u => u.user_id === id); return u ? u.name : '未知'; }
function userColor(id) { const u = users().find(u => u.user_id === id); return u ? u.color : 'var(--primary)'; }
function avatar(id, cls) { return `<div class="avatar ${cls || ''}" style="background:${userColor(id)}">${esc((userName(id) || '?').slice(-1))}</div>`; }
function todayStr() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function isOverdue(t) { return t.status !== '已完成' && t.deadline && t.deadline < todayStr(); }
function fmtDate(d) { return d ? String(d).slice(5) : '—'; }
function emptyState(t) { return `<div class="empty-state">${t}</div>`; }
function ic(name, cls) { return `<svg class="ic ${cls || ''}"><use href="#i-${name}"/></svg>`; }
function mentionHtml(text) {
  return esc(text).replace(/@([\u4e00-\u9fa5A-Za-z0-9_]{2,12})/g, '<span class="mention">@$1</span>');
}

async function refresh() {
  db = await API.bootstrap();
  if (db.user) currentUser = db.user;
  currentTeamId = db.currentTeamId || '';
  if (currentTeamId) localStorage.setItem('cospace_team', currentTeamId); else localStorage.removeItem('cospace_team');
  if (db.kbs.length && !db.kbs.find(k => k.kb_id === activeKb)) activeKb = db.kbs[0].kb_id;
  if (db.circles.length && !db.circles.find(c => c.circle_id === activeCircle)) activeCircle = db.circles[0].circle_id;
  if (!foldersInit) { foldersInit = true; db.folders.forEach(f => { if (db.folders.some(x => x.parent_id === f.folder_id)) expandedFolders.add(f.folder_id); }); }
  paintUserChrome(); paintTeamBar();
  updateBadge();
  try { stats = await API.stats(); } catch (e) {}
}

/* ================= 多团队：切换 / 新建 / 团队管理 ================= */
function paintTeamBar() {
  const sel = $('#team-select'); if (!sel) return;
  /* 只展示自己已加入（创建者或成员）的团队，未加入的团队在超管控制台中管理 */
  const teams = (db.teams || []).filter(t => !currentUser || !Array.isArray(t.members) || t.members.includes(currentUser.userId));
  sel.innerHTML = teams.length
    ? teams.map(t => `<option value="${t.team_id}" ${t.team_id === currentTeamId ? 'selected' : ''}>${esc(t.name)}${t.canManage ? ' · 管理员' : ''}</option>`).join('')
    : '<option value="">尚未加入团队</option>';
  sel.disabled = !teams.length;
  sel.onchange = () => switchTeam(sel.value);
  const add = $('#team-add-btn'); if (add) add.onclick = newTeam;
}
async function switchTeam(id) {
  if (!id || id === currentTeamId) return;
  try {
    loading(true);
    await API.switchTeam(id);
    currentTeamId = id; activeKb = ''; activeCircle = ''; activeChat = null; chatMessages = []; lastMsgTs = 0; activeProject = '全部'; foldersInit = false; expandedFolders = new Set();
    stopChatPoll();
    await refresh();
    goto(currentPage === 'teams' ? 'teams' : currentPage);
    toast('已切换到团队「' + ((db.team || {}).name || '') + '」');
  } catch (e) { toast(e.message, 'error'); }
  finally { loading(false); }
}
function newTeam() {
  openModal('新建团队', `<label>团队名称</label><input id="m-name" placeholder="如：2026 产品研发组" maxlength="40">
    <label>团队说明（可选）</label><input id="m-desc" placeholder="这个团队负责什么">
    <p class="muted" style="margin-top:10px;font-size:12px">你将成为该团队的创建者，拥有团队与项目的管理权限，可在团队内继续添加项目与成员。</p>`, async () => {
    const name = $('#m-name').value.trim(); if (!name) { toast('请输入团队名称'); return false; }
    try {
      const r = await API.createTeam(name, $('#m-desc').value.trim());
      await API.switchTeam(r.teamId);
      currentTeamId = r.teamId; activeKb = ''; activeCircle = ''; activeChat = null; activeProject = '全部';
      await refresh(); goto('teams'); toast('团队已创建');
    } catch (e) { toast(e.message, 'error'); return false; }
  }, '创建团队');
}
const TEAM_ROLE_LABEL = { super:'超级管理员', owner:'团队负责人', admin:'团队管理员', member:'普通成员' };
function renderTeams() {
  if (!db.team) {
    $('#page-container').innerHTML = `<div class="page-head"><div><h2>团队管理</h2><p>多团队隔离：团队下的项目、任务、文档、圈子、群聊互不干扰</p></div><button class="btn primary" onclick="newTeam()">＋ 新建团队</button></div>${emptyState('你还没有加入任何团队。可以新建一个团队，或联系团队管理员把你加入他们的团队。')}`;
    return;
  }
  const t = db.team, myRole = t.myRole, can = t.canManage;
  const sup = isSuperUser(), ownerActor = sup || myRole === 'owner';
  const members = (t.members || []).map(id => (db.users || []).find(u => u.user_id === id) || { user_id:id, name:'未知', account:'', color:'#6b7688' });
  const admins = t.admins || [], duties = t.duties || {};
  const memberRows = members.map(u => {
    const role = u.user_id === t.owner_id ? 'owner' : (admins.includes(u.user_id) ? 'admin' : 'member');
    const isMeU = u.user_id === currentUser.userId;
    const duty = duties[u.user_id] || u.title || '';
    const canSetAdm = can && ownerActor && role !== 'owner' && !isMeU && u.role !== 'super';
    const canKickU = can && role !== 'owner' && !isMeU && (role !== 'admin' || ownerActor);
    return `<div class="team-mrow clickable" onclick="openMemberWork('${u.user_id}')" title="点击查看 TA 的工作明细">
      <div class="avatar" style="background:${esc(u.color || '#6b7688')}">${esc((u.name || '?').slice(-1))}</div>
      <div class="tm-info"><b>${esc(u.name)} ${isMeU ? '<span class="tag gray">我</span>' : ''}${u.role === 'super' ? ' <span class="tag orange">超管</span>' : ''}</b>
        <small>@${esc(u.account || '')} · 分工：${duty ? esc(duty) : '未设置'}</small></div>
      <span class="role-pill ${role === 'member' ? 'member' : ''}">${TEAM_ROLE_LABEL[role]}</span>
      <div class="tm-acts">
        <span class="tm-hint">工作明细 ›</span>
        ${can ? `<button class="btn ghost sm" onclick="event.stopPropagation();editMemberDuty('${u.user_id}')">分工</button>` : ''}
        ${canSetAdm ? `<button class="btn ghost sm" onclick="event.stopPropagation();toggleTeamAdmin('${u.user_id}')">${role === 'admin' ? '撤销管理员' : '设为管理员'}</button>` : ''}
        ${canKickU ? `<button class="btn ghost sm" onclick="event.stopPropagation();kickTeamMember('${u.user_id}')">移出</button>` : ''}
      </div></div>`;
  }).join('');
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>团队管理</h2><p>每个团队拥有独立的项目、任务、文档、社区与群聊；当前团队：<b>${esc(t.name)}</b></p></div>
      <div class="btn-row"><button class="btn primary" onclick="newTeam()">＋ 新建团队</button></div></div>
    <div class="card team-hero">
      <div class="team-hero-top">
        <div class="th-info">
          <div class="th-title"><h3>${esc(t.name)}</h3><span class="role-pill ${myRole === 'member' ? 'member' : ''}">${TEAM_ROLE_LABEL[myRole] || '团队成员'}</span></div>
          <p class="muted">${t.desc ? esc(t.desc) : '暂无团队简介'}</p>
        </div>
        <div class="btn-row">
          ${can ? `<button class="btn ghost" onclick="editTeamInfo()">编辑团队</button>` : ''}
          ${ownerActor ? `<button class="btn danger" onclick="deleteTeam()">删除团队</button>` : ''}
        </div>
      </div>
      <div class="team-kpis">
        <div><b>${members.length}</b><span>团队成员</span></div>
        <div><b>${admins.length + 1}</b><span>管理角色</span></div>
        <div><b>${(db.projects || []).length}</b><span>团队项目</span></div>
        <div><b>${db.tasks.length}</b><span>任务总量</span></div>
        <div><b>${db.documents.length}</b><span>文档总量</span></div>
      </div>
    </div>
    <div class="card invite-card">
      <div class="section-title">团队邀请码
        ${can ? `<button class="btn ghost sm" onclick="resetTeamInvite()">重新生成</button>` : '<span class="tag gray">仅管理员可重置</span>'}</div>
      <div class="invite-box">
        <code id="team-invite-code">${esc(t.invite_code || '—')}</code>
        <button class="btn ghost sm" onclick="copyTeamInvite()">复制邀请码</button>
        <span class="muted">新成员在注册第 2 步选择「加入已有团队」并输入此 6 位邀请码，即可加入本团队（普通成员身份）。</span>
      </div>
    </div>
    <div class="card perm-card">
      <div class="section-title">多级权限体系 <span class="tag ${can ? 'blue' : 'gray'}">我的角色：${TEAM_ROLE_LABEL[myRole] || '团队成员'}</span></div>
      <div class="perm-grid">
        <div class="perm-item"><b>① 站点级</b><span>超级管理员：账号治理、超管控制台全站总览、数据导出与操作日志。</span></div>
        <div class="perm-item"><b>② 团队级</b><span>团队负责人：管理团队、任免团队管理员、删除团队；团队管理员：改信息、加/移普通成员、建项目；团队成员：参与协作。</span></div>
        <div class="perm-item"><b>③ 项目级</b><span>项目负责人：任免项目管理员、删除项目；项目管理员：改项目、管成员、建/审任务、管项目群；项目成员：领取/提交任务。</span></div>
        <div class="perm-item"><b>④ 群组级</b><span>自建群：群主 &gt; 群管理员 &gt; 成员；团队大群 / 项目群：只读同步，管理权随团队、项目角色自动派生。</span></div>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="section-title">团队成员（${members.length}）
        <span class="title-hint">点击成员名片查看工作明细</span>
        ${can ? `<button class="btn ghost sm" onclick="addTeamMember()">＋ 添加成员</button>` : '<span class="tag gray">仅团队负责人 / 管理员可管理</span>'}</div>
      <div class="team-members">${memberRows}</div>
    </div>`;
}
/* V5.4：设置成员在团队内的分工 / 岗位（团队负责人与管理员可操作） */
function editMemberDuty(uid) {
  const t = db.team; if (!t) return;
  if (!teamCanManage() && !isSuperUser()) { toast('只有团队负责人或管理员可以设置成员分工', 'error'); return; }
  const u = (db.users || []).find(x => x.user_id === uid) || {};
  const cur = ((t.duties || {})[uid] || u.title || '');
  openModal('设置成员分工 · ' + (u.name || ''), `<label>分工 / 岗位（在本团队内显示）</label>
    <input id="m-duty" maxlength="30" value="${esc(cur)}" placeholder="如：前端开发、测试验收、文档撰写">
    <p class="muted" style="margin-top:8px;font-size:12px">分工按团队独立保存，仅影响当前团队「${esc(t.name)}」；留空表示不设置。成员在邀请加入或创建账号时也可直接填写分工。</p>`, async () => {
    try {
      await API.setTeamDuty(t.team_id, uid, ($('#m-duty').value || '').trim());
      await refresh();
      if (currentPage === 'teams') renderTeams(); else if (currentPage === 'members') await renderMembers();
      toast('分工已保存');
    } catch (e) { toast(e.message, 'error'); return false; }
  }, '保存分工');
}
function editTeamInfo() {
  const t = db.team;
  openModal('编辑团队', `<label>团队名称</label><input id="m-name" value="${esc(t.name)}" maxlength="40">
    <label>团队说明</label><input id="m-desc" value="${esc(t.desc || '')}">`, async () => {
    const name = $('#m-name').value.trim(); if (!name) { toast('团队名称不能为空'); return false; }
    await API.updateTeam(t.team_id, { name, desc: $('#m-desc').value.trim() });
    await refresh(); renderTeams(); toast('团队信息已保存');
  }, '保存');
}
async function deleteTeam() {
  const t = db.team;
  if (!confirm(`删除团队「${t.name}」会同时删除其下所有项目、任务、文档、圈子与群聊，且不可恢复，确定继续？`)) return;
  try { await API.deleteTeam(t.team_id); currentTeamId = ''; localStorage.removeItem('cospace_team'); activeKb = ''; activeCircle = ''; activeChat = null; await refresh(); goto('teams'); toast('团队已删除'); }
  catch (e) { toast(e.message, 'error'); }
}
async function toggleTeamAdmin(uid) {
  const t = db.team, isAdm = (t.admins || []).includes(uid);
  try { await API.setTeamAdmin(t.team_id, uid, isAdm ? 'remove' : 'add'); await refresh(); renderTeams(); toast(isAdm ? '已取消团队管理员' : '已设为团队管理员'); }
  catch (e) { toast(e.message, 'error'); }
}
async function kickTeamMember(uid) {
  const t = db.team; const u = (db.users || []).find(x => x.user_id === uid) || {};
  if (!confirm(`将「${u.name || '该成员'}」移出团队「${t.name}」？其在该团队项目中的成员身份也会被移除。`)) return;
  try { await API.removeTeamMember(t.team_id, uid); await refresh(); renderTeams(); toast('已移出团队'); }
  catch (e) { toast(e.message, 'error'); }
}
function copyTeamInvite() {
  const code = (db.team && db.team.invite_code) || '';
  if (!code) return;
  const done = () => toast('邀请码已复制：' + code);
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done).catch(() => { toast('邀请码：' + code); });
  else { try { const ta = document.createElement('textarea'); ta.value = code; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done(); } catch (e) { toast('邀请码：' + code); } }
}
async function resetTeamInvite() {
  if (!db.team) return;
  if (!confirm('重新生成邀请码后，旧邀请码立即失效，确定继续？')) return;
  try { await API.resetTeamInvite(db.team.team_id); await refresh(); renderTeams(); toast('邀请码已重新生成'); }
  catch (e) { toast(e.message, 'error'); }
}
function addTeamMember() {
  openModal('添加成员到团队', `<label>成员账号</label><input id="m-account" placeholder="输入对方登录账号，如 memberB">
    <label>分工 / 岗位（可选）</label><input id="m-duty" maxlength="30" placeholder="如：前端开发、后端开发、测试验收">
    <p class="muted" style="margin-top:8px;font-size:12px">仅能添加已在系统中存在的账号；新账号由超级管理员在「成员管理」中创建。分工将显示在本团队成员名片中，加入后可随时修改。</p>`, async () => {
    const account = $('#m-account').value.trim(); if (!account) { toast('请输入账号'); return false; }
    const duty = ($('#m-duty').value || '').trim();
    try {
      const r = await API.lookupUser(account);
      await API.addTeamMembers(db.team.team_id, [r.user.user_id], duty);
      await refresh(); renderTeams(); toast(duty ? '已加入团队并设置分工' : '已加入团队');
    } catch (e) { toast(e.message, 'error'); return false; }
  }, '添加');
}

/* ================= 登录 / 注册 ================= */
let authMode = 'login';
let regResult = null;
let accountChecked = { acc:'', available:false, reason:'' };
let accountCheckTimer = null;
const REG_ACC_RE = /^[a-zA-Z][a-zA-Z0-9_]{2,19}$/;

function showAuthError(msg) { const el = $('#login-error'); if (!el) return; el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
function authFieldErr(id, msg) { const el = $('#' + id); if (!el) return; el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
function initLogin() {
  $('#tab-login').onclick = () => setAuth('login');
  $('#tab-register').onclick = () => setAuth('register');
  $('#to-register').onclick = () => setAuth('register');
  $('#to-login').onclick = () => setAuth('login');
  $('#login-form').addEventListener('submit', doLogin);
  $('#login-account').addEventListener('input', () => showAuthError(''));
  $('#login-password').addEventListener('input', () => showAuthError(''));
  document.querySelectorAll('.pwd-eye').forEach(btn => {
    btn.onclick = () => {
      const inp = $('#' + btn.dataset.target); if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? '隐藏' : '显示';
      btn.classList.toggle('on', show);
    };
  });
  /* 演示账号一键填充 */
  document.querySelectorAll('.demo-chip').forEach(chip => {
    chip.onclick = () => {
      if (authMode !== 'login') setAuth('login');
      $('#login-account').value = chip.dataset.acc;
      $('#login-password').value = '123456';
      showAuthError(''); $('#login-btn').focus();
    };
  });
  /* 注册流程事件 */
  const regName = $('#reg-name'), regAcc = $('#reg-account'), regPwd = $('#reg-password'), regPwd2 = $('#reg-password2');
  regName.addEventListener('input', () => authFieldErr('err-name', ''));
  regAcc.addEventListener('input', () => {
    authFieldErr('err-step1', ''); accountChecked = { acc:'', available:false, reason:'' };
    const v = regAcc.value.trim();
    const hint = $('#hint-account');
    clearTimeout(accountCheckTimer);
    if (!v) { hint.textContent = '用于登录，注册后不可修改'; hint.className = 'field-hint'; return; }
    if (!REG_ACC_RE.test(v)) { hint.textContent = '账号需以字母开头，3-20 位字母、数字或下划线'; hint.className = 'field-hint bad'; return; }
    hint.textContent = '正在检查账号是否可用…'; hint.className = 'field-hint';
    accountCheckTimer = setTimeout(async () => {
      try {
        const r = await API.checkAccount(v);
        if (regAcc.value.trim() !== v) return;
        accountChecked = { acc:v, available:!!r.available, reason:r.reason || '' };
        hint.textContent = r.available ? '✓ 账号可用' : ('✗ ' + (r.reason || '该账号不可用'));
        hint.className = 'field-hint ' + (r.available ? 'ok' : 'bad');
      } catch (e) { /* 网络异常时留到下一步再校验 */ }
    }, 350);
  });
  regPwd.addEventListener('input', () => { paintPwdStrength(regPwd.value); authFieldErr('err-step1', ''); });
  regPwd2.addEventListener('input', () => authFieldErr('err-password2', ''));
  $('#reg-next-1').onclick = regNextStep1;
  $('#reg-next-2').onclick = doRegister;
  $('#reg-back-2').onclick = () => regGoto(1);
  $('#reg-enter').onclick = enterFromRegister;
  [regName, regAcc, regPwd, regPwd2].forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); regNextStep1(); } }));
  document.querySelectorAll('input[name="reg-team-mode"]').forEach(r => r.addEventListener('change', regTeamModeChanged));
  $('#reg-team-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doRegister(); } });
  $('#reg-invite-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); authFieldErr('err-step2', ''); });
  $('#reg-invite-code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doRegister(); } });
  $('#reg-team-name').addEventListener('input', () => authFieldErr('err-step2', ''));

  $('#logout-btn').onclick = async () => {
    await API.logout(); currentUser = null; profileData = null;
    $('#main-view').classList.add('hidden'); $('#login-view').classList.remove('hidden');
    setAuth('login'); toast('已退出登录');
  };
}
function setAuth(mode) {
  authMode = mode;
  $('#tab-login').classList.toggle('active', mode === 'login');
  $('#tab-register').classList.toggle('active', mode === 'register');
  $('#login-form').classList.toggle('hidden', mode !== 'login');
  $('#reg-form').classList.toggle('hidden', mode !== 'register');
  showAuthError('');
  if (mode === 'register') { regResult = null; regGoto(1); }
}
function paintPwdStrength(v) {
  let s = 0;
  if (v.length >= 6) s = 1;
  if (v.length >= 10) s += 1;
  if (/[a-zA-Z]/.test(v) && /\d/.test(v)) s += 1;
  if (/[^a-zA-Z0-9]/.test(v)) s += 1;
  s = v ? Math.max(1, Math.min(3, s)) : 0;
  const bars = document.querySelector('.pwd-bars');
  if (bars) bars.dataset.score = s;
  const tip = $('#pwd-tip');
  if (tip) { tip.textContent = s === 0 ? '密码强度' : (s === 1 ? '强度：弱（建议 8 位以上并混合字母数字）' : (s === 2 ? '强度：中' : '强度：强')); tip.className = 'pwd-tip s' + s; }
}
function regTeamModeChanged() {
  const m = (document.querySelector('input[name="reg-team-mode"]:checked') || {}).value || 'create';
  $('#reg-team-create').classList.toggle('hidden', m !== 'create');
  $('#reg-team-join').classList.toggle('hidden', m !== 'join');
  authFieldErr('err-step2', '');
  const btn = $('#reg-next-2'); if (btn) btn.textContent = m === 'none' ? '创建账号' : (m === 'join' ? '创建账号并加入团队' : '创建账号并创建团队');
}
function regGoto(n) {
  [1,2,3].forEach(i => { const el = $('#reg-step-' + i); if (el) el.classList.toggle('hidden', i !== n); });
  document.querySelectorAll('#reg-form .step').forEach(el => {
    const s = Number(el.dataset.step);
    el.classList.toggle('active', s === n);
    el.classList.toggle('done', s < n);
  });
  const sw = $('#reg-switch-login'); if (sw) sw.classList.toggle('hidden', n === 3);
  if (n === 2) {
    const tn = $('#reg-team-name');
    if (tn && !tn.value.trim()) { const nm = $('#reg-name').value.trim(); tn.value = nm ? nm + ' 的团队' : ''; }
    regTeamModeChanged();
  }
}
async function regNextStep1() {
  const name = $('#reg-name').value.trim(), account = $('#reg-account').value.trim(), pwd = $('#reg-password').value, pwd2 = $('#reg-password2').value;
  authFieldErr('err-name', ''); authFieldErr('err-password2', ''); authFieldErr('err-step1', '');
  if (name.length < 2 || name.length > 20) { authFieldErr('err-name', '请输入 2-20 个字符的姓名'); $('#reg-name').focus(); return; }
  if (!REG_ACC_RE.test(account)) { authFieldErr('err-step1', '账号需以字母开头，长度 3-20 位，仅可包含字母、数字和下划线'); $('#reg-account').focus(); return; }
  if (pwd.length < 6) { authFieldErr('err-step1', '密码长度至少 6 位'); $('#reg-password').focus(); return; }
  if (pwd2 !== pwd) { authFieldErr('err-password2', '两次输入的密码不一致'); $('#reg-password2').focus(); return; }
  const btn = $('#reg-next-1'); const old = btn.textContent; btn.disabled = true; btn.textContent = '检查账号中…';
  try {
    if (accountChecked.acc !== account || !accountChecked.available) {
      const r = await API.checkAccount(account);
      accountChecked = { acc:account, available:!!r.available, reason:r.reason || '' };
    }
    if (!accountChecked.available) { authFieldErr('err-step1', accountChecked.reason || '该账号不可用'); return; }
    regGoto(2);
  } catch (e) { authFieldErr('err-step1', e.message || '账号检查失败，请重试'); }
  finally { btn.disabled = false; btn.textContent = old; }
}
async function doRegister() {
  const mode = (document.querySelector('input[name="reg-team-mode"]:checked') || {}).value || 'create';
  const teamName = $('#reg-team-name').value.trim();
  const inviteCode = $('#reg-invite-code').value.trim().toUpperCase();
  authFieldErr('err-step2', '');
  const extra = {};
  if (mode === 'create') {
    if (!teamName) { authFieldErr('err-step2', '请输入团队名称'); $('#reg-team-name').focus(); return; }
    if (teamName.length > 40) { authFieldErr('err-step2', '团队名称不能超过 40 字'); return; }
    extra.teamName = teamName;
  } else if (mode === 'join') {
    if (!/^[A-Z0-9]{6}$/.test(inviteCode)) { authFieldErr('err-step2', '请输入 6 位团队邀请码'); $('#reg-invite-code').focus(); return; }
    extra.inviteCode = inviteCode;
  }
  const btn = $('#reg-next-2'); const old = btn.textContent; btn.disabled = true; btn.textContent = '正在创建账号…';
  try {
    const d = await API.register($('#reg-name').value.trim(), $('#reg-account').value.trim(), $('#reg-password').value, extra);
    regResult = { token:d.token, user:d.user, team:d.team || null, mode };
    const team = regResult.team, u = regResult.user;
    let roleText = '普通用户（暂未加入团队）', teamText = '暂未加入团队';
    if (team) {
      teamText = team.name + (team.myRole === 'owner' ? '（你是团队创建者）' : '（你是团队成员）');
      roleText = team.myRole === 'owner' ? '团队创建者 / 团队管理员' : '普通用户 / 团队成员';
    }
    $('#reg-summary').innerHTML = `
      <div class="sum-row"><span>姓名</span><b>${esc(u.name)}</b></div>
      <div class="sum-row"><span>登录账号</span><b>${esc(u.account)}</b></div>
      <div class="sum-row"><span>密码</span><b>••••••（注册时设置，请牢记）</b></div>
      <div class="sum-row"><span>身份</span><b>${roleText}</b></div>
      <div class="sum-row"><span>当前团队</span><b>${esc(teamText)}</b></div>
      ${team && team.myRole === 'owner' ? `<div class="sum-row"><span>团队邀请码</span><b class="sum-code">${esc(team.invite_code || '')}</b></div><div class="sum-tip">把这个邀请码发给同事，他们注册时选择「加入已有团队」即可直接进入你的团队。</div>` : ''}`;
    regGoto(3);
  } catch (e) { authFieldErr('err-step2', e.message || '注册失败，请重试'); }
  finally { btn.disabled = false; btn.textContent = old; }
}
function enterFromRegister() {
  if (!regResult) { setAuth('login'); return; }
  API.setSession(regResult.token);
  localStorage.removeItem('cospace_team');
  currentUser = regResult.user;
  regResult = null;
  enterApp();
  toast('欢迎加入协作空间，' + currentUser.name);
}
async function doLogin(e) {
  if (e && e.preventDefault) e.preventDefault();
  const account = $('#login-account').value.trim(), password = $('#login-password').value;
  if (!account) return showAuthError('请输入账号');
  if (!password) return showAuthError('请输入密码');
  showAuthError('');
  const btn = $('#login-btn'); const old = btn.textContent; btn.disabled = true; btn.textContent = '登录中…';
  try {
    currentUser = await API.login(account, password);
    enterApp();
  } catch (err) { showAuthError(err.message || '登录失败'); }
  finally { btn.disabled = false; btn.textContent = old; }
}
async function autoLogin() { if (!API.token) return null; try { return await API.me(); } catch (e) { return null; } }

function enterApp() {
  $('#login-view').classList.add('hidden'); $('#main-view').classList.remove('hidden');
  if (!localStorage.getItem('cospace_prefs') && currentUser.preferences && Object.keys(currentUser.preferences).length) {
    prefs = { ...DEFAULT_PREFS, ...currentUser.preferences }; applyPrefs();
  }
  paintUserChrome();
  refresh().then(() => goto(prefs.defaultPage || 'dashboard')).catch(e => toast(e.message, 'error'));
}
function paintUserChrome() {
  if (!currentUser) return;
  const sup = currentUser.role === 'super';
  const roleText = sup ? '超级管理员' : (teamCanManage() ? '团队管理员' : '普通用户');
  $('#role-tag').textContent = roleText;
  const rt = $('#role-tag'); if (rt) rt.title = sup ? '全站唯一超级管理员：负责账号与全局系统管理' : (teamCanManage() ? '你被设为当前团队的管理员，可管理本团队与团队内群聊' : '普通用户：可参与所在团队的项目、文档与群组，创建自己的团队后可管理该团队');
  $('#user-mini').innerHTML = avatar(currentUser.userId) + `<div class="info"><b>${esc(currentUser.name)}</b><small>${roleText}${db.team ? ' · ' + esc(db.team.name) : ''} · 查看主页</small></div>`;
  const ta = $('#top-avatar');
  ta.textContent = currentUser.name.slice(-1); ta.style.background = currentUser.color || 'var(--primary)';
  ta.title = currentUser.name + ' · 个人主页';
  const sysNav = document.querySelector('.nav-item[data-page="system"]');
  if (sysNav) sysNav.style.display = sup ? '' : 'none';
}

/* ================= 导航 ================= */
$$('.nav-item').forEach(item => item.onclick = () => goto(item.dataset.page));
function goto(page) {
  if (currentPage === 'chat' && page !== 'chat') stopChatPoll();
  currentPage = page;
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === page));
  const map = { dashboard:renderDashboard, docs:renderDocs, tasks:renderTasks, chat:renderChat, circles:renderCircles, teams:renderTeams, members:renderMembers, recycle:renderRecycle, system:renderSystem, notifications:renderNotifications, settings:renderSettings, profile:renderProfile };
  (map[page] || renderDashboard)();
}

/* ================= 模态框 ================= */
function openModal(title, bodyHtml, onOk, okText) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  $('#modal-ok').textContent = okText || '确定';
  $('#modal-ok').classList.toggle('hidden', !onOk);
  $('#modal-cancel').textContent = onOk ? '取消' : '关闭';
  $('#modal-mask').classList.remove('hidden');
  $('#modal-ok').onclick = async () => {
    try { if (!onOk || await onOk() !== false) $('#modal-mask').classList.add('hidden'); }
    catch (e) { toast(e.message, 'error'); }
  };
}
function closeModal() { $('#modal-mask').classList.add('hidden'); }
$('#modal-close').onclick = closeModal;
$('#modal-cancel').onclick = closeModal;
$('#modal-mask').onclick = e => { if (e.target === $('#modal-mask')) closeModal(); };
$('#lightbox').onclick = () => $('#lightbox').classList.add('hidden');
function lightbox(src) { $('#lightbox-img').src = src; $('#lightbox').classList.remove('hidden'); }
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeModal(); closeThemeMenu(); $('#hover-preview').classList.add('hidden'); $('#lightbox').classList.add('hidden'); }
});

/* ================= 主题菜单 ================= */
function themeCardsHtml() {
  return THEMES.map(t => `<div class="theme-card ${prefs.theme === t.id ? 'active' : ''}" onclick="setTheme('${t.id}')">
    <div class="tp"><div class="l" style="background:${t.side}"></div><div class="r" style="background:${t.card}">
      <div style="height:9px;background:${t.accent};width:55%;margin:8px 6px 4px;border-radius:3px"></div>
      <div style="height:5px;background:${t.line};width:78%;margin:0 6px 4px;border-radius:2px"></div>
      <div style="height:5px;background:${t.line};width:60%;margin:0 6px;border-radius:2px"></div>
    </div></div><small>${t.name}</small></div>`).join('');
}
function openThemeMenu() {
  const m = $('#theme-menu');
  m.innerHTML = `<h5>选择主题（共 ${THEMES.length} 套）</h5><div class="theme-cards">${themeCardsHtml()}</div>
    <div class="tm-foot" onclick="closeThemeMenu();goto('settings')">前往设置查看更多外观选项 →</div>`;
  m.classList.remove('hidden');
}
function closeThemeMenu() { $('#theme-menu').classList.add('hidden'); }
$('#theme-btn').onclick = e => { e.stopPropagation(); $('#theme-menu').classList.contains('hidden') ? openThemeMenu() : closeThemeMenu(); };
document.addEventListener('click', e => { if (!e.target.closest('.theme-wrap')) closeThemeMenu(); });

/* ================= 工作台 · 模块预览 ================= */
function statCard(icon, label, val, color, onclick) {
  return `<div class="stat-card ${onclick ? 'clickable' : ''}" ${onclick ? `onclick="${onclick}"` : ''}><div class="stat-icon ${color}">${icon}</div><div><div class="stat-num">${val}</div><div class="stat-label">${label}</div></div></div>`;
}
function renderDashboard() {
  const myTasks = db.tasks.filter(t => t.owner_id === currentUser.userId);
  const pending = myTasks.filter(t => t.status === '进行中' || t.status === '待领取');
  const s = stats || { completionRate:0, docCount:db.documents.length, totalTasks:db.tasks.length, overdueTasks:0, doingTasks:0, doneTasks:0, trend:[] };
  const hour = new Date().getHours(), greet = hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const maxTrend = Math.max(1, ...(s.trend || []).map(x => x.tasks + x.posts));
  const unread = db.notifications.filter(n => n.is_read === 0).length;
  const myDone = myTasks.filter(t => t.status === '已完成').length;
  $('#page-container').innerHTML = `
    <div class="welcome"><div><h2>${greet}，${esc(currentUser.name)} 👋</h2><p>知识、任务与团队动态尽在掌握 · 数据实时来自服务器</p></div>
      <div class="quick-actions"><button onclick="quickNewDoc()">＋ 文档</button><button onclick="quickNewTask()">＋ 任务</button><button onclick="quickNewPost()">＋ 动态</button></div></div>
    <div class="grid cols-4">
      ${statCard(ic('doc'),'文档总数',s.docCount,'blue',"goto('docs')")}
      ${statCard(ic('task'),'任务总数',s.totalTasks,'amber',"goto('tasks')")}
      ${statCard(ic('check'),'完成率',s.completionRate+'%','green',"goto('tasks')")}
      ${statCard(ic('alert'),'逾期任务',s.overdueTasks,'red',"goto('tasks')")}
    </div>
    <div class="module-grid">
      <div class="module-card" onclick="goto('docs')" onmouseenter="showPreview(this,'docs')" onmouseleave="hidePreview()">
        <div class="mc-icon" style="background:var(--primary-soft);color:var(--primary)">${ic('doc','lg')}</div>
        <h4>文档知识</h4><p>知识库 · 文件夹分级 · Markdown · 收藏分享</p>
        <span class="mc-count">${s.docCount} 篇文档</span><span class="mc-arrow">→</span>
      </div>
      <div class="module-card" onclick="goto('tasks')" onmouseenter="showPreview(this,'tasks')" onmouseleave="hidePreview()">
        <div class="mc-icon" style="background:var(--warn-soft);color:var(--warn)">${ic('task','lg')}</div>
        <h4>任务协作</h4><p>看板 · 列表 · 日历 · 甘特 · 子任务</p>
        <span class="mc-count">${db.tasks.filter(t => t.status === '待领取').length} 个待领取 · ${pending.length} 个待办</span><span class="mc-arrow">→</span>
      </div>
      <div class="module-card" onclick="goto('chat')" onmouseenter="showPreview(this,'chat')" onmouseleave="hidePreview()">
        <div class="mc-icon" style="background:var(--primary-soft);color:var(--primary)">${ic('chat','lg')}</div>
        <h4>即时通讯</h4><p>群聊 · 私聊 · 图片 · @提醒 · 实时同步</p>
        <span class="mc-count">${(db.chats || []).length} 个会话 · ${chatUnreadTotal()} 条未读</span><span class="mc-arrow">→</span>
      </div>
      <div class="module-card" onclick="goto('circles')" onmouseenter="showPreview(this,'circles')" onmouseleave="hidePreview()">
        <div class="mc-icon" style="background:var(--ok-soft);color:var(--ok)">${ic('circle','lg')}</div>
        <h4>团队社区</h4><p>圈子 · 话题 · 点赞评论回复 · @提醒</p>
        <span class="mc-count">${db.posts.length} 条动态</span><span class="mc-arrow">→</span>
      </div>
      <div class="module-card" onclick="goto('notifications')" onmouseenter="showPreview(this,'notifications')" onmouseleave="hidePreview()">
        <div class="mc-icon" style="background:var(--danger-soft);color:var(--danger)">${ic('bell','lg')}</div>
        <h4>通知中心</h4><p>任务提醒 · 社区互动 · 未读消息</p>
        <span class="mc-count">${unread} 条未读</span><span class="mc-arrow">→</span>
      </div>
      <div class="module-card" onclick="goto('members')" onmouseenter="showPreview(this,'members')" onmouseleave="hidePreview()">
        <div class="mc-icon" style="background:var(--warn-soft);color:var(--warn)">${ic('users','lg')}</div>
        <h4>成员管理</h4><p>成员档案 · 角色岗位 · 项目分配 · 账号状态</p>
        <span class="mc-count">${(db.users || []).length} 位成员 · ${(db.projects || []).length} 个项目</span><span class="mc-arrow">→</span>
      </div>
    </div>
    <div class="grid cols-2" style="margin-top:18px">
      <div class="card stat-panel-card" onclick="goto('tasks')" onmouseenter="showPreview(this,'task-stats')" onmouseleave="hidePreview()"><div class="section-title">任务完成情况</div><div class="chart-row"><div class="donut" style="--pct:${s.completionRate}"><span>${s.completionRate}%</span></div>
        <div class="chart-legend"><div><i class="dot green"></i>已完成 ${s.doneTasks || 0}</div><div><i class="dot amber"></i>进行中 ${s.doingTasks || 0}</div><div><i class="dot gray"></i>待领取 ${s.totalTasks - (s.doneTasks || 0) - (s.doingTasks || 0)}</div><div><i class="dot red"></i>逾期 ${s.overdueTasks || 0}</div></div></div></div>
      <div class="card stat-panel-card" onclick="goto('tasks')" onmouseenter="showPreview(this,'trend')" onmouseleave="hidePreview()"><div class="section-title">近 7 天活动趋势</div><div class="bars">${(s.trend || []).map(d => `<div class="bar-col"><div class="bar" style="height:${Math.round((d.tasks + d.posts) / maxTrend * 100)}%"></div><em class="bar-val">任务 ${d.tasks} · 动态 ${d.posts}</em><small>${d.date.slice(5)}</small></div>`).join('')}</div></div>
    </div>
    <div class="grid cols-2" style="margin-top:18px">
      <div class="card stat-panel-card" onclick="gotoMyTasks()" onmouseenter="showPreview(this,'my-tasks')" onmouseleave="hidePreview()"><div class="section-title">我的任务 <span class="tag gray">${myDone}/${myTasks.length} 完成</span></div>${pending.length ? pending.slice(0, 5).map(taskRow).join('') : '<p class="muted">暂无待办，去任务模块领取一个吧</p>'}</div>
      <div class="card stat-panel-card" onclick="goto('circles')" onmouseenter="showPreview(this,'latest-posts')" onmouseleave="hidePreview()"><div class="section-title">最新动态</div>${db.posts.slice(0, 5).map(p => `<div class="list-row link-row" onclick="event.stopPropagation();gotoPostFromProfile('${p.circle_id}')" title="点击进入圈子">${avatar(p.user_id)}<span style="min-width:0"><b>${esc(userName(p.user_id))}</b> <span class="muted">${esc(String(p.content).slice(0, 26))}</span></span><span class="meta">${fmtDate(p.time)}</span></div>`).join('') || '<p class="muted">暂无动态</p>'}</div>
    </div>`;
}
function taskRow(t) {
  return `<div class="list-row"><span class="dot ${isOverdue(t) ? 'red' : t.status === '进行中' ? 'amber' : 'blue'}"></span><span class="link" onclick="event.stopPropagation();viewTask('${t.task_id}')">${esc(t.title)}</span><span class="tag ${t.status === '已完成' ? 'green' : t.status === '进行中' ? 'orange' : 'gray'}">${t.status}</span><span class="meta ${isOverdue(t) ? 'overdue' : ''}">${fmtDate(t.deadline)}</span></div>`;
}
function previewContent(key) {
  if (key === 'docs') {
    return `<h5>▤ 文档知识</h5>` +
      db.documents.slice(0, 4).map(d => `<div class="hp-row"><span class="tag blue">${esc(folderName(d.folder_id) || '根目录')}</span><span class="t">${esc(d.title)}</span></div>`).join('') +
      `<div class="hp-foot">共 ${db.documents.length} 篇 · 点击进入 →</div>`;
  }
  if (key === 'tasks') {
    const c = s => db.tasks.filter(t => t.status === s).length;
    return `<h5>☑ 任务协作</h5>
      <div class="hp-row"><span class="t">待领取</span><b>${c('待领取')}</b></div>
      <div class="hp-row"><span class="t">进行中</span><b>${c('进行中')}</b></div>
      <div class="hp-row"><span class="t">已完成</span><b>${c('已完成')}</b></div>
      <div class="hp-row"><span class="t" style="color:var(--danger)">已逾期</span><b style="color:var(--danger)">${db.tasks.filter(isOverdue).length}</b></div>
      <div class="hp-foot">点击进入任务看板 →</div>`;
  }
  if (key === 'circles') {
    return `<h5>◉ 团队社区</h5>` +
      db.posts.slice(0, 3).map(p => `<div class="hp-row"><span class="t"><b>${esc(userName(p.user_id))}</b>：${esc(String(p.content).slice(0, 22))}</span></div>`).join('') +
      `<div class="hp-foot">${db.circles.length} 个圈子 · 点击进入 →</div>`;
  }
  if (key === 'chat') {
    return `<h5>${ic('chat','sm')} 即时通讯</h5>` +
      ((db.chats || []).slice(0, 3).map(c => {
        const last = c.last;
        return `<div class="hp-row"><span class="t"><b>${esc(chatTitleOf(c))}</b>：${esc(last ? String(last.content || '[图片]').slice(0, 18) : '暂无消息')}</span>${c.unread ? `<b style="color:var(--danger)">${c.unread}</b>` : ''}</div>`;
      }).join('') || '<p class="muted">暂无会话</p>') +
      `<div class="hp-foot">${chatUnreadTotal()} 条未读 · 点击进入 →</div>`;
  }
  if (key === 'members') {
    return `<h5>${ic('users','sm')} 成员管理</h5>` +
      (db.users || []).slice(0, 4).map(u => `<div class="hp-row"><span class="t"><b>${esc(u.name)}</b> <span class="muted">${esc(u.title || (u.role === 'super' ? '超级管理员' : '普通用户'))}</span></span><span class="tag ${u.role === 'super' ? 'blue' : 'gray'}">${u.role === 'super' ? '超级管理员' : '普通用户'}</span></div>`).join('') +
      `<div class="hp-foot">${(db.users || []).length} 位成员 · 点击进入 →</div>`;
  }
  if (key === 'task-stats') {
    const total = (db.tasks || []).length, done = db.tasks.filter(t => t.status === '已完成').length,
      doing = db.tasks.filter(t => t.status === '进行中').length, wait = total - done - doing;
    return `<h5>☑ 任务完成情况</h5>
      <div class="hp-row"><span class="t">已完成</span><b style="color:var(--ok)">${done}</b></div>
      <div class="hp-row"><span class="t">进行中</span><b style="color:var(--warn)">${doing}</b></div>
      <div class="hp-row"><span class="t">待领取</span><b>${wait}</b></div>
      <div class="hp-row"><span class="t">已逾期</span><b style="color:var(--danger)">${db.tasks.filter(isOverdue).length}</b></div>
      <div class="hp-foot">点击查看任务看板 →</div>`;
  }
  if (key === 'trend') {
    const rows = (stats && stats.trend) ? stats.trend.map(d => `<div class="hp-row"><span class="t">${esc(String(d.date).slice(5))}</span><span>任务 <b>${d.tasks}</b> · 动态 <b>${d.posts}</b></span></div>`).join('') : '<p class="muted">暂无趋势数据</p>';
    return `<h5>▤ 近 7 天活动趋势</h5>${rows}<div class="hp-foot">点击查看任务看板 →</div>`;
  }
  if (key === 'my-tasks') {
    const uid = (currentUser && (currentUser.userId || currentUser.user_id)) || '';
    const mine = (db.tasks || []).filter(t => t.owner_id === uid && t.status !== '已完成');
    return `<h5>☑ 我的任务</h5>` + (mine.slice(0, 4).map(t => `<div class="hp-row"><span class="dot ${isOverdue(t) ? 'red' : 'amber'}"></span><span class="t">${esc(t.title)}</span></div>`).join('') || '<p class="muted">暂无待办，去任务模块领取一个吧</p>') + `<div class="hp-foot">${mine.length} 项待办 · 点击进入 →</div>`;
  }
  if (key === 'latest-posts') {
    return `<h5>◉ 最新动态</h5>` + (db.posts.slice(0, 4).map(p => `<div class="hp-row"><b>${esc(userName(p.user_id))}</b><span class="t">${esc(String(p.content).slice(0, 18))}</span></div>`).join('') || '<p class="muted">暂无动态</p>') + `<div class="hp-foot">共 ${db.posts.length} 条 · 点击进入社区 →</div>`;
  }
  return `<h5>${ic('bell','sm')} 通知中心</h5>` +
    (db.notifications.slice(0, 3).map(n => `<div class="hp-row"><span class="dot ${n.is_read ? 'gray' : 'blue'}"></span><span class="t">${esc(n.content)}</span></div>`).join('') || '<p class="muted">暂无通知</p>') +
    `<div class="hp-foot">${unseenNotifs().length} 条未读 →</div>`;
}
function showPreview(el, key) {
  clearTimeout(previewTimer);
  const box = $('#hover-preview');
  box.innerHTML = previewContent(key);
  box.classList.remove('hidden');
  const r = el.getBoundingClientRect(), w = 300, h = box.offsetHeight;
  let left = Math.min(window.innerWidth - w - 14, Math.max(14, r.left + r.width / 2 - w / 2));
  let top = r.bottom + 10;
  if (top + h > window.innerHeight - 10) top = Math.max(10, r.top - h - 10);
  box.style.left = left + 'px'; box.style.top = top + 'px';
}
function hidePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(() => $('#hover-preview').classList.add('hidden'), 140); }

/* ================= 文档知识库 v2：云盘式目录树 + 标签分类 ================= */
let leftTab = 'folder', docScope = { type:'all', id:'' }, docView = 'list', docSort = 'updated', docQuery = '';
let edMode = 'split', drafts = {}, _tagList = [], docSearchTimer = null, previewDebounce = null;

function folderName(id) { const f = db.folders.find(x => x.folder_id === id); return f ? f.name : ''; }
function folderPath(id) {
  const path = []; let cur = id, guard = 0;
  while (cur && guard++ < 50) { const f = db.folders.find(x => x.folder_id === cur); if (!f) break; path.unshift(f); cur = f.parent_id; }
  return path;
}
function descendantIds(id) { const out = [id]; for (let i = 0; i < out.length; i++) db.folders.filter(f => f.parent_id === out[i]).forEach(f => out.push(f.folder_id)); return out; }
function kbDocs(kbId) { return db.documents.filter(d => d.kb_id === kbId && !d.deleted); }
function folderDocCount(id) { const ids = descendantIds(id); return kbDocs(activeKb).filter(d => ids.includes(d.folder_id || '')).length; }
function subFolders(kbId, parentId) { return db.folders.filter(f => f.kb_id === kbId && (f.parent_id || '') === parentId); }

function treeHtml(kbId, parentId, depth) {
  return subFolders(kbId, parentId).map(f => {
    const kids = subFolders(kbId, f.folder_id).length > 0;
    const open = expandedFolders.has(f.folder_id);
    return `<div class="tree-node ${docScope.type === 'folder' && docScope.id === f.folder_id ? 'active' : ''}" style="padding-left:${6 + depth * 13}px" onclick="setDocScope('folder','${f.folder_id}')">
      <span class="caret" onclick="event.stopPropagation();toggleFolder('${f.folder_id}')">${kids ? `<svg class="chev ${open ? 'open' : ''}" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>` : '<span class="leaf-dot"></span>'}</span>
      <span class="name" title="${esc(f.name)}">${esc(f.name)}</span><span class="cnt" title="含子文件夹共 ${folderDocCount(f.folder_id)} 篇">${folderDocCount(f.folder_id)}</span>
      <span class="folder-acts" onclick="event.stopPropagation()">
        <button title="在此文件夹下新建子文件夹" onclick="newFolder('${f.folder_id}')">＋</button>
        <button title="重命名文件夹" onclick="renameFolder('${f.folder_id}')">✎</button>
        <button title="删除文件夹（文档会上移）" onclick="delFolder('${f.folder_id}')">✕</button>
      </span></div>
      ${kids && open ? treeHtml(kbId, f.folder_id, depth + 1) : ''}`;
  }).join('');
}
function folderOptions(kbId, selectedId, excludeId) {
  const walk = (parentId, depth) => db.folders.filter(f => f.kb_id === kbId && (f.parent_id || '') === parentId && f.folder_id !== excludeId)
    .map(f => `<option value="${f.folder_id}" ${selectedId === f.folder_id ? 'selected' : ''}>${'　'.repeat(depth)}${esc(f.name)}</option>` + walk(f.folder_id, depth + 1)).join('');
  return `<option value="" ${!selectedId ? 'selected' : ''}>根目录</option>` + walk('', 0);
}

/* 标签统计与配色 */
const TAG_COLORS = ['#3b6ef5', '#1aa874', '#f0a020', '#a855f7', '#e5484d', '#0b78d0', '#d99427', '#12a4a4'];
function tagColor(t) { let h = 7; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) % 9973; return TAG_COLORS[h % TAG_COLORS.length]; }
function tagStats(kbId) {
  const m = new Map();
  kbDocs(kbId).forEach(d => (d.tags || []).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/* 文档列表（过滤 + 排序） */
function docList() {
  let list = kbDocs(activeKb);
  if (docScope.type === 'folder') { const ids = descendantIds(docScope.id); list = list.filter(d => ids.includes(d.folder_id || '')); }
  if (docScope.type === 'fav') list = list.filter(d => d.favorite);
  if (docScope.type === 'tag') list = list.filter(d => (d.tags || []).includes(docScope.id));
  const q = docQuery.trim().toLowerCase();
  if (q) list = list.filter(d => String(d.title).toLowerCase().includes(q) || (d.tags || []).some(t => String(t).toLowerCase().includes(q)) || String(d.content || '').toLowerCase().includes(q));
  if (docSort === 'title') list = list.slice().sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh'));
  else if (docSort === 'created') list = list.slice().sort((a, b) => String(a.doc_id).localeCompare(String(b.doc_id)));
  else if (docSort === 'version') list = list.slice().sort((a, b) => (b.version || 0) - (a.version || 0));
  else list = list.slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return list;
}

function renderDocs() {
  if (!db.kbs.length) { $('#page-container').innerHTML = emptyState('暂无知识库，先创建一个吧'); return; }
  if (!db.kbs.length) { $('#page-container').innerHTML = `<div class="page-head"><div><h2>文档知识</h2><p>当前团队还没有知识库</p></div><button class="btn primary" onclick="newKb()">＋ 知识库</button></div>${emptyState('当前团队还没有知识库，点击右上角「知识库」创建一个，团队内的文档与文件夹都按团队隔离保存。')}`; return; }
  const kb = db.kbs.find(k => k.kb_id === activeKb) || db.kbs[0];
  activeKb = kb.kb_id;
  const list = docList();
  if (!list.find(d => d.doc_id === currentDocId)) currentDocId = list[0] ? list[0].doc_id : null;
  const active = list.find(d => d.doc_id === currentDocId) || null;
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>文档知识</h2><p>目录树分级 · 标签分类 · Markdown 编辑与实时预览 · 收藏与分享</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" onclick="newKb()">＋ 知识库</button><button class="btn ghost" onclick="newFolder('')">＋ 文件夹</button><button class="btn primary" onclick="newDoc()">＋ 新建文档</button></div></div>
    <div class="doc-wrap">
      <div class="doc-col doc-tree-col">
        <div class="doc-col-head"><h4>目录</h4>
          <button class="mini-btn" title="新建知识库" onclick="newKb()">${ic('plus','sm')}</button>
          <button class="mini-btn" title="在根目录新建文件夹" onclick="newFolder('')">${ic('folder','sm')}</button></div>
        <div class="doc-col-body tight">
          <select class="kb-select" onchange="switchKb(this.value)">${db.kbs.map(k => `<option value="${k.kb_id}" ${k.kb_id === activeKb ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
          <div class="side-seg"><button class="${leftTab === 'folder' ? 'active' : ''}" onclick="setLeftTab('folder')">文件夹</button><button class="${leftTab === 'tag' ? 'active' : ''}" onclick="setLeftTab('tag')">标签</button></div>
          ${leftTab === 'folder' ? folderPanelHtml(kb) : tagPanelHtml(kb)}
        </div>
      </div>
      <div class="doc-col doc-list-col">
        <div class="list-tool">
          <div class="list-search">${ic('search','sm')}<input id="doc-search" placeholder="搜索标题 / 标签 / 正文" value="${esc(docQuery)}" oninput="onDocSearch(this.value)"></div>
          <div class="list-tool-row">
            <select class="sel" onchange="setDocSort(this.value)" title="排序">
              <option value="updated" ${docSort === 'updated' ? 'selected' : ''}>最近更新</option>
              <option value="title" ${docSort === 'title' ? 'selected' : ''}>标题</option>
              <option value="version" ${docSort === 'version' ? 'selected' : ''}>版本数</option>
            </select>
            <div class="view-toggle">
              <button class="${docView === 'list' ? 'active' : ''}" title="列表" onclick="setDocView('list')">${ic('list','sm')}</button>
              <button class="${docView === 'grid' ? 'active' : ''}" title="网格" onclick="setDocView('grid')">${ic('grid','sm')}</button>
            </div>
          </div>
        </div>
        <div class="doc-col-body tight" id="doc-list-body">${docListBodyHtml(list)}</div>
      </div>
      <div class="doc-col doc-editor-col" id="editor-area">${active ? editorHtml(active) : `<div class="ed-empty">${ic('doc','lg')}<div>选择左侧文档查看与编辑<br><small class="muted">或点击「新建文档」开始写作</small></div></div>`}</div>
    </div>`;
  bindEditor();
}
function folderPanelHtml(kb) {
  const all = kbDocs(kb.kb_id);
  return `
    <div class="scope-label">快速筛选</div>
    <div class="tree-node quick ${docScope.type === 'all' ? 'active' : ''}" onclick="setDocScope('all')">
      <span class="caret">${ic('grid','sm')}</span><span class="name">全部文档</span><span class="cnt">${all.length}</span></div>
    <div class="tree-node quick ${docScope.type === 'fav' ? 'active' : ''}" onclick="setDocScope('fav')">
      <span class="caret star">★</span><span class="name">我的收藏</span><span class="cnt">${all.filter(d => d.favorite).length}</span></div>
    <div class="folder-head"><span>文件夹</span><button class="mini-btn" title="在根目录新建文件夹" onclick="newFolder('')">＋</button></div>
    <div class="folder-tree">${treeHtml(kb.kb_id, '', 0) || '<p class="muted" style="padding:6px 8px;font-size:12px">暂无文件夹，点 ＋ 新建</p>'}</div>`;
}
function tagPanelHtml(kb) {
  const stats = tagStats(kb.kb_id);
  _tagList = stats.map(x => x[0]);
  if (!stats.length) return '<p class="muted" style="padding:8px;font-size:12px;line-height:1.7">这个知识库还没有标签。<br>在文档编辑区填写「标签」后，这里会自动汇总成分类。</p>';
  return `<div class="scope-label">按标签分类</div>
    <div class="tag-cloud">
      <span class="tag-chip ${docScope.type === 'all' ? 'active' : ''}" onclick="setDocScope('all')">全部 <b>${kbDocs(kb.kb_id).length}</b></span>
      ${stats.map(([t, n]) => `<span class="tag-chip ${docScope.type === 'tag' && docScope.id === t ? 'active' : ''}" onclick="setDocScope('tag','${esc(t)}')"><span class="sw" style="width:7px;height:7px;border-radius:2px;background:${tagColor(t)};display:inline-block"></span>${esc(t)} <b>${n}</b></span>`).join('')}
    </div>
    <div class="tag-tree">${stats.map(([t, n]) => `<div class="tag-row ${docScope.type === 'tag' && docScope.id === t ? 'active' : ''}" onclick="setDocScope('tag','${esc(t)}')"><span class="sw" style="background:${tagColor(t)}"></span><span class="nm">${esc(t)}</span><span class="cn">${n}</span></div>`).join('')}</div>`;
}
function docListBodyHtml(list) {
  const crumb = docScope.type === 'tag'
    ? `<span class="link" onclick="setDocScope('all')">全部</span><span class="sep">/</span><b>标签：${esc(docScope.id)}</b>`
    : docScope.type === 'fav'
      ? `<span class="link" onclick="setDocScope('all')">全部</span><span class="sep">/</span><b>★ 我的收藏</b>`
      : docScope.type === 'folder'
        ? `<span class="link" onclick="setDocScope('all')">全部</span>` + folderPath(docScope.id).map(f => `<span class="sep">/</span><b>${esc(f.name)}</b>`).join('')
        : `<b>全部文档</b>`;
  const parentId = docScope.type === 'folder' ? docScope.id : '';
  const subs = subFolders(activeKb, parentId);
  return `<div class="crumb">${crumb}<span style="margin-left:auto">${list.length} 篇</span></div>
    ${subs.length ? `<div class="folder-strip"><span class="strip-label">文件夹</span>${subs.map(f => `<span class="folder-chip" onclick="setDocScope('folder','${f.folder_id}')">${ic('folder','sm')} ${esc(f.name)} <b>${folderDocCount(f.folder_id)}</b></span>`).join('')}</div>` : ''}
    ${list.length ? `<div class="doc-grid ${docView === 'grid' ? 'grid' : ''}">${list.map(docCardHtml).join('')}</div>` : `<div class="empty-state" style="padding:40px 0">${docQuery ? '没有匹配的文档' : '这里还没有文档'}</div>`}`;
}
function docCardHtml(d) {
  const ex = String(d.content || '').replace(/[#*>`|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 64);
  return `<div class="doc-card ${currentDocId === d.doc_id ? 'active' : ''}" data-doc="${d.doc_id}" onclick="openDoc('${d.doc_id}')">
    <div class="dc-top"><span class="dc-type">${ic('doc','sm')}</span><span class="dc-title">${d.favorite ? '<span class="star">★</span> ' : ''}${esc(d.title)}</span></div>
    <div class="dc-excerpt">${esc(ex || '空文档')}</div>
    <div class="dc-foot"><span>v${d.version}</span><span>${esc(folderName(d.folder_id) || '根目录')}</span>${(d.tags || []).slice(0, 2).map(t => `<span class="tag blue">${esc(t)}</span>`).join('')}<span style="margin-left:auto">${esc(String(d.updated_at || '').slice(5, 10))}</span></div>
  </div>`;
}

/* ---------- 编辑器 ---------- */
function draftOf(d) {
  const dr = drafts[d.doc_id];
  if (dr) return dr;
  return { title: d.title, content: d.content || '', tags: (d.tags || []).join(', '), folderId: d.folder_id || '' };
}
function isDirty(d) {
  const dr = drafts[d.doc_id]; if (!dr) return false;
  return dr.title !== d.title || dr.content !== (d.content || '') || dr.tags !== (d.tags || []).join(', ') || dr.folderId !== (d.folder_id || '');
}
function wordCount(s) {
  const zh = (String(s).match(/[\u4e00-\u9fa5]/g) || []).length;
  const en = (String(s).match(/[A-Za-z0-9_]+/g) || []).length;
  return zh + en;
}
function editorHtml(d) {
  const v = draftOf(d), dirty = isDirty(d), wc = wordCount(v.content);
  return `<div class="editor-v2">
    <div class="ed-v2-head">
      <div class="ed-v2-title"><input id="doc-title" value="${esc(v.title)}" placeholder="未命名文档">
        <button class="mini-btn" title="${d.favorite ? '取消收藏' : '收藏'}" onclick="toggleFav('${d.doc_id}')">${d.favorite ? '<span class="star">★</span>' : '☆'}</button>
        <button class="mini-btn" title="分享链接" onclick="shareDoc('${d.doc_id}')">${ic('send','sm')}</button>
        <button class="mini-btn" title="AI 摘要与标签建议" onclick="aiSummary('${d.doc_id}')">✨</button>
        <button class="mini-btn" title="删除到回收站" onclick="deleteDoc('${d.doc_id}')">${ic('trash','sm')}</button></div>
      <div class="ed-meta2"><span>v${d.version}</span><span>·</span><span>${esc(userName(d.creator_id))}</span><span>·</span><span>更新 ${esc(String(d.updated_at || '').slice(5))}</span><span class="sp" style="flex:1"></span><span id="doc-state" class="${dirty ? 'dirty' : 'saved'}">${dirty ? '有未保存修改' : '已保存'}</span></div>
      <div class="ed-props">
        <select class="sel" id="doc-folder" title="所属文件夹">${folderOptions(d.kb_id, v.folderId)}</select>
        <input class="tag-input" id="doc-tags" placeholder="标签，逗号分隔（如：设计,文档）" value="${esc(v.tags)}">
      </div>
    </div>
    <div class="md-toolbar">
      ${[['h1','h1','标题'],['bold','bold','加粗'],['quote','quote','引用'],['ul','list','列表'],['ol','listol','有序列表'],['code','code','代码'],['task','check-square','待办'],['link','link','链接']]
        .map(([k, ico, t]) => `<button class="md-tool" title="${t}" onclick="mdInsert('${k}')">${ic(ico,'sm')}</button>`).join('')}
      <span class="sp"></span>
      <div class="segmented">${[['edit','编辑'],['split','分栏'],['preview','预览']].map(([m, l]) => `<button class="${edMode === m ? 'active' : ''}" onclick="setEdMode('${m}')">${l}</button>`).join('')}</div>
    </div>
    <div class="ed-split ${edMode === 'split' ? 'split' : ''}">
      <div class="pane edit ${edMode === 'preview' ? 'hidden' : ''}"><textarea id="doc-content" placeholder="支持 Markdown：# 标题、**加粗**、- 列表、> 引用、代码块">${esc(v.content)}</textarea></div>
      <div class="pane preview ${edMode === 'edit' ? 'hidden' : ''}"><div class="markdown-body" id="doc-preview">${mdRender(v.content)}</div></div>
    </div>
    <div class="ed-foot"><span id="doc-wc">${wc} 字</span><span>·</span><span>${(v.content.match(/\n/g) || []).length + 1} 行</span><span class="sp" style="flex:1"></span>
      <button class="btn ghost sm" onclick="revertDoc('${d.doc_id}')">撤销修改</button>
      <button class="btn primary sm" onclick="saveDoc('${d.doc_id}')">保存（Ctrl+S）</button></div>
  </div>`;
}
function bindEditor() {
  const ta = $('#doc-content'), ti = $('#doc-title'), tg = $('#doc-tags'), fd = $('#doc-folder');
  if (ta) ta.addEventListener('input', onDocInput);
  if (ti) ti.addEventListener('input', onDocInput);
  if (tg) tg.addEventListener('input', onDocInput);
  if (fd) fd.addEventListener('change', onDocInput);
  const d = db.documents.find(x => x.doc_id === currentDocId);
  if (ti && d) ti.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveDoc(d.doc_id); } });
  if (ta) ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (d) saveDoc(d.doc_id); } });
  updateDocState();
}
function onDocInput() {
  const d = db.documents.find(x => x.doc_id === currentDocId); if (!d) return;
  const v = { title: $('#doc-title').value, content: $('#doc-content') ? $('#doc-content').value : draftOf(d).content, tags: $('#doc-tags').value, folderId: $('#doc-folder') ? $('#doc-folder').value : (d.folder_id || '') };
  drafts[d.doc_id] = v;
  const wc = $('#doc-wc'); if (wc) wc.textContent = wordCount(v.content) + ' 字';
  updateDocState();
  const pv = $('#doc-preview');
  if (pv) { clearTimeout(previewDebounce); previewDebounce = setTimeout(() => { pv.innerHTML = mdRender(v.content); }, 160); }
}
function updateDocState() {
  const d = db.documents.find(x => x.doc_id === currentDocId), el = $('#doc-state');
  if (!d || !el) return;
  const dirty = isDirty(d);
  el.textContent = dirty ? '有未保存修改' : '已保存';
  el.className = dirty ? 'dirty' : 'saved';
}
function mdInsert(type) {
  const ta = $('#doc-content'); if (!ta) return;
  const map = { h1: ['# ', ''], bold: ['**', '**'], quote: ['> ', ''], ul: ['- ', ''], ol: ['1. ', ''], code: ['```\n', '\n```'], task: ['- [ ] ', ''], link: ['[', '](https://)'] };
  const [pre, post] = map[type] || ['', ''];
  const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
  const sel = val.slice(s, e) || (type === 'link' ? '链接文字' : '');
  ta.value = val.slice(0, s) + pre + sel + post + val.slice(e);
  ta.focus();
  ta.selectionStart = s + pre.length; ta.selectionEnd = s + pre.length + sel.length;
  onDocInput();
}
function setEdMode(m) {
  const d = db.documents.find(x => x.doc_id === currentDocId); if (!d) return;
  if ($('#doc-content') || $('#doc-title')) onDocInput();
  edMode = m; $('#editor-area').innerHTML = editorHtml(d); bindEditor();
}
function setLeftTab(t) { leftTab = t; renderDocs(); }
function setDocView(v) { docView = v; const b = $('#doc-list-body'); if (b) b.innerHTML = docListBodyHtml(docList()); else renderDocs(); }
function setDocSort(v) { docSort = v; const b = $('#doc-list-body'); if (b) b.innerHTML = docListBodyHtml(docList()); }
function onDocSearch(v) {
  docQuery = v;
  clearTimeout(docSearchTimer);
  docSearchTimer = setTimeout(() => {
    const list = docList();
    if (!list.find(d => d.doc_id === currentDocId)) { currentDocId = list[0] ? list[0].doc_id : null; const a = list[0]; $('#editor-area').innerHTML = a ? editorHtml(a) : `<div class="ed-empty">没有匹配的文档</div>`; bindEditor(); }
    const b = $('#doc-list-body'); if (b) b.innerHTML = docListBodyHtml(list);
  }, 180);
}
function setLeftTab(t) { leftTab = t; renderDocs(); }
/* 单一筛选作用域：type = all | fav | folder | tag，切换时互斥清理 */
function setDocScope(type, id = '') {
  docScope = { type, id:type === 'folder' || type === 'tag' ? id : '' };
  if (type === 'folder') leftTab = 'folder';
  if (type === 'tag') leftTab = 'tag';
  currentDocId = null;
  renderDocs();
}
function selectFolder(id) { setDocScope(id === '__all' ? 'all' : 'folder', id === '__all' ? '' : id); }
function selectTagByIndex(i) { setDocScope('tag', _tagList[i] || ''); }
function clearTag() { setDocScope('all'); }
function toggleFavFilter() { setDocScope(docScope.type === 'fav' ? 'all' : 'fav'); }
function scopeFolderId() { return docScope.type === 'folder' ? docScope.id : ''; }
function switchKb(id) { activeKb = id; docScope = { type:'all', id:'' }; leftTab = 'folder'; currentDocId = null; drafts = {}; renderDocs(); }
async function openDoc(id) {
  const cur = db.documents.find(x => x.doc_id === currentDocId);
  if (cur && (isDirty(cur)) && $('#doc-content')) onDocInput();
  currentDocId = id;
  let d = db.documents.find(x => x.doc_id === id);
  if (d && d.contentTruncated) {
    try {
      const full = await API.doc(id);
      if (full && full.doc && currentDocId === id) { Object.assign(d, full.doc); d.contentTruncated = false; }
    } catch (e) { toast('正文加载失败：' + e.message, 'error'); }
  }
  if (d) { $('#editor-area').innerHTML = editorHtml(d); bindEditor(); $$('.doc-card').forEach(el => el.classList.toggle('active', el.dataset.doc === id)); }
}
function revertDoc(id) {
  delete drafts[id];
  const d = db.documents.find(x => x.doc_id === id);
  if (d) { $('#editor-area').innerHTML = editorHtml(d); bindEditor(); toast('已撤销未保存的修改'); }
}
async function saveDoc(id) {
  const title = $('#doc-title').value.trim(); if (!title) { toast('标题不能为空'); return; }
  const content = $('#doc-content') ? $('#doc-content').value : draftOf(db.documents.find(x => x.doc_id === id)).content;
  const tags = $('#doc-tags').value.split(/[,，]/).map(x => x.trim()).filter(Boolean);
  const folderId = $('#doc-folder') ? $('#doc-folder').value : undefined;
  try {
    const r = await API.updateDoc(id, { title, content, tags, folderId });
    delete drafts[id];
    await refresh();
    renderDocs();
    const d = db.documents.find(x => x.doc_id === id);
    if (d) { $('#editor-area').innerHTML = editorHtml(d); bindEditor(); }
    toast('已保存 · v' + r.version);
  } catch (e) { toast(e.message, 'error'); }
}
async function deleteDoc(id) {
  if (!confirm('删除后进入回收站，可在「回收站」恢复。确定删除？')) return;
  await API.deleteDoc(id); delete drafts[id];
  if (currentDocId === id) currentDocId = null;
  await refresh(); renderDocs(); toast('已移入回收站');
}
async function toggleFav(id) { await API.toggleFav(id); await refresh(); renderDocs(); }
async function shareDoc(id) {
  const r = await API.shareDoc(id); const url = location.origin + '/api/share/' + r.token;
  openModal('分享文档', `<p>分享链接（浏览器打开可查看，需登录）：</p><input id="m-url" value="${esc(url)}" readonly><p class="muted" style="margin-top:8px">点击下方按钮复制</p>`, () => { $('#m-url').select(); document.execCommand('copy'); toast('链接已复制'); }, '复制链接');
}
async function aiSummary(id) {
  const r = await API.docSummary(id);
  openModal('✨ 文档摘要与标签建议', `<p><b>摘要：</b></p><p class="muted" style="margin-top:6px;line-height:1.8">${esc(r.summary)}</p><p style="margin-top:14px"><b>建议标签：</b> ${r.tags.map(t => `<span class="tag blue">${esc(t)}</span>`).join(' ')}</p>`, null, '');
}
function newKb() { openModal('新建知识库', `<label>知识库名称</label><input id="m-name" placeholder="如：产品资料库">`, async () => { const name = $('#m-name').value.trim(); if (!name) { toast('请输入名称'); return false; } const r = await API.createKb(name); activeKb = r.kbId; setDocScope('all'); await refresh(); renderDocs(); toast('知识库已创建'); }); }
function newFolder(parentId) {
  const parent = parentId ? folderName(parentId) : '根目录';
  openModal('新建文件夹', `<p class="muted" style="margin-bottom:8px">位置：${esc(parent)}</p><label>文件夹名称</label><input id="m-name" placeholder="如：需求文档">`, async () => {
    const name = $('#m-name').value.trim(); if (!name) { toast('请输入名称'); return false; }
    await API.createFolder(name, activeKb, parentId || ''); if (parentId) expandedFolders.add(parentId);
    await refresh(); renderDocs(); toast('文件夹已创建');
  });
}
function renameFolder(id) {
  const f = db.folders.find(x => x.folder_id === id); if (!f) return;
  openModal('重命名文件夹', `<label>文件夹名称</label><input id="m-name" value="${esc(f.name)}">`, async () => {
    const name = $('#m-name').value.trim(); if (!name) { toast('请输入名称'); return false; }
    await API.updateFolder(id, { name }); await refresh(); renderDocs(); toast('已重命名');
  });
}
async function delFolder(id) {
  const f = db.folders.find(x => x.folder_id === id); if (!f) return;
  if (!confirm(`删除文件夹「${f.name}」？其中的文档与子文件夹会移动到上一级。`)) return;
  const affected = descendantIds(id);
  await API.deleteFolder(id);
  if (docScope.type === 'folder' && affected.includes(docScope.id)) docScope = { type:'all', id:'' };
  await refresh(); renderDocs(); toast('文件夹已删除');
}
function newDoc() {
  openModal('新建文档', `<label>文档标题</label><input id="m-title" placeholder="请输入标题">
    <label>所属知识库</label><select id="m-kb" onchange="refreshFolderOptions(this.value)">${db.kbs.map(k => `<option value="${k.kb_id}" ${k.kb_id === activeKb ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
    <label>所属文件夹</label><select id="m-folder">${folderOptions(activeKb, scopeFolderId())}</select>
    <label>标签（逗号分隔）</label><input id="m-tags" placeholder="如：设计,笔记">
    <label>内容（支持 Markdown）</label><textarea id="m-content" placeholder="# 标题&#10;开始输入..."></textarea>`, async () => {
    const title = $('#m-title').value.trim(); if (!title) { toast('请输入标题'); return false; }
    const folderId = $('#m-folder').value, kbId = $('#m-kb').value;
    const tags = $('#m-tags').value.split(/[,，]/).map(x => x.trim()).filter(Boolean);
    const r = await API.createDoc({ title, kbId, folderId, content: $('#m-content').value, tags });
    activeKb = kbId; docScope = { type:'all', id:'' }; currentDocId = r.docId;
    await refresh(); renderDocs(); toast('文档已创建');
  });
}
function refreshFolderOptions(kbId) { const sel = $('#m-folder'); if (sel) sel.innerHTML = folderOptions(kbId, ''); }
function quickNewDoc() { goto('docs'); setTimeout(newDoc, 60); }

/* ================= 回收站 ================= */
async function renderRecycle() {
  loading(true);
  let all = [];
  try { const r = await API.req('/api/all-documents'); all = r.rows || []; } catch (e) {}
  loading(false);
  const deleted = all.filter(d => d.deleted);
  $('#page-container').innerHTML = `<div class="page-head"><div><h2>回收站</h2><p>已删除文档可在此恢复（${deleted.length} 篇）</p></div><button class="btn ghost" onclick="goto('docs')">返回文档</button></div>
    <div class="card">${deleted.length ? deleted.map(d => `<div class="list-row"><span>▤ <b>${esc(d.title)}</b> <span class="muted">v${d.version} · ${esc(folderName(d.folder_id) || '根目录')}</span></span><button class="btn sm ghost" onclick="restoreDoc('${d.doc_id}')">恢复</button></div>`).join('') : emptyState('回收站为空')}</div>`;
}
async function restoreDoc(id) { await API.restoreDoc(id); await refresh(); renderRecycle(); toast('已恢复'); }

/* ================= 任务 ================= */
function filteredTasks() {
  let list = db.tasks.filter(t => activeProject === '全部' || t.project_id === activeProject);
  if (taskFilter !== '全部') list = list.filter(t => t.status === taskFilter);
  if (mineOnly) list = list.filter(t => t.owner_id === currentUser.userId);
  if (overdueOnly) list = list.filter(isOverdue);
  if (taskSort === 'deadline') list.sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
  else if (taskSort === 'priority') { const w = { 高:0, 中:1, 低:2 }; list.sort((a, b) => (w[a.priority] ?? 9) - (w[b.priority] ?? 9)); }
  else if (taskSort === 'status') { const w = { 进行中:0, 待领取:1, 已完成:2 }; list.sort((a, b) => (w[a.status] ?? 9) - (w[b.status] ?? 9)); }
  else list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return list;
}
function renderTasks() {
  const list = filteredTasks(), cols = { 待领取:[], 进行中:[], 已完成:[] };
  list.forEach(t => { if (cols[t.status]) cols[t.status].push(t); });
  const curPr = activeProject !== '全部' ? projectOf(activeProject) : null;
  const curCanM = curPr ? (curPr.canManage !== undefined ? !!curPr.canManage : canManageProject(curPr.project_id)) : false;
  const curCanA = curPr ? (curPr.canAdmin !== undefined ? !!curPr.canAdmin : canAdminProject(curPr.project_id)) : false;
  const prAdmins = curPr ? (curPr.admins || []).map(id => userName(id)).filter(Boolean) : [];
  const banner = curPr ? `<div class="proj-banner">
      <div class="pb-main"><b>📁 ${esc(curPr.name)}</b><span class="tag blue">${esc(curPr.status || '进行中')}</span>
        <span class="muted">负责人：${esc(userName(curPr.creator_id))}${prAdmins.length ? ' · 项目管理员：' + prAdmins.map(esc).join('、') : ''} · ${(curPr.members || []).length} 位成员</span></div>
      <div class="pb-acts">
        ${curCanM ? `<button class="btn ghost sm" onclick="editProjectMembers('${curPr.project_id}')">项目成员</button>` : ''}
        ${curCanA ? `<button class="btn ghost sm" onclick="editProjectAdmins('${curPr.project_id}')">项目管理员</button>` : ''}
        ${curCanM ? `<button class="btn ghost sm" onclick="openProjectSettings('${curPr.project_id}')">项目设置</button>` : ''}
      </div></div>` : '';
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>任务协作</h2><p>看板 / 列表 / 日历 / 甘特 多视图 · 子任务 · 逾期高亮</p></div>${taskCanCreate() ? `<button class="btn primary" onclick="newTask()">＋ 新建任务</button>` : '<span class="tag gray">仅项目负责人、项目管理员或团队管理员可创建任务</span>'}</div>
    <div class="toolbar">
      <select class="sel" onchange="setProject(this.value)"><option value="全部">全部项目</option>${db.projects.map(p => `<option value="${p.project_id}" ${activeProject === p.project_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      ${teamCanManage() ? `<button class="btn ghost sm" onclick="newProject()">＋ 项目</button>` : ''}
      ${['全部','待领取','进行中','已完成'].map(f => `<span class="filter-chip ${taskFilter === f ? 'active' : ''}" onclick="setTaskFilter('${f}')">${f}</span>`).join('')}
      <span class="filter-chip ${mineOnly ? 'active' : ''}" onclick="toggleMine()">我的任务</span>
      <span class="filter-chip ${overdueOnly ? 'active' : ''}" onclick="toggleOverdue()">${ic('alert','sm')} 逾期</span>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-left:auto">
        <select class="sel" onchange="setTaskSort(this.value)" title="排序方式">
          <option value="deadline" ${taskSort === 'deadline' ? 'selected' : ''}>按截止日期</option>
          <option value="priority" ${taskSort === 'priority' ? 'selected' : ''}>按优先级</option>
          <option value="status" ${taskSort === 'status' ? 'selected' : ''}>按状态</option>
          <option value="created" ${taskSort === 'created' ? 'selected' : ''}>按创建时间</option>
        </select>
        <div class="segmented">${[['board','board','看板'],['list','list','列表'],['calendar','calendar','日历'],['gantt','gantt','甘特']].map(([v, i, l]) => `<button class="${taskView === v ? 'active' : ''}" onclick="setTaskView('${v}')">${ic(i,'sm')}${l}</button>`).join('')}</div>
      </div>
    </div>
    ${banner}
    <div id="task-area">${renderTaskView(list, cols)}</div>`;
}
function renderTaskView(list, cols) {
  if (taskView === 'board') return `<div class="board">${['待领取','进行中','已完成'].map(s => `<div class="board-col"><h4>${s} <span class="tag ${s === '已完成' ? 'green' : s === '进行中' ? 'orange' : 'gray'}">${cols[s].length}</span></h4>${cols[s].map(taskCard).join('') || '<div class="muted" style="padding:10px">暂无任务</div>'}</div>`).join('')}</div>`;
  if (taskView === 'list') return `<div class="card" style="padding:0;overflow:auto"><table class="table"><thead><tr><th>任务</th><th>状态</th><th>优先级</th><th>负责人</th><th>截止</th><th>操作</th></tr></thead><tbody>${list.map(t => `<tr class="${isOverdue(t) ? 'row-overdue' : ''}"><td><b class="link" onclick="event.stopPropagation();viewTask('${t.task_id}')">${esc(t.title)}</b>${t.category ? ` <span class="tag blue">${esc(t.category)}</span>` : ''}</td><td><span class="tag ${t.status === '已完成' ? 'green' : t.status === '进行中' ? 'orange' : 'gray'}">${t.status}</span></td><td><span class="tag ${t.priority === '高' ? 'red' : t.priority === '中' ? 'orange' : 'gray'}">${t.priority}</span></td><td>${t.owner_id ? esc(userName(t.owner_id)) : '<span class="muted">未分配</span>'}</td><td class="${isOverdue(t) ? 'overdue' : ''}">${fmtDate(t.deadline)}</td><td>${taskActions(t)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted" style="text-align:center;padding:30px">暂无任务</td></tr>'}</tbody></table></div>`;
  if (taskView === 'calendar') return renderCalendar(list);
  return renderGantt(list);
}
function renderCalendar(list) {
  const now = new Date();
  const y = now.getFullYear(), mo = now.getMonth() + calOffset;
  const first = new Date(y, mo, 1), days = new Date(y, first.getMonth() + 1, 0).getDate(), startDay = first.getDay();
  let cells = '';
  for (let i = 0; i < startDay; i++) cells += '<div class="cal-cell blank"></div>';
  for (let d = 1; d <= days; d++) {
    const key = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const ts = list.filter(t => t.deadline === key);
    cells += `<div class="cal-cell ${key === todayStr() ? 'today' : ''}"><div class="cd">${d}</div>${ts.map(t => `<div class="cal-task ${isOverdue(t) ? 'overdue' : ''}" onclick="event.stopPropagation();viewTask('${t.task_id}')" title="${esc(t.title)}">${esc(t.title)}</div>`).join('')}</div>`;
  }
  return `<div class="card"><div class="section-title" style="justify-content:flex-start">任务截止日历
      <div class="cal-nav"><button class="icon-btn" onclick="changeMonth(-1)">‹</button><b style="font-size:13px">${first.getFullYear()} 年 ${first.getMonth() + 1} 月</b><button class="icon-btn" onclick="changeMonth(1)">›</button><button class="btn sm ghost" onclick="changeMonth(0,true)">今天</button></div></div>
    <div class="cal-grid">${['日','一','二','三','四','五','六'].map(x => `<div class="cal-head">${x}</div>`).join('')}${cells}</div></div>`;
}
function renderGantt(list) {
  const dated = list.filter(t => t.deadline).slice().sort((a, b) => a.deadline.localeCompare(b.deadline));
  if (!dated.length) return `<div class="card">${emptyState('暂无带截止日期的任务')}</div>`;
  const day = 86400000;
  const min = new Date(dated[0].deadline), max = new Date(dated[dated.length - 1].deadline);
  const span = Math.max(day, max - min);
  return `<div class="card"><div class="section-title">甘特图（起止 ${fmtDate(dated[0].deadline)} → ${fmtDate(dated[dated.length - 1].deadline)}）</div>
    <div class="gantt">${dated.map(t => {
      const end = new Date(t.deadline), start = t.created_at ? new Date(String(t.created_at).slice(0, 10)) : new Date(end - 3 * day);
      const left = Math.max(0, Math.min(100, (start - min) / span * 100));
      const width = Math.max(5, Math.min(100 - left, (end - Math.max(start, min)) / span * 100));
      return `<div class="gantt-row"><span class="gantt-name">${esc(t.title)}</span><div class="gantt-track"><div class="gantt-bar ${t.status === '已完成' ? 'done' : isOverdue(t) ? 'overdue' : ''}" style="margin-left:${left}%;width:${width}%" title="${t.deadline}"></div></div><span class="gantt-date">${fmtDate(t.deadline)}</span></div>`;
    }).join('')}</div></div>`;
}
function taskCard(t) {
  const subs = t.subtasks || [], doneN = subs.filter(s => s.done).length;
  const pri = t.priority === '高' ? 'pri-high' : t.priority === '中' ? 'pri-mid' : 'pri-low';
  return `<div class="board-card ${pri} ${t.status === '已完成' ? 'done' : ''} ${isOverdue(t) ? 'card-overdue' : ''}" onclick="event.stopPropagation();viewTask('${t.task_id}')">
    <div class="t">${esc(t.title)}</div>
    <div class="tags"><span class="tag ${t.priority === '高' ? 'red' : t.priority === '中' ? 'orange' : 'gray'}">${t.priority}</span>${t.category ? `<span class="tag blue">${esc(t.category)}</span>` : ''}${isOverdue(t) ? '<span class="tag red">逾期</span>' : ''}</div>
    ${subs.length ? `<div class="sub-progress"><div class="sub-bar" style="width:${Math.round(doneN / subs.length * 100)}%"></div></div><small class="muted">${doneN}/${subs.length} 子任务</small>` : ''}
    <div class="m">${t.owner_id ? avatar(t.owner_id) : '<span class="muted">待领取</span>'}${t.owner_id ? esc(userName(t.owner_id)) : ''} · <span class="${isOverdue(t) ? 'overdue' : ''}">${fmtDate(t.deadline)}</span></div></div>`;
}
function taskActions(t) {
  if (!t.owner_id) return `<button class="btn sm primary" onclick="doTask('${t.task_id}','claim')">领取</button>`;
  if (t.owner_id === currentUser.userId && t.status === '进行中') return `<button class="btn sm primary" onclick="doTask('${t.task_id}','submit')">提交</button>`;
  if (t.status === '已完成' && canManageProject(t.project_id)) return `<button class="btn sm ghost" onclick="reviewTask('${t.task_id}')">审核</button>`;
  return '<span class="muted">—</span>';
}
async function doTask(id, a) { try { await API.taskAction(id, a); await refresh(); renderTasks(); toast(a === 'claim' ? '领取成功，任务已开始' : '已提交，等待管理员审核'); } catch (e) { toast(e.message, 'error'); } }
function setTaskFilter(f) { taskFilter = f; renderTasks(); }
function setTaskView(v) { taskView = v; renderTasks(); }
function setProject(v) { activeProject = v; renderTasks(); }
function setTaskSort(v) { taskSort = v; renderTasks(); }
function toggleMine() { mineOnly = !mineOnly; renderTasks(); }
function gotoMyTasks() { goto('tasks'); if (!mineOnly) { mineOnly = true; renderTasks(); } }
function toggleOverdue() { overdueOnly = !overdueOnly; renderTasks(); }
function changeMonth(delta, reset) { calOffset = reset ? 0 : calOffset + delta; renderTasks(); }
function newProject() {
  if (!teamCanManage()) { toast('只有团队创建者或管理员可以创建项目', 'error'); return; }
  if (!db.team) { toast('请先创建或加入一个团队', 'error'); return; }
  openModal('新建项目', `<label>项目名称</label><input id="m-name" placeholder="如：官网改版项目">
    <p class="muted" style="margin-top:8px;font-size:12px">项目将归属于当前团队「${esc(db.team.name)}」，仅本团队成员可见。</p>`, async () => {
    const name = $('#m-name').value.trim(); if (!name) { toast('请输入名称'); return false; }
    await API.createProject(name); await refresh(); renderTasks(); toast('项目已创建');
  });
}
function newTask() {
  if (!taskCanCreate()) { toast('只有项目负责人、项目管理员或团队管理员可以创建任务', 'error'); return; }
  if (!db.projects.length) { toast('当前团队还没有项目，请先创建项目', 'error'); return; }
  /* 非团队管理员只能在自己负责或管理的项目里创建任务 */
  const creatable = teamCanManage() ? db.projects : db.projects.filter(p => canManageProject(p.project_id));
  if (!creatable.length) { toast('你没有可管理任务的项目', 'error'); return; }
  const defPid = (activeProject !== '全部' && creatable.some(p => p.project_id === activeProject)) ? activeProject : '';
  openModal('新建任务', `<label>任务标题</label><input id="m-title">
    <label>优先级</label><select id="m-pri"><option>高</option><option selected>中</option><option>低</option></select>
    <label>截止日期</label><input id="m-deadline" type="date">
    <label>所属项目</label><select id="m-proj">${creatable.map(p => `<option value="${p.project_id}" ${p.project_id === defPid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <label>关联文档</label><select id="m-doc"><option value="">无</option>${db.documents.map(d => `<option value="${d.doc_id}">${esc(d.title)}</option>`).join('')}</select>`, async () => {
    const title = $('#m-title').value.trim(); if (!title) { toast('请输入标题'); return false; }
    await API.createTask({ title, priority: $('#m-pri').value, deadline: $('#m-deadline').value, projectId: $('#m-proj').value, docRef: $('#m-doc').value });
    await refresh(); renderTasks(); toast('任务已创建');
  });
}
/* V5.4：项目设置（项目负责人 / 项目管理员 / 团队管理员）：基本信息 + 成员 / 管理员 / 删除项目入口 */
function openProjectSettings(pid) {
  const pr = projectOf(pid); if (!pr) return;
  if (!canManageProject(pid)) { toast('只有项目负责人、项目管理员或团队管理员可以管理项目', 'error'); return; }
  const admins = (pr.admins || []).map(id => userName(id)).filter(Boolean).join('、') || '未设置';
  const canAdm = canAdminProject(pid);
  openModal('项目设置 · ' + pr.name, `
    <label>项目名称</label><input id="eps-name" maxlength="60" value="${esc(pr.name)}">
    <label>项目状态</label><select id="eps-status">${['进行中','规划中','已完成','已暂停'].map(s => `<option ${((pr.status || '进行中') === s) ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <div class="eps-meta">项目负责人：<b>${esc(userName(pr.creator_id))}</b> · 项目管理员：${esc(admins)} · 成员 ${(pr.members || []).length} 人</div>
    <div class="eps-tools">
      <button class="btn ghost sm" onclick="closeModal();editProjectMembers('${pr.project_id}')">项目成员</button>
      ${canAdm ? `<button class="btn ghost sm" onclick="closeModal();editProjectAdmins('${pr.project_id}')">项目管理员</button>` : ''}
      ${canAdm ? `<button class="btn danger sm" onclick="closeModal();deleteProject('${pr.project_id}')">删除项目</button>` : ''}
    </div>
    <p class="muted sys-hint">项目管理员可修改项目信息、调整成员、创建与审核任务、管理项目群；任免项目管理员与删除项目仅项目负责人、团队管理员或超级管理员可操作。</p>`, async () => {
    const name = $('#eps-name').value.trim(); if (!name) { toast('项目名称不能为空'); return false; }
    await API.updateProject(pid, { name, status: $('#eps-status').value });
    await refresh(); renderTasks(); toast('项目信息已保存');
  }, '保存');
}
async function deleteProject(pid) {
  const pr = projectOf(pid); if (!pr) return;
  if (!canAdminProject(pid)) { toast('只有项目负责人、团队管理员或超级管理员可以删除项目', 'error'); return; }
  if (!confirm(`删除项目「${pr.name}」会同时删除项目下所有任务与项目群，且不可恢复，确定继续？`)) return;
  try {
    await API.deleteProject(pid);
    if (activeProject === pid) activeProject = '全部';
    await refresh(); renderTasks(); toast('项目已删除');
  } catch (e) { toast(e.message, 'error'); }
}
function reviewTask(id) {
  const t = db.tasks.find(x => x.task_id === id);
  openModal('审核任务', `<p>任务：<b>${esc(t.title)}</b></p><label>审核意见</label><textarea id="m-comment" placeholder="填写审核意见"></textarea>`, async () => {
    await API.taskAction(id, 'review', { comment: $('#m-comment').value }); await refresh(); renderTasks(); toast('审核通过');
  }, '通过审核');
}
function viewTask(id) {
  const t = db.tasks.find(x => x.task_id === id); if (!t) return;
  const subs = t.subtasks || [], doneN = subs.filter(s => s.done).length;
  const steps = ['待领取', '进行中', '已完成'], idx = steps.indexOf(t.status);
  const doc = db.documents.find(d => d.doc_id === t.doc_ref);
  const acts = [];
  if (!t.owner_id) acts.push(`<button class="btn primary sm" onclick="doTaskFromModal('${t.task_id}','claim')">领取任务</button>`);
  if (t.owner_id === currentUser.userId && t.status === '进行中') acts.push(`<button class="btn primary sm" onclick="doTaskFromModal('${t.task_id}','submit')">提交完成</button>`);
  if (t.status === '已完成' && canManageProject(t.project_id)) acts.push(`<button class="btn ghost sm" onclick="closeModal();reviewTask('${t.task_id}')">审核</button>`);
  openModal('任务详情', `<div class="task-detail">
      <h3 style="margin-bottom:6px">${esc(t.title)}</h3>
      <div class="muted" style="font-size:12px">所属项目：${esc((db.projects.find(p => p.project_id === t.project_id) || {}).name || '—')}</div>
      <div class="stepper">${steps.map((s, i) => `<div class="step ${i < idx ? 'done' : i === idx ? 'now' : ''}">${i < idx ? '✓ ' : ''}${s}</div>`).join('')}</div>
      <div class="td-grid">
        <div class="td-item"><small>优先级</small><span class="tag ${t.priority === '高' ? 'red' : t.priority === '中' ? 'orange' : 'gray'}">${t.priority}</span></div>
        <div class="td-item"><small>负责人</small>${t.owner_id ? esc(userName(t.owner_id)) : '<span class="muted">未分配</span>'}</div>
        <div class="td-item"><small>截止日期</small><span class="${isOverdue(t) ? 'overdue' : ''}">${t.deadline || '未设置'} ${isOverdue(t) ? '· 已逾期' : ''}</span></div>
        <div class="td-item"><small>智能分类</small>${t.category ? `<span class="tag blue">${esc(t.category)}</span>` : '—'}</div>
      </div>
      ${doc ? `<p style="font-size:13px">关联文档：<span class="link" onclick="closeModal();jumpDoc('${doc.doc_id}')">▤ ${esc(doc.title)}</span></p>` : ''}
      <div class="section-title" style="margin-top:16px">子任务 ${subs.length ? `(${doneN}/${subs.length})` : ''}</div>
      <div>${subs.map(s => `<label class="chk"><input type="checkbox" ${s.done ? 'checked' : ''} onchange="toggleSub('${t.task_id}','${s.id}')"> <span style="${s.done ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(s.title)}</span></label>`).join('') || '<p class="muted">暂无子任务，可在下方添加</p>'}</div>
      ${subs.length ? `<div class="sub-progress"><div class="sub-bar" style="width:${Math.round(doneN / subs.length * 100)}%"></div></div>` : ''}
      <div class="inline-form"><input id="sub-title" placeholder="新增子任务，如：绘制用例图"><button class="btn sm primary" onclick="addSub('${t.task_id}')">添加</button></div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">${acts.join('')}</div>
    </div>`, null, '');
}
function doTaskFromModal(id, a) { closeModal(); doTask(id, a); }
async function toggleSub(tid, sid) { await API.toggleSubtask(tid, sid); await refresh(); viewTask(tid); }
async function addSub(tid) { const v = $('#sub-title').value.trim(); if (!v) return; await API.addSubtask(tid, v); await refresh(); viewTask(tid); toast('子任务已添加'); }
function quickNewTask() { goto('tasks'); setTimeout(newTask, 60); }

/* ================= 团队社区 ================= */
function renderCircles() {
  if (!db.circles.length) { $('#page-container').innerHTML = `<div class="page-head"><div><h2>团队社区</h2><p>圈子 · 话题 · 图片 · 点赞 · 评论回复 · @提醒</p></div>${teamCanManage() ? '<button class="btn primary" onclick="newCircle()">＋ 新建圈子</button>' : ''}</div>${emptyState(teamCanManage() ? '当前团队还没有圈子，创建一个吧' : '当前团队还没有圈子，等待团队管理员创建')}`; return; }
  const circle = db.circles.find(c => c.circle_id === activeCircle) || db.circles[0];
  activeCircle = circle.circle_id;
  let posts = db.posts.filter(p => p.circle_id === activeCircle);
  if (activePostFilter === 'mine') posts = posts.filter(p => p.user_id === currentUser.userId);
  if (activeTopic !== 'all') posts = posts.filter(p => (p.topic || 'general') === activeTopic);
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>团队社区</h2><p>圈子 · 话题 · 图片 · 点赞 · 评论回复 · @提醒</p></div><button class="btn primary" onclick="newPost()">＋ 发布动态</button></div>
    <div class="toolbar">${db.circles.map(c => `<span class="filter-chip ${c.circle_id === activeCircle ? 'active' : ''}" onclick="switchCircle('${c.circle_id}')">${esc(c.name)}</span>`).join('')}${teamCanManage() ? '<button class="btn ghost sm" onclick="newCircle()">＋ 圈子</button>' : ''}<button class="btn ghost sm" onclick="joinCircle()">加入当前圈子</button></div>
    <div class="toolbar"><span class="filter-chip ${activePostFilter === 'all' ? 'active' : ''}" onclick="setPostFilter('all')">全部动态</span><span class="filter-chip ${activePostFilter === 'mine' ? 'active' : ''}" onclick="setPostFilter('mine')">我的动态</span><span class="divider"></span>${['all', ...(circle.topics || [])].map(t => `<span class="filter-chip ${activeTopic === t ? 'active' : ''}" onclick="setTopic('${t}')">${t === 'all' ? '所有话题' : esc(t)}</span>`).join('')}</div>
    <div>${posts.length ? posts.map(postHtml).join('') : emptyState('该分类下暂无动态')}</div>`;
}
function postHtml(p) {
  const likeCount = db.likes.filter(l => l.post_id === p.post_id).length;
  const liked = db.likes.some(l => l.post_id === p.post_id && l.user_id === currentUser.userId);
  const all = db.comments.filter(c => c.post_id === p.post_id);
  const roots = all.filter(c => !c.parent_id || !all.some(x => x.comment_id === c.parent_id));
  return `<div class="post-card">
    <div class="post-head">${avatar(p.user_id)}<div style="flex:1"><div class="who">${esc(userName(p.user_id))}</div><div class="time">${esc(p.time)} <span class="tag gray">${esc(p.topic || 'general')}</span></div></div></div>
    <div class="post-body">${mentionHtml(p.content)}</div>
    ${(p.images || []).length ? `<div class="post-images">${p.images.map(src => `<img src="${esc(src)}" onclick="lightbox('${esc(src)}')" alt="图片">`).join('')}</div>` : ''}
    <div class="post-actions">
      <span class="like ${liked ? 'liked' : ''}" data-like="${p.post_id}" onclick="toggleLike('${p.post_id}',this)"><span class="li">${liked ? '❤' : '🤍'}</span> <b class="lc">${likeCount}</b> 赞</span>
      <span onclick="focusComment('${p.post_id}')"><span>💬</span> ${all.length} 评论</span>
    </div>
    <div class="comment-list">${roots.map(c => commentHtml(c, all)).join('')}</div>
    <div class="comment-editor"><input id="cmt-${p.post_id}" placeholder="写下评论，回车发送..." onkeydown="commentKey(event,'${p.post_id}')"><button class="btn sm primary" onclick="sendComment('${p.post_id}')">发送</button></div>
  </div>`;
}
function commentHtml(c, all) {
  const kids = all.filter(x => x.parent_id === c.comment_id);
  return `<div class="comment-item">${avatar(c.user_id)}
    <div style="flex:1;min-width:0">
      <div class="comment-bubble">
        <div class="cname">${esc(userName(c.user_id))}${c.user_id === currentUser.userId ? ' <span class="tag gray">我</span>' : ''}</div>
        <div class="ctext">${mentionHtml(c.content)}</div>
        <div class="comment-meta"><span>${esc(String(c.created_at || '').slice(5))}</span><span onclick="showReply('${c.comment_id}')">回复</span>${(c.user_id === currentUser.userId || isSuperUser() || teamCanManage()) ? `<span onclick="delComment('${c.comment_id}','${c.post_id}')">删除</span>` : ''}</div>
      </div>
      <div id="reply-${c.comment_id}" class="reply-box hidden">
        <input placeholder="回复 ${esc(userName(c.user_id))}..." onkeydown="replyKey(event,'${c.post_id}','${c.comment_id}')">
        <button class="btn sm primary" onclick="sendReply('${c.post_id}','${c.comment_id}')">发送</button>
      </div>
      ${kids.length ? `<div class="replies">${kids.map(k => replyHtml(k, all)).join('')}</div>` : ''}
    </div></div>`;
}
function replyHtml(c, all) {
  const parent = all.find(x => x.comment_id === c.parent_id);
  return `<div class="comment-item">${avatar(c.user_id)}
    <div style="flex:1;min-width:0"><div class="comment-bubble">
      <div class="cname">${esc(userName(c.user_id))}${parent ? ` <span class="muted" style="font-weight:400">回复 @${esc(userName(parent.user_id))}</span>` : ''}</div>
      <div class="ctext">${mentionHtml(c.content)}</div>
      <div class="comment-meta"><span>${esc(String(c.created_at || '').slice(5))}</span><span onclick="showReply('${c.comment_id}')">回复</span>${(c.user_id === currentUser.userId || isSuperUser() || teamCanManage()) ? `<span onclick="delComment('${c.comment_id}','${c.post_id}')">删除</span>` : ''}</div>
    </div>
    <div id="reply-${c.comment_id}" class="reply-box hidden"><input placeholder="回复 ${esc(userName(c.user_id))}..." onkeydown="replyKey(event,'${c.post_id}','${c.comment_id}')"><button class="btn sm primary" onclick="sendReply('${c.post_id}','${c.comment_id}')">发送</button></div>
    </div></div>`;
}
function switchCircle(id) { activeCircle = id; activeTopic = 'all'; activePostFilter = 'all'; renderCircles(); }
function setPostFilter(f) { activePostFilter = f; renderCircles(); }
function setTopic(t) { activeTopic = t; renderCircles(); }
async function toggleLike(id, el) {
  try {
    const r = await API.likePost(id);
    if (r.liked) db.likes.push({ post_id:id, user_id:currentUser.userId });
    else db.likes = db.likes.filter(l => !(l.post_id === id && l.user_id === currentUser.userId));
    const heart = el.querySelector('.li'), cnt = el.querySelector('.lc');
    heart.classList.remove('pop'); void heart.offsetWidth;
    heart.textContent = r.liked ? '❤' : '🤍'; heart.classList.add('pop');
    el.classList.toggle('liked', r.liked); cnt.textContent = r.count;
  } catch (e) { toast(e.message, 'error'); }
}
function commentKey(e, postId) { if (e.key === 'Enter') sendComment(postId); }
function replyKey(e, postId, commentId) { if (e.key === 'Enter') sendReply(postId, commentId); }
function focusComment(postId) { const el = $('#cmt-' + postId); if (el) el.focus(); }
async function sendComment(postId) {
  const input = $('#cmt-' + postId), v = input.value.trim(); if (!v) { input.focus(); return; }
  try { await API.commentPost(postId, v); await refresh(); renderCircles(); toast('评论成功'); }
  catch (e) { toast(e.message, 'error'); }
}
function showReply(commentId) { const box = $('#reply-' + commentId); if (!box) return; box.classList.toggle('hidden'); if (!box.classList.contains('hidden')) box.querySelector('input').focus(); }
async function sendReply(postId, commentId) {
  const box = $('#reply-' + commentId); if (!box) return;
  const input = box.querySelector('input'), v = input.value.trim(); if (!v) { input.focus(); return; }
  /* 二级评论统一挂到顶层评论下，保证回复链始终可见 */
  const target = db.comments.find(c => c.comment_id === commentId);
  const parentId = target && target.parent_id ? target.parent_id : commentId;
  try { await API.commentPost(postId, v, parentId); await refresh(); renderCircles(); toast('回复成功'); }
  catch (e) { toast(e.message, 'error'); }
}
async function delComment(id, postId) {
  if (!confirm('确定删除这条评论？其下回复也会一并删除。')) return;
  try { await API.deleteComment(id); await refresh(); renderCircles(); toast('评论已删除'); }
  catch (e) { toast(e.message, 'error'); }
}
function newPost() {
  openModal('发布动态', `<label>圈子</label><select id="m-circle">${db.circles.map(c => `<option value="${c.circle_id}" ${c.circle_id === activeCircle ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <label>话题</label><select id="m-topic">${['general','需求','设计','技术','分享'].map(t => `<option>${t}</option>`).join('')}</select>
    <label>内容（输入 @姓名 可提醒成员）</label><textarea id="m-content" placeholder="分享你的想法..."></textarea>
    <label>图片（可选，≤5MB）</label><input type="file" id="m-image" accept="image/*">`, async () => {
    const content = $('#m-content').value.trim(); if (!content) { toast('请输入内容'); return false; }
    let images = [];
    const file = $('#m-image').files[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) { toast('图片不能超过 5MB', 'error'); return false; }
      loading(true);
      try { const dataUrl = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); }); const up = await API.uploadImage(dataUrl); images = [up.url]; }
      finally { loading(false); }
    }
    const mentions = users().filter(u => content.includes('@' + u.name)).map(u => u.user_id);
    await API.createPost({ content, circleId: $('#m-circle').value, topic: $('#m-topic').value, images, mentions });
    activeCircle = $('#m-circle').value; activePostFilter = 'all'; activeTopic = 'all';
    await refresh(); renderCircles(); toast('发布成功');
  });
}
function newCircle() { if (!teamCanManage()) { toast('只有团队创建者或管理员可以创建圈子', 'error'); return; } openModal('新建圈子', `<label>圈子名称</label><input id="m-name" placeholder="如：技术兴趣小组">
    <p class="muted" style="margin-top:8px;font-size:12px">圈子归属于当前团队「${esc((db.team || {}).name || '')}」，仅本团队成员可见。</p>`, async () => { const name = $('#m-name').value.trim(); if (!name) { toast('请输入名称'); return false; } const r = await API.createCircle(name); activeCircle = r.circleId; await refresh(); renderCircles(); toast('圈子已创建'); }); }
async function joinCircle() { await API.joinCircle(activeCircle); toast('已加入圈子'); }
function quickNewPost() { goto('circles'); setTimeout(newPost, 60); }

/* ================= 即时通讯（微信风格）================= */
const EMOJIS = ['😀','😄','😁','😂','🙂','😉','😍','🤔','👍','👏','🙏','💪','🎉','🔥','✅','❤️','😅','😭','🤣','👌'];
let chatListPoll = null;

function chatTitleOf(c) {
  if (!c) return '';
  if (c.chat_type === 'group') return c.name || '群聊';
  const other = (c.members || []).find(id => id !== currentUser.userId);
  return userName(other) || '私聊';
}
function chatAvatarHtml(c) {
  const t = chatTitleOf(c);
  if (c.chat_type === 'group') return `<div class="chat-ava grp" style="background:linear-gradient(135deg,var(--primary),var(--primary-d))">${esc(t.slice(0, 1))}</div>`;
  const other = (c.members || []).find(id => id !== currentUser.userId);
  return `<div class="chat-ava" style="background:${userColor(other)}">${esc((userName(other) || '?').slice(-1))}</div>`;
}
function fmtMsgTime(ts) { const d = new Date(ts || Date.now()); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function fmtDay(ts) { const d = new Date(ts || Date.now()); return `${d.getMonth() + 1}月${d.getDate()}日`; }

async function renderChat() {
  try { db.chats = await API.chats(); } catch (e) {}
  const chats = db.chats || [];
  if (!activeChat || !chats.find(c => c.chat_id === activeChat)) activeChat = chats.length ? chats[0].chat_id : null;
  const cur = chats.find(c => c.chat_id === activeChat) || null;
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>即时通讯</h2><p>团队群聊与一对一私聊 · 消息自动同步 · @ 提醒</p></div>
      <div style="display:flex;gap:8px"><button class="btn ghost" onclick="openContacts()">☎ 通讯录</button><button class="btn ghost" onclick="newChat('direct')">＋ 私聊</button><button class="btn primary" onclick="newChat('group')">＋ 发起群聊</button></div></div>
    <div class="chat-layout">
      <div class="chat-side">
        <div class="chat-side-head"><b>会话 ${chats.length}</b><button class="mini-btn" title="发起会话" onclick="newChat()">${ic('plus','sm')}</button></div>
        <div class="chat-list" id="chat-list">${chats.length ? chats.map(chatItemHtml).join('') : '<p class="muted" style="padding:16px;font-size:12.5px;line-height:1.7">还没有会话。<br>点右上「私聊」或「发起群聊」开始。</p>'}</div>
      </div>
      <div class="chat-main" id="chat-main">${cur ? chatMainHtml(cur) : '<div class="chat-empty">选择左侧会话开始聊天</div>'}</div>
    </div>`;
  if (cur) { await loadMessages(true); startChatPoll(); }
}
function chatItemHtml(c) {
  const last = c.last;
  const preview = !last ? '暂无消息'
    : last.msg_type === 'image' ? '[图片]'
    : last.msg_type === 'audio' ? '[语音消息]'
    : last.msg_type === 'file' ? '[文件] ' + ((last.attachments || [])[0] || {}).name || '[文件]'
    : String(last.content).slice(0, 24);
  const kindTag = CHAT_KIND_LABEL[c.kind] ? `<span class="chat-kind-tag ${c.kind}">${CHAT_KIND_LABEL[c.kind]}</span>` : '';
  return `<div class="chat-item ${activeChat === c.chat_id ? 'active' : ''}" onclick="openChat('${c.chat_id}')">
    ${chatAvatarHtml(c)}
    <div class="ci-main">
      <div class="ci-top"><span class="ci-name">${esc(chatTitleOf(c))}${kindTag}</span><span class="ci-time">${last ? fmtMsgTime(last.ts) : ''}</span></div>
      <div class="ci-last">${last && last.user_id !== currentUser.userId && last.user_id !== 'system' ? esc(userName(last.user_id)) + '：' : ''}${esc(preview)}</div>
    </div>
    ${c.unread ? `<span class="chat-unread">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}
  </div>`;
}
function chatMainHtml(c) {
  const isGroup = c.chat_type === 'group';
  const sys = chatIsSystem(c);
  const kindTxt = c.kind === 'team' ? '团队大群 · 团队成员自动同步' : c.kind === 'project' ? '项目群 · 项目成员自动同步' : '';
  return `<div class="chat-head">${chatAvatarHtml(c)}
      <div><div class="ch-name">${esc(chatTitleOf(c))}${sys ? `<span class="chat-kind-tag ${c.kind}">${CHAT_KIND_LABEL[c.kind]}</span>` : ''}</div>
        <div class="ch-sub">${isGroup ? (c.members || []).length + ' 位成员 · ' + (kindTxt || (c.memberUsers || []).map(u => u.name).join('、')) : '一对一会话'}</div></div>
      <div style="margin-left:auto;display:flex;gap:2px">
        ${isGroup && chatCanAdmin(c) && !sys ? `<button class="mini-btn" title="邀请成员" onclick="addChatMembers('${c.chat_id}')">${ic('users','sm')}</button>` : ''}
        ${isGroup ? `<button class="mini-btn" title="${sys ? '查看群成员' : '群管理'}" onclick="openGroupAdmin('${c.chat_id}')">⚙</button>` : ''}
        ${sys ? '' : `<button class="mini-btn" title="${isGroup ? '退出 / 解散群聊' : '删除会话'}" onclick="removeChat('${c.chat_id}')">${ic('trash','sm')}</button>`}
      </div></div>
    <div class="chat-scroll" id="chat-scroll"></div>
    <div class="chat-edit">
      <div class="chat-tools">
        <button class="tool-btn" title="表情" onclick="toggleEmoji()">😊</button>
        ${isGroup ? `<button class="tool-btn" title="@ 成员" onclick="toggleAtPanel()">@ 成员</button>` : ''}
        <button class="tool-btn" title="发送图片" onclick="pickChatImage()">${ic('image','sm')}</button>
        <button class="tool-btn" title="发送文件" onclick="pickChatFile()">📎 文件</button>
        <button class="tool-btn" title="屏幕截图" onclick="captureScreen()">▣ 截图</button>
        <button class="tool-btn" title="语音消息" onclick="toggleVoice()">🎙 语音</button>
        <button class="tool-btn" title="语音通话" onclick="RTC.startCall('audio')">☎ 语音通话</button>
        <button class="tool-btn" title="视频通话" onclick="RTC.startCall('video')">📹 视频通话</button>
        <div class="tool-group"><button class="tool-btn more" title="更多" onclick="toggleToolMenu('more')">⋯ 更多</button>
          <div class="tool-pop" id="tool-more">
            <button onclick="RTC.startMeeting()">♧ 发起会议</button>
            ${isGroup ? `<button onclick="openGroupAdmin('${c.chat_id}')">♙ 群成员与群管理</button>` : ''}
          </div></div>
        <input type="file" id="chat-img" accept="image/*" class="hidden" onchange="sendChatImage(this)">
        <input type="file" id="chat-file" class="hidden" onchange="sendChatFile(this)">
        <span class="hint" style="margin-left:auto;font-size:11px;color:var(--muted)"></span></div>
      <div class="emoji-bar hidden" id="emoji-bar">${EMOJIS.map(e => `<span onclick="insertEmoji('${e}')">${e}</span>`).join('')}</div>
      <div class="at-bar hidden" id="at-bar">${(c.members || []).map(id => {
        const u = db.users.find(x => (x.user_id === id || x.userId === id));
        return (u && (u.user_id !== currentUser.userId && u.userId !== currentUser.userId)) ? `<span data-name="${esc(u.name)}" onclick="insertMention(this.dataset.name)">@ ${esc(u.name)}</span>` : '';
      }).join('') || '<span class="muted">暂无其他成员</span>'}</div>
      <div class="voice-bar hidden" id="voice-bar"><span class="rec-dot"></span><span id="voice-timer">00:00</span>
        <button class="btn ghost sm" onclick="cancelVoice()">取消</button><button class="btn danger sm" onclick="stopVoice()">发送语音</button></div>
      <textarea id="chat-input" placeholder="输入消息..." onkeydown="chatKey(event)" oninput="chatDraftText=this.value" onpaste="chatPaste(event)"></textarea>
      <div class="chat-send-row"><span class="hint" style="font-size:11px;color:var(--muted)">Enter 发送 · Shift+Enter 换行 · 可粘贴截图</span><button class="btn primary sm" onclick="sendChat()">${ic('send','sm')} 发送</button></div>
    </div>`;
}
async function loadMessages(reset) {
  if (!activeChat) return;
  try {
    const r = await API.messages(activeChat, reset ? 0 : lastMsgTs);
    const rows = r.rows || [];
    if (reset) { chatMessages = rows; lastMsgTs = 0; }
    else { rows.forEach(m => { if (!chatMessages.find(x => x.msg_id === m.msg_id)) chatMessages.push(m); }); }
    if (chatMessages.length) lastMsgTs = Math.max(lastMsgTs, ...chatMessages.map(m => m.ts || 0));
    if (reset || rows.length) renderMessages();
    if (reset || rows.some(m => m.user_id !== currentUser.userId)) await markChatRead();
    const ta = $('#chat-input'); if (ta && !ta.value && chatDraftText) ta.value = chatDraftText;
  } catch (e) {}
}
function renderMessages() {
  const box = $('#chat-scroll'); if (!box) return;
  const c = (db.chats || []).find(x => x.chat_id === activeChat);
  let html = '', lastDay = '';
  chatMessages.forEach(m => {
    const day = fmtDay(m.ts);
    if (day !== lastDay) { html += `<div class="msg-day"><span>${day}</span></div>`; lastDay = day; }
    /* 系统提示（如成员加入/退出团队、项目群成员变动）：居中灰条，不显示头像与撤回 */
    if (m.msg_type === 'system') { html += `<div class="msg-sys"><span>${esc(m.content)}</span></div>`; return; }
    const me = m.user_id === currentUser.userId;
    html += `<div class="msg-row ${me ? 'me' : ''}">
      <div class="mava" style="background:${userColor(m.user_id)}">${esc((userName(m.user_id) || '?').slice(-1))}</div>
      <div class="msg-body">
        ${!me && c && c.chat_type === 'group' ? `<div class="msg-who">${esc(userName(m.user_id))}</div>` : ''}
        ${(m.images || []).length ? `<div class="msg-images">${m.images.map(src => `<img src="${esc(src)}" onclick="lightbox('${esc(src)}')" alt="图片">`).join('')}</div>` : ''}
        ${m.msg_type === 'audio' ? attachmentHtml(m, true) : ''}
        ${m.msg_type === 'file' ? attachmentHtml(m, false) : ''}
        ${m.content && m.msg_type !== 'file' ? `<div class="msg-bubble">${mentionHtml(m.content)}</div>` : ''}
        <div class="msg-time"><span>${fmtMsgTime(m.ts)}</span>${(me || (c && chatCanAdmin(c))) ? `<span class="msg-del" title="${me ? '撤回这条消息' : '群主/管理员撤回成员消息'}" onclick="delMessage('${m.msg_id}')">撤回</span>` : ''}</div>
      </div></div>`;
  });
  box.innerHTML = html || '<div class="chat-empty">还没有消息，发第一条吧</div>';
  box.scrollTop = box.scrollHeight;
}
async function markChatRead() {
  const c = (db.chats || []).find(x => x.chat_id === activeChat);
  if (c && c.unread) { c.unread = 0; updateBadge(); const el = $('#chat-list'); if (el) el.innerHTML = (db.chats || []).map(chatItemHtml).join(''); }
  try { await API.readChat(activeChat, Date.now()); } catch (e) {}
}
function openChat(id) {
  if (id === activeChat) return;
  activeChat = id; chatMessages = []; lastMsgTs = 0; chatDraftText = ''; stopChatPoll();
  renderChat();
}
function chatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
}
async function sendChat() {
  const ta = $('#chat-input'); if (!ta) return;
  const v = ta.value.trim(); if (!v) { ta.focus(); return; }
  try {
    await API.sendMessage(activeChat, { content: v });
    ta.value = ''; chatDraftText = '';
    await loadMessages(false); await refreshChatList(true);
    const box = $('#chat-scroll'); if (box) box.scrollTop = box.scrollHeight;
  } catch (e) { toast(e.message, 'error'); }
}
function insertEmoji(e) { const ta = $('#chat-input'); if (!ta) return; ta.value += e; chatDraftText = ta.value; ta.focus(); }
function toggleAtPanel() {
  const b = $('#at-bar'); if (b) b.classList.toggle('hidden');
  const eb = $('#emoji-bar'); if (eb) eb.classList.add('hidden');
}
function insertMention(name) {
  const ta = $('#chat-input'); if (!ta) return;
  ta.value += '@' + name + ' ';
  chatDraftText = ta.value; ta.focus();
  const b = $('#at-bar'); if (b) b.classList.add('hidden');
}
function toggleEmoji() { const b = $('#emoji-bar'); if (b) b.classList.toggle('hidden'); }
function pickChatImage() { const f = $('#chat-img'); if (f) f.click(); }
async function sendChatImage(input) {
  const file = input.files[0]; if (!file) return;
  if (file.size > 5 * 1024 * 1024) { toast('图片不能超过 5MB', 'error'); input.value = ''; return; }
  loading(true);
  try {
    const dataUrl = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
    const up = await API.uploadImage(dataUrl);
    await API.sendMessage(activeChat, { content: '', images: [up.url] });
    await loadMessages(false); await refreshChatList(true);
    toast('图片已发送');
  } catch (e) { toast(e.message, 'error'); } finally { loading(false); input.value = ''; }
}
function fmtSize(n) { n = Number(n || 0); return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? (n / 1024).toFixed(0) + ' KB' : n + ' B'; }
function fmtDuration(sec) { sec = Number(sec || 0); return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0'); }
function attachmentHtml(m, audio) {
  const a = (m.attachments || [])[0] || {};
  if (audio) return `<div class="msg-audio"><button class="audio-play" onclick="playVoice(this,'${esc(a.url)}')">▶</button>
      <div class="audio-wave"><span style="width:60%"></span></div><span class="audio-dur">${fmtDuration(m.duration)}</span></div>`;
  return `<a class="msg-file" href="${esc(a.url)}?download=1" download="${esc(a.name)}"><span class="file-ico">📎</span>
      <span class="file-meta"><b>${esc(a.name)}</b><small>${fmtSize(a.size)} · 点击下载</small></span></a>`;
}
function playVoice(btn, url) {
  let a = btn._audio;
  if (!a) { a = btn._audio = new Audio(url); a.onended = () => btn.textContent = '▶'; }
  if (a.paused) { a.play(); btn.textContent = '❚❚'; } else { a.pause(); btn.textContent = '▶'; }
}
function toggleToolMenu(id) {
  $$('.tool-pop').forEach(p => { if (p.id !== 'tool-' + id) p.classList.remove('open'); });
  const el = $('#tool-' + id); if (el) el.classList.toggle('open');
}
async function readFileData(file) {
  return new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = reject; fr.readAsDataURL(file); });
}
async function sendChatFile(input) {
  const file = input.files && input.files[0]; if (!file) return;
  if (file.size > 20 * 1024 * 1024) { toast('文件不能超过 20MB', 'error'); input.value = ''; return; }
  loading(true);
  try {
    const up = await API.uploadFile(file.name, await readFileData(file), file.type || 'application/octet-stream');
    const audio = /^audio\//.test(file.type || '');
    await API.sendMessage(activeChat, { content: audio ? '[语音]' : '', attachments: [up], msgType: audio ? 'audio' : 'file', duration: 0 });
    await loadMessages(false); await refreshChatList(true); toast(audio ? '语音已发送' : '文件已发送');
  } catch (e) { toast(e.message, 'error'); } finally { loading(false); input.value = ''; }
}
async function captureScreen() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { toast('当前浏览器不支持屏幕截图，请用最新版 Chrome/Edge', 'error'); return; }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:false });
    const video = document.createElement('video'); video.srcObject = stream; await video.play();
    const canvas = document.createElement('canvas'); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    stream.getTracks().forEach(t => t.stop());
    const up = await API.uploadImage(dataUrl);
    await API.sendMessage(activeChat, { content:'', images:[up.url] });
    await loadMessages(false); await refreshChatList(true); toast('截图已发送');
  } catch (e) { if (e.name !== 'NotAllowedError') toast('截图失败：' + e.message, 'error'); }
}
function chatPaste(e) {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const it of items) {
    if (it.type.startsWith('image/')) {
      e.preventDefault(); const file = it.getAsFile(); if (!file) return;
      const fr = new FileReader(); fr.onload = async () => {
        try { const up = await API.uploadImage(fr.result); await API.sendMessage(activeChat, { content:'', images:[up.url] }); await loadMessages(false); await refreshChatList(true); toast('截图已发送'); }
        catch (err) { toast(err.message, 'error'); }
      }; fr.readAsDataURL(file); return;
    }
  }
}
let voiceRecorder = null, voiceChunks = [], voiceTimer = null, voiceSeconds = 0;
async function toggleVoice() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') { toast('当前环境不支持录音，请使用 localhost 或 HTTPS', 'error'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
    voiceRecorder = new MediaRecorder(stream); voiceChunks = []; voiceSeconds = 0;
    voiceRecorder.ondataavailable = e => { if (e.data.size) voiceChunks.push(e.data); };
    voiceRecorder.start();
    $('#voice-bar').classList.remove('hidden');
    voiceTimer = setInterval(() => { voiceSeconds++; const el = $('#voice-timer'); if (el) el.textContent = fmtDuration(voiceSeconds); }, 1000);
  } catch (e) { toast('无法使用麦克风：' + e.message, 'error'); }
}
function stopVoice() { if (voiceRecorder && voiceRecorder.state !== 'inactive') voiceRecorder.stop(); }
function cancelVoice() { if (voiceRecorder && voiceRecorder.state !== 'inactive') voiceRecorder.onstop = null; finishVoice(true); }
function finishVoice(cancelled) {
  clearInterval(voiceTimer);
  const bar = $('#voice-bar'); if (bar) bar.classList.add('hidden');
  if (voiceRecorder) { voiceRecorder.stream.getTracks().forEach(t => t.stop()); voiceRecorder = null; }
  if (cancelled || !voiceChunks.length) return;
  const type = voiceChunks[0].type || 'audio/webm';
  const blob = new Blob(voiceChunks, { type });
  const fr = new FileReader();
  fr.onload = async () => {
    try {
      const ext = type.includes('ogg') ? 'ogg' : 'webm';
      const up = await API.uploadFile('语音消息.' + ext, fr.result, type);
      await API.sendMessage(activeChat, { content:'[语音]', attachments:[up], msgType:'audio', duration:Math.max(1, voiceSeconds) });
      await loadMessages(false); await refreshChatList(true);
    } catch (e) { toast(e.message, 'error'); }
  };
  fr.readAsDataURL(blob);
}
/* 录音结束时由 ondataavailable 完成后再上传 */
const _startVoice = toggleVoice;
toggleVoice = async function() {
  await _startVoice();
  if (voiceRecorder) voiceRecorder.onstop = () => finishVoice(false);
};

async function delMessage(msgId) {
  if (!confirm('撤回这条消息？所有人都会看不到。')) return;
  try { await API.deleteMessage(activeChat, msgId); chatMessages = chatMessages.filter(m => m.msg_id !== msgId); renderMessages(); await refreshChatList(true); }
  catch (e) { toast(e.message, 'error'); }
}
function handleRealtimeEvent(ev) {
  try {
    const d = ev.data || {};
    if (ev.type === 'message' || ev.type === 'message-deleted') {
      if (activeChat && d.chatId === activeChat) loadMessages(false);
      else refreshChatList(true);
    } else if (ev.type === 'notification') {
      if (typeof refreshNotifications === 'function') refreshNotifications();
      if (typeof updateBadge === 'function') updateBadge();
    } else if (ev.type === 'rtc-invite') {
      const label = { audio:'语音通话', video:'视频通话', meeting:'会议' }[ev.data.kind] || '通话';
      if (ev.data.chatId === activeChat && typeof toast === 'function') toast('收到' + label + '邀请：' + (ev.data.text || ''));
      if (typeof refreshChatList === 'function') refreshChatList(true);
    }
  } catch (e) { console.warn('realtime event', e); }
}
function startChatPoll() {
  stopChatPoll();
  if (API.token && typeof EventSource !== 'undefined') {
    try {
      eventSource = new EventSource(API.base + '/api/events?token=' + encodeURIComponent(API.token));
      eventSource.onmessage = e => { try { handleRealtimeEvent(JSON.parse(e.data)); } catch (_) {} };
      eventSource.onerror = () => {
        if (eventSource) { eventSource.close(); eventSource = null; }
        if (!chatPoll) chatPoll = setInterval(() => loadMessages(false), 3000);
      };
      chatListPoll = setInterval(() => refreshChatList(true), 15000);
      return;
    } catch (_) {}
  }
  chatPoll = setInterval(() => loadMessages(false), 3000);
  chatListPoll = setInterval(() => refreshChatList(true), 9000);
}
function stopChatPoll() {
  if (eventSource) { eventSource.close(); eventSource = null; }
  clearInterval(chatPoll); clearInterval(chatListPoll); chatPoll = null; chatListPoll = null;
}
async function refreshChatList(silent) {
  try {
    const rows = await API.chats();
    const prevUnread = chatUnreadTotal();
    db.chats = rows; updateBadge();
    const el = $('#chat-list'); if (el) el.innerHTML = rows.length ? rows.map(chatItemHtml).join('') : el.innerHTML;
    if (!silent && chatUnreadTotal() > prevUnread) toast('收到新消息');
  } catch (e) {}
}
/* ===== V5.3 通讯录 & 新建会话（私聊 / 群聊统一弹窗） ===== */
let newChatMode = 'group', newChatContacts = [];
const newChatSelected = new Set();
const TEAM_ROLE_TXT = { super:'超级管理员', owner:'团队创建者', admin:'团队管理员', member:'成员' };

async function openContacts() {
  loading(true);
  try {
    const r = await API.contacts();
    newChatContacts = r.rows || [];
    if (!newChatContacts.length) { loading(false); toast('当前团队还没有其他成员，可到团队管理中添加', 'error'); return; }
    openModal('团队通讯录 · ' + ((r.team && r.team.name) || ''), `
      <p class="muted sys-hint">本团队全部成员自动成为你的联系人，无需手动添加；点击「私聊」即可发起会话。</p>
      <input class="nc-search" id="nc-contact-search" placeholder="搜索姓名或账号" oninput="filterContactRows()">
      <div class="nc-list" id="nc-contact-list">${newChatContacts.map(contactRowHtml).join('')}</div>`, null, '');
  } catch (e) { toast(e.message, 'error'); }
  finally { loading(false); }
}
function contactRowHtml(u) {
  const role = TEAM_ROLE_TXT[u.teamRole] || '成员';
  return `<div class="nc-row nc-contact" data-search="${esc((u.name + ' ' + u.account).toLowerCase())}">
    <div class="nc-ava" style="background:${esc(u.color || 'var(--primary)')}">${esc((u.name || '?').slice(-1))}<span class="live ${u.online ? 'on' : ''}"></span></div>
    <div class="nc-info"><div class="nc-name">${esc(u.name)} <span class="role-pill ${u.teamRole === 'member' ? 'member' : ''}">${role}</span>${u.online ? '<span class="nc-online">在线</span>' : ''}</div>
      <div class="nc-sub">@${esc(u.account)}${u.duty ? ' · 分工：' + esc(u.duty) : (u.title ? ' · ' + esc(u.title) : '')}</div></div>
    <button type="button" class="btn primary sm nc-go" onclick="closeModal();startDirectWith('${u.user_id}')">私聊</button>
  </div>`;
}
function filterContactRows() {
  const q = (($('#nc-contact-search') || {}).value || '').trim().toLowerCase();
  $$('#nc-contact-list .nc-contact').forEach(el => { el.style.display = (!q || (el.dataset.search || '').includes(q)) ? '' : 'none'; });
}
async function startDirectWith(uid) {
  try {
    loading(true);
    const r = await API.createChat({ chatType:'direct', name:'', memberIds:[uid] });
    activeChat = r.chatId; chatMessages = []; lastMsgTs = 0;
    if (currentPage !== 'chat') { currentPage = 'chat'; $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === 'chat')); }
    await refresh();
    await renderChat();
    toast(r.existed ? '已打开已有私聊' : '私聊已创建');
  } catch (e) { toast(e.message, 'error'); }
  finally { loading(false); }
}
async function newChat(type) {
  newChatMode = type === 'direct' ? 'direct' : 'group';
  newChatSelected.clear();
  loading(true);
  try {
    const r = await API.contacts();
    newChatContacts = r.rows || [];
  } catch (e) { toast(e.message, 'error'); loading(false); return; }
  loading(false);
  if (!newChatContacts.length) { toast('当前团队还没有其他成员，请先到团队管理中添加成员', 'error'); return; }
  openModal('发起会话', `
    <div class="nc-tabs"><button type="button" class="nc-tab" data-mode="direct" onclick="switchNewChatMode('direct')">私聊 · 一对一</button><button type="button" class="nc-tab" data-mode="group" onclick="switchNewChatMode('group')">群聊 · 多人</button></div>
    <div class="nc-pane" id="nc-pane-direct">
      <p class="muted sys-hint">从本团队通讯录中选择一位成员，点击即可开始私聊（已有会话会直接打开）。</p>
      <input class="nc-search" id="nc-search-direct" placeholder="搜索姓名或账号" oninput="filterNewChat('direct')">
      <div class="nc-list" id="nc-list-direct">${newChatContacts.map(u => newChatRowHtml(u, 'direct')).join('')}</div>
    </div>
    <div class="nc-pane" id="nc-pane-group">
      <label>群聊名称</label><input id="m-name" placeholder="如：前端小组 / 需求评审" maxlength="40">
      <div class="nc-chips" id="nc-chips"><span class="muted">尚未选择成员</span></div>
      <div class="nc-tools"><input class="nc-search" id="nc-search-group" placeholder="搜索姓名或账号" oninput="filterNewChat('group')">
        <button type="button" class="link-btn" onclick="newChatSelectAll()">全选</button><button type="button" class="link-btn" onclick="newChatClearAll()">清空</button></div>
      <div class="nc-list" id="nc-list-group">${newChatContacts.map(u => newChatRowHtml(u, 'group')).join('')}</div>
      <p class="muted sys-hint">群聊创建后会出现在左侧会话列表；团队大群与项目群由系统自动创建并同步成员。</p>
    </div>`, async () => {
    if (newChatMode === 'direct') {
      const row = $('#nc-list-direct .nc-row.on');
      if (!row) { toast('请选择一位成员'); return false; }
      await startDirectWith(row.dataset.uid);
    } else {
      const ids = Array.from(newChatSelected);
      if (!ids.length) { toast('请至少选择一位成员'); return false; }
      try {
        const r = await API.createChat({ chatType:'group', name: ($('#m-name').value.trim() || '新建群聊'), memberIds: ids });
        activeChat = r.chatId;
        await refresh(); await renderChat();
        toast('群聊已创建');
      } catch (e) { toast(e.message, 'error'); return false; }
    }
  }, '确定');
  switchNewChatMode(newChatMode);
}
function newChatRowHtml(u, mode) {
  const role = TEAM_ROLE_TXT[u.teamRole] || '成员';
  return `<div class="nc-row" data-uid="${u.user_id}" data-search="${esc((u.name + ' ' + u.account).toLowerCase())}" onclick="newChatPick(this, '${mode}')">
    <span class="nc-check">✓</span>
    <div class="nc-ava" style="background:${esc(u.color || 'var(--primary)')}">${esc((u.name || '?').slice(-1))}<span class="live ${u.online ? 'on' : ''}"></span></div>
    <div class="nc-info"><div class="nc-name">${esc(u.name)} <span class="role-pill ${u.teamRole === 'member' ? 'member' : ''}">${role}</span>${u.online ? '<span class="nc-online">在线</span>' : ''}${u.chatId ? '<span class="nc-haschat">已有会话</span>' : ''}</div>
      <div class="nc-sub">@${esc(u.account)}${u.duty ? ' · 分工：' + esc(u.duty) : (u.title ? ' · ' + esc(u.title) : '')}</div></div>
  </div>`;
}
function switchNewChatMode(mode) {
  newChatMode = mode === 'direct' ? 'direct' : 'group';
  $$('.nc-tab').forEach(b => b.classList.toggle('on', b.dataset.mode === newChatMode));
  const pd = $('#nc-pane-direct'), pg = $('#nc-pane-group');
  if (pd) pd.classList.toggle('hidden', newChatMode !== 'direct');
  if (pg) pg.classList.toggle('hidden', newChatMode !== 'group');
  const ok = $('#modal-ok'); if (ok) ok.textContent = newChatMode === 'direct' ? '开始私聊' : '创建群聊';
}
function newChatPick(el, mode) {
  if (mode === 'direct') {
    $$('#nc-list-direct .nc-row').forEach(r => r.classList.toggle('on', r === el));
  } else {
    el.classList.toggle('on');
    const uid = el.dataset.uid;
    if (el.classList.contains('on')) newChatSelected.add(uid); else newChatSelected.delete(uid);
    renderNewChatChips();
  }
}
function renderNewChatChips() {
  const box = $('#nc-chips'); if (!box) return;
  const picked = newChatContacts.filter(u => newChatSelected.has(u.user_id));
  box.innerHTML = picked.length ? picked.map(u => `<span class="nc-chip">${esc(u.name)}<i onclick="removeNewChatPick('${u.user_id}')">×</i></span>`).join('') : '<span class="muted">尚未选择成员</span>';
}
function removeNewChatPick(uid) {
  newChatSelected.delete(uid);
  const row = $(`#nc-list-group .nc-row[data-uid="${uid}"]`); if (row) row.classList.remove('on');
  renderNewChatChips();
}
function newChatSelectAll() {
  $$('#nc-list-group .nc-row').forEach(r => { if (r.style.display !== 'none') { r.classList.add('on'); newChatSelected.add(r.dataset.uid); } });
  renderNewChatChips();
}
function newChatClearAll() {
  newChatSelected.clear();
  $$('#nc-list-group .nc-row').forEach(r => r.classList.remove('on'));
  renderNewChatChips();
}
function filterNewChat(mode) {
  const q = (($(mode === 'direct' ? '#nc-search-direct' : '#nc-search-group') || {}).value || '').trim().toLowerCase();
  $$(`#nc-list-${mode} .nc-row`).forEach(el => { el.style.display = (!q || (el.dataset.search || '').includes(q)) ? '' : 'none'; });
}
function addChatMembers(chatId) {
  const c = (db.chats || []).find(x => x.chat_id === chatId); if (!c) return;
  if (chatIsSystem(c)) { toast(c.kind === 'team' ? '团队大群成员由团队成员自动同步，请到团队管理中添加成员' : '项目群成员由项目成员自动同步，请到项目成员中调整', 'error'); return; }
  if (!chatCanAdmin(c)) { toast('只有群主或群管理员可以邀请成员', 'error'); return; }
  const candidates = users().filter(u => !(c.members || []).includes(u.user_id));
  openModal('邀请成员进群', `<p class="muted" style="margin-bottom:8px">群聊「${esc(chatTitleOf(c))}」</p>
    <div class="picker" id="m-picker">${candidates.map(u => `<span class="pk" data-uid="${u.user_id}" onclick="this.classList.toggle('on')">${esc(u.name)}</span>`).join('') || '<span class="muted">所有成员都已在群里</span>'}</div>`, async () => {
    const ids = $$('#m-picker .pk.on').map(el => el.dataset.uid);
    if (!ids.length) { toast('请选择成员'); return false; }
    await API.addChatMembers(chatId, ids); await refresh(); await renderChat(); toast('已邀请');
  }, '邀请');
}
async function removeChat(chatId) {
  const c = (db.chats || []).find(x => x.chat_id === chatId);
  if (chatIsSystem(c)) { toast(c.kind === 'team' ? '团队大群随团队自动创建，不能退出或解散；如需离开请前往团队管理' : '项目群随项目自动创建，成员随项目成员自动同步', 'error'); return; }
  const isOwner = c && c.chat_type === 'group' && (c.owner_id === currentUser.userId || isSuperUser());
  if (!confirm(!c || c.chat_type !== 'group' ? '删除该私聊会话？' : (isOwner ? '你是群主，确认解散该群聊？解散后聊天记录会被清空且不可恢复。' : '退出该群聊？退出后将不再接收群消息。'))) return;
  try { await API.deleteChat(chatId); activeChat = null; chatMessages = []; await refresh(); await renderChat(); toast('已处理'); }
  catch (e) { toast(e.message, 'error'); }
}
/* 群管理：成员列表 + 设/取消管理员 + 移出成员 + 改群名（仅群主与群管理员可操作） */
function openGroupAdmin(chatId) {
  const c = (db.chats || []).find(x => x.chat_id === chatId); if (!c) return;
  const admin = chatCanAdmin(c), owner = isSuperUser() || c.owner_id === currentUser.userId;
  const members = (c.memberUsers && c.memberUsers.length ? c.memberUsers : users().filter(u => (c.members || []).includes(u.user_id)));
  const admins = c.admins || [];
  const sys = chatIsSystem(c);
  if (sys) {
    openModal(CHAT_KIND_LABEL[c.kind] + '成员', `
      <div class="group-admin-head"><div><b>${esc(chatTitleOf(c))}</b><span class="muted" style="font-size:12px;margin-left:8px">${members.length} 位成员</span></div></div>
      <p class="muted sys-hint">${c.kind === 'team' ? '团队大群自动包含本团队全部成员：新成员加入团队自动进群，被移出团队自动退群；群名随团队名称同步。' : '项目群自动包含本项目全部成员：调整项目成员时自动同步；群名随项目名称同步。'}</p>
      <div class="group-members">${members.map(u => {
        const uid = u.userId || u.user_id; const isMeU = uid === currentUser.userId;
        return `<div class="team-mrow"><div class="avatar" style="background:${esc(u.color || '#6b7688')}">${esc((u.name || '?').slice(-1))}</div>
          <div class="tm-info"><b>${esc(u.name)} ${isMeU ? '<span class="tag gray">我</span>' : ''}</b><small>@${esc(u.account || '')}</small></div>
          ${uid === c.owner_id ? '<span class="role-pill">' + (c.kind === 'team' ? '团队创建者' : '项目创建者') + '</span>' : '<span class="role-pill member">成员</span>'}</div>`;
      }).join('')}</div>
    `, null, '');
    return;
  }
  openModal('群管理 · ' + esc(chatTitleOf(c)), `
    <div class="group-admin-head">
      <div><b>${esc(chatTitleOf(c))}</b><span class="muted" style="font-size:12px;margin-left:8px">${members.length} 位成员 · 群主：${esc(userName(c.owner_id))}</span></div>
      ${admin ? `<button class="btn ghost sm" onclick="groupRename('${chatId}')">修改群名称</button>` : ''}
    </div>
    ${admin ? '' : '<p class="muted" style="font-size:12px;margin:8px 0">只有群主和群管理员可以管理群成员。</p>'}
    <div class="group-members">${members.map(u => {
      const uid = u.userId || u.user_id; const isOwnerU = uid === c.owner_id; const isAdm = admins.includes(uid); const isMeU = uid === currentUser.userId;
      return `<div class="team-mrow"><div class="avatar" style="background:${esc(u.color || '#6b7688')}">${esc((u.name || '?').slice(-1))}</div>
        <div class="tm-info"><b>${esc(u.name)} ${isMeU ? '<span class="tag gray">我</span>' : ''}</b><small>@${esc(u.account || '')}</small></div>
        ${isOwnerU ? '<span class="role-pill">群主</span>' : isAdm ? '<span class="role-pill">群管理员</span>' : '<span class="role-pill member">成员</span>'}
        ${admin ? `<div class="tm-acts">
          ${owner && !isOwnerU ? `<button class="btn ghost sm" onclick="groupSetAdmin('${chatId}','${uid}',${isAdm ? "'remove'" : "'add'"})">${isAdm ? '取消管理员' : '设为管理员'}</button>` : ''}
          ${!isOwnerU && !isMeU ? `<button class="btn ghost sm" onclick="groupKick('${chatId}','${uid}')">移出群聊</button>` : ''}
        </div>` : ''}</div>`;
    }).join('')}</div>
    ${owner ? `<div class="group-admin-foot"><button class="btn danger sm" onclick="closeModal();removeChatById('${chatId}')">解散群聊</button></div>` : ''}
  `, null, '');
}
async function removeChatById(chatId) { closeModal(); await removeChat(chatId); }
function groupRename(chatId) {
  const c = (db.chats || []).find(x => x.chat_id === chatId); if (!c) return;
  openModal('修改群名称', `<label>群名称</label><input id="m-gname" value="${esc(c.name || '')}" maxlength="40">`, async () => {
    const name = $('#m-gname').value.trim(); if (!name) { toast('群名称不能为空'); return false; }
    await API.updateChat(chatId, { name }); await refresh(); await renderChat(); openGroupAdmin(chatId); toast('群名称已修改');
  }, '保存');
}
async function groupSetAdmin(chatId, uid, action) {
  try { await API.setChatAdmin(chatId, uid, action); await refresh(); await renderChat(); openGroupAdmin(chatId); toast(action === 'add' ? '已设为群管理员' : '已取消群管理员'); }
  catch (e) { toast(e.message, 'error'); }
}
async function groupKick(chatId, uid) {
  if (!confirm('将该成员移出群聊？')) return;
  try { await API.removeChatMember(chatId, uid); await refresh(); await renderChat(); openGroupAdmin(chatId); toast('已移出群聊'); }
  catch (e) { toast(e.message, 'error'); }
}

/* ================= 成员管理 ================= */
async function renderMembers() {
  loading(true);
  try { memberData = await API.members(); } catch (e) { toast(e.message, 'error'); }
  loading(false);
  paintMembers();
}
function reloadMembersView() { return currentPage === 'system' ? renderSystem() : renderMembers(); }
function paintMembers() {
  const d = memberData; if (!d) { $('#page-container').innerHTML = emptyState('成员数据加载失败'); return; }
  const sup = isSuperUser(), tManage = !!(d.canManageTeam || teamCanManage());
  /* 超级管理员的成员页只展示当前团队（本团队）成员；全站账号治理在独立的「超管控制台」中 */
  let rows = d.rows || [];
  if (sup) rows = rows.filter(u => u.teamRole);
  const online = rows.filter(u => u.online).length;
  const team = db.team || d.team || {};
  const teamAdmins = rows.filter(u => u.teamRole === 'owner' || u.teamRole === 'admin').length;
  const projects = d.projects || [];
  const projHtml = projects.map(pr => {
    const mem = (pr.members || []).map(id => rows.find(u => u.user_id === id) || users().find(u => u.user_id === id)).filter(Boolean);
    const pOwner = rows.find(u => u.user_id === pr.creator_id) || users().find(u => u.user_id === pr.creator_id);
    const pAdmins = (pr.admins || []).map(id => rows.find(u => u.user_id === id) || users().find(u => u.user_id === id)).filter(Boolean);
    const tks = (db.tasks || []).filter(t => t.project_id === pr.project_id);
    const doneN = tks.filter(t => t.status === '已完成').length;
    const pct = tks.length ? Math.round(doneN / tks.length * 100) : 0;
    const canM = pr.canManage !== undefined ? !!pr.canManage : canManageProject(pr.project_id);
    const canA = pr.canAdmin !== undefined ? !!pr.canAdmin : canAdminProject(pr.project_id);
    return `<div class="proj-card">
      <div class="proj-card-head"><div class="pc-title"><b>📁 ${esc(pr.name)}</b><span class="tag blue">${esc(pr.status || '进行中')}</span></div>
        <span class="pc-prog">${doneN}/${tks.length} 任务完成</span></div>
      <div class="pc-roles">
        <span class="pc-role"><i>负责人</i>${pOwner ? esc(pOwner.name) : '—'}</span>
        <span class="pc-role"><i>管理员</i>${pAdmins.length ? pAdmins.map(u => `<span class="tag orange">${esc(u.name)}</span>`).join('') : '<span class="muted">未设置</span>'}</span>
      </div>
      <div class="pc-bar"><i style="width:${pct}%"></i></div>
      <div class="proj-card-foot">
        <div class="pj-avas">${mem.map(u => avatar(u.user_id)).join('')}<span class="muted" style="font-size:12px">${mem.length} 位成员</span></div>
        <div class="proj-acts">
          ${canM ? `<button class="btn ghost sm" onclick="editProjectMembers('${pr.project_id}')">成员</button>` : ''}
          ${canA ? `<button class="btn ghost sm" onclick="editProjectAdmins('${pr.project_id}')">管理员</button>` : ''}
          ${canM ? `<button class="btn ghost sm" onclick="openProjectTasks('${pr.project_id}')">任务</button>` : ''}
        </div>
      </div></div>`;
  }).join('') || emptyState('当前团队暂无项目');
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>成员管理</h2><p>${sup ? '当前团队「' + esc(team.name || '—') + '」成员 · 全站账号治理请前往「超管控制台」' : '当前团队「' + esc(team.name || '—') + '」成员 · 团队负责人 / 管理员可设置分工、任免管理员与调整项目成员'}</p></div>
      <div class="btn-row">
        ${sup ? `<button class="btn primary" onclick="goto('system')">超管控制台</button>` : ''}
        ${tManage ? `<button class="btn ghost" onclick="goto('teams')">团队管理</button>` : (!sup ? '<span class="tag gray">普通用户 · 仅可查看</span>' : '')}
      </div></div>
    <div class="grid cols-4" style="margin-bottom:16px">
      ${statCard(ic('users'), '团队成员', rows.length, 'blue', '')}
      ${statCard(ic('check'), '在线账号', online, 'green', '')}
      ${statCard(ic('task'), '团队管理角色', teamAdmins, 'amber', '')}
      ${statCard(ic('doc'), '文档总量', db.documents.length, 'blue', '')}
    </div>
    <div class="mem-toolbar">
      <input id="mem-search" class="nc-search" placeholder="搜索成员姓名 / 账号 / 分工" oninput="filterMemberCards()">
      <span class="title-hint">点击成员名片或头像即可查看 TA 在本团队的工作明细（按项目分类）</span>
    </div>
    <div class="member-grid" id="member-grid">${rows.map(u => memberCardHtml(u, d)).join('') || emptyState('当前团队暂无成员')}</div>
    <div class="card" style="margin-top:16px"><div class="section-title">项目与成员分工管理（当前团队）
      <span class="title-hint">项目负责人、团队管理员可调整项目成员；项目负责人、团队管理员可任免项目管理员</span></div>
      <div class="proj-grid">${projHtml}</div></div>`;
}
function filterMemberCards() {
  const q = (($('#mem-search') || {}).value || '').trim().toLowerCase();
  $$('#member-grid .member-card').forEach(el => { el.style.display = (!q || (el.dataset.search || '').includes(q)) ? '' : 'none'; });
}
function openProjectTasks(pid) { activeProject = pid; taskFilter = '全部'; goto('tasks'); }
function memberCardHtml(u, d) {
  const tManage = teamCanManage() || !!(d && d.canManageTeam), ownerT = teamIsOwner();
  const isMe = u.user_id === currentUser.userId;
  const isSuperU = u.role === 'super';
  const roleLabel = isSuperU ? '超级管理员' : (u.teamRole === 'owner' ? '团队负责人' : u.teamRole === 'admin' ? '团队管理员' : '普通用户');
  const canKick = tManage && u.teamRole !== 'owner' && !isMe && !!db.team && (u.teamRole !== 'admin' || ownerT);
  const projNames = (u.projects || []).map(id => (d.projects || []).find(p => p.project_id === id)).filter(Boolean).map(p => p.name);
  const canSetAdmin = ownerT && !isSuperU && u.teamRole && u.teamRole !== 'owner' && u.teamRole !== 'super';
  const duty = u.duty || u.title || '';
  const acts = [];
  if (tManage) acts.push(`<button class="btn ghost sm" onclick="event.stopPropagation();editMemberDuty('${u.user_id}')">${duty ? '改分工' : '设分工'}</button>`);
  if (canSetAdmin) acts.push(`<button class="btn ghost sm" onclick="event.stopPropagation();toggleTeamAdmin('${u.user_id}')">${u.teamRole === 'admin' ? '撤销管理员' : '设为管理员'}</button>`);
  if (canKick) acts.push(`<button class="btn ghost sm" onclick="event.stopPropagation();removeTeamMemberById('${u.user_id}')">移出团队</button>`);
  return `<div class="member-card clickable ${u.status === '停用' ? 'inactive' : ''}" data-search="${esc((u.name + ' ' + u.account + ' ' + duty + ' ' + (u.title || '')).toLowerCase())}" onclick="openMemberWork('${u.user_id}')" title="点击查看 ${esc(u.name)} 的工作明细">
    <div class="m-top"><div class="m-ava" style="background:${esc(u.color || 'var(--primary)')}">${esc(u.name.slice(-1))}<span class="live ${u.online ? 'on' : ''}"></span></div>
      <div style="min-width:0;flex:1"><div class="m-name">${esc(u.name)} ${isMe ? '<span class="tag gray">我</span>' : ''}<span class="m-work-hint">工作明细 ›</span></div>
        <div class="m-sub">@${esc(u.account)} ${u.title ? '· ' + esc(u.title) : ''}</div>
        <div class="m-tags"><span class="role-pill ${roleLabel === '普通用户' ? 'member' : ''}">${roleLabel}</span>
          <span class="status-pill ${u.status === '停用' ? 'off' : ''}">${esc(u.status || '在职')}</span>
          ${u.online ? '<span class="status-pill">在线</span>' : ''}
          <span class="duty-pill ${duty ? '' : 'empty'}">分工：${duty ? esc(duty) : '未设置'}</span></div></div></div>
    <div class="m-bio">${esc(u.bio || '还没有填写简介')}</div>
    <div class="m-stats"><div><b>${u.taskCount}</b>任务</div><div><b>${u.doneTaskCount}</b>完成</div><div><b>${u.docCount}</b>文档</div><div><b>${u.postCount}</b>动态</div></div>
    <div class="m-projects"><span class="muted">参与项目：</span>${projNames.length ? projNames.map(n => `<span class="tag blue">${esc(n)}</span>`).join('') : '<span class="muted">暂无</span>'}</div>
    ${acts.length ? `<div class="m-acts">${acts.join('')}</div>` : ''}</div>`;
}
/* 成员工作明细：当前团队内该成员的全部任务，按项目分类为 已完成 / 未完成 */
async function openMemberWork(uid) {
  loading(true);
  let w;
  try { w = await API.memberWork(uid); } catch (e) { toast(e.message, 'error'); loading(false); return; }
  loading(false);
  const u = w.user, s = w.summary || { done:0, undone:0, total:0, projectCount:0 };
  const roleLabel = u.role === 'super' ? '超级管理员' : (w.teamRole === 'owner' ? '团队负责人' : w.teamRole === 'admin' ? '团队管理员' : '普通用户');
  const pct = s.total ? Math.round(s.done / s.total * 100) : 0;
  const taskRow = (t, done) => `<div class="work-task ${done ? 'done' : ''}" onclick="closeModal();viewTask('${t.task_id}')">
      <span class="dot ${done ? 'green' : (t.status === '进行中' ? 'amber' : 'gray')}"></span>
      <span class="wt-title">${esc(t.title)}</span>
      <span class="tag ${done ? 'green' : (t.status === '进行中' ? 'orange' : 'gray')}">${esc(t.status)}</span>
      ${t.priority ? `<span class="tag gray">${esc(t.priority)}</span>` : ''}
      <span class="wt-meta ${t.deadline && !done && t.deadline < new Date().toISOString().slice(0, 10) ? 'overdue' : ''}">${done && t.done_at ? '完成于 ' + esc(String(t.done_at).slice(5, 10)) : (t.deadline ? '截止 ' + esc(t.deadline) : '无截止')}</span>
    </div>`;
  const projHtml = (w.projects || []).length ? w.projects.map(g => {
    const total = g.done.length + g.undone.length;
    const p = total ? Math.round(g.done.length / total * 100) : 0;
    return `<div class="work-proj">
      <div class="wp-head"><span class="wp-name">📁 ${esc(g.name)}</span><span class="tag blue">${esc(g.status)}</span>
        ${g.creator_id === u.user_id ? '<span class="tag orange">项目创建者</span>' : ''}
        ${!g.isMember && total === 0 ? '' : ''}
        <span class="wp-counts"><b>${g.done.length}</b> 已完成 · <b>${g.undone.length}</b> 未完成</span></div>
      ${total ? `<div class="work-bar"><i style="width:${p}%"></i></div>` : ''}
      ${g.undone.length ? `<div class="work-group-title"><span class="dot ${g.undone.some(t => t.status === '进行中') ? 'amber' : 'gray'}"></span>未完成（${g.undone.length}）</div>${g.undone.map(t => taskRow(t, false)).join('')}` : ''}
      ${g.done.length ? `<div class="work-group-title done"><span class="dot green"></span>已完成（${g.done.length}）</div>${g.done.map(t => taskRow(t, true)).join('')}` : ''}
      ${!total ? '<div class="muted" style="font-size:12px;padding:4px 2px">该项目暂无分配给 TA 的任务</div>' : ''}
    </div>`;
  }).join('') : '<p class="muted" style="padding:12px 0">该成员在当前团队暂无参与项目或任务</p>';
  openModal('工作明细 · ' + u.name, `
    <div class="work-head">
      <div class="m-ava" style="background:${esc(u.color || 'var(--primary)')};width:44px;height:44px;font-size:19px;border-radius:13px">${esc(u.name.slice(-1))}</div>
      <div style="min-width:0"><div class="m-name">${esc(u.name)} <span class="role-pill ${roleLabel === '普通用户' ? 'member' : ''}">${roleLabel}</span></div>
        <div class="m-sub">@${esc(u.account)} · 团队「${esc((w.team || {}).name || '')}」</div></div>
    </div>
    <div class="work-summary">
      <div class="work-stat"><b class="ok">${s.done}</b><small>已完成</small></div>
      <div class="work-stat"><b class="warn">${s.undone}</b><small>未完成</small></div>
      <div class="work-stat"><b>${s.total}</b><small>任务合计</small></div>
      <div class="work-stat"><b>${s.projectCount}</b><small>参与项目</small></div>
    </div>
    <div class="work-progress"><div class="work-bar big"><i style="width:${pct}%"></i></div><span>${pct}% 完成</span></div>
    ${projHtml}`, null, '');
}
function inviteMember() {
  if (!isSuperUser()) { toast('只有超级管理员可以创建账号', 'error'); return; }
  openModal('创建账号', `<label>姓名</label><input id="m-name" placeholder="如：成员C">
    <label>登录账号</label><input id="m-account" placeholder="至少 3 个字符，如 memberC">
    <label>初始密码</label><input id="m-pwd" value="123456">
    <label>岗位 / 分工（可选）</label><input id="m-title" placeholder="如：后端开发">
    <label>加入团队（可选）</label><select id="m-team"><option value="">暂不加入团队</option>${(db.teams || []).map(t => `<option value="${t.team_id}" ${t.team_id === currentTeamId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
    <p class="muted" style="margin-top:8px;font-size:12px">新账号默认为普通用户；加入团队后会自动进入该团队的团队大群与通讯录，且「岗位 / 分工」会同步写入该团队的成员分工。</p>`, async () => {
    const name = $('#m-name').value.trim(), account = $('#m-account').value.trim(), password = $('#m-pwd').value;
    if (!name || !account || !password) { toast('姓名、账号、密码都不能为空'); return false; }
    try {
      await API.inviteMember({ name, account, password, title: $('#m-title').value.trim(), teamId: $('#m-team').value || undefined });
      await refresh(); await reloadMembersView(); toast('账号已创建');
    } catch (e) { toast(e.message, 'error'); return false; }
  }, '创建账号');
}
async function toggleMemberStatus(id) {
  const u = (memberData.rows || []).find(x => x.user_id === id); if (!u) return;
  const next = u.status === '停用' ? '在职' : '停用';
  if (next === '停用' && !confirm(`停用「${u.name}」后该账号无法登录，确定？`)) return;
  try { await API.updateMember(id, { status: next }); await refresh(); await reloadMembersView(); toast('状态已更新为' + next); }
  catch (e) { toast(e.message, 'error'); }
}
async function resetMemberPwd(id) {
  if (!confirm('重置后对方需要用新密码登录，确定重置？')) return;
  try { const r = await API.resetMemberPassword(id); openModal('密码已重置', `<p>新密码：<b style="font-size:18px;color:var(--primary)">${esc(r.password)}</b></p><p class="muted" style="margin-top:8px">请通过私聊或群聊告知该成员，登录后建议自行修改。</p>`, null, ''); }
  catch (e) { toast(e.message, 'error'); }
}
async function removeMember(id) {
  const u = (memberData.rows || []).find(x => x.user_id === id); if (!u) return;
  if (!confirm(`删除账号「${u.name}」？该操作不可恢复：其名下任务会退回「待领取」，其创建的团队将移交给超级管理员。`)) return;
  try { await API.removeMember(id); await refresh(); await reloadMembersView(); toast('账号已删除'); }
  catch (e) { toast(e.message, 'error'); }
}
async function removeTeamMemberById(id) {
  if (!db.team) return;
  const u = (db.users || []).find(x => x.user_id === id) || {};
  if (!confirm(`将「${u.name || '该成员'}」移出团队「${db.team.name}」？其在该团队项目、团队大群与项目群中的成员身份也会自动移除。`)) return;
  try { await API.removeTeamMember(db.team.team_id, id); await refresh(); await renderMembers(); toast('已移出团队，已自动退出团队大群与项目群'); }
  catch (e) { toast(e.message, 'error'); }
}
/* V5.4：项目成员 / 项目管理员管理（搜索 + 头像列表 + 勾选 + 负责人锁定，保存后自动同步项目群） */
async function reloadAfterProjectChange() {
  if (currentPage === 'members') await renderMembers();
  else if (currentPage === 'tasks') renderTasks();
  else if (currentPage === 'teams') renderTeams();
}
async function loadProjectContext(projectId) {
  loading(true);
  try { memberData = await API.members(); } catch (e) { toast(e.message, 'error'); loading(false); return null; }
  loading(false);
  return (memberData.projects || []).find(p => p.project_id === projectId) || null;
}
async function editProjectMembers(projectId) {
  const pr = await loadProjectContext(projectId); if (!pr) return;
  if (!(pr.canManage !== undefined ? pr.canManage : canManageProject(projectId))) { toast('只有项目负责人、项目管理员或团队管理员可以调整项目成员', 'error'); return; }
  const cur = new Set(pr.members || []);
  if (pr.creator_id) cur.add(pr.creator_id);
  const adminSet = new Set(pr.admins || []);
  const teamUsers = (memberData.rows || []).filter(u => u.teamRole);
  const roleLabel = (u) => u.role === 'super' ? '超级管理员' : u.teamRole === 'owner' ? '团队负责人' : u.teamRole === 'admin' ? '团队管理员' : '普通用户';
  const rowsHtml = teamUsers.map(u => {
    const locked = u.user_id === pr.creator_id;
    const on = cur.has(u.user_id) || locked;
    const tks = (db.tasks || []).filter(t => t.project_id === projectId && t.owner_id === u.user_id);
    return `<div class="nc-row pm-row ${on ? 'on' : ''} ${locked ? 'locked' : ''}" data-uid="${u.user_id}" data-search="${esc((u.name + ' ' + u.account + ' ' + (u.duty || '')).toLowerCase())}" onclick="${locked ? '' : 'projectMemberToggle(this)'}">
      <span class="nc-check">${locked ? '★' : '✓'}</span>
      <div class="nc-ava" style="background:${esc(u.color || 'var(--primary)')}">${esc((u.name || '?').slice(-1))}<span class="live ${u.online ? 'on' : ''}"></span></div>
      <div class="nc-info"><div class="nc-name">${esc(u.name)} <span class="role-pill ${u.teamRole === 'member' ? 'member' : ''}">${roleLabel(u)}</span>${locked ? '<span class="nc-haschat">项目负责人</span>' : ''}${adminSet.has(u.user_id) ? '<span class="nc-admin-badge">项目管理员</span>' : ''}${u.online ? '<span class="nc-online">在线</span>' : ''}</div>
        <div class="nc-sub">@${esc(u.account)}${u.duty ? ' · 分工：' + esc(u.duty) : ''} · 本项目 ${tks.length} 个任务</div></div>
    </div>`;
  }).join('');
  const selCount = teamUsers.filter(u => cur.has(u.user_id) || u.user_id === pr.creator_id).length;
  openModal('项目成员管理 · ' + pr.name, `
    <div class="pm-head"><span class="tag blue">${esc(pr.status || '进行中')}</span><span class="muted">负责人：${esc(userName(pr.creator_id) || '—')} · 已选 <b id="pm-count">${selCount}</b> / ${teamUsers.length} 人（只能从本团队选择）</span></div>
    <div class="pm-tools"><input class="nc-search" id="pm-search" placeholder="搜索姓名、账号或分工" oninput="filterProjectMembers()">
      <button type="button" class="link-btn" onclick="projectMembersAll(true)">全选</button><button type="button" class="link-btn" onclick="projectMembersAll(false)">清空</button></div>
    <div class="nc-list" id="pm-list">${rowsHtml || '<p class="muted">本团队暂无成员</p>'}</div>
    <p class="muted sys-hint">项目成员会自动加入「${esc(pr.name)} · 项目群」，取消勾选保存后自动退出项目群；项目负责人不可移除。取消成员的项目成员身份时，其项目管理员身份也会同步撤销。</p>`, async () => {
    const ids = $$('#pm-list .pm-row.on').map(el => el.dataset.uid);
    await API.setProjectMembers(projectId, ids);
    await refresh(); await reloadAfterProjectChange();
    toast('项目成员已更新，项目群成员已自动同步');
  }, '保存成员');
}
function projectMemberToggle(el) { el.classList.toggle('on'); updateProjectMemberCount(); }
function updateProjectMemberCount() {
  const c = $('#pm-count'); if (c) c.textContent = $$('#pm-list .pm-row.on').length;
}
function filterProjectMembers() {
  const q = (($('#pm-search') || {}).value || '').trim().toLowerCase();
  $$('#pm-list .pm-row').forEach(el => { el.style.display = (!q || (el.dataset.search || '').includes(q)) ? '' : 'none'; });
}
function projectMembersAll(on) {
  $$('#pm-list .pm-row').forEach(el => { if (el.style.display !== 'none' && !el.classList.contains('locked')) el.classList.toggle('on', !!on); });
  updateProjectMemberCount();
}
/* V5.4：项目管理员任免弹窗：仅在项目成员中任命，项目负责人锁定为★；保存后即时生效 */
async function editProjectAdmins(projectId) {
  const pr = await loadProjectContext(projectId); if (!pr) return;
  if (!(pr.canAdmin !== undefined ? pr.canAdmin : canAdminProject(projectId))) { toast('只有项目负责人、团队管理员或超级管理员可以任免项目管理员', 'error'); return; }
  const memSet = new Set([...(pr.members || []), pr.creator_id].filter(Boolean));
  const adminSet = new Set(pr.admins || []);
  const candidates = (memberData.rows || []).filter(u => memSet.has(u.user_id));
  const roleLabel = (u) => u.role === 'super' ? '超级管理员' : u.teamRole === 'owner' ? '团队负责人' : u.teamRole === 'admin' ? '团队管理员' : '普通用户';
  const rowsHtml = candidates.map(u => {
    const locked = u.user_id === pr.creator_id;
    const on = locked || adminSet.has(u.user_id);
    const tks = (db.tasks || []).filter(t => t.project_id === projectId && t.owner_id === u.user_id);
    return `<div class="nc-row pa-row ${on ? 'on' : ''} ${locked ? 'locked' : ''}" data-uid="${u.user_id}" data-search="${esc((u.name + ' ' + u.account + ' ' + (u.duty || '')).toLowerCase())}" onclick="${locked ? '' : 'projectAdminToggle(this)'}">
      <span class="nc-check">${locked ? '★' : '✓'}</span>
      <div class="nc-ava" style="background:${esc(u.color || 'var(--primary)')}">${esc((u.name || '?').slice(-1))}<span class="live ${u.online ? 'on' : ''}"></span></div>
      <div class="nc-info"><div class="nc-name">${esc(u.name)} <span class="role-pill ${u.teamRole === 'member' ? 'member' : ''}">${roleLabel(u)}</span>${locked ? '<span class="nc-haschat">项目负责人</span>' : ''}${u.online ? '<span class="nc-online">在线</span>' : ''}</div>
        <div class="nc-sub">@${esc(u.account)}${u.duty ? ' · 分工：' + esc(u.duty) : ''} · 本项目 ${tks.length} 个任务</div></div>
    </div>`;
  }).join('');
  const adminCount = candidates.filter(u => u.user_id === pr.creator_id || adminSet.has(u.user_id)).length;
  openModal('项目管理员 · ' + pr.name, `
    <div class="pm-head"><span class="tag blue">${esc(pr.status || '进行中')}</span><span class="muted">项目负责人：${esc(userName(pr.creator_id) || '—')} · 管理成员 <b id="pa-count">${adminCount}</b> / ${candidates.length} 人</span></div>
    <div class="pm-tools"><input class="nc-search" id="pa-search" placeholder="搜索项目成员姓名、账号或分工" oninput="filterProjectAdmins()">
      <button type="button" class="link-btn" onclick="projectAdminsAll(true)">全选</button><button type="button" class="link-btn" onclick="projectAdminsAll(false)">清空</button></div>
    <div class="nc-list" id="pa-list">${rowsHtml || '<p class="muted">项目暂无成员，请先在项目成员中添加成员</p>'}</div>
    <p class="muted sys-hint">点击项目成员可设为 / 取消项目管理员（项目负责人固定为最高权限，无需设置）。项目管理员可修改项目信息、调整项目成员、创建与审核任务、管理项目群；不能任免其他管理员或删除项目。</p>`, async () => {
    const ids = $$('#pa-list .pa-row.on').map(el => el.dataset.uid).filter(id => id !== pr.creator_id);
    await API.setProjectAdmins(projectId, ids);
    await refresh(); await reloadAfterProjectChange();
    toast('项目管理员已更新，权限即时生效');
  }, '保存管理员');
}
function projectAdminToggle(el) { el.classList.toggle('on'); const c = $('#pa-count'); if (c) c.textContent = $$('#pa-list .pa-row.on').length; }
function filterProjectAdmins() {
  const q = (($('#pa-search') || {}).value || '').trim().toLowerCase();
  $$('#pa-list .pa-row').forEach(el => { el.style.display = (!q || (el.dataset.search || '').includes(q)) ? '' : 'none'; });
}
function projectAdminsAll(on) {
  $$('#pa-list .pa-row').forEach(el => { if (el.style.display !== 'none' && !el.classList.contains('locked')) el.classList.toggle('on', !!on); });
  const c = $('#pa-count'); if (c) c.textContent = $$('#pa-list .pa-row.on').length;
}

/* ================= 个人主页 ================= */
async function renderProfile() {
  loading(true);
  try { profileData = await API.profile(); } catch (e) { toast(e.message, 'error'); loading(false); return; }
  loading(false); paintProfile();
}
function paintProfile() {
  const p = profileData; if (!p) return;
  const u = p.user, s = p.stats;
  const roleTxt = u.role === 'super' ? '超级管理员' : '普通用户';
  const tabs = [['docs', `我的文档 ${s.docs}`], ['tasks', `我的任务 ${s.totalTasks}`], ['posts', `我的动态 ${s.posts}`]];
  let body = '';
  if (profileTab === 'docs') body = p.myDocs.length ? `<div class="card">${p.myDocs.map(d => `<div class="list-row"><span class="dot blue"></span><span class="link" onclick="openDocFromProfile('${d.doc_id}')">▤ ${esc(d.title)}</span><span class="tag gray">v${d.version}</span><span class="meta">${esc(folderName(d.folder_id) || '根目录')} · ${esc(String(d.updated_at || '').slice(5))}</span></div>`).join('')}</div>` : `<div class="card">${emptyState('还没有创建文档')}</div>`;
  if (profileTab === 'tasks') body = p.myTasks.length ? `<div class="card">${p.myTasks.map(t => `<div class="list-row"><span class="dot ${isOverdue(t) ? 'red' : t.status === '已完成' ? 'green' : 'amber'}"></span><span class="link" onclick="event.stopPropagation();viewTask('${t.task_id}')">☑ ${esc(t.title)}</span><span class="tag ${t.status === '已完成' ? 'green' : t.status === '进行中' ? 'orange' : 'gray'}">${t.status}</span><span class="meta ${isOverdue(t) ? 'overdue' : ''}">${fmtDate(t.deadline)}</span></div>`).join('')}</div>` : `<div class="card">${emptyState('还没有领取任务')}</div>`;
  if (profileTab === 'posts') body = p.myPosts.length ? `<div class="card">${p.myPosts.map(x => `<div class="list-row"><span class="dot green"></span><span class="link" onclick="gotoPostFromProfile('${x.circle_id}')">◉ ${esc(String(x.content).slice(0, 40))}</span><span class="meta">❤ ${x.likes} · 💬 ${x.comments} · ${esc(String(x.time || '').slice(5))}</span></div>`).join('')}</div>` : `<div class="card">${emptyState('还没有发布动态')}</div>`;
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>个人主页</h2><p>资料、数据与我的内容</p></div><div style="display:flex;gap:8px"><button class="btn ghost" onclick="goto('dashboard')">返回工作台</button><button class="btn ghost" onclick="goto('settings')">前往设置</button></div></div>
    <div class="profile-hero">
      <div class="pavatar" style="background:${esc(u.color || 'var(--primary)')}">${esc(u.name.slice(-1))}</div>
      <div class="pinfo">
        <h2>${esc(u.name)} <span class="pbadge">${roleTxt}</span></h2>
        <div class="pmeta">账号：${esc(u.account)} · 加入时间：${esc(String(u.created_at || '').slice(0, 10))}</div>
        <div class="pbio">${esc(u.bio || '这个人很低调，还没有填写简介～')}</div>
      </div>
      <button class="btn" style="background:rgba(255,255,255,.2);color:#fff;border:1px solid rgba(255,255,255,.4);z-index:1" onclick="editProfile()">✎ 编辑资料</button>
    </div>
    <div class="profile-stats">
      <div class="profile-stat"><b>${s.docs}</b><small>创建文档</small></div>
      <div class="profile-stat"><b>${s.doneTasks}</b><small>完成任务</small></div>
      <div class="profile-stat"><b>${s.doingTasks}</b><small>进行中任务</small></div>
      <div class="profile-stat"><b>${s.posts}</b><small>发布动态</small></div>
      <div class="profile-stat"><b>${s.likesReceived}</b><small>动态获赞</small></div>
      <div class="profile-stat"><b>${s.comments}</b><small>发表评论</small></div>
    </div>
    <div class="tabs">${tabs.map(([k, l]) => `<div class="tab ${profileTab === k ? 'active' : ''}" onclick="setProfileTab('${k}')">${l}</div>`).join('')}</div>
    ${body}`;
}
function setProfileTab(t) { profileTab = t; paintProfile(); }
function openDocFromProfile(id) {
  const d = db.documents.find(x => x.doc_id === id);
  if (d) { activeKb = d.kb_id; docScope = { type:'all', id:'' }; }
  currentDocId = id; previewMode = false; goto('docs'); setTimeout(() => openDoc(id), 60);
}
function gotoPostFromProfile(circleId) { activeCircle = circleId; activeTopic = 'all'; activePostFilter = 'all'; goto('circles'); }
const AVATAR_COLORS = ['#3b6ef5','#1aa874','#a855f7','#f0a020','#e5484d','#0b78d0'];
function pickColor(el) { document.querySelectorAll('.color-dot').forEach(x => x.classList.remove('sel')); el.classList.add('sel'); }
function editProfile() {
  const u = currentUser;
  openModal('编辑个人资料', `<label>姓名</label><input id="m-name" value="${esc(u.name)}">
    <label>个人简介</label><textarea id="m-bio" maxlength="120" placeholder="一句话介绍自己">${esc(u.bio || '')}</textarea>
    <label>头像颜色（点击选择）</label>
    <div style="display:flex;gap:10px;margin-top:8px">${AVATAR_COLORS.map(c => `<span class="color-dot ${u.color === c ? 'sel' : ''}" data-color="${c}" onclick="pickColor(this)" style="background:${c}"></span>`).join('')}</div>`, async () => {
    const name = $('#m-name').value.trim(); if (!name) { toast('姓名不能为空'); return false; }
    const picked = document.querySelector('.color-dot.sel');
    const r = await API.updateProfile({ name, bio: $('#m-bio').value, color: picked ? picked.dataset.color : currentUser.color });
    currentUser = r.user; paintUserChrome(); await refresh(); await editProfileDone();
  }, '保存');
}
async function editProfileDone() {
  toast('资料已更新'); profileData = null;
  if (currentPage === 'profile') await renderProfile();
  else if (currentPage === 'settings') renderSettings();
  else goto('profile');
}

/* ================= 设置 ================= */
function renderSettings() {
  const row = (label, desc, ctrl) => `<div class="setting-row"><div><div class="sl">${label}</div><div class="sd">${desc}</div></div>${ctrl}</div>`;
  const sw = (key, on) => `<button class="switch ${on ? 'on' : ''}" onclick="togglePref('${key}',this)" aria-label="${key}"></button>`;
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>设置</h2><p>通用外观与个人偏好，修改即时生效并同步到账号</p></div><button class="btn ghost" onclick="goto('profile')">查看个人主页</button></div>
    <div class="setting-card">
      <div class="setting-row" style="align-items:flex-start"><div><div class="sl">主题外观</div><div class="sd">共 ${THEMES.length} 套主题，深浅与配色实时切换</div></div></div>
      <div style="padding:4px 0 16px"><div class="theme-cards">${themeCardsHtml()}</div></div>
    </div>
    <div class="setting-card">
      ${row('字号大小', '影响全站文字大小，便于投影或小屏阅读', `<div class="segmented">${[['small','小'],['normal','标准'],['large','大']].map(([v, l]) => `<button class="${prefs.fontSize === v ? 'active' : ''}" onclick="setPref('fontSize','${v}',true)">${l}</button>`).join('')}</div>`)}
      ${row('紧凑模式', '减小间距与内边距，一屏显示更多内容', sw('compact', prefs.compact))}
      ${row('界面动画', '关闭后移除过渡与动效，提升低配设备流畅度', sw('animations', prefs.animations))}
      ${row('侧边栏', '收起 / 展开按钮已移到侧边栏顶部，也可按 Ctrl+B', `<button class="btn ghost sm" onclick="toggleSidebar()">${prefs.sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}</button>`)}
      ${row('默认首页', '登录后自动进入的页面', `<select class="sel" onchange="setPref('defaultPage',this.value,true)">${[['dashboard','工作台'],['docs','文档知识'],['tasks','任务协作'],['chat','即时通讯'],['circles','团队社区'],['notifications','通知中心']].map(([v, l]) => `<option value="${v}" ${prefs.defaultPage === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    </div>
    <div class="setting-card">
      <div class="setting-row" style="align-items:flex-start"><div><div class="sl">通知偏好</div><div class="sd">控制哪些提醒会展示在通知中心（本地偏好）</div></div></div>
      ${row('任务进度提醒', '任务被领取、提交、审核时提醒', sw('notifyTask', prefs.notifyTask))}
      ${row('社区动态提醒', '圈子有新动态时提醒', sw('notifyCommunity', prefs.notifyCommunity))}
      ${row('@ 我的提醒', '有人在动态、评论或群聊中 @ 你时提醒', sw('notifyMention', prefs.notifyMention))}
      ${row('私聊消息提醒', '收到一对一私聊消息时提醒', sw('notifyChat', prefs.notifyChat))}
    </div>
    <div class="setting-card">
      <div class="setting-row" style="align-items:flex-start"><div><div class="sl">个人资料</div><div class="sd">姓名、简介与头像颜色，将显示在动态与任务中</div></div><button class="btn primary sm" onclick="editProfile()">编辑资料</button></div>
      ${row('当前账号', esc(currentUser.account) + ' · ' + (currentUser.role === 'super' ? '超级管理员' : (teamCanManage() ? '普通用户 · 当前团队管理员' : '普通用户')), `<button class="btn ghost sm" onclick="goto('profile')">个人主页</button>`)}
    </div>
    <div class="setting-card">
      <div class="setting-row" style="align-items:flex-start"><div><div class="sl">数据与账户</div><div class="sd">数据实时保存在服务端，可导出备份</div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn ghost sm" href="${API.exportUrl()}" download>⬇ 导出数据</a><button class="btn ghost sm" onclick="resetPrefs()">恢复默认外观</button><button class="btn danger sm" onclick="document.querySelector('#logout-btn').click()">退出登录</button></div></div>
    </div>`;
}
function resetPrefs() {
  prefs = { ...DEFAULT_PREFS }; persistPrefs(); applyPrefs(); renderSettings(); toast('已恢复默认外观设置');
}

/* ================= 系统管理 / 通知 ================= */
/* ================= 超管控制台（仅超级管理员可见的独立管理界面） ================= */
let adminTab = 'accounts', adminOverviewData = null, adminLogs = [];
const adminUserName = (id) => {
  if (id === 'system') return '系统';
  const u = ((memberData && memberData.rows) || []).find(x => x.user_id === id) || users().find(x => x.user_id === id);
  return u ? u.name : '未知用户';
};
async function renderSystem() {
  if (!isSuperUser()) { toast('只有超级管理员可以访问超管控制台', 'error'); goto('dashboard'); return; }
  loading(true);
  try {
    const [ov, logs, mem] = await Promise.all([API.adminOverview(), API.logs(), API.members()]);
    adminOverviewData = ov; adminLogs = logs || []; memberData = mem;
  } catch (e) { toast(e.message, 'error'); }
  loading(false);
  paintSystem();
}
function setAdminTab(tab) { adminTab = tab; paintSystem(); }
function paintSystem() {
  const ov = adminOverviewData; if (!ov) { $('#page-container').innerHTML = emptyState('超管控制台数据加载失败'); return; }
  const c = ov.counts || {}, teams = ov.teams || [];
  const tabs = [['accounts', `账号管理 ${c.users || 0}`], ['teams', `团队总览 ${c.teams || 0}`], ['data', '数据与日志']];
  let body = '';
  if (adminTab === 'accounts') body = adminAccountsHtml();
  else if (adminTab === 'teams') body = adminTeamsHtml(teams);
  else body = adminDataHtml();
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>超管控制台</h2><p>超级管理员独立管理界面 · 全站账号、全部团队、数据导出与操作日志（仅超级管理员可见）</p></div>
      <div style="display:flex;gap:8px;align-items:center"><span class="role-pill">${esc(currentUser.name)} · 超级管理员</span><button class="btn ghost" onclick="renderSystem()">↻ 刷新</button></div></div>
    <div class="grid cols-4 adm-stats">
      ${statCard(ic('users'), '全站账号', c.users || 0, 'blue', `在线 ${c.online || 0}`)}
      ${statCard(ic('users'), '全部团队', c.teams || 0, 'amber', `项目 ${c.projects || 0} 个`)}
      ${statCard(ic('task'), '全站任务', c.tasks || 0, 'green', `已完成 ${c.doneTasks || 0}`)}
      ${statCard(ic('doc'), '全站文档', c.documents || 0, 'blue', `知识库 ${c.kbs || 0} 个`)}
    </div>
    <div class="grid cols-4 adm-stats" style="margin-top:-6px">
      ${statCard(ic('chat'), '群聊会话', c.groupChats || 0, 'blue', `消息 ${c.messages || 0} 条`)}
      ${statCard(ic('circle'), '社区动态', c.posts || 0, 'green', `圈子 ${c.circles || 0} 个`)}
      ${statCard(ic('check'), '任务完成率', (c.tasks ? Math.round((c.doneTasks || 0) / c.tasks * 100) : 0) + '%', 'amber', '全站任务')}
      ${statCard(ic('system'), '当前所在团队', 1, 'green', (db.team || {}).name || '未加入团队')}
    </div>
    <div class="tabs" style="margin-bottom:14px">${tabs.map(([k, l]) => `<div class="tab ${adminTab === k ? 'active' : ''}" onclick="setAdminTab('${k}')">${l}</div>`).join('')}</div>
    <div id="admin-body">${body}</div>`;
  if (adminTab === 'accounts') filterAdminUsers();
}
function adminAccountsHtml() {
  const rows = (memberData && memberData.rows) || [];
  return `<div class="card adm-toolbar">
      <input class="nc-search" id="adm-user-search" placeholder="搜索姓名 / 账号 / 岗位" oninput="filterAdminUsers()">
      <div style="display:flex;gap:10px;align-items:center"><span class="muted" id="adm-user-count">共 ${rows.length} 个账号</span>
      <button class="btn primary sm" onclick="inviteMember()">＋ 创建账号</button></div>
    </div>
    <div class="card adm-user-list" id="adm-user-list">${rows.map(u => {
      const isSelf = u.user_id === currentUser.userId, isSup = u.role === 'super';
      const teamsTxt = (u.teams || []).map(t => `${esc(t.name)}${t.role === 'owner' ? '(创建者)' : t.role === 'admin' ? '(管理员)' : ''}`).join('、') || '未加入任何团队';
      return `<div class="adm-user-row ${u.status === '停用' ? 'inactive' : ''}" data-search="${esc((u.name + ' ' + u.account + ' ' + (u.title || '')).toLowerCase())}">
        <div class="m-ava" style="background:${esc(u.color || 'var(--primary)')};width:38px;height:38px;font-size:16px;border-radius:11px;flex:none">${esc(u.name.slice(-1))}<span class="live ${u.online ? 'on' : ''}"></span></div>
        <div class="adm-u-main"><div class="m-name">${esc(u.name)} ${isSelf ? '<span class="tag gray">我</span>' : ''} <span class="role-pill ${isSup ? '' : 'member'}">${isSup ? '超级管理员' : '普通用户'}</span><span class="status-pill ${u.status === '停用' ? 'off' : ''}">${esc(u.status || '在职')}</span>${u.online ? '<span class="status-pill">在线</span>' : ''}</div>
          <div class="m-sub">@${esc(u.account)}${u.title ? ' · ' + esc(u.title) : ''} · 加入 ${esc(String(u.created_at || '').slice(0, 10))}</div>
          <div class="adm-teams">团队：${teamsTxt}</div></div>
        <div class="adm-u-acts">
          ${isSup ? '<span class="muted" style="font-size:12px">超级管理员账号受保护</span>' : `<button class="btn ghost sm" onclick="toggleMemberStatus('${u.user_id}')">${u.status === '停用' ? '启用账号' : '停用账号'}</button>
          <button class="btn ghost sm" onclick="resetMemberPwd('${u.user_id}')">重置密码</button>
          ${isSelf ? '' : `<button class="btn danger sm" onclick="removeMember('${u.user_id}')">删除账号</button>`}`}
        </div>
      </div>`;
    }).join('')}</div>`;
}
function filterAdminUsers() {
  const q = (($('#adm-user-search') || {}).value || '').trim().toLowerCase();
  let n = 0;
  $$('#adm-user-list .adm-user-row').forEach(el => { const show = !q || (el.dataset.search || '').includes(q); el.style.display = show ? '' : 'none'; if (show) n++; });
  const c = $('#adm-user-count'); if (c) c.textContent = q ? `匹配 ${n} 个账号` : `共 ${n} 个账号`;
}
function adminTeamsHtml(teams) {
  return `<div class="adm-team-grid">${teams.map(t => `
    <div class="card adm-team-card ${t.joined ? '' : 'not-joined'}">
      <div class="adm-team-head"><div><b class="adm-team-name">${esc(t.name)}</b> ${t.joined ? '<span class="tag green">已加入</span>' : '<span class="tag gray">未加入</span>'} ${t.isOwner ? '<span class="tag orange">我创建</span>' : ''}</div>
        <span class="muted" style="font-size:12px">${esc(t.created_at || '')}</span></div>
      ${t.desc ? `<p class="muted" style="font-size:12.5px;margin:2px 0 8px">${esc(t.desc)}</p>` : ''}
      <div class="adm-team-meta">
        <span>创建者：<b>${esc(t.owner_name)}</b>（@${esc(t.owner_account)}）</span>
        <span>管理员：${(t.admins || []).length ? (t.admins || []).map(a => esc(a.name)).join('、') : '无'}</span>
        <span>邀请码：<code class="adm-code">${esc(t.invite_code || '—')}</code></span>
      </div>
      <div class="adm-team-stats">
        <div><b>${t.memberCount}</b><small>成员</small></div><div><b>${t.projectCount}</b><small>项目</small></div>
        <div><b>${t.taskCount}</b><small>任务</small></div><div><b>${t.docCount}</b><small>文档</small></div>
        <div><b>${t.chatCount}</b><small>会话</small></div><div><b>${t.messageCount}</b><small>消息</small></div>
      </div>
      <div class="adm-team-acts">
        ${t.joined ? `<button class="btn primary sm" onclick="adminEnterTeam('${t.team_id}')">切换进入</button><button class="btn ghost sm" onclick="adminManageTeam('${t.team_id}')">团队管理</button>`
          : `<button class="btn primary sm" onclick="adminJoinTeam('${t.team_id}')">加入并进入</button><span class="muted" style="font-size:12px">未加入的团队不会出现在团队切换列表中</span>`}
      </div>
    </div>`).join('') || '<p class="muted">暂无团队</p>'}</div>`;
}
async function adminEnterTeam(teamId) {
  try {
    loading(true);
    await API.switchTeam(teamId);
    currentTeamId = teamId; localStorage.setItem('cospace_team', teamId);
    activeKb = ''; activeCircle = ''; activeChat = null; chatMessages = []; lastMsgTs = 0; activeProject = '全部'; foldersInit = false; stopChatPoll();
    await refresh(); loading(false); goto('dashboard');
    toast('已进入团队「' + ((db.team || {}).name || '') + '」');
  } catch (e) { loading(false); toast(e.message, 'error'); }
}
async function adminJoinTeam(teamId) {
  try {
    loading(true);
    await API.addTeamMembers(teamId, [currentUser.userId]);
    await API.switchTeam(teamId);
    currentTeamId = teamId; localStorage.setItem('cospace_team', teamId);
    activeKb = ''; activeCircle = ''; activeChat = null; chatMessages = []; lastMsgTs = 0; activeProject = '全部'; foldersInit = false; stopChatPoll();
    await refresh(); loading(false); goto('dashboard');
    toast('已加入并进入团队「' + ((db.team || {}).name || '') + '」');
  } catch (e) { loading(false); toast(e.message, 'error'); }
}
async function adminManageTeam(teamId) {
  try {
    if (teamId !== currentTeamId) {
      loading(true);
      await API.switchTeam(teamId);
      currentTeamId = teamId; localStorage.setItem('cospace_team', teamId);
      activeKb = ''; activeCircle = ''; activeChat = null; chatMessages = []; lastMsgTs = 0; activeProject = '全部'; foldersInit = false; stopChatPoll();
      await refresh(); loading(false);
    }
    goto('teams');
  } catch (e) { loading(false); toast(e.message, 'error'); }
}
function adminDataHtml() {
  const logs = adminLogs || [];
  return `<div class="card"><div class="section-title">数据备份与导出</div>
      <p class="muted" style="margin-bottom:12px">导出全部团队、账号、项目、文档、聊天等完整数据（JSON）。服务端数据文件位于 <code>web-deploy/data/db.json</code>。</p>
      <a class="btn primary" href="${API.exportUrl()}" download>⬇ 导出全站数据（JSON）</a></div>
    <div class="card" style="margin-top:16px"><div class="section-title">操作日志（最近 ${Math.min(logs.length, 80)} 条）</div>
      ${logs.length ? `<div class="adm-log-list">${logs.slice(0, 80).map(l => `<div class="list-row"><span><b>${esc(adminUserName(l.user_id))}</b> · ${esc(l.action)} <span class="muted">${esc(l.detail || '')}</span></span><span class="meta">${esc(l.time)}</span></div>`).join('')}</div>` : '<p class="muted">暂无日志</p>'}</div>`;
}
function notifAllowed(n) {
  const c = n.content || '', k = n.kind || '';
  if (!prefs.notifyTask && (k === 'task' || /任务/.test(c))) return false;
  if (!prefs.notifyCommunity && (k === 'community' || /动态|评论|回复/.test(c))) return false;
  if (!prefs.notifyMention && (k === 'mention' || /@/.test(c))) return false;
  if (!prefs.notifyChat && k === 'chat') return false;
  return true;
}
function notifIconHtml(n) {
  const k = n.kind || (/任务/.test(n.content) ? 'task' : /@/.test(n.content) ? 'mention' : /动态|评论/.test(n.content) ? 'community' : 'system');
  const map = { task:['i-task','var(--primary)','var(--primary-soft)'], community:['i-circle','var(--ok)','var(--ok-soft)'], mention:['i-bell','var(--warn)','var(--warn-soft)'], chat:['i-chat','var(--primary)','var(--primary-soft)'], system:['i-system','var(--muted)','var(--card-2)'] };
  const [ico, color, bg] = map[k] || map.system;
  return `<span class="ni-icon" style="background:${bg};color:${color}"><svg class="ic"><use href="#${ico}"/></svg></span>`;
}
function notifItemHtml(n) {
  return `<div class="notif-item ${n.is_read ? '' : 'unread'}" data-nid="${n.notify_id}" onclick="openNotification('${n.notify_id}')">
    ${notifIconHtml(n)}
    <div class="ni-body"><div class="ni-text">${esc(n.content)}</div><div class="ni-time">${esc(n.time)}</div></div>
    ${n.is_read ? '' : '<span class="notif-dot"></span>'}
  </div>`;
}
function renderNotifications() {
  const all = (db.notifications || []).filter(notifAllowed);
  const unread = all.filter(n => !n.is_read).length;
  $('#page-container').innerHTML = `
    <div class="page-head"><div><h2>通知中心</h2><p>任务、社区与消息提醒 · 打开本页红点即清除，点开单条标记已读</p></div>
      <div style="display:flex;gap:8px;align-items:center"><span class="notif-hint">${ic('bell','sm')} ${unread} 条未读</span><button class="btn ghost" onclick="markAllRead()">全部标为已读</button></div></div>
    <div class="card" style="padding:6px 18px">${all.length ? all.map(notifItemHtml).join('') : emptyState('暂无通知')}</div>`;
  /* 看到即消：进入列表后红点自动清零（条目仍保留未读高亮，点开后消失） */
  clearTimeout(renderNotifications._t);
  renderNotifications._t = setTimeout(markSeen, 600);
}
function markSeen() {
  prefs.notifySeenTs = Date.now();
  persistPrefs();
  updateBadge();
  const b = $('#nav-badge'); if (b) b.style.display = 'none';
}
async function openNotification(id) {
  const n = (db.notifications || []).find(x => x.notify_id === id); if (!n) return;
  if (!n.is_read) {
    n.is_read = 1;
    const el = document.querySelector(`.notif-item[data-nid="${id}"]`);
    if (el) { el.classList.remove('unread'); const dot = el.querySelector('.notif-dot'); if (dot) dot.remove(); }
    try { await API.readNotification(id); } catch (e) {}
    const hint = $('.notif-hint'); if (hint) hint.innerHTML = `${ic('bell','sm')} ${(db.notifications || []).filter(x => !x.is_read && notifAllowed(x)).length} 条未读`;
  }
  const c = n.content || '';
  if (/私聊|群聊/.test(c)) { chatUnreadTotal(); goto('chat'); }
  else if (/任务/.test(c)) goto('tasks');
  else if (/动态|评论|回复|@/.test(c)) goto('circles');
}
async function markAllRead() {
  const now = Date.now();
  (db.notifications || []).forEach(n => { if ((n.ts || 0) <= now) n.is_read = 1; });
  prefs.notifySeenTs = now; persistPrefs(); updateBadge();
  try { await API.markAllRead(now); } catch (e) {}
  await refresh(); renderNotifications(); toast('已全部标为已读');
}

/* ================= 全局搜索 ================= */
let searchTimer = null;
$('#global-search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (!q) { goto(currentPage); return; }
  searchTimer = setTimeout(async () => {
    try {
      const r = await API.search(q);
      $('#page-container').innerHTML = `<div class="page-head"><div><h2>搜索「${esc(q)}」</h2><p>文档 ${r.docs.length} · 任务 ${r.tasks.length} · 动态 ${r.posts.length}</p></div><button class="btn ghost" onclick="goto(currentPage)">返回</button></div>
        <div class="grid cols-3">
          <div class="card"><div class="section-title">文档 (${r.docs.length})</div>${r.docs.map(d => `<div class="list-row"><span class="link" onclick="jumpDoc('${d.doc_id}')">▤ ${esc(d.title)}</span></div><div class="muted" style="font-size:12px;padding-left:14px">${esc(d.excerpt)}</div>`).join('') || '<p class="muted">无</p>'}</div>
          <div class="card"><div class="section-title">任务 (${r.tasks.length})</div>${r.tasks.map(t => `<div class="list-row"><span class="link" onclick="jumpTask('${t.task_id}')">☑ ${esc(t.title)}</span><span class="tag gray">${esc(t.status)}</span></div>`).join('') || '<p class="muted">无</p>'}</div>
          <div class="card"><div class="section-title">动态 (${r.posts.length})</div>${r.posts.map(p => `<div class="list-row"><span class="link" onclick="goto('circles')">◉ ${esc(p.content)}</span></div>`).join('') || '<p class="muted">无</p>'}</div>
        </div>`;
    } catch (err) { toast(err.message, 'error'); }
  }, 300);
});
function jumpDoc(id) {
  const d = db.documents.find(x => x.doc_id === id);
  if (d) { activeKb = d.kb_id; docScope = { type:'all', id:'' }; }
  currentDocId = id; goto('docs'); setTimeout(() => openDoc(id), 60);
}
function jumpTask(id) { taskFilter = '全部'; mineOnly = false; overdueOnly = false; taskView = 'list'; goto('tasks'); setTimeout(() => viewTask(id), 60); }

/* ================= 启动 ================= */
function initUI() {
  initLogin();
  $('#top-avatar').onclick = () => goto('profile');
  $('#user-mini').onclick = () => goto('profile');
  const sb = $('#sb-toggle');
  if (sb) sb.onclick = () => toggleSidebar();
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'b') { e.preventDefault(); toggleSidebar(); }
  });
  window.addEventListener('beforeunload', e => {
    const d = db.documents.find(x => x.doc_id === currentDocId);
    if (d && isDirty(d)) { e.preventDefault(); e.returnValue = ''; return ''; }
  });
  $('#hover-preview').addEventListener('mouseenter', () => clearTimeout(previewTimer));
  $('#hover-preview').addEventListener('mouseleave', hidePreview);
  window.addEventListener('resize', () => $('#hover-preview').classList.add('hidden'));
}
(async () => {
  applyPrefs();
  initUI();
  const u = await autoLogin();
  if (u) { currentUser = u; enterApp(); }
})();
