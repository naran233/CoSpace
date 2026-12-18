/* CoSpace P0 实时推送层（零第三方依赖）
   - Web：SSE  /api/events?token=xxx （EventSource 不能自定义 Header，故 token 走 query）
   - 小程序：WebSocket ws(s)://host/ws?token=xxx （wx.connectSocket）
   两者复用同一事件总线；业务层只调用 emitTo(users, type, data)。
   旧客户端的 3s 轮询继续保留，作为长连接失败时的兜底。 */
'use strict';
const crypto = require('crypto');

class Realtime {
  constructor() {
    this.authFn = null;
    this.sseClients = new Map();   // userId -> Set<res>
    this.wsClients = new Map();    // userId -> Set<socket>
    this.heartbeat = null;
  }
  setAuth(fn) { this.authFn = fn; }

  attach(server) {
    server.on('upgrade', (req, socket, head) => {
      let u;
      try { u = new URL(req.url, 'http://localhost'); } catch (_) { socket.destroy(); return; }
      if (u.pathname !== '/ws') { socket.destroy(); return; }
      const token = u.searchParams.get('token') || '';
      const user = this.authFn ? this.authFn(token) : null;
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy(); return;
      }
      const key = req.headers['sec-websocket-key'];
      if (!key) { socket.destroy(); return; }
      const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
      const uid = user.user_id;
      if (!this.wsClients.has(uid)) this.wsClients.set(uid, new Set());
      this.wsClients.get(uid).add(socket);
      this.sendWs(socket, { type:'hello', data:{ userId:uid, at:Date.now() } });
      socket.on('data', buf => this.readWs(buf, socket));
      socket.on('close', () => { const s = this.wsClients.get(uid); if (s) { s.delete(socket); if (!s.size) this.wsClients.delete(uid); } });
      socket.on('error', () => { const s = this.wsClients.get(uid); if (s) s.delete(socket); });
    });
    this.heartbeat = setInterval(() => {
      for (const set of this.sseClients.values()) for (const res of set) { try { res.write(': ping\n\n'); } catch (_) {} }
      for (const set of this.wsClients.values()) for (const sock of set) { try { sock.write(Buffer.from([0x89, 0x00])); } catch (_) {} }
    }, 25000);
    this.heartbeat.unref && this.heartbeat.unref();
  }

  sse(req, res) {
    let u;
    try { u = new URL(req.url, 'http://localhost'); } catch (_) { res.writeHead(400).end(); return; }
    const token = u.searchParams.get('token') || '';
    const user = this.authFn ? this.authFn(token) : null;
    if (!user) { res.writeHead(401, { 'Content-Type':'application/json; charset=utf-8' }); res.end(JSON.stringify({ error:'未登录或登录已过期' })); return; }
    res.writeHead(200, {
      'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'no-cache, no-transform',
      'Connection':'keep-alive',
      'X-Accel-Buffering':'no',
      'Access-Control-Allow-Origin': process.env.COSPACE_CORS_ORIGIN || '*'
    });
    res.write(': connected\n\n');
    const uid = user.user_id;
    if (!this.sseClients.has(uid)) this.sseClients.set(uid, new Set());
    this.sseClients.get(uid).add(res);
    const cleanup = () => { const s = this.sseClients.get(uid); if (s) { s.delete(res); if (!s.size) this.sseClients.delete(uid); } };
    req.on('close', cleanup);
    res.on('error', cleanup);
  }

  /* 推送给指定用户集合（群聊成员、通知接收人等） */
  emitTo(userIds, type, data) {
    const payload = JSON.stringify({ type, data, at:Date.now() });
    for (const uid of new Set(userIds || [])) {
      const set = this.sseClients.get(uid);
      if (set) for (const res of set) { try { res.write('data: ' + payload + '\n\n'); } catch (_) {} }
      const ws = this.wsClients.get(uid);
      if (ws) for (const sock of ws) this.sendWs(sock, { type, data });
    }
  }
  emitAll(type, data) { this.emitTo([...this.sseClients.keys(), ...this.wsClients.keys()], type, data); }

  sendWs(socket, obj) {
    try {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      let head;
      if (payload.length < 126) { head = Buffer.alloc(2); head[1] = payload.length; }
      else if (payload.length < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(payload.length, 2); }
      else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(payload.length), 2); }
      head[0] = 0x81;
      socket.write(Buffer.concat([head, payload]));
    } catch (_) {}
  }
  readWs(buf) {
    // 客户端只发 ping/pong/close/空文本；解析帧长度以正确跳过掩码数据
    let off = 0;
    while (off + 2 <= buf.length) {
      const b0 = buf[off], b1 = buf[off + 1];
      const opcode = b0 & 0x0f;
      let len = b1 & 0x7f, p = off + 2;
      if (len === 126) { if (p + 2 > buf.length) break; len = buf.readUInt16BE(p); p += 2; }
      else if (len === 127) { if (p + 8 > buf.length) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
      if (b1 & 0x80) p += 4; // 客户端帧必须带掩码
      off = p + len;
      if (opcode === 0x8) break;
    }
  }
  close() { if (this.heartbeat) clearInterval(this.heartbeat); }
}

module.exports = { Realtime };
