import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canWin, Game, horseWind, settleChips, settleFoul } from './game.js';

const winning = [0,1,2,9,10,11,18,19,20,27,27,27,32,32];

test('136 张牌每种四张，暗手牌不发给同桌和观战者', () => {
  const game = new Game();
  const all = [...game.wall, ...game.hands.flat()];
  assert.equal(all.length, 136);
  for (let tile = 0; tile < 34; tile++) assert.equal(all.filter(value => value === tile).length, 4);
  assert.ok(game.ghost >= 0 && game.ghost < 34);
  assert.deepEqual(game.view(-1).hands, [14, 13, 13, 13]);
  assert.equal(game.view(0).hands[0].length, 14);
  assert.equal(game.view(0).hands[1], 13);
});

test('自摸支持鬼牌作将和补顺子，拒绝不成牌型', () => {
  assert.equal(canWin(winning, 0, 33), true);
  assert.equal(canWin(winning.map((tile, i) => i === 1 || i === 12 ? 33 : tile), 0, 33), true);
  assert.equal(canWin(winning.map((tile, i) => i === 1 ? 28 : tile), 0, 33), false);
  assert.equal(canWin([31, 33], 4, 33), true);
});

test('摸到后能暗杠或补杠，明杠和碰只能响应其他人的弃牌', () => {
  const game = new Game(0, undefined, 33);
  game.hands[0] = [2, 2, 2, 2, 6];
  game.drawn = 2;
  assert.ok(game.act(0, 'kong', 2));
  assert.equal(game.melds[0][0].kind, 'closed');
  assert.equal(game.view(1).melds[0][0].tile, undefined);
  game.hands[0] = [6];
  game.hands[1] = [6, 6];
  game.hands[2] = [9];
  game.hands[3] = [10];
  assert.ok(game.act(0, 'discard', 6));
  assert.deepEqual(game.choices(1), ['pong', 'pass']);
  assert.ok(game.act(1, 'pong'));
  assert.equal(game.turn, 1);
  assert.equal(game.drawn, undefined);
  assert.equal(game.melds[1][0].kind, 'pong');
  game.wall.push(6);
  game.draw(1);
  assert.ok(game.act(1, 'kong', 6));
  assert.equal(game.melds[1][0].kind, 'kong');
});

test('开奖按东南西北，含鬼翻八张、无鬼翻十张', () => {
  const groups = [
    [0,4,8,9,13,17,18,22,26,27,31],
    [1,5,10,14,19,23,28,32],
    [2,6,11,15,20,24,29,33],
    [3,7,12,16,21,25,30],
  ];
  groups.forEach((tiles, wind) => tiles.forEach(tile => assert.equal(horseWind(tile), wind)));
  for (const [ghost, count] of [[33, 10], [32, 8]]) {
    const game = new Game(2, undefined, ghost);
    game.hands[2] = winning.slice();
    game.drawn = 32;
    game.wall = [0,1,2,3,4,5,6,7,8,27,31];
    assert.ok(game.act(2, 'win'));
    assert.equal(game.result.count, count);
    assert.equal(game.result.horses.length, count);
    assert.equal(game.result.horses[0].hit, true);
    assert.equal(game.result.stake, 2 + game.result.horses.filter(horse => horse.hit).length);
  }
});

test('筹码按二底加实际中马结算，余额不足最多扣现有筹码', () => {
  assert.deepEqual(settleChips([50, 50, 50, 50], 1, 4), [-4, 12, -4, -4]);
  assert.deepEqual(settleChips([50, 1, 50, 0], 2, 4), [-4, -1, 5, 0]);
});

test('30 秒之前不代打，超时打出刚摸的牌', () => {
  const game = new Game(0, undefined, 33);
  const tile = game.drawn;
  const deadline = game.turnUntil;
  assert.equal(game.autoDiscard(deadline - 1), false);
  assert.equal(game.rivers[0].length, 0);
  assert.equal(game.autoDiscard(deadline), true);
  assert.equal(game.rivers[0][0], tile);
});

test('碰和明杠都拥有 15 秒响应时间，到点未确认则过牌', () => {
  const game = new Game(0, undefined, 33);
  game.hands[0] = [7, 30];
  game.hands[1] = [7, 7, 7, 8];
  game.hands[2] = [];
  game.hands[3] = [];
  assert.equal(game.act(0, 'discard', 7, 1000), true);
  assert.deepEqual(game.choices(1), ['pong', 'kong', 'pass']);
  assert.equal(game.claim.until, 16000);
  assert.equal(game.act(1, 'kong', undefined, 16000), true);
  assert.equal(game.melds[1].length, 0);
  assert.equal(game.turn, 1);
  assert.equal(game.phase, 'discard');
});

test('语音包事件：碰、杠、自摸各记录一次，取走后清空', () => {
  const game = new Game(0, undefined, 33);
  assert.deepEqual(game.events, [], '开局没有事件');

  // 暗杠
  game.hands[0] = [2, 2, 2, 2, 6];
  game.drawn = 2;
  assert.ok(game.act(0, 'kong', 2));
  assert.deepEqual(game.events.splice(0), [{ kind: 'kong', seat: 0 }]);
  assert.deepEqual(game.events, [], '取走后清空');

  // 碰
  game.hands[0] = [6];
  game.hands[1] = [6, 6];
  game.hands[2] = [9];
  game.hands[3] = [10];
  assert.ok(game.act(0, 'discard', 6));
  assert.ok(game.act(1, 'pong'));
  assert.deepEqual(game.events.splice(0), [{ kind: 'pong', seat: 1 }]);

  // 自摸
  const win = new Game(2, undefined, 33);
  win.hands[2] = winning.slice();
  win.drawn = 32;
  assert.ok(win.act(2, 'win'));
  assert.deepEqual(win.events, [{ kind: 'win', seat: 2 }]);
});

test('喊胡由系统判定：不成牌就是炸胡，本局直接结束', () => {
  const game = new Game(0, undefined, 33);
  game.hands[0] = [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 20]; // 没有对子，一定不成牌
  assert.ok(game.choices(0).includes('win'), '摸完牌总是可以喊胡');
  assert.equal(game.act(1, 'win'), false, '不是自己的回合不能喊');
  assert.equal(game.act(0, 'win'), true);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, null);
  assert.deepEqual(game.foul, { seat: 0 });
  assert.deepEqual(game.events, [{ kind: 'foul', seat: 0 }]);
  assert.deepEqual(game.choices(0), []);
});

test('成牌时仍是正常自摸，不会误判成炸胡', () => {
  const game = new Game(2, undefined, 33);
  game.hands[2] = winning.slice();
  game.drawn = 32;
  assert.ok(game.act(2, 'win'));
  assert.equal(game.winner, 2);
  assert.equal(game.foul, null);
  assert.ok(game.result.horses.length > 0);
});

test('炸胡赔付：每家底分，余额不足按人头均摊', () => {
  assert.deepEqual(settleFoul([50, 50, 50, 50], 2, 2), [2, 2, -6, 2]);
  assert.deepEqual(settleFoul([50, 50, 4, 50], 2, 2), [1, 1, -3, 1]);
  assert.deepEqual(settleFoul([50, 50, 0, 50], 2, 2), [0, 0, 0, 0]);
});

test('极速流：出牌和碰杠的响应时间都缩到 10 秒', () => {
  const slow = new Game(0, undefined, 33);
  assert.equal(slow.fast, false);
  assert.equal(slow.turnMs, 30000);
  assert.equal(slow.claimMs, 15000);

  const fast = new Game(0, undefined, 33, { turnMs: 10000, claimMs: 10000, fast: true });
  assert.equal(fast.fast, true);
  assert.equal(fast.view(0).fast, true);
  fast.draw(0, 5000);
  assert.equal(fast.turnUntil, 15000, '出牌 10 秒');

  fast.hands[0] = [7, 30];
  fast.hands[1] = [7, 7, 8];
  assert.equal(fast.act(0, 'discard', 7, 1000), true);
  assert.equal(fast.claim.until, 11000, '碰杠响应 10 秒');
});
