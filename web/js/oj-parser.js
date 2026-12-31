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
    if (/^(SCRIPT|STYLE|NOSCRIPT|NAV|FOOTER|ASIDE|SVG|IFRAME|FORM|BUTTON|SELECT|TEXTAREA|TEMPLATE)$/.test(tag)) return true;
    const cls = String(el.className || '');
    return /(^|\s)(menu|sidebar|popup|modal|footer|navbar|breadcrumb|ui secondary|ui vertical|ui buttons|advertisement|copy)(-btn|-code)?(\s|$)/i.test(cls);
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
  /* ---------- 公式与元信息处理 ----------
   * 公式：OJ 题面用 KaTeX / MathJax 把 $...$ 渲染成带 MathML 副本的 DOM，直接取 textContent 会拿到
   * 重复且乱码的字符（这就是「公式的值没取到 / 无法显示」的原因）。这里只取 annotation 里的 TeX 源码，
   * 还原成 $...$ / $$...$$，交给阅读器用本机 KaTeX 重新排版。 */
  const TEX_ATTRS = ['data-tex', 'data-latex', 'data-formula', 'data-katex', 'data-math'];
  const texAnnotation = el => {
    if (!el || !el.querySelector) return '';
    const a = el.querySelector('annotation[encoding="application/x-tex"]') || el.querySelector('annotation');
    return a ? String(a.textContent || '').trim() : '';
  };
  const mathSource = el => {
    if (!el || el.nodeType !== 1) return null;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'SCRIPT') {
      const ty = String(el.getAttribute('type') || '');
      if (!/^math\/tex/i.test(ty)) return null;
      const tex = String(el.textContent || '').trim();
      if (!tex) return null;
      return { tex: tex, display: /display/i.test(ty) || String(el.getAttribute('mode') || '') === 'display' };
    }
    const cls = ' ' + String(el.className || '') + ' ';
    if (/\bkatex-display\b/.test(cls)) return { tex: texAnnotation(el), display: true };
    if (/\bkatex\b/.test(cls)) return { tex: texAnnotation(el), display: false };
    if (tag === 'MATH') { const t = texAnnotation(el); return { tex: t, display: false }; }
    if (tag === 'MJX-CONTAINER') {
      let tex = texAnnotation(el);
      if (!tex) for (const k of TEX_ATTRS) { const v = el.getAttribute(k); if (v && String(v).trim()) { tex = String(v).trim(); break; } }
      const display = String(el.getAttribute('display') || '').toLowerCase() === 'true' || /\bdisplay\b/.test(cls);
      return { tex: tex, display: display };
    }
    for (const k of TEX_ATTRS) {
      const v = el.getAttribute(k);
      if (v && String(v).trim()) {
        const display = String(el.getAttribute('data-display') || '') === 'true' || /\b(math-display|display)\b/.test(cls);
        return { tex: String(v).trim(), display: display };
      }
    }
    return null;
  };
  const mathMark = m => (m && m.tex) ? ((m.display ? '$$' : '$') + m.tex + (m.display ? '$$' : '$')) : '';
  /* 取节点文字，但公式节点改写为 $...$ / $$...$$；渲染副本（MathJax HTML / MathML 无障碍副本 / KaTeX MathML）整块跳过防重复 */
  const textWithMath = root => {
    let out = '';
    const walk = n => {
      if (n.nodeType === 3) { out += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      const tag = (n.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') {
        const sm = mathSource(n);
        if (sm && sm.tex) out += mathMark(sm);
        return;
      }
      if (tag === 'BR') { out += '\n'; return; }
      const cls = String(n.className || '');
      if (/mjx-assistive-mml|katex-mathml/i.test(cls)) return;
      if (/MathJax_(SVG|CHTML|Preview)/.test(cls)) return;
      if (/(^|\s)MathJax(\s|$)/.test(cls) && n.querySelector && n.querySelector('script[type^="math/tex"]')) return;
      const mm = mathSource(n);
      if (mm) { if (mm.tex) out += mathMark(mm); return; }
      for (const ch of n.childNodes) walk(ch);
    };
    walk(root);
    return out;
  };
  /* 元信息标签：作业题目页比题库页多出「上传者 / 公开者 / 上传时间 / 公开时间 / 可见性」等，一律不进入题面正文 */
  const META_LABELS = '上传者|公开者|出题人|题目来源|来源|作者|创建者|发布者|题目类型|评测方式|评测说明|时间限制|内存限制|标签|评分|难度|通过率|提交数|时间|内存|可见性|公开范围|上传时间|公开时间|更新时间|最后更新|题目编号|题目\\s*ID';
  const META_BARE = '上传者|公开者|出题人|题目来源|来源|作者|创建者|发布者|可见性|公开范围|上传时间|公开时间|更新时间|最后更新';
  const SKIP_HEAD_RE = /^(注意|注意事项|样例解释\s*\d*|样例说明\s*\d*|附件下载|附件|时间限制|内存限制|题目类型|上传者|公开者|作者|创建者|发布者|上传时间|公开时间|可见性|来源|出题人|标签|评分|评测方式|评测说明|subtasks?|time\s*limit|memory\s*limit|source|author|tags?|explanation|download)$/i;
  const META_LINE_RE = new RegExp('^(?:' + META_LABELS + ')\\s*[:：]', 'i');
  /* 「题目类型：传统 评测方式：文本比较」「时间限制：1000 ms 内存限制：128 MiB 标准输入输出」这类元信息行整行过滤 */
  const META_UNIT_SRC = '(?:' + META_LABELS + ')\\s*[:：]\\s*[^\\s:：]+(?:\\s+(?:ms|s|MB|MiB|KB|KiB|M|K))?';
  /* 不带冒号的「上传者 Liuser 公开者 Liuser」形式 */
  const META_BARE_SRC = '(?:^|\\s)(?:' + META_BARE + ')\\s+[^\\s:：]+';
  const META_LABEL_ONLY_RE = new RegExp('^(?:' + META_BARE + '|题目类型|评测方式|评测说明|时间限制|内存限制|标签|评分|难度|通过率|提交数|题目\\s*ID)$', 'i');
  const isMetaText = s => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    if (!t || /[。！？!?]/.test(t)) return false;
    let hit = false;
    const rest = t.replace(new RegExp(META_UNIT_SRC, 'gi'), () => { hit = true; return ' '; })
      .replace(new RegExp(META_BARE_SRC, 'gi'), () => { hit = true; return ' '; })
      .replace(/标准输入输出/g, () => { hit = true; return ' '; });
    return hit && !rest.replace(/[\s，,、·|/]+/g, '').length;
  };
  /* 纯操作按钮文字（编辑 / 管理 / 提交 / 提交记录 / 返回作业 / 进入 IDE 模式 …） */
  const UI_NOISE_WORDS = ['提交记录', '返回作业', '进入 IDE 模式', '标准输入输出', '提交', '编辑', '管理', '复制', '下载', '收藏', '分享', '全屏', '原题', '刷新', '重置', '展开', '收起', '查看', '返回'];
  const UI_NOISE_RE = new RegExp('^(?:(?:' + UI_NOISE_WORDS.map(w => w.replace(/\s+/g, '\\s*')).join('|') + ')\\s*)+$', 'i');
  const isUiNoiseText = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return !!t && t.length <= 40 && UI_NOISE_RE.test(t); };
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
    /* 作业题面标题行可能夹带上传者 / 公开者标签 */
    .replace(/[\s,，;；]*[（(【\[]?\s*(?:上传者|公开者|出题人|作者|发布者)\s*[:：]\s*[^\s,，;；)）】\]]+\s*[)）】\]]?/g, ' ')
    .replace(/[\s\u3000]+(入门|普及[−\-]?|提高|省选|NOI|IOI|特级|简单|中等|困难)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const BLOCK_TAGS = { DIV: 1, P: 1, SECTION: 1, ARTICLE: 1, MAIN: 1, HEADER: 1, UL: 1, OL: 1, LI: 1, DL: 1, DT: 1, DD: 1,
    H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, TABLE: 1, PRE: 1, BLOCKQUOTE: 1, DETAILS: 1, SUMMARY: 1, FIGURE: 1, FIGCAPTION: 1,
    FORM: 1, FIELDSET: 1, HR: 1, NAV: 1, ASIDE: 1, ADDRESS: 1, IMG: 1 };
  const hasBlockChild = el => {
    for (const ch of Array.from(el.children || [])) if (BLOCK_TAGS[(ch.tagName || '').toUpperCase()]) return true;
    return false;
  };
  /* 小节标题：去掉同一容器里的操作按钮（进入 IDE 模式 / 复制 等）后再看文字 */
  const TRAIL_ACTION_RE = /(?:\s*(?:进入\s*IDE\s*模式|提交记录|返回作业|提交|编辑|管理|复制|全屏|下载|分享))+$/i;
  const headingLabel = el => {
    if (!el) return '';
    const raw = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 60) return '';
    let out = raw;
    if (el.querySelector && el.querySelector('button, .ui.button, i.icon, svg')) {
      const c = el.cloneNode(true);
      c.querySelectorAll('button, .ui.button, i.icon, svg').forEach(x => x.remove());
      out = (c.textContent || '').replace(/\s+/g, ' ').trim();
    }
    const stripped = out.replace(TRAIL_ACTION_RE, '').trim();
    return stripped || out;
  };
  const leafText = el => {
    if (el.querySelector && el.querySelector('button, .ui.button')) {
      const c = el.cloneNode(true);
      c.querySelectorAll('button, .ui.button').forEach(x => x.remove());
      return cleanText(textWithMath(c).replace(/\u00a0/g, ' '));
    }
    return cleanText(textWithMath(el).replace(/\u00a0/g, ' '));
  };
  const HEAD_QUERY = 'h1,h2,h3,h4,h5,h6,p,div,span,strong,b,summary,dt,li,header';
  const countStatementHeads = el => {
    let count = 0, hasDesc = false;
    let nodes = [];
    try { nodes = el.querySelectorAll(HEAD_QUERY); } catch (_) {}
    for (const n of nodes) {
      if (n.children && n.children.length > 6) continue;
      const lab = headingLabel(n);
      if (!lab) continue;
      const m = matchSection(lab, /^H[1-6]$/.test((n.tagName || '').toUpperCase()));
      if (!m || m === 'skip') continue;
      count++;
      if (m === 'description') hasDesc = true;
    }
    return { count, hasDesc };
  };
  const findSectionHead = (root, key) => {
    let nodes = [];
    try { nodes = root.querySelectorAll(HEAD_QUERY); } catch (_) {}
    for (const n of nodes) {
      if (n.children && n.children.length > 6) continue;
      const lab = headingLabel(n);
      if (!lab) continue;
      const m = matchSection(lab, /^H[1-6]$/.test((n.tagName || '').toUpperCase()));
      if (!m || m === 'skip') continue;
      if (!key || m === key) return n;
    }
    return null;
  };

  /* 抓取题面：从最合适的根容器开始深度遍历，按小节标题切分内容。
   * 新版 OJ 题面为「卡片 + 卡片头（标题 + 操作按钮）」结构，且页面里可能存在只包头部元信息的 #problem 等容器，
   * 因此根容器优先选「真正含小节标题」的那个，避免把头部元信息当成题目描述。 */
  function scanProblemSections(rootEl, requireHeading) {
    const buckets = {};
    PROBLEM_SECTIONS.forEach(s => { buckets[s.key] = []; });
    let curKey = requireHeading ? '' : 'description';
    let inSample = 0, seenTitle = false;
    const push = (block, forceKey) => {
      const k = forceKey || curKey;
      if (!k || !buckets[k]) return;
      const list = buckets[k];
      const last = list[list.length - 1];
      if (block.type === 'text' && last && last.type === 'text') { last.text = (last.text + '\n' + block.text).trim(); return; }
      if (block.type === 'code' && last && last.type === 'code') { last.text = (last.text + '\n' + block.text).trim(); return; }
      list.push(block);
    };
    const pushText = t => {
      const s = cleanText(String(t || '').replace(/\u00a0/g, ' '));
      if (!s || s === '复制') return;
      if (isUiNoiseText(s) || isMetaText(s)) return;
      if (META_LINE_RE.test(normHead(s)) && !/[。！？!?]/.test(s)) return;
      if (META_LABEL_ONLY_RE.test(normHead(s))) return;
      if (/^[\w.\-]+\.(in|out|ans)$/i.test(s)) return;
      push({ type: 'text', text: s });
    };
    const applyHead = m => {
      if (m === 'sample') { curKey = ''; inSample = 1; return; }
      if (m === 'skip') { curKey = ''; inSample = 0; return; }
      curKey = m; inSample = 0;
    };
    const visit = (el, depth) => {
      if (!el || el.nodeType !== 1 || depth > 40) return;
      const tag = (el.tagName || '').toUpperCase();
      if (noiseEl(el)) return;
      /* 公式容器（KaTeX / MathJax / data-tex）：取 TeX 源码还原为 $...$ / $$...$$，不再遍历渲染副本 */
      const mm = mathSource(el);
      if (mm) { const mk = mathMark(mm); if (mk) push({ type: 'text', text: mk }); return; }
      const isH = /^H[1-6]$/.test(tag);
      const label = headingLabel(el);
      const m = label ? matchSection(label, isH) : null;
      if (isH && !seenTitle) {
        seenTitle = true;
        if (m && m !== 'skip') applyHead(m);
        return;   /* 页内主标题不归入任何小节 */
      }
      if (m === 'skip') {
        /* 元信息行（题目类型 / 评测方式 / 时间限制 / 上传者 / 公开者…）与纯按钮行只忽略自身，不影响后续描述归属 */
        if (isMetaText(label) || META_LINE_RE.test(normHead(label)) || META_LABEL_ONLY_RE.test(normHead(label)) || isUiNoiseText(label)) return;
        applyHead('skip'); return;
      }
      if (m) { applyHead(m); return; }
      if (label && (isMetaText(label) || isUiNoiseText(label) || META_LABEL_ONLY_RE.test(normHead(label)))) return;
      if (tag === 'PRE') {
        const code = cleanCode(el.innerText || el.textContent || '');
        if (code) {
          if (curKey === 'sampleInput' || curKey === 'sampleOutput') push({ type: 'code', text: code });
          else if (inSample) { push({ type: 'code', text: code }, inSample === 1 ? 'sampleInput' : 'sampleOutput'); inSample++; }
          else push({ type: 'code', text: code });
        }
        return;
      }
      if (tag === 'IMG') {
        const src = absUrl(el.getAttribute('src'));
        const small = (Number(el.getAttribute('width')) || 999) < 40 || (Number(el.getAttribute('height')) || 999) < 40;
        if (src && !small) push({ type: 'image', src });
        return;
      }
      if (tag === 'TABLE') {
        const t = Array.from(el.querySelectorAll('tr')).map(tr => Array.from(tr.querySelectorAll('th,td')).map(txt).join('  ')).filter(Boolean).join('\n');
        if (t) push({ type: 'text', text: t });
        return;
      }
      if (!hasBlockChild(el)) { pushText(leafText(el)); return; }
      let buf = '';
      const flush = () => { const t = cleanText(buf); buf = ''; if (t) pushText(t); };
      for (const ch of Array.from(el.childNodes)) {
        if (ch.nodeType === 3) { buf += ch.textContent; continue; }
        if (ch.nodeType !== 1) continue;
        const ct = (ch.tagName || '').toUpperCase();
        if (ct === 'BR') { buf += '\n'; continue; }
        if (ct === 'SCRIPT') { const sm = mathSource(ch); if (sm && sm.tex) buf += mathMark(sm); continue; }
        if (ct === 'BUTTON' || noiseEl(ch)) continue;
        if (BLOCK_TAGS[ct]) { flush(); visit(ch, depth + 1); continue; }
        buf += textWithMath(ch);
      }
      flush();
    };
    visit(rootEl, 0);
    const clean = PROBLEM_SECTIONS
      .map(s => ({ key: s.key, title: s.title, blocks: (buckets[s.key] || []).filter(x => (x.type === 'image' ? x.src : (x.text || '').trim()).length > 0) }))
      .filter(s => s.blocks.length);
    return clean;
  }

  function parseProblemDetail() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    if (!document.body) return fail('题面页面尚未加载');
    const rootSels = ['#problem-content', '.problem-content', '.problem-detail', '#problem', '.problem-statement',
      '.ui.main.container', '#main-container', '.oj-content-wrap', '.content', 'main', 'article'];
    const cands = [];
    for (const sel of rootSels) {
      let list = [];
      try { list = Array.from(document.querySelectorAll(sel)); } catch (_) {}
      for (const el of list) {
        if (!el || cands.includes(el)) continue;
        if ((el.textContent || '').trim().length <= 40) continue;
        cands.push(el);
      }
    }
    if (!cands.length) {
      const divs = Array.from(document.querySelectorAll('div, section')).filter(d => !noiseEl(d));
      divs.sort((a, c) => (c.textContent || '').length - (a.textContent || '').length);
      if (divs[0]) cands.push(divs[0]);
    }
    /* 优先选「真正包含小节标题（题目描述 / 输入格式 / 样例…）」的容器，而不是只看优先级顺序 */
    let rootEl = null, bestScore = 0;
    for (const el of cands) {
      const hs = countStatementHeads(el);
      if (!hs.count) continue;
      const score = hs.count * 1000 + (hs.hasDesc ? 500 : 0) + Math.min((el.textContent || '').length, 800);
      if (score > bestScore) { bestScore = score; rootEl = el; }
    }
    if (!rootEl) rootEl = cands[0] || document.body;

    const h1 = rootEl.querySelector ? rootEl.querySelector('h1, h2, h3') : null;
    let titleText = '';
    if (h1) {
      const c = h1.cloneNode(true);
      c.querySelectorAll('.ui.label, .label, small, .tag').forEach(x => x.remove());
      titleText = txt(c);
    }
    const title = cleanTitle(titleText || b.title.replace(/\s*-\s*Liuser's OJ\s*$/i, '').trim()) || '题目详情';

    let clean = scanProblemSections(rootEl, false);
    const descOk = list => {
      const d = (list || []).find(s => s.key === 'description');
      if (!d) return false;
      return d.blocks.some(x => x.type === 'image' || (x.text || '').replace(/\s+/g, '').length >= 4);
    };
    if (!descOk(clean)) {
      /* 兜底：整页找不到像样的题目描述时，定位「题目描述」标题所在卡片单独再抓一次 */
      const head = findSectionHead(document.body, 'description') || findSectionHead(document.body, null);
      if (head) {
        let box = null, p = head.parentElement;
        for (let i = 0; i < 5 && p && p !== document.body && p !== document.documentElement; i++, p = p.parentElement) {
          if ((p.textContent || '').length > (head.textContent || '').length + 15) { box = p; break; }
        }
        if (box && box !== rootEl) {
          const fb = scanProblemSections(box, false);
          if (descOk(fb) || fb.length > clean.length) clean = fb;
        }
      }
    }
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

  /* ---------- OJ 个人主页：被查看账号的全站通过题数 ----------
   * 注意：页内脚本对象 user = {..., "ac_num":1781, ...} 是「当前登录账号」，查看任何学生主页时它仍是登录者
   * （novice），不能拿来填被查看学生（v2.15.5 修复）。这里只取属于被查看主页的数据：
   *   1) 个人主页卡片 #user_card 内「已通过 N 题」；
   *   2) 整页「已通过 N 题」文案；
   *   3) 统计块（标签「全站通过」+ 数值）；
   *   4) 旧版成对文案（通过 / 尝试），只取通过数。
   * 同时返回页面所属用户名 username（标题「xxx - 用户 - …」或卡片 .user-admin），供调用方与学生 OJ 账号核对归属，
   * 核对不上就拒收，宁可不显示也不写错人。 */
  function parseUserProfile() {
    const b = baseInfo();
    if (b.isLogin || b.isVerify) return fail(b.isVerify ? '需要完成 OJ 安全验证' : '需要先登录 OJ');
    const clean = s => String(s == null ? '' : s).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const bodyText = clean(document.body ? (document.body.innerText || document.body.textContent || '') : '');
    let passed = null;
    const raw = [];
    const take = (n, src) => {
      if (n == null || !/^\d+$/.test(String(n).trim())) return;
      if (passed == null) passed = Number(n);
      if (raw.length < 4) raw.push((src || '') + ':' + n);
    };
    /* 所属用户名：标题「novice - 用户 - Liuser's OJ」或卡片里的 .user-admin */
    let username = '';
    const title = clean(document.title || '');
    const tm = title.match(/^(.+?)\s*-\s*(?:用户|个人主页|主页)\s*-/);
    if (tm && !/\s/.test(tm[1])) username = tm[1];
    const card = document.getElementById('user_card') || document.querySelector('#user-card, .user-card');
    if (!username && card) {
      const ua = card.querySelector('.user-admin');
      const t = clean(ua ? ua.textContent : '');
      if (t && !/\s/.test(t)) username = t;
    }
    /* 1) 个人主页卡片内「已通过 N 题」 */
    if (card) {
      const m = clean(card.textContent).match(/已通过\s*(?:了)?\s*(\d+)\s*题/);
      if (m) take(m[1], 'card');
    }
    /* 2) 整页正文里的「已通过 N 题」（只读渲染后的正文，不读 <script> 里的登录账号对象） */
    if (passed == null) {
      const m = bodyText.match(/已通过\s*(?:了)?\s*(\d+)\s*题/);
      if (m) take(m[1], 'text');
    }
    /* 3) 统计块（Semantic UI .statistic 等）：标签「全站通过」旁边的数值 */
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
    /* 4) 旧版成对文案（通过 / 尝试）：只取通过数 */
    if (passed == null) {
      const pairRes = [
        /(?:全站|累计)?\s*(?:通过(?:题目数?|题数)?|AC(?:题目数?|题数)?)\s*[:：]?\s*(\d+)\s*(?:题)?\s*(?:[/／|｜]|·)\s*(?:总?尝试(?:题目数?|题数)?|已尝试|尝试)\s*[:：]?\s*(\d+)/,
        /(?:全站)?\s*通过\s*[/／]\s*(?:总?尝试|尝试)\s*[:：]?\s*(\d+)\s*[/／]\s*(\d+)/,
        /(\d+)\s*[/／]\s*(\d+)\s*(?:题)?\s*(?:通过|AC)\s*[/／·|]\s*(?:总?尝试|尝试)/
      ];
      for (const re of pairRes) { const m = bodyText.match(re); if (m) { take(m[1], 'pair'); break; } }
    }
    if (!username) return fail('未识别个人主页所属账号，未采用该页数据');
    if (passed == null) return fail('未从 OJ 个人主页解析出全站通过题数');
    return Object.assign({}, b, { ok: true, mode: 'user_profile', username, passed, raw: raw.join(' | ') });
  }

  /* ---------- 站内题目搜索（同源 JSON 接口）----------
   * 在已登录的 OJ 同源页面（/problems/search?keyword=）上下文里 fetch 全局搜索接口，
   * 返回 { ok, problems:[{ id, title, href, accepted, submitted }] }。返回 Promise。 */
  function parseProblemSearch(arg) {
    const b = baseInfo();
    if (b.isVerify) return fail('需要完成 OJ 安全验证');
    if (b.isLogin) return fail('需要先登录 OJ');
    const q = String((arg && arg.q) || '').trim();
    if (!q) return { ok: true, mode: 'problem_search', q, problems: [] };
    const url = '/api/oj/aggregate-search?q=' + encodeURIComponent(q);
    return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(res => res.text().then(t => ({ status: res.status, text: t })))
      .then(({ status, text }) => {
        let j = null; try { j = JSON.parse(text); } catch (_) {}
        if (!j) return Object.assign(fail('搜索接口返回异常（可能需要重新登录）'), { ok: false, isLogin: status === 401 });
        if (j.ok === false || status === 401) {
          return Object.assign(fail(j.error || j.message || '搜索失败（请先登录 OJ）'), { ok: false, isLogin: status === 401 || /登录/.test(String(j.error || '')) });
        }
        const res = j.results || j.data || j;
        const raw = Array.isArray(res.problems) ? res.problems : (Array.isArray(j.problems) ? j.problems : []);
        const problems = raw.map(p => {
          const id = String(p && (p.id != null ? p.id : (p.pid != null ? p.pid : (p.problemId != null ? p.problemId : '')))).replace(/^#/, '');
          let href = String((p && (p.href || p.url || p.link)) || '');
          if (!href && id) href = '/problem/' + encodeURIComponent(id);
          const title = String((p && (p.title || p.name)) || '').trim();
          return { id, title, href,
            accepted: p && p.accepted != null ? p.accepted : null,
            submitted: p && p.submitted != null ? p.submitted : null };
        }).filter(p => p.id && p.title);
        return { ok: true, mode: 'problem_search', q, problems, total: problems.length };
      })
      .catch(e => fail('搜索失败：' + (e && e.message ? e.message : String(e))));
  }

  /* ---------- 新建作业页辅助预填（L1 半自动；不自动提交）----------
   * 只在可见的 /teamnew/{班号}/homework/create 页面执行：按字段关键词尝试预填标题/说明/起止时间，
   * 尝试勾选与题号对应的复选框；返回 { ok, filled, picked, fields }，由老师核对后手动点站点提交。
   * 页面是前端渲染时等待最多 ~3 秒，等表单出现再填。 */
  function setNativeVal(el, v) {
    try {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, v); else el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
      return true;
    } catch (_) { return false; }
  }
  function parseHomeworkCreate(arg) {
    const b = baseInfo();
    if (b.isVerify) return fail('需要完成 OJ 安全验证');
    if (b.isLogin) return fail('需要先登录 OJ');
    const a = arg || {};
    const out = { ok: true, mode: 'homework_create_prefill', url: b.url, filled: {}, picked: 0, tried: 0, fields: [], pass: 0 };
    if (!/\/homework\/create/.test(b.pathname)) { out.pass = 1; return out; }
    const visible = el => { try { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0; } catch (_) { return true; } };
    const keyOf = el => [el.name || '', el.id || '', el.placeholder || '', el.getAttribute('aria-label') || '', (el.labels && el.labels[0] && el.labels[0].innerText) || ''].filter(Boolean).join(' ');
    const doFill = () => {
      const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(visible);
      out.fields = inputs.map(el => ({ tag: el.tagName.toLowerCase(), type: el.type || '', key: keyOf(el).slice(0, 40) })).slice(0, 24);
      const pickInput = re => inputs.find(el => (el.type === 'text' || el.type === 'search' || el.type === 'number' || !el.type) && re.test(keyOf(el)));
      if (a.title) {
        const el = inputs.find(x => /title|标题|名称/i.test(keyOf(x)) && (x.tagName === 'TEXTAREA' || !x.type || x.type === 'text' || x.type === 'search'));
        if (el && !/problem|题目|tag|标签|password|user/i.test(keyOf(el)) && setNativeVal(el, a.title)) out.filled.title = 1;
      }
      if (a.desc) {
        const el = inputs.find(x => /desc|content|说明|描述|备注|内容/i.test(keyOf(x))) || inputs.find(x => x.tagName === 'TEXTAREA' && x !== document.querySelector('input[type=text]'));
        if (el && el.tagName === 'TEXTAREA' && setNativeVal(el, a.desc)) out.filled.desc = 1;
      }
      const setDate = (re, val, key) => {
        if (!val) return;
        const el = inputs.find(x => /datetime-local|date/.test(x.type || '') && re.test(keyOf(x))) || inputs.find(x => re.test(keyOf(x)) && /datetime-local|date/.test(x.type || ''));
        if (el && setNativeVal(el, val)) out.filled[key] = 1;
      };
      setDate(/start|begin|开始/i, a.startAt, 'startAt');
      setDate(/end|deadline|due|截止|结束/i, a.endAt, 'endAt');
      /* 题目：只处理与题号直接对应的复选框/单选框，找不到就留给老师在页面上手动选 */
      const ids = (a.problemIds || []).map(String);
      ids.forEach(pid => {
        out.tried++;
        const box = Array.from(document.querySelectorAll('input[type=checkbox], input[type=radio]')).find(el => {
          const v = String(el.value || el.getAttribute('data-id') || el.getAttribute('data-problem-id') || el.getAttribute('data-problem') || '').replace(/^#/, '');
          return v === pid && !el.disabled;
        });
        if (!box) return;
        try {
          if (!box.checked) box.click();
          if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
          if (box.checked) out.picked++;
        } catch (_) {}
      });
      return out;
    };
    /* 前端渲染页面：等表单字段出现（最多 10 次 × 300ms）；已离开新建页则直接返回 */
    return new Promise(resolve => {
      let tries = 0;
      const attempt = () => {
        if (!/\/homework\/create/.test(location.pathname)) { out.pass = 1; return resolve(out); }
        const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(visible);
        const hasTitle = inputs.some(el => /title|标题|名称/i.test(keyOf(el)));
        if (!hasTitle && tries < 10) { tries++; return void setTimeout(attempt, 300); }
        try { resolve(doFill()); } catch (e) { resolve(fail('预填失败：' + (e && e.message ? e.message : String(e)))); }
      };
      attempt();
    });
  }

  const PARSERS = { detect, class: parseClass, class_homeworks: parseClassHomeworks, homework_problem: parseProblem,
    ranklist: parseRanklist, teams: parseTeams, problem_detail: parseProblemDetail,
    submission_list: parseSubmissionList, submission_code: parseSubmissionCode, user_profile: parseUserProfile,
    problem_search: parseProblemSearch, homework_create_prefill: parseHomeworkCreate };
  root.YUNYU_OJ_PARSE = function (mode, arg) {
    try { return (PARSERS[mode] || detect)(arg); }
    catch (e) { return fail('解析异常：' + (e && e.message ? e.message : String(e))); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
