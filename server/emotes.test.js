import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanEmotes } from './emotes.js';

test('表情库扫描：按角色目录分组，只收图片，路径做 URL 编码', () => {
  const root = mkdtempSync(join(tmpdir(), 'emotes-'));
  try {
    mkdirSync(join(root, '胡某'));
    writeFileSync(join(root, '胡某', 'a 1.png'), '');
    writeFileSync(join(root, '胡某', 'b.JPG'), '');
    writeFileSync(join(root, '胡某', '说明.txt'), '');
    mkdirSync(join(root, '空目录'));
    writeFileSync(join(root, 'root.png'), ''); // 根目录下的散图不算

    const packs = scanEmotes(root);
    assert.deepEqual(packs.map(pack => pack.id), ['胡某'], '只保留有图片的角色目录');
    assert.deepEqual(packs[0].images, [
      '/emotes/%E8%83%A1%E6%9F%90/a%201.png',
      '/emotes/%E8%83%A1%E6%9F%90/b.JPG',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('表情库目录不存在时返回空列表', () => {
  assert.deepEqual(scanEmotes(join(tmpdir(), 'definitely-no-such-emotes-dir')), []);
});
