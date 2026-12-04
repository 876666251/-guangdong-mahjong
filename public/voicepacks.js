// 角色语音包目录。服务器和浏览器共用同一份，和 characters.js 里的皮肤表一样。
// 所谓"语音包"目前就是一句字幕：轮到玩家做出大动作时，台词会在他座位旁边弹出来。
// 以后真加了音频，在这里给每个包补一个音频地址即可，其它逻辑不用动。
// 台词要短：气泡是座位旁边的一行字，太长会挡住牌桌。

export const VOICE_PACKS = [
  { id: 'none', name: '不使用', short: '', lines: [] },
  { id: 'hu', name: '胡某语音包', short: '胡某', lines: ['大的要来了'] },
  // 炸胡专用：不进下拉框，谁炸胡都用这个包播报
  { id: 'hajihao', name: '哈基浩语音包', short: '哈基浩', selectable: false, lines: [], foul: '炸胡' },
];

export const DEFAULT_VOICE_PACK = 'none';

const BY_ID = new Map(VOICE_PACKS.map(pack => [pack.id, pack]));

/** 按 id 找语音包；不是合法 id 返回 null */
export function findVoicePack(id) {
  return typeof id === 'string' ? BY_ID.get(id) || null : null;
}

/** 能不能在「角色语音包」下拉框里选 */
export function selectableVoicePacks() {
  return VOICE_PACKS.filter(pack => pack.selectable !== false);
}

/** 随机取一句台词；没选语音包返回空串 */
export function voiceLine(id) {
  const pack = findVoicePack(id);
  if (!pack || !pack.lines.length) return '';
  return pack.lines[Math.floor(Math.random() * pack.lines.length)];
}

/** 炸胡时喊的那句（目前固定用哈基浩语音包） */
export function foulLine() {
  const pack = VOICE_PACKS.find(entry => entry.foul);
  return pack ? pack.foul : '';
}
