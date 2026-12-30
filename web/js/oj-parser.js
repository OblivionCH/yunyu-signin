/* 云屿签到 · OJ 页面解析器
 * 纯 DOM 解析，无外部依赖，可在浏览器 / Android WebView 页面上下文直接执行。
 * 用法：window.YUNYU_OJ_PARSE(mode)，mode = detect | class | class_homeworks | homework_problem | ranklist | teams
 *       | problem_detail | submission_list | submission_code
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

  /* 排行榜题分单元格里的链接直达「该得分的代码记录」，优先记下它，避免再去翻提交列表 */
  const codeLinkOf = td => {
    if (!td) return '';
    const a = td.querySelector('a[href]');
    if (a) {
      const href = String(a.getAttribute('href') || '').trim();
      const oc = String(a.getAttribute('onclick') || '');
      if (/\/submissions?\/\d+|\/code\/|showCode\s*\(|getCode\s*\(/i.test(href + ' ' + oc)) {
        const m = oc.match(/\/submissions?\/\d+/i) || oc.match(/showCode\s*\(\s*'?(\d+)/i);
        return absUrl(href || (m ? (String(m[0]).startsWith('/') ? m[0] : '/submission/' + (m[1] || '')) : ''));
      }
      if (td.querySelector('.score') || /^\s*\d+(?:\.\d+)?\s*$/.test(txt(a))) return absUrl(href);
    }
    const oc = String(td.getAttribute('onclick') || '') +
      (td.querySelector('[onclick]') ? String(td.querySelector('[onclick]').getAttribute('onclick') || '') : '');
    const m = oc.match(/\/submissions?\/\d+/i) || oc.match(/showCode\s*\(\s*'?(\d+)/i);
    if (m) return absUrl(String(m[0]).startsWith('/') ? m[0] : '/submission/' + (m[1] || ''));
    return '';
  };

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
      const problems = {}, codeLinks = {};
      let solved = 0;
      columns.forEach(c => {
        const td = tds[c.index];
        const v = txt(td);
        problems[c.key] = v;
        codeLinks[c.key] = codeLinkOf(td);
        if (v && v !== '0' && !/^-?0(\.0+)?$/.test(v)) solved++;
      });
      return {
        rank: txt(tds[iRank >= 0 ? iRank : 0]), name, ojUsername,
        userId: a ? pathNum(/\/user\/(\d+)/, a.getAttribute('href')) : '',
        score, solved, problems, codeLinks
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

  /* ---------- 题面详情：/homework/{hw}/problem/{prob} 或 /problem/{prob} ----------
   * 只取「标题 + 题面描述 / 输入格式 / 输出格式 / 样例输入 / 样例输出 / 数据范围与提示」，
   * 丢弃导航、时间/内存限制、出题人、来源、评分、样例解释、附件下载等无关内容，按固定顺序重排。 */
  const absUrl = u => {
    if (!u) return '';
    if (/^(https?:|data:)/i.test(u)) return u;
    return location.origin + (String(u).startsWith('/') ? '' : '/') + u;
  };
  const noiseEl = el => {
    const tag = (el.tagName || '').toUpperCase();
    if (/^(SCRIPT|STYLE|NOSCRIPT|NAV|FOOTER|HEADER|ASIDE|SVG|IFRAME|FORM|BUTTON)$/.test(tag)) return true;
    const cls = String(el.className || '');
    return /(^|\s)(menu|sidebar|popup|modal|footer|navbar|breadcrumb|ui secondary|ui vertical|advertisement|copy)(-btn|-code)?(\s|$)/i.test(cls);
  };
  const PROBLEM_SECTIONS = [
    { key: 'description', title: '题目描述', re: /^(题目描述|题面描述|题目|描述|题意|problem\s*(description|statement)|description|statement)$/i },
    { key: 'input', title: '输入格式', re: /^(输入格式|输入描述|输入|input(\s*format)?)$/i },
    { key: 'output', title: '输出格式', re: /^(输出格式|输出描述|输出|output(\s*format)?)$/i },
    { key: 'sampleInput', title: '样例输入', re: /^(样例输入\s*\d*|输入样例\s*\d*|样例入|sample\s*input\s*\d*)$/i },
    { key: 'sampleOutput', title: '样例输出', re: /^(样例输出\s*\d*|输出样例\s*\d*|sample\s*output\s*\d*)$/i },
    { key: 'range', title: '数据范围与提示', re: /^(数据范围与提示|数据范围|数据规模与约定|数据规模|数据说明|提示|说明|备注|约束|限制|constraints?|hint|note)$/i }
  ];
  /* 小节标题常见变体（序号、中英对照）：仍要求整行匹配，避免误伤描述正文 */
  const LOOSE_HEAD = [
    ['description', /^(?:题目描述|题面描述|题目说明|题意)(?:\s*[-—/（(]?\s*(?:description|statement|题意))?$/i],
    ['input', /^(?:输入格式|输入描述)(?:\s*[-—/（(]?\s*(?:input(?:\s*format)?))?$/i],
    ['output', /^(?:输出格式|输出描述)(?:\s*[-—/（(]?\s*(?:output(?:\s*format)?))?$/i],
    ['sampleInput', /^(?:样例输入|输入样例)\s*\d*(?:\s*[-—/（(]?\s*sample\s*input\s*\d*)?$/i],
    ['sampleOutput', /^(?:样例输出|输出样例)\s*\d*(?:\s*[-—/（(]?\s*sample\s*output\s*\d*)?$/i],
    ['range', /^(?:数据范围与提示|数据范围|数据规模与约定|数据规模|数据说明)(?:\s*[-—/（(]?\s*(?:constraints?|hint|note))?$/i]
  ];
  const SAMPLE_HEAD_RE = /^(样例|样例\s*\d+|例子|examples?|samples?)$/i;
  const SKIP_HEAD_RE = /^(注意|注意事项|样例解释\s*\d*|样例说明\s*\d*|附件下载|附件|时间限制|内存限制|来源|出题人|标签|评分|评测方式|评测说明|subtasks?|time\s*limit|memory\s*limit|source|author|tags?|explanation|download)$/i;
  const META_LINE_RE = /^(?:时间限制|内存限制|来源|出题人|标签|评分|评测方式|评测说明|难度|通过率|提交数|时间|内存)\s*[:：]/i;
  const normHead = s => String(s || '').replace(/^[#*【\[\s]+|[\]】*:：\s]+$/g, '')
    .replace(/^(?:[一二三四五六七八九十\d]+[、.．)）]\s*)+/, '').replace(/\s+/g, ' ').trim();
  const matchSection = (s, isHeading) => {
    const h = normHead(s);
    if (!h || h.length > 40) return null;
    if (META_LINE_RE.test(h)) return 'skip';
    for (const sec of PROBLEM_SECTIONS) if (sec.re.test(h)) return sec.key;
    for (const [key, re] of LOOSE_HEAD) if (re.test(h)) return key;
    if (SAMPLE_HEAD_RE.test(h)) return 'sample';
    if (isHeading || (SKIP_HEAD_RE.test(h) && !/[。；，,.!?！？]/.test(h))) return 'skip';
    return null;
  };
  const cleanCode = s => String(s || '').replace(/\r\n?/g, '\n').split('\n')
    .map(line => line.replace(/^\s*复制\s*/, '').trimEnd())
    .filter(line => line.trim() !== '复制').join('\n').trim();
  const cleanText = s => String(s || '').replace(/\u00a0/g, ' ').replace(/^\s*复制\s*/, '').trim();
  const cleanTitle = s => String(s || '')
    .replace(/^#\d+\.\s*/, '')
    .replace(/\s*-\s*Liuser'?s\s*OJ\s*$/i, '')
    .replace(/[\s\u3000]+(入门|普及[−\-]?|提高|省选|NOI|IOI|特级|简单|中等|困难)$/, '')
    .trim();

  function parseProblemDetail() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    const bodyClone = document.body ? document.body.cloneNode(true) : null;
    if (!bodyClone) return fail('题面页面尚未加载');
    const candidates = ['#problem-content', '.problem-content', '.problem-detail', '#problem', '.problem-statement',
      '.ui.main.container', '#main-container', '.oj-content-wrap', '.content', 'main', 'article'];
    let rootEl = null;
    for (const sel of candidates) {
      const found = bodyClone.querySelector(sel);
      if (found && (found.innerText || found.textContent || '').trim().length > 40) { rootEl = found; break; }
    }
    if (!rootEl) {
      const divs = Array.from(bodyClone.querySelectorAll('div, section')).filter(d => !noiseEl(d));
      rootEl = divs.sort((a, c) => (c.innerText || c.textContent || '').length - (a.innerText || a.textContent || '').length)[0] || bodyClone;
    }
    const h1 = rootEl.querySelector('h1, h2, h3');
    let titleText = '';
    if (h1) {
      const c = h1.cloneNode(true);
      c.querySelectorAll('.ui.label, .label, small, .tag').forEach(x => x.remove());
      titleText = txt(c);
    }
    const title = cleanTitle(titleText || b.title.replace(/\s*-\s*Liuser's OJ\s*$/i, '').trim()) || '题目详情';
    const buckets = {};
    PROBLEM_SECTIONS.forEach(s => { buckets[s.key] = []; });
    /* 题名之后若没有可识别的「题目描述」小节标题，正文默认归入描述，避免整段漏掉 */
    let curKey = 'description', inSample = 0, seenTitle = false;
    const push = (block, forceKey) => {
      const k = forceKey || curKey;
      if (!k || !buckets[k]) return;
      const list = buckets[k];
      const last = list[list.length - 1];
      if (block.type === 'text' && last && last.type === 'text') { last.text = (last.text + '\n' + block.text).trim(); return; }
      if (block.type === 'code' && last && last.type === 'code') { last.text = (last.text + '\n' + block.text).trim(); return; }
      list.push(block);
    };
    const walk = node => {
      for (const el of Array.from(node.children || [])) {
        if (noiseEl(el)) continue;
        const tag = (el.tagName || '').toUpperCase();
        if (/^H[1-5]$/.test(tag)) {
          if (tag === 'H1' && !seenTitle) { seenTitle = true; curKey = 'description'; inSample = 0; continue; }
          const m = matchSection(txt(el), true);
          if (m === 'sample') { curKey = ''; inSample = 1; }
          else if (m && m !== 'skip') { curKey = m; inSample = 0; }
          else if (m === 'skip' || curKey !== 'description') { curKey = ''; inSample = 0; }
          continue;
        }
        if (tag === 'P' || tag === 'DIV' || tag === 'STRONG' || tag === 'B' || tag === 'SPAN') {
          if (!el.querySelector('pre, img, table, h1, h2, h3, h4, h5')) {
            const t = txt(el);
            const label = (tag === 'P' || tag === 'DIV') ? txt(el.querySelector('strong, b')) : '';
            const m = (label && matchSection(label, false)) || (t.length <= 30 ? matchSection(t, false) : null);
            if (m === 'sample') { curKey = ''; inSample = 1; continue; }
            if (m && m !== 'skip') { curKey = m; inSample = 0; continue; }
            if (m === 'skip') { curKey = ''; inSample = 0; continue; }
            if (META_LINE_RE.test(normHead(t))) continue;   /* 只跳过元信息行，不影响后续描述归属 */
          }
        }
        if (tag === 'PRE') {
          const code = cleanCode(el.innerText || el.textContent || '');
          if (code) {
            if (curKey === 'sampleInput' || curKey === 'sampleOutput') push({ type: 'code', text: code });
            else if (inSample) { push({ type: 'code', text: code }, inSample === 1 ? 'sampleInput' : 'sampleOutput'); inSample++; }
            else push({ type: 'code', text: code });
          }
          continue;
        }
        if (tag === 'IMG') {
          const src = absUrl(el.getAttribute('src'));
          const small = (Number(el.getAttribute('width')) || 999) < 40 || (Number(el.getAttribute('height')) || 999) < 40;
          if (src && !small) push({ type: 'image', src });
          continue;
        }
        if (tag === 'TABLE') {
          const t = Array.from(el.querySelectorAll('tr')).map(tr => Array.from(tr.querySelectorAll('th,td')).map(txt).join('  ')).filter(Boolean).join('\n');
          if (t) push({ type: 'text', text: t });
          continue;
        }
        if (el.querySelector('pre, img, h1, h2, h3, h4, h5, table, .ui.segment, .ui.grid')) { walk(el); continue; }
        const raw = cleanText((el.innerText || el.textContent || '').replace(/\u00a0/g, ' '));
        if (raw && raw !== '复制' && !META_LINE_RE.test(normHead(raw)) && !/^[\w.\-]+\.(in|out|ans)$/i.test(raw)) push({ type: 'text', text: raw });
      }
    };
    walk(rootEl);
    const clean = PROBLEM_SECTIONS
      .map(s => ({ key: s.key, title: s.title, blocks: (buckets[s.key] || []).filter(x => (x.type === 'image' ? x.src : (x.text || '').trim()).length > 0) }))
      .filter(s => s.blocks.length);
    if (!clean.length) return fail('未找到题面内容，可点「在 OJ 打开」查看原页');
    return Object.assign({}, b, { ok: true, mode: 'problem_detail', title, hwId: b.homeworkId,
      probId: pathNum(/\/problem\/(\d+)$/, b.pathname), sections: clean });
  }

  /* ---------- 提交列表：筛出某账号某题的最新提交 ---------- */
  function parseSubmissionList() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    const table = findTable(t => {
      const h = headers(t);
      return (colOf(h, ['提交者', '用户名', '提交人']) >= 0 || colOf(h, ['状态', '结果']) >= 0) &&
        (colOf(h, ['题目', '题号', '程序']) >= 0 || t.querySelector('a[href*="/submission"]'));
    });
    if (!table) return fail('未找到提交记录表');
    const hs = headers(table);
    const iUser = colOf(hs, ['提交者', '用户名', '提交人']);
    const iProb = colOf(hs, ['题目', '题号', '程序']);
    const iStatus = colOf(hs, ['状态', '结果']);
    const iScore = colOf(hs, ['得分', '分数', '总分']);
    const iTime = colOf(hs, ['时间', '提交时间']);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map(tr => {
      const tds = Array.from(tr.querySelectorAll('td,th'));
      const allA = Array.from(tr.querySelectorAll('a'));
      const userA = allA.find(a => /\/user\/\d+/.test(a.getAttribute('href') || ''));
      const probA = allA.find(a => /\/problem\/\d+/.test(a.getAttribute('href') || ''));
      const codeA = allA.find(a => /\/submissions?\/\d+|代码|详情|查看/.test((a.getAttribute('href') || '') + txt(a)));
      const onclick = tr.getAttribute('onclick') || (codeA && codeA.getAttribute('onclick')) || '';
      const codeId = pathNum(/\/submissions?\/(\d+)/, (codeA && codeA.getAttribute('href')) || onclick) || pathNum(/showCode\(\s*'??(\d+)/, onclick);
      const codeHref = (codeA && /\/submissions?\/\d+/.test(codeA.getAttribute('href') || '') && codeA.getAttribute('href')) ||
        (codeId ? '/submission/' + codeId : '');
      const rawCode = tr.querySelector('pre, code, textarea') ? txt(tr.querySelector('pre, code, textarea')) : '';
      return {
        id: codeId,
        account: userA ? txt(userA.querySelector('div') || userA).trim() : '',
        userId: userA ? pathNum(/\/user\/(\d+)/, userA.getAttribute('href')) : '',
        username: userA ? txt(userA.querySelector('div') || userA).trim() : '',
        userText: iUser >= 0 && tds[iUser] ? txt(tds[iUser]) : '',
        probId: probA ? pathNum(/\/problem\/(\d+)/, probA.getAttribute('href')) : '',
        probText: iProb >= 0 && tds[iProb] ? txt(tds[iProb]) : '',
        status: iStatus >= 0 && tds[iStatus] ? txt(tds[iStatus]) : '',
        score: iScore >= 0 && tds[iScore] ? txt(tds[iScore]) : '',
        time: iTime >= 0 && tds[iTime] ? txt(tds[iTime]) : '',
        codeUrl: codeHref ? absUrl(codeHref) : '',
        code: rawCode
      };
    }).filter(r => r.username || r.userText);
    /* 用户名单元格常见格式：「姓名 novice」，账号是最后一个英文/数字词 */
    rows.forEach(r => {
      if (!r.account) {
        const parts = (r.userText || r.username || '').split(/\s+/).filter(Boolean);
        r.account = parts.length > 1 ? parts[parts.length - 1] : (parts[0] || '');
      }
    });
    return Object.assign({ ok: true, mode: 'submission_list', rows, count: rows.length }, b);
  }

  /* ---------- 提交详情：提取源代码（只取代码容器，去掉「复制」按钮与行号槽） ---------- */
  function parseSubmissionCode() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    const groups = [
      'pre code, pre, textarea, [data-code], .CodeMirror-code, .hljs',
      'code'
    ];
    let best = '', lang = '';
    for (const sel of groups) {
      const nodes = Array.from(document.querySelectorAll(sel));
      nodes.forEach(el => {
        let t = el.hasAttribute('data-code') ? el.getAttribute('data-code') :
          (el.tagName === 'TEXTAREA' ? el.value : (el.innerText || el.textContent || ''));
        t = cleanCode(t);
        if (el.classList && /CodeMirror-code/.test(el.className)) {
          t = t.split('\n').map(line => line.replace(/^\s*\d+\s+/, '')).join('\n');
        }
        if (t.length > best.length) {
          best = t;
          const cls = String(el.className || '') + ' ' + String((el.parentElement && el.parentElement.className) || '');
          const m = cls.match(/(?:language-|lang-|\b)(c\+\+|cpp|cc|c|python3?|py|java|pascal|rust|javascript|js)\b/i);
          if (m) lang = m[1].toLowerCase();
        }
      });
      if (best) break;
    }
    if (!best) return fail('未找到提交代码区域，可点「在 OJ 打开」查看原页');
    if (!lang) lang = /^\s*#include\b/m.test(best) ? 'cpp' : (/^\s*(def|import)\s/m.test(best) ? 'python' : 'cpp');
    const bodyText = (document.body.innerText || '').slice(0, 3000);
    const statusM = bodyText.match(/(Accepted|AC|通过|Wrong Answer|WA|答案错误|Compile Error|CE|编译错误|TLE|超时|MLE|RE|部分正确|Partial)\b/i);
    const scoreM = bodyText.match(/(?:得分|分数|总分)\s*[:：]?\s*(\d+(?:\.\d+)?)/);
    return Object.assign({ ok: true, mode: 'submission_code', code: best, lang,
      status: statusM ? statusM[1] : '', score: scoreM ? scoreM[1] : '' }, b);
  }

  /* ---------- OJ 个人主页：全站通过题数 ----------
   * 该数据是账号在整个 OJ 站点累计通过的题目数，只能向 OJ 读取，不能由本机已拉取的作业快照推算。
   * 真实页面（Liuser's OJ /user/{id}）有两处给出：内嵌脚本对象 user = {...,"ac_num":1781,...}（最稳）
   * 与卡片文案「已通过 1781 题」；页面上的「统计」饼图是提交评测结果分布（AC/WA/RE…），与通过题数无关，不取。
   * 解析优先级：脚本对象 ac_num > 成对文案 > 标签+数值块 > 整页文本兜底，均未识别返回失败不猜。 */
  function parseUserProfile() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    const bodyText = (document.body ? (document.body.innerText || document.body.textContent || '') : '').replace(/\u00a0/g, ' ');
    const compact = bodyText.replace(/\s+/g, ' ').trim();
    let passed = null;
    const raw = [];
    const take = (n, src) => {
      if (n == null || !/^\d+$/.test(String(n).trim())) return;
      if (passed == null) passed = Number(n);
      if (raw.length < 4) raw.push((src || '') + ':' + n);
    };
    /* 1) 内嵌脚本对象：user = {"id":863,...,"ac_num":1781,"submit_num":3870,...} */
    try {
      const scripts = Array.from(document.scripts || []).map(x => x.textContent || '').join('\n');
      const whole = scripts || (document.documentElement ? (document.documentElement.innerHTML || '') : '');
      const ui = whole.search(/\buser\s*=\s*\{/);
      if (ui >= 0) {
        const chunk = whole.slice(ui, ui + 6000);
        const am = chunk.match(/"ac_num"\s*:\s*(\d+)/) || chunk.match(/\bac_num\s*[:=]\s*(\d+)/);
        if (am) take(am[1], 'ac_num');
      }
    } catch (_) {}
    /* 2) 成对文案（旧版 / 其他页面版式）：「全站通过 / 尝试：68 / 120」「通过 58 / 尝试 120」 */
    if (passed == null) {
      const pairRes = [
        /(?:全站|累计)?\s*(?:通过(?:题目数?|题数)?|AC(?:题目数?|题数)?)\s*[:：]?\s*(\d+)\s*(?:题)?\s*(?:[/／|｜]|·)\s*(?:总?尝试(?:题目数?|题数)?|已尝试|尝试)\s*[:：]?\s*(\d+)/,
        /(?:全站)?\s*通过\s*[/／]\s*(?:总?尝试|尝试)\s*[:：]?\s*(\d+)\s*[/／]\s*(\d+)/,
        /(\d+)\s*[/／]\s*(\d+)\s*(?:题)?\s*(?:通过|AC)\s*[/／·|]\s*(?:总?尝试|尝试)/
      ];
      for (const re of pairRes) { const m = compact.match(re); if (m) { take(m[1], 'pair'); break; } }
    }
    /* 3) 标签 + 数值块（Semantic UI .statistic 等）：「全站通过」在数值旁边，且同一块里没有「尝试 / 提交」 */
    if (passed == null && document.body) {
      const labelKind = t => {
        const s = String(t || '').replace(/\s+/g, '');
        return /^(全站|累计)?(通过(题目数?|题数|数)?|已通过(题目)?|全站AC(数|题数)?|AC数)$/i.test(s);
      };
      let n = 0;
      for (const el of document.body.querySelectorAll('*')) {
        if (++n > 6000) break;
        if (el.children.length > 2) continue;
        const t = (el.textContent || '').replace(/\s+/g, '').trim();
        if (!t || t.length > 16 || !labelKind(t)) continue;
        const scope = (el.parentElement ? (el.parentElement.textContent || '') : '').replace(/\s+/g, ' ');
        if (/(尝试|提交)/.test(scope)) continue;
        const vals = scope.match(/\d+/g) || [];
        if (vals.length === 1) { take(vals[0], 'block'); break; }
      }
    }
    /* 4) 整页文本兜底：只在带明确统计口径的文案后取数，避免误抓提交记录里的普通数字 */
    if (passed == null) {
      const reP = [
        /已通过\s*(?:了)?\s*(\d+)\s*题/,
        /(?:全站|累计)\s*(?:通过|AC)(?:题目数?|题数|数)?\s*[:：]?\s*(\d+)/,
        /已?通过(?:题目数?|题数|题目)\s*[:：]?\s*(\d+)/,
        /通过数量\s*[:：]?\s*(\d+)/,
        /(?:^|[\s　])通过\s*[:：]\s*(\d+)/,
        /Passed\s*[:：]?\s*(\d+)/i
      ];
      for (const re of reP) { const m = compact.match(re); if (m) { take(m[1], 'text'); break; } }
    }
    if (passed == null) return fail('未从 OJ 个人主页解析出全站通过题数');
    return Object.assign({}, b, { ok: true, mode: 'user_profile', passed, raw: raw.join(' | ') });
  }

  const PARSERS = { detect, class: parseClass, class_homeworks: parseClassHomeworks, homework_problem: parseProblem,
    ranklist: parseRanklist, teams: parseTeams, problem_detail: parseProblemDetail,
    submission_list: parseSubmissionList, submission_code: parseSubmissionCode, user_profile: parseUserProfile };
  root.YUNYU_OJ_PARSE = function (mode) {
    try { return (PARSERS[mode] || detect)(); }
    catch (e) { return fail('解析异常：' + (e && e.message ? e.message : String(e))); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
