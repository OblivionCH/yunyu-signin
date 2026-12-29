#!/usr/bin/env node
/* 发版后核验（通用模块）：核对「三处一致」——
 *   本地 build.gradle 版本 ↔ GitHub Release 清单(version.json，经镜像读) ↔ 本地 APK SHA-256 ↔ 云屿软件中心 MCHub 最新版
 * 可选：核对 APK 签名证书指纹（--cert <sha256>）、各 GitHub 镜像对 APK 与清单的可达性。
 *
 * 用法：
 *   node tools/verify-release.mjs --apk dist/<slug>.apk [--cert <sha256>] [--api http://127.0.0.1:8787]
 *        [--no-github] [--no-mchub] [--no-mirrors] [--no-cert] [--json]
 * 退出码：全部一致 0；存在不一致 1（镜像 HEAD 不通只算警告，不算失败）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const APP_SLUG = 'yunyu-signin';
const PACKAGE_ID = 'club.yunyu.signin';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const has = n => argv.includes('--' + n);
const val = (n, d = '') => { const i = argv.indexOf('--' + n); return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };

const results = [];
const add = (level, name, detail, hint = '') => results.push({ level, name, detail, hint });
const ok = (n, d) => add('ok', n, d);
const bad = (n, d, h) => add('fail', n, d, h);
const warn = (n, d) => add('warn', n, d);

const sha256File = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const timeout = Number(val('timeout', '10000'));

/* ---------- 1. 本地版本 ---------- */
const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
if (!fs.existsSync(gradlePath)) { console.error('找不到 android/app/build.gradle'); process.exit(1); }
const gradle = fs.readFileSync(gradlePath, 'utf8');
const version = (gradle.match(/versionName\s*=?\s*["']([^"']+)["']/) || [])[1] || '';
const code = Number((gradle.match(/versionCode\s*=?\s*(\d+)/) || [])[1] || 0);
if (!version || !code) { console.error('无法从 build.gradle 读取 versionName / versionCode'); process.exit(1); }
ok('本地版本', `v${version}（versionCode ${code}）`);

let repo = '';
const mirrorTpls = [];
const cfgPath = path.join(root, 'web', 'updater.config.js');
if (fs.existsSync(cfgPath)) {
  const cfg = fs.readFileSync(cfgPath, 'utf8');
  repo = (cfg.match(/githubRepo:\s*['"]([^'"]+)['"]/) || [])[1] || '';
  for (const m of cfg.matchAll(/url:\s*['"]([^'"]+)['"]/g)) mirrorTpls.push(m[1]);
}
if (!repo) bad('GitHub 仓库', 'updater.config.js 未读到 githubRepo', '检查 web/updater.config.js');

/* ---------- 2. 本地 APK ---------- */
const apkArg = val('apk') || process.env.VERIFY_APK || '';
const candidates = [
  ...(apkArg ? [apkArg] : []),
  path.join(root, 'dist', `${APP_SLUG}-${version}.apk`),
  path.join(root, 'dist', `${APP_SLUG}.apk`)
];
const apkPath = candidates.find(p => fs.existsSync(p)) || '';
let apkSha = '', apkSize = 0;
if (apkPath) {
  apkSha = sha256File(apkPath);
  apkSize = fs.statSync(apkPath).size;
  ok('本地 APK', `${path.relative(root, apkPath)} · ${(apkSize / 1048576).toFixed(2)} MB · ${apkSha.slice(0, 16)}…`);
} else {
  warn('本地 APK', '未找到 APK（--apk 可指定路径），跳过 SHA/签名核对');
}

/* ---------- 3. GitHub Release 清单（经镜像） ---------- */
const expand = (tpl, m) => {
  let t = String(tpl || '').trim();
  if (t.endsWith('/')) t += '{file}';
  return t.replace(/\{repo\}/g, repo).replace(/\{version\}/g, m.version)
    .replace(/\{tag\}/g, 'v' + m.version).replace(/\{file\}/g, (m.apk && m.apk.name) || 'app.apk');
};
function manifestSources() {
  const out = [];
  const raw = `https://raw.githubusercontent.com/${repo}/main/releases/version.json`;
  const releaseJson = `https://github.com/${repo}/releases/latest/download/version.json`;
  for (const tpl of mirrorTpls) {
    const i = tpl.indexOf('https://github.com');
    if (i > 0) {
      const base = tpl.slice(0, i);
      const viaRaw = base + raw;
      if (!out.includes(viaRaw)) out.push(viaRaw);
      const viaRel = base + releaseJson;
      if (!out.includes(viaRel)) out.push(viaRel);
    }
  }
  const jsd = `https://cdn.jsdelivr.net/gh/${repo}@main/releases/version.json`;
  if (!out.includes(jsd)) out.push(jsd);
  if (!out.includes(raw)) out.push(raw);
  return out;
}
async function fetchJson(url, ms) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms), cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.json();
}
async function probeMirror(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const { value } = await reader.read();
      try { reader.cancel(); } catch (_) {}
      if (!value || !value.length) throw new Error('无数据');
    } else {
      const ab = await res.arrayBuffer();
      if (!ab.byteLength) throw new Error('无数据');
    }
    return { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: (e && e.message) || String(e) };
  } finally { clearTimeout(timer); }
}

let manifest = null, manifestSrc = '';
if (!has('no-github')) {
  const sources = manifestSources();
  const hit = await new Promise(resolve => {
    let pending = sources.length, done = false, first = null;
    const finish = v => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => finish(first), Math.min(timeout, 8000) + 1000);
    for (const src of sources) {
      (async () => {
        for (let attempt = 0; attempt < 2 && !done; attempt++) {   /* 镜像偶发慢/429，重试一次 */
          try {
            const data = await fetchJson(src, Math.min(timeout, 7000));
            if (data && data.version && data.apk && data.apk.sha256) {
              if (!first) first = { src, data };
              /* 部分 CDN 边缘会短时缓存旧清单：优先等与本地版本一致的源，避免误判 */
              if (String(data.version) === version) { finish({ src, data }); return; }
              break;
            }
          } catch (_) {}
        }
        if (--pending === 0) finish(first);
      })();
    }
  });
  if (hit) { manifest = hit.data; manifestSrc = hit.src; }
  if (!manifest) {
    bad('GitHub 版本清单', `所有来源（${sources.map(s => s.replace(/^https?:\/\//, '').split('/')[0]).join('、')}）均无法读取 version.json`, '确认 tag 已触发 CI、Release 含 version.json，且镜像可用');
  } else {
    ok('GitHub 版本清单', `v${manifest.version}（code ${manifest.code}）← ${manifestSrc.replace(/^https?:\/\//, '').split('/')[0]}`);
    if (manifest.version !== version) bad('清单版本', `v${manifest.version} ≠ 本地 v${version}`, 'CI 未跑完/未推送本次 tag？');
    else ok('清单版本一致', `v${version}`);
    if (Number(manifest.code) !== code) bad('清单 versionCode', `${manifest.code} ≠ 本地 ${code}`);
    else ok('清单 versionCode 一致', String(code));
    const wantName = `${APP_SLUG}-${version}.apk`;
    if (manifest.apk.name !== wantName) warn('清单 APK 名', `${manifest.apk.name}（约定 ${wantName}）`);
    if (apkPath) {
      const ms = String(manifest.apk.sha256 || '').toLowerCase();
      if (ms !== apkSha) bad('APK SHA-256', `本地 ${apkSha.slice(0, 16)}… ≠ 清单 ${ms.slice(0, 16)}…`, '本地 APK 不是 CI 产物，请从 Release 拉回同一份');
      else ok('APK SHA-256 一致', apkSha.slice(0, 16) + '…');
      if (manifest.apk.size && Number(manifest.apk.size) !== apkSize) bad('APK 大小', `${apkSize} ≠ 清单 ${manifest.apk.size}`);
      else ok('APK 大小一致', `${apkSize} 字节`);
    }
  }
}

/* ---------- 4. 各镜像可达性（GET 读首块，真实模拟应用内测速；HEAD 会漏掉「回头卡正文」的镜像） ---------- */
if (!has('no-mirrors') && mirrorTpls.length && manifest) {
  await Promise.all(mirrorTpls.map(async tpl => {
    const url = expand(tpl, manifest);
    const host = url.replace(/^https?:\/\//, '').split('/')[0];
    const p = await probeMirror(url, Math.min(timeout, 7000));
    if (p.ok) ok(`镜像 ${host}`, `APK 可取数据（${p.ms}ms）`);
    else warn(`镜像 ${host}`, `APK 探测失败：${p.error}（应用内会自动切换下一镜像）`);
  }));
}

/* ---------- 5. 云屿软件中心（MCHub）最新版 ---------- */
const api = val('api', process.env.MCHUB_API_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
if (!has('no-mchub')) {
  try {
    const raw = await fetchJson(`${api}/api/apps/${encodeURIComponent(PACKAGE_ID)}/latest`, timeout);
    const latest = raw && raw.data ? raw.data : raw;
    const lv = String(latest.versionName || latest.version || '');
    const lc = Number(latest.versionCode || latest.code || 0);
    const ls = String(latest.sha256 || '').toLowerCase();
    ok('软件中心 MCHub', `v${lv}（code ${lc}）· ${ls ? ls.slice(0, 16) + '…' : '无 sha 字段'}`);
    if (lv && lv !== version) bad('MCHub 版本', `v${lv} ≠ 本地 v${version}`, '忘了 npm run publish:mchub？');
    else ok('MCHub 版本一致', `v${version}`);
    if (lc && lc !== code) bad('MCHub versionCode', `${lc} ≠ 本地 ${code}`);
    if (ls && manifest && String(manifest.apk.sha256).toLowerCase() !== ls) bad('MCHub SHA-256', `MCHub ${ls.slice(0, 16)}… ≠ GitHub ${String(manifest.apk.sha256).slice(0, 16)}…`, '两个渠道必须发同一个 APK');
    else if (ls) ok('MCHub 与 GitHub SHA 一致', ls.slice(0, 16) + '…');
    if (ls && apkSha && ls !== apkSha) bad('MCHub 与本地 APK SHA', '不一致', '本机 dist 中不是已上架的那一份');
  } catch (e) {
    warn('软件中心 MCHub', `无法访问 ${api}（${(e && e.message) || e}），跳过；可用 --no-mchub 静默跳过`);
  }
}

/* ---------- 6. 签名证书指纹 ---------- */
const certExpected = String(val('cert') || process.env.VERIFY_CERT || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
if (certExpected && !has('no-cert')) {
  if (!apkPath) {
    warn('签名证书', '未找到 APK，跳过');
  } else {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'F:/小游戏/.tools/android-sdk';
    let apksigner = process.env.APKSIGNER || '';
    if (!apksigner) {
      const bt = path.join(sdk, 'build-tools');
      if (fs.existsSync(bt)) {
        const vers = fs.readdirSync(bt).sort().reverse();
        for (const v of vers) {
          for (const f of ['apksigner.bat', 'apksigner']) {
            const p = path.join(bt, v, f);
            if (fs.existsSync(p)) { apksigner = p; break; }
          }
          if (apksigner) break;
        }
      }
    }
    if (!apksigner) warn('签名证书', '找不到 apksigner（设置 ANDROID_HOME 或 APKSIGNER），跳过');
    else {
      /* .bat 无法被 spawn 直接执行（且 cmd 引号在路径含空格时易错）：直接调 java -jar <同目录>/lib/apksigner.jar */
      const isBat = /\.(bat|cmd)$/i.test(apksigner);
      const env = { ...process.env };
      let javaExe = 'java';
      if (!env.JAVA_HOME) {
        const jdk = ['F:/小游戏/.tools/jdk21/jdk-21', 'F:/小游戏/.tools/jdk21'].find(p => fs.existsSync(p));
        if (jdk) { env.JAVA_HOME = jdk; env.PATH = path.join(jdk, 'bin') + path.delimiter + (env.PATH || ''); }
      }
      if (env.JAVA_HOME) {
        const j = path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
        if (fs.existsSync(j)) javaExe = j;
      }
      let r;
      if (isBat) {
        const jar = path.join(path.dirname(apksigner), 'lib', 'apksigner.jar');
        r = fs.existsSync(jar)
          ? spawnSync(javaExe, ['-jar', jar, 'verify', '--print-certs', apkPath], { encoding: 'utf8', env, windowsHide: true })
          : spawnSync('cmd.exe', ['/d', '/c', `"${apksigner}"`, 'verify', '--print-certs', `"${apkPath}"`], { encoding: 'utf8', env, windowsHide: true });
      } else {
        r = spawnSync(apksigner, ['verify', '--print-certs', apkPath], { encoding: 'utf8', env });
      }
      const out = String(r.stdout || '') + String(r.stderr || '');
      const m = out.match(/certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/);
      if (!m) warn('签名证书', 'apksigner 未输出指纹：' + (String(out).trim().split(/\r?\n/).find(Boolean) || r.error || '未知错误'));
      else {
        const got = m[1].replace(/:/g, '').toLowerCase();
        if (got === certExpected) ok('签名证书一致', got.slice(0, 16) + '…');
        else bad('签名证书不符', `实际 ${got.slice(0, 16)}… ≠ 预期 ${certExpected.slice(0, 16)}…`, '证书换过？换了就无法覆盖安装，必须沿用原 .jks');
      }
    }
  }
}

/* ---------- 汇总 ---------- */
const fails = results.filter(x => x.level === 'fail');
const warns = results.filter(x => x.level === 'warn');
if (has('json')) {
  console.log(JSON.stringify({ ok: fails.length === 0, version, code, apk: apkPath, apkSha, manifest, results }, null, 2));
} else {
  console.log('\n发版核验结果：');
  for (const r of results) console.log(`  ${r.level === 'ok' ? '✅' : r.level === 'warn' ? '⚠️ ' : '❌'} ${r.name}：${r.detail}${r.hint ? ' → ' + r.hint : ''}`);
  console.log(fails.length ? `\n❌ ${fails.length} 项不一致，${warns.length} 项警告` : `\n✅ 全部一致${warns.length ? `（${warns.length} 项警告）` : ''}`);
}
process.exit(fails.length ? 1 : 0);
