const ink = { blue: '#174b76', red: '#9d242b', green: '#08724d' };
const dots = [
  [[50, 65]],
  [[50, 38], [50, 92]],
  [[28, 31], [50, 65], [72, 99]],
  [[27, 37], [73, 37], [27, 94], [73, 94]],
  [[27, 32], [73, 32], [50, 65], [27, 98], [73, 98]],
  [[29, 26], [71, 26], [29, 65], [71, 65], [29, 104], [71, 104]],
  [[27, 19], [50, 32], [73, 45], [28, 74], [72, 74], [28, 106], [72, 106]],
  [[29, 19], [71, 19], [29, 49], [71, 49], [29, 80], [71, 80], [29, 110], [71, 110]],
  [[23, 24], [50, 24], [77, 24], [23, 65], [50, 65], [77, 65], [23, 106], [50, 106], [77, 106]],
];
const dotColors = [
  ['blue'], ['blue', 'green'], ['blue', 'red', 'green'], ['blue', 'blue', 'green', 'green'],
  ['blue', 'blue', 'red', 'green', 'green'], ['green', 'green', 'red', 'red', 'red', 'red'],
  ['green', 'green', 'green', 'red', 'red', 'red', 'red'], Array(8).fill('blue'),
  ['blue', 'blue', 'blue', 'red', 'red', 'red', 'green', 'green', 'green'],
];
const stalks = [
  [], [[50, 36], [50, 93]], [[50, 30], [28, 86], [72, 86]],
  [[27, 36], [73, 36], [27, 93], [73, 93]],
  [[27, 28], [73, 28], [50, 65], [27, 103], [73, 103]],
  dots[5], [[50, 16], [27, 49], [73, 49], [27, 81], [73, 81], [27, 112], [73, 112]],
  null, dots[8],
];
const art = new Map();

function circle(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawDot(ctx, x, y, radius, color, ornate) {
  circle(ctx, x, y, radius, color);
  circle(ctx, x, y, radius * .73, '#fff3d8');
  circle(ctx, x, y, radius * .57, ornate ? ink.green : color);
  circle(ctx, x, y, radius * .23, ornate ? ink.red : '#fff3d8');
  if (ornate) {
    for (let i = 0; i < 8; i++) {
      const t = i * Math.PI / 4;
      const offset = radius * .42;
      circle(ctx, x + Math.cos(t) * offset, y + Math.sin(t) * offset, 2, '#fff3d8');
    }
  }
}

function drawStalk(ctx, x, y, length, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, length / 34);
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(0, -16); ctx.lineTo(0, 16);
  ctx.moveTo(-5, -13); ctx.quadraticCurveTo(0, -9, 5, -13);
  ctx.moveTo(-6, 0); ctx.quadraticCurveTo(0, 4, 6, 0);
  ctx.moveTo(-5, 12); ctx.quadraticCurveTo(0, 16, 5, 12);
  ctx.stroke();
  ctx.strokeStyle = '#fff3d8b3';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-1.6, -10); ctx.lineTo(-1.6, -4);
  ctx.moveTo(-1.6, 4); ctx.lineTo(-1.6, 9);
  ctx.stroke();
  ctx.restore();
}

function drawEightBamboo(ctx) {
  for (const [points, color] of [
    [[[12, 22], [31, 55], [50, 22], [69, 55], [88, 22]], ink.green],
    [[[12, 108], [31, 75], [50, 108], [69, 75], [88, 108]], ink.blue],
  ]) {
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1];
      const [nextX, nextY] = points[i];
      const dx = nextX - x;
      const dy = nextY - y;
      ctx.save();
      ctx.translate(x + dx / 2, y + dy / 2);
      ctx.rotate(Math.atan2(-dx, dy));
      drawStalk(ctx, 0, 0, Math.hypot(dx, dy) - 4, color);
      ctx.restore();
    }
  }
}

function drawBird(ctx) {
  ctx.fillStyle = ink.green;
  ctx.beginPath();
  ctx.moveTo(18, 91);
  ctx.bezierCurveTo(23, 76, 42, 66, 56, 62);
  ctx.bezierCurveTo(58, 46, 63, 33, 76, 35);
  ctx.bezierCurveTo(89, 37, 89, 52, 80, 58);
  ctx.bezierCurveTo(82, 80, 69, 91, 46, 90);
  ctx.lineTo(21, 101); ctx.lineTo(29, 88); ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ink.blue;
  ctx.beginPath();
  ctx.moveTo(39, 83);
  ctx.quadraticCurveTo(50, 56, 68, 66);
  ctx.quadraticCurveTo(62, 84, 39, 83);
  ctx.fill();
  circle(ctx, 77, 44, 3, '#fff3d8');
  circle(ctx, 78, 44, 1.2, ink.blue);
  ctx.fillStyle = ink.red;
  ctx.beginPath();
  ctx.moveTo(85, 45); ctx.lineTo(96, 50); ctx.lineTo(85, 54);
  ctx.fill();
  ctx.strokeStyle = ink.red;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(54, 88); ctx.lineTo(49, 99); ctx.lineTo(57, 99);
  ctx.moveTo(64, 86); ctx.lineTo(62, 98); ctx.lineTo(70, 97);
  ctx.stroke();
}

export function suitArt(tile) {
  if (art.has(tile)) return art.get(tile);
  const canvas = document.createElement('canvas');
  canvas.width = 100;
  canvas.height = 130;
  const ctx = canvas.getContext('2d');
  const rankIndex = tile % 9;
  if (tile < 18) {
    const radius = [31, 18, 14, 15, 13, 13, 11, 11, 10.5][rankIndex];
    dots[rankIndex].forEach(([x, y], i) => drawDot(ctx, x, y, radius, ink[dotColors[rankIndex][i]], rankIndex === 0));
  } else if (rankIndex === 0) {
    drawBird(ctx);
  } else if (rankIndex === 7) {
    drawEightBamboo(ctx);
  } else {
    const length = rankIndex <= 3 ? 39 : rankIndex <= 5 ? 29 : 24;
    stalks[rankIndex].forEach(([x, y], i) => {
      const red = (rankIndex === 4 && i === 2) || (rankIndex === 6 && i === 0) || (rankIndex === 8 && i >= 3 && i < 6);
      const color = red ? ink.red : ink.green;
      drawStalk(ctx, x, y, length, color);
    });
  }
  const source = canvas.toDataURL('image/png');
  art.set(tile, source);
  return source;
}
