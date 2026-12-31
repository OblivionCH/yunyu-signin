(() => {
  const S = DB.state;
  const V = { tab: 'home', sub: null, sid: null, filter: 'all', q: '', stuQ: '',
    from: '', to: '', exCat: 'all', exSid: '', ojMsg: '', ojBusy: false, homeMsg: '',
    statsTab: 'attendance', hwSel: '', probSel: '', probClosed: {}, statsMsg: '', statsMsgOk: true, statsBusy: false, statsPct: 0,
    autoSyncing: false,
    detailCompact: (() => { try { return localStorage.getItem('signin_detail_compact') === '1'; } catch (_) { return false; } })(),
    landscape: false, landscapeNative: false, reader: null, readerFont: 14,
    sharedFile: '', sharedMsg: '', sharedMsgOk: true, sharedBusy: false, shareBusy: false,
    correctSid: '', tabPrev: '' };
  const PRESET_TAGS = ['积极发言', '认真听讲', '完成练习', '走神', '纪律提醒', '未完成练习', '帮助同学', '表现突出'];
  const $ = sel => document.querySelector(sel);
  let draftPromise = null;
  let hwJumpTimer = 0;
  let VIEW_ACT = null;

  /* 子页跳转现场栈：进入子页时记下当时的页签 / 子页 / 筛选状态与滚动位置，
   * 返回时原样恢复，避免从设置页「打开」共享盘后返回却落到设置页顶部。 */
  const NAV_STACK = [];
  function navSnapshot() {
    return { tab: V.tab, sub: V.sub, sid: V.sid, sharedFile: V.sharedFile, correctSid: V.correctSid,
      filter: V.filter, q: V.q, stuQ: V.stuQ, statsTab: V.statsTab, hwSel: V.hwSel,
      y: window.scrollY || window.pageYOffset || 0 };
  }
  function pushNav() {
    NAV_STACK.push(navSnapshot());
    if (NAV_STACK.length > 24) NAV_STACK.shift();
  }
  function clearNav() { NAV_STACK.length = 0; }
  function restoreNav(snap) {
    if (!snap) return false;
    Object.assign(V, { tab: snap.tab, sub: snap.sub, sid: snap.sid, sharedFile: snap.sharedFile,
      correctSid: snap.correctSid || '',
      filter: snap.filter, q: snap.q, stuQ: snap.stuQ, statsTab: snap.statsTab, hwSel: snap.hwSel });
    render();
    const y = Math.max(0, Number(snap.y) || 0);
    window.scrollTo(0, y);
    requestAnimationFrame(() => { if (Math.abs((window.scrollY || 0) - y) > 2) window.scrollTo(0, y); });
    return true;
  }
  function backFromSub(targetSub) {
    const snap = NAV_STACK.length ? NAV_STACK.pop() : null;
    if (snap && snap.tab === V.tab && (!targetSub || snap.sub === targetSub)) return restoreNav(snap);
    if (snap) NAV_STACK.push(snap);
    V.sub = targetSub || null; V.sid = null; V.correctSid = ''; render(); window.scrollTo(0, 0);
    return true;
  }
  /* 点版本角标检查更新：发现新版本时把更新条幅滚到可视区，不用手动往上滑 */
  function revealUpdateBanner() {
    const b = document.getElementById('update-banner');
    const card = b && b.querySelector('.upd-banner');
    if (!card) return;
    const topbar = document.getElementById('topbar');
    const sticky = topbar ? topbar.getBoundingClientRect().height : 0;
    const r = card.getBoundingClientRect();
    if (r.top >= sticky - 1 && r.bottom <= window.innerHeight) return;
    window.scrollTo(0, Math.max(0, window.scrollY + r.top - sticky - 8));
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pad2 = n => String(n).padStart(2, '0');
  const dayStrOf = ts => { const d = new Date(ts); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  const shortTime = ts => {
    if (!ts) return '';
    const d = new Date(ts);
    const ds = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    return (ds === U.today() ? '' : pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ') + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  };

  function applyLandscapeClass() {
    document.body.classList.toggle('landscape-open', V.landscape);
    document.body.classList.toggle('landscape-native', V.landscape && V.landscapeNative);
    document.body.classList.toggle('landscape-rotate', V.landscape && !V.landscapeNative);
  }
  function setLandscape(on) {
    V.landscape = !!on;
    const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
    const hasNative = !!(np && typeof np.setOrientation === 'function');
    V.landscapeNative = V.landscape && hasNative;
    applyLandscapeClass();
    if (hasNative) {
      const fail = () => { if (V.landscape) { V.landscapeNative = false; applyLandscapeClass(); } };
      try { Promise.resolve(np.setOrientation({ landscape: V.landscape })).catch(fail); } catch (_) { fail(); }
    }
  }
  function renderLandscape() {
    const c = DB.activeClass();
    if (!c) return '';
    if (V.statsTab === 'attendance') {
      const att = attendanceRows(c);
      if (!att.sessions.length) return '';
      return `<div class="landscape-view">
        <div class="landscape-head">
          <div class="landscape-title">${U.esc(c.name || '班级')}</div>
          <div class="landscape-actions">
            <button type="button" class="mini-btn shot-card-btn" data-act="shot-attendance" title="按横屏状态截图保存并唤起微信发送">截图</button>
            <button type="button" class="mini-btn" data-act="landscape-exit" title="还原到竖屏">返回</button>
          </div>
        </div>
        <div class="landscape-body">${renderAttendanceTable(att.sessions, att.rows)}</div>
      </div>`;
    }
    if (!c.ojClassNo) return '';
    const report = OJ.homeworkReport(String(c.ojClassNo), c.id, V.hwSel);
    const hasSnap = report.homeworks.some(h => h.hasSnapshot);
    if (!hasSnap) return '';
    return `<div class="landscape-view">
      <div class="landscape-head">
        <div class="landscape-title">${U.esc(c.name || '班级')}</div>
        <div class="landscape-actions">
          <button type="button" class="mini-btn shot-card-btn" data-act="shot-matrix" title="按横屏状态截图保存并唤起微信发送">截图</button>
          <button type="button" class="mini-btn" data-act="landscape-exit" title="还原到竖屏">返回</button>
        </div>
      </div>
      <div class="landscape-body">${renderDetailTable(report)}</div>
    </div>`;
  }
  function render() {
    renderReader();
    const lr = $('#landscape-root');
    if (lr) {
      const c = DB.activeClass();
      const showLandscape = V.landscape && S.settings.teacherName && V.tab === 'stats' && c
        && (V.statsTab === 'attendance' || V.statsTab === 'detail');
      const html = showLandscape ? renderLandscape() : '';
      lr.innerHTML = html;
      if (!html && V.landscape) setLandscape(false);
    }
    if (!S.settings.teacherName) { renderSetup(); return; }
    document.body.classList.remove('setup-mode');
    $('#topbar').classList.remove('hidden');
    $('#nav').classList.remove('hidden');
    $('#teacher-line').textContent = [S.settings.teacherName, S.settings.subject].filter(Boolean).join(' · ');
    if (window.Updater && window.Updater.renderBadge) window.Updater.renderBadge();
    $('#btn-back').classList.toggle('hidden', !V.sub);
    /* 顶栏右侧按钮互斥：顶层显示齿轮（设置），子页面显示返回键 */
    const gear = $('#btn-settings');
    if (gear) {
      const gearOn = !V.sub && V.tab === 'settings';
      gear.classList.toggle('hidden', !!V.sub);
      gear.classList.toggle('active', gearOn);
      gear.setAttribute('aria-current', gearOn ? 'page' : 'false');
    }
    renderClassBar();
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === V.tab));
    const view = $('#view');
    if (V.sub === 'session') view.innerHTML = renderSession(V.sid);
    else if (V.sub === 'students') view.innerHTML = renderStudents();
    else if (V.sub === 'shared-list') view.innerHTML = renderSharedList();
    else if (V.sub === 'shared-view') view.innerHTML = renderSharedView();
    else if (V.sub === 'help') view.innerHTML = (window.HELP_PAGE && window.HELP_PAGE.render) ? window.HELP_PAGE.render() : '<div class="card empty">使用说明缺失</div>';
    else if (V.sub === 'course-add' || V.sub === 'course-stages') view.innerHTML = window.COURSE ? COURSE.renderSub() : '<div class="card empty">课程模块缺失</div>';
    else if (V.tab === 'home') view.innerHTML = renderHome();
    else if (V.tab === 'stats') view.innerHTML = renderStats();
    else if (V.tab === 'course') view.innerHTML = window.COURSE ? COURSE.renderHome() : '<div class="card empty">课程模块缺失</div>';
    else if (V.tab === 'settings') view.innerHTML = renderSettings();
    bindView();
    if (V.tab === 'settings' && window.Updater) window.Updater.render();
    if (V.tab === 'course' && window.COURSE && COURSE.afterRender) COURSE.afterRender();
  }
  function renderClassBar() {
    const bar = $('#class-bar');
    if (V.sub === 'shared-list' || V.sub === 'shared-view' || V.sub === 'help' || V.tab === 'course') { bar.innerHTML = ''; bar.classList.add('hidden'); return; }
    if (!S.classes.length) { bar.innerHTML = ''; bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    bar.innerHTML = S.classes.map(c => {
      const active = DB.activeClass() && DB.activeClass().id === c.id;
      const running = S.sessions.some(s => s.classId === c.id && s.status === 'in_progress' && s.date === U.today());
      return `<button class="chip ${active ? 'active' : ''}" data-act="pick-class" data-id="${c.id}">${U.esc(c.name)}${running ? '<span class="dot"></span>' : ''}</button>`;
    }).join('') + `<button class="chip" data-act="new-class">＋ 班级</button>`;
  }

  /* 学生卡片：一行 4 个的横向长方形（宽 > 高），显示姓名 / 账号或状态 */
  function studentCard(st, opts = {}) {
    const stt = opts.status || 'unmarked';
    const acct = st.ojAccount ? 'OJ:' + st.ojAccount : '';
    const isRoster = opts.badge === false;
    const action = opts.act || 'tap-student';
    const moreAct = opts.moreAct || 'status-menu';
    const moreLabel = opts.moreLabel || '更多状态';
    const more = opts.more === false ? '' : `<button class="stu-card-more" data-act="${moreAct}" data-id="${st.id}" title="${moreLabel}" aria-label="${moreLabel}">${moreAct === 'del-student' ? '×' : '⋯'}</button>`;
    let line2;
    if (isRoster) {
      line2 = opts.meta != null ? opts.meta : (acct || '未填信息');
    } else {
      const stLabel = stt !== 'unmarked' ? ((U.STATUS[stt] || {}).label || '') : '';
      if (stLabel) line2 = `<span class="stu-state s-${stt}">${stLabel}</span>`;
      else line2 = acct || '未关联';
    }
    const tip = [U.stuName(st), acct, isRoster ? '' : (stt !== 'unmarked' ? (U.STATUS[stt] || {}).label : '未标记'), opts.title].filter(Boolean).join(' · ');
    return `<div class="stu-card ${U.esc(stt)}${isRoster ? ' roster' : ''}" title="${U.esc(tip)}">
      <button class="stu-card-main" data-act="${action}" data-id="${st.id}">
        <span class="stu-name">${U.stuNameHtml(st)}</span>
        <span class="stu-meta">${line2}</span>
      </button>${more}
    </div>`;
  }

  /* ---------- 首次引导 ---------- */
  function renderSetup() {
    document.body.classList.add('setup-mode');
    $('#topbar').classList.add('hidden'); $('#nav').classList.add('hidden');
    $('#view').innerHTML = `<div class="setup-wrap">
      <div class="setup-box">
        <img class="setup-icon" src="img/app-icon.png" alt="云屿签到">
        <h1 class="setup-title">云屿签到</h1>
        <p class="setup-sub">课堂签到 · 学情记录 · OJ 名单联动</p>
        <input class="input setup-input" id="su-name" placeholder="输入老师姓名" autocomplete="off" enterkeyhint="done">
        <button class="btn block setup-btn" data-act="setup-save">开始使用</button>
        <p class="setup-tip">数据仅保存在本机，不上传服务器</p>
      </div>
    </div>`;
    bindView();
    const inp = $('#su-name');
    if (inp) inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); inp.closest('.setup-box').querySelector('[data-act="setup-save"]').click(); } };
  }

  /* ---------- 点名页（首页） ---------- */
  function classMetaText(c, stus) {
    const bind = c.ojClassNo ? S.ojClasses.find(b => b.id === String(c.ojClassNo)) : null;
    const line1 = `${stus.length} 人 · ${c.ojClassNo ? '班号 ' + c.ojClassNo : '未关联班号'}`;
    const line2 = bind && bind.lastSyncAt ? `名单同步 ${shortTime(bind.lastSyncAt)}` : '名单未同步';
    return `${line1} · ${line2}`;
  }
  function signTopHtml(c, stus) {
    return `<div class="sign-top">
      <button type="button" class="sign-top-main" data-act="open-class-detail" title="班级详情：班号、同步记录、重新拉取">
        <h3 class="sign-title">课堂签到</h3>
        <div class="sign-meta">${U.esc(classMetaText(c, stus))} <i class="chev"></i></div>
      </button>
      ${stus.length ? `<div class="sign-top-actions"><button type="button" class="mini-btn sec-act-btn" data-act="att-profiles" title="弹窗查看全部学生档案，可截图保存并分享到微信">汇总</button></div>` : ''}
    </div>`;
  }
  function homeBanner() {
    return V.homeMsg ? `<div class="banner${/(失败|需要|当前是浏览器)/.test(V.homeMsg) ? '' : ' info'} sign-banner">${U.esc(V.homeMsg)}</div>` : '';
  }

  function renderHome() {
    const c = DB.activeClass();
    if (!c) return `<div class="home-empty">
      <img class="home-empty-icon" src="img/app-icon.png" alt="">
      <h2>还没有班级</h2>
      <p>输入班号创建班级，或直接从当前 OJ 账号创建的班级里选一个</p>
      <div class="home-empty-actions">
        <button class="btn" data-act="new-class">＋ 创建班级</button>
        <button class="btn secondary" data-act="pick-oj-class">从我的 OJ 班级选择</button>
      </div>
      <p class="home-empty-tip">默认使用 OJ 账号 novice，可在「设置」页添加并切换 OJ 账号</p>
    </div>`;
    const stus = DB.classStudents(c.id);
    /* 一天只点名一次：只认今天已有的记录（进行中或已完成）；过去未完成的旧草稿不阻塞今天，作为只读历史留在最近课次 */
    const today = findSessionOn(c.id, U.today());
    V.sid = today ? today.id : null;
    if (today) return `${sessionPanel(today, { embedded: true })}${renderRecentSessions(c)}`;
    return `${renderDraftSession(c, stus)}${renderRecentSessions(c)}`;
  }

  function findSessionOn(classId, date) {
    const list = S.sessions.filter(s => s.classId === classId && s.date === date)
      .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    return list.find(s => s.status === 'in_progress') || list[0] || null;
  }

  /* 历史记录锁定规则：课次日期早于今天即只读（当天可改可删）。
   * 历史记录不提供删除，误操作需要走「更正模式」显式解锁并留痕；当天误删可从「最近删除」恢复。 */
  function sessionLocked(s) { return !!s && String(s.date || '') < U.today(); }
  function correctedCount(sid) {
    const s = DB.sessionOf(sid);
    /* 课次级更正（历史未完成课次在更正模式下补做「完成签到」）同样计入留痕处数 */
    return (s && s.correctedAt ? 1 : 0)
      + S.attendance.filter(a => a.sessionId === sid && a.correctedAt).length
      + S.performance.filter(p => p.sessionId === sid && p.correctedAt).length;
  }
  /* 最近删除：保留最近 7 天内、每班最近 5 条（独立 store，不进备份与共享快照） */
  const TRASH_TTL = 7 * 86400000;
  function trashList(cid) {
    return S.trash.filter(x => x.classId === cid && Date.now() - (x.at || 0) <= TRASH_TTL)
      .sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 5);
  }
  async function pruneTrash(cid) {
    const keep = new Set(trashList(cid).map(x => x.id));
    for (const x of S.trash.filter(t => t.classId === cid && !keep.has(t.id))) await DB.del('trash', x.id);
  }

  /* 最近课次：已完成课次（含今天）+ 过去未完成的旧草稿（只读）；今天正在点名的草稿不算记录。
   * 删除入口只在今天的记录行；过去记录只读，不显示删除。 */
  function renderRecentSessions(c) {
    const today = U.today();
    const recent = S.sessions.filter(s => s.classId === c.id && !(s.date === today && s.status === 'in_progress'))
      .sort((a, b) => (b.date + (b.startTime || '')).localeCompare(a.date + (a.startTime || ''))).slice(0, 12);
    const trash = trashList(c.id);
    if (!recent.length && !trash.length) return '';
    let html = '';
    if (recent.length) {
      html += `<details class="section-fold fold-count" ${recent.length <= 4 ? 'open' : ''}>
        <summary><span>最近课次</span><span class="sf-state">${recent.length} 条</span></summary>
        <div class="fold-body student-list">${recent.map(s => {
          const k = countOf(s.id);
          const isToday = s.date === today;
          const finished = s.status !== 'in_progress';
          return `<div class="stu-row recent-row">
            <button class="stu-row-main" data-act="open-session" data-id="${s.id}">
              <div class="grow"><div class="stu-name" style="font-size:14px">${U.esc(s.course)}</div>
              <div class="stu-meta">${U.esc(s.date)} ${U.esc(s.startTime || '')} · 到课 ${k.present + k.late} / ${s.rosterSnapshot.length}</div></div>
            </button>
            <div class="stu-row-side">
              <span class="side-st ${finished ? 'ok' : 'warn'}">${finished ? '已完成' : '未完成'}</span>
              ${isToday ? `<button type="button" class="side-act side-del" data-act="del-session" data-id="${s.id}" title="删除今天的签到记录（可在最近删除中恢复）" aria-label="删除今天的签到记录">删除</button>` : ''}
            </div>
          </div>`;
        }).join('')}</div>
      </details>`;
    }
    if (trash.length) {
      html += `<details class="section-fold fold-count trash-fold">
        <summary><span>最近删除</span><span class="sf-state">${trash.length} 条</span></summary>
        <div class="fold-body">
          <div class="fold-hint">删除后保留 7 天，可恢复</div>
          <div class="student-list">${trash.map(t => `<div class="stu-row recent-row">
            <div class="stu-row-main">
              <div class="grow"><div class="stu-name" style="font-size:14px">${U.esc(t.course || '')}</div>
              <div class="stu-meta">${U.esc(t.date || '')} · ${U.esc(shortTime(t.at))} 删除</div></div>
            </div>
            <div class="stu-row-side">
              <button type="button" class="side-act side-restore" data-act="trash-restore" data-id="${t.id}" title="恢复这条签到记录" aria-label="恢复这条签到记录">恢复</button>
            </div>
          </div>`).join('')}</div>
        </div>
      </details>`;
    }
    return html;
  }

  /* ---------- 点名页筛选：上方 4 个统计格即筛选入口（点击筛选，再点取消） ---------- */
  const FILTER_LABEL = { present: '已到', unmarked: '未标记', leave: '请假', absent: '旷课' };
  function statFilterHtml(k, filter) {
    const items = [
      ['present', 's-ok', k.present + k.late + k.early, '已到'],
      ['unmarked', 's-none', k.unmarked, '未标记'],
      ['leave', 's-leave', k.leave, '请假'],
      ['absent', 's-absent', k.absent, '旷课']
    ];
    return `<div class="stats-line stat-filter" role="group" aria-label="点击统计格筛选学生">
      ${items.map(([key, cls, n, label]) => `<button type="button" class="stat-pill ${cls}${filter === key ? ' active' : ''}" data-act="stat-filter" data-key="${key}" aria-pressed="${filter === key}" title="点击筛选「${label}」${filter === key ? '（再点显示全部）' : ''}"><b>${n}</b><span>${label}</span></button>`).join('')}
    </div>`;
  }
  function filterRowsByStat(rows, sid) {
    if (V.filter === 'all') return rows;
    const stt = st => (sid ? (DB.attOf(sid, st.id)?.status || 'unmarked') : 'unmarked');
    if (V.filter === 'present') return rows.filter(x => ['present', 'late', 'early'].includes(stt(x)));
    if (V.filter === 'unmarked') return rows.filter(x => stt(x) === 'unmarked');
    if (V.filter === 'leave') return rows.filter(x => stt(x) === 'leave');
    if (V.filter === 'absent') return rows.filter(x => stt(x) === 'absent');
    return rows;
  }
  function filterOnHtml(shown) {
    if (V.filter === 'all') return '';
    return `<div class="filter-on"><span>已筛选：<b>${FILTER_LABEL[V.filter] || ''}</b>${V.q ? ' + 搜索' : ''}（${shown} 人）</span><button type="button" class="link-btn sm" data-act="session-filter" data-key="all">显示全部</button></div>`;
  }
  function signSearchHtml(finished, sid) {
    /* 全员都已标记（无「未标记」）时按钮切换为「取消」：一键把已选「到课」恢复为未标记 */
    const s = sid ? DB.sessionOf(sid) : null;
    const allMarked = !!s && !finished && s.rosterSnapshot.length > 0 &&
      s.rosterSnapshot.every(id => (DB.attOf(sid, id)?.status || 'unmarked') !== 'unmarked');
    const allBtn = finished ? '' : allMarked
      ? '<button type="button" class="btn secondary sm all-btn" data-act="all-cancel" title="把所有已选「到课」恢复为未标记；请假/旷课等异常状态不变">取消</button>'
      : '<button type="button" class="btn secondary sm all-btn" data-act="all-present" title="把所有未标记的学生记为到课；已标记请假/旷课/迟到等异常状态的不变">全选</button>';
    return `<div class="sign-tools">
      <div class="sign-search"><input class="input" id="ss-q" placeholder="搜索姓名 / OJ 账号 / 电话" value="${U.esc(V.q)}"></div>
      ${allBtn}
    </div>`;
  }
  function signRows(rows, sid) {
    let out = rows;
    if (V.q) out = out.filter(st => (U.stuName(st) + (st.ojAccount || '') + (st.phone || '')).toLowerCase().includes(V.q.toLowerCase()));
    return filterRowsByStat(out, sid);
  }

  function renderDraftSession(c, stus) {
    if (!stus.length) {
      return `<div class="card sign-card">
        ${signTopHtml(c, stus)}${homeBanner()}
        <div class="sign-empty">
          <p class="sign-empty-title">还没有学生</p>
          <p class="muted small">创建班级后会自动从 OJ 拉取名单，也可以手动添加。</p>
          <div class="btn-grid">
            ${c.ojClassNo ? '<button class="btn" data-act="pull-class">拉取学生名单</button>' : ''}
            <button class="btn secondary" data-act="new-student">手动添加学生</button>
          </div>
        </div>
      </div>`;
    }
    const k = { present: 0, late: 0, early: 0, leave: 0, absent: 0, exempt: 0, unmarked: stus.length };
    const rows = signRows(stus, null);
    return `<div class="card sign-card">
      ${signTopHtml(c, stus)}${homeBanner()}
      <div class="session-bar">
        <div class="session-info">
          <div class="session-course">${U.esc(c.name)}课堂</div>
          <div class="session-sub">${U.esc(U.today())} · 点卡片选中「到课」或用「全选」</div>
        </div>
        <span class="status-pill idle">未开始</span>
      </div>
      ${statFilterHtml(k, V.filter)}
      <div class="progress"><i style="width:0%"></i></div>
      ${filterOnHtml(rows.length)}
      ${signSearchHtml(false)}
      <p class="sign-hint">点卡片记到课 / 再点取消；「⋯」改状态；完成后可记表现</p>
      <div class="stu-grid">
        ${rows.length ? rows.map(st => studentCard(st, { status: 'unmarked' })).join('') : '<div class="empty" style="grid-column:1/-1">没有符合条件的学生</div>'}
      </div>
      <div class="sign-foot">
        <button type="button" class="foot-btn finish-btn" data-act="finish-panel">完成签到</button>
      </div>
      <details class="course-fold">
        <summary>课次设置（日期固定今天，其余可不改）</summary>
        <div class="form-grid">
          <div class="full"><label class="label">课程名称</label><input class="input" id="ss-course" value="${U.esc(c.name)}课堂" placeholder="例如：信息学入门"></div>
          <div><label class="label">日期 <span class="label-note">固定今天</span></label><input class="input ro-lock" id="ss-date" type="date" value="${U.today()}" min="${U.today()}" max="${U.today()}" readonly tabindex="-1" aria-readonly="true" title="签到记录只能记在今天"></div>
          <div><label class="label">开始时间</label><input class="input" id="ss-start" type="time" value="${U.nowTime()}"></div>
          <div><label class="label">结束时间</label><input class="input" id="ss-end" type="time"></div>
          <div><label class="label">教室 / 备注</label><input class="input" id="ss-room" placeholder="可选"></div>
        </div>
      </details>
    </div>`;
  }

  /* 懒创建课次：首次签到/改状态时自动生成当天的课次（默认课程=班级名+课堂）。
   * 同一班级同一天只保留一条签到记录：该日期已有记录时直接复用，不再新建。 */
  async function ensureDraftSession() {
    const c = DB.activeClass();
    if (!c) return null;
    const stus = DB.classStudents(c.id);
    if (!stus.length) { U.toast('请先拉取或添加学生'); return null; }
    const running = S.sessions.filter(s => s.classId === c.id && s.status === 'in_progress' && s.date === U.today()).sort((a, b) => b.startedAt - a.startedAt)[0];
    if (running) { V.sid = running.id; return running.id; }
    /* 签到记录只能记在今天：忽略日期输入框的任何值，避免误建过去或未来课次（历史记录只读、一天一次） */
    const date = U.today();
    const existing = findSessionOn(c.id, date);
    if (existing) {
      V.sid = existing.id;
      if (existing.status !== 'in_progress') U.toast(`该日期已有签到记录（${existing.course}），一天只签到一次`);
      return existing.id;
    }
    if (draftPromise) return draftPromise;
    const course = ($('#ss-course') && $('#ss-course').value || '').trim() || c.name + '课堂';
    const startTime = ($('#ss-start') && $('#ss-start').value) || U.nowTime();
    const endTime = ($('#ss-end') && $('#ss-end').value) || '';
    const room = ($('#ss-room') && $('#ss-room').value || '').trim();
    draftPromise = (async () => {
      const s = { id: U.uid('ses'), classId: c.id, course, date, startTime, endTime, room,
        teacherName: S.settings.teacherName, status: 'in_progress',
        startedAt: Date.now(), finishedAt: 0, rosterSnapshot: stus.map(x => x.id), unmarkedPolicy: '' };
      await DB.put('sessions', s); await DB.log('开始点名', `${s.course} ${s.date}`);
      V.sid = s.id;
      return s.id;
    })();
    try { return await draftPromise; } finally { draftPromise = null; }
  }
  function countOf(sid) {
    const s = DB.sessionOf(sid); if (!s) return { present: 0, late: 0, leave: 0, absent: 0, unmarked: 0, early: 0, exempt: 0 };
    const k = { present: 0, late: 0, leave: 0, absent: 0, unmarked: 0, early: 0, exempt: 0 };
    s.rosterSnapshot.forEach(stuid => {
      const a = DB.attOf(sid, stuid); const stt = a ? a.status : 'unmarked';
      if (k[stt] != null) k[stt]++;
    });
    return k;
  }

  /* ---------- 删除签到记录 / 签到情况截图 ----------
   * 只允许删除今天的记录：删除前把「课次 + 签到 + 表现」整包放进 trash（最近删除，7 天内可恢复）；
   * 历史记录（日期早于今天）只读，不可删除，需要修改走「更正模式」。 */
  async function deleteSession(sid) {
    const s = DB.sessionOf(sid);
    if (!s) return null;
    if (sessionLocked(s)) { U.toast('历史记录只读，不可删除'); return null; }
    const att = S.attendance.filter(a => a.sessionId === sid);
    const perf = S.performance.filter(p => p.sessionId === sid);
    const entry = {
      id: U.uid('tr'), classId: s.classId, sessionId: sid, at: Date.now(), date: s.date, course: s.course,
      session: JSON.parse(JSON.stringify(s)),
      attendance: att.map(a => JSON.parse(JSON.stringify(a))),
      performance: perf.map(p => JSON.parse(JSON.stringify(p)))
    };
    for (const a of att) await DB.del('attendance', a.key);
    for (const p of perf) await DB.del('performance', p.key);
    await DB.del('sessions', sid);
    await DB.put('trash', entry);
    await pruneTrash(s.classId);
    await DB.log('删除签到记录', `${s.date} ${s.course}（同步删除签到 ${att.length} 条、课堂表现 ${perf.length} 条；已放入最近删除，7 天内可恢复）`);
    return s;
  }
  async function restoreTrash(tid) {
    const t = S.trash.find(x => x.id === tid);
    if (!t) return false;
    if (Date.now() - (t.at || 0) > TRASH_TTL) { await DB.del('trash', tid); U.toast('该记录已超过 7 天，无法恢复'); render(); return false; }
    if (!t.session || !t.session.id) return false;
    if (DB.sessionOf(t.session.id) || findSessionOn(t.classId, t.date)) { U.toast('该日期已有签到记录，无法恢复'); return false; }
    await DB.put('sessions', JSON.parse(JSON.stringify(t.session)));
    for (const a of (t.attendance || [])) await DB.put('attendance', JSON.parse(JSON.stringify(a)));
    for (const p of (t.performance || [])) await DB.put('performance', JSON.parse(JSON.stringify(p)));
    await DB.del('trash', tid);
    await DB.log('恢复签到记录', `${t.date} ${t.course}（恢复签到 ${(t.attendance || []).length} 条、课堂表现 ${(t.performance || []).length} 条）`);
    return true;
  }

  async function openSessionShot(sid) {
    const s = DB.sessionOf(sid);
    if (!s) { U.toast('课次不存在'); return; }
    let shot;
    try { shot = await EX.sessionShot(sid); }
    catch (e) { U.toast('截图失败：' + (e.message || e)); return; }
    const native = !!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative);
    U.modal(`<h3>签到情况截图</h3>
      <div class="shot-preview"><img class="shot-img" src="${shot.dataUrl}" alt="签到情况截图"></div>
      <p class="muted small shot-meta">${U.esc(s.date)} ${U.esc(s.course)} · ${shot.width}×${shot.height} PNG${native ? '' : ' · 点击下方按钮下载图片'}</p>
      <div class="modal-foot">
        <button class="btn secondary" data-close>关闭</button>
        ${native ? '<button class="btn secondary" data-act="shot-share">分享</button>' : ''}
        <button class="btn" data-act="shot-save">${native ? '保存到相册' : '下载图片'}</button>
      </div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      const np = native ? window.Capacitor.Plugins.SigninNative : null;
      const saveBtn = m.querySelector('[data-act="shot-save"]');
      saveBtn.onclick = async () => {
        if (!np) {
          downloadDataUrl(shot.dataUrl, shot.filename);
          U.toast('已下载 ' + shot.filename);
          return;
        }
        saveBtn.disabled = true;
        try {
          const r = await np.saveImage({ dataUrl: shot.dataUrl, name: shot.filename });
          U.toast(r && r.location ? '已保存：' + r.location : '已保存到相册');
        } catch (e) { U.toast('保存失败：' + (e.message || e)); }
        finally { saveBtn.disabled = false; }
      };
      const shareBtn = m.querySelector('[data-act="shot-share"]');
      if (shareBtn) shareBtn.onclick = async () => {
        try { await np.shareImage({ dataUrl: shot.dataUrl, name: shot.filename }); }
        catch (e) { U.toast('分享失败：' + (e.message || e)); }
      };
    });
  }

  function downloadDataUrl(dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* 截图保存并唤起微信发送：APK 内写入相册并调起微信；浏览器预览回退为下载 PNG */
  async function saveShotAndWechat(shot) {
    const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
    if (np && typeof np.saveImage === 'function' && typeof np.shareImage === 'function') {
      let saved = false;
      try { await np.saveImage({ dataUrl: shot.dataUrl, name: shot.filename }); saved = true; } catch (_) {}
      try {
        const r = await np.shareImage({ dataUrl: shot.dataUrl, name: shot.filename, target: 'wechat' });
        let msg = saved ? '截图已保存到相册' : '已生成截图';
        msg += (r && r.app === 'wechat') ? '，正在唤起微信发送' : '，未检测到微信，已打开系统分享';
        U.toast(msg);
      } catch (e) { U.toast('唤起微信失败：' + (e.message || e)); }
      return;
    }
    downloadDataUrl(shot.dataUrl, shot.filename);
    U.toast('已下载截图（APK 内会保存相册并唤起微信发送）');
  }

  /* 弹窗右上角「截图」按钮：生成截图并保存相册 / 唤起微信分享，期间禁用防止连点 */
  function bindShotButton(btn, makeShot) {
    if (!btn) return;
    btn.onclick = async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const shot = await makeShot();
        await saveShotAndWechat(shot);
      } catch (e) { U.toast('截图失败：' + (e.message || e)); }
      finally { btn.disabled = false; }
    };
  }

  /* ---------- 点名面板（进行中的课次直接嵌入首页，历史课次走 V.sub='session'） ---------- */
  function renderSession(sid) {
    const s = DB.sessionOf(sid);
    if (!s) V.sub = null;
    if (!s) return '<div class="card empty">课次不存在</div>';
    return sessionPanel(s);
  }
  /* 底栏按钮两态：未完成只有「完成签到」；完成后只剩「截图」。
   * 历史记录只读态多一个「更正」入口（长按解锁）；更正模式提供「退出更正」。 */
  function sessionFootHtml(s, finished, locked) {
    const sid = s.id;
    const shot = `<button type="button" class="foot-btn shot-btn" data-act="shot-session" data-id="${sid}" title="截图签到情况">截图</button>`;
    const correcting = locked && V.correctSid === sid;
    if (!locked) {
      if (!finished) return `<div class="sign-foot"><button type="button" class="foot-btn finish-btn" data-act="finish-panel">完成签到</button></div>`;
      return `<div class="sign-foot">${shot}</div>`;
    }
    if (correcting) {
      return `<div class="sign-foot">${shot}${finished ? '' : '<button type="button" class="foot-btn finish-btn" data-act="finish-panel">完成签到</button>'}<button type="button" class="foot-btn correct-exit-btn" data-act="correct-exit" data-id="${sid}">退出更正</button></div>`;
    }
    return `<div class="sign-foot">${shot}<button type="button" class="foot-btn correct-btn" data-act="correct-unlock" data-id="${sid}">更正</button></div>`;
  }
  function sessionPanel(s) {
    const sid = s.id;
    const c = S.classes.find(x => x.id === s.classId) || { id: s.classId, name: '' };
    const k = countOf(sid);
    const finished = s.status !== 'in_progress';
    const locked = sessionLocked(s);
    const correcting = locked && V.correctSid === sid;
    const corrN = correctedCount(sid);
    const marked = s.rosterSnapshot.length - k.unmarked;
    let baseRows = s.rosterSnapshot.map(id => S.students.find(st => st.id === id)).filter(Boolean);
    if (V.q) baseRows = baseRows.filter(st => (U.stuName(st) + (st.ojAccount || '') + (st.phone || '')).toLowerCase().includes(V.q.toLowerCase()));
    const rows = filterRowsByStat(baseRows, sid);
    const isRecord = V.sub === 'session';
    const hint = isRecord
      ? (locked
        ? (correcting ? '更正模式：点学生卡片可改签到 / 记表现，改动会写入操作日志' : '历史记录只读：点击学生卡片可查看档案与表现；如需修改请点「更正」')
        : (finished ? '今天的签到记录；点卡片看/记表现，「⋯」改签到状态' : '点卡片记到课 / 再点取消；「⋯」改状态；完成后可记表现'))
      : (finished
        ? '今日签到已完成（一天只记录一次）；点卡片看/记表现，「⋯」改签到状态'
        : '点卡片记到课 / 再点取消；「⋯」改状态；完成后可记表现');
    return `<div class="card sign-card ${finished ? 'is-finished' : ''}">
      ${isRecord ? '' : signTopHtml(c, DB.classStudents(c.id)) + homeBanner()}
      <div class="session-bar">
        <div class="session-info">
          <div class="session-course">${U.esc(s.course)}</div>
          <div class="session-sub">${U.esc(s.date)} ${U.esc(s.startTime || '')}${s.endTime ? '–' + U.esc(s.endTime) : ''}${s.teacherName ? ' · ' + U.esc(s.teacherName) : ''}</div>
        </div>
        <div class="sb-tags">
          ${locked ? (correcting ? '<span class="ro-tag warn">更正模式</span>' : '<span class="ro-tag">历史 · 只读</span>') : ''}
          ${corrN ? `<span class="ro-tag corrected" title="历史记录已更正：改动留痕可追溯">已更正 ${corrN} 处</span>` : ''}
          <span class="status-pill ${finished ? 'done' : 'live'}">${finished ? '已完成' : '进行中'}</span>
        </div>
      </div>
      ${correcting ? '<div class="banner correct-banner"><b>更正模式</b> · 修改会留痕并写入操作日志，记录标注「已更正」，退出后恢复只读</div>' : ''}
      ${statFilterHtml(k, V.filter)}
      <div class="progress"><i style="width:${s.rosterSnapshot.length ? Math.round(marked / s.rosterSnapshot.length * 100) : 0}%"></i></div>
      ${filterOnHtml(rows.length)}
      ${signSearchHtml(finished || locked, sid)}
      <p class="sign-hint">${hint}</p>
      <div class="stu-grid">
        ${rows.length ? rows.map(st => {
          const a = DB.attOf(sid, st.id); const stt = a?.status || 'unmarked';
          const note = a?.markType === 'makeup' ? `补签${a.lateMinutes ? ' · 迟到' + a.lateMinutes + '分钟' : ''}`
            : stt === 'leave' ? (a?.leaveType || '') + (a?.leaveReason ? ' · ' + a.leaveReason : '') : '';
          return studentCard(st, { status: stt, title: note, more: !locked || correcting });
        }).join('') : '<div class="empty" style="grid-column:1/-1">没有符合条件的学生</div>'}
      </div>
      ${sessionFootHtml(s, finished, locked)}
    </div>`;
  }

  function setStatus(sid, stuid, status, extra = {}) {
    const s = DB.sessionOf(sid);
    if (!s) return;
    const locked = sessionLocked(s);
    if (locked && V.correctSid !== sid) { U.toast('历史记录只读，请先解锁「更正」'); return; }
    if (s.status === 'finished' && status === 'unmarked') { U.toast('已完成课次请用具体状态改签'); return; }
    const key = sid + ':' + stuid;
    const prev = DB.attOf(sid, stuid);
    const rec = Object.assign({}, prev || { key, sessionId: sid, studentId: stuid }, {
      status, markType: extra.markType || 'normal', markedAt: Date.now(),
      lateMinutes: extra.lateMinutes ?? (status === 'late' ? U.minutesBetween(s.startTime) : ''),
      leaveType: extra.leaveType || '', leaveReason: extra.leaveReason || '',
      recorder: S.settings.teacherName, modifiedAt: Date.now()
    });
    if (locked) { rec.correctedAt = Date.now(); rec.correctedBy = S.settings.teacherName || ''; }
    if (status === 'unmarked' || status === 'exempt') { rec.status = status; }
    DB.put('attendance', rec);
    const st = S.students.find(x => x.id === stuid);
    DB.log(locked ? '更正签到' : '修改签到', `${locked ? '【历史更正】' : ''}${s.course} ${s.date}：${U.stuName(st)} ${U.STATUS[prev?.status || 'unmarked'].label} → ${U.STATUS[status].label}${status === 'late' ? '（补签）' : ''}`);
    render();
  }

  /* 签到可选项：只保留 到课 / 迟到（补签）/ 请假（进行中可清除为未标记）；历史数据中的早退/旷课/免考勤仍可正常显示与统计 */
  const SIGN_STATUS_OPTS = [['present', '到课'], ['late', '迟到（补签）'], ['leave', '请假']];

  /* 卡片右上角「⋯」：修改签到状态（弹窗底部只保留「编辑学生档案」「取消」两个按钮） */
  function openStatusMenu(sid, stuid) {
    const st = S.students.find(x => x.id === stuid);
    const s = DB.sessionOf(sid);
    if (!st || !s) return;
    if (sessionLocked(s) && V.correctSid !== sid) { U.toast('历史记录只读，请先解锁「更正」'); return; }
    const cur = DB.attOf(sid, stuid)?.status || 'unmarked';
    const opts = SIGN_STATUS_OPTS.slice();
    if (s.status === 'in_progress') opts.push(['unmarked', '清除为未标记']);
    const initial = (String(st.name || '').trim() || '学').slice(0, 1);
    U.modal(`<div class="modal-hd">
        <span class="modal-avatar">${U.esc(initial)}</span>
        <div class="grow">
          <h3>${U.stuNameHtml(st)}</h3>
          <div class="modal-sub">修改签到状态 · 当前 ${U.statusBadge(cur)}</div>
        </div>
      </div>
      <div class="opt-list status-grid">${opts.map(([k, l]) => `<button type="button" class="opt st-opt st-${k} ${cur === k ? 'active' : ''}" data-st="${k}"><i class="st-dot"></i><span>${l}</span></button>`).join('')}</div>
      <div class="modal-foot">
        <button type="button" class="btn secondary" data-act="edit-profile">编辑学生档案</button>
        <button type="button" class="btn ghost" data-close>取消</button>
      </div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-act="edit-profile"]').onclick = () => { U.closeModal(); studentForm(st); };
      m.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
        const k = b.dataset.st; U.closeModal();
        if (k === 'leave') askLeave(sid, stuid);
        else setStatus(sid, stuid, k, { markType: k === 'late' ? 'makeup' : 'manual' });
      });
    });
  }
  /* draft 可选：从表现弹窗进入时携带未保存的表现草稿，取消或确定后都回到表现弹窗并保留草稿 */
  function askLeave(sid, stuid, draft) {
    const st = S.students.find(x => x.id === stuid);
    const s = DB.sessionOf(sid);
    const initial = (String(st?.name || '').trim() || '假').slice(0, 1);
    U.modal(`<div class="modal-hd">
        <span class="modal-avatar leave">${U.esc(initial)}</span>
        <div class="grow"><h3>登记请假</h3><div class="modal-sub">${U.esc(U.stuName(st))}${s ? ' · ' + U.esc(s.date) : ''}</div></div>
      </div>
      <label class="label">请假类型</label><select class="input" id="lv-type"><option>病假</option><option>事假</option><option>公假</option></select>
      <label class="label">原因（可选）</label><input class="input" id="lv-reason" placeholder="例如：感冒发烧">
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>取消</button><button type="button" class="btn" data-ok>确定</button></div>`, m => {
      m.querySelector('[data-close]').onclick = () => { if (draft) openStudentPerf(sid, stuid, draft); else U.closeModal(); };
      m.querySelector('[data-ok]').onclick = () => {
        U.closeModal();
        setStatus(sid, stuid, 'leave', { leaveType: m.querySelector('#lv-type').value, leaveReason: m.querySelector('#lv-reason').value.trim(), markType: 'manual' });
        if (draft) openStudentPerf(sid, stuid, draft);
      };
    });
  }
  function openFinishPanel(sid) {
    const s = DB.sessionOf(sid); const k = countOf(sid);
    if (!s) return;
    if (sessionLocked(s) && V.correctSid !== sid) { U.toast('历史记录只读，请先解锁「更正」'); return; }
    if (s.status === 'finished') {
      U.modal(`<h3>课次已完成</h3>
        <p class="muted">到课 ${k.present + k.late}｜请假 ${k.leave}｜旷课 ${k.absent}｜未标记 ${k.unmarked}</p>
        <p class="muted small">如需修正个别学生，点学生卡片右上角「⋯」（或点卡片后在弹窗里点「⋯」）改签到状态；点学生卡片可查看/记录上课表现，所有修改都会留痕。</p>
        <div class="modal-foot"><button class="btn" data-close>知道了</button></div>`, m => { m.querySelector('[data-close]').onclick = U.closeModal; });
      return;
    }
    U.modal(`<h3>完成点名确认</h3>
      <div class="stats-line"><span class="stat-pill">到课 <b>${k.present + k.late}</b></span>
        <span class="stat-pill">请假 <b>${k.leave}</b></span><span class="stat-pill">旷课 <b>${k.absent}</b></span>
        <span class="stat-pill">未标记 <b>${k.unmarked}</b></span></div>
      ${k.unmarked ? `<p class="muted">还有 ${k.unmarked} 人未标记，完成后保持未标记状态（之后可补签）。</p>`
        : '<p class="muted">全部学生已标记，确认收尾？</p>'}
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>确认完成</button></div>
      <p class="abandon-row"><button type="button" class="link-btn sm" data-abandon>放弃本次点名</button></p>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-abandon]').onclick = () => {
        U.confirm('放弃本次点名', `将清空今天已标记的签到，本次课次会移入「最近删除」（7 天内可恢复）。确定放弃？`, async () => {
          const gone = await deleteSession(sid);
          if (!gone) return;
          if (V.sid === sid) V.sid = null;
          if (V.sub === 'session') { V.sub = null; V.filter = 'all'; V.q = ''; }
          U.toast('已放弃本次点名，可在最近删除中恢复');
          render();
        }, '放弃本次点名');
      };
      m.querySelector('[data-ok]').onclick = () => {
        /* 未标记不再弹选项：直接保持未标记，完成后再点卡片或「⋯」补签 */
        const corr = sessionLocked(s) && V.correctSid === sid;
        s.status = 'finished'; s.finishedAt = Date.now(); s.unmarkedPolicy = k.unmarked ? 'keep' : 'none';
        if (corr) { s.correctedAt = Date.now(); s.correctedBy = S.settings.teacherName || ''; }
        DB.put('sessions', s); DB.log(corr ? '更正完成点名' : '完成点名', `${s.course} ${s.date}，未标记处理：${s.unmarkedPolicy || '无'}${corr ? '【历史更正】' : ''}`);
        U.closeModal(); U.toast('点名已完成'); render();
      };
    });
  }
  /* 历史记录「更正模式」解锁：弹窗内按住按钮 1.5 秒（防误触），解锁后本次修改全部留痕，退出即恢复只读 */
  function openCorrectModal(sid) {
    const s = DB.sessionOf(sid);
    if (!s) return;
    U.modal(`<h3>更正历史记录</h3>
      <p class="muted">${U.esc(s.date)}「${U.esc(s.course)}」是历史记录，默认只读，避免误改档案。进入更正模式后，本次对签到状态与上课表现的修改都会写入操作日志，并在记录上标注「已更正」。</p>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn amber hold-btn" data-hold>按住 1.5 秒解锁</button></div>`, m => {
      const btn = m.querySelector('[data-hold]');
      let timer = 0;
      const stop = () => {
        if (timer) { clearTimeout(timer); timer = 0; }
        btn.classList.remove('holding');
        if (btn.textContent !== '已解锁') btn.textContent = '按住 1.5 秒解锁';
      };
      const start = e => {
        if (e && e.preventDefault) e.preventDefault();
        if (timer || !btn.isConnected) return;
        btn.classList.add('holding'); btn.textContent = '继续按住…';
        timer = setTimeout(() => {
          timer = 0;
          if (!btn.isConnected) return;
          btn.textContent = '已解锁';
          U.closeModal();
          V.correctSid = sid;
          U.toast('已进入更正模式，修改会留痕');
          render();
        }, 1500);
      };
      btn.addEventListener('pointerdown', start);
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointerleave', stop);
      btn.addEventListener('pointercancel', stop);
      btn.addEventListener('contextmenu', e => e.preventDefault());
      m.querySelector('[data-close]').onclick = () => { stop(); U.closeModal(); };
    });
  }
  /* ---------- 学生档案公共块（签到页表现弹窗 / 出勤记录档案弹窗 / 档案汇总共用） ----------
   * 值：性别、联系方式、完成作业、完成题目、全站通过题数。
   * 全站通过题数 = 该 OJ 账号在全站累计通过的题目数：主来源班级名单「全站 AC」（同步名单时写入），
   * 名单缺值时兜底读 OJ 个人主页（校验页面账号归属），不能由已拉取的作业快照推算 */
  const paValue = us => (us && us.passed != null ? String(us.passed) : '—');
  function stuPerfInfo(st, overall) {
    const phoneRaw = String(st.phone || '').trim();
    const phoneTxt = phoneRaw ? (S.settings.maskPhone ? U.maskPhone(phoneRaw) : phoneRaw) : '未填';
    let hwStat = null, hwNote = '';
    const cls = DB.activeClass();
    if (!st.ojAccount) hwNote = '未关联 OJ 账号，暂无作业统计';
    else if (!cls || !cls.ojClassNo) hwNote = '当前班级未关联班号，暂无作业统计';
    else {
      try {
        let o = overall;
        if (o === undefined) {
          const rep = OJ.homeworkReport(String(cls.ojClassNo), cls.id);
          o = rep.overall.find(x => x.student.id === st.id);
        }
        if (o && o.bound) {
          hwStat = {
            hw: o.totalHw ? `${o.doneHw}/${o.totalHw}` : '—',
            prob: o.totalProblems ? `${o.solved}/${o.totalProblems}` : '—'
          };
        } else hwNote = '名单未同步或未关联到 OJ 成员，暂无作业统计';
      } catch (_) { hwNote = '读取作业统计失败'; }
    }
    const hasAcc = !!st.ojAccount;
    return { phoneTxt, hwStat, hwNote, hasAcc, paSeed: hasAcc ? OJ.userStatsOf(st.ojAccount) : null };
  }
  function perfInfoHtml(st, info, opts) {
    const hasAcc = info.hasAcc;
    return `<div class="perf-info">
        <div class="perf-info-base">
          <span><i>性别</i><b>${U.esc(st.gender || '未填')}</b></span>
          <span><i>电话</i><b>${U.esc(info.phoneTxt)}</b></span>
          ${opts && opts.edit ? '<button type="button" class="pi-edit-btn" data-quick-edit title="快速编辑性别与电话" aria-label="快速编辑性别与电话">编辑</button>' : ''}
        </div>
        ${hasAcc ? `<div class="perf-info-stats">
            <div class="pi-stat"><b>${info.hwStat ? info.hwStat.hw : '—'}</b><span>完成作业</span></div>
            <div class="pi-stat"><b>${info.hwStat ? info.hwStat.prob : '—'}</b><span>完成题目</span></div>
            <div class="pi-stat pi-stat-link" data-pa-cell title="点击从 OJ 个人主页刷新全站通过题数"><b data-pa>${paValue(info.paSeed)}</b><span>全站通过题数</span></div>
          </div>
          ${info.hwStat ? '' : `<div class="pi-empty pi-empty-line">${U.esc(info.hwNote || '暂无作业统计')}</div>`}`
        : `<div class="pi-empty">${U.esc(info.hwNote || '暂无作业统计')}</div>`}
      </div>`;
  }
  /* 全站通过题数交互：有 OJ 账号时按需读取 OJ 个人主页（内嵌「已通过 N 题」）；
   * 名单有值（主来源）直接显示不联网；名单缺值时每人每天首次查看自动读一次（当日复用缓存，
   * 自动读取计入请求总闸日预算并串行排队），点统计格才强制重读（手动不受预算限制）。
   * 来源 / 更新时间放在统计格 title 提示里，不再单独占一行说明；失败时 toast 提示原因 */
  function bindPerfInfo(m, st, info) {
    const hasAcc = info.hasAcc;
    const paCell = m.querySelector('.pi-stat-link');
    const paHint = '点击从 OJ 个人主页刷新全站通过题数';
    let paLoading = false;
    const setPaUi = (us, msg) => {
      const b = m.querySelector('[data-pa]');
      if (!b || !paCell) return;
      b.textContent = paValue(us);
      if (msg) { paCell.title = msg; return; }
      if (us && us.passed != null) {
        const t = us.passedAt || us.fetchedAt || 0;
        const src = us.source === 'profile' ? '来自 OJ 个人主页' : '来自班级名单（全站 AC 列）';
        paCell.dataset.paSrc = us.source === 'profile' ? 'profile' : 'roster';
        paCell.title = `全站通过题数${src}${t ? ' · 更新于 ' + shortTime(t) : ''} · ${paHint}`;
      } else {
        paCell.dataset.paSrc = '';
        paCell.title = `全站通过题数暂无缓存 · ${paHint}`;
      }
    };
    const paErr = (reason, prefix) => {
      const b = m.querySelector('[data-pa]');
      if (!b || !paCell) return;
      b.textContent = paValue(OJ.userStatsOf(st.ojAccount));
      const msg = `${prefix || '全站数据读取失败'}：${reason}`;
      paCell.title = `${msg} · ${paHint}`;
      U.toast(`${msg} · ${paHint}`);
    };
    function loadPa(force) {
      if (!hasAcc || paLoading) return;
      if (!force) {
        const us = OJ.userStatsOf(st.ojAccount);
        /* 班级名单「全站 AC」是主来源：有值直接显示，不再为学生单独联网 */
        if (us && us.passed != null && us.source === 'roster') { setPaUi(us); return; }
        if (us && us.passed != null && us.fetchedAt && dayStrOf(us.fetchedAt) === dayStrOf(Date.now())) { setPaUi(us); return; }
      }
      paLoading = true;
      const b = m.querySelector('[data-pa]');
      if (paCell) paCell.title = force ? '正在从 OJ 个人主页读取全站通过题数…' : '正在从 OJ 个人主页读取全站通过题数（名单缺全站 AC 时每天首次读取）…';
      if (b) b.textContent = '…';
      OJ.fetchUserStats(st.ojAccount, { userId: st.ojUserId || '', auto: !force }).then(r => {
        paLoading = false;
        if (!m.isConnected) return;
        if (r && r.ok) setPaUi(r);
        else if (r && r.isLimit) paErr(U.esc((r && r.reason) || '自动读取已暂停'), '全站通过题数自动读取暂停');
        else paErr(U.esc((r && r.reason) || '未知原因'));
      }).catch(e => {
        paLoading = false;
        if (!m.isConnected) return;
        const reason = e && e.code === 'NEED_LOGIN' ? '需先完成 OJ 登录验证，登录后再点刷新' : ((e && e.message) || '读取失败');
        paErr(U.esc(reason));
      });
    }
    if (paCell) paCell.onclick = () => loadPa(true);
    if (hasAcc) loadPa(false);
  }

  /* 读取表现弹窗当前未保存的草稿：切到快速编辑 / 请假弹窗再回来时携带，避免草稿丢失 */
  function perfDraftOf(m) {
    const sc = m.querySelector('[data-score]'), cm = m.querySelector('[data-comment]');
    return {
      tags: [...m.querySelectorAll('[data-tag].active')].map(b => b.dataset.tag),
      score: sc ? sc.value : '',
      comment: cm ? cm.value : ''
    };
  }
  /* 点学生卡片：查看/记录该学生的上课表现；右上角「⋯」可修改本次点到状态。
   * 历史记录（早于今天）默认只读：仅展示档案与已记录的表现；解锁「更正」后才可编辑并留痕。
   * draft 可选：从快速编辑 / 请假弹窗返回时带回来的未保存表现草稿（优先于数据库记录）。 */
  function openStudentPerf(sid, stuid, draft) {
    const st = S.students.find(x => x.id === stuid);
    const s = DB.sessionOf(sid);
    if (!st || !s) return;
    const locked = sessionLocked(s);
    if (locked && V.correctSid !== sid) { openStudentPerfReadonly(s, st, sid, stuid); return; }
    let curStatus = DB.attOf(sid, stuid)?.status || 'unmarked';
    const p = draft
      ? { tags: Array.isArray(draft.tags) ? draft.tags : [], score: draft.score ?? '', comment: draft.comment || '' }
      : (DB.perfOf(sid, stuid) || { tags: [], score: '', comment: '' });
    const acct = st.ojAccount ? 'OJ:' + st.ojAccount : '';
    const statusOpts = SIGN_STATUS_OPTS.slice();
    if (s.status === 'in_progress') statusOpts.push(['unmarked', '清除为未标记']);
    const initial = (String(st.name || '').trim() || '学').slice(0, 1);
    /* 学生基本信息 + 作业完成比（来自统计页同一份 homeworkReport，口径一致） */
    const info = stuPerfInfo(st);
    U.modal(`<div class="perf-head">
        <span class="perf-avatar">${U.esc(initial)}</span>
        <div class="perf-title">
          <h3>${U.stuNameHtml(st)} <span class="perf-sbadge">${U.statusBadge(curStatus)}</span></h3>
          <div class="perf-meta">${U.esc(s.date)} · ${U.esc(s.course)}${acct ? ' · ' + U.esc(acct) : ''}</div>
        </div>
        <button type="button" class="perf-more" data-perf-status-btn title="修改签到标记" aria-label="修改签到标记">⋯</button>
      </div>
      ${perfInfoHtml(st, info, { edit: true })}
      <div class="perf-status-box hidden" data-status-box>
        <div class="psb-head"><span class="label">修改签到标记</span><span class="muted small">点选立即生效</span></div>
        <div class="opt-list perf-opt-grid">${statusOpts.map(([k, l]) => `<button type="button" class="opt st-opt st-${k} ${curStatus === k ? 'active' : ''}" data-perf-st="${k}"><i class="st-dot"></i><span>${l}</span></button>`).join('')}</div>
      </div>
      <div class="perf-card">
        <div class="perf-sec-hd"><span class="perf-sec-title">上课表现</span><span class="muted small">标签、分数、评语都可留空</span></div>
        <div class="row wrap perf-tags">${PRESET_TAGS.map(t => `<button type="button" class="chip ${(p.tags || []).includes(t) ? 'active' : ''}" data-tag="${U.esc(t)}">${t}</button>`).join('')}</div>
        <div class="perf-inputs">
          <div><label class="label">表现分</label><input class="input" data-score inputmode="decimal" placeholder="95" value="${U.esc(p.score ?? '')}"></div>
          <div><label class="label">评语</label><input class="input" data-comment placeholder="可选，例如 积极发言" value="${U.esc(p.comment || '')}"></div>
        </div>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>关闭</button><button type="button" class="btn" data-ok>保存表现</button></div>`,     m => {
      const box = m.querySelector('[data-status-box]');
      bindPerfInfo(m, st, info);
      const qeBtn = m.querySelector('[data-quick-edit]');
      if (qeBtn) qeBtn.onclick = () => {
        const d = perfDraftOf(m);
        openQuickProfile(st, {
          onSaved: () => { render(); openStudentPerf(sid, stuid, d); },
          onCancel: () => openStudentPerf(sid, stuid, d)
        });
      };
      m.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => b.classList.toggle('active'));
      m.querySelector('[data-perf-status-btn]').onclick = () => box.classList.toggle('hidden');
      m.querySelectorAll('[data-perf-st]').forEach(b => b.onclick = () => {
        const k = b.dataset.perfSt;
        if (k === curStatus) { box.classList.add('hidden'); return; }
        if (k === 'leave') { askLeave(sid, stuid, perfDraftOf(m)); return; }
        setStatus(sid, stuid, k, { markType: k === 'late' ? 'makeup' : 'manual' });
        curStatus = k;
        m.querySelector('.perf-sbadge').innerHTML = U.statusBadge(k);
        m.querySelectorAll('[data-perf-st]').forEach(x => x.classList.toggle('active', x.dataset.perfSt === k));
        box.classList.add('hidden');
      });
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = async () => {
        const active = [...m.querySelectorAll('[data-tag].active')].map(b => b.dataset.tag);
        const score = m.querySelector('[data-score]').value.trim();
        const comment = m.querySelector('[data-comment]').value.trim();
        const key = sid + ':' + stuid;
        const corr = locked && V.correctSid === sid;
        if (score || comment || active.length) {
          const pm = { key, sessionId: sid, studentId: stuid, tags: active, score, comment, updatedAt: Date.now() };
          if (corr) { pm.correctedAt = Date.now(); pm.correctedBy = S.settings.teacherName || ''; }
          await DB.put('performance', pm);
        } else if (DB.perfOf(sid, stuid)) {
          await DB.del('performance', key);
        }
        if (corr) await DB.log('更正课堂表现', `${s.course} ${s.date}：${U.stuName(st)}【历史更正】`);
        U.closeModal(); U.toast(corr ? '更正已保存并留痕' : '课堂表现已保存'); render();
      };
    });
  }
  function openStudentPerfReadonly(s, st, sid, stuid) {
    const curStatus = DB.attOf(sid, stuid)?.status || 'unmarked';
    const p = DB.perfOf(sid, stuid) || { tags: [], score: '', comment: '' };
    const acct = st.ojAccount ? 'OJ:' + st.ojAccount : '';
    const initial = (String(st.name || '').trim() || '学').slice(0, 1);
    const info = stuPerfInfo(st);
    const tags = p.tags || [];
    U.modal(`<div class="perf-head">
        <span class="perf-avatar">${U.esc(initial)}</span>
        <div class="perf-title">
          <h3>${U.stuNameHtml(st)} <span class="perf-sbadge">${U.statusBadge(curStatus)}</span></h3>
          <div class="perf-meta">${U.esc(s.date)} · ${U.esc(s.course)}${acct ? ' · ' + U.esc(acct) : ''} · 历史只读</div>
        </div>
      </div>
      ${perfInfoHtml(st, info)}
      <div class="perf-card">
        <div class="perf-sec-hd"><span class="perf-sec-title">上课表现</span><span class="muted small">${p.correctedAt ? '已更正 · ' + U.esc(shortTime(p.correctedAt)) : '只读'}</span></div>
        <div class="row wrap perf-tags">${tags.length ? tags.map(t => `<span class="chip active">${U.esc(t)}</span>`).join('') : '<span class="muted small">未记录标签</span>'}</div>
        <div class="perf-inputs">
          <div><label class="label">表现分</label><input class="input" data-score disabled value="${U.esc(p.score ?? '')}" placeholder="—"></div>
          <div><label class="label">评语</label><input class="input" data-comment disabled value="${U.esc(p.comment || '')}" placeholder="—"></div>
        </div>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>关闭</button></div>`, m => {
      bindPerfInfo(m, st, info);
      m.querySelector('[data-close]').onclick = U.closeModal;
    });
  }

  /* 出勤记录表格点学生姓名：只显示该生档案信息（与签到页点姓名相同的值，不含上课表现等课堂信息） */
  function openStudentProfile(stuid) {
    const st = S.students.find(x => x.id === stuid);
    if (!st) return;
    const c = S.classes.find(x => x.id === st.classId) || DB.activeClass();
    const info = stuPerfInfo(st);
    const initial = (String(st.name || '').trim() || '学').slice(0, 1);
    const acct = st.ojAccount ? 'OJ:' + st.ojAccount : '';
    const sub = [c && c.name, acct].filter(Boolean).join(' · ');
    U.modal(`<div class="perf-head">
        <span class="perf-avatar">${U.esc(initial)}</span>
        <div class="perf-title">
          <h3>${U.stuNameHtml(st)}</h3>
          <div class="perf-meta">${U.esc(sub || '学生档案')}</div>
        </div>
        <button type="button" class="prof-edit-btn" data-prof-edit title="编辑学生档案">编辑</button>
      </div>
      ${perfInfoHtml(st, info)}
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>关闭</button></div>`, m => {
      bindPerfInfo(m, st, info);
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-prof-edit]').onclick = () => { U.closeModal(); studentForm(st); };
    });
  }

  /* 出勤统计「汇总」：全体学生档案弹窗（与点姓名显示相同档案项）。
   * 右上角：「更新」与网站交互一次（读取 OJ 班级名单，刷新全班学生的全站通过题数与名单）、
   * 「截图」保存相册并分享到微信 */
  function openProfilesSummary() {
    const c = DB.activeClass();
    if (!c) return;
    const buildCards = () => {
      const list = DB.classStudents(c.id);
      let report = null;
      if (c.ojClassNo) { try { report = OJ.homeworkReport(String(c.ojClassNo), c.id); } catch (_) { report = null; } }
      const cards = list.map(st => {
        const o = report ? report.overall.find(x => x.student.id === st.id) : null;
        const info = stuPerfInfo(st, report ? (o || null) : undefined);
        const initial = (String(st.name || '').trim() || '学').slice(0, 1);
        const paTitle = st.ojAccount
          ? ((info.paSeed && info.paSeed.passed != null
              ? `全站通过题数${info.paSeed.source === 'profile' ? '来自 OJ 个人主页' : '来自班级名单（全站 AC 列）'}`
              : '全站通过题数暂无缓存')
            + (info.paSeed && info.paSeed.passed != null && (info.paSeed.passedAt || info.paSeed.fetchedAt)
              ? ' · 更新于 ' + shortTime(info.paSeed.passedAt || info.paSeed.fetchedAt) : '')
            + ' · 点击从 OJ 个人主页刷新')
          : '未关联 OJ 账号';
        return `<div class="pf-card" data-id="${U.esc(st.id)}">
        <div class="pf-card-hd">
          <span class="pf-av">${U.esc(initial)}</span>
          <div class="pf-card-t">
            <div class="pf-name-row">
              <b class="pf-name">${U.stuNameHtml(st)}</b>
              <span class="pf-gender">${U.esc(st.gender || '未填')}</span>
            </div>
            <div class="pf-card-base">
              <span><i>电话</i><b>${U.esc(info.phoneTxt)}</b></span>
            </div>
          </div>
        </div>
        <div class="pf-card-stats">
          <div class="pf-stat"><b>${info.hwStat ? info.hwStat.hw : '—'}</b><span>完成作业</span></div>
          <div class="pf-stat"><b>${info.hwStat ? info.hwStat.prob : '—'}</b><span>完成题目</span></div>
          ${st.ojAccount
            ? `<button type="button" class="pf-stat pf-stat-link" data-pa-cell data-id="${U.esc(st.id)}" title="${U.esc(paTitle)}"><b data-pa>${paValue(info.paSeed)}</b><span>全站通过题数</span></button>`
            : '<div class="pf-stat" title="未关联 OJ 账号"><b>—</b><span>全站通过题数</span></div>'}
        </div>
      </div>`;
      }).join('');
      return { stus: list, html: cards || '<div class="empty">暂无学生</div>' };
    };
    const first = buildCards();
    const stus = first.stus;
    const canUpd = !!c.ojClassNo && stus.length > 0;
    U.modal(`<div class="modal-hd shw-hd">
        <div class="grow">
          <h3>学生档案汇总</h3>
          <div class="modal-sub">${U.esc(c.name || '班级')} · <span data-prof-count>${stus.length}</span> 人 · 与签到页点姓名显示相同档案项（不含上课表现）</div>
        </div>
        ${stus.length ? `<div class="shw-acts">${canUpd ? '<button type="button" class="modal-shot-btn" data-upd-profiles title="从 OJ 班级名单重新读取全班学生的汇总信息（1 次联网）">更新</button>' : ''}<button type="button" class="modal-shot-btn" data-shot-profiles title="截图保存并唤起微信分享">截图</button></div>` : ''}
      </div>
      <div class="pf-sum-list">${first.html}</div>
      <div class="modal-foot"><button type="button" class="btn" data-close>关闭</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      bindShotButton(m.querySelector('[data-shot-profiles]'), () => EX.profilesShot(c.id));
      bindSummaryUpdate(m, c, buildCards);
      bindSummaryPa(m);
    });
  }

  /* 汇总卡片「全站通过题数」：与单人档案一致，点该格手动从 OJ 个人主页刷新该名学生的值（就地更新该格） */
  function bindSummaryPa(m) {
    const box = m.querySelector('.pf-sum-list');
    if (!box) return;
    box.addEventListener('click', async e => {
      const cell = e.target.closest('.pf-stat-link[data-pa-cell]');
      if (!cell || cell.dataset.busy === '1') return;
      const st = S.students.find(x => x.id === cell.dataset.id);
      if (!st || !st.ojAccount) return;
      cell.dataset.busy = '1';
      const b = cell.querySelector('[data-pa]');
      const prev = b ? b.textContent : '';
      const prevTitle = cell.title;
      if (b) b.textContent = '…';
      cell.title = '正在从 OJ 个人主页读取全站通过题数…';
      const reset = () => { if (b) b.textContent = prev; cell.title = prevTitle || '点击从 OJ 个人主页刷新全站通过题数'; };
      try {
        const r = await OJ.fetchUserStats(st.ojAccount, { userId: st.ojUserId || '', auto: false });
        if (!m.isConnected) return;
        if (r && r.ok) {
          const val = paValue(r);
          if (b) b.textContent = val;
          const t = r.passedAt || r.fetchedAt || Date.now();
          cell.dataset.paSrc = r.source === 'profile' ? 'profile' : 'roster';
          cell.title = `全站通过题数${r.source === 'profile' ? '来自 OJ 个人主页' : '来自班级名单（全站 AC 列）'} · 更新于 ${shortTime(t)} · 点击从 OJ 个人主页刷新`;
          U.toast(`已更新 ${U.stuName(st)} 的全站通过题数：${val}`);
        } else {
          reset();
          U.toast('更新失败：' + ((r && r.reason) || '读取 OJ 个人主页失败'));
        }
      } catch (err) {
        if (!m.isConnected) return;
        reset();
        if (err && err.code === 'NEED_LOGIN') {
          U.toast('需先在 OJ 登录页完成验证，之后回到这里再点一次');
          try { await OJ.openLogin(); } catch (_) {}
        } else U.toast('更新失败：' + ((err && err.message) || err));
      } finally {
        delete cell.dataset.busy;
      }
    });
  }

  /* 汇总弹窗「更新」：只与网站交互一次——读取 OJ 班级名单（1 次请求），applyMembers 把名单里
   * 每名学生的「全站 AC」写入全站通过题数并同步姓名 / 新增成员；完成后就地重绘卡片，不关闭弹窗 */
  function bindSummaryUpdate(m, c, buildCards) {
    const btn = m.querySelector('[data-upd-profiles]');
    if (!btn) return;
    btn.onclick = async () => {
      if (btn.disabled) return;
      if (!OJ.isNative()) { U.toast('当前是浏览器预览，实际更新需在 APK 内登录 OJ 后使用'); return; }
      const no = String(c.ojClassNo || '').trim();
      if (!no || !/^\d+$/.test(no)) { U.toast('当前班级未关联班号，无法更新'); return; }
      const label = btn.textContent;
      btn.disabled = true; btn.textContent = '更新中…';
      let ok = false;
      try {
        const r = await OJ.syncClass(no, { localClassId: c.id, membersOnly: true });
        if (!m.isConnected) return;
        if (!r || !r.ok) { U.toast('更新失败：' + ((r && r.reason) || '读取 OJ 班级名单失败')); return; }
        const now = buildCards();
        const box = m.querySelector('.pf-sum-list');
        if (box) box.innerHTML = now.html;
        const cnt = m.querySelector('[data-prof-count]');
        if (cnt) cnt.textContent = String(now.stus.length);
        const ms = r.memberStat || {};
        U.toast(`已更新 ${now.stus.length} 名学生的汇总信息（全站通过题数按 OJ 班级名单刷新）`
          + (ms.added ? `，新增 ${ms.added} 人` : '')
          + (ms.siteNameUpdated ? `，按网站更新姓名 ${ms.siteNameUpdated} 人` : ''));
        ok = true;
      } catch (e) {
        if (!m.isConnected) return;
        if (e && e.code === 'NEED_LOGIN') {
          U.toast('需先在 OJ 登录页完成验证，之后回到这里再点「更新」');
          try { await OJ.openLogin(); } catch (_) {}
        } else U.toast('更新失败：' + ((e && e.message) || e));
      } finally {
        if (m.isConnected) { btn.disabled = false; btn.textContent = label; }
      }
      if (ok) { try { render(); } catch (_) {} }
    };
  }

  /* 全选：把所有未标记的学生记为到课（已标记请假/旷课/迟到等异常状态的不变） */
  async function markAllPresent(sid) {
    const s = DB.sessionOf(sid);
    if (!s || s.status !== 'in_progress') return 0;
    if (sessionLocked(s) && V.correctSid !== sid) return 0;
    let n = 0;
    for (const stuid of s.rosterSnapshot) {
      const prev = DB.attOf(sid, stuid);
      if (prev && prev.status !== 'unmarked') continue;
      const key = sid + ':' + stuid;
      await DB.put('attendance', { key, sessionId: sid, studentId: stuid, status: 'present', markType: 'normal',
        markedAt: Date.now(), lateMinutes: '', leaveType: '', leaveReason: '', recorder: S.settings.teacherName, modifiedAt: Date.now() });
      n++;
    }
    if (n) await DB.log('全选到课', `${s.course} ${s.date}：未标记的 ${n} 人记为到课`);
    return n;
  }

  /* 取消全选：把所有「到课」恢复为未标记（请假/旷课/迟到等异常状态不变） */
  async function unmarkAllPresent(sid) {
    const s = DB.sessionOf(sid);
    if (!s || s.status !== 'in_progress') return 0;
    if (sessionLocked(s) && V.correctSid !== sid) return 0;
    let n = 0;
    for (const stuid of s.rosterSnapshot) {
      const prev = DB.attOf(sid, stuid);
      if (!prev || prev.status !== 'present') continue;
      const key = sid + ':' + stuid;
      await DB.put('attendance', { key, sessionId: sid, studentId: stuid, status: 'unmarked', markType: 'undo',
        markedAt: Date.now(), lateMinutes: '', leaveType: '', leaveReason: '', recorder: S.settings.teacherName, modifiedAt: Date.now() });
      n++;
    }
    if (n) await DB.log('取消全选', `${s.course} ${s.date}：${n} 人到课恢复为未标记`);
    return n;
  }

  /* ---------- 学生档案（通过「设置 → 打开学生档案」进入，也可从点名页卡片直接编辑） ---------- */
  /* 删除学生采用软删除：保留学生记录并标记 removed，历史课次的名单快照仍能正常显示该生与统计；
   * 班级名单 / 统计 / 导出等通过 DB.classStudents 过滤掉已删除学生；OJ 名单再次出现同一账号时自动恢复。
   * 进行中的课次同步剔除该学生及其本次签到/表现；已完成课次保留历史记录。 */
  async function removeStudent(st) {
    const cur = S.students.find(x => x.id === st.id) || st;
    const name = U.stuName(cur);
    for (const ses of S.sessions.filter(x => x.classId === cur.classId && x.status === 'in_progress' && x.date === U.today() && x.rosterSnapshot.includes(cur.id))) {
      ses.rosterSnapshot = ses.rosterSnapshot.filter(x => x !== cur.id);
      await DB.put('sessions', ses);
      const a = DB.attOf(ses.id, cur.id); if (a) await DB.del('attendance', a.key);
      const p = DB.perfOf(ses.id, cur.id); if (p) await DB.del('performance', p.key);
    }
    await DB.put('students', Object.assign({}, cur, { removed: 1, removedAt: Date.now() }));
    await DB.log('删除学生', name);
  }
  function confirmDeleteStudent(st, fromForm) {
    if (!st) return;
    const name = U.stuName(st);
    U.modal(`<div class="modal-hd">
        <span class="modal-avatar danger">删</span>
        <div class="grow"><h3>删除该学生</h3><div class="modal-sub">从本班名单移除，历史记录保留</div></div>
      </div>
      <p class="confirm-text">确定删除「<b>${U.esc(name)}</b>」？该学生将从本班名单中移除，进行中的点名会同步剔除；已完成的签到记录仍保留显示。以后从 OJ 名单重新拉取到该账号时会自动恢复。</p>
      <div class="modal-foot">
        <button type="button" class="btn secondary" data-no>${fromForm ? '返回' : '取消'}</button>
        <button type="button" class="btn danger" data-yes>确认删除</button>
      </div>`, m => {
      m.querySelector('[data-no]').onclick = () => { if (fromForm) studentForm(st); else U.closeModal(); };
      m.querySelector('[data-yes]').onclick = async () => {
        await removeStudent(st);
        U.closeModal(); U.toast('已删除 ' + name); render();
      };
    });
  }
  /* 自定义下拉（学生档案表单 / 快速编辑共用）：原生 select 在 APK 里样式不统一，统一用按钮 + 选项列表 */
  const GENDER_OPTS = [['', '未填'], ['男', '男'], ['女', '女']];
  function sfDdHtml(id, field, val, opts) {
    const cur = opts.find(o => o[0] === val) || opts[0];
    return `<div class="sf-dd" data-field="${field}">
        <input type="hidden" id="${id}" value="${U.esc(val)}">
        <button type="button" class="sf-dd-btn" aria-haspopup="listbox"><span class="sf-dd-val">${U.esc(cur[1])}</span><i class="sf-dd-arrow"></i></button>
        <div class="sf-dd-menu" role="listbox">${opts.map(o => `<button type="button" class="sf-dd-opt${o[0] === val ? ' active' : ''}" data-val="${U.esc(o[0])}">${U.esc(o[1])}</button>`).join('')}</div>
      </div>`;
  }
  function bindSfDds(m) {
    const dds = [...m.querySelectorAll('.sf-dd')];
    const closeDds = () => dds.forEach(x => x.classList.remove('open'));
    dds.forEach(d => {
      const btn = d.querySelector('.sf-dd-btn');
      const input = d.querySelector('input');
      btn.onclick = e => {
        e.stopPropagation();
        const wasOpen = d.classList.contains('open');
        closeDds();
        if (!wasOpen) d.classList.add('open');
      };
      d.querySelectorAll('.sf-dd-opt').forEach(o => {
        o.onclick = e => {
          e.stopPropagation();
          input.value = o.dataset.val;
          d.querySelector('.sf-dd-val').textContent = o.textContent;
          d.querySelectorAll('.sf-dd-opt').forEach(x => x.classList.toggle('active', x === o));
          d.classList.remove('open');
        };
      });
    });
    m.addEventListener('click', closeDds);
    return closeDds;
  }

  /* 快速编辑（性别 / 电话）：从上课表现弹窗档案信息行的「编辑」进入；
   * opts.onSaved 保存后回调（由调用方决定是否重绘并回到原弹窗），opts.onCancel 取消时回调，缺省关闭弹窗 */
  function openQuickProfile(stu, opts) {
    const o = typeof opts === 'function' ? { onSaved: opts } : (opts || {});
    const st = S.students.find(x => x.id === stu.id) || stu;
    const acct = st.ojAccount ? 'OJ:' + st.ojAccount : '';
    U.modal(`<div class="modal-hd">
        <div class="grow"><h3>编辑学生信息</h3><div class="modal-sub">${U.esc(U.stuName(st))}${acct ? ' · ' + U.esc(acct) : ''}</div></div>
      </div>
      <div class="sf-card">
        <div class="sf-field"><label class="label">性别</label>${sfDdHtml('qf-gender', 'gender', st.gender || '', GENDER_OPTS)}</div>
        <div class="sf-field"><label class="label">电话</label><input class="input" id="qf-phone" type="tel" inputmode="tel" value="${U.esc(st.phone || '')}" placeholder="手机号"></div>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>取消</button><button type="button" class="btn" data-ok>保存</button></div>`, m => {
      m.querySelector('[data-close]').onclick = () => { if (o.onCancel) o.onCancel(); else U.closeModal(); };
      bindSfDds(m);
      m.querySelector('[data-ok]').onclick = async () => {
        const rec = Object.assign({}, st, { gender: m.querySelector('#qf-gender').value, phone: m.querySelector('#qf-phone').value.trim() });
        await DB.put('students', rec);
        DB.log('编辑学生', `${U.stuName(rec)}（更新性别 / 电话）`);
        U.toast('已保存');
        if (o.onSaved) o.onSaved(); else { U.closeModal(); render(); }
      };
    });
  }

  function studentForm(stu) {
    const s = stu || {};
    const gender = s.gender || '';
    const status = s.status || '在读';
    U.modal(`<div class="modal-hd">
        <span class="modal-avatar">${stu ? U.esc((U.stuName(stu) || '编').slice(0, 1)) : '新'}</span>
        <div class="grow"><h3>${stu ? '编辑学生档案' : '新增学生'}</h3><div class="modal-sub">${stu ? U.esc(U.stuName(stu)) + (s.ojAccount ? ' · OJ:' + U.esc(s.ojAccount) : '') : '填写姓名或 OJ 账号即可保存'}</div></div>
        ${stu && stu.id ? '<button type="button" class="btn danger sm sf-del-btn" data-del-student>删除</button>' : ''}
      </div>
      <div class="sf-card">
        <div class="sf-field"><label class="label">姓名</label><input class="input" id="f-name" value="${U.esc(s.name || '')}" placeholder="可留空，用 OJ 账号识别"></div>
        <div class="sf-field"><label class="label">性别</label>${sfDdHtml('f-gender', 'gender', gender, GENDER_OPTS)}</div>
        <div class="sf-field"><label class="label">电话</label><input class="input" id="f-phone" type="tel" inputmode="tel" value="${U.esc(s.phone || '')}" placeholder="手机号"></div>
        <div class="sf-field"><label class="label">OJ 账号</label><input class="input" id="f-oj" value="${U.esc(s.ojAccount || '')}" placeholder="OJ 用户名"></div>
      </div>
      <details class="sf-more">
        <summary>更多信息</summary>
        <div class="sf-card sf-card-more">
          <div class="sf-field"><label class="label">监护人</label><input class="input" id="f-guardian" value="${U.esc(s.guardian || '')}" placeholder="家长姓名"></div>
          <div class="sf-field"><label class="label">学籍状态</label>${sfDdHtml('f-status', 'status', status, [['在读', '在读'], ['休学', '休学'], ['转班', '转班'], ['退学', '退学']])}</div>
        </div>
      </details>
      ${s.ojAccount ? '<p class="sf-note">姓名可以留空。软件内修改姓名只保存在本机，重新拉取名单时会保留本机姓名；OJ 网站未开放写接口，不会回写网站。</p>' : ''}
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>取消</button><button type="button" class="btn" data-ok>保存</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      bindSfDds(m);
      const delBtn = m.querySelector('[data-del-student]');
      if (delBtn) delBtn.onclick = () => confirmDeleteStudent(stu, true);
      m.querySelector('[data-ok]').onclick = async () => {
        const name = m.querySelector('#f-name').value.trim();
        const ojAccount = m.querySelector('#f-oj').value.trim();
        if (!name && !ojAccount) { U.toast('姓名和 OJ 账号至少填一项'); return; }
        const prevName = String(s.name || '');
        const nameChanged = name !== prevName;
        const rec = Object.assign({}, s, {
          id: s.id || U.uid('stu'), classId: s.classId || (DB.activeClass() || {}).id, name,
          gender: m.querySelector('#f-gender').value,
          guardian: m.querySelector('#f-guardian').value.trim(),
          phone: m.querySelector('#f-phone').value.trim(),
          ojAccount, status: m.querySelector('#f-status').value,
          localEdited: name ? (nameChanged ? 1 : (s.localEdited || 0)) : (s.localEdited || 0),
          createdAt: s.createdAt || Date.now()
        });
        ['studentNo', 'age', 'grade', 'school', 'guardianPhone', 'note'].forEach(k => { delete rec[k]; });
        await DB.put('students', rec);
        const c = DB.state.classes.find(x => x.id === rec.classId);
        if (c && c.ojClassNo && rec.ojAccount) {
          const no = String(c.ojClassNo);
          const mrec = S.ojMembers.find(x => x.classNo === no && x.ojUsername === rec.ojAccount);
          if (mrec) { mrec.name = rec.name || ''; await DB.put('ojMembers', mrec); }
          const b = S.ojClasses.find(x => x.id === no);
          if (b && Array.isArray(b.diffs) && b.diffs.length) {
            b.diffs = b.diffs.filter(d => d.ojUsername !== rec.ojAccount); await DB.put('ojClasses', b);
          }
        }
        DB.log(stu ? '编辑学生' : '新增学生', `${U.stuName(rec)}（${(DB.state.classes.find(x => x.id === rec.classId) || {}).name || ''}）`);
        U.closeModal(); U.toast('已保存'); render();
      };
    });
  }
  function renderStudents() {
    const c = DB.activeClass();
    if (!c) return '<div class="card empty">请先新建班级</div>';
    let stus = DB.classStudents(c.id);
    if (V.stuQ) stus = stus.filter(s => (U.stuName(s) + (s.phone || '') + (s.guardian || '') + (s.ojAccount || '')).toLowerCase().includes(V.stuQ.toLowerCase()));
    return `<div class="page-head">
        <div><h2>学生档案 <span class="count">${stus.length} 人</span></h2>
          <div class="page-sub">${U.esc(c.name)} · 点卡片编辑，右上角「×」删除</div></div>
      </div>
      <div class="card roster-card">
        <div class="roster-top">
          <div class="stu-search"><input class="input" id="stu-q" placeholder="搜索姓名 / 电话 / 监护人 / OJ 账号" value="${U.esc(V.stuQ)}"></div>
          <button class="btn sm roster-add" data-act="new-student">＋ 新增</button>
        </div>
        <div class="roster-actions">
          <button class="btn sm secondary" data-act="import-students">导入 Excel</button>
          <button class="btn sm outline" data-act="download-template">下载模板</button>
          <button class="btn sm outline" data-act="export-roster">导出花名册</button>
        </div>
        <div class="stu-grid roster-grid">${stus.map(st => {
          const phone = S.settings.maskPhone ? U.maskPhone(st.phone) : (st.phone || '');
          const acct = st.ojAccount ? 'OJ:' + st.ojAccount : '';
          const line = phone || acct || st.guardian || '';
          const tag = st.status && st.status !== '在读' ? `<span class="roster-st">${U.esc(st.status)}</span>` : '';
          const meta = tag + (line ? U.esc(line) : '未填信息');
          return studentCard(st, { act: 'edit-student', moreAct: 'del-student', moreLabel: '删除', badge: false, meta, title: '点击编辑档案' });
        }).join('') || '<div class="empty" style="grid-column:1/-1">暂无学生，可从点名页拉取 OJ 名单或手动新增</div>'}</div>
        <p class="muted small roster-tip">姓名留空会显示「未填姓名」。软件内改名只保存本机，重新拉取时以手改姓名为准。</p>
      </div>`;
  }

  /* ---------- 统计 ---------- */
  function renderStats() {
    const c = DB.activeClass();
    if (!c) return '<div class="card empty">请先新建班级</div>';
    const tab = ['attendance', 'homework', 'detail'].includes(V.statsTab) ? V.statsTab : 'attendance';
    const seg = `<div class="stats-head"><div class="seg-tabs stats-seg">
      <button class="seg ${tab === 'attendance' ? 'active' : ''}" data-act="stats-tab" data-key="attendance">出勤记录</button>
      <button class="seg ${tab === 'homework' ? 'active' : ''}" data-act="stats-tab" data-key="homework">课堂作业</button>
      <button class="seg ${tab === 'detail' ? 'active' : ''}" data-act="stats-tab" data-key="detail">做题详情</button>
    </div><button class="mini-btn stats-exp" data-act="open-export" title="导出 Excel 报表">导出</button></div>`;
    const body = tab === 'homework' ? renderStatsHomework(c, 'homework')
      : tab === 'detail' ? renderStatsHomework(c, 'detail') : renderStatsAttendance(c);
    return `<div class="card stats-panel">${seg}${body}</div>`;
  }

  /* 课堂出勤：横向为签到日期，格内为当次签到情况；姓名后显示到课汇总「到课次数/总课次」 */
  const ATT_LABEL = { present: '到课', late: '迟到', early: '早退', leave: '请假', absent: '旷课', exempt: '免考勤', unmarked: '未标记', nodata: '—' };
  /* data 传入共享快照的 {students, sessions, attendance} 时按只读数据计算（不读本机库、不含课堂表现均分） */
  function attendanceRows(c, data) {
    const stus = data ? data.students : DB.classStudents(c.id);
    const sessions = data
      ? data.sessions.slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
      : S.sessions.filter(s => s.classId === c.id && s.status === 'finished').sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    const attOf = data
      ? (sid, stuid) => data.attendance.find(a => a.sessionId === sid && a.studentId === stuid) || null
      : (sid, stuid) => DB.attOf(sid, stuid);
    const perfOf = data ? (() => null) : (sid, stuid) => DB.perfOf(sid, stuid);
    const rows = stus.map(st => {
      let present = 0, late = 0, leave = 0, absent = 0, unmarked = 0, sum = 0, n = 0;
      const cells = sessions.map(s => {
        const inRoster = (s.rosterSnapshot || []).includes(st.id);
        const a = attOf(s.id, st.id);
        const k = inRoster ? (a?.status || 'unmarked') : 'nodata';
        if (k === 'present') present++; else if (k === 'late' || k === 'early') late++; else if (k === 'leave') leave++;
        else if (k === 'absent') absent++; else if (k === 'unmarked') unmarked++;
        const p = perfOf(s.id, st.id); if (p && p.score !== '' && p.score != null) { sum += Number(p.score) || 0; n++; }
        return { s, k };
      });
      const counted = present + late + leave + absent;
      const attended = present + late;   // 到课 = 到课 + 迟到/早退
      const streak = (() => { let c2 = 0; for (let i = sessions.length - 1; i >= 0; i--) { if (attOf(sessions[i].id, st.id)?.status === 'absent') c2++; else break; } return c2; })();
      return { st, present, late, leave, absent, unmarked, attended, total: sessions.length, cells, rate: counted ? Math.round((present + late) / counted * 100) : null, avg: n ? (sum / n).toFixed(1) : '-', streak };
    });
    return { stus, sessions, rows };
  }
  function renderAttendanceTable(sessions, rows, opts = {}) {
    const profileAct = opts.profileAct || 'att-stu-profile';
    return `<div class="scroll-x"><table class="matrix-table att-matrix">
      <thead><tr><th class="mx-name">姓名</th>${sessions.map(s => `<th title="${U.esc(s.date + ' ' + s.course)}"><span class="att-date">${U.esc(String(s.date || '').slice(5))}</span></th>`).join('')}</tr></thead>
      <tbody>${rows.length ? rows.map(x => `<tr>
        <td class="mx-name"><div class="att-mx-stu"><button type="button" class="att-mx-name att-mx-btn" data-act="${profileAct}" data-id="${U.esc(x.st.id)}" title="点击查看 ${U.esc(U.stuName(x.st))} 的档案信息">${U.stuNameHtml(x.st)}</button><span class="att-mx-sum${x.total && x.attended / x.total < 0.8 ? ' low' : ''}" title="总计 ${x.total} 次课，到课 ${x.attended} 次">${x.attended}/${x.total}</span></div></td>
        ${x.cells.map(cell => `<td><span class="att-cell st-${cell.k}" title="${U.esc(cell.s.date + ' ' + cell.s.course + ' · ' + (ATT_LABEL[cell.k] || ''))}">${U.esc(ATT_LABEL[cell.k] || '—')}</span></td>`).join('')}
      </tr>`).join('') : `<tr><td colspan="${sessions.length + 1}"><div class="empty">暂无学生</div></td></tr>`}</tbody>
    </table></div>
    <div class="mx-legend muted small"><span><i class="mx-dot done"></i>到课</span><span><i class="mx-dot partial"></i>迟到/早退</span><span><i class="mx-dot leave"></i>请假</span><span><i class="mx-dot none"></i>旷课</span><span><i class="mx-dot unmarked"></i>未标记</span></div>`;
  }
  function renderStatsAttendance(c) {
    const { stus, sessions, rows } = attendanceRows(c);
    const avgRate = (() => { const r = rows.filter(x => x.rate != null); return r.length ? Math.round(r.reduce((a, b) => a + b.rate, 0) / r.length) : null; })();
    const warn = rows.filter(x => x.streak >= 2 || (x.rate != null && x.rate < 80));
    return `<div class="stats-sub-row">
      <div class="stats-sub">${sessions.length ? '横向为签到日期，格内为当次签到情况；姓名后为 <b>到课/总课次</b>（到课含迟到、早退）' : '完成第一次点名后，这里会汇总每位学生的到课率、请假与旷课情况。'}</div>
      ${sessions.length ? `<button type="button" class="mini-btn shot-card-btn" data-act="shot-attendance" title="按当前横竖屏状态截图保存并唤起微信发送">截图</button>
      <button type="button" class="mini-btn shot-card-btn" data-act="attendance-landscape" title="横屏全屏显示出勤统计表">横屏</button>` : ''}
    </div>
    <div class="stats-line">
      <div class="stat-pill s-ok"><b>${avgRate == null ? '-' : avgRate + '%'}</b><span>平均到课率</span></div>
      <div class="stat-pill s-leave"><b>${sessions.length}</b><span>已完成课次</span></div>
      <div class="stat-pill s-none"><b>${stus.length}</b><span>学生</span></div>
      <div class="stat-pill s-absent"><b>${warn.length}</b><span>需关注</span></div>
    </div>
    ${warn.length ? `<div class="stats-section"><h3 class="stats-sec-title">重点关注 <small>${warn.length} 人</small></h3>
      <div class="att-list">${warn.map(x => `<div class="att-row">
        <div class="att-main"><div class="sum-line"><span class="sum-name">${U.stuNameHtml(x.st)}</span>
          ${x.rate != null ? `<span class="rate ${x.rate < 80 ? 'low' : ''}">${x.rate}%</span>` : ''}
          ${x.streak >= 2 ? `<span class="badge absent">连续缺勤 ${x.streak} 次</span>` : ''}</div>
          <div class="sum-meta">到课 <b>${x.attended}/${x.total}</b> · 迟到/早退 <b>${x.late}</b> · 请假 <b>${x.leave}</b> · 旷课 <b>${x.absent}</b>${x.avg !== '-' ? ' · 表现均分 <b>' + U.esc(x.avg) + '</b>' : ''}</div>
        </div>
      </div>`).join('')}</div>
    </div>` : ''}
    <div class="stats-section">
      <div class="stats-sec-head">
        <h3 class="stats-sec-title att-mx-title">出勤统计 <small>${sessions.length} 次课 · ${stus.length} 人</small></h3>
        ${stus.length ? `<div class="sec-act-group"><button type="button" class="mini-btn sec-act-btn" data-act="att-profiles" title="弹窗查看全部学生档案，可截图保存并分享到微信">汇总</button>
          ${sharedCfgReady() ? `<button type="button" class="mini-btn sec-act-btn" data-act="share-store" data-id="${U.esc(c.id)}" ${V.shareBusy ? 'disabled' : ''} title="把本班出勤记录覆盖存入共享盘（同名文件覆盖，其他老师只读查看）">${V.shareBusy ? '存入中…' : '存云盘'}</button>` : ''}</div>` : ''}
      </div>
      ${sessions.length ? renderAttendanceTable(sessions, rows)
      : '<div class="empty">还没有已完成的课次；完成一次点名后，这里会按签到日期生成出勤统计。</div>'}
    </div>`;
  }

  /* ---------- 共享盘：存入当前班 / 共享班级只读查看（坚果云 WebDAV，凭证内置，老师零配置） ---------- */
  const sharedCfgReady = () => !!(window.SHARE && SHARE.configured());
  const kbTxt = n => !n ? '' : (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function sharedListAt() { try { return Number(localStorage.getItem('signin_shared_list_at')) || 0; } catch (_) { return 0; } }
  function markSharedListAt(ts) { try { localStorage.setItem('signin_shared_list_at', String(ts || 0)); } catch (_) {} }

  async function refreshSharedList(silent) {
    if (!sharedCfgReady()) { V.sharedMsg = '未配置共享盘凭证，无法读取共享班级'; V.sharedMsgOk = false; render(); return; }
    V.sharedBusy = true; V.sharedMsg = '正在读取共享盘目录…'; V.sharedMsgOk = true;
    if (V.sub === 'shared-list') render();
    try {
      const list = await SHARE.refreshList();
      markSharedListAt(Date.now());
      V.sharedBusy = false;
      V.sharedMsg = list.length ? '' : '共享盘里暂时还没有班级数据';
      V.sharedMsgOk = true;
      if (V.sub === 'shared-list') render();
      if (!silent) U.toast(list.length ? `共享盘共 ${list.length} 个班级` : '共享盘里还没有班级数据');
    } catch (e) {
      V.sharedBusy = false;
      const msg = SHARE.errText(e);
      const cached = S.sharedClasses.length ? ' · 显示本机缓存列表' : '';
      V.sharedMsg = `读取共享盘失败：${msg}${cached}`;
      V.sharedMsgOk = false;
      if (V.sub === 'shared-list') render();
      U.toast('读取共享盘失败：' + msg);
    }
  }
  function renderSharedList() {
    if (!sharedCfgReady()) return '<div class="card empty">未配置共享盘凭证，无法查看共享班级。</div>';
    const list = (window.SHARE && SHARE.list()) || [];
    const at = sharedListAt();
    const rows = list.map(rec => {
      const nm = rec.className || (SHARE.splitFile(rec.file).className) || '未命名班级';
      const init = (String(nm || '').trim() || '共').slice(0, 1);
      const sub = [rec.teacherName || (SHARE.splitFile(rec.file).teacherName) || '未署名',
        rec.lastModified ? '更新于 ' + shortTime(rec.lastModified) : '',
        kbTxt(rec.size), rec.snapshot ? '已缓存' : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="shl-row" data-act="shared-open" data-file="${U.esc(rec.file)}">
          <span class="shl-ava">${U.esc(init)}</span>
          <span class="shl-main"><b class="shl-name">${U.esc(nm)}</b><span class="shl-sub">${U.esc(sub)}</span></span>
          <span class="shl-go">查看 ›</span>
        </button>`;
    }).join('');
    return `<div class="page-head">
        <div><h2>共享班级 <span class="count">${list.length} 个</span></h2>
          <div class="page-sub">团队共享盘（坚果云）· 只读查看其他老师存入的签到表${at ? ' · 列表刷新于 ' + U.esc(shortTime(at)) : ''}</div></div>
        <button type="button" class="btn sm" data-act="shared-list-refresh" ${V.sharedBusy ? 'disabled' : ''}>${V.sharedBusy ? '读取中…' : '刷新'}</button>
      </div>
      ${V.sharedMsg ? `<div class="banner ${V.sharedMsgOk ? 'info' : ''}">${U.esc(V.sharedMsg)}</div>` : ''}
      <div class="card shl-card">${rows ? `<div class="shl-list">${rows}</div>`
        : `<div class="empty">${V.sharedBusy ? '正在读取共享盘目录…' : '共享盘里还没有班级数据；任课老师在班级详情里点「存云盘」后，这里就会出现该班。'}</div>`}</div>
      <p class="stats-note">共享内容仅含签到信息（学生档案与出勤记录），不含课堂表现与 OJ 作业数据；只读查看，如需更新请授课老师在其手机重新存入。</p>`;
  }
  function renderSharedView() {
    if (!sharedCfgReady()) return '<div class="card empty">未配置共享盘凭证</div>';
    const rec = S.sharedClasses.find(x => x.file === V.sharedFile);
    if (!rec || !rec.snapshot) return `<div class="card empty"><p>该共享班级尚未读取快照</p><button type="button" class="btn sm" data-act="shared-back">返回列表</button></div>`;
    const snap = rec.snapshot;
    const data = { students: snap.students, sessions: snap.sessions, attendance: snap.attendance };
    const { stus, sessions, rows } = attendanceRows({ id: 'shared' }, data);
    const avgRate = (() => { const r = rows.filter(x => x.rate != null); return r.length ? Math.round(r.reduce((a, b) => a + b.rate, 0) / r.length) : null; })();
    const warn = rows.filter(x => x.streak >= 2 || (x.rate != null && x.rate < 80));
    const className = snap.className || rec.className || '共享班级';
    const teacherName = snap.teacherName || rec.teacherName || '未署名';
    return `<div class="page-head shv-page-head">
        <div><h2>${U.esc(className)} <span class="shv-tag">共享 · 只读</span></h2>
          <div class="page-sub">授课老师：${U.esc(teacherName)} · 数据更新于 ${U.esc(shortTime(snap.updatedAt))} · 第 ${U.esc(snap.rev || rec.rev || 1)} 次存入${rec.fetchedAt ? ' · 本机获取于 ' + U.esc(shortTime(rec.fetchedAt)) : ''}</div></div>
        <div class="shv-top-acts">
          <button type="button" class="mini-btn" data-act="shared-refresh" ${V.sharedBusy ? 'disabled' : ''}>${V.sharedBusy ? '刷新中…' : '刷新'}</button>
          <button type="button" class="mini-btn" data-act="shared-shot" title="截图保存并唤起微信发送">截图</button>
          <button type="button" class="mini-btn" data-act="shared-back">返回</button>
        </div>
      </div>
      ${V.sharedMsg ? `<div class="banner ${V.sharedMsgOk ? 'info' : ''}">${U.esc(V.sharedMsg)}</div>` : ''}
      <div class="card stats-panel">
        <div class="stats-line">
          <div class="stat-pill s-ok"><b>${avgRate == null ? '-' : avgRate + '%'}</b><span>平均到课率</span></div>
          <div class="stat-pill s-leave"><b>${sessions.length}</b><span>已完成课次</span></div>
          <div class="stat-pill s-none"><b>${stus.length}</b><span>学生</span></div>
          <div class="stat-pill s-absent"><b>${warn.length}</b><span>需关注</span></div>
        </div>
        ${warn.length ? `<div class="stats-section"><h3 class="stats-sec-title">重点关注 <small>${warn.length} 人</small></h3>
          <div class="att-list">${warn.map(x => `<div class="att-row"><div class="att-main"><div class="sum-line"><span class="sum-name">${U.stuNameHtml(x.st)}</span>${x.rate != null ? `<span class="rate ${x.rate < 80 ? 'low' : ''}">${x.rate}%</span>` : ''}${x.streak >= 2 ? `<span class="badge absent">连续缺勤 ${x.streak} 次</span>` : ''}</div><div class="sum-meta">到课 <b>${x.attended}/${x.total}</b> · 迟到/早退 <b>${x.late}</b> · 请假 <b>${x.leave}</b> · 旷课 <b>${x.absent}</b></div></div></div>`).join('')}</div>
        </div>` : ''}
        <div class="stats-section">
          <div class="stats-sec-head"><h3 class="stats-sec-title att-mx-title">出勤统计 <small>${sessions.length} 次课 · ${stus.length} 人</small></h3></div>
          ${sessions.length ? renderAttendanceTable(sessions, rows, { profileAct: 'shared-stu-profile' }) : '<div class="empty">这份共享快照里还没有已完成的课次。</div>'}
        </div>
        <p class="stats-note">共享内容仅含签到信息；点姓名可查看该生的性别与电话（不含课堂表现与 OJ 数据）。</p>
      </div>`;
  }
  function openSharedProfile(stuid) {
    const rec = S.sharedClasses.find(x => x.file === V.sharedFile);
    const snap = rec && rec.snapshot;
    const st = snap && (snap.students || []).find(x => x.id === stuid);
    if (!st) return;
    const phoneRaw = String(st.phone || '').trim();
    const phoneTxt = phoneRaw ? (S.settings.maskPhone ? U.maskPhone(phoneRaw) : phoneRaw) : '未填';
    const initial = (String(st.name || '').trim() || '学').slice(0, 1);
    const sub = [snap.className, snap.teacherName].filter(Boolean).join(' · ') || '共享班级';
    U.modal(`<div class="perf-head">
        <span class="perf-avatar">${U.esc(initial)}</span>
        <div class="perf-title">
          <h3>${U.stuNameHtml(st)}</h3>
          <div class="perf-meta">${U.esc(sub)} · 共享只读</div>
        </div>
      </div>
      <div class="perf-info">
        <div class="perf-info-base">
          <span><i>性别</i><b>${U.esc(st.gender || '未填')}</b></span>
          <span><i>电话</i><b>${U.esc(phoneTxt)}</b></span>
        </div>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-close>关闭</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
    });
  }
  async function openSharedFile(file) {
    if (!sharedCfgReady()) { U.toast('未配置共享盘凭证'); return; }
    if (V.sharedBusy) return;
    if (V.sub === 'shared-list') pushNav();
    V.sharedBusy = true; U.toast('正在读取共享班级…');
    try {
      const r = await SHARE.open(file);
      V.sharedBusy = false;
      V.sharedFile = file;
      V.sharedMsg = r.stale ? `读取共享盘失败：${SHARE.errText(r.error)} · 显示本机缓存（获取于 ${shortTime(r.rec.fetchedAt)}）` : '';
      V.sharedMsgOk = !r.stale;
      V.sub = 'shared-view';
      render();
    } catch (e) {
      V.sharedBusy = false;
      U.toast('读取失败：' + SHARE.errText(e));
      if (V.sub === 'shared-list') render();
    }
  }
  async function refreshSharedView() {
    if (!sharedCfgReady()) { U.toast('未配置共享盘凭证'); return; }
    if (V.sharedBusy) return;
    V.sharedBusy = true; V.sharedMsg = '正在刷新共享班级…'; V.sharedMsgOk = true;
    if (V.sub === 'shared-view') render();
    try {
      await SHARE.refreshList();
      markSharedListAt(Date.now());
      const r = await SHARE.open(V.sharedFile);
      V.sharedBusy = false;
      V.sharedMsg = r.stale ? `读取共享盘失败：${SHARE.errText(r.error)} · 继续显示本机缓存（获取于 ${shortTime(r.rec.fetchedAt)}）`
        : (r.fromCache ? '' : '已更新为最新数据');
      V.sharedMsgOk = !r.stale;
      if (r.fromCache && !r.stale) U.toast('已是最新数据');
      else if (!r.stale) U.toast('已更新为最新数据');
      if (V.sub === 'shared-view') render();
    } catch (e) {
      V.sharedBusy = false;
      V.sharedMsg = `刷新失败：${SHARE.errText(e)}` + (S.sharedClasses.some(x => x.file === V.sharedFile && x.snapshot) ? ' · 继续显示本机缓存' : '');
      V.sharedMsgOk = false;
      if (V.sub === 'shared-view') render();
    }
  }
  async function doShareStore(classId) {
    if (!sharedCfgReady()) { U.toast('未配置共享盘凭证'); return; }
    if (V.shareBusy) return;
    if (!classId) { U.toast('请先选择班级'); return; }
    const inModal = !!document.querySelector('.modal .cd-hd');
    V.shareBusy = true;
    if (inModal) openClassDetail(); else render();
    let ok = false, msg = '';
    try { await SHARE.store(classId); ok = true; }
    catch (e) { msg = SHARE.errText(e); }
    V.shareBusy = false;
    if (ok) U.toast('已存入共享盘 ' + U.nowTime());
    else U.toast('存入共享盘失败：' + msg);
    if (inModal) openClassDetail(); else render();
  }
  async function doShareStoreAll() {
    if (!sharedCfgReady()) { U.toast('未配置共享盘凭证'); return; }
    if (V.shareBusy) return;
    if (!SHARE.pendingCount()) { U.toast('没有待存入的班级'); return; }
    V.shareBusy = true; render();
    const r = await SHARE.storeDirty();
    V.shareBusy = false; render();
    if (r.fail) U.toast(`已存入 ${r.ok} 个班级，${r.fail} 个失败：${r.lastError}`);
    else U.toast(`已存入 ${r.ok} 个班级到共享盘`);
  }

  function renderStatsHomework(c, mode) {
    const classNo = String(c.ojClassNo || '');
    const noOj = `<div class="stats-sub-row"><div class="stats-sub">当前班级尚未关联班号</div></div>
      <div class="empty">
        <p style="margin:0 0 6px;color:var(--text);font-weight:600">还没有关联班号</p>
        <p class="muted small" style="margin:0 0 10px">绑定本班班号后，可同步该班全部作业的题目与完成情况。</p>
        <button class="btn sm" data-act="open-class-detail">绑定班号</button>
      </div>`;
    if (!classNo) return noOj;
    const report = OJ.homeworkReport(classNo, c.id, V.hwSel);
    V.lastReport = report;
    if (V.hwSel && !report.homeworks.some(h => h.hwId === V.hwSel)) V.hwSel = '';
    const hws = report.homeworks;
    const snapped = hws.filter(h => h.hasSnapshot);
    const native = OJ.isNative();
    const browserNote = !native ? '<p class="stats-note">当前是浏览器预览，可查看本机已缓存的作业快照；实际同步需在 APK 内进行。</p>' : '';
    if (mode === 'detail') {
      return `<div class="stats-sub-row">
        <div class="stats-sub">基于已缓存 ${report.snapCount}/${report.totalHw} 项 · 共 ${report.totals.problems} 题 · 点姓名看明细，点格子跳该次作业</div>
        ${snapped.length ? `<button type="button" class="mini-btn shot-card-btn" data-act="shot-matrix" title="截图保存并唤起微信发送">截图</button>
        <button type="button" class="mini-btn shot-card-btn" data-act="detail-landscape" title="横屏全屏显示做题详情表">横屏</button>` : ''}
      </div>${renderHwDetailBoard(report)}${browserNote}`;
    }
    const pct = n => n == null ? '-' : n + '%';
    const missing = hws.filter(h => !h.hasSnapshot).length;
    const allSynced = hws.length > 0 && missing === 0;
    const primaryMode = allSynced ? 'ask' : 'missing';
    const primaryLabel = V.statsBusy ? '同步中…' : (allSynced ? '同步作业…' : (hws.length ? `同步未拉取（${missing} 项）` : '同步作业与完成情况'));
    const hwHtml = hws.map(h => {
      const st = h.stats;
      const open = h.hwId === V.hwSel;
      const rate = st.completionRate;
      const range = `${U.esc((h.startTime || '').slice(0, 10))}${h.endTime ? ' ~ ' + U.esc(h.endTime.slice(0, 10)) : ''}`;
      return `<div class="hw-item${open ? ' open' : ''}" data-hw="${h.hwId}">
        <button class="hw-row${open ? ' active' : ''}" data-act="hw-select" data-id="${h.hwId}" aria-expanded="${open}">
          <div class="hw-row-main">
            <div class="hw-name">${U.esc(h.name)}</div>
            <div class="hw-meta">${range}${h.problems.length ? ' · ' + h.problems.length + ' 题' : ''}${h.hasSnapshot ? '' : ' · 未拉取'}</div>
          </div>
          <div class="hw-row-stat">${h.hasSnapshot
            ? `<b>${st.done}<span>/${st.bound}</span></b><span>完成 ${pct(rate)}</span>`
            : '<span class="badge unmarked">未拉取</span>'}</div>
          <span class="hw-arrow" aria-hidden="true"></span>
        </button>
        ${h.hasSnapshot && rate != null ? `<div class="hw-bar"><i style="width:${rate}%"></i></div>` : ''}
        ${open ? renderHwDetail(h) : ''}
      </div>`;
    }).join('');
    return `<div class="stats-sub-row">
        <div class="stats-sub">${hws.length ? `${hws.length} 项 · 点条目展开完成情况` : `OJ 班 ${U.esc(classNo)} · 点右侧按钮同步作业`}</div>
        <button class="mini-btn primary" data-act="hw-sync" data-mode="${primaryMode}" ${V.statsBusy ? 'disabled' : ''}>${primaryLabel}</button>
      </div>
      ${V.statsBusy ? `<div class="sync-progress"><div class="sync-label">${U.esc(V.statsMsg || '准备同步…')}</div><div class="progress" style="margin:6px 0 0"><i style="width:${V.statsPct || 0}%"></i></div></div>` : ''}
      ${!V.statsBusy && V.statsMsg ? `<div class="banner${V.statsMsgOk === false ? '' : ' info'} sign-banner">${U.esc(V.statsMsg)}</div>` : ''}
      ${!hws.length ? `<div class="empty">
        <p style="margin:0 0 6px;color:var(--text);font-weight:600">还没有作业数据</p>
        <p class="muted small" style="margin:0">${native ? '点上方「同步作业与完成情况」，读取该班作业列表，并逐项保存题目编号/标题与每名学生的完成情况。' : '在 APK 内同步后，这里会列出该班全部作业及每次作业的完成情况。'}</p>
      </div>` : `<div class="hw-list">${hwHtml}</div>${report.problemStats.length ? `<details class="section-fold prob-overview">
      <summary><span class="sf-main"><b>题目通过率总览</b><span class="muted small" style="font-weight:400">${report.problemStats.length} 道题 · 按通过率从低到高</span></span></summary>
      <div class="fold-body">${report.problemStats.map(p => `<div class="pstat-row${p.rate != null && p.rate >= 80 ? ' good' : (p.rate != null && p.rate < 50 ? ' bad' : '')}">
        <span class="prob-tag${p.rate != null && p.rate >= 80 ? ' good' : (p.rate != null && p.rate < 50 ? ' bad' : '')}">${U.esc(p.short)}</span>
        <span class="pstat-main"><span class="pstat-title">${U.esc(p.title)}</span><span class="hw-meta">${U.esc(p.hwName)} · 编号 ${U.esc(p.index)}</span>
          <span class="prob-bar"><i style="width:${p.rate == null ? 0 : p.rate}%"></i></span></span>
        <span class="prob-rate">${p.passed}/${p.total}<b>${p.rate == null ? '' : p.rate + '%'}</b></span>
      </div>`).join('')}</div>
    </details>` : ''}`}${browserNote}`;
  }

  const probOpen = (h, p) => {
    const key = String(h.hwId) + ':' + String(p.index);
    if (V.probSel === 'ALL:' + h.hwId) return !V.probClosed[key];
    return V.probSel === key;
  };
  function renderProbAttempts(h, p) {
    if (!probOpen(h, p)) return '';
    const list = p.attempts || [];
    return `<div class="prob-attempts">
      <div class="prob-attempts-head">做过该题 <b>${list.length}</b> 人 <span class="muted small">点编号卡查看该生最新提交代码</span></div>
      ${list.length ? `<div class="prob-attempt-list">${list.map(a => `<button type="button" class="prob-attempt-row" data-act="open-code"
        data-hw="${h.hwId}" data-prob="${p.index}" data-short="${U.esc(p.short)}" data-stu="${U.esc(a.studentId)}" data-acc="${U.esc(a.account || '')}" data-name="${U.esc(a.name)}" data-score="${U.esc(a.score)}" data-codeurl="${U.esc(a.codeUrl || '')}">
        <span class="prob-attempt-tag ${a.passed ? 'pass' : 'tried'}">${U.esc(p.short)}</span>
        <span class="prob-attempt-name">${U.esc(a.name)}</span>
        <span class="prob-attempt-score ${a.passed ? 'pass' : 'tried'}">${U.esc(a.score)}</span>
      </button>`).join('')}</div>` : '<div class="muted small" style="padding:6px 2px">暂无提交记录</div>'}
    </div>`;
  }

  function renderHwDetail(h) {
    const st = h.stats;
    return `<div class="hw-detail">
      <div class="row-between hw-detail-head">
        <div class="grow muted small">${h.capturedAt ? '快照 ' + shortTime(h.capturedAt) : '尚未快照'}${h.problems.length ? ' · ' + h.problems.length + ' 题' : ''}</div>
        <div class="hw-detail-actions">
          ${h.hasSnapshot ? `<button class="btn sm outline shot-card-btn" data-act="shot-hw" data-id="${h.hwId}" title="截图保存并唤起微信发送">截图</button>` : ''}
          <button class="btn sm ${h.hasSnapshot ? 'outline' : ''}" data-act="hw-sync-one" data-id="${h.hwId}" ${V.statsBusy ? 'disabled' : ''}>${h.hasSnapshot ? '同步' : '拉取本次'}</button>
        </div>
      </div>
      ${!h.hasSnapshot ? '<p class="muted small" style="margin:4px 0 0">本次作业尚未拉取，点右上角「拉取本次」读取题目编号/标题与完整排行榜。</p>' : ''}
      <div class="stats-line">
        <div class="stat-pill s-ok"><b>${st.done}</b><span>全部完成</span></div>
        <div class="stat-pill s-leave"><b>${st.partial}</b><span>部分完成</span></div>
        <div class="stat-pill s-absent"><b>${st.none}</b><span>未完成</span></div>
        <div class="stat-pill s-none"><b>${U.esc(st.avgSolved)}</b><span>人均题数/${h.problems.length || '-'}</span></div>
      </div>
      ${h.problems.length ? `<div class="sub-title-row"><div class="sub-title">各题通过情况</div>
          <button type="button" class="mini-btn" data-act="prob-toggle-all" data-id="${h.hwId}">${V.probSel === 'ALL:' + h.hwId ? '一键折叠' : '一键展开'}</button></div>
        <div class="sub-note muted small">点标题看题面 · 点本行看做过该题者</div>
        <div class="prob-list">${st.problemRates.map(p => `<div class="prob-wrap">
          <div class="prob-item${p.rate != null && p.rate >= 80 ? ' good' : (p.rate != null && p.rate < 50 ? ' bad' : '')}" data-act="prob-expand" data-hw="${h.hwId}" data-prob="${U.esc(p.index)}">
            <span class="prob-tag">${U.esc(p.short)}</span>
            <span class="prob-main"><button type="button" class="prob-title" data-act="open-problem" data-hw="${h.hwId}" data-prob="${U.esc(p.index)}" data-short="${U.esc(p.short)}" title="联网读取题面并适配手机显示">${U.esc(p.title)}</button><span class="prob-bar"><i style="width:${p.rate == null ? 0 : p.rate}%"></i></span></span>
            <span class="prob-rate">${p.passed}/${p.total}<b>${p.rate == null ? '' : p.rate + '%'}</b></span>
          </div>
          ${renderProbAttempts(h, p)}
        </div>`).join('')}</div>` : `<p class="muted small" style="margin:4px 0 0">${h.hasSnapshot ? '本次作业还没有题目编号与标题，点右上角「同步」重新读取题目列表。' : ''}</p>`}
      <div class="sub-title" style="margin-top:12px">学生完成情况 <span class="muted small" style="font-weight:400">绿=通过，橙=做过未通过，灰=未做过；点彩色题号看最新提交代码</span></div>
      <div class="hw-stu-list">
        ${h.rows.length ? `<div class="hw-stu-head"><span class="hw-stu-name">学生</span><span class="prob-dots">题目</span><span class="hw-stu-num">题数</span><span class="hw-stu-score">得分</span></div>` + h.rows.map(r => `<div class="hw-stu-row">
          <span class="hw-stu-name">${U.stuNameHtml(r.student)}</span>
          <span class="prob-dots">${h.problems.length ? h.problems.map((p, i) => {
            const state = r.attempted[i] ? (r.cells[i] ? 'pass ok' : 'tried') : 'none';
            const label = r.attempted[i] ? (r.cells[i] ? '通过' : '做过未通过') : '未做过';
            const score = r.rawCells[i] === '' || r.rawCells[i] == null ? '' : ' · ' + r.rawCells[i] + ' 分';
            return `<i class="${state}" ${r.attempted[i] ? `data-act="open-code" data-hw="${h.hwId}" data-prob="${U.esc(p.index)}" data-short="${U.esc(p.short)}" data-stu="${U.esc(r.student.id)}" data-acc="${U.esc(r.account || '')}" data-name="${U.esc(U.stuName(r.student))}" data-score="${U.esc(r.rawCells[i])}" data-codeurl="${U.esc((r.codeUrls || [])[i] || '')}"` : ''} title="${U.esc(p.short)} ${U.esc(p.title)}：${label}${U.esc(score)}">${U.esc(p.short)}</i>`;
          }).join('') : '<span class="muted small">无题目信息</span>'}</span>
          <span class="hw-stu-num">${r.solved}/${r.total}</span>
          <span class="hw-stu-score">${r.score === '' ? '—' : U.esc(r.score)}</span>
        </div>`).join('') : '<div class="empty">还没有关联 OJ 账号的学生</div>'}
      </div>
      ${st.unbound ? `<p class="muted small" style="margin:8px 0 0">另有 ${st.unbound} 名学生未关联 OJ 账号，不计入完成情况。</p>` : ''}
    </div>`;
  }

  /* 做题详情表：每行学生（姓名 + 作业/题数汇总）+ 各次作业完成格；竖屏与横屏共用 */
  function renderDetailTable(report) {
    const snapped = report.homeworks.filter(h => h.hasSnapshot);
    if (!snapped.length) return '<div class="empty">还没有已缓存的作业快照；到「课堂作业」同步后会生成做题详情。</div>';
    const order = snapped.map(h => h.hwId);
    const activeHw = order.includes(V.hwSel) ? V.hwSel : '';
    const colCls = hid => hid === activeHw ? ' class="col-active"' : '';
    const compact = !!V.detailCompact;
    return `<div class="scroll-x detail-scroll"><table class="matrix-table detail-table${compact ? ' compact' : ''}">
      <thead><tr><th class="mx-name"><button type="button" class="dt-head-btn" data-act="detail-meta-toggle" aria-pressed="${compact}" title="${compact ? '点击在姓名下显示作业/题汇总' : '点击隐藏姓名下的作业/题汇总，缩小学生列宽'}">学生<i class="dt-caret" aria-hidden="true"></i></button></th>${snapped.map(h => `<th${colCls(h.hwId)}><button class="mx-hw${h.hwId === activeHw ? ' active' : ''}" data-act="hw-jump" data-id="${h.hwId}" title="${U.esc(h.name)} · 展开该次作业详情">${U.esc(h.name || '')}</button></th>`).join('')}</tr></thead>
      <tbody>${report.overall.map(x => {
        const rate = x.rate;
        const cls = rate == null ? '' : (rate < 50 ? ' low' : (rate >= 80 ? ' good' : ' mid'));
        return `<tr>
          <td class="mx-name"><button class="dt-stu" data-act="stu-hw" data-id="${x.student.id}" title="查看该学生每次作业明细">
            <span class="dt-name">${U.stuNameHtml(x.student)}</span>
          </button><div class="dt-meta">${x.bound ? `<span class="dt-hw ${cls}">作业 ${x.doneHw}/${x.totalHw}</span> · 题 ${x.solved}/${x.totalProblems}` : '未绑定 OJ 账号'}</div></td>
          ${order.map(hid => {
            const y = x.byHw.find(b => b.hwId === hid);
            if (!x.bound || !y) return `<td${colCls(hid)}><span class="mx-cell">—</span></td>`;
            return `<td${colCls(hid)}><button class="mx-cell ${y.status}" data-act="hw-jump" data-id="${hid}" title="${U.esc(x.student.name || '未填姓名')} · ${y.status === 'done' ? '全部完成' : y.status === 'partial' ? '部分完成' : '未完成'}">${y.solved}/${y.total}</button></td>`;
          }).join('')}
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    <div class="mx-legend muted small"><span><i class="mx-dot done"></i>全部完成</span><span><i class="mx-dot partial"></i>部分完成</span><span><i class="mx-dot none"></i>未完成</span></div>`;
  }

  /* 做题详情：学生作业汇总 + 学生 × 作业 完成矩阵合并为单表 */
  function renderHwDetailBoard(report) {
    const pct = n => n == null ? '-' : n + '%';
    return `<div class="stats-line">
        <div class="stat-pill s-ok"><b>${report.snapCount}/${report.totalHw}</b><span>已缓存作业</span></div>
        <div class="stat-pill s-leave"><b>${report.totals.problems}</b><span>总题数</span></div>
        <div class="stat-pill s-none"><b>${U.esc(report.totals.avgSolved)}</b><span>人均完成题</span></div>
        <div class="stat-pill"><b>${pct(report.totals.avgRate)}</b><span>平均完成率</span></div>
      </div>
      ${renderDetailTable(report)}
      <p class="stats-note">格内为完成题数/总题数；「完成作业」按全部题目通过计，部分完成计入完成题数但不计入完成作业。姓名下「作业 n/N」为该生个人完成率，顶部「平均完成率」为全班均值。点表头「学生」可切换隐藏/显示姓名下的作业/题汇总（缩小学生列宽），点姓名查看该生各次作业明细与未通过题目（弹窗右上角可截图）。</p>`;
  }

  /* 单个学生 × 每次作业 的完成明细弹窗 */
  function openStudentHwDetail(studentId) {
    const c = DB.activeClass();
    if (!c || !c.ojClassNo) return;
    const report = OJ.homeworkReport(String(c.ojClassNo), c.id, V.hwSel);
    const x = report.overall.find(o => o.student.id === studentId);
    if (!x) return;
    const badge = y => y.status === 'done' ? '<span class="badge present">全部完成</span>'
      : y.status === 'partial' ? '<span class="badge late">部分完成</span>'
      : y.status === 'unsynced' ? '<span class="badge unmarked">未拉取</span>' : '<span class="badge absent">未完成</span>';
    const rowsHtml = x.byHw.map(y => {
      if (!y.synced) {
        return `<div class="shw-row"><div class="shw-main"><div class="hw-name">${U.esc(y.name)}</div>
          <div class="hw-meta">${U.esc((y.startTime || '').slice(0, 10))} · 该次作业完成情况尚未拉取</div></div>${badge(y)}</div>`;
      }
      const missed = y.missed.length ? `未通过：${y.missed.map(p => p.short + ' ' + p.title).join('；')}` : (y.total ? '全部题目已通过' : '无题目编号信息');
      return `<div class="shw-row">
        <div class="shw-main">
          <div class="hw-name">${U.esc(y.name)}</div>
          <div class="hw-meta">${U.esc((y.startTime || '').slice(0, 10))} · 完成 ${y.solved}/${y.total} 题${y.score === '' ? '' : ' · 得分 ' + U.esc(y.score)}</div>
          <div class="hw-meta${y.missed.length ? ' shw-missed' : ' shw-ok'}">${U.esc(missed)}</div>
        </div>${badge(y)}</div>`;
    }).join('');
    U.modal(`<div class="modal-hd shw-hd">
        <div class="grow">
          <h3>${U.stuNameHtml(x.student)} · 各次作业完成情况</h3>
          <div class="modal-sub">OJ 账号 ${U.esc(x.account || '未关联')} · 已缓存作业 ${report.snapCount}/${report.totalHw} 项</div>
        </div>
        <button type="button" class="modal-shot-btn" data-shot-stu-hw title="截图保存并唤起微信分享">截图</button>
      </div>
      ${x.bound ? `<div class="stats-line">
        <div class="stat-pill s-ok"><b>${x.doneHw}/${x.totalHw}</b><span>完成作业</span></div>
        <div class="stat-pill s-leave"><b>${x.solved}/${x.totalProblems}</b><span>完成题目</span></div>
        <div class="stat-pill s-none"><b>${x.rate == null ? '-' : x.rate + '%'}</b><span>完成率</span></div>
        <div class="stat-pill"><b>${x.problemRate == null ? '-' : x.problemRate + '%'}</b><span>题目完成率</span></div>
      </div>` : '<p class="muted" style="margin:8px 0">该学生未关联 OJ 账号，无法统计作业完成情况。</p>'}
      <div class="shw-list">${rowsHtml || '<div class="empty">暂无作业</div>'}</div>
      <div class="modal-foot"><button class="btn" data-close>关闭</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      bindShotButton(m.querySelector('[data-shot-stu-hw]'), () => EX.studentHwShot(c.id, studentId));
    });
  }

  /* ---------- 全屏阅读页：题面重排 / 最新提交代码高亮（缓存存在 OJ.readerCache*） ---------- */
  let readerSamples = [];
  function closeReader() { V.reader = null; readerSamples = []; render(); }

  const CODE_KW = new Set(('int long short char float double void bool const static struct union enum class public private protected ' +
    'if else for while do switch case default break continue return try catch throw new delete sizeof namespace using template typename ' +
    'auto register inline extern virtual override final nullptr true false this cin cout cerr endl scanf printf puts getchar ' +
    'vector string map set pair queue stack deque sort reverse max min abs pow sqrt memset memcpy size_t include define ' +
    'def import from as pass raise with yield lambda None True False and or not in is async await print input len range ' +
    'public static void main System out println String import').split(/\s+/));
  function tokHtml(cls, s) { return `<span class="tok-${cls}">${U.esc(s)}</span>`; }
  function highlightLine(line, lang, state) {
    const isPy = /python|py/i.test(lang || '');
    let out = '', i = 0;
    while (i < line.length) {
      if (state.block) {
        const end = line.indexOf('*/', i);
        const seg = end < 0 ? line.slice(i) : line.slice(i, end + 2);
        out += tokHtml('com', seg); i += seg.length;
        if (end >= 0) state.block = false;
        continue;
      }
      const rest = line.slice(i);
      if (!isPy && rest.startsWith('//')) { out += tokHtml('com', rest); break; }
      if (isPy && rest.startsWith('#')) { out += tokHtml('com', rest); break; }
      if (!isPy && rest.startsWith('/*')) {
        const end = rest.indexOf('*/', 2);
        const seg = end < 0 ? rest : rest.slice(0, end + 2);
        out += tokHtml('com', seg); i += seg.length;
        if (end < 0) state.block = true;
        continue;
      }
      if (!isPy && line[i] === '#') { out += tokHtml('pre', rest); break; }
      if (line[i] === '"' || line[i] === "'") {
        const q = line[i]; let j = i + 1;
        while (j < line.length && line[j] !== q) { if (line[j] === '\\') j++; j++; }
        const seg = line.slice(i, Math.min(line.length, j + 1));
        out += tokHtml('str', seg); i += seg.length; continue;
      }
      const numM = rest.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[uUlLfF]?/);
      if (numM) { out += tokHtml('num', numM[0]); i += numM[0].length; continue; }
      const idM = rest.match(/^[A-Za-z_]\w*/);
      if (idM) {
        const w = idM[0];
        out += CODE_KW.has(w) ? tokHtml('kw', w) :
          (/^[A-Z]/.test(w) ? tokHtml('typ', w) : U.esc(w));
        i += w.length; continue;
      }
      out += /[{}()[\];,.<>=+\-*/%!&|^~?:]/.test(line[i]) ? tokHtml('op', line[i]) : U.esc(line[i]);
      i++;
    }
    return out;
  }
  function highlightCode(code, lang) {
    const state = { block: false };
    return String(code || '').replace(/\r\n?/g, '\n').split('\n').map((line, idx) =>
      `<div class="code-line"><span class="ln">${idx + 1}</span><span class="lc">${highlightLine(line, lang, state) || ' '}</span></div>`).join('');
  }
  function renderReader() {
    const root = document.getElementById('reader-root');
    if (!root) return;
    const r = V.reader;
    if (!r) { root.innerHTML = ''; return; }
    const isCode = r.kind === 'code';
    const d = r.data || {};
    const body = r.loading ? '<div class="reader-state"><div class="reader-spin"></div><p>正在读取题面…</p></div>'
      : r.error ? `<div class="reader-state reader-error"><p>${U.esc(r.error)}</p>
          <div class="reader-state-btns"><button class="btn sm" data-act="reader-retry">重试</button>
          <button class="btn sm secondary" data-act="reader-open-oj">在 OJ 打开原页</button></div></div>`
      : isCode ? `<div class="code-info"><span class="code-lang">${U.esc((d.lang || 'cpp').toUpperCase())}</span>
          ${d.status ? `<span class="badge ${/AC|Accepted|通过/i.test(d.status) ? 'present' : 'absent'}">${U.esc(d.status)}</span>` : ''}
          ${d.score !== '' && d.score != null ? `<span>得分 ${U.esc(d.score)}</span>` : ''}
          <span class="muted small">最新提交代码 · 可左右滑动阅读</span>
          <span class="code-font-ctl"><button type="button" class="mini-btn" data-act="reader-font" data-dir="-1" title="缩小字号">A-</button>
            <button type="button" class="mini-btn" data-act="reader-font" data-dir="1" title="放大字号">A+</button></span></div>
        <div class="code-view" style="font-size:${V.readerFont}px">${highlightCode(d.code, d.lang)}</div>`
      : `<div class="reader-content">${(d.sections || []).map(s => `<section class="reader-sec">
          <h4 class="reader-sec-t">${U.esc(s.title || '题面')}</h4>
          ${(s.blocks || []).map(b => {
            if (b.type === 'code') {
              const idx = readerSamples.push(b.text || '') - 1;
              return `<pre class="reader-sample"><button type="button" class="reader-copy-sample" data-act="reader-copy-sample" data-idx="${idx}">复制</button><code>${U.esc(b.text || '')}</code></pre>`;
            }
            if (b.type === 'image') return `<div class="reader-img-wrap"><img class="reader-img" src="${U.esc(b.src)}" alt="${U.esc(b.alt || '')}"></div>`;
            /* 题面正文：Markdown 公式（$...$ / $$...$$ 等）交给本机 KaTeX 渲染，其余按纯文本转义 */
            if (window.MDMATH && MDMATH.render) return `<div class="reader-text">${MDMATH.render(b.text || '')}</div>`;
            return `<p class="reader-text">${U.esc(b.text || '').replace(/\n/g, '<br>')}</p>`;
          }).join('')}
        </section>`).join('')}</div>`;
    root.innerHTML = `<div class="reader-view">
      <div class="reader-head">
        <button type="button" class="reader-back" data-act="reader-close" aria-label="返回">‹</button>
        <div class="reader-title">${U.esc(r.title || '')}</div>
        <div class="reader-actions">
          ${isCode && !r.loading && !r.error ? `<button type="button" class="mini-btn primary" data-act="reader-copy-code" title="复制完整代码">复制</button>` : ''}
          ${!r.loading && !r.error ? `<button type="button" class="mini-btn" data-act="reader-refresh" title="重新联网读取并更新本机缓存">刷新</button>` : ''}
          <button type="button" class="mini-btn" data-act="reader-open-oj" title="在 OJ 中打开原页面">原页</button>
        </div>
      </div>
      <div class="reader-body">${r.cacheAt && !r.loading && !r.error ? `<div class="reader-cache-line">${r.fromPack ? '题面来自共享盘离线题包（查看时无需联网临时抓取）；点右上「刷新」可联网更新' : `本机缓存于 ${U.esc(shortTime(r.cacheAt))}，重复查看不再请求网站；点右上「刷新」可联网更新`}</div>` : ''}${body}</div>
    </div>`;
    bindReader();
  }
  function bindReader() {
    if (!VIEW_ACT) return;
    document.querySelectorAll('#reader-root [data-act]').forEach(el => el.onclick = e => { e.stopPropagation(); VIEW_ACT(el); });
  }
  async function readerFail(e, fallback) {
    const msg = (e && e.message) || fallback;
    if (V.reader) { V.reader.error = msg; V.reader.loading = false; render(); }
    if (e && e.code === 'NEED_LOGIN') { U.toast('需先完成 OJ 登录验证'); try { await OJ.openLogin(); } catch (_) {} }
  }
  async function openProblemReader(el, opts = {}) {
    const hwId = String(el.dataset.hw || ''), probId = String(el.dataset.prob || ''), short = el.dataset.short || '';
    const isCourse = !!opts.course;
    if (!probId || (!hwId && !isCourse)) return;
    const key = OJ.readerCacheKey.problem(hwId, probId);
    const cached = opts.force ? null : OJ.readerCacheGet(key);
    const d = cached && cached.data;
    const titleOf = (pageTitle, fallback) => isCourse ? (pageTitle || fallback || ('题目 ' + probId))
      : (pageTitle ? (short ? short + '. ' + pageTitle : pageTitle) : (short ? short + '. 题目详情' : '题目详情'));
    V.reader = { kind: 'problem', hwId, probId, short, course: isCourse, cacheKey: key, cacheAt: cached ? cached.at : 0,
      fromPack: !!(cached && cached.src === 'pack'),
      loading: !d, error: '',
      title: titleOf(cached && d && d.title, el.dataset.title || ''),
      url: (d && d.url) || (isCourse ? OJ.urlOf.standalone(probId) : OJ.urlOf.problemDetail(hwId, probId)), data: d || null };
    render();
    if (d) return 'cache';
    try {
      const r = isCourse ? await OJ.fetchStandaloneProblem(probId) : await OJ.fetchProblemDetail(hwId, probId);
      if (!V.reader || V.reader.cacheKey !== key) return '';
      if (r && r.ok) {
        V.reader.data = { title: r.title, sections: r.sections || [], url: r.url || V.reader.url };
        V.reader.title = titleOf(r.title, el.dataset.title || '');
        V.reader.url = r.url || V.reader.url;
        V.reader.fromPack = !!r.fromPack;
        const rec = OJ.readerCacheGet(key);
        V.reader.cacheAt = rec ? rec.at : 0;
      } else {
        const e = new Error((r && r.reason) || '读取题面失败');
        if (r && (r.isLogin || r.isVerify)) e.code = 'NEED_LOGIN';
        throw e;
      }
    } catch (e) {
      const old = OJ.readerCacheGet(key);
      if (old && old.data && V.reader && V.reader.cacheKey === key) {
        V.reader.data = old.data; V.reader.cacheAt = old.at; V.reader.loading = false; V.reader.error = '';
        V.reader.fromPack = old.src === 'pack';
        V.reader.title = titleOf(old.data.title, el.dataset.title || '');
        V.reader.url = old.data.url || V.reader.url;
        render(); U.toast('联网失败，已显示本机缓存');
        return 'fallback';
      }
      await readerFail(e, '读取题面失败'); return 'error';
    }
    if (V.reader) { V.reader.loading = false; render(); }
    return 'fetch';
  }
  async function openCodeReader(el, opts = {}) {
    const hwId = String(el.dataset.hw || ''), probId = String(el.dataset.prob || '');
    const short = el.dataset.short || '', name = el.dataset.name || el.dataset.acc || '学生';
    const score = el.dataset.score || '', acc = el.dataset.acc || '';
    if (!hwId || !probId) return;
    const key = OJ.readerCacheKey.code(hwId, probId, acc);
    const cached = opts.force ? null : OJ.readerCacheGet(key);
    const d = cached && cached.data;
    V.reader = { kind: 'code', hwId, probId, short, name, score, acc, cacheKey: key, cacheAt: cached ? cached.at : 0,
      loading: !d, error: '', title: `${short ? short + ' · ' : ''}${name} 的最新提交`,
      url: (d && d.url) || '', data: d || null };
    render();
    if (d) return 'cache';
    try {
      const codeUrl = el.dataset.codeurl || '';
      const r = codeUrl
        ? await OJ.fetchCodeByUrl(codeUrl, { hwId, probId, account: acc, score, title: el.dataset.title || '' })
        : await OJ.fetchLatestCode(hwId, probId, acc, el.dataset.title || '');
      if (!V.reader || V.reader.cacheKey !== key) return '';
      if (r && r.ok) {
        V.reader.data = r;
        if (r.url) V.reader.url = r.url;
        const rec = OJ.readerCacheGet(key);
        V.reader.cacheAt = rec ? rec.at : 0;
      } else {
        const e = new Error((r && r.reason) || '读取提交代码失败');
        if (r && (r.isLogin || r.isVerify)) e.code = 'NEED_LOGIN';
        throw e;
      }
    } catch (e) {
      const old = OJ.readerCacheGet(key);
      if (old && old.data && V.reader && V.reader.cacheKey === key) {
        V.reader.data = old.data; V.reader.cacheAt = old.at; V.reader.loading = false; V.reader.error = '';
        if (old.data.url) V.reader.url = old.data.url;
        render(); U.toast('联网失败，已显示本机缓存');
        return 'fallback';
      }
      await readerFail(e, '读取提交代码失败'); return 'error';
    }
    if (V.reader) { V.reader.loading = false; render(); }
    return 'fetch';
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement('textarea'); ta.value = text;
        ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      U.toast('已复制到剪贴板');
    } catch (_) { U.toast('复制失败，请长按代码手动复制'); }
  }

  /* ---------- OJ 班级号联动 ---------- */
  /* 班级详情弹窗：班号绑定 / 重拉 / 解绑 / 姓名差异 / 每班同步记录。
   * 入口：首页签到卡顶部班级信息行，或再次点击当前班级 chip。OJ 账号管理在设置页「OJ 账号」卡。 */
  function openClassDetail() {
    const c = DB.activeClass(); if (!c) return;
    const no = String(c.ojClassNo || '');
    const bind = no ? S.ojClasses.find(b => b.id === no) : null;
    const stus = DB.classStudents(c.id);
    const hws = no ? S.ojHomeworks.filter(h => String(h.classNo) === no) : [];
    const logs = no ? S.ojSyncLogs.filter(l => String(l.classNo) === no).slice(-8).reverse() : [];
    const diffs = bind && bind.diffs ? bind.diffs.length : 0;
    const link = no ? OJ.urlOf.class(no) : '';
    const initial = (String(c.name || '').trim() || '班').slice(0, 1);
    const synced = bind && bind.lastSyncAt ? shortTime(bind.lastSyncAt) : '';
    const shInfo = (window.SHARE && SHARE.configured()) ? SHARE.info(c.id) : null;
    const logTime = ts => {
      const d = new Date(ts), t = U.today();
      const ds = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      return (ds === t ? '今天 ' : pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ') + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    };
    U.modal(`<div class="modal-hd cd-hd">
        <span class="modal-avatar cd-av">${U.esc(initial)}</span>
        <div class="cd-hd-main">
          <h3 class="cd-title${no ? ' can-copy' : ''}"${no ? ` data-act="copy-link" title="点击复制班级链接"` : ''}>${U.esc(c.name)} · 班级详情</h3>
          <div class="modal-sub">${no ? `班号 ${U.esc(no)}` : '未关联班号'} · 学生 ${stus.length} 人</div>
          ${no ? `<div class="cd-hd-link" data-act="copy-link" title="点击复制班级链接"><span class="link cd-link-v">${U.esc(link)}</span><span class="cd-copy-tag">复制</span></div>` : ''}
        </div>
      </div>
      <div class="cd-kpis">
        <div class="cd-kpi"><b>${no ? hws.length : '—'}</b><span>已同步作业</span></div>
        <button type="button" class="cd-kpi cd-kpi-btn" data-act="${no ? 'oj-sync' : 'cd-bind-open'}"${no ? ` data-id="${U.esc(no)}"` : ''} ${V.ojBusy ? 'disabled' : ''} title="${no ? '点击重新拉取：同步学生名单与作业目录' : '未关联班号，点击绑定'}">
          <b>${stus.length} 人</b>
          <em class="cd-kpi-tap">${V.ojBusy ? '拉取中…' : (no ? (synced ? U.esc(synced) : '未同步') : '未关联班号')}</em>
        </button>
      </div>
      ${V.ojMsg ? `<div class="banner cd-banner${/(失败|需要|请先)/.test(V.ojMsg) ? '' : ' info'}">${U.esc(V.ojMsg)}</div>` : ''}
      ${no && diffs ? `<div class="cd-diffs-row"><button class="btn amber sm" data-act="oj-diffs" data-id="${U.esc(no)}">姓名差异 ${diffs}</button></div>` : ''}
      ${shInfo ? `<div class="cd-card cd-share-card">
        <div class="cd-share-main">
          <button type="button" class="cd-ico cd-ico-btn" data-act="open-shared" title="打开共享班级" aria-label="打开共享班级"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SET_ICONS.share}</svg></button>
          <b>共享盘</b>
          <span class="badge ${shInfo.stored && !shInfo.dirty && !shInfo.lastError ? 'present' : (shInfo.lastError ? 'absent' : '')}">${shInfo.stored ? (shInfo.lastError ? '存入失败' : (shInfo.dirty ? '有未存入' : '已存入')) : '未存入'}</span>
          <button type="button" class="btn cd-share-btn" data-act="share-store" data-id="${U.esc(c.id)}" ${V.shareBusy ? 'disabled' : ''}>${V.shareBusy ? '存入中…' : '存云盘'}</button>
        </div>
        <div class="cd-share-desc">
          ${shInfo.lastError ? `<div class="banner cd-banner">${U.esc(shInfo.lastError)}</div>` : ''}
          <p class="cd-desc">${shInfo.stored
            ? `上次存入 ${U.esc(shortTime(shInfo.savedAt))}${shInfo.dirty ? ' · 之后本机数据有修改，需再次存云盘才会同步给其他老师' : ' · 其他老师可在「共享班级」只读查看本班签到表'}${shInfo.file ? `<br><span class="cd-share-file">文件：${U.esc(shInfo.file)}</span>` : ''}`
            : '存云盘后，其他老师可在「共享班级」只读查看本班签到表（学生档案与出勤记录）；本机数据仍保存在自己手机。'}</p>
        </div>
      </div>` : ''}
      <div class="cd-card cd-logs-card">
        <details class="set-fold cd-fold"><summary><span>最近同步记录</span><small>${logs.length ? logs.length + ' 条' : '暂无记录'}</small><i class="chev"></i></summary>
          <div class="cd-logs">${logs.length ? logs.map(l => `<div class="cd-log">
            <span class="cd-log-t">${U.esc(logTime(l.at))}</span>
            <span class="cd-log-m">班号 ${U.esc(l.classNo)} · ${U.esc(l.mode === 'auto' ? '自动同步' : l.mode)}${l.note ? ' · ' + U.esc(l.note) : ''}</span>
            <span class="badge ${l.ok ? 'present' : 'absent'}">${l.ok ? '成功' : U.esc(l.reason || '失败').slice(0, 14)}</span></div>`).join('')
            : '<div class="cd-log-empty">暂无同步记录；重新拉取班级数据后会在这里留下记录。</div>'}
          </div>
        </details>
      </div>
      <div class="modal-foot cd-foot">
        <button class="btn danger" data-act="del-class" data-id="${U.esc(c.id)}">删除班级</button>
        <button class="btn secondary" data-act="edit-class" data-id="${U.esc(c.id)}">编辑班级</button>
      </div>`,
    m => { m.querySelectorAll('[data-act]').forEach(el => el.onclick = e => { e.stopPropagation(); if (VIEW_ACT) VIEW_ACT(el); }); });
  }
  /* 拉取 / 自动同步等异步操作完成后若班级详情弹窗开着，就地刷新数据 */
  function refreshClassDetail() { if (document.querySelector('.modal [data-act="oj-sync"], .modal [data-act="cd-bind-open"]')) openClassDetail(); }

  /* 未绑定班号时：点人数信息卡弹出绑定弹窗 */
  function openClassBindDialog() {
    const c = DB.activeClass(); if (!c) return;
    U.modal(`<h3>绑定班号</h3>
      <p class="muted small">绑定班号后可拉取本班学生名单、作业与完成情况，供统计页使用；绑定会自动关联当前班级「${U.esc(c.name || '班级')}」。</p>
      <label class="label" for="cd-oj-no">班号（纯数字）</label>
      <input class="input" id="cd-oj-no" inputmode="numeric" placeholder="例如：306">
      <div class="modal-foot"><button class="btn secondary" data-no>取消</button><button class="btn" data-bind-ok ${V.ojBusy ? 'disabled' : ''}>${V.ojBusy ? '拉取中…' : '绑定并拉取数据'}</button></div>`, m => {
      m.querySelector('[data-no]').onclick = () => { U.closeModal(); openClassDetail(); };
      m.querySelector('[data-bind-ok]').onclick = async () => {
        const no = (m.querySelector('#cd-oj-no')?.value || '').trim();
        if (!/^\d+$/.test(no)) { U.toast('请填写纯数字班级号，例如 306'); return; }
        await bindOjClassNo(c, no);
        U.closeModal(); openClassDetail();
        await runOjSync(no);
      };
    });
  }
  async function bindOjClassNo(c, no) {
    const old = S.ojClasses.find(x => x.id === no);
    await DB.put('ojClasses', Object.assign({}, old || { id: no, createdAt: Date.now() }, {
      id: no, alias: (old && old.alias) || '', localClassId: c.id, updatedAt: Date.now()
    }));
    c.ojClassNo = no; await DB.put('classes', c);
    S.ui.ojClassNo = no; S.ui.ojHwId = ''; await DB.saveUi();
    await DB.log('绑定 OJ 班级', `${c.name} ← 班号 ${no}`);
  }

  /* 删除班级弹窗：合并原「解除绑定」入口（已绑定时可只解绑、保留本机数据），并列出删除影响面 */
  function openDeleteClassDialog(c) {
    const id = c.id;
    const stus = DB.classStudents(id);
    const sess = S.sessions.filter(x => x.classId === id);
    const no = String(c.ojClassNo || '');
    const bind = no ? S.ojClasses.find(b => b.id === no) : S.ojClasses.find(b => b.localClassId === id);
    const bindId = no || (bind ? String(bind.id) : '');
    const hws = bindId ? S.ojHomeworks.filter(h => String(h.classNo) === bindId) : [];
    U.modal(`<h3>删除班级</h3>
      <p class="muted">确定删除「${U.esc(c.name)}」？将连带删除：学生 ${stus.length} 人、签到课次 ${sess.length} 次（含签到与表现记录）${bindId ? `、OJ 绑定与作业快照 ${hws.length} 项` : ''}。该操作不可恢复，重要数据请先在设置页导出备份。</p>
      ${bindId ? `<div class="cd-del-unbind">
        <p class="cd-desc">只想解除班号 ${U.esc(bindId)} 的绑定？点「解除绑定」只移除 OJ 关联，已拉取的本机学生、作业与排行榜快照都会保留，班级不会被删除。</p>
        <button type="button" class="btn danger block" data-unbind>解除绑定（保留本机数据）</button>
      </div>` : ''}
      <div class="modal-foot"><button class="btn secondary" data-no>取消</button><button class="btn danger" data-yes>确认删除</button></div>`, m => {
      m.querySelector('[data-no]').onclick = U.closeModal;
      m.querySelector('[data-yes]').onclick = () => { U.closeModal(); doDeleteClass(c); };
      const ub = m.querySelector('[data-unbind]');
      if (ub) ub.onclick = async () => {
        await DB.del('ojClasses', bindId);
        const cc = S.classes.find(x => x.id === id);
        if (cc && String(cc.ojClassNo || '') === String(bindId)) { cc.ojClassNo = ''; await DB.put('classes', cc); }
        S.ui.ojClassNo = S.ojClasses[0]?.id || '';
        await DB.saveUi(); await DB.log('解除 OJ 绑定', bindId);
        V.ojMsg = ''; U.closeModal(); U.toast('已解除 OJ 绑定，本机数据已保留'); render();
      };
    });
  }
  async function doDeleteClass(c) {
    const id = c.id;
    const stus = S.students.filter(x => x.classId === id);
    const sess = S.sessions.filter(x => x.classId === id);
    const no = String(c.ojClassNo || '');
    const hws = no ? S.ojHomeworks.filter(h => String(h.classNo) === no) : [];
    const sids = new Set(sess.map(x => x.id));
    for (const x of sess) await DB.del('sessions', x.id);
    for (const x of S.attendance.filter(x => sids.has(x.sessionId))) await DB.del('attendance', x.key);
    for (const x of S.performance.filter(x => sids.has(x.sessionId))) await DB.del('performance', x.key);
    for (const x of stus) await DB.del('students', x.id);
    if (no) {
      for (const x of S.ojClasses.filter(x => x.localClassId === id || x.id === no)) await DB.del('ojClasses', x.id);
      const hwIds = new Set(hws.map(h => String(h.hwId)));
      for (const x of hws) await DB.del('ojHomeworks', x.id);
      for (const x of S.ojRanks.filter(x => String(x.classNo) === no || hwIds.has(String(x.hwId)))) await DB.del('ojRanks', x.key);
      for (const x of S.ojRankHistory.filter(x => hwIds.has(String(x.hwId)))) await DB.del('ojRankHistory', x.id);
      for (const x of S.ojMembers.filter(x => String(x.classNo) === no)) await DB.del('ojMembers', x.key);
    }
    for (const x of S.ojClasses.filter(x => x.localClassId === id)) await DB.del('ojClasses', x.id);
    if (S.shareState.some(x => x.classId === id)) await DB.del('shareState', id);
    for (const x of S.trash.filter(t => t.classId === id)) await DB.del('trash', x.id);
    await DB.del('classes', id);
    if (S.ui.activeClassId === id) {
      const next = S.classes[0];
      S.ui.activeClassId = next ? next.id : '';
      S.ui.ojClassNo = next ? String(next.ojClassNo || '') : '';
      await DB.saveUi();
    }
    V.homeMsg = ''; V.ojMsg = ''; V.statsMsg = ''; V.hwSel = ''; V.sub = null; V.sid = null;
    await DB.log('删除班级', `${c.name}（学生 ${stus.length} 人、课次 ${sess.length} 次）`);
    U.closeModal(); U.toast('班级已删除'); render();
  }

  function openOjDiffs(classNo) {
    const b = S.ojClasses.find(x => x.id === String(classNo));
    if (!b || !b.diffs || !b.diffs.length) return;
    U.modal(`<h3>${U.esc(b.id)} · 名单姓名差异（${b.diffs.length}）</h3>
      <p class="muted small">默认保留本机姓名；选择「采用网站」才会覆盖本机档案中的姓名。</p>
      ${b.diffs.map(d => `<div class="card" style="padding:10px;margin-bottom:8px" data-diff="${U.esc(d.ojUsername)}">
        <div class="row-between"><b>${U.esc(d.ojUsername)}</b><span class="muted small">OJ 账号</span></div>
        <div class="small" style="margin-top:6px">本机：${U.esc(d.localName)}　｜　网站：${U.esc(d.siteName)}</div>
        <div class="row" style="margin-top:8px">
          <button class="btn sm secondary" data-act="keep">保留本机</button>
          <button class="btn sm" data-act="use-site">采用网站</button></div>
      </div>`).join('')}
      <div class="modal-foot"><button class="btn" data-close>完成</button></div>`, m => {
      m.querySelector('[data-close]').onclick = () => { U.closeModal(); render(); };
      m.querySelectorAll('[data-diff]').forEach(box => {
        const acc = box.dataset.diff;
        box.querySelector('[data-act="keep"]').onclick = async () => { await OJ.resolveDiff(b.id, acc, false); U.closeModal(); openOjDiffs(b.id); render(); refreshClassDetail(); };
        box.querySelector('[data-act="use-site"]').onclick = async () => { await OJ.resolveDiff(b.id, acc, true); U.closeModal(); openOjDiffs(b.id); render(); refreshClassDetail(); };
      });
    });
  }

  async function runOjSync(classNo) {
    if (!OJ.isNative()) {
      V.ojMsg = '当前是浏览器预览，实际拉取需在 APK 内完成；这里可查看已同步的本机快照。';
      render(); return;
    }
    V.ojBusy = true; V.ojMsg = `正在拉取班级 ${classNo} 的学生名单与作业目录…`; render(); refreshClassDetail();
    const binding = S.ojClasses.find(c => c.id === String(classNo));
    try {
      /* 只拉班级页 + 作业列表（2 次请求）；排行榜快照交给自动同步 / 统计页，避免一次拉取 4 个请求 */
      const r = await OJ.syncClass(classNo, { localClassId: binding && binding.localClassId, fetchLatestRank: false });
      if (!r.ok) V.ojMsg = `拉取失败（${r.stage || '未知'}）：${r.reason || '请先点「账号管理 / 添加」完成验证'}`;
      else {
        V.ojMsg = `同步完成：成员 ${r.memberStat.total}（新增 ${r.memberStat.added}、按网站更新姓名 ${r.memberStat.siteNameUpdated || 0}、保留本机姓名 ${r.memberStat.localNameKept || 0}、未填姓名 ${r.memberStat.blankName || 0}、网站已无 ${r.memberStat.missing}），作业 ${r.hwStat.total} 项`;
      }
    } catch (e) {
      V.ojMsg = e.code === 'NEED_LOGIN' ? '需要完成一次 OJ 验证，点「账号管理 / 添加」登录后再拉取' : ('同步失败：' + e.message);
    } finally { V.ojBusy = false; render(); refreshClassDetail(); }
  }

  /* ---------- 导出 ---------- */
  const EXPORT_CATS = [
    ['all', '综合报表', '多 Sheet 合集：花名册、出勤统计、课堂表现、作业完成情况、综合学情'],
    ['roster', '花名册', '学生档案与联系方式（按上方脱敏选项）'],
    ['matrix', '出勤统计', '按课次列出每名学生的签到状态、到课率与异常次数'],
    ['perf', '课堂表现', '每次课的表现标签、表现分与评语'],
    ['homework', '作业完成情况', '当前 OJ 作业的得分、通过题数与排名'],
    ['comp', '综合学情', '出勤、表现分与作业情况合并的一张表'],
    ['session', '单次课签到表', '选择某一次课次，导出该次课完整签到表']
  ];
  function exCatLabel(key) { const c = EXPORT_CATS.find(x => x[0] === key); return c ? c[1] : '报表'; }
  function openExportPanel() {
    const c = DB.activeClass(); if (!c) return;
    const sessions = S.sessions.filter(s => s.classId === c.id).sort((a, b) => b.date.localeCompare(a.date) || (b.startTime || '').localeCompare(a.startTime || ''));
    const cat = EXPORT_CATS.some(x => x[0] === V.exCat) ? V.exCat : 'all';
    if (!V.exSid && sessions[0]) V.exSid = sessions[0].id;
    const picked = sessions.find(s => s.id === V.exSid) || sessions[0] || null;
    U.modal(`<h3>导出 Excel 报表</h3>
      <p class="muted small">报表自动带「授课教师：${U.esc(S.settings.teacherName)}」页眉；先选分类与范围，点底部按钮并确认后才会生成下载。</p>
      <div class="form-grid">
        <div><label class="label">开始日期</label><input class="input" type="date" id="ex-from" value="${V.from}"></div>
        <div><label class="label">结束日期</label><input class="input" type="date" id="ex-to" value="${V.to}"></div>
      </div>
      <label class="check-line"><input type="checkbox" id="ex-mask" ${S.settings.maskPhone ? 'checked' : ''}><span>联系方式脱敏显示</span></label>
      <div class="label" style="margin-top:12px">导出分类（点选只切换，不会直接下载）</div>
      <div class="ex-cat-list">${EXPORT_CATS.map(([k, name, desc]) => `<button class="ex-cat${cat === k ? ' active' : ''}" data-act="ex-cat" data-key="${k}">
        <span class="ex-cat-main"><b>${U.esc(name)}</b><small>${U.esc(desc)}</small></span>
        <span class="ex-check">${cat === k ? '✓' : ''}</span>
      </button>`).join('')}</div>
      ${cat === 'session' ? `<div class="ex-sub">
        <label class="label">选择课次</label>
        ${sessions.length ? `<select class="input" id="ex-session-id">${sessions.map(s => `<option value="${s.id}" ${picked && picked.id === s.id ? 'selected' : ''}>${s.date} ${U.esc(s.course)}（${s.status === 'finished' ? '已完成' : '进行中'}）</option>`).join('')}</select>`
          : '<div class="empty">暂无课次，请先点名</div>'}
      </div>` : ''}
      <div class="ex-picked">当前选择：<b>${U.esc(exCatLabel(cat))}</b>${cat === 'session' && picked ? ` · ${U.esc(picked.date + ' ' + picked.course)}` : ''}</div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-act="ex-download">下载所选报表</button></div>`,
    m => {
      m.querySelectorAll('[data-act]').forEach(el => el.onclick = e => { e.stopPropagation(); if (VIEW_ACT) VIEW_ACT(el); });
      const cl = m.querySelector('[data-close]'); if (cl) cl.onclick = U.closeModal;
      const sel = m.querySelector('#ex-session-id'); if (sel) sel.onchange = e => { V.exSid = e.target.value; openExportPanel(); };
    });
  }

  /* ---------- OJ 多账号凭证 UI（添加 / 切换 / 删除） ---------- */
  function ojAccountListHtml() {
    const accs = OJ.listAccounts ? OJ.listAccounts() : [];
    const active = S.settings.ojDefaultAccount || 'novice';
    if (!accs.length) return '<p class="stats-note" style="margin:4px 0 0">还没有保存的账号凭证。点「添加账号」在 OJ 登录页完成一次登录（含安全验证），之后即可随时切换，无需重复登录。</p>';
    return `<div class="oj-acc-list">${accs.map(a => `<div class="oj-acc-row${a.name === active ? ' active' : ''}">
      <button class="oj-acc-main" data-act="oj-acc-switch" data-name="${U.esc(a.name)}" title="${a.name === active ? '当前账号' : '切换到该账号（使用已保存的登录凭证）'}">
        <span class="oj-acc-mark" aria-hidden="true">${a.name === active ? '✓' : ''}</span>
        <span class="grow"><b>${U.esc(a.name)}</b>${a.name === active ? ' <span class="badge present">当前</span>' : ''}${a.updatedAt ? `<small class="muted">凭证更新 ${shortTime(a.updatedAt)}</small>` : ''}</span>
      </button>
      <button class="oj-acc-del" data-act="oj-acc-del" data-name="${U.esc(a.name)}" title="删除该账号凭证" aria-label="删除该账号凭证">删除</button>
    </div>`).join('')}</div>`;
  }
  function openOjAddAccountDialog() {
    U.modal(`<h3>添加 OJ 账号</h3>
      <p class="muted small">账号与密码会预填到 OJ 登录页，仍需你确认登录并完成安全验证。登录成功后保存凭证；密码经系统加密只存本机，仅用于下次回填，不自动提交。</p>
      <label class="label">OJ 账号名 *</label>
      <input class="input" id="oj-acc-name" placeholder="例如：novice" autocomplete="off">
      <label class="label" style="margin-top:10px">OJ 密码（选填，用于回填）</label>
      <input class="input" id="oj-acc-pass" type="password" placeholder="留空则沿用已保存密码" autocomplete="off">
      <div class="muted small pass-tip" style="margin-top:4px"></div>
      <div class="modal-foot"><button class="btn secondary" data-no>取消</button><button class="btn" data-yes>去登录并保存</button></div>`, m => {
      const go = async () => {
        const name = (m.querySelector('#oj-acc-name').value || '').trim();
        const pass = m.querySelector('#oj-acc-pass').value || '';
        if (!name) { U.toast('请填写 OJ 账号名'); return; }
        U.closeModal();
        await runAddOjAccount(name, pass);
      };
      m.querySelector('[data-no]').onclick = U.closeModal;
      m.querySelector('[data-yes]').onclick = go;
      const inp = m.querySelector('#oj-acc-name');
      inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      const pin = m.querySelector('#oj-acc-pass');
      pin.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      /* 同名账号若已加密保存密码，回填提示但不把明文带到输入框 */
      OJ.hasSavedPassword(inp.value.trim()).then(has => {
        if (has && m.isConnected) { const tip = m.querySelector('.pass-tip'); if (tip) tip.textContent = '本机已加密保存该账号密码，留空将自动回填'; }
      }).catch(() => {});
      inp.oninput = () => {
        OJ.hasSavedPassword(inp.value.trim()).then(has => {
          const tip = m.querySelector('.pass-tip');
          if (tip && m.isConnected) tip.textContent = has ? '本机已加密保存该账号密码，留空将自动回填' : '';
        }).catch(() => {});
      };
    });
  }
  async function runAddOjAccount(name, pass) {
    if (!OJ.isNative()) { U.toast('添加 OJ 账号需在 APK 内使用'); return; }
    U.toast(`正在打开 OJ 登录页（${name}），登录成功后自动保存凭证…`, 2600);
    try {
      const r = await OJ.addAccount(name, pass);
      V.ojMsg = `已保存账号 ${r.name} 并设为当前账号（凭证已保存，切换无需重复登录）`;
      if (V.tab === 'home') V.homeMsg = V.ojMsg;
      U.toast(`账号 ${r.name} 已保存并设为当前账号`);
    } catch (e) {
      const msg = e.code === 'CANCELED' ? '已取消添加账号' : ('添加账号失败：' + (e.message || e));
      U.toast(msg);
      V.ojMsg = msg;
    }
    render();
  }
  async function runSwitchOjAccount(name) {
    try {
      await OJ.switchAccount(name);
      V.ojMsg = `已切换到 OJ 账号 ${name}（直接恢复已保存的登录凭证，无需重新登录）`;
      if (V.tab === 'home') V.homeMsg = V.ojMsg;
      U.toast(`已切换到账号 ${name}`);
    } catch (e) { U.toast('切换账号失败：' + (e.message || e)); }
    render();
  }
  function runRemoveOjAccount(name, onChanged) {
    U.confirm('删除账号凭证', `确定删除账号「${name}」的登录凭证？删除后再次使用该账号需要重新登录。`, async () => {
      try {
        const r = await OJ.removeAccount(name);
        U.toast(r && r.switchedTo && r.switchedTo !== name ? `已删除账号 ${name}，已切换到 ${r.switchedTo}` : `已删除账号 ${name}`);
      } catch (e) { U.toast('删除失败：' + (e.message || e)); }
      render();
      if (onChanged) onChanged();
    }, '删除');
  }
  /* ---------- 设置 ---------- */
  const SET_ICONS = {
    teacher: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-5 6-5s6 1.7 6 5"/><path d="M16 4l4 4-7 7-4 1 1-4z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1-1"/>',
    db: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-5 6-5s6 1.7 6 5"/><path d="M16 5.5a3 3 0 0 1 0 5.5"/><path d="M18 15c2 .8 3 2.2 3 4"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
    share: '<path d="M12 16V7"/><path d="M8 11l4-4 4 4"/><path d="M20 16.5a4.5 4.5 0 0 1-2.5 4.5h-11A4.5 4.5 0 0 1 4 16.5a4.5 4.5 0 0 1 3.4-4.4"/><path d="M12 16v-5"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5z"/><path d="M8 7.5h8"/><path d="M8 11h6"/>'
  };
  function setCard(id, icon, tone, title, extra, body) {
    return `<div class="card set-card" ${id ? `id="${id}"` : ''}>
      <div class="set-hd"><span class="set-ico ${tone || ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SET_ICONS[icon] || SET_ICONS.teacher}</svg></span>
        <div class="set-hd-t"><h3 class="card-t">${title}${extra || ''}</h3></div></div>
      <div class="set-bd">${body}</div></div>`;
  }
  function renderSettings() {
    const s = S.settings, c = DB.activeClass();
    const link = s.ojClassTemplate ? (s.ojBaseUrl || '').replace(/\/$/, '') + s.ojClassTemplate.replace('{class_id}', c?.ojClassNo || '') : '';
    const ver = U.esc((window.Updater && window.Updater.localVersion) ? window.Updater.localVersion() : ((window.UPDATER_CONFIG && window.UPDATER_CONFIG.appVersion) || ''));
    const cache = OJ.readerCacheStats();
    const autoOn = s.ojAutoSync !== 0;
    const autoHint = autoOn
      ? `自动拉取新增作业，并按间隔复查进行中的作业；已截止旧作业不重复拉取${s.ojAutoSyncSummary ? ' · 上次：' + U.esc(s.ojAutoSyncSummary) : ''}`
      : '已关闭：仅手动同步作业与完成情况';
    const advInputs = `
      <label class="label">OJ 站点基址（建议 https）</label><input class="input" id="se-oj-base" value="${U.esc(s.ojBaseUrl)}" placeholder="https://st.cpolar.cn">
      <label class="label">我的班级列表模板（选班用）</label><input class="input" id="se-oj-teams" value="${U.esc(s.ojTeamsTemplate || DB.DEFAULT_SETTINGS.ojTeamsTemplate)}" placeholder="/teamsnew">
      <label class="label">班级页模板（{class_id}）</label><input class="input" id="se-oj-class" value="${U.esc(s.ojClassTemplate)}" placeholder="/teamnew/{class_id}">
      <label class="label">班级作业列表模板（{class_id} / {page}）</label><input class="input" id="se-oj-hws" value="${U.esc(s.ojClassHomeworksTemplate)}" placeholder="/teamnew/{class_id}/homeworks?page={page}">
      <label class="label">作业题目页模板（{hw_id}）</label><input class="input" id="se-oj-prob" value="${U.esc(s.ojProblemTemplate)}" placeholder="/homework/{hw_id}/problem">
      <label class="label">题面详情模板（{hw_id} / {prob_id}）</label><input class="input" id="se-oj-prob-detail" value="${U.esc(s.ojProblemDetailTemplate || DB.DEFAULT_SETTINGS.ojProblemDetailTemplate)}" placeholder="/homework/{hw_id}/problem/{prob_id}">
      <label class="label">提交记录模板（{hw_id}）</label><input class="input" id="se-oj-subs" value="${U.esc(s.ojSubmissionsTemplate || DB.DEFAULT_SETTINGS.ojSubmissionsTemplate)}" placeholder="/homework/{hw_id}/submissions">
      <label class="label">作业排行榜模板（{hw_id}）</label><input class="input" id="se-oj-rank" value="${U.esc(s.ojRankTemplate)}" placeholder="/homework/{hw_id}/ranklist">
      <label class="label">个人主页模板（{user_id}，名单缺全站 AC 时兜底读取用）</label><input class="input" id="se-oj-user" value="${U.esc(s.ojUserTemplate || DB.DEFAULT_SETTINGS.ojUserTemplate)}" placeholder="/user/{user_id}">`;
    return `<div class="settings-wrap">
    <div class="set-hero">
      <div class="set-hero-t">设置</div>
      <div class="set-hero-s">教学偏好 · OJ 联动 · 本机数据，全部保存在本机</div>
      <button type="button" class="set-hero-ver" id="set-hero-ver" title="点击检查更新">v${ver} · 点击检查更新</button>
    </div>
    ${setCard('help-card', 'book', 'teal', '使用说明', '', `
      <div class="srow">
        <div class="srow-main"><div class="srow-t">老师速查手册</div><div class="srow-s">点名 / 历史更正 / 最近删除 / 统计导出 / 班号同步 / 存云盘与常见问题</div></div>
        <button class="link-btn" data-act="open-help">打开 ›</button>
      </div>`)}
    <div class="set-group">教学设置</div>
    ${setCard('', 'teacher', '', '老师署名与偏好', '', `
      <div class="srow">
        <div class="srow-main"><div class="srow-t">教师姓名</div><div class="srow-s">署名与点名记录使用</div></div>
        <input class="input srow-in" id="se-name" value="${U.esc(s.teacherName)}" placeholder="必填">
      </div>
      <div class="srow">
        <div class="srow-main"><div class="srow-t">脱敏联系方式</div><div class="srow-s">学生列表默认隐藏中间四位</div></div>
        <button type="button" class="sw${s.maskPhone ? ' on' : ''}" id="se-mask" role="switch" aria-checked="${s.maskPhone}" aria-label="列表默认脱敏联系方式" data-sw="mask"></button>
      </div>
      <details class="set-fold" id="se-more">
        <summary><span>更多</span><small>任教科目 · 教学点 / 学校</small><i class="chev"></i></summary>
        <div class="form-grid">
          <div><label class="label">任教科目</label><input class="input" id="se-subject" value="${U.esc(s.subject)}"></div>
          <div><label class="label">教学点 / 学校</label><input class="input" id="se-site" value="${U.esc(s.site)}"></div>
        </div>
      </details>
      <div class="actrow"><button class="btn sm" data-act="save-settings">保存设置</button></div>`)}
    <div class="set-group">OJ 联动与本机档案</div>
    ${setCard('oj-acc-card', 'link', '', 'OJ 账号', '', `
      <div class="srow">
        <div class="srow-main"><div class="srow-t">OJ 账号凭证</div><div class="srow-s">当前 <b>${U.esc(s.ojDefaultAccount || 'novice')}</b> · 多账号可切换登录态，无需重复验证</div></div>
        <button class="btn secondary sm" data-act="oj-add-account">＋ 添加账号</button>
      </div>
      ${ojAccountListHtml()}
      <div class="srow">
        <div class="srow-main"><div class="srow-t">进入软件自动同步作业</div><div class="srow-s">${autoHint}</div></div>
        <button type="button" class="sw${autoOn ? ' on' : ''}" id="se-autosync" role="switch" aria-checked="${autoOn}" aria-label="进入软件自动同步作业" data-sw="ojAutoSync"></button>
      </div>
      <details class="set-fold" id="oj-adv">
        <summary><span>高级设置</span><small>站点 · 链接模板 · 班级链接示例</small><i class="chev"></i></summary>
        ${advInputs}
        ${link ? `<p class="set-hint">班级链接示例：<span class="link">${U.esc(link)}</span><button type="button" class="link-btn sm" data-act="copy-link">复制</button></p>` : ''}
        <div class="actrow"><button class="btn secondary sm" data-act="save-oj">保存 OJ 配置</button></div>
      </details>`)}
    ${setCard('oj-cache-card', 'db', 'teal', '题面与代码缓存', '', `
      <div class="srow">
        <div class="srow-main"><div class="srow-t">本机缓存</div><div class="srow-s">共 <b>${cache.total}</b> 条 · 题面 ${cache.problem} / 代码 ${cache.code} · 约 ${cache.kb} KB；重复查看不访问 OJ，阅读页「刷新」才联网更新</div></div>
        <button class="link-btn sm" data-act="cache-clear" data-kind="problem">清题面</button>
        <button class="link-btn sm" data-act="cache-clear" data-kind="code">清代码</button>
      </div>`)}
    ${setCard('', 'users', 'teal', '本机学生档案', '', `
      <div class="srow">
        <div class="srow-main"><div class="srow-t">学生名单</div><div class="srow-s">新增学生 · 导入 Excel · 导出花名册；点名页卡片也可直接编辑</div></div>
        <button class="link-btn" data-act="open-students">打开 ›</button>
      </div>`)}
    <div class="set-group">数据与软件</div>
    ${(() => {
      if (!(window.SHARE && SHARE.configured())) {
        return setCard('share-card', 'share', 'teal', '共享盘', '', `
          <div class="srow"><div class="srow-main"><div class="srow-t">未配置共享盘凭证</div><div class="srow-s">当前安装包未内置共享盘配置，共享功能不可用；单机点名与统计不受影响，请联系维护者获取新版本</div></div></div>`);
      }
      const shInfo = c ? SHARE.info(c.id) : null;
      const pending = SHARE.pendingCount();
      const pendingDesc = pending
        ? `${pending} 个班级有未存入的修改`
        : (S.classes.length ? '所有已存入班级均为最新' : '还没有班级');
      return setCard('share-card', 'share', 'teal', '共享盘', '', `
        <div class="srow">
          <div class="srow-main"><div class="srow-t">共享盘已连接</div><div class="srow-s">坚果云共享目录 · 老师共用、无需登录；存入后其他老师在「共享班级」只读查看签到表</div></div>
          <span class="badge present">已配置</span>
        </div>
        ${c ? `<div class="srow">
          <div class="srow-main"><div class="srow-t">存入当前班级</div><div class="srow-s">${U.esc(c.name || '班级')}${shInfo ? (shInfo.stored ? ` · 上次存入 ${U.esc(shortTime(shInfo.savedAt))}${shInfo.dirty ? ' · 有未存入的修改' : ''}` : ' · 尚未存入') : ''}${shInfo && shInfo.lastError ? ` · 上次失败：${U.esc(shInfo.lastError)}` : ''}</div></div>
          <button class="btn secondary sm" data-act="share-store" data-id="${U.esc(c.id)}" ${V.shareBusy ? 'disabled' : ''}>${V.shareBusy ? '存入中…' : '存云盘'}</button>
        </div>` : ''}
        <div class="srow">
          <div class="srow-main"><div class="srow-t">待存入班级</div><div class="srow-s">${U.esc(pendingDesc)}</div></div>
          <button class="btn secondary sm" data-act="share-store-all" ${pending && !V.shareBusy ? '' : 'disabled'}>${V.shareBusy ? '存入中…' : '全部存入'}</button>
        </div>
        <div class="srow">
          <div class="srow-main"><div class="srow-t">共享班级</div><div class="srow-s">只读查看团队共享盘里其他老师存入的签到表${S.sharedClasses.length ? ' · 本机已缓存 ' + S.sharedClasses.length + ' 个' : ''}</div></div>
          <button class="link-btn" data-act="open-shared">打开 ›</button>
        </div>
        <div class="srow">
          <div class="srow-main"><div class="srow-t">清空共享缓存</div><div class="srow-s">只删除本机缓存的共享班级，不影响共享盘上的文件</div></div>
          <button class="link-btn" data-act="share-clear-cache">清空</button>
        </div>`);
    })()}
    ${setCard('', 'shield', '', '备份与恢复', '', `
      <div class="srow">
        <div class="srow-main"><div class="srow-t">导出全量备份</div><div class="srow-s">上次备份：${s.lastBackupAt || '从未备份'} · 换机或升级前请先导出</div></div>
        <button class="link-btn" data-act="backup">导出</button>
      </div>
      <div class="srow">
        <div class="srow-main"><div class="srow-t">从备份恢复</div><div class="srow-s">覆盖本机当前全部数据</div></div>
        <button class="link-btn" data-act="restore">恢复</button>
      </div>
      <div class="srow danger">
        <div class="srow-main"><div class="srow-t">清空本机全部数据</div><div class="srow-s">不可撤销，请先导出备份</div></div>
        <button class="link-btn danger" data-act="wipe">清空</button>
      </div>`)}
    ${setCard('upd-card', 'refresh', '', '关于与更新', '', `
      <div class="approw">
        <span class="app-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SET_ICONS.refresh}</svg></span>
        <div class="appinfo">
          <div class="appname">云屿签到</div>
          <div class="appver">v${ver} · <span id="upd-status-text">未检查</span></div>
          <div class="appsub"><span id="upd-last-check"></span><button type="button" class="link-btn sm" id="upd-recheck" title="强制联网重新检查是否有更新版本">重新检查</button></div>
        </div>
        <button class="mini brand upd-action" type="button" id="upd-check">检查更新</button>
      </div>
      <div id="updater-body"></div>
      <details class="set-fold" id="about-fold">
        <summary><span>关于</span><small>版本形态 · 数据说明</small><i class="chev"></i></summary>
        <p class="set-hint" style="margin-top:4px">云屿签到 v${ver} · 单机版 + OJ 联动。<br>数据保存在本机 IndexedDB，不依赖后台服务器，不修改 OJ 网站数据。</p>
      </details>`)}
    </div>`;
  }

  async function syncClassFromHome(classRec) {
    const c = classRec || DB.activeClass();
    if (!c || !c.ojClassNo) { U.toast('该班级没有填写班号'); return; }
    if (!OJ.isNative()) {
      V.homeMsg = '当前是浏览器预览，实际拉取名单需在 APK 内登录 OJ 后进行；这里可查看本机已有学生。';
      render(); return;
    }
    const no = String(c.ojClassNo);
    V.ojBusy = true; V.homeMsg = `正在从 OJ 拉取班级 ${no} 的学生名单…`; render();
    let needLogin = false;
    try {
      const r = await OJ.syncClass(no, { localClassId: c.id, membersOnly: true });
      if (!r.ok) V.homeMsg = `拉取名单失败（${r.stage || '未知'}）：${r.reason || '请先完成 OJ 验证'}`;
      else {
        const s = r.memberStat;
        V.homeMsg = `名单已同步：${s.total} 人` + (s.added ? ` · 新增 ${s.added}` : '') + (s.missing ? ` · 移除 ${s.missing}` : '');
      }
    } catch (e) {
      if (e.code === 'NEED_LOGIN') {
        needLogin = true;
        V.homeMsg = `首次从 OJ 拉取需完成一次验证：已打开登录页（默认账号 ${S.settings.ojDefaultAccount || 'novice'} 已预填），完成后返回重试拉取。`;
      } else V.homeMsg = '拉取名单失败：' + e.message;
    } finally { V.ojBusy = false; render(); }
    if (needLogin) { try { await OJ.openLogin(); } catch (_) {} }
  }

  /* ---------- 班级弹窗 ---------- */
  function localClassesByNo() {
    const map = {};
    S.classes.forEach(c => { if (c.ojClassNo) map[String(c.ojClassNo)] = c; });
    return map;
  }
  function renderTeamOptions(box, teams, selectedId) {
    if (!box) return;
    if (!teams.length) {
      box.innerHTML = '<p class="muted small pick-empty">当前 OJ 账号还没有创建班级，可以直接在下方输入班号。</p>';
      return;
    }
    const locals = localClassesByNo();
    box.innerHTML = teams.map(t => {
      const added = !!locals[t.id];
      return `<button type="button" class="team-opt${t.id === selectedId ? ' active' : ''}${added ? ' added' : ''}" data-team-id="${U.esc(t.id)}" data-team-name="${U.esc(t.name)}" title="${U.esc(t.name)}（班号 ${U.esc(t.id)}）">
        <span class="team-opt-name">${U.esc(t.name)}</span>
        <span class="team-opt-id">#${U.esc(t.id)}</span>
        ${added ? '<span class="team-opt-tag">已添加</span>' : ''}
      </button>`;
    }).join('');
  }
  function classForm(c, opts = {}) {
    const s = c || {};
    const isNew = !c;
    U.modal(`<h3>${isNew ? '创建班级' : '编辑班级'}</h3>
      <label class="label">班号 *</label>
      <input class="input" id="c-oj" inputmode="numeric" placeholder="输入数字班号，例如 306" value="${U.esc(s.ojClassNo || '')}">
      <p class="muted small" style="margin:6px 0 0">保存后用默认账号 ${U.esc(S.settings.ojDefaultAccount || 'novice')} 自动拉取学生账号和姓名；首次需完成一次 OJ 验证，之后无需再登录。</p>
      ${isNew ? `<div class="pick-box">
        <div class="pick-head">
          <button type="button" class="btn secondary sm" id="c-teams-load">读取我的 OJ 班级</button>
          <span class="muted small" id="c-teams-tip">不用记班号，从当前 OJ 账号创建的班级里点选</span>
        </div>
        <div class="team-pick" id="c-teams"></div>
      </div>` : ''}
      <details class="more-opt">
        <summary>更多选项（班级名称、年级、备注）</summary>
        <label class="label">班级名称</label><input class="input" id="c-name" value="${U.esc(s.name || '')}" placeholder="可留空，默认使用 OJ 网站班级名">
        <label class="label">年级（可选）</label><input class="input" id="c-grade" value="${U.esc(s.grade || '')}">
        <label class="label">备注（可选）</label><input class="input" id="c-note" value="${U.esc(s.note || '')}">
      </details>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>${isNew ? '创建并拉取名单' : '保存'}</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      setTimeout(() => { const el = m.querySelector('#c-oj'); if (el && isNew && !opts.autoLoad) el.focus(); }, 50);
      const teamsBox = m.querySelector('#c-teams');
      const teamsBtn = m.querySelector('#c-teams-load');
      const teamsTip = m.querySelector('#c-teams-tip');
      let teamsLoaded = false;
      const loadTeams = async (force) => {
        if (!teamsBtn || !teamsBox) return;
        teamsBtn.disabled = true; teamsBtn.textContent = '读取中…';
        teamsBox.innerHTML = '<p class="muted small pick-empty">正在读取当前 OJ 账号创建的班级…</p>';
        if (teamsTip) teamsTip.textContent = '';
        try {
          if (!OJ.isNative()) throw new Error('当前是浏览器预览，读取 OJ 班级需在 APK 内使用');
          const r = await OJ.listTeams({ force: !!force });
          if (!m.isConnected) return;
          teamsLoaded = true;
          renderTeamOptions(teamsBox, r.created || [], (m.querySelector('#c-oj').value || '').trim());
          if (teamsTip) teamsTip.textContent = (r.created || []).length ? `共 ${r.created.length} 个班级，点选即填入班号` : '';
          teamsBtn.textContent = (r.created || []).length ? '刷新列表' : '重新读取';
        } catch (e) {
          if (!m.isConnected) return;
          if (e.code === 'NEED_LOGIN') {
            teamsBox.innerHTML = `<p class="pick-msg">需要先登录 OJ：已打开登录页（默认账号 ${U.esc(S.settings.ojDefaultAccount || 'novice')} 已预填），完成登录后返回，再点「重新读取」。</p>`;
            teamsBtn.textContent = '重新读取';
            try { await OJ.openLogin(); } catch (_) {}
          } else {
            teamsBox.innerHTML = `<p class="pick-msg">${U.esc(e.message || '读取失败')}</p>`;
            teamsBtn.textContent = '重试';
          }
        } finally {
          if (m.isConnected) teamsBtn.disabled = false;
        }
      };
      if (teamsBtn && teamsBox) {
        teamsBtn.onclick = () => loadTeams(teamsLoaded);
        teamsBox.onclick = async e => {
          const opt = e.target.closest('.team-opt'); if (!opt) return;
          const id = opt.dataset.teamId, tname = opt.dataset.teamName || '';
          const local = localClassesByNo()[id];
          if (local) {
            S.ui.activeClassId = local.id;
            await DB.saveUi();
            V.sub = null; V.sid = null; V.homeMsg = ''; V.ojMsg = ''; V.statsMsg = ''; V.hwSel = '';
            U.closeModal(); render(); U.toast(`已切换到「${local.name}」`);
            return;
          }
          const ojInput = m.querySelector('#c-oj');
          ojInput.value = id;
          const nameInput = m.querySelector('#c-name');
          if (nameInput && !nameInput.value.trim()) nameInput.value = tname;
          teamsBox.querySelectorAll('.team-opt').forEach(x => x.classList.toggle('active', x === opt));
          if (teamsTip) teamsTip.textContent = `已选择「${tname}」（班号 ${id}），点下方「创建并拉取名单」`;
        };
        const ojInput0 = m.querySelector('#c-oj');
        if (ojInput0) ojInput0.addEventListener('input', () => {
          teamsBox.querySelectorAll('.team-opt.active').forEach(x => { if (x.dataset.teamId !== ojInput0.value.trim()) x.classList.remove('active'); });
        });
      }
      if (opts.autoLoad && teamsBtn) {
        const det = m.querySelector('.more-opt'); /* 名称输入在折叠区，点选时需可写 */
        if (det) det.open = false;
        loadTeams(false);
      }
      m.querySelector('[data-ok]').onclick = async () => {
        const no = m.querySelector('#c-oj').value.trim();
        if (!/^\d+$/.test(no)) { U.toast('请输入纯数字班号，例如 306'); return; }
        const dup = S.classes.find(x => String(x.ojClassNo || '') === no && x.id !== (s.id || ''));
        if (dup) { U.toast(`班号 ${no} 已属于班级「${dup.name}」，请直接进入该班级`); return; }
        const customName = m.querySelector('#c-name').value.trim();
        const rec = Object.assign({}, s, {
          id: s.id || U.uid('cls'), name: customName || `班级 ${no}`, nameAuto: customName ? 0 : 1,
          grade: m.querySelector('#c-grade').value.trim(),
          ojClassNo: no, note: m.querySelector('#c-note').value.trim(), createdAt: s.createdAt || Date.now()
        });
        await DB.put('classes', rec);
        const oldB = S.ojClasses.find(x => x.id === no);
        await DB.put('ojClasses', Object.assign({}, oldB || { id: no, createdAt: Date.now() }, {
          id: no, alias: (oldB && oldB.alias) || customName || '', localClassId: rec.id, updatedAt: Date.now()
        }));
        S.ui.activeClassId = rec.id; S.ui.ojClassNo = no; await DB.saveUi();
        V.homeMsg = ''; V.ojMsg = ''; V.sub = null; V.tab = 'home'; V.hwSel = ''; V.statsMsg = '';
        DB.log(isNew ? '新建班级' : '编辑班级', `${rec.name}（班号 ${no}）`);
        U.closeModal(); U.toast('班级已保存'); render();
        if (isNew || !s.lastPulled) await syncClassFromHome(rec);
      };
    });
  }

  /* 统计页：同步作业完成情况（补缺 / 全量重拉 / 单项重拉 / 只刷新列表） */
  async function runHwSync(no, mode, onlyHwId) {
    if (!OJ.isNative()) { V.statsMsg = '当前是浏览器预览，实际同步作业与完成情况需在 APK 内进行。'; V.statsMsgOk = false; render(); return; }
    V.statsBusy = true; V.statsMsg = '准备同步…'; V.statsPct = 0; V.statsMsgOk = true; render();
    let needLogin = false;
    try {
      const r = await OJ.syncAllRanks(no, {
        mode, onlyHwId,
        onProgress: p => {
          V.statsMsg = p.label || V.statsMsg;
          if (p.phase === 'homeworks') V.statsPct = 4;
          else if (p.total) V.statsPct = Math.round(6 + 94 * (p.index - 1) / p.total);
          render();
        }
      });
      if (!r.ok) { V.statsMsg = `同步失败（${r.stage || '未知'}）：${r.reason || '读取失败'}`; V.statsMsgOk = false; }
      else {
        const failText = r.failed && r.failed.length ? `，${r.failed.length} 项失败（${r.failed.slice(0, 2).map(f => f.name).join('、')}${r.failed.length > 2 ? ' 等' : ''}）` : '';
        V.statsMsgOk = !(r.failed && r.failed.length);
        if (mode === 'list') {
          V.statsMsg = `作业列表已更新：共 ${r.hwTotal} 项` + (r.pending ? `，其中 ${r.pending} 项尚未拉取完成情况` : '，完成情况均已缓存（无需重拉）');
        } else if (mode === 'single') {
          V.statsMsg = r.synced ? '已同步本次作业：题目编号/标题与完整完成情况已更新到本机' : `本次作业同步失败${failText}`;
        } else if (mode === 'full') {
          V.statsMsg = `全量重拉完成：读取 ${r.synced}/${r.targets} 项作业的题目与完成情况${failText}`;
        } else if (r.targets === 0) {
          V.statsMsg = `作业列表共 ${r.hwTotal} 项，完成情况均已缓存，无需重复拉取`;
        } else {
          V.statsMsg = `同步完成：本次新拉取 ${r.synced}/${r.targets} 项作业的题目与完成情况${failText}`;
        }
      }
    } catch (e) {
      if (e.code === 'NEED_LOGIN') {
        needLogin = true;
        V.statsMsg = `首次同步需完成一次 OJ 验证：已打开登录页（默认账号 ${S.settings.ojDefaultAccount || 'novice'} 已预填），完成后返回再点一次同步。`;
      } else V.statsMsg = '同步失败：' + (e.message || e);
      V.statsMsgOk = false;
    } finally {
      V.statsBusy = false; V.statsPct = 0; render();
    }
    if (needLogin) { try { await OJ.openLogin(); } catch (_) {} }
  }

  /* ---------- 自动增量同步（事件驱动：冷启动 / 回前台 / 切到统计页 / 切班） ----------
   * 只在 APK 内、已初始化、开启开关且有已绑定班号的班级时运行：
   *   - launch / resume：全局限频 5 分钟；当前班拉列表，非当前班无进行中作业时列表 12 小时 TTL；
   *   - stats：切到统计页时仅复查进行中作业（15 分钟 TTL，不发列表请求，不打断已有任务）；
   *   - switch：切到某班时若该班列表超过 10 分钟未查则补查一次。
   * 请求频率由 oj.js 请求总闸统一控制（串行 / 间隔 / 日预算 / 熔断 / 失败退避）。 */
  const AUTO_SYNC_GAP = 5 * 60 * 1000;
  const AUTO_LIST_STALE = 10 * 60 * 1000;
  let autoSyncTimer = 0, statsSyncTimer = 0;
  async function runAutoSync(opts = {}) {
    const s = S.settings;
    if (!s.ojAutoSync) return { skipped: 'off' };
    if (!s.teacherName || !OJ.isNative()) return { skipped: 'env' };
    if (V.autoSyncing || V.ojBusy || V.statsBusy) return { skipped: 'busy' };
    const trigger = opts.trigger || 'launch';
    const now = Date.now();
    if (!opts.force && trigger !== 'stats' && s.ojAutoSyncAt && now - s.ojAutoSyncAt < AUTO_SYNC_GAP) return { skipped: 'throttle' };
    const list = S.classes.filter(c => c.ojClassNo);
    if (!list.length) return { skipped: 'no-class' };
    V.autoSyncing = true;
    let added = 0, refreshed = 0, failed = 0, total = 0, needLogin = false, listFailed = 0, acted = false, gateReason = '';
    const details = [];
    try {
      try { await OJ.restoreCurrentAccount(false); } catch (_) {}
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        try {
          const r = await OJ.autoSyncClass(c.ojClassNo, {
            localClassId: c.id,
            activeClass: c.id === S.ui.activeClassId,
            activeOnly: trigger === 'stats'
          });
          if (r && r.skipped === 'gate') { gateReason = r.reason || '今日自动同步已暂停'; break; }
          if (r && (r.skipped === 'idle' || r.skipped === 'list-ttl' || r.skipped === 'backoff')) continue;
          if (r && r.ok) {
            acted = true;
            total += r.hwTotal || 0; added += r.added || 0; refreshed += r.refreshed || 0;
            if (r.failed && r.failed.length) failed += r.failed.length;
            if (r.note) details.push(`${c.name}：${r.note}`);
          } else {
            acted = true; listFailed++; failed++; details.push(`${c.name}：${(r && r.reason) || '同步失败'}`);
          }
        } catch (e) {
          if (e && e.code === 'NEED_LOGIN') { needLogin = true; acted = true; failed++; details.push(`${c.name}：需要 OJ 登录验证`); break; }
          acted = true; listFailed++; failed++; details.push(`${c.name}：${(e && e.message) || '同步失败'}`);
        }
      }
    } finally { V.autoSyncing = false; }
    if (acted) { try { refreshClassDetail(); } catch (_) {} }
    if (!acted && !gateReason) return { skipped: 'idle', added: 0, refreshed: 0, failed: 0, total: 0 };
    const stamp = shortTime(Date.now()) || '刚刚';
    if (gateReason) {
      /* 触发请求总闸熔断/日预算：当天不再自动请求，只在设置页摘要里说明原因，不弹错误打断 */
      S.settings.ojAutoSyncAt = Date.now();
      S.settings.ojAutoSyncSummary = `${stamp} · 已暂停自动同步：${gateReason}`;
      try { await DB.saveSettings(); } catch (_) {}
      return { ok: false, skipped: 'gate', gate: gateReason, added, refreshed, failed, total, details };
    }
    S.settings.ojAutoSyncAt = Date.now();
    const brief = needLogin ? '需要 OJ 验证'
      : (added || refreshed || failed
        ? `${added ? '新增作业 ' + added + ' 项' : ''}${added && refreshed ? ' · ' : ''}${refreshed ? '有更新 ' + refreshed + ' 项' : ''}${(added || refreshed) && failed ? ' · ' : ''}${failed ? '失败 ' + failed + ' 项' : ''}`
        : `已是最新${total ? '（' + total + ' 项作业）' : ''}`);
    S.settings.ojAutoSyncSummary = `${stamp} · ${brief}`;
    try { await DB.saveSettings(); } catch (_) {}
    if (added || refreshed || failed) {
      const msg = needLogin ? 'OJ 自动同步：需要完成 OJ 登录验证'
        : `OJ 自动同步：${added || refreshed ? `${added ? '新增 ' + added + ' 项' : ''}${added && refreshed ? ' · ' : ''}${refreshed ? '有更新 ' + refreshed + ' 项' : ''}` : ''}${(added || refreshed) && failed ? ' · ' : ''}${failed ? '失败 ' + failed + ' 项' : ''}`;
      U.toast(msg, 3000);
    }
    /* 有新数据时静默刷新首页/统计页；用户正在弹窗、阅读页或输入时不打断 */
    if (added || refreshed || failed) {
      try {
        const busyInput = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
        if (!V.reader && !busyInput && !document.querySelector('.modal, #reader-root .reader-open')
          && (V.tab === 'home' || V.tab === 'stats')) render();
      } catch (_) {}
    }
    return { ok: !failed, added, refreshed, failed, total, listFailed, needLogin, details };
  }
  function scheduleAutoSync(delay, opts) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => { runAutoSync(opts || {}).catch(() => {}); }, delay == null ? 1500 : delay);
  }
  function scheduleStatsSync() {
    clearTimeout(statsSyncTimer);
    statsSyncTimer = setTimeout(() => { runAutoSync({ trigger: 'stats' }).catch(() => {}); }, 500);
  }

  /* 搜索框：中文输入法组合期间不重渲染，避免输入框被重建打断拼音上屏；组合结束后再筛选 */
  function bindLiveSearch(id, key) {
    const el = document.getElementById(id);
    if (!el) return;
    let composing = false;
    const apply = () => {
      const v = el.value.trim();
      if (V[key] === v) return;
      V[key] = v;
      render();
      const nq = document.getElementById(id);
      if (nq) {
        nq.focus();
        try { nq.setSelectionRange(nq.value.length, nq.value.length); } catch (_) {}
      }
    };
    el.addEventListener('compositionstart', () => { composing = true; });
    el.addEventListener('compositionend', () => {
      composing = false;
      /* 放到下一轮再筛选：等浏览器把组合文本提交完，避免同步重绘把刚上屏的字吞掉 */
      setTimeout(apply, 0);
    });
    el.addEventListener('input', e => {
      if (composing || e.isComposing) return;
      apply();
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bindView() {
    const act = async (el) => {
      if (el.dataset.cact && window.COURSE && COURSE.onAct) {
        try { await COURSE.onAct(el.dataset.cact, el); } catch (e) { U.toast('操作失败：' + (e && e.message || e)); }
        return;
      }
      const a = el.dataset.act, id = el.dataset.id;
      if (a === 'setup-save') {
        const name = $('#su-name').value.trim(); if (!name) { U.toast('请填写老师姓名'); return; }
        Object.assign(S.settings, { teacherName: name });
        await DB.saveSettings(); await DB.log('初始化', `老师署名：${name}`);
        V.tab = 'home'; V.sub = null; render();
      }
      else if (a === 'pick-class') {
        /* 再点当前班级 chip：打开班级详情（信息 / 同步记录 / 编辑 / 删除）；点其他 chip 仍是快速切换 */
        if (id && S.ui.activeClassId === id && S.classes.some(x => x.id === id)) { openClassDetail(); return; }
        S.ui.activeClassId = id; await DB.saveUi(); V.sub = null; V.sid = null; V.correctSid = ''; V.filter = 'all'; V.q = ''; V.homeMsg = ''; V.statsMsg = ''; V.hwSel = ''; render();
        /* 切到某班且其作业列表超过 10 分钟未查：补查一次（走同一自动同步限频与请求总闸） */
        const cSw = S.classes.find(x => x.id === id);
        const bSw = cSw && cSw.ojClassNo ? S.ojClasses.find(b => b.id === String(cSw.ojClassNo)) : null;
        if (bSw && S.settings.ojAutoSync && OJ.isNative() && Date.now() - (bSw.listCheckedAt || 0) > AUTO_LIST_STALE) scheduleAutoSync(700, { force: true, trigger: 'switch' });
      }
      else if (a === 'new-class') classForm(null);
      else if (a === 'pick-oj-class') classForm(null, { autoLoad: true });
      else if (a === 'pull-class') {
        const c = DB.activeClass(); if (!c) return;
        U.confirm('拉取学生名单', `将按班号 ${c.ojClassNo || ''} 的最新名单同步本班学生：新增网站新成员，网站已移除的成员同步移除，本机手改的姓名保留。`, () => { syncClassFromHome(c); }, '开始拉取');
      }
      else if (a === 'open-students') { pushNav(); V.sub = 'students'; V.stuQ = ''; render(); }
      else if (a === 'open-help') { pushNav(); V.sub = 'help'; render(); window.scrollTo(0, 0); }
      else if (a === 'help-jump') {
        const sec = document.getElementById('help-' + id);
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      else if (a === 'open-session') { pushNav(); V.sub = 'session'; V.sid = id; V.correctSid = ''; V.filter = 'all'; V.q = ''; render(); }
      else if (a === 'tap-student') {
        /* 防抖：首次点卡需异步创建课次，期间连点同一张卡会重复触发（建课后立刻被第二次点击取消） */
        if (el.dataset.busy) return;
        el.dataset.busy = '1';
        try {
          const sid = V.sid || await ensureDraftSession();
          if (!sid) return;
          const s = DB.sessionOf(sid);
          if (!s) return;
          const cur = DB.attOf(sid, id)?.status || 'unmarked';
          /* 历史记录只读：点卡片只打开只读档案弹窗（不看签到/表现编辑） */
          if (sessionLocked(s) && V.correctSid !== sid) { openStudentPerf(sid, id); return; }
          /* 点到阶段（进行中）：点卡片选中「到课」，再点取消；其它状态或已完成课次点卡片 → 该学生的上课表现（右上角「⋯」改签到状态） */
          if (s.status === 'in_progress' && cur === 'unmarked') { setStatus(sid, id, 'present', { markType: 'normal' }); return; }
          if (s.status === 'in_progress' && cur === 'present') { setStatus(sid, id, 'unmarked', { markType: 'undo' }); return; }
          openStudentPerf(sid, id);
        } finally {
          delete el.dataset.busy;
        }
      }
      else if (a === 'status-menu') {
        const sid = V.sid || await ensureDraftSession();
        if (!sid) return;
        openStatusMenu(sid, id);
      }
      else if (a === 'stat-filter') {
        const key = el.dataset.key;
        V.filter = V.filter === key ? 'all' : key;
        render();
      }
      else if (a === 'session-filter') { V.filter = el.dataset.key || 'all'; render(); }
      else if (a === 'all-present') {
        const sid = V.sid || await ensureDraftSession();
        if (!sid) return;
        const n = await markAllPresent(sid);
        U.toast(n ? `已全选：${n} 人记为到课` : '没有未标记的学生');
        render();
      }
      else if (a === 'all-cancel') {
        const sid = V.sid || await ensureDraftSession();
        if (!sid) return;
        const n = await unmarkAllPresent(sid);
        U.toast(n ? `已取消：${n} 人恢复未标记` : '没有已选「到课」的学生');
        render();
      }
      else if (a === 'finish-panel') {
        const sid = V.sid || await ensureDraftSession();
        if (!sid) return;
        openFinishPanel(sid);
      }
      else if (a === 'shot-session') openSessionShot(id);
      else if (a === 'shot-matrix') {
        const c = DB.activeClass();
        if (!c) return;
        try {
          const shot = await EX.matrixShot(c.id, { landscape: V.landscape });
          await saveShotAndWechat(shot);
        } catch (e) { U.toast('截图失败：' + (e.message || e)); }
      }
      else if (a === 'shot-attendance') {
        const c = DB.activeClass();
        if (!c) return;
        try {
          const shot = await EX.attendanceShot(c.id, { landscape: V.landscape });
          await saveShotAndWechat(shot);
        } catch (e) { U.toast('截图失败：' + (e.message || e)); }
      }
      else if (a === 'shot-hw') {
        const c = DB.activeClass();
        if (!c) return;
        try {
          const shot = await EX.homeworkShot(c.id, String(id));
          await saveShotAndWechat(shot);
        } catch (e) { U.toast('截图失败：' + (e.message || e)); }
      }
      else if (a === 'prob-expand') {
        const key = el.dataset.hw + ':' + el.dataset.prob;
        if (V.probSel === 'ALL:' + el.dataset.hw) {
          V.probClosed = Object.assign({}, V.probClosed);
          if (V.probClosed[key]) delete V.probClosed[key];
          else V.probClosed[key] = true;
          if (Object.keys(V.probClosed).length >= (V.probTotal || 0)) V.probSel = '';
        } else V.probSel = V.probSel === key ? '' : key;
        render();
      }
      else if (a === 'prob-toggle-all') {
        const hwId = String(id || el.dataset.id || '');
        if (V.probSel === 'ALL:' + hwId) { V.probSel = ''; V.probClosed = {}; }
        else {
          const h = (V.lastReport && V.lastReport.homeworks || []).find(x => String(x.hwId) === hwId);
          V.probTotal = h ? h.problems.length : 0;
          V.probSel = 'ALL:' + hwId;
          V.probClosed = {};
        }
        render();
      }
      else if (a === 'open-problem') { await openProblemReader(el); }
      else if (a === 'open-code') { await openCodeReader(el); }
      else if (a === 'reader-close') { closeReader(); }
      else if (a === 'reader-retry' || a === 'reader-refresh') {
        if (!V.reader) return;
        const r = V.reader, had = !!r.data;
        const payload = {
          dataset: { hw: r.hwId, prob: r.probId, short: r.short, name: r.name,
            acc: r.acc || (r.data && r.data.account) || '',
            codeurl: (r.data && r.data.url) || '',
            title: (r.data && r.data.title) || '' }
        };
        const res = r.kind === 'problem'
          ? await openProblemReader(payload, { force: true, course: !!r.course })
          : await openCodeReader(payload, { force: true });
        if (res === 'fetch') U.toast('已联网更新并缓存');
        else if (res === 'cache' && had && a === 'reader-refresh') U.toast('已读取本机缓存');
      }
      else if (a === 'cache-clear') {
        const kind = el.dataset.kind || '';
        const n = await OJ.readerCacheClear(kind);
        U.toast(`已清除${kind === 'problem' ? '题面' : kind === 'code' ? '代码' : ''}缓存 ${n} 条`);
        render();
      }
      else if (a === 'reader-open-oj') {
        const url = V.reader && V.reader.url;
        if (!url) { U.toast('暂无原页地址'); return; }
        try {
          const r = await OJ.openPage(url);
          if (r && r.ok === false) U.toast(r.reason || '打开原页失败');
        } catch (e) { U.toast('打开原页失败：' + (e.message || e)); }
      }
      else if (a === 'reader-copy-code') {
        const code = V.reader && V.reader.data && V.reader.data.code;
        if (code) await copyText(code);
      }
      else if (a === 'reader-copy-sample') {
        const txt = readerSamples[Number(el.dataset.idx)];
        if (txt != null) await copyText(txt);
      }
      else if (a === 'reader-font') {
        const delta = Number(el.dataset.dir) || 0;
        V.readerFont = Math.max(11, Math.min(22, V.readerFont + delta));
        renderReader();
      }
      else if (a === 'del-session') {
        const s = DB.sessionOf(id);
        if (!s) return;
        if (sessionLocked(s)) { U.toast('历史记录只读，不可删除'); return; }
        U.confirm('删除签到记录', `确定删除「${s.date} ${s.course}」的签到记录？该次已标记的签到状态与课堂表现会一并删除，可在「最近课次」底部的「最近删除」中恢复（保留 7 天）。`, async () => {
          const gone = await deleteSession(id);
          if (!gone) return;
          if (V.sid === id) V.sid = null;
          if (V.correctSid === id) V.correctSid = '';
          if (V.sub === 'session') { V.sub = null; V.filter = 'all'; V.q = ''; }
          U.toast('签到记录已删除，可在最近删除中恢复');
          render();
        }, '确认删除');
      }
      else if (a === 'trash-restore') {
        if (await restoreTrash(id)) { U.toast('已恢复签到记录'); render(); }
      }
      else if (a === 'correct-unlock') { openCorrectModal(id); }
      else if (a === 'correct-exit') {
        if (V.correctSid === id) V.correctSid = '';
        U.toast('已退出更正模式，历史记录恢复只读');
        render();
      }
      else if (a === 'new-student') studentForm(null);
      else if (a === 'edit-student') studentForm(S.students.find(x => x.id === id));
      else if (a === 'del-student') {
        const st = S.students.find(x => x.id === id);
        if (st) confirmDeleteStudent(st, false);
      }
      else if (a === 'download-template') EX.exportTemplate();
      else if (a === 'export-roster') { const c = DB.activeClass(); EX.writeBook([{ name: '花名册', ws: EX.rosterSheet(c.id) }], EX.fname('花名册', c.name)); }
      else if (a === 'import-students') {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv';
        inp.onchange = async () => {
          if (!inp.files[0]) return;
          try {
            const rows = await EX.parseStudentsFile(inp.files[0]);
            if (!rows.length) { U.toast('未解析到学生，请使用导入模板'); return; }
            const c = DB.activeClass(); let added = 0, skipped = 0;
            for (const r of rows) {
              const dup = S.students.find(x => x.classId === c.id && (x.name === r.name && ((r.phone && x.phone === r.phone) || (r.ojAccount && x.ojAccount === r.ojAccount))));
              if (dup) { skipped++; continue; }
              await DB.put('students', Object.assign({ id: U.uid('stu'), classId: c.id, status: '在读', source: 'excel_import', createdAt: Date.now() }, r, { status: ['在读', '休学', '退学', '转班'].includes(r.status) ? r.status : '在读' }));
              added++;
            }
            await DB.log('导入学生', `新增 ${added}，跳过重复 ${skipped}`);
            U.toast(`导入完成：新增 ${added}，跳过 ${skipped}`); render();
          } catch (e) { U.toast('导入失败：' + e.message); }
        };
        inp.click();
      }
      else if (a === 'stats-tab') { clearTimeout(hwJumpTimer); V.statsTab = el.dataset.key || 'attendance'; V.statsMsg = ''; if (V.landscape) setLandscape(false); render(); }
      else if (a === 'detail-landscape' || a === 'attendance-landscape') { clearTimeout(hwJumpTimer); setLandscape(true); render(); }
      else if (a === 'landscape-exit' || a === 'detail-landscape-exit') { clearTimeout(hwJumpTimer); setLandscape(false); render(); }
      else if (a === 'goto-oj') { clearTimeout(hwJumpTimer); openClassDetail(); }
      else if (a === 'hw-select') {
        V.hwSel = V.hwSel === id ? '' : id;
        V.statsMsg = '';
        render();
        if (V.hwSel) {
          const item = document.querySelector(`.hw-item[data-hw="${V.hwSel}"]`);
          if (item) item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
      else if (a === 'hw-jump') {
        clearTimeout(hwJumpTimer);
        V.hwSel = String(id);
        V.statsMsg = '';
        if (V.landscape) {
          // 先在横屏表头与整列高亮所点作业，再退回竖屏展开「课堂作业」，视觉衔接更连贯
          render();
          hwJumpTimer = setTimeout(() => {
            hwJumpTimer = 0;
            setLandscape(false);
            V.statsTab = 'homework';
            render();
            const item = document.querySelector(`.hw-item[data-hw="${id}"]`);
            if (item) item.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }, 420);
          return;
        }
        V.statsTab = 'homework';
        render();
        const item = document.querySelector(`.hw-item[data-hw="${id}"]`);
        if (item) item.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      else if (a === 'stu-hw') { openStudentHwDetail(id); }
      else if (a === 'att-stu-profile') { openStudentProfile(id); }
      else if (a === 'att-profiles') { openProfilesSummary(); }
      else if (a === 'open-shared') {
        if (!sharedCfgReady()) { U.toast('未配置共享盘凭证'); return; }
        U.closeModal();
        pushNav();
        V.sub = 'shared-list'; V.sharedMsg = ''; V.sharedMsgOk = true; V.sharedBusy = false;
        render();
        await refreshSharedList(false);
      }
      else if (a === 'shared-list-refresh') { await refreshSharedList(true); }
      else if (a === 'shared-open') { await openSharedFile(el.dataset.file || ''); }
      else if (a === 'shared-back') { V.sharedMsg = ''; V.sharedBusy = false; backFromSub('shared-list'); }
      else if (a === 'shared-refresh') { await refreshSharedView(); }
      else if (a === 'shared-shot') {
        const rec = S.sharedClasses.find(x => x.file === V.sharedFile);
        if (!rec || !rec.snapshot) { U.toast('请先打开共享班级'); return; }
        try {
          const shot = await EX.attendanceShot(null, { snap: rec.snapshot });
          await saveShotAndWechat(shot);
        } catch (e) { U.toast('截图失败：' + (e.message || e)); }
      }
      else if (a === 'shared-stu-profile') { openSharedProfile(id); }
      else if (a === 'share-store') { await doShareStore(id || (DB.activeClass() || {}).id); }
      else if (a === 'share-store-all') { await doShareStoreAll(); }
      else if (a === 'share-clear-cache') {
        U.confirm('清空共享缓存', '将删除本机缓存的共享班级数据（不影响共享盘上的文件），下次打开共享班级需重新从共享盘读取。确定继续？', async () => {
          try { await SHARE.clearCache(); U.toast('共享缓存已清空'); render(); } catch (e) { U.toast('清空失败：' + SHARE.errText(e)); }
        }, '确认清空');
      }
      else if (a === 'detail-meta-toggle') {
        V.detailCompact = !V.detailCompact;
        try { localStorage.setItem('signin_detail_compact', V.detailCompact ? '1' : '0'); } catch (_) {}
        render();
      }
      else if (a === 'hw-sync' || a === 'hw-sync-one') {
        const c = DB.activeClass();
        const no = c && c.ojClassNo ? String(c.ojClassNo) : '';
        if (!no) { U.toast('请先绑定班号'); return; }
        if (!OJ.isNative()) { V.statsMsg = '当前是浏览器预览，实际同步作业与完成情况需在 APK 内进行。'; V.statsMsgOk = false; render(); return; }
        const report = OJ.homeworkReport(no, c.id, V.hwSel);
        if (a === 'hw-sync-one') {
          const hw = report.homeworks.find(h => h.hwId === String(id));
          if (!hw) return;
          if (hw.hasSnapshot) {
            U.confirm('同步本次作业', `将联网重新读取「${hw.name}」的题目编号/标题与完整排行榜，并覆盖本机这份作业的完成情况快照（网站没更新时无需同步）。`, () => { runHwSync(no, 'single', hw.hwId); }, '确认同步');
          } else await runHwSync(no, 'single', hw.hwId);
          return;
        }
        const mode = el.dataset.mode || 'missing';
        if (mode === 'ask') {
          U.modal(`<h3>同步作业</h3>
            <p class="muted">全部 ${report.totalHw} 项作业的完成情况均已缓存。请选择本次操作：</p>
            <div class="sync-choice">
              <button type="button" class="btn sync-choice-opt" data-list><b>刷新作业列表</b><span>只更新作业目录，不改已缓存的完成情况（快）</span></button>
              <button type="button" class="btn secondary sync-choice-opt" data-full><b>全量重拉全部</b><span>联网逐项读取并覆盖全部 ${report.totalHw} 项快照：约 ${report.totalHw * 2} 次请求，每次间隔 ≥1.5 秒，比较耗时</span></button>
            </div>
            <p class="muted small" style="margin:10px 0 0">只更新某次作业，请展开该次作业点「同步」。</p>
            <div class="modal-foot"><button type="button" class="btn secondary" data-no>取消</button></div>`,
            m => {
              m.querySelector('[data-list]').onclick = () => { U.closeModal(); runHwSync(no, 'list'); };
              m.querySelector('[data-full]').onclick = () => { U.closeModal(); runHwSync(no, 'full'); };
              m.querySelector('[data-no]').onclick = U.closeModal;
            });
          return;
        }
        await runHwSync(no, mode);
      }
      else if (a === 'save-settings') {
        const name = $('#se-name').value.trim(); if (!name) { U.toast('老师姓名必填'); return; }
        Object.assign(S.settings, { teacherName: name, subject: $('#se-subject').value.trim(), site: $('#se-site').value.trim(),
          maskPhone: $('#se-mask').classList.contains('on'),
          ojAutoSync: $('#se-autosync') ? ($('#se-autosync').classList.contains('on') ? 1 : 0) : S.settings.ojAutoSync });
        await DB.saveSettings(); await DB.log('修改设置', '老师署名与偏好'); U.toast('设置已保存'); render();
      }
      else if (a === 'save-oj') {
        Object.assign(S.settings, {
          ojBaseUrl: $('#se-oj-base').value.trim() || DB.DEFAULT_SETTINGS.ojBaseUrl,
          ojTeamsTemplate: $('#se-oj-teams').value.trim() || DB.DEFAULT_SETTINGS.ojTeamsTemplate,
          ojClassTemplate: $('#se-oj-class').value.trim() || DB.DEFAULT_SETTINGS.ojClassTemplate,
          ojClassHomeworksTemplate: $('#se-oj-hws').value.trim() || DB.DEFAULT_SETTINGS.ojClassHomeworksTemplate,
          ojProblemTemplate: $('#se-oj-prob').value.trim() || DB.DEFAULT_SETTINGS.ojProblemTemplate,
          ojProblemDetailTemplate: $('#se-oj-prob-detail')?.value.trim() || DB.DEFAULT_SETTINGS.ojProblemDetailTemplate,
          ojSubmissionsTemplate: $('#se-oj-subs')?.value.trim() || DB.DEFAULT_SETTINGS.ojSubmissionsTemplate,
          ojRankTemplate: $('#se-oj-rank').value.trim() || DB.DEFAULT_SETTINGS.ojRankTemplate,
          ojUserTemplate: $('#se-oj-user')?.value.trim() || DB.DEFAULT_SETTINGS.ojUserTemplate
        });
        await DB.saveSettings(); await DB.log('修改 OJ 模板', S.settings.ojBaseUrl); U.toast('OJ 配置已保存'); render();
      }
      else if (a === 'copy-link') {
        const t = document.querySelector('.link')?.textContent;
        if (t && navigator.clipboard) { navigator.clipboard.writeText(t); U.toast('链接已复制'); }
        else U.toast('请长按链接复制');
      }
      else if (a === 'backup') EX.downloadBackup();
      else if (a === 'restore') {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.yunyusignin,.json';
        inp.onchange = () => {
          const f = inp.files[0]; if (!f) return;
          U.confirm('从备份恢复', '恢复将覆盖本机当前全部数据，确定继续？', async () => {
            try { await EX.importBackup(f); try { if (OJ && OJ.migrateUserStats) await OJ.migrateUserStats(); } catch (_) {} U.toast('恢复成功'); render(); } catch (e) { U.toast('恢复失败：' + e.message); }
          }, '确认恢复');
        };
        inp.click();
      }
      else if (a === 'wipe') {
        U.confirm('清空全部数据', '此操作不可撤销，请先导出备份！确定清空？', () => {
          U.confirm('再次确认', '真的要删除本机所有班级、学生与签到记录吗？', async () => {
            await DB.clearAll(); U.toast('已清空'); render();
          }, '确认清空');
        }, '继续');
      }
      else if (a === 'oj-add-account') openOjAddAccountDialog();
      else if (a === 'oj-acc-switch') runSwitchOjAccount(el.dataset.name);
      else if (a === 'oj-acc-del') runRemoveOjAccount(el.dataset.name);
      else if (a === 'open-class-detail') { V.ojMsg = ''; openClassDetail(); }
      else if (a === 'cd-bind-open') openClassBindDialog();
      else if (a === 'oj-sync') { if (id && /^\d+$/.test(id)) { await runOjSync(id); refreshClassDetail(); } else U.toast('请先绑定有效班级号'); }
      else if (a === 'oj-diffs') openOjDiffs(id);
      else if (a === 'edit-class') {
        const c = S.classes.find(x => x.id === id); if (!c) return;
        U.closeModal(); classForm(c);
      }
      else if (a === 'del-class') {
        const c = S.classes.find(x => x.id === id); if (!c) return;
        openDeleteClassDialog(c);
      }
      else if (a === 'open-export') openExportPanel();
      else if (a === 'ex-cat') { V.exCat = el.dataset.key || 'all'; openExportPanel(); }
      else if (a === 'ex-download') {
        const c = DB.activeClass(); if (!c) return;
        const cat = V.exCat || 'all';
        const from = $('#ex-from')?.value || ''; const to = $('#ex-to')?.value || '';
        const mask = !!$('#ex-mask')?.checked;
        V.from = from; V.to = to;
        if (from && to && from > to) { U.toast('开始日期不能晚于结束日期'); return; }
        const sid = cat === 'session' ? ($('#ex-session-id')?.value || V.exSid || '') : '';
        const s = sid ? DB.sessionOf(sid) : null;
        if (cat === 'session' && !s) { U.toast('请选择要导出的课次'); return; }
        const rangeTxt = cat === 'session' ? '' : ((from || to) ? `，日期范围 ${from || '最早'} ~ ${to || '最新'}` : '，全部日期');
        const desc = cat === 'session'
          ? `将导出「单次课签到表」：${s.date} ${s.course}`
          : `将导出「${exCatLabel(cat)}」${rangeTxt}`;
        U.confirm('确认下载报表', `${desc}，文件名含老师署名${mask ? '，联系方式脱敏' : ''}。确认生成并下载 Excel 文件？`, async () => {
          S.settings.maskPhone = mask; await DB.saveSettings();
          if (cat === 'all') EX.exportAll(c.id, from, to);
          else if (cat === 'roster') EX.writeBook([{ name: '花名册', ws: EX.rosterSheet(c.id) }], EX.fname('花名册', c.name));
          else if (cat === 'matrix') EX.writeBook([{ name: '出勤统计', ws: EX.matrixSheet(c.id, from, to) }], EX.fname('出勤统计', c.name));
          else if (cat === 'perf') EX.writeBook([{ name: '课堂表现', ws: EX.performanceSheet(c.id, from, to) }], EX.fname('课堂表现', c.name));
          else if (cat === 'homework') EX.writeBook([{ name: '作业完成情况', ws: EX.homeworkSheet(c.id) }], EX.fname('作业完成情况', c.name));
          else if (cat === 'comp') EX.writeBook([{ name: '综合学情', ws: EX.comprehensiveSheet(c.id, from, to) }], EX.fname('综合学情', c.name));
          else if (cat === 'session') EX.writeBook([{ name: '签到表', ws: EX.sessionSheet(sid) }], EX.fname('签到表', s.course));
        }, '确认下载');
      }
    };
    VIEW_ACT = act;
    document.querySelectorAll('#view [data-act], #view [data-cact], #class-bar [data-act], #landscape-root [data-act], #reader-root [data-act]')
      .forEach(el => el.onclick = e => { e.stopPropagation(); act(el); });
    bindLiveSearch('ss-q', 'q');
    bindLiveSearch('stu-q', 'stuQ');
  }

  /* 系统返回键（由 MainActivity 调用）：弹窗 → 子页 → 非首页 tab 回首页；首页需连续按两次才退出 */
  let lastBackAt = 0;
  function handleBack() {
    try {
      clearTimeout(hwJumpTimer); hwJumpTimer = 0;
      const mroot = document.getElementById('modal-root');
      if (mroot && mroot.children.length) { U.closeModal(); return 'handled'; }
      if (window.COURSE && COURSE.handleBack && COURSE.handleBack()) return 'handled';
      if (V.reader) { closeReader(); return 'handled'; }
      if (S.settings.teacherName) {
        if (V.landscape) { setLandscape(false); render(); return 'handled'; }
        if (V.sub) { backFromSub(); return 'handled'; }
        if (V.tab === 'stats' && V.statsTab === 'homework' && V.hwSel) { V.hwSel = ''; V.statsMsg = ''; render(); return 'handled'; }
        if (V.tab === 'settings' && V.tabPrev === 'course') { V.tab = 'course'; V.tabPrev = ''; V.q = ''; render(); return 'handled'; }
        if (V.tab !== 'home') { V.tab = 'home'; V.q = ''; render(); return 'handled'; }
      }
      const now = Date.now();
      if (now - lastBackAt < 2000) { lastBackAt = 0; return 'exit'; }
      lastBackAt = now;
      U.toast('再按一次返回键退出应用');
      return 'handled';
    } catch (e) { return 'exit'; }
  }
  window.__ysHandleBack = handleBack;

  /* 主页面：点名 / 统计在底栏并支持左右滑动；设置从顶栏齿轮进入，不占底栏、不参与滑动。
   * dir：1 进入右侧页（从右滑入），-1 进入左侧页 */
  /* 左右滑动只在点名 ↔ 统计之间；课程页顶部自带横向阶段标签，不参与滑动；设置不占底栏也不滑动 */
  const TAB_ORDER = ['home', 'stats'];
  const TAB_PAGES = ['home', 'stats', 'settings', 'course'];
  let tabSlideTimer = 0;
  function switchTab(tab, dir) {
    if (!TAB_PAGES.includes(tab)) return;
    if (tab === 'settings' && V.tab === 'course') V.tabPrev = 'course';
    clearNav();
    V.tab = tab; V.sub = null; V.q = ''; V.stuQ = ''; V.correctSid = '';
    render();
    const view = $('#view');
    if (view && dir) {
      clearTimeout(tabSlideTimer);
      view.classList.remove('tab-in-l', 'tab-in-r');
      void view.offsetWidth;
      view.classList.add(dir > 0 ? 'tab-in-r' : 'tab-in-l');
      tabSlideTimer = setTimeout(() => view.classList.remove('tab-in-l', 'tab-in-r'), 260);
    }
    if (V.tab === 'stats' && S.settings.ojAutoSync && OJ.isNative()) scheduleStatsSync();
    if (V.tab === 'course' && window.COURSE && COURSE.onEnter) { try { COURSE.onEnter(); } catch (_) {} }
  }

  /* 左右滑动切换主页面：只在点名 / 统计顶层生效；设置页（不占底栏）与横向滚动区（班级条/表格/题号条）、
   * 输入框、子页面、横屏视图、阅读器、弹窗内不接管；屏幕左右边缘 20px 留给系统返回手势。 */
  const SWIPE_MIN = 56;      // 最小横向位移
  const SWIPE_EDGE = 20;     // 边缘保留
  const SWIPE_MAX_MS = 700;  // 手势最长耗时
  let swipe = null;
  function swipeCanScrollX(target) {
    let el = target;
    while (el && el !== document.body && el.id !== 'view') {
      if (el.scrollWidth > el.clientWidth + 4) {
        const ox = getComputedStyle(el).overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
      }
      el = el.parentElement;
    }
    return false;
  }
  function swipeBlocked(target) {
    if (!S.settings.teacherName) return true;
    if (V.tab === 'settings' || V.tab === 'course') return true;
    if (V.sub || V.landscape || V.reader) return true;
    const mroot = document.getElementById('modal-root');
    if (mroot && mroot.children.length) return true;
    if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return true;
    return false;
  }
  const viewEl = document.getElementById('view');
  if (viewEl) {
    viewEl.addEventListener('touchstart', e => {
      swipe = null;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX < SWIPE_EDGE || t.clientX > window.innerWidth - SWIPE_EDGE) return;
      if (swipeBlocked(e.target) || swipeCanScrollX(e.target)) return;
      swipe = { x: t.clientX, y: t.clientY, at: Date.now() };
    }, { passive: true });
    viewEl.addEventListener('touchend', e => {
      const s = swipe; swipe = null;
      if (!s) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      if (Date.now() - s.at > SWIPE_MAX_MS) return;
      const dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.6) return;
      if (swipeBlocked(e.target)) return;
      const ni = TAB_ORDER.indexOf(V.tab) + (dx < 0 ? 1 : -1);
      if (ni < 0 || ni >= TAB_ORDER.length) return;
      switchTab(TAB_ORDER[ni], dx < 0 ? 1 : -1);
    }, { passive: true });
    viewEl.addEventListener('touchcancel', () => { swipe = null; }, { passive: true });
  }

  document.addEventListener('click', e => {
    const nav = e.target.closest('.nav-item'); if (nav) { switchTab(nav.dataset.tab); return; }
    /* 顶栏齿轮：进入设置；已在设置页顶层时再点一次回到点名 */
    const gear = e.target.closest('#btn-settings');
    if (gear) { switchTab(V.tab === 'settings' && !V.sub ? (V.tabPrev === 'course' ? 'course' : 'home') : 'settings'); return; }
    const badge = e.target.closest('#ver-badge, #set-hero-ver');
    if (badge) {
      if (window.Updater) Promise.resolve(window.Updater.check(false)).then(revealUpdateBanner);
      return;
    }
    /* 设置页开关（脱敏联系方式等）：只翻转自身状态，点「保存设置」时统一读取 */
    const sw = e.target.closest('.sw[data-sw]');
    if (sw) { const on = !sw.classList.contains('on'); sw.classList.toggle('on', on); sw.setAttribute('aria-checked', on ? 'true' : 'false'); return; }
    const back = e.target.closest('#btn-back'); if (back) backFromSub();
  });

  /* 系统栏安全区：Android 15+ 强制边到边，网页会顶到状态栏/手势条下方。
   * 原生按 WebView 实际位置计算被系统栏盖住的高度（已避开旧系统重复留白），写进 CSS 变量。 */
  let safeAreaTimer = 0;
  async function applySafeArea() {
    try {
      const np = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SigninNative;
      if (!np || typeof np.getSafeArea !== 'function') return;
      const r = await np.getSafeArea();
      const st = document.documentElement.style;
      st.setProperty('--safe-top', Math.max(0, Number(r && r.top) || 0) + 'px');
      st.setProperty('--safe-bottom', Math.max(0, Number(r && r.bottom) || 0) + 'px');
    } catch (_) {}
  }
  window.addEventListener('resize', () => {
    clearTimeout(safeAreaTimer);
    safeAreaTimer = setTimeout(applySafeArea, 120);
  });

  /* 软键盘适配：Android 15 边到边 / WebView 不随键盘缩放时，键盘会直接盖在弹窗上。
   * 用 visualViewport 算出被键盘占掉的高度写进 --kb：弹窗遮罩与底部面板整体抬到键盘上方
   * （原生 adjustResize 生效时 innerHeight 同步缩小，这里算出 0，不会重复抬）。 */
  let kbTimers = [];
  function keyboardHeight() {
    const vv = window.visualViewport;
    if (!vv) return 0;
    const h = Math.round(window.innerHeight - vv.height - (vv.offsetTop || 0));
    return h > 100 ? h : 0;
  }
  function applyKeyboardInset() {
    const kb = keyboardHeight();
    const st = document.documentElement.style;
    if (kb > 0) st.setProperty('--kb', kb + 'px'); else st.removeProperty('--kb');
    document.body.classList.toggle('kb-open', kb > 0);
    return kb;
  }
  function editableFocused() {
    const ae = document.activeElement;
    if (!ae || ae === document.body) return null;
    const tag = ae.tagName;
    return (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable) ? ae : null;
  }
  function scrollParentOf(el) {
    let p = el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowY)) return p;
      p = p.parentElement;
    }
    return null;
  }
  /* 把正在输入的控件滚进它的滚动容器（弹窗本体 / 底部面板 .cs-body），避免被键盘挡在下面 */
  function revealFocused() {
    const ae = editableFocused();
    if (!ae) return;
    const margin = 16;
    const sc = scrollParentOf(ae);
    const r = ae.getBoundingClientRect();
    if (sc) {
      const pr = sc.getBoundingClientRect();
      const limit = Math.min(pr.bottom, window.innerHeight - keyboardHeight()) - margin;
      if (r.bottom > limit) sc.scrollTop += (r.bottom - limit);
      else if (r.top < pr.top + margin) sc.scrollTop -= (pr.top + margin - r.top);
      return;
    }
    if (ae.closest('.modal-mask, .csheet-mask, .reader-view, .landscape-view')) return; /* 固定浮层内不滚背景页 */
    const vh = window.innerHeight - keyboardHeight();
    if (r.bottom > vh - margin - 8) window.scrollBy(0, r.bottom - (vh - margin - 8));
    else if (r.top < margin + 8) window.scrollBy(0, r.top - (margin + 8));
  }
  function onKeyboardChange() {
    requestAnimationFrame(() => {
      applyKeyboardInset();
      revealFocused();
    });
    kbTimers.forEach(t => clearTimeout(t));
    /* 键盘弹出/收起有动画，不同机型上报时机不同：几个时间点各补一次定位 */
    kbTimers = [60, 220, 420].map(ms => setTimeout(() => { applyKeyboardInset(); revealFocused(); }, ms));
  }
  function initKeyboardFit() {
    applyKeyboardInset();
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', onKeyboardChange);
      vv.addEventListener('scroll', onKeyboardChange);
    }
    window.addEventListener('resize', onKeyboardChange);
    window.addEventListener('orientationchange', () => setTimeout(onKeyboardChange, 200));
    document.addEventListener('focusin', e => {
      if (!e.target || !e.target.matches || !e.target.matches('input, textarea, select, [contenteditable="true"]')) return;
      kbTimers.forEach(t => clearTimeout(t));
      kbTimers = [80, 260, 480].map(ms => setTimeout(() => { applyKeyboardInset(); revealFocused(); }, ms));
    });
    document.addEventListener('focusout', () => { setTimeout(onKeyboardChange, 60); });
  }
  initKeyboardFit();

  DB.load().then(async () => {
    await applySafeArea();
    try { if (window.OJ && OJ.readerCacheMigrate) await OJ.readerCacheMigrate(); } catch (_) {}
    try { if (window.OJ && OJ.migrateUserStats) await OJ.migrateUserStats(); } catch (_) {}
    try { if (window.OJ && OJ.ensureCurrentAccount) await OJ.ensureCurrentAccount(); } catch (_) {}
    try { if (window.OJ && OJ.restoreCurrentAccount) await OJ.restoreCurrentAccount(false); } catch (_) {}
    try { if (window.COURSE && COURSE.init) await COURSE.init(); } catch (_) {}
    render(); if (window.Updater) window.Updater.init();
    scheduleAutoSync(1500);   // 进入软件后静默增量同步 OJ 作业（限频 5 分钟，浏览器预览自动跳过）
  })
    .catch(err => { $('#view').innerHTML = '<div class="card">数据库初始化失败：' + U.esc(err.message) + '</div>'; });
  /* 从后台回到前台也算「进入软件」：同样受 5 分钟限频保护 */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.settings.teacherName) scheduleAutoSync(800);
  });
  window.__YS = { DB, V, U, render, OJ, EX, Updater: window.Updater, runAutoSync, sessionLocked, trashList, setStatus, deleteSession, navDepth: () => NAV_STACK.length, clearNav,
    pushNav, backFromSub, switchTab, openProblemReader, course: window.COURSE,
    applyKeyboardInset, revealFocused, keyboardHeight };
})();
