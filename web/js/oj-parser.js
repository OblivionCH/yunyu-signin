/* 云屿签到 · OJ 页面解析器
 * 纯 DOM 解析，无外部依赖，可在浏览器 / Android WebView 页面上下文直接执行。
 * 用法：window.YUNYU_OJ_PARSE(mode)，mode = detect | class | class_homeworks | homework_problem | ranklist | teams
 */
(function (root) {
  const txt = el => (el ? (el.innerText || el.textContent || '') : '').replace(/\s+/g, ' ').trim();
  const findTable = pred => Array.from(document.querySelectorAll('table')).find(pred) || null;
  const headers = table => {
    const tr = table && (table.querySelector('thead tr') || table.querySelector('tr'));
    return tr ? Array.from(tr.querySelectorAll('th,td')).map(txt) : [];
  };
  const colOf = (hs, names) => {
    for (const n of names) { const i = hs.findIndex(h => h === n || h.includes(n)); if (i >= 0) return i; }
    return -1;
  };
  const pathNum = (re, path) => { const m = String(path || '').match(re); return m ? m[1] : ''; };
  const idFromHref = el => {
    const a = el && (el.matches('a[href^="/user/"]') ? el : el.querySelector('a[href^="/user/"]'));
    return a ? pathNum(/\/user\/(\d+)/, a.getAttribute('href')) : '';
  };
  const baseInfo = () => {
    const title = document.title || '';
    const url = location.href || '';
    const loggedIn = !document.getElementById('username') &&
      !/登录\s*-\s*Liuser/.test(title) &&
      !!document.querySelector('a[href^="/switch-user"], a[href="/logout"], a[href*="/switch-user?"]');
    const isVerify = /安全验证|验证中|Cerberus/i.test(title) || !!document.querySelector('.cerberus, #cerberus');
    return {
      title, url, loggedIn, isVerify,
      isLogin: !!document.getElementById('username') || /登录\s*-\s*Liuser/.test(title),
      classNo: pathNum(/\/teamnew\/(\d+)/, location.pathname),
      homeworkId: pathNum(/\/homework\/(\d+)/, location.pathname),
      pathname: location.pathname
    };
  };
  const fail = (reason, extra) => Object.assign({ ok: false, reason }, baseInfo(), extra || {});

  function detect() {
    const b = baseInfo();
    return Object.assign({ ok: true, mode: 'detect' }, b);
  }

  function parseClass() {
    const b = baseInfo();
    const table = document.querySelector('table.cls-table') ||
      findTable(t => { const h = headers(t); return colOf(h, ['姓名']) >= 0 && colOf(h, ['用户名']) >= 0; });
    if (!table) return fail('未找到班级成员表（可能无权限或页面尚未加载）');
    const hs = headers(table);
    const iName = colOf(hs, ['姓名']), iUser = colOf(hs, ['用户名']);
    const iAc = colOf(hs, ['全站 AC', 'AC']), iLast = colOf(hs, ['最近提交']), iStatus = colOf(hs, ['状态']);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td,th'));
      const rawName = txt(tds[iName]);
      const ojUsername = txt(tds[iUser]);
      if (!rawName && !ojUsername) return null;
      /* 网站没写真实姓名时，姓名列会直接显示用户名；这种情况按「未填姓名」处理，留空由老师后补 */
      const realName = rawName && rawName !== ojUsername ? rawName : '';
      return {
        name: realName, nameMissing: !realName, ojUsername, rawName,
        userId: idFromHref(tds[iName]) || idFromHref(tds[iUser]),
        ac: iAc >= 0 ? txt(tds[iAc]) : '',
        lastSubmit: iLast >= 0 ? txt(tds[iLast]) : '',
        status: iStatus >= 0 ? txt(tds[iStatus]) : ''
      };
    }).filter(Boolean);
    const className = b.title.split(' - ')[0].trim();
    return Object.assign({ ok: true, mode: 'class', className, classNo: b.classNo || pathNum(/\/teamnew\/(\d+)/, b.url), students: rows }, b);
  }

  function parseClassHomeworks() {
    const b = baseInfo();
    const table = findTable(t => colOf(headers(t), ['作业名称']) >= 0);
    if (!table) return fail('未找到班级作业列表（可能无权限）');
    const hs = headers(table);
    const iName = colOf(hs, ['作业名称']), iStart = colOf(hs, ['开始时间']),
      iEnd = colOf(hs, ['结束时间']), iDesc = colOf(hs, ['描述']);
    const homeworks = [];
    Array.from(table.querySelectorAll('tbody tr')).forEach(tr => {
      const tds = Array.from(tr.querySelectorAll('td,th'));
      const link = Array.from(tr.querySelectorAll('a')).find(a => /\/homework\/\d+/.test(a.getAttribute('href') || ''));
      if (!link) return;
      const hwId = pathNum(/\/homework\/(\d+)/, link.getAttribute('href'));
      homeworks.push({
        hwId, name: txt(link) || txt(tds[iName]),
        startTime: iStart >= 0 ? txt(tds[iStart]) : '',
        endTime: iEnd >= 0 ? txt(tds[iEnd]) : '',
        desc: iDesc >= 0 ? txt(tds[iDesc]) : ''
      });
    });
    const pages = Array.from(document.querySelectorAll('.ui.pagination.menu a[href*="page="]'))
      .map(a => Number(pathNum(/page=(\d+)/, a.getAttribute('href') || '') || 0)).filter(n => n > 0);
    const totalPages = Math.max(1, ...pages);
    const page = Number(pathNum(/page=(\d+)/, b.pathname + '?' + (location.search || '')) || 1);
    return Object.assign({ ok: true, mode: 'class_homeworks', classNo: b.classNo, page, totalPages, homeworks, className: b.title.split(' - ')[0].trim() }, b);
  }

  function parseProblem() {
    const b = baseInfo();
    const table = document.querySelector('table.desktop-problem-table') ||
      findTable(t => { const h = headers(t); return colOf(h, ['题号']) >= 0 && colOf(h, ['题目名称']) >= 0; });
    if (!table) return fail('未找到作业题目列表');
    const hs = headers(table);
    const iStatus = colOf(hs, ['状态']), iLabel = colOf(hs, ['题号']), iTitle = colOf(hs, ['题目名称']);
    const problems = Array.from(table.querySelectorAll('tbody tr')).map((tr, idx) => {
      const tds = Array.from(tr.querySelectorAll('td,th'));
      const a = Array.from(tr.querySelectorAll('a')).find(x => /\/problem\/\d+/.test(x.getAttribute('href') || ''));
      return {
        index: a ? pathNum(/\/problem\/(\d+)/, a.getAttribute('href')) : String(idx + 1),
        label: iLabel >= 0 ? txt(tds[iLabel]) : String.fromCharCode(65 + idx),
        title: iTitle >= 0 ? txt(tds[iTitle]) : txt(a),
        status: iStatus >= 0 ? txt(tds[iStatus]) : ''
      };
    });
    const hwName = b.title.replace(/\s*-\s*题目\s*-\s*Liuser's OJ\s*$/, '').trim();
    return Object.assign({ ok: true, mode: 'homework_problem', hwId: b.homeworkId, hwName, problems }, b);
  }

  function parseRanklist() {
    const b = baseInfo();
    const table = findTable(t => { const h = headers(t); return colOf(h, ['用户名']) >= 0 && colOf(h, ['总分']) >= 0; });
    if (!table) return fail('未找到排行榜（该账号可能无权限查看此作业排行榜）');
    const headRow = table.querySelector('thead tr') || table.querySelector('tr');
    const ths = Array.from(headRow.querySelectorAll('th,td'));
    const hs = ths.map(txt);
    const iRank = colOf(hs, ['#', '排名']), iUser = colOf(hs, ['用户名']), iScore = colOf(hs, ['总分']);
    const columns = [];
    ths.forEach((th, idx) => {
      const link = th.querySelector('a[href*="/problem/"]');
      if (link) columns.push({ index: idx, key: pathNum(/\/problem\/(\d+)/, link.getAttribute('href')) || String(idx), label: txt(th), href: link.getAttribute('href') });
    });
    const rows = Array.from(table.querySelectorAll('tbody tr')).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td,th'));
      if (tds.length < 3) return null;
      const userCell = tds[iUser >= 0 ? iUser : 1];
      const a = userCell.querySelector('a[href^="/user/"]');
      let name = '', ojUsername = '';
      if (a) {
        const sub = a.querySelector('div');
        ojUsername = txt(sub);
        const clone = a.cloneNode(true);
        const cd = clone.querySelector('div'); if (cd) cd.remove();
        name = txt(clone);
        if (!ojUsername) { const parts = txt(a).split(/\s+/); name = parts[0] || ''; ojUsername = parts[1] || ''; }
      } else {
        const lines = (userCell.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
        name = lines[0] || ''; ojUsername = lines[1] || '';
      }
      const scoreRaw = txt(tds[iScore >= 0 ? iScore : 2]);
      const score = scoreRaw === '' ? '' : (Number(scoreRaw.replace(/[^\d.\-]/g, '')) || 0);
      const problems = {};
      let solved = 0;
      columns.forEach(c => {
        const v = txt(tds[c.index]);
        problems[c.key] = v;
        if (v && v !== '0' && !/^-?0(\.0+)?$/.test(v)) solved++;
      });
      return {
        rank: txt(tds[iRank >= 0 ? iRank : 0]), name, ojUsername,
        userId: a ? pathNum(/\/user\/(\d+)/, a.getAttribute('href')) : '',
        score, solved, problems
      };
    }).filter(r => r && (r.ojUsername || r.name));
    const hwName = b.title.replace(/^排名\s*-\s*/, '').replace(/\s*-\s*Liuser's OJ\s*$/, '').trim();
    return Object.assign({ ok: true, mode: 'ranklist', hwId: b.homeworkId, hwName, columns, rows, userCount: rows.length }, b);
  }

  /* 班级列表页 /teamsnew：读取「我创建的组」与「我加入的组」，供建班时直接点选，免记班号。
   * 站点结构：.created-groups-wrap > a.created-group-btn[href="/teamnew/{id}"]（橙色按钮，带 edit 图标）
   *           .joined-groups-wrap  > a.joined-group-btn（包含「所有用户」/teamnew/1，已排除） */
  function parseTeams() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    const idOf = a => pathNum(/\/teamnew\/(\d+)/, a.getAttribute('href') || '');
    const toList = els => {
      const out = [];
      (els || []).forEach(a => {
        const id = idOf(a);
        if (!id || id === '1' || id === '0') return;
        const name = txt(a).replace(/^✎\s*/, '').trim();
        if (!name || out.some(x => x.id === id)) return;
        out.push({ id, name });
      });
      return out;
    };
    const createdWrap = document.querySelector('.created-groups-wrap');
    const joinedWrap = document.querySelector('.joined-groups-wrap');
    let created = toList(createdWrap ? createdWrap.querySelectorAll('a[href*="/teamnew/"]') : []);
    /* 结构变动兜底：定位标题「我创建的组」后紧邻的容器，再取其中 /teamnew/{id} 链接 */
    if (!created.length) {
      const head = Array.from(document.querySelectorAll('div, h3, h4, summary, p')).find(el => {
        if (el.children.length > 2) return false;
        return txt(el).replace(/[^\u4e00-\u9fa5]/g, '') === '我创建的组';
      });
      if (head) {
        const box = head.nextElementSibling || head.parentElement;
        if (box) created = toList(box.querySelectorAll('a[href*="/teamnew/"]'));
      }
    }
    const joined = toList(joinedWrap ? joinedWrap.querySelectorAll('a[href*="/teamnew/"]') : []);
    const bodyText = document.body ? (document.body.innerText || document.body.textContent || '') : '';
    if (!createdWrap && !created.length && !/我创建的组/.test(bodyText)) {
      return fail('未找到「我创建的组」列表（页面结构可能已更新）');
    }
    return Object.assign({ ok: true, mode: 'teams', created, joined, total: created.length }, b);
  }

  const PARSERS = { detect, class: parseClass, class_homeworks: parseClassHomeworks, homework_problem: parseProblem, ranklist: parseRanklist, teams: parseTeams };
  root.YUNYU_OJ_PARSE = function (mode) {
    try { return (PARSERS[mode] || detect)(); }
    catch (e) { return fail('解析异常：' + (e && e.message ? e.message : String(e))); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
