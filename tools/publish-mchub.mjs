#!/usr/bin/env node
/* 把「云屿签到」APK 上架到本机云屿软件中心（MCHub）。
 * 用法：
 *   npm run publish:mchub
 *   npm run publish:mchub -- --changelog "修复..." --apk dist/yunyu-signin.apk
 *   npm run publish:mchub -- --dry-run
 * 凭据读取 ~/.mchub-android/sync.env，版本从 android/app/build.gradle 读取。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shared = 'F:/小游戏/tools/publish-mchub.mjs';
if (!fs.existsSync(shared)) {
  console.error('错误：找不到软件中心发布脚本 ' + shared);
  process.exit(1);
}
const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
const versionCode = (gradle.match(/versionCode\s+(\d+)/) || [])[1];
const versionName = (gradle.match(/versionName\s+"([^"]+)"/) || [])[1];
if (!versionCode || !versionName) {
  console.error('错误：无法读取 versionCode / versionName');
  process.exit(1);
}
const args = [
  shared,
  '--package', 'club.yunyu.signin',
  '--name', '云屿签到',
  '--description', '云屿签到 · 单机版课堂签到与学情记录。老师署名、班级学生档案、一屏点名/请假/中途补签/课堂表现、出勤统计与 Excel 导出、全量备份恢复；支持按班级号联动 st.cpolar.cn OJ 获取班级名单、作业列表与排行榜快照，本地数据不回写网站。',
  '--apk', path.join(root, 'dist', 'yunyu-signin.apk'),
  '--icon', path.join(root, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png'),
  '--version-code', versionCode,
  '--version-name', versionName,
  '--changelog', `云屿签到 v${versionName}`,
  ...process.argv.slice(2)
];
const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);
