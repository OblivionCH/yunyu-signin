/* 生成 web/share.config.js（坚果云共享盘配置，gitignore 不提交）。
 * 凭据来源优先级：环境变量 SHARE_DAV_USER / SHARE_DAV_PASS（CI secrets）→ 本地 share.secret.json。
 * 可选 SHARE_KEY / secret.key 作为额外加密口令；缺省时用应用密码经 HKDF 派生加密密钥。
 * 找不到凭据时：已有配置则保留不动；没有则写一份 SHARE_CONFIG = null 的空配置（共享功能禁用，单机可用）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'web', 'share.config.js');
const SECRET = path.join(ROOT, 'share.secret.json');
const DEFAULT_DAV = 'https://dav.jianguoyun.com/dav/yunyu-signin/';

let local = {};
try { if (fs.existsSync(SECRET)) local = JSON.parse(fs.readFileSync(SECRET, 'utf8')) || {}; } catch (_) { local = {}; }

const user = (process.env.SHARE_DAV_USER || local.user || '').trim();
const pass = (process.env.SHARE_DAV_PASS || local.pass || '').trim();
const key = (process.env.SHARE_KEY || local.key || '').trim();
const davRaw = (process.env.SHARE_DAV_URL || local.dav || DEFAULT_DAV).trim();
const dav = davRaw.endsWith('/') ? davRaw : davRaw + '/';

const cfg = user && pass ? { dav, user, pass, ...(key ? { key } : {}) } : null;

if (!cfg) {
  if (fs.existsSync(OUT)) {
    console.log('共享盘配置：未找到凭据，保留已有 web/share.config.js');
  } else {
    fs.writeFileSync(OUT, '/* 未配置共享盘凭据：共享功能禁用，单机功能正常 */\nwindow.SHARE_CONFIG = null;\n', 'utf8');
    console.log('共享盘配置：未找到凭据，写入空配置（共享功能禁用）');
  }
} else {
  const body = `/* 自动生成，请勿提交：由 tools/gen-share-config.mjs 从本地 secret / CI secrets 写入 */\nwindow.SHARE_CONFIG = ${JSON.stringify(cfg, null, 2)};\n`;
  fs.writeFileSync(OUT, body, 'utf8');
  console.log(`共享盘配置已写入 web/share.config.js（目录 ${dav}，账号 ${user.slice(0, 3)}***）`);
}
