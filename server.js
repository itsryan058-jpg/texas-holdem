'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createGame } = require('./game');
const { ADMIN_USERNAME, verifyAdminCredentials } = require('./auth');
const { normalizePlayerName, resolveRoomIdentity, validDeviceId } = require('./identity');

const PORT = process.env.PORT || 3000;
const TURN_MS = 45000;
const ROOM_IDLE_MS = 60 * 60 * 1000;
const RECONNECT_GRACE_MS = 2 * 60 * 1000;
const CHAT_HISTORY_LIMIT = 50;
const INDEX = path.join(__dirname, 'index.html');
const ASSET_DIR = path.join(__dirname, 'assets');
const MIME = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  if (pathname.startsWith('/assets/')) {
    const name = path.basename(pathname);
    const file = path.join(ASSET_DIR, name);
    if (file !== path.join(ASSET_DIR, pathname.slice('/assets/'.length))) { res.writeHead(400); res.end('bad request'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
      res.end(data);
    });
    return;
  }
  if (pathname !== '/') { res.writeHead(404); res.end('not found'); return; }
  fs.readFile(INDEX, (err, data) => {
    if (err) { res.writeHead(500); res.end('server error'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate', 'Pragma': 'no-cache', 'Expires': '0', 'X-App-Version': '3.7.0' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
const rooms = new Map();
const cleanName = normalizePlayerName;
const cleanRoom = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const err = (ws, msg) => send(ws, { t: 'err', msg });

function broadcast(r) {
  r.last = Date.now();
  const left = r.deadline ? Math.max(0, Math.ceil((r.deadline - Date.now()) / 1000)) : 0;
  const online = n => r.clients.has(n);
  for (const [name, ws] of r.clients) {
    const player = r.game.S.players.find(p => p.name === name);
    const state = player ? r.game.viewForPid(player.pid, online) : r.game.viewFor(name, online);
    send(ws, { t: 'state', s: state, left, chatHistory: r.chatHistory });
  }
}
function broadcastChat(r, code, item) {
  // Broadcast by room membership on the actual WebSocket connections rather
  // than relying solely on the room's name->socket index. This also covers
  // clients whose room index is being refreshed during a reconnect.
  let delivered = 0;
  for (const client of wss.clients) {
    if (client && client.readyState === 1 && client.ctx && client.ctx.code === code) {
      send(client, { t: 'chat', ...item });
      delivered++;
    }
  }
  console.log(`[chat] room=${code} from=${item.name} delivered=${delivered}`);
  return delivered;
}
function electHost(r) {
  if (r.clients.has(r.game.S.host)) return;
  const successor = r.game.S.players.find(p => r.clients.has(p.name));
  if (successor) r.game.S.host = successor.name;
}
function cleanupPending(r) {
  if (r.game.S.phase !== 'showdown' && r.game.S.phase !== 'over') return;
  const pending = r.game.S.players.filter(p => p.pendingRemoval).map(p => p.name);
  for (const name of pending) {
    r.game.removePlayer(name);
    clearTimeout(r.offlineTimers.get(name)); r.offlineTimers.delete(name);
    electHost(r);
  }
}
function expireOffline(r, name) {
  const p = r.game.S.players.find(x => x.name === name);
  if (!p || r.clients.has(name)) return;
  if (r.game.S.phase === 'playing') { p.pendingRemoval = true; push(r); return; }
  r.game.removePlayer(name);
  electHost(r);
  push(r);
}

function schedule(r) {
  const S = r.game.S;
  if (S.phase !== 'playing') { clearTimeout(r.timer); r.timerFor = -1; r.deadline = 0; return; }
  if (r.timerFor === S.turnId) return;
  clearTimeout(r.timer); r.timerFor = S.turnId; r.deadline = Date.now() + TURN_MS;
  const id = S.turnId;
  r.timer = setTimeout(() => {
    if (S.turnId !== id || S.phase !== 'playing') return;
    const p = S.players[S.turn]; if (!p) return;
    r.game.applyAction(S.turn, p.bet >= S.currentBet ? 'call' : 'fold'); push(r);
  }, TURN_MS);
}
function push(r) { cleanupPending(r); schedule(r); broadcast(r); }
function detach(ws, explicit = false) {
  if (!ws.ctx) return;
  const { code, name } = ws.ctx; ws.ctx = null;
  const r = rooms.get(code); if (!r) return;
  if (r.clients.get(name) === ws) {
    r.clients.delete(name);
    if (r.game.S.host === name) {
      const successor = r.game.S.players.find(x => r.clients.has(x.name));
      if (successor) r.game.S.host = successor.name;
    }
    if (explicit) r.game.S.log.push(`${name} 离开了房间`);
    clearTimeout(r.offlineTimers.get(name));
    r.offlineTimers.set(name, setTimeout(() => {
      r.offlineTimers.delete(name);
      expireOffline(r, name);
    }, RECONNECT_GRACE_MS));
    push(r);
  }
}
wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join') {
      const requestedName = cleanName(m.name), code = cleanRoom(m.room);
      const deviceId = validDeviceId(m.deviceId);
      if (!code) return err(ws, '请填写房间号。');
      if (!deviceId) return err(ws, '设备身份校验失败，请刷新页面后重试。');
      if (m.create && requestedName !== ADMIN_USERNAME) return err(ws, '只有管理员账号可以创建牌桌。');
      if (m.create && !verifyAdminCredentials(requestedName, m.adminPassword)) return err(ws, '管理员账号或密码错误，无法创建牌桌。');
      if (requestedName === ADMIN_USERNAME && !verifyAdminCredentials(requestedName, m.adminPassword)) return err(ws, '管理员账号需要密码验证。');
      let r = rooms.get(code);
      if (m.create) {
        if (r && r.game.S.host !== requestedName) return err(ws, '这个房间号已被占用，请换一个。');
        if (!r) {
          r = { game: createGame(requestedName), clients: new Map(), offlineTimers: new Map(), chatHistory: [], devices: new Map(), nameDevices: new Map(), timer: null, timerFor: -1, deadline: 0, last: Date.now() };
          rooms.set(code, r); r.game.addPlayer(requestedName);
        }
      } else if (!r) return err(ws, '房间不存在，请检查房间号，或自己创建一个。');
      const identity = resolveRoomIdentity(r, deviceId, requestedName);
      if (identity.error) return err(ws, identity.error);
      const name = identity.name;
      const existing = r.game.S.players.find(p => p.name === name);
      if (!existing && !r.game.addPlayer(name)) return err(ws, '牌桌已满（最多 8 人）。');
      r.devices.set(deviceId, name);
      r.nameDevices.set(name, deviceId);
      const old = r.clients.get(name);
      if (old && old !== ws) { old.ctx = null; try { old.close(); } catch (_) {} }
      clearTimeout(r.offlineTimers.get(name)); r.offlineTimers.delete(name);
      r.clients.set(name, ws); ws.ctx = { code, name };
      electHost(r);
      if (existing) existing.pendingRemoval = false;
      send(ws, { t: 'joined', room: code, name, deviceId });
      push(r); return;
    }
    if (!ws.ctx) return;
    const r = rooms.get(ws.ctx.code); if (!r) return;
    const name = ws.ctx.name, g = r.game, S = g.S;
    if (m.t === 'leave') { detach(ws, true); return; }
    if (m.t === 'chat') {
      const text = Array.from(String(m.text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, 15).join('');
      if (text) {
        const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name, text, at: Date.now() };
        r.chatHistory.push(item);
        if (r.chatHistory.length > CHAT_HISTORY_LIMIT) r.chatHistory.shift();
        // Direct room-wide event for immediate display, plus a state/history
        // sync as a reliable fallback for clients that briefly miss an event.
        broadcastChat(r, ws.ctx.code, item);
        broadcast(r);
      }
      return;
    }
    const isHost = S.host === name;
    let changed = false;
    if (m.t === 'start' && isHost) changed = g.startGame();
    else if (m.t === 'next' && isHost) changed = g.nextHand();
    else if (m.t === 'restart' && isHost) changed = g.restartAll();
    else if (m.t === 'act') changed = g.applyAction(g.indexOf(name), String(m.type), m.amount);
    if (changed) push(r);
  });
  ws.on('close', () => detach(ws, false));
});
setInterval(() => {
  wss.clients.forEach(ws => { if (!ws.isAlive) { ws.terminate(); return; } ws.isAlive = false; ws.ping(); });
}, 25000);
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) if (r.clients.size === 0 && now - r.last > ROOM_IDLE_MS) {
    clearTimeout(r.timer);
    for (const timer of r.offlineTimers.values()) clearTimeout(timer);
    rooms.delete(code);
  }
}, 10 * 60 * 1000);
server.listen(PORT, () => console.log(`德州扑克服务已启动：http://localhost:${PORT}`));
