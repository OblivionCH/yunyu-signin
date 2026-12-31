/* 坚果云 WebDAV 共享盘：加密整班签到快照 → 存入共享目录；其他老师只读拉取查看。
 * 所有老师共用同一账号/目录（凭证由构建时注入的 web/share.config.js 提供，老师不登录坚果云）。
 * 数据文件为 AES-GCM 密文封套 { v:1, alg:'A256GCM', iv:'<base64 12B>', ct:'<base64>' }；
 * 密钥由配置中的 key（缺省用应用密码）经 HKDF-SHA256 派生；AAD 固定 'yunyu-share:v1|class'。
 * 写入只在老师点击「存入共享盘」时触发（不自动后台写）；读取为只读缓存，按 ETag 判断是否重下。 */
window.SHARE = (() => {
  const DEFAULT_DAV = 'https://dav.jianguoyun.com/dav/yunyu-signin/';
  const AAD = new TextEncoder().encode('yunyu-share:v1|class');
  const enc = new TextEncoder(), dec = new TextDecoder();
  const KEY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

  function mkErr(code, message, status) {
    const e = new Error(message || code);
    e.code = code;
    if (status != null) e.status = status;
    return e;
  }
  function errText(e) { return (e && e.message) || String(e || '未知错误'); }

  /* 每次现读 window.SHARE_CONFIG：便于测试注入，也保证配置为空时随时禁用共享功能 */
  function cfg() {
    const c = window.SHARE_CONFIG;
    if (!c || !c.dav || !c.user || !c.pass) return null;
    const dav = String(c.dav).trim();
    return { dav: dav.endsWith('/') ? dav : dav + '/', user: String(c.user).trim(), pass: String(c.pass), key: c.key ? String(c.key) : '' };
  }
  const configured = () => !!cfg();

  /* ---------- 字节 / Base64 ---------- */
  function b64Of(bytes) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function bytesOfB64(b64) {
    const s = atob(String(b64 || ''));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  /* ---------- 加密层（AES-GCM 256） ----------
   * 班级快照与课程清单共用同一把派生密钥，用不同 AAD 隔离：
   *   'yunyu-share:v1|class'        班级签到快照（.dat）
   *   'yunyu-share:v1|course-plan'  课程计划清单（courses/plan.dat）
   *   'yunyu-share:v1|course-asset|<path>'  课程资料文件（二进制封套，绑定路径） */
  let keyCache = null, keyRaw = '';
  async function aesKey() {
    const c = cfg();
    if (!c) throw mkErr('NOCONFIG', '未配置共享盘凭证');
    const raw = c.key || c.pass;
    if (keyCache && keyRaw === raw) return keyCache;
    if (!(window.crypto && crypto.subtle)) throw mkErr('NOCRYPTO', '当前环境不支持本地加密，无法使用共享盘');
    const base = await crypto.subtle.importKey('raw', enc.encode(raw), 'HKDF', false, ['deriveKey']);
    keyCache = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('yunyu-share:v1'), info: enc.encode('yunyu-share:aes-gcm-256') },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    keyRaw = raw;
    return keyCache;
  }
  async function encryptAs(obj, aadStr) {
    const key = await aesKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const pt = enc.encode(JSON.stringify(obj));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aadStr) }, key, pt));
    return { v: 1, alg: 'A256GCM', iv: b64Of(iv), ct: b64Of(ct) };
  }
  async function decryptAs(env, aadStr, expectKind) {
    try {
      if (!env || typeof env !== 'object' || env.v !== 1 || env.alg !== 'A256GCM' || !env.iv || !env.ct) throw new Error('bad envelope');
      const key = await aesKey();
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytesOfB64(env.iv), additionalData: enc.encode(aadStr) }, key, bytesOfB64(env.ct));
      const obj = JSON.parse(dec.decode(pt));
      if (!obj || (expectKind && obj.kind !== expectKind)) throw new Error('bad payload');
      return obj;
    } catch (e) {
      if (e && e.code === 'NOCONFIG') throw e;
      throw mkErr('DECRYPT', '文件解密失败（密钥不匹配或文件损坏）');
    }
  }
  const encrypt = obj => encryptAs(obj, 'yunyu-share:v1|class');
  const decrypt = env => decryptAs(env, 'yunyu-share:v1|class', 'class');
  /* 二进制资产封套：magic "YSC1"(4B) + 版本(1B) + iv(12B) + 密文（AAD 绑定文件路径） */
  const ASSET_MAGIC = [0x59, 0x53, 0x43, 0x31];
  async function encryptBytes(bytes, path) {
    const key = await aesKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('yunyu-share:v1|course-asset|' + String(path || '')) }, key, bytes));
    const out = new Uint8Array(4 + 1 + 12 + ct.length);
    out.set(ASSET_MAGIC, 0); out[4] = 1; out.set(iv, 5); out.set(ct, 17);
    return out;
  }
  async function decryptBytes(u8, path) {
    try {
      const b = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8 || []);
      if (b.length < 18 || b[0] !== 0x59 || b[1] !== 0x53 || b[2] !== 0x43 || b[3] !== 0x31 || b[4] !== 1) throw new Error('bad asset envelope');
      const key = await aesKey();
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(5, 17), additionalData: enc.encode('yunyu-share:v1|course-asset|' + String(path || '')) }, key, b.subarray(17));
      return new Uint8Array(pt);
    } catch (e) {
      if (e && e.code === 'NOCONFIG') throw e;
      if (e && e.code === 'NOCRYPTO') throw e;
      throw mkErr('DECRYPT', '文件解密失败（密钥不匹配、路径不符或文件损坏）');
    }
  }

  /* ---------- HTTP 传输：APK 内走原生 OkHttp，浏览器回退 fetch（仅便于测试注入） ---------- */
  const isNative = () => {
    const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
    return !!(np && typeof np.davRequest === 'function');
  };
  async function rawHttp(o) {
    const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
    if (np && typeof np.davRequest === 'function') {
      try {
        const r = await np.davRequest({ method: o.method, url: o.url, headers: o.headers || {}, bodyB64: o.bodyB64 || '', timeoutMs: o.timeoutMs || 15000 });
        return { status: (r && r.status) | 0, headers: (r && r.headers) || {}, bodyB64: (r && r.bodyB64) || '' };
      } catch (e) {
        throw mkErr('NET', '网络异常，请检查网络后重试');
      }
    }
    if (typeof fetch !== 'function') throw mkErr('NET', '当前环境不支持网络请求');
    let res;
    try {
      res = await fetch(o.url, { method: o.method, headers: o.headers || {}, body: o.bodyB64 ? bytesOfB64(o.bodyB64) : undefined });
    } catch (e) {
      throw mkErr('NET', '当前是浏览器预览，共享盘需在 APK 内使用');
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return {
      status: res.status,
      headers: { etag: res.headers.get('etag') || '', lastModified: res.headers.get('last-modified') || '', contentLength: res.headers.get('content-length') || '' },
      bodyB64: buf.length ? b64Of(buf) : ''
    };
  }
  let api = null;   /* 供 SHARE.http 被测试替换 */
  async function http(o) { return api.http(o); }

  const OK_STATUS = { MKCOL: [200, 201, 204, 405, 409], PROPFIND: [200, 207], PUT: [200, 201, 204], GET: [200], DELETE: [200, 204, 404] };
  const encPath = p => String(p || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  function statusErr(method, status) {
    if (status === 401) return mkErr('AUTH', '账号或应用密码错误，请联系维护者', status);
    if (status === 403) return mkErr('AUTH', '共享盘无权限访问', status);
    if (status === 404) return mkErr('NOTFOUND', '共享目录或文件不存在（404）', status);
    if (status === 412) return mkErr('CONFLICT', '共享文件已被其他设备更新（412），需要合并后再保存', status);
    if (status === 429 || status === 507) return mkErr('QUOTA', '共享盘流量或请求次数受限，请稍后再试', status);
    if (status >= 500) return mkErr('SERVER', `共享盘服务异常（${status}），请稍后重试`, status);
    return mkErr('HTTP', `共享盘请求失败（${method} ${status}）`, status);
  }
  async function request(method, file, opts = {}) {
    const c = cfg();
    if (!c) throw mkErr('NOCONFIG', '未配置共享盘凭证');
    const url = opts.dir ? c.dav : (c.dav + encPath(file));
    const headers = Object.assign({ Authorization: 'Basic ' + b64Of(enc.encode(c.user + ':' + c.pass)) }, opts.headers || {});
    const bodyB64 = opts.body ? b64Of(opts.body) : '';
    let res;
    try { res = await http({ method, url, headers, bodyB64, timeoutMs: opts.timeoutMs || 15000 }); }
    catch (e) {
      if (e && e.code) throw e;
      throw mkErr('NET', '网络异常，请检查网络后重试');
    }
    if (!res) throw mkErr('NET', '共享盘无响应，请稍后重试');
    const ok = OK_STATUS[method] || [200, 201, 204];
    if (!ok.includes(res.status)) throw statusErr(method, res.status);
    return res;
  }

  /* PROPFIND 207 Multistatus：按 DAV: 命名空间取 href / getlastmodified / getetag / getcontentlength / resourcetype，
   * 只保留目录下的 .dat 文件（过滤目录自身与集合），href 末段 decodeURIComponent 得中文文件名 */
  function parsePropfind(xml) {
    const doc = new DOMParser().parseFromString(xml || '', 'application/xml');
    if (!doc || doc.getElementsByTagName('parsererror').length) throw mkErr('PARSE', '共享盘目录数据解析失败');
    const resps = Array.from(doc.getElementsByTagNameNS('DAV:', 'response'));
    const out = [];
    resps.forEach(r => {
      const hrefEl = r.getElementsByTagNameNS('DAV:', 'href')[0];
      if (!hrefEl) return;
      const href = (hrefEl.textContent || '').trim();
      if (!href || /\/$/.test(href)) return;
      const rt = r.getElementsByTagNameNS('DAV:', 'resourcetype')[0];
      if (rt && rt.getElementsByTagNameNS('DAV:', 'collection').length) return;
      const rawSeg = href.split('/').pop() || '';
      let name = rawSeg;
      try { name = decodeURIComponent(rawSeg); } catch (_) {}
      if (!name || !/\.dat$/i.test(name)) return;
      const etagEl = r.getElementsByTagNameNS('DAV:', 'getetag')[0];
      const lmEl = r.getElementsByTagNameNS('DAV:', 'getlastmodified')[0];
      const lenEl = r.getElementsByTagNameNS('DAV:', 'getcontentlength')[0];
      const etag = etagEl ? String(etagEl.textContent || '').trim().replace(/^"|"$/g, '') : '';
      const lmTxt = lmEl ? String(lmEl.textContent || '').trim() : '';
      const lm = lmTxt ? Date.parse(lmTxt) : NaN;
      const size = lenEl ? Number(String(lenEl.textContent || '').trim()) || 0 : 0;
      out.push({ file: name, lastModified: isNaN(lm) ? 0 : lm, etag, size });
    });
    return out;
  }

  /* 单文件 PROPFIND（Depth:0）：返回 etag（去掉引号后的裸值）、大小、修改时间与是否目录 */
  function parsePropfindOne(xml) {
    const doc = new DOMParser().parseFromString(xml || '', 'application/xml');
    if (!doc || doc.getElementsByTagName('parsererror').length) throw mkErr('PARSE', '共享盘目录数据解析失败');
    const r = doc.getElementsByTagNameNS('DAV:', 'response')[0];
    if (!r) return null;
    const etagEl = r.getElementsByTagNameNS('DAV:', 'getetag')[0];
    const lmEl = r.getElementsByTagNameNS('DAV:', 'getlastmodified')[0];
    const lenEl = r.getElementsByTagNameNS('DAV:', 'getcontentlength')[0];
    const rt = r.getElementsByTagNameNS('DAV:', 'resourcetype')[0];
    const etag = etagEl ? String(etagEl.textContent || '').trim().replace(/^W\//, '').replace(/^"|"$/g, '') : '';
    const lmTxt = lmEl ? String(lmEl.textContent || '').trim() : '';
    const lm = lmTxt ? Date.parse(lmTxt) : NaN;
    const size = lenEl ? Number(String(lenEl.textContent || '').trim()) || 0 : 0;
    return { etag, lastModified: isNaN(lm) ? 0 : lm, size, isDir: !!(rt && rt.getElementsByTagNameNS('DAV:', 'collection').length) };
  }

  const dav = {
    async list() {
      const res = await request('PROPFIND', '', { dir: true, headers: { Depth: '1' } });
      const xml = res.bodyB64 ? dec.decode(bytesOfB64(res.bodyB64)) : '';
      return parsePropfind(xml);
    },
    /* 按路径 PUT（支持 courses/s/l2/... 这种嵌套路径，逐段编码）；可带条件头。
     * 返回 { status, etag }；412 等非成功状态按 statusErr 抛错（e.code='CONFLICT'）。 */
    async putPath(path, bytes, opts = {}) {
      const headers = Object.assign({ 'Content-Type': 'application/octet-stream' }, opts.headers || {});
      const res = await request('PUT', path, { headers, body: bytes, timeoutMs: opts.timeoutMs || 20000 });
      const et = String((res.headers && (res.headers.etag || res.headers.ETag)) || '').replace(/^"|"$/g, '');
      return { status: res.status, etag: et };
    },
    async put(file, bytes, headers) {
      return dav.putPath(file, bytes, headers ? { headers } : {});
    },
    async getPath(path, opts = {}) {
      const res = await request('GET', path, { timeoutMs: opts.timeoutMs || 20000 });
      return bytesOfB64(res.bodyB64 || '');
    },
    async get(file) { return dav.getPath(file); },
    async delPath(path) { await request('DELETE', path, {}); },
    async del(file) { return dav.delPath(file); },
    async statPath(path) {
      let res;
      try { res = await request('PROPFIND', path, { headers: { Depth: '0' } }); }
      catch (e) { if (e && e.code === 'NOTFOUND') return { exists: false, etag: '', size: 0, lastModified: 0, isDir: false }; throw e; }
      const xml = res.bodyB64 ? dec.decode(bytesOfB64(res.bodyB64)) : '';
      const one = parsePropfindOne(xml);
      if (!one) return { exists: false, etag: '', size: 0, lastModified: 0, isDir: false };
      return { exists: true, etag: one.etag, size: one.size, lastModified: one.lastModified, isDir: one.isDir };
    },
    async stat(file) { return dav.statPath(file); },
    /* 对已存在目录 MKCOL 无副作用（坚果云回 201；部分服务端回 405/409 也视为已存在）；父目录不存在回 409 */
    async mkcolPath(path) {
      try { await request('MKCOL', path, {}); } catch (e) { if (e && (e.code === 'HTTP' || e.status === 409 || e.status === 405)) return false; throw e; }
      return true;
    },
    async mkcol() {
      await request('MKCOL', '', { dir: true });
    }
  };

  /* ---------- 快照构建 / 文件命名 ---------- */
  function sanitizeName(s) {
    return String(s == null ? '' : s).replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 48) || '';
  }
  function fileNameFor(classId) {
    const c = DB.state.classes.find(x => x.id === classId);
    if (!c) return '';
    return `${sanitizeName(c.name || '班级')}_${sanitizeName(DB.state.settings.teacherName || '老师')}.dat`;
  }
  function splitFile(file) {
    const base = String(file || '').replace(/\.dat$/i, '');
    const i = base.lastIndexOf('_');
    if (i > 0) return { className: base.slice(0, i), teacherName: base.slice(i + 1) };
    return { className: base, teacherName: '' };
  }
  function genClassKey() {
    const buf = crypto.getRandomValues(new Uint8Array(10));
    let s = '';
    for (let i = 0; i < 10; i++) s += KEY_ALPHABET[buf[i] % KEY_ALPHABET.length];
    return s;
  }
  /* 明文快照：仅学生 / 已结束课次 / 签到记录（不含课堂表现与 OJ 作业数据） */
  function buildSnapshot(classId, rev) {
    const c = DB.state.classes.find(x => x.id === classId);
    if (!c) throw mkErr('NOCLASS', '班级不存在');
    const stus = DB.classStudents(classId).map(st => ({
      id: st.id, name: st.name || '', gender: st.gender || '', phone: st.phone || '', ojAccount: st.ojAccount || '', note: st.note || ''
    }));
    const sidSet = new Set();
    const sessions = DB.state.sessions
      .filter(s => s.classId === classId && s.status === 'finished')
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
      .map(s => {
        sidSet.add(s.id);
        return { id: s.id, date: s.date || '', startTime: s.startTime || '', endTime: s.endTime || '', course: s.course || '', status: 'finished', finishedAt: s.finishedAt || 0, rosterSnapshot: (s.rosterSnapshot || []).slice() };
      });
    const attendance = DB.state.attendance.filter(a => sidSet.has(a.sessionId)).map(a => ({
      sessionId: a.sessionId, studentId: a.studentId, status: a.status || 'unmarked', markType: a.markType || '', markedAt: a.markedAt || 0
    }));
    return {
      schema: 1, kind: 'class', classKey: c.shareKey || '',
      className: c.name || '', teacherName: DB.state.settings.teacherName || '', subject: c.subject || DB.state.settings.subject || '',
      updatedAt: Date.now(), rev: rev || 1,
      students: stus, sessions, attendance
    };
  }

  /* ---------- dirty 追踪（只提示，不自动写盘） ---------- */
  let storing = false;
  function classIdOf(store, obj, key) {
    if (store === 'classes') return obj ? obj.id : key;
    if (store === 'students' || store === 'sessions') return obj ? obj.classId : '';
    if (store === 'attendance') {
      const sid = obj ? obj.sessionId : String(key || '').split(':')[0];
      const s = DB.state.sessions.find(x => x.id === sid);
      return s ? s.classId : '';
    }
    return '';
  }
  function markDirty(store, obj, key) {
    if (storing) return;
    if (!['classes', 'students', 'sessions', 'attendance'].includes(store)) return;
    const cid = classIdOf(store, obj, key);
    if (!cid) return;
    const rec = DB.state.shareState.find(x => x.classId === cid);
    if (!rec || rec.dirty) return;
    const upd = Object.assign({}, rec, { dirty: true, dirtyAt: Date.now() });
    DB.put('shareState', upd).catch(() => {});
  }
  function info(classId) {
    const st = DB.state.shareState.find(x => x.classId === classId) || null;
    const fileNow = fileNameFor(classId);
    if (!st) return { stored: false, dirty: true, savedAt: 0, lastError: '', file: fileNow, fileNow, shareFile: '', renamed: false, rev: 0 };
    const renamed = !!st.shareFile && st.shareFile !== fileNow;
    return { stored: true, dirty: !!st.dirty || renamed, renamed, savedAt: st.savedAt || 0, lastError: st.lastError || '', file: st.shareFile || fileNow, fileNow, shareFile: st.shareFile || '', rev: st.rev || 0 };
  }
  function dirtyClasses() {
    return DB.state.classes.filter(c => { const i = info(c.id); return i.stored && i.dirty; });
  }
  const pendingCount = () => dirtyClasses().length;

  /* ---------- 目录准备 / 存入 ---------- */
  async function ensureDir() {
    const m = await DB.metaOf('shareDir');
    if (m && m.ready) return;
    await dav.mkcol();   /* 已存在时坚果云回 201 / 部分服务端回 405、409，均视为成功 */
    await DB.put('meta', { key: 'shareDir', value: { ready: 1, at: Date.now() } });
  }
  async function store(classId) {
    if (!configured()) throw mkErr('NOCONFIG', '未配置共享盘凭证');
    const c = DB.state.classes.find(x => x.id === classId);
    if (!c) throw mkErr('NOCLASS', '班级不存在');
    if (storing) throw mkErr('BUSY', '正在存入共享盘，请稍候');
    const prev = DB.state.shareState.find(x => x.classId === classId) || null;
    storing = true;
    try {
      if (!c.shareKey) { c.shareKey = genClassKey(); await DB.put('classes', c); }
      try { await ensureDir(); } catch (e) {
        /* 首次 MKCOL 失败（如目录后来被删）：下次重试，不阻断报错 */
        if (e && e.code === 'NOTFOUND') { await DB.put('meta', { key: 'shareDir', value: { ready: 0 } }); }
        throw e;
      }
      const rev = ((prev && prev.rev) || 0) + 1;
      const snap = buildSnapshot(classId, rev);
      snap.classKey = c.shareKey;
      const env = await encrypt(snap);
      const bytes = enc.encode(JSON.stringify(env));
      const file = fileNameFor(classId);
      try { await dav.put(file, bytes); }
      catch (e) {
        if (e && e.code === 'NOTFOUND') {
          await DB.put('meta', { key: 'shareDir', value: { ready: 0 } });
          await ensureDir();
          await dav.put(file, bytes);
        } else throw e;
      }
      let delOld = '';
      const oldFile = (prev && prev.shareFile) || c.shareFile || '';
      if (oldFile && oldFile !== file) {
        try { await dav.del(oldFile); } catch (e) { delOld = errText(e); }
      }
      c.shareFile = file;
      await DB.put('classes', c);
      const now = Date.now();
      const rec = { classId, shareKey: c.shareKey, shareFile: file, dirty: false, dirtyAt: 0, savedAt: now, lastError: '', delOld, rev };
      await DB.put('shareState', rec);
      try { await DB.log('存入共享盘', `${c.name || '班级'} → ${file}`); } catch (_) {}
      return rec;
    } catch (e) {
      const msg = errText(e);
      let rec;
      /* 存入失败：保留「有未存入的修改」并记下失败原因，按钮可重试（即便本次本地内容与上次已存入一致，也提示重存一次更稳妥） */
      if (prev) rec = Object.assign({}, prev, { dirty: true, dirtyAt: prev.dirtyAt || Date.now(), lastError: msg });
      else rec = { classId, shareKey: (DB.state.classes.find(x => x.id === classId) || {}).shareKey || '', shareFile: '', dirty: true, dirtyAt: Date.now(), savedAt: 0, lastError: msg, rev: 0 };
      try { await DB.put('shareState', rec); } catch (_) {}
      throw e;
    } finally {
      storing = false;
    }
  }
  async function storeDirty() {
    const list = dirtyClasses();
    let ok = 0, fail = 0, lastError = '';
    for (const c of list) {
      try { await store(c.id); ok++; } catch (e) { fail++; lastError = errText(e); }
    }
    return { total: list.length, ok, fail, lastError };
  }

  /* ---------- 读取：列目录缓存 + 按 ETag 拉取解密 ---------- */
  const listCached = () => DB.state.sharedClasses.slice().sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0) || String(a.file).localeCompare(String(b.file)));
  async function refreshList() {
    const remote = await dav.list();
    const seen = new Set(remote.map(r => r.file));
    for (const r of remote) {
      let rec = DB.state.sharedClasses.find(x => x.file === r.file);
      const sp = splitFile(r.file);
      if (!rec) rec = { file: r.file, snapEtag: '', snapshot: null, fetchedAt: 0, className: sp.className, teacherName: sp.teacherName, updatedAt: 0, rev: 0 };
      rec.remoteEtag = r.etag;
      rec.lastModified = r.lastModified;
      rec.size = r.size;
      if (!rec.snapshot) { rec.className = rec.className || sp.className; rec.teacherName = rec.teacherName || sp.teacherName; }
      await DB.put('sharedClasses', rec);
    }
    for (const rec of DB.state.sharedClasses.slice()) {
      if (!seen.has(rec.file)) await DB.del('sharedClasses', rec.file);
    }
    await DB.put('meta', { key: 'shareListAt', value: Date.now() });
    return listCached();
  }
  async function open(file) {
    let rec = DB.state.sharedClasses.find(x => x.file === file) || null;
    if (rec && rec.snapshot && rec.remoteEtag && rec.snapEtag && rec.snapEtag === rec.remoteEtag) return { rec, fromCache: true, stale: false };
    try {
      const bytes = await dav.get(file);
      let env;
      try { env = JSON.parse(dec.decode(bytes)); } catch (_) { throw mkErr('DECRYPT', '共享文件格式不正确'); }
      const snap = await decrypt(env);
      if (!Array.isArray(snap.students)) snap.students = [];
      if (!Array.isArray(snap.sessions)) snap.sessions = [];
      if (!Array.isArray(snap.attendance)) snap.attendance = [];
      if (!rec) rec = { file, remoteEtag: '', lastModified: 0, size: bytes.length, className: '', teacherName: '' };
      const sp = splitFile(file);
      Object.assign(rec, {
        snapshot: snap, snapEtag: rec.remoteEtag || '', fetchedAt: Date.now(),
        className: snap.className || rec.className || sp.className,
        teacherName: snap.teacherName || rec.teacherName || sp.teacherName,
        subject: snap.subject || '', updatedAt: snap.updatedAt || 0, rev: snap.rev || 0
      });
      await DB.put('sharedClasses', rec);
      return { rec, fromCache: false, stale: false };
    } catch (e) {
      if (rec && rec.snapshot) return { rec, fromCache: true, stale: true, error: e };
      throw e;
    }
  }
  async function clearCache() {
    for (const r of DB.state.sharedClasses.slice()) await DB.del('sharedClasses', r.file);
    await DB.put('meta', { key: 'shareListAt', value: 0 });
  }

  api = {
    configured, cfg, isNative, errText, splitFile, fileNameFor, buildSnapshot, b64Of, bytesOfB64,
    crypto: { encrypt, decrypt, encryptAs, decryptAs, encryptBytes, decryptBytes,
      AAD_CLASS: 'yunyu-share:v1|class', AAD_PLAN: 'yunyu-share:v1|course-plan',
      assetAad: path => 'yunyu-share:v1|course-asset|' + String(path || '') },
    http: rawHttp,
    dav, parsePropfind, parsePropfindOne, genClassKey,
    store, storeDirty, dirtyClasses, pendingCount, info, markDirty,
    refreshList, list: listCached, open, clearCache
  };
  return api;
})();
