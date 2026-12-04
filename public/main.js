import { SKINS } from './characters.js';
import { suitArt } from './tile-art.js';
import { findVoicePack, selectableVoicePacks } from './voicepacks.js';

const $ = id => document.getElementById(id);
const positions = ['south', 'east', 'north', 'west'];
const winds = ['东', '南', '西', '北'];
const actions = { win: '自摸', pong: '碰', kong: '杠', pass: '过' };
const suits = ['万', '筒', '条'];
const marks = '一二三四五六七八九';
const honors = ['東', '南', '西', '北', '中', '發', '白'];
const VOICE_MS = 3200; // 一句字幕停留多久
const EMOTE_MS = 3600; // 一个表情停留多久
let profile = { name: '', skin: 'lulu', views: {}, voicepack: 'none' };
let emotePacks = []; // 服务器扫出来的表情库：[{ id, name, images: [url] }]
let emoteTab = 0;
let room = { seats: Array(4).fill(null), guests: [] };
let game = null;
let seat = -1;
let ws;
let connected = false;
let chips = 50;
let turnEnds = 0;
let claimEnds = 0;
let ghostWait = 0; // 自己伸手的截止时间
let ghostAlert = 0; // 自己被摸的截止时间
let ghostCaught = 0; // 自己被抓住的次数
let ghostLimit = 3;
let ghostKey = '';
let peekTimer = 0;
let record = { played: 0, wins: 0, draws: 0, recent: [] };

for (const [key, skin] of Object.entries(SKINS)) $('skin').add(new Option(skin.name, key));
const uploadedOption = new Option('自定义角色', 'uploaded');
uploadedOption.disabled = true;
uploadedOption.hidden = true;
$('skin').add(uploadedOption);
for (const pack of selectableVoicePacks()) $('voice').add(new Option(pack.name, pack.id));
$('name').value = profile.name;
$('skin').value = profile.skin;
$('theme').value = localStorage.getItem('mahjong-theme') || 'jade';
if (!$('theme').value) $('theme').value = 'jade';
document.documentElement.dataset.theme = $('theme').value;
$('theme').onchange = event => {
  document.documentElement.dataset.theme = event.target.value;
  localStorage.setItem('mahjong-theme', event.target.value);
};

function send(type, fields = {}) {
  if (!connected || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify({ type, ...fields }));
  return true;
}

// ---------- 角色语音包 ----------
// 每个座位常驻一个气泡节点，位置随"自己永远在南家"的视角旋转，
// 收到服务器广播的 voice 消息就填字并显示几秒。

const voiceNodes = Array.from({ length: 4 }, (_, index) => {
  const node = document.createElement('div');
  node.className = 'voice-bubble';
  node.dataset.seat = String(index);
  $('voices').append(node);
  return node;
});
const voiceTimers = Array(4).fill(0);

function showVoice(index, name, text) {
  const node = voiceNodes[index];
  if (!node) return;
  const who = document.createElement('b');
  who.textContent = name;
  node.replaceChildren(who, document.createTextNode(`：${text}`));
  node.classList.add('show');
  clearTimeout(voiceTimers[index]);
  voiceTimers[index] = setTimeout(() => node.classList.remove('show'), VOICE_MS);
}

/** 座位号 → 屏幕上的方位（自己在南家） */
function placeAtSeats(nodes) {
  const anchor = Math.max(0, seat);
  nodes.forEach((node, index) => {
    const position = positions[(index - anchor + 4) % 4];
    for (const name of positions) node.classList.toggle(name, name === position);
  });
}

// ---------- 表情 ----------
// 和语音一样每个座位一个常驻节点，收到 emote 广播就换成那张图并显示几秒。

const emoteNodes = Array.from({ length: 4 }, () => {
  const node = document.createElement('div');
  node.className = 'emote-pop';
  const image = document.createElement('img');
  image.alt = '';
  image.decoding = 'async';
  node.append(image);
  $('emotes').append(node);
  return node;
});
const emoteTimers = Array(4).fill(0);

function showEmote(index, src) {
  const node = emoteNodes[index];
  if (!node) return;
  node.firstElementChild.src = src;
  node.classList.remove('show');
  void node.offsetWidth; // 重新触发弹出动画
  node.classList.add('show');
  clearTimeout(emoteTimers[index]);
  emoteTimers[index] = setTimeout(() => node.classList.remove('show'), EMOTE_MS);
}

function renderEmotePanel() {
  const tabs = $('emote-tabs');
  const grid = $('emote-grid');
  tabs.replaceChildren();
  if (!emotePacks.length) {
    const empty = document.createElement('p');
    empty.textContent = '表情库是空的';
    grid.replaceChildren(empty);
    return;
  }
  if (emoteTab >= emotePacks.length) emoteTab = 0;
  emotePacks.forEach((pack, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(index === emoteTab));
    tab.textContent = pack.name;
    tab.onclick = () => {
      emoteTab = index;
      renderEmotePanel();
    };
    tabs.append(tab);
  });
  grid.replaceChildren(...emotePacks[emoteTab].images.map(src => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.title = '发送这个表情';
    const image = document.createElement('img');
    image.src = src;
    image.alt = '';
    image.loading = 'lazy';
    cell.append(image);
    cell.onclick = () => {
      if (send('emote', { src })) $('emote-panel').hidden = true;
    };
    return cell;
  }));
}


/** 预览：选了哪句，牌桌上就弹哪句 */
function updateVoicePreview() {
  const pack = findVoicePack($('voice').value);
  $('voice-preview').textContent = pack && pack.lines.length ? `预览：${pack.lines.join(' / ')}` : '';
  $('voice-try').disabled = !(pack && pack.lines.length);
}

// ---------- 鬼手 ----------
// 摸相邻两家靠你这一侧的三张牌；被摸的人限时点「抓住」；累计被抓 3 次赔 1 筹码。

function renderGhost() {
  const now = Date.now();
  const alertLeft = ghostAlert > now ? Math.ceil((ghostAlert - now) / 1000) : 0;
  const waitLeft = ghostWait > now ? Math.ceil((ghostWait - now) / 1000) : 0;
  const live = !!game && game.phase !== 'over';
  const key = [alertLeft, waitLeft, seat, ghostCaught, ghostLimit, live, connected ? 1 : 0].join('|');
  if (key === ghostKey) return;
  ghostKey = key;
  if (!alertLeft) ghostAlert = 0;
  if (!waitLeft) ghostWait = 0;

  const bar = $('ghost-bar');
  bar.replaceChildren();
  if (alertLeft) {
    const btn = button(`抓住！(${alertLeft})`, () => {
      send('ghost-catch');
      ghostAlert = 0;
      ghostKey = '';
      renderGhost();
    }, true);
    btn.classList.add('catch');
    bar.append(btn);
    bar.hidden = false;
    return;
  }
  if (waitLeft) {
    const hint = document.createElement('span');
    hint.className = 'ghost-hint';
    hint.textContent = `正在伸手… ${waitLeft}`;
    bar.append(hint);
    bar.hidden = false;
    return;
  }
  if (!live || seat < 0) {
    bar.hidden = true;
    return;
  }
  for (const target of [(seat + 1) % 4, (seat + 3) % 4]) {
    if (!room.seats[target]) continue;
    bar.append(button(`鬼手 · ${seatName(target)}家`, () => send('ghost', { target })));
  }
  const hint = document.createElement('span');
  hint.className = 'ghost-hint';
  hint.textContent = `被抓 ${ghostCaught}/${ghostLimit}`;
  bar.append(hint);
  bar.hidden = false;
}

/** 摸到的三张牌，显示几秒后自动收起 */
function showPeek(tiles) {
  const box = $('peek');
  const label = document.createElement('small');
  label.textContent = '摸到的三张牌';
  const row = document.createElement('div');
  if (Array.isArray(tiles)) row.append(...tiles.map(tile => tileNode(tile)));
  box.replaceChildren(label, row);
  box.hidden = false;
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    box.hidden = true;
  }, 8000);
}

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token: localStorage.getItem('mahjong-token') }));
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === 'login-required' || message.type === 'auth-error') {
      localStorage.removeItem('mahjong-token');
      $('auth-status').textContent = message.text || '每个 IP 可注册一个账号。';
    } else if (message.type === 'logged-out') {
      localStorage.removeItem('mahjong-token');
      $('password').value = '';
    } else if (message.type === 'hello') {
      connected = true;
      $('account-gate').hidden = true;
      $('room').hidden = false;
      $('password').value = '';
      $('auth-status').textContent = '';
      localStorage.setItem('mahjong-token', message.token);
      emotePacks = Array.isArray(message.emotes) ? message.emotes : [];
      updateProfile(message.profile);
      $('chat-log').replaceChildren();
      message.history.forEach(addChat);
      render();
    } else if (message.type === 'profile') updateProfile(message.profile);
    else if (message.type === 'room') {
      room = message;
      render();
    } else if (message.type === 'state') {
      game = message.game;
      ghostCaught = message.ghostCaught || 0;
      ghostLimit = message.ghostLimit || 3;
      const receivedAt = performance.now();
      turnEnds = game?.turnMs == null ? 0 : receivedAt + game.turnMs;
      claimEnds = game?.claim ? receivedAt + (game.claim.ms ?? Math.max(0, game.claim.until - Date.now())) : 0;
      seat = message.seat;
      chips = message.chips;
      record = message.record;
      render();
    } else if (message.type === 'chat') addChat(message.message);
    else if (message.type === 'voice') showVoice(message.seat, message.name, message.text);
    else if (message.type === 'emote') showEmote(message.seat, message.src);
    else if (message.type === 'emotes') {
      emotePacks = Array.isArray(message.packs) ? message.packs : [];
      renderEmotePanel();
    } else if (message.type === 'ghost-wait') {
      ghostWait = message.until;
      renderGhost();
    } else if (message.type === 'ghost-alert') {
      ghostAlert = message.until;
      renderGhost();
    } else if (message.type === 'ghost-peek') {
      ghostWait = 0;
      showPeek(message.tiles);
      renderGhost();
    } else if (message.type === 'ghost-caught') {
      ghostWait = 0;
      renderGhost();
    } else if (message.type === 'ghost-caught-ok') {
      ghostAlert = 0;
      renderGhost();
    }
  };
  ws.onclose = () => {
    connected = false;
    $('account-gate').hidden = false;
    $('room').hidden = true;
    $('auth-status').textContent = '正在连接…';
    render();
    setTimeout(connect, 1200);
  };
}

function updateProfile(next) {
  profile = { name: next.name, skin: next.skin, views: next.views || {}, voicepack: next.voicepack || 'none' };
  chips = next.chips;
  $('name').value = profile.name;
  uploadedOption.hidden = !profile.views.front;
  $('skin').value = uploadedOption.hidden ? profile.skin : 'uploaded';
  $('voice').value = findVoicePack(profile.voicepack) ? profile.voicepack : 'none';
  updateVoicePreview();
}

function addChat({ name, text }) {
  const row = document.createElement('li');
  const by = document.createElement('bdi');
  by.textContent = name;
  row.append(by, document.createTextNode(text));
  const log = $('chat-log');
  log.append(row);
  if (log.children.length > 40) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
}

function button(label, click, primary = false) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.onclick = click;
  if (primary) node.className = 'primary';
  return node;
}

function tileNode(tile, discard) {
  const node = typeof discard === 'function' ? button('', discard) : document.createElement('span');
  node.className = 'tile';
  if (tile === undefined) {
    node.textContent = '暗';
    return node;
  }
  if (tile === game?.ghost) node.classList.add('ghost-tile');
  const label = tile < 27 ? marks[tile % 9] + suits[Math.floor(tile / 9)] : honors[tile - 27];
  node.setAttribute('aria-label', label);
  const face = document.createElement('span');
  face.className = 'tile-face';
  face.setAttribute('aria-hidden', 'true');
  if (tile < 9) {
    const number = document.createElement('span');
    number.textContent = marks[tile];
    const wan = document.createElement('span');
    wan.textContent = '萬';
    face.classList.add('tile-wan');
    face.append(number, wan);
  } else if (tile < 27) {
    const pattern = document.createElement('img');
    pattern.alt = '';
    pattern.src = suitArt(tile);
    face.append(pattern);
  } else if (tile === 33) {
    face.classList.add('tile-white-dragon');
  } else {
    face.textContent = honors[tile - 27];
    if (tile === 31) node.classList.add('red');
    if (tile === 32) node.classList.add('green');
  }
  node.append(face);
  return node;
}

function characterImage(member, angle) {
  const side = SKINS[member.skin]?.image || SKINS.lulu.image;
  const src = angle === 'side' ? side : side.replace('characters/', `characters/${angle}/`);
  const image = document.createElement('img');
  image.className = angle === 'front' && !member.views?.front ? 'front-art' : '';
  image.src = member.views?.[angle] || src;
  image.alt = '';
  return image;
}

function renderSeat(position, index, live) {
  const section = $(`seat-${position}`);
  const member = room.seats[index];
  const own = index === seat;
  section.replaceChildren();
  section.classList.toggle('active', live && game.turn === index);
  const details = document.createElement('div');
  details.className = 'seat-details';
  const title = document.createElement('h2');
  title.className = 'seat-title';
  title.textContent = seatName(index) + '家' + (member ? ` · ${member.name}` : '');
  details.append(title);
  if (member) {
    const angle = position === 'south' ? 'rear' : position === 'north' ? 'front' : 'side';
    const bather = document.createElement('div');
    bather.className = 'bather';
    bather.append(characterImage(member, angle));
    section.append(bather);
    const label = document.createElement('small');
    const delta = game?.result?.changes?.[index] ?? game?.foul?.changes?.[index];
    const amount = delta === undefined || delta === 0 ? String(member.chips) : `${member.chips}（${delta > 0 ? '+' : ''}${delta}）`;
    const pack = findVoicePack(member.voicepack);
    label.textContent = [own && '我', member.bot && '电脑', game?.dealer === index && '庄', `筹码 ${amount}`, pack?.short]
      .filter(Boolean).join(' · ');
    if (label.textContent) details.append(label);
  } else if (connected && !live && seat < 0) {
    details.append(button('入座', () => send('sit', { seat: index })));
  }

  if (game && !own) {
    const hand = game.hands[index];
    const rack = document.createElement('div');
    rack.className = 'back-row';
    if (Array.isArray(hand)) rack.append(...hand.map(tile => tileNode(tile)));
    else for (let i = 0; i < hand; i++) {
      const back = document.createElement('span');
      back.className = 'back-tile';
      rack.append(back);
    }
    details.append(rack);
  }

  if (game?.melds[index].length) {
    const melds = document.createElement('div');
    melds.className = 'meld-row';
    for (const meld of game.melds[index]) {
      const label = meld.kind === 'closed' ? '暗杠' : meld.kind === 'kong' ? '杠' : '碰';
      const node = tileNode(meld.tile);
      node.title = label;
      melds.append(node);
    }
    details.append(melds);
  }
  section.append(details);
  const river = $(`river-${position}`);
  const discards = game?.rivers[index] || [];
  const newDiscard = discards.length > river.childElementCount;
  river.replaceChildren(...discards.map((tile, i, tiles) => {
    const node = tileNode(tile);
    if (game.claim?.tile === tile && game.turn === index && i === tiles.length - 1) node.classList.add('last');
    return node;
  }));
  if (newDiscard) river.scrollTop = river.scrollHeight;
}

function seatName(index) {
  return winds[(index - (game?.dealer ?? 0) + 4) % 4];
}

function renderHorses() {
  const area = $('horses');
  area.replaceChildren();
  area.hidden = !game?.result;
  if (!game?.result) return;
  const { count, horses, stake } = game.result;
  const hits = horses.filter(horse => horse.hit).length;
  const title = document.createElement('p');
  title.textContent = `翻马 ${horses.length}/${count} · 中 ${hits} 马 · 每家应付 ${stake} 筹码`;
  const cards = document.createElement('div');
  for (const horse of horses) {
    const node = tileNode(horse.tile);
    if (horse.hit) node.classList.add('hit-horse');
    cards.append(node);
  }
  area.append(title, cards);
}

function renderRecord() {
  const losses = record.played - record.wins - record.draws;
  $('record-summary').textContent = `${record.played} 局 · ${record.wins} 胜 · ${losses} 负 · ${record.draws} 流局`;
  const list = $('record');
  list.replaceChildren(...record.recent.map(entry => {
    const li = document.createElement('li');
    const label = { win: '自摸', loss: '负', draw: '流局' }[entry.result];
    li.textContent = `${label} ${entry.delta > 0 ? '+' : ''}${entry.delta} · ${new Date(entry.at).toLocaleString('zh-CN')}`;
    return li;
  }));
}

function renderClock() {
  const now = performance.now();
  $('turn-clock').textContent = connected && turnEnds ? `出牌 ${Math.max(0, Math.ceil((turnEnds - now) / 1000))} 秒` : '';
  if (!$('claim-preview').hidden) $('claim-clock').textContent = `${Math.max(0, Math.ceil((claimEnds - now) / 1000))} 秒`;
  renderGhost();
}
setInterval(renderClock, 200);

function renderClaim() {
  const canPong = connected && game?.phase === 'claim' && game.actions.includes('pong');
  $('claim-preview').hidden = !canPong;
  if (!canPong) return;
  $('claim-label').textContent = game.actions.includes('kong') ? '可碰 / 可杠' : '可碰';
  $('claim-tile').replaceChildren(tileNode(game.claim.tile));
}

function render() {
  renderClaim();
  renderClock();
  placeAtSeats(voiceNodes);
  placeAtSeats(emoteNodes);
  renderGhost();
  const canEmote = connected && seat >= 0;
  $('emote-btn').disabled = !canEmote;
  if (!canEmote) $('emote-panel').hidden = true;
  const live = !!game && game.phase !== 'over';
  $('fast').disabled = live || !connected;
  const anchor = Math.max(0, seat);
  positions.forEach((position, offset) => renderSeat(position, (anchor + offset) % 4, live));
  $('wall').textContent = game ? `余 ${game.remaining} 张` : '未开局';
  $('wind').textContent = game ? '东家坐庄' : '四人牌桌';
  $('ghost').replaceChildren(...(game ? [document.createTextNode('鬼牌 '), tileNode(game.ghost)] : []));
  $('my-chips').textContent = `我的筹码 ${chips}`;
  renderHorses();
  renderRecord();
  $('spectators').textContent = room.guests.length ? `观战 · ${room.guests.join('、')}` : '';
  const controls = $('actions');
  controls.replaceChildren();
  const hand = $('hand');
  hand.replaceChildren();
  const myHand = game?.hands[seat];
  if (Array.isArray(myHand)) {
    const shown = myHand.slice();
    if (game.phase === 'discard' && game.drawn !== undefined) shown.push(shown.splice(shown.indexOf(game.drawn), 1)[0]);
    hand.replaceChildren(...shown.map((tile, i) => {
      const node = tileNode(tile, game.actions.includes('discard') && connected ? () => send('action', { action: 'discard', tile }) : null);
      if (game.phase === 'discard' && game.drawn !== undefined && i === shown.length - 1) node.classList.add('drawn');
      return node;
    }));
  }

  let status = connected ? '' : '正在连接…';
  if (connected && !live) {
    if (game) {
      status = game.foul
        ? `${seatName(game.foul.seat)}家炸胡`
        : game.winner === null ? '牌墙摸完，流局' : `${seatName(game.winner)}家自摸`;
    } else status = seat < 0 ? '选择空位入座，也可以观战' : '等待四人入座';
    if (seat >= 0) {
      const full = room.seats.every(Boolean);
      if (full && room.seats.every(member => member.chips > 0)) controls.append(button('正式开局', () => send('start', { fast: $('fast').checked }), true));
      else if (!full) controls.append(button('补电脑练习', () => send('start', { bots: true, fast: $('fast').checked }), true));
      else status += ' · 有玩家筹码不足';
      controls.append(button('离席观战', () => send('watch')));
    }
  } else if (connected) {
    if (game.phase === 'claim') status = game.actions.length ? '是否碰或杠？' : '等待其他玩家处理弃牌';
    else status = game.turn === seat ? '轮到你，请选一张牌打出' : `轮到${seatName(game.turn)}家`;
    if (!game.rated) status += ' · 练习局';
    if (game.fast) status += ' · 极速流';
    for (const action of game.actions) {
      if (action === 'discard') continue;
      if (action === 'kong' && game.phase === 'discard') {
        for (const tile of game.kongs) {
          const label = game.melds[seat].some(meld => meld.kind === 'pong' && meld.tile === tile) ? '补杠' : '暗杠';
          controls.append(button(label + ' ' + tileNode(tile).getAttribute('aria-label'), () => send('action', { action, tile })));
        }
      } else {
        const node = button(actions[action], () => send('action', { action }), action === 'win');
        // 胡不胡由系统判定：喊错了就是炸胡，赔每家底分
        if (action === 'win') node.title = '成牌算自摸；不成牌就是炸胡，赔其他三家各 2 筹码';
        controls.append(node);
      }
    }
  }
  $('status').textContent = status;
}

$('auth-form').onsubmit = event => {
  event.preventDefault();
  if (ws?.readyState !== WebSocket.OPEN) return;
  const mode = event.submitter?.value || 'login';
  ws.send(JSON.stringify({ type: 'auth', mode, username: $('username').value.trim(), password: $('password').value }));
  $('auth-status').textContent = '正在验证…';
};
$('logout').onclick = () => send('logout');

$('name-form').onsubmit = event => { event.preventDefault(); send('profile', { name: $('name').value }); };
$('skin').onchange = event => {
  if (send('profile', { skin: event.target.value })) $('profile-status').textContent = '';
};
$('voice').onchange = event => {
  if (send('profile', { voicepack: event.target.value })) $('profile-status').textContent = '';
  updateVoicePreview();
};
// 试听：只在自己屏幕上弹一句，不广播；正式效果仍然是开局/碰/杠/自摸时自动播
$('voice-try').onclick = () => {
  const pack = findVoicePack($('voice').value);
  if (!pack || !pack.lines.length) return;
  const line = pack.lines[Math.floor(Math.random() * pack.lines.length)];
  showVoice(seat >= 0 ? seat : 0, profile.name || '我', line);
};
async function readSkin(file) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('三张图都需要是 10 MB 以内的 PNG、JPEG 或 WebP。');
  }
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 200;
  const scale = Math.min(canvas.width / bmp.width, canvas.height / bmp.height);
  const width = bmp.width * scale;
  const height = bmp.height * scale;
  canvas.getContext('2d').drawImage(bmp, (canvas.width - width) / 2, canvas.height - height, width, height);
  bmp.close();
  return canvas.toDataURL('image/png');
}

$('custom-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const apply = form.querySelector('button');
  const status = $('profile-status');
  apply.disabled = true;
  try {
    const angles = ['front', 'side', 'rear'];
    const values = await Promise.all(angles.map(angle => readSkin($(`custom-${angle}`).files[0])));
    const views = Object.fromEntries(angles.map((angle, i) => [angle, values[i]]));
    status.textContent = send('profile', { views }) ? '已提交自定义角色' : '未连接，请稍后再试';
    if (connected) form.reset();
  } catch (error) {
    status.textContent = error.message.startsWith('三张图') ? error.message : '有图片无法读取，请重新选择。';
  } finally {
    apply.disabled = false;
  }
};
$('emote-btn').onclick = () => {
  const panel = $('emote-panel');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) {
    renderEmotePanel();
    send('emotes'); // 顺便刷新表情库：新加的角色或图片不用重启服务
  }
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') $('emote-panel').hidden = true;
});
$('chat-form').onsubmit = event => {
  event.preventDefault();
  const field = $('chat');
  if (field.value.trim() && send('chat', { text: field.value.trim() })) field.value = '';
};
render();
connect();
