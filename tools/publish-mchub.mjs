#!/usr/bin/env node
/* 把本应用 APK 上架/更新到本机云屿软件中心（MCHub）。通用模块。
 * 用法：
 *   npm run publish:mchub
 *   npm run publish:mchub -- --changelog "修复..." --apk dist/xxx.apk
 *   npm run publish:mchub -- --dry-run
 * 凭据读取 ~/.mchub-android/sync.env；版本从 android/app/build.gradle 读取；
 * 依赖本机共享脚本 F:/小游戏/tools/publish-mchub.mjs（可用环境变量 MCHUB_PUBLISH_SCRIPT 覆盖）。
 * 首次上架会自动创建应用记录（服务 http://127.0.0.1:8787）。
 *
 * 约定：
 *   - 传了 --changelog / --changelog-file 就用传的；没传则默认取 releases/notes/<版本>.md，再退化为 "应用名 v版本"。
 *   - 用户自己传的参数（--apk/--changelog/--name 等）优先，包装脚本不会重复传同名前缀参数。
 *   - 若 releases/version.json 与当前版本一致但 SHA-256 不同，直接报错（两渠道必须发同一个 APK）；
 *     确需覆盖用 --allow-sha-mismatch。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const PACKAGE_ID = 'club.yunyu.signin';
const APP_NAME = '云屿签到';
const APP_SLUG = 'yunyu-signin';
const APP_DESC = '云屿签到 · 单机版课堂签到与学情记录。老师署名、班级学生档案、一屏点名/请假/中途补签/课堂表现、出勤统计与 Excel 导出、全量备份恢复；支持按班级号联动 st.cpolar.cn OJ 获取班级名单、作业列表与排行榜快照，本地数据不回写网站。';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shared = process.env.MCHUB_PUBLISH_SCRIPT || 'F:/小游戏/tools/publish-mchub.mjs';
if (!fs.existsSync(shared)) {
  console.error('错误：找不到软件中心发布脚本 ' + shared + '（可用环境变量 MCHUB_PUBLISH_SCRIPT 指定）');
  process.exit(1);
}

const passthrough = process.argv.slice(2);
const hasArg = name => passthrough.includes('--' + name);
const valOf = name => { const i = passthrough.indexOf('--' + name); return i >= 0 && i + 1 < passthrough.length && !passthrough[i + 1].startsWith('--') ? passthrough[i + 1] : ''; };

const gradle = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
const versionCode = (gradle.match(/versionCode\s*=?\s*(\d+)/) || [])[1];
const versionName = (gradle.match(/versionName\s*=?\s*["']([^"']+)["']/) || [])[1];
if (!versionCode || !versionName) {
  console.error('错误：无法读取 versionCode / versionName');
  process.exit(1);
}

const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/* APK 路径：用户 --apk 优先，其次 MCHUB_APK，再 dist/<slug>-<ver>.apk，最后 dist/<slug>.apk */
const userApk = valOf('apk');
let apk = userApk || process.env.MCHUB_APK || '';
if (!apk) {
  const candidates = [
    path.join(root, 'dist', `${APP_SLUG}-${versionName}.apk`),
    path.join(root, 'dist', `${APP_SLUG}.apk`)
  ];
  apk = candidates.find(p => fs.existsSync(p)) || candidates[1];
}
if (!fs.existsSync(apk)) {
  console.error('错误：找不到 APK ' + apk + '，请先构建，或从 GitHub Release 拉回 CI 产物（--apk 指定）');
  process.exit(1);
}

/* 两渠道同包同 SHA 守卫：同一版本号下，本地 APK 必须与已生成/已发布的 version.json 一致 */
const manifestPath = path.join(root, 'releases', 'version.json');
if (!hasArg('allow-sha-mismatch') && fs.existsSync(manifestPath)) {
  try {
    const mf = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (mf && mf.version === versionName && mf.apk && mf.apk.sha256) {
      const actual = sha256File(apk);
      if (actual.toLowerCase() !== String(mf.apk.sha256).toLowerCase()) {
        console.error(`错误：待发布的 APK（${path.basename(apk)}，sha256 ${actual.slice(0, 16)}…）与 releases/version.json 记录的 v${versionName} 产物（${String(mf.apk.sha256).slice(0, 16)}…）不一致。`);
        console.error('      两个渠道必须发布同一个 CI 产物：请从 GitHub Release 拉回 APK 再发布，或加 --allow-sha-mismatch 跳过检查。');
        process.exit(1);
      }
    }
  } catch (_) { /* 清单损坏时忽略，交给发布脚本校验 */ }
}

/* 更新说明：用户传了就不带默认；否则读 releases/notes/<ver>.md，再退化为 "应用名 v版本" */
let changelog = '';
if (!hasArg('changelog') && !hasArg('changelog-file')) {
  const noteFile = path.join(root, 'releases', 'notes', `${versionName}.md`);
  if (fs.existsSync(noteFile)) changelog = fs.readFileSync(noteFile, 'utf8').trim();
  if (!changelog) changelog = `${APP_NAME} v${versionName}`;
} else {
  /* 用户显式传了 --changelog/--changelog-file：原样透传，不重复插入 */
  changelog = '';
}

const iconCandidates = [
  path.join(root, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png'),
  path.join(root, 'android/app/src/main/res/mipmap-xxxhdpi-v4/ic_launcher.png')
];
const icon = iconCandidates.find(p => fs.existsSync(p));

const args = [shared];
const addVal = (flag, value) => { if (!hasArg(flag) && value) args.push('--' + flag, String(value)); };
addVal('package', PACKAGE_ID);
addVal('name', APP_NAME);
addVal('description', APP_DESC);
if (!hasArg('apk')) args.push('--apk', apk);
addVal('icon', icon);
addVal('version-code', versionCode);
addVal('version-name', versionName);
addVal('changelog', changelog);
args.push(...passthrough);

const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
if (r.status === 0) {
  /* 主动刷新 jsDelivr 的 @main 缓存：否则旧版本 App 检查更新可能读到历史版本清单，误报「已是最新」 */
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch('https://purge.jsdelivr.net/gh/OblivionCH/yunyu-signin@main/releases/version.json', { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) console.log('已刷新 jsDelivr 版本清单缓存');
  } catch (_) {}
}
process.exit(r.status ?? 1);
