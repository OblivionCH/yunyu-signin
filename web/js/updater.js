/* 应用内检查更新：GitHub 维护版本清单与 Release 资产，APK 只走 GitHub 镜像站。
 * - 清单来源：自定义清单 > 各镜像 raw / releases/latest 并行竞速 > jsDelivr > GitHub raw；全部失败时回退上次缓存
 * - 下载：先对每个镜像做首字节测速（按实际出数据的速度排序，探测失败也保留为兜底），原生多镜像自动切换 + SHA-256 校验
 * - 2.1.0：忽略提示按版本记忆、并发检查去重、从系统授权页返回后自动续装
 * - 2.5.0：清单并行竞速（修复 releases/latest 429）、镜像实测排序与兜底（修复 HEAD 超时后全部被冷却屏蔽）
 */
(function (global) {
  const CFG = global.UPDATER_CONFIG || { appVersion: '2.0.0', githubRepo: '', mirrors: [], checkOnStart: false };
  const LS_MIRRORS = 'signin_mirrors';
  const LS_REPO = 'signin_github_repo';
  const LS_MANIFEST = 'signin_manifest_url';
  const LS_AUTO = 'signin_auto_update';
  const LS_DISMISS = 'signin_update_dismiss';
  const LS_CACHE = 'signin_manifest_cache';
  const LS_LAST = 'signin_update_last_check';
  const TIMEOUT = 8000;
  const MANIFEST_TIMEOUT = 6000;
  const PROBE_TIMEOUT = 6000;
  const COOLDOWN = 3 * 60 * 1000;
  /* 2.3.0/2.4.0 的内置镜像列表；老设备如果存的仍是这一组（没手动改过），迁移到新列表 */
  const OLD_DEFAULT_MIRROR_URLS = [
    'https://gh-proxy.com/https://github.com/{repo}/releases/download/v{version}/{file}',
    'https://ghproxy.net/https://github.com/{repo}/releases/download/v{version}/{file}',
    'https://cdn.gh-proxy.com/https://github.com/{repo}/releases/download/v{version}/{file}'
  ];

  let current = null;
  let pendingReady = '';   // 已下载待安装的版本号（重新检查命中同一版本时保留「继续安装」）
  let lastCheckAt = 0;     // 上次成功联网检查清单的时间
  let localVersion = CFG.appVersion || '2.0.0';
  let localCode = 0;
  let nativeVersionLoaded = false;
  let status = { state: 'idle', mirror: '', percent: 0, message: '' };
  let progressBound = false;
  let resumeBound = false;
  let progressTimer = null;
  let checking = null;
  const failures = new Map();

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const store = {
    get(k, d = '') { try { return localStorage.getItem(k) ?? d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, String(v)); } catch (_) {} },
    remove(k) { try { localStorage.removeItem(k); } catch (_) {} },
    getJSON(k, d) { try { return JSON.parse(localStorage.getItem(k)); } catch (_) { return d; } },
    setJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
  };
  const isNative = () => !!(global.Capacitor && global.Capacitor.isNativePlatform && global.Capacitor.isNativePlatform());
  function native() {
    if (!isNative()) return null;
    return (global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.SigninNative) ||
      (global.CapacitorPlugins && global.CapacitorPlugins.SigninNative) || null;
  }
  const repo = () => store.get(LS_REPO, CFG.githubRepo || '');
  const rawManifest = () => `https://raw.githubusercontent.com/${repo()}/main/releases/version.json`;
  const configured = () => !!repo();
  const autoEnabled = () => store.get(LS_AUTO, '1') !== '0';

  function getMirrors() {
    const custom = store.getJSON(LS_MIRRORS, null);
    if (Array.isArray(custom)) return custom;
    return (CFG.mirrors || []).map(m => ({ name: m.name, url: m.url }));
  }
  function saveMirrors(list) { store.setJSON(LS_MIRRORS, list); }

  function expand(tpl, manifest) {
    let t = String(tpl || '').trim();
    if (!t) return '';
    if (t.endsWith('/')) t += '{file}';
    const v = manifest && manifest.version ? manifest.version : '';
    const file = (manifest && manifest.apk && manifest.apk.name) || 'app.apk';
    return t.replace(/\{repo\}/g, repo()).replace(/\{version\}/g, v)
      .replace(/\{tag\}/g, 'v' + v).replace(/\{file\}/g, file);
  }
  function mirrorBase(tpl) {
    const t = String(tpl || '').trim();
    const i = t.indexOf('https://github.com');
    return i > 0 ? t.slice(0, i) : '';
  }
  /* 所有清单地址都带唯一查询参数：时间戳 + 随机串，彻底绕开 WebView / CDN / 代理的旧清单缓存 */
  const bustUrl = u => {
    const s = String(u || '');
    if (!s) return '';
    return s + (s.includes('?') ? '&' : '?') + `_t=${Date.now()}&_r=${Math.random().toString(36).slice(2, 7)}`;
  };
  function explicitManifest() {
    const explicit = store.get(LS_MANIFEST, '');
    return explicit && explicit !== rawManifest() ? bustUrl(explicit) : '';
  }
  function manifestSources() {
    const out = [];
    const add = u => { const b = bustUrl(u); if (b && !out.includes(b)) out.push(b); };
    const rawGh = `https://raw.githubusercontent.com/${repo()}/main/releases/version.json`;
    const releaseLatest = `https://github.com/${repo()}/releases/latest/download/version.json`;
    for (const m of [...(CFG.mirrors || []), ...getMirrors()]) {
      const base = mirrorBase(m && m.url);
      if (!base) continue;
      add(base + rawGh);
      add(base + releaseLatest);
    }
    add(`https://cdn.jsdelivr.net/gh/${repo()}@main/releases/version.json`);
    add(`https://fastly.jsdelivr.net/gh/${repo()}@main/releases/version.json`);
    add(rawGh);
    return out;
  }
  function saveManifestCache(data) {
    try { store.setJSON(LS_CACHE, { at: Date.now(), data }); } catch (_) {}
  }
  function readManifestCache() {
    const c = store.getJSON(LS_CACHE, null);
    if (!c || !c.data || !validManifest(c.data)) return null;
    if (Date.now() - Number(c.at || 0) > 7 * 24 * 3600 * 1000) return null;
    return c.data;
  }
  /* 版本清单统一并行竞速（单源超时 + 总截止时间）：某个镜像 429/超时不会拖死整次检查。
   * 自定义清单地址优先单独尝试；成功结果缓存 7 天，全部来源不可用时若缓存里有更新版本仍可提示升级。 */
  async function fetchManifest() {
    const explicit = explicitManifest();
    if (explicit) {
      try {
        const data = JSON.parse(await fetchText(explicit, Number(CFG.manifestTimeout) > 0 ? Number(CFG.manifestTimeout) : MANIFEST_TIMEOUT));
        if (validManifest(data) && manifestFresh(data)) return { manifest: data, source: explicit };
      } catch (_) {}
    }
    const sources = manifestSources();
    if (!sources.length) return null;
    const perTimeout = Number(CFG.manifestTimeout) > 0 ? Number(CFG.manifestTimeout) : MANIFEST_TIMEOUT;
    const deadline = Number(CFG.manifestDeadline) > 0 ? Number(CFG.manifestDeadline) : MANIFEST_TIMEOUT + 4000;
    return await new Promise(resolve => {
      let done = false, pending = sources.length;
      let best = null, bestSrc = '';
      /* 某个来源（如 jsDelivr 的 @main 缓存）可能返回旧版本清单：比当前版本还旧的结果不能直接当成「已是最新」，
       * 先记下继续等其他来源；只有拿到不旧于当前版本的清单才立即采用，截止时仍只有旧清单则标记 stale。 */
      const finish = r => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
      const timer = setTimeout(() => finish(best ? { manifest: best, source: bestSrc, stale: true } : null), deadline);
      for (const src of sources) {
        (async () => {
          try {
            const data = JSON.parse(await fetchText(src, perTimeout));
            if (validManifest(data)) {
              if (manifestFresh(data)) { finish({ manifest: data, source: src }); return; }
              if (!best || manifestRank(data) > manifestRank(best)) { best = data; bestSrc = src; }
            }
          } catch (_) {}
          if (--pending === 0) finish(best ? { manifest: best, source: bestSrc, stale: true } : null);
        })();
      }
    });
  }
  function isMirrorAvailable(m) {
    const f = failures.get(m.url);
    return !f || !f.until || f.until < Date.now();
  }
  function markFailure(url) {
    const f = failures.get(url) || { count: 0, until: 0 };
    f.count++;
    f.until = Date.now() + COOLDOWN;   /* 仅用于设置页红点提示；不再阻止该镜像被尝试 */
    failures.set(url, f);
  }
  function markSuccess(url) { failures.delete(url); }

  function cmpVersion(a, b) {
    const pa = String(a || '0').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    const pb = String(b || '0').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  function isNewer(manifest) {
    if (!manifest) return false;
    if (manifest.code && localCode > 0) return Number(manifest.code) > localCode;
    return cmpVersion(manifest.version, localVersion) > 0;
  }
  /* 清单是否「不旧于当前版本」：旧于当前版本的多半是 CDN/代理缓存了历史清单 */
  function manifestFresh(manifest) {
    if (!validManifest(manifest)) return false;
    if (manifest.code && localCode > 0) return Number(manifest.code) >= localCode;
    return cmpVersion(manifest.version, localVersion) >= 0;
  }
  function manifestRank(manifest) {
    const c = Number(manifest && manifest.code);
    if (c) return c;
    return String((manifest && manifest.version) || '0').replace(/^v/, '').split(/[.-]/)
      .reduce((n, x) => n * 1000 + (parseInt(x, 10) || 0), 0);
  }
  async function fetchText(url, timeout) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout || TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } finally { clearTimeout(timer); }
  }
  /* 实测镜像是否真的能出数据：GET 读首块后立即取消。
   * 有的镜像会很快回 200/206 头但正文卡住（HEAD 查不出来），所以必须读到第一块字节才算可用。 */
  async function probeMirror(url) {
    const timeout = Number(CFG.probeTimeout) > 0 ? Number(CFG.probeTimeout) : PROBE_TIMEOUT;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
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
        const buf = await res.arrayBuffer();
        if (!buf || !buf.byteLength) throw new Error('无数据');
      }
      return { ok: true, ms: Date.now() - t0 };
    } catch (e) {
      return { ok: false, ms: Date.now() - t0, error: (e && e.message) || String(e) };
    } finally { clearTimeout(timer); }
  }
  function validManifest(data) {
    return data && data.version && data.apk && data.apk.name && data.apk.sha256;
  }

  /* 忽略提醒按「版本」记忆：忽略 2.1.0 后 2.2.0 出现时横幅会再次提示。
   * 旧版只存 '1'（不区分版本），init 时会迁移清除，避免历史忽略把以后所有新版本也一并屏蔽。 */
  function isDismissed() {
    if (!current) return false;
    return store.get(LS_DISMISS, '') === String(current.version);
  }

  async function check(silent) {
    if (silent && (status.state === 'downloading' || status.state === 'done')) return current;
    if (checking) return checking;
    if (!silent) {
      /* 用户主动点「检查更新」或顶栏版本角标：清掉历史清单缓存与镜像冷却，强制联网核对 */
      store.remove(LS_CACHE);
      failures.clear();
    }
    checking = doCheck(silent);
    try { return await checking; } finally { checking = null; }
  }

  async function doCheck(silent) {
    /* 下载（含测速选线）进行中时不打断：否则会把状态改回 checking/available，进度条随之卡住 */
    if (status.state === 'downloading') {
      if (!silent && global.U) global.U.toast('正在下载更新，请稍候');
      return current;
    }
    if (!configured()) {
      status = { state: 'idle', mirror: '', percent: 0, message: '请先填写 GitHub 仓库（owner/repo）' };
      render(); return null;
    }
    status = { state: 'checking', mirror: '', percent: 0, message: '正在通过 GitHub 镜像检查版本…' };
    render();
    let got = null;
    try { got = await fetchManifest(); } catch (_) {}
    let manifest = got && got.manifest && !got.stale ? got.manifest : null;
    const staleGot = got && got.stale ? got.manifest : null;
    let used = got && got.source && !got.stale ? got.source : '';
    let fromCache = false;
    if (manifest) {
      saveManifestCache(manifest);
    } else {
      const cached = readManifestCache();
      if (cached && isNewer(cached)) { manifest = cached; used = '本地缓存'; fromCache = true; }
    }
    if (!manifest) {
      status = { state: 'error', mirror: '', percent: 0,
        message: staleGot
          ? `版本清单来源返回旧版本 v${staleGot.version}（本机 v${localVersion.replace(/^v/, '')}，CDN 缓存未刷新），请稍后重试`
          : '暂时无法获取版本清单（离线或镜像不可用）' };
      render();
      if (!silent && global.U) global.U.toast(staleGot ? '版本清单缓存未刷新，请稍后重试' : '无法获取版本清单');
      return null;
    }
    manifest._source = used;
    current = manifest;
    lastCheckAt = Date.now();
    store.set(LS_LAST, String(lastCheckAt));
    const newer = isNewer(manifest);
    const hhmm = new Date().toTimeString().slice(0, 5);
    if (newer && pendingReady && String(manifest.version) === String(pendingReady)) {
      /* 已下载待安装的就是这个版本：保留「继续安装」，不退回「下载并安装」 */
      status = {
        state: 'ready-install', mirror: '', percent: 100,
        message: '安装包已下载并校验通过，可继续安装（如系统未允许安装未知应用，请先开启授权）'
      };
    } else {
      if (!newer) pendingReady = '';
      status = {
        state: newer ? 'available' : 'latest', mirror: '', percent: 0,
        message: newer ? `发现新版本 v${manifest.version}${fromCache ? '（离线缓存）' : ''}` : `当前已是最新版本 v${localVersion.replace(/^v/, '')}（${hhmm} 已联网核对）`
      };
    }
    render();
    /* 自动下载只发生在启动静默检查且用户开了自动更新时；
     * 手动点「检查更新」后按钮变为「下载并安装」，由用户确认后再下载。 */
    if (newer && silent && autoEnabled()) {
      setTimeout(() => { if (status.state === 'available') download(silent); }, 400);
    }
    if (!silent && global.U) global.U.toast(status.message);
    return manifest;
  }

  async function orderedMirrors() {
    const list = getMirrors().filter(m => m && m.url);
    if (!list.length) return [];
    const results = await Promise.all(list.map(async m => {
      const url = expand(m.url, current);
      const p = await probeMirror(url);
      if (p.ok) markSuccess(m.url); else markFailure(m.url);
      return { name: m.name, url, ok: p.ok, ms: p.ms };
    }));
    const good = results.filter(x => x.ok).sort((a, b) => a.ms - b.ms);
    const bad = results.filter(x => !x.ok);
    /* 探测失败的镜像不剔除，排在后面仍作为兜底尝试，避免全部探测慢时直接报「没有可用镜像」 */
    return [...good, ...bad].map(x => ({ name: x.name, url: x.url }));
  }
  async function sha256(buffer) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function installCached() {
    const np = native();
    if (!np || typeof np.installCached !== 'function') return global.U && global.U.toast('当前环境不支持');
    if (status.state === 'downloading') return;
    status = { state: 'downloading', mirror: '', percent: 100, message: '正在调起系统安装…' };
    render();
    try {
      await np.installCached();
      pendingReady = '';
      status = { state: 'done', mirror: '', percent: 100, message: '已调起系统安装' };
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (msg.includes('INSTALL_BLOCKED::')) pendingReady = String((current && current.version) || '');
      status = msg.includes('INSTALL_BLOCKED::')
        ? { state: 'ready-install', mirror: '', percent: 100, message: '仍未授权：请在系统设置中开启「允许安装未知应用」后，再点「继续安装」' }
        : { state: 'error', mirror: '', percent: 0, message: '安装失败：' + msg };
    }
    render();
  }

  /* 原生下载进度双通道：事件回调 + 定时轮询 getDownloadProgress。
   * 事件在 WebView 里偶发收不到时会表现为进度条停在 0%，轮询保证进度条始终能走。
   * 只增量更新进度条节点（不重建整个设置页），避免每次回调把页面重绘/滚动位置冲掉。 */
  function stopProgressWatch() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  }
  function renderProgress() {
    const pctEl = document.getElementById('upd-pct');
    const barEl = document.getElementById('upd-bar');
    const msgEl = document.getElementById('upd-msg');
    if (pctEl && barEl) {
      pctEl.textContent = status.percent + '%';
      barEl.style.width = status.percent + '%';
      if (msgEl) msgEl.textContent = (status.message || '') + (status.mirror ? ' · ' + status.mirror : '');
      /* 顶栏角标 / 横幅按钮 / 主按钮同步显示百分比与底色填充 */
      renderBadge();
      syncMainBtn();
      syncBannerProgress();
      return;
    }
    render();
  }
  function applyPercent(v) {
    if (status.state !== 'downloading' || typeof v !== 'number' || !isFinite(v) || v < 0) return;
    const pct = Math.min(99, Math.max(status.percent, Math.floor(v)));
    if (pct !== status.percent) { status.percent = pct; renderProgress(); }
  }
  function startProgressWatch(np) {
    stopProgressWatch();
    if (!np || typeof np.getDownloadProgress !== 'function') return;
    progressTimer = setInterval(async () => {
      if (status.state !== 'downloading') { stopProgressWatch(); return; }
      try {
        const r = await np.getDownloadProgress();
        if (r && status.state === 'downloading') applyPercent(r.percent);
      } catch (_) {}
    }, 400);
  }

  async function download(auto) {
    if (status.state === 'downloading') return;
    if (!current) return global.U && global.U.toast('请先检查更新');
    pendingReady = '';
    /* 立即进入下载态并提示测速，点击后不再有「没反应」的空窗 */
    status = { state: 'downloading', mirror: '', percent: 0, message: '正在测速并选择下载线路…' };
    render();
    const mirrors = await orderedMirrors();
    if (!mirrors.length) {
      status = { state: 'error', mirror: '', percent: 0, message: '没有可用的下载镜像，请检查或添加镜像地址' };
      render(); return;
    }
    const np = native();
    if (np && typeof np.downloadAndInstall === 'function') {
      status = { state: 'downloading', mirror: mirrors[0].name, percent: 0,
        message: auto ? '发现新版本，正在通过 GitHub 镜像下载…' : '正在通过 GitHub 镜像下载…' };
      render();
      startProgressWatch(np);
      try {
        await np.downloadAndInstall({
          urls: mirrors.map(m => m.url), sha256: current.apk.sha256,
          size: Number(current.apk.size) || 0, fileName: current.apk.name, version: current.version
        });
        pendingReady = '';
        status = { state: 'done', mirror: '', percent: 100, message: '下载校验通过，已调起系统安装' };
        render();
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (msg.includes('INSTALL_BLOCKED::')) pendingReady = String((current && current.version) || '');
        status = msg.includes('INSTALL_BLOCKED::')
          ? { state: 'ready-install', mirror: '', percent: 100,
              message: '安装包已下载并校验通过，但系统未允许本应用安装应用。请在弹出的设置页开启「允许安装未知应用」后返回，点击「继续安装」' }
          : { state: 'error', mirror: '', percent: 0, message: '升级失败：' + msg };
        render();
      } finally {
        stopProgressWatch();
      }
      return;
    }
    let lastErr = '';
    for (const m of mirrors) {
      status = { state: 'downloading', mirror: m.name, percent: 0, message: '正在从 ' + m.name + ' 下载…' };
      render();
      try {
        const res = await fetch(m.url, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const total = Number(res.headers.get('content-length')) || current.apk.size || 0;
        const reader = res.body.getReader();
        const chunks = []; let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value); received += value.length;
          if (total) { status.percent = Math.min(99, Math.round(received / total * 100)); render(); }
        }
        const buf = new Uint8Array(received);
        let off = 0; for (const c of chunks) { buf.set(c, off); off += c.length; }
        const hash = await sha256(buf.buffer);
        if (hash.toLowerCase() !== String(current.apk.sha256).toLowerCase()) throw new Error('校验失败（SHA-256 不匹配）');
        if (current.apk.size && received !== current.apk.size) throw new Error('文件大小不符');
        markSuccess(m.url);
        saveBlob(new Blob([buf], { type: 'application/vnd.android.package-archive' }), current.apk.name);
        pendingReady = '';
        status = { state: 'done', mirror: m.name, percent: 100, message: `下载校验通过（${m.name}），已保存 ${current.apk.name}` };
        render();
        if (global.U) global.U.toast('下载完成：' + current.apk.name);
        return;
      } catch (e) {
        lastErr = e.message || String(e);
        markFailure(m.url);
      }
    }
    status = { state: 'error', mirror: '', percent: 0, message: '所有镜像均失败：' + lastErr };
    render();
  }

  function syncBannerProgress() {
    const go = document.querySelector('#update-banner [data-upd="go"]');
    if (!go) return;
    const dl = status.state === 'downloading';
    const pct = Math.max(0, Math.min(100, Math.round(Number(status.percent) || 0)));
    go.classList.toggle('progressing', dl);
    if (dl) {
      go.textContent = `下载中 ${pct}%`;
      go.style.setProperty('--upd-p', pct + '%');
    } else {
      go.textContent = status.state === 'ready-install' ? '继续安装' : '立即更新';
      go.style.removeProperty('--upd-p');
    }
    go.onclick = () => {
      if (status.state === 'downloading') return;
      if (status.state === 'ready-install') installCached(); else download(false);
    };
  }
  function renderBanner() {
    const el = document.getElementById('update-banner');
    if (!el) return;
    if (!isNewer(current) || isDismissed()) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="upd-banner"><span>发现新版本 <b>v${esc(current.version)}</b></span>
      <span class="upd-banner-actions"><button data-upd="go">立即更新</button><button data-upd="close" title="忽略此版本">✕</button></span></div>`;
    syncBannerProgress();
    el.querySelector('[data-upd="close"]').onclick = () => { store.set(LS_DISMISS, String(current.version)); renderBanner(); renderBadge(); };
  }

  function renderBadge() {
    const el = document.getElementById('ver-badge');
    const local = localVersion.replace(/^v/, '');
    const checking = status.state === 'checking';
    const dl = status.state === 'downloading';
    const waiting = status.state === 'done' || status.state === 'ready-install';
    const pct = Math.max(0, Math.min(100, Math.round(Number(status.percent) || 0)));
    const hasUpdate = isNewer(current) && !isDismissed();
    if (el) {
      if (dl) {
        el.textContent = `下载 ${pct}%`;
        el.style.setProperty('--upd-p', pct + '%');
      } else {
        el.textContent = checking ? '检查中…' : waiting ? '待安装' : 'v' + local;
        el.style.removeProperty('--upd-p');
      }
      el.classList.toggle('checking', checking);
      el.classList.toggle('updating', dl);
      el.classList.toggle('done', waiting);
      el.classList.toggle('has-update', hasUpdate && !dl && !waiting);
      el.title = dl ? `正在下载 v${(current && current.version) || ''}（${pct}%），点击查看进度`
        : checking ? '正在检查更新'
        : waiting ? '安装包已就绪，点击查看安装'
        : hasUpdate ? `发现新版本 v${current.version}，点击检查并更新` : `当前 v${local}，点击检查更新`;
    }
    const hero = document.getElementById('set-hero-ver');
    if (hero) {
      hero.classList.toggle('has-update', hasUpdate && !waiting);
      hero.classList.toggle('updating', dl);
      hero.textContent = dl ? `正在下载 v${(current && current.version) || ''} · ${pct}%`
        : waiting ? `v${local} · 安装包待安装`
        : hasUpdate ? `发现新版本 v${current.version} · 点击更新` : `v${local} · 点击检查更新`;
      if (dl) hero.style.setProperty('--upd-p', pct + '%'); else hero.style.removeProperty('--upd-p');
    }
  }

  /* 主按钮单一入口（关于与更新卡右侧）：
   * 初始「检查更新」→ 检查中发现新版本变「下载并安装」→ 下载中显示百分比与底色填充 → 待安装变「继续安装」→ 完成后回到「检查更新」。
   * 发现新版本/待安装时主按钮不再是「检查更新」，「重新检查」由下方常驻次按钮提供（见 syncRecheck）。 */
  function syncMainBtn() {
    const el = document.getElementById('upd-check');
    if (!el) return;
    const newer = isNewer(current);
    const dl = status.state === 'downloading';
    const pct = Math.max(0, Math.min(100, Math.round(Number(status.percent) || 0)));
    let label, act, title;
    if (status.state === 'checking') {
      label = '检查中…'; title = '正在检查更新';
      act = () => global.U && global.U.toast('正在检查更新…');
    } else if (dl) {
      label = `下载中 ${pct}%`; title = status.message || '正在下载';
      act = () => global.U && global.U.toast(status.message || '正在下载更新…');
    } else if (status.state === 'ready-install') {
      label = '继续安装'; title = '安装已下载并校验通过的更新包';
      act = () => installCached();
    } else if (status.state === 'done') {
      label = '检查更新'; title = '点击检查更新';
      act = () => check(false);
    } else if (newer) {
      label = '下载并安装'; title = `下载并安装 v${(current && current.version) || ''}`;
      act = () => download(false);
    } else {
      label = '检查更新'; title = '点击检查更新';
      act = () => check(false);
    }
    el.textContent = label;
    el.title = title;
    el.classList.toggle('busy', status.state === 'checking' || dl);
    el.classList.toggle('progressing', dl);
    if (dl) el.style.setProperty('--upd-p', pct + '%'); else el.style.removeProperty('--upd-p');
    el.onclick = act;
  }

  /* 常驻「重新检查」次按钮：无论主按钮当前是「下载并安装 / 继续安装 / 检查更新」，都能强制联网重查；
   * 只由用户点击触发，不做后台静默复查。 */
  function syncRecheck() {
    const btn = document.getElementById('upd-recheck');
    const last = document.getElementById('upd-last-check');
    if (last) {
      if (lastCheckAt) {
        const d = new Date(lastCheckAt);
        last.textContent = `上次检查 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      } else last.textContent = '尚未检查';
    }
    if (!btn) return;
    const blocked = status.state === 'checking' || status.state === 'downloading';
    btn.disabled = blocked;
    btn.classList.toggle('disabled', blocked);
    btn.textContent = status.state === 'checking' ? '检查中…' : '重新检查';
    btn.title = status.state === 'downloading' ? '正在下载更新，下载完成后可重新检查' : '强制联网重新检查是否有更新版本';
    btn.onclick = () => {
      if (status.state === 'checking' || status.state === 'downloading') return;
      check(false);
    };
  }

  /* 关于与更新卡：approw 常驻（版本号 + 单一主按钮），updater-body 只在有内容时出现
   * （新版本说明 / 下载进度条 / 错误信息），平时不占屏；镜像与更新源收进「高级设置」折叠。 */
  function render() {
    renderBadge();
    renderBanner();
    syncMainBtn();
    syncRecheck();
    const body = document.getElementById('updater-body');
    if (!body) return;
    const local = localVersion.replace(/^v/, '');
    const newer = isNewer(current);
    const source = current ? (current._source || '').replace(/^https?:\/\//, '').split(/[/?]/)[0] : '';
    const statusEl = document.getElementById('upd-status-text');
    if (statusEl) {
      const txt = status.state === 'checking' ? '检查中…'
        : status.state === 'downloading' ? `下载中 ${status.percent}%`
        : status.state === 'done' ? '已下载'
        : status.state === 'ready-install' ? '待安装'
        : status.state === 'error' ? (newer ? '下载失败' : '检查失败')
        : newer ? `新版本 v${current && current.version}` : (status.message || '未检查');
      statusEl.textContent = txt;
      statusEl.classList.toggle('has-update', newer && !isDismissed());
    }
    let html = '';
    if (current && newer) {
      html += `<div class="upd-card"><div class="upd-card-head"><b>发现新版本 v${esc(current.version)}</b>
        ${source ? `<small>${esc(source)}</small>` : ''}</div>
        ${current.notes ? `<p class="muted small">${esc(current.notes).replace(/\n/g, '<br>')}</p>` : ''}</div>`;
    }
    if (status.state === 'downloading') {
      html += `<div class="upd-row"><span id="upd-msg">${esc(status.message)}${status.mirror ? ' · ' + esc(status.mirror) : ''}</span><b id="upd-pct">${status.percent}%</b></div>
        <div class="upd-progress"><div id="upd-bar" style="width:${status.percent}%"></div></div>`;
    } else if (status.state === 'error' || status.state === 'ready-install') {
      html += `<p class="muted small">${esc(status.message)}</p>`;
    }

    const mirrors = getMirrors();
    html += `<details class="set-fold upd-adv" id="upd-adv">
      <summary><span>高级设置</span><small>下载镜像 · 更新源</small><i class="chev"></i></summary>
      <p class="muted small">APK 只走 GitHub 镜像下载，不走 github.com 直链；镜像自动测速切换并校验 SHA-256。</p>
      <label class="check-line"><input type="checkbox" id="upd-auto" ${autoEnabled() ? 'checked' : ''}><span>自动检查并下载新版本</span></label>
      <div class="mirror-list">${mirrors.map((m, i) =>
        `<div class="mirror-item"><i class="${isMirrorAvailable(m) ? '' : 'bad'}"></i><span title="${esc(m.url)}">${esc(m.name || '镜像')} · ${esc(m.url)}</span><button data-del="${i}" title="移除">✕</button></div>`
      ).join('')}</div>
      <label class="label">添加镜像模板</label><input class="input" id="upd-mirror-url" placeholder="https://镜像域名/https://github.com/{repo}/releases/download/v{version}/{file}">
      <button class="btn outline sm" id="upd-mirror-add" style="margin-top:6px">添加镜像</button>
      <label class="label">GitHub 仓库（owner/repo）</label><input class="input" id="upd-repo" value="${esc(repo())}" placeholder="OblivionCH/yunyu-signin">
      <button class="btn outline sm" id="upd-repo-save" style="margin-top:6px">保存仓库</button>
      <p class="muted small">占位符：{repo} {version} {tag} {file}</p></details>`;
    body.innerHTML = html;

    const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
    const auto = document.getElementById('upd-auto');
    if (auto) auto.onchange = () => store.set(LS_AUTO, auto.checked ? '1' : '0');
    bind('upd-mirror-add', () => {
      const url = document.getElementById('upd-mirror-url').value.trim();
      if (!/^https?:\/\//i.test(url) || /^https?:\/\/github\.com\//i.test(url)) {
        return global.U && global.U.toast('请输入镜像地址（不支持 GitHub 直链）');
      }
      const list = getMirrors();
      list.push({ name: '自定义镜像 ' + (list.length + 1), url });
      saveMirrors(list); render();
      if (global.U) global.U.toast('已添加镜像');
    });
    body.querySelectorAll('button[data-del]').forEach(b => {
      b.onclick = () => { const list = getMirrors(); list.splice(Number(b.dataset.del), 1); saveMirrors(list); render(); };
    });
    bind('upd-repo-save', () => {
      const r = document.getElementById('upd-repo').value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '');
      if (!/^[^/]+\/[^/]+$/.test(r)) return global.U && global.U.toast('格式：owner/repo');
      store.set(LS_REPO, r);
      store.set(LS_MANIFEST, rawManifest());
      render(); check(true);
      if (global.U) global.U.toast('已更新 GitHub 仓库：' + r);
    });
  }

  global.Updater = {
    async init() {
      /* 迁移旧版「忽略」标记（'1' 不区分版本），避免它继续屏蔽后续新版本提示 */
      if (store.get(LS_DISMISS, '') === '1') store.set(LS_DISMISS, '');
      lastCheckAt = Number(store.get(LS_LAST, '0')) || 0;
      /* 内置镜像列表升级：老设备若保存的仍是旧默认三镜像（未手动改过），改用新默认列表 */
      const savedMirrors = store.getJSON(LS_MIRRORS, null);
      if (Array.isArray(savedMirrors) && savedMirrors.length === OLD_DEFAULT_MIRROR_URLS.length &&
          savedMirrors.every((m, i) => m && m.url === OLD_DEFAULT_MIRROR_URLS[i])) {
        try { localStorage.removeItem(LS_MIRRORS); } catch (_) {}
      }
      const np = native();
      if (np && typeof np.getVersion === 'function') {
        try {
          const v = await np.getVersion();
          if (v && v.version) { localVersion = v.version; localCode = Number(v.code) || 0; nativeVersionLoaded = true; }
        } catch (_) {}
      }
      if (np && !progressBound && typeof np.addListener === 'function') {
        progressBound = true;
        try {
          np.addListener('downloadProgress', d => {
            if (status.state === 'downloading' && d && typeof d.percent === 'number') applyPercent(d.percent);
          });
        } catch (_) {}
      }
      /* 授权返回后续装：用户从系统「允许安装未知应用」页返回时，若已授权则自动接着安装，
       * 不用再手动点一次「继续安装」；未授权则保持 ready-install 状态等用户操作。 */
      if (!resumeBound) {
        resumeBound = true;
        const onResume = async () => {
          if (status.state !== 'ready-install') return;
          const p = native();
          if (!p || typeof p.canInstall !== 'function') return;
          try {
            const r = await p.canInstall();
            if (r && r.allowed && status.state === 'ready-install') installCached();
          } catch (_) {}
        };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') onResume(); });
        const appPlugin = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.App;
        if (appPlugin && typeof appPlugin.addListener === 'function') {
          try { appPlugin.addListener('resume', onResume); } catch (_) {}
        }
      }
      render();
      if (CFG.checkOnStart && configured()) setTimeout(() => check(true), 1200);
    },
    render, renderBadge, check, download, installCached, getMirrors,
    localVersion() { return localVersion.replace(/^v/, ''); },
    hasUpdate() { return isNewer(current); },
    latestVersion() { return current && current.version ? current.version : ''; },
    getStatus() { return status; },
    _debugSet(st, manifest) {
      status = st;
      if (manifest && manifest.version) current = manifest;
      if (st && st.state === 'ready-install' && current) pendingReady = String(current.version);
      else if (st && (st.state === 'available' || st.state === 'latest' || st.state === 'idle' || st.state === 'error')) pendingReady = '';
      render();
    }
  };
})(window);
