/* CoSpace 实时通信：基于 HTTP 轮询信令的 WebRTC 点对点音视频 / 会议 / 屏幕共享
   零第三方依赖；localhost 或 HTTPS 下可用，局域网 HTTP 会触发浏览器安全限制并给出降级提示。
   P0+：所有发起/加入/结束/共享屏幕动作都在所属会话写入系统提示消息；
        群聊发起前弹出联系人目录（单选/多选/全选）；共享屏幕只在视频通话与会议内部使用。 */
(function () {
  const ICE = [{ urls:'stun:stun.l.google.com:19302' }, { urls:'stun:stun1.l.google.com:19302' }];

  const RTC = {
    me: null, localStream: null, pcs: {}, mode: '', peerId: '', roomId: '',
    signalAfter: 0, polling: null, started: false, screenSender: null,
    chatId: '', topic: '', agenda: '', ownerId: '', isHost: false,
    selected: new Set(), _targetCb: null, _askCb: null,
    _screenTrack: null, _cameraTrack: null, _lastTargets: [],

    init() {
      if (this.started) return;
      this.started = true;
      this.polling = setInterval(() => this.poll(), 800);
    },
    meId() { return (typeof currentUser !== 'undefined' && currentUser) ? (currentUser.userId || currentUser.user_id) : ''; },
    nameOf(id) {
      if (typeof userName === 'function') return userName(id);
      const u = (typeof db !== 'undefined' && db.users || []).find(x => (x.userId || x.user_id) === id);
      return u ? u.name : id;
    },
    currentChat() { return (typeof db !== 'undefined' && db.chats || []).find(c => c.chat_id === (this.chatId || (typeof activeChat !== 'undefined' ? activeChat : ''))); },
    esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); },

    supported(needVideo) {
      if (!window.RTCPeerConnection) { toast && toast('当前浏览器不支持 WebRTC，请使用 Chrome / Edge', 'error'); return false; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast && toast('当前环境不支持媒体采集，请使用 localhost 或 HTTPS', 'error'); return false; }
      if (!window.isSecureContext && !/^https:|^localhost$/i.test(location.hostname + location.protocol)) {
        this.modal('无法启用实时通信', '<div class="rtc-warn">浏览器要求安全上下文才能使用摄像头与麦克风。<br><br>· 本机访问 <b>http://localhost:3000</b> 可直接使用；<br>· 局域网 / 手机访问请部署 HTTPS。<br><br>文字、文件与语音消息不受影响。</div>', [{ label:'知道了', cls:'primary' }]);
        return false;
      }
      if (needVideo && !navigator.mediaDevices.getDisplayMedia) { toast && toast('当前浏览器不支持屏幕共享', 'error'); return false; }
      return true;
    },

    box() {
      let b = document.getElementById('rtc-modal');
      if (!b) { b = document.createElement('div'); b.id = 'rtc-modal'; b.className = 'rtc-mask'; document.body.appendChild(b); }
      return b;
    },
    modal(title, body, buttons) {
      const box = this.box();
      box.innerHTML = `<div class="rtc-dialog"><div class="rtc-title">${title}<button class="rtc-x" onclick="RTC.closeModal()">✕</button></div><div class="rtc-body">${body}</div>
        <div class="rtc-acts">${(buttons || []).map((b, i) => `<button class="btn ${b.cls || 'ghost'}" onclick="RTC.modalAction(${i})">${b.label}</button>`).join('')}</div></div>`;
      box.classList.add('open'); this._actions = buttons || [];
    },
    modalAction(i) { const a = this._actions[i]; if (a && a.fn) a.fn(); else this.closeModal(); },
    closeModal() { const b = document.getElementById('rtc-modal'); if (b) { b.classList.remove('open'); b.innerHTML = ''; } this._actions = []; },

    /* ============ 联系人选择目录：独立浮层，不覆盖下方通话/会议界面 ============ */
    pickHost() {
      let el = document.getElementById('rtc-picker');
      if (!el) { el = document.createElement('div'); el.id = 'rtc-picker'; el.className = 'rtc-mask rtc-pick-mask'; document.body.appendChild(el); }
      return el;
    },
    closePicker() {
      const el = document.getElementById('rtc-picker');
      if (el) { el.classList.remove('open'); el.innerHTML = ''; }
      this._targetCb = null;
    },
    cancelPick() { this.closePicker(); },
    pickTargets(cb, title) {
      const chat = this.currentChat();
      if (!chat) { toast && toast('请先打开一个会话', 'error'); return; }
      this.chatId = chat.chat_id;
      if (chat.chat_type !== 'group') {
        const other = (chat.members || []).find(id => id !== this.meId());
        if (!other) { toast && toast('这个会话没有其他成员', 'error'); return; }
        this.selected = new Set([other]); return cb([other]);
      }
      const members = (chat.memberUsers && chat.memberUsers.length) ? chat.memberUsers
        : ((chat.members || []).map(id => (typeof db !== 'undefined' && db.users || []).find(x => (x.userId || x.user_id) === id)).filter(Boolean));
      const list = members.filter(u => (u.userId || u.user_id) !== this.meId());
      if (!list.length) { toast && toast('这个群聊没有其他成员', 'error'); return; }
      this.selected = new Set(); this._targetCb = cb;
      const host = this.pickHost();
      host.innerHTML = `<div class="rtc-dialog"><div class="rtc-title">${this.esc(title || '选择参与者')}<button type="button" class="rtc-x" onclick="RTC.cancelPick()">✕</button></div>
        <div class="rtc-body">
          <p class="muted" style="font-size:12px;margin-bottom:8px">可单选、多选或全选，选定后再确认</p>
          <div class="rtc-pick-acts"><button type="button" class="btn ghost sm" onclick="RTC.selectAll(true)">全选</button><button type="button" class="btn ghost sm" onclick="RTC.selectAll(false)">清空</button></div>
          <div class="rtc-pick-list">${list.map(u => {
            const id = u.userId || u.user_id;
            return `<div class="rtc-pick-row" data-id="${this.esc(id)}" role="checkbox" aria-checked="false" tabindex="0" onclick="RTC.togglePick(this.dataset.id)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();RTC.togglePick(this.dataset.id)}">
              <input type="checkbox" tabindex="-1" aria-hidden="true" /><span class="avatar" style="background:${this.esc(u.color || '#3b6ef5')}">${this.esc((u.name || '?').slice(-1))}</span>
              <b>${this.esc(u.name)}</b><small>${this.esc(u.title || '成员')}</small></div>`;
          }).join('')}</div>
        </div>
        <div class="rtc-acts"><button type="button" class="btn ghost" onclick="RTC.cancelPick()">取消</button><button type="button" class="btn primary" onclick="RTC.confirmPick()">确定</button></div></div>`;
      host.classList.add('open');
      this.updatePickCount();
    },
    togglePick(id) {
      if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id);
      const row = Array.from(this.pickHost().querySelectorAll('.rtc-pick-row')).find(el => el.dataset.id === id);
      if (row) {
        row.classList.toggle('checked', this.selected.has(id));
        row.setAttribute('aria-checked', this.selected.has(id) ? 'true' : 'false');
        const cb = row.querySelector('input'); if (cb) cb.checked = this.selected.has(id);
      }
      this.updatePickCount();
    },
    selectAll(on) {
      this.pickHost().querySelectorAll('.rtc-pick-row').forEach(row => {
        const id = row.dataset.id;
        if (on) this.selected.add(id); else this.selected.delete(id);
        row.classList.toggle('checked', on);
        row.setAttribute('aria-checked', on ? 'true' : 'false');
        const cb = row.querySelector('input'); if (cb) cb.checked = on;
      });
      this.updatePickCount();
    },
    updatePickCount() {
      const btn = this.pickHost().querySelector('.rtc-acts .btn.primary');
      if (btn) btn.textContent = '确定（' + this.selected.size + ' 人）';
    },
    confirmPick() {
      const ids = Array.from(this.selected);
      if (!ids.length) { toast && toast('请至少选择一位成员', 'error'); return; }
      const cb = this._targetCb;
      this.closePicker();
      if (cb) cb(ids);
    },

    /* ============ 轻量确认浮层（不覆盖会议界面） ============ */
    ask(title, html, okLabel, cb) {
      let el = document.getElementById('rtc-ask');
      if (!el) { el = document.createElement('div'); el.id = 'rtc-ask'; el.className = 'rtc-mask rtc-pick-mask'; document.body.appendChild(el); }
      this._askCb = cb;
      el.innerHTML = `<div class="rtc-dialog rtc-ask-dialog"><div class="rtc-title">${this.esc(title)}<button type="button" class="rtc-x" onclick="RTC.closeAsk()">✕</button></div>
        <div class="rtc-body">${html}</div>
        <div class="rtc-acts"><button type="button" class="btn ghost" onclick="RTC.closeAsk()">取消</button><button type="button" class="btn danger" onclick="RTC.confirmAsk()">${this.esc(okLabel || '确定')}</button></div></div>`;
      el.classList.add('open');
    },
    confirmAsk() { const cb = this._askCb; this._askCb = null; this.closeAsk(); if (cb) cb(); },
    closeAsk() { const el = document.getElementById('rtc-ask'); if (el) { el.classList.remove('open'); el.innerHTML = ''; } this._askCb = null; },

    /* ============ 系统提示消息（服务端统一文案） ============ */
    async event(action, extra) {
      if (!this.chatId || !this.mode) return;
      const opts = extra || {};
      try {
        await API.rtcEvent(this.chatId, this.mode === 'meeting' ? 'meeting' : this.mode, action,
          { topic:opts.topic || this.topic, targets:opts.targets || this._lastTargets || [] });
      } catch (e) {}
    },

    async poll() {
      if (!API || !this.meId()) return;
      try {
        const r = await API.rtcSignals(this.signalAfter);
        (r.rows || []).forEach(s => this.handleSignal(s));
        if (r.now) this.signalAfter = r.now;
      } catch (e) {}
    },
    handleSignal(s) {
      if (s.from === this.meId()) return;
      if (s.type === 'call-offer') {
        if (s.data && s.data.meeting && this.roomId && this.roomId === s.room) return this.answerMeeting(s);
        if (s.data && s.data.chatId) this.chatId = s.data.chatId;
        this.incoming(s);
      }
      else if (s.type === 'call-answer' && this.pcs[s.from]) this.pcs[s.from].setRemoteDescription(s.data.sdp).catch(() => {});
      else if (s.type === 'ice' && this.pcs[s.from] && s.data.candidate) this.pcs[s.from].addIceCandidate(s.data.candidate).catch(() => {});
      else if (s.type === 'call-end') {
        /* 点对点：对方挂断即结束；多人场景：仅移除对方，自己继续 */
        if (s.data && s.data.group) { this.closePeer(s.from); toast && toast(this.nameOf(s.from) + ' 已离开通话'); }
        else this.end(true);
      }
      else if (s.type === 'room-invite') {
        this.modal('会议邀请', `<p>${this.esc(s.data.from)} 邀请你加入「${this.esc(s.data.name)}」</p>${s.data.invitedBy ? '<p class="muted" style="font-size:12px">会议已开始，加入后可立即参与。</p>' : ''}`,
          [{ label:'加入会议', cls:'primary', fn:() => this.joinRoom(s.data.roomId, s.data.chatId, s.data.name) }, { label:'稍后' }]);
      } else if (s.type === 'room-join' && this.roomId === s.room) { this.ensurePeer(s.from, true); this.renderMeetBar(); }
      else if (s.type === 'room-leave' && this.roomId === s.room) {
        this.closePeer(s.from);
        if (s.data && s.data.newOwner) {
          this.ownerId = s.data.newOwner;
          this.isHost = this.ownerId === this.meId();
          toast && toast(this.isHost ? '你已成为新主持人' : (this.nameOf(this.ownerId) + ' 已成为新主持人'));
          this.renderMeetBar();
        } else toast && toast(((s.data && s.data.name) || this.nameOf(s.from)) + ' 已离开会议');
      }
      else if (s.type === 'room-mute-all' && this.roomId === s.room) {
        if (s.data && s.data.by === this.meId()) return;
        if (!this.isHost) {
          if (!this.audioMuted) this.setAudioMuted(true);
          toast && toast('主持人开启了全员静音，可自行开启麦克风');
        }
      }
      else if (s.type === 'room-end' && (s.room === this.roomId || (s.data && s.data.roomId === this.roomId))) {
        toast && toast((this.nameOf(s.from) || '主持人') + ' 已结束会议');
        this.end(true, { skipEvent:true, skipLeave:true });
      }
      else if (s.type === 'screen-start' && (this.mode === 'video' || this.mode === 'meeting')) toast && toast(this.nameOf(s.from) + ' 开启了屏幕共享');
      else if (s.type === 'screen-stop' && (this.mode === 'video' || this.mode === 'meeting')) toast && toast(this.nameOf(s.from) + ' 停止了屏幕共享');
    },
    async answerMeeting(s) {
      if (!this.localStream) return;
      try {
        let pc = this.pcs[s.from];
        if (!pc) { pc = this.makePeer(s.from, true); this.localStream.getTracks().forEach(t => pc.addTrack(t, this.localStream)); }
        this.ensureTile(s.from);
        await pc.setRemoteDescription(s.data.sdp);
        const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
        await API.rtcSignal(s.from, 'call-answer', { sdp:answer }, this.roomId);
      } catch (e) {}
    },
    ensureTile(id) {
      if (!id || id === this.meId() || document.getElementById('rtc-tile-' + id)) return;
      const ph = document.getElementById('rtc-placeholder-tile'); if (ph) ph.remove();
      const el = document.createElement('div'); el.className = 'rtc-tile'; el.id = 'rtc-tile-' + id;
      el.title = '点击放大画面'; el.onclick = () => this.toggleTileSize(el);
      el.innerHTML = `<video id="rtc-remote-${id}" autoplay playsinline></video><span>${this.esc(this.nameOf(id))}</span>`;
      const grid = document.getElementById('rtc-grid'); if (grid) grid.appendChild(el);
      this.renderMeetBar();
    },
    /* 点击成员画面框：放大占满整行 / 再次点击还原 */
    toggleTileSize(el) {
      const grid = document.getElementById('rtc-grid');
      if (!grid || !el || !el.classList.contains('rtc-tile')) return;
      const was = el.classList.contains('focus');
      grid.querySelectorAll('.rtc-tile.focus').forEach(t => { t.classList.remove('focus'); t.title = '点击放大画面'; });
      if (!was) { el.classList.add('focus'); el.title = '点击还原画面'; }
    },
    toggleLocalSize(el) {
      if (!el) return;
      const big = el.classList.toggle('big');
      el.title = big ? '点击缩小我的画面' : '点击放大我的画面';
    },
    incoming(s) {
      this.modal('来电', `<div class="rtc-person"><span class="avatar" style="background:#3b6ef5">${this.esc(this.nameOf(s.from).slice(-1))}</span>
        <b>${this.esc(this.nameOf(s.from))}</b><small>邀请你${s.data.video ? '视频' : ''}通话</small></div>`, [
        { label:'接听', cls:'primary', fn:() => this.accept(s) },
        { label:'拒绝', fn:() => { API.rtcSignal(s.from, 'call-end', { chatId:this.chatId }, ''); this.closeModal(); } }
      ]);
    },

    makePeer(id, withVideo) {
      const pc = new RTCPeerConnection({ iceServers:ICE });
      pc.onicecandidate = e => { if (e.candidate) API.rtcSignal(id, 'ice', { candidate:e.candidate }, this.roomId || ''); };
      pc.ontrack = e => this.attachRemote(id, e.streams[0]);
      this.pcs[id] = pc; return pc;
    },
    attachRemote(id, stream) {
      const el = document.getElementById('rtc-remote-' + id) || document.getElementById('rtc-remote');
      if (el) { el.srcObject = stream; el.parentElement.classList.add('has-video'); el.play().catch(() => {}); }
    },
    attachLocal(stream) { const el = document.getElementById('rtc-local'); if (el) { el.srcObject = stream; el.play().catch(() => {}); } },

    /* ============ 语音 / 视频通话 ============ */
    async startCall(kind) {
      if (!this.supported(kind === 'video')) return;
      this.pickTargets(async ids => {
        this._lastTargets = ids; this.peerId = ids[0]; this.topic = '';
        this.mode = kind === 'video' ? 'video' : 'audio';
        try { this.localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:kind === 'video' }); }
        catch (e) { toast && toast('无法访问摄像头/麦克风：' + e.message, 'error'); return; }
        this._cameraTrack = this.localStream.getVideoTracks()[0] || null;
        const pc = this.makePeer(this.peerId, kind === 'video');
        this.localStream.getTracks().forEach(t => pc.addTrack(t, this.localStream));
        this.showCall(kind === 'video', false);
        const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
        const sig = { sdp:offer, video:kind === 'video', chatId:this.chatId };
        ids.forEach(id => API.rtcSignal(id, 'call-offer', sig, ''));
        this.event('start', { targets:ids });
      }, kind === 'video' ? '选择视频通话对象' : '选择语音通话对象');
    },
    async accept(s) {
      if (!this.supported(!!(s.data && s.data.video))) return;
      this.peerId = s.from; this.mode = s.data.video ? 'video' : 'audio';
      try { this.localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:!!s.data.video }); }
      catch (e) { toast && toast('无法访问媒体设备：' + e.message, 'error'); return; }
      this._cameraTrack = this.localStream.getVideoTracks()[0] || null;
      const pc = this.makePeer(s.from, !!s.data.video);
      this.localStream.getTracks().forEach(t => pc.addTrack(t, this.localStream));
      this.showCall(!!s.data.video, false);
      await pc.setRemoteDescription(s.data.sdp);
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      await API.rtcSignal(s.from, 'call-answer', { sdp:answer }, '');
      this.event('join', {});
    },

    /* ============ 会议 ============ */
    startMeeting() {
      if (!this.supported(true)) return;
      this.pickTargets(ids => {
        this.modal('发起会议', `<p>将邀请已选的 <b>${ids.length}</b> 位成员加入会议。</p>
          <label class="rtc-label" for="rtc-room-name">会议主题</label><input id="rtc-room-name" class="field" maxlength="40" value="CoSpace 团队会议">
          <label class="rtc-label" for="rtc-room-agenda">会议议程 / 说明（可选）</label><textarea id="rtc-room-agenda" class="field" rows="3" maxlength="200" placeholder="例如：评审 V5.5 需求、同步迭代进度与成员分工"></textarea>`,
          [{ label:'创建并进入', cls:'primary', fn:() => this.createRoom((document.getElementById('rtc-room-name') || {}).value || '团队会议', ids, (document.getElementById('rtc-room-agenda') || {}).value || '') }, { label:'取消' }]);
      }, '选择会议参与者');
    },
    async createRoom(name, ids, agenda) {
      try {
        const r = await API.rtcCreateRoom(name, ids, this.chatId, agenda || '');
        this.roomId = r.room.room_id; this.mode = 'meeting'; this.topic = r.room.name || name || '团队会议';
        this.agenda = agenda || ''; this.ownerId = this.meId(); this.isHost = true; this._lastTargets = ids;
        this.localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:true });
        this._cameraTrack = this.localStream.getVideoTracks()[0] || null;
        this.showCall(true, false, '会议 · ' + this.topic);
        ids.filter(id => id !== this.meId()).forEach(id => this.ensurePeer(id, true));
        this.event('start', { targets:ids, topic:name });
      } catch (e) { toast && toast('创建会议失败：' + e.message, 'error'); }
    },
    async joinRoom(id, chatId, name) {
      if (!this.supported(true)) return;
      try {
        await API.rtcJoinRoom(id);
        const r = await API.rtcRooms(); const room = (r.rows || []).find(x => x.room_id === id) || {};
        this.roomId = id; this.mode = 'meeting'; this.topic = name || room.name || '团队会议';
        this.agenda = room.agenda || ''; this.ownerId = room.owner_id || '';
        this.isHost = this.ownerId === this.meId();
        if (chatId) this.chatId = chatId; else if (room.chat_id) this.chatId = room.chat_id;
        this.localStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:true });
        this._cameraTrack = this.localStream.getVideoTracks()[0] || null;
        this.showCall(true, false, '会议 · ' + this.topic);
        (room.members || []).filter(m => m !== this.meId()).forEach(m => this.ensurePeer(m, false));
        this.event('join', { topic:this.topic });
      } catch (e) { toast && toast('加入会议失败：' + e.message, 'error'); }
    },
    async ensurePeer(id, offer) {
      if (!id || id === this.meId() || !this.localStream || this.pcs[id]) return;
      const pc = this.makePeer(id, true);
      this.localStream.getTracks().forEach(t => pc.addTrack(t, this.localStream));
      this.ensureTile(id);
      if (offer) {
        const sdp = await pc.createOffer(); await pc.setLocalDescription(sdp);
        await API.rtcSignal(id, 'call-offer', { sdp, video:true, meeting:true, chatId:this.chatId }, this.roomId);
      }
    },
    closePeer(id) { const pc = this.pcs[id]; if (pc) { pc.close(); delete this.pcs[id]; } const t = document.getElementById('rtc-tile-' + id); if (t) t.remove(); this.renderMeetBar(); },

    /* ============ 通话界面：共享屏幕只在视频通话/会议内部出现 ============ */
    showCall(video, screen, title) {
      this.audioMuted = false; this.videoOff = false; this._isVideo = !!video; this._isScreen = !!screen;
      const label = title || (screen ? '屏幕共享' : video ? '视频通话' : '语音通话');
      const box = this.box(); box.className = 'rtc-mask open';
      const canShare = video && !screen && (this.mode === 'video' || this.mode === 'meeting');
      box.innerHTML = `<div class="rtc-dialog rtc-call"><div class="rtc-title"><span>${this.esc(label)}</span><button type="button" class="rtc-x" onclick="RTC.end()">✕</button></div>
        ${this.mode === 'meeting' && !screen ? '<div class="rtc-meet-bar" id="rtc-meet-bar"></div>' : ''}
        <div class="rtc-body"><div class="rtc-callwrap"><div id="rtc-grid" class="rtc-grid">
          <div class="rtc-tile remote" id="rtc-placeholder-tile" onclick="RTC.toggleTileSize(this)" title="点击放大画面"><video id="rtc-remote" autoplay playsinline></video><span>${this.mode === 'meeting' ? '等待成员加入' : '对方画面'}</span></div>
        </div>
        <div class="rtc-localbox" id="rtc-localbox" onclick="RTC.toggleLocalSize(this)" title="点击放大我的画面"><video id="rtc-local" autoplay playsinline muted></video><span id="rtc-local-tip">我</span></div></div></div>
        <div class="rtc-acts" id="rtc-acts">
          <button type="button" class="btn ghost rtc-toggle" id="rtc-btn-audio" onclick="RTC.toggleAudio()">🎙 静音</button>
          ${video && !screen ? `<button type="button" class="btn ghost rtc-toggle" id="rtc-btn-video" title="${canShare ? '关闭/开启摄像头（共享屏幕时也可用）' : '关闭/开启摄像头'}" onclick="RTC.toggleVideo()">▣ 关摄像头</button>` : ''}
          ${canShare ? '<button type="button" class="btn ghost" id="rtc-btn-share" onclick="RTC.startShare()">⊞ 共享屏幕</button>' : ''}
          ${screen ? '<button type="button" class="btn ghost" onclick="RTC.stopShare()">⊞ 停止共享</button>' : ''}
          <button type="button" class="btn danger" onclick="RTC.end()">挂断</button></div></div>`;
      this.attachLocal(this.localStream);
      this.syncLocalUi();
      this.renderMeetBar();
    },
    syncLocalUi() {
      const local = document.getElementById('rtc-local');
      const tip = document.getElementById('rtc-local-tip');
      if (this._screenTrack) {
        if (local) { local.classList.remove('off'); local.classList.toggle('muted', this.audioMuted); }
        if (tip) tip.textContent = this.audioMuted ? '我的屏幕（已静音）' : '我的屏幕';
        return;
      }
      if (local) { local.classList.toggle('off', this.videoOff); local.classList.toggle('muted', this.audioMuted); }
      if (tip) tip.textContent = this.videoOff ? '我（摄像头已关）' : (this.audioMuted ? '我（已静音）' : '我');
    },
    getAudioTracks() { try { return this.localStream && this.localStream.getAudioTracks ? this.localStream.getAudioTracks() : []; } catch (e) { return []; } },
    getVideoTracks() { try { return this.localStream && this.localStream.getVideoTracks ? this.localStream.getVideoTracks() : []; } catch (e) { return []; } },
    setAudioMuted(on) {
      this.audioMuted = !!on;
      this.getAudioTracks().forEach(t => { t.enabled = !this.audioMuted; });
      const btn = document.getElementById('rtc-btn-audio');
      if (btn) { btn.textContent = this.audioMuted ? '🔇 已静音' : '🎙 静音'; btn.classList.toggle('on', this.audioMuted); btn.setAttribute('aria-pressed', this.audioMuted ? 'true' : 'false'); }
      this.syncLocalUi();
    },
    toggleAudio() {
      const tracks = this.getAudioTracks();
      if (!tracks.length) { toast && toast('当前没有可静音的麦克风轨道', 'error'); return; }
      this.setAudioMuted(!this.audioMuted);
    },
    toggleVideo() {
      const tracks = this.getVideoTracks();
      if (!tracks.length) { toast && toast('当前没有可切换的摄像头轨道', 'error'); return; }
      /* 共享屏幕期间也可开关本地摄像头：只切换摄像头轨道，不动正在发送的屏幕轨道 */
      this.videoOff = !this.videoOff; tracks.forEach(t => { t.enabled = !this.videoOff; });
      const btn = document.getElementById('rtc-btn-video');
      if (btn) { btn.textContent = this.videoOff ? '▢ 开摄像头' : '▣ 关摄像头'; btn.classList.toggle('on', this.videoOff); btn.setAttribute('aria-pressed', this.videoOff ? 'true' : 'false'); }
      this.syncLocalUi();
      if (this._screenTrack) toast && toast(this.videoOff ? '摄像头已关闭，屏幕共享不受影响' : '摄像头已开启，停止共享后恢复画面');
      else toast && toast(this.videoOff ? '摄像头已关闭' : '摄像头已开启');
    },

    /* ============ 屏幕共享：在既有视频通话/会议内替换视频轨道，不另起会话 ============ */
    async startShare() {
      if (!this.supported(true)) return;
      if (this.mode !== 'video' && this.mode !== 'meeting') { toast && toast('只有视频通话或会议中才能共享屏幕', 'error'); return; }
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:false });
        this._screenTrack = stream.getVideoTracks()[0];
        const sender = Object.values(this.pcs).map(pc => pc.getSenders().find(s => s.track && s.track.kind === 'video')).find(Boolean);
        if (!sender) throw new Error('未找到视频轨道');
        await sender.replaceTrack(this._screenTrack);
        this._screenTrack.onended = () => this.stopShare();
        this.attachLocal(stream);
        this.syncLocalUi();
        const btn = document.getElementById('rtc-btn-share');
        if (btn) { btn.textContent = '⊞ 共享中'; btn.classList.add('on'); btn.onclick = () => this.stopShare(); }
        const targets = Object.keys(this.pcs);
        targets.forEach(id => API.rtcSignal(id, 'screen-start', { chatId:this.chatId }, this.roomId || ''));
        this.event('screen-start', { targets });
        toast && toast('已开启屏幕共享，可继续开关摄像头');
      } catch (e) { if (e.name !== 'NotAllowedError') toast && toast('共享失败：' + e.message, 'error'); }
    },
    async stopShare() {
      if (!this._screenTrack) return;
      try { this._screenTrack.stop(); } catch (e) {}
      this._screenTrack = null;
      const sender = Object.values(this.pcs).map(pc => pc.getSenders().find(s => s.track && s.track.kind === 'video')).find(Boolean);
      if (sender && this._cameraTrack) { this._cameraTrack.enabled = !this.videoOff; await sender.replaceTrack(this._cameraTrack).catch(() => {}); }
      this.attachLocal(this.localStream);
      this.syncLocalUi();
      const btn = document.getElementById('rtc-btn-share');
      if (btn) { btn.textContent = '⊞ 共享屏幕'; btn.classList.remove('on'); btn.onclick = () => this.startShare(); }
      const targets = Object.keys(this.pcs);
      targets.forEach(id => API.rtcSignal(id, 'screen-stop', { chatId:this.chatId }, this.roomId || ''));
      this.event('screen-stop', { targets });
      toast && toast('已停止屏幕共享');
    },

    /* ============ 会议专属：信息栏 / 邀请更多成员 / 主持人全员静音与结束会议 ============ */
    meetParticipants() {
      const ids = [this.meId()].concat(Object.keys(this.pcs).filter(id => id && id !== this.meId()));
      return [...new Set(ids)];
    },
    renderMeetBar() {
      const bar = document.getElementById('rtc-meet-bar');
      if (!bar || this.mode !== 'meeting') return;
      const ids = this.meetParticipants();
      const host = !!this.isHost;
      const agenda = String(this.agenda || '').trim();
      bar.innerHTML = `<div class="rtc-meet-info">
          <div class="rtc-meet-line"><b>${this.esc(this.topic || '团队会议')}</b>
            <span class="rtc-room-id">会议号 ${this.esc(this.roomId)}</span>
            <button type="button" class="rtc-mini-btn" onclick="RTC.copyRoomId()">复制</button>
            ${host ? '<span class="rtc-host-tag">我是主持人</span>' : `<span class="rtc-host-tag guest">主持人：${this.esc(this.nameOf(this.ownerId))}</span>`}
          </div>
          ${agenda ? `<div class="rtc-meet-agenda">议程：${this.esc(agenda)}</div>` : ''}
          <div class="rtc-meet-roster">${ids.map(id => {
            const u = (typeof db !== 'undefined' && (db.users || []).find(x => (x.userId || x.user_id) === id)) || null;
            return `<span class="rtc-meet-person${id === this.ownerId ? ' host' : ''}"><i class="avatar" style="background:${this.esc((u && u.color) || '#3b6ef5')}">${this.esc((this.nameOf(id) || '?').slice(-1))}</i>${this.esc(this.nameOf(id))}${id === this.meId() ? '（我）' : ''}${id === this.ownerId ? ' · 主持人' : ''}</span>`;
          }).join('')}</div>
        </div>
        <div class="rtc-meet-acts">
          <button type="button" class="btn ghost sm" onclick="RTC.inviteMore()">＋ 邀请成员</button>
          ${host ? '<button type="button" class="btn ghost sm" onclick="RTC.muteAllMembers()">🔇 全员静音</button><button type="button" class="btn danger sm" onclick="RTC.confirmEndMeeting()">结束会议</button>' : ''}
        </div>`;
    },
    copyRoomId() {
      const id = this.roomId; if (!id) return;
      const done = () => toast && toast('会议号已复制：' + id);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(id).then(done).catch(() => this.copyFallback(id));
      } else this.copyFallback(id);
    },
    copyFallback(id) {
      try {
        const ta = document.createElement('textarea'); ta.value = id; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy'); ta.remove();
        if (ok) { toast && toast('会议号已复制：' + id); return; }
      } catch (e) {}
      toast && toast('会议号：' + id);
    },
    inviteMore() {
      if (this.mode !== 'meeting' || !this.roomId) return;
      const roomId = this.roomId;
      this.pickTargets(async ids => {
        try {
          const r = await API.rtcInviteRoom(roomId, ids);
          toast && toast('已邀请 ' + ((r.invited || ids).length) + ' 位成员，等待对方加入');
        } catch (e) { toast && toast('邀请失败：' + e.message, 'error'); }
      }, '邀请更多成员加入会议');
    },
    async muteAllMembers() {
      if (!this.roomId || !this.isHost) { toast && toast('只有主持人可以全员静音', 'error'); return; }
      try { await API.rtcMuteAllRoom(this.roomId); } catch (e) { toast && toast('全员静音失败：' + e.message, 'error'); return; }
      toast && toast('已开启全员静音，成员可自行解除');
    },
    confirmEndMeeting() {
      if (!this.roomId || !this.isHost) return;
      this.ask('结束会议', `<p>确定结束会议「${this.esc(this.topic || '团队会议')}」吗？</p><p class="muted" style="font-size:12px;margin-top:6px">所有成员将立即退出会议，会议号失效。</p>`, '结束会议', () => this.endMeeting());
    },
    async endMeeting() {
      const roomId = this.roomId; if (!roomId) return;
      try { await API.rtcEndRoom(roomId); } catch (e) { toast && toast('结束会议失败：' + e.message, 'error'); return; }
      toast && toast('会议已结束');
      this.end(true, { skipEvent:true, skipLeave:true });
    },

    /* 挂断：先本地收尾，再做网络通知与系统消息，任何一步失败都不影响界面关闭
       opts.skipEvent：由服务端统一写入结束消息时跳过；opts.skipLeave：房间已删除/被主持人结束时跳过离开请求 */
    async end(silent, opts) {
      opts = opts || {};
      const peerId = this.peerId, roomId = this.roomId, mode = this.mode, chatId = this.chatId, topic = this.topic, targets = Object.keys(this.pcs);
      const isSilent = silent === true;
      this.stopMediaAndUi();
      if (chatId && mode && !opts.skipEvent) { try { await API.rtcEvent(chatId, mode === 'meeting' ? 'meeting' : mode, 'end', { topic, targets }); } catch (e) {} }
      if (!isSilent && peerId) {
        const data = { chatId, group:this._lastTargets.length > 1 };
        try { this._lastTargets.forEach(id => API.rtcSignal(id, 'call-end', data, '')); } catch (e) {}
      }
      if (roomId && !opts.skipLeave) { try { await API.rtcLeaveRoom(roomId); } catch (e) {} }
    },
    stopMediaAndUi() {
      Object.keys(this.pcs).forEach(id => { try { this.closePeer(id); } catch (e) {} });
      if (this.localStream) { try { this.localStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} }); } catch (e) {} }
      if (this._screenTrack) { try { this._screenTrack.stop(); } catch (e) {} }
      this.localStream = null; this.peerId = ''; this.roomId = ''; this.mode = ''; this.screenSender = null;
      this._screenTrack = null; this._cameraTrack = null; this.chatId = ''; this.topic = ''; this.agenda = ''; this.ownerId = ''; this.isHost = false;
      this.audioMuted = false; this.videoOff = false; this.closePicker(); this.closeAsk(); this.closeModal();
    }
  };

  window.RTC = RTC;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => RTC.init());
  else RTC.init();
})();
