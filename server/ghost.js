// 鬼手技能的纯规则部分，方便单独测试。
// 摸相邻两家靠你这一侧的三张牌；被摸的人限时打断；累计被抓 3 次赔 1 筹码。

export const GHOST_WINDOW_MS = 5000; // 被摸的人有多久可以点「抓住」
export const GHOST_COOLDOWN_MS = 5000; // 同一个人两次伸手的间隔
export const GHOST_CATCH_LIMIT = 3; // 被抓几次开始赔筹码

/** 相邻两家：下家、上家 */
export function neighborsOf(seat) {
  return [(seat + 1) % 4, (seat + 3) % 4];
}

/**
 * 目标手牌里靠使用者这一侧的三张（先按客户端同样的顺序排好）。
 * 下家取头三张，上家取尾三张，正好是各自手牌挨着你的那一头。
 */
export function ghostTiles(hand, target, viewer, ghost = -1) {
  const sorted = hand.slice().sort((a, b) => Number(b === ghost) - Number(a === ghost) || a - b);
  return (viewer + 1) % 4 === target ? sorted.slice(0, 3) : sorted.slice(-3);
}

/**
 * 抓住一次之后的计数：到 3 次就清零并赔 1 筹码。
 * @param {number} count 已经累计的次数（含这一次）
 */
export function ghostCatchResult(count, limit = GHOST_CATCH_LIMIT) {
  const paid = count >= limit;
  return { count: paid ? 0 : count, paid };
}
