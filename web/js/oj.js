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
    submissions: hwId => tpl('ojSubmissionsTemplate', { hw_id: hwId }),
    rank: hwId => tpl('ojRankTemplate', { hw_id: hwId }),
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
  async function fetchPage(url, mode) {
    const b = bridge();
    if (!b) throw new Error('OJ 数据抓取需在 APK 内打开并登录 OJ 后使用');
    const opts = { url, mode, source: await ensureParser(), autoClose: true, prefillUser: prefillUser(), silent: true };
    let r = await b.fetch(opts);
    if (r && r.ok === false && (r.isLogin || r.isVerify)) {
      /* 会话 Cookie 丢失时先用已保存凭证恢复一次并重试；仍无效再要求登录 */
      if (await restoreCurrentAccount(false)) r = await b.fetch(opts);
      if (r && r.ok === false && (r.isLogin || r.isVerify)) {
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
        const cand = st.students.find(s => s.classId === cid && !s.ojAccount && s.name === siteName);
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
    }
    // 本地有、网站无：保留并标记，不删除
    for (const old of prev) {
      if (!now.has(old.ojUsername)) {
        await DB.put('ojMembers', Object.assign({}, old, { ojMissing: 1 }));
      }
    }
    if (cid) {
      for (const local of st.students.filter(s => s.classId === cid && s.ojAccount)) {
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

  /* ---------- 本地合并：作业列表 ---------- */
  async function applyHomeworks(classNo, list) {
    let added = 0, updated = 0;
    for (const hw of (list || [])) {
      const old = S().ojHomeworks.find(x => x.hwId === hw.hwId);
      await DB.put('ojHomeworks', Object.assign({}, old || {}, {
        id: hw.hwId, hwId: hw.hwId, classNo: String(classNo), name: hw.name,
        startTime: hw.startTime, endTime: hw.endTime, desc: hw.desc,
        problems: (old && old.problems) || [], fetchedAt: Date.now(), ojMissing: 0
      }));
      if (old) updated++; else added++;
    }
    return { added, updated, total: (list || []).length };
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
  async function applyRank(parsed, classNo) {
    const hwId = String(parsed.hwId || '');
    if (!hwId) throw new Error('排行榜缺少作业编号');
    const oldRows = S().ojRanks.filter(r => r.hwId === hwId);
    if (oldRows.length) {
      await DB.put('ojRankHistory', {
        id: U.uid('rkh'), hwId, hwName: parsed.hwName, capturedAt: Date.now(), rows: oldRows
      });
      for (const r of oldRows) await DB.del('ojRanks', r.key);
    }
    const rows = parsed.rows || [];
    const capturedAt = Date.now();
    for (const r of rows) {
      const key = hwId + ':' + (r.ojUsername || r.name);
      await DB.put('ojRanks', {
        key, hwId, hwName: parsed.hwName, classNo: String(classNo || ''),
        rank: r.rank, name: r.name, account: r.ojUsername, userId: r.userId,
        score: r.score, solved: r.solved || 0, problems: r.problems || {},
        codeLinks: r.codeLinks || {},
        columns: (parsed.columns || []).map(c => ({ key: c.key, label: c.label })),
        capturedAt, complete: true
      });
    }
    const hw = S().ojHomeworks.find(x => String(x.hwId) === hwId);
    if (hw) {
      const cur = normProblemList(hw.problems || []);
      const cols = parsed.columns || [];
      if (cols.length) {
        /* 以题目列表页抓到的编号/标题为准；缺失的题再由排行榜列补齐 */
        hw.problems = cols.map((c, i) => {
          const o = cur.find(x => String(x.index) === String(c.key)) || cur[i];
          if (o) return o;
          return normProblem({ index: c.key, label: c.label }, i + 1);
        });
      } else if (cur.length) {
        hw.problems = cur;
      }
      hw.ranksSyncedAt = capturedAt;
      await DB.put('ojHomeworks', hw);
    }
    const bound = (S().students || []).filter(s => s.ojAccount);
    const matched = rows.filter(r => bound.some(s => s.ojAccount === r.ojUsername)).length;
    await DB.log('拉取作业排行榜', `${parsed.hwName}（${hwId}）：${rows.length} 人，匹配本机档案 ${matched} 人`);
    return { userCount: rows.length, matched, unbound: Math.max(0, rows.length - matched), capturedAt };
  }

  /* 拉取一次作业的完整离线快照：题目列表（编号+标题）→ 排行榜（每人每题完成情况） */
  async function fetchHomeworkSnapshot(classNo, hwId, opts = {}) {
    const id = String(classNo || ''), hid = String(hwId || '');
    if (!hid) return { ok: false, stage: 'homework', reason: '缺少作业编号' };
    const hw0 = S().ojHomeworks.find(x => String(x.hwId) === hid);
    const needProblems = opts.problems !== false && (!hw0 || !hw0.problemsFetchedAt || !(hw0.problems || []).length || opts.forceProblems);
    let problem = null;
    if (needProblems) {
      const pr = await fetchPage(urlOf.problem(hid), 'homework_problem');
      if (!pr.ok) return { ok: false, stage: 'problem', reason: pr.reason || '读取题目列表失败' };
      await applyProblemMeta(id, hid, pr);
      problem = pr;
    }
    const rk = await fetchPage(urlOf.rank(hid), 'ranklist');
    if (!rk.ok) return { ok: false, stage: 'ranklist', reason: rk.reason || '读取排行榜失败', problem };
    const rankStat = await applyRank(rk, id);
    const hw = S().ojHomeworks.find(x => String(x.hwId) === hid);
    return { ok: true, problem, rank: rk, rankStat, problems: (hw && hw.problems) || [] };
  }

  /* ---------- 题面与提交代码本机缓存（IndexedDB 独立 store，避免重复打开 OJ WebView） ---------- */
  const CACHE_STORE = 'ojReaderCache';
  const CACHE_MAX = 400;
  const CACHE_TTL = { problem: 7 * 864e5, code: 3 * 864e5 };
  const CACHE_PARSER_VERSION = 3;   /* 3: 修复题目描述漏抓后，旧题面缓存自动失效重抓 */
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
        if (page <= Math.min(totalPages, 10)) await sleep(350);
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
      if (!opts.membersOnly) binding.homeworkCount = allHw.length || binding.homeworkCount;
      binding.lastSyncAt = Date.now(); binding.status = 'ok'; binding.lastError = '';
      await DB.put('ojClasses', binding);
    }
    await DB.log('同步 OJ 班级', `${id} ${cls.className || ''}：成员 ${memberStat.total}（新增 ${memberStat.added}，姓名跟随网站 ${memberStat.siteNameUpdated}，保留本机姓名 ${memberStat.localNameKept}，网站已无 ${memberStat.missing}）`
      + (opts.membersOnly ? '' : `，作业 ${hwStat.total}`));
    return { ok: true, className: cls.className, memberStat, hwStat, rankStat, latestHwId, logs };
  }

  /* ---------- 作业列表与全部排行榜同步（统计页用） ---------- */
  async function fetchHomeworkList(classNo) {
    const id = String(classNo);
    let all = [], page = 1, totalPages = 1;
    while (page <= Math.min(totalPages, 10)) {
      const h = await fetchPage(urlOf.homeworks(id, page), 'class_homeworks');
      if (!h.ok) return { ok: false, reason: h.reason, stage: 'homeworks', page, homeworks: all };
      if (!h.homeworks || !h.homeworks.length) break;
      all = all.concat(h.homeworks);
      totalPages = Math.max(1, Number(h.totalPages) || 1);
      page++;
      if (page <= Math.min(totalPages, 10)) await sleep(300);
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
        failed.push({ hwId: h.hwId, name: h.name, reason: e.message || '抓取失败' });
      }
      if (i < targets.length - 1) await sleep(220);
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

  return { urlOf, isNative, bridge, openLogin, activeAccount, listAccounts, ensureCurrentAccount, restoreCurrentAccount,
           hasSavedPassword, clearSavedPassword, addAccount, switchAccount, removeAccount,
           detect, fetchPage, listTeams, syncClass,
           fetchHomeworkSnapshot, fetchProblemDetail, fetchLatestCode, fetchCodeByUrl, openPage,
           readerCacheKey, readerCacheGet, readerCacheSet, readerCacheClear, readerCacheStats, readerCacheMigrate,
           syncAllRanks, homeworkReport, cellSolved, cellAttempted, hwHasSnapshot,
           applyMembers, applyHomeworks, applyRank, applyProblemMeta, resolveDiff, ensureParser };
})();
