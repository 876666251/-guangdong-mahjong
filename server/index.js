import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Accounts, remoteIP } from './accounts.js';
import { WebSocketServer, WebSocket } from 'ws';
import { SKINS } from '../public/characters.js';
import { findVoicePack, voiceLine } from '../public/voicepacks.js';
import { EMOTE_URL_PREFIX, scanEmotes } from './emotes.js';
import { Game, settleChips, START_CHIPS } from './game.js';

const port = Number(process.env.PORT) || 3001;
const root = fileURLToPath(new URL('../public', import.meta.url));
const emotesRoot = fileURLToPath(new URL('../表情库', import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
};
const seats = Array(4).fill(null);
const history = [];
const accounts = new Accounts(process.env.MAHJONG_DATA_DIR || fileURLToPath(new URL('../data', import.meta.url)));
const sessions = new Map();
const authAt = new Map();
const trustCloudflare = process.env.TRUST_CLOUDFLARE === '1';
const characterViews = ['front', 'side', 'rear'];
let game = null;
let dealer = 0;
let botTimer = null;
let claimTimer = null;
let turnTimer = null;

// 表情库：启动时扫一次，客户端打开表情面板时会再扫一次，加图后不用重启
let emotePacks = scanEmotes(emotesRoot);
let emoteFiles = new Set(emotePacks.flatMap(pack => pack.images));

function refreshEmotes() {
  emotePacks = scanEmotes(emotesRoot);
  emoteFiles = new Set(emotePacks.flatMap(pack => pack.images));
  return emotePacks;
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    // /emotes/ 指向仓库根目录的「表情库」，其余走 public
    const fromEmotes = pathname.startsWith(EMOTE_URL_PREFIX);
    const base = fromEmotes ? emotesRoot : root;
    const rel = fromEmotes ? pathname.slice(EMOTE_URL_PREFIX.length - 1) : pathname === '/' ? 'index.html' : pathname;
    const path = join(base, rel);
    if (!path.startsWith(base + sep)) return res.writeHead(404).end();
    const data = await readFile(path);
    res.writeHead(200, { 'Content-Type': mime[extname(path).toLowerCase()] || 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404).end();
  }
});
server.on('error', error => { console.error(error.message); process.exit(1); });
const wss = new WebSocketServer({ server, maxPayload: 768 * 1024 });
const live = () => game && game.phase !== 'over';
const send = (ws, body) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(body)); };
const broadcast = body => { for (const ws of wss.clients) if (ws.profile) send(ws, body); };
const seatOf = ws => seats.findIndex(seat => seat?.ws === ws);
const voiceAt = new Map(); // 每个座位上一句台词的时间，避免连续碰牌刷屏

/**
 * 语音包：让某个座位说一句台词，广播给所有人，字幕显示在说话者座位旁边。
 * 目前"语音包"只有字幕、没有音频；同一座位 8 秒内最多一句，开局那句不受限。
 */
function speak(seat, kind) {
  const member = seats[seat];
  const text = member ? voiceLine(member.profile.voicepack) : '';
  if (!text) return;
  const now = Date.now();
  if (kind !== 'start' && now - (voiceAt.get(seat) || 0) < 8000) return;
  voiceAt.set(seat, now);
  broadcast({ type: 'voice', seat, name: member.profile.name, text, kind });
  console.log(`[voice] ${member.profile.name}（${kind}）：${text}`);
}

function room() {
  const list = [...wss.clients].filter(ws => ws.profile && ws.readyState === WebSocket.OPEN);
  broadcast({
    type: 'room',
    seats: seats.map(seat => seat && { ...seat.profile, bot: !seat.ws }),
    guests: list.filter(ws => seatOf(ws) < 0).map(ws => ws.profile.name),
  });
}

function sync(ws) {
  const view = game?.view(seatOf(ws)) || null;
  if (view) view.rated = game.rated;
  send(ws, { type: 'state', seat: seatOf(ws), chips: ws.profile.chips, record: ws.account.record, game: view });
}

function clearInactiveSeats() {
  seats.forEach((seat, i) => {
    if (seat && !seat.ws) seats[i] = null;
  });
}

function afterAction() {
  clearTimeout(botTimer);
  clearTimeout(claimTimer);
  clearTimeout(turnTimer);
  for (const event of game.events.splice(0)) speak(event.seat, event.kind);
  if (game.phase === 'over') {
    if (!game.settled) {
      game.settled = true;
      if (game.rated) {
        const changes = game.result ? settleChips(seats.map(seat => seat.profile.chips), game.winner, game.result.stake) : [0, 0, 0, 0];
        if (game.result) game.result.changes = changes;
        seats.forEach((seat, i) => {
          seat.profile.chips += changes[i];
          const result = game.winner === null ? 'draw' : game.winner === i ? 'win' : 'loss';
          accounts.record(seat.account, result, changes[i]);
        });
        accounts.save();
      }
    }
    clearInactiveSeats();
  }
  for (const ws of wss.clients) if (ws.profile) sync(ws);
  if (game.phase === 'over') {
    room();
    return;
  }
  if (game.phase === 'claim') {
    claimTimer = setTimeout(() => {
      game.resolveClaim();
      afterAction();
    }, Math.max(0, game.claim.until - Date.now()));
  } else {
    turnTimer = setTimeout(() => {
      game.autoDiscard();
      afterAction();
    }, Math.max(0, game.turnUntil - Date.now()));
  }
  if (seats.some((seat, i) => seat && !seat.ws && game.choices(i).length)) botTimer = setTimeout(botAct, 700);
}

function botAct() {
  for (let i = 0; i < seats.length; i++) {
    const actions = game.choices(i);
    if (seats[i]?.ws || !actions.length) continue;
    if (actions.includes('win')) game.act(i, 'win');
    else if (actions.includes('kong')) game.act(i, 'kong', game.kongs(i)[0]);
    else if (actions.includes('pong')) game.act(i, 'pong');
    else {
      const hand = game.hands[i];
      const value = tile => tile === game.ghost ? 1000 : game.count(i, tile) * 3 + (tile < 27 ? hand.filter(other => Math.floor(other / 9) === Math.floor(tile / 9) && Math.abs(other - tile) === 1).length : 0);
      const discard = hand.reduce((worst, tile) => value(tile) < value(worst) ? tile : worst);
      game.act(i, 'discard', discard);
    }
    afterAction();
    return;
  }
}

function isCustomSkin(value) {
  if (typeof value !== 'string' || value.length > 210000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const png = Buffer.from(value.slice(22), 'base64');
  return png.length >= 33 && png.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452'
    && png.readUInt32BE(16) === 160 && png.readUInt32BE(20) === 200;
}

function validatedViews(views) {
  if (!characterViews.every(view => isCustomSkin(views?.[view]))) return null;
  return Object.fromEntries(characterViews.map(view => [view, views[view]]));
}

function clean(value, max) {
  return typeof value === 'string' ? value.replace(/[\p{Cc}]/gu, ' ').trim().slice(0, max) : '';
}

function start(ws, fillBots) {
  if (live() || seatOf(ws) < 0 || (!fillBots && (seats.includes(null) || seats.some(seat => seat.profile.chips < 1)))) return;
  if (game) dealer = (dealer + 1) % 4;
  seats.forEach((seat, i) => {
    if (!seat) seats[i] = { profile: { name: `电脑 ${i + 1}`, skin: ['lulu', 'meng', 'ling', 'lu-mei'][i], chips: START_CHIPS } };
  });
  game = new Game(dealer);
  game.rated = seats.every(seat => !!seat.ws && seat.profile.chips > 0);
  room();
  afterAction();
  // 开局：选了语音包的人各说一句
  seats.forEach((seat, i) => speak(i, 'start'));
}

function enter(ws, account, token) {
  if ([...wss.clients].some(other => other !== ws && other.account === account && other.readyState === WebSocket.OPEN)) {
    send(ws, { type: 'auth-error', text: '该账号已在另一页面登录。' });
    return;
  }
  const reserved = seats.find(seat => seat?.account === account && !seat.ws);
  if (!token) {
    for (const [old, owner] of sessions) if (owner === account) sessions.delete(old);
  }
  ws.account = account;
  ws.profile = account.profile;
  ws.token = token || randomUUID();
  sessions.set(ws.token, account);
  if (reserved) reserved.ws = ws;
  send(ws, { type: 'hello', token: ws.token, profile: ws.profile, history, emotes: emotePacks });
  room();
  if (reserved && live()) afterAction();
  else sync(ws);
}

wss.on('connection', (ws, request) => {
  ws.alive = true;
  const ip = remoteIP(request, trustCloudflare);
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (!ws.profile && msg.type === 'hello') {
      const account = sessions.get(msg.token);
      if (account) enter(ws, account, msg.token);
      else send(ws, { type: 'login-required' });
      return;
    }
    if (!ws.profile && msg.type === 'auth') {
      const now = Date.now();
      for (const [key, at] of authAt) if (now - at > 60000) authAt.delete(key);
      if (now - (authAt.get(ip) || 0) < 700) {
        send(ws, { type: 'auth-error', text: '操作太快，请稍后再试。' });
        return;
      }
      authAt.set(ip, now);
      const username = clean(msg.username, 25).toLowerCase();
      try {
        const account = msg.mode === 'register' ? accounts.register(username, msg.password, ip) : accounts.login(username, msg.password);
        if (!account) send(ws, { type: 'auth-error', text: '账号或密码错误。' });
        else enter(ws, account);
      } catch (error) {
        const expected = error.code === undefined;
        send(ws, { type: 'auth-error', text: expected ? error.message : '保存账号失败，请稍后重试。' });
        if (!expected) console.error(error.code);
      }
      return;
    }
    if (!ws.profile) return;
    const seat = seatOf(ws);
    switch (msg.type) {
      case 'profile':
        if (typeof msg.name === 'string') ws.profile.name = clean(msg.name, 20) || '牌友';
        if (typeof msg.skin === 'string' && Object.hasOwn(SKINS, msg.skin)) {
          ws.profile.skin = msg.skin;
          ws.profile.views = {};
        }
        if (msg.views) ws.profile.views = validatedViews(msg.views) || ws.profile.views;
        if (typeof msg.voicepack === 'string') {
          const pack = findVoicePack(msg.voicepack);
          if (pack) ws.profile.voicepack = pack.id;
        }
        accounts.save();
        send(ws, { type: 'profile', profile: ws.profile });
        room();
        break;
      case 'sit':
        if (seat < 0 && !live() && Number.isInteger(msg.seat) && seats[msg.seat] === null) {
          seats[msg.seat] = { ws, account: ws.account, profile: ws.profile };
          room();
          sync(ws);
        }
        break;
      case 'watch':
        if (seat >= 0 && !live()) {
          seats[seat] = null;
          room();
          sync(ws);
        }
        break;
      case 'start':
        start(ws, msg.bots === true);
        break;
      case 'action':
        if (live() && (game.autoDiscard() || game.act(seat, msg.action, msg.tile))) afterAction();
        break;
      case 'logout':
        sessions.delete(ws.token);
        send(ws, { type: 'logged-out' });
        ws.close();
        break;
      case 'chat': {
        const text = clean(msg.text, 200);
        if (!text || Date.now() - (ws.lastChat || 0) < 400) break;
        ws.lastChat = Date.now();
        const message = { name: ws.profile.name, text };
        history.push(message);
        if (history.length > 40) history.shift();
        broadcast({ type: 'chat', message });
        break;
      }
      case 'emotes':
        send(ws, { type: 'emotes', packs: refreshEmotes() });
        break;
      case 'emote': {
        // 只认表情库里存在的图片，别处传入的地址一律忽略
        if (seat < 0 || typeof msg.src !== 'string' || !emoteFiles.has(msg.src)) break;
        if (Date.now() - (ws.lastEmote || 0) < 400) break;
        ws.lastEmote = Date.now();
        broadcast({ type: 'emote', seat, name: ws.profile.name, src: msg.src });
        break;
      }
    }
  });
  ws.on('close', () => {
    if (!ws.profile) return;
    const seat = seatOf(ws);
    if (seat >= 0) {
      if (live() && seats.some(entry => entry?.ws && entry.ws !== ws)) {
        seats[seat].ws = null;
        afterAction();
      } else {
        if (live()) {
          game = null;
          clearTimeout(botTimer);
          clearTimeout(claimTimer);
          clearTimeout(turnTimer);
        }
        seats[seat] = null;
        clearInactiveSeats();
        for (const other of wss.clients) if (other.profile) sync(other);
      }
    }
    room();
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) ws.terminate();
    else { ws.alive = false; ws.ping(); }
  }
}, 15000);
server.listen(port, '0.0.0.0', () => console.log(`广东麻将 http://localhost:${port}`));
