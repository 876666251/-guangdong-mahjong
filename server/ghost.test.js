import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GHOST_CATCH_LIMIT, ghostCatchResult, ghostTiles, neighborsOf } from './ghost.js';

test('鬼手：上下两家就是左右相邻的两家', () => {
  assert.deepEqual(neighborsOf(0), [1, 3]);
  assert.deepEqual(neighborsOf(3), [0, 2]);
});

test('鬼手：取目标手牌靠你这一侧的三张', () => {
  const hand = [5, 1, 9, 3, 7, 2, 8, 4, 6, 0, 12, 11, 10];
  assert.deepEqual(ghostTiles(hand, 1, 0), [0, 1, 2], '下家取头三张');
  assert.deepEqual(ghostTiles(hand, 3, 0), [10, 11, 12], '上家取尾三张');
  assert.deepEqual(ghostTiles([5, 33, 1, 2], 1, 0, 33), [33, 1, 2], '鬼牌仍然排在最前');
});

test('鬼手：累计被抓 3 次赔 1 筹码并清零', () => {
  assert.deepEqual(ghostCatchResult(1), { count: 1, paid: false });
  assert.deepEqual(ghostCatchResult(2), { count: 2, paid: false });
  assert.deepEqual(ghostCatchResult(GHOST_CATCH_LIMIT), { count: 0, paid: true });
});
