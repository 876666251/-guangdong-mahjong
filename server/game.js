import { randomInt } from 'node:crypto';

export const CLAIM_MS = 15000;
export const TURN_MS = 30000;
// 极速流：出牌和碰杠都只有 10 秒
export const FAST_TURN_MS = 10000;
export const FAST_CLAIM_MS = 10000;

export const BASE_CHIPS = 2;
export const START_CHIPS = 50;

export function canWin(hand, meldCount = 0, ghost = -1) {
  if (hand.length !== 14 - meldCount * 3) return false;
  const counts = new Array(34).fill(0);
  let wild = 0;
  for (const tile of hand) {
    if (tile === ghost) wild++;
    else counts[tile]++;
  }

  const known = new Map();
  function groups(left) {
    const tile = counts.findIndex(count => count > 0);
    if (tile < 0) return left % 3 === 0;
    const key = counts.join('') + ':' + left;
    if (known.has(key)) return known.get(key);
    const valid = triplet(tile, left) || (tile < 27 && suitedRuns(tile, left));
    known.set(key, valid);
    return valid;
  }

  function triplet(tile, left) {
    for (let used = Math.max(1, 3 - left); used <= Math.min(3, counts[tile]); used++) {
      counts[tile] -= used;
      const valid = groups(left - (3 - used));
      counts[tile] += used;
      if (valid) return true;
    }
    return false;
  }

  function suitedRuns(tile, left) {
    const first = tile - tile % 9;
    for (let start = Math.max(first, tile - 2); start <= Math.min(tile, first + 6); start++) {
      counts[tile]--;
      const rest = [start, start + 1, start + 2].filter(value => value !== tile);
      const valid = sequence(rest, 0, left);
      counts[tile]++;
      if (valid) return true;
    }
    return false;
  }

  function sequence(tiles, index, left) {
    if (index === tiles.length) return groups(left);
    const tile = tiles[index];
    if (counts[tile] > 0) {
      counts[tile]--;
      const valid = sequence(tiles, index + 1, left);
      counts[tile]++;
      if (valid) return true;
    }
    return left > 0 && sequence(tiles, index + 1, left - 1);
  }

  if (wild >= 2 && groups(wild - 2)) return true;
  for (let tile = 0; tile < counts.length; tile++) {
    for (let used = Math.max(1, 2 - wild); used <= Math.min(2, counts[tile]); used++) {
      counts[tile] -= used;
      const valid = groups(wild - (2 - used));
      counts[tile] += used;
      if (valid) return true;
    }
  }
  return false;
}

export function horseWind(tile) {
  if (tile < 27) return (tile % 9) % 4;
  return tile < 31 ? tile - 27 : tile - 31;
}

export function settleChips(balances, winner, stake) {
  const changes = balances.map((chips, seat) => seat === winner ? 0 : 0 - Math.min(chips, stake));
  changes[winner] = 0 - changes.reduce((a, b) => a + b, 0);
  return changes;
}

/**
 * 炸胡：喊胡的人赔其他每家底分，赔完本局结束。
 * 余额不够时按人头均摊，保证不会扣成负数。
 */
export function settleFoul(balances, seat, stake = BASE_CHIPS) {
  const others = balances.length - 1;
  const each = Math.min(stake, Math.floor(balances[seat] / others));
  return balances.map((_, i) => (i === seat ? 0 - each * others : each));
}

function shuffledWall() {
  const wall = Array.from({ length: 136 }, (_, i) => i % 34);
  for (let i = wall.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}

export class Game {
  constructor(dealer = 0, wall = shuffledWall(), ghost = randomInt(34), rules = {}) {
    this.dealer = dealer;
    this.ghost = ghost;
    this.result = null;
    this.foul = null; // 炸胡的人 { seat, changes }
    this.turnMs = rules.turnMs ?? TURN_MS;
    this.claimMs = rules.claimMs ?? CLAIM_MS;
    this.fast = !!rules.fast; // 极速流
    // 供外层做提示（语音包字幕等）的事件队列，由调用方取走后清空
    this.events = [];
    this.hands = Array.from({ length: 4 }, () => wall.splice(-13));
    this.wall = wall;
    this.melds = Array.from({ length: 4 }, () => []);
    this.rivers = Array.from({ length: 4 }, () => []);
    this.claim = null;
    this.winner = null;
    this.draw(dealer);
  }

  draw(seat, now = Date.now()) {
    this.turn = seat;
    this.drawn = this.wall.pop();
    this.phase = this.drawn === undefined ? 'over' : 'discard';
    this.turnUntil = this.phase === 'discard' ? now + this.turnMs : null;
    if (this.drawn !== undefined) this.hands[seat].push(this.drawn);
  }

  count(seat, tile) {
    return this.hands[seat].filter(value => value === tile).length;
  }

  kongs(seat) {
    if (!this.wall.length || this.drawn === undefined) return [];
    return [...new Set(this.hands[seat])].filter(tile => tile !== this.ghost && (this.count(seat, tile) === 4 ||
      this.melds[seat].some(set => set.kind === 'pong' && set.tile === tile)));
  }

  choices(seat) {
    if (seat < 0 || this.phase === 'over') return [];
    if (this.phase === 'claim') {
      if (!this.claim.options.has(seat) || this.claim.replies.has(seat)) return [];
      return [...this.claim.options.get(seat), 'pass'];
    }
    if (this.phase !== 'discard' || seat !== this.turn) return [];
    const actions = ['discard'];
    // 胡牌由玩家自己喊、服务器判定：不是胡牌就是炸胡，所以摸完牌总是给出「胡」这个选项
    if (this.drawn !== undefined) actions.push('win');
    if (this.kongs(seat).length) actions.push('kong');
    return actions;
  }

  remove(seat, tile, count) {
    for (let i = 0; i < count; i++) this.hands[seat].splice(this.hands[seat].indexOf(tile), 1);
  }

  act(seat, kind, tile, now = Date.now()) {
    if (kind === 'win') return this.declareWin(seat);
    if (!this.choices(seat).includes(kind)) return false;
    if (this.phase === 'claim') {
      if (now >= this.claim.until) {
        this.resolveClaim(now);
        return true;
      }
      this.claim.replies.set(seat, kind);
      if (this.claim.replies.size === this.claim.options.size) this.resolveClaim(now);
      return true;
    }
    if (kind === 'kong') {
      if (!this.kongs(seat).includes(tile)) return false;
      const set = this.melds[seat].find(value => value.kind === 'pong' && value.tile === tile);
      this.remove(seat, tile, set ? 1 : 4);
      if (set) set.kind = 'kong';
      else this.melds[seat].push({ kind: 'closed', tile });
      this.events.push({ kind: 'kong', seat });
      this.draw(seat, now);
    } else {
      if (!this.count(seat, tile)) return false;
      this.remove(seat, tile, 1);
      this.rivers[seat].push(tile);
      this.drawn = undefined;
      const options = new Map();
      for (let offset = 1; offset <= 3; offset++) {
        const other = (seat + offset) % 4;
        const count = this.count(other, tile);
        if (tile !== this.ghost && count >= 2) options.set(other, count === 3 && this.wall.length ? ['pong', 'kong'] : ['pong']);
      }
      if (options.size) {
        this.phase = 'claim';
        this.claim = { seat, tile, options, replies: new Map(), until: now + this.claimMs };
      } else {
        this.draw((seat + 1) % 4, now);
      }
    }
    return true;
  }

  /**
   * 玩家喊胡。服务器自己判定：成牌就是自摸，不成牌就是炸胡（本局结束，喊的人赔底分）。
   * 只有刚摸完牌、轮到自己出牌时才能喊。
   */
  declareWin(seat) {
    if (this.phase !== 'discard' || seat !== this.turn || this.drawn === undefined) return false;
    if (!canWin(this.hands[seat], this.melds[seat].length, this.ghost)) {
      this.foul = { seat };
      this.phase = 'over';
      this.turnUntil = null;
      this.events.push({ kind: 'foul', seat });
      return true;
    }
    this.winner = seat;
    const count = this.hands[seat].includes(this.ghost) ? 8 : 10;
    const wind = (seat - this.dealer + 4) % 4;
    const horses = this.wall.splice(-Math.min(this.wall.length, count), Math.min(this.wall.length, count))
      .reverse().map(tile => ({ tile, hit: horseWind(tile) === wind }));
    this.result = { count, horses, stake: BASE_CHIPS + horses.filter(horse => horse.hit).length };
    this.phase = 'over';
    this.turnUntil = null;
    this.events.push({ kind: 'win', seat });
    return true;
  }

  resolveClaim(now = Date.now()) {
    const { seat, tile, options, replies } = this.claim;
    this.claim = null;
    for (const other of options.keys()) {
      const kind = replies.get(other);
      if (kind !== 'pong' && kind !== 'kong') continue;
      this.rivers[seat].pop();
      this.remove(other, tile, kind === 'pong' ? 2 : 3);
      this.melds[other].push({ kind, tile });
      this.events.push({ kind, seat: other });
      if (kind === 'kong') this.draw(other, now);
      else {
        this.turn = other;
        this.phase = 'discard';
        this.turnUntil = now + this.turnMs;
        this.drawn = undefined;
      }
      return;
    }
    this.draw((seat + 1) % 4, now);
  }

  autoDiscard(now = Date.now()) {
    if (this.phase !== 'discard' || now < this.turnUntil) return false;
    return this.act(this.turn, 'discard', this.drawn ?? this.hands[this.turn].at(-1), now);
  }

  view(seat) {
    return {
      phase: this.phase, turn: this.turn, dealer: this.dealer, winner: this.winner, remaining: this.wall.length,
      ghost: this.ghost, result: this.result, foul: this.foul, fast: this.fast,
      hands: this.hands.map((hand, i) => i === seat || this.phase === 'over'
        ? hand.slice().sort((a, b) => Number(b === this.ghost) - Number(a === this.ghost) || a - b)
        : hand.length),
      melds: this.melds.map((sets, i) => sets.map(set => set.kind === 'closed' && i !== seat && this.phase !== 'over' ? { kind: 'closed' } : set)),
      rivers: this.rivers,
      drawn: seat === this.turn ? this.drawn : undefined,
      actions: this.choices(seat),
      kongs: this.phase === 'discard' && seat === this.turn ? this.kongs(seat) : [],
      turnMs: this.phase === 'discard' ? Math.max(0, this.turnUntil - Date.now()) : null,
      claim: this.claim ? { tile: this.claim.tile, until: this.claim.until, ms: Math.max(0, this.claim.until - Date.now()) } : null,
    };
  }
}
