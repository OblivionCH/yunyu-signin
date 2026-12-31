/* 云屿签到 · OJ 班级号联动（本机副本 + 原生 WebView 桥） */
window.OJ = (() => {
  let BRIDGE = null;
  let PARSER_SRC = '';
  const S = () => DB.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const cleanBase = () => (S().settings.ojBaseUrl || 'https://st.cpolar.cn').replace(/\/+$/, '');
  const tpl = (name, vars) => {
    let s = S().settings[name] || '';
    Object.keys(vars || {}).forEach(k => { s = s.split('{' + k + '}').join(String(vars[k])); });
    return cleanBase() + (s.startsWith('/') ? s : '/' + s);
  };
  const urlOf = {
    login: () => cleanBase() + (S().settings.ojLoginTemplate || '/login'),
    teams: () => cleanBase() + ((S().settings.ojTeamsTemplate || '/teamsnew').startsWith('/') ? '' : '/') + (S().settings.ojTeamsTemplate || '/teamsnew'),
    class: id => tpl('ojClassTemplate', { class_id: id }),
    homeworks: (id, page) => tpl('ojClassHomeworksTemplate', { class_id: id, page: page || 1 }),
    problem: hwId => tpl('ojProblemTemplate', { hw_id: hwId }),
    problemDetail: (hwId, probId) => tpl('ojProblemDetailTemplate', { hw_id: hwId, prob_id: probId }),
    standalone: probId => cleanBase() + '/problem/' + encodeURIComponent(String(probId || '')),
    homeworkCreate: classNo => cleanBase() + '/teamnew/' + encodeURIComponent(String(classNo || '')) + '/homework/create',
    problemSearch: q => cleanBase() + '/problems/search?keyword=' + encodeURIComponent(String(q || '')),
    submissions: hwId => tpl('ojSubmissionsTemplate', { hw_id: hwId }),
    rank: hwId => tpl('ojRankTemplate', { hw_id: hwId }),
    user: userId => tpl('ojUserTemplate', { user_id: userId }),
    abs: path => !path ? '' : (/^https?:\/\//i.test(path) ? path : cleanBase() + (String(path).startsWith('/') ? '' : '/') + String(path))
  };
  const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const bridge = () => {
    if (BRIDGE) return BRIDGE;
    if (isNative()) {
      BRIDGE = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.OjBridge) ||
        (window.CapacitorPlugins && window.CapacitorPlugins.OjBridge) || null;
    }
    return BRIDGE;
  };
  const ensureParser = async () => {
    if (PARSER_SRC) return PARSER_SRC;
    const r = await fetch('js/oj-parser.js');
    PARSER_SRC = await r.text();
    return PARSER_SRC;
  };

  let TEAMS_CACHE = null;
  /* ---------- 多 OJ 账号凭证：按账号保存登录态 Cookie（仅存本机 localStorage），切换时写回 WebView，无需重复登录 ---------- */
  const ACC_KEY = 'signin_oj_accounts';
  const activeAccount = () => S().settings.ojDefaultAccount || 'novice';
  const prefillUser = () => activeAccount();
  const listAccounts = () => {
    try { const a = JSON.parse(localStorage.getItem(ACC_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => x && x.name) : []; }
    catch (_) { return []; }
  };
  const saveAccounts = arr => { try { localStorage.setItem(ACC_KEY, JSON.stringify(arr || [])); } catch (_) {} };
  /* 升级兼容：老版本只保存了单个登录态，把当前 Cookie 自动保存为当前账号的凭证 */
  async function ensureCurrentAccount() {
    const b = bridge();
    if (!b || typeof b.getCookies !== 'function') return listAccounts();
    const list = listAccounts();
    if (list.length) return list;
    try {
      const r = await b.getCookies({ url: cleanBase() });
      const cookies = r && r.cookies ? String(r.cookies) : '';
      if (!cookies) return list;
      const now = Date.now();
      const acc = { name: activeAccount(), cookies, createdAt: now, updatedAt: now };
      saveAccounts([acc]);
      return [acc];
    } catch (_) { return list; }
  }
  const sameCookies = (a, b) => {
    const set = s => new Set(String(s || '').split(';').map(x => x.trim()).filter(Boolean));
    const x = set(a), y = set(b);
    if (x.size !== y.size) return false;
    for (const kv of x) if (!y.has(kv)) return false;
    return true;
  };
  /* 启动 / 抓取兜底：把当前账号已保存的 Cookie 写回 WebView；与现有登录态一致时不写，避免打断流程 */
  async function restoreCurrentAccount(force) {
    const b = bridge();
    if (!b || typeof b.getCookies !== 'function' || typeof b.setCookies !== 'function') return false;
    const acc = listAccounts().find(x => x.name === activeAccount());
    if (!acc || !acc.cookies) return false;
    let cur = '';
    try { const r = await b.getCookies({ url: cleanBase() }); cur = String((r && r.cookies) || ''); } catch (_) {}
    if (!force && sameCookies(cur, acc.cookies)) return false;
    try {
      const r = await b.setCookies({ url: cleanBase(), cookies: acc.cookies });
      return !!(r && r.ok !== false);
    } catch (_) { return false; }
  }
  const hasSavedPassword = async name => {
    const b = bridge();
    if (!b || typeof b.getSavedPassword !== 'function') return false;
    try { const r = await b.getSavedPassword({ user: name }); return !!(r && r.has); } catch (_) { return false; }
  };
  const clearSavedPassword = async name => {
    const b = bridge();
    if (!b || typeof b.clearSavedPassword !== 'function') return false;
    try { await b.clearSavedPassword({ user: name }); return true; } catch (_) { return false; }
  };
  /* 添加（或同名重新登录更新）账号：清空当前登录态 → 打开登录页（预填账号名与已保存密码）→ 登录成功后抓取凭证保存 */
  async function addAccount(name, password) {
    const nm = String(name || '').trim();
    if (!nm) throw new Error('请填写 OJ 账号名');
    const b = bridge();
    if (!b || typeof b.loginAccount !== 'function') throw new Error('添加 OJ 账号需在 APK 内使用');
    await ensureCurrentAccount();   // 先保住当前账号的登录态，避免被清 Cookie 冲掉
    const prevActive = activeAccount();
    const prevCookies = (listAccounts().find(x => x.name === prevActive) || {}).cookies || '';
    /* 给登录页清空 Cookie 后，若用户取消/登录失败，恢复原来当前账号的登录态 */
    const restorePrev = async () => {
      if (!prevCookies || typeof b.setCookies !== 'function') return;
      try { await b.setCookies({ url: cleanBase(), cookies: prevCookies }); } catch (_) {}
    };
    TEAMS_CACHE = null;
    const r = await b.loginAccount({ baseUrl: cleanBase(), loginUrl: urlOf.login(), source: await ensureParser(), prefillUser: nm, prefillPass: String(password || '') });
    if (!r || !r.ok) {
      await restorePrev();
      const canceled = !r || r.reason === 'user_canceled';
      const e = new Error(canceled ? '已取消登录，未保存账号凭证' : ('登录未完成：' + ((r && r.reason) || '未知原因')));
      e.code = canceled ? 'CANCELED' : 'LOGIN_FAILED';
      throw e;
    }
    const cookies = String(r.cookies || '');
    if (!cookies) { await restorePrev(); const e = new Error('未获取到登录凭证，请确认已登录成功并进入 OJ 首页'); e.code = 'NO_COOKIE'; throw e; }
    const list = listAccounts();
    const prev = list.find(x => x.name === nm);
    const now = Date.now();
    const acc = { name: nm, cookies, createdAt: prev ? prev.createdAt : now, updatedAt: now };
    const next = prev ? list.map(x => x.name === nm ? acc : x) : list.concat([acc]);
    saveAccounts(next);
    let passwordSaved = false;
    if (password && typeof b.savePassword === 'function') {
      try { const p = await b.savePassword({ user: nm, password: String(password) }); passwordSaved = !!(p && p.ok); } catch (_) {}
    }
    S().settings.ojDefaultAccount = nm;
    await DB.saveSettings();
    await DB.log('保存 OJ 账号凭证', `账号 ${nm}（已保存登录态${passwordSaved ? '与加密密码' : ''}）`);
    return { ok: true, name: nm, accounts: next, passwordSaved };
  }
  async function switchAccount(name) {
    const nm = String(name || '').trim();
    const acc = listAccounts().find(x => x.name === nm);
    if (!acc) throw new Error('未找到该账号的登录凭证，请重新添加登录');
    const b = bridge();
    if (b && typeof b.setCookies === 'function') {
      const r = await b.setCookies({ url: cleanBase(), cookies: acc.cookies || '' });
      if (r && r.ok === false) throw new Error(r.reason || '切换登录态失败');
    }
    TEAMS_CACHE = null;
    S().settings.ojDefaultAccount = nm;
    await DB.saveSettings();
    await DB.log('切换 OJ 账号', nm);
    return { ok: true, name: nm };
  }
  async function removeAccount(name) {
    const nm = String(name || '').trim();
    const list = listAccounts();
    if (!list.some(x => x.name === nm)) return { ok: false, reason: '账号不存在' };
    await clearSavedPassword(nm);
    const next = list.filter(x => x.name !== nm);
    saveAccounts(next);
    await DB.log('删除 OJ 账号凭证', nm);
    if (activeAccount() === nm) {
      if (next.length) { await switchAccount(next[0].name); return { ok: true, switchedTo: next[0].name, accounts: next }; }
      const b = bridge();
      if (b && typeof b.setCookies === 'function') { try { await b.setCookies({ url: cleanBase(), cookies: '' }); } catch (_) {} }
      TEAMS_CACHE = null;
      S().settings.ojDefaultAccount = 'novice';
      await DB.saveSettings();
      return { ok: true, switchedTo: '', accounts: next };
    }
    return { ok: true, switchedTo: activeAccount(), accounts: next };
  }
  async function openLogin(opts = {}) {
    if (!bridge()) throw new Error('OJ 登录需在 APK 内使用；本页面仅支持离线查看已同步数据');
    /* APK 内统一走「登录并保存凭证」，避免只登录不落凭证 */
    if (typeof bridge().loginAccount === 'function') return addAccount(opts.account || activeAccount());
    TEAMS_CACHE = null; // 换号或重新登录后，下次读取班级列表必须取最新
    return bridge().openLogin({ baseUrl: cleanBase(), loginUrl: urlOf.login(), source: await ensureParser(), prefillUser: prefillUser() });
  }
  async function detect() {
    if (!bridge()) return { ok: false, reason: 'web_only', loggedIn: false };
    return bridge().fetch({ url: urlOf.login(), mode: 'detect', source: await ensureParser(), autoClose: false, prefillUser: prefillUser(), silent: false });
  }
  /* ---------- 请求总闸：所有 OJ 页面抓取统一排队、限速、日预算与熔断 ----------
   * 站点为内网穿透 + Cerberus PoW，请求过频可能触发限流甚至封号：
   *   1) 全局串行：同一时刻最多 1 个页面请求；
   *   2) 间隔：自动请求 ≥3 秒/次，手动请求 ≥1.5 秒/次；
   *   3) 日预算：自动请求当天最多 60 次（手动不计预算，但仍限速）；
   *   4) 熔断：连续失败 3 次、登录失效或疑似限流页 → 当天暂停自动请求；
   *   5) 失败退避：同一作业/班级请求失败后 30 分钟内不自动重试。 */
  const reqGate = {
    autoGapMs: 3000, manualGapMs: 1500, dailyAutoMax: 60,
    failBreak: 3, backoffMs: 30 * 60 * 1000
  };
  const reqDayStr = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  function reqState() {
    const s = S().settings;
    const day = reqDayStr();
    if (s.ojReqDay !== day) { s.ojReqDay = day; s.ojReqAuto = 0; }
    return s;
  }
  function autoBlockReason() {
    const s = reqState();
    if (s.ojReqBlockDay === s.ojReqDay && s.ojReqBlockReason) return s.ojReqBlockReason;
    if (Number(s.ojReqAuto || 0) >= reqGate.dailyAutoMax) return `今日自动请求已达上限（${reqGate.dailyAutoMax} 次）`;
    return '';
  }
  function blockAuto(reason) {
    const s = reqState();
    if (s.ojReqBlockDay === s.ojReqDay && s.ojReqBlockReason) return;
    s.ojReqBlockDay = s.ojReqDay; s.ojReqBlockReason = reason || '触发保护';
    DB.saveSettings().catch(() => {});
  }
  const isRateLimited = r => !!r && r.ok === false
    && /(429|too many requests|rate.?limit|请求(?:过于|过)?频繁|访问(?:过快|频繁)|操作(?:过于|过)?频繁)/i.test(String(r.reason || '') + ' ' + String(r.raw || '').slice(0, 3000));
  function trackAutoResult(r) {
    if (!r || r.code === 'AUTO_LIMIT') return;
    const s = reqState();
    if (r.ok !== false) {
      if (s.ojReqFail) { s.ojReqFail = 0; DB.saveSettings().catch(() => {}); }
      return;
    }
    if (isRateLimited(r)) { blockAuto('疑似触发 OJ 限流，今日已暂停自动同步'); return; }
    if (r.isLogin || r.isVerify) return;   /* 登录失效由 fetchPage 重试后决定是否熔断 */
    s.ojReqFail = Number(s.ojReqFail || 0) + 1;
    if (s.ojReqFail >= reqGate.failBreak) blockAuto(`连续失败 ${s.ojReqFail} 次，今日已暂停自动同步`);
    else DB.saveSettings().catch(() => {});
  }
  let reqChain = Promise.resolve();
  let reqLastAt = 0;
  function pacedRequest(isAuto, fn) {
    const task = reqChain.then(async () => {
      if (isAuto) {
        const why = autoBlockReason();
        if (why) return { ok: false, code: 'AUTO_LIMIT', isLimit: true, reason: why };
        const s = reqState();
        s.ojReqAuto = Number(s.ojReqAuto || 0) + 1;
        DB.saveSettings().catch(() => {});
      }
      const gap = isAuto ? reqGate.autoGapMs : reqGate.manualGapMs;
      const wait = reqLastAt + gap - Date.now();
      if (wait > 0) await sleep(wait);
      try { return await fn(); } finally { reqLastAt = Date.now(); }
    });
    reqChain = task.then(() => {}, () => {});
    return task;
  }
  async function fetchPage(url, mode, opts = {}) {
    const b = bridge();
    if (!b) throw new Error('OJ 数据抓取需在 APK 内打开并登录 OJ 后使用');
    const isAuto = !!opts.auto;
    const once = () => pacedRequest(isAuto, async () => {
      const o = { url, mode, source: await ensureParser(), autoClose: opts.autoClose !== false, prefillUser: prefillUser(), silent: opts.silent !== false };
      if (opts.arg != null) o.arg = JSON.stringify(opts.arg);
      const res = await b.fetch(o);
      if (isAuto) trackAutoResult(res);
      return res;
    });
    let r = await once();
    if (r && r.code === 'AUTO_LIMIT') return r;
    if (r && r.ok === false && (r.isLogin || r.isVerify)) {
      /* 会话 Cookie 丢失时先用已保存凭证恢复一次并重试；仍无效再要求登录 */
      if (await restoreCurrentAccount(false)) r = await once();
      if (r && r.code === 'AUTO_LIMIT') return r;
      if (r && r.ok === false && (r.isLogin || r.isVerify)) {
        if (isAuto) blockAuto('OJ 登录失效，今日已暂停自动同步');
        const e = new Error('需要先在 OJ 登录页完成一次验证'); e.code = 'NEED_LOGIN'; throw e;
      }
    }
    return r;
  }

  /* 当前登录 OJ 账号创建的班级列表（/teamsnew 的「我创建的组」），供建班时直接点选，免记班号。
   * 缓存 5 分钟，避免反复开关弹窗都触发 WebView 读取；换号登录时清空。 */
  async function listTeams(opts = {}) {
    if (!opts.force && TEAMS_CACHE && Date.now() - TEAMS_CACHE.at < 5 * 60 * 1000) return TEAMS_CACHE.data;
    const r = await fetchPage(urlOf.teams(), 'teams');
    if (!r || r.ok === false) {
      const e = new Error((r && r.reason) || '读取我的 OJ 班级失败');
      e.code = 'PARSE_FAIL';
      throw e;
    }
    const data = {
      created: Array.isArray(r.created) ? r.created : [],
      joined: Array.isArray(r.joined) ? r.joined : [],
      at: Date.now()
    };
    TEAMS_CACHE = { at: Date.now(), data };
    return data;
  }

  /* ---------- 本地合并：班级成员 ----------
   * 姓名规则：
   *   1. 网站没写真实姓名 → 本机姓名留空（显示「未填姓名」），不拿 OJ 账号冒充姓名；
   *   2. 本机姓名未手改过（localEdited=0）→ 跟随网站：网站补填/改名后重新拉取自动更新；
   *   3. 老师在本机改过姓名（localEdited=1 且姓名非空）→ 以本机为准，重新拉取不覆盖、不反复提示差异。
   * 说明：OJ 没有开放写接口，本机改名不会回写网站。 */
  async function applyMembers(classNo, parsed, localClassId) {
    const st = S();
    const no = String(classNo);
    const binding = st.ojClasses.find(c => c.id === no);
    const cid = localClassId || (binding && binding.localClassId) || '';
    const prev = st.ojMembers.filter(m => m.classNo === no);
    const now = new Map((parsed.students || []).map(x => [x.ojUsername, x]));
    let memberAdded = 0, studentAdded = 0, updated = 0, missing = 0, siteNameUpdated = 0, localNameKept = 0, blankName = 0;
    const total = now.size;
    /* 兼容旧版「姓名差异」：老师当时选择保留本机（未解决）的学生，迁移时标为本机手改，避免升级后被网站姓名覆盖 */
    const legacyDiffs = Array.isArray(binding && binding.diffs) ? binding.diffs : [];

    for (const [acc, row] of now) {
      const key = no + ':' + acc;
      const old = prev.find(m => m.memberKey === key || m.ojUsername === acc);
      const siteName = String(row.name || '').trim();
      if (!siteName) blankName++;
      let local = cid ? st.students.find(s => s.classId === cid && s.ojAccount === acc) : null;
      if (!local && cid && siteName) {
        const cand = st.students.find(s => s.classId === cid && !s.ojAccount && !s.removed && s.name === siteName);
        if (cand) local = cand;
      }
      if (cid && !local) {
        studentAdded++;
        local = {
          id: U.uid('stu'), classId: cid, name: siteName, ojAccount: acc,
          studentNo: '', gender: '', age: '', grade: '', school: '', phone: '', guardian: '', guardianPhone: '',
          status: '在读', note: '由 OJ 班级 ' + no + ' 同步', source: 'oj_sync',
          ojUserId: row.userId || '', localEdited: 0, createdAt: Date.now()
        };
        await DB.put('students', local);
      } else if (cid && local) {
        let dirty = false;
        /* 曾被删除（软删除）的学生在 OJ 名单再次出现同一账号时自动恢复进本班名单 */
        if (local.removed) { local.removed = 0; local.removedAt = 0; dirty = true; }
        if (!local.ojAccount) { local.ojAccount = acc; dirty = true; }
        if (local.ojMissing) { local.ojMissing = 0; dirty = true; }
        if (!local.ojUserId && row.userId) { local.ojUserId = row.userId; dirty = true; }
        if (!local.localEdited && legacyDiffs.some(d => d.ojUsername === acc && d.localName === local.name && d.localName !== d.siteName)) {
          local.localEdited = 1; dirty = true;
        }
        /* 旧版曾把账号当姓名写入（name === ojAccount 且非手改），这里清成空，后续可被网站姓名补齐 */
        if (!local.localEdited && !siteName && local.name === acc && local.source === 'oj_sync') {
          local.name = ''; dirty = true;
        }
        const keepLocalName = !!local.localEdited && !!String(local.name || '').trim();
        if (!keepLocalName) {
          if (siteName && siteName !== (local.name || '')) {
            local.name = siteName; dirty = true; siteNameUpdated++;
          } else if (!siteName && String(local.name || '').trim() && local.source === 'oj_sync' && !local.localEdited) {
            /* 网站把姓名清空：保留本机已有姓名，避免误清 */
          }
        } else if (siteName !== String(local.name || '')) {
          localNameKept++;
        }
        if (dirty) await DB.put('students', local);
      }
      const effectiveName = local ? (local.name || '') : siteName;
      const rec = Object.assign({}, old || { key, classNo: no, memberKey: key, createdAt: Date.now() }, {
        name: effectiveName, ojUsername: acc, userId: row.userId || (old && old.userId) || '',
        ac: row.ac || '', lastSubmit: row.lastSubmit || '', siteStatus: row.status || '',
        siteName, ojMissing: 0, syncedAt: Date.now()
      });
      if (!old) memberAdded++; else updated++;
      await DB.put('ojMembers', rec);
      /* 网站班级名单里的「全站 AC」列 = 该账号全站累计通过题数，顺手缓存，个人主页读取前先用它兜底 */
      const acTxt = String(row.ac == null ? '' : row.ac).trim();
      if (/^\d+$/.test(acTxt)) await seedUserStatsPassed(acc, row.userId || rec.userId, Number(acTxt));
    }
    // 本地有、网站无：保留并标记，不删除
    for (const old of prev) {
      if (!now.has(old.ojUsername)) {
        await DB.put('ojMembers', Object.assign({}, old, { ojMissing: 1 }));
      }
    }
    if (cid) {
      for (const local of st.students.filter(s => s.classId === cid && s.ojAccount && !s.removed)) {
        if (!now.has(local.ojAccount)) {
          missing++;
          if (!local.ojMissing) { local.ojMissing = 1; await DB.put('students', local); }
        }
      }
    }
    const added = cid ? studentAdded : memberAdded;
    const diff = 0;
    if (binding) {
      binding.diffs = [];
      binding.memberCount = total; binding.lastSyncAt = Date.now();
      binding.className = parsed.className || binding.className;
      binding.lastError = '';
      await DB.put('ojClasses', binding);
    }
    return { added, updated, diff, missing, total, diffs: [], siteNameUpdated, localNameKept, blankName };
  }

  async function resolveDiff(classNo, ojUsername, useSite) {
    const st = S();
    const m = st.ojMembers.find(x => x.classNo === String(classNo) && x.ojUsername === ojUsername);
    const binding = st.ojClasses.find(c => c.id === String(classNo));
    if (!m) return;
    const local = binding && binding.localClassId ?
      st.students.find(s => s.classId === binding.localClassId && s.ojAccount === ojUsername) : null;
    if (useSite) {
      m.name = m.siteName || m.name;
      await DB.put('ojMembers', m);
      if (local) { local.name = m.name; local.localEdited = 1; await DB.put('students', local); }
    } else {
      if (local) { m.name = local.name; await DB.put('ojMembers', m); }
    }
    if (binding && Array.isArray(binding.diffs)) {
      binding.diffs = binding.diffs.filter(d => d.ojUsername !== ojUsername);
      await DB.put('ojClasses', binding);
    }
    await DB.log('处理 OJ 名单差异', `${classNo} / ${ojUsername} → ${useSite ? '采用网站姓名' : '保留本机姓名'}`);
  }

  /* ---------- 本地合并：作业列表 ----------
   * 只在本地没有或作业信息（名称 / 起止时间 / 描述 / 所属班）确实变化时写库，返回新增与变更的 hwId 供增量同步使用 */
  async function applyHomeworks(classNo, list) {
    const now = Date.now();
    let added = 0, updated = 0, unchanged = 0;
    const addedIds = [], changedIds = [];
    for (const hw of (list || [])) {
      const old = S().ojHomeworks.find(x => String(x.hwId) === String(hw.hwId));
      const meta = {
        classNo: String(classNo), name: hw.name || '', startTime: hw.startTime || '',
        endTime: hw.endTime || '', desc: hw.desc || ''
      };
      if (old) {
        const changed = ['classNo', 'name', 'startTime', 'endTime', 'desc'].some(k => String(old[k] == null ? '' : old[k]) !== String(meta[k]));
        if (!changed && !old.ojMissing) { unchanged++; continue; }
        const endMoved = String(old.endTime == null ? '' : old.endTime) !== String(meta.endTime);
        const patch = Object.assign({}, old, meta, { fetchedAt: now, ojMissing: 0 });
        /* 截止时间被老师改动（如延后）：解除历史冻结，按新时间重新走进行中/收尾规则 */
        if (endMoved) { patch.endChangedAt = now; patch.closeDoneAt = 0; patch.closeFails = 0; patch.autoFailAt = 0; patch.autoFailReason = ''; }
        await DB.put('ojHomeworks', patch);
        updated++; changedIds.push(String(hw.hwId));
      } else {
        await DB.put('ojHomeworks', Object.assign({ id: hw.hwId, hwId: hw.hwId, problems: [] }, meta, { fetchedAt: now, ojMissing: 0 }));
        added++; addedIds.push(String(hw.hwId));
      }
    }
    return { added, updated, unchanged, total: (list || []).length, addedIds, changedIds };
  }

  /* ---------- 题目信息清洗：编号（A/B/C 或 1/2…）+ 标题 ---------- */
  const parseProbLabel = label => {
    const s = String(label || '').trim();
    const m = s.match(/^([A-Za-z])\s*[.．、)）:：]?\s+(.*)$/) || s.match(/^([A-Za-z])[.．、)）:：]\s*(.*)$/);
    if (m) return { short: m[1].toUpperCase(), title: (m[2] || '').trim() };
    return { short: '', title: s };
  };
  const normProblem = (p, fallbackIdx) => {
    const idx = String(p && p.index != null ? p.index : (fallbackIdx != null ? fallbackIdx : ''));
    const rawLabel = String((p && p.label) || '').trim();
    const pl = parseProbLabel(rawLabel);
    const short = String((p && p.short) || pl.short || '').trim().toUpperCase() || (rawLabel.slice(0, 2) || idx.slice(0, 2) || '?');
    const title = String((p && p.title) || pl.title || rawLabel || ('题目 ' + idx)).trim();
    return Object.assign({}, p || {}, { index: idx, label: short, short, title, probId: String((p && p.probId) || idx) });
  };
  const normProblemList = list => (list || []).map((p, i) => normProblem(p, i + 1));

  /* 题目列表页（/homework/{id}/problem）：写入题目编号与标题，保留已有题的做题信息 */
  async function applyProblemMeta(classNo, hwId, parsed) {
    const hid = String(hwId);
    let hw = S().ojHomeworks.find(x => String(x.hwId) === hid);
    if (!hw) hw = { id: hid, hwId: hid, classNo: String(classNo || ''), name: parsed.hwName || ('作业 ' + hid), problems: [] };
    const old = normProblemList(hw.problems || []);
    const next = normProblemList(parsed.problems || []);
    if (next.length) {
      hw.problems = next.map((n, i) => {
        const o = old.find(x => String(x.index) === String(n.index)) || old[i];
        return Object.assign({}, o || {}, { index: n.index, probId: n.probId || n.index, label: n.label || n.short, short: n.short || n.label, title: n.title });
      });
    } else {
      hw.problems = old;
    }
    if (parsed.hwName) hw.name = parsed.hwName;
    hw.problemsFetchedAt = Date.now();
    await DB.put('ojHomeworks', hw);
    return hw.problems;
  }

  const hwHasSnapshot = h => !!(h && (h.ranksSyncedAt || S().ojRanks.some(r => String(r.hwId) === String(h.hwId))));

  /* ---------- 本地合并：排行榜快照（每次作业一张完整完成情况表） ---------- */
  /* 把题目列合并进作业记录：以题目列表页抓到的编号/标题为准，缺失的题再由排行榜列补齐 */
  function mergeHwProblems(hw, cols) {
    const cur = normProblemList(hw.problems || []);
    if (cols && cols.length) {
      hw.problems = cols.map((c, i) => {
        const o = cur.find(x => String(x.index) === String(c.key)) || cur[i];
        if (o) return o;
        return normProblem({ index: c.key, label: c.label }, i + 1);
      });
    } else if (cur.length) hw.problems = cur;
    return hw;
  }
  /* 排行榜内容指纹：用于判断本次拉取与本地快照是否完全一致（增量同步「没更新就不动」） */
  function rankSig(rows, columns) {
    const one = r => {
      const acc = String((r.ojUsername != null && r.ojUsername !== '') ? r.ojUsername : (r.account || r.name || '')).trim();
      const p = r.problems || {};
      const pk = Object.keys(p).sort().map(k => k + '=' + String(p[k] == null ? '' : p[k]).trim()).join(',');
      return acc + '|' + String(r.score == null ? '' : r.score).trim() + '|' + (Number(r.solved) || 0) + '|' + pk;
    };
    const cols = (columns || []).map(c => String(c.key) + ':' + String(c.label || '')).join(',');
    return (rows || []).map(one).sort().join(';') + '#' + cols;
  }
  async function applyRank(parsed, classNo) {
    const hwId = String(parsed.hwId || '');
    if (!hwId) throw new Error('排行榜缺少作业编号');
    const rows = parsed.rows || [];
    const cols = parsed.columns || [];
    const oldRows = S().ojRanks.filter(r => r.hwId === hwId);
    const hw = S().ojHomeworks.find(x => String(x.hwId) === hwId);
    const newSig = rankSig(rows, cols);
    const oldCols = cols.length ? cols : ((oldRows[0] && oldRows[0].columns) || []);
    let oldSig = (hw && hw.ranksSig) || '';
    if (!oldSig && oldRows.length) oldSig = rankSig(oldRows, oldCols);
    const now = Date.now();
    const bound = (S().students || []).filter(s => s.ojAccount);
    const matched = rows.filter(r => bound.some(s => s.ojAccount === r.ojUsername)).length;
    /* 内容与上次快照完全一致：不重写快照、不追加历史、不写日志，只记下复查时间 */
    if (oldRows.length && oldSig === newSig) {
      if (hw) {
        mergeHwProblems(hw, cols);
        hw.ranksCheckedAt = now; hw.ranksSig = newSig;
        await DB.put('ojHomeworks', hw);
      }
      return { userCount: rows.length, matched, unbound: Math.max(0, rows.length - matched),
        capturedAt: (hw && hw.ranksSyncedAt) || now, checkedAt: now, unchanged: true };
    }
    const capturedAt = now;
    if (oldRows.length) {
      await DB.put('ojRankHistory', {
        id: U.uid('rkh'), hwId, hwName: parsed.hwName, capturedAt: now, rows: oldRows
      });
      for (const r of oldRows) await DB.del('ojRanks', r.key);
    }
    for (const r of rows) {
      const key = hwId + ':' + (r.ojUsername || r.name);
      await DB.put('ojRanks', {
        key, hwId, hwName: parsed.hwName, classNo: String(classNo || ''),
        rank: r.rank, name: r.name, account: r.ojUsername, userId: r.userId,
        score: r.score, solved: r.solved || 0, problems: r.problems || {},
        codeLinks: r.codeLinks || {},
        columns: cols.map(c => ({ key: c.key, label: c.label })),
        capturedAt, complete: true
      });
    }
    if (hw) {
      mergeHwProblems(hw, cols);
      hw.ranksSyncedAt = capturedAt; hw.ranksCheckedAt = now; hw.ranksSig = newSig;
      await DB.put('ojHomeworks', hw);
    }
    await DB.log('拉取作业排行榜', `${parsed.hwName}（${hwId}）：${rows.length} 人，匹配本机档案 ${matched} 人`);
    return { userCount: rows.length, matched, unbound: Math.max(0, rows.length - matched), capturedAt, checkedAt: now, unchanged: false };
  }

  /* 拉取一次作业的完整离线快照：题目列表（编号+标题）→ 排行榜（每人每题完成情况） */
  async function fetchHomeworkSnapshot(classNo, hwId, opts = {}) {
    const id = String(classNo || ''), hid = String(hwId || '');
    if (!hid) return { ok: false, stage: 'homework', reason: '缺少作业编号' };
    const hw0 = S().ojHomeworks.find(x => String(x.hwId) === hid);
    const needProblems = opts.problems !== false && (!hw0 || !hw0.problemsFetchedAt || !(hw0.problems || []).length || opts.forceProblems);
    const auto = !!opts.auto;
    let problem = null;
    if (needProblems) {
      const pr = await fetchPage(urlOf.problem(hid), 'homework_problem', { auto });
      if (!pr.ok) return { ok: false, stage: 'problem', isLimit: !!pr.isLimit, reason: pr.reason || '读取题目列表失败' };
      await applyProblemMeta(id, hid, pr);
      problem = pr;
    }
    const rk = await fetchPage(urlOf.rank(hid), 'ranklist', { auto });
    if (!rk.ok) return { ok: false, stage: 'ranklist', isLimit: !!rk.isLimit, reason: rk.reason || '读取排行榜失败', problem };
    const rankStat = await applyRank(rk, id);
    const hw = S().ojHomeworks.find(x => String(x.hwId) === hid);
    return { ok: true, problem, rank: rk, rankStat, unchanged: !!(rankStat && rankStat.unchanged), problems: (hw && hw.problems) || [] };
  }

  /* ---------- 题面与提交代码本机缓存（IndexedDB 独立 store，避免重复打开 OJ WebView） ---------- */
  const CACHE_STORE = 'ojReaderCache';
  const CACHE_MAX = 400;
  const CACHE_TTL = { problem: 7 * 864e5, code: 3 * 864e5 };
  const CACHE_PARSER_VERSION = 5;   /* 5: 题面抽取保留 LaTeX 公式源码（KaTeX / MathJax → $...$），并过滤作业题面的「上传者 / 公开者」等元信息，旧题面缓存自动失效重抓 */
  const readerCacheKey = {
    problem: (hwId, probId) => 'p:' + String(hwId || '') + ':' + String(probId || ''),
    code: (hwId, probId, account) => 'c:' + String(hwId || '') + ':' + String(probId || '') + ':' + String(account || '').trim().toLowerCase()
  };
  const readerCacheGet = key => {
    const rec = (S()[CACHE_STORE] || []).find(x => x.key === key);
    if (!rec) return null;
    if (rec.kind === 'problem' && Number(rec.pv || 0) < CACHE_PARSER_VERSION) return null;
    return rec;
  };
  async function readerCacheSet(key, kind, data, meta) {
    const rec = Object.assign({ key, kind, pv: CACHE_PARSER_VERSION, at: Date.now(), ttl: CACHE_TTL[kind] || 864e5 }, meta || {}, { data });
    await DB.put(CACHE_STORE, rec);
    const list = S()[CACHE_STORE] || [];
    if (list.length > CACHE_MAX) {
      const drop = list.slice().sort((a, b) => (a.at || 0) - (b.at || 0)).slice(0, list.length - CACHE_MAX);
      for (const d of drop) await DB.del(CACHE_STORE, d.key);
    }
    return rec;
  }
  async function readerCacheClear(kind) {
    const rows = (S()[CACHE_STORE] || []).filter(x => !kind || x.kind === kind);
    for (const r of rows) await DB.del(CACHE_STORE, r.key);
    return rows.length;
  }
  function readerCacheStats() {
    const rows = S()[CACHE_STORE] || [];
    let bytes = 0;
    for (const r of rows) { try { bytes += JSON.stringify(r.data || '').length * 2; } catch (_) {} }
    return { total: rows.length, problem: rows.filter(x => x.kind === 'problem').length,
      code: rows.filter(x => x.kind === 'code').length, kb: Math.round(bytes / 1024) };
  }
  async function readerCacheMigrate() {
    try {
      const raw = localStorage.getItem('signin_oj_reader_cache');
      if (!raw) return 0;
      const obj = JSON.parse(raw);
      let n = 0;
      if (obj && typeof obj === 'object') for (const k of Object.keys(obj)) {
        if (!/^p:/.test(k) || readerCacheGet(k)) continue;
        const v = obj[k];
        if (!v || !Array.isArray(v.sections)) continue;
        const parts = k.split(':');
        await readerCacheSet(k, 'problem', { title: v.title || '', sections: v.sections, url: v.url || '' },
          { hwId: parts[1] || '', probId: parts[2] || '' });
        n++;
      }
      localStorage.removeItem('signin_oj_reader_cache');
      return n;
    } catch (_) { return 0; }
  }

  /* ---------- 题面详情与最新提交代码（按需联网读取并写缓存，供新页面手机排版） ---------- */
  async function fetchProblemDetail(hwId, probId) {
    const hid = String(hwId || ''), pid = String(probId || '');
    const urls = [urlOf.problemDetail(hid, pid), cleanBase() + '/problem/' + pid].filter((u, i, a) => a.indexOf(u) === i);
    let last = null;
    for (const url of urls) {
      try {
        const r = await fetchPage(url, 'problem_detail');
        if (r && r.ok) {
          const out = Object.assign({}, r, { url });
          await readerCacheSet(readerCacheKey.problem(hid, pid), 'problem',
            { title: out.title || '', sections: out.sections || [], url: out.url || url }, { hwId: hid, probId: pid });
          return out;
        }
        last = r || last;
        if (r && (r.isLogin || r.isVerify)) {
          const e = new Error('需要先完成 OJ 登录验证'); e.code = 'NEED_LOGIN'; throw e;
        }
      } catch (e) {
        if (e.code === 'NEED_LOGIN') throw e;
        last = { ok: false, reason: e.message || '读取题面失败' };
      }
    }
    return last || { ok: false, reason: '读取题面失败' };
  }

  function pickSubmission(rows, account, probId, probTitle) {
    const acc = String(account || '').trim().toLowerCase();
    const pid = String(probId || '').trim();
    const title = String(probTitle || '').replace(/^[A-Za-z][.．、)）:：]\s*/, '').trim();
    const matched = (rows || []).filter(r => {
      const userOk = !acc || String(r.account || r.username || r.userText || '').toLowerCase().includes(acc);
      const probOk = !pid && !title ? true :
        (pid && String(r.probId || '') === pid) ||
        (title && String(r.probText || '').includes(title.slice(0, Math.min(8, title.length))));
      return userOk && probOk;
    });
    if (!matched.length) return null;
    /* 提交列表一般按时间倒序；有 id 时取最大，保证「最新」 */
    return matched.slice().sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0) ||
      String(b.time || '').localeCompare(String(a.time || '')))[0];
  }

  async function fetchLatestCode(hwId, probId, account, probTitle) {
    const hid = String(hwId || ''), pid = String(probId || ''), acc = String(account || '').trim();
    if (!acc) return { ok: false, reason: '该生未关联 OJ 账号，无法读取提交代码' };
    const base = urlOf.submissions(hid);
    const urls = [
      base + (base.includes('?') ? '&' : '?') + 'submitter=' + encodeURIComponent(acc),
      base,
      cleanBase() + '/submissions?submitter=' + encodeURIComponent(acc)
    ].filter((u, i, a) => a.indexOf(u) === i);
    let lastErr = '';
    for (const url of urls) {
      try {
        const r = await fetchPage(url, 'submission_list');
        if (r && (r.isLogin || r.isVerify)) {
          const e = new Error('需要先完成 OJ 登录验证'); e.code = 'NEED_LOGIN'; throw e;
        }
        if (r && r.ok) {
          const sub = pickSubmission(r.rows, acc, pid, probTitle);
          if (!sub) { lastErr = '未找到该生该题的提交记录'; continue; }
          if (sub.code) {
            const out = Object.assign({ ok: true, url, account: acc, probId: pid }, sub);
            await readerCacheSet(readerCacheKey.code(hid, pid, acc), 'code', out, { hwId: hid, probId: pid, account: acc });
            return out;
          }
          if (sub.codeUrl) {
            const d = await fetchPage(urlOf.abs(sub.codeUrl), 'submission_code');
            if (d && d.ok && d.code) {
              const out = { ok: true, code: d.code, lang: d.lang || 'cpp', status: sub.status || d.status || '',
                score: sub.score || d.score || '', time: sub.time || '', account: acc, probId: pid,
                url: urlOf.abs(sub.codeUrl), title: sub.probText || probTitle || '' };
              await readerCacheSet(readerCacheKey.code(hid, pid, acc), 'code', out, { hwId: hid, probId: pid, account: acc });
              return out;
            }
            lastErr = (d && d.reason) || '读取提交代码失败';
          } else lastErr = '该条提交没有可读取的代码链接';
        } else lastErr = (r && r.reason) || '读取提交记录失败';
      } catch (e) {
        if (e.code === 'NEED_LOGIN') throw e;
        lastErr = e.message || '读取提交记录失败';
      }
    }
    return { ok: false, reason: lastErr || '未找到该生该题的提交记录' };
  }

  /* 首选链路：排行榜分数单元格里的链接直达该得分代码记录，一次抓取拿到源码并写缓存 */
  async function fetchCodeByUrl(codeUrl, meta = {}) {
    const url = urlOf.abs(codeUrl);
    if (!url) return { ok: false, reason: '排行榜未提供该分数的代码链接' };
    const hid = String(meta.hwId || ''), pid = String(meta.probId || ''), acc = String(meta.account || '').trim();
    try {
      const d = await fetchPage(url, 'submission_code');
      if (d && (d.isLogin || d.isVerify)) {
        const e = new Error('需要先完成 OJ 登录验证'); e.code = 'NEED_LOGIN'; throw e;
      }
      if (d && d.ok && d.code) {
        const out = { ok: true, code: d.code, lang: d.lang || 'cpp', status: d.status || '',
          score: d.score !== '' && d.score != null ? d.score : (meta.score || ''), time: d.time || '',
          account: acc, probId: pid, url, title: meta.title || '' };
        if (acc) await readerCacheSet(readerCacheKey.code(hid, pid, acc), 'code', out, { hwId: hid, probId: pid, account: acc });
        return out;
      }
      return { ok: false, reason: (d && d.reason) || '读取该得分代码记录失败' };
    } catch (e) {
      if (e.code === 'NEED_LOGIN') throw e;
      return { ok: false, reason: e.message || '读取该得分代码记录失败' };
    }
  }

  async function openPage(url) {
    const full = urlOf.abs(url);
    if (!full) return { ok: false, reason: '缺少页面地址' };
    const b = bridge();
    if (b && typeof b.openPage === 'function') return b.openPage({ url: full });
    if (typeof window.open === 'function') { window.open(full, '_blank'); return { ok: true }; }
    return { ok: false, reason: '当前环境不支持打开网页' };
  }

  /* ---------- 同步编排 ---------- */
  async function syncClass(classNo, opts = {}) {
    const id = String(classNo || '').trim();
    if (!/^\d+$/.test(id)) throw new Error('班级号应为纯数字，例如 306');
    const logs = [];
    const push = async (mode, r) => {
      await DB.put('ojSyncLogs', { id: U.uid('sync'), classNo: id, at: Date.now(), mode, ok: !!r.ok, reason: r.reason || '', url: r.url || '' });
      logs.push({ mode, ok: !!r.ok, reason: r.reason || '' });
    };
    // 1. 班级成员
    const cls = await fetchPage(urlOf.class(id), 'class');
    await push('class', cls);
    if (!cls.ok) return { ok: false, stage: 'class', reason: cls.reason, logs };
    const memberStat = await applyMembers(id, cls, opts.localClassId);
    /* 新建班级时未手填名称（nameAuto=1）或仍是默认“班级 306”，跟随 OJ 网站班级名 */
    const b0 = S().ojClasses.find(c => c.id === id);
    if (b0 && b0.localClassId && cls.className) {
      const lc = S().classes.find(x => x.id === b0.localClassId);
      if (lc && (lc.nameAuto || lc.name === '班级 ' + id)) {
        lc.name = cls.className; lc.nameAuto = 0; await DB.put('classes', lc);
      }
      if (!b0.alias || b0.alias === '班级 ' + id) { b0.alias = cls.className; await DB.put('ojClasses', b0); }
    }
    let allHw = [], hwStat = { added: 0, updated: 0, total: 0 }, rankStat = null, latestHwId = '';
    if (!opts.membersOnly) {
      // 2. 班级全部作业（分页）
      let page = 1, totalPages = 1;
      while (page <= Math.min(totalPages, 10)) {
        const h = await fetchPage(urlOf.homeworks(id, page), 'class_homeworks');
        await push('class_homeworks', h);
        if (!h.ok || !h.homeworks || !h.homeworks.length) break;
        allHw = allHw.concat(h.homeworks);
        totalPages = Math.max(1, Number(h.totalPages) || 1);
        page++;
      }
      hwStat = await applyHomeworks(id, allHw);
      // 3. 可选：顺带抓最新作业的完整快照（题目编号与标题 + 排行榜）
      if (opts.fetchLatestRank !== false && allHw.length) {
        latestHwId = allHw[0].hwId;
        try {
          const snap = await fetchHomeworkSnapshot(id, latestHwId, { forceProblems: true });
          await push(snap.ok ? 'ranklist' : (snap.stage || 'ranklist'), snap.ok ? { ok: true } : { ok: false, reason: snap.reason });
          if (snap.ok) rankStat = snap.rankStat;
        } catch (e) {
          if (e.code === 'NEED_LOGIN') throw e;
          await push('ranklist', { ok: false, reason: e.message || '抓取失败' });
        }
      }
    }
    const binding = S().ojClasses.find(c => c.id === id);
    if (binding) {
      if (!opts.membersOnly) {
        binding.homeworkCount = allHw.length || binding.homeworkCount;
        binding.listCheckedAt = Date.now(); binding.listFailAt = 0; binding.lastListError = '';
      }
      binding.lastSyncAt = Date.now(); binding.status = 'ok'; binding.lastError = '';
      await DB.put('ojClasses', binding);
    }
    await DB.log('同步 OJ 班级', `${id} ${cls.className || ''}：成员 ${memberStat.total}（新增 ${memberStat.added}，姓名跟随网站 ${memberStat.siteNameUpdated}，保留本机姓名 ${memberStat.localNameKept}，网站已无 ${memberStat.missing}）`
      + (opts.membersOnly ? '' : `，作业 ${hwStat.total}`));
    return { ok: true, className: cls.className, memberStat, hwStat, rankStat, latestHwId, logs };
  }

  /* ---------- 作业列表与全部排行榜同步（统计页用） ---------- */
  async function fetchHomeworkList(classNo, opts = {}) {
    const id = String(classNo);
    let all = [], page = 1, totalPages = 1;
    while (page <= Math.min(totalPages, 10)) {
      const h = await fetchPage(urlOf.homeworks(id, page), 'class_homeworks', { auto: !!opts.auto });
      if (!h.ok) return { ok: false, isLimit: !!h.isLimit, reason: h.reason, stage: 'homeworks', page, homeworks: all };
      if (!h.homeworks || !h.homeworks.length) break;
      all = all.concat(h.homeworks);
      totalPages = Math.max(1, Number(h.totalPages) || 1);
      page++;
    }
    return { ok: true, homeworks: all };
  }

  /* 同步某班作业完成情况（每次作业 = 一张完整离线表：题目编号+标题 + 每人每题通过情况 + 总分）
   * mode:
   *   missing（默认）只补未拉取的作业：先刷新作业列表，再只拉没有快照的作业
   *   full          全量重拉：所有作业重新联网读取并覆盖本机快照（重操作，UI 必须先弹窗确认）
   *   single        只重拉某一项作业（onlyHwId）
   *   list          只刷新作业列表，不拉任何排行榜
   * 已拉取过的作业不会因为重复进入统计页而再次联网。 */
  async function syncAllRanks(classNo, opts = {}) {
    const id = String(classNo || '').trim();
    if (!/^\d+$/.test(id)) throw new Error('班级号应为纯数字，例如 306');
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const mode = opts.onlyHwId ? 'single' : (opts.mode || (opts.force ? 'full' : 'missing'));
    const fetchList = opts.fetchList != null ? !!opts.fetchList : mode !== 'single';
    let listUpdated = 0;
    if (fetchList) {
      onProgress({ phase: 'homeworks', index: 0, total: 0, label: '正在读取班级作业列表…' });
      const list = await fetchHomeworkList(id);
      if (!list.ok) return { ok: false, stage: 'homeworks', reason: list.reason };
      listUpdated = (await applyHomeworks(id, list.homeworks)).total;
    }
    const hws = S().ojHomeworks.filter(h => String(h.classNo) === id)
      .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || '') || String(b.hwId).localeCompare(String(a.hwId)));
    const hwTotal = hws.length;
    const pending = hws.filter(h => !hwHasSnapshot(h));
    let targets = [];
    if (mode === 'single') targets = hws.filter(h => String(h.hwId) === String(opts.onlyHwId));
    else if (mode === 'full') targets = hws;
    else if (mode === 'missing') targets = pending;
    let synced = 0; const failed = [];
    for (let i = 0; i < targets.length; i++) {
      const h = targets[i];
      onProgress({ phase: 'rank', index: i + 1, total: targets.length, hw: h,
        label: `正在读取 ${i + 1}/${targets.length}：${h.name}（题目列表与完成情况）` });
      try {
        const r = await fetchHomeworkSnapshot(id, h.hwId, { forceProblems: true });
        if (r.ok) synced++;
        else failed.push({ hwId: h.hwId, name: h.name, reason: r.reason || '读取失败', stage: r.stage || '' });
      } catch (e) {
        if (e.code === 'NEED_LOGIN') throw e;
        failed.push({ hwId: h.hwId, name: h.name, reason: e.message || '抓取失败', stage: '' });
        const h2 = S().ojHomeworks.find(x => String(x.hwId) === String(h.hwId));
        if (h2) { h2.autoFailAt = Date.now(); h2.autoFailReason = e.message || '抓取失败'; await DB.put('ojHomeworks', h2); }
      }
    }
    const binding = S().ojClasses.find(c => c.id === id);
    if (binding) {
      if (mode !== 'single') binding.homeworkCount = hws.length;
      binding.lastRanksAt = Date.now();
      await DB.put('ojClasses', binding);
    }
    if (targets.length) {
      await DB.log('同步作业完成情况', `${id}：${mode === 'single' ? '单项重拉' : mode === 'full' ? '全量重拉' : '补缺'} ${synced}/${targets.length} 项${failed.length ? '，失败 ' + failed.length + ' 项' : ''}`);
    }
    return { ok: true, mode, hwTotal, hws: hws.length, pending: hws.filter(h => !hwHasSnapshot(h)).length,
      listUpdated, targets: targets.length, synced, failed };
  }

  /* ---------- 自动增量同步（事件驱动 + 按作业生命周期分层 + 请求总闸） ----------
   * 站点作业列表没有「最后更新时间 / 提交数」之类的变更标记，无法严格按条增量；
   * 这里按作业生命周期分层，只在有价值的事件上花请求：
   *   1. 新增作业（本地没有）→ 必拉题目列表 + 排行榜快照；
   *   2. 进行中作业（未截止）→ 冷启动 / 回前台 / 切到统计页时复查排行榜，间隔 ≥15 分钟（仅 1 请求，题目列表已缓存则跳过）；
   *   3. 无截止时间的长期作业 → 同上，间隔 ≥60 分钟；
   *   4. 刚截止作业 → 截止满 10 分钟后收尾快照 1 次，失败最多重试 2 次（间隔 ≥30 分钟），之后永久冻结；
   *   5. 历史作业（已收尾或截止超过 6 小时）→ 永不自动请求；仅当截止时间被改动（endChangedAt）才解冻复查一次；
   *      名称 / 描述等元信息变化只更新目录，不发排行榜请求；
   *   6. 复查到的排行榜内容与本地快照完全一致 → applyRank 不改写快照、不留历史（没更新就不动）；
   *   7. 所有请求走 fetchPage 的统一总闸（串行 / 间隔 / 日预算 / 熔断 / 失败退避）；
   *   8. 非当前班且本地没有进行中 / 待收尾作业时，作业列表 12 小时内不重复拉取（activeClass:false 时生效）。
   */
  const AUTO_OPEN_MS = 15 * 60 * 1000;            // 进行中作业复查间隔
  const AUTO_LONG_MS = 60 * 60 * 1000;            // 无截止时间（长期作业）复查间隔
  const AUTO_CLOSE_DELAY_MS = 10 * 60 * 1000;     // 截止后多久做收尾快照
  const AUTO_CLOSE_WINDOW_MS = 6 * 3600 * 1000;   // 截止后多久内仍自动收尾
  const AUTO_CLOSE_MAX_FAILS = 3;                 // 收尾失败最多尝试次数（首次 + 重试 2 次）
  const AUTO_LIST_TTL_MS = 12 * 3600 * 1000;      // 非当前班作业列表复查间隔
  const parseHwTime = s => {
    const m = String(s || '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2})(?::(\d{1,2}))?(?::(\d{1,2}))?)?/);
    if (!m) return 0;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)).getTime();
  };
  const hwClosePending = (hw, now) => {
    const endMs = parseHwTime(hw.endTime);
    if (!endMs || endMs > now) return false;
    if (now - endMs < AUTO_CLOSE_DELAY_MS) return false;
    if (now - endMs > AUTO_CLOSE_WINDOW_MS) return false;
    if (hw.closeDoneAt && hw.closeDoneAt >= endMs) return false;
    if (Number(hw.closeFails || 0) >= AUTO_CLOSE_MAX_FAILS) return false;
    if (hw.autoFailAt && now - hw.autoFailAt < reqGate.backoffMs) return false;
    return true;
  };
  const hwNeedsUnfreeze = hw => !!(hw.endChangedAt && hw.endChangedAt > (hw.ranksCheckedAt || 0));
  async function autoSyncClass(classNo, opts = {}) {
    const id = String(classNo || '').trim();
    if (!/^\d+$/.test(id)) throw new Error('班级号应为纯数字，例如 306');
    const now = opts.now || Date.now();
    const activeOnly = !!opts.activeOnly;      // 切到统计页触发：不发列表请求，只复查进行中作业
    const binding0 = S().ojClasses.find(c => c.id === id);
    const localHws0 = S().ojHomeworks.filter(h => String(h.classNo) === id);
    let ap = { added: 0, updated: 0, addedIds: [], changedIds: [] };
    if (!activeOnly) {
      /* 非当前班且没有进行中 / 待收尾作业：作业列表 12 小时内不重复拉取 */
      if (opts.activeClass === false && binding0 && binding0.listCheckedAt) {
        const liveish = localHws0.some(h => {
          const s0 = parseHwTime(h.startTime), e0 = parseHwTime(h.endTime);
          if (s0 && s0 > now) return false;
          if (!e0 || e0 > now) return true;
          if (hwClosePending(h, now)) return true;
          if (!hwHasSnapshot(h)) return true;
          return hwNeedsUnfreeze(h);
        });
        if (!liveish && now - binding0.listCheckedAt < AUTO_LIST_TTL_MS) {
          return { ok: true, skipped: 'list-ttl', classNo: id, hwTotal: localHws0.length };
        }
      }
      /* 列表失败退避：同一班 30 分钟内不重复撞失败 */
      if (binding0 && binding0.listFailAt && now - binding0.listFailAt < reqGate.backoffMs) {
        return { ok: false, skipped: 'backoff', classNo: id, stage: 'homeworks', reason: binding0.lastListError || '读取作业列表失败' };
      }
      const list = await fetchHomeworkList(id, { auto: true });
      if (!list.ok) {
        const reason = list.reason || '读取作业列表失败';
        if (!list.isLimit) {
          const b = binding0 || { id, createdAt: now };
          b.listFailAt = Date.now(); b.lastListError = reason;
          await DB.put('ojClasses', b);
          await DB.put('ojSyncLogs', { id: U.uid('sync'), classNo: id, at: Date.now(), mode: 'auto', ok: false, reason, note: '', url: '' });
        }
        return { ok: false, skipped: list.isLimit ? 'gate' : '', classNo: id, stage: 'homeworks', reason };
      }
      const b1 = S().ojClasses.find(c => c.id === id);
      if (b1) { b1.listFailAt = 0; b1.lastListError = ''; b1.listCheckedAt = Date.now(); await DB.put('ojClasses', b1); }
      ap = await applyHomeworks(id, list.homeworks);
    }
    const addedSet = new Set(ap.addedIds.map(String));
    const hws = S().ojHomeworks.filter(h => String(h.classNo) === id);
    const whyOf = hw => {
      const hid = String(hw.hwId);
      const startMs = parseHwTime(hw.startTime), endMs = parseHwTime(hw.endTime);
      if (activeOnly) {
        if (!hwHasSnapshot(hw)) return '';                                               // 统计页只做轻量复查，不补缺
        if (!endMs) return (now - (hw.ranksCheckedAt || hw.ranksSyncedAt || 0) >= AUTO_LONG_MS) ? 'active' : '';
        if (startMs && startMs > now) return '';
        if (endMs > now) return (now - (hw.ranksCheckedAt || hw.ranksSyncedAt || 0) >= AUTO_OPEN_MS) ? 'active' : '';
        return '';
      }
      if (addedSet.has(hid)) return 'changed';                                       // 新增作业必拉
      if (hw.autoFailAt && now - hw.autoFailAt < reqGate.backoffMs) return '';       // 失败退避
      if (startMs && startMs > now) return '';                                       // 尚未开始：不拉空快照
      if (hwNeedsUnfreeze(hw)) return 'changed';                                     // 截止时间被改动：解冻复查一次
      if (hwClosePending(hw, now)) return 'ended';                                   // 刚截止：收尾一次
      if (!hwHasSnapshot(hw)) {                                                      // 未拉到的作业补拉
        if (!endMs || endMs > now || now - endMs <= AUTO_CLOSE_WINDOW_MS) return 'missing';
        return '';
      }
      if (!endMs) return (now - (hw.ranksCheckedAt || hw.ranksSyncedAt || 0) >= AUTO_LONG_MS) ? 'active' : '';
      if (endMs > now) return (now - (hw.ranksCheckedAt || hw.ranksSyncedAt || 0) >= AUTO_OPEN_MS) ? 'active' : '';
      return '';                                                                     // 已收尾 / 历史作业：不动
    };
    const targets = hws.map(hw => ({ hw, why: whyOf(hw) })).filter(x => x.why)
      .sort((a, b) => parseHwTime(b.hw.startTime) - parseHwTime(a.hw.startTime) || Number(b.hw.hwId) - Number(a.hw.hwId));
    let synced = 0, refreshed = 0, unchanged = 0, gateReason = '';
    const failed = [];
    for (const { hw, why } of targets) {
      const hid = String(hw.hwId);
      const isNew = addedSet.has(hid);
      try {
        const forceProblems = isNew || !hw.problemsFetchedAt || !(hw.problems || []).length;
        const r = await fetchHomeworkSnapshot(id, hid, { forceProblems, auto: true });
        if (r.ok) {
          if (r.unchanged) unchanged++;
          else { synced++; if (!isNew) refreshed++; }
          const rec = S().ojHomeworks.find(h => String(h.hwId) === hid);
          if (rec) {
            let dirty = false;
            if (why === 'ended' && !(rec.closeDoneAt >= (parseHwTime(rec.endTime) || 1))) { rec.closeDoneAt = Date.now(); dirty = true; }
            if (rec.closeFails) { rec.closeFails = 0; dirty = true; }
            if (rec.autoFailAt) { rec.autoFailAt = 0; rec.autoFailReason = ''; dirty = true; }
            if (rec.endChangedAt && rec.endChangedAt <= (rec.ranksCheckedAt || 0)) { rec.endChangedAt = 0; dirty = true; }
            if (dirty) await DB.put('ojHomeworks', rec);
          }
        } else if (r.isLimit) {
          gateReason = r.reason || '今日自动同步已暂停';
          break;
        } else {
          failed.push({ hwId: hid, name: hw.name, reason: r.reason || '读取失败' });
          const rec = S().ojHomeworks.find(h => String(h.hwId) === hid);
          if (rec) {
            rec.autoFailAt = Date.now(); rec.autoFailReason = r.reason || '读取失败';
            if (why === 'ended') rec.closeFails = Number(rec.closeFails || 0) + 1;
            await DB.put('ojHomeworks', rec);
          }
        }
      } catch (e) {
        if (e.code === 'NEED_LOGIN') throw e;
        failed.push({ hwId: hid, name: hw.name, reason: e.message || '抓取失败' });
        const rec = S().ojHomeworks.find(h => String(h.hwId) === hid);
        if (rec) {
          rec.autoFailAt = Date.now(); rec.autoFailReason = e.message || '抓取失败';
          if (why === 'ended') rec.closeFails = Number(rec.closeFails || 0) + 1;
          await DB.put('ojHomeworks', rec);
        }
      }
    }
    const binding = S().ojClasses.find(c => c.id === id);
    if (binding && (targets.length || !activeOnly)) {
      binding.homeworkCount = hws.length;
      binding.lastAutoSyncAt = Date.now();
      if (targets.length) binding.lastRanksAt = Date.now();
      await DB.put('ojClasses', binding);
    }
    if (activeOnly && !targets.length && !gateReason) return { ok: true, skipped: 'idle', classNo: id, hwTotal: hws.length };
    const parts = [];
    if (ap.added) parts.push(`新增作业 ${ap.added} 项`);
    if (ap.updated) parts.push(`作业信息变更 ${ap.updated} 项`);
    if (refreshed) parts.push(`有更新 ${refreshed} 项`);
    if (unchanged) parts.push(`无变化 ${unchanged} 项`);
    if (failed.length) parts.push(`失败 ${failed.length} 项`);
    if (gateReason) parts.push(`已暂停：${gateReason}`);
    const note = parts.join(' · ');
    if ((targets.length || failed.length) && !gateReason) {
      await DB.put('ojSyncLogs', { id: U.uid('sync'), classNo: id, at: Date.now(), mode: 'auto', ok: !failed.length,
        reason: failed.length ? (failed[0].reason || '读取失败') : '', note, url: '' });
    }
    if (ap.added || ap.updated || refreshed || failed.length) {
      await DB.log('自动同步 OJ 作业', `${id}：作业 ${hws.length} 项${note ? '，' + note : ''}`);
    }
    return { ok: !failed.length && !gateReason, classNo: id, hwTotal: hws.length, added: ap.added, addedIds: ap.addedIds, metaUpdated: ap.updated,
      targets: targets.length, synced, refreshed, unchanged, failed, note, skipped: gateReason ? 'gate' : '' };
  }

  /* ---------- 全站通过题数（账号级 OJ 数据） ----------
   * 通过题数是该 OJ 账号在整个站点累计 AC 的题目数，不能由本机已拉取的作业快照推算。
   * 来源与优先级：
   *   1. 班级名单「全站 AC」列（主来源）：一次班级同步就得到全班每个人的正确值，随名单同步写入
   *      （seedUserStatsPassed，source:'roster'）；有名单值时学生表现弹窗直接显示，不再单独联网。
   *   2. OJ 个人主页 /user/{userId}（兜底/手动刷新）：解析属于被查看人的「已通过 N 题」
   *      （绝不读页内全局 user 对象——那是登录者账号），并用页面用户名与目标学生账号核对归属，
   *      不一致不写缓存；每人每天首次查看缺值时自动读一次（计入请求总闸预算），手动刷新不受预算限制。
   *   3. 站点排名 /ranklist「通过数量」列与个人主页同口径，可用于人工核对。
   */
  const userStatsKey = acc => String(acc || '').trim().toLowerCase();
  const userStatsOf = account => {
    const k = userStatsKey(account);
    if (!k) return null;
    return (S().ojUserStats || []).find(x => x.key === k) || null;
  };
  const STATS_VER = 2;
  async function seedUserStatsPassed(account, userId, passed) {
    const acc = String(account || '').trim();
    if (!acc || passed == null || !/^\d+$/.test(String(passed))) return null;
    const key = userStatsKey(acc);
    const old = userStatsOf(acc) || {};
    if (old.passed === Number(passed) && old.source === 'roster' && old.ver === STATS_VER
      && (!userId || old.userId === String(userId))) return old;
    const rec = Object.assign({}, old, {
      key, account: acc, userId: String(userId || old.userId || ''),
      passed: Number(passed), passedAt: Date.now(), source: 'roster', ver: STATS_VER,
      fetchedAt: old.fetchedAt || 0, ok: true, reason: ''
    });
    await DB.put('ojUserStats', rec);
    return rec;
  }
  async function fetchUserStats(account, opts = {}) {
    const acc = String(account || '').trim();
    if (!acc) return { ok: false, reason: '未关联 OJ 账号' };
    const key = userStatsKey(acc);
    const old = userStatsOf(acc) || {};
    let uid = String(opts.userId || '').trim();
    if (!uid) {
      const s = (S().students || []).find(x => x.ojAccount === acc && x.ojUserId);
      if (s) uid = String(s.ojUserId);
    }
    if (!uid) {
      const m = (S().ojMembers || []).find(x => x.ojUsername === acc && x.userId);
      if (m) uid = String(m.userId);
    }
    if (!uid) return { ok: false, reason: '缺少 OJ 用户编号，请重新拉取班级名单后再试' };
    let r;
    try {
      r = await fetchPage(urlOf.user(uid), 'user_profile', { auto: opts.auto !== false });
    } catch (e) {
      if (e.code === 'NEED_LOGIN') throw e;
      return { ok: false, isLimit: !!e.isLimit, reason: e.message || '读取 OJ 个人主页失败' };
    }
    if (!r || !r.ok) return { ok: false, isLimit: !!(r && r.isLimit), reason: (r && r.reason) || '读取 OJ 个人主页失败' };
    /* 归属校验：页面显示的账号必须是这名学生本人，否则可能是跳到了登录者/其他用户页面，拒收不写缓存 */
    const up = String((r && r.username) || '').trim();
    if (!up) return { ok: false, reason: '未识别个人主页所属账号，未采用该页数据' };
    if (up.toLowerCase() !== key) return { ok: false, reason: `个人主页账号不一致（页面为 ${up}），未采用该页数据` };
    if (r.passed == null || !/^\d+$/.test(String(r.passed))) return { ok: false, reason: '未从 OJ 个人主页解析出全站通过题数' };
    const now = Date.now();
    const rec = { key, account: acc, userId: String(uid), passed: Number(r.passed), passedAt: now, fetchedAt: now,
      source: 'profile', ver: STATS_VER, raw: r.raw || '', ok: true, reason: '' };
    await DB.put('ojUserStats', rec);
    return Object.assign({ ok: true }, rec);
  }

  /* 旧缓存纠偏：v2.15.3 及以前把「登录账号 user.ac_num」当成被查看学生数据（查看任何学生都得到登录者的通过数）。
   * 升级后清掉未带 ver:2 的旧记录，并用班级名单里各人的「全站 AC」重新种入正确值；名单里没有的删除。 */
  async function migrateUserStats() {
    const list = (S().ojUserStats || []).slice();
    let fixed = 0, dropped = 0;
    for (const rec of list) {
      if (!rec) continue;
      if (rec.ver === STATS_VER && (rec.source === 'roster' || rec.source === 'profile')) continue;
      const acc = String(rec.account || rec.key || '').trim();
      const member = acc ? (S().ojMembers || []).find(m =>
        String(m.ojUsername || '').trim().toLowerCase() === acc.toLowerCase() &&
        /^\d+$/.test(String(m.ac == null ? '' : m.ac).trim())) : null;
      if (member) {
        await DB.put('ojUserStats', {
          key: userStatsKey(acc), account: acc, userId: String(member.userId || rec.userId || ''),
          passed: Number(member.ac), passedAt: member.syncedAt || Date.now(), fetchedAt: 0,
          source: 'roster', ver: STATS_VER, ok: true, reason: ''
        });
        fixed++;
      } else {
        await DB.del('ojUserStats', rec.key);
        dropped++;
      }
    }
    return { fixed, dropped };
  }

  /* ---------- 作业完成报告（统计页：全部作业 / 单次作业 / 学生汇总） ---------- */
  /* 通过：该题拿到满分（Liuser 排行榜单题满分一般为 100，亦兼容 AC / 100/100 / 通过）；
   * 部分得分（如 30）算「做过未通过」，与「未做过」区分开。 */
  const cellSolved = v => {
    if (v == null) return false;
    const s = String(v).trim();
    if (!s || s === '-' || s === '—' || s === '未交' || s === '未做' || s === '未提交' || s === '未通过') return false;
    if (/^(AC|通过|√|✔)$/i.test(s)) return true;
    const m = s.match(/^(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?$/);
    if (m) {
      const got = Number(m[1]), full = m[2] != null ? Number(m[2]) : 100;
      return got > 0 && got >= full;
    }
    return false;
  };
  /* 做过该题：排行榜该格有提交分数（含 0 分）；空白或「未交」视为未做过 */
  const cellAttempted = v => {
    if (v == null) return false;
    const s = String(v).trim();
    return !!s && !['-', '—', '未交', '未做', '未提交', '无'].includes(s);
  };
  const probShort = p => {
    const label = String(p.label || '');
    const m = label.match(/^([A-Za-z])(?:[.．、]|\s|\)|）)/);
    if (m) return m[1].toUpperCase();
    return (label.slice(0, 2) || String(p.index || '').slice(0, 2) || '?');
  };
  const probTitle = p => {
    const label = String(p.label || '');
    const t = p.title || label.replace(/^[A-Za-z][.．、]\s*/, '');
    return t || label || String(p.index || '');
  };

  function homeworkReport(classNo, localClassId, selHwId) {
    const st = S();
    const cid = localClassId || (st.ojClasses.find(c => c.id === String(classNo)) || {}).localClassId || '';
    const students = cid ? DB.classStudents(cid) : [];
    const bound = students.filter(s => s.ojAccount);
    const allHws = st.ojHomeworks.filter(h => !classNo || String(h.classNo) === String(classNo))
      .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || '') || String(b.hwId).localeCompare(String(a.hwId)));
    const rankOf = (hwId, acc) => st.ojRanks.find(r => String(r.hwId) === String(hwId) && r.account === acc);

    function evalHomework(hw) {
      const ranks = st.ojRanks.filter(r => String(r.hwId) === String(hw.hwId));
      const capturedAt = ranks.length ? Math.max(...ranks.map(r => r.capturedAt || 0)) : (hw.ranksSyncedAt || 0);
      const hasSnapshot = !!(hw.ranksSyncedAt || ranks.length);
      let rawProbs = (hw.problems || []).slice();
      if (!rawProbs.length && ranks[0] && ranks[0].columns && ranks[0].columns.length) {
        rawProbs = ranks[0].columns.map(c => ({ index: c.key, label: c.label }));
      }
      const probs = normProblemList(rawProbs);
      const rows = bound.map(s => {
        const r = rankOf(hw.hwId, s.ojAccount);
        const rawCells = probs.map(p => (r && r.problems && r.problems[p.index] != null) ? r.problems[p.index] : '');
        const codeUrls = probs.map(p => (r && r.codeLinks && r.codeLinks[p.index]) || '');
        const cells = rawCells.map(cellSolved);
        const attempted = rawCells.map(cellAttempted);
        const hasCellData = !!r && !!r.problems && probs.some(p => r.problems[p.index] !== undefined);
        let solved = hasCellData ? cells.filter(Boolean).length : (r ? Number(r.solved || 0) : 0);
        if (probs.length) solved = Math.min(solved, probs.length);
        const score = r ? r.score : '';
        const scorePos = !!r && Number(score) > 0;
        let status = 'none';
        if (r) {
          if (!probs.length) status = (scorePos || Number(r.solved || 0) > 0) ? 'done' : 'none';
          else if (solved >= probs.length) status = 'done';
          else if (solved > 0 || scorePos) status = 'partial';
        }
        return { student: s, account: s.ojAccount, rank: r ? r.rank : '', row: r || null, score, solved,
          total: probs.length, cells, rawCells, attempted, codeUrls, hasCellData, status };
      });
      const done = rows.filter(x => x.status === 'done').length;
      const partial = rows.filter(x => x.status === 'partial').length;
      const none = rows.filter(x => x.status === 'none').length;
      const scores = rows.filter(x => x.row && x.score !== '' && x.score != null).map(x => Number(x.score) || 0);
      const solvedSum = rows.reduce((a, x) => a + x.solved, 0);
      return {
        hwId: String(hw.hwId), name: hw.name || ('作业 ' + hw.hwId), startTime: hw.startTime || '', endTime: hw.endTime || '', desc: hw.desc || '',
        capturedAt, hasSnapshot, problems: probs, rows,
        stats: {
          bound: bound.length, unbound: students.length - bound.length,
          done, partial, none,
          completionRate: bound.length ? Math.round(done / bound.length * 100) : null,
          participationRate: bound.length ? Math.round((done + partial) / bound.length * 100) : null,
          avgScore: scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '-',
          maxScore: scores.length ? Math.max(...scores) : '-',
          avgSolved: rows.length ? (solvedSum / rows.length).toFixed(1) : '-',
          problemRates: probs.map((p, i) => {
            const passed = rows.filter(x => x.cells[i]).length;
            const attempts = rows.filter(x => x.attempted[i]).map(x => ({
              studentId: x.student.id, name: U.stuName(x.student), account: x.account,
              score: x.rawCells[i], passed: x.cells[i], codeUrl: x.codeUrls[i] || ''
            })).sort((a, b) => (b.passed ? 1 : 0) - (a.passed ? 1 : 0) || String(b.score).localeCompare(String(a.score)) || a.name.localeCompare(b.name));
            return { index: p.index, label: p.label, short: p.short, title: p.title, passed, total: bound.length,
              attemptedCount: attempts.length, attempts,
              rate: bound.length ? Math.round(passed / bound.length * 100) : null };
          })
        }
      };
    }

    const reports = allHws.map(evalHomework);
    const sel = reports.find(r => r.hwId === String(selHwId || '')) || reports[0] || null;
    const snapped = reports.filter(r => r.hasSnapshot);
    const overall = students.map(s => {
      const byHw = reports.map(r => {
        const row = r.rows.find(x => x.student.id === s.id) || null;
        const synced = r.hasSnapshot;
        let status = 'unsynced';
        if (synced) status = (s.ojAccount && row) ? row.status : 'none';
        return {
          hwId: r.hwId, name: r.name, startTime: r.startTime, endTime: r.endTime, synced, status,
          solved: row ? row.solved : 0, total: row ? row.total : r.problems.length,
          score: row ? row.score : '', rank: row ? row.rank : '',
          cells: row ? row.cells : [], missed: r.problems.filter((p, i) => !(row && row.cells[i])).map(p => ({ short: p.short, title: p.title })),
          totalProblems: r.problems.length
        };
      });
      const base = { student: s, account: s.ojAccount || '', bound: !!s.ojAccount, byHw };
      if (!s.ojAccount) {
        return Object.assign(base, { doneHw: 0, partialHw: 0, noneHw: 0, totalHw: snapped.length, solved: 0, totalProblems: 0, rate: null, problemRate: null });
      }
      let doneHw = 0, partialHw = 0, noneHw = 0, solved = 0, totalProblems = 0;
      byHw.forEach(x => {
        if (!x.synced) return;
        if (x.status === 'done') doneHw++; else if (x.status === 'partial') partialHw++; else noneHw++;
        solved += x.solved; totalProblems += x.total;
      });
      return Object.assign(base, {
        doneHw, partialHw, noneHw, totalHw: snapped.length, solved, totalProblems,
        rate: snapped.length ? Math.round(doneHw / snapped.length * 100) : null,
        problemRate: totalProblems ? Math.round(solved / totalProblems * 100) : null
      });
    });
    /* 班级整体统计（全部离线数据的汇总） */
    const boundOverall = overall.filter(x => x.bound);
    const withRate = boundOverall.filter(x => x.rate != null);
    const solvedAll = boundOverall.reduce((a, x) => a + x.solved, 0);
    const problemsAll = boundOverall.reduce((a, x) => a + x.totalProblems, 0);
    const totals = {
      homeworks: reports.length, synced: snapped.length,
      problems: snapped.reduce((a, r) => a + r.problems.length, 0),
      students: students.length, bound: bound.length,
      avgRate: withRate.length ? Math.round(withRate.reduce((a, x) => a + x.rate, 0) / withRate.length) : null,
      problemRate: problemsAll ? Math.round(solvedAll / problemsAll * 100) : null,
      avgSolved: boundOverall.length ? (solvedAll / boundOverall.length).toFixed(1) : '-'
    };
    /* 题目通过率总表（跨全部已缓存作业，按通过率从低到高，便于发现薄弱题） */
    const problemStats = [];
    snapped.forEach(r => {
      r.stats.problemRates.forEach((p, i) => {
        problemStats.push({ hwId: r.hwId, hwName: r.name, startTime: r.startTime, index: p.index, label: p.label,
          short: p.short, title: p.title, passed: p.passed, total: p.total, rate: p.rate, order: i });
      });
    });
    problemStats.sort((a, b) => (a.rate == null ? 101 : a.rate) - (b.rate == null ? 101 : b.rate) || a.hwId.localeCompare(b.hwId));
    return { homeworks: reports, selected: sel, overall, totals, problemStats,
      snapCount: snapped.length, totalHw: reports.length, hwCount: allHws.length, boundCount: bound.length, studentCount: students.length };
  }

  /* ---------- 共享盘离线题面包（courses/problems.dat） ----------
   * 共享盘里缓存了全部课程题目的题面（含公式源码与图片地址），按 ETag 增量同步到本机 IndexedDB（ojProblemPack）。
   * 查看课程题目时优先读题包，不再临时打开 OJ 网页抓取；题包未配置/未下载/缺题时回退到原来的联网抓取。 */
  const PACK_PATH = 'courses/problems.dat';
  const PACK_AAD = 'yunyu-share:v1|problem-cache';
  const PACK_STORE = 'ojProblemPack';
  const PACK_KEY = 'pack';
  let packBusy = null;
  const packConfigured = () => !!(window.SHARE && typeof SHARE.configured === 'function' && SHARE.configured());
  async function problemPackLocal() {
    try { return await DB.get(PACK_STORE, PACK_KEY); } catch (_) { return null; }
  }
  async function problemPackEnsure(opts = {}) {
    if (packBusy && !opts.force) return packBusy;
    packBusy = (async () => {
      const local = await problemPackLocal();
      if (!packConfigured()) return local || null;
      try {
        const st = await SHARE.dav.stat(PACK_PATH);
        if (!st.exists) return local || null;
        if (!opts.force && local && local.etag && local.etag === st.etag) return local;
        const bytes = await SHARE.dav.getPath(PACK_PATH, { timeoutMs: 60000 });
        let env;
        try { env = JSON.parse(new TextDecoder().decode(bytes)); } catch (_) { return local || null; }
        const pack = await SHARE.crypto.decryptAs(env, PACK_AAD, 'problemCache');
        if (!pack || !pack.items || typeof pack.items !== 'object') return local || null;
        const rec = { key: PACK_KEY, etag: st.etag || '', planRev: Number(pack.planRev || pack.rev || 0) || 0,
          updatedAt: Number(pack.updatedAt || 0) || 0, count: Object.keys(pack.items).length, fetchedAt: Date.now(), items: pack.items };
        try { await DB.put(PACK_STORE, rec); } catch (_) {}
        return rec;
      } catch (_) { return local || null; }
    })();
    try { return await packBusy; } finally { packBusy = null; }
  }
  async function problemFromPack(probId) {
    const pid = String(probId || '').trim();
    if (!pid) return null;
    const pack = await problemPackEnsure();
    if (!pack || !pack.items) return null;
    const it = pack.items[pid];
    if (!it || !Array.isArray(it.sections) || !it.sections.length) return null;
    return { ok: true, title: it.title || '', sections: it.sections, url: it.url || urlOf.standalone(pid),
      fromPack: true, packAt: Number(pack.updatedAt || pack.fetchedAt || 0) || 0 };
  }
  async function problemPackInfo() {
    const p = await problemPackLocal();
    return p ? { count: p.count || Object.keys(p.items || {}).length, planRev: p.planRev || 0, updatedAt: p.updatedAt || 0,
      fetchedAt: p.fetchedAt || 0, etag: p.etag || '' } : null;
  }
  async function problemPackClear() { try { await DB.del(PACK_STORE, PACK_KEY); } catch (_) {} }

  /* ---------- 课程计划用：独立题面、题目搜索、新建作业辅助（都在现有抓取总闸内）---------- */
  /* 独立题号页 /problem/{pid}：优先读共享盘离线题包；题包里没有（或强制刷新）才联网抓取并写缓存 p::{pid} */
  async function fetchStandaloneProblem(probId, opts = {}) {
    const pid = String(probId || '').trim();
    if (!pid) return { ok: false, reason: '缺少题号' };
    const url = urlOf.standalone(pid);
    const key = readerCacheKey.problem('', pid);
    if (!opts.force) {
      try {
        const pk = await problemFromPack(pid);
        if (pk) {
          await readerCacheSet(key, 'problem', { title: pk.title, sections: pk.sections, url: pk.url },
            { hwId: '', probId: pid, src: 'pack' });
          return pk;
        }
      } catch (_) {}
    }
    try {
      const r = await fetchPage(url, 'problem_detail');
      if (r && r.ok) {
        const out = Object.assign({}, r, { url, fromPack: false });
        await readerCacheSet(key, 'problem',
          { title: out.title || '', sections: out.sections || [], url }, { hwId: '', probId: pid, src: 'oj' });
        return out;
      }
      if (r && (r.isLogin || r.isVerify)) { const e = new Error('需要先完成 OJ 登录验证'); e.code = 'NEED_LOGIN'; throw e; }
      return r || { ok: false, reason: '读取题面失败' };
    } catch (e) {
      if (e.code === 'NEED_LOGIN') throw e;
      return { ok: false, reason: e.message || '读取题面失败' };
    }
  }

  /* 站内题目搜索：在 OJ 同源搜索页上下文里请求 aggregate-search JSON 接口；仅 APK 内可用 */
  async function searchProblems(keyword) {
    const q = String(keyword || '').trim();
    if (!q) return { ok: true, problems: [] };
    if (!bridge()) return { ok: false, code: 'WEBOFFLINE', reason: '需要在 APK 内联网搜索题目；下方可先用本机已同步作业里的题目' };
    try {
      const r = await fetchPage(urlOf.problemSearch(q), 'problem_search', { arg: { q } });
      if (r && r.ok && Array.isArray(r.problems)) return r;
      if (r && (r.isLogin || r.isVerify)) return { ok: false, code: 'NEED_LOGIN', reason: '需要先登录 OJ 后搜索' };
      return r || { ok: false, reason: '搜索失败' };
    } catch (e) {
      return { ok: false, code: e.code || 'ERR', reason: e.message || '搜索失败' };
    }
  }

  /* 打开可见 OJ 新建作业页并尝试预填（L1 半自动：老师在 OJ 页面核对后手动提交；不自动提交） */
  async function openHomeworkCreate(opts = {}) {
    const b = bridge();
    if (!b || typeof b.fetch !== 'function') return { ok: false, code: 'WEBOFFLINE', reason: '需要在 APK 内打开 OJ' };
    const classNo = String(opts.classNo || '').trim();
    if (!classNo) return { ok: false, reason: '缺少 OJ 班号' };
    const arg = { title: String(opts.title || ''), desc: String(opts.desc || ''),
      startAt: String(opts.startAt || ''), endAt: String(opts.endAt || ''), problemIds: (opts.problemIds || []).map(String) };
    try {
      const r = await b.fetch({ url: urlOf.homeworkCreate(classNo), mode: 'homework_create_prefill', arg: JSON.stringify(arg),
        source: await ensureParser(), autoClose: false, silent: false, prefillUser: prefillUser() });
      return r || { ok: false, reason: '未返回结果' };
    } catch (e) {
      return { ok: false, reason: e.message || '打开新建作业页失败' };
    }
  }

  /* 回查确认：读取班级作业列表，按「新建前已知的 hwId 集合 + 标题」找刚建出来的作业 */
  async function verifyNewHomework(classNo, title, knownIds) {
    const id = String(classNo || '').trim();
    const nm = String(title || '').trim();
    if (!id) return { ok: false, reason: '缺少 OJ 班号' };
    let list;
    try { list = await fetchHomeworkList(id, { auto: false }); }
    catch (e) { return { ok: false, reason: e.message || '读取班级作业列表失败' }; }
    if (!list || !list.ok) return { ok: false, reason: (list && list.reason) || '读取班级作业列表失败' };
    const known = new Set((knownIds || []).map(String));
    const fresh = (list.homeworks || []).filter(h => h && h.hwId != null && !known.has(String(h.hwId)));
    const exact = fresh.filter(h => String(h.name || '').trim() === nm);
    const other = fresh.filter(h => String(h.name || '').trim() !== nm);
    const hit = exact[0] || other[0] || null;
    let applied = null;
    try { applied = await applyHomeworks(id, list.homeworks); } catch (_) {}
    return { ok: true, found: !!hit, hw: hit ? { hwId: String(hit.hwId), name: String(hit.name || ''), exact: exact.length > 0, startTime: hit.startTime || '', endTime: hit.endTime || '' } : null,
      newCount: fresh.length, total: (list.homeworks || []).length };
  }

  return { urlOf, isNative, bridge, openLogin, activeAccount, listAccounts, ensureCurrentAccount, restoreCurrentAccount,
           hasSavedPassword, clearSavedPassword, addAccount, switchAccount, removeAccount,
           detect, fetchPage, listTeams, syncClass,
           fetchHomeworkSnapshot, fetchProblemDetail, fetchLatestCode, fetchCodeByUrl, openPage,
           fetchStandaloneProblem, searchProblems, openHomeworkCreate, verifyNewHomework, fetchHomeworkList,
           problemFromPack, problemPackEnsure, problemPackInfo, problemPackClear,
           readerCacheKey, readerCacheGet, readerCacheSet, readerCacheClear, readerCacheStats, readerCacheMigrate,
           autoSyncClass, userStatsOf, fetchUserStats, seedUserStatsPassed, migrateUserStats, reqGate, autoBlockReason: autoBlockReason, reqStats: () => { const s = reqState(); return { day: s.ojReqDay, auto: s.ojReqAuto || 0, fail: s.ojReqFail || 0, blocked: s.ojReqBlockDay === s.ojReqDay ? (s.ojReqBlockReason || '') : '' }; },
           syncAllRanks, homeworkReport, cellSolved, cellAttempted, hwHasSnapshot,
           applyMembers, applyHomeworks, applyRank, applyProblemMeta, resolveDiff, ensureParser };
})();
