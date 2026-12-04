import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VOICE_PACK, findVoicePack, foulLine, selectableVoicePacks, voiceLine, VOICE_PACKS } from '../public/voicepacks.js';

test('语音包目录：默认不使用，胡某语音包有台词', () => {
  assert.equal(DEFAULT_VOICE_PACK, 'none');
  assert.deepEqual(findVoicePack('none').lines, []);
  const hu = findVoicePack('hu');
  assert.equal(hu.name, '胡某语音包');
  assert.equal(hu.short, '胡某');
  assert.equal(voiceLine('hu'), '大的要来了');
  assert.equal(voiceLine('none'), '', '不使用语音包时没有台词');
});

test('语音包 id 只认目录里的字符串', () => {
  for (const bad of [null, undefined, 0, {}, [], 'HU', '__proto__', 'toString']) {
    assert.equal(findVoicePack(bad), null);
    assert.equal(voiceLine(bad), '');
  }
});

test('炸胡语音包：哈基浩不进下拉框，只负责炸胡那句', () => {
  assert.equal(foulLine(), '炸胡');
  assert.ok(findVoicePack('hajihao'), '哈基浩语音包在目录里');
  assert.ok(!selectableVoicePacks().some(pack => pack.id === 'hajihao'), '不能被玩家选中');
  assert.ok(selectableVoicePacks().some(pack => pack.id === 'none'), '「不使用」仍然可以选');
});

test('每个包都有下拉框需要的字段，且能 JSON 序列化', () => {
  const list = JSON.parse(JSON.stringify(VOICE_PACKS));
  assert.ok(list.length >= 2);
  for (const pack of list) {
    assert.equal(typeof pack.id, 'string');
    assert.equal(typeof pack.name, 'string');
    assert.equal(typeof pack.short, 'string');
    assert.ok(Array.isArray(pack.lines));
  }
});
