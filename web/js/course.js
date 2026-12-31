/* 云屿签到 · 课程计划（底栏「课程」）
 * 三层结构：阶段 → 课程 → 题目；文字与索引存共享盘唯一清单 courses/plan.dat（AES-GCM，独立 AAD），
 * 资料/题解/标程文件加密后存 courses/s/<阶段ID>/<课程ID>/{m,p/<题号>}/a_<id>__r<rev>.bin。
 * 并发保护：条件写 If-Match（坚果云 ETag 需原样不带引号）+ 三路合并 + 真冲突才弹窗询问（默认用共享盘最新）。
 * 资料文件路径唯一、只增不改，天然无写冲突；上传成功后自动尝试保存清单，失败保留为未保存修改。 */
window.COURSE = (() => {
  const STORE = 'courseCache', ASTORE = 'courseAssetCache', CKEY = 'plan';
  const PLAN_PATH = 'courses/plan.dat';
  const ASSET_MAX = 15 * 1024 * 1024;
  const CACHE_MAX_BYTES = 50 * 1024 * 1024;
  const KEY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
  const enc = new TextEncoder(), dec = new TextDecoder();

  const DEFAULT_STAGES = [
    { id: 'l0', name: '零基础', desc: '第一次接触编程：输入输出、变量、顺序结构', order: 10 },
    { id: 'l1', name: '入门', desc: '分支与循环、一维数组、字符串基础', order: 20 },
    { id: 'l2', name: '基础', desc: '函数、结构体、排序、枚举与模拟', order: 30 },
    { id: 'l3', name: '进阶', desc: '递归、二分、前缀和、搜索、贪心', order: 40 },
    { id: 'l4', name: '提高', desc: '动态规划、图论、数论、字符串算法', order: 50 },
    { id: 'l5', name: '竞赛', desc: '综合训练与冲刺', order: 60 }
  ];
  const KINDS = {
    solution: '题解', code: '标程', other: '其他',
    handout: '课件', notes: '讲义', material: '资料'
  };
  const PROB_KINDS = [['solution', '题解'], ['code', '标程'], ['other', '其他']];
  const MAT_KINDS = [['handout', '课件'], ['notes', '讲义'], ['code', '代码'], ['other', '其他']];
  const ALL_KINDS = new Set(['solution', 'code', 'other', 'handout', 'notes', 'code', 'material']);
  const TEXT_EXT = new Set(['txt', 'md', 'c', 'cpp', 'cc', 'h', 'hpp', 'py', 'java', 'js', 'json', 'html', 'css', 'pas']);
  const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
  const OPEN_EXT = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'zip']);
  const ALL_EXT = new Set([...TEXT_EXT, ...IMG_EXT, ...OPEN_EXT]);
  const EXT_ACCEPT = Array.from(ALL_EXT).map(e => '.' + e).join(',');
  const MIME_BY_EXT = {
    pdf: 'application/pdf', doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    zip: 'application/zip', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    txt: 'text/plain', md: 'text/markdown', c: 'text/plain', cpp: 'text/plain', cc: 'text/plain', h: 'text/plain', hpp: 'text/plain',
    py: 'text/plain', java: 'text/plain', js: 'text/plain', json: 'application/json', html: 'text/plain', css: 'text/plain', pas: 'text/plain'
  };
  const ASSET_PATH_RE = /^s\/[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,40}\/(?:m|p\/[A-Za-z0-9_-]{1,40})\/a_[A-Za-z0-9_-]{1,24}__r\d{1,4}\.bin$/;

  const APP = () => window.__YS || {};
  const now = () => Date.now();
  const clone = o => JSON.parse(JSON.stringify(o));
  const esc = s => U.esc(s);
  const pad2 = n => String(n).padStart(2, '0');
  function fmtTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const ds = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    return (ds === U.today() ? '' : pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ') + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtSize(n) {
    const v = Number(n) || 0;
    if (v < 1024) return v + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(v < 10240 ? 1 : 0) + ' KB';
    return (v / 1024 / 1024).toFixed(1) + ' MB';
  }
  function mkErr(code, message) { const e = new Error(message || code); e.code = code; return e; }
  const errText = e => (e && e.message) || String(e || '未知错误');
  function rand(chars, n) {
    const buf = crypto.getRandomValues(new Uint8Array(n));
    let s = '';
    for (let i = 0; i < n; i++) s += chars[buf[i] % chars.length];
    return s;
  }
  const genId = p => p + '_' + rand(KEY_ALPHABET, 6);
  const genAssetId = () => 'a_' + rand(KEY_ALPHABET, 8);

  /* ======================= 数据规范化（远端数据一律视为不可信输入） ======================= */
  const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max);
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const safeId = v => (/^[A-Za-z0-9_-]{1,40}$/.test(String(v || '')) ? String(v) : '');
  const safePid = v => str(v, 24).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
  const extOf = name => { const m = String(name || '').toLowerCase().match(/\.([a-z0-9]{1,8})$/); return m ? m[1] : ''; };
  function mimeOf(name) { return MIME_BY_EXT[extOf(name)] || 'application/octet-stream'; }
  function defaultStages() { return clone(DEFAULT_STAGES); }
  function defaultPlan() { return { schema: 1, kind: 'coursePlan', rev: 0, updatedAt: 0, stages: defaultStages(), courses: [] }; }

  function normAsset(a, fallbackKind) {
    if (!a || typeof a !== 'object') return null;
    const id = /^[A-Za-z0-9_-]{3,24}$/.test(String(a.id || '')) ? String(a.id) : '';
    const path = String(a.path || '');
    if (!id || !ASSET_PATH_RE.test(path)) return null;
    let kind = String(a.kind || '');
    if (!ALL_KINDS.has(kind)) kind = fallbackKind;
    return {
      id, kind, name: (str(a.name, 80).replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名文件'),
      path, mime: str(a.mime, 60) || mimeOf(a.name), size: Math.max(0, Math.min(ASSET_MAX, Math.round(num(a.size)))),
      sha256: /^[0-9a-f]{64}$/i.test(String(a.sha256 || '')) ? String(a.sha256).toLowerCase() : '',
      rev: Math.max(1, Math.min(9999, Math.round(num(a.rev)) || 1)), at: num(a.at)
    };
  }
  function normProblem(p) {
    if (!p || typeof p !== 'object') return null;
    const pid = safePid(p.pid);
    if (!pid) return null;
    const assets = [];
    const seen = new Set();
    (Array.isArray(p.assets) ? p.assets : []).forEach(a => { const n = normAsset(a, 'solution'); if (n && !seen.has(n.id)) { seen.add(n.id); assets.push(n); } });
    return { pid, title: str(p.title, 120).trim() || ('题目 ' + pid), addedAt: num(p.addedAt) || Date.now(), assets };
  }
  function normCourse(c, stageIds) {
    if (!c || typeof c !== 'object') return null;
    const id = safeId(c.id);
    if (!id) return null;
    let stageId = safeId(c.stageId);
    if (!stageIds.has(stageId)) stageId = stageIds.values().next().value || '';
    const problems = [], seen = new Set();
    (Array.isArray(c.problems) ? c.problems : []).forEach(p => { const n = normProblem(p); if (n && !seen.has(n.pid)) { seen.add(n.pid); problems.push(n); } });
    const materials = [], seenA = new Set();
    (Array.isArray(c.materials) ? c.materials : []).forEach(a => { const n = normAsset(a, 'material'); if (n && !seenA.has(n.id)) { seenA.add(n.id); materials.push(n); } });
    const lu = c.lastUse && typeof c.lastUse === 'object' ? {
      at: num(c.lastUse.at), classId: str(c.lastUse.classId, 40), className: str(c.lastUse.className, 40), hwId: str(c.lastUse.hwId, 20)
    } : null;
    return {
      id, stageId, order: num(c.order) || 0, title: str(c.title, 60).trim() || '未命名课程', note: str(c.note, 600),
      createdAt: num(c.createdAt) || Date.now(), updatedAt: num(c.updatedAt) || 0,
      useCount: Math.max(0, Math.round(num(c.useCount))), lastUsedAt: num(c.lastUsedAt), lastUse: lu,
      problems, materials
    };
  }
  function normalizePlan(raw) {
    if (!raw || typeof raw !== 'object' || raw.kind !== 'coursePlan') throw mkErr('FORMAT', '课程计划数据格式不正确');
    const stages = [], seenS = new Set();
    (Array.isArray(raw.stages) ? raw.stages : []).forEach(s => {
      if (!s || typeof s !== 'object') return;
      const id = safeId(s.id);
      if (!id || seenS.has(id)) return;
      seenS.add(id);
      stages.push({ id, name: str(s.name, 16).trim() || '未命名阶段', desc: str(s.desc, 60).trim(), order: num(s.order) || 0 });
    });
    const outStages = stages.length ? stages : defaultStages();
    const stageIds = new Set(outStages.map(s => s.id));
    const courses = [], seenC = new Set();
    (Array.isArray(raw.courses) ? raw.courses : []).forEach(c => {
      const n = normCourse(c, stageIds);
      if (n && !seenC.has(n.id)) { seenC.add(n.id); courses.push(n); }
    });
    return { schema: 1, kind: 'coursePlan', rev: Math.max(0, Math.round(num(raw.rev))), updatedAt: num(raw.updatedAt), stages: outStages, courses };
  }
  const safeNormalize = raw => { try { return normalizePlan(raw); } catch (_) { return null; } };
  const sortStages = list => list.slice().sort((a, b) => (a.order - b.order) || String(a.id).localeCompare(String(b.id)));
  const sortCourses = list => list.slice().sort((a, b) => (a.order - b.order) || ((a.createdAt || 0) - (b.createdAt || 0)) || String(a.id).localeCompare(String(b.id)));

  /* ======================= 本地状态 ======================= */
  let rec = null;
  const UI = {
    stageFilter: 'all', classFilter: 'all', expanded: {}, editing: {}, confirmDel: {},
    add: null, addTimer: 0, addFocus: false, addSeq: 0,
    sheet: null, assetTab: 'solution', assetNote: '', upload: null,
    saving: false, refreshBusy: false, offlineErr: '', saveErr: '',
    conflictChoices: {}, matKind: 'handout', use: null, busy: '', ready: false
  };
  const recRow = () => (DB.state.courseCache || []).find(r => r.id === CKEY) || null;
  async function persist() { if (rec) await DB.put(STORE, rec); }

  async function init() {
    if (rec) return rec;
    const row = recRow();
    if (row) {
      row.plan = safeNormalize(row.plan) || defaultPlan();
      row.basePlan = row.basePlan ? (safeNormalize(row.basePlan) || null) : null;
      row.baseEtag = String(row.baseEtag || '');
      row.remoteChanged = !!row.remoteChanged;
      rec = row;
    } else {
      rec = { id: CKEY, plan: defaultPlan(), basePlan: null, baseEtag: '', dirty: false, dirtyAt: 0,
        fetchedAt: 0, savedAt: 0, remoteChanged: false, lastError: '' };
      await DB.put(STORE, rec);
    }
    UI.ready = true;
    return rec;
  }
  const plan = () => rec.plan;
  const courseOf = id => (rec && rec.plan.courses.find(c => c.id === id)) || null;
  const stageOf = id => (rec && rec.plan.stages.find(s => s.id === id)) || null;
  function genCourseId() {
    let id = '';
    do { id = 'c_' + rand(KEY_ALPHABET, 6); } while (courseOf(id));
    return id;
  }
  function genStageId() {
    let id = '';
    do { id = 'l_' + rand(KEY_ALPHABET, 4); } while (stageOf(id));
    return id;
  }
  async function markDirty() {
    rec.dirty = true; rec.dirtyAt = now(); rec.plan.updatedAt = now();
    await persist();
  }

  /* ======================= 三路合并 ======================= */
  /* 返回 { plan, conflicts }：conflicts = [{ key, title, field, remoteText, localText }]；
   * choices[key] = 'remote' | 'local'，未选默认按 remote（用共享盘最新）合成 plan。 */
  function mergePlans(baseRaw, localRaw, remoteRaw, choices = {}) {
    baseRaw = baseRaw ? normalizePlan(baseRaw) : null;
    const local = normalizePlan(localRaw), remote = normalizePlan(remoteRaw);
    const conflicts = [];
    const pickSide = (key, meta) => { conflicts.push(Object.assign({ key }, meta)); return choices[key] === 'local' ? 'local' : 'remote'; };
    const valText = v => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return s ? s.slice(0, 60) : '（空）'; };

    /* ---- 阶段 ---- */
    const stageIds = new Set([...(baseRaw ? baseRaw.stages : []), ...local.stages, ...remote.stages].map(s => s.id));
    const bS = new Map((baseRaw ? baseRaw.stages : []).map(s => [s.id, s])), lS = new Map(local.stages.map(s => [s.id, s])), rS = new Map(remote.stages.map(s => [s.id, s]));
    const stages = [];
    stageIds.forEach(id => {
      const b = bS.get(id), l = lS.get(id), r = rS.get(id);
      const mergeObj = (bo, lo, ro) => {
        const hasB = !!bo;
        const out = { id };
        const f = (field, label) => {
          const bv = bo ? bo[field] : undefined, lv = lo[field], rv = ro[field];
          const lc = hasB ? JSON.stringify(lv) !== JSON.stringify(bv) : true;
          const rc = hasB ? JSON.stringify(rv) !== JSON.stringify(bv) : true;
          if (!lc && !rc) return bv;
          if (lc && !rc) return lv;
          if (rc && !lc) return rv;
          if (JSON.stringify(lv) === JSON.stringify(rv)) return lv;
          const side = pickSide(`stage:${id}:${field}`, { title: `阶段「${lo.name || ro.name}」`, field: label, remoteText: valText(rv), localText: valText(lv) });
          return side === 'local' ? lv : rv;
        };
        out.name = f('name', '名称');
        out.desc = f('desc', '说明');
        out.order = f('order', '顺序');
        return out;
      };
      if (l && r) stages.push(mergeObj(b, l, r));
      else if (l && !r) {
        if (!b) stages.push(l);
        else if (JSON.stringify(l) === JSON.stringify(b)) { /* 对方已删、本地未改 → 删 */ }
        else { const side = pickSide(`stage:${id}:del`, { title: `阶段「${l.name}」`, field: '状态', remoteText: '共享盘已删除', localText: '我修改过，保留' }); if (side === 'local') stages.push(l); }
      } else if (!l && r) {
        if (!b) stages.push(r);
        else if (JSON.stringify(r) === JSON.stringify(b)) { /* 我删了、对方未改 → 删 */ }
        else { const side = pickSide(`stage:${id}:del`, { title: `阶段「${r.name}」`, field: '状态', remoteText: '共享盘修改过，保留', localText: '我已删除' }); if (side === 'remote') stages.push(r); }
      }
    });
    const finalStages = stages.length ? sortStages(stages) : defaultStages();
    const stageIdSet = new Set(finalStages.map(s => s.id));

    /* ---- 资产列表（课程资料 / 题目题解）---- */
    const mergeAssets = (bArr, lArr, rArr, keyPrefix, owner) => {
      const bM = new Map(bArr.map(a => [a.id, a])), lM = new Map(lArr.map(a => [a.id, a])), rM = new Map(rArr.map(a => [a.id, a]));
      const ids = Array.from(new Set([...bM.keys(), ...lM.keys(), ...rM.keys()]));
      const out = [];
      ids.forEach(id => {
        const b = bM.get(id), l = lM.get(id), r = rM.get(id);
        if (l && r) {
          if (JSON.stringify(l) === JSON.stringify(r)) { out.push(l); return; }
          const lc = b ? l.name !== b.name : true, rc = b ? r.name !== b.name : true;
          if (lc && rc && l.name !== r.name) {
            const side = pickSide(`${keyPrefix}:${id}:name`, { title: owner, field: `文件「${l.name}」重命名`, remoteText: r.name, localText: l.name });
            out.push(side === 'local' ? l : r);
          } else if (lc && l.name !== (b || {}).name) out.push(l);
          else if (rc) out.push(r);
          else out.push(l);
        } else if (l && !r) {
          if (!b) { out.push(l); return; }
          if (l.name === b.name) { /* 对方删除、本地未改 → 删 */ return; }
          const side = pickSide(`${keyPrefix}:${id}:del`, { title: owner, field: `文件「${l.name}」`, remoteText: '共享盘已删除', localText: '我改了名，保留' });
          if (side === 'local') out.push(l);
        } else if (!l && r) {
          if (!b) { out.push(r); return; }
          if (r.name === b.name) { /* 我删除、对方未改 → 删 */ return; }
          const side = pickSide(`${keyPrefix}:${id}:del`, { title: owner, field: `文件「${r.name}」`, remoteText: '共享盘改了名，保留', localText: '我已删除' });
          if (side === 'remote') out.push(r);
        }
      });
      const rank = a => {
        const bi = bArr.findIndex(x => x.id === a.id); if (bi >= 0) return [0, bi];
        const li = lArr.findIndex(x => x.id === a.id); if (li >= 0) return [1, li];
        return [2, rArr.findIndex(x => x.id === a.id)];
      };
      out.sort((x, y) => { const a = rank(x), b = rank(y); return a[0] - b[0] || a[1] - b[1]; });
      return out;
    };

    /* ---- 题目列表 ---- */
    const mergeProblems = (bArr, lArr, rArr, cTitle, cKey) => {
      const bM = new Map(bArr.map(p => [p.pid, p])), lM = new Map(lArr.map(p => [p.pid, p])), rM = new Map(rArr.map(p => [p.pid, p]));
      const ids = Array.from(new Set([...bM.keys(), ...lM.keys(), ...rM.keys()]));
      const out = [];
      ids.forEach(pid => {
        const b = bM.get(pid), l = lM.get(pid), r = rM.get(pid);
        const pre = `course:${cKey}:prob:${pid}`;
        if (l && r) {
          const owner = `《${cTitle}》#${pid}`;
          let title;
          const bt = b ? b.title : undefined, lt = l.title, rt = r.title;
          const lc = b ? lt !== bt : true, rc = b ? rt !== bt : true;
          if (!lc && !rc) title = bt;
          else if (lc && !rc) title = lt;
          else if (rc && !lc) title = rt;
          else if (lt === rt) title = lt;
          else {
            const side = pickSide(`${pre}:title`, { title: owner, field: '标题', remoteText: valText(rt), localText: valText(lt) });
            title = side === 'local' ? lt : rt;
          }
          const assets = mergeAssets(b ? b.assets : [], l.assets, r.assets, `${pre}:asset`, owner);
          out.push({ pid, title, addedAt: b ? b.addedAt : Math.min(l.addedAt || 0, r.addedAt || 0) || now(), assets });
        } else if (l && !r) {
          if (!b) { out.push(l); return; }
          const same = l.title === b.title && JSON.stringify(l.assets) === JSON.stringify(b.assets);
          if (same) return;
          const side = pickSide(`${pre}:del`, { title: `《${cTitle}》题目 #${pid}`, field: '状态', remoteText: '共享盘已删除', localText: '我修改过，保留' });
          if (side === 'local') out.push(l);
        } else if (!l && r) {
          if (!b) { out.push(r); return; }
          const same = r.title === b.title && JSON.stringify(r.assets) === JSON.stringify(b.assets);
          if (same) return;
          const side = pickSide(`${pre}:del`, { title: `《${cTitle}》题目 #${pid}`, field: '状态', remoteText: '共享盘修改过，保留', localText: '我已删除' });
          if (side === 'remote') out.push(r);
        }
      });
      const outMap = new Map(out.map(p => [p.pid, p]));
      const commonIds = out.filter(p => lM.has(p.pid) && rM.has(p.pid)).map(p => p.pid);
      const commonSet = new Set(commonIds);
      const bOrder = bArr.map(p => p.pid).filter(x => commonSet.has(x));
      const lOrder = lArr.map(p => p.pid).filter(x => commonSet.has(x));
      const rOrder = rArr.map(p => p.pid).filter(x => commonSet.has(x));
      let order = bOrder.slice();
      const lCh = JSON.stringify(lOrder) !== JSON.stringify(bOrder), rCh = JSON.stringify(rOrder) !== JSON.stringify(bOrder);
      if (lCh && rCh && JSON.stringify(lOrder) !== JSON.stringify(rOrder)) {
        const side = pickSide(`course:${cKey}:prob:order`, { title: `《${cTitle}》题目顺序`, field: '顺序', remoteText: '共享盘顺序', localText: '我的顺序' });
        order = side === 'local' ? lOrder : rOrder;
      } else if (lCh) order = lOrder; else if (rCh) order = rOrder;
      const ordered = [];
      const push = pid => { if (ordered.includes(pid) || !outMap.has(pid)) return; ordered.push(pid); };
      order.forEach(push);
      lArr.forEach(p => { if (!bM.has(p.pid) && !rM.has(p.pid)) push(p.pid); });
      rArr.forEach(p => { if (!bM.has(p.pid) && !lM.has(p.pid)) push(p.pid); });
      out.forEach(p => push(p.pid));
      return ordered.map(pid => outMap.get(pid));
    };

    /* ---- 课程 ---- */
    const cIds = new Set([...(baseRaw ? baseRaw.courses : []), ...local.courses, ...remote.courses].map(c => c.id));
    const bC = new Map((baseRaw ? baseRaw.courses : []).map(c => [c.id, c])), lC = new Map(local.courses.map(c => [c.id, c])), rC = new Map(remote.courses.map(c => [c.id, c]));
    const courses = [];
    cIds.forEach(id => {
      const b = bC.get(id), l = lC.get(id), r = rC.get(id);
      const mergeOne = (bo, lo, ro) => {
        const hasB = !!bo;
        const title = lo.title || ro.title;
        const f = (field, label) => {
          const bv = bo ? bo[field] : undefined, lv = lo[field], rv = ro[field];
          const lc = hasB ? JSON.stringify(lv) !== JSON.stringify(bv) : true;
          const rc = hasB ? JSON.stringify(rv) !== JSON.stringify(bv) : true;
          if (!lc && !rc) return bv === undefined ? lv : bv;
          if (lc && !rc) return lv;
          if (rc && !lc) return rv;
          if (JSON.stringify(lv) === JSON.stringify(rv)) return lv;
          const side = pickSide(`course:${id}:${field}`, { title: `《${title}》`, field: label, remoteText: valText(rv), localText: valText(lv) });
          return side === 'local' ? lv : rv;
        };
        const out = { id, createdAt: bo ? bo.createdAt : Math.min(lo.createdAt || 0, ro.createdAt || 0) || now() };
        out.stageId = f('stageId', '所属阶段');
        out.title = f('title', '课程名称');
        out.note = f('note', '备注');
        out.order = f('order', '排序');
        out.updatedAt = Math.max(lo.updatedAt || 0, ro.updatedAt || 0);
        /* 使用次数相加；最近使用取较新的一侧 */
        const baseUse = bo ? bo.useCount : 0;
        out.useCount = Math.max(0, (ro.useCount || 0) + Math.max(0, (lo.useCount || 0) - baseUse));
        out.lastUsedAt = Math.max(lo.lastUsedAt || 0, ro.lastUsedAt || 0);
        const lLu = lo.lastUse || null, rLu = ro.lastUse || null;
        out.lastUse = (lLu && (!rLu || (lLu.at || 0) > (rLu.at || 0))) ? lLu : (rLu || lLu || null);
        if (!out.lastUse && out.lastUsedAt) out.lastUse = rLu || lLu || null;
        out.problems = mergeProblems(bo ? bo.problems : [], lo.problems, ro.problems, title, id);
        out.materials = mergeAssets(bo ? bo.materials : [], lo.materials, ro.materials, `course:${id}:mat`, `《${title}》资料`);
        if (!stageIdSet.has(out.stageId)) out.stageId = finalStages[0].id;
        return out;
      };
      if (l && r) courses.push(mergeOne(b, l, r));
      else if (l && !r) {
        if (!b) courses.push(l);
        else if (JSON.stringify(l) === JSON.stringify(b)) { /* 对方已删、本地未改 → 删 */ }
        else { const side = pickSide(`course:${id}:del`, { title: `《${l.title}》`, field: '状态', remoteText: '共享盘已删除', localText: '我修改过，保留' }); if (side === 'local') courses.push(l); }
      } else if (!l && r) {
        if (!b) courses.push(r);
        else if (JSON.stringify(r) === JSON.stringify(b)) { /* 我删了、对方未改 → 删 */ }
        else { const side = pickSide(`course:${id}:del`, { title: `《${r.title}》`, field: '状态', remoteText: '共享盘修改过，保留', localText: '我已删除' }); if (side === 'remote') courses.push(r); }
      }
    });
    courses.forEach(c => { if (!stageIdSet.has(c.stageId)) c.stageId = finalStages[0].id; });
    return { plan: { schema: 1, kind: 'coursePlan', rev: 0, updatedAt: 0, stages: finalStages, courses: sortCourses(courses) }, conflicts };
  }

  /* ======================= 共享盘读写 ======================= */
  const configured = () => !!(window.SHARE && SHARE.configured());
  async function fetchRemote(etagHint) {
    const bytes = await SHARE.dav.getPath(PLAN_PATH);
    let env;
    try { env = JSON.parse(dec.decode(bytes)); } catch (_) { throw mkErr('DECRYPT', '共享课程清单格式不正确'); }
    const raw = await SHARE.crypto.decryptAs(env, SHARE.crypto.AAD_PLAN, 'coursePlan');
    let p;
    try { p = normalizePlan(raw); } catch (e) { throw mkErr('FORMAT', '共享课程清单内容异常：' + errText(e)); }
    let etag = etagHint || '';
    if (!etag) { const st = await SHARE.dav.stat(PLAN_PATH); etag = st.exists ? st.etag : ''; }
    return { plan: p, etag };
  }
  function adoptRemote(p, etag) {
    rec.plan = p; rec.basePlan = clone(p); rec.baseEtag = etag || '';
    rec.dirty = false; rec.dirtyAt = 0; rec.remoteChanged = false;
    rec.savedAt = now(); rec.fetchedAt = now(); rec.lastError = '';
  }
  async function ensureRootDirs() {
    for (const d of ['courses', 'courses/s']) { try { await SHARE.dav.mkcolPath(d); } catch (e) { if (e && e.code === 'NOTFOUND') continue; else if (e && e.status !== 409) throw e; } }
  }

  /* 刷新：干净时直接采纳远端；有草稿时只标记「共享盘有更新」，不覆盖本地 */
  async function refresh(opts = {}) {
    const silent = !!opts.silent;
    if (!configured()) { if (!silent) U.toast('未配置共享盘凭证'); return { ok: false, code: 'NOCONFIG' }; }
    if (UI.refreshBusy) return { ok: false, code: 'BUSY' };
    UI.refreshBusy = true; if (!silent) redraw();
    try {
      const st = await SHARE.dav.stat(PLAN_PATH);
      UI.offlineErr = '';
      if (!st.exists) {
        rec.fetchedAt = now(); rec.remoteChanged = false; rec.lastError = '';
        await persist();
        return { ok: true, exists: false };
      }
      if (st.etag && rec.baseEtag && st.etag === rec.baseEtag) {
        rec.fetchedAt = now(); rec.remoteChanged = false; rec.lastError = '';
        await persist();
        return { ok: true, same: true };
      }
      if (rec.dirty) {
        rec.remoteChanged = true; rec.fetchedAt = now(); rec.lastError = '';
        await persist();
        return { ok: true, remoteChanged: true };
      }
      const remote = await fetchRemote(st.etag);
      adoptRemote(remote.plan, remote.etag);
      await persist();
      if (!silent) U.toast('已更新到最新');
      return { ok: true, updated: true };
    } catch (e) {
      UI.offlineErr = SHARE.errText(e);
      rec.lastError = UI.offlineErr;
      try { await persist(); } catch (_) {}
      if (!silent) U.toast('刷新失败：' + UI.offlineErr);
      return { ok: false, error: UI.offlineErr };
    } finally {
      UI.refreshBusy = false;
      if (!opts.noRender) redraw();
    }
  }

  async function loadLatest() {
    if (!configured()) { U.toast('未配置共享盘凭证'); return { ok: false }; }
    try {
      const st = await SHARE.dav.stat(PLAN_PATH);
      if (!st.exists) { U.toast('共享盘还没有课程计划'); return { ok: false, code: 'EMPTY' }; }
      const remote = await fetchRemote(st.etag);
      adoptRemote(remote.plan, remote.etag);
      await persist();
      UI.offlineErr = '';
      redraw();
      U.toast('已载入共享盘最新课程计划');
      return { ok: true };
    } catch (e) { U.toast('载入失败：' + errText(e)); return { ok: false, error: errText(e) }; }
  }

  /* 保存：条件写（If-Match）+ 412/失败后重读合并；真冲突返回 { conflict:true, conflicts } 由 UI 询问 */
  async function save(opts = {}) {
    const silent = !!opts.silent;
    if (!configured()) { if (!silent) U.toast('未配置共享盘凭证，无法保存到共享盘'); return { ok: false, code: 'NOCONFIG' }; }
    if (UI.saving) return { ok: false, code: 'BUSY' };
    if (rec.dirty === false && rec.baseEtag && !opts.force) {
      if (!opts.silent) U.toast('没有需要保存的修改');
      return { ok: true, noop: true };
    }
    UI.saving = true; UI.saveErr = ''; redraw();
    try {
      const choices = Object.assign({}, opts.choices || {});
      let round = 0, lastConflicts = null, mergedAll = false;
      while (round < 5) {
        round++;
        const st = await SHARE.dav.stat(PLAN_PATH);
        let merged;
        if (!st.exists) {
          merged = clone(rec.plan);
          merged.schema = 1; merged.kind = 'coursePlan';
        } else {
          const remote = await fetchRemote(st.etag);
          const r = mergePlans(rec.basePlan, rec.plan, remote.plan, choices);
          const undecided = r.conflicts.filter(c => !choices[c.key]);
          if (undecided.length) {
            lastConflicts = r.conflicts;
            UI.saving = false; redraw();
            return { ok: false, conflict: true, conflicts: r.conflicts, remoteEtag: remote.etag };
          }
          merged = r.plan;
        }
        merged.schema = 1; merged.kind = 'coursePlan';
        merged.rev = Math.max(Number(rec.plan.rev) || 0, Number(rec.basePlan && rec.basePlan.rev) || 0) + 1;
        merged.updatedAt = now();
        const env = await SHARE.crypto.encryptAs(merged, SHARE.crypto.AAD_PLAN);
        const bytes = enc.encode(JSON.stringify(env));
        const headers = {};
        /* 坚果云 WebDAV 的 If-Match 需要裸 ETag（不带引号），实测带引号恒 412 */
        if (st.exists && st.etag) headers['If-Match'] = st.etag;
        let put = null;
        try {
          put = await SHARE.dav.putPath(PLAN_PATH, bytes, { headers, timeoutMs: 40000 });
        } catch (e) {
          if (e && e.code === 'CONFLICT') { mergedAll = true; continue; }
          /* 首次保存时 courses/ 目录还不存在：坚果云可能回 404（NOTFOUND）或 409（父目录缺失），逐级建目录后重试 */
          if (e && (e.code === 'NOTFOUND' || e.status === 409)) { await ensureRootDirs(); mergedAll = true; continue; }
          throw e;
        }
        let newEtag = put.etag || '';
        if (!newEtag) { try { const st2 = await SHARE.dav.stat(PLAN_PATH); if (st2.exists) newEtag = st2.etag; } catch (_) {} }
        /* 首次创建（远端原本不存在）：If-None-Match 不被坚果云支持，回读核对是否被并发覆盖 */
        if (!st.exists) {
          try {
            const chk = await fetchRemote(newEtag);
            if (chk.plan.rev !== merged.rev || chk.plan.updatedAt !== merged.updatedAt) {
              rec.basePlan = clone(chk.plan); rec.baseEtag = chk.etag; mergedAll = true;
              continue;
            }
          } catch (_) {}
        }
        rec.basePlan = clone(merged); rec.plan = merged; rec.baseEtag = newEtag;
        rec.dirty = false; rec.dirtyAt = 0; rec.remoteChanged = false; rec.savedAt = now(); rec.fetchedAt = now(); rec.lastError = '';
        await persist();
        UI.saving = false; UI.offlineErr = '';
        redraw();
        if (!silent) U.toast(round > 1 || mergedAll ? '已合并对方更新并保存' : '已保存到共享盘');
        return { ok: true, merged: round > 1 || mergedAll, plan: merged, conflictList: lastConflicts || [] };
      }
      throw new Error('保存时连续多次遇到版本变化，请稍后重试');
    } catch (e) {
      const msg = errText(e);
      rec.dirty = true; rec.dirtyAt = rec.dirtyAt || now(); rec.lastError = msg;
      try { await persist(); } catch (_) {}
      UI.saveErr = msg;
      if (!silent) U.toast('保存失败：' + msg);
      return { ok: false, error: msg };
    } finally {
      UI.saving = false; redraw();
    }
  }

  /* 资产上传后自动尝试保存清单：失败保留 dirty + 提示；冲突交给页面保存处理 */
  async function autoSaveQuiet() {
    if (!rec.dirty || !configured()) return { ok: false, skipped: true };
    const r = await save({ silent: true });
    if (r && r.ok) { UI.assetNote = ''; return r; }
    if (r && r.conflict) UI.assetNote = '清单与共享盘有冲突：请关闭本面板，在课程页点「保存」按提示处理';
    else UI.assetNote = '文件已上传但清单尚未保存：请稍后点「保存」重试';
    return r;
  }

  /* ======================= 资产加解密 / 上传 / 下载 ======================= */
  async function sha256Hex(bytes) {
    const buf = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function cleanFileName(name) {
    let n = String(name || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/\s+/g, ' ').trim();
    if (n.length > 80) { const e = extOf(n); n = n.slice(0, 78 - (e ? e.length + 1 : 0)) + (e ? '.' + e : ''); }
    return n || '未命名文件';
  }
  /* 上传字节 → 加密 PUT → 写入清单（不立即保存清单，由调用方决定） */
  async function uploadBytes(rawName, bytes, kind, courseId, pid, mime) {
    if (!configured()) return { ok: false, reason: '未配置共享盘凭证，无法上传' };
    if (UI.upload) return { ok: false, reason: '正在上传其他文件，请稍候' };
    const c = courseOf(courseId);
    if (!c) return { ok: false, reason: '课程不存在' };
    if (pid && !c.problems.some(p => p.pid === pid)) return { ok: false, reason: '题目不存在' };
    const name = cleanFileName(rawName);
    const ext = extOf(name);
    if (!ALL_EXT.has(ext)) return { ok: false, reason: `不支持的文件类型${ext ? ' .' + ext : ''}（支持 PDF/Office/文本代码/图片/zip）` };
    if (!bytes || !bytes.length) return { ok: false, reason: '文件内容为空' };
    if (bytes.length > ASSET_MAX) return { ok: false, reason: '文件超过 15 MB 上限' };
    const useKind = (pid ? (PROB_KINDS.some(k => k[0] === kind) ? kind : 'solution') : (MAT_KINDS.some(k => k[0] === kind) ? kind : 'other'));
    UI.upload = { name }; UI.assetNote = '';
    renderSheet();
    try {
      const stageId = (stageOf(c.stageId) ? c.stageId : rec.plan.stages[0].id);
      const aid = genAssetId();
      const fname = `${aid}__r1.bin`;
      const relPath = pid ? `s/${stageId}/${c.id}/p/${pid}/${fname}` : `s/${stageId}/${c.id}/m/${fname}`;
      /* 目录按需逐级创建（已存在的 MKCOL 在坚果云回 201，可安全重复调用） */
      const dirs = ['courses', 'courses/s', `courses/s/${stageId}`, `courses/s/${stageId}/${c.id}`];
      dirs.push(pid ? `courses/s/${stageId}/${c.id}/p` : `courses/s/${stageId}/${c.id}/m`);
      if (pid) dirs.push(`courses/s/${stageId}/${c.id}/p/${pid}`);
      for (const d of dirs) { try { await SHARE.dav.mkcolPath(d); } catch (_) {} }
      const env = await SHARE.crypto.encryptBytes(bytes, relPath);
      await SHARE.dav.putPath('courses/' + relPath, env, { timeoutMs: 120000 });
      const asset = { id: aid, kind: useKind, name, path: relPath, mime: mime || mimeOf(name), size: bytes.length,
        sha256: await sha256Hex(bytes), rev: 1, at: now() };
      if (pid) {
        const p = c.problems.find(x => x.pid === pid);
        p.assets.push(asset);
      } else {
        c.materials.push(asset);
      }
      c.updatedAt = now();
      UI.upload = null;
      await markDirty();
      await autoSaveQuiet();
      redraw();
      U.toast('已上传：' + name);
      return { ok: true, asset };
    } catch (e) {
      UI.upload = null;
      UI.assetNote = '上传失败：' + errText(e);
      renderSheet();
      U.toast(UI.assetNote);
      return { ok: false, reason: UI.assetNote };
    }
  }
  async function pruneAssetCache() {
    const list = (DB.state.courseAssetCache || []).slice();
    let total = 0;
    list.forEach(r => { total += (r.bytes && r.bytes.byteLength) || 0; });
    if (total <= CACHE_MAX_BYTES) return;
    list.sort((a, b) => (a.at || 0) - (b.at || 0));
    for (const r of list) {
      if (total <= CACHE_MAX_BYTES) break;
      total -= (r.bytes && r.bytes.byteLength) || 0;
      try { await DB.del(ASTORE, r.path); } catch (_) {}
    }
  }
  async function getAssetBytes(a) {
    const cached = (DB.state.courseAssetCache || []).find(x => x.path === a.path);
    if (cached && cached.bytes && (!a.sha256 || cached.sha256 === a.sha256)) {
      return { bytes: new Uint8Array(cached.bytes), cached: true };
    }
    if (!configured()) throw mkErr('NOCONFIG', '未配置共享盘凭证，无法下载文件');
    const encBytes = await SHARE.dav.getPath('courses/' + a.path, { timeoutMs: 120000 });
    const bytes = await SHARE.crypto.decryptBytes(encBytes, a.path);
    if (a.sha256) {
      const h = await sha256Hex(bytes);
      if (h !== a.sha256) throw mkErr('HASH', '文件校验失败（内容与清单不一致）');
    }
    try {
      await DB.put(ASTORE, { path: a.path, name: a.name, mime: a.mime, sha256: a.sha256 || '', bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), at: now() });
      await pruneAssetCache();
    } catch (_) {}
    return { bytes, cached: false };
  }

  /* ======================= 业务操作 ======================= */
  async function addProblem(courseId, pid, title, opts = {}) {
    const c = courseOf(courseId);
    const id = safePid(pid);
    if (!c || !id) return { ok: false, reason: '参数错误' };
    if (c.problems.some(p => p.pid === id)) return { ok: false, reason: '该题目已在课程中' };
    c.problems.push({ pid: id, title: str(title, 120).trim() || ('题目 ' + id), addedAt: now(), assets: [] });
    c.updatedAt = now();
    await markDirty();
    if (!opts.noDraw) redraw();
    U.toast('已添加 #' + id);
    return { ok: true };
  }
  async function removeProblem(courseId, pid) {
    const c = courseOf(courseId); if (!c) return;
    const i = c.problems.findIndex(p => p.pid === pid);
    if (i < 0) return;
    c.problems.splice(i, 1); c.updatedAt = now();
    await markDirty(); redraw();
  }
  async function moveProblem(courseId, pid, dir) {
    const c = courseOf(courseId); if (!c) return;
    const i = c.problems.findIndex(p => p.pid === pid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= c.problems.length) return;
    const t = c.problems[i]; c.problems[i] = c.problems[j]; c.problems[j] = t;
    c.updatedAt = now();
    await markDirty(); redraw();
  }
  async function moveCourse(courseId, dir) {
    const c = courseOf(courseId); if (!c) return;
    const sibs = sortCourses(rec.plan.courses.filter(x => x.stageId === c.stageId));
    const i = sibs.findIndex(x => x.id === c.id), j = i + dir;
    if (i < 0 || j < 0 || j >= sibs.length) { U.toast(dir < 0 ? '已经在最前面' : '已经在最后面'); return; }
    /* 重新分配该阶段下的 order 值，保证有序且稳定 */
    const list = sibs.slice();
    const t = list[i]; list[i] = list[j]; list[j] = t;
    list.forEach((x, idx) => { x.order = (idx + 1) * 10; });
    c.updatedAt = now();
    await markDirty(); redraw();
  }
  async function duplicateCourse(courseId) {
    const c = courseOf(courseId); if (!c) return;
    const nc = clone(c);
    nc.id = genCourseId();
    nc.title = (c.title + ' 副本').slice(0, 40);
    nc.createdAt = now(); nc.updatedAt = now();
    nc.useCount = 0; nc.lastUsedAt = 0; nc.lastUse = null;
    /* 题解/资料文件属共享盘不可变文件，副本只复制引用（路径仍指向原课程目录，可正常下载） */
    nc.problems.forEach(p => { p.assets = (p.assets || []).map(a => Object.assign({}, a)); });
    nc.materials = (c.materials || []).map(a => Object.assign({}, a));
    nc.order = (c.order || 0) + 5;
    rec.plan.courses.push(nc);
    UI.expanded = { [nc.id]: true };
    await markDirty(); redraw();
    U.toast('已复制课程');
  }
  async function deleteCourse(courseId) {
    const i = rec.plan.courses.findIndex(c => c.id === courseId);
    if (i < 0) return;
    rec.plan.courses.splice(i, 1);
    delete UI.expanded[courseId]; delete UI.editing[courseId]; delete UI.confirmDel[courseId];
    await markDirty(); redraw();
    U.toast('已删除课程（点「保存」后生效）');
  }
  async function addStage(name, desc) {
    const nm = str(name, 16).trim();
    if (!nm) { U.toast('请填写阶段名称'); return null; }
    if (rec.plan.stages.some(s => s.name === nm)) { U.toast('已有同名阶段'); return null; }
    const maxOrder = Math.max(0, ...rec.plan.stages.map(s => Number(s.order) || 0));
    const st = { id: genStageId(), name: nm, desc: str(desc, 60).trim(), order: maxOrder + 10 };
    rec.plan.stages.push(st);
    await markDirty(); redraw();
    return st;
  }
  async function renameStage(id, name, desc) {
    const st = stageOf(id); if (!st) return;
    const nm = str(name, 16).trim();
    if (!nm) { U.toast('请填写阶段名称'); return; }
    st.name = nm; st.desc = str(desc, 60).trim();
    await markDirty(); redraw();
  }
  async function moveStage(id, dir) {
    const list = sortStages(rec.plan.stages);
    const i = list.findIndex(s => s.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) { U.toast(dir < 0 ? '已经在最前面' : '已经在最后面'); return; }
    const t = list[i]; list[i] = list[j]; list[j] = t;
    list.forEach((s, idx) => { s.order = (idx + 1) * 10; });
    await markDirty(); redraw();
  }
  /* 删除阶段：其下课程移到剩余的第一个阶段；只剩一个阶段时不允许删除 */
  async function deleteStage(id) {
    if (rec.plan.stages.length <= 1) { U.toast('至少保留一个阶段'); return; }
    const i = rec.plan.stages.findIndex(s => s.id === id);
    if (i < 0) return;
    rec.plan.stages.splice(i, 1);
    const target = sortStages(rec.plan.stages)[0];
    let moved = 0;
    rec.plan.courses.forEach(c => { if (c.stageId === id) { c.stageId = target.id; c.updatedAt = now(); moved++; } });
    if (UI.stageFilter === id) UI.stageFilter = 'all';
    await markDirty(); redraw();
    U.toast(moved ? `已删除阶段，${moved} 门课程移到「${target.name}」` : '已删除阶段');
  }
  /* 记录一次「使用」：成功后调用；返回保存结果 */
  async function recordUse(courseId, info) {
    const c = courseOf(courseId); if (!c) return { ok: false };
    c.useCount = (Number(c.useCount) || 0) + 1;
    c.lastUsedAt = now();
    c.lastUse = { at: c.lastUsedAt, classId: info.classId || '', className: info.className || '', hwId: String(info.hwId || '') };
    c.updatedAt = now();
    await markDirty();
    if (configured()) { const r = await save({ silent: true }); redraw(); return r; }
    redraw();
    return { ok: false, skipped: true };
  }

  /* ======================= 渲染：课程首页 ======================= */
  function statusInfo() {
    if (!configured()) return { cls: 'muted', text: '未配置共享盘凭证，仅保存在本机' };
    if (UI.saving) return { cls: 'busy', text: '保存中…' };
    if (rec.dirty) return { cls: 'dirty', text: '有未保存修改' };
    if (rec.savedAt) return { cls: 'ok', text: '已同步 · ' + fmtTime(rec.savedAt) };
    return { cls: 'muted', text: '尚未同步到共享盘' };
  }

  const SEASONS = [
    { name: '春季班', short: '春', cls: 'se-spring' },
    { name: '暑假班', short: '暑', cls: 'se-summer' },
    { name: '秋季班', short: '秋', cls: 'se-autumn' },
    { name: '寒假班', short: '寒', cls: 'se-winter' }
  ];
  const SEASON_MAP = {};
  SEASONS.forEach(x => { SEASON_MAP[x.name] = x; });
  /* 解析「春季班 第1次 竞赛入门介绍」→ 徽章「春01」+ 短标题「竞赛入门介绍」；普通课程返回 null */
  function parseCourseTitle(title) {
    const m = /^(春季班|暑假班|秋季班|寒假班)\s*第\s*(\d+)\s*次\s*(.*)$/.exec(String(title || '').trim());
    if (!m) return null;
    const sea = SEASON_MAP[m[1]];
    const no = Math.min(999, Math.max(0, parseInt(m[2], 10) || 0));
    return { season: m[1], short: sea.short + (no < 10 ? '0' : '') + no, cls: sea.cls, name: m[3].trim() || (m[1] + ' 第' + no + ' 次') };
  }
  const seasonOf = c => { const p = parseCourseTitle(c.title); return p ? p.season : ''; };

  function courseCardHtml(c) {
    const expanded = !!UI.expanded[c.id];
    const editing = !!UI.editing[c.id];
    const count = c.problems.length;
    const pt = parseCourseTitle(c.title);
    const shownTitle = pt ? pt.name : c.title;
    const badge = pt ? `<span class="cc-badge ${pt.cls}">${esc(pt.short)}</span>` : '';
    const used = Number(c.useCount) || 0;
    const metaParts = [];
    if (used > 0) metaParts.push(`<span>用过 ${used} 次</span>`);
    if (c.lastUsedAt) metaParts.push(`<span>最近 ${fmtTime(c.lastUsedAt)}${c.lastUse && c.lastUse.className ? ' ' + esc(c.lastUse.className) : ''}</span>`);
    let inner = '';
    if (expanded) {
      inner = `<div class="cc-body">
        ${c.note
          ? `<div class="cc-note" data-cact="course-edit" data-id="${c.id}">${esc(c.note)}</div>`
          : `<div class="cc-note empty" data-cact="course-edit" data-id="${c.id}">＋ 添加备注</div>`}
        ${metaParts.length ? `<div class="cc-meta">${metaParts.join('')}</div>` : ''}
        <div class="cc-actions">
          <button class="cc-act" data-cact="course-materials" data-id="${c.id}">资料 ${c.materials.length}</button>
          <button class="cc-act primary" data-cact="course-use" data-id="${c.id}">使用</button>
        </div>
        <div class="cc-probs">
        ${c.problems.length ? c.problems.map((p, i) => {
          const delConfirm = UI.confirmDel[c.id] === p.pid;
          return `<div class="cp-row${editing ? ' editing' : ''}">
            <button class="cp-main" data-cact="course-open-problem" data-id="${c.id}" data-pid="${esc(p.pid)}" data-title="${esc(p.title)}">
              <span class="cp-idx">${i + 1}</span>
              <span class="cp-title"><span class="cp-pid">#${esc(p.pid)}</span> ${esc(p.title)}</span>
            </button>
            <button class="cp-as" data-cact="course-assets" data-id="${c.id}" data-pid="${esc(p.pid)}" title="题解与标程">${p.assets.length ? '题解 ' + p.assets.length : '题解 +'}</button>
            ${editing ? (delConfirm
              ? `<span class="cp-confirm-t">删除？</span><button class="cp-mini danger" data-cact="course-prob-del-ok" data-id="${c.id}" data-pid="${esc(p.pid)}">删除</button><button class="cp-mini" data-cact="course-prob-del-cancel" data-id="${c.id}">取消</button>`
              : `<button class="cp-mini" data-cact="course-prob-up" data-id="${c.id}" data-pid="${esc(p.pid)}" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
                 <button class="cp-mini" data-cact="course-prob-down" data-id="${c.id}" data-pid="${esc(p.pid)}" ${i === c.problems.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
                 <button class="cp-mini danger" data-cact="course-prob-del" data-id="${c.id}" data-pid="${esc(p.pid)}">删除</button>`) : ''}
          </div>`;
        }).join('') : `<div class="cp-empty">还没有题目<br><span>输入 OJ 题号或标题关键词，从题库里挑</span></div>`}
        <div class="cp-foot">
          <button class="mini-btn" data-cact="course-prob-edit" data-id="${c.id}">${editing ? '完成' : '编辑题目'}</button>
          <button class="mini-btn primary" data-cact="course-add-problem" data-id="${c.id}">＋ 添加题目</button>
        </div>
        </div>
      </div>`;
    }
    return `<div class="course-card${expanded ? ' open' : ''}" data-cid="${c.id}">
      <div class="cc-head">
        <button class="cc-row" data-cact="course-toggle" data-id="${c.id}" aria-expanded="${expanded ? 'true' : 'false'}" title="${esc(c.title)}">
          ${badge}
          <span class="cc-title">${esc(shownTitle)}</span>
          <span class="cc-count${count ? '' : ' zero'}">${count} 题</span>
          <span class="cc-caret">▾</span>
        </button>
        ${expanded ? `<div class="cc-ops">
          <button class="cc-ico" data-cact="course-edit" data-id="${c.id}" title="编辑课程" aria-label="编辑课程">✎</button>
          <button class="cc-ico" data-cact="course-menu" data-id="${c.id}" title="更多" aria-label="更多">⋯</button>
        </div>` : ''}
      </div>
      ${inner}
    </div>`;
  }

  function renderHome() {
    if (!rec) return '<div class="card empty">课程计划加载中…</div>';
    if (UI.stageFilter !== 'all' && !stageOf(UI.stageFilter)) UI.stageFilter = 'all';
    const cfgOk = configured();
    const stt = statusInfo();
    const stages = sortStages(rec.plan.stages);
    const counts = {};
    rec.plan.courses.forEach(c => { counts[c.stageId] = (counts[c.stageId] || 0) + 1; });
    const total = rec.plan.courses.length;
    const scoped = rec.plan.courses.filter(c => UI.stageFilter === 'all' || c.stageId === UI.stageFilter);
    const seasonCounts = {};
    scoped.forEach(c => { const sn = seasonOf(c); if (sn) seasonCounts[sn] = (seasonCounts[sn] || 0) + 1; });
    if (UI.classFilter !== 'all' && !seasonCounts[UI.classFilter]) UI.classFilter = 'all';
    const visible = c => UI.classFilter === 'all' || seasonOf(c) === UI.classFilter;
    const banners = [];
    if (!cfgOk) banners.push('<div class="course-banner muted">未配置共享盘凭证，课程计划只保存在本机；资料上传与多设备共享不可用</div>');
    if (cfgOk && UI.offlineErr) banners.push(`<div class="course-banner warn">离线 · 显示上次同步${rec.savedAt ? ' ' + fmtTime(rec.savedAt) : ''} 的内容（${esc(UI.offlineErr)}）</div>`);
    if (cfgOk && rec.remoteChanged && rec.dirty) banners.push('<div class="course-banner warn">共享盘有更新，保存时会自动合并；也可 <button class="link-btn" data-cact="course-load-latest">载入最新</button>（会放弃我的修改）</div>');
    if (rec.dirty && rec.lastError && !UI.offlineErr) banners.push(`<div class="course-banner err">上次保存失败：${esc(rec.lastError)}</div>`);

    const tabs = `<button class="stage-chip${UI.stageFilter === 'all' ? ' active' : ''}" data-cact="course-stage-pick" data-id="all">全部 <i>${total}</i></button>` +
      stages.map(s => `<button class="stage-chip${UI.stageFilter === s.id ? ' active' : ''}" data-cact="course-stage-pick" data-id="${s.id}">${esc(s.name)} <i>${counts[s.id] || 0}</i></button>`).join('') +
      `<button class="stage-chip stage-manage" data-cact="course-stages">管理</button>`;
    const classBar = Object.keys(seasonCounts).length ? `<div class="class-tabs">
      <button class="class-chip${UI.classFilter === 'all' ? ' active' : ''}" data-cact="course-class-pick" data-id="all">全部班型</button>
      ${SEASONS.filter(x => seasonCounts[x.name]).map(x => `<button class="class-chip${UI.classFilter === x.name ? ' active' : ''}" data-cact="course-class-pick" data-id="${x.name}"><span class="cc-badge ${x.cls}">${x.short}</span>${x.name} <i>${seasonCounts[x.name]}</i></button>`).join('')}
    </div>` : '';

    const emptyFilter = `<div class="course-empty"><div class="ce-t">没有符合条件的课程</div><div class="ce-s">换个阶段或班型看看</div></div>`;
    let body = '';
    if (!total) {
      body = `<div class="course-empty">
          <div class="ce-t">还没有课程</div>
          <div class="ce-s">按阶段整理课程计划：新建第一门课程，再往里面添加题目、题解与资料</div>
          <button class="btn" data-cact="course-new">＋ 新建课程</button>
        </div>`;
    } else if (UI.stageFilter === 'all') {
      body = stages.map(s => {
        const list = sortCourses(rec.plan.courses.filter(c => c.stageId === s.id && visible(c)));
        if (!list.length) return '';
        return `<div class="stage-group">
          <div class="stage-group-head"><span class="sg-name">${esc(s.name)}</span><span class="sg-count">${list.length} 门课程</span></div>
          <div class="course-list">${list.map(courseCardHtml).join('')}</div>
        </div>`;
      }).join('') || emptyFilter;
    } else {
      const list = sortCourses(scoped.filter(visible));
      body = list.length ? `<div class="course-list">${list.map(courseCardHtml).join('')}</div>`
        : (UI.classFilter !== 'all' ? emptyFilter
          : `<div class="course-empty"><div class="ce-t">这个阶段还没有课程</div><div class="ce-s">新建课程时会默认放进当前阶段</div><button class="btn" data-cact="course-new">＋ 新建课程</button></div>`);
    }
    return `<div class="course-page">
      <div class="course-top">
        <div class="course-top-row">
          <div class="course-h">课程计划</div>
          <div class="course-sync ${stt.cls}"><span class="dot"></span>${esc(stt.text)}</div>
        </div>
        <div class="course-tools">
          <button class="mini-btn add" data-cact="course-new">＋ 新建课程</button>
          <button class="mini-btn" data-cact="course-refresh" ${!cfgOk || UI.refreshBusy ? 'disabled' : ''}>${UI.refreshBusy ? '刷新中…' : '刷新'}</button>
          <button class="mini-btn${rec.dirty ? ' primary' : ''}" data-cact="course-save" ${!cfgOk || UI.saving ? 'disabled' : ''}>${UI.saving ? '保存中…' : '保存'}</button>
          <button class="mini-btn" data-cact="course-share-stage">分享</button>
        </div>
      </div>
      ${banners.join('')}
      <div class="stage-tabs">${tabs}</div>
      ${classBar}
      <div class="course-body">${body}</div>
      <div class="course-tip">课程计划与资料存在共享盘 courses/ 目录，所有老师共用一份。修改后点「保存」写入；多人同时改会自动合并，同一处改成不同内容时会询问你。</div>
    </div>`;
  }

  /* ======================= 渲染：阶段管理子页 ======================= */
  function renderStages() {
    const stages = sortStages(rec.plan.stages);
    const rows = stages.map((s, i) => {
      const n = rec.plan.courses.filter(c => c.stageId === s.id).length;
      return `<div class="stage-item">
        <div class="stage-item-main">
          <div class="stage-item-name">${esc(s.name)}</div>
          <div class="stage-item-desc">${esc(s.desc || '（无说明）')} · ${n} 门课程</div>
        </div>
        <div class="stage-item-ops">
          <button class="mini-btn" data-cact="course-stage-up" data-id="${s.id}" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
          <button class="mini-btn" data-cact="course-stage-down" data-id="${s.id}" ${i === stages.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
          <button class="mini-btn" data-cact="course-stage-rename" data-id="${s.id}">编辑</button>
          <button class="mini-btn danger" data-cact="course-stage-del" data-id="${s.id}">删除</button>
        </div>
      </div>`;
    }).join('');
    return `<div class="course-page">
      <div class="course-sub-head">
        <div class="course-h">阶段管理</div>
        <div class="muted small">阶段用来区分课程进度（零基础 / 入门 / 基础 …），可以按自己的体系改名、增删与排序</div>
      </div>
      <div class="stage-list">${rows}</div>
      <div class="card stage-add">
        <div class="label">新增阶段</div>
        <div class="stage-add-row">
          <input class="input" id="course-stage-new" maxlength="16" placeholder="阶段名称（如：CSP-J 冲刺）">
          <button class="btn sm" data-cact="course-stage-add">添加</button>
        </div>
        <div class="muted small">最多 16 个字；删除阶段时其下课程会自动移到第一个阶段</div>
      </div>
    </div>`;
  }

  /* ======================= 渲染：添加题目子页 ======================= */
  function localProblemCandidates(q) {
    const kw = String(q || '').trim().toLowerCase();
    const map = new Map();
    (DB.state.ojHomeworks || []).forEach(h => {
      (h.problems || []).forEach(p => {
        const id = String(p.probId || p.pid || '').trim().replace(/^#/, '');
        if (!id || map.has(id)) return;
        const title = String(p.title || '').trim() || ('题目 ' + id);
        map.set(id, { id, title, from: h.name || '' });
      });
    });
    let list = Array.from(map.values());
    if (kw) list = list.filter(p => p.id.toLowerCase().includes(kw) || p.title.toLowerCase().includes(kw));
    else list = list.slice(0, 20);
    return list.slice(0, 30);
  }
  function addResultsHtml() {
    const a = UI.add;
    if (!a) return '';
    const c = courseOf(a.courseId);
    if (!c) return '';
    const q = String(a.q || '').trim();
    const has = pid => c.problems.some(p => p.pid === String(pid));
    const rows = (a.results || []).map(p => {
      const added = has(p.id);
      const stat = (p.accepted != null || p.submitted != null)
        ? `通过 ${p.accepted != null ? esc(p.accepted) : '—'} · 提交 ${p.submitted != null ? esc(p.submitted) : '—'}` : '';
      return `<div class="add-row">
        <div class="add-main">
          <div class="add-title"><span class="add-id">#${esc(p.id)}</span> ${esc(p.title)}</div>
          ${stat ? `<div class="add-meta">${stat}</div>` : ''}
        </div>
        <button class="mini-btn${added ? '' : ' primary'}" data-cact="course-add-pick" data-pid="${esc(p.id)}" data-title="${esc(p.title)}" ${added ? 'disabled' : ''}>${added ? '已添加' : '添加'}</button>
      </div>`;
    }).join('');
    let state = '';
    if (a.busy) state = '<div class="add-state"><span class="spin"></span>搜索中…</div>';
    else if (a.err) state = `<div class="add-state err">${esc(a.err)} <button class="link-btn" data-cact="course-add-retry">重试</button>${/登录/.test(a.err) ? ' <button class="link-btn" data-cact="course-open-login">去登录 OJ</button>' : ''}</div>`;
    else if (q && a.searched === q && !rows) state = '<div class="add-state">没有搜到匹配的题目：换个关键词，或直接输入完整题号</div>';
    else if (!q) state = '<div class="add-state muted">输入 OJ 题号或标题关键词，从题库里挑；下方也会列出本机已同步作业里的题目</div>';
    const numQ = /^\d+$/.test(q);
    const exactIn = (a.results || []).some(p => String(p.id) === q);
    const direct = numQ && !exactIn && !has(q)
      ? `<div class="add-row add-direct"><div class="add-main"><div class="add-title"><span class="add-id">#${esc(q)}</span> 直接添加这道题</div><div class="add-meta">不走搜索，直接按题号加入（会尝试读取题目标题）</div></div><button class="mini-btn primary" data-cact="course-add-direct" data-pid="${esc(q)}">添加 #${esc(q)}</button></div>` : '';
    const local = localProblemCandidates(q).filter(p => !has(p.id)).filter(p => !(a.results || []).some(r => String(r.id) === p.id));
    const localHtml = local.length
      ? `<div class="add-sec-t">本机已同步作业里的题目</div>` + local.map(p => `<div class="add-row">
          <div class="add-main"><div class="add-title"><span class="add-id">#${esc(p.id)}</span> ${esc(p.title)}</div><div class="add-meta">来自作业「${esc(p.from)}」</div></div>
          <button class="mini-btn primary" data-cact="course-add-pick" data-pid="${esc(p.id)}" data-title="${esc(p.title)}">添加</button>
        </div>`).join('')
      : '';
    return `<div class="add-list">${rows}${direct}</div>${state}${localHtml}`;
  }
  function renderAddResults() {
    const box = document.getElementById('course-add-results');
    if (!box || !UI.add) return;
    box.innerHTML = addResultsHtml();
    /* 搜索结果区是局部重绘，按钮需重新绑定动作（#view 整体重绘时 bindView 绑定的监听已随旧节点丢弃） */
    box.querySelectorAll('[data-cact]').forEach(el => {
      el.onclick = e => { e.stopPropagation(); onAct(el.dataset.cact, el); };
    });
    const c = courseOf(UI.add.courseId);
    const cnt = document.getElementById('course-add-count');
    if (cnt && c) cnt.textContent = '已选 ' + c.problems.length + ' 题';
  }
  function renderAdd() {
    const a = UI.add;
    const c = a && courseOf(a.courseId);
    if (!c) return '<div class="card empty">课程不存在</div>';
    return `<div class="course-page add-page">
      <div class="course-sub-head">
        <div class="course-h">添加题目</div>
        <div class="muted small">课程：${esc(c.title)} · 点「添加」即可加入，可连续添加多题</div>
      </div>
      <div class="add-search">
        <input class="input" id="course-add-q" type="search" autocomplete="off" enterkeyhint="search" placeholder="输入题号或标题关键词" value="${esc(a.q || '')}">
      </div>
      <div id="course-add-results">${addResultsHtml()}</div>
      <div class="add-foot">
        <div class="add-count" id="course-add-count">已选 ${c.problems.length} 题</div>
        <button class="btn sm" data-cact="course-add-done">完成</button>
      </div>
    </div>`;
  }
  function renderSub() {
    const V = (APP().V) || {};
    if (V.sub === 'course-add') return renderAdd();
    if (V.sub === 'course-stages') return renderStages();
    return '<div class="card empty">页面不存在</div>';
  }

  /* ======================= 弹窗表单（普通 modal） ======================= */
  function openCourseForm(c) {
    const isNew = !c;
    const stages = sortStages(rec.plan.stages);
    const defStage = (UI.stageFilter !== 'all' && stageOf(UI.stageFilter)) ? UI.stageFilter : (stages[0] || {}).id;
    const curStage = c ? c.stageId : defStage;
    U.modal(`<h3>${isNew ? '新建课程' : '编辑课程'}</h3>
      <div class="field"><label class="label">所属阶段</label>
        <select class="select" id="cf-stage">${stages.map(s => `<option value="${esc(s.id)}" ${curStage === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="field"><label class="label">课程名称（必填）</label>
        <input class="input" id="cf-title" maxlength="40" placeholder="如：第3讲 循环结构" value="${esc(c ? c.title : '')}"></div>
      <div class="field"><label class="label">备注（选填，随共享盘多设备共享）</label>
        <textarea class="input" id="cf-note" rows="3" maxlength="500" placeholder="上课提醒、进度说明等">${esc(c ? c.note : '')}</textarea></div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>${isNew ? '创建' : '保存'}</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      const okBtn = m.querySelector('[data-ok]');
      const titleEl = m.querySelector('#cf-title');
      if (isNew) setTimeout(() => { try { titleEl.focus(); } catch (_) {} }, 60);
      okBtn.onclick = async () => {
        const title = titleEl.value.trim();
        if (!title) { U.toast('请填写课程名称'); titleEl.focus(); return; }
        const stageId = m.querySelector('#cf-stage').value;
        const note = m.querySelector('#cf-note').value.trim();
        okBtn.disabled = true;
        if (isNew) {
          const sib = rec.plan.courses.filter(x => x.stageId === stageId);
          const maxOrder = sib.length ? Math.max(...sib.map(x => Number(x.order) || 0)) : 0;
          const nc = { id: genCourseId(), stageId, order: maxOrder + 10, title: title.slice(0, 40), note: note.slice(0, 500),
            createdAt: now(), updatedAt: now(), useCount: 0, lastUsedAt: 0, lastUse: null, problems: [], materials: [] };
          rec.plan.courses.push(nc);
          UI.expanded = { [nc.id]: true };
          if (UI.stageFilter !== 'all' && UI.stageFilter !== stageId) UI.stageFilter = 'all';
        } else {
          const t = courseOf(c.id);
          if (!t) { U.closeModal(); return; }
          t.title = title.slice(0, 40); t.note = note.slice(0, 500); t.stageId = stageId; t.updatedAt = now();
        }
        U.closeModal();
        await markDirty(); redraw();
      };
    });
  }

  function openStageForm(st) {
    const isNew = !st;
    U.modal(`<h3>${isNew ? '新增阶段' : '编辑阶段'}</h3>
      <div class="field"><label class="label">阶段名称（必填，最多 16 字）</label>
        <input class="input" id="sf-name" maxlength="16" placeholder="如：基础" value="${esc(st ? st.name : '')}"></div>
      <div class="field"><label class="label">说明（选填，最多 60 字）</label>
        <input class="input" id="sf-desc" maxlength="60" placeholder="这个阶段大致讲什么" value="${esc(st ? st.desc : '')}"></div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>${isNew ? '添加' : '保存'}</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      const nameEl = m.querySelector('#sf-name');
      setTimeout(() => { try { nameEl.focus(); } catch (_) {} }, 60);
      m.querySelector('[data-ok]').onclick = async () => {
        const name = nameEl.value.trim(), desc = m.querySelector('#sf-desc').value.trim();
        if (!name) { U.toast('请填写阶段名称'); nameEl.focus(); return; }
        if (rec.plan.stages.some(s => s.name === name && (!st || s.id !== st.id))) { U.toast('已有同名阶段'); return; }
        U.closeModal();
        if (isNew) await addStage(name, desc); else await renameStage(st.id, name, desc);
        redraw();
      };
    });
  }

  function openAssetRename(a) {
    U.modal(`<h3>重命名文件</h3>
      <p class="muted small">只改显示名（可保留或修改扩展名），共享盘上的实际文件不变</p>
      <div class="field"><input class="input" id="af-name" maxlength="80" value="${esc(a.name)}"></div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>保存</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      const inp = m.querySelector('#af-name');
      setTimeout(() => { try { inp.focus(); inp.select(); } catch (_) {} }, 60);
      m.querySelector('[data-ok]').onclick = async () => {
        const nm = inp.value.trim();
        if (!nm) { U.toast('请填写文件名'); return; }
        a.name = cleanFileName(nm);
        U.closeModal();
        await markDirty(); await autoSaveQuiet(); redraw();
      };
    });
  }

  /* ======================= 底部面板（独立 sheet-root） ======================= */
  function sheetRoot() {
    let r = document.getElementById('sheet-root');
    if (!r) { r = document.createElement('div'); r.id = 'sheet-root'; document.body.appendChild(r); }
    return r;
  }
  function openSheet(s) { UI.sheet = s; renderSheet(); }
  function closeSheet() {
    UI.sheet = null; UI.use = null; UI.assetNote = '';
    const root = document.getElementById('sheet-root');
    if (root) root.innerHTML = '';
  }
  function isPreviewable(a) { const e = extOf(a.name); return TEXT_EXT.has(e) || IMG_EXT.has(e); }
  function assetRowHtml(a, isProblem) {
    const ext = extOf(a.name);
    const kindTag = isProblem ? '' : `<span class="as-kind">${esc(KINDS[a.kind] || '资料')}</span>`;
    return `<div class="as-row">
      <button class="as-main" data-cact="asset-open" data-aid="${esc(a.id)}">
        <span class="as-ico">${esc((ext || '?').toUpperCase().slice(0, 4))}</span>
        <span class="as-info">
          <span class="as-name">${esc(a.name)}</span>
          <span class="as-meta">${fmtSize(a.size)} · ${fmtTime(a.at)}${isPreviewable(a) ? '' : ' · 用其他应用打开'}${kindTag}</span>
        </span>
      </button>
      <button class="as-more" data-cact="asset-menu" data-aid="${esc(a.id)}" aria-label="更多操作">⋯</button>
    </div>`;
  }
  function assetSheetHtml(s) {
    const c = courseOf(s.courseId);
    if (!c) return '';
    const p = s.pid ? c.problems.find(x => x.pid === s.pid) : null;
    if (s.pid && !p) return '';
    const tab = PROB_KINDS.some(k => k[0] === UI.assetTab) ? UI.assetTab : 'solution';
    const tabs = PROB_KINDS.map(([k, lab]) => {
      const n = p.assets.filter(a => a.kind === k).length;
      return `<button class="as-tab${tab === k ? ' active' : ''}" data-cact="asset-tab" data-kind="${k}">${lab} ${n}</button>`;
    }).join('');
    const list = p.assets.filter(a => a.kind === tab);
    const kindLabel = KINDS[tab] || '题解';
    const canUp = configured() && !UI.upload;
    const emptyText = tab === 'solution' ? '还没有题解，上传讲解文档或思路说明' : tab === 'code' ? '还没有标程，上传参考代码' : '还没有其他文件';
    return `<div class="cs-head">
        <div class="cs-title">#${esc(p.pid)} ${esc(p.title)}</div>
        <button class="cs-close" data-cact="sheet-close" aria-label="关闭">×</button>
      </div>
      <div class="as-tabs">${tabs}</div>
      <div class="cs-body">${list.length ? list.map(a => assetRowHtml(a, true)).join('') : `<div class="as-empty">${emptyText}</div>`}</div>
      <div class="cs-foot">
        ${UI.upload ? `<div class="as-uploading"><span class="spin"></span>正在上传 ${esc(UI.upload.name)}…</div>` : (UI.assetNote ? `<div class="as-note">${esc(UI.assetNote)}</div>` : '')}
        <button class="btn" data-cact="asset-upload" data-kind="${tab}" ${canUp ? '' : 'disabled'}>＋ 上传${kindLabel}</button>
        ${!configured() ? '<div class="muted small">未配置共享盘凭证，无法上传或下载文件</div>' : ''}
      </div>`;
  }
  function materialSheetHtml(s) {
    const c = courseOf(s.courseId);
    if (!c) return '';
    const list = c.materials || [];
    const mk = MAT_KINDS.some(k => k[0] === UI.matKind) ? UI.matKind : 'handout';
    const canUp = configured() && !UI.upload;
    return `<div class="cs-head">
        <div class="cs-title">资料 · ${esc(c.title)}</div>
        <button class="cs-close" data-cact="sheet-close" aria-label="关闭">×</button>
      </div>
      <div class="cs-body">${list.length ? list.map(a => assetRowHtml(a, false)).join('') : '<div class="as-empty">还没有资料，上传课件、讲义或代码</div>'}</div>
      <div class="cs-foot">
        <div class="mat-kind-row"><span class="muted small">分类</span><select id="course-mat-kind" class="select sm">${MAT_KINDS.map(([k, l]) => `<option value="${k}" ${mk === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${UI.upload ? `<div class="as-uploading"><span class="spin"></span>正在上传 ${esc(UI.upload.name)}…</div>` : (UI.assetNote ? `<div class="as-note">${esc(UI.assetNote)}</div>` : '')}
        <button class="btn" data-cact="asset-upload" data-kind="${mk}" ${canUp ? '' : 'disabled'}>＋ 上传资料</button>
        ${!configured() ? '<div class="muted small">未配置共享盘凭证，无法上传或下载文件</div>' : ''}
      </div>`;
  }
  function menuSheetHtml(s) {
    const c = courseOf(s.courseId);
    if (!c) return '';
    const st = stageOf(c.stageId);
    const sibs = sortCourses(rec.plan.courses.filter(x => x.stageId === c.stageId));
    const i = sibs.findIndex(x => x.id === c.id);
    return `<div class="cs-head"><div class="cs-title">《${esc(c.title)}》</div><button class="cs-close" data-cact="sheet-close" aria-label="关闭">×</button></div>
      <div class="cs-body menu-list">
        <button class="menu-item" data-cact="course-edit" data-id="${c.id}">重命名 / 编辑备注与阶段</button>
        <button class="menu-item" data-cact="course-dup" data-id="${c.id}">复制课程</button>
        <button class="menu-item" data-cact="course-up" data-id="${c.id}" ${i <= 0 ? 'disabled' : ''}>上移</button>
        <button class="menu-item" data-cact="course-down" data-id="${c.id}" ${i >= sibs.length - 1 ? 'disabled' : ''}>下移</button>
        <button class="menu-item" data-cact="course-share" data-id="${c.id}">分享此课程（生成图片）</button>
        <button class="menu-item danger" data-cact="course-del" data-id="${c.id}">删除课程</button>
      </div>
      <div class="cs-foot muted small">阶段：${esc(st ? st.name : '—')} · 删除课程只从清单移除，点「保存」后生效；共享盘上的资料文件会保留</div>`;
  }
  function conflictSheetHtml(s) {
    const list = s.conflicts || [];
    const rows = list.map(c => {
      const ch = UI.conflictChoices[c.key] === 'local' ? 'local' : 'remote';
      return `<div class="cf-item">
        <div class="cf-title">${esc(c.title)}${c.field ? ' · ' + esc(c.field) : ''}</div>
        <div class="cf-opts">
          <button class="cf-opt${ch === 'remote' ? ' active' : ''}" data-cact="conflict-choose" data-key="${esc(c.key)}" data-side="remote"><b>用共享盘最新</b><span>${esc(c.remoteText || '')}</span></button>
          <button class="cf-opt${ch === 'local' ? ' active' : ''}" data-cact="conflict-choose" data-key="${esc(c.key)}" data-side="local"><b>用我的</b><span>${esc(c.localText || '')}</span></button>
        </div>
      </div>`;
    }).join('');
    return `<div class="cs-head"><div class="cs-title">保存冲突（${list.length} 处）</div><button class="cs-close" data-cact="sheet-close" aria-label="关闭">×</button></div>
      <div class="cs-body">
        <div class="muted small cf-tip">别人先保存了这些位置，且和你改的不一样。默认全部选「用共享盘最新」，可逐项改成「用我的」；确认后才会写入。</div>
        ${rows}
      </div>
      <div class="cs-foot cf-foot">
        <button class="btn secondary" data-cact="conflict-cancel">取消</button>
        <button class="btn" data-cact="conflict-confirm">确认并保存</button>
      </div>`;
  }
  function useSheetHtml(s) {
    const c = courseOf(s.courseId);
    if (!c) return '';
    const bound = DB.state.classes.filter(x => /^\d+$/.test(String(x.ojClassNo || '')));
    const unbound = DB.state.classes.filter(x => !/^\d+$/.test(String(x.ojClassNo || '')));
    const cls = bound.find(x => x.id === s.classId) || null;
    const dis = UI.busy ? 'disabled' : '';
    let body = '';
    if (s.stage === 'done') {
      const r = s.result || {};
      body = `<div class="use-done">
          <div class="use-ok">✓</div>
          <div class="use-done-t">${esc(s.msg || '已记录使用')}</div>
          <div class="use-done-s">使用次数 +1${r.hwId ? ' · 作业编号 #' + esc(r.hwId) : ''}；已尝试自动保存到共享盘</div>
          <div class="use-btns">
            ${r.hwId && cls ? `<button class="btn secondary" data-cact="use-open-hw" data-hw="${esc(r.hwId)}" data-class="${esc(cls.ojClassNo)}">查看作业</button>` : ''}
            <button class="btn" data-cact="sheet-close">知道了</button>
          </div>
        </div>`;
    } else {
      const classOpts = bound.length
        ? bound.map(x => `<option value="${x.id}" ${s.classId === x.id ? 'selected' : ''}>${esc(x.name)} · OJ 班号 ${esc(x.ojClassNo)} · ${DB.classStudents(x.id).length} 人</option>`).join('')
        : '<option value="">（没有已绑定 OJ 班号的班级）</option>';
      const unboundHint = unbound.length ? `<div class="muted small">未绑定 OJ 班号：${unbound.map(x => esc(x.name)).join('、')}（先在班级详情绑定 OJ 班号）</div>` : '';
      const probs = c.problems;
      const probList = probs.length
        ? `<div class="use-probs"><div class="use-probs-t">共 ${probs.length} 题 · 按课程顺序</div>${probs.slice(0, 10).map((p, i) => `<div class="use-prob">${i + 1}. #${esc(p.pid)} ${esc(p.title)}</div>`).join('')}${probs.length > 10 ? `<div class="muted small">… 等共 ${probs.length} 题</div>` : ''}</div>`
        : '<div class="use-probs"><div class="use-warn">课程里还没有题目，不能建作业</div></div>';
      const stageText = s.stage === 'busy' ? `<div class="use-state"><span class="spin"></span>${esc(s.msg || '处理中…')}</div>`
        : s.stage === 'checking' ? `<div class="use-state"><span class="spin"></span>${esc(s.msg || '正在核对…')}</div>`
        : s.stage === 'opened' ? `<div class="use-state ok">已在 OJ 打开新建作业页。${esc(s.msg || '')}</div>`
        : s.stage === 'fail' ? `<div class="use-state err">${esc(s.msg || '未成功')}</div>`
        : (s.msg ? `<div class="use-state">${esc(s.msg)}</div>` : '');
      const formDisabled = (s.stage === 'busy' || s.stage === 'checking' || s.stage === 'opened') ? 'disabled' : '';
      let actions = '';
      if (s.stage === 'form' || s.stage === 'fail') {
        actions = `<button class="btn secondary" data-cact="sheet-close">取消</button>
          <button class="btn" data-cact="use-open" ${!cls || !probs.length ? 'disabled' : ''}>打开 OJ 新建页</button>`;
        if (s.stage === 'fail' && s.opened) actions += `<button class="btn" data-cact="use-verify">再核对一次</button>`;
      } else if (s.stage === 'opened') {
        actions = `<button class="btn secondary" data-cact="use-open">重新打开新建页</button>
          <button class="btn" data-cact="use-verify">我已提交，核对结果</button>`;
      } else if (s.stage === 'busy' || s.stage === 'checking') {
        actions = `<button class="btn secondary" data-cact="sheet-close" ${dis}>取消</button><button class="btn" disabled>请稍候…</button>`;
      }
      const manual = (s.stage === 'opened' || s.stage === 'fail')
        ? `<div class="use-manual"><button class="link-btn" data-cact="use-manual">没找到或无法核对？手动标记已使用</button></div>` : '';
      body = `<div class="cs-body use-body">
          ${stageText}
          <div class="field"><label class="label">选择班级（仅列出已绑定 OJ 班号的班级）</label>
            <select class="select" id="use-class" ${formDisabled}>${classOpts}</select>${unboundHint}</div>
          <div class="field"><label class="label">作业名称（默认 = 课程名，最多 60 字）</label>
            <input class="input" id="use-title" maxlength="60" value="${esc(s.title || '')}" ${formDisabled}></div>
          <div class="field"><label class="label">截止日期（当日 23:59）</label>
            <input class="input" id="use-end" type="date" min="${U.today()}" value="${esc(s.endDate || '')}" ${formDisabled}></div>
          <div class="field"><label class="label">作业说明（选填；默认空，不会把课程内部备注发给学生）</label>
            <textarea class="input" id="use-desc" rows="2" maxlength="500" ${formDisabled}>${esc(s.desc || '')}</textarea></div>
          ${probList}
          <div class="muted small">流程：点「打开 OJ 新建页」→ 软件在 OJ 页面里尝试预填标题/时间/说明与题目 → 你在 OJ 页面核对并手动点提交 → 回到这里点「我已提交，核对结果」。核对到新作业才记使用次数，超时不会重复创建。</div>
          ${manual}
        </div>
        <div class="cs-foot use-foot">${actions}</div>`;
    }
    return `<div class="cs-head"><div class="cs-title">使用课程 · ${esc(c.title)}</div><button class="cs-close" data-cact="sheet-close" aria-label="关闭">×</button></div>${body}`;
  }
  function renderSheet() {
    const s = UI.sheet;
    const root = sheetRoot();
    if (!s) { root.innerHTML = ''; return; }
    let inner = '';
    if (s.type === 'assets') inner = assetSheetHtml(s);
    else if (s.type === 'materials') inner = materialSheetHtml(s);
    else if (s.type === 'menu') inner = menuSheetHtml(s);
    else if (s.type === 'use') inner = useSheetHtml(UI.use || s);
    else if (s.type === 'conflict') inner = conflictSheetHtml(s);
    if (!inner) { root.innerHTML = ''; return; }
    root.innerHTML = `<div class="csheet-mask"><div class="csheet" role="dialog" aria-modal="true">${inner}</div></div>`;
    bindSheet();
  }
  function bindSheet() {
    const root = document.getElementById('sheet-root');
    if (!root) return;
    root.querySelectorAll('[data-cact]').forEach(el => {
      el.onclick = e => { e.stopPropagation(); onAct(el.dataset.cact, el); };
    });
    const mask = root.querySelector('.csheet-mask');
    if (mask) mask.onclick = e => { if (e.target === mask) closeSheet(); };
    const mk = document.getElementById('course-mat-kind');
    if (mk) mk.onchange = () => { UI.matKind = mk.value; };
    const uc = document.getElementById('use-class');
    if (uc) uc.onchange = () => { if (UI.use) { UI.use.classId = uc.value; UI.use.confirmSame = false; } };
    const ut = document.getElementById('use-title');
    if (ut) ut.oninput = () => { if (UI.use) UI.use.confirmSame = false; };
  }
  function redraw() {
    const app = APP();
    if (app && app.render) app.render();
    if (UI.sheet) renderSheet();
  }

  /* ======================= 资产操作（预览 / 打开 / 菜单 / 上传） ======================= */
  function sheetContext() {
    const s = UI.sheet;
    if (!s || !s.courseId) return null;
    const c = courseOf(s.courseId);
    if (!c) return null;
    if (s.type === 'assets') {
      const p = c.problems.find(x => x.pid === s.pid);
      return p ? { c, p, list: p.assets } : null;
    }
    if (s.type === 'materials') return { c, p: null, list: c.materials };
    return { c, p: null, list: null };
  }
  function showPreviewModal(a, bodyHtml, preText, onClose) {
    const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
    const hasExt = !!(np && typeof np.openSharedFile === 'function');
    U.modal(`<h3 class="asset-preview-title">${esc(a.name)}</h3>
      <div class="asset-preview">${bodyHtml}</div>
      <div class="modal-foot">
        ${hasExt ? '<button class="btn secondary" data-ext>用其他应用打开</button>' : ''}
        <button class="btn" data-close>关闭</button>
      </div>`, m => {
      if (preText != null) { const pre = m.querySelector('.asset-preview-text'); if (pre) pre.textContent = preText; }
      m.querySelector('[data-close]').onclick = () => { U.closeModal(); if (onClose) { try { onClose(); } catch (_) {} } };
      const extBtn = m.querySelector('[data-ext]');
      if (extBtn) extBtn.onclick = async () => { try { await openExternally(a); } catch (e) { U.toast('打开失败：' + errText(e)); } };
    });
  }
  async function openExternally(a, bytes) {
    const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
    const data = bytes || (await getAssetBytes(a)).bytes;
    if (np && typeof np.openSharedFile === 'function') {
      const r = await np.openSharedFile({ name: a.name, mime: a.mime || mimeOf(a.name), base64: SHARE.b64Of(data) });
      if (r && r.ok === false) { U.toast(r.reason || '未找到可打开该文件的应用'); return false; }
      return true;
    }
    const blob = new Blob([data], { type: a.mime || mimeOf(a.name) });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = a.name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 5000);
    U.toast('已下载 ' + a.name);
    return true;
  }
  async function openAsset(a) {
    UI.assetNote = '';
    try {
      const { bytes } = await getAssetBytes(a);
      const ext = extOf(a.name);
      if (IMG_EXT.has(ext)) {
        const blob = new Blob([bytes], { type: a.mime || mimeOf(a.name) });
        const url = URL.createObjectURL(blob);
        showPreviewModal(a, `<img class="asset-preview-img" src="${url}" alt="${esc(a.name)}">`, null, () => { try { URL.revokeObjectURL(url); } catch (_) {} });
      } else if (TEXT_EXT.has(ext)) {
        const total = bytes.length;
        const cut = bytes.length > 300 * 1024 ? bytes.subarray(0, 300 * 1024) : bytes;
        const text = dec.decode(cut);
        const note = total > 300 * 1024 ? `<div class="muted small">文件较大（${fmtSize(total)}），仅预览前 300 KB</div>` : '';
        showPreviewModal(a, `${note}<pre class="asset-preview-text"></pre>`, text);
      } else {
        await openExternally(a, bytes);
      }
    } catch (e) {
      const msg = '打开失败：' + errText(e);
      UI.assetNote = msg; renderSheet(); U.toast(msg);
    }
  }
  function openAssetMenu(a) {
    U.modal(`<h3 class="asset-menu-title">${esc(a.name)}</h3>
      <div class="menu-list modal-menu">
        ${isPreviewable(a) ? '<button class="menu-item" data-m="open">预览</button>' : ''}
        <button class="menu-item" data-m="ext">用其他应用打开</button>
        <button class="menu-item" data-m="rename">重命名（只改显示名）</button>
        <button class="menu-item danger" data-m="del">删除（只从清单移除）</button>
      </div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelectorAll('[data-m]').forEach(b => { b.onclick = async () => {
        const act = b.dataset.m;
        U.closeModal();
        if (act === 'open') await openAsset(a);
        else if (act === 'ext') { try { await openExternally(a); } catch (e) { U.toast('打开失败：' + errText(e)); } }
        else if (act === 'rename') openAssetRename(a);
        else if (act === 'del') confirmAssetDelete(a);
      }; });
    });
  }
  function confirmAssetDelete(a) {
    U.modal(`<h3>删除文件</h3><p class="muted">将把「${esc(a.name)}」从课程清单里移除（共享盘上的文件本体保留，不影响其他人已有的引用）。确定删除？</p>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn danger" data-ok>删除</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = async () => {
        const ctx = sheetContext();
        U.closeModal();
        if (!ctx || !ctx.list) return;
        const i = ctx.list.findIndex(x => x.id === a.id);
        if (i >= 0) {
          ctx.list.splice(i, 1); ctx.c.updatedAt = now();
          await markDirty(); await autoSaveQuiet(); redraw();
          U.toast('已删除，点「保存」后对其他人生效');
        }
      };
    });
  }
  function pickAndUpload(kind) {
    const s = UI.sheet;
    if (!s) return;
    if (!configured()) { U.toast('未配置共享盘凭证，无法上传'); return; }
    if (UI.upload) { U.toast('正在上传其他文件，请稍候'); return; }
    const courseId = s.courseId, pid = s.type === 'assets' ? s.pid : '';
    const sel = document.getElementById('course-mat-kind');
    const useKind = s.type === 'materials' ? (sel ? sel.value : 'handout') : kind;
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = true; inp.accept = EXT_ACCEPT;
    inp.style.position = 'fixed'; inp.style.left = '-9999px';
    document.body.appendChild(inp);
    inp.onchange = async () => {
      const files = Array.from(inp.files || []);
      inp.remove();
      for (const f of files) {
        let bytes;
        try { bytes = new Uint8Array(await f.arrayBuffer()); }
        catch (e) { U.toast('读取文件失败：' + errText(e)); continue; }
        await uploadBytes(f.name, bytes, useKind, courseId, pid, f.type || '');
      }
    };
    inp.click();
  }

  /* ======================= 添加题目搜索 ======================= */
  async function doSearch() {
    const a = UI.add;
    if (!a) return;
    const q = String(a.q || '').trim();
    a.err = ''; a.results = [];
    if (!q) { a.busy = false; a.searched = ''; renderAddResults(); return; }
    if (!(OJ.isNative && OJ.isNative())) { a.busy = false; a.err = ''; a.searched = q; renderAddResults(); return; }
    a.busy = true; renderAddResults();
    const seq = ++UI.addSeq;
    let r;
    try { r = await OJ.searchProblems(q); }
    catch (e) { r = { ok: false, reason: e.message || '搜索失败' }; }
    if (!UI.add || UI.add !== a || seq !== UI.addSeq) return;
    a.busy = false; a.searched = q;
    if (r && r.ok) a.results = (r.problems || []).slice(0, 40);
    else { a.results = []; a.err = (r && r.reason) || '搜索失败'; }
    renderAddResults();
  }
  function bindAddInput() {
    const inp = document.getElementById('course-add-q');
    if (!inp || inp.dataset.bound === '1') return;
    inp.dataset.bound = '1';
    let composing = false;
    const apply = () => {
      if (!UI.add) return;
      UI.add.q = inp.value;
      clearTimeout(UI.addTimer);
      UI.addTimer = setTimeout(doSearch, 400);
    };
    inp.addEventListener('compositionstart', () => { composing = true; });
    inp.addEventListener('compositionend', () => { composing = false; setTimeout(apply, 0); });
    inp.addEventListener('input', () => { if (composing || inp.isComposing) return; apply(); });
  }
  function openAddPage(courseId) {
    const app = APP();
    if (!app.V) return;
    UI.add = { courseId, q: '', results: [], busy: false, err: '', searched: '' };
    UI.addSeq++;
    if (app.pushNav) app.pushNav();
    app.V.sub = 'course-add';
    UI.addFocus = true;
    app.render();
    window.scrollTo(0, 0);
  }
  function finishAdd() {
    const app = APP();
    UI.add = null; clearTimeout(UI.addTimer);
    if (app.backFromSub) app.backFromSub();
    else { app.V.sub = null; app.render(); }
  }

  /* ======================= 使用课程：打开新建页 / 回查确认 ======================= */
  function openUseSheet(courseId) {
    const c = courseOf(courseId);
    if (!c) return;
    const bound = DB.state.classes.filter(x => /^\d+$/.test(String(x.ojClassNo || '')));
    const active = DB.activeClass();
    const defClass = (active && bound.some(x => x.id === active.id)) ? active.id : (bound[0] ? bound[0].id : '');
    const d = new Date(Date.now() + 7 * 86400000);
    const endDate = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    UI.use = { courseId, classId: defClass, title: c.title.slice(0, 60), endDate, desc: '', stage: 'form', msg: '', opened: false, baseline: [], confirmSame: false, result: null };
    UI.busy = '';
    openSheet({ type: 'use' });
  }
  function readUseForm() {
    const s = UI.use; if (!s) return null;
    const uc = document.getElementById('use-class'); if (uc) s.classId = uc.value;
    const ut = document.getElementById('use-title'); if (ut) s.title = ut.value.trim().slice(0, 60);
    const ue = document.getElementById('use-end'); if (ue) s.endDate = ue.value;
    const ud = document.getElementById('use-desc'); if (ud) s.desc = ud.value.trim().slice(0, 500);
    return s;
  }
  async function useOpen() {
    const s = readUseForm(); if (!s) return;
    const c = courseOf(s.courseId); if (!c) return;
    const cls = DB.state.classes.find(x => x.id === s.classId);
    if (!cls || !/^\d+$/.test(String(cls.ojClassNo || ''))) { U.toast('请选择已绑定 OJ 班号的班级'); return; }
    if (!s.title) { U.toast('请填写作业名称'); return; }
    if (!c.problems.length) { U.toast('课程里还没有题目'); return; }
    if (UI.busy) return;
    UI.busy = 'use-open';
    s.stage = 'busy'; s.msg = '正在读取班级现有作业…'; renderSheet();
    try {
      let baseline = DB.state.ojHomeworks.filter(h => String(h.classNo) === String(cls.ojClassNo)).map(h => String(h.hwId));
      if (OJ.isNative && OJ.isNative() && OJ.fetchHomeworkList) {
        try {
          const list = await OJ.fetchHomeworkList(String(cls.ojClassNo), { auto: false });
          if (list && list.ok) {
            baseline = (list.homeworks || []).map(h => String(h.hwId));
            const same = (list.homeworks || []).find(h => String(h.name || '').trim() === s.title);
            if (same && !s.confirmSame) {
              s.confirmSame = true; s.stage = 'form';
              s.msg = `该班已有同名作业《${s.title}》，仍要再建一份吗？再点一次「打开 OJ 新建页」继续。`;
              UI.busy = ''; renderSheet(); return;
            }
          }
        } catch (_) {}
      }
      s.baseline = baseline;
      s.endAt = s.endDate ? s.endDate + 'T23:59' : '';
      const startAt = U.today() + 'T' + U.nowTime();
      s.msg = '正在打开 OJ 新建作业页…'; renderSheet();
      const r = await OJ.openHomeworkCreate({ classNo: String(cls.ojClassNo), title: s.title, desc: s.desc || '', startAt, endAt: s.endAt, problemIds: c.problems.map(p => p.pid) });
      if (r && r.ok === false && (r.isLogin || r.isVerify)) {
        s.stage = 'fail'; s.msg = '需要先登录 OJ（或完成安全验证）：请到设置页登录 OJ 后重试。'; UI.busy = ''; renderSheet(); return;
      }
      if (r && r.ok === false && (r.code === 'WEBOFFLINE' || r.code === 'ERR')) {
        s.stage = 'fail'; s.msg = (r.reason || '打开失败') + '（此功能需要在 APK 内使用）'; UI.busy = ''; renderSheet(); return;
      }
      s.opened = true; s.stage = 'opened';
      const filled = (r && r.filled) || {};
      const names = { title: '标题', desc: '说明', startAt: '开始时间', endAt: '截止时间' };
      const fkeys = Object.keys(filled).map(k => names[k] || k);
      const picked = Number((r && r.picked) || 0), tried = Number((r && r.tried) || 0);
      const info = [];
      info.push(fkeys.length ? '已预填：' + fkeys.join('、') : '未自动预填表单字段');
      if (tried) info.push(picked ? `已自动勾选题目 ${picked}/${tried}` : '题目未自动选中，请在 OJ 页面手动选择');
      if (r && r.pass) info.push('页面已跳转');
      s.msg = info.join('；') + '。';
    } catch (e) {
      s.stage = 'fail'; s.msg = '打开失败：' + errText(e);
    }
    UI.busy = '';
    renderSheet();
  }
  async function useVerify() {
    const s = readUseForm(); if (!s) return;
    const c = courseOf(s.courseId); if (!c) return;
    const cls = DB.state.classes.find(x => x.id === s.classId);
    if (!cls) { U.toast('班级不存在'); return; }
    if (UI.busy) return;
    UI.busy = 'use-verify';
    s.stage = 'checking'; s.msg = '正在读取 OJ 班级作业列表核对…'; renderSheet();
    let r;
    try { r = await OJ.verifyNewHomework(String(cls.ojClassNo), s.title, s.baseline || []); }
    catch (e) { r = { ok: false, reason: e.message || '核对失败' }; }
    UI.busy = '';
    if (!r || !r.ok) { s.stage = 'fail'; s.msg = '核对失败：' + ((r && r.reason) || '网络异常'); renderSheet(); return; }
    if (!r.found) {
      s.stage = 'fail';
      s.msg = `没有在「${cls.name}」里找到新建的作业（该班共 ${r.total} 份）。可能还没提交成功或网站有延迟：稍等可再点「再核对一次」；确实建好了也可手动标记已使用。`;
      renderSheet(); return;
    }
    const res = await recordUse(c.id, { classId: cls.id, className: cls.name, hwId: r.hw.hwId });
    s.stage = 'done';
    s.result = { hwId: r.hw.hwId, name: r.hw.name };
    s.msg = `已在「${cls.name}」创建作业《${r.hw.name}》` + (r.hw.hwId ? `（#${r.hw.hwId}）` : '')
      + ((res && res.ok === false) ? '。使用次数已记在本机，但写入共享盘失败，请回课程页点「保存」重试' : '');
    renderSheet();
    U.toast('已记录使用次数');
  }
  function useManual() {
    const s = UI.use; if (!s) return;
    const c = courseOf(s.courseId); if (!c) return;
    const cls = DB.state.classes.find(x => x.id === s.classId);
    U.confirm('手动标记已使用', `将为《${c.title}》使用次数 +1（不核对 OJ 上是否真的建了作业）。确定？`, async () => {
      const res = await recordUse(c.id, { classId: cls ? cls.id : '', className: cls ? cls.name : '', hwId: '' });
      if (UI.use === s || (UI.sheet && UI.sheet.type === 'use')) {
        s.stage = 'done'; s.result = { hwId: '', name: '' };
        s.msg = '已手动标记为已使用（使用次数 +1）' + ((res && res.ok === false) ? '；写入共享盘失败，请回课程页点「保存」重试' : '');
        renderSheet();
      }
    }, '标记已使用');
  }

  /* ======================= 截图分享 ======================= */
  const SHOT_FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
  function wrapLines(ctx, text, maxW, maxLines) {
    const out = [];
    const paras = String(text == null ? '' : text).replace(/\r/g, '').split('\n');
    for (const para of paras) {
      let cur = '';
      for (const ch of Array.from(para)) {
        if (ctx.measureText(cur + ch).width > maxW && cur) { out.push(cur); cur = ch; } else cur += ch;
        if (out.length >= maxLines) break;
      }
      if (out.length >= maxLines) break;
      out.push(cur);
    }
    if (out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = out[maxLines - 1].slice(0, -1) + '…'; return out; }
    return out;
  }
  function ellipsis(ctx, text, maxW) {
    let t = String(text == null ? '' : text);
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  async function makeCourseShot(c) {
    const st = stageOf(c.stageId);
    const W = 750, PAD = 26, CW = W - PAD * 2;
    const cv = document.createElement('canvas');
    let ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');
    ctx.font = `700 40px ${SHOT_FONT}`;
    const titleLines = wrapLines(ctx, c.title, CW - 56, 2);
    ctx.font = `400 24px ${SHOT_FONT}`;
    const note = String(c.note || '').trim().slice(0, 120);
    const noteLines = note ? wrapLines(ctx, note, CW - 56, 3) : [];
    const probs = c.problems.slice(0, 15);
    const more = c.problems.length > 15;
    const cardTop = 112;
    const titleBlockH = 44 + titleLines.length * 56;
    const noteBlockH = noteLines.length ? 18 + noteLines.length * 36 : 0;
    const listLabelH = 46;
    const rowsH = probs.length ? probs.length * 54 + (more ? 40 : 0) : 64;
    const cardH = 30 + titleBlockH + noteBlockH + 18 + listLabelH + rowsH + 30;
    const footTop = cardTop + cardH + 16;
    const H = footTop + 104 + PAD;
    cv.width = W; cv.height = H;
    ctx = cv.getContext('2d');
    ctx.fillStyle = '#eef3fb'; ctx.fillRect(0, 0, W, H);
    /* 品牌头 */
    ctx.fillStyle = '#1d4ed8'; ctx.font = `700 30px ${SHOT_FONT}`; ctx.textBaseline = 'alphabetic';
    ctx.fillText('云屿签到 · 课程计划', PAD, 68);
    ctx.fillStyle = '#64748b'; ctx.font = `400 20px ${SHOT_FONT}`;
    const sub = '阶段：' + (st ? st.name : '未分组');
    ctx.fillText(sub, W - PAD - ctx.measureText(sub).width, 68);
    /* 卡片 */
    ctx.fillStyle = '#ffffff'; rr(ctx, PAD, cardTop, CW, cardH, 26); ctx.fill();
    ctx.strokeStyle = '#e2e8f5'; ctx.lineWidth = 1.5; rr(ctx, PAD, cardTop, CW, cardH, 26); ctx.stroke();
    let y = cardTop + 30;
    /* 阶段 + 题数徽标 */
    const badges = [st ? st.name : '未分组', `${c.problems.length} 题`, `使用 ${c.useCount || 0} 次`];
    let bx = PAD + 28;
    ctx.font = `600 20px ${SHOT_FONT}`;
    badges.forEach((b, i) => {
      const tw = ctx.measureText(b).width + 28;
      ctx.fillStyle = i === 0 ? '#e0eaff' : '#f1f5f9';
      rr(ctx, bx, y, tw, 38, 19); ctx.fill();
      ctx.fillStyle = i === 0 ? '#1d4ed8' : '#475569';
      ctx.fillText(b, bx + 14, y + 26);
      bx += tw + 10;
    });
    y += 38 + 16;
    ctx.fillStyle = '#0f172a'; ctx.font = `700 40px ${SHOT_FONT}`;
    titleLines.forEach(line => { ctx.fillText(line, PAD + 28, y + 40); y += 56; });
    if (noteLines.length) {
      y += 8;
      ctx.fillStyle = '#475569'; ctx.font = `400 24px ${SHOT_FONT}`;
      noteLines.forEach(line => { ctx.fillText(line, PAD + 28, y + 26); y += 36; });
    }
    y += 18;
    ctx.strokeStyle = '#e6ecf6'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(PAD + 28, y); ctx.lineTo(W - PAD - 28, y); ctx.stroke();
    y += 12;
    ctx.fillStyle = '#64748b'; ctx.font = `600 22px ${SHOT_FONT}`;
    ctx.fillText('题目清单', PAD + 28, y + 28);
    y += listLabelH - 6;
    if (!probs.length) {
      ctx.fillStyle = '#94a3b8'; ctx.font = `400 24px ${SHOT_FONT}`;
      ctx.fillText('（还没有题目）', PAD + 28, y + 30);
    } else {
      probs.forEach((p, i) => {
        ctx.fillStyle = '#94a3b8'; ctx.font = `600 22px ${SHOT_FONT}`;
        const num = String(i + 1).padStart(2, '0');
        ctx.fillText(num, PAD + 28, y + 34);
        ctx.fillStyle = '#1d4ed8'; ctx.font = `600 24px ${SHOT_FONT}`;
        const idTxt = '#' + p.pid;
        ctx.fillText(idTxt, PAD + 76, y + 34);
        const idW = ctx.measureText(idTxt).width;
        ctx.fillStyle = '#1e293b'; ctx.font = `400 24px ${SHOT_FONT}`;
        ctx.fillText(ellipsis(ctx, p.title, W - PAD - 28 - (PAD + 76 + idW + 14)), PAD + 76 + idW + 14, y + 34);
        y += 54;
      });
      if (more) {
        ctx.fillStyle = '#64748b'; ctx.font = `400 22px ${SHOT_FONT}`;
        ctx.fillText(`… 等共 ${c.problems.length} 题`, PAD + 76, y + 26);
      }
    }
    /* 底部统计 */
    const lastTxt = c.lastUsedAt ? `最近使用 ${fmtTime(c.lastUsedAt)}${c.lastUse && c.lastUse.className ? ' ' + c.lastUse.className : ''}` : '未使用';
    ctx.fillStyle = '#475569'; ctx.font = `500 22px ${SHOT_FONT}`;
    ctx.fillText(ellipsis(ctx, `${c.problems.length} 题 · 已使用 ${c.useCount || 0} 次 · ${lastTxt}`, CW), PAD + 4, footTop + 34);
    ctx.fillStyle = '#94a3b8'; ctx.font = `400 20px ${SHOT_FONT}`;
    ctx.fillText('更新于 ' + fmtTime(c.updatedAt || c.createdAt || now()), PAD + 4, footTop + 68);
    return { dataUrl: cv.toDataURL('image/png'), width: W, height: H, filename: `课程计划_${safeFilePart(c.title)}_${U.stamp()}.png` };
  }
  function safeFilePart(s) { return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 24) || '课程'; }
  async function makeStageShot(stageId) {
    const stages = stageId ? [stageOf(stageId)].filter(Boolean) : sortStages(rec.plan.stages);
    if (!stages.length) throw new Error('阶段不存在');
    const items = [];
    stages.forEach(s => {
      const list = sortCourses(rec.plan.courses.filter(c => c.stageId === s.id));
      if (!stageId && !list.length) return;
      items.push({ stage: s, list });
    });
    if (!items.length) throw new Error('还没有课程');
    const W = 750, PAD = 26, CW = W - PAD * 2;
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');
    /* 高度估算：头 112 + 每组：阶段标题 54 + 课程行 78 + 说明行；超 20 门截断 */
    let totalCourses = 0, totalProbs = 0;
    const drawn = [];
    for (const it of items) {
      const rowList = [];
      for (const c of it.list) {
        if (drawn.reduce((n, g) => n + g.list.length, 0) >= 20) break;
        rowList.push({ c, note: '' });
      }
      drawn.push({ stage: it.stage, list: rowList });
      totalCourses += it.list.length;
      totalProbs += it.list.reduce((n, c) => n + c.problems.length, 0);
    }
    const bodyH = drawn.reduce((n, g) => n + 52 + g.list.reduce((m, r) => m + 78 + (r.c.note ? 30 : 0), 0) + 14, 0);
    const H = 112 + bodyH + 96 + PAD;
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#eef3fb'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1d4ed8'; g.font = `700 30px ${SHOT_FONT}`;
    g.fillText('云屿签到 · 课程计划', PAD, 68);
    g.fillStyle = '#64748b'; g.font = `400 20px ${SHOT_FONT}`;
    const stageTitle = stageId && stages[0] ? '阶段：' + stages[0].name : '全部阶段';
    g.fillText(stageTitle, W - PAD - g.measureText(stageTitle).width, 68);
    let y = 112;
    drawn.forEach(grp => {
      g.fillStyle = '#1e293b'; g.font = `700 28px ${SHOT_FONT}`;
      g.fillText(ellipsis(g, grp.stage.name + (grp.stage.desc ? ' · ' + grp.stage.desc : ''), CW - 8), PAD + 4, y + 30);
      y += 52;
      grp.list.forEach(r => {
        const c = r.c;
        g.fillStyle = '#ffffff'; rr(g, PAD, y, CW, 68, 16); g.fill();
        g.fillStyle = '#0f172a'; g.font = `600 24px ${SHOT_FONT}`;
        g.fillText(ellipsis(g, c.title, CW - 260), PAD + 20, y + 42);
        g.fillStyle = '#64748b'; g.font = `400 20px ${SHOT_FONT}`;
        const info = `${c.problems.length} 题 · 使用 ${c.useCount || 0} 次`;
        g.fillText(info, W - PAD - 20 - g.measureText(info).width, y + 42);
        y += 78;
        if (c.note) {
          g.fillStyle = '#64748b'; g.font = `400 20px ${SHOT_FONT}`;
          g.fillText(ellipsis(g, c.note.replace(/\s+/g, ' '), CW - 28), PAD + 20, y - 6);
          y += 30;
        }
      });
      y += 14;
    });
    const foot = `共 ${totalCourses} 门课程 · ${totalProbs} 题 · 更新于 ${fmtTime(rec.plan.updatedAt || now())}`;
    g.fillStyle = '#94a3b8'; g.font = `400 20px ${SHOT_FONT}`;
    g.fillText(foot, PAD + 4, H - PAD - 24);
    if (totalCourses > 20) {
      g.fillStyle = '#64748b'; g.font = `400 20px ${SHOT_FONT}`;
      g.fillText(`仅展示前 20 门课程，完整内容请打开软件查看`, PAD + 4, H - PAD - 54);
    }
    return { dataUrl: cv.toDataURL('image/png'), width: W, height: H,
      filename: `课程计划_${safeFilePart(stageId && stages[0] ? stages[0].name : '全部阶段')}_${U.stamp()}.png` };
  }
  function downloadDataUrl(dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function showShotModal(shot, title) {
    const native = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative);
    U.modal(`<h3>${esc(title)}</h3>
      <div class="shot-preview"><img class="shot-img" src="${shot.dataUrl}" alt="课程计划截图"></div>
      <p class="muted small shot-meta">${shot.width}×${shot.height} PNG${native ? '' : ' · 点击下方按钮下载图片'}</p>
      <div class="modal-foot">
        <button class="btn secondary" data-close>关闭</button>
        ${native ? '<button class="btn secondary" data-share>分享</button>' : ''}
        <button class="btn" data-save>${native ? '保存到相册' : '下载图片'}</button>
      </div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      const np = native ? window.Capacitor.Plugins.SigninNative : null;
      const saveBtn = m.querySelector('[data-save]');
      saveBtn.onclick = async () => {
        if (!np) { downloadDataUrl(shot.dataUrl, shot.filename); U.toast('已下载 ' + shot.filename); return; }
        saveBtn.disabled = true;
        try { const r = await np.saveImage({ dataUrl: shot.dataUrl, name: shot.filename }); U.toast(r && r.location ? '已保存：' + r.location : '已保存到相册'); }
        catch (e) { U.toast('保存失败：' + errText(e)); }
        finally { saveBtn.disabled = false; }
      };
      const shareBtn = m.querySelector('[data-share]');
      if (shareBtn) shareBtn.onclick = async () => {
        try { await np.shareImage({ dataUrl: shot.dataUrl, name: shot.filename }); }
        catch (e) { U.toast('分享失败：' + errText(e)); }
      };
    });
  }
  async function shareCourseShot(courseId) {
    const c = courseOf(courseId);
    if (!c) return;
    let shot;
    try { shot = await makeCourseShot(c); } catch (e) { U.toast('生成截图失败：' + errText(e)); return; }
    showShotModal(shot, '分享课程 · ' + c.title);
  }
  async function shareStageShot(stageId) {
    let shot;
    try { shot = await makeStageShot(stageId || ''); } catch (e) { U.toast('生成截图失败：' + errText(e)); return; }
    const st = stageId ? stageOf(stageId) : null;
    showShotModal(shot, st ? '分享阶段 · ' + st.name : '分享全部课程');
  }

  /* ======================= 动作分发 ======================= */
  function openConflict(list) {
    UI.conflictChoices = {};
    openSheet({ type: 'conflict', conflicts: list });
  }
  async function doSaveClick() {
    const r = await save({});
    if (r && r.conflict) openConflict(r.conflicts);
    else if (r && r.ok && !r.noop) UI.conflictChoices = {};
    return r;
  }
  async function onAct(a, el) {
    const app = APP();
    const id = el.dataset.id || '';
    try {
      if (a === 'sheet-close') { closeSheet(); return; }
      if (a === 'course-refresh') { await refresh({}); return; }
      if (a === 'course-save') { await doSaveClick(); return; }
      if (a === 'course-load-latest') {
        U.confirm('载入共享盘最新', '将放弃本地未保存的修改，用共享盘上的最新课程计划覆盖。确定？', () => loadLatest(), '载入最新');
        return;
      }
      if (a === 'course-stage-pick') { UI.stageFilter = id || 'all'; redraw(); window.scrollTo(0, 0); return; }
      if (a === 'course-class-pick') { UI.classFilter = id || 'all'; redraw(); window.scrollTo(0, 0); return; }
      if (a === 'course-stages') {
        if (!app.V) return;
        if (app.pushNav) app.pushNav();
        app.V.sub = 'course-stages'; app.render(); window.scrollTo(0, 0); return;
      }
      if (a === 'course-new') { if (UI.sheet) closeSheet(); openCourseForm(null); return; }
      if (a === 'course-edit') { const c = courseOf(id); if (!c) return; if (UI.sheet) closeSheet(); openCourseForm(c); return; }
      if (a === 'course-toggle') { UI.expanded = UI.expanded[id] ? {} : { [id]: true }; UI.confirmDel[id] = ''; redraw(); return; }
      if (a === 'course-menu') { openSheet({ type: 'menu', courseId: id }); return; }
      if (a === 'course-dup') { closeSheet(); await duplicateCourse(id); return; }
      if (a === 'course-up') { closeSheet(); await moveCourse(id, -1); return; }
      if (a === 'course-down') { closeSheet(); await moveCourse(id, 1); return; }
      if (a === 'course-del') {
        const c = courseOf(id); if (!c) return;
        closeSheet();
        U.confirm('删除课程', `将从课程计划移除《${c.title}》（${c.problems.length} 题、${c.materials.length} 个资料）。点「保存」后才会写入共享盘；共享盘上的资料文件会保留。确定删除？`, async () => { await deleteCourse(c.id); }, '删除');
        return;
      }
      if (a === 'course-share') { closeSheet(); await shareCourseShot(id); return; }
      if (a === 'course-share-stage') { await shareStageShot(UI.stageFilter === 'all' ? '' : UI.stageFilter); return; }
      if (a === 'course-materials') { UI.assetNote = ''; openSheet({ type: 'materials', courseId: id }); return; }
      if (a === 'course-use') { openUseSheet(id); return; }
      if (a === 'course-prob-edit') { UI.editing[id] = !UI.editing[id]; UI.confirmDel[id] = ''; redraw(); return; }
      if (a === 'course-prob-up') { await moveProblem(id, el.dataset.pid, -1); return; }
      if (a === 'course-prob-down') { await moveProblem(id, el.dataset.pid, 1); return; }
      if (a === 'course-prob-del') { UI.confirmDel[id] = el.dataset.pid; redraw(); return; }
      if (a === 'course-prob-del-cancel') { UI.confirmDel[id] = ''; redraw(); return; }
      if (a === 'course-prob-del-ok') { UI.confirmDel[id] = ''; await removeProblem(id, el.dataset.pid); U.toast('已删除题目（点「保存」后生效）'); return; }
      if (a === 'course-add-problem') { if (UI.sheet) closeSheet(); openAddPage(id); return; }
      if (a === 'course-open-problem') {
        const pid = el.dataset.pid || '';
        if (!pid) return;
        if (app.openProblemReader) app.openProblemReader({ dataset: { hw: '', prob: pid, title: el.dataset.title || '', short: '' } }, { course: true });
        return;
      }
      if (a === 'course-assets') { UI.assetNote = ''; UI.assetTab = 'solution'; openSheet({ type: 'assets', courseId: id, pid: el.dataset.pid || '' }); return; }
      if (a === 'asset-tab') { UI.assetTab = el.dataset.kind || 'solution'; UI.assetNote = ''; renderSheet(); return; }
      if (a === 'asset-upload') { pickAndUpload(el.dataset.kind || 'solution'); return; }
      if (a === 'asset-open') { const ctx = sheetContext(); const asset = ctx && ctx.list && ctx.list.find(x => x.id === el.dataset.aid); if (asset) await openAsset(asset); return; }
      if (a === 'asset-menu') { const ctx = sheetContext(); const asset = ctx && ctx.list && ctx.list.find(x => x.id === el.dataset.aid); if (asset) openAssetMenu(asset); return; }
      if (a === 'conflict-choose') { UI.conflictChoices[el.dataset.key] = el.dataset.side === 'local' ? 'local' : 'remote'; renderSheet(); return; }
      if (a === 'conflict-cancel') { closeSheet(); return; }
      if (a === 'conflict-confirm') {
        const choices = Object.assign({}, UI.conflictChoices);
        closeSheet();
        const r = await save({ choices });
        if (r && r.conflict) { UI.conflictChoices = choices; openSheet({ type: 'conflict', conflicts: r.conflicts }); }
        else if (r && r.ok) UI.conflictChoices = {};
        return;
      }
      if (a === 'course-stage-add') {
        const inp = document.getElementById('course-stage-new');
        const st = await addStage(inp ? inp.value : '', '');
        if (st) redraw();
        return;
      }
      if (a === 'course-stage-rename') { const st = stageOf(id); if (st) openStageForm(st); return; }
      if (a === 'course-stage-up') { await moveStage(id, -1); return; }
      if (a === 'course-stage-down') { await moveStage(id, 1); return; }
      if (a === 'course-stage-del') {
        const st = stageOf(id); if (!st) return;
        const n = rec.plan.courses.filter(c => c.stageId === st.id).length;
        U.confirm('删除阶段', (n ? `阶段「${st.name}」下还有 ${n} 门课程，删除后这些课程会移到剩余的第一个阶段。` : `将删除阶段「${st.name}」。`) + '点「保存」后生效。', async () => { await deleteStage(st.id); }, '删除');
        return;
      }
      if (a === 'course-add-pick') {
        if (!UI.add) return;
        const r = await addProblem(UI.add.courseId, el.dataset.pid, el.dataset.title, { noDraw: true });
        if (r && r.ok) renderAddResults();
        return;
      }
      if (a === 'course-add-direct') {
        if (!UI.add) return;
        const pid = el.dataset.pid || '';
        let title = '';
        try {
          if (OJ.isNative && OJ.isNative()) {
            const r = await OJ.fetchStandaloneProblem(pid);
            if (r && r.ok && r.title) title = r.title;
          }
        } catch (_) {}
        if (!title) { title = '题目 ' + pid; U.toast('未读取到题目标题，已按题号添加，可稍后重试搜索'); }
        const res = await addProblem(UI.add.courseId, pid, title, { noDraw: true });
        if (res && res.ok) renderAddResults();
        return;
      }
      if (a === 'course-add-retry') { await doSearch(); return; }
      if (a === 'course-add-done') { finishAdd(); return; }
      if (a === 'course-open-login') {
        try { await OJ.openLogin(); } catch (e) { U.toast(e.message || '需在 APK 内登录 OJ'); }
        return;
      }
      if (a === 'use-open') { await useOpen(); return; }
      if (a === 'use-verify') { await useVerify(); return; }
      if (a === 'use-manual') { useManual(); return; }
      if (a === 'use-open-hw') {
        const hw = el.dataset.hw || '';
        const base = String(DB.state.settings.ojBaseUrl || 'https://st.cpolar.cn').replace(/\/+$/, '');
        try { const r = await OJ.openPage(base + '/homework/' + hw); if (r && r.ok === false) U.toast(r.reason || '打开失败'); }
        catch (e) { U.toast('打开失败：' + errText(e)); }
        return;
      }
    } catch (e) {
      U.toast('操作失败：' + errText(e));
    }
  }

  /* ======================= 生命周期钩子 ======================= */
  async function onEnter() {
    await init();
    if (!configured()) return;
    if (rec.dirty) { refresh({ silent: true }); return; }
    if (!rec.fetchedAt || Date.now() - rec.fetchedAt > 60000) refresh({ silent: true });
  }
  function afterRender() {
    bindAddInput();
    if (UI.addFocus) {
      UI.addFocus = false;
      const inp = document.getElementById('course-add-q');
      if (inp) { try { inp.focus(); } catch (_) {} }
    }
  }
  function handleBack() {
    if (UI.sheet) { closeSheet(); return true; }
    return false;
  }

  /* 调试 / 测试辅助 */
  const _debug = {
    state: () => rec,
    ui: UI,
    reset: () => { rec = null; UI.sheet = null; UI.use = null; UI.stageFilter = 'all'; UI.classFilter = 'all'; UI.expanded = {}; UI.editing = {}; UI.confirmDel = {}; UI.add = null; UI.upload = null; UI.assetNote = ''; UI.offlineErr = ''; UI.conflictChoices = {}; closeSheet(); },
    openSheet, closeSheet, openAsset, openExternally, doSearch, openAddPage, openUseSheet, openAssetMenu,
    searchCandidates: localProblemCandidates
  };

  return {
    init, onEnter, afterRender, handleBack, renderHome, renderSub, redraw, onAct,
    save, refresh, loadLatest, recordUse, configured,
    mergePlans, normalizePlan, defaultPlan, defaultStages,
    uploadBytes, getAssetBytes, sha256Hex, addProblem, removeProblem, moveProblem, moveCourse, duplicateCourse, deleteCourse,
    addStage, renameStage, moveStage, deleteStage,
    makeCourseShot, makeStageShot, shareCourseShot, shareStageShot,
    courseOf, stageOf, _debug
  };
})();