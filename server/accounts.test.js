import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts, remoteIP } from './accounts.js';

test('每个来源 IP 只能注册一个账号，筹码和战绩在服务重启后保留', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mahjong-accounts-'));
  try {
    const accounts = new Accounts(dir);
    const first = accounts.register('lulu', 'sample-pass-123', '192.0.2.10');
    assert.equal(first.profile.chips, 50);
    assert.throws(() => accounts.register('other', 'sample-pass-123', '192.0.2.10'), /IP 已注册/);
    assert.ok(accounts.register('other', 'sample-pass-123', '192.0.2.11'));
    assert.equal(accounts.login('lulu', 'bad-pass'), null);
    first.profile.chips += 12;
    accounts.record(first, 'win', 12);
    accounts.save();
    assert.doesNotMatch(readFileSync(join(dir, 'accounts.json'), 'utf8'), /sample-pass-123/);
    const restarted = new Accounts(dir);
    const restored = restarted.login('lulu', 'sample-pass-123');
    assert.equal(restored.profile.chips, 62);
    assert.equal(restored.record.wins, 1);
    assert.equal(restored.record.recent[0].delta, 12);
    assert.throws(() => restarted.register('again', 'sample-pass-123', '192.0.2.10'), /IP 已注册/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('默认取连接来源，只有显式启用可信本机代理时才读取 Cloudflare 头', () => {
  const request = { socket: { remoteAddress: '::ffff:192.0.2.10' }, headers: { 'cf-connecting-ip': '192.0.2.11' } };
  assert.equal(remoteIP(request), '192.0.2.10');
  assert.equal(remoteIP(request, true), '192.0.2.10');
  request.socket.remoteAddress = '127.0.0.1';
  assert.equal(remoteIP(request), '127.0.0.1');
  assert.equal(remoteIP(request, true), '192.0.2.11');
});
