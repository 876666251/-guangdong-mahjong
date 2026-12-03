import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { START_CHIPS } from './game.js';
import { DEFAULT_VOICE_PACK } from '../public/voicepacks.js';

export function remoteIP(request, trustCloudflare = false) {
  const socketIP = request.socket.remoteAddress || '';
  const ip = socketIP.replace(/^::ffff:/i, '');
  if (trustCloudflare && (ip === '127.0.0.1' || ip === '::1')) {
    const header = request.headers['cf-connecting-ip'];
    if (typeof header === 'string' && isIP(header)) return header.replace(/^::ffff:/i, '').toLowerCase();
  }
  return ip.toLowerCase();
}

export class Accounts {
  constructor(directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.path = join(directory, 'accounts.json');
    const entries = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : [];
    this.users = new Map(entries.map(account => [account.username, account]));
    this.registeredIPs = new Set(entries.map(account => account.ip));
  }

  save() {
    const temp = this.path + '.tmp';
    writeFileSync(temp, JSON.stringify([...this.users.values()]), { mode: 0o600 });
    renameSync(temp, this.path);
  }

  register(username, password, ip) {
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new Error('账号需要 3–24 位英文字母、数字或下划线。');
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new Error('密码需要 8–128 个字符。');
    if (!ip) throw new Error('无法识别来源 IP。');
    if (this.registeredIPs.has(ip)) throw new Error('这个 IP 已注册过账号，请登录。');
    if (this.users.has(username)) throw new Error('这个账号名已被使用。');
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 32).toString('hex');
    const account = {
      username, ip, salt, hash,
      profile: { name: username, skin: 'lulu', views: {}, chips: START_CHIPS, voicepack: DEFAULT_VOICE_PACK },
      record: { played: 0, wins: 0, draws: 0, recent: [] },
    };
    this.users.set(username, account);
    this.registeredIPs.add(ip);
    try {
      this.save();
    } catch (error) {
      this.users.delete(username);
      this.registeredIPs.delete(ip);
      throw error;
    }
    return account;
  }

  login(username, password) {
    const account = this.users.get(username);
    if (!account || typeof password !== 'string' || password.length > 128) return null;
    const expected = Buffer.from(account.hash, 'hex');
    return timingSafeEqual(scryptSync(password, account.salt, expected.length), expected) ? account : null;
  }

  record(account, result, delta) {
    const record = account.record;
    record.played++;
    if (result === 'win') record.wins++;
    if (result === 'draw') record.draws++;
    record.recent.unshift({ result, delta, at: Date.now() });
    record.recent.length = Math.min(record.recent.length, 20);
  }
}
