#!/usr/bin/env node
/* 版本号一键升级（通用模块）
 * 同步三处版本号：package.json version / android/app/build.gradle(versionCode+versionName) / web/updater.config.js appVersion
 * 并写入 releases/notes/<版本>.md；避免手改漏改导致 release.mjs 校验失败或版本号不匹配。
 *
 * 用法：
 *   node tools/bump-version.mjs <x.y.z> [--notes "更新说明"] [--notes-file path] [--code N] [--force-notes] [--dry-run]
 * 之后：git add -A && git commit -m "release: v<x.y.z>" && git tag v<x.y.z> && git push origin main --tags
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = name => argv.includes('--' + name);
const val = name => { const i = argv.indexOf('--' + name); return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : ''; };
const version = argv.find(a => /^\d+\.\d+\.\d+$/.test(a));
if (!version) {
  console.error('用法：node tools/bump-version.mjs <x.y.z> [--notes "更新说明"] [--notes-file path] [--code N] [--force-notes] [--dry-run]');
  process.exit(1);
}

const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (!fs.existsSync(gradlePath)) { console.error('未找到 android/app/build.gradle：' + gradlePath); process.exit(1); }
let gradle = fs.readFileSync(gradlePath, 'utf8');
const codeRe = /versionCode\s*=?\s*(\d+)/;
const nameRe = /versionName\s*=?\s*["']([^"']+)["']/;
const oldCode = Number((gradle.match(codeRe) || [])[1] || 0);
const oldVersion = (gradle.match(nameRe) || [])[1] || '';
if (!oldCode || !oldVersion) { console.error('无法从 build.gradle 读取 versionCode / versionName'); process.exit(1); }

const cmp = (a, b) => {
  const pa = String(a).split(/[.-]/).map(x => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
};
if (cmp(version, oldVersion) <= 0 && !flag('force')) {
  console.error(`新版本号 ${version} 必须大于当前版本 ${oldVersion}（确需覆盖请加 --force）`);
  process.exit(1);
}
const newCode = val('code') ? Number(val('code')) : oldCode + 1;
if (!Number.isInteger(newCode) || newCode <= oldCode) {
  console.error(`versionCode 必须递增：当前 ${oldCode}，新值 ${newCode}`);
  process.exit(1);
}

let notes = val('notes').trim();
const notesFileArg = val('notes-file');
if (!notes && notesFileArg) {
  if (!fs.existsSync(notesFileArg)) { console.error('--notes-file 不存在：' + notesFileArg); process.exit(1); }
  notes = fs.readFileSync(notesFileArg, 'utf8').trim();
}

const dry = flag('dry-run');
const changed = [];
if (!dry) {
  gradle = gradle.replace(codeRe, 'versionCode ' + newCode).replace(nameRe, `versionName "${version}"`);
  fs.writeFileSync(gradlePath, gradle, 'utf8');
  changed.push('android/app/build.gradle');

  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pj = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pj.version = version;
    fs.writeFileSync(pkgPath, JSON.stringify(pj, null, 2) + '\n', 'utf8');
    changed.push('package.json');
  }

  const cfgPath = path.join(root, 'web', 'updater.config.js');
  if (fs.existsSync(cfgPath)) {
    const cfg = fs.readFileSync(cfgPath, 'utf8');
    const next = cfg.replace(/appVersion:\s*['"][^'"]*['"]/, `appVersion: '${version}'`);
    if (next === cfg && !/appVersion:\s*['"]/.test(cfg)) console.warn('⚠️ updater.config.js 未找到 appVersion 字段，请手工确认');
    else { fs.writeFileSync(cfgPath, next, 'utf8'); changed.push('web/updater.config.js'); }
  }

  if (notes) {
    const notePath = path.join(root, 'releases', 'notes', version + '.md');
    if (fs.existsSync(notePath) && !flag('force-notes')) {
      console.warn(`⚠️ releases/notes/${version}.md 已存在，保留原内容（--force-notes 可覆盖）`);
    } else {
      fs.mkdirSync(path.dirname(notePath), { recursive: true });
      fs.writeFileSync(notePath, notes + '\n', 'utf8');
      changed.push(`releases/notes/${version}.md`);
    }
  }
}

console.log(`${dry ? '[dry-run] ' : ''}版本：${oldVersion} → ${version}（versionCode ${oldCode} → ${newCode}）`);
if (!dry) console.log('已同步：' + changed.join(' / '));
if (!notes) console.warn(`⚠️ 未提供 --notes，且没有 releases/notes/${version}.md 时会用默认更新说明；建议补写老师能看懂的一句话`);
console.log(`下一步：git add -A && git commit -m "release: v${version}" && git tag v${version} && git push origin main --tags`);
console.log('CI 成功并校验产物后：npm run publish:mchub，再 npm run verify:release -- --apk dist/yunyu-signin.apk');
