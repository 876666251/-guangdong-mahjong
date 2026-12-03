// 表情库扫描：仓库根目录的「表情库」下，每个子目录是一个角色库，里面的图片就是表情。
// 图片按 URL 需要的编码形式给出（中文文件名），客户端直接放进 <img src>。
// 新增角色或图片不用改代码，重启服务（或在页面上打开一次表情面板）即可看到。

import { readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
export const EMOTE_URL_PREFIX = '/emotes/';

function byName(a, b) {
  return a.name.localeCompare(b.name, 'zh');
}

/**
 * @param {string} root 表情库目录
 * @returns {{ id: string, name: string, images: string[] }[]}
 */
export function scanEmotes(root) {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return []; // 没有表情库目录时当作空库
  }
  const packs = [];
  for (const dir of entries.filter(entry => entry.isDirectory()).sort(byName)) {
    let files;
    try {
      files = readdirSync(join(root, dir.name), { withFileTypes: true });
    } catch {
      continue;
    }
    const images = files
      .filter(file => file.isFile() && IMAGE.has(extname(file.name).toLowerCase()))
      .sort(byName)
      .map(file => EMOTE_URL_PREFIX + encodeURIComponent(dir.name) + '/' + encodeURIComponent(file.name));
    if (images.length) packs.push({ id: dir.name, name: dir.name, images });
  }
  return packs;
}
