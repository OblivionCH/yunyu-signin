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
    rank: hwId => tpl('ojRankTemplate', { hw_id: hwId })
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
  const prefillUser = () => S().settings.ojDefaultAccount || 'novice';
  async function openLogin() {
    if (!bridge()) throw new Error('OJ 登录需在 APK 内使用；本页面仅支持离线查看已同步数据');
    TEAMS_CACHE = null; // 换号或重新登录后，下次读取班级列表必须取最新
    return bridge().openLogin({ baseUrl: cleanBase(), loginUrl: urlOf.login(), source: await ensureParser(), prefillUser: prefillUser() });
  }
  async function detect() {
    if (!bridge()) return { ok: false, reason: 'web_only', loggedIn: false };
    return bridge().fetch({ url: urlOf.login(), mode: 'detect', source: await ensureParser(), autoClose: false, prefillUser: prefillUser() });
  }
  async function fetchPage(url, mode) {
    const b = bridge();
    if (!b) throw new Error('OJ 数据抓取需在 APK 内打开并登录 OJ 后使用');
    const r = await b.fetch({ url, mode, source: await ensureParser(), autoClose: true, prefillUser: prefillUser() });
    if (r && r.ok === false && (r.isLogin || r.isVerify)) {
      const e = new Error('需要先在 OJ 登录页完成一次验证'); e.code = 'NEED_LOGIN'; throw e;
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

  /* ---------- 本地合并：排行榜快照 ---------- */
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
        columns: (parsed.columns || []).map(c => ({ key: c.key, label: c.label })),
        capturedAt, complete: true
      });
    }
    const hw = S().ojHomeworks.find(x => x.hwId === hwId);
    if (hw && parsed.columns && parsed.columns.length) {
      hw.problems = parsed.columns.map(c => ({ index: c.key, label: c.label, title: c.label.replace(/^[A-Z]\./, '') }));
      await DB.put('ojHomeworks', hw);
    }
    const bound = (S().students || []).filter(s => s.ojAccount);
    const matched = rows.filter(r => bound.some(s => s.ojAccount === r.ojUsername)).length;
    await DB.log('拉取作业排行榜', `${parsed.hwName}（${hwId}）：${rows.length} 人，匹配本机档案 ${matched} 人`);
    return { userCount: rows.length, matched, unbound: Math.max(0, rows.length - matched), capturedAt };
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
      // 3. 可选：顺带抓最新作业题目与排行榜
      if (opts.fetchLatestRank !== false && allHw.length) {
        latestHwId = allHw[0].hwId;
        const pr = await fetchPage(urlOf.problem(latestHwId), 'homework_problem');
        await push('homework_problem', pr);
        const rk = await fetchPage(urlOf.rank(latestHwId), 'ranklist');
        await push('ranklist', rk);
        if (rk.ok) rankStat = await applyRank(rk, id);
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

  async function fetchHomeworkDetail(classNo, hwId) {
    const pr = await fetchPage(urlOf.problem(hwId), 'homework_problem');
    if (pr.ok) {
      const hw = S().ojHomeworks.find(x => x.hwId === String(hwId)) ||
        { id: String(hwId), hwId: String(hwId), classNo: String(classNo || '') };
      hw.problems = pr.problems || [];
      hw.name = pr.hwName || hw.name;
      hw.fetchedAt = Date.now();
      await DB.put('ojHomeworks', hw);
    }
    const rk = await fetchPage(urlOf.rank(hwId), 'ranklist');
    if (!rk.ok) return { ok: false, stage: 'ranklist', reason: rk.reason, problem: pr };
    const rankStat = await applyRank(rk, classNo);
    return { ok: true, problem: pr, rank: rk, rankStat };
  }

  /* ---------- 三向汇总（纯本地计算） ---------- */
  function summary(classNo, localClassId) {
    const st = S();
    const cid = localClassId || (st.ojClasses.find(c => c.id === String(classNo)) || {}).localClassId || '';
    const stus = cid ? DB.classStudents(cid) : [];
    const bound = stus.filter(s => s.ojAccount);
    const ranks = st.ojRanks;
    const hws = st.ojHomeworks.filter(x => !classNo || String(x.classNo) === String(classNo))
      .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || ''));
    const rankOf = (hwId, acc) => ranks.find(r => r.hwId === String(hwId) && r.account === acc);

    // 按作业
    const byHomework = hws.map(h => {
      const rs = ranks.filter(r => r.hwId === h.hwId);
      const submitted = rs.filter(r => r.score !== '' || r.solved > 0);
      const matched = rs.filter(r => bound.some(s => s.ojAccount === r.account));
      const missing = bound.filter(s => !rankOf(h.hwId, s.ojAccount));
      const scores = matched.map(r => Number(r.score) || 0);
      return {
        hwId: h.hwId, name: h.name, startTime: h.startTime, endTime: h.endTime,
        rankUsers: rs.length, submitted: submitted.length, bound: bound.length,
        participateRate: bound.length ? Math.round(matched.length / bound.length * 100) : null,
        avgScore: scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '-',
        maxScore: scores.length ? Math.max(...scores) : '-',
        missingNames: missing.map(s => s.name),
        capturedAt: rs[0]?.capturedAt || 0
      };
    });

    // 按学生（交叉出勤）
    const sessions = cid ? st.sessions.filter(s => s.classId === cid && s.status === 'finished') : [];
    const byStudent = stus.map(s => {
      let present = 0, late = 0, leave = 0, absent = 0;
      sessions.forEach(ses => {
        const a = DB.attOf(ses.id, s.id); const k = a?.status || 'unmarked';
        if (k === 'present') present++; else if (k === 'late' || k === 'early') late++;
        else if (k === 'leave') leave++; else if (k === 'absent') absent++;
      });
      const counted = present + late + leave + absent;
      const mine = s.ojAccount ? ranks.filter(r => r.account === s.ojAccount) : [];
      const joined = mine.filter(r => r.score !== '' || r.solved > 0);
      const scores = joined.map(r => Number(r.score) || 0);
      const avgScore = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '-';
      const rate = counted ? Math.round((present + late) / counted * 100) : null;
      const hwTotal = byHomework.filter(h => h.capturedAt).length;
      return {
        student: s, bound: !!s.ojAccount, attendanceRate: rate, absent,
        hwJoined: joined.length, hwTotal, avgScore,
        followUp: (absent >= 2 || (rate != null && rate < 80)) && hwTotal > 0 && joined.length < hwTotal
      };
    });

    // 按题目（基于当前选中作业）
    const hwId = st.ui.ojHwId || (hws[0] && hws[0].hwId) || '';
    const curHw = hws.find(h => h.hwId === hwId) || hws[0] || null;
    const curRows = curHw ? ranks.filter(r => r.hwId === curHw.hwId) : [];
    const byProblem = (curHw?.problems || []).map(p => {
      const passed = curRows.filter(r => {
        const v = r.problems && r.problems[p.index];
        return v && v !== '0' && !/^-?0(\.0+)?$/.test(v);
      }).length;
      return { index: p.index, label: p.label, title: p.title || p.label, passed,
        total: curRows.length, rate: curRows.length ? Math.round(passed / curRows.length * 100) : null };
    });
    return { byHomework, byStudent, byProblem, currentHomework: curHw, boundCount: bound.length, studentCount: stus.length };
  }

  return { urlOf, isNative, bridge, openLogin, detect, fetchPage, listTeams, syncClass, fetchHomeworkDetail,
           applyMembers, applyHomeworks, applyRank, resolveDiff, summary, ensureParser };
})();
