/* 生成 GitHub 版本清单 releases/version.json 与 Release 说明
 * 用法：node tools/release.mjs [apk-path] [--notes "更新说明"] [--notes-file path]
 * APK 由 GitHub Actions / 本地上传到 GitHub Release，供 GitHub 镜像代理下载
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notesFileIdx = args.indexOf('--notes-file');
const notesFlagValue = notesIdx >= 0 ? args[notesIdx + 1] : null;
const notesFileValue = notesFileIdx >= 0 ? args[notesFileIdx + 1] : null;
let notes = notesFlagValue || null;
if (!notes && notesFileValue && fs.existsSync(notesFileValue)) notes = fs.readFileSync(notesFileValue, 'utf8').trim();
const apkArg = args.find(a => !a.startsWith('--') && a !== notesFlagValue && a !== notesFileValue);

const candidates = apkArg ? [apkArg] : [
  path.join(root, 'dist', 'yunyu-signin.apk'),
  path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
];
const apk = candidates.find(p => fs.existsSync(p));
if (!apk) { console.error('未找到 APK，请先运行 tools/build-apk.sh 或指定路径'); process.exit(1); }

const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
const version = (gradle.match(/versionName\s+"([^"]+)"/) || [])[1];
const code = Number((gradle.match(/versionCode\s+(\d+)/) || [])[1]);
if (!version || !code) { console.error('无法读取 versionName / versionCode'); process.exit(1); }
if (!notes) {
  const noteFile = path.join(root, 'releases', 'notes', `${version}.md`);
  if (fs.existsSync(noteFile)) notes = fs.readFileSync(noteFile, 'utf8').trim();
}

const buf = fs.readFileSync(apk);
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
const manifest = {
  version,
  code,
  minAndroid: 8,
  publishedAt: new Date().toISOString().slice(0, 10),
  notes: notes || `云屿签到 v${version} 发布`,
  apk: { name: `yunyu-signin-${version}.apk`, size: buf.length, sha256 }
};
const manifestPath = path.join(root, 'releases', 'version.json');
fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const releaseNotes = [
  `## 云屿签到 v${version}`,
  '',
  manifest.notes,
  '',
  '| 项目 | 信息 |',
  '| --- | --- |',
  `| 安装包 | \`${manifest.apk.name}\` |`,
  `| 大小 | ${(buf.length / 1024 / 1024).toFixed(2)} MB |`,
  `| versionCode | ${code} |`,
  `| SHA-256 | \`${sha256}\` |`,
  '',
  '> 应用内「检查更新」通过内置 GitHub 镜像读取本发布中的 `version.json` 并下载安装包，下载后校验 SHA-256；镜像只换线路，不改变包内容与校验值。',
  ''
].join('\n');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'release-notes.md'), releaseNotes, 'utf8');
console.log('已生成版本清单:', manifestPath);
console.log(JSON.stringify(manifest, null, 2));
