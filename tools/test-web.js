const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const FIX = path.join(__dirname, 'fixtures');
const PORT = 8700 + Math.floor(Math.random() * 200);
const CDP = 9350 + Math.floor(Math.random() * 200);
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIME = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.woff2':'font/woff2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  /* 回归测试不读取真实共享盘配置：统一返回空配置，需要测试共享盘时在页面内注入 SHARE_CONFIG 与 mock SHARE.http */
  if (p === '/share.config.js') {
    res.writeHead(200, { 'Content-Type': MIME['.js'] });
    res.end('window.SHARE_CONFIG = null;\n');
    return;
  }
  if (p.startsWith('/__fixture/')) {
    const fp = path.join(FIX, path.basename(p));
    if (!fs.existsSync(fp)) { res.writeHead(404); res.end('404'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(fp).pipe(res); return;
  }
  if (p === '/__mock/version.json') {
    const payload = Buffer.from('MOCK_YUNYU_SIGNIN_APK_BYTES_9.9.9');
    const sha = require('crypto').createHash('sha256').update(payload).digest('hex');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      version: '9.9.9', code: 99, publishedAt: '2026-12-26', notes: '测试更新说明',
      apk: { name: 'yunyu-signin-9.9.9.apk', size: payload.length, sha256: sha }
    }));
    return;
  }
  if (p.startsWith('/__mock/download/')) {
    const payload = Buffer.from('MOCK_YUNYU_SIGNIN_APK_BYTES_9.9.9');
    res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': payload.length });
    res.end(payload); return;
  }
  /* 课程计划测试用页面：模拟 OJ 新建作业页（路径含 /homework/create）与同源站内搜索页 */
  if (p === '/__mock/teamnew/420/homework/create') {
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>新建作业 - Liuser OJ</title></head><body><div class="ui form"><input id="title" name="title" placeholder="作业标题" type="text"><textarea id="description" name="description" placeholder="作业说明"></textarea><input id="startTime" name="startTime" type="datetime-local"><input id="endTime" name="endTime" type="datetime-local"><label><input type="checkbox" name="problems" value="1001">A+B</label><label><input type="checkbox" name="problems" value="1002">求和</label></div><a href="/logout">退出</a></body></html>');
    return;
  }
  if (p === '/__mock/oj-search') {
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>题目搜索 - Liuser OJ</title></head><body><div id="app"></div><a href="/logout">退出</a><script>window.fetch = function(u){ window.__asked = String(u); if (window.__mode === "401") return Promise.resolve({ status:401, text: function(){ return Promise.resolve(JSON.stringify({ ok:false, error:"请登录后继续。" })); } }); return Promise.resolve({ status:200, text: function(){ return Promise.resolve(JSON.stringify({ ok:true, results:{ problems:[ { id:1001, title:"A+B", accepted:12, submitted:30 }, { id:"#1002", name:"求和", url:"/problem/1002", accepted:0, submitted:5 }, { id:1003, title:"" } ] } })); } }); };<\/script></body></html>');
    return;
  }
  /* 2.5.0 镜像探测测试：bad=403；stall=回 200 头但正文卡住；good=正常出数据 */
  if (p.startsWith('/__mock/bad/')) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403'); return;
  }
  if (p.startsWith('/__mock/stall/')) {
    res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': 33 });
    const t = setTimeout(() => { try { res.end(); } catch (_) {} }, 5000);
    res.on('close', () => clearTimeout(t));
    return;
  }
  if (p.startsWith('/__mock/good/')) {
    const payload = Buffer.from('MOCK_YUNYU_SIGNIN_APK_BYTES_9.9.9');
    res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': payload.length });
    res.end(payload); return;
  }
  const fp = path.join(WEB, p);
  if (!fp.startsWith(WEB) || !fs.existsSync(fp)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const profile = path.join(ROOT, '.tmp_chrome_test');
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    `http://127.0.0.1:${PORT}/`
  ], { stdio: 'ignore' });

  const assert = (cond, msg) => { if (!cond) throw new Error('断言失败: ' + msg); console.log('  ✓', msg); };
  try {
    let targets;
    for (let i = 0; i < 30; i++) {
      try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); if (targets.some(t => t.type === 'page' && t.webSocketDebuggerUrl)) break; } catch {}
      await sleep(500);
    }
    const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let id = 0; const pending = new Map(); const errors = [];
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '));
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };
    const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable');
    const ev = async expr => {
      /* 包装为 async IIFE：表达式内的 await / 异步 IIFE 才会被真正等待，否则是发射后不管 */
      const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, returnByValue: true, awaitPromise: true });
      if (r.result.exceptionDetails) throw new Error('JS 异常: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text) + ' | 表达式: ' + String(expr).slice(0, 160));
      return r.result.result.value;
    };
    /* 把升级检查指向本地测试镜像，避免回归测试依赖公网 */
    await ev(`localStorage.setItem('signin_manifest_url','http://127.0.0.1:${PORT}/__mock/version.json');
      localStorage.setItem('signin_mirrors',JSON.stringify([{name:'测试镜像',url:'http://127.0.0.1:${PORT}/__mock/download/v{version}/{file}'}]));
      localStorage.setItem('signin_auto_update','0');
      window.__dl=[]; const oldClick=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){ if(this.download){window.__dl.push(this.download);return;} return oldClick.call(this); };
      return true;`);
    const wait = async (expr, label, tries = 40) => {
      for (let i = 0; i < tries; i++) { if (await ev(`return !!(${expr})`)) return; await sleep(150); }
      const dbg = await ev(`return {classes:window.__YS?.DB.state.classes.length, ui:window.__YS?.DB.state.ui, modal:document.querySelector('.modal')?.innerText.slice(0,200), view:document.querySelector('#view')?.innerText.slice(0,200)};`).catch(() => null);
      throw new Error('等待超时: ' + label + ' 状态=' + JSON.stringify(dbg) + ' 错误=' + JSON.stringify(errors));
    };
    await wait('document.querySelector("#su-name")', '首次引导页');
    /* 测试辅助：打开设置页（齿轮在设置页高亮时再点会切回点名，测试里统一用幂等入口） */
    await ev(`window.__openSettings = () => { const g=document.querySelector('#btn-settings'); if (g && !g.classList.contains('hidden') && !g.classList.contains('active')) g.click(); return true; };`);
    await ev(`window.__YS.OJ.reqGate.autoGapMs=0; window.__YS.OJ.reqGate.manualGapMs=0; return true;`);
    const takeShot = async (name, land) => {
      if (!process.env.SHOT) return;
      fs.mkdirSync(path.join(ROOT, '.shots'), { recursive: true });
      await send('Emulation.setDeviceMetricsOverride', land ? { width: 844, height: 390, deviceScaleFactor: 2, mobile: true } : { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await sleep(100);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(ROOT, '.shots', name + '.png'), Buffer.from(shot.result.data, 'base64'));
    };
    await takeShot('setup');

    console.log('1. 老师署名引导（已去掉学期）');
    assert(await ev(`return typeof U.semesterOf === 'undefined' && typeof U.semesterOptions === 'undefined' && typeof U.semesterLabel === 'undefined'`), '学期工具函数已移除');
    assert(await ev(`return !document.querySelector('#su-semester') && !document.querySelector('#view').textContent.includes('学期')`), '首次引导不再出现学期选项');
    const setupInfo = await ev(`const wrap=document.querySelector('.setup-wrap'); const box=document.querySelector('.setup-box'); const icon=document.querySelector('.setup-icon'); const cs=getComputedStyle(wrap); const r=box.getBoundingClientRect(); return {img:!!icon && icon.getAttribute('src').includes('img/app-icon.png'), display:cs.display, align:cs.alignItems, justify:cs.justifyContent, top:Math.round(r.top), bottomGap:Math.round(window.innerHeight-r.bottom), noHero:!document.querySelector('.setup-hero')};`);
    assert(setupInfo.img && setupInfo.display === 'flex' && setupInfo.align === 'center' && setupInfo.justify === 'center', '首次引导为居中布局且展示应用图标');
    assert(setupInfo.noHero && Math.abs(setupInfo.top - setupInfo.bottomGap) < 80, '首次引导上下留白均衡，无大块顶部占位');

    // 进入后的首页初始空状态
    
    await ev(`document.querySelector('#su-name').value='张明';
      document.querySelector('[data-act="setup-save"]').click();`);
    await wait('document.querySelector("#nav") && !document.querySelector("#nav").classList.contains("hidden")', '主界面');
    const tline = await ev(`return document.querySelector('#teacher-line').textContent`);
    assert(tline.includes('张明') && !tline.includes('学期'), '署名写入顶栏且不显示学期');
    assert(await ev(`return !Object.prototype.hasOwnProperty.call(window.__YS.DB.state.settings,'semester')`), '设置中不再写入学期字段');
    assert(await ev(`return document.querySelector('.home-empty') && document.querySelector('#class-bar').classList.contains('hidden') && document.querySelector('#view').textContent.includes('创建班级')`), '首次进入首页为空状态并引导创建班级');
    assert(await ev(`const items=[...document.querySelectorAll('.nav-item')]; const gear=document.querySelector('#btn-settings'); return items.length === 3 && items.map(b=>b.dataset.tab).join(',') === 'home,stats,course' && !document.querySelector('[data-tab="students"]') && !document.querySelector('[data-tab="oj"]') && !document.querySelector('[data-tab="export"]') && !document.querySelector('.nav-item[data-tab="settings"]') && items.find(b=>b.classList.contains('active'))?.dataset.tab === 'home' && !!gear && !gear.classList.contains('hidden') && gear.getAttribute('aria-label') === '设置';`), '底栏「点名 / 统计 / 课程」三项，设置入口为顶栏右侧齿轮图标 ');
    assert(await ev(`return window.__YS.V.tab === 'home' && !window.__YS.V.sub`), '填写老师姓名后直接进入点名页');
    assert(await ev(`return window.__YS.DB.state.settings.ojDefaultAccount === 'novice'`), '默认 OJ 账号为 novice');
    assert(await ev(`return !!document.querySelector('.home-empty [data-act="pick-oj-class"]')`), '首页空状态提供「从我的 OJ 班级选择」入口');
    await ev(`document.querySelector('[data-act="pick-oj-class"]').click();`);
    await wait('document.querySelector("#c-oj")', '选择班级弹窗');
    await wait(`document.querySelector('#c-teams') && document.querySelector('#c-teams').textContent.includes('浏览器预览')`, '浏览器预览下选择班级给出提示');
    assert(await ev(`return !!document.querySelector('#c-teams-load')`), '建班弹窗含「读取我的 OJ 班级」按钮');
    await ev(`document.querySelector('.modal [data-close]').click();`);
    await takeShot('home-empty');

    console.log('2. 新建班级（输入班号自动绑定 OJ）');
    await ev(`document.querySelector('[data-act="new-class"]').click();`);
    await wait('document.querySelector("#c-oj")', '班级弹窗');
    assert(await ev(`return !document.querySelector('#c-sem') && !document.querySelector('.modal').textContent.includes('学期')`), '新建班级弹窗不再包含学期选项');
    assert(await ev(`return document.querySelector('.modal').textContent.includes('默认账号 novice')`), '建班弹窗提示默认账号 novice 自动拉取');
    await takeShot('class-modal');
    await ev(`document.querySelector('#c-name').value='高一3班';
      document.querySelector('#c-oj').value='306';
      document.querySelector('.modal [data-ok]').click();`);
    await wait('document.querySelector(".chip.active")', '班级选中');
    await sleep(120);
    assert((await ev(`return document.querySelector('.chip.active').textContent`)).includes('高一3班'), '班级创建并选中');
    assert(await ev(`return window.__YS.DB.state.classes.length===1 && window.__YS.DB.state.classes[0].ojClassNo==='306' && window.__YS.DB.state.ojClasses.some(b=>b.id==='306'&&b.localClassId===window.__YS.DB.state.classes[0].id)`), '班号自动绑定 OJ 班级并关联本机班级');

    console.log('3. 新增 4 名学生（从设置页进入学生档案，签到卡不再放学生档案按钮）');
    await ev(`window.__openSettings();`);
    await sleep(120);
    await ev(`document.querySelector('#view [data-act="open-students"]').click();`);
    await wait('document.querySelector("#stu-q") && document.querySelector(".page-head").textContent.includes("学生档案")', '学生档案子页');
    assert(await ev(`return !!window.__YS.V.sub && document.querySelector('#btn-back') && !document.querySelector('#btn-back').classList.contains('hidden')`), '学生档案子页显示返回按钮');
    for (const [name, phone, oj] of [['张三','13800001111','stu_a'],['李四','13800002222','stu_b'],['王五','13800003333','stu_c'],['赵六','13800004444','stu_d']]) {
      await ev(`document.querySelector('[data-act="new-student"]').click();`);
      await wait('document.querySelector("#f-name")', '学生弹窗');
      assert(await ev(`return ['f-name','f-gender','f-guardian','f-phone','f-oj','f-status'].every(id=>!!document.getElementById(id)) && !['f-no','f-age','f-grade','f-school','f-gphone','f-note'].some(id=>document.getElementById(id))`), '学生档案表单精简为 姓名 / 性别 / 电话 / OJ 账号 + 折叠内 监护人 / 学籍状态');
      await ev(`document.querySelector('#f-name').value='${name}';
        document.querySelector('#f-phone').value='${phone}';
        document.querySelector('#f-oj').value='${oj}';
        document.querySelector('#f-guardian').value='家长${name.slice(0,1)}';
        document.querySelector('.modal [data-ok]').click();`);
      await sleep(120);
    }
    assert(await ev(`return window.__YS.DB.state.students.length === 4`), '4 名学生已入库');
    assert(await ev(`return window.__YS.DB.state.students.every(s=>s.guardian && s.status==='在读' && s.gender==='' && s.studentNo===undefined && s.note===undefined)`), '监护人/学籍状态保存正确，旧字段不写入档案');
    assert((await ev(`return document.querySelector('#view').textContent`)).includes('138****1111'), '列表电话脱敏');
    await takeShot('students');
    await ev(`document.querySelector('[data-act="edit-student"]').click(); return true;`);
    await wait('document.querySelector("#f-name") && document.querySelector(".sf-dd")', '编辑学生档案弹窗');
    const sf = await ev(`const m=document.querySelector('.modal'); const hd=m.querySelector('.modal-hd'); const del=m.querySelector('[data-del-student]'); const dr=del?del.getBoundingClientRect():null, hr=hd?hd.getBoundingClientRect():null; const fields=[...m.querySelectorAll('.sf-card:not(.sf-card-more) .sf-field')]; const rows=fields.map(f=>f.getBoundingClientRect().top); const dds=[...m.querySelectorAll('.sf-dd')]; const more=m.querySelector('details.sf-more'); const mf=[...m.querySelectorAll('.sf-card-more .sf-field')]; return {
      labels: fields.map(f=>f.querySelector('.label').textContent.trim()), rows, ddCount: dds.length,
      gTag: m.querySelector('#f-gender').tagName, sTag: m.querySelector('#f-status').tagName,
      gVal: m.querySelector('#f-gender').value, sVal: m.querySelector('#f-status').value,
      gText: dds[0]?.querySelector('.sf-dd-val').textContent, sText: dds[1]?.querySelector('.sf-dd-val').textContent,
      gOpts: [...dds[0].querySelectorAll('.sf-dd-opt')].map(o=>o.textContent).join(','),
      sOpts: [...dds[1].querySelectorAll('.sf-dd-opt')].map(o=>o.textContent).join(','),
      bgImg: getComputedStyle(dds[0].querySelector('.sf-dd-btn')).backgroundImage,
      menuDisp: getComputedStyle(dds[0].querySelector('.sf-dd-menu')).display,
      noSelect: !m.querySelector('select'),
      guardian: m.querySelector('#f-guardian').value, del: !!del, delTxt: del?del.textContent.trim():'', delInHd: !!(del&&del.closest('.modal-hd')), delRight: !!(dr&&hr)&&dr.right>=hr.right-2&&Math.abs((dr.top+dr.bottom)/2-(hr.top+hr.bottom)/2)<=4,
      card: !!m.querySelector('.sf-card'),
      moreOpen: more?more.open:null, moreTxt: more?more.querySelector('summary').textContent.trim():'', moreLabels: mf.map(f=>f.querySelector('.label').textContent.trim()).join(','),
      moreVis: more?(more.querySelector('.sf-card-more').checkVisibility?more.querySelector('.sf-card-more').checkVisibility():more.querySelector('.sf-card-more').offsetParent!==null):null,
      bottomDel: !!m.querySelector('.sf-note + .delete-stu-btn') || [...m.querySelectorAll('.modal-foot')].some(f=>f.textContent.includes('删除')) || !!m.querySelector('.btn.block[data-del-student]') };`);
    assert(sf.labels.join(',') === '姓名,性别,电话,OJ 账号' && Math.abs(sf.rows[0]-sf.rows[1]) < 2 && Math.abs(sf.rows[2]-sf.rows[3]) < 2 && sf.rows[0] < sf.rows[2], '档案表单主区两行两列：姓名+性别 / 电话+OJ 账号');
    assert(sf.ddCount === 2 && sf.noSelect && sf.gTag === 'INPUT' && sf.sTag === 'INPUT' && sf.gOpts === '未填,男,女' && sf.sOpts === '在读,休学,转班,退学' && sf.gVal === '' && sf.sVal === '在读' && sf.gText === '未填' && sf.sText === '在读' && sf.guardian === '家长张' && sf.del && sf.card, '性别与学籍状态为自定义下拉，编辑弹窗默认回显');
    assert(sf.moreOpen === false && sf.moreTxt === '更多信息' && sf.moreLabels === '监护人,学籍状态' && sf.moreVis === false, '监护人与学籍状态收进默认折叠的「更多信息」里（不占主区空间） ' + JSON.stringify({open:sf.moreOpen, labels:sf.moreLabels, vis:sf.moreVis}));
    assert(sf.delTxt === '删除' && sf.delInHd && sf.delRight && !sf.bottomDel, '「删除」按钮改名并移到「编辑学生档案」标题右侧，底部不再放删除按钮 ' + JSON.stringify({txt:sf.delTxt, inHd:sf.delInHd, right:sf.delRight, bottom:sf.bottomDel}));
    assert(sf.bgImg === 'none' && sf.menuDisp === 'none', '下拉框不使用图片背景，菜单默认收起（避免选项被图片撑大）');
    await takeShot('student-form');
    await ev(`const m=document.querySelector('.modal'); m.querySelectorAll('.sf-dd')[0].querySelector('.sf-dd-btn').click(); return true;`);
    const ddOpen = await ev(`const d=document.querySelector('.sf-dd.open'); return {open:!!d, disp:d?getComputedStyle(d.querySelector('.sf-dd-menu')).display:'', opts:d?d.querySelectorAll('.sf-dd-opt').length:0, h:d?Math.round(d.querySelector('.sf-dd-menu').getBoundingClientRect().height):0};`);
    assert(ddOpen.open && ddOpen.disp === 'block' && ddOpen.opts === 3 && ddOpen.h > 0 && ddOpen.h < 220, '点击下拉框展开选项列表（紧凑列表，不占屏）');
    await ev(`const m=document.querySelector('.modal'); m.querySelector('details.sf-more').open = true; return true;`);
    await sleep(80);
    assert(await ev(`const el=document.querySelector('.modal .sf-card-more'); return el.checkVisibility ? el.checkVisibility() : el.offsetParent!==null;`), '展开「更多信息」后显示监护人 / 学籍状态');
    await ev(`const m=document.querySelector('.modal'); const dds=m.querySelectorAll('.sf-dd'); dds[0].querySelector('.sf-dd-opt[data-val="男"]').click(); dds[1].querySelector('.sf-dd-btn').click(); [...dds[1].querySelectorAll('.sf-dd-opt')].find(x=>x.dataset.val==='休学').click(); return true;`);
    assert(await ev(`return document.querySelector('#f-gender').value==='男' && document.querySelector('#f-status').value==='休学' && document.querySelectorAll('.sf-dd')[0].querySelector('.sf-dd-val').textContent==='男' && document.querySelectorAll('.sf-dd')[1].querySelector('.sf-dd-val').textContent==='休学' && !document.querySelector('.sf-dd.open')`), '点选下拉选项后更新值与显示并自动收起');
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(120);
    await ev(`document.querySelector('#btn-back').click();`);
    await sleep(120);
    assert(await ev(`return !window.__YS.V.sub && window.__YS.V.tab === 'settings'`), '学生档案子页返回设置页');
    await ev(`document.querySelector('[data-tab="home"]').click();`);
    await sleep(120);
    assert(await ev(`return !window.__YS.V.sub && !!document.querySelector('.sign-card') && !document.querySelector('.sign-top [data-act="open-students"]')`), '返回点名页，签到卡不再显示「学生档案」按钮');

    console.log('4. 进入班级直接显示学生并签到（首次点击自动建课次）');
    await ev(`document.querySelector('[data-tab="home"]').click();`);
    await sleep(120);
    assert(await ev(`return document.querySelectorAll('[data-act="tap-student"]').length === 4 && !window.__YS.V.sub`), '进入班级即显示 4 名学生（无需先点开始点名）');
    assert(await ev(`const st=document.querySelector('.sign-card .sign-top'); const acts=st.querySelectorAll('.sign-top-actions button'); return !document.querySelector('.class-head') && st.textContent.includes('班号 306') && st.textContent.includes('4 人') && !document.querySelector('.sign-card [data-act="pull-class"]') && !document.querySelector('.sign-card [data-act="open-students"]') && acts.length === 1 && acts[0].dataset.act === 'att-profiles' && acts[0].textContent.trim() === '汇总'`), '课堂签到卡保留标题与说明行（班号 / 人数 / 名单同步），标题右侧有「汇总」按钮；无重新拉取与学生档案按钮');
    await ev(`document.querySelector('.sign-top [data-act="att-profiles"]').click(); return true;`);
    await wait(`document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('学生档案汇总')`, '课堂签到「汇总」打开学生档案汇总', 30);
    assert(await ev(`const m=document.querySelector('.modal'); return m.querySelectorAll('.pf-card').length === 4 && !!m.querySelector('[data-shot-profiles]');`), '课堂签到标题右侧「汇总」与出勤统计「汇总」功能一致（学生档案汇总弹窗，可截图分享）');
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(100);
    const grid = await ev(`const g=document.querySelector('.stu-grid'); const card=document.querySelector('.stu-card'); const r=card.getBoundingClientRect(); const cs=getComputedStyle(g); return {cols:cs.gridTemplateColumns.split(' ').length, name:!!card.querySelector('.stu-name'), meta:card.querySelector('.stu-meta').textContent, more:!!card.querySelector('.stu-card-more'), minH:getComputedStyle(card).minHeight, w:Math.round(r.width), h:Math.round(r.height)};`);
    assert(grid.cols === 4 && grid.name && grid.meta.includes('OJ:stu_a') && grid.more && grid.minH === '54px' && grid.w > grid.h, '学生卡片为一行 4 个的横向长方形（宽大于高，高 54px）展示姓名/账号');
    const layout4 = await ev(`const card=document.querySelector('.sign-card'); const cells=[...card.querySelectorAll('[data-act="stat-filter"]')]; const gridEl=card.querySelector('.stu-grid'); const foot=card.querySelector('.sign-foot'); const finish=foot.querySelector('[data-act="finish-panel"]'); const btnTexts=[...card.querySelectorAll('button')].map(b=>b.textContent.trim()); return {cells:cells.map(x=>x.dataset.key+':'+x.querySelector('span').textContent+':'+x.querySelector('b').textContent), filterRow:!!card.querySelector('.filter-row'), actRow:!!card.querySelector('.act-row'), allText:card.querySelector('.sign-tools [data-act="all-present"]')?.textContent.trim(), finish:finish?.textContent.trim(), footBtns:[...foot.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), finishAfterGrid:!!(gridEl.compareDocumentPosition(finish)&Node.DOCUMENT_POSITION_FOLLOWING), legacy:btnTexts.filter(t=>['一键全到','补签','课堂表现','完成点名'].includes(t))};`);
    assert(layout4.filterRow === false && layout4.actRow === false && layout4.legacy.length === 0, '去掉筛选按钮行与「一键全到/补签/课堂表现/完成点名」整行按钮');
    assert(layout4.cells.join(',') === 'present:已到:0,unmarked:未标记:4,leave:请假:0,absent:旷课:0', '上方 4 个统计格（已到/未标记/请假/旷课）本身即筛选入口');
    assert(layout4.allText === '全选', '搜索框右侧提供「全选」按钮');
    assert(layout4.finish === '完成签到' && layout4.footBtns.join(',') === '完成签到' && layout4.finishAfterGrid, '未开始时底栏只有一个「完成签到」按钮（在姓名卡片下方），不显示截图/删除');
    await takeShot('home-cards');
    await ev(`const bs=[...document.querySelectorAll('[data-act="tap-student"]')]; bs[0].click(); bs[1].click();`);
    await sleep(350);
    assert(await ev(`return window.__YS.DB.state.sessions.length===1 && window.__YS.DB.state.sessions[0].status==='in_progress' && window.__YS.DB.state.sessions[0].rosterSnapshot.length===4`), '首次点击自动生成进行中的课次');
    assert(await ev(`return window.__YS.DB.state.attendance.filter(a=>a.status==='present').length === 2`), '2 人记为到课');

    console.log('5. 请假与完成点名（未标记不再弹选项，保持未标记）');
    await ev(`document.querySelectorAll('[data-act="status-menu"]')[2].click();`);
    await wait('document.querySelector("[data-st=\'leave\']")', '状态菜单');
    await ev(`document.querySelector('[data-st="leave"]').click();`);
    await wait('document.querySelector("#lv-type")', '请假弹窗');
    await ev(`document.querySelector('#lv-reason').value='感冒'; document.querySelector('.modal [data-ok]').click();`);
    await sleep(150);
    assert(await ev(`return window.__YS.DB.state.attendance.some(a=>a.status==='leave'&&a.leaveReason==='感冒')`), '请假登记成功');
    await takeShot('session-cards');
    await ev(`document.querySelector('[data-act="finish-panel"]').click();`);
    await wait('document.querySelector(".modal [data-ok]")', '完成点名确认弹窗');
    const finTxt = await ev(`return document.querySelector('.modal').textContent`);
    assert(finTxt.includes('还有 1 人未标记') && finTxt.includes('保持未标记'), '提示未标记人数并说明保持未标记');
    assert(await ev(`return document.querySelectorAll('.modal input[name=up]').length === 0 && !document.querySelector('.modal').textContent.includes('全部记为旷课') && !document.querySelector('.modal').textContent.includes('返回继续点名')`), '完成签到弹窗已去掉「全部记旷课 / 保持未标记 / 返回继续点名」三个选项');
    await ev(`document.querySelector('.modal [data-ok]').click();`);
    await sleep(200);
    assert(await ev(`return window.__YS.DB.state.sessions[0].status === 'finished' && window.__YS.DB.state.sessions[0].unmarkedPolicy === 'keep'`), '点名完成归档，未标记保持未标记');
    assert(await ev(`return !window.__YS.DB.state.attendance.some(a=>a.status==='absent')`), '未标记学生不再被自动记为旷课');

    console.log('6. 一天只点名一次（当天已完成首页直接显示记录）与点卡片看表现 / 三点补签');
    await ev(`document.querySelector('[data-tab="home"]').click();`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('.sign-card.is-finished') && document.querySelector('.sign-card .status-pill')?.textContent === '已完成'`), '当天完成点名后首页直接显示今日已完成记录（不再回到未开始草稿）');
    assert(await ev(`return window.__YS.DB.state.sessions.filter(s=>s.classId===window.__YS.DB.state.classes[0].id).length === 1`), '当天只保留一条签到记录');
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click();`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal').textContent.includes('上课表现')`, '已完成课次点卡片打开上课表现');
    assert(await ev(`return document.querySelector('.modal').textContent.includes('张三') && !!document.querySelector('.modal .perf-more') && !!document.querySelector('.modal [data-tag]')`), '已完成课次点学生卡片弹出该学生的上课表现（含三点改状态入口）');
    await takeShot('student-perf');
    await ev(`document.querySelector('.modal [data-close]').click();`);
    await sleep(100);
    assert(await ev(`return window.__YS.DB.state.sessions.length === 1`), '同一天再次点击学生不会生成第二条签到记录');
    assert(await ev(`return document.querySelector('.sign-hint').textContent.includes('一天只记录一次')`), '已完成记录提示一天只记录一次');
    await ev(`document.querySelectorAll('[data-act="status-menu"]')[3].click();`);
    await wait(`document.querySelector('[data-st="late"]')`, '卡片三个点打开状态菜单');
    assert(await ev(`const m=document.querySelector('.modal'); const bs=[...m.querySelectorAll('.modal-foot button')].map(b=>b.textContent.trim()); return m.textContent.includes('修改签到状态') && bs.join(',')==='编辑学生档案,取消' && !m.querySelector('[data-act="open-perf"]') && m.querySelectorAll('.status-grid [data-st]').length===3 && !/早退|旷课|免考勤/.test(m.querySelector('.status-grid').textContent) && !!m.querySelector('.modal-hd') && !!m.querySelector('.st-opt .st-dot');`), '三个点打开修改签到状态弹窗：状态只剩到课/迟到补签/请假（去掉早退、旷课、免考勤）+ 底部仅「编辑学生档案」「取消」两个按钮');
    await ev(`document.querySelector('[data-st="late"]').click(); return true;`);
    await sleep(220);
    assert(await ev(`return window.__YS.DB.state.attendance.some(a=>a.status==='late'&&a.markType==='makeup')`), '迟到补签记为迟到（自动留迟到分钟）');

    console.log('7. 点学生卡片记录上课表现');
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click();`);
    await wait(`document.querySelector('.modal [data-tag]') && document.querySelector('.modal [data-score]')`, '上课表现弹窗');
    await ev(`const m=document.querySelector('.modal'); m.querySelector('[data-tag]').click(); m.querySelector('[data-score]').value='95'; return true;`);
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.state.performance.some(p=>p.score==='95'&&p.tags.length===1)`, '上课表现保存', 40);
    assert(await ev(`return window.__YS.DB.state.performance.some(p=>p.score==='95'&&p.tags.length===1)`), '表现标签与分数保存');

    console.log('8. Excel 导出（统计页导出弹窗：先选分类、确认后下载、带老师署名）');
    await ev(`window.__captured=[]; XLSX.writeFile=(wb,name)=>{window.__captured.push({wb,name});};`);
    await ev(`window.__YS.V.tab='stats'; window.__YS.render();`);
    assert(await ev(`return !document.querySelector('[data-tab="export"]') && !!document.querySelector('.stats-head [data-act="open-export"]')`), '导出不再占底栏，统计页头部有导出入口');
    await ev(`document.querySelector('.stats-head [data-act="open-export"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-act="ex-download"]')`, '导出弹窗');
    await takeShot('export-panel');
    await ev(`document.querySelector('.modal [data-act="ex-cat"][data-key="matrix"]').click();`);
    await sleep(120);
    assert(await ev(`return window.__captured.length === 0 && !!document.querySelector('.modal') && document.querySelector('.modal .ex-cat.active')?.dataset.key === 'matrix'`), '导出弹窗点分类只切换选择，不自动下载');
    await ev(`document.querySelector('.modal [data-act="ex-download"]').click();`);
    await sleep(120);
    assert(await ev(`return !!document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('出勤统计') && window.__captured.length === 0`), '点「下载所选报表」先弹确认框，未确认不下载');
    await ev(`document.querySelector('.modal [data-no]').click();`);
    await sleep(100);
    assert(await ev(`return window.__captured.length === 0 && !document.querySelector('.modal')`), '取消确认后不下载');
    await ev(`window.__YS.render(); document.querySelector('.stats-head [data-act="open-export"]').click(); document.querySelector('.modal [data-act="ex-cat"][data-key="session"]').click(); return true;`);
    await sleep(120);
    assert(await ev(`return !!document.querySelector('.modal #ex-session-id') && window.__captured.length === 0`), '单次课签到表分类显示课次选择，仍不自动下载');
    await ev(`document.querySelector('.modal [data-act="ex-cat"][data-key="all"]').click();`);
    await sleep(100);
    await ev(`document.querySelector('.modal [data-act="ex-download"]').click();`);
    await sleep(120);
    await ev(`document.querySelector('.modal [data-yes]').click();`);
    await sleep(300);
    const book = await ev(`return {n:window.__captured.length, name:window.__captured[0]?.name, sheets:window.__captured[0]?.wb.SheetNames, sig:window.__captured[0]?.wb.Sheets['花名册']?.A2?.v};`);
    assert(book.n >= 1 && book.sheets.length === 5, '确认后生成 5 个 Sheet 的综合报表');
    assert(book.name.includes('张明'), '文件名含老师姓名');
    assert(String(book.sig).includes('授课教师：张明') && !String(book.sig).includes('学期'), '报表页眉含老师署名且不再含学期');
    await ev(`window.__YS.render(); document.querySelector('.stats-head [data-act="open-export"]').click(); document.querySelector('.modal [data-act="ex-cat"][data-key="session"]').click(); return true;`);
    await sleep(100);
    await ev(`document.querySelector('.modal [data-act="ex-download"]').click();`);
    await sleep(120);
    assert(await ev(`return !!document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('单次课签到表') && window.__captured.length === 1`), '单次课签到表也需确认后才下载');
    await ev(`document.querySelector('.modal [data-yes]').click();`);
    await sleep(250);
    const sessBook = await ev(`return {n:window.__captured.length, name:window.__captured[1]?.name, sheets:window.__captured[1]?.wb.SheetNames};`);
    assert(sessBook.n === 2 && sessBook.sheets.join(',') === '签到表' && sessBook.name.includes('签到表') && sessBook.name.includes('张明'), '确认后导出单次课签到表');

    console.log('9. 备份与恢复');
    const snap = await ev(`return JSON.stringify(window.__YS.DB.snapshot());`);
    assert(JSON.parse(snap).format === 'yunyu-signin-backup' && JSON.parse(snap).students.length === 4, '全量备份包含全部数据');
    await ev(`return (async()=>{ await window.__YS.DB.clearAll(); await window.__YS.DB.importSnapshot(JSON.parse(${JSON.stringify(snap)})); window.__YS.render(); })()`);
    await sleep(200);
    assert(await ev(`return window.__YS.DB.state.students.length===4 && window.__YS.DB.state.attendance.length===4`), '备份恢复完整');

    console.log('10. OJ 页面解析器（真实页面 HTML 夹具）');
    const fixtureSpec = [
      ['class', 'class.html', '/teamnew/306', 'class'],
      ['homeworks', 'homeworks.html', '/teamnew/306/homeworks?page=1', 'class_homeworks'],
      ['problem', 'problem.html', '/homework/4865/problem', 'homework_problem'],
      ['ranklist', 'ranklist.html', '/homework/4865/ranklist', 'ranklist'],
      ['teams', 'teamsnew.html', '/teamsnew', 'teams']
    ];
    const FIXTURES = {};
    for (const [k, file, route, mode] of fixtureSpec) {
      const html = fs.readFileSync(path.join(FIX, file), 'utf8');
      const title = (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
      const body = ((html.match(/<body[\s>]([\s\S]*?)<\/body>/i) || [])[1] || '').replace(/<script[\s\S]*?<\/script>/gi, '');
      FIXTURES[k] = { title, body, route, mode };
    }
    await send('Runtime.evaluate', { expression: 'window.__FIX=' + JSON.stringify(FIXTURES) });
    await ev(`return (async()=>{ window.__PARSER_SRC = await (await fetch('js/oj-parser.js')).text(); return window.__PARSER_SRC.length; })()`);
    const parsed = {};
    for (const [k] of fixtureSpec) {
      const r = await ev(`return (async()=>{
        const f=window.__FIX['${k}'];
        const ifr=document.createElement('iframe'); ifr.style.cssText='position:absolute;left:-9999px;width:400px;height:400px';
        document.body.appendChild(ifr);
        await new Promise(res=>{ ifr.onload=res; ifr.srcdoc='<!doctype html><html><head><title>'+f.title+'</title></head><body>'+f.body+'</body></html>'; });
        const w=ifr.contentWindow;
        const fakeLoc={pathname:f.route.split('?')[0],search:f.route.includes('?')?'?'+f.route.split('?')[1]:'',href:'http://127.0.0.1'+f.route};
        const factory=new Function('window','document','location',window.__PARSER_SRC+'\\nreturn window.YUNYU_OJ_PARSE;');
        const out=factory(w,w.document,fakeLoc)(f.mode);
        ifr.remove(); return out;
      })()`);
      parsed[k] = r;
      assert(r.ok === true, `解析 ${k} 成功` + (r.reason ? '（' + r.reason + '）' : ''));
    }
    assert(parsed.class.students.length === 3 && parsed.class.students[0].ojUsername === 'wc136' && parsed.class.students[0].name === '', '网站没写真实姓名（姓名=账号）解析为空');
    assert(parsed.class.students[1].ojUsername === 'wc137' && parsed.class.students[1].name === '刘柯羽', '有真实姓名的成员正常解析');
    assert(parsed.homeworks.totalPages === 4 && parsed.homeworks.homeworks.length === 10 && parsed.homeworks.homeworks[0].hwId === '4865', '班级作业列表与分页解析正确');
    assert(parsed.problem.problems.length === 7 && parsed.problem.problems[0].label === 'A', '作业题目列表解析正确');
    assert(parsed.ranklist.rows.length === 3 && parsed.ranklist.columns.length === 7 && parsed.ranklist.rows[1].ojUsername === 'wc137', '排行榜姓名/账号/题目列解析正确');
    assert(parsed.teams.ok === true && parsed.teams.created.length === 24, '班级列表页「我创建的组」解析出 24 个班级');
    assert(parsed.teams.created[0].id === '353' && parsed.teams.created[0].name === 'lyh2026'
      && parsed.teams.created.some(x => x.id === '306' && x.name === 'wc2026秋季零基础班')
      && !parsed.teams.created.some(x => x.name === '所有用户' || x.id === '1'), '班级编号与名称正确，且不包含「所有用户」');
    await send('Runtime.evaluate', { expression: 'window.__PARSED=' + JSON.stringify(parsed) });

    console.log('11. 班级号绑定与名单差异合并');
    await ev(`return (async()=>{
      const c=window.__YS.DB.state.classes[0];
      await window.__YS.DB.put('ojClasses',{id:'306',alias:'wc2026秋季零基础班',localClassId:c.id,createdAt:Date.now()});
      const wc=window.__YS.DB.state.students.find(s=>s.ojAccount==='stu_a');
      if(wc){wc.name='本地改名136';wc.ojAccount='wc136';await window.__YS.DB.put('students',wc);}
      window.__MC=await window.__YS.OJ.applyMembers('306',window.__PARSED.class,c.id);
    })()`);
    const mstat = await ev(`return window.__MC`);
    assert(mstat.added === 2 && mstat.diff === 0 && mstat.missing === 3 && mstat.localNameKept === 1, `成员合并统计：新增 ${mstat.added}、手改保留 ${mstat.localNameKept}、网站已无 ${mstat.missing}`);
    assert(await ev(`return window.__YS.DB.state.students.some(s=>s.ojAccount==='wc136'&&s.name==='本地改名136'&&s.localEdited===1)`), '软件内手改过的姓名重新拉取时保留本机值');
    assert(await ev(`return window.__YS.DB.state.students.some(s=>s.ojAccount==='stu_b'&&s.ojMissing===1)`), '网站名单已无的学生保留并标记');
    await ev(`return (async()=>{
      const c=window.__YS.DB.state.classes[0];
      const p2=JSON.parse(JSON.stringify(window.__PARSED.class));
      p2.students.find(x=>x.ojUsername==='wc137').name='刘柯羽改名';
      p2.students.find(x=>x.ojUsername==='wc136').name='网站名136';
      window.__MC2=await window.__YS.OJ.applyMembers('306',p2,c.id);
    })()`);
    assert(await ev(`return window.__YS.DB.state.students.some(s=>s.ojAccount==='wc137'&&s.name==='刘柯羽改名'&&s.localEdited===0)`), '未手改姓名的学生跟随网站改名自动更新');
    assert(await ev(`return window.__YS.DB.state.students.some(s=>s.ojAccount==='wc136'&&s.name==='本地改名136')`), '手改姓名不被网站改名覆盖');

    console.log('12. 作业列表与排行榜快照');
    await ev(`return (async()=>{
      await window.__YS.OJ.applyHomeworks('306',window.__PARSED.homeworks.homeworks);
      window.__RS1=await window.__YS.OJ.applyRank(window.__PARSED.ranklist,'306');
      window.__YS.DB.state.ui.ojHwId='4865';
      window.__RS2=await window.__YS.OJ.applyRank(window.__PARSED.ranklist,'306');
      window.__HIST2=window.__YS.DB.state.ojRankHistory.length;
      const mod=JSON.parse(JSON.stringify(window.__PARSED.ranklist));
      mod.rows[0].score=90; mod.rows[0].problems[Object.keys(mod.rows[0].problems)[0]]='90';
      window.__RS3=await window.__YS.OJ.applyRank(mod,'306');
      window.__RS4=await window.__YS.OJ.applyRank(window.__PARSED.ranklist,'306');
      window.__HIST4=window.__YS.DB.state.ojRankHistory.length;
    })()`);
    assert(await ev(`return window.__YS.DB.state.ojHomeworks.length===10`), '10 项作业已缓存');
    assert(await ev(`return window.__YS.DB.state.ojRanks.length===3 && window.__YS.DB.state.ojRanks[0].account==='novice'`), '排行榜快照含 OJ 账号与得分');
    assert(await ev(`return window.__RS1.unchanged===false && window.__RS2.unchanged===true && window.__HIST2===0`), '排行榜内容未变化时再次拉取不重写快照、不留历史（没更新就不动）');
    assert(await ev(`return window.__RS3.unchanged===false && window.__RS4.unchanged===false && window.__HIST4===2`), '排行榜内容变化时才更新快照并把旧快照留作历史');

    console.log('13. OJ tab 取消，班级详情弹窗收拢班号绑定 / 重拉 / 账号管理 / 同步记录');
    assert(await ev(`return typeof window.__YS.OJ.summary === 'undefined' && typeof window.__YS.OJ.fetchHomeworkDetail === 'undefined'`), '已清理不再使用的三向汇总与旧作业明细接口');
    assert(await ev(`return !document.querySelector('[data-tab="oj"]') && window.__YS.V.tab !== 'oj'`), '底部导航不再有 OJ 独立模块');
    await ev(`window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    await sleep(120);
    await ev(`return (async()=>{ await window.__YS.DB.put('ojSyncLogs', { id:'sync_t13', classNo:'306', at:Date.now(), mode:'class', ok:true, reason:'', url:'' }); window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.render(); document.querySelector('.sign-top-main').click(); return true; })()`);
    await wait(`document.querySelector('.modal [data-act="oj-sync"]')`, '班级详情弹窗打开', 40);
    const cd = await ev(`const c=window.__YS.DB.activeClass(); const m=document.querySelector('.modal'); const t=m.textContent; const fold=m.querySelector('details.cd-fold');
      const kpi=m.querySelector('.cd-kpi-btn[data-act="oj-sync"]'); const kpis=[...m.querySelectorAll('.cd-kpis > *')]; const foot=[...m.querySelectorAll('.cd-foot .btn')];
      return {name:t.includes(c.name), no:t.includes('班号 ' + (c.ojClassNo||'')), sync:!!kpi, kpiTxt:kpi?kpi.textContent.replace(/\\s+/g,' ').trim():'', kpiCount:kpis.length, firstKpi:kpis[0]?kpis[0].textContent.replace(/\\s+/g,' ').trim():'', secondIsBtn:kpis[1]===kpi, noCard:!t.includes('OJ 同步'), noUnbind:!m.querySelector('[data-act="oj-del-bind"]')&&!t.includes('解除绑定'), linkUnderTitle:!!m.querySelector('.cd-hd-link .link'), titleCopy:!!m.querySelector('h3[data-act="copy-link"]'), noAcc:!m.querySelector('[data-act="oj-account-manager"]')&&!t.includes('账号凭证'), logsFold:!!fold&&!fold.open&&t.includes('最近同步记录'), aliasInput:!m.querySelector('#oj-alias'), footOrder:foot.length===2&&foot[0].dataset.act==='del-class'&&foot[1].dataset.act==='edit-class'};`);
    assert(cd.name && cd.no && cd.sync && cd.kpiCount === 2 && cd.firstKpi.includes('已同步作业') && cd.secondIsBtn && /^\d+ 人 (\d{1,2}:\d{2}|未同步)$/.test(cd.kpiTxt) && cd.noCard && cd.noUnbind && cd.linkUnderTitle && cd.titleCopy && cd.noAcc && cd.logsFold && cd.aliasInput && cd.footOrder,
      '班级详情：两张信息卡（已同步作业 + 可点人数卡「N 人」与时间/未同步），副标题用「班号」，无独立解除绑定、底部按钮为 删除→编辑、链接在标题下且点标题复制、同步记录默认折叠、无账号管理、无别名输入 ' + JSON.stringify(cd));
    await ev(`document.querySelector('.modal [data-act="oj-sync"]').click(); return true;`);
    await sleep(150);
    assert(await ev(`const m=document.querySelector('.modal'); return !!m && m.textContent.includes('当前是浏览器预览') && !!m.querySelector('.cd-kpi-btn[data-act="oj-sync"]') && !!m.querySelector('.cd-kpi-tap')`), '点人数卡触发合并同步（浏览器预览提示需在 APK 内完成，弹窗就地刷新）');
    const lg13 = await ev(`const m=document.querySelector('.modal'); const d=m.querySelector('details.cd-fold'); const before=d.open; d.open=true; const rows=[...d.querySelectorAll('.cd-log')]; const txt=rows[0]?rows[0].textContent:''; d.open=false; return {before, rows:rows.length, txt, chev:!!d.querySelector('.chev')};`);
    assert(lg13.before === false && lg13.rows >= 1 && lg13.txt.includes('班号 306 · class') && lg13.chev, '同步记录默认折叠，展开后列出同步记录（时间/班号/模式/成功标记） ' + JSON.stringify(lg13));
    await takeShot('class-detail');
    await ev(`window.__YS.V.ojMsg=''; U.closeModal(); return true;`);

    console.log('14. 备份恢复包含 OJ 联动数据');
    const snap2 = await ev(`return JSON.stringify(window.__YS.DB.snapshot());`);
    const s2 = JSON.parse(snap2);
    assert(s2.ojClasses.length === 1 && s2.ojMembers.length === 3 && s2.ojRanks.length === 3, '全量备份包含班级号/成员/排行榜快照');
    await ev(`return (async()=>{ await window.__YS.DB.clearAll(); await window.__YS.DB.importSnapshot(JSON.parse(${JSON.stringify(snap2)})); window.__YS.render(); })()`);
    await sleep(200);
    assert(await ev(`return window.__YS.DB.state.ojRanks.length===3 && window.__YS.DB.state.ojHomeworks.length===10`), '恢复后 OJ 数据完整');

    console.log('15. 应用内检查更新（GitHub 镜像链路）');
    await ev(`window.__openSettings()`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('#updater-body')`), '设置页含检查更新面板');
    assert(await ev(`return !document.querySelector('#se-semester') && !document.querySelector('#view').textContent.includes('学期')`), '设置页不再出现学期输入项');
    const mf = await ev(`return window.__YS.Updater.check(true)`);
    assert(mf && mf.version === '9.9.9' && mf.code === 99, '从版本清单识别新版本');
    assert(await ev(`return window.__YS.Updater.hasUpdate() && !!document.querySelector('.upd-banner')`), '发现新版本显示顶部更新横幅');
    if (process.env.SHOT) {
      fs.mkdirSync(path.join(ROOT, '.shots'), { recursive: true });
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.writeFileSync(path.join(ROOT, '.shots', 'settings.png'), Buffer.from(shot.result.data, 'base64'));
    }
    await ev(`return window.__YS.Updater.download(false)`);
    await sleep(200);
    assert(await ev(`return window.__dl.includes('yunyu-signin-9.9.9.apk')`), '镜像下载经 SHA-256 校验后产出安装包');
    const bad = await ev(`return (async()=>{
      const u=window.__YS.Updater;
      u._debugSet({state:'available',mirror:'',percent:0,message:''},
        {version:'9.9.9',code:99,notes:'',apk:{name:'yunyu-signin-9.9.9.apk',size:33,sha256:'deadbeef'}});
      await u.download(false);
      return u.getStatus();
    })()`);
    assert(bad.state === 'error' && /校验失败|所有镜像均失败/.test(bad.message), 'SHA-256 不符时拒绝安装' + ' [status=' + JSON.stringify(bad) + ']');

    console.log('16. 更新体验（2.1.0：按版本忽略 / 并发去重 / 授权返回自动续装 / 旧标记迁移）');
    const mBase = { version: '9.9.9', code: 99, notes: '', apk: { name: 'yunyu-signin-9.9.9.apk', size: 1, sha256: 'ab' } };
    await ev(`localStorage.removeItem('signin_update_dismiss');
      window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:''}, ${JSON.stringify(mBase)});
      return true;`);
    assert(await ev(`return !!document.querySelector('.upd-banner')`), '重置后显示新版本横幅');
    await ev(`document.querySelector('#update-banner [data-upd="close"]').click(); return true;`);
    assert(await ev(`return localStorage.getItem('signin_update_dismiss') === '9.9.9' && document.querySelector('#update-banner').innerHTML === ''`), '忽略后按版本号记录且横幅消失');
    await ev(`window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:''}, ${JSON.stringify(mBase)}); return true;`);
    assert(await ev(`return document.querySelector('#update-banner').innerHTML === ''`), '同一版本再次出现仍保持忽略');
    const mNext = { version: '9.9.10', code: 100, notes: '', apk: { name: 'yunyu-signin-9.9.10.apk', size: 1, sha256: 'cd' } };
    await ev(`window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:''}, ${JSON.stringify(mNext)}); return true;`);
    assert(await ev(`return (document.querySelector('#update-banner').innerHTML||'').includes('9.9.10')`), '出现更高版本时横幅重新提示');

    await ev(`window.__mfReq=0; const __of=window.fetch;
      window.fetch=(...a)=>{ if(String(a[0]).includes('/__mock/version.json')) window.__mfReq++; return __of.call(window,...a); };
      localStorage.setItem('signin_auto_update','0');
      window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:''}, ${JSON.stringify(mBase)});
      return true;`);
    await ev(`return Promise.all([window.__YS.Updater.check(true), window.__YS.Updater.check(true), window.__YS.Updater.check(true)])`);
    assert(await ev(`return window.__mfReq === 1`), '3 个并发 check 只请求 1 次版本清单');

    await ev(`window.__installCalls=0; window.__canCalls=0; window.__allowed=false;
      window.Capacitor={ isNativePlatform:()=>true, Plugins:{ SigninNative:{
        getVersion: async()=>({version:'2.1.0',code:5}),
        canInstall: async()=>{ window.__canCalls++; return {allowed:window.__allowed}; },
        installCached: async()=>{ window.__installCalls++; return {}; },
        addListener: ()=>{}
      }}};
      try { Object.defineProperty(document,'visibilityState',{get:()=> 'visible', configurable:true}); } catch(e) {}
      window.__YS.Updater._debugSet({state:'ready-install',mirror:'',percent:100,message:'等待授权'}, ${JSON.stringify(mBase)});
      document.dispatchEvent(new Event('visibilitychange'));
      return true;`);
    await sleep(250);
    assert(await ev(`return window.__canCalls >= 1 && window.__installCalls === 0 && window.__YS.Updater.getStatus().state === 'ready-install'`), '未授权返回时留在 ready-install，不擅自安装');
    await ev(`window.__allowed = true; document.dispatchEvent(new Event('visibilitychange')); return true;`);
    await wait('window.__YS.Updater.getStatus().state === "done" && window.__installCalls === 1', '授权返回后自动续装');
    await ev(`document.dispatchEvent(new Event('visibilitychange')); return true;`);
    await sleep(120);
    assert(await ev(`return window.__installCalls === 1`), '授权后自动调用 installCached 且不重复');

    await ev(`localStorage.setItem('signin_update_dismiss','1'); window.UPDATER_CONFIG.checkOnStart=false; return window.__YS.Updater.init();`);
    assert(await ev(`return localStorage.getItem('signin_update_dismiss') === ''`), '旧版忽略标记在启动时清除');
    assert(await ev(`return !!document.querySelector('#update-banner .upd-banner')`), '清除旧标记后新版本横幅正常提示');

    console.log('16b. 应用内更新下载进度（原生轮询兜底 + 进度条增量更新）');
    await ev(`window.__openSettings()`);
    await sleep(150);
    await ev(`window.__progCalls=0; window.__mockPct=0; window.__dlArgs=null;
      window.Capacitor={ isNativePlatform:()=>true, Plugins:{ SigninNative:{
        getVersion: async()=>({version:'2.11.1',code:18}),
        getDownloadProgress: async()=>{ window.__progCalls++; return {percent: window.__mockPct}; },
        downloadAndInstall: (o)=>{ window.__dlArgs=o; return new Promise(res=>{ window.__dlResolve=res; }); },
        installCached: async()=>({}), canInstall: async()=>({allowed:true}), addListener: ()=>{}
      }}};
      localStorage.setItem('signin_mirrors', JSON.stringify([{name:'测试镜像',url:'http://127.0.0.1:${PORT}/__mock/download/v{version}/{file}'}]));
      window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:''},
        {version:'9.9.9',code:99,notes:'',apk:{name:'yunyu-signin-9.9.9.apk',size:33,sha256:'x'}});
      window.__ysDlPromise = window.__YS.Updater.download(false);
      return true;`);
    await wait(`!!window.__dlArgs`, '原生下载方法被调用（测速后进入下载）', 60);
    assert(await ev(`return window.__dlArgs.urls.length >= 1 && window.__dlArgs.fileName === 'yunyu-signin-9.9.9.apk'`), '测速选线后把镜像列表交给原生下载');
    assert(await ev(`const el=document.querySelector('#upd-pct'); if(!el) return false; el.__mark=1; return !!document.querySelector('#upd-bar') && !!document.querySelector('#upd-msg')`), '下载中显示进度百分比与进度条');
    await ev(`window.__mockPct = 55; return true;`);
    await wait(`document.querySelector('#upd-pct')?.textContent === '55%'`, '轮询原生进度更新到 55%', 30);
    assert(await ev(`const bar=document.querySelector('#upd-bar'); const pct=document.querySelector('#upd-pct'); return bar.style.width === '55%' && pct.__mark === 1`), '进度条宽度随轮询更新，且只增量更新节点（不重建整页）');
    await ev(`window.__mockPct = 88; return true;`);
    await wait(`document.querySelector('#upd-pct')?.textContent === '88%'`, '进度继续推进到 88%', 30);
    const callsBeforeDone = await ev(`return window.__progCalls`);
    await ev(`window.__dlResolve({}); return true;`);
    await wait(`window.__YS.Updater.getStatus().state === 'done'`, '原生下载完成后进入 done', 40);
    await sleep(600);
    assert(await ev(`return window.__progCalls === ${callsBeforeDone}`), '下载结束后停止轮询原生进度');
    await ev(`window.Capacitor.Plugins.SigninNative = undefined; return true;`);

    console.log('17. 按班号建班自动拉取、姓名留空/网站补名/本机改名');
    await ev(`window.__OJ_MEMBERS=[{name:'',ojUsername:'wc201',userId:'201'},{name:'',ojUsername:'wc202',userId:'202'}];
      window.__OJ_CLASS_NAME='周末提高班 307';
      window.__OJ_TEAMS=[{id:'353',name:'lyh2026'},{id:'306',name:'wc2026秋季零基础班'},{id:'307',name:'周末提高班 307'}];
      window.__teamsFetches=0; window.__ojFetchLast=null;
      window.__YS.DB.state.settings.ojAutoSync=0;
      window.Capacitor={ isNativePlatform:()=>true, Plugins:{ OjBridge:{
        fetch: async (o)=>{
          const mode=o.mode; window.__ojFetchLast=o;
          if(mode==='teams'){ window.__teamsFetches++; return { ok:true, mode:'teams', created: window.__OJ_TEAMS.map(x=>Object.assign({},x)), joined: [{id:'2',name:'测试分组'}] }; }
          if(mode==='class') return { ok:true, mode:'class', className:window.__OJ_CLASS_NAME, classNo:'307',
            students: window.__OJ_MEMBERS.map(x=>Object.assign({},x)) };
          if(mode==='class_homeworks') return { ok:true, mode:'class_homeworks', classNo:'307', page:1, totalPages:1, homeworks:[] };
          return { ok:false, reason:'unexpected mode '+mode };
        },
        openLogin: async(opts)=>{ window.__loginOpts=opts; return {ok:true}; }
      }}};
      document.querySelector('[data-tab="home"]').click();
      return true;`);
    await ev(`document.querySelector('[data-act="new-class"]').click();`);
    await wait('document.querySelector("#c-oj")', '新建班级弹窗');
    await ev(`document.querySelector('#c-oj').value='307';
      document.querySelector('#c-name').value='';
      document.querySelector('.modal [data-ok]').click();`);
    await wait(`(()=>{const c=window.__YS.DB.state.classes.find(x=>x.ojClassNo==='307'); return c && window.__YS.DB.classStudents(c.id).length===2 && !window.__YS.V.ojBusy && (window.__YS.V.homeMsg||'').includes('名单已同步');})()`, '建班自动拉取名单', 80);
    const cls307 = await ev(`return (()=>{const c=window.__YS.DB.state.classes.find(x=>x.ojClassNo==='307'); const st=window.__YS.DB.classStudents(c.id); return {id:c.id,name:c.name,hasSem:Object.prototype.hasOwnProperty.call(c,'semester'),count:st.length,names:st.map(x=>x.name),accounts:st.map(x=>x.ojAccount),bound:window.__YS.DB.state.ojClasses.find(b=>b.id==='307').localClassId===c.id};})()`);
    assert(cls307.name === '周末提高班 307' && cls307.count === 2 && cls307.bound && !cls307.hasSem, '输入班号建班后自动拉取学生并采用 OJ 班级名（无学期字段）');
    await ev(`return window.__YS.OJ.openLogin()`);
    assert(await ev(`return window.__loginOpts && window.__loginOpts.prefillUser === 'novice'`), '打开 OJ 登录页时默认预填账号 novice');
    assert(cls307.names.every(n => n === '') && cls307.accounts.includes('wc201') && cls307.accounts.includes('wc202'), '网站没写真实姓名时姓名留空，保留 OJ 账号');
    assert(await ev(`return document.querySelectorAll('.stu-name .muted').length >= 2 && document.querySelector('#view').textContent.includes('未填姓名') && document.querySelector('#view').textContent.includes('OJ:wc201')`), '进入新班级首页直接显示学生列表，留空显示「未填姓名」');
    await ev(`window.__OJ_MEMBERS=[{name:'张三',ojUsername:'wc201',userId:'201'},{name:'李四',ojUsername:'wc202',userId:'202'}];
      document.querySelector('.sign-top-main').click(); return true;`);
    await wait(`document.querySelector('.modal [data-act="oj-sync"]')`, '班级详情弹窗（人数卡可点）', 40);
    const kpi17a = await ev(`const k=document.querySelector('.modal .cd-kpi-btn'); return {txt:k.textContent.replace(/\\s+/g,' ').trim(), count:[...document.querySelectorAll('.modal .cd-kpis > *')].length};`);
    assert(kpi17a.count === 2 && /^2 人 (\d{1,2}:\d{2}|未同步)$/.test(kpi17a.txt) && !kpi17a.txt.includes('名单同步') && !kpi17a.txt.includes('学生人数'), '班级详情两张卡：已同步作业 + 人数卡（「2 人」+ 时间/未同步） ' + JSON.stringify(kpi17a));
    await ev(`document.querySelector('.modal [data-act="oj-sync"]').click(); return true;`);
    await wait(`(()=>{const st=window.__YS.DB.state.students; return st.some(s=>s.ojAccount==='wc201'&&s.name==='张三') && st.some(s=>s.ojAccount==='wc202'&&s.name==='李四') && !window.__YS.V.ojBusy;})()`, '点人数卡一次同步名单与作业目录', 80);
    await sleep(120);
    assert(await ev(`return window.__YS.DB.state.students.filter(s=>s.classId===window.__YS.DB.state.ui.activeClassId && s.localEdited===0 && s.name).length===2 && (window.__YS.V.ojMsg||'').includes('同步完成：成员 2') && window.__YS.V.ojMsg.includes('作业')`), '点人数卡同时同步名单与作业目录并提示同步完成（成员 2）');
    const kpi17b = await ev(`const k=document.querySelector('.modal .cd-kpi-btn'); const b=window.__YS.DB.state.ojClasses.find(x=>x.id==='307'); return {txt:k.textContent.replace(/\\s+/g,' ').trim(), lastSyncAt:b.lastSyncAt||0, listCheckedAt:b.listCheckedAt||0, now:Date.now()};`);
    assert(/\d{1,2}:\d{2}/.test(kpi17b.txt) && kpi17b.lastSyncAt > kpi17b.now - 60000 && kpi17b.listCheckedAt > kpi17b.now - 60000, '人数卡第二行刷新为同步时间，作业目录时间 listCheckedAt 一并刷新 ' + JSON.stringify(kpi17b));
    await ev(`U.closeModal(); return true;`);
    await sleep(100);
    await ev(`window.__openSettings();`);
    await sleep(120);
    await ev(`document.querySelector('#view [data-act="open-students"]').click();`);
    await sleep(150);
    await ev(`const rows=[...document.querySelectorAll('[data-act="edit-student"]')]; const r=rows.find(x=>x.closest('.stu-card').textContent.includes('wc201')); r.click(); return true;`);
    await wait('document.querySelector("#f-name")', '编辑学生弹窗');
    await ev(`document.querySelector('#f-name').value='张三丰'; document.querySelector('.modal [data-ok]').click();`);
    await sleep(300);
    assert(await ev(`return (()=>{const s=window.__YS.DB.state.students.find(x=>x.ojAccount==='wc201'); return s.name==='张三丰' && s.localEdited===1;})()`), '软件内可修改学生姓名并记为手改');
    await ev(`document.querySelector('[data-tab="home"]').click();`);
    await sleep(150);
    await ev(`window.__OJ_MEMBERS=[{name:'网站新名',ojUsername:'wc201',userId:'201'},{name:'李四改',ojUsername:'wc202',userId:'202'}];
      document.querySelector('.sign-top-main').click(); return true;`);
    await wait(`document.querySelector('.modal [data-act="oj-sync"]')`, '班级详情弹窗', 40);
    await ev(`document.querySelector('.modal [data-act="oj-sync"]').click(); return true;`);
    await wait(`(()=>{const st=window.__YS.DB.state.students; return st.some(s=>s.ojAccount==='wc202'&&s.name==='李四改') && !window.__YS.V.ojBusy;})()`, '网站改名后再点人数卡同步');
    await sleep(80);
    assert(await ev(`return (()=>{const a=window.__YS.DB.state.students.find(s=>s.ojAccount==='wc201'); const b=window.__YS.DB.state.students.find(s=>s.ojAccount==='wc202'); const msg=window.__YS.V.ojMsg||''; return a.name==='张三丰' && b.name==='李四改' && msg.includes('同步完成：成员 2');})()`), '本机手改姓名不被覆盖，提示显示同步完成与成员数');
    await ev(`U.closeModal(); return true;`);
    await sleep(100);
    await ev(`const rows=[...document.querySelectorAll('[data-act="tap-student"]')]; rows[0].click();`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId===window.__YS.DB.state.ui.activeClassId && s.status==='in_progress')`, '新班级点击学生直接签到');
    assert(await ev(`return window.__YS.DB.state.attendance.filter(a=>{const s=window.__YS.DB.sessionOf(a.sessionId); return s && s.classId===window.__YS.DB.state.ui.activeClassId && a.status==='present';}).length===1`), '新班级点学生姓名即记到课（自动建课次）');

    console.log('18. 从「我创建的 OJ 班级」选择班级（不用记班号）');
    await ev(`document.querySelector('[data-tab="home"]').click();`);
    await sleep(120);
    await ev(`document.querySelector('[data-act="new-class"]').click();`);
    await wait('document.querySelector("#c-teams-load")', '建班弹窗的选班按钮');
    await ev(`document.querySelector('#c-teams-load').click();`);
    await wait(`document.querySelectorAll('#c-teams .team-opt').length === 3`, '读取我创建的 OJ 班级列表');
    await takeShot('team-pick');
    const pick = await ev(`const opts=[...document.querySelectorAll('#c-teams .team-opt')]; return {n:opts.length, names:opts.map(o=>o.dataset.teamName), ids:opts.map(o=>o.dataset.teamId), added:opts.filter(o=>o.classList.contains('added')).map(o=>o.dataset.teamId).sort(), tip:document.querySelector('#c-teams-tip').textContent, prefill:window.__ojFetchLast && window.__ojFetchLast.prefillUser, fetchUrl:window.__ojFetchLast && window.__ojFetchLast.url};`);
    assert(pick.n === 3 && pick.names.join(',') === 'lyh2026,wc2026秋季零基础班,周末提高班 307', '列出当前 OJ 账号创建的班级（名称 + 班号）');
    assert(pick.added.join(',') === '306,307', '已在本机的班级标记为已添加');
    assert(pick.prefill === 'novice' && /\/teamsnew$/.test(pick.fetchUrl), '读取班级列表时带上默认账号 novice 并访问 /teamsnew');
    await ev(`document.querySelector('#c-teams .team-opt[data-team-id="353"]').click();`);
    const sel = await ev(`return {oj:document.querySelector('#c-oj').value, name:document.querySelector('#c-name').value, active:document.querySelector('#c-teams .team-opt.active')?.dataset.teamId, tip:document.querySelector('#c-teams-tip').textContent};`);
    assert(sel.oj === '353' && sel.name === 'lyh2026' && sel.active === '353' && sel.tip.includes('已选择'), '点选班级自动填入班号和班级名称');
    await ev(`document.querySelector('#c-teams .team-opt[data-team-id="306"]').click();`);
    await sleep(250);
    assert(await ev(`return !document.querySelector('.modal') && window.__YS.DB.state.classes.find(c=>c.ojClassNo==='306').id === window.__YS.DB.state.ui.activeClassId`), '点选已添加的班级直接切换进入');
    await ev(`document.querySelector('[data-act="new-class"]').click();`);
    await wait('document.querySelector("#c-teams-load")', '再次打开建班弹窗');
    await ev(`document.querySelector('#c-teams-load').click();`);
    await wait(`document.querySelectorAll('#c-teams .team-opt').length === 3`, '再次读取班级列表');
    assert(await ev(`return window.__teamsFetches === 1`), '5 分钟内再次打开选班列表复用缓存，不重复打开 WebView');
    await ev(`document.querySelector('.modal [data-close]').click();`);

    console.log('19. 统计：作业就地展开 / 完整离线表 / 增量与重拉门槛 / 矩阵与学生明细 / 学生汇总');
    await ev(`document.querySelector('[data-act="pick-class"]') && [...document.querySelectorAll('[data-act="pick-class"]')].find(b=>b.textContent.includes('307')).click(); return true;`);
    await sleep(150);
    await ev(`window.__stHwFetches=0; window.__stProbFetches=0; window.__stRankFetches=[];
      window.__YS.OJ.bridge().fetch = async (o)=>{
        const mode=o.mode;
        if(mode==='class_homeworks'){ window.__stHwFetches++; return { ok:true, mode:'class_homeworks', classNo:'307', page:1, totalPages:1, homeworks:[
          { hwId:'9002', name:'12.20 作业', startTime:'2026-12-20 00:00:00', endTime:'2026-12-27 00:00:00', desc:'' },
          { hwId:'9001', name:'12.13 作业', startTime:'2026-12-13 00:00:00', endTime:'2026-12-20 00:00:00', desc:'' }
        ] }; }
        if(mode==='homework_problem'){
          window.__stProbFetches++;
          if(o.url.includes('9001')) return { ok:true, mode:'homework_problem', hwId:'9001', hwName:'12.13 作业', problems:[
            { index:'1', label:'A', title:'加法' }, { index:'2', label:'B', title:'减法' } ] };
          return { ok:true, mode:'homework_problem', hwId:'9002', hwName:'12.20 作业', problems:[
            { index:'1', label:'A', title:'乘法' } ] };
        }
        if(mode==='ranklist'){
          window.__stRankFetches.push(o.url);
          if(o.url.includes('9001')) return { ok:true, mode:'ranklist', hwId:'9001', hwName:'12.13 作业', columns:[{key:'1',label:'A.加法'},{key:'2',label:'B.减法'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:200, solved:2, problems:{'1':'100','2':'100'},
              codeLinks:{'1':'/submission/1001','2':'/submission/101'} },
            { rank:'2', name:'李四改', ojUsername:'wc202', userId:'202', score:100, solved:1, problems:{'1':'100','2':''},
              codeLinks:{'1':'/submission/1002','2':'/submission/102'} }
          ] };
          return { ok:true, mode:'ranklist', hwId:'9002', hwName:'12.20 作业', columns:[{key:'1',label:'A.乘法'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:0, solved:0, problems:{'1':''} },
            { rank:'2', name:'李四改', ojUsername:'wc202', userId:'202', score:0, solved:0, problems:{'1':''} }
          ] };
        }
        return { ok:false, reason:'unexpected mode '+mode };
      };
      return true;`);
    await ev(`document.querySelector('[data-tab="stats"]').click();`);
    await sleep(150);
    assert(await ev(`const tabs=[...document.querySelectorAll('#view .seg-tabs .seg')].map(x=>x.textContent.trim()); return document.querySelectorAll('#view .seg-tabs').length===1 && tabs.join('|')==='出勤记录|课堂作业|做题详情' && document.querySelector('.seg.active')?.textContent.trim() === '出勤记录'`), '统计页只有一层选项卡：出勤记录 → 课堂作业 → 做题详情，默认出勤记录');
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="homework"]').click();`);
    await sleep(150);
    assert(await ev(`return document.querySelector('.seg.active')?.textContent === '课堂作业' && document.querySelector('#view').textContent.includes('还没有作业数据') && !!document.querySelector('[data-act="hw-sync"]') && !document.querySelector('.sync-card')`), '切到「课堂作业」，不再有上方同步卡片，直接给出同步按钮与引导');
    await ev(`document.querySelector('[data-act="hw-sync"]').click();`);
    await wait(`!window.__YS.V.statsBusy && window.__YS.DB.state.ojHomeworks.filter(h=>h.classNo==='307').length===2`, '同步班级作业与全部完成情况', 80);
    await sleep(150);
    const statSync = await ev(`return {hwFetches:window.__stHwFetches, probFetches:window.__stProbFetches, ranks:window.__stRankFetches.length, rows:window.__YS.DB.state.ojRanks.filter(r=>['9001','9002'].includes(String(r.hwId))).length, msg:window.__YS.V.statsMsg, rowsUi:document.querySelectorAll('.hw-row').length, hwNames:[...document.querySelectorAll('.hw-row .hw-name')].map(x=>x.textContent), probs:[...window.__YS.DB.state.ojHomeworks.filter(h=>h.classNo==='307').sort((a,b)=>String(a.hwId).localeCompare(String(b.hwId))).map(h=>(h.problems||[]).map(p=>p.short+':'+p.title).join(','))]};`);
    assert(statSync.hwFetches === 1 && statSync.probFetches === 2 && statSync.ranks === 2 && statSync.rows === 4, `同步作业列表并逐项保存题目与完成情况（列表 ${statSync.hwFetches} 次、题目 ${statSync.probFetches} 次、排行 ${statSync.ranks} 次、快照 ${statSync.rows} 条）`);
    assert(statSync.probs.join('|') === 'A:加法,B:减法|A:乘法', '题目编号与标题以题目列表页为准写入本机（每个作业保留序号+标题）');
    assert(statSync.rowsUi === 2 && statSync.hwNames[0] === '12.20 作业' && statSync.hwNames[1] === '12.13 作业', '统计页列出该班全部作业（按时间倒序）');
    assert(statSync.msg.includes('2/2'), '同步结果提示本次拉取的作业数');
    assert(await ev(`return !document.querySelector('.hw-detail') && document.querySelectorAll('.hw-item').length === 2 && document.querySelectorAll('.stats-panel').length === 1 && !document.querySelector('.sync-card') && !document.querySelector('.detail-table') && !document.querySelector('.sum-list') && document.querySelectorAll('.stats-sub-row [data-act="hw-sync"]').length === 1 && document.querySelector('.stats-sub-row [data-act="hw-sync"]').dataset.mode === 'ask'`), '统计页只有一张统一卡片，作业说明行右侧仅一个同步主按钮');
    await takeShot('stats-list');
    const inc = await ev(`return window.__YS.OJ.syncAllRanks('307', { fetchList:false })`);
    assert(inc.ok && inc.targets === 0 && inc.synced === 0, '已缓存的作业不重复拉取（增量只补缺）');
    assert(await ev(`return window.__stRankFetches.length === 2 && window.__stProbFetches === 2`), '增量同步未发起额外题目/排行榜请求');

    await ev(`const rows=[...document.querySelectorAll('.hw-row')]; rows[1].click();`);
    await sleep(150);
    assert(await ev(`const d=document.querySelector('.hw-detail'); return window.__YS.V.hwSel === '9001' && !!d && d.closest('.hw-item')?.dataset.hw === '9001' && document.querySelectorAll('.hw-detail').length === 1 && document.querySelector('.hw-item[data-hw="9001"] .hw-row.active .hw-name')?.textContent === '12.13 作业'`), '点击某次作业条目，在该条目下方就地展开完成情况');
    const detail = await ev(`const d=document.querySelector('.hw-detail'); return {text:d.textContent, statNums:[...d.querySelectorAll('.stats-line .stat-pill b')].map(x=>x.textContent), okDots:d.querySelectorAll('.prob-dots i.ok').length, allDots:d.querySelectorAll('.prob-dots i').length, studentRows:d.querySelectorAll('.hw-stu-row').length, probs:[...d.querySelectorAll('.prob-item')].map(x=>x.textContent.replace(/\\s+/g,' ').trim())};`);
    assert(detail.statNums[0] === '1' && detail.statNums[1] === '1' && detail.statNums[2] === '0', `单次作业统计：全部完成 ${detail.statNums[0]}、部分完成 ${detail.statNums[1]}、未完成 ${detail.statNums[2]}`);
    assert(detail.okDots === 3 && detail.allDots === 4 && detail.studentRows === 2, '单次作业学生做题明细（每题通过标记）正确');
    assert(detail.probs.length === 2 && detail.probs[0].includes('加法') && detail.probs[0].includes('2/2') && detail.probs[1].includes('减法') && detail.probs[1].includes('1/2'), '各题通过情况显示题目编号、标题与通过人数');
    assert(detail.text.includes('张三丰') && detail.text.includes('李四改'), '作业详情显示学生姓名');
    await ev(`document.querySelector('.hw-row[data-id="9001"]').click();`);
    await sleep(120);
    assert(await ev(`return window.__YS.V.hwSel === '' && !document.querySelector('.hw-detail') && document.querySelectorAll('.hw-item').length === 2 && !!document.querySelector('.hw-row[data-id="9001"]')`), '再次点击该条目收起详情，列表结构保持原位');
    await ev(`document.querySelector('.hw-row[data-id="9001"]').click();`);
    await sleep(150);
    assert(await ev(`return window.__YS.V.hwSel === '9001' && !!document.querySelector('.hw-item[data-hw="9001"] .hw-detail')`), '重新展开该次作业详情');
    await takeShot('stats-homework');
    await ev(`document.querySelector('.hw-detail').scrollIntoView({block:'start'}); return true;`);
    await sleep(120);
    await takeShot('stats-detail');

    const rep = await ev(`const c=window.__YS.DB.state.classes.find(x=>x.ojClassNo==='307'); const r=window.__YS.OJ.homeworkReport('307',c.id); return {totals:r.totals, pstats:r.problemStats.map(p=>p.short+p.title+':'+p.passed+'/'+p.total), snap:r.snapCount, hw:r.totalHw, byHw0:r.overall[0].byHw.map(x=>x.name+':'+x.status+':'+x.solved+'/'+x.total), missed:r.overall[0].byHw.filter(x=>x.missed.length).map(x=>x.missed.map(m=>m.short+m.title).join(';'))};`);
    assert(rep.snap === 2 && rep.hw === 2 && rep.totals.problems === 3 && rep.totals.avgSolved === '1.5' && rep.totals.avgRate === 25, '离线汇总：已缓存 2 项、共 3 题、人均完成 1.5 题、平均完成率 25%');
    assert(rep.pstats.length === 3 && rep.pstats[0].includes('乘法') && rep.pstats[0].includes('0/2') && rep.pstats[1].includes('减法') && rep.pstats[1].includes('1/2'), '跨作业题目通过率总表按通过率从低到高（最薄弱：乘法 0/2，其次减法 1/2）');
    assert(rep.byHw0.join('|') === '12.20 作业:none:0/1|12.13 作业:done:2/2', '单个学生每次作业的完成状态与题数（张三丰：12.20 未完成 0/1，12.13 全部完成 2/2）');
    assert(rep.missed.length === 1 && rep.missed[0] === 'A乘法', '可定位学生未通过的题目编号与标题（张三丰未通过 A 乘法）');

    await ev(`document.querySelector('[data-act="stats-tab"][data-key="detail"]').click(); return true;`);
    await sleep(180);
    assert(await ev(`return window.__YS.V.statsTab === 'detail' && document.querySelector('.stats-seg .seg.active')?.textContent.trim()==='做题详情' && !!document.querySelector('.detail-table') && !document.querySelector('.hw-list') && !document.querySelector('.sum-list') && document.querySelectorAll('.stats-panel').length === 1`), '切到「做题详情」：学生汇总与完成矩阵合并为单表，作业列表隐藏');
    const mx = await ev(`const t=document.querySelector('.matrix-table'); return {rows:t?[...t.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(td=>td.textContent.replace(/\\s+/g,' ').trim())):[], hwHeads:t?[...t.querySelectorAll('.mx-hw')].map(x=>x.textContent):[]};`);
    assert(mx.rows.length === 2 && mx.hwHeads.join(',') === '12.20 作业,12.13 作业', '学生 × 作业 完成矩阵列出学生与各次作业列');
    assert(mx.rows[0].slice(1, 3).join(',') === '0/1,2/2' && mx.rows[1].slice(1, 3).join(',') === '0/1,1/2', '矩阵格子为每次作业完成题数/总题数（张三丰 0/1、2/2；李四改 0/1、1/2）');
    assert(await ev(`const pills=[...document.querySelectorAll('.stats-panel .stats-line .stat-pill b')].map(x=>x.textContent.trim()); return !!document.querySelector('.mx-legend') && pills.join('|')==='2/2|3|1.5|25%' && !document.querySelector('.dt-rate') && !!document.querySelector('.dt-hw') && document.querySelector('.detail-table thead th').textContent.trim()==='学生' && document.querySelector('.detail-table tbody tr').textContent.includes('作业 1/2')`), '做题详情顶部保留 4 项全局汇总，姓名列去掉百分比徽标只留作业/题数');
    await ev(`document.querySelector('.matrix-table').scrollIntoView({block:'center'}); return true;`);
    await sleep(150);
    await takeShot('stats-matrix');
    await ev(`document.querySelector('.matrix-table .mx-hw[data-id="9002"]').click(); return true;`);
    await sleep(300);
    assert(await ev(`return window.__YS.V.hwSel === '9002' && window.__YS.V.statsTab === 'homework' && document.querySelector('.stats-seg .seg.active')?.textContent.trim()==='课堂作业' && !!document.querySelector('.hw-item[data-hw="9002"] .hw-detail') && !document.querySelector('.hw-item[data-hw="9001"] .hw-detail')`), '点做题详情里的作业名，自动切回「课堂作业」并在列表就地展开该次作业');
    await ev(`document.querySelector('.hw-row[data-id="9001"]').click(); return true;`);
    await sleep(250);
    assert(await ev(`return window.__YS.V.hwSel === '9001' && !!document.querySelector('.hw-item[data-hw="9001"] .hw-detail')`), '再点 12.13 作业恢复展开');
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="detail"]').click(); return true;`);
    await sleep(180);
    await ev(`document.querySelector('.matrix-table').scrollIntoView({block:'center'}); return true;`);
    await sleep(120);
    await ev(`document.querySelector('.matrix-table [data-act="stu-hw"]').click(); return true;`);
    await sleep(150);
    const stuModal = await ev(`const m=document.querySelector('.modal'); return m?{title:m.querySelector('h3')?.textContent, text:m.textContent.replace(/\\s+/g,' ').trim(), rows:m.querySelectorAll('.shw-row').length}:null;`);
    assert(stuModal && stuModal.title.includes('张三丰') && stuModal.rows === 2, '点学生名打开该生各次作业完成明细');
    assert(stuModal.text.includes('未通过：A 乘法') && stuModal.text.includes('全部题目已通过') && stuModal.text.includes('2/3') && stuModal.text.includes('50%'), '学生明细列出每次作业的完成题数、未通过题目与总体完成情况');
    await takeShot('stats-student');
    await ev(`document.querySelector('.modal [data-close]').click();`);
    await sleep(120);

    const overall = await ev(`return [...document.querySelectorAll('.detail-table tbody tr')].map(r=>r.textContent.replace(/\\s+/g,' ').trim())`);
    assert(overall.length === 2, '做题详情单表列出全部学生（姓名下为作业/题数汇总，无百分比）');
    assert(overall[0].includes('张三丰') && !overall[0].includes('50%') && overall[0].includes('作业 1/2') && overall[0].includes('题 2/3'), '做题详情：张三丰 作业 1/2、题 2/3，与矩阵同行，不再重复显示 50%');
    assert(overall[1].includes('李四改') && !overall[1].includes('0%') && overall[1].includes('作业 0/2') && overall[1].includes('题 1/3'), '做题详情：李四改 作业 0/2、题 1/3，与矩阵同行，不再重复显示 0%');
    await takeShot('stats-summary');

    /* 重拉门槛：已有快照的单项重拉需确认 */
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="homework"]').click(); return true;`);
    await sleep(180);
    await ev(`document.querySelector('.hw-detail').scrollIntoView({block:'start'}); return true;`);
    await sleep(120);
    await ev(`document.querySelector('[data-act="hw-sync-one"]').click();`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('同步本次作业') && window.__stRankFetches.length === 2 && window.__stProbFetches === 2`), '已缓存的单次作业点「同步」先弹窗确认，未确认不发请求');
    await ev(`document.querySelector('.modal [data-no]').click();`);
    await sleep(120);
    assert(await ev(`return !document.querySelector('.modal') && window.__stRankFetches.length === 2`), '取消单项同步不发请求');
    await ev(`document.querySelector('[data-act="hw-sync-one"]').click();`);
    await sleep(120);
    await ev(`document.querySelector('.modal [data-yes]').click();`);
    await wait(`!window.__YS.V.statsBusy && window.__stRankFetches.length === 3 && window.__stProbFetches === 3`, '确认后同步本次作业', 80);
    await sleep(120);
    assert(await ev(`return (window.__YS.V.statsMsg||'').includes('已同步本次作业')`), '确认后只同步该次作业并提示完成');

    /* 单一同步入口：全部已缓存时弹窗双选，明确「刷新列表」与「全量重拉」的区别 */
    const syncBtn = await ev(`const bs=[...document.querySelectorAll('[data-act="hw-sync"]')]; return bs.length===1?{mode:bs[0].dataset.mode,label:bs[0].textContent.trim()}:null;`);
    assert(syncBtn && syncBtn.mode === 'ask' && syncBtn.label === '同步作业…', '作业说明行只有一个主同步按钮「同步作业…」，不再并排「全量重拉」');
    await ev(`document.querySelector('[data-act="hw-sync"]').click();`);
    await sleep(150);
    const syncModal = await ev(`const m=document.querySelector('.modal'); return {text:m?m.textContent.replace(/\\s+/g,' '):'', list:!!m?.querySelector('[data-list]'), full:!!m?.querySelector('[data-full]'), fetched:window.__stHwFetches, ranks:window.__stRankFetches.length};`);
    assert(syncModal.list && syncModal.full && syncModal.text.includes('刷新作业列表') && syncModal.text.includes('全量重拉全部') && syncModal.text.includes('2 项') && syncModal.fetched === 1 && syncModal.ranks === 3, '点主按钮弹出双选：刷新作业列表 / 全量重拉全部，说明差异且未发请求');
    await takeShot('sync-choice');
    await ev(`document.querySelector('.modal [data-no]').click();`);
    await sleep(120);
    assert(await ev(`return !document.querySelector('.modal') && window.__stRankFetches.length === 3 && window.__stHwFetches === 1`), '取消弹窗不发任何请求');

    await ev(`document.querySelector('[data-act="hw-sync"]').click();`);
    await sleep(120);
    await ev(`document.querySelector('.modal [data-full]').click();`);
    await wait(`!window.__YS.V.statsBusy && window.__stRankFetches.length === 5 && window.__stProbFetches === 5`, '全量重拉', 80);
    await sleep(120);
    assert(await ev(`return !document.querySelector('.modal') && window.__stHwFetches === 2 && (window.__YS.V.statsMsg||'').includes('全量重拉完成') && window.__YS.DB.state.ojRanks.filter(r=>['9001','9002'].includes(String(r.hwId))).length === 4`), '点「全量重拉全部」后逐项覆盖 2 项作业快照');

    await ev(`document.querySelector('[data-act="hw-sync"]').click();`);
    await sleep(120);
    await ev(`document.querySelector('.modal [data-list]').click();`);
    await wait(`!window.__YS.V.statsBusy && window.__stHwFetches === 3`, '刷新作业列表', 80);
    await sleep(120);
    assert(await ev(`return window.__stRankFetches.length === 5 && window.__stProbFetches === 5 && (window.__YS.V.statsMsg||'').includes('均已缓存')`), '点「刷新作业列表」只更新目录，不重复拉取已缓存的完成情况');

    await ev(`document.querySelector('[data-act="stats-tab"][data-key="attendance"]').click();`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('.seg.active') && document.querySelector('.seg.active').textContent === '出勤记录' && document.querySelector('#view').textContent.includes('出勤统计')`), '切到「出勤记录」正常（统计块 + 出勤统计表）');
    await takeShot('stats-attendance');
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="homework"]').click();`);
    await sleep(120);
    assert(await ev(`return window.__YS.V.statsTab === 'homework' && !!document.querySelector('.stats-panel .hw-list') && !!document.querySelector('.stats-panel .hw-detail') && !document.querySelector('.detail-table')`), '切回「课堂作业」保持上次展开的作业详情');
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="detail"]').click(); return true;`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('.dt-stu') && document.querySelectorAll('.stats-panel').length === 1 && !!document.querySelector('.stats-sub-row [data-act="shot-matrix"]')`), '切到「做题详情」数据保持，说明行右侧有「截图」按钮');

    console.log('20. 更新链路自检（清单并行回退 / 镜像实测排序与卡死兜底 / 新图标）');
    await ev(`localStorage.setItem('signin_mirrors', JSON.stringify([
        { name:'坏镜像', url:'http://127.0.0.1:${PORT}/__mock/bad/v{version}/{file}' },
        { name:'卡死镜像', url:'http://127.0.0.1:${PORT}/__mock/stall/v{version}/{file}' },
        { name:'好镜像', url:'http://127.0.0.1:${PORT}/__mock/good/v{version}/{file}' }
      ]));
      window.UPDATER_CONFIG.probeTimeout = 350;
      window.UPDATER_CONFIG.manifestTimeout = 2000;
      window.UPDATER_CONFIG.manifestDeadline = 2500;
      localStorage.setItem('signin_auto_update','0');
      window.__netLog = [];
      const __probeOldFetch = window.fetch;
      window.fetch = (...a) => { window.__netLog.push(String(a[0])); return __probeOldFetch.call(window, ...a); };
      window.__dl = [];
      window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''});
      return true;`);
    const mf20 = await ev(`return window.__YS.Updater.check(true)`);
    assert(mf20 && mf20.version === '9.9.9', '自定义清单成功时优先使用，不额外请求公网镜像');
    const net20 = await ev(`return window.__netLog.slice()`);
    assert(net20.length === 1 && net20[0].includes('/__mock/version.json'), '清单只请求 1 次（未并发请求内置公网镜像）' + ' [net=' + JSON.stringify(net20) + ']');
    await ev(`return window.__YS.Updater.download(false)`);
    await sleep(1200);
    const st20 = await ev(`return {st:window.__YS.Updater.getStatus(), dl:window.__dl.slice(), last:window.__netLog[window.__netLog.length-1], probes:window.__netLog.filter(u=>u.includes('/__mock/')).length}`);
    assert(st20.st.state === 'done' && st20.st.mirror === '好镜像' && st20.dl.includes('yunyu-signin-9.9.9.apk'), '镜像实测后优先走能出数据的好镜像（跳过 403 与卡死镜像）' + ' [status=' + JSON.stringify(st20.st) + ']');
    assert(st20.last.includes('/__mock/good/'), '校验下载最终落到好镜像');
    await ev(`window.__openSettings();`);
    await sleep(150);
    assert(await ev(`return document.querySelectorAll('.mirror-item i.bad').length === 2`), '设置页把 403 与卡死镜像标红，好镜像保持正常');
    const iconFiles = ['android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', 'web/img/app-icon.png'];
    assert(iconFiles.every(f => fs.existsSync(path.join(ROOT, f)) && fs.statSync(path.join(ROOT, f)).size > 2000), '新「签」字图标已生成到 Android 与网页端');

    console.log('21. 返回键：弹窗 / 子页 / 其它模块逐级返回，首页双击退出');
    await ev(`document.querySelector('[data-tab="home"]').click();`);
    await sleep(150);
    await ev(`document.querySelector('.sign-card [data-act="status-menu"]')?.click();`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('.modal') && window.__ysHandleBack() === 'handled' && !document.querySelector('.modal') && document.querySelector('#view').textContent.includes('课堂签到')`), '有弹窗时按返回只关闭弹窗，页面不退出');
    await ev(`window.__openSettings();`);
    await sleep(120);
    await ev(`document.querySelector('#view [data-act="open-students"]').click();`);
    await sleep(150);
    assert(await ev(`return window.__YS.V.sub === 'students' && window.__ysHandleBack() === 'handled' && window.__YS.V.sub === null && window.__YS.V.tab === 'settings' && !!document.querySelector('#oj-acc-card')`), '学生档案子页按返回回到设置页（不退出程序）');
    await ev(`document.querySelector('[data-tab="stats"]').click();`);
    await sleep(150);
    assert(await ev(`return window.__YS.V.tab === 'stats' && window.__ysHandleBack() === 'handled' && window.__YS.V.tab === 'home' && !!document.querySelector('.sign-card')`), '统计等其它模块按返回先回点名首页');
    const hb = await ev(`const a = window.__ysHandleBack(); const toast = document.querySelector('#toast-root').textContent; const b = window.__ysHandleBack(); return { a, toast, b };`);
    assert(hb.a === 'handled' && hb.toast.includes('再按一次') && hb.b === 'exit', '首页第一次返回提示「再按一次返回键退出应用」，第二次才退出');
    assert(await ev(`return window.__ysHandleBack() === 'handled' && document.querySelector('#toast-root').textContent.includes('再按一次')`), '退出判定后重新计时（下次返回仍需按两次）');

    console.log('22. 2.9.0 签到记录删除 / 签到情况截图 / 矩阵截图唤起微信 / 新图标');
    const iconFiles22 = ['tools/icon-source.png', 'web/img/app-icon.png', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_background.png', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png'];
    assert(iconFiles22.every(f => fs.existsSync(path.join(ROOT, f)) && fs.statSync(path.join(ROOT, f)).size > 3000), '新图标母版与自适应前景/背景位图均已生成');
    const adaptiveXml = fs.readFileSync(path.join(ROOT, 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
    assert(adaptiveXml.includes('@mipmap/ic_launcher_background') && adaptiveXml.includes('@mipmap/ic_launcher_foreground'), '自适应图标 XML 使用新位图前景/背景层');

    /* 矩阵截图（当前在 307 班统计页，已有 2 次作业 × 2 名学生矩阵） */
    await ev(`document.querySelector('[data-tab="stats"]').click(); return true;`);
    await sleep(150);
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="detail"]')?.click(); return true;`);
    await sleep(150);
    assert(await ev(`const row=document.querySelector('.stats-sub-row'); const bs=row?[...row.querySelectorAll('.mini-btn')]:[]; const land=row?.querySelector('[data-act="detail-landscape"]'); return bs.length===2 && bs[0].textContent.trim()==='截图' && land && land.textContent.trim()==='横屏' && Math.abs(row.getBoundingClientRect().right - land.getBoundingClientRect().right) < 14 && !document.querySelector('.stats-head [data-act="shot-matrix"]')`), '做题详情的信息行右侧并排「截图」「横屏」按钮，选项卡行保持干净');
    await ev(`window.__dl=[]; return true;`);
    await ev(`document.querySelector('[data-act="shot-matrix"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('做题详情'))`, '矩阵截图下载', 60);
    const mshot = await ev(`return (async()=>{ const c=window.__YS.DB.activeClass(); const r=await window.__YS.EX.matrixShot(c.id); return {w:r.width,h:r.height,n:r.hwCount,rows:r.studentCount,name:r.filename,prefix:r.dataUrl.slice(0,22),ft:window.__dl[window.__dl.length-1]}; })()`);
    assert(mshot.prefix === 'data:image/png;base64,' && mshot.w === 750 && mshot.n === 2 && mshot.rows === 2, '矩阵截图为 Canvas 生成的 PNG（2 次作业 × 2 名学生）');
    assert(mshot.name.includes('张明') && mshot.name.endsWith('做题详情.png') && mshot.ft.endsWith('做题详情.png'), '矩阵截图文件名含老师署名并触发下载');
    if (process.env.SHOT) {
      const d = await ev(`return window.__YS.EX.matrixShot(window.__YS.DB.activeClass().id).then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'matrix-shot.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    /* APK 内：保存相册 + 唤起微信发送（mock 原生插件） */
    await ev(`window.Capacitor.Plugins=window.Capacitor.Plugins||{}; window.__wxSaved=null; window.__wxShared=null;
      window.Capacitor.Plugins.SigninNative={
        saveImage: async(o)=>{ window.__wxSaved=o; return {location:'相册 Pictures/云屿签到/'+o.name}; },
        shareImage: async(o)=>{ window.__wxShared=o; return {ok:true, app:'wechat'}; }
      }; window.__dl=[]; return true;`);
    await ev(`document.querySelector('[data-act="shot-matrix"]').click(); return true;`);
    await wait(`!!window.__wxShared`, '矩阵截图保存并唤起微信', 60);
    const wx = await ev(`return {saveName:window.__wxSaved&&window.__wxSaved.name, savePng:(window.__wxSaved&&window.__wxSaved.dataUrl||'').slice(0,22), shareTarget:window.__wxShared&&window.__wxShared.target, shareName:window.__wxShared&&window.__wxShared.name, dl:window.__dl.length, toast:document.querySelector('#toast-root').textContent};`);
    assert(wx.saveName && wx.saveName.endsWith('做题详情.png') && wx.savePng === 'data:image/png;base64,' && wx.shareTarget === 'wechat' && wx.shareName === wx.saveName && wx.dl === 0, '矩阵截图：先在 APK 保存到相册，再以 target=wechat 唤起微信发送（不走网页下载）');
    assert(wx.toast.includes('截图已保存到相册') && wx.toast.includes('微信'), '提示截图已保存并正在唤起微信');
    await ev(`delete window.Capacitor.Plugins.SigninNative; return true;`);

    /* 造一条历史签到记录并切到 306 班（4 名学生） */
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      const c=S.classes.find(x=>x.ojClassNo==='306');
      const stus=DB.classStudents(c.id);
      const h={ id:'ses_hist_test', classId:c.id, course:'历史课次', date:'2026-12-20', startTime:'09:00', endTime:'10:00', room:'', teacherName:'张明', status:'finished', startedAt:1, finishedAt:2, rosterSnapshot:stus.map(x=>x.id), unmarkedPolicy:'' };
      await DB.put('sessions',h);
      await DB.put('attendance',{ key:h.id+':'+stus[0].id, sessionId:h.id, studentId:stus[0].id, status:'present', markType:'normal', markedAt:1, lateMinutes:'', leaveType:'', leaveReason:'', recorder:'张明', modifiedAt:1 });
      await DB.put('attendance',{ key:h.id+':'+stus[1].id, sessionId:h.id, studentId:stus[1].id, status:'leave', markType:'normal', markedAt:1, lateMinutes:'', leaveType:'事假', leaveReason:'家中有事', recorder:'张明', modifiedAt:1 });
      await DB.put('attendance',{ key:h.id+':'+stus[2].id, sessionId:h.id, studentId:stus[2].id, status:'absent', markType:'normal', markedAt:1, lateMinutes:'', leaveType:'', leaveReason:'', recorder:'张明', modifiedAt:1 });
      await DB.put('performance',{ key:h.id+':'+stus[0].id, sessionId:h.id, studentId:stus[0].id, tags:['积极发言'], score:'95', comment:'', updatedAt:1 });
      S.ui.activeClassId=c.id; await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.render();
      return c.id;
    })()`);
    await sleep(180);
    const sess = await ev(`const h=window.__YS.DB.sessionOf('ses_hist_test'); const rows=[...document.querySelectorAll('.recent-row')]; const histRow=rows.find(r=>r.querySelector('.stu-row-main[data-id="ses_hist_test"]')); return {att:window.__YS.DB.state.attendance.filter(a=>a.sessionId==='ses_hist_test').length, perf:window.__YS.DB.state.performance.filter(p=>p.sessionId==='ses_hist_test').length, rows:rows.length, histDel:!!(histRow&&histRow.querySelector('[data-act="del-session"]')), todayDel:rows.some(r=>{const m=r.querySelector('.stu-row-main'); const s=m&&window.__YS.DB.sessionOf(m.dataset.id); return !!s&&s.date===window.__YS.U.today()&&!!r.querySelector('[data-act="del-session"]');}), histBadge:histRow?histRow.querySelector('.stu-row-side .side-st')?.textContent:'', histSideLines:histRow?histRow.querySelector('.stu-row-side')?.children.length:0};`);
    assert(sess.att === 3 && sess.perf === 1 && sess.rows >= 2 && !sess.histDel && sess.todayDel && sess.histBadge === '已完成' && sess.histSideLines === 1, '最近课次包含今天的记录（右侧含删除）与历史记录（同位置单行已完成、只读无删除）');
    /* 课堂出勤：学生 × 签到日期 出勤统计表 */
    await ev(`document.querySelector('[data-tab="stats"]').click(); return true;`);
    await sleep(150);
    await ev(`document.querySelector('[data-act="stats-tab"][data-key="attendance"]').click(); return true;`);
    await sleep(150);
    const am = await ev(`return (()=>{
      const DB=window.__YS.DB; const c=DB.activeClass(); const stus=DB.classStudents(c.id);
      const sess=DB.state.sessions.filter(s=>s.classId===c.id&&s.status==='finished').sort((a,b)=>a.date.localeCompare(b.date)||(a.startTime||'').localeCompare(b.startTime||''));
      const table=document.querySelector('.att-matrix');
      const rows=table?[...table.querySelectorAll('tbody tr')]:[];
      const heads=table?[...table.querySelectorAll('thead th')].map(x=>x.textContent.trim()):[];
      const first=stus[0]; let att=0;
      sess.forEach(s=>{ const a=DB.attOf(s.id,first.id); if(a&&['present','late','early'].includes(a.status)) att++; });
      const allCells=rows.flatMap(tr=>[...tr.querySelectorAll('.att-cell')].map(x=>x.textContent.trim()));
      const cardT=document.querySelector('.stats-sub-row'); const shotBtn=cardT?.querySelector('[data-act="shot-attendance"]');
      const landBtn=cardT?.querySelector('[data-act="attendance-landscape"]');
      const r0=rows[0]; const nameEl=r0?.querySelector('.att-mx-name'); const sumEl=r0?.querySelector('.att-mx-sum');
      const nr=nameEl?nameEl.getBoundingClientRect():null, sr=sumEl?sumEl.getBoundingClientRect():null;
      const inline=!!(nr&&sr) && Math.abs(nr.top+1 - (sr.top+1)) <= 6 && sr.left >= nr.right - 1;
      const rowH=r0?Math.round(r0.getBoundingClientRect().height):0;
      return {sessN:sess.length, stuN:stus.length, rows:rows.length, heads, sum:sumEl?.textContent.trim(), expect:att+'/'+sess.length, cells:allCells, dates:sess.map(s=>s.date.slice(5)), inline, rowH, hasTitle:document.querySelector('#view').textContent.includes('出勤统计'), oldTitle:document.querySelector('#view').textContent.includes('出勤矩阵')||document.querySelector('#view').textContent.includes('学生 × 签到日期 出勤矩阵'), shotTxt:shotBtn?.textContent.trim()||'', landTxt:landBtn?.textContent.trim()||'', shotBeforeLand:!!(shotBtn&&landBtn)&&shotBtn.getBoundingClientRect().right<=landBtn.getBoundingClientRect().left, actionsRight: landBtn && cardT ? Math.round(cardT.getBoundingClientRect().right - landBtn.getBoundingClientRect().right) : 999, shotInHead:!!document.querySelector('.stats-head [data-act="shot-attendance"]'), landInHead:!!document.querySelector('.stats-head [data-act="attendance-landscape"]')};
    })()`);
    assert(am.hasTitle && am.rows === am.stuN && am.heads[0] === '姓名' && am.heads.length === am.sessN + 1 && am.sessN >= 2, '课堂出勤为「学生 × 签到日期」统计表：列为签到日期，行为学生');
    assert(am.dates.includes('12-20') && am.heads.slice(1).join(',') === am.dates.join(','), '矩阵横向标签按签到日期从早到晚排列');
    assert(am.sum === am.expect && am.inline, '次数统计放姓名后面（同一行），不再占姓名下方行（' + am.sum + '）');
    assert(am.rowH > 0 && am.rowH <= 40, '行高压缩（当前行高 ' + am.rowH + 'px）');
    assert(am.cells.includes('到课') && am.cells.includes('请假') && am.cells.includes('旷课'), '格子内显示当次签到情况（到课/请假/旷课等状态）');
    assert(!am.oldTitle && am.shotTxt === '截图' && am.landTxt === '横屏' && am.shotBeforeLand && am.actionsRight <= 6 && !am.shotInHead && !am.landInHead, '标题为「出勤统计」，信息行右侧并排「截图」「横屏」，选项卡行无按钮');
    await takeShot('stats-attendance-matrix');
    /* 出勤统计截图：浏览器回退下载 PNG，APK 内保存相册并唤起微信 */
    await ev(`window.__dl=[]; return true;`);
    await ev(`document.querySelector('.stats-sub-row [data-act="shot-attendance"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('出勤统计'))`, '出勤统计截图下载', 60);
    const ashot = await ev(`return (async()=>{ const DB=window.__YS.DB; const c=DB.activeClass(); const r=await window.__YS.EX.attendanceShot(c.id); const n=DB.state.sessions.filter(s=>s.classId===c.id&&s.status==='finished').length; return {w:r.width,h:r.height,n:r.sessionCount,rows:r.studentCount,exp:n,expRows:DB.classStudents(c.id).length,name:r.filename,prefix:r.dataUrl.slice(0,22),ft:window.__dl[window.__dl.length-1]}; })()`);
    assert(ashot.prefix === 'data:image/png;base64,' && ashot.w === 750 && ashot.n === ashot.exp && ashot.rows === ashot.expRows && ashot.h > 500, '出勤统计截图为 Canvas 生成的 PNG（学生 × 签到日期，与页面数据一致）');
    assert(ashot.name.includes('张明') && ashot.name.endsWith('出勤统计.png') && ashot.ft.endsWith('出勤统计.png'), '出勤统计截图文件名含老师署名并触发下载');
    if (process.env.SHOT) {
      const d = await ev(`return window.__YS.EX.attendanceShot(window.__YS.DB.activeClass().id).then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'attendance-shot.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    await ev(`window.Capacitor.Plugins=window.Capacitor.Plugins||{}; window.__attSaved=null; window.__attShared=null; window.__dl=[];
      window.Capacitor.Plugins.SigninNative={
        saveImage: async(o)=>{ window.__attSaved=o; return {location:'相册 Pictures/云屿签到/'+o.name}; },
        shareImage: async(o)=>{ window.__attShared=o; return {ok:true, app:'wechat'}; }
      }; return true;`);
    await ev(`document.querySelector('.stats-sub-row [data-act="shot-attendance"]').click(); return true;`);
    await wait(`!!window.__attShared`, '出勤统计截图保存并唤起微信', 60);
    const attWx = await ev(`return {saveName:window.__attSaved&&window.__attSaved.name, shareTarget:window.__attShared&&window.__attShared.target, dl:window.__dl.length, toast:document.querySelector('#toast-root').textContent};`);
    assert(attWx.saveName && attWx.saveName.endsWith('出勤统计.png') && attWx.shareTarget === 'wechat' && attWx.dl === 0 && attWx.toast.includes('截图已保存到相册'), '出勤统计截图：APK 内先保存相册，再以 target=wechat 唤起微信发送（不走网页下载）');
    await ev(`delete window.Capacitor.Plugins.SigninNative; return true;`);
    await ev(`document.querySelector('[data-tab="home"]').click(); return true;`);
    await sleep(150);
    await ev(`document.querySelector('.stu-row-main[data-id="ses_hist_test"]').click(); return true;`);
    await sleep(150);
    const rec = await ev(`const v=document.querySelector('#view'); return {sub:window.__YS.V.sub, hasTop:!!v.querySelector('.sign-top'), hasTitle:v.textContent.includes('课堂签到'), hasShot:!!v.querySelector('[data-act="shot-session"]'), hasDel:!!v.querySelector('[data-act="del-session"]'), hasCorrect:!!v.querySelector('.sign-foot [data-act="correct-unlock"]'), roTag:v.querySelector('.ro-tag')?.textContent||'', exportBtn:!!v.querySelector('[data-act="export-session"]'), exportText:v.textContent.includes('导出本次签到表'), course:v.textContent.includes('历史课次')};`);
    await takeShot('record-view');
    assert(rec.sub === 'session' && rec.course && !rec.hasTop && !rec.hasTitle, '签到记录详情：顶部不再显示「课堂签到」行');
    assert(rec.hasShot && !rec.hasDel && rec.hasCorrect && rec.roTag.includes('历史') && !rec.exportBtn && !rec.exportText, '历史记录详情：去掉导出按钮，底部只有「截图」与「更正」（只读、无删除）');
    await ev(`document.querySelector('.sign-foot').scrollIntoView({block:'end'}); return true;`);
    await takeShot('record-foot');
    await ev(`document.querySelector('[data-act="shot-session"]').click(); return true;`);
    await wait(`(()=>{const img=document.querySelector('.modal .shot-img'); return img && img.complete && img.naturalWidth>0;})()`, '签到情况截图预览', 60);
    const shotInfo = await ev(`const img=document.querySelector('.shot-img'); const m=document.querySelector('.modal'); return {w:img.naturalWidth,h:img.naturalHeight,src:img.src.slice(0,22),meta:m.querySelector('.shot-meta')?.textContent||'',save:m.querySelector('[data-act="shot-save"]')?.textContent||''};`);
    assert(shotInfo.src === 'data:image/png;base64,' && shotInfo.w === 750 && shotInfo.h > 600 && shotInfo.save === '下载图片', '截图按钮生成「签到情况」PNG 预览（含保存/下载操作）');
    const sres = await ev(`return window.__YS.EX.sessionShot('ses_hist_test').then(r=>({st:r.stats, total:window.__YS.DB.classStudents(window.__YS.DB.sessionOf('ses_hist_test').classId).length}))`);
    assert(sres.st.expected === sres.total && sres.st.present === 1 && sres.st.leave === 1 && sres.st.absent === 1 && sres.st.unmarked === sres.total - 3, '签到情况截图统计与应到人数一致（已到 1、请假 1、旷课 1，其余未标记）');
    if (process.env.SHOT) {
      const d = await ev(`return window.__YS.EX.sessionShot('ses_hist_test').then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'session-shot.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    await ev(`window.__dl=[]; document.querySelector('[data-act="shot-save"]').click(); return true;`);
    await sleep(150);
    assert(await ev(`return window.__dl.length===1 && window.__dl[0].includes('签到情况') && window.__dl[0].endsWith('.png')`), '点「下载图片」导出签到情况 PNG');
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(100);

    /* 历史记录只读：没有状态三点、点学生卡片只弹只读档案（不可改签到/表现）、无删除入口 */
    assert(await ev(`return !document.querySelector('#view [data-act="status-menu"]') && !document.querySelector('#view [data-act="del-session"]') && document.querySelector('.sign-hint').textContent.includes('历史记录只读')`), '历史记录页隐藏状态三点与删除，提示历史记录只读');
    await ev(`document.querySelector('#view [data-act="tap-student"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal').textContent.includes('历史只读')`, '历史记录点卡片打开只读档案');
    const roRec = await ev(`const m=document.querySelector('.modal'); return {hasInfo:!!m.querySelector('.perf-info'), tagChips:m.querySelectorAll('.perf-tags .chip.active').length, tagBtns:m.querySelectorAll('[data-tag]').length, scoreDis:m.querySelector('[data-score]')?.disabled, commentVal:m.querySelector('[data-comment]')?.value||'', commentDis:m.querySelector('[data-comment]')?.disabled, ok:!!m.querySelector('[data-ok]'), stOpts:m.querySelectorAll('[data-perf-st]').length, more:!!m.querySelector('[data-perf-status-btn]'), close:m.querySelector('[data-close]')?.textContent.trim(), meta:m.querySelector('.perf-meta')?.textContent||''};`);
    assert(roRec.hasInfo && roRec.meta.includes('历史只读') && roRec.tagChips === 1 && roRec.tagBtns === 0 && roRec.scoreDis && roRec.commentDis && roRec.commentVal === '' && !roRec.ok && roRec.stOpts === 0 && !roRec.more && roRec.close === '关闭', '历史记录学生卡片只读档案：展示档案与已记录表现（积极发言），无标签按钮/状态修改/保存入口，输入框禁用 ' + JSON.stringify(roRec));
    await takeShot('record-readonly-profile');
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(100);
    assert(await ev(`const DB=window.__YS.DB; const att=DB.state.attendance.find(a=>a.sessionId==='ses_hist_test'&&a.studentId===DB.sessionOf('ses_hist_test').rosterSnapshot[0]); return DB.state.attendance.filter(a=>a.sessionId==='ses_hist_test').length===3 && att.status==='present' && !att.correctedAt`), '历史记录只读查看不修改签到与表现数据');
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await sleep(150);
    assert(await ev(`const r=[...document.querySelectorAll('.recent-row')].find(x=>x.querySelector('.stu-row-main[data-id="ses_hist_test"]')); return !!r && !r.querySelector('[data-act="del-session"]')`), '返回首页后历史记录行仍不显示删除按钮');

    console.log('23. 2.9.0 OJ 多账号凭证（添加 / 切换 / 删除 / 升级迁移）');
    await ev(`return (async()=>{
      const OJ=window.__YS.OJ, b=OJ.bridge();
      localStorage.removeItem('signin_oj_accounts');
      window.__ojJar='PHPSESSID=old_novice; uid=1';
      window.__ojLoginCalls=[]; window.__ojSetCalls=[];
      b.getCookies=async()=>({ok:true, cookies:window.__ojJar});
      b.setCookies=async(o)=>{ window.__ojSetCalls.push(o); window.__ojJar=o.cookies||''; return {ok:true, count:1}; };
      b.loginAccount=async(o)=>{ window.__ojLoginCalls.push(o);
        if(o.prefillUser==='cancelme') return {ok:false, reason:'user_canceled'};
        window.__ojJar='PHPSESSID=new_'+o.prefillUser+'; uid=2';
        return {ok:true, loggedIn:true, cookies:window.__ojJar}; };
      return true;
    })()`);
    const mig1 = await ev(`return (async()=>{ const OJ=window.__YS.OJ; const a=await OJ.ensureCurrentAccount(); return {n:a.length, name:a[0]&&a[0].name, ck:a[0]&&a[0].cookies, saved:JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]').length}; })()`);
    assert(mig1.n === 1 && mig1.name === 'novice' && mig1.ck.includes('old_novice') && mig1.saved === 1, '升级迁移：老版本已登录的 Cookie 自动保存为当前账号 novice 的凭证');
    const mig2 = await ev(`return (async()=>{ window.__ojJar='PHPSESSID=changed_elsewhere'; const a=await window.__YS.OJ.ensureCurrentAccount(); return {n:a.length, ck:a[0].cookies}; })()`);
    assert(mig2.n === 1 && mig2.ck.includes('old_novice'), '已有账号凭证时再次启动不覆盖已保存凭证');

    await ev(`window.__ojJar='PHPSESSID=old_novice; uid=1'; window.__openSettings(); return true;`);
    await sleep(150);
    const set1 = await ev(`const c=document.querySelector('#oj-acc-card'); return {text:c.textContent, add:!!c.querySelector('[data-act="oj-add-account"]'), rows:[...c.querySelectorAll('.oj-acc-row')].map(x=>({name:x.querySelector('b')?.textContent, active:x.classList.contains('active')})), noSwitchWord:!c.textContent.includes('切换 OJ 账号')};`);
    assert(set1.add && set1.noSwitchWord && set1.rows.length === 1 && set1.rows[0].name === 'novice' && set1.rows[0].active, '设置 · OJ 联动改为账号凭证列表 +「添加账号」（不再是「切换 OJ 账号」）');
    await ev(`document.querySelector('[data-act="oj-add-account"]').click(); return true;`);
    await wait(`document.querySelector('#oj-acc-name')`, '添加 OJ 账号弹窗');
    await takeShot('settings-oj-add');
    await ev(`document.querySelector('#oj-acc-name').value='teacher02'; document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`(()=>{ const l=JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]'); return l.length===2 && window.__YS.DB.state.settings.ojDefaultAccount==='teacher02' && !document.querySelector('.modal'); })()`, '添加账号并保存凭证', 80);
    const add1 = await ev(`const l=JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]'); return {names:l.map(x=>x.name), ck:l.find(x=>x.name==='teacher02')?.cookies, created:l.find(x=>x.name==='teacher02')?.createdAt>0, call:window.__ojLoginCalls[0], jar:window.__ojJar};`);
    assert(add1.names.join(',') === 'novice,teacher02' && add1.ck.includes('new_teacher02') && add1.created && add1.jar.includes('new_teacher02'), '添加账号：登录后保存 Cookie 凭证并设为当前账号');
    assert(add1.call && add1.call.prefillUser === 'teacher02' && /\/login$/.test(add1.call.loginUrl || ''), '添加账号打开 OJ 登录页并预填账号名');

    await ev(`window.__openSettings(); return true;`);
    await sleep(130);
    const set2 = await ev(`return [...document.querySelector('#oj-acc-card').querySelectorAll('.oj-acc-row')].map(x=>({name:x.querySelector('b')?.textContent, active:x.classList.contains('active'), del:!!x.querySelector('.oj-acc-del')}));`);
    assert(set2.length === 2 && set2.find(x => x.name === 'teacher02').active && !set2.find(x => x.name === 'novice').active && set2.every(x => x.del), '设置页列出已保存的多个账号并标记当前账号，每个都可切换/删除');
    await takeShot('settings-oj-accounts');
    await ev(`document.querySelector('.oj-acc-main[data-name="novice"]').click(); return true;`);
    await wait(`window.__YS.DB.state.settings.ojDefaultAccount==='novice' && window.__ojJar.includes('old_novice')`, '切换到已保存的 novice 账号', 80);
    const sw = await ev(`return {loginCalls:window.__ojLoginCalls.length, setCalls:window.__ojSetCalls.map(x=>x.cookies), rows:JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]').map(x=>x.name), toast:document.querySelector('#toast-root').textContent};`);
    assert(sw.loginCalls === 1 && sw.setCalls.length === 1 && sw.setCalls[0].includes('old_novice'), '切换账号直接把该账号凭证写回 WebView，不重新打开登录页');
    assert(sw.rows.join(',') === 'novice,teacher02' && sw.toast.includes('已切换到账号 novice'), '切换后保留全部账号凭证并提示已切换');

    await ev(`document.querySelector('#oj-acc-card .oj-acc-del[data-name="teacher02"]').click(); return true;`);
    await sleep(130);
    assert(await ev(`return !!document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('teacher02') && document.querySelector('.modal').textContent.includes('删除账号凭证')`), '删除账号凭证先弹窗确认');
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]').length===1`, '删除非当前账号凭证', 80);
    assert(await ev(`const l=JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]'); return l.length===1 && l[0].name==='novice' && window.__YS.DB.state.settings.ojDefaultAccount==='novice'`), '删除非当前账号不影响当前账号');
    await ev(`document.querySelector('#oj-acc-card .oj-acc-del[data-name="novice"]').click(); return true;`);
    await sleep(130);
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]').length===0 && !document.querySelector('.modal')`, '删除当前账号凭证', 80);
    assert(await ev(`return window.__YS.DB.state.settings.ojDefaultAccount==='novice' && window.__ojJar==='' && window.__ojSetCalls[window.__ojSetCalls.length-1].cookies===''`), '删除最后一个账号后清空登录态并回到默认账号名 novice');

    await ev(`window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.render(); document.querySelector('.sign-top-main').click(); return true;`);
    await wait(`document.querySelector('.modal [data-act="oj-sync"]')`, '班级详情弹窗', 40);
    assert(await ev(`const m=document.querySelector('.modal'); const t=m.textContent; return t.includes('最近同步记录') && !m.querySelector('[data-act="oj-acc-add-new"]') && !t.includes('账号凭证')`), '班级详情不再含 OJ 账号管理，同步记录折叠显示');
    await ev(`U.closeModal(); window.__YS.V.tab='settings'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    await wait(`document.querySelector('#oj-acc-card [data-act="oj-add-account"]')`, '设置页 OJ 账号卡', 40);
    await ev(`document.querySelector('#oj-acc-card [data-act="oj-add-account"]').click(); return true;`);
    await wait(`document.querySelector('#oj-acc-name')`, '从设置页添加账号弹窗');
    await ev(`document.querySelector('#oj-acc-name').value='teacher03'; document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`(()=>{ const l=JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]'); return l.length===1 && l[0].name==='teacher03' && window.__YS.DB.state.settings.ojDefaultAccount==='teacher03' && !document.querySelector('.modal'); })()`, '从设置页添加账号凭证', 80);
    await ev(`window.__YS.V.tab='settings'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    await sleep(130);
    const ojAcc = await ev(`const c=document.querySelector('#oj-acc-card'); return {cur:c.textContent.includes('当前 teacher03'), cnt:c.querySelectorAll('.oj-acc-row').length===1 && c.querySelector('.oj-acc-row b').textContent==='teacher03'};`);
    assert(ojAcc.cur && ojAcc.cnt, '设置页 OJ 账号卡显示新添加的当前账号 teacher03 与凭证列表 ' + JSON.stringify(ojAcc));
    await sleep(120);
    await takeShot('oj-accounts');
    const cancelRes = await ev(`return (async()=>{ window.__ojJar='PHPSESSID=new_teacher03'; try{ await window.__YS.OJ.addAccount('cancelme'); return {ok:true}; }catch(e){ return {code:e.code, msg:e.message, jar:window.__ojJar, names:window.__YS.OJ.listAccounts().map(x=>x.name), loginCalls:window.__ojLoginCalls.length}; } })()`);
    assert(cancelRes.code === 'CANCELED' && cancelRes.jar.includes('new_teacher03') && cancelRes.names.join(',') === 'teacher03' && cancelRes.loginCalls === 3, '取消添加账号：不保存凭证，并恢复原来当前账号的登录态');

    console.log('24. 点名页交互改版（统计格即筛选 / 全选到课 / 完成签到在卡片下方 / 点卡片看表现 / 三点改状态）');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      const cid='cls_ui_rev';
      await DB.put('classes', { id: cid, name:'交互改版班', ojClassNo:'', createdAt: Date.now() });
      const names=['甲同学','乙同学','丙同学','丁同学'];
      for (let i=0;i<names.length;i++) await DB.put('students', { id:'stu_rev_'+i, classId:cid, name:names[i], studentNo:'R00'+(i+1), ojAccount:'rev_'+(i+1), status:'在读', createdAt: Date.now() });
      S.ui.activeClassId=cid; await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.V.filter='all'; window.__YS.V.q=''; window.__YS.render();
      return true;
    })()`);
    await sleep(180);
    const d0 = await ev(`const card=document.querySelector('.sign-card'); const cells=[...card.querySelectorAll('[data-act="stat-filter"]')]; return {pill:card.querySelector('.status-pill')?.textContent, cells:cells.map(x=>x.dataset.key+':'+x.querySelector('b').textContent), cards:card.querySelectorAll('.stu-card').length, allBtn:card.querySelector('.sign-tools [data-act="all-present"]')?.textContent.trim(), foot:[...card.querySelectorAll('.sign-foot button')].map(b=>({t:b.textContent.trim(), dis:!!b.disabled}))};`);
    assert(d0.pill === '未开始' && d0.cells.join(',') === 'present:0,unmarked:4,leave:0,absent:0' && d0.cards === 4 && d0.allBtn === '全选', '未开始状态：统计格 0/4/0/0，4 张未标记卡片，搜索旁有「全选」');
    assert(d0.foot.some(b => b.t === '完成签到' && !b.dis) && d0.foot.length === 1, '未开始时底栏只有一个可点的「完成签到」按钮（不显示截图/删除）');
    await takeShot('home-redesign-draft');
    await ev(`document.querySelector('.sign-card [data-act="stat-filter"][data-key="absent"]').click(); return true;`);
    await sleep(120);
    const f1 = await ev(`return {cards:document.querySelectorAll('.stu-card').length, on:document.querySelector('.filter-on')?.textContent || '', active:[...document.querySelectorAll('.stat-pill.active')].map(x=>x.dataset.key), empty:document.querySelector('.stu-grid .empty')?.textContent || ''};`);
    assert(f1.cards === 0 && f1.empty.includes('没有符合条件') && f1.active.join(',') === 'absent' && f1.on.includes('已筛选') && f1.on.includes('旷课'), '点上方「旷课」格即按旷课筛选，并显示当前筛选与人数');
    await ev(`document.querySelector('.filter-on [data-act="session-filter"]').click(); return true;`);
    await sleep(120);
    assert(await ev(`return document.querySelectorAll('.stu-card').length === 4 && !document.querySelector('.filter-on') && document.querySelectorAll('.stat-pill.active').length === 0`), '点「显示全部」取消筛选，恢复 4 人');
    await ev(`document.querySelector('.sign-card [data-act="stat-filter"][data-key="unmarked"]').click(); return true;`);
    await sleep(100);
    assert(await ev(`return document.querySelectorAll('.stu-card').length === 4 && document.querySelectorAll('.stat-pill.active').length === 1`), '点「未标记」格筛选未标记学生，格子高亮');
    await ev(`document.querySelector('.sign-card [data-act="stat-filter"][data-key="unmarked"]').click(); return true;`);
    await sleep(100);
    assert(await ev(`return !document.querySelector('.filter-on') && document.querySelectorAll('.stat-pill.active').length === 0`), '再次点击同一统计格取消筛选');

    /* 点卡片选中到课 / 再点取消 */
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_ui_rev'&&s.status==='in_progress') && document.querySelectorAll('.stu-card.present').length===1`, '点学生卡片选中到课并自动建课次');
    assert(await ev(`return [...document.querySelectorAll('.stat-pill')].map(x=>x.dataset.key+':'+x.querySelector('b').textContent).join(',') === 'present:1,unmarked:3,leave:0,absent:0'`), '点学生卡片选中「到课」，上方统计格同步 +1');
    assert(await ev(`const bs=[...document.querySelectorAll('.sign-foot .foot-btn')]; return bs.length===1 && bs[0].textContent.trim()==='完成签到' && !bs[0].disabled && !document.querySelector('.sign-foot [data-act="shot-session"]') && !document.querySelector('.sign-foot [data-act="del-session"]') && !document.querySelector('.filter-row') && !document.querySelector('.act-row')`), '开始点名（未完成）底栏仍只有「完成签到」一个按钮，无截图/删除；筛选行/按钮行已不在');
    const foot24 = await ev(`const bs=[...document.querySelectorAll('.sign-foot .foot-btn')]; const card=document.querySelector('.sign-card').getBoundingClientRect(); return bs.map(b=>{const r=b.getBoundingClientRect(); return {t:b.textContent.trim(), top:Math.round(r.top), h:Math.round(r.height), w:Math.round(r.width), dis:!!b.disabled, cardW:Math.round(card.width)};});`);
    assert(foot24.map(b => b.t).join(',') === '完成签到' && foot24[0].h === 42 && !foot24[0].dis && foot24[0].w >= foot24[0].cardW - 40, '未完成时底栏「完成签到」为通栏等高按钮（42px） ' + JSON.stringify(foot24));
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await sleep(180);
    assert(await ev(`return document.querySelectorAll('.stu-card.present').length === 0 && document.querySelector('.stat-pill[data-key="present"] b').textContent === '0'`), '再点已到课卡片取消选中（回到未标记）');
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await sleep(150);
    await ev(`document.querySelectorAll('[data-act="status-menu"]')[1].click(); return true;`);
    await wait(`document.querySelector('[data-st="leave"]')`, '状态菜单');
    const st24 = await ev(`return [...document.querySelectorAll('.modal .status-grid [data-st]')].map(b=>b.textContent.trim()).join(',')`);
    assert(st24 === '到课,迟到（补签）,请假,清除为未标记', '进行中的修改签到状态只提供 到课 / 迟到（补签）/ 请假 / 清除为未标记（无早退、旷课、免考勤）');
    await ev(`document.querySelector('[data-st="leave"]').click(); return true;`);
    await wait(`document.querySelector('#lv-type')`, '请假弹窗');
    await ev(`document.querySelector('#lv-reason').value='发烧'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await sleep(200);
    assert(await ev(`return window.__YS.DB.state.attendance.some(a=>a.status==='leave'&&a.leaveReason==='发烧')`), '「⋯」状态菜单可登记请假');

    /* 统计格筛选：请假 */
    await ev(`document.querySelector('.stat-pill[data-key="leave"]').click(); return true;`);
    await sleep(120);
    const fl = await ev(`const cards=[...document.querySelectorAll('.stu-card')]; return {n:cards.length, name:cards[0]?.querySelector('.stu-name')?.textContent.trim(), state:cards[0]?.querySelector('.stu-state')?.textContent.trim(), on:document.querySelector('.filter-on')?.textContent || '', active:document.querySelector('.stat-pill[data-key="leave"]').classList.contains('active')};`);
    assert(fl.n === 1 && fl.name === '乙同学' && fl.state === '请假' && fl.on.includes('1 人') && fl.active, '点「请假」格只显示请假学生（乙同学）并高亮该格');
    await takeShot('home-filter-on');
    await ev(`document.querySelector('.stat-pill[data-key="leave"]').click(); return true;`);
    await sleep(120);

    /* 全选：只补未标记，异常状态不变 */
    await ev(`document.querySelector('.sign-tools [data-act="all-present"]').click(); return true;`);
    await wait(`document.querySelector('.stat-pill[data-key="unmarked"] b').textContent === '0'`, '全选未标记学生记为到课', 60);
    const ap = await ev(`const DB=window.__YS.DB; const sid=DB.state.sessions.find(s=>s.classId==='cls_ui_rev').id; const st=DB.classStudents('cls_ui_rev'); const c={present:0,late:0,leave:0,absent:0,unmarked:0}; st.forEach(s=>{const a=DB.attOf(sid,s.id); const k=a?.status||'unmarked'; c[k]=(c[k]||0)+1;}); return {c, toast:document.querySelector('#toast-root').textContent, cells:[...document.querySelectorAll('.stat-pill')].map(x=>x.dataset.key+':'+x.querySelector('b').textContent)};`);
    assert(ap.c.present === 3 && ap.c.leave === 1 && ap.c.unmarked === 0 && ap.toast.includes('已全选：2 人记为到课'), '「全选」只把未标记的 2 人（丙、丁）记为到课，已请假的乙同学保持不变');
    assert(ap.cells.join(',') === 'present:3,unmarked:0,leave:1,absent:0', '全选后统计格实时更新为 已到 3 / 请假 1');

    /* 全选后按钮切换为「取消」：一键把已选「到课」恢复为未标记，异常状态不变 */
    const cb = await ev(`return {t:document.querySelector('.sign-tools [data-act="all-cancel"]')?.textContent.trim(), gone:!document.querySelector('.sign-tools [data-act="all-present"]')};`);
    assert(cb.t === '取消' && cb.gone, '全员标记后「全选」按钮切换为「取消」');
    await ev(`document.querySelector('.sign-tools [data-act="all-cancel"]').click(); return true;`);
    await wait(`document.querySelector('.stat-pill[data-key="unmarked"] b').textContent === '3'`, '取消全选恢复未标记', 60);
    const ac = await ev(`const DB=window.__YS.DB; const sid=DB.state.sessions.find(s=>s.classId==='cls_ui_rev').id; const st=DB.classStudents('cls_ui_rev'); const c={present:0,leave:0,unmarked:0}; st.forEach(s=>{const a=DB.attOf(sid,s.id); const k=a?.status||'unmarked'; c[k]=(c[k]||0)+1;}); return {c, toast:document.querySelector('#toast-root').textContent, btn:document.querySelector('.sign-tools [data-act="all-present"]')?.textContent.trim()};`);
    assert(ac.c.present === 0 && ac.c.leave === 1 && ac.c.unmarked === 3 && ac.toast.includes('已取消：3 人恢复未标记') && ac.btn === '全选', '「取消」把 3 个到课恢复为未标记，请假保持不变，按钮切回「全选」');
    await ev(`document.querySelector('.sign-tools [data-act="all-present"]').click(); return true;`);
    await wait(`document.querySelector('.stat-pill[data-key="unmarked"] b').textContent === '0'`, '重新全选后继续完成签到', 60);

    /* 完成签到：按钮在学生卡片下方，与截图同一行 */
    await ev(`document.querySelector('.sign-foot [data-act="finish-panel"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-ok]') && document.querySelector('.modal').textContent.includes('全部学生已标记')`, '完成签到确认弹窗');
    await takeShot('finish-confirm');
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`document.querySelector('.sign-card.is-finished') && document.querySelector('.status-pill.done')`, '完成签到归档', 60);
    assert(await ev(`const bs=[...document.querySelectorAll('.sign-foot .foot-btn')]; const r=bs[0]?bs[0].getBoundingClientRect():null; const card=document.querySelector('.sign-card').getBoundingClientRect(); return bs.length===1 && bs[0].textContent.trim()==='截图' && !!r && Math.round(r.height)===42 && r.width>=card.width-40 && !!document.querySelector('.sign-foot [data-act="shot-session"]') && !document.querySelector('.sign-foot [data-act="del-session"]') && !document.querySelector('.sign-foot [data-act="finish-panel"]')`), '完成后底栏只剩「截图」一个按钮（无删除/改签说明），删除入口移到最近课次列表');
    assert(await ev(`const rows=[...document.querySelectorAll('.recent-row')]; const row=rows.find(r=>r.querySelector('.stu-row-main')&&window.__YS.DB.sessionOf(r.querySelector('.stu-row-main').dataset.id)?.date===window.__YS.U.today()); const side=row&&row.querySelector('.stu-row-side'); return !!row && !!side && side.querySelector('.side-st')?.textContent==='已完成' && !row.querySelector('.badge') && !!side.querySelector('[data-act="del-session"]')`), '完成签到后最近课次出现今日记录：右侧竖格两行显示「已完成」与「删除」，主区不再放徽标');

    /* 完成后：点学生卡片弹出上课表现，记录后再次点开应回填 */
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal [data-tag]')`, '完成后点学生卡片弹出上课表现');
    const pf0 = await ev(`const m=document.querySelector('.modal'); return {avatar:!!m.querySelector('.perf-avatar'), card:!!m.querySelector('.perf-card'), inputs:!!m.querySelector('.perf-card .perf-inputs'), tags:m.querySelectorAll('.perf-tags [data-tag]').length, score:!!m.querySelector('[data-score]'), close:m.querySelector('[data-close]')?.textContent.trim(), editLink:!!m.querySelector('[data-act="perf-edit-profile"]')||!!m.querySelector('.perf-profile-link'), foot:[...m.querySelectorAll('.modal-foot button')].map(b=>b.textContent.trim())};`);
    assert(pf0.avatar && pf0.card && pf0.inputs && pf0.tags >= 3 && pf0.score && pf0.close === '关闭' && !pf0.editLink && pf0.foot.join(',') === '关闭,保存表现', '上课表现弹窗：头像 + 表现卡片 + 标签胶囊 + 分数/评语输入 + 仅关闭/保存（「编辑学生档案」按钮已去掉，入口在卡片「⋯」弹窗）');
    await ev(`const m=document.querySelector('.modal'); m.querySelectorAll('[data-tag]')[0].click(); m.querySelector('[data-score]').value='88'; m.querySelector('[data-comment]').value='积极发言'; return true;`);
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.state.performance.some(p=>p.score==='88'&&p.comment==='积极发言'&&p.tags.length===1)`, '完成后记录课堂表现', 40);

    /* 再次点开：带已保存内容与当前状态 */
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal [data-tag].active') && document.querySelector('.modal [data-score]')?.value === '88'`, '完成后点学生卡片弹出上课表现');
    const pf = await ev(`const m=document.querySelector('.modal'); return {name:m.querySelector('.perf-title h3')?.textContent || '', more:!!m.querySelector('.perf-more'), badge:m.querySelector('.perf-sbadge')?.textContent.trim(), comment:m.querySelector('[data-comment]').value};`);
    assert(pf.name.includes('甲同学') && pf.badge === '到课' && pf.comment === '积极发言' && pf.more, '点学生卡片弹出该学生的上课表现与当前签到状态');
    assert(await ev(`const pi=document.querySelector('.modal .perf-info'); const t=pi?pi.textContent:''; const ed=pi?pi.querySelector('.pi-edit-btn[data-quick-edit]'):null; const br=pi?pi.querySelector('.perf-info-base').getBoundingClientRect():null; const er=ed?ed.getBoundingClientRect():null; return !!pi && t.includes('性别') && t.includes('电话') && !t.includes('联系方式') && t.includes('暂无作业统计') && !!ed && ed.textContent.trim()==='编辑' && !!er && !!br && er.right <= br.right+1 && er.right >= br.right-14`), '上课表现弹窗档案信息行显示性别、电话，行右侧有「编辑」按钮；无本班班号/作业数据时给出作业统计提示');
    /* 快速编辑：档案信息行「编辑」→ 弹窗改性别 / 电话 → 保存回到表现弹窗 */
    await ev(`document.querySelector('.modal .perf-info [data-quick-edit]').click(); return true;`);
    await wait(`document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('编辑学生信息') && !!document.querySelector('#qf-phone')`, '快速编辑弹窗');
    const qe24 = await ev(`const m=document.querySelector('.modal'); const f=[...m.querySelectorAll('.sf-field')]; const dd=m.querySelector('.sf-dd'); return {labels:f.map(x=>x.querySelector('.label').textContent.trim()), phone:m.querySelector('#qf-phone').value, gTxt:dd?dd.querySelector('.sf-dd-val').textContent:'', gOpts:dd?[...dd.querySelectorAll('.sf-dd-opt')].map(o=>o.textContent).join(','):'', noPerf:!m.querySelector('.perf-card'), foot:[...m.querySelectorAll('.modal-foot button')].map(b=>b.textContent.trim())};`);
    assert(qe24.labels.join(',') === '性别,电话' && qe24.gTxt === '未填' && qe24.gOpts === '未填,男,女' && qe24.phone === '' && qe24.noPerf && qe24.foot.join(',') === '取消,保存', '表现弹窗档案行「编辑」打开快速编辑弹窗：仅性别与电话两项 ' + JSON.stringify(qe24));
    await takeShot('quick-profile');
    await ev(`const m=document.querySelector('.modal'); m.querySelector('.sf-dd .sf-dd-btn').click(); m.querySelector('.sf-dd .sf-dd-opt[data-val="女"]').click(); m.querySelector('#qf-phone').value='13900001111'; m.querySelector('[data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.state.students.some(s=>s.classId==='cls_ui_rev'&&s.gender==='女'&&s.phone==='13900001111') && !!document.querySelector('.modal .perf-card')`, '快速编辑保存并回到表现弹窗', 40);
    const qe24b = await ev(`const m=document.querySelector('.modal'); const pi=m.querySelector('.perf-info'); return {txt:pi?pi.textContent.replace(/\\s+/g,' '):'', hasPerf:!!m.querySelector('.perf-card'), score:m.querySelector('[data-score]')?.value, name:m.querySelector('.perf-title h3')?.textContent||'', log:window.__YS.DB.state.audit.some(a=>a.action==='编辑学生'&&String(a.detail||'').includes('更新性别 / 电话'))};`);
    assert(qe24b.txt.includes('女') && (qe24b.txt.includes('13900001111') || qe24b.txt.includes('139****1111')) && !qe24b.txt.includes('联系方式') && qe24b.hasPerf && qe24b.score === '88' && qe24b.name.includes('甲同学') && qe24b.log, '保存后回到表现弹窗：性别 / 电话已更新、表现内容保留，操作写入日志 ' + JSON.stringify(qe24b));
    await takeShot('student-perf-redesign');
    await ev(`document.querySelector('.modal .perf-more').click(); return true;`);
    await sleep(120);
    assert(await ev(`const box=document.querySelector('.modal [data-status-box]'); const bs=box?[...box.querySelectorAll('[data-perf-st]')].map(b=>b.textContent.trim()):[]; return !!box && !box.classList.contains('hidden') && bs.join(',') === '到课,迟到（补签）,请假'`), '表现弹窗右上角三点展开修改签到状态：仅 到课 / 迟到（补签）/ 请假（无早退、旷课、免考勤）');
    await ev(`document.querySelector('.modal [data-perf-st="late"]').click(); return true;`);
    await sleep(220);
    const ps = await ev(`const DB=window.__YS.DB; const sid=DB.state.sessions.find(s=>s.classId==='cls_ui_rev').id; const st=DB.classStudents('cls_ui_rev')[0]; const a=DB.attOf(sid,st.id); const m=document.querySelector('.modal'); return {st:a?.status, mt:a?.markType, badge:m?.querySelector('.perf-sbadge')?.textContent.trim(), stillOpen:!!m && !!m.querySelector('[data-score]'), score:m?.querySelector('[data-score]')?.value};`);
    assert(ps.st === 'late' && ps.mt === 'makeup' && ps.badge === '迟到' && ps.stillOpen && ps.score === '88', '弹窗内三点改签到状态即时生效（迟到补签），不丢未保存的表现草稿');
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(100);

    /* 已请假学生点卡片同样打开上课表现；完成后统计格仍可筛选 */
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[1].click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head')`, '已请假学生点卡片打开上课表现');
    assert(await ev(`return document.querySelector('.modal .perf-sbadge')?.textContent.trim() === '请假'`), '已请假学生点卡片同样打开上课表现（显示请假状态）');
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(100);
    await ev(`document.querySelector('.stat-pill[data-key="leave"]').click(); return true;`);
    await sleep(120);
    assert(await ev(`const cards=[...document.querySelectorAll('.stu-card')]; return cards.length === 1 && cards[0].querySelector('.stu-name').textContent.includes('乙同学')`), '完成签到后统计格同样可筛选（请假 1 人）');
    await takeShot('home-redesign-finished');
    await ev(`document.querySelector('.stat-pill[data-key="leave"]').click(); return true;`);
    await sleep(100);
    assert(await ev(`return document.querySelectorAll('.stu-card').length === 4`), '取消筛选恢复全部学生');

    console.log('25. 系统栏安全区（边到边时按原生 getSafeArea 给状态栏/手势条留白）');
    await ev(`document.querySelector('[data-tab="home"]').click(); window.Capacitor.Plugins.SigninNative = { getSafeArea: async () => ({ top: 30, bottom: 22 }) }; window.dispatchEvent(new Event('resize')); return true;`);
    await sleep(280);
    const sa = await ev(`const rs=document.documentElement.style; const tb=document.querySelector('#topbar'); const nav=document.querySelector('#nav'); return {top:rs.getPropertyValue('--safe-top').trim(), bottom:rs.getPropertyValue('--safe-bottom').trim(), tbPad:getComputedStyle(tb).paddingTop, navH:Math.round(nav.getBoundingClientRect().height), navPad:getComputedStyle(nav).paddingBottom, toastTop:getComputedStyle(document.querySelector('#toast-root')).top};`);
    assert(sa.top === '30px' && sa.bottom === '22px', '原生返回的状态栏/手势条高度写入 CSS 变量');
    assert(sa.tbPad === '40px' && sa.navPad === '22px' && sa.navH === 82 && sa.toastTop === '48px', '顶栏/提示为状态栏留白，底部导航为手势条留白，界面不再顶到状态栏');

    console.log('26. 检查更新不被旧缓存清单误导（CDN 返回历史版本时继续等新鲜来源）');
    await ev(`window.__realFetch = window.fetch; window.__mfUrls = [];
      localStorage.removeItem('signin_manifest_url'); localStorage.removeItem('signin_manifest_cache');
      localStorage.setItem('signin_auto_update','0');
      window.Capacitor.Plugins.SigninNative = { getVersion: async()=>({version:'2.10.1', code:15}), addListener: ()=>{}, canInstall: async()=>({allowed:false}) };
      return window.__YS.Updater.init();`);
    await sleep(150);
    await ev(`window.__mkMf = (v,c) => ({version:v, code:c, publishedAt:'2026-01-01', notes:'x', apk:{name:'yunyu-signin-'+v+'.apk', size:1, sha256:'aa'}});
      window.fetch = (url, opts) => {
        const u = String(url);
        if (u.includes('version.json')) {
          window.__mfUrls.push(u);
          if (u.includes('jsdelivr')) return Promise.resolve(new Response(JSON.stringify(window.__mkMf('2.5.0', 9)), {status:200, headers:{'Content-Type':'application/json'}}));
          return new Promise(res => setTimeout(() => res(new Response(JSON.stringify(window.__mkMf('9.9.9', 99)), {status:200, headers:{'Content-Type':'application/json'}})), 80));
        }
        return window.__realFetch(url, opts);
      };
      window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''});
      return true;`);
    const mf26 = await ev(`return (async()=>({ mf: await window.__YS.Updater.check(true), st: window.__YS.Updater.getStatus(), has: window.__YS.Updater.hasUpdate() }))()`);
    assert(mf26.mf && mf26.mf.version === '9.9.9' && mf26.has && mf26.st.state === 'available', 'CDN 先回旧清单 v2.5.0 时不误报已是最新，继续等新鲜来源并识别 v9.9.9');
    assert(await ev(`return window.__mfUrls.some(u => u.includes('jsdelivr')) && window.__mfUrls.some(u => u.includes('_t='))`), '清单请求带时间戳破除缓存，并同时覆盖 CDN 与直连/镜像来源');

    await ev(`localStorage.removeItem('signin_manifest_cache');
      window.fetch = (url, opts) => {
        const u = String(url);
        if (u.includes('version.json')) return Promise.resolve(new Response(JSON.stringify(window.__mkMf('2.5.0', 9)), {status:200, headers:{'Content-Type':'application/json'}}));
        return window.__realFetch(url, opts);
      };
      window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''});
      return true;`);
    const stale26 = await ev(`return (async()=>{ const r = await window.__YS.Updater.check(true); return { r, st: window.__YS.Updater.getStatus() }; })()`);
    assert(!stale26.r && stale26.st.state === 'error' && /旧版本|缓存/.test(stale26.st.message), '所有来源都只有旧清单时不误报「已是最新」，而是提示缓存未刷新');
    await ev(`window.fetch = window.__realFetch; return true;`);

    console.log('27. 签到卡按钮精简 / 修改签到状态弹窗 / 编辑档案内删除学生');
    await ev(`document.querySelector('[data-tab="home"]').click(); return true;`);
    await sleep(150);
    const tb27 = await ev(`const acts=[...document.querySelectorAll('.sign-top-actions button')]; return {hasStudents:!!document.querySelector('.sign-top [data-act="open-students"]'), hasPull:!!document.querySelector('.sign-card [data-act="pull-class"]'), acts:acts.map(b=>b.textContent.trim()+':'+b.dataset.act).join(','), topText:document.querySelector('.sign-top')?.textContent || ''};`);
    assert(!tb27.hasStudents && !tb27.hasPull && tb27.acts === '汇总:att-profiles' && !tb27.topText.includes('学生档案') && !tb27.topText.includes('重新拉取'), '签到卡右上角只有「汇总」按钮（重新拉取与学生档案均已去掉，重新拉取在班级详情人数卡） ' + JSON.stringify(tb27.acts));
    await ev(`return (async()=>{ const DB=window.__YS.DB; const cid=DB.activeClass().id; await DB.put('students',{id:'stu_del_test',classId:cid,name:'待删同学',ojAccount:'delme',createdAt:Date.now()});
      const ses=DB.state.sessions.filter(s=>s.classId===cid).sort((a,b)=>(b.date+b.startTime||'').localeCompare(a.date+a.startTime||''))[0];
      if (ses && !ses.rosterSnapshot.includes('stu_del_test')) { ses.rosterSnapshot.push('stu_del_test'); await DB.put('sessions', ses); }
      document.querySelector('[data-tab="home"]').click(); return true; })()`);
    await wait(`document.querySelector('[data-id="stu_del_test"].stu-card-more')`, '待删学生卡片');
    await ev(`document.querySelector('[data-id="stu_del_test"].stu-card-more').click(); return true;`);
    await wait(`document.querySelector('.modal .status-grid [data-st]')`, '修改签到状态弹窗');
    const sm27 = await ev(`const m=document.querySelector('.modal'); return { hd:!!m.querySelector('.modal-hd'), sub:m.querySelector('.modal-sub')?.textContent||'', btns:[...m.querySelectorAll('.modal-foot button')].map(b=>b.textContent.trim()), noPerf:!m.querySelector('[data-act="open-perf"]'), dots:m.querySelectorAll('.st-opt .st-dot').length, grid:m.querySelector('.status-grid')?.textContent||'' };`);
    assert(sm27.hd && sm27.sub.includes('修改签到状态') && sm27.btns.join(',') === '编辑学生档案,取消' && sm27.noPerf && sm27.dots >= 3 && sm27.grid.includes('到课') && sm27.grid.includes('迟到（补签）') && sm27.grid.includes('请假') && !/早退|旷课|免考勤/.test(sm27.grid), '修改签到状态弹窗美化：头像标题 + 带色点状态选项（仅 到课/迟到补签/请假）+ 底部仅「编辑学生档案」「取消」两个按钮');
    await takeShot('status-menu-redesign');
    await ev(`document.querySelector('.modal [data-act="edit-profile"]').click(); return true;`);
    await wait(`document.querySelector('#f-name') && document.querySelector('.modal [data-del-student]')`, '编辑学生档案弹窗');
    assert(await ev(`return document.querySelector('.modal').textContent.includes('编辑学生档案') && document.querySelector('#f-name').value === '待删同学' && document.querySelector('.modal-hd [data-del-student]')?.textContent.trim() === '删除'`), '从状态弹窗进入「编辑学生档案」，标题右侧提供「删除」按钮');
    await ev(`document.querySelector('.modal [data-del-student]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]') && document.querySelector('.modal').textContent.includes('删除该学生')`, '删除学生确认弹窗');
    await ev(`document.querySelector('.modal [data-no]').click(); return true;`);
    await sleep(120);
    assert(await ev(`return !!document.querySelector('#f-name') && document.querySelector('#f-name').value === '待删同学'`), '删除确认点「返回」回到档案编辑');
    await ev(`document.querySelector('.modal [data-del-student]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]')`, '删除学生确认弹窗');
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`window.__YS.DB.state.students.some(s=>s.id==='stu_del_test'&&s.removed===1) && !window.__YS.DB.classStudents(window.__YS.DB.activeClass().id).some(s=>s.id==='stu_del_test') && !document.querySelector('.modal')`, '删除学生并关闭弹窗（软删除）', 40);
    const sd27 = await ev(`const DB=window.__YS.DB; const cid=DB.activeClass().id; const rec=DB.state.students.find(s=>s.id==='stu_del_test'); return {removed:rec?.removed||0, inList:DB.classStudents(cid).some(s=>s.id==='stu_del_test'), toast:document.querySelector('#toast-root').textContent, modal:!!document.querySelector('.modal')};`);
    assert(sd27.removed === 1 && !sd27.inList && sd27.toast.includes('待删同学') && !sd27.modal, '编辑档案内删除学生：从本班名单移除（学生记录软删除保留，已完成/历史课次仍可显示） ' + JSON.stringify(sd27));
    /* 清理第 27 组插入的待删学生（连同当时手动推进名单快照的记录） */
    await ev(`return (async()=>{ const DB=window.__YS.DB; const s=DB.state.sessions.find(x=>Array.isArray(x.rosterSnapshot)&&x.rosterSnapshot.includes('stu_del_test')); if(s){ s.rosterSnapshot=s.rosterSnapshot.filter(id=>id!=='stu_del_test'); await DB.put('sessions', s); } await DB.del('students','stu_del_test'); window.__YS.render(); return true; })()`);

    console.log('28. OJ Cookie 启动恢复与加密密码回填');
    await ev(`return (async()=>{
      const OJ=window.__YS.OJ, b=OJ.bridge();
      window.__pwdCalls=[]; window.__pwClear=[];
      b.savePassword=async o=>{ window.__pwdCalls.push(o); return {ok:true}; };
      b.getSavedPassword=async o=>({ok:true, has:o.user==='newbie'});
      b.clearSavedPassword=async o=>{ window.__pwClear.push(o); return {ok:true}; };
      return true;
    })()`);
    await ev(`window.__YS.V.tab='settings'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    await wait(`document.querySelector('#oj-acc-card [data-act="oj-add-account"]')`, '设置页 OJ 账号卡', 40);
    await ev(`document.querySelector('#oj-acc-card [data-act="oj-add-account"]').click(); return true;`);
    await wait(`document.querySelector('#oj-acc-pass')`, '添加账号密码输入框');
    assert(await ev(`const m=document.querySelector('.modal'); return !!m.querySelector('#oj-acc-pass') && m.querySelector('#oj-acc-pass').type==='password' && m.textContent.includes('不自动提交')`), '添加账号弹窗提供密码输入，说明加密只存本机且登录页不自动提交');
    await takeShot('oj-add-password');
    await ev(`document.querySelector('#oj-acc-name').value='newbie'; document.querySelector('#oj-acc-pass').value='P@ssw0rd!'; document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`(()=>{ const l=JSON.parse(localStorage.getItem('signin_oj_accounts')||'[]'); return l.some(x=>x.name==='newbie') && !document.querySelector('.modal'); })()`, '带密码添加账号', 80);
    const pwdAdd = await ev(`return (async()=>({call:window.__ojLoginCalls[window.__ojLoginCalls.length-1], saved:window.__pwdCalls, has:await window.__YS.OJ.hasSavedPassword('newbie')}))()`);
    assert(pwdAdd.call && pwdAdd.call.prefillPass === 'P@ssw0rd!' && pwdAdd.saved.length === 1 && pwdAdd.saved[0].user === 'newbie' && pwdAdd.saved[0].password === 'P@ssw0rd!' && pwdAdd.has, '登录时透传密码供登录页回填，成功后加密保存密码');
    assert(await ev(`return !String(localStorage.getItem('signin_oj_accounts')).includes('P@ssw0rd!')`), '密码不写入 WebView localStorage 的账号凭证中');
    const rest = await ev(`return (async()=>{
      const OJ=window.__YS.OJ;
      window.__ojJar='PHPSESSID=lost_after_restart';
      const before=window.__ojSetCalls.length;
      const changed=await OJ.restoreCurrentAccount(false);
      const after=window.__ojSetCalls.length;
      const same=await OJ.restoreCurrentAccount(false);
      return {changed, wrote:after-before, same, wrote2:window.__ojSetCalls.length-after, jar:window.__ojJar};
    })()`);
    assert(rest.changed && rest.wrote === 1 && rest.jar.includes('new_newbie') && !rest.same && rest.wrote2 === 0, '重启后 Cookie 丢失时自动从已存凭证恢复；已一致时重复调用不写回');
    const fp = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, b=OJ.bridge(), orig=b.fetch;
      let n=0;
      b.fetch=async o=>{ n++; if(n===1) return {ok:false, isLogin:true}; return {ok:true, mode:o.mode}; };
      window.__ojJar='PHPSESSID=expired_session';
      let err=null, res=null;
      try { res=await OJ.fetchPage('https://example.test/list','class_homeworks'); } catch(e){ err=e.code||e.message; }
      const first={n, ok:!!(res&&res.ok), err};
      b.fetch=async o=>{ n++; return {ok:false, isLogin:true}; };
      let err2=null;
      try { await OJ.fetchPage('https://example.test/list','class_homeworks'); } catch(e){ err2=e.code||e.message; }
      b.fetch=orig;
      return {first, err2, total:n};
    })()`);
    assert(fp.first.ok && fp.first.n === 2 && fp.err2 === 'NEED_LOGIN', '静默抓取遇未登录先恢复凭证重试一次；服务端会话真过期则提示重新登录');
    const rm = await ev(`return (async()=>{ await window.__YS.OJ.removeAccount('newbie'); return {clears:window.__pwClear.map(x=>x.user), left:window.__YS.OJ.listAccounts().map(x=>x.name)}; })()`);
    assert(rm.clears.includes('newbie') && !rm.left.includes('newbie'), '删除账号凭证同时清除本机加密密码');

    console.log('29. 做题详情横屏全屏与返回键逐级折叠');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, c=DB.state.classes.find(x=>x.ojClassNo==='307');
      DB.state.ui.activeClassId=c.id; await DB.saveUi();
      window.__orientation=[];
      window.Capacitor.Plugins=window.Capacitor.Plugins||{};
      window.Capacitor.Plugins.SigninNative={ setOrientation: async o=>{ window.__orientation.push(o.landscape); return {ok:true}; } };
      window.__YS.V.tab='stats'; window.__YS.V.statsTab='detail'; window.__YS.V.hwSel=''; window.__YS.render();
      return true;
    })()`);
    await sleep(150);
    await ev(`document.querySelector('[data-act="detail-landscape"]').click(); return true;`);
    await sleep(150);
    const land = await ev(`const v=document.querySelector('#landscape-root .landscape-view'); const h=v?.querySelector('.landscape-head'); const b=v?.querySelector('.landscape-body'); const c=window.__YS.DB.activeClass(); return {open:!!v, nativeClass:document.body.classList.contains('landscape-native'), orient:window.__orientation, title:h?.querySelector('.landscape-title')?.textContent.trim(), className:c.name, shot:!!h?.querySelector('[data-act="shot-matrix"]'), exit:!!h?.querySelector('[data-act="landscape-exit"]'), rows:b?.querySelectorAll('.detail-table tbody tr').length, stuRows:window.__YS.DB.classStudents(c.id).length, noRate:!b?.querySelector('.dt-rate'), hw:!!b?.querySelector('.dt-hw'), headFirst:h?.children[0]?.className};`);
    assert(land.open && land.nativeClass && land.orient.join(',') === 'true' && land.title === land.className && land.shot && land.exit, '点「横屏」进入全屏横屏，原生锁定横屏，首行显示班级名、截图、返回');
    assert(land.rows === land.stuRows && land.noRate && land.hw, '横屏表格显示全部学生，姓名列同样去掉百分比只留作业/题数');
    await takeShot('landscape-view', true);
    await ev(`window.__dl=[]; return true;`);
    await ev(`document.querySelector('#landscape-root [data-act="shot-matrix"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('做题详情'))`, '横屏视图截图下载', 60);
    const lshot = await ev(`return (async()=>{ const c=window.__YS.DB.activeClass(); const r=await window.__YS.EX.matrixShot(c.id,{landscape:true}); return {name:window.__dl[window.__dl.length-1], fn:r.filename, w:r.width, h:r.height, land:r.landscape}; })()`);
    assert(lshot.name.endsWith('做题详情_横屏.png') && lshot.fn.endsWith('做题详情_横屏.png') && lshot.w > lshot.h && lshot.land, '横屏首行的「截图」生成横版做题详情图（宽 > 高，按横屏状态）');
    if (process.env.SHOT) {
      const d = await ev(`return window.__YS.EX.matrixShot(window.__YS.DB.activeClass().id,{landscape:true}).then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'matrix-shot-landscape.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    const back1 = await ev(`return window.__ysHandleBack();`);
    assert(back1 === 'handled' && await ev(`return !document.querySelector('#landscape-root .landscape-view') && !document.body.classList.contains('landscape-open') && window.__orientation.join(',') === 'true,false'`), '横屏下系统返回键先还原竖屏，不直接离开统计页');
    await ev(`document.querySelector('[data-act="detail-landscape"]').click(); return true;`);
    await sleep(120);
    await ev(`document.querySelector('#landscape-root [data-act="landscape-exit"]').click(); return true;`);
    await sleep(120);
    assert(await ev(`return !document.querySelector('#landscape-root .landscape-view') && window.__orientation.join(',') === 'true,false,true,false'`), '横屏首行「返回」按钮还原竖屏并退出全屏');
    await ev(`window.__YS.V.statsTab='homework'; window.__YS.V.hwSel='9001'; window.__YS.render(); return true;`);
    await sleep(150);
    assert(await ev(`return !!document.querySelector('.hw-item[data-hw="9001"] .hw-detail')`), '课堂作业里展开某次作业详情');
    const back2 = await ev(`return window.__ysHandleBack();`);
    assert(back2 === 'handled' && await ev(`return window.__YS.V.statsTab==='homework' && window.__YS.V.hwSel==='' && !document.querySelector('.hw-detail') && !!document.querySelector('.hw-row[data-id="9001"]')`), '展开作业时按系统返回键回到折叠状态，仍停留在课堂作业');
    const back3 = await ev(`return window.__ysHandleBack();`);
    assert(back3 === 'handled' && await ev(`return window.__YS.V.tab==='home'`), '已折叠时再按返回键回到点名首页');
    await ev(`delete window.Capacitor.Plugins.SigninNative; return true;`);

    console.log('30. 出勤横屏 / 横竖屏各按当前状态截图 / 说明行口径 / 高亮作业列后跳转');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, c=DB.state.classes.find(x=>x.ojClassNo==='307');
      DB.state.ui.activeClassId=c.id; await DB.saveUi();
      window.__orientation=[];
      window.Capacitor.Plugins=window.Capacitor.Plugins||{};
      window.Capacitor.Plugins.SigninNative={ setOrientation: async o=>{ window.__orientation.push(o.landscape); return {ok:true}; } };
      window.__YS.V.tab='stats'; window.__YS.V.statsTab='detail'; window.__YS.V.hwSel=''; window.__YS.render();
      return true;
    })()`);
    await sleep(150);
    const note = await ev(`return document.querySelector('.stats-note')?.textContent||''`);
    assert(note.includes('个人完成率') && note.includes('全班均值'), '做题详情说明行补口径：作业 n/N 为个人完成率，平均完成率为全班均值');
    await ev(`window.__dl=[]; document.querySelector('.stats-sub-row [data-act="shot-matrix"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('做题详情'))`, '竖屏做题详情截图下载', 60);
    const pMat = await ev(`return (async()=>{ const c=window.__YS.DB.activeClass(); const r=await window.__YS.EX.matrixShot(c.id); return {fn:r.filename, w:r.width, land:!!r.landscape, dl:window.__dl[window.__dl.length-1]}; })()`);
    assert(pMat.dl === pMat.fn && pMat.fn.endsWith('_做题详情.png') && !pMat.land && pMat.w === 750, '竖屏「截图」生成原竖版做题详情长图（不带 _横屏 后缀）');
    await ev(`document.querySelector('[data-act="detail-landscape"]').click(); return true;`);
    await sleep(120);
    await ev(`document.querySelector('#landscape-root .detail-table .mx-hw[data-id="9002"]').click(); return true;`);
    const hi = await ev(`return {open:!!document.querySelector('#landscape-root .landscape-view'), activeTh:document.querySelectorAll('#landscape-root .detail-table th.col-active').length, activeTd:document.querySelectorAll('#landscape-root .detail-table td.col-active').length, activeHw:document.querySelector('#landscape-root .mx-hw.active')?.dataset.id, statsTab:window.__YS.V.statsTab}`);
    assert(hi.open && hi.statsTab === 'detail' && hi.activeHw === '9002' && hi.activeTh === 1 && hi.activeTd === 2, '横屏点作业格先高亮该作业列（表头与 2 行单元格）再跳转');
    await sleep(550);
    const jumped = await ev(`return {open:!!document.querySelector('#landscape-root .landscape-view'), tab:window.__YS.V.statsTab, sel:window.__YS.V.hwSel, expanded:!!document.querySelector('.hw-item[data-hw="9002"] .hw-detail'), orient:window.__orientation.join(',')}`);
    assert(!jumped.open && jumped.tab === 'homework' && jumped.sel === '9002' && jumped.expanded && jumped.orient === 'true,false', '高亮后自动还原竖屏并在「课堂作业」就地展开该次作业');
    await ev(`window.__YS.V.statsTab='detail'; window.__YS.V.hwSel=''; window.__YS.render(); document.querySelector('[data-act="detail-landscape"]').click(); return true;`);
    await sleep(120);
    await ev(`document.querySelector('#landscape-root .detail-table .mx-hw[data-id="9001"]').click(); return true;`);
    assert(await ev(`return window.__ysHandleBack() === 'handled'`), '高亮等待期间按返回键被拦截');
    await sleep(550);
    assert(await ev(`return window.__YS.V.statsTab==='detail' && window.__YS.V.hwSel==='9001' && !document.querySelector('.hw-detail')`), '返回键取消尚未执行的跳转，留在做题详情且不展开作业');
    await ev(`const DB=window.__YS.DB; const fin=DB.state.sessions.find(x=>x.status==='finished'); DB.state.ui.activeClassId=fin.classId; window.__YS.V.statsTab='attendance'; window.__YS.V.hwSel=''; window.__YS.render(); return fin.classId;`);
    await sleep(120);
    const attRow = await ev(`const row=document.querySelector('.stats-sub-row'); const s=row?.querySelector('[data-act="shot-attendance"]'); const l=row?.querySelector('[data-act="attendance-landscape"]'); return {shot:s?.textContent.trim(), land:l?.textContent.trim(), right:l&&row?Math.round(row.getBoundingClientRect().right-l.getBoundingClientRect().right):999, inHead:!!document.querySelector('.stats-head [data-act="attendance-landscape"]'), tab:window.__YS.V.tab, statsTab:window.__YS.V.statsTab, landscape:window.__YS.V.landscape};`);
    assert(attRow.shot === '截图' && attRow.land === '横屏' && attRow.right <= 6 && !attRow.inHead, '出勤记录信息行右侧新增「横屏」按钮，选项卡行保持干净');
    await ev(`document.querySelector('[data-act="attendance-landscape"]').click(); return true;`);
    await sleep(150);
    const attLand = await ev(`const v=document.querySelector('#landscape-root .landscape-view'); const c=window.__YS.DB.activeClass(); return {open:!!v, title:v?.querySelector('.landscape-title')?.textContent.trim(), className:c.name, shot:!!v?.querySelector('[data-act="shot-attendance"]'), exit:!!v?.querySelector('[data-act="landscape-exit"]'), rows:v?.querySelectorAll('.att-matrix tbody tr').length, stuRows:window.__YS.DB.classStudents(c.id).length, orient:window.__orientation.join(',')};`);
    assert(attLand.open && attLand.title === attLand.className && attLand.shot && attLand.exit && attLand.rows === attLand.stuRows, '出勤记录进入横屏全屏，首行班级名 / 截图 / 返回，显示出勤统计表');
    await takeShot('landscape-attendance', true);
    await ev(`window.__dl=[]; document.querySelector('#landscape-root [data-act="shot-attendance"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('出勤统计'))`, '出勤横屏截图下载', 60);
    const attLshot = await ev(`return (async()=>{ const c=window.__YS.DB.activeClass(); const r=await window.__YS.EX.attendanceShot(c.id,{landscape:true}); return {fn:r.filename, w:r.width, h:r.height, land:!!r.landscape, dl:window.__dl[window.__dl.length-1]}; })()`);
    assert(attLshot.dl === attLshot.fn && attLshot.fn.endsWith('_出勤统计_横屏.png') && attLshot.w > attLshot.h && attLshot.land, '出勤横屏「截图」生成横版出勤统计图（宽 > 高）');
    if (process.env.SHOT) {
      const d = await ev(`return window.__YS.EX.attendanceShot(window.__YS.DB.activeClass().id,{landscape:true}).then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'attendance-shot-landscape.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    await ev(`document.querySelector('#landscape-root [data-act="landscape-exit"]').click(); return true;`);
    await sleep(120);
    await ev(`window.__dl=[]; document.querySelector('.stats-sub-row [data-act="shot-attendance"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('出勤统计'))`, '出勤竖屏截图下载', 60);
    const attPshot = await ev(`return (async()=>{ const c=window.__YS.DB.activeClass(); const r=await window.__YS.EX.attendanceShot(c.id); return {fn:r.filename, w:r.width, land:!!r.landscape, dl:window.__dl[window.__dl.length-1]}; })()`);
    assert(attPshot.dl === attPshot.fn && attPshot.fn.endsWith('_出勤统计.png') && !attPshot.land && attPshot.w === 750 && attPshot.w < attLshot.w, '出勤竖屏「截图」仍生成原竖版出勤统计长图，与横屏图区分');
    await ev(`delete window.Capacitor.Plugins.SigninNative; return true;`);

    console.log('31. 单次作业：快照/同步/截图 · 三态 · 做过者展开 · 题面与代码阅读页');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, c=DB.state.classes.find(x=>x.ojClassNo==='307');
      DB.state.ui.activeClassId=c.id; await DB.saveUi();
      /* 造出三种题目状态：100=通过，30=做过未通过，空=未做过 */
      for (const r of DB.state.ojRanks) {
        if (String(r.hwId)==='9001' && r.account==='wc202') { r.problems['1']=''; r.problems['2']='30'; r.solved=0; }
      }
      const fetch0 = window.__YS.OJ.bridge().fetch;
      window.__pages=[]; window.__readerFetches=[]; window.__probTitle='减法'; window.__codeText='#include <bits/stdc++.h>\\nusing namespace std;\\nint main() {\\n  int a, b; cin >> a >> b;\\n  cout << a - b << endl;\\n  return 0;\\n}';
      window.__YS.OJ.bridge().fetch = async o=>{
        window.__readerFetches.push(o.mode||'');
        if(window.__readerOffline && ['problem_detail','submission_list','submission_code'].includes(o.mode)) return { ok:false, reason:'模拟断网' };
        if(o.mode==='problem_detail') return { ok:true, mode:'problem_detail', title:window.__probTitle, hwId:'9001', probId:'2', url:o.url,
          sections:[{title:'题目描述',blocks:[{type:'text',text:'输入两个整数 $a$ 和 $b$，输出它们的差 $a - b$。'}]},
            {title:'输入格式',blocks:[{type:'text',text:'一行两个整数 a 和 b。'}]},
            {title:'输出格式',blocks:[{type:'text',text:'输出 a - b。'}]},
            {title:'数据范围与提示',blocks:[{type:'text',text:'$$\\\\frac{a+b}{2}$$\\n保证 **1 ≤ a, b ≤ 100**。'}]},
            {title:'样例',blocks:[{type:'code',text:'5 3\\n2'}]}] };
        if(o.mode==='submission_list') return { ok:true, mode:'submission_list', url:o.url, rows:[
          { id:'102', account:'wc202', username:'wc202', probId:'2', probText:'B.减法', status:'Wrong Answer', score:'30', time:'2026-12-14 11:00',
            codeUrl:window.__YS.OJ.urlOf.abs('/submission/102') },
          { id:'101', account:'wc201', username:'wc201', probId:'2', probText:'B.减法', status:'Accepted', score:'100', time:'2026-12-14 10:00',
            codeUrl:window.__YS.OJ.urlOf.abs('/submission/101') }
        ] };
        if(o.mode==='submission_code') return { ok:true, mode:'submission_code', lang:'cpp', status:'Accepted', score:'100',
          code:window.__codeText };
        return fetch0(o);
      };
      window.Capacitor.Plugins=window.Capacitor.Plugins||{};
      window.Capacitor.Plugins.OjBridge.openPage = async o=>{ window.__pages.push(o.url); return {ok:true}; };
      window.__copied=[];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async t=>window.__copied.push(t)}});
      window.__YS.V.tab='stats'; window.__YS.V.statsTab='homework'; window.__YS.V.hwSel='9001'; window.__YS.V.probSel='';
      window.__YS.V.reader=null; window.__YS.render();
      return true;
    })()`);
    await sleep(150);
    const hwHead = await ev(`const d=document.querySelector('.hw-item[data-hw="9001"] .hw-detail'); const b=d.querySelector('.hw-detail-head'); return {txt:b.textContent.replace(/\\s+/g,' ').trim(), shot:b.querySelector('[data-act="shot-hw"]')?.textContent.trim(), sync:b.querySelector('[data-act="hw-sync-one"]')?.textContent.trim(), noRange:!b.textContent.includes('2026-12-13 ~'), noLocal:!b.textContent.includes('本机快照')};`);
    assert(hwHead.noRange && hwHead.noLocal && hwHead.txt.includes('快照') && hwHead.shot === '截图' && hwHead.sync === '同步', '作业详情去掉重复有效时间，仅留「快照」；按钮为「截图」+「同步」' + JSON.stringify(hwHead));
    await ev(`window.__dl=[]; document.querySelector('.hw-item[data-hw="9001"] [data-act="shot-hw"]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('作业情况'))`, '单次作业截图下载', 60);
    const hwShot = await ev(`return (async()=>{ const r=await window.__YS.EX.homeworkShot(window.__YS.DB.activeClass().id,'9001'); return {fn:r.filename, w:r.width, h:r.height, probs:r.problemCount, dl:window.__dl[window.__dl.length-1]}; })()`);
    assert(hwShot.dl === hwShot.fn && hwShot.fn.endsWith('_作业情况.png') && hwShot.w === 750 && hwShot.h > hwShot.w && hwShot.probs === 2, '单次作业「截图」生成作业情况长图并触发微信发送流程 ' + JSON.stringify(hwShot));
    if (process.env.SHOT) {
      const d = await ev(`return window.__YS.EX.homeworkShot(window.__YS.DB.activeClass().id,'9001').then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'homework-shot.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    const states = await ev(`const d=document.querySelector('.hw-item[data-hw="9001"] .hw-detail'); return {pass:d.querySelectorAll('.prob-dots i.pass.ok').length, tried:d.querySelectorAll('.prob-dots i.tried').length, none:d.querySelectorAll('.prob-dots i.none').length, tips:[...d.querySelectorAll('.prob-dots i')].map(x=>x.title), clickable:d.querySelectorAll('.prob-dots i[data-act="open-code"]').length};`);
    assert(states.pass === 2 && states.tried === 1 && states.none === 1 && states.clickable === 3 && states.tips.some(t=>t.includes('做过未通过')) && states.tips.some(t=>t.includes('通过')) && states.tips.some(t=>t.includes('未做过')), '题目状态区分三态：通过 / 做过未通过 / 未做过（当前 2/1/1）' + JSON.stringify(states));
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-item[data-prob="2"]').click(); return true;`);
    await sleep(120);
    const attempts = await ev(`const a=document.querySelector('.hw-item[data-hw="9001"] .prob-attempts'); return {open:!!a, text:a?.textContent.replace(/\\s+/g,' ').trim(), rows:a?.querySelectorAll('.prob-attempt-row').length, tags:[...a?.querySelectorAll('.prob-attempt-tag')||[]].map(x=>x.textContent)};`);
    assert(attempts.open && attempts.rows === 2 && attempts.text.includes('张三丰') && attempts.text.includes('100') && attempts.text.includes('李四改') && attempts.text.includes('30') && attempts.tags.join(',') === 'B,B', '点题目卡向下展开做过该题者姓名+该题分数，并带编号卡 B' + JSON.stringify(attempts));
    await takeShot('stats-prob-attempts');
    const selBefore = await ev(`return window.__YS.V.probSel;`);
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-title[data-act="open-problem"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .reader-view') && !document.querySelector('#reader-root .reader-spin')`, '题面阅读页加载', 60);
    const probRead = await ev(`const v=document.querySelector('#reader-root'); return {title:v.querySelector('.reader-title')?.textContent.trim(), secs:[...v.querySelectorAll('.reader-sec-t')].map(x=>x.textContent), text:v.querySelector('.reader-body').textContent, sample:!!v.querySelector('.reader-sample'), noExpand:window.__YS.V.probSel===${JSON.stringify(selBefore)}};`);
    assert(probRead.title.includes('减法') && probRead.secs.length >= 3 && probRead.text.includes('输入两个整数') && probRead.sample && probRead.noExpand, '点题目标题联网读取题面并进入手机重排新页，且不误触发题目卡折叠' + JSON.stringify(probRead));
    const mathRead = await ev(`const v=document.querySelector('#reader-root'); const body=v.querySelector('.reader-body'); return { katex:v.querySelectorAll('.katex').length, display:v.querySelectorAll('.md-math-d .katex-display').length, raw:body.textContent.includes('$a$') || body.textContent.includes('$$'), strong:v.querySelectorAll('.reader-text strong').length, txt:body.textContent.replace(/\\s+/g,' ').trim().slice(0,160) };`);
    assert(mathRead.katex >= 3 && mathRead.display >= 1 && !mathRead.raw && mathRead.strong >= 1,
      '题面正文的 Markdown 公式用本机 KaTeX 渲染（行内 $a$ / $a - b$、块级 \\frac），粗体按 Markdown 处理，不残留 $ 源码 ' + JSON.stringify(mathRead));
    await takeShot('reader-problem');
    assert(await ev(`return window.__ysHandleBack()==='handled' && !document.querySelector('#reader-root .reader-view')`), '题面阅读页按返回键关闭');
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-attempt-row').click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')`, '代码阅读页加载', 60);
    const codeRead = await ev(`const v=document.querySelector('#reader-root'); return {title:v.querySelector('.reader-title')?.textContent.trim(), lines:v.querySelectorAll('.code-line').length, kw:v.querySelectorAll('.tok-kw').length, nums:v.querySelectorAll('.tok-num').length, copy:!!v.querySelector('[data-act="reader-copy-code"]'), font:v.querySelector('.code-view').style.fontSize, hasCode:v.querySelector('.code-view').textContent.includes('int main')};`);
    assert(codeRead.title.includes('张三丰') && codeRead.lines >= 5 && codeRead.kw >= 3 && codeRead.nums >= 1 && codeRead.copy && codeRead.hasCode, '点编号卡进入最新提交代码页，语法高亮带行号与复制按钮' + JSON.stringify(codeRead));
    await takeShot('reader-code');
    await ev(`document.querySelector('#reader-root [data-act="reader-font"][data-dir="1"]').click(); return true;`);
    assert(await ev(`return document.querySelector('#reader-root .code-view').style.fontSize==='15px'`), '代码页支持字号放大便于手机阅读');
    await ev(`document.querySelector('#reader-root [data-act="reader-copy-code"]').click(); return true;`);
    await wait(`window.__copied.some(t=>t.includes('int main'))`, '复制代码', 20);
    await ev(`document.querySelector('#reader-root [data-act="reader-open-oj"]').click(); return true;`);
    await sleep(80);
    assert(await ev(`return window.__pages.length===1 && window.__pages[0].includes('/submission/101')`), '阅读页「原页」按钮在 OJ WebView 打开原始链接');
    assert(await ev(`return window.__ysHandleBack()==='handled' && !document.querySelector('#reader-root .reader-view')`), '代码阅读页按返回键关闭');
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-dots i.tried[data-act="open-code"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')`, '从三态题号卡进入代码页', 60);
    assert(await ev(`return document.querySelector('#reader-root .reader-title').textContent.includes('李四改')`), '学生完成情况中点「做过未通过」题号卡，同样打开该生该题最新提交代码');
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); return true;`);
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-item[data-prob="2"]').click(); return true;`);
    assert(await ev(`return window.__YS.V.probSel===''`), '再次点题目卡收起做过者列表');

    const ojParsed = await ev(`return (async()=>{
      const src=await (await fetch('js/oj-parser.js')).text();
      const run=(mode,html)=>new Promise(res=>{
        const f=document.createElement('iframe'); f.style.display='none'; document.body.appendChild(f);
        f.onload=()=>{ try { f.contentWindow.eval(src); res(f.contentWindow.YUNYU_OJ_PARSE(mode)); } catch(e){ res({ok:false,reason:String(e)}); } f.remove(); };
        f.srcdoc=html;
      });
      const prob=await run('problem_detail','<!doctype html><title>#9850. 礼盒排序 入门 - Liuser\\'s OJ</title><body><div class="ui main container"><h1>#9850. 礼盒排序 <span class="ui label">出题人 novice</span> 入门</h1><p>时间限制：1000ms 内存限制：128MB 来源：CSP-J</p><h4>题目描述</h4><p>计算两数之和。</p><h4>输入格式</h4><p>一行两个整数 a 和 b。</p><h4>输出格式</h4><p>输出 a + b。</p><h4>样例</h4><p><strong>样例输入</strong></p><pre><button>复制</button>1 2</pre><p><strong>样例输出</strong></p><pre><button>复制</button>3</pre><h4>样例解释</h4><p>1 + 2 = 3，这段解释不应出现。</p><h4>数据范围与提示</h4><p>1 ≤ a, b ≤ 100。</p><h4>附件下载</h4><p>test.zip 不应出现</p></div></body>');
      const subs=await run('submission_list','<!doctype html><title>提交记录</title><body><table><thead><tr><th>提交者</th><th>题目</th><th>状态</th><th>提交时间</th></tr></thead><tbody><tr><td><a href="/user/3868">张三丰<div>wc201</div></a></td><td><a href="/homework/9001/problem/2">B.减法</a></td><td>Accepted</td><td>2026-12-14 10:00</td><td><a href="/submission/101">查看代码</a></td></tr></tbody></table></body>');
      const rk=await run('ranklist','<!doctype html><title>排名 - 12.13 作业 - Liuser\\'s OJ</title><body><table><thead><tr><th>#</th><th>用户名</th><th>总分</th><th><a class="hw-prob-link" href="/homework/9001/problem/2">B.减法</a></th></tr></thead><tbody><tr><td>1</td><td><a href="/user/3868">张三丰<div>wc201</div></a></td><td>100</td><td><a href="/submission/101"><span class="score score_10">100</span></a></td></tr></tbody></table></body>');
      const code=await run('submission_code','<!doctype html><title>提交详情</title><body><pre><button>复制</button><code class="language-cpp">#include <iostream>\\nint main(){return 0;}</code></pre></body>');
      const upOwn=await run('user_profile','<!doctype html><title>novice - 用户 - Liuser\\'s OJ</title><body><script>user = {"id":863,"username":"novice","ac_num":1781,"submit_num":3870};</script><div class="ui card" id="user_card"><span class="user-admin">novice</span><span>已通过 <b>1781</b> 题</span></div></body>');
      const upOther=await run('user_profile','<!doctype html><title>wc130 - 用户 - Liuser\\'s OJ</title><body><script>user = {"id":863,"username":"novice","ac_num":1781,"submit_num":3870};</script><div class="ui card" id="user_card"><span class="user-admin">wc130</span><span>已通过 <b>118</b> 题</span></div></body>');
      const upScriptOnly=await run('user_profile','<!doctype html><title>wc201 - 用户 - Liuser\\'s OJ</title><body><script>user = {"id":863,"username":"novice","ac_num":1781};</script><div>最近提交</div></body>');
      const upCard=await run('user_profile','<!doctype html><title>wc201 - 用户 - Liuser\\'s OJ</title><body><div class="ui card" id="user_card"><span style="color:#999">已通过 <b>358</b> 题</span></div></body>');
      const upText=await run('user_profile','<!doctype html><title>wc202 - 用户 - Liuser\\'s OJ</title><body><div>已通过 42 题</div></body>');
      const upStat=await run('user_profile','<!doctype html><title>wc201 - 用户 - Liuser\\'s OJ</title><body><div class="ui statistics"><div class="ui statistic"><div class="value">68</div><div class="label">全站通过</div></div></div></body>');
      const upPair=await run('user_profile','<!doctype html><title>wc201 - 用户 - Liuser\\'s OJ</title><body><div class="ui main container"><div class="profile-stats">全站通过 / 尝试：68 / 120</div><div>最近提交</div></div></body>');
      const upNone=await run('user_profile','<!doctype html><title>wc201 - 用户 - Liuser\\'s OJ</title><body><p>最近提交 12 条</p><div id="pie_chart_legend">Accepted Wrong Answer</div></body>');
      const upNoUser=await run('user_profile','<!doctype html><title>Liuser\\'s OJ</title><body><div>已通过 358 题</div></body>');
      return {prob, subs, rk, code, upOwn, upOther, upScriptOnly, upCard, upText, upStat, upPair, upNone, upNoUser};
    })()`);
    assert(ojParsed.prob.ok && ojParsed.prob.title === '礼盒排序' && ojParsed.prob.sections.map(x=>x.title).join('|') === '题目描述|输入格式|输出格式|样例输入|样例输出|数据范围与提示'
      && ojParsed.prob.sections[0].blocks[0].text === '计算两数之和。' && ojParsed.prob.sections[3].blocks[0].text === '1 2'
      && ojParsed.prob.sections[4].blocks[0].text === '3' && !JSON.stringify(ojParsed.prob).includes('不应出现')
      && !JSON.stringify(ojParsed.prob).includes('时间限制'), '题面只提取标题与六类正文节，过滤限制/样例解释/附件与「复制」按钮');
    assert(ojParsed.rk.ok && ojParsed.rk.rows[0].codeLinks['2'].endsWith('/submission/101'), '排行榜解析器从分数单元格提取代码记录链接');
    assert(ojParsed.upOwn.ok && ojParsed.upOwn.passed === 1781 && ojParsed.upOwn.username === 'novice' && ojParsed.upOwn.raw.includes('card:1781'), '个人主页解析（本人主页）：卡片「已通过 1781 题」+ 用户名 novice');
    assert(ojParsed.upOther.ok && ojParsed.upOther.passed === 118 && ojParsed.upOther.passed !== 1781 && ojParsed.upOther.username === 'wc130',
      '个人主页解析（查看学生主页）：只取被查看人卡片的 118，不读登录账号 user.ac_num 的 1781 ' + JSON.stringify(ojParsed.upOther));
    assert(ojParsed.upScriptOnly.ok === false && /未从 OJ 个人主页解析出全站通过题数/.test(ojParsed.upScriptOnly.reason||''),
      '页面只有内嵌登录账号 user.ac_num、没有被查看人通过文案时不采用（不再误填登录者数据）');
    assert(ojParsed.upCard.ok && ojParsed.upCard.passed === 358 && ojParsed.upCard.username === 'wc201', '个人主页解析：卡片文案「已通过 358 题」+ 标题用户名');
    assert(ojParsed.upText.ok && ojParsed.upText.passed === 42 && ojParsed.upText.username === 'wc202', '个人主页解析：整页正文「已通过 42 题」兜底');
    assert(ojParsed.upStat.ok && ojParsed.upStat.passed === 68 && ojParsed.upStat.username === 'wc201', '个人主页解析：统计块标签+数值（全站通过 68）');
    assert(ojParsed.upPair.ok && ojParsed.upPair.passed === 68 && ojParsed.upPair.username === 'wc201', '个人主页解析：成对文案「全站通过 / 尝试：68 / 120」取通过数');
    assert(ojParsed.upNone.ok === false && /未从 OJ 个人主页解析出全站通过题数/.test(ojParsed.upNone.reason||''), '个人主页没有通过题数字段时返回失败原因，不拿提交条数或饼图图例冒充');
    assert(ojParsed.upNoUser.ok === false && /未识别个人主页所属账号/.test(ojParsed.upNoUser.reason||''), '无法确认主页所属用户名时拒收，避免把别人的通过数写到该学生名下');
    assert(ojParsed.subs.ok && ojParsed.subs.rows.length === 1 && ojParsed.subs.rows[0].account === 'wc201' && ojParsed.subs.rows[0].probId === '2' && ojParsed.subs.rows[0].codeUrl.endsWith('/submission/101'), '新增 submission_list 解析器能定位账号、题号与代码详情链接');
    assert(ojParsed.code.ok && ojParsed.code.lang === 'cpp' && ojParsed.code.code.includes('int main'), '新增 submission_code 解析器能提取源码与语言');

    console.log('32. 题面与代码缓存：命中零请求 / 刷新覆盖 / 失败回退 / 账号隔离 / 统计与清理 / 旧缓存迁移');
    const c0 = await ev(`return {n:window.__readerFetches.length, stat:window.__YS.OJ.readerCacheStats()}`);
    assert(c0.stat.problem === 1 && c0.stat.code === 2, '首次阅读后题面与两份学生代码均已写入本机缓存 ' + JSON.stringify(c0.stat));
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-title[data-act="open-problem"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .reader-view') && !document.querySelector('#reader-root .reader-spin')`, '题面缓存命中', 30);
    const p1 = await ev(`return {fetches:window.__readerFetches.length, title:document.querySelector('#reader-root .reader-title')?.textContent||'', tip:document.querySelector('#reader-root .reader-cache-line')?.textContent||'', refresh:!!document.querySelector('#reader-root [data-act="reader-refresh"]')};`);
    assert(p1.fetches === c0.n && p1.title.includes('减法') && p1.tip.includes('本机缓存于') && p1.refresh, '再次打开题面直接读本机缓存、不请求 OJ，并显示缓存时间与「刷新」按钮');
    if (process.env.SHOT) await takeShot('reader-cache');
    await ev(`window.__probTitle='减法（更新）'; document.querySelector('#reader-root [data-act="reader-refresh"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .reader-title')?.textContent.includes('减法（更新）')`, '刷新题面并覆盖缓存', 40);
    const p2 = await ev(`return {fetches:window.__readerFetches.length, key:window.__YS.V.reader.cacheKey, cache:window.__YS.OJ.readerCacheGet(window.__YS.V.reader.cacheKey).data.title};`);
    assert(p2.fetches === c0.n + 1 && p2.cache === '减法（更新）', '点「刷新」才联网读取并覆盖本机题面缓存');
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); return true;`);

    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-item[data-prob="2"]').click(); return true;`);
    await sleep(100);
    const codeFetchBefore = await ev(`return window.__readerFetches.length`);
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-attempt-row').click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')`, '代码缓存命中', 30);
    const cHit = await ev(`return {fetches:window.__readerFetches.length, tip:document.querySelector('#reader-root .reader-cache-line')?.textContent||'', cacheAt:window.__YS.V.reader.cacheAt>0, code:document.querySelector('#reader-root .code-view').textContent};`);
    assert(cHit.fetches === codeFetchBefore && cHit.cacheAt && cHit.tip.includes('本机缓存于') && cHit.code.includes('int main'), '重复点同一学生编号卡直接读代码缓存，不请求 OJ');
    await ev(`window.__codeText='#include <iostream>\\nint main(){ return 42; }'; document.querySelector('#reader-root [data-act="reader-refresh"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')?.textContent.includes('return 42')`, '刷新代码并覆盖缓存', 40);
    const cUp = await ev(`return {fetches:window.__readerFetches.length, cache:window.__YS.OJ.readerCacheGet('c:9001:2:wc201').data.code};`);
    assert(cUp.fetches > codeFetchBefore && cUp.cache.includes('return 42'), '代码页点「刷新」联网更新并覆盖本机代码缓存');
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); document.querySelectorAll('.hw-item[data-hw="9001"] .prob-attempt-row')[1].click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')`, '李四改代码缓存', 30);
    const c2 = await ev(`return {fetches:window.__readerFetches.length, title:document.querySelector('#reader-root .reader-title').textContent, hasOther:!!window.__YS.OJ.readerCacheGet('c:9001:2:wc202')};`);
    assert(c2.fetches === cUp.fetches && c2.title.includes('李四改') && c2.hasOther, '代码缓存按「作业+题目+OJ 账号」隔离，不同学生各自独立缓存');
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); return true;`);

    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-title[data-act="open-problem"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .reader-view') && !document.querySelector('#reader-root .reader-spin')`, '断网前题面读缓存', 30);
    await ev(`window.__readerOffline=true; document.querySelector('#reader-root [data-act="reader-refresh"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('本机缓存')`, '题面回退提示', 12);
    const off1 = await ev(`return {err:!!document.querySelector('#reader-root .reader-error'), title:document.querySelector('#reader-root .reader-title')?.textContent||'', tip:!!document.querySelector('#reader-root .reader-cache-line'), toast:document.querySelector('#toast-root').textContent};`);
    assert(!off1.err && off1.title.includes('减法（更新）') && off1.tip && off1.toast.includes('本机缓存'), '断网刷新题面时自动回退旧缓存，不弹错误页 ' + JSON.stringify(off1));
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); document.querySelector('.hw-item[data-hw="9001"] .prob-attempt-row').click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')`, '断网前代码读缓存', 30);
    await ev(`document.querySelector('#reader-root [data-act="reader-refresh"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('本机缓存')`, '代码回退提示', 12);
    const off2 = await ev(`return {err:!!document.querySelector('#reader-root .reader-error'), code:document.querySelector('#reader-root .code-view').textContent, toast:document.querySelector('#toast-root').textContent};`);
    assert(!off2.err && off2.code.includes('return 42') && off2.toast.includes('本机缓存'), '断网刷新代码时自动回退旧缓存，不弹错误页');
    await ev(`window.__readerOffline=false; document.querySelector('#reader-root [data-act="reader-close"]').click(); return true;`);

    await ev(`window.__YS.V.tab='settings'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    await sleep(120);
    const st0 = await ev(`return {txt:document.querySelector('#oj-cache-card .srow-s')?.textContent.replace(/\\s+/g,' '), stat:window.__YS.OJ.readerCacheStats()}`);
    assert(st0.stat.problem === 1 && st0.stat.code === 2 && st0.txt.includes('共 3 条'), '设置页显示题面与代码缓存条数与体积 ' + JSON.stringify(st0));
    if (process.env.SHOT) { await ev(`document.querySelector('#oj-cache-card').scrollIntoView({block:'center'}); return true;`); await takeShot('settings-cache'); }
    await ev(`document.querySelector('[data-act="cache-clear"][data-kind="problem"]').click(); return true;`);
    await wait(`window.__YS.OJ.readerCacheStats().problem===0`, '清除题面缓存', 30);
    assert(await ev(`return window.__YS.OJ.readerCacheStats().code===2 && document.querySelector('#oj-cache-card .srow-s').textContent.includes('共 2 条')`), '清除题面缓存不影响代码缓存');
    await ev(`document.querySelector('[data-act="cache-clear"][data-kind="code"]').click(); return true;`);
    await wait(`window.__YS.OJ.readerCacheStats().total===0`, '清除代码缓存', 30);
    await ev(`window.__YS.V.tab='stats'; window.__YS.V.statsTab='homework'; window.__YS.V.hwSel='9001'; window.__YS.V.probSel=''; window.__YS.render(); return true;`);
    await sleep(120);
    const before = await ev(`return window.__readerFetches.length`);
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-title[data-act="open-problem"]').click(); return true;`);
    await wait(`document.querySelector('#reader-root .reader-view') && !document.querySelector('#reader-root .reader-spin')`, '清理后重拉题面', 40);
    assert(await ev(`return window.__readerFetches.length===${before + 1} && window.__YS.OJ.readerCacheStats().problem===1`), '缓存清除后再次打开才重新联网并写回缓存');
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); return true;`);

    const mig = await ev(`return (async()=>{
      localStorage.setItem('signin_oj_reader_cache', JSON.stringify({'p:9001:9':{title:'旧版缓存题',sections:[{title:'题目描述',blocks:[{type:'text',text:'老内容'}]}],url:'/homework/9001/problem/9'}}));
      const n = await window.__YS.OJ.readerCacheMigrate();
      const rec = window.__YS.OJ.readerCacheGet('p:9001:9');
      return {n, ok:!!rec && rec.data.title==='旧版缓存题' && rec.kind==='problem', old:localStorage.getItem('signin_oj_reader_cache')};
    })()`);
    assert(mig.n === 1 && mig.ok && mig.old === null, '旧版 localStorage 题面缓存自动迁移到 IndexedDB 并删除旧键');

    console.log('33. 一键展开折叠 / 卡片缩进对齐 / 按钮紧凑 / 代码走排行榜分数直链');
    const ui33 = await ev(`const d=document.querySelector('.hw-item[data-hw="9001"] .hw-detail');
      const row=d.querySelector('.sub-title-row'), btn=row?.querySelector('[data-act="prob-toggle-all"]');
      const note=row?.nextElementSibling, item=d.querySelector('.prob-item'), tag=item?.querySelector('.prob-tag');
      const acts=d.querySelector('.hw-detail-actions'), shot=acts?.querySelector('[data-act="shot-hw"]'), sync=acts?.querySelector('[data-act="hw-sync-one"]');
      const cs=el=>el?{h:Math.round(el.getBoundingClientRect().height),pl:getComputedStyle(el).paddingLeft,pr:getComputedStyle(el).paddingRight}:null;
      return {btn:btn?.textContent.trim(), right:btn&&row?Math.round(row.getBoundingClientRect().right-btn.getBoundingClientRect().right):999,
        rowTxt:row?.textContent.replace(/\\s+/g,'').trim(), note:note?.className+'|'+(note?.textContent.trim()||''),
        shot:cs(shot), sync:cs(sync)};`);
    assert(ui33.btn === '一键展开' && ui33.right <= 2 && ui33.rowTxt === '各题通过情况一键展开' && ui33.note.startsWith('sub-note') && ui33.note.includes('点标题看题面'), '「一键展开」按钮在「各题通过情况」行右侧，说明另起一行 ' + JSON.stringify(ui33));
    assert(ui33.shot.h <= 27 && ui33.sync.h <= 27 && parseFloat(ui33.shot.pl) <= 8 && parseFloat(ui33.sync.pl) <= 8, '截图与同步按钮高度缩小到 26px、左右内边距缩到 7px ' + JSON.stringify({shot:ui33.shot, sync:ui33.sync}));
    await ev(`document.querySelector('.hw-item[data-hw="9001"] [data-act="prob-toggle-all"]').click(); return true;`);
    await sleep(120);
    const allOpen33 = await ev(`const d=document.querySelector('.hw-item[data-hw="9001"] .hw-detail');
      const a=d.querySelectorAll('.prob-attempts'), card=a[0], tag=d.querySelector('.prob-item .prob-tag');
      return {n:a.length, btn:d.querySelector('[data-act="prob-toggle-all"]')?.textContent.trim(),
        cardLeft:card?Math.round(card.getBoundingClientRect().left):999, tagLeft:tag?Math.round(tag.getBoundingClientRect().left):0,
        rows:d.querySelectorAll('.prob-attempt-row').length};`);
    assert(allOpen33.n === 2 && allOpen33.btn === '一键折叠' && allOpen33.rows === 3, '点「一键展开」展开全部题目的做过者名单，按钮变为「一键折叠」' + JSON.stringify(allOpen33));
    assert(Math.abs(allOpen33.cardLeft - allOpen33.tagLeft) <= 2, '展开卡片左边框与题目字母卡左边框对齐（缩进从 29px 改为 8px）' + JSON.stringify(allOpen33));
    if (process.env.SHOT) {
      await ev(`document.querySelector('.hw-item[data-hw="9001"]').scrollIntoView({block:'start'}); return true;`);
      await takeShot('stats-prob-expand-all');
    }
    await ev(`document.querySelector('.hw-item[data-hw="9001"] [data-act="prob-toggle-all"]').click(); return true;`);
    await sleep(100);
    assert(await ev(`return document.querySelectorAll('.hw-item[data-hw="9001"] .prob-attempts').length===0 && document.querySelector('.hw-item[data-hw="9001"] [data-act="prob-toggle-all"]').textContent.trim()==='一键展开'`), '再点「一键折叠」全部收起并恢复「一键展开」');
    await ev(`document.querySelector('.hw-item[data-hw="9001"] [data-act="prob-toggle-all"]').click(); document.querySelector('.hw-item[data-hw="9001"] .prob-item[data-prob="1"]').click(); return true;`);
    await sleep(100);
    assert(await ev(`const d=document.querySelector('.hw-item[data-hw="9001"] .hw-detail'); return d.querySelectorAll('.prob-attempts').length===1 && d.querySelectorAll('.prob-item[data-prob="1"] .prob-attempts').length===0;`), '一键展开后仍可单独折叠某题');
    await ev(`document.querySelector('.hw-item[data-hw="9001"] [data-act="prob-toggle-all"]').click(); document.querySelector('.hw-item[data-hw="9001"] .prob-item[data-prob="2"]').click(); return true;`);
    await sleep(100);
    const beforeDirect33 = await ev(`return window.__readerFetches.length`);
    await ev(`document.querySelector('.hw-item[data-hw="9001"] .prob-attempt-row').click(); return true;`);
    await wait(`document.querySelector('#reader-root .code-view')`, '排行榜分数直链读代码', 40);
    const direct33 = await ev(`return {fetches:window.__readerFetches.slice(${beforeDirect33}), url:document.querySelector('#reader-root [data-act="reader-open-oj"]')&&window.__YS.V.reader.url, code:document.querySelector('#reader-root .code-view').textContent, score:document.querySelector('#reader-root .code-info').textContent};`);
    assert(direct33.fetches.length === 1 && direct33.fetches[0] === 'submission_code' && direct33.url.endsWith('/submission/101') && direct33.code.includes('int main'), '点编号卡直接按排行榜分数链接读取代码记录，仅一次 submission_code 请求，不再翻提交列表 ' + JSON.stringify(direct33.fetches));
    await ev(`document.querySelector('#reader-root [data-act="reader-close"]').click(); return true;`);

    console.log('34. 题目描述不漏抓 / 标题变体 / 无标题兜底 / 元信息过滤 / 旧缓存失效');
    const prob34 = await ev(`return (async()=>{
      const src=await (await fetch('js/oj-parser.js')).text();
      const run=html=>new Promise(res=>{
        const f=document.createElement('iframe'); f.style.display='none'; document.body.appendChild(f);
        f.onload=()=>{ try { f.contentWindow.eval(src); res(f.contentWindow.YUNYU_OJ_PARSE('problem_detail')); } catch(e){ res({ok:false,reason:String(e)}); } f.remove(); };
        f.srcdoc=html;
      });
      const head='<!doctype html><title>#9850. 礼盒排序 入门 - Liuser\\'s OJ</title><body><div class="ui main container"><h1>#9850. 礼盒排序 <span class="ui label">出题人 novice</span> 入门</h1><p>时间限制：1000ms 内存限制：128MB 来源：CSP-J</p>';
      const tail='<h4>输入格式</h4><p>一行两个整数 a 和 b。</p></div></body>';
      const variant=await run(head+'<h4>一、题目描述 Description</h4><p>计算两数之和，注意不漏正文。</p>'+tail);
      const untitled=await run(head+'<p>计算两数之和，无小节标题。</p>'+tail);
      const meta=await run(head+'<h4>题目描述</h4><p>输入两个整数。</p><h4>样例解释</h4><p>解释不应出现。</p>'+tail);
      return {variant, untitled, meta};
    })()`);
    assert(prob34.variant.ok && prob34.variant.sections[0].title === '题目描述' && prob34.variant.sections[0].blocks.some(b => (b.text || '').includes('计算两数之和，注意不漏正文'))
      && prob34.untitled.ok && prob34.untitled.sections[0].title === '题目描述' && prob34.untitled.sections[0].blocks.some(b => (b.text || '').includes('无小节标题')), '带序号/中英对照的「题目描述」标题与无标题首段均不漏抓 ' + JSON.stringify({v:prob34.variant.sections.map(s=>s.title), u:prob34.untitled.sections.map(s=>s.title)}));
    assert(prob34.meta.ok && !JSON.stringify(prob34.meta).includes('解释不应出现') && !JSON.stringify(prob34.meta).includes('时间限制') && !JSON.stringify(prob34.meta).includes('内存限制') && !JSON.stringify(prob34.meta).includes('来源'), '首段兜底不夹带时间限制/内存限制/来源与样例解释');
    const pv34 = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, k='p:tester:99';
      await OJ.readerCacheSet(k,'problem',{title:'旧缓存',sections:[{title:'题面描述',blocks:[]}],url:''},{hwId:'tester',probId:'99'});
      const rec=window.__YS.DB.state.ojReaderCache.find(x=>x.key===k); rec.pv=4;
      const miss=OJ.readerCacheGet(k)===null;
      await OJ.readerCacheSet(k,'problem',{title:'新缓存',sections:[{title:'题目描述',blocks:[{type:'text',text:'计算两数之和'}]}],url:''},{hwId:'tester',probId:'99'});
      const hit=OJ.readerCacheGet(k);
      await OJ.readerCacheClear();
      return {miss, title:hit && hit.data.title, pv:hit && hit.pv};
    })()`);
    assert(pv34.miss && pv34.title === '新缓存' && pv34.pv === 5, '旧版题面缓存（pv<5）自动失效重抓，新缓存带版本号 ' + JSON.stringify(pv34));

    console.log('35. 顶栏版本号角标 / 主动检查绕过缓存 / 设置页分组布局');
    await ev(`return (async()=>{
      /* 第 26 组改过原生版本与清单地址：复原到当前包版本，再验证主动检查 */
      window.UPDATER_CONFIG.manifestDeadline = 10000;
      window.UPDATER_CONFIG.checkOnStart = false;
      localStorage.setItem('signin_manifest_url','http://127.0.0.1:${PORT}/__mock/version.json');
      window.Capacitor.Plugins.SigninNative = { getVersion: async()=>({version:'2.13.3',code:36}), addListener: ()=>{}, canInstall: async()=>({allowed:false}) };
      await window.__YS.Updater.init();
      window.__origUpdDownload=window.__YS.Updater.download; window.__YS.Updater.download=async()=>{};
      window.__manifestReqs=[];
      const of=window.fetch; window.fetch=function(...a){ const u=String(a[0]&&a[0].url||a[0]||''); if(/version\\.json/.test(u)) window.__manifestReqs.push(u); return of.apply(this,a); };
      localStorage.removeItem('signin_update_dismiss');
      localStorage.setItem('signin_manifest_cache', JSON.stringify({at:Date.now(), data:{version:'2.0.0',code:1,apk:{name:'old.apk',sha256:'x'}}}));
      window.__YS.render(); return true;
    })()`);
    await ev(`document.querySelector('#ver-badge').click(); return true;`);
    await wait(`window.__YS.Updater.getStatus().state !== 'checking' && window.__manifestReqs.length > 0`, '点击角标完成一次联网检查', 60);
    const b35 = await ev(`return {
      badge:document.querySelector('#ver-badge')?.textContent,
      status:window.__YS.Updater.getStatus(),
      reqs:window.__manifestReqs,
      cached:JSON.parse(localStorage.getItem('signin_manifest_cache')||'null')?.data?.version,
      hasUpdate:document.querySelector('#ver-badge')?.classList.contains('has-update')};`);
    assert(b35.status.message.includes('发现新版本') && b35.cached === '9.9.9'
      && b35.reqs.length > 0 && b35.reqs.every(u => /[?&]_t=\d+&_r=/.test(u)),
      '点击顶栏版本角标强制联网核对并绕过旧清单缓存，全部清单请求带防缓存参数 ' + JSON.stringify({reqs:b35.reqs.length, cached:b35.cached, msg:b35.status.message}));
    assert(b35.badge && /^v\d+\.\d+\.\d+$/.test(b35.badge) && b35.hasUpdate, '版本角标显示本机版本号，发现新版本时高亮 ' + JSON.stringify({badge:b35.badge, hasUpdate:b35.hasUpdate}));
    await ev(`window.__openSettings(); return true;`);
    const s35 = await ev(`return {hero:!!document.querySelector('.set-hero'), heroVer:document.querySelector('#set-hero-ver')?.textContent.trim(),
      groups:document.querySelectorAll('.set-group').length, icons:document.querySelectorAll('.set-card .set-ico svg').length,
      cards:document.querySelectorAll('.set-card').length, updater:!!document.querySelector('#updater-body'),
      ojAcc:!!document.querySelector('#oj-acc-card'), cache:!!document.querySelector('#oj-cache-card'),
      hasUpdate:document.querySelector('#set-hero-ver')?.classList.contains('has-update')};`);
    assert(s35.hero && s35.groups === 3 && s35.cards === 8 && s35.icons === 8 && s35.updater && s35.ojAcc && s35.cache && s35.hasUpdate,
      '设置页重排为分组 + 图标徽章卡片布局（顶部「使用说明」卡 + 检查更新并入「关于与更新」、新增「共享盘」卡），保留原有功能入口 ' + JSON.stringify(s35));
    const s35c = await ev(`return {mode:!!document.querySelector('#se-mode'), more:!!document.querySelector('#se-more'),
      subjectInMore:!!document.querySelector('#se-more #se-subject'), sw:!!document.querySelector('#se-mask.sw'),
      nameRow:!!document.querySelector('#se-name')?.closest('.srow'), adv:!!document.querySelector('#oj-adv'),
      noInAdv:!!document.querySelector('#oj-adv #se-oj-no'), linkHint:!!document.querySelector('#oj-adv .set-hint .link'),
      saveOjInAdv:!!document.querySelector('#oj-adv [data-act="save-oj"]'),
      rows:document.querySelectorAll('.set-card .srow').length,
      rowActs:[...document.querySelectorAll('.set-card .srow .link-btn')].map(b=>b.dataset.act),
      approw:!!document.querySelector('.approw #upd-check'), mini:!!document.querySelector('.mini.brand'),
      stat:document.querySelector('#upd-status-text')?.textContent};`);
    assert(!s35c.mode && s35c.more && s35c.subjectInMore && s35c.sw && s35c.nameRow && s35c.adv && !s35c.noInAdv
      && s35c.linkHint && s35c.saveOjInAdv && s35c.rows >= 5
      && s35c.rowActs.join(',') === 'open-help,cache-clear,cache-clear,open-students,backup,restore,wipe'
      && s35c.approw && s35c.mini && (s35c.stat || '').length > 0,
      '设置页行式布局：教师姓名一行、更多折叠收科目/教学点、脱敏开关、默认点名模式下拉已删、OJ 卡改「OJ 账号」（班号输入移除，绑定走班级详情）、数据按钮行化、关于与更新合并 ' + JSON.stringify(s35c));
    const swOn = await ev(`document.querySelector('#se-mask').click(); return document.querySelector('#se-mask').classList.contains('on');`);
    await ev(`document.querySelector('[data-act="save-settings"]').click(); return true;`);
    await sleep(150);
    assert(await ev(`return window.__YS.DB.state.settings.maskPhone === ${swOn} && !!document.querySelector('#se-mask')`), '脱敏开关翻转并随「保存设置」落库');
    assert(await ev(`return !!document.querySelector('#se-autosync.sw') && window.__YS.DB.DEFAULT_SETTINGS.ojAutoSync === 1 && document.querySelector('#se-autosync').closest('.srow').textContent.includes('进入软件自动同步作业')`), 'OJ 卡提供「进入软件自动同步作业」开关，默认开启');
    const ab35 = await ev(`const f=document.querySelector('#about-fold'); return {fold:!!f, open:f?.open, hint:f?.textContent.includes('IndexedDB')};`);
    assert(ab35.fold && ab35.open === false && ab35.hint, '关于信息独立为默认折叠的「关于」小节（版本形态与数据说明收起）' + JSON.stringify(ab35));
    await ev(`document.querySelector('#about-fold summary').click(); return true;`);
    assert(await ev(`return document.querySelector('#about-fold').open && (document.querySelector('#about-fold').textContent || '').includes('单机版 + OJ 联动')`), '展开「关于」小节可见版本形态与数据说明');
    if (process.env.SHOT) {
      await ev(`window.scrollTo(0,0); return true;`);
      await takeShot('settings-redesign');
    }
    await ev(`window.__manifestReqs=[]; window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''}); document.querySelector('#set-hero-ver').click(); return true;`);
    await wait(`window.__manifestReqs.length > 0 && window.__YS.Updater.getStatus().state !== 'checking'`, '设置页版本按钮触发检查', 60);
    const s35b = await ev(`return {reqs:window.__manifestReqs, st:window.__YS.Updater.getStatus(),
      label:document.querySelector('#upd-check')?.textContent, sep:!!document.querySelector('#upd-download')};`);
    assert(s35b.reqs.length > 0 && s35b.reqs.every(u => /[?&]_t=\d+&_r=/.test(u))
      && s35b.st.message.includes('发现新版本') && s35b.st.state === 'available',
      '设置页版本按钮同样绕过缓存检查更新，手动检查不再自动下载 ' + JSON.stringify({reqs:s35b.reqs.length, state:s35b.st.state, msg:s35b.st.message}));
    assert(s35b.label === '立即更新' && !s35b.sep, '发现新版本后主按钮与顶部条幅统一为「立即更新」，不再有独立下载按钮 ' + JSON.stringify({label:s35b.label, sep:s35b.sep}));
    const rc35 = await ev(`const b=document.querySelector('#upd-recheck'); return {exists:!!b, text:(b?.textContent||'').trim(), disabled:!!b?.disabled, fn:typeof b?.onclick, last:document.querySelector('#upd-last-check')?.textContent||''};`);
    assert(rc35.exists && rc35.text === '重新检查' && !rc35.disabled && rc35.fn === 'function' && /^上次检查 [0-9][0-9]:[0-9][0-9]$/.test(rc35.last),
      '关于与更新卡常驻「重新检查」次按钮并显示上次检查时间（主按钮为下载并安装时仍可重查） ' + JSON.stringify(rc35));
    await ev(`window.__manifestReqs=[]; document.querySelector('#upd-recheck').click(); return true;`);
    await wait(`window.__manifestReqs.length > 0 && window.__YS.Updater.getStatus().state !== 'checking'`, '点重新检查完成联网核对', 60);
    assert(await ev(`return window.__YS.Updater.getStatus().state === 'available' && document.querySelector('#upd-check').textContent === '立即更新' && window.__manifestReqs.every(u => /[?&]_t=\\d+&_r=/.test(u))`),
      '点「重新检查」强制刷新清单（带防缓存参数），有更新时保持「立即更新」');
    const pr35 = await ev(`const u=window.__YS.Updater; u._debugSet({state:'downloading',mirror:'测试镜像',percent:42,message:'正在下载更新…'});
      const badge=document.querySelector('#ver-badge'), btn=document.querySelector('#upd-check'), go=document.querySelector('#update-banner [data-upd="go"]'), hero=document.querySelector('#set-hero-ver');
      return {badge:badge.textContent, bcls:badge.className, bp:badge.style.getPropertyValue('--upd-p'),
        btn:btn.textContent, btncls:btn.className, bp2:btn.style.getPropertyValue('--upd-p'),
        go:go?go.textContent:'', gcls:go?go.className:'', gp:go?go.style.getPropertyValue('--upd-p'):'',
        hero:hero?hero.textContent:'', hcls:hero?hero.className:''};`);
    assert(/^v\d+\.\d+\.\d+$/.test(pr35.badge) && !/updating/.test(pr35.bcls) && !pr35.bp && !/更新|待安装/.test(pr35.hero||''),
      '下载中顶栏版本角标与设置页版本标识保持版本号不变，不再变成重复进度条 ' + JSON.stringify({badge:pr35.badge, cls:pr35.bcls, p:pr35.bp, hero:pr35.hero}));
    assert(pr35.btn === '下载中 42%' && /upd-action/.test(pr35.btncls) && /progressing/.test(pr35.btncls) && pr35.bp2 === '42%',
      '设置页主按钮共用 .upd-action，同步底色填充与百分比 ' + JSON.stringify({btn:pr35.btn, cls:pr35.btncls, p:pr35.bp2}));
    assert(pr35.go === '下载中 42%' && /upd-action/.test(pr35.gcls) && /progressing/.test(pr35.gcls) && pr35.gp === '42%',
      '顶部更新横幅按钮共用 .upd-action，同步底色填充与百分比 ' + JSON.stringify({go:pr35.go, cls:pr35.gcls, p:pr35.gp}));
    const ri35 = await ev(`return (async()=>{ const u=window.__YS.Updater;
      u._debugSet({state:'ready-install',mirror:'',percent:100,message:'安装包已下载并校验通过'});
      const label=document.querySelector('#upd-check').textContent;
      window.__manifestReqs=[]; document.querySelector('#upd-recheck').click();
      for(let i=0;i<60;i++){ if(u.getStatus().state!=='checking' && window.__manifestReqs.length>0) break; await new Promise(r=>setTimeout(r,100)); }
      await new Promise(r=>setTimeout(r,120));
      return {label, after:u.getStatus().state, msg:u.getStatus().message, btn:document.querySelector('#upd-check').textContent};
    })()`);
    assert(ri35.label === '继续安装' && ri35.after === 'ready-install' && ri35.btn === '继续安装',
      '已下载待安装时重新检查：远端仍是同一版本则保留「继续安装」不被退回下载 ' + JSON.stringify(ri35));
    await ev(`window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:'发现新版本'}); return true;`);
    await ev(`window.__YS.Updater.download=window.__origUpdDownload; document.querySelector('#upd-check').click(); return true;`);
    await wait(`window.__YS.Updater.getStatus().state === 'downloading'`, '合并主按钮点击触发下载', 40);
    assert(await ev(`return (document.querySelector('#upd-check')?.textContent || '').includes('下载中')`), '下载中主按钮实时显示百分比');
    await ev(`window.__YS.Updater._debugSet({state:'done',mirror:'',percent:100,message:'下载校验通过，已调起系统安装'}); return true;`);
    assert(await ev(`return document.querySelector('#upd-check')?.textContent === '检查更新'`), '下载/安装完成后主按钮恢复「检查更新」');

    console.log('36. 点当前班级 chip 弹详情 / 编辑与删除班级（级联删除）');
    await ev(`window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    assert(await ev(`return !!document.querySelector('#class-bar .chip.active')`), '班级栏存在当前班级 chip');
    await ev(`document.querySelector('#class-bar .chip.active').click(); return true;`);
    await wait(`document.querySelector('.modal [data-act="del-class"]')`, '点当前班级 chip 弹班级详情');
    const cd36 = await ev(`const m=document.querySelector('.modal'); return {title:m.querySelector('h3').textContent, edit:!!m.querySelector('[data-act="edit-class"]'), del:!!m.querySelector('[data-act="del-class"]'), logs:(m.textContent||'').includes('最近同步记录')};`);
    assert(cd36.title.includes('班级详情') && cd36.edit && cd36.del, '班级详情弹窗含编辑与删除班级入口 ' + JSON.stringify(cd36));
    await ev(`document.querySelector('.modal [data-act="edit-class"]').click(); return true;`);
    await wait(`document.querySelector('.modal #c-oj')`, '编辑班级弹窗');
    assert(await ev(`return (document.querySelector('.modal #c-oj').value || '').length > 0 && document.querySelector('.modal h3').textContent.includes('编辑班级')`), '编辑班级复用建班表单且班号已预填');
    await ev(`window.__YS.U.closeModal(); return true;`);

    /* 造临时班级与全链数据 → 走 UI 删除 → 验证级联 */
    const mk36 = await ev(`return (async()=>{ const D=window.__YS.DB; const t=Date.now();
      await D.put('classes',{id:'cls_t36',name:'测试删除班',ojClassNo:'999',createdAt:t});
      await D.put('students',{id:'stu_t36',classId:'cls_t36',name:'测试生',status:'在读',createdAt:t});
      await D.put('sessions',{id:'ses_t36',classId:'cls_t36',date:'2026-12-30',course:'测试课',status:'finished',rosterSnapshot:['stu_t36'],createdAt:t});
      await D.put('attendance',{key:'ses_t36:stu_t36',sessionId:'ses_t36',studentId:'stu_t36',status:'present',markType:'normal',createdAt:t});
      await D.put('performance',{key:'ses_t36:stu_t36',sessionId:'ses_t36',studentId:'stu_t36',tags:[],score:'',createdAt:t});
      await D.put('ojClasses',{id:'999',localClassId:'cls_t36',createdAt:t});
      await D.put('ojHomeworks',{id:'hw_t36',classNo:'999',hwName:'测试作业',createdAt:t});
      await D.put('ojRanks',{key:'hw_t36:t',hwId:'hw_t36',classNo:'999',name:'x',account:'t',score:100,createdAt:t});
      await D.put('ojMembers',{key:'999:t',classNo:'999',ojUsername:'t',name:'x',createdAt:t});
      for (let i=0;i<20;i++){ if (D.state.classes.some(c=>c.id==='cls_t36') && D.state.students.some(x=>x.id==='stu_t36') && D.state.ojHomeworks.some(h=>h.id==='hw_t36')) break; await new Promise(r=>setTimeout(r,100)); }
      return {cls:D.state.classes.some(c=>c.id==='cls_t36'), stu:D.state.students.some(x=>x.id==='stu_t36'), ses:D.state.sessions.some(x=>x.id==='ses_t36'), att:D.state.attendance.some(x=>x.key==='ses_t36:stu_t36'), hw:D.state.ojHomeworks.some(h=>h.id==='hw_t36'), rank:D.state.ojRanks.some(x=>x.key==='hw_t36:t'), mem:D.state.ojMembers.some(x=>x.key==='999:t'), ojb:D.state.ojClasses.some(x=>x.id==='999')}; })()`);
    assert(mk36.cls && mk36.stu && mk36.ses && mk36.att && mk36.hw && mk36.rank && mk36.mem && mk36.ojb, '临时班级与全链数据就绪 ' + JSON.stringify(mk36));
    await ev(`return (async()=>{ const D=window.__YS.DB; D.state.ui.activeClassId='cls_t36'; D.state.ui.ojClassNo='999'; await D.saveUi(); window.__YS.render(); document.querySelector('#class-bar .chip.active').click(); return true; })()`);
    await wait(`document.querySelector('.modal [data-act="del-class"]')`, '临时班级详情弹窗');
    await ev(`document.querySelector('.modal [data-act="del-class"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]')`, '删除班级确认弹窗');
    const delDlg36 = await ev(`const m=document.querySelector('.modal'); const btns=[...m.querySelectorAll('.modal-foot .btn')]; const ub=m.querySelector('[data-unbind]'); return {unbind:!!ub, ubTxt:ub?ub.textContent:'', order:btns.map(b=>b.dataset.no!==undefined?'no':(b.dataset.yes!==undefined?'yes':'x')).join(','), txt:m.textContent};`);
    assert(delDlg36.unbind && delDlg36.ubTxt.includes('解除绑定') && delDlg36.order === 'no,yes', '删除班级弹窗内置「解除绑定」入口，底部为 取消 / 确认删除 ' + JSON.stringify({unbind:delDlg36.unbind, ubTxt:delDlg36.ubTxt, order:delDlg36.order}));
    await takeShot('class-delete-dialog');
    await ev(`document.querySelector('.modal [data-unbind]').click(); return true;`);
    await sleep(250);
    const unb36 = await ev(`return {cls:!!window.__YS.DB.state.classes.find(x=>x.id==='cls_t36'), stu:!!window.__YS.DB.state.students.find(x=>x.id==='stu_t36'), oj:!window.__YS.DB.state.ojClasses.some(x=>x.id==='999'), no:(window.__YS.DB.state.classes.find(x=>x.id==='cls_t36')||{}).ojClassNo, hw:window.__YS.DB.state.ojHomeworks.some(x=>x.id==='hw_t36'), modal:!document.querySelector('.modal')};`);
    assert(unb36.cls && unb36.stu && unb36.hw && unb36.oj && !unb36.no && unb36.modal, '删除班级弹窗内「解除绑定」只移除 OJ 绑定并保留班级 / 学生 / 作业快照 ' + JSON.stringify(unb36));
    await ev(`return (async()=>{ const D=window.__YS.DB; const t=Date.now(); await D.put('ojClasses',{id:'999',localClassId:'cls_t36',createdAt:t}); const c=D.state.classes.find(x=>x.id==='cls_t36'); c.ojClassNo='999'; await D.put('classes',c); D.state.ui.activeClassId='cls_t36'; D.state.ui.ojClassNo='999'; await D.saveUi(); window.__YS.render(); document.querySelector('#class-bar .chip.active').click(); return true; })()`);
    await wait(`document.querySelector('.modal [data-act="del-class"]')`, '临时班级详情弹窗（重新绑定后）');
    await ev(`document.querySelector('.modal [data-act="del-class"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]')`, '删除班级确认弹窗');
    const delTxt = await ev(`return {txt:document.querySelector('.modal').textContent, stu:window.__YS.DB.state.students.filter(x=>x.classId==='cls_t36').length, ses:window.__YS.DB.state.sessions.filter(x=>x.classId==='cls_t36').length, hws:window.__YS.DB.state.ojHomeworks.filter(x=>String(x.classNo)==='999').length};`);
    assert(delTxt.txt.includes('学生 1 人') && delTxt.txt.includes('课次 1 次') && delTxt.txt.includes('快照 1 项'), '删除确认弹窗列明影响面（学生 / 课次 / 快照数量）' + JSON.stringify({txt:String(delTxt.txt).slice(0,200), stu:delTxt.stu, ses:delTxt.ses, hws:delTxt.hws}));
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await sleep(250);
    const gone = await ev(`return {c:!window.__YS.DB.state.classes.some(x=>x.id==='cls_t36'), s:!window.__YS.DB.state.students.some(x=>x.id==='stu_t36'), se:!window.__YS.DB.state.sessions.some(x=>x.id==='ses_t36'), a:!window.__YS.DB.state.attendance.some(x=>x.key==='ses_t36:stu_t36'), p:!window.__YS.DB.state.performance.some(x=>x.key==='ses_t36:stu_t36'), oj:!window.__YS.DB.state.ojClasses.some(x=>x.id==='999'), hw:!window.__YS.DB.state.ojHomeworks.some(x=>x.id==='hw_t36'), r:!window.__YS.DB.state.ojRanks.some(x=>x.key==='hw_t36:t'), m:!window.__YS.DB.state.ojMembers.some(x=>x.key==='999:t'), back:window.__YS.DB.state.ui.activeClassId !== 'cls_t36' && !!window.__YS.DB.state.ui.activeClassId};`);
    assert(gone.c && gone.s && gone.se && gone.a && gone.p && gone.oj && gone.hw && gone.r && gone.m && gone.back, '删除班级级联清理全部关联数据并切回剩余班级 ' + JSON.stringify(gone));

    console.log('37. 学生表现弹窗：基本信息与作业完成比 / 全站通过题数（班级名单主来源 + 主页归属校验）');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      const c=S.classes.find(x=>x.ojClassNo==='306');
      const st=S.students.find(s=>s.classId===c.id && s.ojAccount==='wc136');
      await DB.put('students', Object.assign({}, st, { gender:'男', phone:'13800138000' }));
      if (!S.students.some(x=>x.id==='stu_t37_nooj')) await DB.put('students', { id:'stu_t37_nooj', classId:c.id, name:'无账号同学', status:'在读', createdAt:Date.now() });
      const roster=S.students.filter(x=>x.classId===c.id).map(x=>x.id);
      if (!roster.includes('stu_t37_nooj')) roster.push('stu_t37_nooj');
      for (const r of S.sessions.filter(s=>s.classId===c.id && s.status==='in_progress')) await DB.put('sessions', Object.assign({}, r, { status:'finished', finishedAt: Date.now() }));
      await DB.put('sessions', { id:'ses_t37', classId:c.id, date:window.__YS.U.today(), course:'表现信息测试课', status:'finished', startedAt:Date.now()+1, rosterSnapshot:roster, createdAt:Date.now() });
      S.ui.activeClassId=c.id; await DB.saveUi();
      Object.assign(S.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      window.__userStatFetches=0; window.__userStatUrls=[];
      const br=window.__YS.OJ.bridge();
      if(br && br.fetch){ const oldFetch=br.fetch.bind(br);
        br.fetch=async o=>{ if(o.mode==='user_profile'){ window.__userStatFetches++; window.__userStatUrls.push(o.url);
          const uid=String((o.url.match(/\\/user\\/(\\d+)/)||[])[1]||'');
          const stu=window.__YS.DB.state.students.find(x=>String(x.ojUserId)===uid);
          return { ok:true, mode:'user_profile', username:stu?stu.ojAccount:'', passed:999, raw:'card:999' }; }
          return oldFetch(o); }; }
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid='ses_t37'; window.__YS.V.filter='all'; window.__YS.V.q=''; window.__YS.render();
      return true;
    })()`);
    const seed37 = await ev(`const OJ=window.__YS.OJ; return {seed:OJ.userStatsOf('wc136'), rosterAc:(window.__YS.DB.state.ojMembers.find(m=>m.ojUsername==='wc136')||{}).ac};`);
    assert(seed37.seed && seed37.seed.source === 'roster' && seed37.seed.ver === 2 && String(seed37.seed.passed) === String(seed37.rosterAc),
      '班级名单「全站 AC」随名单同步写入全站通过数（主来源，source=roster，ver=2） ' + JSON.stringify(seed37));
    await sleep(250);
    const sid37 = await ev(`return window.__YS.DB.state.students.find(s=>s.classId===window.__YS.DB.activeClass().id && s.ojAccount==='wc136' && s.gender==='男' && s.phone==='13800138000')?.id || ''`);
    await ev(`document.querySelector('.stu-card-main[data-id="${sid37}"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-info')`, '点学生卡片打开表现弹窗', 40);
    await wait(`document.querySelector('.modal [data-pa]')?.textContent === '1'`, '表现弹窗直接显示班级名单「全站 AC」值', 40);
    const p37 = await ev(`const pi=document.querySelector('.modal .perf-info'); const t=pi.textContent; const cell=pi.querySelector('[data-pa-cell]'); return {txt:t, note:pi.querySelector('[data-pa-note]')?pi.querySelector('[data-pa-note]').textContent:null, noteRow:!!pi.querySelector('.perf-info-note'), title:cell?cell.title:'', fetches:window.__userStatFetches, stats:[...pi.querySelectorAll('.pi-stat')].map(x=>({v:x.querySelector('b').textContent,l:x.querySelector('span').textContent}))};`);
    assert(p37.txt.includes('性别') && p37.txt.includes('男') && p37.txt.includes('13800138000') && !p37.txt.includes('暂无作业统计'), '表现弹窗显示性别与电话，并读取到本班作业统计 ' + JSON.stringify(p37));
    assert(p37.stats.length === 3 && /^(\d+\/\d+|—)$/.test(p37.stats[0].v) && /^(\d+\/\d+|—)$/.test(p37.stats[1].v) && p37.stats[2].v === '1'
      && p37.stats.map(x => x.l).join(',') === '完成作业,完成题目,全站通过题数', '三项统计：作业完成 / 完成题目来自已同步作业，全站通过题数来自班级名单（1） ' + JSON.stringify(p37.stats));
    assert(!p37.noteRow && p37.note === null && p37.title.includes('全站通过题数来自班级名单（全站 AC 列）') && p37.title.includes('点击从 OJ 个人主页刷新'),
      '档案信息卡不再单独显示来源 / 刷新说明行（来源与刷新提示合并进全站通过题数格的提示，点格子即可刷新） ' + JSON.stringify({noteRow:p37.noteRow, title:p37.title}));
    assert(p37.fetches === 0, '有班级名单值时打开表现弹窗不额外访问 OJ 个人主页（0 次请求）');
    await takeShot('student-perf-info');
    await ev(`U.closeModal(); return true;`);
    await sleep(120);
    await ev(`document.querySelector('.stu-card-main[data-id="${sid37}"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-pa]')?.textContent === '1'`, '再次打开表现弹窗', 40);
    await sleep(150);
    assert(await ev(`return window.__userStatFetches===0 && !document.querySelector('.modal .perf-info-note') && document.querySelector('.modal [data-pa-cell]').title.includes('全站通过题数来自班级名单（全站 AC 列）')`), '再次打开直接用名单值，不联网');
    await ev(`document.querySelector('.modal [data-pa-cell]').click(); return true;`);
    await wait(`window.__userStatFetches===1 && document.querySelector('.modal [data-pa]')?.textContent === '999'`, '点击全站统计格强制从 OJ 个人主页刷新', 60);
    const pa37b = await ev(`const s=window.__YS.DB.state.students.find(x=>x.id==='${sid37}'); const cell=document.querySelector('.modal [data-pa-cell]'); return {note:cell?cell.title:'', src:cell?cell.dataset.paSrc:'', rec:window.__YS.OJ.userStatsOf(s.ojAccount), url:window.__userStatUrls[0]||''};`);
    assert(pa37b.note.includes('全站通过题数来自 OJ 个人主页') && pa37b.src === 'profile' && pa37b.rec.passed === 999 && pa37b.rec.source === 'profile' && /\/user\/\d+$/.test(pa37b.url),
      '手动刷新读取 OJ 个人主页（被查看学生）并标记来源为个人主页 ' + JSON.stringify({note:pa37b.note, passed:pa37b.rec.passed, source:pa37b.rec.source, url:pa37b.url}));
    await ev(`U.closeModal(); return true;`);
    const wrong37 = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, br=OJ.bridge(), old=br.fetch;
      br.fetch=async o=>({ok:true,mode:'user_profile',username:'novice',passed:1781,raw:'card:1781'});
      const r1=await OJ.fetchUserStats('wc137',{userId:'3868',auto:false});
      br.fetch=async o=>({ok:true,mode:'user_profile',passed:1781,raw:'card:1781'});
      const r2=await OJ.fetchUserStats('wc137',{userId:'3868',auto:false});
      br.fetch=old;
      return {ok1:r1.ok, reason1:r1.reason||'', ok2:r2.ok, reason2:r2.reason||'', rec:OJ.userStatsOf('wc137')};
    })()`);
    assert(wrong37.ok1 === false && /个人主页账号不一致（页面为 novice）/.test(wrong37.reason1) && wrong37.ok2 === false && /未识别个人主页所属账号/.test(wrong37.reason2)
      && wrong37.rec && wrong37.rec.passed === 68 && wrong37.rec.source === 'roster',
      '个人主页与目标学生账号不一致 / 无法确认账号时拒收，不覆盖该学生原有的名单值（wc137 保持 68） ' + JSON.stringify(wrong37));
    const mig37 = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, DB=window.__YS.DB;
      await DB.put('ojUserStats',{key:'wc138',account:'wc138',userId:'3869',passed:1781,passedAt:Date.now(),fetchedAt:Date.now(),ok:true});
      await DB.put('ojUserStats',{key:'ghost',account:'ghost',passed:1781,passedAt:Date.now(),fetchedAt:Date.now(),ok:true});
      const res=await OJ.migrateUserStats();
      return {res, wc138:OJ.userStatsOf('wc138'), ghost:OJ.userStatsOf('ghost')};
    })()`);
    assert(mig37.wc138 && mig37.wc138.passed === 58 && mig37.wc138.source === 'roster' && mig37.wc138.ver === 2 && mig37.ghost === null,
      '旧版错误缓存（未带 ver:2 的 1781）迁移时用名单「全站 AC」纠正（wc138→58），名单里没有的直接删除 ' + JSON.stringify(mig37));
    await ev(`U.closeModal(); return true;`);
    await ev(`document.querySelector('.stu-card-main[data-id="stu_t37_nooj"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-info')`, '无 OJ 账号学生表现弹窗', 40);
    assert(await ev(`const t=document.querySelector('.modal .perf-info').textContent; return t.includes('未关联 OJ 账号，暂无作业统计') && !document.querySelector('.modal .pi-stat')`), '未关联 OJ 账号的学生显示作业统计为空提示');
    await ev(`U.closeModal(); return true;`);

    console.log('38. 自动增量同步：按作业生命周期分层（新增必拉 / 进行中 15 分钟复查 / 刚截止收尾一次 / 历史冻结）');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state, OJ=window.__YS.OJ;
      const p2=n=>String(n).padStart(2,'0');
      const fmt=ts=>{ const d=new Date(ts); return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate())+' '+p2(d.getHours())+':'+p2(d.getMinutes())+':00'; };
      const now=Date.now();
      window.__fmt=fmt;
      /* 清零请求总闸计数，避免前面的失败/预算影响本组 */
      Object.assign(DB.state.settings, { ojReqDay:'', ojReqAuto:0, ojReqFail:0, ojReqBlockDay:'', ojReqBlockReason:'' });
      for (const h of S.ojHomeworks.filter(h=>h.classNo==='307')) await DB.del('ojHomeworks', h.id);
      for (const r of S.ojRanks.filter(r=>r.classNo==='307')) await DB.del('ojRanks', r.key);
      for (const l of S.ojSyncLogs.filter(l=>l.classNo==='307')) await DB.del('ojSyncLogs', l.id);
      for (const x of S.ojRankHistory.filter(x=>['9001','9002','9003','9005'].includes(String(x.hwId)))) await DB.del('ojRankHistory', x.id);
      /* 9001 历史作业（10 天前截止，已收尾）→ 永不自动请求 */
      await DB.put('ojHomeworks', { id:'9001', hwId:'9001', classNo:'307', name:'旧作业', startTime:fmt(now-17*864e5), endTime:fmt(now-10*864e5), desc:'', problems:[{index:'1',label:'A',short:'A',title:'旧题',probId:'1'}], problemsFetchedAt:now-9*864e5, ranksSyncedAt:111, ranksCheckedAt:111, ranksSig:'legacy-closed' });
      await DB.put('ojRanks', { key:'9001:wc201', hwId:'9001', classNo:'307', rank:'1', name:'张三丰', account:'wc201', score:100, solved:1, problems:{'1':'100'}, columns:[{key:'1',label:'A.旧题'}], capturedAt:111, complete:true });
      /* 9002 进行中（3 天前开始，3 天后截止），30 分钟前复查过 → 超过 15 分钟 TTL，应复查 1 次 */
      await DB.put('ojHomeworks', { id:'9002', hwId:'9002', classNo:'307', name:'12.20 作业', startTime:fmt(now-3*864e5), endTime:fmt(now+3*864e5), desc:'', problems:[{index:'1',label:'A',short:'A',title:'乘法',probId:'1'}], problemsFetchedAt:now-3*864e5, ranksSyncedAt:222, ranksCheckedAt:now-30*60*1000, ranksSig:'' });
      await DB.put('ojRanks', { key:'9002:wc201', hwId:'9002', classNo:'307', rank:'1', name:'张三丰', account:'wc201', score:0, solved:0, problems:{'1':''}, columns:[{key:'1',label:'A.乘法'}], capturedAt:222, complete:true });
      await DB.put('ojRanks', { key:'9002:wc202', hwId:'9002', classNo:'307', rank:'2', name:'李四改', account:'wc202', score:0, solved:0, problems:{'1':''}, columns:[{key:'1',label:'A.乘法'}], capturedAt:222, complete:true });
      /* 9005 刚截止（20 分钟前截止）且未收尾 → 应做 1 次收尾快照 */
      await DB.put('ojHomeworks', { id:'9005', hwId:'9005', classNo:'307', name:'12.28 作业', startTime:fmt(now-2*864e5), endTime:fmt(now-20*60*1000), desc:'', problems:[{index:'1',label:'A',short:'A',title:'循环',probId:'1'}], problemsFetchedAt:now-2*864e5, ranksSyncedAt:333, ranksCheckedAt:now-30*60*1000, ranksSig:'' });
      await DB.put('ojRanks', { key:'9005:wc201', hwId:'9005', classNo:'307', rank:'1', name:'张三丰', account:'wc201', score:0, solved:0, problems:{'1':''}, columns:[{key:'1',label:'A.循环'}], capturedAt:333, complete:true });
      window.__asHwList=[
        { hwId:'9001', name:'旧作业', startTime:fmt(now-17*864e5), endTime:fmt(now-10*864e5), desc:'' },
        { hwId:'9002', name:'12.20 作业', startTime:fmt(now-3*864e5), endTime:fmt(now+3*864e5), desc:'' },
        { hwId:'9005', name:'12.28 作业', startTime:fmt(now-2*864e5), endTime:fmt(now-20*60*1000), desc:'' },
        { hwId:'9003', name:'12.27 作业', startTime:fmt(now-1*864e5), endTime:fmt(now+4*864e5), desc:'' }
      ];
      window.__asHwFetches=[]; window.__asRankFetches=[]; window.__asProbFetches=[];
      OJ.bridge().fetch = async (o)=>{
        if(o.mode==='class_homeworks') {
          window.__asHwFetches.push(o.url);
          if(!o.url.includes('/teamnew/307/')) return { ok:true, mode:'class_homeworks', classNo:'306', page:1, totalPages:1, homeworks:[] };
          return { ok:true, mode:'class_homeworks', classNo:'307', page:1, totalPages:1, homeworks: window.__asHwList.map(x=>Object.assign({},x)) };
        }
        if(o.mode==='homework_problem'){ window.__asProbFetches.push(o.url); const id=o.url.match(/homework\\/(\\d+)/)[1];
          return { ok:true, mode:'homework_problem', hwId:id, hwName:'12.27 作业', problems:[{ index:'1', label:'A', title:'数组' }] }; }
        if(o.mode==='ranklist'){ window.__asRankFetches.push(o.url);
          if(o.url.includes('/9001/')) return { ok:true, mode:'ranklist', hwId:'9001', hwName:'旧作业', columns:[{key:'1',label:'A.旧题'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:100, solved:1, problems:{'1':'100'} } ] };
          if(o.url.includes('/9002/')) return { ok:true, mode:'ranklist', hwId:'9002', hwName:'12.20 作业', columns:[{key:'1',label:'A.乘法'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:0, solved:0, problems:{'1':''} },
            { rank:'2', name:'李四改', ojUsername:'wc202', userId:'202', score:0, solved:0, problems:{'1':''} } ] };
          if(o.url.includes('/9005/')) return { ok:true, mode:'ranklist', hwId:'9005', hwName:'12.28 作业', columns:[{key:'1',label:'A.循环'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:100, solved:1, problems:{'1':'100'} } ] };
          if(o.url.includes('/9003/')) return { ok:true, mode:'ranklist', hwId:'9003', hwName:'12.27 作业', columns:[{key:'1',label:'A.数组'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:100, solved:1, problems:{'1':'100'} } ] };
          if(o.url.includes('/9004/')) return { ok:true, mode:'ranklist', hwId:'9004', hwName:'12.31 作业', columns:[{key:'1',label:'A.循环'}], rows:[
            { rank:'1', name:'张三丰', ojUsername:'wc201', userId:'201', score:100, solved:1, problems:{'1':'100'} } ] };
          return { ok:false, reason:'unexpected rank url ' + o.url };
        }
        return { ok:false, reason:'unexpected mode '+o.mode };
      };
      return true;
    })()`);
    const as1 = await ev(`return window.__YS.OJ.autoSyncClass('307')`);
    assert(as1.ok && as1.added === 1 && as1.metaUpdated === 0 && as1.targets === 3 && as1.refreshed === 1 && as1.unchanged === 1 && as1.synced === 2,
      '自动同步：新增作业必拉、进行中（TTL 到）复查、刚截止收尾一次、历史作业不动 ' + JSON.stringify(as1));
    assert(await ev(`return window.__asHwFetches.length===1 && window.__asRankFetches.length===3 && !window.__asRankFetches.some(u=>u.includes('/9001/')) && window.__asProbFetches.length===1 && window.__asProbFetches[0].includes('/9003/')`),
      '请求明细（共 5 次）：列表 1 + 排行榜 3（9002/9005/9003）+ 题目 1（仅新增 9003）；历史 9001 零请求 ' + JSON.stringify(await ev(`return {hw:window.__asHwFetches.length, rank:window.__asRankFetches.length, prob:window.__asProbFetches.length}`)));
    assert(await ev(`return (()=>{ const S=window.__YS.DB.state; const h1=S.ojHomeworks.find(h=>h.id==='9001'); const h2=S.ojHomeworks.find(h=>h.id==='9002'); const h3=S.ojHomeworks.find(h=>h.id==='9003'); const h5=S.ojHomeworks.find(h=>h.id==='9005'); const r2=S.ojRanks.filter(r=>r.hwId==='9002'); const r3=S.ojRanks.filter(r=>r.hwId==='9003'); return { h1:h1.ranksSyncedAt===111 && h1.ranksCheckedAt===111 && !h1.closeDoneAt, h2:h2.ranksSyncedAt===222 && h2.ranksCheckedAt>222, r2:r2.length===2 && r2.every(r=>r.capturedAt===222), h3:!!h3.ranksSyncedAt && r3.length===1 && h3.name==='12.27 作业', h5:!!h5.closeDoneAt && h5.closeDoneAt > 333 && S.ojRanks.find(r=>r.key==='9005:wc201').score===100, hist:S.ojRankHistory.filter(x=>['9001','9002'].includes(String(x.hwId))).length===0 }; })()`),
      '内容无变化的 9002 不重写快照、不留历史；9001 完全未改动；9005 收尾抓到最终成绩并记下收尾时间；新增 9003 写入快照');
    const asLog = await ev(`const logs=window.__YS.DB.state.ojSyncLogs.filter(l=>l.classNo==='307' && l.mode==='auto'); const b=window.__YS.DB.state.ojClasses.find(x=>x.id==='307'); return { n:logs.length, ok:logs[0]&&logs[0].ok, note:logs[0]&&logs[0].note, lastAuto:b.lastAutoSyncAt||0, cnt:b.homeworkCount, listAt:b.listCheckedAt||0 };`);
    assert(asLog.n >= 1 && asLog.ok && asLog.note.includes('新增作业 1 项') && asLog.note.includes('有更新 1 项') && asLog.note.includes('无变化 1 项') && asLog.lastAuto > 0 && asLog.cnt === 4 && asLog.listAt > 0,
      '自动同步写入汇总记录（新增 / 有更新 / 无变化）并更新班级同步与列表检查时间 ' + JSON.stringify(asLog));

    /* 元信息（名称 / 描述）变化：只更新目录、不发排行榜请求 */
    await ev(`window.__asHwList[1].name='12.20 作业（改名）'; window.__asHwList[1].desc='补充说明'; return true;`);
    const as2 = await ev(`return window.__YS.OJ.autoSyncClass('307')`);
    assert(as2.ok && as2.added === 0 && as2.metaUpdated === 1 && as2.targets === 0, '作业名称 / 描述变化只更新目录，不发排行榜请求 ' + JSON.stringify(as2));
    assert(await ev(`return window.__YS.DB.state.ojHomeworks.find(h=>h.id==='9002').name==='12.20 作业（改名）' && window.__asRankFetches.length===3 && window.__asHwFetches.length===2`), '改名写库且排行榜请求数不变（仍为 3 次），只多 1 次列表请求');

    /* 进行中作业 15 分钟 TTL 内不重复复查 */
    const as3 = await ev(`return window.__YS.OJ.autoSyncClass('307')`);
    assert(as3.ok && as3.targets === 0 && await ev(`return window.__asRankFetches.length===3 && window.__asHwFetches.length===3`), '进行中作业 15 分钟 TTL 内不重复复查（仅 1 次列表请求，0 次排行榜）');

    /* 截止时间被老师延后：历史作业解冻并复查一次 */
    await ev(`window.__asHwList[0].endTime = window.__fmt(Date.now()+2*864e5); return true;`);
    const as4 = await ev(`return window.__YS.OJ.autoSyncClass('307')`);
    assert(as4.ok && as4.targets === 1 && await ev(`return window.__asRankFetches.length===4 && window.__asRankFetches[window.__asRankFetches.length-1].includes('/9001/') && window.__asProbFetches.length===1`),
      '截止时间延后使历史作业解冻并按进行中规则复查 1 次（题目已缓存不重拉） ' + JSON.stringify(as4));

    /* 切到统计页触发（activeOnly）：只复查 TTL 到期的进行中作业，不发列表请求 */
    const idleSt = await ev(`window.__asHwN=window.__asHwFetches.length; window.__asRankN=window.__asRankFetches.length; return window.__YS.OJ.autoSyncClass('307', { activeOnly:true })`);
    assert(idleSt.skipped === 'idle' && await ev(`return window.__asHwFetches.length===window.__asHwN && window.__asRankFetches.length===window.__asRankN`), '统计页触发：进行中作业 TTL 未到时不发任何请求（返回 idle）');
    await ev(`return (async()=>{ const DB=window.__YS.DB; const h=DB.state.ojHomeworks.find(x=>x.id==='9002'); await DB.put('ojHomeworks', Object.assign({}, h, { ranksCheckedAt: Date.now()-16*60*1000 })); return true; })()`);
    const stTr = await ev(`return window.__YS.OJ.autoSyncClass('307', { activeOnly:true })`);
    assert(stTr.ok && stTr.targets === 1 && stTr.unchanged === 1 && await ev(`return window.__asHwFetches.length===window.__asHwN && window.__asRankFetches.length===window.__asRankN+1 && window.__asRankFetches[window.__asRankFetches.length-1].includes('/9002/')`),
      '统计页触发只复查 TTL 到期的进行中作业：1 次排行榜请求、不发列表请求 ' + JSON.stringify(stTr));

    /* 非当前班且本地都是历史作业：作业列表 12 小时 TTL 内跳过 */
    await ev(`return (async()=>{ const DB=window.__YS.DB; await DB.put('classes',{id:'cls_t38',name:'历史班',ojClassNo:'308',createdAt:Date.now()}); await DB.put('ojClasses',{id:'308',localClassId:'cls_t38',listCheckedAt:Date.now(),createdAt:Date.now()}); await DB.put('ojHomeworks',{id:'9081',hwId:'9081',classNo:'308',name:'旧作业',startTime:window.__fmt(Date.now()-9*864e5),endTime:window.__fmt(Date.now()-4*864e5),desc:'',problems:[{index:'1',label:'A',short:'A',title:'旧',probId:'1'}],problemsFetchedAt:9000,ranksSyncedAt:9000,ranksCheckedAt:9000,closeDoneAt:Date.now()-3*864e5,ranksSig:'x'}); await DB.put('ojRanks',{key:'9081:u1',hwId:'9081',classNo:'308',rank:'1',name:'x',account:'u1',score:0,solved:0,problems:{'1':''},columns:[{key:'1',label:'A.旧'}],capturedAt:9000,complete:true}); return true; })()`);
    const ttlSt = await ev(`window.__asHwN=window.__asHwFetches.length; window.__asRankN=window.__asRankFetches.length; return window.__YS.OJ.autoSyncClass('308', { activeClass:false })`);
    assert(ttlSt.ok && ttlSt.skipped === 'list-ttl' && await ev(`return window.__asHwFetches.length===window.__asHwN && window.__asRankFetches.length===window.__asRankN`), '非当前班且本地无进行中 / 待收尾作业：作业列表 12 小时 TTL 内跳过（0 请求）' + JSON.stringify(ttlSt));
    await ev(`return (async()=>{ const DB=window.__YS.DB; await DB.del('ojHomeworks','9081'); await DB.del('ojRanks','9081:u1'); await DB.del('ojClasses','308'); await DB.del('classes','cls_t38'); return true; })()`);

    await ev(`return (async()=>{ const DB=window.__YS.DB; window.__c306=DB.state.classes.find(c=>c.ojClassNo==='306');
      await DB.put('classes', Object.assign({}, window.__c306, {ojClassNo:''}));
      window.__asHwList.push({ hwId:'9004', name:'12.31 作业', startTime:window.__fmt(Date.now()-3600e3), endTime:window.__fmt(Date.now()+5*864e5), desc:'' });
      DB.state.settings.ojAutoSyncAt=0; DB.state.settings.ojAutoSync=1; return true; })()`);
    const ar = await ev(`return window.__YS.runAutoSync({force:true})`);
    assert(ar.ok && ar.added === 1 && ar.failed === 0, '进入软件自动同步：按班级增量拉取，新增 1 项作业 ' + JSON.stringify(ar));
    assert(await ev(`return window.__YS.DB.state.settings.ojAutoSyncAt>0 && (window.__YS.DB.state.settings.ojAutoSyncSummary||'').includes('新增作业 1 项')`), '自动同步完成后记录时间与摘要（设置页显示上次结果）');
    const throttled = await ev(`return window.__YS.runAutoSync()`);
    assert(throttled.skipped === 'throttle', '5 分钟内再次进入不重复联网（限频）');
    const off = await ev(`window.__YS.DB.state.settings.ojAutoSync=0; return window.__YS.runAutoSync({force:true})`);
    assert(off.skipped === 'off', '关闭「进入软件自动同步作业」开关后不再自动联网');
    await ev(`return (async()=>{ const DB=window.__YS.DB; DB.state.settings.ojAutoSync=1; await DB.put('classes', window.__c306); return true; })()`);

    console.log('39. 请求总闸：串行限速 / 日预算 / 连续失败与疑似限流熔断 / 手动不受预算限制');
    await ev(`window.__YS.OJ.reqGate.autoGapMs=3000; window.__YS.OJ.reqGate.manualGapMs=1500; return true;`);
    const gateDef = await ev(`const g=window.__YS.OJ.reqGate; return {auto:g.autoGapMs, manual:g.manualGapMs, daily:g.dailyAutoMax, brk:g.failBreak, backoff:g.backoffMs};`);
    assert(gateDef.auto === 3000 && gateDef.manual === 1500 && gateDef.daily === 60 && gateDef.brk === 3 && gateDef.backoff === 30 * 60 * 1000,
      '请求总闸默认值：自动 3 秒/次、手动 1.5 秒/次、自动日预算 60 次、连续失败 3 次熔断、失败退避 30 分钟 ' + JSON.stringify(gateDef));
    const serial = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, DB=window.__YS.DB;
      OJ.reqGate.autoGapMs=45; OJ.reqGate.manualGapMs=10;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      const orig=OJ.bridge().fetch; const calls=[]; let live=0, maxLive=0;
      const UNAME={'11':'gate_a','12':'gate_b','13':'gate_c'};
      OJ.bridge().fetch = async (o)=>{ live++; maxLive=Math.max(maxLive,live); calls.push({url:o.url, at:Date.now()}); await new Promise(r=>setTimeout(r,5)); live--; return { ok:true, mode:'user_profile', username:UNAME[String((o.url.match(/user\\/(\\d+)$/)||[])[1]||'')]||'', passed:1, raw:'x' }; };
      await Promise.all([OJ.fetchUserStats('gate_a',{userId:'11',auto:true}), OJ.fetchUserStats('gate_b',{userId:'12',auto:true}), OJ.fetchUserStats('gate_c',{userId:'13',auto:true})]);
      OJ.bridge().fetch = orig;
      const gaps=[]; for(let i=1;i<calls.length;i++) gaps.push(calls[i].at-calls[i-1].at);
      const st=OJ.reqStats();
      return { n:calls.length, maxLive, minGap:Math.min(...gaps), auto:st.auto };
    })()`);
    assert(serial.n === 3 && serial.maxLive === 1 && serial.minGap >= 40 && serial.auto === 3, '并发自动请求串行执行（同一时刻 1 个，间隔 ≥ 自动节流间隔），并计入当日自动请求计数 ' + JSON.stringify(serial));
    const budget = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, DB=window.__YS.DB;
      OJ.reqGate.autoGapMs=5; OJ.reqGate.manualGapMs=5;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      const orig=OJ.bridge().fetch; let hits=0;
      const UNAME={'14':'gate_d','15':'gate_e'};
      OJ.bridge().fetch = async (o)=>{ hits++; return { ok:true, mode:'user_profile', username:UNAME[String((o.url.match(/user\\/(\\d+)$/)||[])[1]||'')]||'', passed:5, raw:'x' }; };
      OJ.reqStats();   // 先把 ojReqDay 置为今天，再写满当日计数
      DB.state.settings.ojReqAuto=OJ.reqGate.dailyAutoMax;
      const autoR = await OJ.fetchUserStats('gate_d',{userId:'14',auto:true});
      const hitsAfterAuto = hits;
      const manR = await OJ.fetchUserStats('gate_e',{userId:'15',auto:false});
      OJ.bridge().fetch = orig;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      return { autoOk:autoR.ok, autoLimit:!!autoR.isLimit, autoReason:autoR.reason||'', hitsAfterAuto, manOk:manR.ok, hits:hits };
    })()`);
    assert(budget.autoOk === false && budget.autoLimit && /上限/.test(budget.autoReason) && budget.hitsAfterAuto === 0 && budget.manOk === true && budget.hits === 1,
      '自动请求达当日预算后不再联网（返回上限提示），手动刷新不受预算限制仍可读取 ' + JSON.stringify(budget));
    const brk = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, DB=window.__YS.DB;
      OJ.reqGate.autoGapMs=5; OJ.reqGate.manualGapMs=5;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      const orig=OJ.bridge().fetch; let hits=0;
      OJ.bridge().fetch = async (o)=>{ hits++; return { ok:false, reason:'模拟读取失败' }; };
      for (const k of ['f1','f2','f3']) await OJ.fetchUserStats(k,{userId:'2'+k.slice(1),auto:true});
      const hitsAtBreak=hits;
      const r4 = await OJ.fetchUserStats('f4',{userId:'24',auto:true});
      const hitsAfterBlock=hits;
      const st = OJ.reqStats();
      OJ.bridge().fetch = async (o)=>{ hits++; return { ok:true, mode:'user_profile', username:'f4', passed:3, raw:'x' }; };
      const man = await OJ.fetchUserStats('f4',{userId:'24',auto:false});
      const manHits = hits - hitsAfterBlock;
      OJ.bridge().fetch = orig;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      return { hitsAtBreak, hitsAfterBlock, r4Limit:!!r4.isLimit, r4Reason:r4.reason||'', blocked:st.blocked||'', manOk:!!man.ok, manHits };
    })()`);
    assert(brk.hitsAtBreak === 3 && brk.hitsAfterBlock === 3 && brk.r4Limit === true && /连续失败 3 次/.test(brk.blocked)
      && /连续失败 3 次/.test(brk.r4Reason) && brk.manOk === true && brk.manHits === 1,
      '自动请求连续失败 3 次后熔断当天自动同步（第 4 次不再联网），手动操作仍可继续 ' + JSON.stringify(brk));
    const rl = await ev(`return (async()=>{
      const OJ=window.__YS.OJ, DB=window.__YS.DB;
      OJ.reqGate.autoGapMs=5;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      const orig=OJ.bridge().fetch; let hits=0;
      OJ.bridge().fetch = async (o)=>{ hits++; return { ok:false, reason:'访问过快，请稍后再试（429）' }; };
      await OJ.fetchUserStats('rl_a',{userId:'31',auto:true});
      const h1=hits;
      const st=OJ.reqStats();
      const r2 = await OJ.fetchUserStats('rl_b',{userId:'32',auto:true});
      const h2=hits;
      OJ.bridge().fetch = orig;
      OJ.reqGate.autoGapMs=0; OJ.reqGate.manualGapMs=0;
      Object.assign(DB.state.settings,{ojReqDay:'',ojReqAuto:0,ojReqFail:0,ojReqBlockDay:'',ojReqBlockReason:''});
      return { h1, h2, blocked:st.blocked||'', r2Limit:!!r2.isLimit, r2Reason:r2.reason||'' };
    })()`);
    assert(rl.h1 === 1 && rl.h2 === 1 && /限流/.test(rl.blocked) && rl.r2Limit === true && /限流/.test(rl.r2Reason),
      '遇到疑似限流页（429 / 访问过快）立即暂停当天自动同步，后续自动请求不再联网 ' + JSON.stringify(rl));

    console.log('40. 底栏主页面左右滑动切换（防误触：横向滚动区 / 输入框 / 子页面 / 弹窗 / 竖向手势）');
    const sw40 = await ev(`return (async()=>{
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      const V=window.__YS.V;
      const touch=(type, target, x, y)=>target.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,composed:true,
        touches:[new Touch({identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y})],
        targetTouches:[new Touch({identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y})],
        changedTouches:[new Touch({identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y})]}));
      const swipe=(dx,dy,target,hold=60)=>{ const el=target||document.querySelector('#view'); const x0=Math.round(innerWidth*0.6), y0=240;
        touch('touchstart',el,x0,y0); touch('touchend',el,x0+dx,y0+dy); return wait(hold); };
      // 回到首页顶层
      document.querySelector('.nav-item[data-tab="home"]').click(); await wait(300);
      const r={};
      // 1) 左滑 首页 -> 统计（带右滑入动画）；动画结束后类移除
      await swipe(-140,0);
      r.left1={tab:V.tab, cls:document.querySelector('#view').className};
      await wait(320);
      r.clsAfter=document.querySelector('#view').className;
      // 2) 已在最后一页（统计）继续左滑不动作
      await swipe(-140,0);
      r.leftEnd=V.tab;
      // 3) 右滑 统计 -> 首页（带左滑入动画）；首页继续右滑不动作
      await swipe(140,0);
      r.right1={tab:V.tab, cls:document.querySelector('#view').className};
      await swipe(140,0);
      r.rightEnd=V.tab;
      // 4) 竖向为主 / 位移过短 不切换
      await swipe(-80,120); r.vertical=V.tab;
      await swipe(-30,0); r.short=V.tab;
      // 5) 起始点在横向滚动容器内不切换
      const wrap=document.createElement('div'); wrap.style.cssText='width:180px;overflow-x:auto'; const inner=document.createElement('div'); inner.style.cssText='width:600px;height:30px'; wrap.appendChild(inner);
      document.querySelector('#view').appendChild(wrap); await wait(20);
      await swipe(-140,0,inner); r.scrollX=V.tab; wrap.remove();
      // 6) 子页面（学生档案）内不切换
      V.sub='students'; window.__YS.render(); await wait(300);
      await swipe(-140,0); r.sub={tab:V.tab, sub:V.sub};
      V.sub=null; window.__YS.render(); await wait(300);
      // 7) 设置页不参与滑动（从顶栏齿轮进入）：左右滑都不切换；再点齿轮回到点名
      window.__openSettings(); await wait(300);
      r.gearEnter=V.tab;
      await swipe(-140,0); await swipe(140,0); r.gearSwipe=V.tab;
      const inp=document.querySelector('#se-name');
      r.input={from:V.tab, hasInput:!!inp}; await swipe(140,0,inp); r.input.after=V.tab;
      document.querySelector('#btn-settings').click(); await wait(300); r.gearToggle=V.tab;
      // 8) 弹窗打开时不切换
      window.__YS.U.confirm('测试','滑动不应穿透',()=>{}); await wait(320);
      document.querySelector('.nav-item[data-tab="home"]').click();
      // 弹窗打开时点击底栏（正常应无此路径）；此处仍以首页定位后测试滑动阻断
      await wait(100);
      r.modal={tab:V.tab, open:document.getElementById('modal-root').children.length>0};
      const blocked = r.modal.open ? (await swipe(-140,0), V.tab) : r.modal.tab;
      r.modal.after=blocked;
      window.__YS.U.closeModal(); await wait(320);
      // 9) 点击底栏仍正常切换
      document.querySelector('.nav-item[data-tab="stats"]').click(); await wait(300); r.clickStats=V.tab;
      document.querySelector('.nav-item[data-tab="home"]').click(); await wait(300); r.clickHome=V.tab;
      return r;
    })()`);
    assert(sw40.left1.tab === 'stats' && /tab-in-r/.test(sw40.left1.cls) && !/tab-in-/.test(sw40.clsAfter), '首页左滑切到统计，并从右侧滑入、动画后清理类名 ' + JSON.stringify(sw40.left1) + JSON.stringify(sw40.clsAfter));
    assert(sw40.leftEnd === 'stats' && sw40.right1.tab === 'home' && /tab-in-l/.test(sw40.right1.cls) && sw40.rightEnd === 'home', '底栏仅两页：统计（最后一页）继续左滑不动作，右滑回首页并从左侧滑入；首页继续右滑不动作 ' + JSON.stringify(sw40));
    assert(sw40.vertical === 'home' && sw40.short === 'home', '竖向为主或横向位移不足（<56px）不触发切换 ' + JSON.stringify({v:sw40.vertical,s:sw40.short}));
    assert(sw40.scrollX === 'home', '起手点在横向滚动容器内时不抢占滑动（保留容器自身横向滚动）');
    assert(sw40.sub.tab === 'home' && sw40.sub.sub === 'students', '子页面（学生档案）内滑动不切换底栏页面 ' + JSON.stringify(sw40.sub));
    assert(sw40.gearEnter === 'settings' && sw40.gearSwipe === 'settings' && sw40.gearToggle === 'home', '设置页不参与左右滑动（左右滑均停在设置），再点齿轮回到点名 ' + JSON.stringify({e:sw40.gearEnter,s:sw40.gearSwipe,t:sw40.gearToggle}));
    assert(sw40.input.hasInput && sw40.input.from === 'settings' && sw40.input.after === 'settings', '设置页输入框上起手滑动不触发切换 ' + JSON.stringify(sw40.input));
    assert(sw40.modal.open && sw40.modal.after === 'home', '弹窗打开时滑动不穿透切页 ' + JSON.stringify(sw40.modal));
    assert(sw40.clickStats === 'stats' && sw40.clickHome === 'home', '点击底栏切换行为保持不变');

    console.log('41. 出勤档案 / 档案汇总截图 / 做题详情表头切换与明细截图');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      window.__prevActive41 = S.ui.activeClassId;
      const old41 = S.classes.find(x=>x.id==='cls_t41');
      if (old41) {
        for (const st of S.students.filter(x=>x.classId==='cls_t41')) await DB.del('students', st.id);
        for (const se of S.sessions.filter(x=>x.classId==='cls_t41')) await DB.del('sessions', se.id);
        for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t41'))) await DB.del('attendance', a.key);
        for (const pf of S.performance.filter(x=>String(x.sessionId).startsWith('ses_t41'))) await DB.del('performance', pf.key);
        for (const h of S.ojHomeworks.filter(x=>x.classNo==='410')) await DB.del('ojHomeworks', h.id);
        for (const r of S.ojRanks.filter(x=>x.classNo==='410')) await DB.del('ojRanks', r.key);
        await DB.del('classes','cls_t41');
      }
      await DB.put('classes', { id:'cls_t41', name:'测试档案班', ojClassNo:'410', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t41a', classId:'cls_t41', name:'学生甲', gender:'男', phone:'13800138001', ojAccount:'wc410a', status:'在读', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t41b', classId:'cls_t41', name:'学生乙', gender:'女', phone:'13800138002', ojAccount:'wc410b', status:'在读', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t41c', classId:'cls_t41', name:'无账号生', status:'在读', createdAt:Date.now() });
      await DB.put('ojHomeworks', { id:'4101', hwId:'4101', classNo:'410', name:'11.01 作业', startTime:'2026-11-01 10:00:00', endTime:'2026-11-08 10:00:00', desc:'', problems:[{index:'1',label:'A',short:'A',title:'加法',probId:'1'},{index:'2',label:'B',short:'B',title:'减法',probId:'2'}], problemsFetchedAt:1800000000000, ranksSyncedAt:1800000000000, ranksCheckedAt:1800000000000, ranksSig:'t41a' });
      await DB.put('ojHomeworks', { id:'4102', hwId:'4102', classNo:'410', name:'11.08 作业', startTime:'2026-11-08 10:00:00', endTime:'2026-11-15 10:00:00', desc:'', problems:[{index:'1',label:'A',short:'A',title:'乘法',probId:'3'}], problemsFetchedAt:1800000000000, ranksSyncedAt:1800000000000, ranksCheckedAt:1800000000000, ranksSig:'t41b' });
      await DB.put('ojRanks', { key:'4101:wc410a', hwId:'4101', classNo:'410', rank:'1', name:'学生甲', account:'wc410a', score:100, solved:2, problems:{'1':'100','2':'100'}, columns:[{key:'1',label:'A.加法'},{key:'2',label:'B.减法'}], capturedAt:1800000000000, complete:true });
      await DB.put('ojRanks', { key:'4101:wc410b', hwId:'4101', classNo:'410', rank:'2', name:'学生乙', account:'wc410b', score:0, solved:0, problems:{'1':'','2':''}, columns:[{key:'1',label:'A.加法'},{key:'2',label:'B.减法'}], capturedAt:1800000000000, complete:true });
      await DB.put('ojRanks', { key:'4102:wc410a', hwId:'4102', classNo:'410', rank:'2', name:'学生甲', account:'wc410a', score:0, solved:0, problems:{'1':''}, columns:[{key:'1',label:'A.乘法'}], capturedAt:1800000000000, complete:true });
      await DB.put('ojRanks', { key:'4102:wc410b', hwId:'4102', classNo:'410', rank:'1', name:'学生乙', account:'wc410b', score:100, solved:1, problems:{'1':'100'}, columns:[{key:'1',label:'A.乘法'}], capturedAt:1800000000000, complete:true });
      await DB.put('ojUserStats', { key:'wc410a', account:'wc410a', userId:'', passed:123, passedAt:1800000000000, fetchedAt:1800000000000, source:'roster', ver:2, ok:true });
      await DB.put('ojUserStats', { key:'wc410b', account:'wc410b', userId:'', passed:45, passedAt:1800000000000, fetchedAt:1800000000000, source:'roster', ver:2, ok:true });
      await DB.put('sessions', { id:'ses_t41', classId:'cls_t41', date:'2026-11-01', course:'测试课', startTime:'09:00', status:'finished', finishedAt:Date.now(), rosterSnapshot:['stu_t41a','stu_t41b','stu_t41c'], createdAt:Date.now() });
      await DB.put('attendance', { key:'ses_t41:stu_t41a', sessionId:'ses_t41', studentId:'stu_t41a', status:'present', markType:'normal', markedAt:Date.now() });
      await DB.put('attendance', { key:'ses_t41:stu_t41c', sessionId:'ses_t41', studentId:'stu_t41c', status:'leave', leaveType:'事假', leaveReason:'家中有事', markedAt:Date.now() });
      await DB.put('performance', { key:'ses_t41:stu_t41a', sessionId:'ses_t41', studentId:'stu_t41a', tags:['积极发言'], score:'96', comment:'很棒', updatedAt:Date.now() });
      S.ui.activeClassId='cls_t41'; S.ui.ojClassNo='410'; await DB.saveUi();
      window.__userStatFetches=0;
      const br=window.__YS.OJ.bridge();
      if (br && br.fetch) { const old=br.fetch.bind(br); window.__t41Br=br; window.__t41OldFetch=old; br.fetch=async o=>{ if (o && o.mode==='user_profile') { window.__userStatFetches++; return {ok:false, reason:'测试不应联网'}; } return old(o); }; }
      window.__YS.V.tab='stats'; window.__YS.V.statsTab='detail'; window.__YS.V.sub=null; window.__YS.V.landscape=false; window.__YS.V.hwSel=''; window.__YS.V.detailCompact=false;
      try { localStorage.setItem('signin_detail_compact','0'); } catch(_) {}
      window.__YS.render();
      return true;
    })()`);
    await sleep(220);
    const d41a = await ev(`const t=document.querySelector('.detail-table'); const th=t.querySelector('thead th'); const btn=th.querySelector('.dt-head-btn'); const nameCol=t.querySelector('tbody td.mx-name'); const meta=t.querySelector('.dt-meta'); const cs=getComputedStyle(meta); return {cls:t.className, txt:th.textContent.trim(), btn:!!btn, act:btn&&btn.dataset.act, metaDisp:cs.display, metaTxt:meta.textContent.replace(/\\s+/g,' ').trim(), colW:Math.round(nameCol.getBoundingClientRect().width), hw:!!t.querySelector('.dt-hw'), rows:t.querySelectorAll('tbody tr').length};`);
    assert(d41a.cls === 'matrix-table detail-table' && d41a.txt === '学生' && d41a.btn && d41a.act === 'detail-meta-toggle' && d41a.metaDisp !== 'none' && d41a.metaTxt.includes('作业 1/2') && d41a.metaTxt.includes('题 2/3') && d41a.hw && d41a.rows === 3,
      '做题详情表头「学生」为可点击按钮，默认姓名下显示作业/题汇总 ' + JSON.stringify(d41a));
    await ev(`document.querySelector('.detail-table .dt-head-btn').click(); return true;`);
    await sleep(160);
    const d41b = await ev(`const t=document.querySelector('.detail-table'); const th=t.querySelector('thead th'); const nameCol=t.querySelector('tbody td.mx-name'); const meta=t.querySelector('.dt-meta'); const cs=getComputedStyle(meta); return {compact:t.classList.contains('compact'), txt:th.textContent.trim(), pressed:t.querySelector('.dt-head-btn').getAttribute('aria-pressed'), metaDisp:cs.display, metaTxt:meta.textContent.replace(/\\s+/g,' ').trim(), colW:Math.round(nameCol.getBoundingClientRect().width), nameW:Math.round(t.querySelector('.dt-name').getBoundingClientRect().width), ls:localStorage.getItem('signin_detail_compact'), v:window.__YS.V.detailCompact, cells:t.querySelectorAll('.mx-cell').length};`);
    assert(d41b.compact && d41b.pressed === 'true' && d41b.metaDisp === 'none' && d41b.ls === '1' && d41b.v === true && d41b.cells === 6 && d41b.txt === '学生',
      '点表头「学生」切换：姓名下作业/题汇总隐藏，紧凑状态持久化，矩阵格子仍在 ' + JSON.stringify(d41b));
    assert(d41b.colW < d41a.colW && d41b.nameW < d41a.colW, '紧凑模式学生列明显变窄（' + d41a.colW + 'px → ' + d41b.colW + 'px）');
    if (process.env.SHOT) { await ev(`document.querySelector('.detail-table').scrollIntoView({block:'center'}); return true;`); await sleep(120); await takeShot('detail-compact'); }
    await ev(`document.querySelector('.detail-table .dt-head-btn').click(); return true;`);
    await sleep(160);
    const d41c = await ev(`const t=document.querySelector('.detail-table'); const meta=t.querySelector('.dt-meta'); return {compact:t.classList.contains('compact'), metaDisp:getComputedStyle(meta).display, metaTxt:meta.textContent.replace(/\\s+/g,' ').trim(), ls:localStorage.getItem('signin_detail_compact'), colW:Math.round(t.querySelector('tbody td.mx-name').getBoundingClientRect().width)};`);
    assert(!d41c.compact && d41c.metaDisp !== 'none' && d41c.metaTxt.includes('作业 1/2') && d41c.ls === '0' && d41c.colW === d41a.colW,
      '再点表头恢复显示姓名下的作业/题汇总，列宽还原 ' + JSON.stringify(d41c));

    await ev(`document.querySelector('.detail-table .dt-stu[data-id="stu_t41a"]').click(); return true;`);
    await wait(`document.querySelector('.modal .shw-list .shw-row')`, '打开学生各次作业明细弹窗', 30);
    const m41 = await ev(`const m=document.querySelector('.modal'); const hd=m.querySelector('.shw-hd'); const sb=m.querySelector('[data-shot-stu-hw]'); const h3=m.querySelector('h3'); const hr=hd?hd.getBoundingClientRect():null, br=sb?sb.getBoundingClientRect():null; return {title:h3&&h3.textContent, sub:hd&&hd.querySelector('.modal-sub').textContent, rows:m.querySelectorAll('.shw-row').length, btn:!!sb, btnTxt:sb&&sb.textContent.trim(), topRight: !!(hr&&br) && br.right >= hr.right-2 && br.right <= hr.right+1 && br.top >= hr.top-1 && Math.abs((br.top+br.bottom)/2-(hr.top+hr.bottom)/2)<=3, firstHd: !!hd && hd === m.firstElementChild, inHd: !!(sb&&sb.closest('.shw-hd')), text:m.textContent.replace(/\\s+/g,' ').trim()};`);
    assert(m41.title.includes('学生甲') && m41.sub.includes('OJ 账号 wc410a') && m41.rows === 2 && m41.btn && m41.btnTxt === '截图' && m41.inHd && m41.firstHd && m41.topRight && m41.text.includes('未通过：A 乘法'),
      '学生各次作业完成情况弹窗右上角有「截图」按钮，明细内容保持不变 ' + JSON.stringify({title:m41.title, sub:m41.sub, rows:m41.rows, topRight:m41.topRight}));
    await ev(`window.__dl=[]; document.querySelector('.modal [data-shot-stu-hw]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('作业完成情况'))`, '学生作业明细截图下载', 60);
    const hwShot41 = await ev(`return (async()=>{ const r=await window.__YS.EX.studentHwShot('cls_t41','stu_t41a'); return {w:r.width,h:r.height,n:r.hwCount,fn:r.filename,prefix:r.dataUrl.slice(0,22),ft:window.__dl[window.__dl.length-1]}; })()`);
    assert(hwShot41.prefix === 'data:image/png;base64,' && hwShot41.w === 750 && hwShot41.h > 400 && hwShot41.n === 2 && hwShot41.fn.includes('学生甲') && hwShot41.fn.endsWith('作业完成情况.png') && hwShot41.ft === hwShot41.fn,
      '学生作业明细截图为 Canvas PNG（含 2 次作业），文件名含学生姓名并触发下载 ' + JSON.stringify(hwShot41));
    if (process.env.SHOT) {
      fs.mkdirSync(path.join(ROOT, '.shots'), { recursive: true });
      const d2 = await ev(`return window.__YS.EX.studentHwShot('cls_t41','stu_t41a').then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'student-hw-shot.png'), Buffer.from(d2.split(',')[1], 'base64'));
      await takeShot('detail-student-modal');
    }
    await ev(`window.__hwSaved=null; window.__hwShared=null; window.__dl=[]; window.Capacitor.Plugins=window.Capacitor.Plugins||{}; window.Capacitor.Plugins.SigninNative={ saveImage: async(o)=>{ window.__hwSaved=o; return {location:'相册'}; }, shareImage: async(o)=>{ window.__hwShared=o; return {ok:true, app:'wechat'}; } }; return true;`);
    await ev(`document.querySelector('.modal [data-shot-stu-hw]').click(); return true;`);
    await wait(`!!window.__hwShared`, '学生作业明细截图保存并唤起微信', 60);
    const hwWx = await ev(`return {save:window.__hwSaved&&window.__hwSaved.name, target:window.__hwShared&&window.__hwShared.target, dl:window.__dl.length, toast:document.querySelector('#toast-root').textContent};`);
    assert(hwWx.save && hwWx.save.endsWith('学生甲_作业完成情况.png') && hwWx.target === 'wechat' && hwWx.dl === 0 && hwWx.toast.includes('截图已保存到相册'),
      'APK 内点学生明细截图先保存相册再以 target=wechat 唤起微信分享 ' + JSON.stringify(hwWx));
    await ev(`delete window.Capacitor.Plugins.SigninNative; window.__YS.U.closeModal(); return true;`);
    await sleep(120);

    await ev(`document.querySelector('[data-act="stats-tab"][data-key="attendance"]').click(); return true;`);
    await sleep(200);
    const att41 = await ev(`const head=document.querySelector('.stats-sec-head'); const h3=head&&head.querySelector('.att-mx-title'); const sum=head&&head.querySelector('[data-act="att-profiles"]'); const tbl=document.querySelector('.att-matrix'); const nameBtn=tbl&&tbl.querySelector('.att-mx-name.att-mx-btn'); const hr=h3?h3.getBoundingClientRect():null, sr=sum?sum.getBoundingClientRect():null, hr2=head?head.getBoundingClientRect():null; return {sum:sum&&sum.textContent.trim(), inHead:!!sum, sameRow: !!(hr&&sr) && Math.abs((hr.top+hr.bottom)/2-(sr.top+sr.bottom)/2)<=4 && sr.left >= hr.right, rightAligned: !!(sr&&hr2) && sr.right >= hr2.right-2, names:tbl?tbl.querySelectorAll('.att-mx-name.att-mx-btn').length:0, firstAct:nameBtn&&nameBtn.dataset.act, firstTag:nameBtn&&nameBtn.tagName, tableRows:tbl?tbl.querySelectorAll('tbody tr').length:0, sumTxt: tbl&&tbl.querySelector('.att-mx-sum').textContent.trim(), titleInHead: !!h3 && h3.textContent.includes('出勤统计')};`);
    assert(att41.sum === '汇总' && att41.inHead && att41.sameRow && att41.rightAligned && att41.tableRows === 3 && att41.titleInHead,
      '「出勤统计」标题行右侧有「汇总」按钮（与标题同一行靠右） ' + JSON.stringify(att41));
    assert(att41.names === 3 && att41.firstAct === 'att-stu-profile' && att41.firstTag === 'BUTTON' && att41.sumTxt === '1/1',
      '出勤统计表每个学生姓名都是独立可点击按钮（姓名后到课次数保持不变） ' + JSON.stringify({names:att41.names, tag:att41.firstTag, sum:att41.sumTxt}));
    if (process.env.SHOT) { await ev(`document.querySelector('.att-matrix').scrollIntoView({block:'center'}); return true;`); await sleep(120); await takeShot('attendance-table-names'); }

    await ev(`document.querySelector('.att-matrix .att-mx-btn[data-id="stu_t41a"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-info')`, '点出勤表姓名打开档案弹窗', 30);
    await sleep(130);
    const p41 = await ev(`const m=document.querySelector('.modal'); const pi=m.querySelector('.perf-info'); const ed=m.querySelector('[data-prof-edit]'); const hd=m.querySelector('.perf-head'); const er=ed?ed.getBoundingClientRect():null, hr=hd?hd.getBoundingClientRect():null; const cell=pi.querySelector('[data-pa-cell]'); return {title:m.querySelector('h3').textContent, meta:m.querySelector('.perf-meta').textContent, txt:pi.textContent.replace(/\\s+/g,' '), stats:[...pi.querySelectorAll('.pi-stat')].map(x=>({v:x.querySelector('b').textContent,l:x.querySelector('span').textContent})), noteRow:!!pi.querySelector('.perf-info-note')||!!pi.querySelector('[data-pa-note]'), paTitle:cell?cell.title:'', paSrc:cell?cell.dataset.paSrc:'', perfCard:!!m.querySelector('.perf-card'), hasPerf:/上课表现|保存表现|表现分|评语/.test(m.textContent), fetch:window.__userStatFetches, edit:!!ed, editTxt:ed?ed.textContent.trim():'', editInHead:!!(ed&&ed.closest('.perf-head')), editRight:!!(er&&hr) ? er.right >= hr.right-1 && Math.abs((er.top+er.bottom)/2-(hr.top+hr.bottom)/2)<=4 : false, oldLink:!!m.querySelector('.perf-profile-link')};`);
    assert(p41.title === '学生甲' && p41.meta.includes('测试档案班') && p41.meta.includes('OJ:wc410a') && p41.txt.includes('男') && p41.txt.includes('13800138001'),
      '点出勤表姓名显示该生档案（姓名 / 班级 / OJ 账号 / 性别 / 电话与签到页同值） ' + JSON.stringify({title:p41.title, meta:p41.meta}));
    assert(p41.stats.map(x=>x.l).join(',') === '完成作业,完成题目,全站通过题数' && p41.stats[0].v === '1/2' && p41.stats[1].v === '2/3' && p41.stats[2].v === '123' && !p41.noteRow && p41.paTitle.includes('全站通过题数来自班级名单（全站 AC 列）') && p41.paTitle.includes('点击从 OJ 个人主页刷新'),
      '档案统计值与签到页一致（完成作业 1/2、完成题目 2/3、全站通过 123，来自班级名单），不再显示单独的来源/刷新说明行 ' + JSON.stringify({stats:p41.stats, noteRow:p41.noteRow, paTitle:p41.paTitle}));
    assert(!p41.perfCard && !p41.hasPerf && p41.edit && p41.fetch === 0, '档案弹窗不显示上课表现/标签/分数/评语/保存表现，也不额外联网');
    assert(p41.editTxt === '编辑' && p41.editInHead && p41.editRight && !p41.oldLink,
      '档案弹窗「编辑」按钮位于学生姓名行右侧（不再有底部的编辑学生档案链接） ' + JSON.stringify({t:p41.editTxt, inHead:p41.editInHead, right:p41.editRight, oldLink:p41.oldLink}));
    if (process.env.SHOT) await takeShot('attendance-student-profile');
    await ev(`window.__YS.U.closeModal(); return true;`);
    await sleep(110);
    await ev(`document.querySelector('.att-matrix .att-mx-btn[data-id="stu_t41c"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-info')`, '无 OJ 账号学生档案弹窗', 30);
    const p41c = await ev(`const pi=document.querySelector('.modal .perf-info'); return {txt:pi.textContent.replace(/\\s+/g,' '), stat:!!pi.querySelector('.pi-stat'), empty:!!pi.querySelector('.pi-empty')};`);
    assert(p41c.empty && !p41c.stat && p41c.txt.includes('未关联 OJ 账号，暂无作业统计'), '无 OJ 账号学生只显示提示，不显示三项统计');
    await ev(`window.__YS.U.closeModal(); return true;`);
    await sleep(110);

    await ev(`document.querySelector('[data-act="att-profiles"]').click(); return true;`);
    await wait(`document.querySelectorAll('.modal .pf-card').length === 3`, '汇总弹窗显示全部学生档案', 30);
    const sum41 = await ev(`const m=document.querySelector('.modal'); const hd=m.querySelector('.shw-hd'); const sb=m.querySelector('[data-shot-profiles]'); const hr=hd?hd.getBoundingClientRect():null, br=sb?sb.getBoundingClientRect():null; const cards=[...m.querySelectorAll('.pf-card')]; return {cards:cards.length, names:cards.map(c=>c.querySelector('.pf-name').textContent), genders:cards.map(c=>c.querySelector('.pf-gender')?c.querySelector('.pf-gender').textContent:''), hasAcc:cards.some(c=>!!c.querySelector('.pf-acc')), bases:cards.map(c=>c.querySelector('.pf-card-base').textContent.replace(/\\s+/g,'')), stats:cards.map(c=>[...c.querySelectorAll('.pf-stat')].map(x=>x.querySelector('b').textContent+'|'+x.querySelector('span').textContent)), paLinks:cards.map(c=>!!c.querySelector('.pf-stat-link[data-pa-cell]')), paCells:cards.map(c=>c.querySelector('[data-pa-cell]')?c.querySelector('[data-pa-cell]').textContent.replace(/\\s+/g,'|'):''), btn:!!sb, btnTxt:sb&&sb.textContent.trim(), topRight: !!(hr&&br) && br.right >= hr.right-2 && br.right <= hr.right+1 && br.top >= hr.top-1 && Math.abs((br.top+br.bottom)/2-(hr.top+hr.bottom)/2)<=3, firstHd: !!hd && hd === m.firstElementChild, title:m.querySelector('h3').textContent, fetch:window.__userStatFetches, phoneFull: (()=>{const b=cards[0].querySelector('.pf-card-base b'); return b ? b.scrollWidth <= b.clientWidth + 1 : false;})()};`);
    assert(sum41.title === '学生档案汇总' && sum41.btn && sum41.btnTxt === '截图' && sum41.firstHd && sum41.topRight && sum41.fetch === 0,
      '「汇总」弹窗右上角有「截图」按钮，打开不额外联网 ' + JSON.stringify({title:sum41.title, btn:sum41.btnTxt, topRight:sum41.topRight}));
    assert(sum41.names.join(',') === '学生甲,学生乙,无账号生' && !sum41.hasAcc && sum41.genders[0] === '男' && sum41.genders[1] === '女' && sum41.genders[2] === '未填' && sum41.bases[0].includes('电话13800138001') && !sum41.bases[0].includes('性别') && sum41.phoneFull,
      '汇总卡片姓名行右侧显示性别（不再显示 OJ 账号），电话单独一行完整显示 ' + JSON.stringify({names:sum41.names, genders:sum41.genders, base0:sum41.bases[0], hasAcc:sum41.hasAcc, phoneFull:sum41.phoneFull}));
    assert(sum41.paLinks.join(',') === 'true,true,false' && sum41.paCells.join(',') === '123全站通过题数,45全站通过题数,', '有 OJ 账号的学生全站通过题数格可点击手动更新，无账号学生不可点 ' + JSON.stringify({links:sum41.paLinks, cells:sum41.paCells}));
    assert(sum41.stats[0].join(',') === '1/2|完成作业,2/3|完成题目,123|全站通过题数' && sum41.stats[1].join(',') === '1/2|完成作业,1/3|完成题目,45|全站通过题数' && sum41.stats[2].join(',') === '—|完成作业,—|完成题目,—|全站通过题数',
      '汇总卡片统计项与单人档案一致（学生甲 1/2 · 2/3 · 123；学生乙 1/2 · 1/3 · 45；无账号生为 —） ' + JSON.stringify({a:sum41.stats[0], b:sum41.stats[1], c:sum41.stats[2]}));
    const cmp41 = await ev(`const m=document.querySelector('.modal'); const cards=[...m.querySelectorAll('.pf-card')]; const c0=cards[0]; const hd=c0.querySelector('.pf-card-hd').getBoundingClientRect(), st=c0.querySelector('.pf-card-stats').getBoundingClientRect(), r=c0.getBoundingClientRect(); const list=m.querySelector('.pf-sum-list'); return {h:Math.round(r.height), sideBySide: st.left >= hd.right - 1 && Math.abs((st.top+st.bottom)/2-(hd.top+hd.bottom)/2)<=3, total:Math.round(list.getBoundingClientRect().height), cards:cards.length};`);
    assert(cmp41.h <= 62 && cmp41.sideBySide && cmp41.total <= 200, '汇总弹窗改为紧凑清单布局：每生单行（头像 / 姓名 / 电话在左，三格统计在右），3 人总高约 150px ' + JSON.stringify(cmp41));
    if (process.env.SHOT) await takeShot('attendance-profiles-summary');
    await ev(`window.__dl=[]; document.querySelector('.modal [data-shot-profiles]').click(); return true;`);
    await wait(`window.__dl.some(n=>n.includes('学生档案汇总'))`, '档案汇总截图下载', 60);
    const profShot = await ev(`return (async()=>{ const r=await window.__YS.EX.profilesShot('cls_t41'); return {w:r.width,h:r.height,n:r.studentCount,fn:r.filename,prefix:r.dataUrl.slice(0,22),ft:window.__dl[window.__dl.length-1]}; })()`);
    assert(profShot.prefix === 'data:image/png;base64,' && profShot.w === 750 && profShot.h > 400 && profShot.n === 3 && profShot.fn.includes('学生档案汇总') && profShot.fn.endsWith('学生档案汇总.png') && profShot.ft === profShot.fn,
      '汇总截图生成全部学生档案 PNG（含 3 人），文件名含老师署名并触发下载 ' + JSON.stringify(profShot));
    if (process.env.SHOT) {
      const d1 = await ev(`return window.__YS.EX.profilesShot('cls_t41').then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'profiles-shot.png'), Buffer.from(d1.split(',')[1], 'base64'));
    }
    await ev(`window.__pfSaved=null; window.__pfShared=null; window.__dl=[]; window.Capacitor.Plugins=window.Capacitor.Plugins||{}; window.Capacitor.Plugins.SigninNative={ saveImage: async(o)=>{ window.__pfSaved=o; return {location:'相册'}; }, shareImage: async(o)=>{ window.__pfShared=o; return {ok:true, app:'wechat'}; } }; return true;`);
    await ev(`document.querySelector('.modal [data-shot-profiles]').click(); return true;`);
    await wait(`!!window.__pfShared`, '档案汇总截图保存并唤起微信', 60);
    const pfWx = await ev(`return {save:window.__pfSaved&&window.__pfSaved.name, target:window.__pfShared&&window.__pfShared.target, dl:window.__dl.length, toast:document.querySelector('#toast-root').textContent};`);
    assert(pfWx.save && pfWx.save.endsWith('学生档案汇总.png') && pfWx.target === 'wechat' && pfWx.dl === 0 && pfWx.toast.includes('截图已保存到相册'),
      'APK 内汇总截图先保存相册再以 target=wechat 唤起微信分享 ' + JSON.stringify(pfWx));
    await ev(`delete window.Capacitor.Plugins.SigninNative; window.__YS.U.closeModal(); return true;`);
    await sleep(120);
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      if (window.__t41Br && window.__t41OldFetch) window.__t41Br.fetch=window.__t41OldFetch;
      for (const st of S.students.filter(x=>x.classId==='cls_t41')) await DB.del('students', st.id);
      for (const se of S.sessions.filter(x=>x.classId==='cls_t41')) await DB.del('sessions', se.id);
      for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t41'))) await DB.del('attendance', a.key);
      for (const pf of S.performance.filter(x=>String(x.sessionId).startsWith('ses_t41'))) await DB.del('performance', pf.key);
      for (const h of S.ojHomeworks.filter(x=>x.classNo==='410')) await DB.del('ojHomeworks', h.id);
      for (const r of S.ojRanks.filter(x=>x.classNo==='410')) await DB.del('ojRanks', r.key);
      for (const k of ['wc410a','wc410b']) if (S.ojUserStats.some(x=>x.key===k)) await DB.del('ojUserStats', k);
      await DB.del('classes','cls_t41');
      S.ui.activeClassId = (window.__prevActive41 && S.classes.some(c=>c.id===window.__prevActive41)) ? window.__prevActive41 : (S.classes[0]?S.classes[0].id:'');
      const ac = S.classes.find(c=>c.id===S.ui.activeClassId);
      S.ui.ojClassNo = ac ? String(ac.ojClassNo||'') : '';
      await DB.saveUi();
      try { localStorage.removeItem('signin_detail_compact'); } catch(_) {}
      window.__YS.V.detailCompact=false; window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.statsTab='attendance';
      window.__YS.render();
      return true;
    })()`);
    await sleep(160);

    console.log('42. 学生档案汇总「更新」按钮：一次联网刷新全班汇总信息');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      window.__prevActive42 = S.ui.activeClassId;
      const old42c = S.classes.find(x=>x.id==='cls_t42');
      if (old42c) {
        for (const st of S.students.filter(x=>x.classId==='cls_t42')) await DB.del('students', st.id);
        for (const se of S.sessions.filter(x=>x.classId==='cls_t42')) await DB.del('sessions', se.id);
        for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t42'))) await DB.del('attendance', a.key);
        for (const h of S.ojHomeworks.filter(x=>x.classNo==='420')) await DB.del('ojHomeworks', h.id);
        for (const r of S.ojRanks.filter(x=>x.classNo==='420')) await DB.del('ojRanks', r.key);
        for (const mb of S.ojMembers.filter(x=>x.classNo==='420')) await DB.del('ojMembers', mb.key);
        if (S.ojClasses.some(x=>x.id==='420')) await DB.del('ojClasses','420');
        await DB.del('classes','cls_t42');
      }
      for (const k of ['wc420a','wc420b','wc420c']) if (S.ojUserStats.some(x=>x.key===k)) await DB.del('ojUserStats', k);
      await DB.put('classes', { id:'cls_t42', name:'测试更新班', ojClassNo:'420', createdAt:Date.now() });
      await DB.put('ojClasses', { id:'420', alias:'测试更新班', className:'测试更新班', localClassId:'cls_t42', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t42a', classId:'cls_t42', name:'学生丙', gender:'男', phone:'13800138011', ojAccount:'wc420a', ojUserId:'4201', status:'在读', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t42b', classId:'cls_t42', name:'学生丁', gender:'女', phone:'13800138012', ojAccount:'wc420b', ojUserId:'4202', status:'在读', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t42c', classId:'cls_t42', name:'无账号生', status:'在读', createdAt:Date.now() });
      await DB.put('ojMembers', { key:'420:wc420a', classNo:'420', memberKey:'420:wc420a', ojUsername:'wc420a', userId:'4201', name:'学生丙', ac:'111', syncedAt:1800000000000 });
      await DB.put('ojMembers', { key:'420:wc420b', classNo:'420', memberKey:'420:wc420b', ojUsername:'wc420b', userId:'4202', name:'学生丁', ac:'22', syncedAt:1800000000000 });
      await DB.put('ojHomeworks', { id:'4201', hwId:'4201', classNo:'420', name:'11.20 测试作业', startTime:'2026-11-20 10:00:00', endTime:'2026-11-27 10:00:00', desc:'', problems:[{index:'1',label:'A',short:'A',title:'更新测试题',probId:'1'}], problemsFetchedAt:1800000000000, ranksSyncedAt:1800000000000, ranksCheckedAt:1800000000000, ranksSig:'t42a' });
      await DB.put('ojRanks', { key:'4201:wc420a', hwId:'4201', classNo:'420', rank:'1', name:'学生丙', account:'wc420a', score:100, solved:1, problems:{'1':'100'}, columns:[{key:'1',label:'A.更新测试题'}], capturedAt:1800000000000, complete:true });
      await DB.put('ojRanks', { key:'4201:wc420b', hwId:'4201', classNo:'420', rank:'2', name:'学生丁', account:'wc420b', score:0, solved:0, problems:{'1':''}, columns:[{key:'1',label:'A.更新测试题'}], capturedAt:1800000000000, complete:true });
      await DB.put('ojUserStats', { key:'wc420a', account:'wc420a', userId:'4201', passed:111, passedAt:1800000000000, fetchedAt:1800000000000, source:'roster', ver:2, ok:true });
      await DB.put('ojUserStats', { key:'wc420b', account:'wc420b', userId:'4202', passed:22, passedAt:1800000000000, fetchedAt:1800000000000, source:'roster', ver:2, ok:true });
      await DB.put('sessions', { id:'ses_t42', classId:'cls_t42', date:'2026-11-20', course:'更新测试课', startTime:'09:00', status:'finished', finishedAt:Date.now(), rosterSnapshot:['stu_t42a','stu_t42b','stu_t42c'], createdAt:Date.now() });
      await DB.put('attendance', { key:'ses_t42:stu_t42a', sessionId:'ses_t42', studentId:'stu_t42a', status:'present', markType:'normal', markedAt:Date.now() });
      S.ui.activeClassId='cls_t42'; S.ui.ojClassNo='420'; await DB.saveUi();
      window.__clsFetches42=[]; window.__userStatFetches=0; window.__statUrls42=[]; window.__profResp42=null;
      window.__classResp42=[{name:'学生丙',ojUsername:'wc420a',userId:'4201',ac:'200'},{name:'学生丁',ojUsername:'wc420b',userId:'4202',ac:'66'},{name:'新同学',ojUsername:'wc420c',userId:'4203',ac:'5'}];
      const br=window.__YS.OJ.bridge();
      window.__t42Br=br; window.__t42OldFetch=br.fetch.bind(br);
      br.fetch=async o=>{
        if (o && o.mode==='class') { window.__clsFetches42.push({url:o.url, mode:o.mode}); if (window.__classResp42==='fail') return {ok:false, reason:'模拟读取班级名单失败'}; return {ok:true, mode:'class', className:'测试更新班', classNo:'420', students: window.__classResp42.map(x=>Object.assign({},x))}; }
        if (o && o.mode==='user_profile') { window.__userStatFetches++; window.__statUrls42.push(o.url); if (window.__profResp42) return Object.assign({}, window.__profResp42); return {ok:false, reason:'测试不应联网'}; }
        return window.__t42OldFetch(o);
      };
      window.__YS.V.tab='stats'; window.__YS.V.statsTab='attendance'; window.__YS.V.sub=null; window.__YS.V.landscape=false;
      window.__YS.render();
      return true;
    })()`);
    await sleep(220);
    await ev(`document.querySelector('[data-act="att-profiles"]').click(); return true;`);
    await wait(`document.querySelectorAll('.modal .pf-card').length===3`, '汇总弹窗（更新前）', 30);
    const u42a = await ev(`const m=document.querySelector('.modal'); const hd=m.querySelector('.shw-hd'); const upd=m.querySelector('[data-upd-profiles]'); const shot=m.querySelector('[data-shot-profiles]'); const hr=hd?hd.getBoundingClientRect():null, ur=upd?upd.getBoundingClientRect():null, sr=shot?shot.getBoundingClientRect():null; const cards=[...m.querySelectorAll('.pf-card')]; return {updTxt:upd&&upd.textContent.trim(), shotTxt:shot&&shot.textContent.trim(), inHd: !!(upd&&shot&&upd.closest('.shw-hd')&&shot.closest('.shw-hd')), sameWrap: !!(upd&&shot&&upd.parentElement===shot.parentElement&&upd.parentElement.classList.contains('shw-acts')), sameRow: !!(ur&&sr) && Math.abs((ur.top+ur.bottom)/2-(sr.top+sr.bottom)/2)<=3, updLeftOfShot: !!(ur&&sr) && ur.right<=sr.left+1, shotTopRight: !!(sr&&hr) && sr.right>=hr.right-2 && sr.right<=hr.right+1 && sr.top>=hr.top-1 && Math.abs((sr.top+sr.bottom)/2-(hr.top+hr.bottom)/2)<=3, stats:cards.map(c=>[...c.querySelectorAll('.pf-stat')].map(x=>x.querySelector('b').textContent+'|'+x.querySelector('span').textContent)), fetches:window.__clsFetches42.length};`);
    assert(u42a.updTxt === '更新' && u42a.shotTxt === '截图' && u42a.inHd && u42a.sameWrap && u42a.sameRow && u42a.updLeftOfShot && u42a.shotTopRight,
      '汇总弹窗右上角「截图」旁有「更新」按钮（同一行，更新在截图左侧，截图仍在最右角） ' + JSON.stringify({upd:u42a.updTxt, shot:u42a.shotTxt, sameWrap:u42a.sameWrap, sameRow:u42a.sameRow, updLeftOfShot:u42a.updLeftOfShot, shotTopRight:u42a.shotTopRight}));
    assert(u42a.stats[0].join(',') === '1/1|完成作业,1/1|完成题目,111|全站通过题数' && u42a.stats[1].join(',') === '0/1|完成作业,0/1|完成题目,22|全站通过题数' && u42a.fetches === 0,
      '打开汇总不联网，卡片显示更新前的缓存值（学生丙 111 / 学生丁 22） ' + JSON.stringify({a:u42a.stats[0], b:u42a.stats[1]}));
    if (process.env.SHOT) await takeShot('profiles-summary-update-btn');

    await ev(`document.querySelector('.modal [data-upd-profiles]').click(); return true;`);
    await wait(`document.querySelectorAll('.modal .pf-card').length===4 && document.querySelector('.modal [data-upd-profiles]') && !document.querySelector('.modal [data-upd-profiles]').disabled`, '点「更新」后全班汇总刷新', 60);
    const u42b = await ev(`const m=document.querySelector('.modal'); const cards=[...m.querySelectorAll('.pf-card')]; const btn=m.querySelector('[data-upd-profiles]'); return {cards:cards.length, names:cards.map(c=>c.querySelector('.pf-name').textContent), genders:cards.map(c=>c.querySelector('.pf-gender')?c.querySelector('.pf-gender').textContent:''), hasAcc:cards.some(c=>!!c.querySelector('.pf-acc')), stats:cards.map(c=>[...c.querySelectorAll('.pf-stat')].map(x=>x.querySelector('b').textContent+'|'+x.querySelector('span').textContent)), count:(m.querySelector('[data-prof-count]')||{}).textContent, sub:m.querySelector('.modal-sub').textContent, title:m.querySelector('h3').textContent, btnTxt:btn&&btn.textContent.trim(), btnDisabled:btn&&btn.disabled, toast:document.querySelector('#toast-root').textContent, fetches:window.__clsFetches42.slice(), profileFetches:window.__userStatFetches, statsA:(window.__YS.OJ.userStatsOf('wc420a')||{}).passed, srcA:(window.__YS.OJ.userStatsOf('wc420a')||{}).source, statsB:(window.__YS.OJ.userStatsOf('wc420b')||{}).passed, statsC:(window.__YS.OJ.userStatsOf('wc420c')||{}).passed};`);
    assert(u42b.fetches.length === 1 && u42b.fetches[0].mode === 'class' && u42b.fetches[0].url.includes('420') && u42b.profileFetches === 0,
      '点「更新」只与网站交互一次（1 次班级名单请求，不逐个读学生个人主页） ' + JSON.stringify({fetches:u42b.fetches, profileFetches:u42b.profileFetches}));
    assert(u42b.cards === 4 && u42b.names.join(',') === '学生丙,学生丁,无账号生,新同学' && !u42b.hasAcc && u42b.genders[0] === '男' && u42b.genders[1] === '女' && u42b.genders[3] === '未填' && u42b.count === '4' && u42b.sub.includes('4 人') && u42b.title === '学生档案汇总',
      '更新后汇总弹窗就地重绘：名单新增学生自动进入卡片（姓名行显示性别），人数同步为 4 ' + JSON.stringify({names:u42b.names, genders:u42b.genders, count:u42b.count}));
    assert(u42b.stats[0].join(',') === '1/1|完成作业,1/1|完成题目,200|全站通过题数' && u42b.stats[1].join(',') === '0/1|完成作业,0/1|完成题目,66|全站通过题数' && u42b.stats[2].join(',') === '—|完成作业,—|完成题目,—|全站通过题数' && u42b.stats[3].join(',') === '0/1|完成作业,0/1|完成题目,5|全站通过题数',
      '更新后全站通过题数按班级名单刷新（丙 111→200、丁 22→66、新同学 5），完成作业/题目统计保留 ' + JSON.stringify(u42b.stats));
    assert(u42b.statsA === 200 && u42b.srcA === 'roster' && u42b.statsB === 66 && u42b.statsC === 5,
      '名单「全站 AC」已写入全站通过题数缓存（source=roster） ' + JSON.stringify({a:u42b.statsA, b:u42b.statsB, c:u42b.statsC}));
    assert(u42b.btnTxt === '更新' && u42b.btnDisabled === false && u42b.toast.includes('已更新') && u42b.toast.includes('4 名学生') && u42b.toast.includes('新增 1 人'),
      '更新完成后按钮恢复可点，并提示已更新人数与新增人数 ' + JSON.stringify({btn:u42b.btnTxt, toast:u42b.toast}));
    if (process.env.SHOT) {
      await takeShot('profiles-summary-updated');
      const d3 = await ev(`return window.__YS.EX.profilesShot('cls_t42').then(r=>r.dataUrl)`);
      fs.writeFileSync(path.join(ROOT, '.shots', 'profiles-shot-updated.png'), Buffer.from(d3.split(',')[1], 'base64'));
    }

    await ev(`window.__classResp42='fail'; document.querySelector('.modal [data-upd-profiles]').click(); return true;`);
    await wait(`!document.querySelector('.modal [data-upd-profiles]').disabled && document.querySelector('#toast-root').textContent.includes('更新失败')`, '更新失败提示', 60);
    const u42c = await ev(`const m=document.querySelector('.modal'); const cards=[...m.querySelectorAll('.pf-card')]; const btn=m.querySelector('[data-upd-profiles]'); return {cards:cards.length, aStat:cards[0]?[...cards[0].querySelectorAll('.pf-stat')].map(x=>x.querySelector('b').textContent).join('|'):'', btnTxt:btn.textContent.trim(), btnDisabled:btn.disabled, toast:document.querySelector('#toast-root').textContent, fetches:window.__clsFetches42.length};`);
    assert(u42c.cards === 4 && u42c.aStat === '1/1|1/1|200' && u42c.btnTxt === '更新' && !u42c.btnDisabled && u42c.toast.includes('更新失败：模拟读取班级名单失败') && u42c.fetches === 2,
      '更新失败时给出失败原因、保留原有汇总数据，按钮恢复可点 ' + JSON.stringify({btn:u42c.btnTxt, toast:u42c.toast, aStat:u42c.aStat}));

    await ev(`window.__userStatFetches=0; window.__statUrls42=[]; window.__profResp42={ok:true, mode:'user_profile', username:'wc420a', passed:321, raw:'card:321'}; document.querySelector('.modal .pf-card [data-pa-cell]').click(); return true;`);
    await wait(`window.__userStatFetches===1 && document.querySelector('.modal .pf-card [data-pa-cell] [data-pa]')?.textContent === '321'`, '汇总卡片点全站通过题数格手动更新该生', 60);
    const u42e = await ev(`const m=document.querySelector('.modal'); const cards=[...m.querySelectorAll('.pf-card')]; const c0=cards[0].querySelector('[data-pa-cell]'); return {vals:cards.map(c=>{const s=[...c.querySelectorAll('.pf-stat')]; return s[2]?s[2].querySelector('b').textContent:'';}), src:c0.dataset.paSrc, title:c0.title, busy:c0.dataset.busy||'', fetches:window.__userStatFetches, url:window.__statUrls42[0]||'', rec:window.__YS.OJ.userStatsOf('wc420a'), toast:document.querySelector('#toast-root').textContent, noAccLink:!!cards[2].querySelector('.pf-stat-link')};`);
    assert(u42e.fetches === 1 && /\/user\/4201$/.test(u42e.url) && u42e.vals.join(',') === '321,66,—,5' && u42e.src === 'profile' && u42e.rec.passed === 321 && u42e.rec.source === 'profile' && !u42e.busy && !u42e.noAccLink,
      '汇总卡片全站通过题数格可手动更新单名学生（与档案页一致）：1 次个人主页请求，仅该生卡片更新为 321，其余不变 ' + JSON.stringify(u42e));
    assert(u42e.title.includes('来自 OJ 个人主页') && u42e.toast.includes('全站通过题数：321'),
      '手动更新后该格提示来源为 OJ 个人主页，并 toast 告知更新结果 ' + JSON.stringify({title:u42e.title, toast:u42e.toast}));

    await ev(`window.__YS.U.closeModal(); return true;`);
    await sleep(110);
    await ev(`return (async()=>{
      const DB=window.__YS.DB; const cc=DB.state.classes.find(x=>x.id==='cls_t42'); const keep=cc.ojClassNo; cc.ojClassNo=''; await DB.put('classes', cc);
      window.__YS.render(); return keep;
    })()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="att-profiles"]').click(); return true;`);
    await wait(`document.querySelectorAll('.modal .pf-card').length===4`, '未绑定 OJ 班号时的汇总弹窗', 30);
    const u42d = await ev(`const m=document.querySelector('.modal'); return {upd:!!m.querySelector('[data-upd-profiles]'), shot:!!m.querySelector('[data-shot-profiles]')};`);
    assert(!u42d.upd && u42d.shot, '班级未关联 OJ 班号时不显示「更新」按钮（截图仍可用） ' + JSON.stringify(u42d));
    await ev(`window.__YS.U.closeModal(); return true;`);
    await sleep(100);
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      const cc=S.classes.find(x=>x.id==='cls_t42'); if (cc) { cc.ojClassNo='420'; await DB.put('classes', cc); }
      if (window.__t42Br && window.__t42OldFetch) window.__t42Br.fetch=window.__t42OldFetch;
      for (const st of S.students.filter(x=>x.classId==='cls_t42')) await DB.del('students', st.id);
      for (const se of S.sessions.filter(x=>x.classId==='cls_t42')) await DB.del('sessions', se.id);
      for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t42'))) await DB.del('attendance', a.key);
      for (const h of S.ojHomeworks.filter(x=>x.classNo==='420')) await DB.del('ojHomeworks', h.id);
      for (const r of S.ojRanks.filter(x=>x.classNo==='420')) await DB.del('ojRanks', r.key);
      for (const mb of S.ojMembers.filter(x=>x.classNo==='420')) await DB.del('ojMembers', mb.key);
      for (const lg of S.ojSyncLogs.filter(x=>x.classNo==='420')) await DB.del('ojSyncLogs', lg.id);
      if (S.ojClasses.some(x=>x.id==='420')) await DB.del('ojClasses','420');
      for (const k of ['wc420a','wc420b','wc420c']) if (S.ojUserStats.some(x=>x.key===k)) await DB.del('ojUserStats', k);
      await DB.del('classes','cls_t42');
      S.ui.activeClassId = (window.__prevActive42 && S.classes.some(c=>c.id===window.__prevActive42)) ? window.__prevActive42 : (S.classes[0]?S.classes[0].id:'');
      const ac = S.classes.find(c=>c.id===S.ui.activeClassId);
      S.ui.ojClassNo = ac ? String(ac.ojClassNo||'') : '';
      await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.statsTab='attendance';
      window.__YS.render();
      return true;
    })()`);
    await sleep(160);

    console.log('43. 共享盘数据层：本地加密 / WebDAV 存入改名 / dirty 追踪 / 失败归类 / ETag 只读缓存 / 备份排除');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      window.__prevActive43 = S.ui.activeClassId;
      const old43 = S.classes.find(x=>x.id==='cls_t43');
      if (old43) {
        for (const st of S.students.filter(x=>x.classId==='cls_t43')) await DB.del('students', st.id);
        for (const se of S.sessions.filter(x=>x.classId==='cls_t43')) await DB.del('sessions', se.id);
        for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t43'))) await DB.del('attendance', a.key);
        for (const pf of S.performance.filter(x=>String(x.sessionId).startsWith('ses_t43'))) await DB.del('performance', pf.key);
        if (S.shareState.some(x=>x.classId==='cls_t43')) await DB.del('shareState','cls_t43');
        await DB.del('classes','cls_t43');
      }
      await DB.put('classes', { id:'cls_t43', name:'测试共享班', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t43a', classId:'cls_t43', name:'学生戊', gender:'男', phone:'13800138021', ojAccount:'wc430a', status:'在读', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t43b', classId:'cls_t43', name:'学生己', gender:'女', phone:'13800138022', status:'在读', createdAt:Date.now() });
      await DB.put('students', { id:'stu_t43c', classId:'cls_t43', name:'退学生', gender:'男', phone:'13900139000', status:'退学', createdAt:Date.now() });
      await DB.put('sessions', { id:'ses_t43a', classId:'cls_t43', date:'2026-11-01', course:'共享测试课A', startTime:'09:00', status:'finished', finishedAt:1790000000000, rosterSnapshot:['stu_t43a','stu_t43b'], createdAt:Date.now() });
      await DB.put('sessions', { id:'ses_t43b', classId:'cls_t43', date:'2026-11-03', course:'共享测试课B', startTime:'09:00', status:'finished', finishedAt:1790000100000, rosterSnapshot:['stu_t43a','stu_t43b'], createdAt:Date.now() });
      await DB.put('sessions', { id:'ses_t43c', classId:'cls_t43', date:'2026-11-05', course:'进行中课', startTime:'09:00', status:'in_progress', rosterSnapshot:['stu_t43a','stu_t43b'], createdAt:Date.now() });
      await DB.put('attendance', { key:'ses_t43a:stu_t43a', sessionId:'ses_t43a', studentId:'stu_t43a', status:'present', markType:'normal', markedAt:Date.now() });
      await DB.put('attendance', { key:'ses_t43a:stu_t43b', sessionId:'ses_t43a', studentId:'stu_t43b', status:'late', markType:'late', markedAt:Date.now() });
      await DB.put('attendance', { key:'ses_t43b:stu_t43a', sessionId:'ses_t43b', studentId:'stu_t43a', status:'absent', markType:'normal', markedAt:Date.now() });
      await DB.put('attendance', { key:'ses_t43b:stu_t43b', sessionId:'ses_t43b', studentId:'stu_t43b', status:'present', markType:'normal', markedAt:Date.now() });
      await DB.put('attendance', { key:'ses_t43c:stu_t43a', sessionId:'ses_t43c', studentId:'stu_t43a', status:'present', markType:'normal', markedAt:Date.now() });
      await DB.put('performance', { key:'ses_t43a:stu_t43a', sessionId:'ses_t43a', studentId:'stu_t43a', tags:['积极发言'], score:'95', comment:'秘密评语' });
      S.ui.activeClassId='cls_t43'; await DB.saveUi();
      /* 共享盘配置与内存 WebDAV mock（不访问真实坚果云） */
      window.__shareCfg43 = { dav:'https://dav.jianguoyun.com/dav/yunyu-signin/', user:'tester@example.com', pass:'test-pass-abc' };
      window.SHARE_CONFIG = Object.assign({}, window.__shareCfg43);
      window.__origShareHttp = window.SHARE.http;
      window.__dav = { dir:false, files:{}, calls:[], fail:null, seq:0 };
      const enc43 = new TextEncoder();
      const b64b = bytes => { let s=''; for (let i=0;i<bytes.length;i++) s+=String.fromCharCode(bytes[i]); return btoa(s); };
      const unb64 = b64 => { const s=atob(b64||''); const u=new Uint8Array(s.length); for (let i=0;i<s.length;i++) u[i]=s.charCodeAt(i); return u; };
      const hrefFor = f => '/dav/yunyu-signin/' + encodeURIComponent(f);
      window.__davB64 = b64b; window.__davUnb64 = unb64;
      window.SHARE.http = async o => {
        window.__dav.calls.push({ method:o.method, url:o.url, headers:Object.assign({},o.headers), bodyLen:o.bodyB64?o.bodyB64.length:0 });
        const f = window.__dav.fail;
        if (f && f.method === o.method) { if (f.status === 0) throw new Error('timeout'); return { status:f.status, headers:{}, bodyB64:'' }; }
        const m = o.method;
        if (m === 'MKCOL') { const ex = window.__dav.dir; window.__dav.dir = true; return { status: ex?405:201, headers:{}, bodyB64:'' }; }
        if (m === 'PROPFIND') {
          if (!window.__dav.dir) return { status:404, headers:{}, bodyB64:'' };
          const rows = Object.keys(window.__dav.files).map(name => { const r = window.__dav.files[name]; return '<d:response><d:href>'+hrefFor(name)+'</d:href><d:propstat><d:prop><d:getcontentlength>'+r.bytes.length+'</d:getcontentlength><d:getetag>'+r.etag+'</d:getetag><d:getlastmodified>'+r.lastModified+'</d:getlastmodified><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'; }).join('');
          const body = '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/yunyu-signin/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'+rows+'</d:multistatus>';
          return { status:207, headers:{}, bodyB64: b64b(enc43.encode(body)) };
        }
        const file = decodeURIComponent(o.url.split('/').pop());
        if (m === 'PUT') { const bytes = unb64(o.bodyB64); const ver = ++window.__dav.seq; window.__dav.files[file] = { bytes, etag:'etag_'+ver, lastModified:new Date(window.__dav.now || Date.now()).toUTCString() }; return { status:201, headers:{ etag:'etag_'+ver }, bodyB64:'' }; }
        if (m === 'GET') { const rec = window.__dav.files[file]; if (!rec) return { status:404, headers:{}, bodyB64:'' }; return { status:200, headers:{ etag:rec.etag }, bodyB64: b64b(rec.bytes) }; }
        if (m === 'DELETE') { if (!window.__dav.files[file]) return { status:404, headers:{}, bodyB64:'' }; delete window.__dav.files[file]; return { status:204, headers:{}, bodyB64:'' }; }
        return { status:500, headers:{}, bodyB64:'' };
      };
      window.__mkShared43 = async (name, snap, ageMs) => {
        const env = await window.SHARE.crypto.encrypt(snap);
        const bytes = new TextEncoder().encode(JSON.stringify(env));
        const ver = ++window.__dav.seq;
        window.__dav.files[name] = { bytes, etag:'etag_'+ver, lastModified:new Date(Date.now()-(ageMs||0)).toUTCString() };
        return ver;
      };
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.render();
      return true;
    })()`);
    await sleep(160);
    const sh43a = await ev(`return (async()=>{
      const SH=window.SHARE, DB=window.__YS.DB;
      const cfgOk = SH.configured();
      const dbInfo = await new Promise(res => { const r = indexedDB.open('yunyu_signin_v1'); r.onsuccess = () => { const db=r.result; const o={ver:db.version, hasShared:db.objectStoreNames.contains('sharedClasses'), hasState:db.objectStoreNames.contains('shareState'), hasTrash:db.objectStoreNames.contains('trash'), hasCourse:db.objectStoreNames.contains('courseCache'), hasCourseAsset:db.objectStoreNames.contains('courseAssetCache'), hasPack:db.objectStoreNames.contains('ojProblemPack')}; db.close(); res(o); }; });
      const env = await SH.crypto.encrypt({ kind:'class', hello:'世界', n:1 });
      const round = await SH.crypto.decrypt(env);
      let tamper='', wrongKey='';
      try { await SH.crypto.decrypt(Object.assign({}, env, { ct: env.ct.slice(0,-4)+'AAAA' })); } catch (e) { tamper = e.code + '|' + e.message; }
      const goodPass = window.SHARE_CONFIG.pass;
      window.SHARE_CONFIG = Object.assign({}, window.SHARE_CONFIG, { pass: 'another-pass' });
      try { await SH.crypto.decrypt(env); } catch (e) { wrongKey = e.code; }
      window.SHARE_CONFIG = Object.assign({}, window.__shareCfg43);
      const snap = SH.buildSnapshot('cls_t43', 1);
      return { cfgOk, dbInfo, envKeys:Object.keys(env).sort().join(','), envV:env.v, envAlg:env.alg, ivLen:atob(env.iv).length, ctLen:atob(env.ct).length, round, tamper, wrongKey,
        snapKind:snap.kind, snapStudents:snap.students.map(s=>s.name), snapSessions:snap.sessions.map(s=>s.id), snapAtt:snap.attendance.length,
        snapHasPerf:'performance' in snap, snapTxt:JSON.stringify(snap), fileNow:SH.fileNameFor('cls_t43') }; })()`);
    assert(sh43a.cfgOk && sh43a.dbInfo.ver === 8 && sh43a.dbInfo.hasShared && sh43a.dbInfo.hasState && sh43a.dbInfo.hasTrash && sh43a.dbInfo.hasCourse && sh43a.dbInfo.hasCourseAsset && sh43a.dbInfo.hasPack, '共享盘已配置；IndexedDB 升级到 v8 并新增 sharedClasses / shareState / trash / courseCache / courseAssetCache / ojProblemPack ' + JSON.stringify(sh43a.dbInfo));
    assert(sh43a.envKeys === 'alg,ct,iv,v' && sh43a.envV === 1 && sh43a.envAlg === 'A256GCM' && sh43a.ivLen === 12 && sh43a.ctLen > 10 && sh43a.round.hello === '世界' && sh43a.round.n === 1, 'AES-GCM 封套 {v,alg,iv,ct} 加解密往返一致（12 字节随机 IV）');
    assert(sh43a.tamper.includes('DECRYPT') && sh43a.wrongKey === 'DECRYPT', '密文被篡改或密钥不匹配时解密失败并抛出 DECRYPT ' + JSON.stringify({tamper:sh43a.tamper, wrongKey:sh43a.wrongKey}));
    assert(sh43a.snapKind === 'class' && sh43a.snapStudents.join(',') === '学生戊,学生己' && sh43a.snapSessions.join(',') === 'ses_t43a,ses_t43b' && sh43a.snapAtt === 4 && !sh43a.snapHasPerf && !sh43a.snapTxt.includes('秘密评语') && !sh43a.snapTxt.includes('积极发言'), '快照仅含在读学生 + 已结束课次 + 对应签到，不含退学生 / 进行中课次 / 课堂表现 ' + JSON.stringify({stu:sh43a.snapStudents, ses:sh43a.snapSessions, att:sh43a.snapAtt}));
    assert(sh43a.fileNow === '测试共享班_张明.dat', '共享文件名 = 班级名_老师名.dat ' + sh43a.fileNow);

    const st43a = await ev(`return (async()=>{
      const SH=window.SHARE, DB=window.__YS.DB, S=DB.state;
      window.__dav.calls=[]; window.__dav.seq=0;
      const rec1 = await SH.store('cls_t43');
      const calls1 = window.__dav.calls.map(c=>c.method);
      const putCall = window.__dav.calls.find(c=>c.method==='PUT');
      const file = SH.fileNameFor('cls_t43');
      const recBytes = window.__dav.files[file].bytes;
      const rawTxt = new TextDecoder().decode(recBytes);
      const env = JSON.parse(rawTxt);
      const snap = await SH.crypto.decrypt(env);
      const cls = S.classes.find(x=>x.id==='cls_t43');
      const stRec = S.shareState.find(x=>x.classId==='cls_t43');
      const info1 = SH.info('cls_t43');
      window.__dav.calls=[];
      await SH.store('cls_t43');
      const calls2 = window.__dav.calls.map(c=>c.method);
      const snap2env = JSON.parse(new TextDecoder().decode(window.__dav.files[file].bytes));
      const snap2 = await SH.crypto.decrypt(snap2env);
      return { recRev:rec1.rev, calls1, putAuth:putCall.headers.Authorization, putCt:putCall.headers['Content-Type'], putEnc:putCall.url.endsWith(encodeURIComponent(file)),
        rawHasPlain:rawTxt.includes('学生戊') || rawTxt.includes('共享测试课A'), envV:env.v, snapClassName:snap.className, snapTeacher:snap.teacherName, snapStu:snap.students.length, snapAtt:snap.attendance.length,
        shareKey:cls.shareKey, shareFile:cls.shareFile, recSaved:!!stRec.savedAt, recDirty:stRec.dirty, recRev:stRec.rev, infoStored:info1.stored, infoDirty:info1.dirty,
        calls2, rev2:snap2.rev, savedAtMs:stRec.savedAt }; })()`);
    assert(st43a.calls1.join(',') === 'MKCOL,PUT' && st43a.recRev === 1, '首次存入：MKCOL 建目录（405 已存在忽略）→ PUT 密文，快照 rev=1 ' + JSON.stringify({calls:st43a.calls1, rev:st43a.recRev}));
    assert(st43a.putAuth === 'Basic ' + Buffer.from('tester@example.com:test-pass-abc').toString('base64') && st43a.putCt === 'application/octet-stream' && st43a.putEnc, 'PUT 带 Basic 认证头与 octet-stream 类型，中文文件名按段 URL 编码 ' + JSON.stringify({ct:st43a.putCt, enc:st43a.putEnc}));
    assert(st43a.envV === 1 && !st43a.rawHasPlain && st43a.snapClassName === '测试共享班' && st43a.snapTeacher === '张明' && st43a.snapStu === 2 && st43a.snapAtt === 4, '共享盘上保存的是密文（不含明文姓名 / 课名），解密后与本地快照一致');
    assert(st43a.shareKey && st43a.shareKey.length === 10 && st43a.shareFile === '测试共享班_张明.dat' && st43a.recSaved && !st43a.recDirty && st43a.infoStored && !st43a.infoDirty, '存入成功后记录 shareKey / shareFile / savedAt，dirty 清除 ' + JSON.stringify({key:st43a.shareKey, file:st43a.shareFile}));
    assert(st43a.calls2.join(',') === 'PUT' && st43a.rev2 === 2, '再次存入不再 MKCOL，直接覆盖 PUT，rev 递增 ' + JSON.stringify({calls:st43a.calls2, rev:st43a.rev2}));

    /* dirty 追踪：改签到 / 改学生 / 改课次 → 标记有未存入修改；改表现不触发；存入后清除 */
    await ev(`return (async()=>{
      const DB=window.__YS.DB;
      await DB.put('attendance', { key:'ses_t43b:stu_t43a', sessionId:'ses_t43b', studentId:'stu_t43a', status:'present', markType:'normal', markedAt:Date.now() });
      return true;
    })()`);
    await wait(`window.SHARE.info('cls_t43').dirty === true`, '修改签到后标记 dirty', 20);
    const d43b = await ev(`return (async()=>{
      const SH=window.SHARE, DB=window.__YS.DB;
      const dirty1 = SH.info('cls_t43').dirty;
      await DB.put('performance', { key:'ses_t43b:stu_t43b', sessionId:'ses_t43b', studentId:'stu_t43b', tags:['走神'], score:'60', comment:'仅表现' });
      const afterPerf = SH.info('cls_t43').dirty;
      const st1 = DB.state.shareState.find(x=>x.classId==='cls_t43');
      await SH.store('cls_t43');
      const st2 = DB.state.shareState.find(x=>x.classId==='cls_t43');
      return { dirty1, afterPerf, beforeSaved:st1.savedAt, afterDirty:st2.dirty, afterSaved:st2.savedAt, pending:SH.pendingCount() }; })()`);
    assert(d43b.dirty1 && d43b.afterPerf && !d43b.afterDirty && d43b.afterSaved >= d43b.beforeSaved && d43b.pending === 0, '本地修改标记「有未存入的修改」，改课堂表现不触发，存入后 dirty 清除、savedAt 更新 ' + JSON.stringify(d43b));

    /* 失败归类：500 / 401 / 超时 → dirty 保留 + lastError；恢复后重试成功 */
    const f43 = await ev(`return (async()=>{
      const SH=window.SHARE, DB=window.__YS.DB;
      await DB.put('attendance', { key:'ses_t43b:stu_t43a', sessionId:'ses_t43b', studentId:'stu_t43a', status:'late', markType:'late', markedAt:Date.now() });
      const out = {};
      window.__dav.fail = { method:'PUT', status:500 };
      try { await SH.store('cls_t43'); } catch (e) { out.e500 = e.code + '|' + e.message; }
      let rec = DB.state.shareState.find(x=>x.classId==='cls_t43');
      out.dirty500 = rec.dirty; out.err500 = rec.lastError;
      window.__dav.fail = { method:'PUT', status:401 };
      try { await SH.store('cls_t43'); } catch (e) { out.e401 = e.code + '|' + e.message; }
      window.__dav.fail = { method:'PUT', status:0 };
      try { await SH.store('cls_t43'); } catch (e) { out.eNet = e.code + '|' + e.message; }
      rec = DB.state.shareState.find(x=>x.classId==='cls_t43');
      out.dirtyNet = rec.dirty; out.errNet = rec.lastError;
      window.__dav.fail = { method:'PUT', status:500 };
      try { await SH.storeDirty(); } catch (e) {}
      window.__dav.fail = null;
      const dirtyList = SH.dirtyClasses().map(c=>c.id);
      const r = await SH.storeDirty();
      rec = DB.state.shareState.find(x=>x.classId==='cls_t43');
      out.dirtyList = dirtyList; out.allTotal = r.total; out.allOk = r.ok; out.allFail = r.fail; out.finalDirty = rec.dirty; out.finalErr = rec.lastError;
      return out; })()`);
    assert(f43.e500.includes('SERVER') && f43.e500.includes('共享盘服务异常（500）') && f43.dirty500 && f43.err500.includes('共享盘服务异常（500）'), 'PUT 500：提示共享盘服务异常，保留 dirty 与失败原因 ' + JSON.stringify({e:f43.e500, err:f43.err500}));
    assert(f43.e401.includes('AUTH') && f43.e401.includes('账号或应用密码错误'), 'PUT 401：归类为账号或应用密码错误 ' + f43.e401);
    assert(f43.eNet.includes('NET') && f43.dirtyNet && f43.errNet.includes('网络异常'), 'PUT 超时/断网：归类为网络异常并保留 dirty ' + JSON.stringify({e:f43.eNet, err:f43.errNet}));
    assert(f43.dirtyList.join(',') === 'cls_t43' && f43.allTotal === 1 && f43.allOk === 1 && f43.allFail === 0 && !f43.finalDirty && f43.finalErr === '', '「全部存入」串行补推待存入班级，成功后清 dirty 与 lastError ' + JSON.stringify(f43));

    /* 改名：班级改名后存入 → PUT 新文件名 + DELETE 旧文件；再改回原名恢复 */
    const rn43 = await ev(`return (async()=>{
      const SH=window.SHARE, DB=window.__YS.DB;
      const c = DB.state.classes.find(x=>x.id==='cls_t43');
      c.name='测试共享班改'; await DB.put('classes', c);
      const infoDirty = SH.info('cls_t43');
      window.__dav.calls=[];
      await SH.store('cls_t43');
      const calls = window.__dav.calls.map(x=>x.method + ':' + decodeURIComponent(x.url.split('/').pop()));
      const filesAfter1 = Object.keys(window.__dav.files);
      c.name='测试共享班'; await DB.put('classes', c);
      window.__dav.calls=[];
      await SH.store('cls_t43');
      const calls2 = window.__dav.calls.map(x=>x.method + ':' + decodeURIComponent(x.url.split('/').pop()));
      return { renamed:infoDirty.renamed, dirty:infoDirty.dirty, calls, filesAfter1, calls2, files:Object.keys(window.__dav.files), shareFile:DB.state.classes.find(x=>x.id==='cls_t43').shareFile, recDirty:DB.state.shareState.find(x=>x.classId==='cls_t43').dirty }; })()`);
    assert(rn43.renamed && rn43.dirty && rn43.calls.join(',') === 'PUT:测试共享班改_张明.dat,DELETE:测试共享班_张明.dat' && rn43.filesAfter1.join(',') === '测试共享班改_张明.dat', '班级改名后存入：先 PUT 新文件名，成功后 DELETE 旧文件 ' + JSON.stringify(rn43.calls));
    assert(rn43.calls2.join(',') === 'PUT:测试共享班_张明.dat,DELETE:测试共享班改_张明.dat' && rn43.files.join(',') === '测试共享班_张明.dat' && rn43.shareFile === '测试共享班_张明.dat' && !rn43.recDirty, '再次改回原班名：旧文件被清理，只保留当前文件 ' + JSON.stringify({files:rn43.files, calls:rn43.calls2}));

    /* PROPFIND 解析 + 列表 + ETag 缓存 / 变更重下 / 失败回退缓存 */
    const list43 = await ev(`return (async()=>{
      const SH=window.SHARE, DB=window.__YS.DB;
      const xml = '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
        '<d:response><d:href>/dav/yunyu-signin/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>' +
        '<d:response><d:href>/dav/yunyu-signin/%e9%ab%98%e4%ba%8c_%e6%9d%8e%e8%80%81%e5%b8%88.dat</d:href><d:propstat><d:prop><d:getcontentlength>123</d:getcontentlength><d:getetag>"abc"</d:getetag><d:getlastmodified>Wed, 30 Dec 2026 10:00:00 GMT</d:getlastmodified><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>' +
        '<d:response><d:href>/dav/yunyu-signin/readme.txt</d:href><d:propstat><d:prop><d:getcontentlength>5</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>' +
        '<d:response><d:href>/dav/yunyu-signin/%e5%ad%90%e7%9b%ae%e5%bd%95/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>' +
        '</d:multistatus>';
      const parsed = SH.parsePropfind(xml);
      window.__dav.calls=[];
      const list = await SH.refreshList();
      const pfCall = window.__dav.calls.find(c=>c.method==='PROPFIND');
      const file = '测试共享班_张明.dat';
      window.__dav.calls=[];
      const o1 = await SH.open(file);
      const gets1 = window.__dav.calls.filter(c=>c.method==='GET').length;
      window.__dav.calls=[];
      const o2 = await SH.open(file);
      const gets2 = window.__dav.calls.filter(c=>c.method==='GET').length;
      /* 远端更新（etag 变化 + 新快照 rev 9） */
      const snapOld = o2.rec.snapshot;
      const snapNew = Object.assign({}, snapOld, { rev:9, updatedAt:Date.now(), attendance:snapOld.attendance.map(a => Object.assign({}, a, { status:'present' })) });
      await window.__mkShared43(file, snapNew);
      window.__dav.calls=[];
      await SH.refreshList();
      const o3 = await SH.open(file);
      const gets3 = window.__dav.calls.filter(c=>c.method==='GET').length;
      /* GET 失败回退缓存 */
      const snapNew2 = Object.assign({}, snapNew, { rev:10 });
      await window.__mkShared43(file, snapNew2);
      await SH.refreshList();
      window.__dav.fail = { method:'GET', status:500 };
      const o4 = await SH.open(file);
      window.__dav.fail = null;
      return { parsed, listLen:list.length, listFile:list[0].file, listCls:list[0].className, listTeacher:list[0].teacherName, pfDepth:pfCall.headers.Depth, pfAuth:!!pfCall.headers.Authorization,
        o1Cache:o1.fromCache, o1Rev:o1.rec.snapshot.rev, gets1, o2Cache:o2.fromCache, gets2, o3Cache:o3.fromCache, o3Rev:o3.rec.snapshot.rev, gets3, o4Stale:o4.stale, o4Err:SH.errText(o4.error), o4Rev:o4.rec.snapshot.rev }; })()`);
    assert(list43.parsed.length === 1 && list43.parsed[0].file === '高二_李老师.dat' && list43.parsed[0].etag === 'abc' && list43.parsed[0].size === 123 && list43.parsed[0].lastModified > 0, 'PROPFIND 解析：中文文件名 percent-encoded 解码、过滤目录与非 .dat、去引号 etag ' + JSON.stringify(list43.parsed));
    assert(list43.listLen === 1 && list43.listFile === '测试共享班_张明.dat' && list43.listCls === '测试共享班' && list43.listTeacher === '张明' && list43.pfDepth === '1' && list43.pfAuth, '列目录带 Depth:1 与认证头，列表含班名/老师/更新时间/大小 ' + JSON.stringify({list:list43.listFile, cls:list43.listCls, teacher:list43.listTeacher}));
    assert(!list43.o1Cache && list43.o1Rev >= 1 && list43.gets1 === 1 && list43.o2Cache && list43.gets2 === 0, '首次打开 GET 拉取解密并缓存，ETag 未变再次打开不重下 ' + JSON.stringify({gets1:list43.gets1, gets2:list43.gets2, rev:list43.o1Rev}));
    assert(!list43.o3Cache && list43.o3Rev === 9 && list43.gets3 === 1, '远端 ETag 变化后重新 GET 并取到新快照 ' + JSON.stringify({rev:list43.o3Rev, gets:list43.gets3}));
    assert(list43.o4Stale && list43.o4Rev === 9 && list43.o4Err.includes('共享盘服务异常（500）'), 'GET 失败时回退本机缓存快照并带上失败原因 ' + JSON.stringify({stale:list43.o4Stale, rev:list43.o4Rev, err:list43.o4Err}));

    const bk43 = await ev(`return (async()=>{
      const DB=window.__YS.DB, SH=window.SHARE, S=DB.state;
      /* 恢复 cls_t43 当前内容到共享盘（后续 UI 组继续用） */
      await SH.store('cls_t43');
      const snap = DB.snapshot();
      const txt = JSON.stringify(snap);
      return { keys:Object.keys(snap), hasShared:'sharedClasses' in snap, hasState:'shareState' in snap, hasPass:txt.includes('test-pass-abc'), hasUser:txt.includes('tester@example.com'), hasKey:txt.includes('shareState'),
        clsHasShare:!!(snap.classes.find(x=>x.id==='cls_t43')||{}).shareFile }; })()`);
    assert(!bk43.hasShared && !bk43.hasState && !bk43.hasPass && !bk43.hasUser && !bk43.hasKey && bk43.clsHasShare, '备份快照不包含 sharedClasses / shareState / 账号 / 密码 / 加密密钥；班级记录保留 shareKey/shareFile ' + JSON.stringify({hasPass:bk43.hasPass, hasUser:bk43.hasUser}));

    console.log('44. 共享盘交互：班级详情存入 / 失败提示 / 设置页全部存入 / 共享班级只读视图 / 档案弹窗 / 截图 / 未配置提示');
    await ev(`return (async()=>{
      const DB=window.__YS.DB, Y=window.__YS;
      await DB.put('attendance', { key:'ses_t43b:stu_t43a', sessionId:'ses_t43b', studentId:'stu_t43a', status:'absent', markType:'normal', markedAt:Date.now() });
      Y.V.tab='home'; Y.V.sub=null; Y.V.statsTab='attendance'; Y.render();
      return true;
    })()`);
    await wait(`window.SHARE.info('cls_t43').dirty === true`, '班级详情打开前已标记未存入修改', 20);
    await ev(`document.querySelector('#class-bar .chip.active').click(); return true;`);
    await sleep(120);
    const cd44a = await ev(`const m=document.querySelector('.modal'); const sc=m.querySelector('.cd-share-card'); const btn=sc&&sc.querySelector('[data-act="share-store"]'); const ico=sc&&sc.querySelector('.cd-ico-btn[data-act="open-shared"]'); return {has:!!sc, main:sc?sc.querySelector('.cd-share-main')?.textContent.replace(/\\s+/g,' '):'', desc:sc?sc.querySelector('.cd-share-desc')?.textContent.replace(/\\s+/g,' '):'', badgeTxt:sc?[...sc.querySelectorAll('.badge')].map(b=>b.textContent).join(','):'', btnTxt:btn?btn.textContent.trim():'', btnDisabled:btn?btn.disabled:true, ico:!!ico, icoSvg:!!(ico&&ico.querySelector('svg')), noSyncCard:!m.textContent.includes('OJ 同步'), modalTitle:m.querySelector('h3').textContent};`);
    assert(cd44a.has && cd44a.badgeTxt.includes('有未存入') && !cd44a.badgeTxt.includes('请求') && cd44a.btnTxt === '存云盘' && !cd44a.btnDisabled && cd44a.ico && cd44a.icoSvg && cd44a.desc.includes('测试共享班_张明.dat') && cd44a.main.includes('共享盘') && cd44a.noSyncCard, '班级详情「共享盘」卡简化：主行图标(可点)+标题+状态徽标「有未存入」+「存云盘」按钮，文件名与说明放下方 ' + JSON.stringify({badge:cd44a.badgeTxt, btn:cd44a.btnTxt, main:cd44a.main}));
    if (process.env.SHOT) await takeShot('class-detail-share-card');
    await ev(`window.__dav.calls=[]; document.querySelector('.modal .cd-share-card [data-act="share-store"]').click(); return true;`);
    await wait(`!window.__YS.DB.state.shareState.find(x=>x.classId==='cls_t43').dirty && document.querySelector('.modal .cd-share-card') && document.querySelector('.modal .cd-share-card .badge')?.textContent.includes('已存入') && !document.querySelector('.modal .cd-share-card [data-act="share-store"]').disabled`, '班级详情点存入共享盘完成', 50);
    const cd44b = await ev(`const m=document.querySelector('.modal'); const sc=m.querySelector('.cd-share-card'); return {calls:window.__dav.calls.map(c=>c.method), txt:sc.textContent.replace(/\\s+/g,' '), toast:document.querySelector('#toast-root').textContent, badge:[...sc.querySelectorAll('.badge')].map(b=>b.textContent).join(',')};`);
    assert(cd44b.calls.join(',') === 'PUT' && cd44b.badge.includes('已存入') && cd44b.txt.includes('上次存入') && cd44b.toast.includes('已存入共享盘'), '点「存云盘」只 PUT 密文并就地刷新卡片：显示上次存入时间与已存入 ' + JSON.stringify({calls:cd44b.calls, badge:cd44b.badge, toast:cd44b.toast}));

    /* 失败提示 */
    await ev(`return (async()=>{ const DB=window.__YS.DB; await DB.put('attendance', { key:'ses_t43b:stu_t43a', sessionId:'ses_t43b', studentId:'stu_t43a', status:'present', markType:'normal', markedAt:Date.now() }); return true; })()`);
    await sleep(80);
    await ev(`window.__dav.fail={method:'PUT',status:500}; window.__YS.U.closeModal(); document.querySelector('#class-bar .chip.active').click(); return true;`);
    await sleep(120);
    await ev(`document.querySelector('.modal .cd-share-card [data-act="share-store"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('存入共享盘失败：共享盘服务异常（500）') && document.querySelector('.modal .cd-share-card .banner') && !document.querySelector('.modal .cd-share-card [data-act="share-store"]').disabled`, '存入失败提示与失败态', 50);
    const cd44c = await ev(`const m=document.querySelector('.modal'); const sc=m.querySelector('.cd-share-card'); return {badge:[...sc.querySelectorAll('.badge')].map(b=>b.textContent).join(','), banner:sc.querySelector('.banner')?.textContent||'', btn:sc.querySelector('[data-act="share-store"]').textContent.trim(), dirty:window.__YS.DB.state.shareState.find(x=>x.classId==='cls_t43').dirty};`);
    assert(cd44c.badge.includes('存入失败') && cd44c.banner.includes('共享盘服务异常（500）') && cd44c.btn === '存云盘' && cd44c.dirty, '存入失败：卡片显示失败原因与状态，保留待存入标记，按钮可重试 ' + JSON.stringify(cd44c));
    if (process.env.SHOT) await takeShot('class-detail-share-error');
    await ev(`window.__dav.fail=null; document.querySelector('.modal .cd-share-card [data-act="share-store"]').click(); return true;`);
    await wait(`document.querySelector('.modal .cd-share-card .badge')?.textContent.includes('已存入') && !window.__YS.DB.state.shareState.find(x=>x.classId==='cls_t43').dirty && !document.querySelector('.modal .cd-share-card .banner')`, '失败后重试成功', 50);
    /* 共享盘图标：点击关闭班级详情并进入共享班级只读列表，返回回到点名首页 */
    await ev(`document.querySelector('.modal .cd-share-card .cd-ico-btn[data-act="open-shared"]').click(); return true;`);
    await wait(`!document.querySelector('.modal') && window.__YS.V.sub === 'shared-list' && !!document.querySelector('.shl-row')`, '点共享盘图标进入共享班级列表', 60);
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await sleep(150);
    assert(await ev(`return !window.__YS.V.sub && window.__YS.V.tab === 'home' && !!document.querySelector('.sign-card')`), '点共享盘图标关闭班级详情并进入共享班级只读列表，返回回到点名首页');
    await sleep(80);

    /* 设置页共享盘卡 + 全部存入 */
    await ev(`window.__YS.V.tab='settings'; window.__YS.V.sub=null; window.__YS.render(); return true;`);
    await sleep(120);
    const set44 = await ev(`const card=document.querySelector('#share-card'); const t=card?card.textContent.replace(/\\s+/g,' '):''; return {has:!!card, txt:t, badge:card?[...card.querySelectorAll('.badge')].map(b=>b.textContent).join(','):'', storeBtn:!!card?.querySelector('[data-act="share-store"]'), allBtn:!!card?.querySelector('[data-act="share-store-all"]'), allDisabled:card?.querySelector('[data-act="share-store-all"]')?.disabled, openShared:!!card?.querySelector('[data-act="open-shared"]'), clearCache:!!card?.querySelector('[data-act="share-clear-cache"]')};`);
    assert(set44.has && set44.txt.includes('共享盘已连接') && set44.badge.includes('已配置') && set44.storeBtn && set44.allBtn && set44.allDisabled && set44.openShared && set44.clearCache, '设置页「共享盘」卡：已连接状态、存入当前班级、全部存入、共享班级入口、清空缓存 ' + JSON.stringify({badge:set44.badge, allDisabled:set44.allDisabled}));
    await ev(`return (async()=>{ const DB=window.__YS.DB; await DB.put('attendance', { key:'ses_t43b:stu_t43a', sessionId:'ses_t43b', studentId:'stu_t43a', status:'late', markType:'late', markedAt:Date.now() }); return true; })()`);
    await sleep(90);
    await ev(`window.__YS.render(); return true;`);
    await sleep(80);
    const pend44 = await ev(`const card=document.querySelector('#share-card'); const b=card.querySelector('[data-act="share-store-all"]'); return {txt:card.textContent.replace(/\\s+/g,' '), disabled:b.disabled, btn:b.textContent.trim()};`);
    assert(pend44.txt.includes('1 个班级有未存入的修改') && !pend44.disabled && pend44.btn === '全部存入', '有待存入班级时提示数量并启用「全部存入」 ' + JSON.stringify({disabled:pend44.disabled, btn:pend44.btn}));
    if (process.env.SHOT) { await ev(`document.querySelector('#share-card').scrollIntoView({block:'center'}); return true;`); await sleep(120); await takeShot('settings-share-card'); }
    await ev(`window.__dav.calls=[]; document.querySelector('#share-card [data-act="share-store-all"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('已存入 1 个班级到共享盘') && document.querySelector('#share-card') && document.querySelector('#share-card [data-act="share-store-all"]').disabled`, '全部存入完成', 50);
    const all44 = await ev(`const card=document.querySelector('#share-card'); return {calls:window.__dav.calls.map(c=>c.method), txt:card.textContent.replace(/\\s+/g,' '), toast:document.querySelector('#toast-root').textContent, pending:window.SHARE.pendingCount()};`);
    assert(all44.calls.join(',') === 'PUT' && all44.txt.includes('所有已存入班级均为最新') && all44.pending === 0 && all44.toast.includes('已存入 1 个班级到共享盘'), '「全部存入」串行存入待存入班级并刷新状态 ' + JSON.stringify({calls:all44.calls, toast:all44.toast}));

    /* 另一位老师存入的班级（mock 直接写盘） */
    const other44 = await ev(`return (async()=>{
      window.__otherSnap44 = { schema:1, kind:'class', classKey:'otherkey123', className:'高二2班', teacherName:'李老师', subject:'物理', updatedAt:1790000000000, rev:3,
        students:[{ id:'stu_other1', name:'共享甲', gender:'男', phone:'13800138021', ojAccount:'', note:'' }, { id:'stu_other2', name:'共享乙', gender:'女', phone:'13800138022', ojAccount:'', note:'' }],
        sessions:[{ id:'ses_other1', date:'2026-11-10', startTime:'09:00', course:'物理课', status:'finished', rosterSnapshot:['stu_other1','stu_other2'] }],
        attendance:[{ sessionId:'ses_other1', studentId:'stu_other1', status:'present' }, { sessionId:'ses_other1', studentId:'stu_other2', status:'absent' }] };
      await window.__mkShared43('高二2班_李老师.dat', window.__otherSnap44, 3600000);
      return true; })()`);
    await sleep(20);
    await ev(`window.__dav.calls=[]; document.querySelector('#share-card [data-act="open-shared"]').click(); return true;`);
    await wait(`document.querySelectorAll('.shl-row').length === 2`, '共享班级列表 2 项', 50);
    const list44 = await ev(`const rows=[...document.querySelectorAll('.shl-row')]; const calls=window.__dav.calls.slice(); const pf=calls.find(c=>c.method==='PROPFIND'); return {head:document.querySelector('.page-head').textContent.replace(/\\s+/g,' '), files:rows.map(r=>r.dataset.file), names:rows.map(r=>r.querySelector('.shl-name').textContent), subs:rows.map(r=>r.querySelector('.shl-sub').textContent), acts:rows.map(r=>r.dataset.act), pf:!!pf, pfDepth:pf&&pf.headers.Depth, classes:[...document.querySelectorAll('.shl-row')].length};`);
    assert(list44.files.join(',') === '测试共享班_张明.dat,高二2班_李老师.dat' && list44.names.join(',') === '测试共享班,高二2班' && list44.subs[1].includes('李老师') && list44.acts.every(a=>a==='shared-open') && list44.pf && list44.pfDepth === '1', '共享班级列表按更新时间倒序列出共享盘全部班级（班名 / 老师 / 时间），PROPFIND Depth:1 ' + JSON.stringify({files:list44.files, names:list44.names, sub1:list44.subs[1]}));
    if (process.env.SHOT) await takeShot('shared-list');
    await ev(`document.querySelector('.shl-row[data-file="高二2班_李老师.dat"]').click(); return true;`);
    await wait(`document.querySelector('.shv-page-head') && document.querySelector('.att-matrix tbody tr')`, '打开共享班级只读视图', 60);
    await sleep(120);
    const view44 = await ev(`const head=document.querySelector('.shv-page-head'); const panel=document.querySelector('.stats-panel'); const rows=[...document.querySelectorAll('.att-matrix tbody tr')]; const pills=[...document.querySelectorAll('.stats-line .stat-pill')].map(p=>p.querySelector('b').textContent+'|'+p.querySelector('span').textContent); const txt=document.querySelector('#view').textContent; const r=rows[0]; return {headTxt:head.textContent.replace(/\\s+/g,' '), pills, rows:rows.length, rowNames:rows.map(x=>x.querySelector('.att-mx-name').textContent+'|'+x.querySelector('.att-mx-sum').textContent), cells:[...rows[0].querySelectorAll('.att-cell')].map(x=>x.textContent), cells2:[...rows[1].querySelectorAll('.att-cell')].map(x=>x.textContent), nameAct:r.querySelector('.att-mx-name').dataset.act,
        noEdit: !document.querySelector('[data-act="share-store"]') && !document.querySelector('[data-act="att-profiles"]') && !document.querySelector('[data-act="open-class-detail"]') && !document.querySelector('[data-act="new-student"]'),
        noTabs: !document.querySelector('.seg-tabs') && !txt.includes('课堂作业') && !txt.includes('做题详情'), hasActs: !!document.querySelector('[data-act="shared-refresh"]') && !!document.querySelector('[data-act="shared-shot"]') && !!document.querySelector('[data-act="shared-back"]'), note: panel.querySelector('.stats-note')?.textContent||'' };`);
    assert(view44.headTxt.includes('高二2班') && view44.headTxt.includes('共享 · 只读') && view44.headTxt.includes('授课老师：李老师') && view44.pills.join(',') === '50%|平均到课率,1|已完成课次,2|学生,1|需关注', '共享班级只读视图：头部显示班名 / 共享只读 / 授课老师 / 数据更新时间，统计指标按快照计算 ' + JSON.stringify({pills:view44.pills, head:view44.headTxt.slice(0,80)}));
    assert(view44.rows === 2 && view44.rowNames.join(',') === '共享甲|1/1,共享乙|0/1' && view44.cells.join(',') === '到课' && view44.cells2.join(',') === '旷课' && view44.nameAct === 'shared-stu-profile', '只读出勤统计表按快照渲染学生行与签到状态（可看出勤 1/1、0/1） ' + JSON.stringify({rows:view44.rowNames, cells:view44.cells}));
    assert(view44.noEdit && view44.noTabs && view44.hasActs && view44.note.includes('共享内容仅含签到信息'), '只读视图无编辑 / 同步 / 汇总入口，无课堂作业与做题详情页签；保留刷新 / 截图 / 返回 ' + JSON.stringify({noEdit:view44.noEdit, noTabs:view44.noTabs}));
    if (process.env.SHOT) await takeShot('shared-view');

    /* 点姓名 → 仅档案项弹窗（无上课表现、无 OJ 统计、无编辑） */
    await ev(`document.querySelector('.att-matrix .att-mx-name[data-act="shared-stu-profile"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head')`, '共享只读档案弹窗', 30);
    const prof44 = await ev(`const m=document.querySelector('.modal'); const pi=m.querySelector('.perf-info'); const txt=m.textContent; return {title:m.querySelector('h3').textContent, meta:m.querySelector('.perf-meta').textContent, base:pi.querySelector('.perf-info-base').textContent.replace(/\\s+/g,''), hasPerfCard:!!m.querySelector('.perf-card'), hasPerf:/上课表现|保存表现|表现分|评语/.test(txt), hasEdit:!!m.querySelector('[data-prof-edit]'), hasStats:!!m.querySelector('.pi-stat') || !!m.querySelector('.perf-info-stats'), close:!!m.querySelector('[data-close]')};`);
    const phoneExpect = await ev(`const S=window.__YS.DB.state.settings; return S.maskPhone ? '138****8021' : '13800138021';`);
    assert(prof44.title === '共享甲' && prof44.meta.includes('高二2班') && prof44.meta.includes('李老师') && prof44.meta.includes('共享只读') && prof44.base.includes('性别男') && prof44.base.includes(phoneExpect) && prof44.close, '只读视图点姓名：弹出该生档案（姓名 / 班级·老师 / 性别 / 联系方式） ' + JSON.stringify({title:prof44.title, meta:prof44.meta, base:prof44.base}));
    assert(!prof44.hasPerfCard && !prof44.hasPerf && !prof44.hasEdit && !prof44.hasStats, '共享档案弹窗不含上课表现 / OJ 统计 / 编辑入口');
    if (process.env.SHOT) await takeShot('shared-profile');
    await ev(`window.__YS.U.closeModal(); return true;`);
    await sleep(80);

    /* 共享视图截图：复用出勤统计版式，保存相册 + 唤起微信 */
    await ev(`window.__saved44=null; window.__shared44=null; window.__dl=[]; window.Capacitor.Plugins=window.Capacitor.Plugins||{}; window.Capacitor.Plugins.SigninNative={ saveImage: async(o)=>{ window.__saved44=o; return {location:'相册'}; }, shareImage: async(o)=>{ window.__shared44=o; return {ok:true, app:'wechat'}; } }; document.querySelector('[data-act="shared-shot"]').click(); return true;`);
    await wait(`!!window.__shared44`, '共享班级截图保存并唤起微信', 60);
    const shot44 = await ev(`const r=await window.__YS.EX.attendanceShot(null,{snap:window.__otherSnap44}); return {save:window.__saved44&&window.__saved44.name, target:window.__shared44&&window.__shared44.target, dl:window.__dl.length, toast:document.querySelector('#toast-root').textContent, w:r.width, h:r.height, fn:r.filename, prefix:r.dataUrl.slice(0,22), sc:r.sessionCount, st:r.studentCount};`);
    assert(shot44.save && shot44.save.includes('高二2班') && shot44.save.endsWith('_出勤统计.png') && shot44.target === 'wechat' && shot44.dl === 0 && shot44.toast.includes('截图已保存到相册'), '共享班级截图先保存相册再以 target=wechat 唤起微信分享 ' + JSON.stringify({save:shot44.save, target:shot44.target, toast:shot44.toast}));
    assert(shot44.prefix === 'data:image/png;base64,' && shot44.w === 750 && shot44.h > 300 && shot44.fn.includes('高二2班') && shot44.sc === 1 && shot44.st === 2, '共享截图按出勤统计版式生成 PNG（含班名、1 次课、2 名学生） ' + JSON.stringify({w:shot44.w, h:shot44.h, fn:shot44.fn}));
    await ev(`delete window.Capacitor.Plugins.SigninNative; return true;`);

    /* ETag 缓存命中 / 远端更新 / GET 失败回退缓存 / 列表离线缓存 */
    const cache44 = await ev(`return (async()=>{
      const out = {}; const g = () => window.__dav.calls.filter(c=>c.method==='GET').length;
      out.getsBefore = g();
      document.querySelector('[data-act="shared-back"]').click();
      return true; })()`);
    await sleep(100);
    await ev(`window.__dav.calls=[]; document.querySelector('.shl-row[data-file="高二2班_李老师.dat"]').click(); return true;`);
    await wait(`document.querySelector('.shv-page-head') && document.querySelectorAll('.att-matrix tbody tr').length === 2`, '再次打开共享班级（缓存命中）', 40);
    const c44a = await ev(`return {gets:window.__dav.calls.filter(c=>c.method==='GET').length, banner:(document.querySelector('#view .banner')||{}).textContent||''};`);
    assert(c44a.gets === 0 && !c44a.banner, 'ETag 未变化时再次打开直接用本机缓存，不重新 GET ' + JSON.stringify(c44a));
    /* 远端更新新快照 → 刷新后重新 GET 并更新视图 */
    await ev(`return (async()=>{
      const snap = Object.assign({}, window.__otherSnap44, { rev:4, updatedAt:Date.now(), attendance: window.__otherSnap44.attendance.map(a=>a.sessionId==='ses_other1'&&a.studentId==='stu_other2'?Object.assign({},a,{status:'present'}):a) });
      window.__otherSnap44b = snap;
      await window.__mkShared43('高二2班_李老师.dat', snap, 0);
      window.__dav.calls=[];
      document.querySelector('[data-act="shared-refresh"]').click();
      return true; })()`);
    await wait(`document.querySelector('#view .banner') && document.querySelector('#view .banner').textContent.includes('已更新为最新数据') && [...document.querySelectorAll('.att-matrix tbody tr')][1].querySelector('.att-cell').textContent === '到课'`, '共享视图刷新取到远端新数据', 60);
    const c44b = await ev(`return {gets:window.__dav.calls.filter(c=>c.method==='GET').length, cells2:[...document.querySelectorAll('.att-matrix tbody tr')[1].querySelectorAll('.att-cell')].map(x=>x.textContent), head:document.querySelector('.shv-page-head').textContent.replace(/\\s+/g,' '), toast:document.querySelector('#toast-root').textContent};`);
    assert(c44b.gets === 1 && c44b.cells2.join(',') === '到课' && c44b.head.includes('第 4 次存入') && c44b.toast.includes('已更新为最新数据'), '点「刷新」重新列目录并在 ETag 变化时 GET 新快照，就地更新统计与数据时间 ' + JSON.stringify({gets:c44b.gets, cells:c44b.cells2}));
    /* GET 失败回退缓存 */
    await ev(`return (async()=>{
      const snap = Object.assign({}, window.__otherSnap44b, { rev:5, students:[].concat(window.__otherSnap44b.students, [{ id:'stu_other3', name:'共享丙', gender:'男', phone:'13800138023', ojAccount:'', note:'' }]) });
      window.__otherSnap44c = snap;
      await window.__mkShared43('高二2班_李老师.dat', snap, 0);
      window.__dav.fail = { method:'GET', status:500 };
      document.querySelector('[data-act="shared-refresh"]').click();
      return true; })()`);
    await wait(`document.querySelector('#view .banner') && document.querySelector('#view .banner').textContent.includes('读取共享盘失败') && document.querySelector('#view .banner').textContent.includes('继续显示本机缓存')`, '刷新 GET 失败回退缓存', 60);
    const c44c = await ev(`return {rows:document.querySelectorAll('.att-matrix tbody tr').length, banner:document.querySelector('#view .banner').textContent, revTxt:document.querySelector('.shv-page-head').textContent.replace(/\\s+/g,' ')};`);
    assert(c44c.rows === 2 && c44c.banner.includes('共享盘服务异常（500）') && c44c.banner.includes('继续显示本机缓存'), '刷新时 GET 失败：继续显示本机缓存（2 名学生）并提示失败原因与缓存时间 ' + JSON.stringify({rows:c44c.rows, banner:c44c.banner}));
    await ev(`window.__dav.fail=null; document.querySelector('[data-act="shared-refresh"]').click(); return true;`);
    await wait(`document.querySelectorAll('.att-matrix tbody tr').length === 3 && document.querySelector('.shv-page-head').textContent.includes('第 5 次存入')`, '网络恢复后刷新取到最新快照', 60);
    /* 列表离线缓存 */
    await ev(`document.querySelector('[data-act="shared-back"]').click(); return true;`);
    await sleep(120);
    await ev(`window.__dav.fail={method:'PROPFIND',status:500}; document.querySelector('[data-act="shared-list-refresh"]').click(); return true;`);
    await wait(`document.querySelector('#view .banner') && document.querySelector('#view .banner').textContent.includes('读取共享盘失败') && document.querySelector('#view .banner').textContent.includes('显示本机缓存列表')`, '列目录失败显示缓存列表', 60);
    const c44d = await ev(`return {rows:document.querySelectorAll('.shl-row').length, banner:document.querySelector('#view .banner').textContent, btn:document.querySelector('[data-act="shared-list-refresh"]').textContent.trim(), disabled:document.querySelector('[data-act="shared-list-refresh"]').disabled};`);
    assert(c44d.rows === 2 && c44d.banner.includes('共享盘服务异常（500）') && c44d.banner.includes('显示本机缓存列表') && c44d.btn === '刷新' && !c44d.disabled, '列目录失败：显示本机缓存的共享班级列表并提示原因，按钮恢复可点 ' + JSON.stringify({rows:c44d.rows, banner:c44d.banner}));
    await ev(`window.__dav.fail=null; document.querySelector('[data-act="shared-list-refresh"]').click(); return true;`);
    await wait(`document.querySelector('#view .banner') === null && document.querySelectorAll('.shl-row').length === 2`, '恢复后刷新列表成功', 50);

    /* 未配置凭证：设置页提示、无入口；班级详情不显示共享卡 */
    await ev(`window.SHARE_CONFIG = null; window.__YS.V.sub = null; window.__YS.V.tab='settings'; window.__YS.render(); return true;`);
    await sleep(120);
    const nc44 = await ev(`const card=document.querySelector('#share-card'); return {txt:card?card.textContent.replace(/\\s+/g,' '):'', store:!!card?.querySelector('[data-act="share-store"]'), all:!!card?.querySelector('[data-act="share-store-all"]'), open:!!card?.querySelector('[data-act="open-shared"]'), clear:!!card?.querySelector('[data-act="share-clear-cache"]')};`);
    assert(nc44.txt.includes('未配置共享盘凭证') && !nc44.store && !nc44.all && !nc44.open && !nc44.clear, '未配置凭证：设置页共享盘卡仅显示提示，不提供存入 / 全部存入 / 共享班级 / 清缓存入口 ' + JSON.stringify({txt:nc44.txt.slice(0,60)}));
    await ev(`window.__YS.V.tab='home'; window.__YS.render(); document.querySelector('#class-bar .chip.active').click(); return true;`);
    await sleep(120);
    const nc44b = await ev(`const m=document.querySelector('.modal'); return {share:!!m.querySelector('.cd-share-card'), detail:!!m.querySelector('.cd-hd'), hw:!!m.querySelector('.cd-fold')};`);
    assert(nc44b.detail && nc44b.hw && !nc44b.share, '未配置凭证时班级详情不显示共享盘卡，其余内容正常 ' + JSON.stringify(nc44b));
    await ev(`window.__YS.U.closeModal(); window.SHARE_CONFIG = Object.assign({}, window.__cfg44Restore || window.__shareCfg43); return true;`);

    console.log('45. 返回恢复跳转现场 / 签到底栏等宽 / 版本角标与更新条幅');
    /* 45a：设置页滚到共享盘卡 → 打开共享盘 → 进入只读视图 → 逐级返回回到跳转时画面与滚动位置 */
    await ev(`window.__YS.clearNav(); window.__YS.V.tab='settings'; window.__YS.V.sub=null; window.__YS.render(); document.querySelector('#share-card').scrollIntoView({block:'center'}); return true;`);
    await sleep(120);
    const y45set = await ev(`return window.scrollY;`);
    await ev(`document.querySelector('#share-card [data-act="open-shared"]').click(); return true;`);
    await wait(`window.__YS.V.sub==='shared-list' && document.querySelectorAll('.shl-row').length >= 1`, '从设置页进入共享班级列表', 50);
    await ev(`document.querySelector('.shl-card').scrollIntoView({block:'start'}); return true;`);
    await sleep(80);
    const y45list = await ev(`return window.scrollY;`);
    await ev(`document.querySelector('.shl-row[data-file="高二2班_李老师.dat"]').click(); return true;`);
    await wait(`window.__YS.V.sub==='shared-view' && !!document.querySelector('.shv-page-head')`, '进入共享班级只读视图', 50);
    await ev(`document.querySelector('[data-act="shared-back"]').click(); return true;`);
    await sleep(120);
    const b45list = await ev(`return {sub:window.__YS.V.sub, y:window.scrollY, depth:window.__YS.navDepth()};`);
    assert(b45list.sub === 'shared-list' && Math.abs(b45list.y - y45list) <= 4 && b45list.depth === 1,
      '只读视图点「返回」回到共享列表并恢复列表滚动位置 ' + JSON.stringify({y0:y45list, y:b45list.y, depth:b45list.depth}));
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await sleep(120);
    const b45set = await ev(`const r=document.querySelector('#share-card').getBoundingClientRect(); return {tab:window.__YS.V.tab, sub:window.__YS.V.sub, y:window.scrollY, depth:window.__YS.navDepth(), visible:r.top>=0&&r.bottom<=window.innerHeight};`);
    assert(b45set.tab === 'settings' && !b45set.sub && Math.abs(b45set.y - y45set) <= 4 && b45set.visible && b45set.depth === 0,
      '共享列表返回设置页：回到跳转时的共享盘卡位置（不再落到设置页顶部） ' + JSON.stringify({y0:y45set, y:b45set.y, visible:b45set.visible, depth:b45set.depth}));
    /* 系统返回键同样恢复现场：设置页滚到 OJ 账号卡 → 学生档案子页 → 返回 */
    await ev(`window.__YS.clearNav(); document.querySelector('#oj-acc-card').scrollIntoView({block:'center'}); return true;`);
    await sleep(100);
    const y45oj = await ev(`return window.scrollY;`);
    await ev(`document.querySelector('#view [data-act="open-students"]').click(); return true;`);
    await wait(`window.__YS.V.sub==='students'`, '进入学生档案子页', 40);
    await ev(`window.scrollTo(0, 200); return true;`);
    assert(await ev(`return window.__ysHandleBack()==='handled' && window.__YS.V.tab==='settings' && !window.__YS.V.sub && Math.abs(window.scrollY-${y45oj})<=4 && window.__YS.navDepth()===0`),
      '系统返回键从学生档案子页回到设置页时恢复滚动位置 ' + JSON.stringify({y0:y45oj}));

    /* 45b：草稿签到页姓名卡下方两按钮等宽等高 */
    await ev(`return (async()=>{ const DB=window.__YS.DB, S=DB.state, Y=window.__YS;
      await DB.put('classes', {id:'cls_t45', name:'等宽测试班', createdAt:Date.now()});
      await DB.put('students', {id:'stu_t45', classId:'cls_t45', name:'等宽同学', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      S.ui.activeClassId='cls_t45'; await DB.saveUi();
      Y.V.tab='home'; Y.V.sub=null; Y.render(); return true; })()`);
    await sleep(120);
    const foot45 = await ev(`const bs=[...document.querySelectorAll('.sign-foot .foot-btn')]; const card=document.querySelector('.sign-card').getBoundingClientRect(); return bs.map(b=>{const r=b.getBoundingClientRect(); return {t:b.textContent.trim(), top:Math.round(r.top), h:Math.round(r.height), w:Math.round(r.width), fs:getComputedStyle(b).fontSize, cardW:Math.round(card.width)};});`);
    assert(foot45.length === 1 && foot45[0].t === '完成签到' && foot45[0].h === 42 && foot45[0].w >= foot45[0].cardW - 40,
      '草稿签到页姓名卡下方只有一个「完成签到」通栏按钮（42px 高） ' + JSON.stringify(foot45));
    if (process.env.SHOT) await takeShot('home-foot-single');
    await ev(`return (async()=>{ const DB=window.__YS.DB, S=DB.state;
      await DB.del('students','stu_t45'); await DB.del('classes','cls_t45');
      S.ui.activeClassId = (window.__prevActive43 && S.classes.some(c=>c.id===window.__prevActive43)) ? window.__prevActive43 : (S.classes[0]?S.classes[0].id:'');
      const ac=S.classes.find(c=>c.id===S.ui.activeClassId); S.ui.ojClassNo=ac?String(ac.ojClassNo||''):'';
      await DB.saveUi(); window.__YS.render(); return true; })()`);
    await sleep(100);

    /* 45c：滚动到页面下方点版本角标，有新版本时更新条幅自动出现在可视区 */
    await ev(`localStorage.removeItem('signin_update_dismiss'); window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''}); window.__YS.V.tab='settings'; window.__YS.render(); window.scrollTo(0, document.body.scrollHeight); return true;`);
    await sleep(120);
    const y45before = await ev(`return window.scrollY;`);
    await ev(`document.querySelector('#ver-badge').click(); return true;`);
    await wait(`window.__YS.Updater.getStatus().state==='available' && !!document.querySelector('#update-banner .upd-banner')`, '点版本角标检查出 9.9.9 新版本', 80);
    await sleep(100);
    const ub45 = await ev(`const b=document.querySelector('#update-banner .upd-banner').getBoundingClientRect(); const t=document.getElementById('topbar').getBoundingClientRect(); return {y:window.scrollY, top:Math.round(b.top), bottom:Math.round(b.bottom), sticky:Math.round(t.height), vh:window.innerHeight};`);
    assert(y45before > 200 && ub45.y < y45before && ub45.top >= ub45.sticky - 2 && ub45.bottom <= ub45.vh,
      '点顶栏版本角标发现新版本时自动滚到更新条幅（无需手动下滑屏幕） ' + JSON.stringify({y0:y45before, ...ub45}));
    if (process.env.SHOT) await takeShot('update-banner-revealed');

    /* 45d：下载更新期间角标稳定显示版本号，进度只留在条幅按钮与设置页主按钮 */
    const dl45 = await ev(`window.__YS.Updater._debugSet({state:'downloading',mirror:'测试镜像',percent:42,message:'正在下载更新…'});
      const badge=document.querySelector('#ver-badge'), go=document.querySelector('#update-banner [data-upd="go"]'), btn=document.querySelector('#upd-check');
      return {badge:badge.textContent, bcls:badge.className, bp:badge.style.getPropertyValue('--upd-p'),
        go:go?go.textContent:'', gp:go?go.style.getPropertyValue('--upd-p'):'',
        btn:btn?btn.textContent:'', bp2:btn?btn.style.getPropertyValue('--upd-p'):'', local:window.__YS.Updater.localVersion()};`);
    assert(dl45.badge === 'v' + dl45.local && !/updating/.test(dl45.bcls) && !dl45.bp && dl45.go === '下载中 42%' && dl45.gp === '42%' && dl45.btn === '下载中 42%' && dl45.bp2 === '42%',
      '下载中版本角标不再变成进度条，进度与百分比只在更新条幅按钮和设置页主按钮显示 ' + JSON.stringify(dl45));

    console.log('46. 更新按钮统一组件：两处入口文案 / 进度 / 点击语义一致');
    await ev(`window.__updPair = () => {
      const snap = el => el ? {t:el.textContent, title:el.title, cls:el.className, busy:el.getAttribute('aria-busy'),
        p:el.style.getPropertyValue('--upd-p'), fn:typeof el.onclick,
        bg:getComputedStyle(el).backgroundImage, bs:getComputedStyle(el).backgroundSize,
        color:getComputedStyle(el).color, op:getComputedStyle(el).opacity} : null;
      return {n:document.querySelectorAll('.upd-action').length,
        go:snap(document.querySelector('#update-banner [data-upd="go"]')),
        btn:snap(document.querySelector('#upd-check'))};
    }; localStorage.removeItem('signin_update_dismiss'); window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:'发现新版本 v9.9.9'}); return true;`);
    const u46a = await ev(`return window.__updPair();`);
    assert(u46a.n === 2 && u46a.go.t === '立即更新' && u46a.btn.t === '立即更新'
      && u46a.go.title === u46a.btn.title && u46a.go.fn === 'function' && u46a.btn.fn === 'function'
      && !/progressing/.test(u46a.go.cls) && !/progressing/.test(u46a.btn.cls),
      '发现新版本时条幅与设置页主按钮同属 .upd-action，文案 / 提示 / 可点击状态完全一致 ' + JSON.stringify(u46a));
    const u46b = await ev(`const u=window.__YS.Updater, out={};
      u._debugSet({state:'checking',mirror:'',percent:0,message:'正在检查版本…'}); out.checking=window.__updPair();
      u._debugSet({state:'downloading',mirror:'测试镜像',percent:42,message:'正在下载更新…'}); out.dl42=window.__updPair();
      u._debugSet({state:'downloading',mirror:'测试镜像',percent:68,message:'正在下载更新…'}); out.dl68=window.__updPair();
      u._debugSet({state:'ready-install',mirror:'',percent:100,message:'安装包已下载并校验通过'}); out.ready=window.__updPair();
      u._debugSet({state:'done',mirror:'',percent:100,message:'已调起系统安装'}); out.done=window.__updPair();
      return out;`);
    assert(u46b.checking.go.t === '检查中…' && u46b.checking.go.t === u46b.checking.btn.t
      && u46b.checking.go.busy === 'true' && u46b.checking.go.busy === u46b.checking.btn.busy,
      '检查中两处按钮文案与忙碌态一致 ' + JSON.stringify({go:u46b.checking.go.t, busy:u46b.checking.go.busy}));
    assert(u46b.dl42.go.t === '下载中 42%' && u46b.dl42.go.t === u46b.dl42.btn.t
      && u46b.dl42.go.p === '42%' && u46b.dl42.go.p === u46b.dl42.btn.p
      && u46b.dl42.go.title === u46b.dl42.btn.title
      && u46b.dl42.go.bg === u46b.dl42.btn.bg && u46b.dl42.go.bs === u46b.dl42.btn.bs
      && u46b.dl42.go.color === u46b.dl42.btn.color && u46b.dl42.go.op === u46b.dl42.btn.op
      && u46b.dl68.go.t === '下载中 68%' && u46b.dl68.go.t === u46b.dl68.btn.t
      && u46b.dl68.go.p === '68%' && u46b.dl68.go.p === u46b.dl68.btn.p,
      '下载中两处按钮进度文案、百分比、底色填充与提示完全一致并同步递增 ' + JSON.stringify({t42:u46b.dl42.go.t, bs:u46b.dl42.go.bs, op:u46b.dl42.go.op, t68:u46b.dl68.go.t}));
    assert(u46b.ready.go.t === '继续安装' && u46b.ready.go.t === u46b.ready.btn.t
      && u46b.done.go.t === '检查更新' && u46b.done.go.t === u46b.done.btn.t,
      '待安装与完成后两处按钮文案仍完全一致 ' + JSON.stringify({ready:u46b.ready.go.t, done:u46b.done.go.t}));
    const click46 = await ev(`return (async()=>{
      const toasts=[]; const orig=window.__YS.U.toast; window.__YS.U.toast=m=>toasts.push(m);
      window.__YS.Updater._debugSet({state:'downloading',mirror:'测试镜像',percent:42,message:'正在下载更新…'});
      document.querySelector('#update-banner [data-upd="go"]').click();
      document.querySelector('#upd-check').click();
      window.__YS.U.toast=orig;
      return toasts;
    })()`);
    assert(click46.length === 2 && click46.every(m => m === '正在下载更新，请稍候'),
      '下载中点击两处更新按钮反馈一致（均提示「正在下载更新，请稍候」） ' + JSON.stringify(click46));
    if (process.env.SHOT) {
      await ev(`window.__YS.Updater._debugSet({state:'downloading',mirror:'测试镜像',percent:68,message:'正在下载更新…'}); window.scrollTo(0,0); return true;`);
      await takeShot('update-progress-banner');
      await ev(`document.querySelector('#upd-check').scrollIntoView({block:'center'}); return true;`);
      await takeShot('update-progress-settings');
    }
    await ev(`localStorage.setItem('signin_update_dismiss','9.9.9'); window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''}); return true;`);

    console.log('47. 下载完进入安装界面不切回：Activity 上下文 UI 线程拉起安装器，返回前台不重复安装');
    const java47 = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/club/yunyu/signin/SigninNativePlugin.java'), 'utf8');
    const install47 = java47.slice(java47.indexOf('private void install(File apk)'), java47.indexOf('private void runOnUi'));
    const view47 = install47.slice(install47.indexOf('Intent.ACTION_VIEW')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert(/runOnUi\(\(\) -> act\.startActivity\(/.test(view47) && !/FLAG_ACTIVITY_NEW_TASK/.test(view47)
      && /FLAG_GRANT_READ_URI_PERMISSION/.test(view47) && /getActivity\(\)/.test(install47),
      '原生安装器从 Activity 上下文在 UI 线程拉起，不加 FLAG_ACTIVITY_NEW_TASK（避免 singleTask 任务栈冲突切回本程序）');
    await ev(`localStorage.removeItem('signin_update_dismiss');
      window.__installerOpens=0; window.__installCalls=0;
      window.Capacitor={ isNativePlatform:()=>true, Plugins:{ SigninNative:{
        getVersion: async()=>({version:'2.13.3',code:36}), addListener: ()=>{},
        getDownloadProgress: async()=>({percent:100}), canInstall: async()=>({allowed:true}),
        installCached: async()=>{ window.__installCalls++; window.__installerOpens++; return {}; },
        downloadAndInstall: async()=>{ window.__installerOpens++; return {}; }
      }}};
      window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:'发现新版本 v9.9.9'},
        {version:'9.9.9',code:99,notes:'',apk:{name:'yunyu-signin-9.9.9.apk',size:33,sha256:'x'}});
      return true;`);
    await ev(`document.querySelector('#update-banner [data-upd="go"]').click(); return true;`);
    await wait(`window.__YS.Updater.getStatus().state === 'done' && window.__installerOpens === 1`, '点条幅「立即更新」：下载完成后仅拉起一次系统安装器', 40);
    await ev(`document.dispatchEvent(new Event('visibilitychange')); return true;`);
    await sleep(250);
    assert(await ev(`return window.__installerOpens === 1 && window.__installCalls === 0 && window.__YS.Updater.getStatus().state === 'done' && document.querySelector('#update-banner [data-upd="go"]').textContent === '检查更新'`),
      '安装器打开后回到本程序不重复拉起安装、不切回安装界面 ' + JSON.stringify({opens:1, installCalls:0}));
    await ev(`window.Capacitor.Plugins.SigninNative.downloadAndInstall = async()=>{ throw new Error('INSTALL_BLOCKED::未授权'); };
      window.__YS.Updater._debugSet({state:'available',mirror:'',percent:0,message:'发现新版本 v9.9.9'});
      document.querySelector('#update-banner [data-upd="go"]').click(); return true;`);
    await wait(`window.__YS.Updater.getStatus().state === 'ready-install'`, '未授权安装时停在 ready-install', 40);
    await ev(`document.dispatchEvent(new Event('visibilitychange')); return true;`);
    await wait(`window.__installCalls === 1`, '授权后从系统设置页返回仍自动续装一次', 40);
    assert(await ev(`return window.__installerOpens === 2 && window.__installCalls === 1`), '授权续装只拉起一次安装器，不循环 ' + JSON.stringify({opens:2, installCalls:1}));
    await ev(`delete window.Capacitor.Plugins.SigninNative; localStorage.setItem('signin_update_dismiss','9.9.9'); window.__YS.Updater._debugSet({state:'idle',mirror:'',percent:0,message:''}); return true;`);

    console.log('48. 出勤记录页「汇总」旁「存云盘」：随时覆盖存入共享盘');
    await ev(`window.SHARE_CONFIG = Object.assign({}, window.__shareCfg43 || { dav:'https://dav.jianguoyun.com/dav/yunyu-signin/', user:'tester@example.com', pass:'test-pass-abc' });
      window.__dav48 = { dir:true, files:{}, calls:[], fail:null, seq:0 };
      const b48 = window.__davB64, u48 = window.__davUnb64;
      window.SHARE.http = async o => {
        window.__dav48.calls.push({ method:o.method, url:o.url });
        const f = window.__dav48.fail;
        if (f && f.method === o.method) { if (f.status === 0) throw new Error('timeout'); return { status:f.status, headers:{}, bodyB64:'' }; }
        const file = decodeURIComponent(o.url.split('/').pop());
        if (o.method === 'PUT') { const bytes = u48(o.bodyB64); const v = ++window.__dav48.seq; window.__dav48.files[file] = { bytes, etag:'etag_'+v }; return { status:201, headers:{ etag:'etag_'+v }, bodyB64:'' }; }
        if (o.method === 'GET') { const r = window.__dav48.files[file]; return r ? { status:200, headers:{ etag:r.etag }, bodyB64:b48(r.bytes) } : { status:404, headers:{}, bodyB64:'' }; }
        if (o.method === 'DELETE') { delete window.__dav48.files[file]; return { status:204, headers:{}, bodyB64:'' }; }
        return { status:207, headers:{}, bodyB64:'' };
      };
      window.__prevActive48 = window.__YS.DB.state.ui.activeClassId;
      window.__YS.DB.state.ui.activeClassId = 'cls_t43';
      window.__YS.V.tab='stats'; window.__YS.V.statsTab='attendance'; window.__YS.V.sub=null; window.__YS.render();
      return true;`);
    await sleep(120);
    const b48 = await ev(`const head=document.querySelector('.stats-sec-head'); const sum=head&&head.querySelector('[data-act="att-profiles"]'); const sv=head&&head.querySelector('[data-act="share-store"]');
      const sr=sum&&sum.getBoundingClientRect(), vr=sv&&sv.getBoundingClientRect(), hr=head&&head.getBoundingClientRect();
      return {sum:sum&&sum.textContent.trim(), sv:sv&&sv.textContent.trim(), id:sv&&sv.dataset.id, title:sv&&sv.title,
        sameGroup:!!(sum&&sv&&sum.parentElement===sv.parentElement), sameRow:!!(sr&&vr)&&Math.abs((sr.top+sr.bottom)/2-(vr.top+vr.bottom)/2)<=4,
        rightAligned:!!(vr&&hr)&&vr.right>=hr.right-2};`);
    assert(b48.sum === '汇总' && b48.sv === '存云盘' && b48.id === 'cls_t43' && b48.sameGroup && b48.sameRow && b48.rightAligned && b48.title.includes('覆盖'),
      '出勤统计「汇总」按钮右侧紧邻新增「存云盘」按钮，同一行靠右且说明覆盖语义 ' + JSON.stringify(b48));
    if (process.env.SHOT) await takeShot('stats-share-store-btn');
    await ev(`return (async()=>{ const env = await window.SHARE.crypto.encrypt({schema:1,kind:'class',className:'旧快照',teacherName:'张明',rev:1,students:[],sessions:[],attendance:[]});
      window.__dav48.files['测试共享班_张明.dat'] = { bytes:new TextEncoder().encode(JSON.stringify(env)), etag:'etag_old' }; return true; })()`);
    await ev(`window.__dav48.calls=[]; document.querySelector('.stats-sec-head [data-act="share-store"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('已存入共享盘')`, '出勤页点「存云盘」存入成功', 40);
    const s48 = await ev(`return (async()=>{ const rec=window.__dav48.files['测试共享班_张明.dat'];
      let s=''; for(const b of rec.bytes) s+=String.fromCharCode(b);
      const snap=await window.SHARE.crypto.decrypt(JSON.parse(s));
      const btn=document.querySelector('.stats-sec-head [data-act="share-store"]');
      return {count:Object.keys(window.__dav48.files).length, rev:snap.rev, cls:snap.className, stu:snap.students.length, att:snap.attendance.length,
        calls:window.__dav48.calls.map(c=>c.method), btn:btn.textContent.trim(), disabled:!!btn.disabled, toast:document.querySelector('#toast-root').textContent}; })()`);
    assert(s48.count === 1 && s48.rev > 1 && s48.cls === '测试共享班' && s48.stu === 2 && s48.att === 4
      && s48.calls.includes('PUT') && s48.btn === '存云盘' && !s48.disabled,
      '「存云盘」覆盖同名文件（不新增副本），写入整班出勤快照且按钮恢复可点 ' + JSON.stringify(s48));
    await ev(`window.__dav48.fail={method:'PUT',status:500}; document.querySelector('.stats-sec-head [data-act="share-store"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('存入共享盘失败')`, '存云盘失败提示', 40);
    assert(await ev(`const btn=document.querySelector('.stats-sec-head [data-act="share-store"]'); return window.SHARE.info('cls_t43').dirty && btn.textContent.trim()==='存云盘' && !btn.disabled;`),
      '存入失败保留 dirty 并提示原因，按钮恢复可点以便重试');
    await ev(`window.__dav48.fail=null; window.__dav48.calls=[]; document.querySelector('.stats-sec-head [data-act="share-store"]').click(); return true;`);
    await wait(`document.querySelector('#toast-root').textContent.includes('已存入共享盘') && window.__dav48.calls.some(c=>c.method==='PUT')`, '失败后原地重试成功', 40);
    assert(await ev(`return !window.SHARE.info('cls_t43').dirty && window.SHARE.info('cls_t43').stored`), '重试成功后清除 dirty 并记录已存入');
    await ev(`(async()=>{ const S=window.__YS.DB.state;
      S.ui.activeClassId = (window.__prevActive48 && S.classes.some(c=>c.id===window.__prevActive48)) ? window.__prevActive48 : (S.classes[0]?S.classes[0].id:'');
      const ac=S.classes.find(c=>c.id===S.ui.activeClassId); S.ui.ojClassNo=ac?String(ac.ojClassNo||''):'';
      await window.__YS.DB.saveUi();
      window.SHARE.http = window.__origShareHttp; window.SHARE_CONFIG = null; window.__YS.V.tab='home'; window.__YS.render(); return true; })()`);

    /* 清理测试数据 + 恢复状态 */
    await ev(`return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      if (window.__origShareHttp) window.SHARE.http = window.__origShareHttp;
      for (const st of S.students.filter(x=>x.classId==='cls_t43')) await DB.del('students', st.id);
      for (const se of S.sessions.filter(x=>x.classId==='cls_t43')) await DB.del('sessions', se.id);
      for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t43'))) await DB.del('attendance', a.key);
      for (const pf of S.performance.filter(x=>String(x.sessionId).startsWith('ses_t43'))) await DB.del('performance', pf.key);
      for (const lg of S.audit.filter(x=>String(x.detail||'').includes('测试共享班'))) await DB.del('audit', lg.id);
      if (S.shareState.some(x=>x.classId==='cls_t43')) await DB.del('shareState','cls_t43');
      await DB.del('classes','cls_t43');
      for (const r of S.sharedClasses.slice()) await DB.del('sharedClasses', r.file);
      for (const key of ['shareDir','shareListAt']) { try { if (DB.metaOf) { const cur = await DB.metaOf(key); if (cur) await DB.put('meta', { key, value: key==='shareDir' ? { ready:0 } : 0 }); } } catch(_) {} }
      S.ui.activeClassId = (window.__prevActive43 && S.classes.some(c=>c.id===window.__prevActive43)) ? window.__prevActive43 : (S.classes[0]?S.classes[0].id:'');
      const ac = S.classes.find(c=>c.id===S.ui.activeClassId);
      S.ui.ojClassNo = ac ? String(ac.ojClassNo||'') : '';
      await DB.saveUi();
      window.SHARE_CONFIG = null;
      window.__dav = null;
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sharedFile=''; window.__YS.V.sharedMsg='';
      try { localStorage.removeItem('signin_shared_list_at'); } catch(_) {}
      window.__YS.render();
      return true;
    })()`);
    await sleep(160);

    console.log('49. 签到按钮两态 / 今日记录可删可恢复 / 历史只读与更正模式');
    await ev(`window.__auditBefore49 = new Set(window.__YS.DB.state.audit.map(x=>x.id)); return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      window.__prevActive49 = S.ui.activeClassId;
      await DB.put('classes', {id:'cls_t49', name:'按钮测试班', createdAt:Date.now()});
      await DB.put('students', {id:'st49a', classId:'cls_t49', name:'甲同学', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      await DB.put('students', {id:'st49b', classId:'cls_t49', name:'乙同学', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      await DB.put('students', {id:'st49c', classId:'cls_t49', name:'丙同学', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      S.ui.activeClassId='cls_t49'; await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.V.correctSid=''; window.__YS.render();
      return true;
    })()`);
    await sleep(150);
    const d49 = await ev(`const f=document.querySelector('.sign-card .sign-foot'); return {pill:document.querySelector('.status-pill')?.textContent, foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim())};`);
    assert(d49.pill === '未开始' && d49.foot.join(',') === '完成签到', '草稿签到页底栏只有「完成签到」 ' + JSON.stringify(d49));

    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t49'&&s.status==='in_progress')`, '点学生生成进行中课次', 60);
    const ip49 = await ev(`const sid=window.__YS.DB.state.sessions.find(s=>s.classId==='cls_t49'&&s.status==='in_progress').id; const f=document.querySelector('.sign-card .sign-foot'); return {sid, foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), rows:[...document.querySelectorAll('.recent-row .stu-row-main')].filter(m=>m.dataset.id===sid).length, hasShot:!!document.querySelector('.sign-foot [data-act="shot-session"]'), hasDel:!!document.querySelector('.sign-foot [data-act="del-session"]')};`);
    assert(ip49.foot.join(',') === '完成签到' && !ip49.hasShot && !ip49.hasDel && ip49.rows === 0, '进行中草稿底栏仍只有「完成签到」，不进最近课次列表 ' + JSON.stringify(ip49));

    await ev(`document.querySelector('.sign-foot [data-act="finish-panel"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-abandon]') && document.querySelector('.modal [data-ok]')`, '完成签到确认弹窗（含放弃入口）', 40);
    const fm49 = await ev(`const m=document.querySelector('.modal'); return {abandon:m.querySelector('[data-abandon]')?.textContent.trim()||'', ok:m.querySelector('[data-ok]')?.textContent.trim()||''};`);
    assert(fm49.abandon === '放弃本次点名' && fm49.ok === '确认完成', '完成签到确认弹窗提供「放弃本次点名」与「确认完成」 ' + JSON.stringify(fm49));
    await ev(`document.querySelector('.modal [data-abandon]').click(); return true;`);
    await wait(`document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('移入「最近删除」') && document.querySelector('.modal [data-yes]')`, '放弃本次点名二次确认', 40);
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`!window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t49') && document.querySelector('#toast-root').textContent.includes('已放弃本次点名')`, '确认放弃清空草稿', 60);
    await sleep(120);
    const ab49 = await ev(`const S=window.__YS.DB.state; const tr=S.trash.find(t=>t.classId==='cls_t49'); const f=document.querySelector('.sign-card .sign-foot'); const fold=document.querySelector('.trash-fold'); const row=fold&&fold.querySelector('.recent-row'); return {foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), sess:S.sessions.filter(s=>s.classId==='cls_t49').length, attLeft:tr?S.attendance.filter(a=>a.sessionId===tr.sessionId).length:-1, trN:S.trash.filter(t=>t.classId==='cls_t49').length, trAtt:tr?tr.attendance.length:-1, hasSess:tr?!!tr.session:false, trashRows:fold?fold.querySelectorAll('.recent-row').length:0, restoreTxt:row?row.querySelector('[data-act="trash-restore"]')?.textContent.trim():'', trashMeta:row?row.querySelector('.stu-meta')?.textContent:'', trashBadge:row?!!row.querySelector('.badge'):false, trashState:fold?fold.querySelector('summary .sf-state')?.textContent.trim():'', trashBefore:fold&&fold.querySelector('summary .sf-state')?getComputedStyle(fold.querySelector('summary .sf-state'),'::before').content:'', hint:fold?fold.querySelector('.fold-hint')?.textContent.trim():'', recentFold:[...document.querySelectorAll('.section-fold:not(.trash-fold) summary')].some(x=>x.textContent.includes('最近课次'))};`);
    assert(ab49.foot.join(',') === '完成签到' && ab49.sess === 0 && ab49.attLeft === 0 && ab49.trN === 1 && ab49.trAtt === 1 && ab49.hasSess && ab49.trashRows === 1 && ab49.restoreTxt === '恢复' && ab49.trashMeta.includes('删除') && !ab49.trashBadge && ab49.trashState === '1 条' && ab49.trashBefore.includes('展开') && ab49.trashBefore.includes('·') && ab49.hint.includes('7 天') && !ab49.recentFold, '放弃本次点名：草稿移入最近删除（标题右侧「展开 · 1 条」、内容顶部提示 7 天可恢复、行内无已删除徽标），底栏回到完成签到 ' + JSON.stringify(ab49));

    await ev(`document.querySelector('.trash-fold [data-act="trash-restore"]').click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t49'&&s.status==='in_progress') && window.__YS.DB.state.trash.filter(t=>t.classId==='cls_t49').length===0`, '从最近删除恢复草稿', 60);
    await sleep(120);
    const re49 = await ev(`const S=window.__YS.DB.state; const s=S.sessions.find(s=>s.classId==='cls_t49'); const f=document.querySelector('.sign-card .sign-foot'); return {status:s.status, att:S.attendance.filter(a=>a.sessionId===s.id).map(a=>a.status), foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), trashFold:!!document.querySelector('.trash-fold'), pill:document.querySelector('.status-pill')?.textContent};`);
    assert(re49.status === 'in_progress' && re49.att.join(',') === 'present' && re49.foot.join(',') === '完成签到' && !re49.trashFold && re49.pill === '进行中', '从最近删除恢复草稿：签到数据回来、回到进行中，底栏仍只有完成签到 ' + JSON.stringify(re49));

    await ev(`document.querySelector('.sign-foot [data-act="finish-panel"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-ok]')`, '完成签到确认弹窗', 40);
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t49'&&s.status==='finished') && document.querySelector('.sign-card.is-finished')`, '完成签到归档', 60);
    await sleep(120);
    const fin49 = await ev(`const f=document.querySelector('.sign-card .sign-foot'); const fold=document.querySelector('.section-fold:not(.trash-fold)'); const sum=fold.querySelector('summary'); const st=sum.querySelector('.sf-state'); const rows=[...fold.querySelectorAll('.recent-row')]; const todayRow=rows.find(r=>{const m=r.querySelector('.stu-row-main'); const s=m&&window.__YS.DB.sessionOf(m.dataset.id); return s&&s.classId==='cls_t49';}); const btns=[...f.querySelectorAll('.foot-btn')]; const side=todayRow?.querySelector('.stu-row-side'); return {foot:btns.map(b=>b.textContent.trim()), shot:btns[0]?.dataset.act||'', todayRow:!!todayRow, badge:todayRow?.querySelector('.badge')?.textContent||'', sideSt:side?.querySelector('.side-st')?.textContent||'', sideLines:side?side.children.length:0, sideDel:!!side?.querySelector('[data-act="del-session"]'), del:side?.querySelector('[data-act="del-session"]')?.textContent.trim()||'', delCount:rows.filter(r=>r.querySelector('[data-act="del-session"]')).length, foldTitle:sum.textContent.replace(/\\s+/g,' ').trim(), foldState:st?st.textContent.trim():'', foldBefore:st?getComputedStyle(st,'::before').content:'', foldOpen:fold.open};`);
    assert(fin49.foot.join(',') === '截图' && fin49.shot === 'shot-session' && fin49.todayRow && !fin49.badge && fin49.sideSt === '已完成' && fin49.sideLines === 2 && fin49.sideDel && fin49.del === '删除' && fin49.delCount === 1 && fin49.foldOpen && fin49.foldTitle.startsWith('最近课次') && /^\d+ 条$/.test(fin49.foldState) && fin49.foldBefore.includes('收起') && fin49.foldBefore.includes('·'), '完成签到后底栏只剩「截图」，最近课次标题右侧「收起 · N 条」，今日行右侧竖格两行：已完成 / 删除 ' + JSON.stringify(fin49));
    if (process.env.SHOT) { await ev(`window.scrollTo(0, document.body.scrollHeight); return true;`); await sleep(120); await takeShot('home-recent-today'); await ev(`window.scrollTo(0,0); return true;`); await sleep(80); }

    await ev(`document.querySelector('.section-fold:not(.trash-fold) .recent-row .stu-row-main').click(); return true;`);
    await wait(`window.__YS.V.sub==='session'`, '打开今日记录', 40);
    const tr49 = await ev(`const f=document.querySelector('.sign-card .sign-foot'); const v=document.querySelector('#view'); return {foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), ro:!!v.querySelector('.ro-tag'), del:!!v.querySelector('[data-act="del-session"]'), more:document.querySelectorAll('.stu-card-more').length};`);
    assert(tr49.foot.join(',') === '截图' && !tr49.ro && !tr49.del && tr49.more === 3, '今日记录详情：无只读标签、底栏仅截图（删除在列表），学生卡片可改签 ' + JSON.stringify(tr49));
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await sleep(150);

    await ev(`document.querySelector('.section-fold:not(.trash-fold) .recent-row [data-act="del-session"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]')`, '删除今日记录确认弹窗', 40);
    const dlg49 = await ev(`return document.querySelector('.modal').textContent`);
    assert(dlg49.includes('删除签到记录') && dlg49.includes('最近删除') && dlg49.includes('7 天'), '删除今日记录确认弹窗说明可在最近删除恢复（7 天）');
    await ev(`document.querySelector('.modal [data-no]').click(); return true;`);
    await sleep(100);
    assert(await ev(`return !!window.__YS.DB.state.sessions.find(s=>s.classId==='cls_t49') && window.__YS.DB.state.trash.filter(t=>t.classId==='cls_t49').length===0`), '取消删除保留记录、不写回收站');
    await ev(`document.querySelector('.section-fold:not(.trash-fold) .recent-row [data-act="del-session"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]')`, '再次删除确认', 40);
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`!window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t49') && window.__YS.DB.state.trash.filter(t=>t.classId==='cls_t49').length===1`, '删除今日记录移入最近删除', 60);
    await sleep(120);
    const del49 = await ev(`const S=window.__YS.DB.state; const tr=S.trash.find(t=>t.classId==='cls_t49'); const bk=window.__YS.DB.snapshot(); const f=document.querySelector('.sign-card .sign-foot'); return {sess:S.sessions.filter(s=>s.classId==='cls_t49').length, att:S.attendance.filter(a=>a.sessionId===tr.sessionId).length, trN:S.trash.filter(t=>t.classId==='cls_t49').length, trSess:tr.session.status, trAtt:tr.attendance.length, bkHasTrash:Object.prototype.hasOwnProperty.call(bk,'trash'), foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), trashFold:!!document.querySelector('.trash-fold'), restore:!!document.querySelector('.trash-fold [data-act="trash-restore"]')};`);
    assert(del49.sess === 0 && del49.att === 0 && del49.trN === 1 && del49.trSess === 'finished' && del49.trAtt === 1 && !del49.bkHasTrash && del49.foot.join(',') === '完成签到' && del49.trashFold && del49.restore, '删除今日记录：记录/签到移除、完整快照进入最近删除（备份不含 trash），底栏回到「完成签到」 ' + JSON.stringify(del49));
    if (process.env.SHOT) { await ev(`window.scrollTo(0, document.body.scrollHeight); return true;`); await sleep(120); await takeShot('home-trash-fold'); await ev(`window.scrollTo(0,0); return true;`); await sleep(80); }
    await ev(`document.querySelector('.trash-fold [data-act="trash-restore"]').click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t49'&&s.status==='finished') && window.__YS.DB.state.trash.filter(t=>t.classId==='cls_t49').length===0`, '恢复今日记录', 60);
    await sleep(120);
    assert(await ev(`const S=window.__YS.DB.state; const s=S.sessions.find(s=>s.classId==='cls_t49'); const row=[...document.querySelectorAll('.section-fold:not(.trash-fold) .recent-row')].find(r=>r.querySelector('.stu-row-main')?.dataset.id===s.id); return s.status==='finished' && S.attendance.filter(a=>a.sessionId===s.id).length===1 && !!row && !!row.querySelector('[data-act="del-session"]') && !document.querySelector('.trash-fold') && document.querySelector('.sign-foot .foot-btn')?.textContent.trim()==='截图';`), '从最近删除恢复今日记录：回到已完成状态与列表今日行，底栏恢复「截图」');

    /* 造一条历史记录（早于今天）：默认只读；数据层拦截；更正模式长按解锁并留痕 */
    const oldDate49 = await ev(`const d=new Date(Date.now()-2*86400000); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');`);
    await ev(`return (async()=>{ const DB=window.__YS.DB;
      const h={ id:'ses_t49_old', classId:'cls_t49', course:'历史只读课', date:'${oldDate49}', startTime:'09:00', endTime:'10:00', room:'', teacherName:'张明', status:'finished', startedAt:1, finishedAt:2, rosterSnapshot:['st49a','st49b','st49c'], unmarkedPolicy:'' };
      await DB.put('sessions', h);
      await DB.put('attendance', { key:'ses_t49_old:st49a', sessionId:'ses_t49_old', studentId:'st49a', status:'present', markType:'normal', markedAt:1, lateMinutes:'', leaveType:'', leaveReason:'', recorder:'张明', modifiedAt:1 });
      await DB.put('attendance', { key:'ses_t49_old:st49b', sessionId:'ses_t49_old', studentId:'st49b', status:'leave', markType:'normal', markedAt:1, lateMinutes:'', leaveType:'事假', leaveReason:'家里有事', recorder:'张明', modifiedAt:1 });
      await DB.put('performance', { key:'ses_t49_old:st49a', sessionId:'ses_t49_old', studentId:'st49a', tags:['积极发言'], score:'92', comment:'不错', updatedAt:1 });
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.render(); return true; })()`);
    await sleep(150);
    const list49 = await ev(`const rows=[...document.querySelectorAll('.section-fold:not(.trash-fold) .recent-row')]; const hr=rows.find(r=>r.querySelector('.stu-row-main')?.dataset.id==='ses_t49_old'); const todayRow=rows.find(r=>{const s=window.__YS.DB.sessionOf(r.querySelector('.stu-row-main')?.dataset.id); return s&&s.date===window.__YS.U.today();}); const hs=hr.querySelector('.stu-row-side'); return {locked:window.__YS.sessionLocked(window.__YS.DB.sessionOf('ses_t49_old')), todayLocked:window.__YS.sessionLocked(window.__YS.DB.sessionOf(todayRow.querySelector('.stu-row-main').dataset.id)), histDel:!!hr.querySelector('[data-act="del-session"]'), histBadge:hs?.querySelector('.side-st')?.textContent, histLines:hs?hs.children.length:0, histRawBadge:!!hr.querySelector('.badge'), todayDel:!!todayRow.querySelector('.stu-row-side [data-act="del-session"]')};`);
    assert(list49.locked && !list49.todayLocked && !list49.histDel && list49.histBadge === '已完成' && list49.histLines === 1 && !list49.histRawBadge && list49.todayDel, '列表只给今日记录删除入口，历史记录只读无删除（同位置单行「已完成」），今日行右侧两行含删除 ' + JSON.stringify(list49));

    await ev(`document.querySelector('.section-fold:not(.trash-fold) .recent-row .stu-row-main[data-id="ses_t49_old"]').click(); return true;`);
    await wait(`window.__YS.V.sub==='session' && window.__YS.V.sid==='ses_t49_old'`, '打开历史记录详情', 40);
    const ro49 = await ev(`const f=document.querySelector('.sign-card .sign-foot'); const v=document.querySelector('#view'); return {roTag:v.querySelector('.ro-tag')?.textContent||'', foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), del:!!v.querySelector('[data-act="del-session"]'), more:v.querySelectorAll('.stu-card-more').length, hint:v.querySelector('.sign-hint')?.textContent||''};`);
    assert(ro49.roTag === '历史 · 只读' && ro49.foot.join(',') === '截图,更正' && !ro49.del && ro49.more === 0 && ro49.hint.includes('历史记录只读'), '历史记录详情：标「历史 · 只读」，底栏只有截图与更正，无删除/无状态三点 ' + JSON.stringify(ro49));
    await takeShot('record-history-readonly');
    const guard49 = await ev(`return (async()=>{ const Y=window.__YS, DB=Y.DB; const before=JSON.stringify(DB.attOf('ses_t49_old','st49a')); Y.setStatus('ses_t49_old','st49a','leave'); await new Promise(r=>setTimeout(r,80)); const after=JSON.stringify(DB.attOf('ses_t49_old','st49a')); const delRet=await Y.deleteSession('ses_t49_old'); return {same:before===after, toast:document.querySelector('#toast-root').textContent, delRet:delRet===null, still:!!DB.sessionOf('ses_t49_old')}; })()`);
    assert(guard49.same && guard49.toast.includes('历史记录只读') && guard49.delRet && guard49.still, '数据层同样拦截历史记录：直接改状态被拒绝、删除返回空 ' + JSON.stringify(guard49));

    await ev(`document.querySelector('.sign-foot [data-act="correct-unlock"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-hold]') && document.querySelector('.modal').textContent.includes('更正历史记录')`, '更正确认弹窗（按住解锁）', 40);
    const hold49a = await ev(`const m=document.querySelector('.modal'); const b=m.querySelector('[data-hold]'); b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true})); return {txt:b.textContent.trim(), cls:b.className};`);
    await sleep(300);
    const hold49b = await ev(`const b=document.querySelector('.modal [data-hold]'); b.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); return {txt:b.textContent.trim(), cls:b.className, still:!!document.querySelector('.modal'), correct:window.__YS.V.correctSid};`);
    assert(hold49a.txt.includes('继续按住') && hold49a.cls.includes('holding') && hold49b.txt === '按住 1.5 秒解锁' && hold49b.still && !hold49b.correct, '更正解锁需按住 1.5 秒：提前松手不生效并恢复提示 ' + JSON.stringify({a:hold49a.txt, b:hold49b.txt, still:hold49b.still}));
    await ev(`document.querySelector('.modal [data-hold]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true})); return true;`);
    await wait(`window.__YS.V.correctSid==='ses_t49_old' && !document.querySelector('.modal') && !!document.querySelector('.correct-banner')`, '按住 1.5 秒进入更正模式', 80);
    await sleep(100);
    const corr49 = await ev(`const v=document.querySelector('#view'); const f=document.querySelector('.sign-card .sign-foot'); return {banner:v.querySelector('.correct-banner')?.textContent||'', tag:v.querySelector('.ro-tag.warn')?.textContent||'', foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), more:v.querySelectorAll('.stu-card-more').length, hint:v.querySelector('.sign-hint')?.textContent||''};`);
    assert(corr49.banner.includes('更正模式') && corr49.banner.includes('留痕') && corr49.tag === '更正模式' && corr49.foot.join(',') === '截图,退出更正' && corr49.more === 3 && corr49.hint.includes('更正模式'), '更正模式：顶部警示条 + 标签「更正模式」+ 底栏「退出更正」，学生卡片恢复可操作 ' + JSON.stringify(corr49));
    await takeShot('record-correct-mode');

    await ev(`document.querySelector('#view [data-act="status-menu"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-st="late"]')`, '更正模式下状态菜单', 40);
    await ev(`document.querySelector('.modal [data-st="late"]').click(); return true;`);
    await wait(`window.__YS.DB.attOf('ses_t49_old','st49a')?.status === 'late' && !!window.__YS.DB.attOf('ses_t49_old','st49a')?.correctedAt`, '更正签到状态（到课→迟到）', 60);
    await sleep(120);
    const cAtt49 = await ev(`const a=window.__YS.DB.attOf('ses_t49_old','st49a'); return {st:a.status, at:!!a.correctedAt, by:a.correctedBy||'', teacher:window.__YS.DB.state.settings.teacherName||'', log:window.__YS.DB.state.audit.filter(l=>l.action==='更正签到').map(l=>l.detail), tag:document.querySelector('#view .ro-tag.corrected')?.textContent||''};`);
    assert(cAtt49.st === 'late' && cAtt49.at && cAtt49.by === cAtt49.teacher && cAtt49.teacher && cAtt49.log.some(d=>d.includes('历史更正') && d.includes('甲同学')) && cAtt49.tag === '已更正 1 处', '更正签到写入 correctedAt/correctedBy 与操作日志「更正签到」，页面标注已更正 1 处 ' + JSON.stringify({st:cAtt49.st, by:cAtt49.by, tag:cAtt49.tag}));

    await ev(`document.querySelector('#view [data-act="tap-student"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal [data-tag]')`, '更正模式下点卡片可编辑表现', 40);
    await ev(`const m=document.querySelector('.modal'); const tags=[...m.querySelectorAll('[data-tag]')]; const t=tags.find(b=>b.textContent.trim()==='认真听讲'); if(t) t.click(); m.querySelector('[data-score]').value='96'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.perfOf('ses_t49_old','st49a')?.score === '96' && !!window.__YS.DB.perfOf('ses_t49_old','st49a')?.correctedAt`, '更正课堂表现', 60);
    await sleep(120);
    const cPerf49 = await ev(`const p=window.__YS.DB.perfOf('ses_t49_old','st49a'); return {tags:p.tags, score:p.score, at:!!p.correctedAt, log:window.__YS.DB.state.audit.filter(l=>l.action==='更正课堂表现').length, tag:document.querySelector('#view .ro-tag.corrected')?.textContent||''};`);
    assert(cPerf49.tags.includes('积极发言') && cPerf49.tags.includes('认真听讲') && cPerf49.score === '96' && cPerf49.at && cPerf49.log === 1 && cPerf49.tag === '已更正 2 处', '更正课堂表现写入 correctedAt 与日志，页面累计标注已更正 2 处 ' + JSON.stringify({tags:cPerf49.tags, tag:cPerf49.tag}));

    await ev(`document.querySelector('.sign-foot [data-act="correct-exit"]').click(); return true;`);
    await wait(`!window.__YS.V.correctSid && !document.querySelector('.correct-banner')`, '退出更正模式', 40);
    await sleep(100);
    const exit49 = await ev(`const v=document.querySelector('#view'); const f=document.querySelector('.sign-card .sign-foot'); return {roTag:v.querySelector('.ro-tag')?.textContent||'', corrected:v.querySelector('.ro-tag.corrected')?.textContent||'', foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), more:v.querySelectorAll('.stu-card-more').length, st:window.__YS.DB.attOf('ses_t49_old','st49a').status};`);
    assert(exit49.roTag === '历史 · 只读' && exit49.corrected === '已更正 2 处' && exit49.foot.join(',') === '截图,更正' && exit49.more === 0 && exit49.st === 'late', '退出更正恢复只读（改动保留并显示已更正 2 处） ' + JSON.stringify(exit49));

    await ev(`document.querySelector('#view [data-act="tap-student"]').click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal').textContent.includes('历史只读')`, '更正后只读档案', 40);
    const ro49b = await ev(`const m=document.querySelector('.modal'); return {badge:m.querySelector('.perf-sbadge')?.textContent.trim()||'', score:m.querySelector('[data-score]')?.value||'', scoreDis:!!m.querySelector('[data-score]')?.disabled, tags:[...m.querySelectorAll('.perf-tags .chip.active')].map(x=>x.textContent.trim()), noEdit:!m.querySelector('[data-ok]') && !m.querySelector('[data-tag]'), sec:m.querySelector('.perf-sec-hd .muted')?.textContent||''};`);
    assert(ro49b.badge === '迟到' && ro49b.score === '96' && ro49b.scoreDis && ro49b.tags.includes('认真听讲') && ro49b.noEdit && ro49b.sec.includes('已更正'), '只读档案展示更正后的状态/分数/标签且不可编辑，标注已更正 ' + JSON.stringify(ro49b));
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(100);
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await sleep(150);

    /* 过去未完成的旧草稿：不阻塞今天；作为只读历史列出，不显示删除 */
    await ev(`return (async()=>{ const DB=window.__YS.DB, S=DB.state; const d=new Date(Date.now()-86400000); const y=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
      await DB.put('classes', {id:'cls_t49b', name:'历史测试班', createdAt:Date.now()});
      await DB.put('students', {id:'st49b1', classId:'cls_t49b', name:'旧草稿同学', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      const x={ id:'ses_t49p', classId:'cls_t49b', course:'昨天草稿课', date:y, startTime:'09:00', endTime:'', room:'', teacherName:'张明', status:'in_progress', startedAt:1, finishedAt:0, rosterSnapshot:['st49b1'], unmarkedPolicy:'' };
      await DB.put('sessions', x);
      S.ui.activeClassId='cls_t49b'; await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.V.correctSid=''; window.__YS.render(); return true; })()`);
    await sleep(150);
    const pd49 = await ev(`const v=document.querySelector('.sign-card'); const rows=[...document.querySelectorAll('.section-fold:not(.trash-fold) .recent-row')]; const row=rows.find(r=>r.querySelector('.stu-row-main')?.dataset.id==='ses_t49p'); return {pill:v.querySelector('.status-pill')?.textContent||'', foot:[...v.querySelectorAll('.sign-foot .foot-btn')].map(b=>b.textContent.trim()), row:!!row, badge:row?.querySelector('.stu-row-side .side-st')?.textContent||'', warnCls:row?.querySelector('.stu-row-side .side-st')?.classList.contains('warn')||false, del:!!row?.querySelector('[data-act="del-session"]'), locked:window.__YS.sessionLocked(window.__YS.DB.sessionOf('ses_t49p'))};`);
    assert(pd49.pill === '未开始' && pd49.foot.join(',') === '完成签到' && pd49.row && pd49.badge === '未完成' && pd49.warnCls && !pd49.del && pd49.locked, '昨天的未完成草稿不阻塞今天：首页正常显示未开始草稿，旧草稿在列表标「未完成」只读且无删除 ' + JSON.stringify(pd49));
    await ev(`document.querySelector('.recent-row .stu-row-main[data-id="ses_t49p"]').click(); return true;`);
    await wait(`window.__YS.V.sub==='session' && window.__YS.V.sid==='ses_t49p'`, '打开过去未完成草稿', 40);
    const pv49 = await ev(`const f=document.querySelector('.sign-card .sign-foot'); const v=document.querySelector('#view'); return {roTag:v.querySelector('.ro-tag')?.textContent||'', foot:[...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim()), finish:!!f.querySelector('[data-act="finish-panel"]')};`);
    assert(pv49.roTag === '历史 · 只读' && pv49.foot.join(',') === '截图,更正' && !pv49.finish, '过去的未完成草稿同样只读：底栏只有截图与更正，不提供直接完成签到 ' + JSON.stringify(pv49));
    await ev(`window.__YS.V.correctSid='ses_t49p'; window.__YS.render(); return true;`);
    await sleep(100);
    const pv49b = await ev(`const f=document.querySelector('.sign-card .sign-foot'); return [...f.querySelectorAll('.foot-btn')].map(b=>b.textContent.trim());`);
    assert(pv49b.join(',') === '截图,完成签到,退出更正', '更正模式下过去的未完成课次可补做「完成签到」 ' + JSON.stringify(pv49b));
    /* 更正模式下补做「完成签到」：课次级更正也计入「已更正 N 处」 */
    await ev(`document.querySelector('.sign-foot [data-act="finish-panel"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-ok]') && document.querySelector('.modal').textContent.includes('完成点名确认')`, '更正模式下完成历史课次确认', 40);
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.sessionOf('ses_t49p')?.status === 'finished' && !!window.__YS.DB.sessionOf('ses_t49p')?.correctedAt`, '更正完成历史课次并留痕', 60);
    await sleep(120);
    const cf49 = await ev(`const s=window.__YS.DB.sessionOf('ses_t49p'); const v=document.querySelector('#view'); return {status:s.status, at:!!s.correctedAt, log:window.__YS.DB.state.audit.some(a=>a.action==='更正完成点名'&&String(a.detail||'').includes('历史更正')), tag:v.querySelector('.ro-tag.corrected')?.textContent||'', banner:!!v.querySelector('.correct-banner')};`);
    assert(cf49.status === 'finished' && cf49.at && cf49.log && cf49.tag === '已更正 1 处' && cf49.banner, '更正模式下补做「完成签到」写入课次级更正标记，界面立即显示「已更正 1 处」 ' + JSON.stringify(cf49));
    await ev(`document.querySelector('.sign-foot [data-act="correct-exit"]').click(); return true;`);
    await wait(`!window.__YS.V.correctSid && !document.querySelector('.correct-banner')`, '退出更正模式（课次级更正后）', 40);
    await sleep(100);
    const cf49e = await ev(`const v=document.querySelector('#view'); return {roTag:v.querySelector('.ro-tag')?.textContent||'', corrected:v.querySelector('.ro-tag.corrected')?.textContent||''};`);
    assert(cf49e.roTag === '历史 · 只读' && cf49e.corrected === '已更正 1 处', '退出更正后历史课次仍保留「已更正 1 处」标记 ' + JSON.stringify(cf49e));

    /* 清理第 49 组数据 */
    await ev(`return (async()=>{ const DB=window.__YS.DB, S=DB.state;
      const before=window.__auditBefore49||new Set();
      for (const s of S.students.filter(x=>x.classId==='cls_t49'||x.classId==='cls_t49b')) await DB.del('students', s.id);
      for (const se of S.sessions.filter(x=>x.classId==='cls_t49'||x.classId==='cls_t49b')) await DB.del('sessions', se.id);
      for (const a of S.attendance.filter(x=>String(x.sessionId).startsWith('ses_t49')).slice()) await DB.del('attendance', a.key);
      for (const p of S.performance.filter(x=>String(x.sessionId).startsWith('ses_t49')).slice()) await DB.del('performance', p.key);
      for (const t of S.trash.filter(x=>x.classId==='cls_t49'||x.classId==='cls_t49b').slice()) await DB.del('trash', t.id);
      for (const lg of S.audit.filter(x=>!before.has(x.id)).slice()) await DB.del('audit', lg.id);
      await DB.del('classes','cls_t49'); await DB.del('classes','cls_t49b');
      S.ui.activeClassId = (window.__prevActive49 && S.classes.some(c=>c.id===window.__prevActive49)) ? window.__prevActive49 : (S.classes[0]?S.classes[0].id:'');
      const ac=S.classes.find(c=>c.id===S.ui.activeClassId); S.ui.ojClassNo = ac?String(ac.ojClassNo||''):'';
      await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.V.correctSid=''; window.__YS.V.filter='all'; window.__YS.V.q='';
      window.__YS.render(); return true; })()`);
    await sleep(150);

    console.log('50. 自测修复：表现草稿保留 / 搜索输入法组合 / 日期固定今天 / 学生软删除 / 双击防抖');
    await ev(`window.__auditBefore50 = new Set(window.__YS.DB.state.audit.map(x=>x.id)); return (async()=>{
      const DB=window.__YS.DB, S=DB.state;
      window.__prevActive50 = S.ui.activeClassId;
      await DB.put('classes', {id:'cls_t50', name:'自测修复班', createdAt:Date.now()});
      await DB.put('students', {id:'st50a', classId:'cls_t50', name:'王小明', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      await DB.put('students', {id:'st50b', classId:'cls_t50', name:'李小红', ojAccount:'li50', gender:'', phone:'', guardian:'', note:''});
      await DB.put('students', {id:'st50c', classId:'cls_t50', name:'赵小刚', ojAccount:'', gender:'', phone:'', guardian:'', note:''});
      S.ui.activeClassId='cls_t50'; await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.V.correctSid=''; window.__YS.V.filter='all'; window.__YS.V.q=''; window.__YS.V.stuQ='';
      window.__YS.render(); return true;
    })()`);
    await sleep(150);

    /* 3) 日期固定今天：只读 + min/max，且创建时强制使用今天 */
    await ev(`document.querySelector('.course-fold').open = true; return true;`);
    await sleep(100);
    if (process.env.SHOT) { await ev(`document.querySelector('.course-fold').scrollIntoView({ block: 'center' }); return true;`); await sleep(120); await takeShot('course-fold-locked'); await ev(`window.scrollTo(0, 0); return true;`); await sleep(80); }
    const dt50 = await ev(`const d=document.querySelector('#ss-date'); return {val:d?.value, min:d?.min, max:d?.max, ro:!!d?.readOnly, pe:d?getComputedStyle(d).pointerEvents:'', note:d?.closest('div')?.querySelector('.label-note')?.textContent||'', fold:document.querySelector('.course-fold summary')?.textContent||'', today:window.__YS.U.today()};`);
    assert(dt50.val === dt50.today && dt50.min === dt50.today && dt50.max === dt50.today && dt50.ro && dt50.pe === 'none' && dt50.note === '固定今天' && dt50.fold.includes('固定今天'), '课次设置日期锁定为今天：只读、不可点击、标注固定今天 ' + JSON.stringify(dt50));

    /* 2) 搜索框：中文输入法组合期间不重渲染，组合结束后再筛选 */
    await ev(`const el=document.querySelector('#ss-q'); window.__el50=el; el.focus(); el.value='wang'; el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''})); el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'wang'})); return true;`);
    const imeA = await ev(`return {same: window.__el50 === document.querySelector('#ss-q') && document.querySelector('#ss-q').isConnected, val: document.querySelector('#ss-q').value, q: window.__YS.V.q, cards: document.querySelectorAll('.stu-card').length};`);
    assert(imeA.same && imeA.val === 'wang' && imeA.q === '' && imeA.cards === 3, '搜索框拼音组合期间不重渲染：输入框未被替换、列表保持不动 ' + JSON.stringify(imeA));
    await ev(`const el=window.__el50; el.value='王'; el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'王'})); return true;`);
    await sleep(90);
    const imeB = await ev(`return {q: window.__YS.V.q, val: document.querySelector('#ss-q')?.value, names:[...document.querySelectorAll('.stu-card .stu-name')].map(x=>x.textContent.trim())};`);
    assert(imeB.q === '王' && imeB.val === '王' && imeB.names.join(',') === '王小明', '输入法选词上屏后按最终文字筛选（不再出现 wang王） ' + JSON.stringify(imeB));
    await ev(`const el=document.querySelector('#ss-q'); el.value=''; el.dispatchEvent(new InputEvent('input',{bubbles:true,data:''})); return true;`);
    await sleep(120);
    assert(await ev(`return document.querySelectorAll('.stu-card').length === 3 && window.__YS.V.q === ''`), '清空搜索恢复全部学生');

    /* 3) + 双击防抖：即便日期被脚本篡改，也只会创建今天的课次；快速连点同一张卡不会建课后立刻取消 */
    await ev(`const d=document.querySelector('#ss-date'); d.removeAttribute('readonly'); d.value='2020-01-01'; const c=document.querySelectorAll('[data-act="tap-student"]')[0]; c.click(); c.click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t50'&&s.status==='in_progress') && document.querySelector('.status-pill')?.textContent === '进行中'`, '点卡创建今天课次', 60);
    await sleep(220);
    const dc50 = await ev(`const DB=window.__YS.DB, S=DB.state; const ss=S.sessions.filter(s=>s.classId==='cls_t50'); const s=ss[0]; const logs=S.audit.filter(l=>!window.__auditBefore50.has(l.id)).map(l=>l.action); return {n:ss.length, dates:ss.map(x=>x.date), today:window.__YS.U.today(), st:DB.attOf(s.id,'st50a')?.status, modN:logs.filter(x=>x==='修改签到').length, logs, presentCards:document.querySelectorAll('.stu-card.present').length};`);
    assert(dc50.n === 1 && dc50.dates[0] === dc50.today && dc50.st === 'present' && dc50.modN === 1 && dc50.presentCards === 1, '篡改日期文本框无效（仍记在今天），快速双击同一张卡只记一次到课（仅 1 条修改签到，无二次取消） ' + JSON.stringify(dc50));

    /* 收尾：另一人记到课、一人请假，完成签到 */
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[1].click(); return true;`);
    await sleep(250);
    await ev(`window.__YS.setStatus(window.__YS.V.sid, 'st50c', 'leave', {leaveType:'事假', markType:'manual'}); return true;`);
    await sleep(120);
    await ev(`document.querySelector('.sign-foot [data-act="finish-panel"]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-ok]') && document.querySelector('.modal').textContent.includes('完成点名确认')`, '完成签到确认', 40);
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.state.sessions.some(s=>s.classId==='cls_t50'&&s.status==='finished') && !!document.querySelector('.sign-card.is-finished')`, '今日课次完成', 60);
    await sleep(150);
    await ev(`window.__sid50 = window.__YS.DB.state.sessions.find(s=>s.classId==='cls_t50'&&s.status==='finished').id; return true;`);

    /* 1) 表现弹窗草稿保留：快速编辑取消/保存、请假取消/确定后都回到表现弹窗并保留未保存草稿 */
    await ev(`document.querySelectorAll('[data-act="tap-student"]')[0].click(); return true;`);
    await wait(`document.querySelector('.modal .perf-head') && document.querySelector('.modal [data-tag]')`, '完成后打开表现弹窗', 40);
    await ev(`const m=document.querySelector('.modal'); const t=[...m.querySelectorAll('[data-tag]')].find(b=>b.textContent.trim()==='积极发言'); if(t) t.click(); m.querySelector('[data-score]').value='85'; m.querySelector('[data-comment]').value='草稿评语'; return true;`);
    await ev(`document.querySelector('.modal [data-quick-edit]').click(); return true;`);
    await wait(`document.querySelector('#qf-phone') && document.querySelector('.modal').textContent.includes('编辑学生信息')`, '快速编辑弹窗', 40);
    await ev(`document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(120);
    const dr50a = await ev(`const m=document.querySelector('.modal'); const DB=window.__YS.DB; return {perf:!!m?.querySelector('.perf-card'), tag:[...m.querySelectorAll('[data-tag].active')].map(b=>b.textContent.trim()), score:m.querySelector('[data-score]')?.value, comment:m.querySelector('[data-comment]')?.value, saved:!!DB.perfOf(window.__sid50,'st50a')};`);
    assert(dr50a.perf && dr50a.tag.join(',') === '积极发言' && dr50a.score === '85' && dr50a.comment === '草稿评语' && !dr50a.saved, '快速编辑点「取消」回到表现弹窗且未保存草稿仍保留 ' + JSON.stringify(dr50a));

    await ev(`document.querySelector('.modal [data-quick-edit]').click(); return true;`);
    await wait(`document.querySelector('#qf-phone')`, '快速编辑弹窗（保存）', 40);
    await ev(`document.querySelector('#qf-phone').value='13800001234'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.state.students.find(s=>s.id==='st50a')?.phone === '13800001234' && !!document.querySelector('.modal .perf-card')`, '快速编辑保存并回到表现弹窗', 60);
    await sleep(120);
    const dr50b = await ev(`const m=document.querySelector('.modal'); const pi=m.querySelector('.perf-info'); const DB=window.__YS.DB; return {tag:[...m.querySelectorAll('[data-tag].active')].map(b=>b.textContent.trim()), score:m.querySelector('[data-score]')?.value, comment:m.querySelector('[data-comment]')?.value, saved:!!DB.perfOf(window.__sid50,'st50a'), info:pi?pi.textContent.replace(/\\s+/g,' '):''};`);
    assert(dr50b.tag.join(',') === '积极发言' && dr50b.score === '85' && dr50b.comment === '草稿评语' && !dr50b.saved && (dr50b.info.includes('13800001234') || dr50b.info.includes('138****1234')), '快速编辑保存后回到表现弹窗：电话已更新、未保存草稿仍保留 ' + JSON.stringify(dr50b));

    await ev(`document.querySelector('.modal .perf-more').click(); return true;`);
    await sleep(100);
    await ev(`document.querySelector('.modal [data-perf-st="leave"]').click(); return true;`);
    await wait(`document.querySelector('#lv-type') && document.querySelector('#lv-reason')`, '请假弹窗', 40);
    await ev(`document.querySelector('#lv-reason').value='发烧'; document.querySelector('.modal [data-close]').click(); return true;`);
    await sleep(120);
    const dr50c = await ev(`const m=document.querySelector('.modal'); const DB=window.__YS.DB; return {perf:!!m?.querySelector('.perf-card'), tag:[...m.querySelectorAll('[data-tag].active')].map(b=>b.textContent.trim()), score:m.querySelector('[data-score]')?.value, comment:m.querySelector('[data-comment]')?.value, badge:m.querySelector('.perf-sbadge')?.textContent.trim(), att:DB.attOf(window.__sid50,'st50a')?.status};`);
    assert(dr50c.perf && dr50c.tag.join(',') === '积极发言' && dr50c.score === '85' && dr50c.comment === '草稿评语' && dr50c.badge === '到课' && dr50c.att === 'present', '表现弹窗 ⋯→请假→取消：回到表现弹窗，草稿保留、签到状态不变 ' + JSON.stringify(dr50c));

    await ev(`document.querySelector('.modal .perf-more').click(); return true;`);
    await sleep(100);
    await ev(`document.querySelector('.modal [data-perf-st="leave"]').click(); return true;`);
    await wait(`document.querySelector('#lv-type')`, '请假弹窗（确定）', 40);
    await ev(`document.querySelector('#lv-reason').value='发烧'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.attOf(window.__sid50,'st50a')?.status === 'leave' && !!document.querySelector('.modal .perf-card')`, '登记请假并回到表现弹窗', 60);
    await sleep(120);
    const dr50d = await ev(`const m=document.querySelector('.modal'); const DB=window.__YS.DB; return {perf:!!m?.querySelector('.perf-card'), tag:[...m.querySelectorAll('[data-tag].active')].map(b=>b.textContent.trim()), score:m.querySelector('[data-score]')?.value, comment:m.querySelector('[data-comment]')?.value, badge:m.querySelector('.perf-sbadge')?.textContent.trim(), att:DB.attOf(window.__sid50,'st50a')?.status, reason:DB.attOf(window.__sid50,'st50a')?.leaveReason};`);
    assert(dr50d.perf && dr50d.tag.join(',') === '积极发言' && dr50d.score === '85' && dr50d.comment === '草稿评语' && dr50d.badge === '请假' && dr50d.att === 'leave' && dr50d.reason === '发烧', '表现弹窗 ⋯→请假→确定：登记请假后回到表现弹窗，草稿保留、状态更新为请假 ' + JSON.stringify(dr50d));
    await ev(`document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.__YS.DB.perfOf(window.__sid50,'st50a')?.score === '85' && !document.querySelector('.modal')`, '保存表现', 40);
    await sleep(120);
    /* 把王小明改回「到课」：后续软删除用例中为 已到 2（王小明、李小红）+ 请假 1（赵小刚） */
    await ev(`window.__YS.setStatus(window.__sid50, 'st50a', 'present', {markType:'manual'}); return true;`);
    await sleep(120);

    /* 4) 软删除：历史与已完成课次仍显示该生、统计/卡片/最近课次一致、签到表导出不漏人、OJ 同账号再出现自动恢复 */
    await ev(`window.__openSettings(); return true;`);
    await sleep(150);
    await ev(`document.querySelector('#view [data-act="open-students"]').click(); return true;`);
    await wait(`window.__YS.V.sub === 'students' && !!document.querySelector('.roster-grid')`, '学生档案子页', 40);
    await ev(`document.querySelector('.roster-grid [data-act="edit-student"][data-id="st50b"]').click(); return true;`);
    await wait(`document.querySelector('#f-name') && document.querySelector('.modal [data-del-student]')`, '编辑李小红档案', 40);
    await ev(`document.querySelector('.modal [data-del-student]').click(); return true;`);
    await wait(`document.querySelector('.modal [data-yes]')`, '删除学生确认', 40);
    const dlTxt50 = await ev(`return document.querySelector('.modal').textContent`);
    assert(dlTxt50.includes('删除该学生') && dlTxt50.includes('仍保留') && dlTxt50.includes('自动恢复'), '删除学生确认弹窗说明历史记录保留、OJ 同账号重新出现可自动恢复');
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`window.__YS.DB.state.students.find(s=>s.id==='st50b')?.removed === 1 && !document.querySelector('.modal')`, '软删除学生', 40);
    await sleep(150);
    const sd50b = await ev(`return {cards:document.querySelectorAll('.roster-grid .stu-card').length, has:!!document.querySelector('.roster-grid [data-id="st50b"]'), count:document.querySelector('.page-head .count')?.textContent.trim()||''};`);
    assert(sd50b.cards === 2 && !sd50b.has && sd50b.count === '2 人', '学生档案名单过滤已删除学生（2 人） ' + JSON.stringify(sd50b));
    await ev(`document.querySelector('[data-tab="home"]').click(); return true;`);
    await sleep(150);
    const sd50a = await ev(`const DB=window.__YS.DB, S=DB.state; const sid=window.__sid50; const pills=[...document.querySelectorAll('.sign-card .stat-pill')].map(x=>x.dataset.key+':'+x.querySelector('b').textContent); const row=[...document.querySelectorAll('.section-fold:not(.trash-fold) .recent-row')].find(r=>r.querySelector('.stu-row-main')?.dataset.id===sid); return {removed:S.students.find(s=>s.id==='st50b')?.removed, inList:DB.classStudents('cls_t50').some(s=>s.id==='st50b'), cards:document.querySelectorAll('.sign-card .stu-card').length, pills, rowMeta:row?.querySelector('.stu-meta')?.textContent||'', rowPresent:!!row};`);
    assert(sd50a.removed === 1 && !sd50a.inList && sd50a.cards === 3 && sd50a.pills.join(',') === 'present:2,unmarked:0,leave:1,absent:0' && sd50a.rowMeta.includes('到课 2 / 3'), '软删除后已完成课次仍显示 3 张卡片，统计（已到 2 / 请假 1）与最近课次（到课 2 / 3）一致 ' + JSON.stringify(sd50a));

    await ev(`return (async()=>{ const DB=window.__YS.DB; const d=new Date(Date.now()-2*86400000); const y=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); await DB.put('sessions', { id:'ses_t50_old', classId:'cls_t50', course:'历史课', date:y, startTime:'09:00', endTime:'', room:'', teacherName:'张明', status:'finished', startedAt:1, finishedAt:2, rosterSnapshot:['st50a','st50b','st50c'], unmarkedPolicy:'' }); await DB.put('attendance', { key:'ses_t50_old:st50b', sessionId:'ses_t50_old', studentId:'st50b', status:'present', markType:'normal', markedAt:1, lateMinutes:'', leaveType:'', leaveReason:'', recorder:'张明', modifiedAt:1 }); window.__YS.render(); return true; })()`);
    await sleep(150);
    await ev(`document.querySelector('.section-fold:not(.trash-fold) .stu-row-main[data-id="ses_t50_old"]').click(); return true;`);
    await wait(`window.__YS.V.sub==='session' && window.__YS.V.sid==='ses_t50_old'`, '打开含已删学生的历史课次', 40);
    await sleep(100);
    const sd50c = await ev(`return {cards:document.querySelectorAll('.sign-card .stu-card').length, names:[...document.querySelectorAll('.sign-card .stu-card .stu-name')].map(x=>x.textContent.trim()), pills:[...document.querySelectorAll('.sign-card .stat-pill')].map(x=>x.dataset.key+':'+x.querySelector('b').textContent), ro:document.querySelector('#view .ro-tag')?.textContent||''};`);
    assert(sd50c.cards === 3 && sd50c.names.includes('李小红') && sd50c.pills.join(',') === 'present:1,unmarked:2,leave:0,absent:0' && sd50c.ro === '历史 · 只读', '历史课次仍显示已删除学生：3 张卡片、已到 1 / 未标记 2 与名单快照一致 ' + JSON.stringify(sd50c));
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await sleep(150);

    const exp50 = await ev(`const EX=window.__YS.EX; const XLSX=window.XLSX; const sheet50=EX.sessionSheet(window.__sid50); const aoa=XLSX?XLSX.utils.sheet_to_json(sheet50,{header:1,defval:''}):[]; const oldSheet=EX.sessionSheet('ses_t50_old'); const aoaOld=XLSX?XLSX.utils.sheet_to_json(oldSheet,{header:1,defval:''}):[]; return {sub:aoa[2]?aoa[2][0]:'', names:aoa.slice(5).map(r=>r[4]), subOld:aoaOld[2]?aoaOld[2][0]:'', namesOld:aoaOld.slice(5).map(r=>r[4])};`);
    assert(exp50.sub.includes('应到 3 人') && exp50.names.includes('李小红') && exp50.subOld.includes('应到 3 人') && exp50.namesOld.includes('李小红'), '签到表导出按课次名单快照生成，已删除学生不丢失 ' + JSON.stringify(exp50));

    const oj50 = await ev(`const Y=window.__YS, DB=Y.DB; const r=await Y.OJ.applyMembers('9501', { className:'名单同步测试班', students:[{ojUsername:'li50', name:'李小红', userId:'u50'}] }, 'cls_t50'); const stu=DB.state.students.find(s=>s.id==='st50b'); return {ret:r, removed:stu?.removed||0, inList:DB.classStudents('cls_t50').some(s=>s.id==='st50b'), n:DB.classStudents('cls_t50').length};`);
    assert(oj50.removed === 0 && oj50.inList && oj50.n === 3, 'OJ 名单再次出现同一账号时已删除学生自动恢复进本班名单 ' + JSON.stringify(oj50));

    /* 清理第 50 组数据 */
    await ev(`return (async()=>{ const DB=window.__YS.DB, S=DB.state;
      const before=window.__auditBefore50||new Set();
      for (const s of S.students.filter(x=>x.classId==='cls_t50')) await DB.del('students', s.id);
      for (const se of S.sessions.filter(x=>x.classId==='cls_t50')) await DB.del('sessions', se.id);
      for (const a of S.attendance.filter(x=>x.sessionId==='ses_t50_old'||x.sessionId===window.__sid50).slice()) await DB.del('attendance', a.key);
      for (const p of S.performance.filter(x=>x.sessionId==='ses_t50_old'||x.sessionId===window.__sid50).slice()) await DB.del('performance', p.key);
      for (const t of S.trash.filter(x=>x.classId==='cls_t50').slice()) await DB.del('trash', t.id);
      for (const m of S.ojMembers.filter(x=>String(x.classNo)==='9501').slice()) await DB.del('ojMembers', m.key);
      for (const lg of S.audit.filter(x=>!before.has(x.id)).slice()) await DB.del('audit', lg.id);
      await DB.del('classes','cls_t50');
      S.ui.activeClassId = (window.__prevActive50 && S.classes.some(c=>c.id===window.__prevActive50)) ? window.__prevActive50 : (S.classes[0]?S.classes[0].id:'');
      const ac=S.classes.find(c=>c.id===S.ui.activeClassId); S.ui.ojClassNo = ac?String(ac.ojClassNo||''):'';
      await DB.saveUi();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.sid=null; window.__YS.V.correctSid=''; window.__YS.V.filter='all'; window.__YS.V.q=''; window.__YS.V.stuQ='';
      window.__YS.render(); return true; })()`);
    await sleep(150);

    console.log('51. 使用说明：设置页顶部入口 / 独立子页 / 目录跳转 / 返回恢复');
    await ev(`window.__openSettings(); return true;`);
    await wait(`window.__YS.V.tab === 'settings' && !!document.querySelector('#help-card')`, '设置页含使用说明卡', 40);
    await sleep(150);
    const hlp51a = await ev(`const wrap=document.querySelector('.settings-wrap'); const first=wrap.querySelector('.set-card'); const card=document.querySelector('#help-card'); const btn=card.querySelector('[data-act="open-help"]'); const hero=wrap.querySelector('.set-hero'); return {firstId:first&&first.id, title:card.querySelector('.card-t')?.textContent.trim()||'', sub:card.querySelector('.srow-s')?.textContent||'', btn:btn?.textContent.trim()||'', afterHero: hero && card ? (hero.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : false, beforeGroups: hero && card ? [...wrap.children].indexOf(card) === [...wrap.children].indexOf(hero) + 1 : false, cardCount:wrap.querySelectorAll('.set-card').length};`);
    assert(hlp51a.firstId === 'help-card' && hlp51a.title === '使用说明' && hlp51a.btn === '打开 ›' && hlp51a.beforeGroups && hlp51a.sub.includes('常见问题'), '设置页顶部（hero 下方第一张卡片）为「使用说明」入口卡 ' + JSON.stringify(hlp51a));
    await takeShot('settings-help-entry');

    await ev(`document.querySelector('#help-card [data-act="open-help"]').click(); return true;`);
    await wait(`window.__YS.V.sub === 'help' && !!document.querySelector('.help-sec')`, '使用说明子页', 40);
    await sleep(150);
    const hlp51b = await ev(`const secs=[...document.querySelectorAll('#view .help-sec')]; const toc=[...document.querySelectorAll('#view .help-toc-btn')]; const ids=secs.map(s=>s.id); const back=document.querySelector('#btn-back'); return {sub:window.__YS.V.sub, tab:window.__YS.V.tab, head:document.querySelector('#view .page-head h2')?.textContent.trim()||'', count:secs.length, pageCount:window.HELP_PAGE.count, toc:toc.length, sameOrder:toc.every((b,i)=>b.dataset.id===ids[i].replace('help-','')), titles:secs.map(s=>s.querySelector('.help-sec-t')?.textContent.trim()||''), barHidden:document.querySelector('#class-bar').classList.contains('hidden'), backVisible:back && !back.classList.contains('hidden'), cards:[...document.querySelectorAll('.help-sec')].every(s=>s.classList.contains('card'))};`);
    assert(hlp51b.sub === 'help' && hlp51b.tab === 'settings' && hlp51b.head.startsWith('使用说明') && hlp51b.count === hlp51b.pageCount && hlp51b.count >= 10 && hlp51b.toc === hlp51b.count && hlp51b.sameOrder, '使用说明页为独立子页：目录与章节一一对应（' + hlp51b.count + ' 节） ' + JSON.stringify(hlp51b));
    assert(hlp51b.titles.some(t => t.includes('三分钟上手')) && hlp51b.titles.some(t => t.includes('历史记录与更正')) && hlp51b.titles.some(t => t.includes('常见问题')) && hlp51b.barHidden && hlp51b.backVisible, '使用说明页隐藏班级条、显示返回键，含上手 / 更正 / 常见问题章节 ' + JSON.stringify(hlp51b.titles));
    const helpText51 = await ev(`return document.querySelector('#view').textContent`);
    assert(helpText51.length > 1500 && !helpText51.includes('undefined') && !helpText51.includes('NaN'), '使用说明正文完整渲染（' + helpText51.length + ' 字，无 undefined / NaN）');
    await takeShot('help-page');

    await ev(`document.querySelector('.help-toc-btn[data-id="trash"]').click(); return true;`);
    await sleep(650);
    const hlp51c = await ev(`const sec=document.getElementById('help-trash'); return {y:window.scrollY||0, top:Math.round(sec.getBoundingClientRect().top), visible: sec.getBoundingClientRect().top >= 0 && sec.getBoundingClientRect().top < window.innerHeight};`);
    assert(hlp51c.y > 200 && hlp51c.visible && hlp51c.top >= 0 && hlp51c.top < 160, '点目录跳到对应章节（最近删除在可视区顶部附近） ' + JSON.stringify(hlp51c));
    await takeShot('help-jump');

    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await wait(`window.__YS.V.sub === null && window.__YS.V.tab === 'settings' && !!document.querySelector('#help-card')`, '顶栏返回恢复设置页', 40);
    assert(await ev(`return window.__YS.navDepth() === 0 && !!document.querySelector('#set-hero-ver') && document.querySelector('.help-sec') === null`), '顶栏返回键回到设置页（使用说明页已关闭）');

    await ev(`document.querySelector('#help-card [data-act="open-help"]').click(); return true;`);
    await wait(`window.__YS.V.sub === 'help' && !!document.querySelector('.help-sec')`, '再次打开使用说明', 40);
    const hb51 = await ev(`return window.__ysHandleBack ? window.__ysHandleBack() : 'none'`);
    await wait(`window.__YS.V.sub === null && window.__YS.V.tab === 'settings' && !!document.querySelector('#help-card')`, '系统返回键回到设置页', 40);
    assert(hb51 === 'handled' && await ev(`return window.__YS.navDepth() === 0`), '系统返回键从使用说明回到设置页（不留挂起页）');
    await ev(`document.querySelector('[data-tab="home"]').click(); return true;`);
    await sleep(150);

    console.log('52. 设置入口移至顶栏齿轮（底栏两项 / 按钮互斥 / 不参与滑动 / 系统返回 / 窄屏布局）');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await ev(`document.querySelector('.nav-item[data-tab="home"]').click(); return true;`);
    await sleep(200);
    const g52a = await ev(`const gear=document.querySelector('#btn-settings'), back=document.querySelector('#btn-back'); const nav=[...document.querySelectorAll('.nav-item')]; const r=gear.getBoundingClientRect(); const row=document.querySelector('.topbar-row').getBoundingClientRect(); return {nav:nav.map(b=>b.dataset.tab), gearVisible:!gear.classList.contains('hidden'), gearActive:gear.classList.contains('active'), backHidden:back.classList.contains('hidden'), title:gear.getAttribute('title'), aria:gear.getAttribute('aria-label'), svg:!!gear.querySelector('svg'), inRow: r.top>=row.top-1 && r.bottom<=row.bottom+1 && r.right<=row.right+1, size:[Math.round(r.width),Math.round(r.height)]};`);
    assert(g52a.nav.length === 3 && g52a.nav.join(',') === 'home,stats,course' && g52a.gearVisible && !g52a.gearActive && g52a.backHidden && g52a.title === '设置' && g52a.aria === '设置' && g52a.svg && g52a.inRow && g52a.size[0] === 36 && g52a.size[1] === 36, '点名页：底栏「点名 / 统计 / 课程」三项，顶栏右侧齿轮可见且未高亮、返回键隐藏 ' + JSON.stringify(g52a));
    await takeShot('settings-gear-home');

    await ev(`document.querySelector('.nav-item[data-tab="stats"]').click(); return true;`);
    await sleep(200);
    assert(await ev(`const g=document.querySelector('#btn-settings'); return window.__YS.V.tab==='stats' && !g.classList.contains('hidden') && !g.classList.contains('active') && document.querySelector('#btn-back').classList.contains('hidden');`), '统计页：齿轮同样可见且未高亮（任意主页都能直接进设置）');

    await ev(`document.querySelector('#btn-settings').click(); return true;`);
    await wait(`window.__YS.V.tab === 'settings' && !!document.querySelector('#set-hero-ver')`, '齿轮进入设置页', 40);
    await sleep(200);
    const g52b = await ev(`const g=document.querySelector('#btn-settings'), b=document.querySelector('#btn-back'); const items=[...document.querySelectorAll('.nav-item')]; return {tab:window.__YS.V.tab, active:g.classList.contains('active'), visible:!g.classList.contains('hidden'), cur:g.getAttribute('aria-current'), backHidden:b.classList.contains('hidden'), navActive:items.filter(x=>x.classList.contains('active')).length, sub:window.__YS.V.sub};`);
    assert(g52b.tab === 'settings' && g52b.active && g52b.visible && g52b.cur === 'page' && g52b.backHidden && g52b.navActive === 0 && !g52b.sub, '齿轮进入设置页：齿轮高亮（aria-current=page），底栏两项均不高亮，不显示返回键 ' + JSON.stringify(g52b));
    await takeShot('settings-gear-active');

    /* 子页互斥：设置页进入使用说明，齿轮隐藏、只显示返回键；返回后齿轮恢复高亮 */
    await ev(`document.querySelector('#help-card [data-act="open-help"]').click(); return true;`);
    await wait(`window.__YS.V.sub === 'help' && !!document.querySelector('.help-sec')`, '从设置进入使用说明', 40);
    await sleep(150);
    const g52c = await ev(`const g=document.querySelector('#btn-settings'), b=document.querySelector('#btn-back'); return {gearHidden:g.classList.contains('hidden'), gearActive:g.classList.contains('active'), backVisible:!b.classList.contains('hidden'), actions:[...document.querySelectorAll('.topbar-actions .icon-btn')].filter(x=>!x.classList.contains('hidden')).length};`);
    assert(g52c.gearHidden && !g52c.gearActive && g52c.backVisible && g52c.actions === 1, '子页面顶栏右侧只显示一个按钮：返回键（齿轮隐藏，避免误触） ' + JSON.stringify(g52c));
    await ev(`document.querySelector('#btn-back').click(); return true;`);
    await wait(`window.__YS.V.sub === null && window.__YS.V.tab === 'settings' && !!document.querySelector('#help-card')`, '返回设置页', 40);
    await sleep(150);
    assert(await ev(`const g=document.querySelector('#btn-settings'), b=document.querySelector('#btn-back'); return !g.classList.contains('hidden') && g.classList.contains('active') && b.classList.contains('hidden');`), '从使用说明返回设置页后齿轮恢复高亮、返回键隐藏');

    /* 系统返回键：从设置回点名（不是退出应用） */
    const gb52 = await ev(`return window.__ysHandleBack();`);
    await wait(`window.__YS.V.tab === 'home' && !window.__YS.V.sub && !document.querySelector('#btn-settings').classList.contains('active')`, '系统返回从设置回点名', 40);
    assert(gb52 === 'handled' && await ev(`const g=document.querySelector('#btn-settings'); const items=[...document.querySelectorAll('.nav-item')]; return g.classList.contains('active')===false && !g.classList.contains('hidden') && items.find(b=>b.classList.contains('active'))?.dataset.tab==='home';`), '系统返回键从设置回到点名页（handled，不退出应用），底栏「点名」高亮');

    /* 齿轮再点一次回到点名 */
    await ev(`document.querySelector('#btn-settings').click(); return true;`);
    await sleep(200);
    await ev(`document.querySelector('#btn-settings').click(); return true;`);
    await sleep(200);
    const g52d = await ev(`return {tab:window.__YS.V.tab, sub:window.__YS.V.sub, gearActive:document.querySelector('#btn-settings').classList.contains('active')};`);
    assert(g52d.tab === 'home' && !g52d.sub && !g52d.gearActive, '在设置页再点一次齿轮回到点名页 ' + JSON.stringify(g52d));

    /* 窄屏 360px：顶栏按钮不挤出视口，品牌区自动收缩不重叠 */
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
    await ev(`window.dispatchEvent(new Event('resize')); return true;`);
    await sleep(220);
    const g52e = await ev(`const g=document.querySelector('#btn-settings').getBoundingClientRect(); const row=document.querySelector('.topbar-row').getBoundingClientRect(); const brand=document.querySelector('.brand').getBoundingClientRect(); const sub=document.querySelector('#teacher-line'); return {iw:window.innerWidth, left:Math.round(g.left), right:Math.round(g.right), size:Math.round(g.width), rowRight:Math.round(row.right), brandRight:Math.round(brand.right), subClipped: sub.scrollWidth > sub.clientWidth, docW:document.documentElement.scrollWidth};`);
    assert(g52e.right <= g52e.iw && g52e.right <= g52e.rowRight && g52e.size === 36 && g52e.brandRight <= g52e.left && g52e.docW <= g52e.iw, '360px 窄屏：齿轮留在视口与顶栏内，品牌区自动收缩不重叠 ' + JSON.stringify(g52e));
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await ev(`window.dispatchEvent(new Event('resize')); return true;`);
    await sleep(180);

    console.log('53. 新版卡片题面：头容器只包元信息时不选错根 / 题目类型·评测方式·编辑·管理 不进题目描述 / 进入 IDE 模式按钮');
    const prob53 = await ev(`return (async()=>{
      const src=await (await fetch('js/oj-parser.js')).text();
      const run=html=>new Promise(res=>{
        const f=document.createElement('iframe'); f.style.display='none'; document.body.appendChild(f);
        f.onload=()=>{ try { f.contentWindow.eval(src); res(f.contentWindow.YUNYU_OJ_PARSE('problem_detail')); } catch(e){ res({ok:false,reason:String(e)}); } f.remove(); };
        f.srcdoc=html;
      });
      const desc='读入一个字符，一个整数，一个单精度浮点数，一个双精度浮点数，然后按顺序输出它们，并且要求在他们之间用一个空格分隔。输出浮点数时保留6位小数。';
      const head='<div class="u2-card problem-header"><h1>A. 【例13.1】空格分隔输出</h1><div class="meta-row"><span class="ui label">时间限制：1000 ms</span><span class="ui label">内存限制：128 MiB</span><span class="ui label">标准输入输出</span></div><div class="meta-row"><span class="ui label">题目类型：传统</span><span class="ui label">评测方式：文本比较</span></div><div class="ui buttons"><a class="ui button">提交</a><a class="ui button">提交记录</a><a class="ui button">返回作业</a><a class="ui button">编辑</a><a class="ui button">管理</a></div></div>';
      const cards='<div class="u2-card"><div class="u2-head"><span class="u2-title">题目描述</span><button class="ui blue button">进入 IDE 模式</button></div><div class="markdown-body"><p>'+desc+'</p></div></div><div class="u2-card"><div class="u2-head"><span class="u2-title">输入格式</span></div><div class="markdown-body"><p>一行四个数。</p></div></div>';
      const prefix='<!doctype html><title>A. 【例13.1】空格分隔输出 - Liuser\\'s OJ</title><body>';
      const d=await run(prefix+'<div class="ui main container" id="main-container"><div id="problem">'+head+'</div>'+cards+'</div></body>');
      const b=await run(prefix+'<div class="ui main container">'+head+'<div class="u2-card"><div class="u2-head"><h4>题目描述</h4><button class="ui blue button">进入 IDE 模式</button></div><div class="markdown-body"><p>'+desc+'</p></div></div><div class="u2-card"><div class="u2-head"><span class="u2-title">输入格式</span></div><div class="markdown-body"><p>一行四个数。</p></div></div></div></body>');
      const onlyHead=await run(prefix+'<div class="ui main container">'+head+'</div></body>');
      const info=r=>({ok:r.ok,reason:r.reason||'',title:r.title||'',titles:(r.sections||[]).map(s=>s.title),descTxt:(r.sections||[]).filter(s=>s.key==='description').map(s=>s.blocks.map(b=>b.text||'').join(' ')).join(' '),all:(r.sections||[]).map(s=>s.title+'|'+s.blocks.map(b=>b.text||'').join(' ')).join(' § ')});
      return {d:info(d), b:info(b), onlyHead:info(onlyHead), desc};
    })()`);
    const d53 = prob53.d, b53 = prob53.b, oh53 = prob53.onlyHead;
    const junk53 = /题目类型|评测方式|提交记录|返回作业|进入\\s*IDE\\s*模式|标准输入输出|时间限制|内存限制|编辑|管理/;
    assert(d53.ok && d53.title === 'A. 【例13.1】空格分隔输出' && d53.titles.join(',') === '题目描述,输入格式' && d53.descTxt === prob53.desc && !junk53.test(d53.all),
      '头部只包在 #problem 里时仍选含小节标题的主容器，题目描述为正文且不混入题目类型/评测方式/编辑/管理 ' + JSON.stringify({ title: d53.title, titles: d53.titles, desc: d53.descTxt.slice(0, 30) }));
    assert(b53.ok && b53.titles.join(',') === '题目描述,输入格式' && b53.descTxt === prob53.desc && !junk53.test(b53.all),
      '卡片头为 h4 标题 + 「进入 IDE 模式」按钮同容器时按钮文字不进正文 ' + JSON.stringify({ titles: b53.titles, desc: b53.descTxt.slice(0, 30) }));
    assert(!oh53.ok || (!junk53.test(oh53.all) && !oh53.descTxt), '只有头部元信息、没有题面卡片时不会把元信息/按钮当成题目描述 ' + JSON.stringify({ ok: oh53.ok, reason: oh53.reason, titles: oh53.titles }));

    console.log('53b. 题面公式与元信息：KaTeX / MathJax 公式抽取为 $...$、作业题面的上传者 / 公开者过滤、MDMATH 渲染');
    const prob53b = await ev(`return (async()=>{
      const src=await (await fetch('js/oj-parser.js')).text();
      const run=html=>new Promise(res=>{
        const f=document.createElement('iframe'); f.style.display='none'; document.body.appendChild(f);
        f.onload=()=>{ try { f.contentWindow.eval(src); res(f.contentWindow.YUNYU_OJ_PARSE('problem_detail')); } catch(e){ res({ok:false,reason:String(e)}); } f.remove(); };
        f.srcdoc=html;
      });
      const bs=String.fromCharCode(92), Q=String.fromCharCode(39);
      const katexInline='<span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">a+b</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">a+b</span></span>';
      const katexBlock='<span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">'+bs+'sum_{i=1}^n i</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">∑i</span></span></span>';
      const mjx='<mjx-container display="false"><mjx-math><mi>x</mi></mjx-math><mjx-assistive-mml><math><semantics><annotation encoding="application/x-tex">'+bs+'lim_{x'+bs+'to0} f(x)</annotation></semantics></math></mjx-assistive-mml></mjx-container>';
      const oldMj='<span class="MathJax"><span class="MathJax_CHTML">E=mc^2</span></span><script type="math/tex">E=mc^2<'+'/script>';
      const html='<!doctype html><title>作业题 - Liuser'+Q+'s OJ</title><body><div class="ui main container">'+
        '<div class="u2-card problem-header"><h1>A. 公式题</h1><div class="meta-row"><span class="ui label">上传者：Liuser</span><span class="ui label">公开者：Liuser</span></div><div class="meta-row"><span class="ui label">上传者 张三 公开者 李四</span></div></div>'+
        '<div class="u2-card"><div class="u2-head"><span class="u2-title">题目描述</span></div><div class="markdown-body"><p>上传者：Liuser 公开者：Liuser</p><p>求 '+katexInline+' 的值。</p><p>公式：</p><p>'+katexBlock+'</p><p>极限 '+mjx+' 存在。</p><p>旧版 '+oldMj+' 结束。</p><p>原样 $x^2$ 与 $$'+bs+'frac{1}{2}$$ 以及 '+bs+'(y'+bs+')。</p></div></div>'+
        '<div class="u2-card"><div class="u2-head"><span class="u2-title">数据范围与提示</span></div><div class="markdown-body"><p>上传者 张三</p><p>保证 1 ≤ a, b ≤ 100。</p></div></div>'+
        '</div></body>';
      const r=await run(html);
      const desc=(r.sections||[]).filter(s=>s.key==='description').map(s=>s.blocks.map(b=>b.text||'').join(' ')).join(' ');
      const range=(r.sections||[]).filter(s=>s.key==='range').map(s=>s.blocks.map(b=>b.text||'').join(' ')).join(' ');
      const all=(r.sections||[]).map(s=>s.title+'|'+s.blocks.map(b=>b.text||'').join(' ')).join(' § ');
      return { ok:r.ok, title:r.title, titles:(r.sections||[]).map(s=>s.title), desc, range, all };
    })()`);
    const p53b = prob53b;
    assert(p53b.ok && p53b.title === 'A. 公式题' && p53b.titles.join(',') === '题目描述,数据范围与提示', '作业题面（上传者 / 公开者行 + 卡片）仍正确切分小节与标题 ' + JSON.stringify({ title: p53b.title, titles: p53b.titles }));
    assert(p53b.desc.includes('求 $a+b$ 的值。') && p53b.desc.includes('$$\\sum_{i=1}^n i$$') && p53b.desc.includes('$\\lim_{x\\to0} f(x)$') && p53b.desc.includes('$E=mc^2$') && p53b.desc.includes('旧版 $E=mc^2$ 结束。'),
      'KaTeX 行内 / 块级、MathJax v3（mjx-container）、MathJax v2（script math/tex）公式均抽成 $...$ / $$...$$，不重复不乱码 ' + JSON.stringify(p53b.desc.slice(0, 180)));
    assert(p53b.desc.includes('原样 $x^2$ 与 $$\\frac{1}{2}$$ 以及 \\(y\\)。'), '题面里本来就是 Markdown 公式的文本原样保留 ' + JSON.stringify(p53b.desc.slice(-50)));
    assert(!/上传者|公开者/.test(p53b.all) && !p53b.desc.includes('a+ba+b') && !/katex-html|MathJax_CHTML|∑i/.test(p53b.all),
      '上传者 / 公开者（带冒号、无冒号、成行）都不进题面正文，KaTeX 的 HTML / MathML 副本不重复计入 ' + JSON.stringify({ all: p53b.all.slice(0, 160) }));
    assert(!/上传者|公开者/.test(p53b.range) && p53b.range.includes('保证 1 ≤ a, b ≤ 100。'), '数据范围小节里的单独「上传者 张三」行同样被过滤 ' + JSON.stringify(p53b.range));

    const md53 = await ev(`const M=window.MDMATH, bs=String.fromCharCode(92);
      const box=t=>{ const d=document.createElement('div'); d.innerHTML=M.render(t); return { k:d.querySelectorAll('.katex').length, disp:d.querySelectorAll('.md-math-d .katex-display').length, txt:d.textContent, strong:d.querySelectorAll('strong').length, code:d.querySelectorAll('code.md-code').length, html:d.innerHTML }; };
      const a=box('求 $a+b$ 的值。');
      const b=box('$$'+bs+'frac{a}{b}$$ 结束');
      const c=box('行内 '+bs+'(x^2'+bs+') 与块级 '+bs+'['+bs+'sqrt{2}'+bs+']');
      const d=box('价格 '+bs+'$5 美元，不是公式。');
      const e=box('价格 $5 和 $10，不是公式。');
      const f=box('**粗体** 与 '+String.fromCharCode(96)+'int a'+String.fromCharCode(96)+' 以及 <img src=x onerror=alert(1)>');
      return {a:{k:a.k,disp:a.disp,txt:a.txt,raw:a.txt.includes('$')},b:{k:b.k,disp:b.disp,txt:b.txt,raw:b.txt.includes('$')},c:{k:c.k,disp:c.disp,txt:c.txt},d:{k:d.k,txt:d.txt},e:{k:e.k,txt:e.txt},f:{strong:f.strong,code:f.code,hasImg:f.html.includes('<img')}};`);
    assert(md53.a.k >= 1 && md53.a.raw === false && md53.a.txt.includes('求') && md53.b.k >= 1 && md53.b.disp >= 1 && md53.b.txt.includes('结束'),
      'MDMATH：行内 $a+b$ 与块级 $$…$$ 用本机 KaTeX 渲染成 HTML，不残留 $ 定界符 ' + JSON.stringify({ a: md53.a, b: md53.b }));
    assert(md53.c.k >= 2 && md53.c.disp >= 1, 'MDMATH：支持 \\(…\\) 行内与 \\[…\\] 块级公式 ' + JSON.stringify(md53.c));
    assert(md53.d.k === 0 && md53.d.txt.includes('$5 美元') && md53.e.k === 0 && md53.e.txt.includes('$5 和 $10'),
      'MDMATH：转义 \\$ 与金额「$5 和 $10」不会被误当公式 ' + JSON.stringify({ d: md53.d, e: md53.e }));
    assert(md53.f.strong >= 1 && md53.f.code >= 1 && md53.f.hasImg === false, 'MDMATH：**粗体** 与 `行内代码` 按 Markdown 渲染，原始 HTML 一律转义 ' + JSON.stringify(md53.f));

    console.log('54. 课程计划：默认阶段 / 三路合并与冲突 / 共享盘条件写 / 资料上传下载 / 界面与截图 / 使用流程');
    /* 54-A 纯数据层：默认六阶段、规范化防注入、三路合并（字段级 / 使用次数相加 / 同字段冲突默认取远端） */
    const m54 = await ev(`return (async()=>{
      const C = window.COURSE;
      const dp = C.defaultPlan();
      const base = { schema:1, kind:'coursePlan', rev:2, updatedAt:1000, stages: dp.stages.map(s=>Object.assign({}, s)), courses: [
        { id:'c_t1', stageId:'l1', order:10, title:'原始课程', note:'原备注', createdAt:1, updatedAt:1, useCount:1, lastUsedAt:0, lastUse:null,
          problems:[ { pid:'1001', title:'A+B', addedAt:1, assets:[] }, { pid:'1002', title:'求和', addedAt:1, assets:[] } ], materials:[] }
      ] };
      const clone = o => JSON.parse(JSON.stringify(o));
      const local = clone(base), remote = clone(base);
      local.courses[0].title = '我的标题'; local.courses[0].useCount = 2;
      local.courses[0].problems.push({ pid:'1003', title:'本地新题', addedAt:5, assets:[] });
      remote.courses[0].note = '远端备注'; remote.courses[0].useCount = 3;
      remote.courses[0].problems[0].title = 'A+B（远端改名）';
      remote.courses[0].problems.push({ pid:'1004', title:'远端新题', addedAt:6, assets:[] });
      remote.courses.push({ id:'c_t2', stageId:'l1', order:20, title:'远端新增课程', note:'', createdAt:2, updatedAt:2, useCount:0, lastUsedAt:0, lastUse:null, problems:[], materials:[] });
      const r1 = C.mergePlans(base, local, remote, {});
      const c1 = r1.plan.courses.find(c => c.id === 'c_t1');
      const local2 = clone(base); local2.courses[0].problems[1].title = '本地改的标题';
      const remote2 = clone(base); remote2.courses[0].problems[1].title = '远端改的标题';
      const r2def = C.mergePlans(base, local2, remote2, {});
      const key = r2def.conflicts[0] ? r2def.conflicts[0].key : '';
      const r2loc = C.mergePlans(base, local2, remote2, { [key]: 'local' });
      const r2rem = C.mergePlans(base, local2, remote2, { [key]: 'remote' });
      const t2 = p => p.courses[0].problems.find(x => x.pid === '1002').title;
      const local3 = clone(base); local3.courses[0].problems = local3.courses[0].problems.filter(p => p.pid !== '1002');
      const r3 = C.mergePlans(base, local3, remote2, {});
      const k3 = r3.conflicts[0] ? r3.conflicts[0].key : '';
      const r3keep = C.mergePlans(base, local3, remote2, { [k3]: 'remote' });
      const r4 = C.mergePlans(base, local3, base, {});
      const nor = C.normalizePlan({ kind:'coursePlan', stages:[{ id:'l1', name:'入门', desc:'', order:10 }], courses:[
        { id:'../bad', stageId:'l1', title:'恶意', problems:[], materials:[] },
        { id:'c_x', stageId:'l1', title:'X', problems:[ { pid:'2001', title:'P', assets:[ { id:'a_bad1', kind:'solution', name:'e.txt', path:'../evil.txt' }, { id:'a_ok1', kind:'solution', name:'ok.txt', path:'s/l1/c_x/p/2001/a_ok1__r1.bin' } ] } ],
          materials:[ { id:'a_bad2', kind:'handout', name:'x', path:'s/l1/c_x/m/../../a_bad2__r1.bin' } ] }
      ] });
      let badThrew = ''; try { C.normalizePlan({ kind:'nope' }); } catch (e) { badThrew = e.code || e.message; }
      return {
        stageNames: dp.stages.map(s => s.name).join(','), stageIds: dp.stages.map(s => s.id).join(','),
        m1: { conflicts: r1.conflicts.length, title: c1.title, note: c1.note, useCount: c1.useCount, pids: c1.problems.map(p => p.pid).join(','), p1001: c1.problems.find(p => p.pid === '1001').title, hasC2: !!r1.plan.courses.find(c => c.id === 'c_t2'), stages: r1.plan.stages.length },
        key, tDef: t2(r2def.plan), tLoc: t2(r2loc.plan), tRem: t2(r2rem.plan),
        k3, r3count: r3.conflicts.length, r3keep: r3keep.plan.courses[0].problems.map(p => p.pid).join(','), r4c: r4.conflicts.length, r4p: r4.plan.courses[0].problems.map(p => p.pid).join(','),
        badCourses: nor.courses.length, badAssets: nor.courses[0].problems[0].assets.map(a => a.id).join(','), badMats: nor.courses[0].materials.length, badThrew
      };
    })()`);
    assert(m54.stageNames === '零基础,入门,基础,进阶,提高,竞赛' && m54.stageIds === 'l0,l1,l2,l3,l4,l5', '默认六个阶段「零基础 / 入门 / 基础 / 进阶 / 提高 / 竞赛」 ' + m54.stageNames);
    assert(m54.m1.conflicts === 0 && m54.m1.title === '我的标题' && m54.m1.note === '远端备注' && m54.m1.useCount === 4 && m54.m1.pids === '1001,1002,1003,1004' && m54.m1.p1001 === 'A+B（远端改名）' && m54.m1.hasC2 && m54.m1.stages === 6,
      '不同位置修改自动合并：字段级合并、题目并集与顺序、使用次数相加（1 + 本地 1 + 远端 2 = 4） ' + JSON.stringify(m54.m1));
    assert(m54.key === 'course:c_t1:prob:1002:title' && m54.tDef === '远端改的标题' && m54.tRem === '远端改的标题' && m54.tLoc === '本地改的标题',
      '同一字段改成不同内容才报冲突（key=' + m54.key + '），未选择时默认用共享盘最新，选「用我的」则用本地 ' + JSON.stringify({ def: m54.tDef, rem: m54.tRem, loc: m54.tLoc }));
    assert(m54.k3 === 'course:c_t1:prob:1002:del' && m54.r3count === 1 && m54.r3keep === '1001,1002' && m54.r4c === 0 && m54.r4p === '1001',
      '删除与远端修改冲突需询问（保留则恢复），删除且远端未改则删除生效 ' + JSON.stringify({ k3: m54.k3, keep: m54.r3keep, r4c: m54.r4c, r4p: m54.r4p }));
    assert(m54.badThrew === 'FORMAT' && m54.badCourses === 1 && m54.badAssets === 'a_ok1' && m54.badMats === 0,
      '远端数据视为不可信：非 coursePlan 报 FORMAT，非法课程 id 与越界资产路径（../）被丢弃，合法资产保留 ' + JSON.stringify({ threw: m54.badThrew, c: m54.badCourses, a: m54.badAssets, m: m54.badMats }));

    /* 共享盘 mock：按路径存文件、支持 Depth:0 PROPFIND / MKCOL / GET；If-Match 只认裸 ETag（带引号或过期一律 412）；父目录缺失 409 */
    await ev(`return (async()=>{
      const DB = window.__YS.DB;
      for (const r of (DB.state.courseCache || []).slice()) await DB.del('courseCache', r.id);
      for (const r of (DB.state.courseAssetCache || []).slice()) await DB.del('courseAssetCache', r.path);
      window.__origShareCfg54 = window.SHARE_CONFIG;
      window.__origShareHttp54 = window.SHARE.http;
      window.__courseCfg54 = { dav:'https://dav.jianguoyun.com/dav/yunyu-signin', user:'teacher42@example.com', pass:'pass-course-54' };
      window.SHARE_CONFIG = Object.assign({}, window.__courseCfg54);
      const d = window.__dav54 = { files:{}, dirs:{}, calls:[], fail:null, seq:0 };
      const base = 'https://dav.jianguoyun.com/dav/yunyu-signin/';
      const enc54 = new TextEncoder();
      const b64b = bytes => { let s=''; for (let i=0;i<bytes.length;i++) s+=String.fromCharCode(bytes[i]); return btoa(s); };
      const unb64 = b => { const s=atob(b||''); const u=new Uint8Array(s.length); for (let i=0;i<s.length;i++) u[i]=s.charCodeAt(i); return u; };
      window.SHARE.http = async o => {
        const rel = o.url.indexOf(base) === 0 ? o.url.slice(base.length).split('/').filter(Boolean).map(decodeURIComponent).join('/') : '';
        d.calls.push({ method:o.method, rel, headers:Object.assign({}, o.headers), bodyLen:(o.bodyB64||'').length });
        const f = d.fail;
        if (f && f.method === o.method && (!f.path || rel === f.path)) { if (f.once) d.fail = null; if (f.status === 0) throw new Error('timeout'); return { status:f.status, headers:{}, bodyB64:'' }; }
        if (!rel && o.method !== 'MKCOL') return { status:500, headers:{}, bodyB64:'' };
        const m = o.method;
        if (m === 'MKCOL') {
          const parent = rel.split('/').slice(0,-1).join('/');
          if (parent && !d.dirs[parent]) return { status:409, headers:{}, bodyB64:'' };
          d.dirs[rel] = true; return { status:201, headers:{}, bodyB64:'' };
        }
        if (m === 'PROPFIND') {
          const rec = d.files[rel];
          if (!rec) return { status:404, headers:{}, bodyB64:'' };
          const xml = '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/' + o.url.split('/').slice(3).join('/') + '</d:href><d:propstat><d:prop><d:getcontentlength>' + rec.bytes.length + '</d:getcontentlength><d:getetag>' + rec.etag + '</d:getetag><d:getlastmodified>' + new Date(rec.at).toUTCString() + '</d:getlastmodified><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>';
          return { status:207, headers:{}, bodyB64:b64b(enc54.encode(xml)) };
        }
        if (m === 'PUT') {
          const im = o.headers['If-Match'];
          if (im != null && im !== '') {
            if (String(im).charAt(0) === '"' || String(im).indexOf('W/') === 0) return { status:412, headers:{}, bodyB64:'' };
            const cur = d.files[rel];
            if (!cur || cur.etag !== String(im)) return { status:412, headers:{}, bodyB64:'' };
          }
          const parent = rel.split('/').slice(0,-1).join('/');
          if (parent && !d.dirs[parent]) return { status:409, headers:{}, bodyB64:'' };
          const etag = 'etag_' + (++d.seq);
          d.files[rel] = { bytes: unb64(o.bodyB64), etag, at: Date.now() };
          return { status:201, headers:{ etag }, bodyB64:'' };
        }
        if (m === 'GET') { const rec = d.files[rel]; if (!rec) return { status:404, headers:{}, bodyB64:'' }; return { status:200, headers:{ etag:rec.etag }, bodyB64:b64b(rec.bytes) }; }
        if (m === 'DELETE') { if (!d.files[rel]) return { status:404, headers:{}, bodyB64:'' }; delete d.files[rel]; return { status:204, headers:{}, bodyB64:'' }; }
        return { status:500, headers:{}, bodyB64:'' };
      };
      window.__dav54Put = (rel, bytes) => { const etag = 'etag_' + (++window.__dav54.seq); window.__dav54.files[rel] = { bytes, etag, at: Date.now() }; return etag; };
      window.__dav54PutPlan = async plan => {
        const C = window.COURSE, SH = window.SHARE;
        const norm = C.normalizePlan(Object.assign({ schema:1, kind:'coursePlan', rev:1, updatedAt:Date.now() }, plan));
        const env = await SH.crypto.encryptAs(norm, SH.crypto.AAD_PLAN);
        window.__dav54Put('courses/plan.dat', new TextEncoder().encode(JSON.stringify(env)));
        return norm;
      };
      window.__dav54Plan = async () => {
        const rec = window.__dav54.files['courses/plan.dat'];
        if (!rec) return null;
        const env = JSON.parse(new TextDecoder().decode(rec.bytes));
        return await window.SHARE.crypto.decryptAs(env, window.SHARE.crypto.AAD_PLAN, 'coursePlan');
      };
      window.__ojOrig54 = { isNative: window.OJ.isNative, searchProblems: window.OJ.searchProblems, fetchStandaloneProblem: window.OJ.fetchStandaloneProblem, fetchHomeworkList: window.OJ.fetchHomeworkList, openHomeworkCreate: window.OJ.openHomeworkCreate, verifyNewHomework: window.OJ.verifyNewHomework };
      window.OJ.isNative = () => false;
      window.OJ.searchProblems = async () => ({ ok:false, code:'WEBOFFLINE', reason:'需要在 APK 内联网搜索题目；下方可先用本机已同步作业里的题目' });
      window.OJ.fetchStandaloneProblem = async () => ({ ok:false, code:'WEBOFFLINE', reason:'OJ 数据抓取需在 APK 内打开并登录 OJ 后使用' });
      window.COURSE._debug.reset();
      await window.COURSE.init();
      window.__YS.V.tab = 'home'; window.__YS.V.sub = null; window.__YS.render();
      return true;
    })()`);
    await ev(`document.querySelector('.nav-item[data-tab="course"]').click(); return true;`);
    await wait(`window.__YS.V.tab === 'course' && !!document.querySelector('.course-page') && !!window.COURSE._debug.state() && window.COURSE._debug.state().fetchedAt > 0 && !window.COURSE._debug.ui.refreshBusy`, '进入课程页并完成静默刷新', 60);
    await sleep(200);
    const pg54 = await ev(`const chips=[...document.querySelectorAll('.stage-chip')]; const ce=document.querySelector('.course-empty'); return { nav:[...document.querySelectorAll('.nav-item')].map(b=>b.dataset.tab).join(','), active:document.querySelector('.nav-item.active')?.dataset.tab, barHidden:document.querySelector('#class-bar').classList.contains('hidden'), chips: chips.map(x=>x.dataset.cact==='course-stage-pick' ? (x.dataset.id + ':' + x.textContent.trim().replace(/\\s+/g,' ')) : ('manage:' + x.textContent.trim())).join('|'), hasEmpty: !!ce && ce.textContent.includes('还没有课程'), hasNew: !!ce.querySelector('[data-cact="course-new"]'), sync: document.querySelector('.course-sync')?.textContent.trim(), banner: document.querySelectorAll('.course-banner').length, title: document.querySelector('.course-h')?.textContent.trim(), tools:[...document.querySelectorAll('.course-tools button')].map(b=>b.textContent.trim()).join(','), tip: document.querySelector('.course-tip')?.textContent.includes('courses/') };`);
    assert(pg54.nav === 'home,stats,course' && pg54.active === 'course' && pg54.barHidden && pg54.title === '课程计划', '底栏「课程」进入课程计划页：班级条隐藏、标题为「课程计划」 ' + JSON.stringify({ nav: pg54.nav, active: pg54.active, bar: pg54.barHidden }));
    assert(pg54.chips === 'all:全部 0|l0:零基础 0|l1:入门 0|l2:基础 0|l3:进阶 0|l4:提高 0|l5:竞赛 0|manage:管理', '阶段标签：全部 + 六个默认阶段 + 管理 ' + pg54.chips);
    assert(pg54.hasEmpty && pg54.hasNew && pg54.sync === '尚未同步到共享盘' && pg54.banner === 0 && pg54.tools === '＋ 新建课程,刷新,保存,分享' && pg54.tip, '空状态引导新建课程；工具栏为新建课程 / 刷新 / 保存 / 分享；共享盘还没有清单时显示「尚未同步到共享盘」 ' + JSON.stringify({ sync: pg54.sync, tools: pg54.tools }));
    await takeShot('course-empty');

    /* 新建课程 → 卡片（展开、题数 / 使用次数 / 最近使用、备注、操作行） */
    await ev(`document.querySelector('.course-empty [data-cact="course-new"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal #cf-title')`, '新建课程弹窗', 30);
    await sleep(160);
    const form54 = await ev(`const s=document.querySelector('#cf-stage'); return { opts:[...s.options].map(o=>o.textContent).join(','), val:s.value, h:document.querySelector('.modal h3')?.textContent.trim(), note: !!document.querySelector('#cf-note'), focusId: document.activeElement && document.activeElement.id };`);
    assert(form54.opts === '零基础,入门,基础,进阶,提高,竞赛' && form54.val === 'l0' && form54.h === '新建课程' && form54.note && form54.focusId === 'cf-title', '新建课程弹窗：阶段下拉为六个阶段且默认第一个，标题输入框自动聚焦 ' + JSON.stringify(form54));
    await ev(`const t=document.querySelector('#cf-title'); t.value='第3讲 循环结构'; const n=document.querySelector('#cf-note'); n.value='记得带练习本'; document.querySelector('#cf-stage').value='l2'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`!!document.querySelector('.course-card') && window.COURSE._debug.state().dirty === true`, '创建课程并标脏', 40);
    await sleep(150);
    const card54 = await ev(`const c=document.querySelector('.course-card'); const st=window.COURSE._debug.state(); const cc=st.plan.courses[0]; return { cid:cc.id, stage:cc.stageId, title:c.querySelector('.cc-title')?.textContent.trim(), count:c.querySelector('.cc-count')?.textContent.trim(), badge:c.querySelector('.cc-badge')?.textContent.trim() || '', meta:[...c.querySelectorAll('.cc-meta span')].map(x=>x.textContent.trim()).join('|'), note:c.querySelector('.cc-note')?.textContent.trim(), act:[...c.querySelectorAll('.cc-act')].map(b=>b.textContent.trim()).join(','), probs: !!c.querySelector('.cc-probs'), empty: c.querySelector('.cp-empty')?.textContent.includes('还没有题目'), sync:document.querySelector('.course-sync')?.textContent.trim(), syncCls:document.querySelector('.course-sync')?.className, saveCls:document.querySelector('[data-cact="course-save"]')?.className, expanded:c.querySelector('.cc-row')?.getAttribute('aria-expanded'), openCls:c.classList.contains('open'), ops:c.querySelectorAll('.cc-ops .cc-ico').length, groups:[...document.querySelectorAll('.stage-group')].map(g=>g.querySelector('.sg-name')?.textContent.trim()+'/'+g.querySelector('.sg-count')?.textContent.trim()).join(';'), cards:document.querySelectorAll('.course-card').length };`);
    assert(card54.title === '第3讲 循环结构' && card54.stage === 'l2' && card54.count === '0 题' && card54.badge === '' && card54.note === '记得带练习本' && card54.meta === '', '课程卡片：标题 / 题数 / 备注；未使用时不显示使用次数与「未使用」 ' + JSON.stringify({ title: card54.title, count: card54.count, meta: card54.meta }));
    assert(card54.probs && card54.empty && card54.act === '资料 0,使用' && card54.expanded === 'true' && card54.openCls && card54.ops === 2 && card54.groups === '基础/1 门课程', '新建后自动展开：空题目提示、「资料 / 使用」操作行、编辑与更多按钮、按阶段分组计数 ' + JSON.stringify({ act: card54.act, groups: card54.groups, ops: card54.ops }));
    assert(card54.sync === '有未保存修改' && card54.syncCls.includes('dirty') && card54.saveCls.includes('primary'), '创建后顶部同步状态显示「有未保存修改」，保存按钮高亮 ' + JSON.stringify({ sync: card54.sync }));
    await takeShot('course-card');

    /* 首次保存：父目录缺失（409）→ 逐级建 courses / courses/s → 写入 courses/plan.dat（AES-GCM + 独立 AAD） */
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !!window.__dav54.files['courses/plan.dat'] && !window.COURSE._debug.ui.saving`, '首次保存到共享盘', 80);
    await sleep(200);
    const save54a = await ev(`return (async()=>{
      const d=window.__dav54, p=await window.__dav54Plan();
      const puts=d.calls.filter(c=>c.method==='PUT' && c.rel==='courses/plan.dat');
      const put=puts[puts.length-1];
      return { putN:puts.length, putPath:put.rel, hasIM: !!(put.headers && put.headers['If-Match']), dirs:Object.keys(d.dirs).sort().join(','), mkcols:d.calls.filter(c=>c.method==='MKCOL').map(c=>c.rel).join(','), kind:p.kind, schema:p.schema, rev:p.rev, title:p.courses[0].title, stageId:p.courses[0].stageId, note:p.courses[0].note, names:p.stages.map(s=>s.name).join(','), sync:document.querySelector('.course-sync')?.textContent.trim(), syncCls:document.querySelector('.course-sync')?.className, saveCls:document.querySelector('[data-cact="course-save"]')?.className, banner: !!document.querySelector('.course-banner.err') };
    })()`);
    assert(save54a.putN === 2 && save54a.putPath === 'courses/plan.dat' && !save54a.hasIM && save54a.dirs === 'courses,courses/s' && save54a.mkcols === 'courses,courses/s', '首次保存：父目录缺失先逐级建 courses / courses/s，再写入 courses/plan.dat ' + JSON.stringify({ putN: save54a.putN, dirs: save54a.dirs }));
    assert(save54a.kind === 'coursePlan' && save54a.schema === 1 && save54a.rev === 1 && save54a.title === '第3讲 循环结构' && save54a.stageId === 'l2' && save54a.note === '记得带练习本' && save54a.names === '零基础,入门,基础,进阶,提高,竞赛', '共享盘清单经 AAD 绑定解密校验为 coursePlan（rev=1，含课程与六个阶段） ' + JSON.stringify({ kind: save54a.kind, rev: save54a.rev, names: save54a.names }));
    assert(save54a.sync.startsWith('已同步') && save54a.syncCls.includes('ok') && !save54a.saveCls.includes('primary') && !save54a.banner, '保存后同步状态变为「已同步」，保存按钮不再高亮 ' + save54a.sync);
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await sleep(250);
    const noop54 = await ev(`return { puts: window.__dav54.calls.filter(c=>c.method==='PUT' && c.rel==='courses/plan.dat').length, toast: document.querySelector('#toast-root')?.textContent.trim() || '' };`);
    assert(noop54.puts === 2 && noop54.toast.includes('没有需要保存的修改'), '没有修改时点「保存」不写共享盘并提示 ' + JSON.stringify(noop54));

    /* 另一端（另一位老师）先保存：改备注 + 新增一门课程；本地改标题 → 条件写 If-Match 自动合并 */
    const other54 = await ev(`return (async()=>{
      const p = await window.__dav54Plan();
      const o = JSON.parse(JSON.stringify(p));
      o.courses[0].note = '远端补充备注';
      o.courses.push({ id:'c_t2', stageId:'l1', order:10, title:'远端课程', note:'别人加的', createdAt: Date.now(), updatedAt: Date.now(), useCount:0, lastUsedAt:0, lastUse:null, problems:[], materials:[] });
      await window.__dav54PutPlan(o);
      return { etag: window.__dav54.files['courses/plan.dat'].etag };
    })()`);
    await ev(`const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); const _b=document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-ico[data-cact="course-edit"]'); if(_b) _b.click(); return !!_b;`);
    await wait(`!!document.querySelector('.modal #cf-title')`, '编辑课程弹窗', 30);
    await sleep(130);
    const edit54 = await ev(`return { title: document.querySelector('#cf-title').value, note: document.querySelector('#cf-note').value, stage: document.querySelector('#cf-stage').value, h: document.querySelector('.modal h3')?.textContent.trim() };`);
    assert(edit54.title === '第3讲 循环结构' && edit54.note === '记得带练习本' && edit54.stage === 'l2' && edit54.h === '编辑课程', '编辑课程弹窗回填名称 / 备注 / 阶段 ' + JSON.stringify(edit54));
    await ev(`document.querySelector('#cf-title').value='第3讲 循环结构（本地改）'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === true && document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-title')?.textContent.trim()==='第3讲 循环结构（本地改）'`, '本地改名标脏', 30);
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && window.__dav54.files['courses/plan.dat'].etag !== '${other54.etag}' && !window.COURSE._debug.ui.saving`, '条件写合并保存', 80);
    await sleep(180);
    const merge54 = await ev(`return (async()=>{
      const d=window.__dav54, p=await window.__dav54Plan();
      const puts=d.calls.filter(c=>c.method==='PUT' && c.rel==='courses/plan.dat');
      const put=puts[puts.length-1];
      const c0=p.courses.find(c=>c.id==='${card54.cid}');
      return { rev:p.rev, n:p.courses.length, im:put.headers['If-Match'] || '', localTitle:c0 && c0.title, note:c0 && c0.note, hasC2:!!p.courses.find(c=>c.id==='c_t2'), cards:document.querySelectorAll('.course-card').length, toast:document.querySelector('#toast-root')?.textContent.trim() || '', sync:document.querySelector('.course-sync')?.textContent.trim() };
    })()`);
    assert(merge54.localTitle === '第3讲 循环结构（本地改）' && merge54.note === '远端补充备注' && merge54.hasC2 && merge54.n === 2 && merge54.cards === 2, '对方先保存时：本地改名与远端备注 / 新增课程自动合并，界面出现两门课程 ' + JSON.stringify({ title: merge54.localTitle, note: merge54.note, n: merge54.n }));
    assert(merge54.im === other54.etag && merge54.rev > 1 && merge54.sync.startsWith('已同步'), '条件写带裸 ETag 的 If-Match（与共享盘当前 ETag 一致），未发生 412 覆写 ' + JSON.stringify({ im: merge54.im, etag: other54.etag, rev: merge54.rev }));

    /* 真冲突：另一位老师把同名课程改名，本地改成另一个名字 → 弹出保存冲突面板（默认用共享盘最新） */
    await ev(`return (async()=>{
      const p = await window.__dav54Plan();
      const o = JSON.parse(JSON.stringify(p));
      o.courses.find(c=>c.id==='${card54.cid}').title = '别人改的课程名';
      o.courses.find(c=>c.id==='${card54.cid}').note = '远端备注二';
      await window.__dav54PutPlan(o);
      return true;
    })()`);
    await ev(`const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); const _b=document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-ico[data-cact="course-edit"]'); if(_b) _b.click(); return !!_b;`);
    await wait(`!!document.querySelector('.modal #cf-title')`, '再次编辑课程', 30);
    await sleep(100);
    await ev(`document.querySelector('#cf-title').value='我要的课程名'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === true`, '本地改名标脏（冲突前）', 30);
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .cf-item')`, '弹出保存冲突面板', 60);
    await sleep(150);
    const cf54 = await ev(`return (async()=>{
      const sh=document.querySelector('#sheet-root .csheet'); if (!sh) return { none:true };
      const opts=[...sh.querySelectorAll('.cf-item .cf-opt')]; const act=sh.querySelector('.cf-opt.active');
      const p = await window.__dav54Plan();
      return { title:sh.querySelector('.cs-title')?.textContent.trim(), items:sh.querySelectorAll('.cf-item').length, itemTitle:sh.querySelector('.cf-item .cf-title')?.textContent.trim() || '', active:act && act.textContent.trim(), opts:opts.map(b=>b.dataset.side + ':' + b.querySelector('b')?.textContent.trim()).join(','), remoteTxt:opts.find(b=>b.dataset.side==='remote')?.querySelector('span')?.textContent.trim(), localTxt:opts.find(b=>b.dataset.side==='local')?.querySelector('span')?.textContent.trim(), dirty:window.COURSE._debug.state().dirty, remoteTitle:(p.courses.find(c=>c.id==='${card54.cid}')).title };
    })()`);
    assert(cf54 && cf54.items === 1 && cf54.title === '保存冲突（1 处）' && cf54.itemTitle.includes('课程名称') && cf54.active.startsWith('用共享盘最新') && cf54.active.includes('别人改的课程名') && cf54.remoteTxt === '别人改的课程名' && cf54.localTxt === '我要的课程名',
      '同一处改成不同内容：弹出保存冲突面板，逐项给出「用共享盘最新 / 用我的」，默认选中共享盘最新 ' + JSON.stringify({ title: cf54.title, item: cf54.itemTitle, active: cf54.active }));
    assert(cf54.dirty === true && cf54.remoteTitle === '别人改的课程名', '冲突未确认前不覆盖共享盘，本地仍是未保存草稿 ' + JSON.stringify({ dirty: cf54.dirty, remote: cf54.remoteTitle }));
    await takeShot('course-conflict');
    await ev(`const loc=[...document.querySelectorAll('#sheet-root .cf-item .cf-opt')].find(b=>b.dataset.side==='local'); loc.click(); return true;`);
    await sleep(130);
    const cf54b = await ev(`const act=document.querySelector('#sheet-root .cf-opt.active'); return { side: act && act.dataset.side, dirty: window.COURSE._debug.state().dirty };`);
    assert(cf54b.side === 'local' && cf54b.dirty === true, '冲突项可切换为「用我的」（确认前不写入） ' + JSON.stringify(cf54b));
    await ev(`document.querySelector('#sheet-root [data-cact="conflict-confirm"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !document.querySelector('#sheet-root .csheet') && !window.COURSE._debug.ui.saving`, '冲突确认后写入共享盘', 80);
    await sleep(180);
    const cf54c = await ev(`return (async()=>{ const p=await window.__dav54Plan(); const c=p.courses.find(c=>c.id==='${card54.cid}'); return { title:c.title, note:c.note, sheet: !!document.querySelector('#sheet-root .csheet'), cardTitle:document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-title')?.textContent.trim() }; })()`);
    assert(cf54c.title === '我要的课程名' && cf54c.note === '远端备注二' && cf54c.cardTitle === '我要的课程名' && !cf54c.sheet, '选「用我的」确认后写入共享盘；未冲突的备注仍取共享盘最新 ' + JSON.stringify(cf54c));

    /* 保存失败：保留草稿 + 错误横幅，重试成功后清除 */
    await ev(`const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); const _b=document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-ico[data-cact="course-edit"]'); if(_b) _b.click(); return !!_b;`);
    await wait(`!!document.querySelector('.modal #cf-note')`, '编辑备注弹窗（失败前）', 30);
    await sleep(90);
    await ev(`document.querySelector('#cf-note').value='失败测试备注'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === true`, '改备注标脏', 30);
    await ev(`window.__dav54.fail = { method:'PUT', status:500, once:true, path:'courses/plan.dat' }; document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`!!document.querySelector('.course-banner.err') && !window.COURSE._debug.ui.saving`, '保存失败横幅', 60);
    await sleep(120);
    const fail54 = await ev(`return (async()=>{ const p=await window.__dav54Plan(); const st=window.COURSE._debug.state(); return { banner:document.querySelector('.course-banner.err')?.textContent.trim() || '', dirty:st.dirty, lastError:st.lastError, remoteNote:p.courses.find(c=>c.id==='${card54.cid}').note, sync:document.querySelector('.course-sync')?.textContent.trim(), saveCls:document.querySelector('[data-cact="course-save"]')?.className }; })()`);
    assert(fail54.dirty && fail54.lastError.includes('共享盘服务异常') && fail54.banner.includes('上次保存失败') && fail54.remoteNote === '远端备注二' && fail54.sync === '有未保存修改' && fail54.saveCls.includes('primary'),
      '保存失败：共享盘保持旧内容，本地保留未保存修改并显示失败横幅 ' + JSON.stringify({ err: fail54.lastError, banner: fail54.banner }));
    await takeShot('course-save-error');
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving && !document.querySelector('.course-banner.err')`, '重试保存成功', 80);
    await sleep(160);
    const retry54 = await ev(`return (async()=>{ const p=await window.__dav54Plan(); return { note:p.courses.find(c=>c.id==='${card54.cid}').note, banner: !!document.querySelector('.course-banner.err'), sync:document.querySelector('.course-sync')?.textContent.trim() }; })()`);
    assert(retry54.note === '失败测试备注' && !retry54.banner && retry54.sync.startsWith('已同步'), '重试保存成功：写入共享盘并清除失败横幅 ' + JSON.stringify(retry54));

    /* 有草稿时刷新：只提示共享盘有更新，不覆盖本地；点「载入最新」才放弃草稿 */
    await ev(`return (async()=>{
      const p = await window.__dav54Plan();
      const o = JSON.parse(JSON.stringify(p));
      o.courses.find(c=>c.id==='${card54.cid}').note = '远处修改';
      await window.__dav54PutPlan(o);
      return true;
    })()`);
    await ev(`const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); const _b=document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-ico[data-cact="course-edit"]'); if(_b) _b.click(); return !!_b;`);
    await wait(`!!document.querySelector('.modal #cf-title')`, '本地改标题弹窗（草稿）', 30);
    await sleep(90);
    await ev(`document.querySelector('#cf-title').value='草稿标题'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === true`, '草稿标脏', 30);
    await ev(`document.querySelector('[data-cact="course-refresh"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().remoteChanged === true && !window.COURSE._debug.ui.refreshBusy`, '刷新提示共享盘有更新', 60);
    await sleep(160);
    const draft54 = await ev(`const st=window.COURSE._debug.state(); const c=st.plan.courses.find(x=>x.id==='${card54.cid}'); return { title:c.title, note:c.note, dirty:st.dirty, remoteChanged:st.remoteChanged, warn: document.querySelector('.course-banner.warn')?.textContent.trim() || '', link: !!document.querySelector('.course-banner.warn [data-cact="course-load-latest"]') };`);
    assert(draft54.title === '草稿标题' && draft54.note === '失败测试备注' && draft54.dirty && draft54.remoteChanged && draft54.warn.includes('共享盘有更新') && draft54.link,
      '有草稿时刷新：不覆盖本地草稿，只显示「共享盘有更新」横幅与「载入最新」入口 ' + JSON.stringify({ title: draft54.title, warn: draft54.warn.slice(0, 24) }));
    await takeShot('course-draft-warn');
    await ev(`document.querySelector('[data-cact="course-load-latest"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal [data-yes]')`, '载入最新确认框', 30);
    await sleep(80);
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && window.COURSE._debug.state().remoteChanged === false && window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').note === '远处修改'`, '载入共享盘最新', 60);
    await sleep(150);
    const latest54 = await ev(`const st=window.COURSE._debug.state(); const c=st.plan.courses.find(x=>x.id==='${card54.cid}'); return { title:c.title, note:c.note, dirty:st.dirty, remoteChanged:st.remoteChanged, warn: !!document.querySelector('.course-banner.warn') };`);
    assert(latest54.title === '我要的课程名' && latest54.note === '远处修改' && !latest54.dirty && !latest54.remoteChanged && !latest54.warn, '「载入最新」放弃本地草稿，采用共享盘最新内容 ' + JSON.stringify(latest54));

    /* 54-B 添加题目：本机已同步作业候选 + 纯数字题号直接添加 + 重名校验 */
    await ev(`return (async()=>{
      const DB=window.__YS.DB;
      if (DB.state.ojHomeworks.some(h=>h.id==='hw_t54')) await DB.del('ojHomeworks','hw_t54');
      await DB.put('ojHomeworks', { id:'hw_t54', classNo:'420', hwId:'hw_t54', name:'循环练习', startTime:'', endTime:'', total:2, createdAt: Date.now(), problems:[ { probId:'1001', title:'A+B' }, { probId:'1002', title:'求和' } ] });
      const card=document.querySelector('.course-card[data-cid="${card54.cid}"]');
      if (!card.querySelector('.cc-probs')) card.querySelector('.cc-title').click();
      return true; })()`);
    await sleep(180);
    await ev(`(()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-add-problem"]').click(); return true;})(); return true;`);
    await wait(`window.__YS.V.sub === 'course-add' && !!document.querySelector('#course-add-q')`, '添加题目子页', 40);
    await sleep(180);
    const add54a = await ev(`return { head: document.querySelector('.course-sub-head .course-h')?.textContent.trim(), sub: document.querySelector('.course-sub-head .muted')?.textContent || '', count: document.querySelector('#course-add-count')?.textContent.trim(), candidates:[...document.querySelectorAll('#course-add-results .add-row')].map(r=>r.querySelector('.add-title')?.textContent.trim().replace(/\\s+/g,' ').trim()), focused: document.activeElement && document.activeElement.id, back: !document.querySelector('#btn-back').classList.contains('hidden'), empty: !!document.querySelector('.course-empty') };`);
    assert(add54a.head === '添加题目' && add54a.sub.includes('课程：我要的课程名') && add54a.count === '已选 0 题' && add54a.focused === 'course-add-q' && add54a.back && !add54a.empty, '添加题目子页：显示课程名与已选数量，输入框自动聚焦，返回键可见 ' + JSON.stringify({ head: add54a.head, count: add54a.count, focus: add54a.focused }));
    assert(add54a.candidates.includes('#1001 A+B') && add54a.candidates.includes('#1002 求和'), '搜索框下方列出本机已同步作业里的题目候选 ' + JSON.stringify(add54a.candidates));
    await ev(`document.querySelector('#course-add-results [data-cact="course-add-pick"][data-pid="1001"]').click(); return true;`);
    await wait(`document.querySelector('#course-add-count')?.textContent.trim() === '已选 1 题'`, '从候选添加第一题', 30);
    await ev(`const inp=document.querySelector('#course-add-q'); inp.value='2048'; inp.dispatchEvent(new Event('input', { bubbles:true })); return true;`);
    await sleep(700);
    const add54c = await ev(`const dir=document.querySelector('#course-add-results .add-direct'); const st=document.querySelector('#course-add-results .add-state'); return { has: !!dir, txt: dir && dir.textContent.replace(/\\s+/g,' ').trim(), btn: dir && dir.querySelector('[data-cact="course-add-direct"]')?.dataset.pid, state: st?.textContent.trim() || '', retry: !!(st && st.querySelector('[data-cact="course-add-retry"]')), rows: document.querySelectorAll('#course-add-results .add-row').length };`);
    assert(add54c.has && add54c.btn === '2048' && add54c.state.includes('没有搜到匹配的题目：换个关键词，或直接输入完整题号') && !add54c.retry, '浏览器环境（非 APK）不联网搜索，提示没有搜到；纯数字题号给出「直接添加 #题号」入口 ' + JSON.stringify({ btn: add54c.btn, state: add54c.state.slice(0, 22) }));
    await ev(`document.querySelector('#course-add-results [data-cact="course-add-direct"]').click(); return true;`);
    await wait(`document.querySelector('#course-add-count')?.textContent.trim() === '已选 2 题'`, '直接按题号添加', 30);
    const add54d = await ev(`const c=window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}'); return { pids:c.problems.map(p=>p.pid+':'+p.title).join('|'), count:document.querySelector('#course-add-count').textContent.trim(), toast: document.querySelector('#toast-root')?.textContent.trim() || '' };`);
    assert(add54d.pids === '1001:A+B|2048:题目 2048' && add54d.toast.includes('已添加 #2048'), '按题号直接添加成功（读不到标题时按「题目 题号」加入并提示已添加） ' + JSON.stringify({ pids: add54d.pids, toast: add54d.toast }));
    await ev(`return (async()=>{ const r=await window.COURSE.addProblem('${card54.cid}','1001','重复'); window.__dup54 = r; return r.ok; })()`);
    const dup54 = await ev(`return window.__dup54;`);
    assert(dup54.ok === false && dup54.reason === '该题目已在课程中', '同一题号不能重复加入课程 ' + JSON.stringify(dup54));
    await ev(`document.querySelector('[data-cact="course-add-done"]').click(); return true;`);
    await wait(`window.__YS.V.sub === null && window.__YS.V.tab === 'course' && document.querySelectorAll('.course-card[data-cid="${card54.cid}"] .cp-row').length === 2`, '完成添加返回课程页', 40);
    await sleep(150);
    const probs54 = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); return { rows:[...c.querySelectorAll('.cp-row')].map(r=>r.querySelector('.cp-pid')?.textContent.trim() + ' ' + r.querySelector('.cp-title')?.textContent.trim().replace(/\\s+/g,' ').trim()).join(' ; '), as:[...c.querySelectorAll('.cp-as')].map(b=>b.textContent.trim()).join(','), count:c.querySelector('.cc-count')?.textContent.trim(), act:c.querySelector('[data-cact="course-materials"]')?.textContent.trim() };`);
    assert(probs54.rows.includes('#1001 A+B') && probs54.rows.includes('#2048 题目 2048') && probs54.as === '题解 +,题解 +' && probs54.count === '2 题', '展开后的题目行显示序号 / 题号 / 标题 / 题解入口，课程题数更新为 2 ' + JSON.stringify({ rows: probs54.rows, count: probs54.count }));
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving && !!window.__dav54.files['courses/plan.dat']`, '保存新增题目', 80);
    await sleep(150);
    const savedProbs54 = await ev(`return (async()=>{ const p=await window.__dav54Plan(); return p.courses.find(c=>c.id==='${card54.cid}').problems.map(x=>x.pid).join(','); })()`);
    assert(savedProbs54 === '1001,2048', '保存后共享盘清单的题目顺序为 1001,2048 ' + savedProbs54);
    await takeShot('course-probs');

    /* 课程题目阅读器：复用阅读器打开独立题号页 /problem/{pid}（浏览器无原生抓取时显示错误态与重试） */
    await ev(`document.querySelector('.course-card[data-cid="${card54.cid}"] .cp-main').click(); return true;`);
    await wait(`!!window.__YS.V.reader && window.__YS.V.reader.course === true && window.__YS.V.reader.loading === false`, '课程题目阅读器（错误态）', 60);
    await sleep(150);
    const rd54 = await ev(`const r=window.__YS.V.reader; return { probId:r.probId, course:r.course, url:r.url, title:r.title, err:r.error || '', errUi: !!document.querySelector('#reader-root .reader-error'), titleUi: document.querySelector('#reader-root .reader-title')?.textContent.trim() || '', actions:[...document.querySelectorAll('#reader-root .reader-actions button')].map(b=>b.textContent.trim()).join(','), retry: !!document.querySelector('#reader-root [data-act="reader-retry"]'), openOj: !!document.querySelector('#reader-root [data-act="reader-open-oj"]') };`);
    assert(rd54.probId === '1001' && rd54.course && rd54.url.endsWith('/problem/1001') && rd54.title === 'A+B' && rd54.titleUi === 'A+B', '点题目复用阅读器打开独立题号页 /problem/1001，标题取题目标题 ' + JSON.stringify({ url: rd54.url, title: rd54.titleUi }));
    assert(rd54.err.includes('APK') && rd54.errUi && rd54.retry && rd54.openOj, '浏览器环境抓取失败时显示错误说明、重试与在 OJ 打开原页入口 ' + JSON.stringify({ err: rd54.err.slice(0, 24) }));
    await takeShot('course-reader-error');
    const hb54r = await ev(`const r = window.__ysHandleBack(); return { r, reader: window.__YS.V.reader, tab: window.__YS.V.tab, sub: window.__YS.V.sub };`);
    assert(hb54r.r === 'handled' && !hb54r.reader && hb54r.tab === 'course' && !hb54r.sub, '系统返回键关闭课程阅读器并回到课程页 ' + JSON.stringify(hb54r));

    /* 54-C 题解 / 资料：上传加密、类型与大小白名单、下载校验并使用缓存、内置预览与外部应用打开 */
    const up54 = await ev(`return (async()=>{
      const C=window.COURSE, d=window.__dav54;
      const bytes = new TextEncoder().encode('用前缀和做，记得开 long long');
      const r = await C.uploadBytes('题解说明.txt', bytes, 'solution', '${card54.cid}', '1001', 'text/plain');
      const path = r.asset && r.asset.path;
      const file = path ? d.files['courses/' + path] : null;
      const raw = file ? file.bytes : new Uint8Array(0);
      const txt = new TextDecoder().decode(raw);
      const p = await window.__dav54Plan();
      const a2 = p.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets[0] || {};
      return { ok:r.ok, path, plainLen: bytes.length, magic: Array.from(raw.slice(0,5)).join(','), encrypted: raw.length > bytes.length && txt.indexOf('前缀和') < 0 && txt.indexOf('long long') < 0, dirs: Object.keys(d.dirs).filter(k=>k.indexOf('${card54.cid}') >= 0).sort().join(','), name:a2.name, kind:a2.kind, mime:a2.mime, size:a2.size, shaLen:(a2.sha256||'').length, rev:a2.rev, pathInPlan:a2.path === path, dirty: C._debug.state().dirty, sync: document.querySelector('.course-sync')?.textContent.trim() || '', probs:[...document.querySelectorAll('.course-card[data-cid="${card54.cid}"] .cp-as')].map(b=>b.textContent.trim()).join(',') };
    })()`);
    assert(up54.ok && up54.path.indexOf(`s/l2/${card54.cid}/p/1001/a_`) === 0 && up54.path.endsWith('__r1.bin'), '题解上传到约定路径 courses/s/<阶段>/<课程>/p/<题号>/a_<id>__r1.bin ' + up54.path);
    assert(up54.magic === '89,83,67,49,1' && up54.encrypted && up54.dirs === `courses/s/l2/${card54.cid},courses/s/l2/${card54.cid}/p,courses/s/l2/${card54.cid}/p/1001`, '资料按目录逐级创建并加密为 YSC1 封套（密文不含明文内容） ' + JSON.stringify({ magic: up54.magic, dirs: up54.dirs }));
    assert(up54.name === '题解说明.txt' && up54.kind === 'solution' && up54.mime === 'text/plain' && up54.size === up54.plainLen && up54.shaLen === 64 && up54.rev === 1 && up54.pathInPlan, '清单记录题解名称 / 类型 / MIME / 大小 / SHA-256 / 版本与路径 ' + JSON.stringify({ name: up54.name, kind: up54.kind, size: up54.size }));
    assert(up54.dirty === false && up54.sync.startsWith('已同步') && up54.probs === '题解 1,题解 +', '上传后自动保存清单（不需要手动点保存），题目行题解数变为 1 ' + JSON.stringify({ sync: up54.sync, probs: up54.probs }));

    const rej54 = await ev(`return (async()=>{
      const C=window.COURSE; const cid='${card54.cid}';
      const b = s => new TextEncoder().encode(s);
      const r1 = await C.uploadBytes('bad.exe', b('x'), 'solution', cid, '1001');
      const r2 = await C.uploadBytes('empty.txt', new Uint8Array(0), 'solution', cid, '1001');
      const r3 = await C.uploadBytes('huge.txt', new Uint8Array(15*1024*1024 + 1), 'solution', cid, '1001');
      const r4 = await C.uploadBytes('x.txt', b('x'), 'solution', 'c_nope', '');
      return { r1:r1.reason, r2:r2.reason, r3:r3.reason, r4:r4.reason, ok1:r1.ok, ok2:r2.ok, ok3:r3.ok, ok4:r4.ok };
    })()`);
    assert(!rej54.ok1 && rej54.r1.includes('不支持的文件类型') && !rej54.ok2 && rej54.r2.includes('文件内容为空') && !rej54.ok3 && rej54.r3.includes('超过 15 MB') && !rej54.ok4 && rej54.r4.includes('课程不存在'),
      '上传校验：非白名单类型 / 空文件 / 超过 15 MB / 课程不存在 均被拒绝 ' + JSON.stringify(rej54));

    const dl54 = await ev(`return (async()=>{
      const C=window.COURSE, DB=window.__YS.DB;
      const a = C._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets[0];
      const r1 = await C.getAssetBytes(a);
      const r2 = await C.getAssetBytes(a);
      const cacheN = DB.state.courseAssetCache.length;
      const txt = new TextDecoder().decode(r1.bytes);
      const rec = window.__dav54.files['courses/' + a.path];
      const orig = rec.bytes.slice();
      const bad = rec.bytes.slice(); bad[bad.length - 1] ^= 0xff; rec.bytes = bad;
      await DB.del('courseAssetCache', a.path);
      let badErr = ''; try { await C.getAssetBytes(a); } catch (e) { badErr = e.code || e.message; }
      rec.bytes = orig;
      const r3 = await C.getAssetBytes(a);
      const sha = await C.sha256Hex(r1.bytes);
      return { cached1:r1.cached, cached2:r2.cached, cacheN, txt, badErr, back: new TextDecoder().decode(r3.bytes) === txt, shaOk: sha === a.sha256 };
    })()`);
    assert(dl54.cached1 === false && dl54.cached2 === true && dl54.cacheN === 1 && dl54.txt === '用前缀和做，记得开 long long' && dl54.back && dl54.shaOk,
      '下载题解：首次解密下载并写入本机缓存（上限 50 MB），第二次直读缓存；SHA-256 与清单一致 ' + JSON.stringify({ c1: dl54.cached1, c2: dl54.cached2, cache: dl54.cacheN }));
    assert(dl54.badErr === 'DECRYPT', '共享盘文件被篡改（清缓存后）解密失败并抛 DECRYPT ' + dl54.badErr);

    const pv54 = await ev(`return (async()=>{
      const C=window.COURSE;
      const a = C._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets[0];
      const out = {};
      window.__capOld54 = window.Capacitor;
      window.__open54 = null;
      window.Capacitor = { Plugins: { SigninNative: { openSharedFile: async o => { window.__open54 = { name:o.name, mime:o.mime, b64:o.base64 }; return { ok:true, app:'view' }; } } } };
      await C._debug.openAsset(a);
      const m=document.querySelector('#modal-root .modal');
      out.title = m && m.querySelector('.asset-preview-title') && m.querySelector('.asset-preview-title').textContent.trim();
      out.text = m && m.querySelector('.asset-preview-text') && m.querySelector('.asset-preview-text').textContent;
      out.hasExt = !!(m && m.querySelector('[data-ext]'));
      m.querySelector('[data-close]').click();
      const pdfBytes = new TextEncoder().encode('%PDF-1.4 course handout');
      const up = await C.uploadBytes('讲义.pdf', pdfBytes, 'handout', '${card54.cid}', '', 'application/pdf');
      window.__open54 = null;
      await C._debug.openAsset(up.asset);
      const o = window.__open54 || {};
      const dec = o.b64 ? atob(o.b64) : '';
      out.pdfOk = up.ok;
      out.openName = o.name; out.openMime = o.mime; out.openTxt = dec; out.modalAfter = !!document.querySelector('#modal-root .modal');
      const st = C._debug.state();
      const cc = st.plan.courses.find(c=>c.id==='${card54.cid}');
      out.mat = cc.materials.map(x=>x.name + ':' + x.kind + ':' + (x.path.indexOf('/m/a_') > 0)).join('|');
      out.assetsN = cc.problems.find(p=>p.pid==='1001').assets.length;
      window.Capacitor = window.__capOld54;
      return out;
    })()`);
    assert(pv54.title === '题解说明.txt' && pv54.text === '用前缀和做，记得开 long long' && pv54.hasExt, '文本类题解在软件内预览（前 300 KB），并可用其他应用打开 ' + JSON.stringify({ title: pv54.title, txt: pv54.text }));
    assert(pv54.pdfOk && pv54.openName === '讲义.pdf' && pv54.openMime === 'application/pdf' && pv54.openTxt === '%PDF-1.4 course handout' && !pv54.modalAfter, 'PDF 课程资料交给系统应用打开（原生 openSharedFile 收到文件名 / MIME / 内容） ' + JSON.stringify({ name: pv54.openName, mime: pv54.openMime }));
    assert(pv54.mat === '讲义.pdf:handout:true' && pv54.assetsN === 1, '课程资料存在 courses/s/<阶段>/<课程>/m/ 下，与题目题解分开 ' + pv54.mat);

    /* 题解面板：分类 tab / 空状态 / 预览 / 重命名 / 删除（只移除清单，保留共享盘文件） */
    await ev(`document.querySelector('.course-card[data-cid="${card54.cid}"] .cp-row .cp-as').click(); return true;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .as-tabs')`, '题解面板', 30);
    await sleep(130);
    const sh54a = await ev(`const sh=document.querySelector('#sheet-root .csheet'); return { title:sh.querySelector('.cs-title')?.textContent.replace(/\\s+/g,' ').trim(), tabs:[...sh.querySelectorAll('.as-tab')].map(b=>b.textContent.trim()+(b.classList.contains('active')?'*':'')).join('|'), rows:[...sh.querySelectorAll('.as-row')].map(r=>r.querySelector('.as-name').textContent.trim()+'|'+r.querySelector('.as-meta').textContent.trim()).join(';'), upBtn:sh.querySelector('[data-cact="asset-upload"]')?.textContent.trim() };`);
    assert(sh54a.title === '#1001 A+B' && sh54a.tabs === '题解 1*|标程 0|其他 0' && sh54a.rows.indexOf('题解说明.txt|') === 0 && sh54a.rows.indexOf('用其他应用打开') < 0 && sh54a.upBtn === '＋ 上传题解', '题目题解面板：标题为「#题号 标题」，分类 tab 为题解 / 标程 / 其他并显示数量 ' + JSON.stringify({ title: sh54a.title, tabs: sh54a.tabs, up: sh54a.upBtn }));
    await takeShot('course-asset-sheet');
    await ev(`document.querySelector('#sheet-root .as-tab[data-kind="code"]').click(); return true;`);
    await sleep(110);
    const sh54b = await ev(`const sh=document.querySelector('#sheet-root .csheet'); return { active: sh.querySelector('.as-tab.active')?.textContent.trim(), empty: sh.querySelector('.as-empty')?.textContent.trim(), up: sh.querySelector('[data-cact="asset-upload"]')?.textContent.trim(), rows: sh.querySelectorAll('.as-row').length };`);
    assert(sh54b.active === '标程 0' && sh54b.empty === '还没有标程，上传参考代码' && sh54b.up === '＋ 上传标程' && sh54b.rows === 0, '切换到「标程」：空状态提示与上传按钮文案跟随分类 ' + JSON.stringify(sh54b));
    await ev(`document.querySelector('#sheet-root .as-tab[data-kind="solution"]').click(); return true;`);
    await sleep(100);
    await ev(`document.querySelector('#sheet-root .as-row .as-main').click(); return true;`);
    await wait(`!!document.querySelector('#modal-root .modal .asset-preview-text')`, '面板内预览题解', 30);
    await sleep(90);
    const pv54b = await ev(`const m=document.querySelector('#modal-root .modal'); const t=m.querySelector('.asset-preview-text')?.textContent || ''; m.querySelector('[data-close]').click(); return { t, sheet: !!document.querySelector('#sheet-root .csheet') };`);
    assert(pv54b.t === '用前缀和做，记得开 long long' && pv54b.sheet, '点面板中的题解行打开预览弹窗，关闭后回到题解面板 ' + JSON.stringify(pv54b));
    await ev(`document.querySelector('#sheet-root .as-row .as-more').click(); return true;`);
    await wait(`!!document.querySelector('#modal-root [data-m="rename"]')`, '文件更多菜单', 30);
    await sleep(80);
    const menu54 = await ev(`return [...document.querySelectorAll('#modal-root [data-m]')].map(b=>b.dataset.m + ':' + b.textContent.trim()).join(',');`);
    assert(menu54 === 'open:预览,ext:用其他应用打开,rename:重命名（只改显示名）,del:删除（只从清单移除）', '文件菜单：预览 / 用其他应用打开 / 重命名（只改显示名）/ 删除（只从清单移除） ' + menu54);
    await ev(`document.querySelector('#modal-root [data-m="rename"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal #af-name')`, '重命名文件弹窗', 30);
    await sleep(90);
    await ev(`const i=document.querySelector('#af-name'); i.value='题解-v2.txt'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets[0].name === '题解-v2.txt' && window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving`, '重命名并自动保存', 60);
    await sleep(150);
    const ren54 = await ev(`return (async()=>{ const p=await window.__dav54Plan(); const a=p.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets[0]; return { name:a.name, pathSame:a.path==='${up54.path}', sheetName: document.querySelector('#sheet-root .as-name')?.textContent.trim() }; })()`);
    assert(ren54.name === '题解-v2.txt' && ren54.pathSame && ren54.sheetName === '题解-v2.txt', '重命名只改清单显示名（共享盘路径不变），面板就地刷新 ' + JSON.stringify(ren54));
    await ev(`document.querySelector('#sheet-root .as-row .as-more').click(); return true;`);
    await wait(`!!document.querySelector('#modal-root [data-m="del"]')`, '文件菜单（删除）', 30);
    await sleep(80);
    await ev(`document.querySelector('#modal-root [data-m="del"]').click(); return true;`);
    await wait(`!!document.querySelector('#modal-root [data-ok]')`, '删除文件确认框', 30);
    await sleep(80);
    await ev(`document.querySelector('#modal-root [data-ok]').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets.length === 0 && window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving`, '从清单移除题解并自动保存', 60);
    await sleep(160);
    const del54b = await ev(`return (async()=>{ const p=await window.__dav54Plan(); return { assets:p.courses.find(c=>c.id==='${card54.cid}').problems.find(p=>p.pid==='1001').assets.length, fileKept: !!window.__dav54.files['courses/${up54.path}'], empty: document.querySelector('#sheet-root .as-empty')?.textContent.trim(), cpAs: document.querySelector('.course-card[data-cid="${card54.cid}"] .cp-as')?.textContent.trim() }; })()`);
    assert(del54b.assets === 0 && del54b.fileKept && del54b.empty === '还没有题解，上传讲解文档或思路说明' && del54b.cpAs === '题解 +', '删除题解只从清单移除（共享盘文件保留，v1 不自动清理），题目行恢复「题解 +」 ' + JSON.stringify(del54b));

    /* 课程资料面板 */
    await ev(`document.querySelector('#sheet-root [data-cact="sheet-close"]').click(); return true;`);
    await sleep(90);
    await ev(`(()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-materials"]').click(); return true;})(); return true;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .mat-kind-row')`, '课程资料面板', 30);
    await sleep(100);
    const sh54c = await ev(`const sh=document.querySelector('#sheet-root .csheet'); const sel=sh.querySelector('#course-mat-kind'); const out={ title:sh.querySelector('.cs-title')?.textContent.replace(/\\s+/g,' ').trim(), rows:[...sh.querySelectorAll('.as-row')].map(r=>r.querySelector('.as-name').textContent.trim() + '|' + (r.querySelector('.as-kind')?.textContent.trim() || '') + '|' + r.querySelector('.as-meta').textContent.trim()).join(';'), kinds:[...sel.options].map(o=>o.value + ':' + o.textContent.trim()).join(','), up:sh.querySelector('[data-cact="asset-upload"]')?.textContent.trim() }; sel.value='notes'; sel.dispatchEvent(new Event('change', { bubbles:true })); out.matKind = window.COURSE._debug.ui.matKind; return out;`);
    assert(sh54c.title === '资料 · 我要的课程名' && sh54c.rows.indexOf('讲义.pdf|课件|') === 0 && sh54c.rows.includes('用其他应用打开') && sh54c.kinds === 'handout:课件,notes:讲义,code:代码,other:其他' && sh54c.up === '＋ 上传资料' && sh54c.matKind === 'notes',
      '课程资料面板：列出课件 / 讲义 / 代码分类与文件，非预览类型标注「用其他应用打开」 ' + JSON.stringify({ title: sh54c.title, rows: sh54c.rows.slice(0, 40), kinds: sh54c.kinds }));
    await takeShot('course-material-sheet');
    await ev(`document.querySelector('#sheet-root [data-cact="sheet-close"]').click(); return true;`);
    await sleep(90);
    const closed54 = await ev(`return { sheet: window.COURSE._debug.ui.sheet, root: document.querySelector('#sheet-root').innerHTML.length };`);
    assert(closed54.sheet === null && closed54.root === 0, '关闭面板后清空独立容器 #sheet-root ' + JSON.stringify(closed54));

    /* 54-D 截图分享：单课程长图 / 阶段与全部课程长图 / 分享弹窗 */
    const shot54 = await ev(`return (async()=>{
      const C=window.COURSE, st=C._debug.state();
      const c = st.plan.courses.find(x=>x.id==='${card54.cid}');
      const s1 = await C.makeCourseShot(c);
      const s2 = await C.makeStageShot('');
      const s3 = await C.makeStageShot('l2');
      let s4err=''; try { await C.makeStageShot('l_nope'); } catch(e) { s4err = e.message; }
      return { w1:s1.width, h1:s1.height, p1:s1.dataUrl.indexOf('data:image/png;base64,')===0, f1:s1.filename, w2:s2.width, h2:s2.height, f2:s2.filename, f3:s3.filename, h3:s3.height, s4err };
    })()`);
    assert(shot54.w1 === 750 && shot54.h1 > 300 && shot54.p1 && shot54.f1.indexOf('课程计划_') === 0 && shot54.f1.endsWith('.png') && shot54.f2.indexOf('全部阶段') > 0 && shot54.f3.indexOf('基础') > 0 && shot54.s4err === '阶段不存在',
      '截图 Canvas 生成 750 宽 PNG：单课程（' + shot54.w1 + '×' + shot54.h1 + '）、全部课程（' + shot54.w2 + '×' + shot54.h2 + '）、单阶段；阶段不存在时报错');
    await ev(`return (async()=>{ await window.COURSE.shareCourseShot('${card54.cid}'); return true; })()`);
    await wait(`!!document.querySelector('#modal-root .shot-img')`, '课程分享截图弹窗', 60);
    await sleep(150);
    const sh54d = await ev(`const m=document.querySelector('#modal-root .modal'); const img=m.querySelector('.shot-img'); return { title:m.querySelector('h3')?.textContent.trim(), src: img.src.indexOf('data:image/png')===0, meta:m.querySelector('.shot-meta')?.textContent.trim(), btns:[...m.querySelectorAll('.modal-foot button')].map(b=>b.textContent.trim()).join(',') };`);
    assert(sh54d.title === '分享课程 · 我要的课程名' && sh54d.src && sh54d.meta.includes('PNG') && sh54d.btns === '关闭,下载图片', '分享课程：弹窗预览长图，浏览器环境提供「下载图片」 ' + JSON.stringify(sh54d));
    await ev(`document.querySelector('#modal-root [data-close]').click(); return true;`);
    await sleep(90);
    await ev(`return (async()=>{ await window.COURSE.shareStageShot(''); return true; })()`);
    await wait(`!!document.querySelector('#modal-root .shot-img')`, '阶段分享截图弹窗', 60);
    const sh54e = await ev(`const m=document.querySelector('#modal-root .modal'); const out={ title:m.querySelector('h3')?.textContent.trim() }; m.querySelector('[data-close]').click(); return out;`);
    assert(sh54e.title === '分享全部课程', '分享阶段 / 全部课程：全部课程时标题为「分享全部课程」 ' + JSON.stringify(sh54e));
    await sleep(90);

    /* 编辑题目：上移 / 下移 / 删除需二次确认（只从清单移除，保存后生效） */
    await ev(`(()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-prob-edit"]').click(); return true;})(); return true;`);
    await sleep(140);
    const ed54a = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); return { editing: c.querySelectorAll('.cp-row.editing').length, rows: c.querySelectorAll('.cp-row').length, pids:[...c.querySelectorAll('.cp-row .cp-pid')].map(x=>x.textContent.trim()).join(','), btn:c.querySelector('[data-cact="course-prob-edit"]')?.textContent.trim(), mini:[...c.querySelectorAll('.cp-row')].map(r=>[...r.querySelectorAll('.cp-mini')].map(b=>b.textContent.trim()+(b.disabled?'(禁用)':'')).join('/')).join(' ; ') };`);
    assert(ed54a.editing === 2 && ed54a.rows === 2 && ed54a.btn === '完成' && ed54a.mini === '↑(禁用)/↓/删除 ; ↑/↓(禁用)/删除', '「编辑题目」进入编辑模式：每题出现上移 / 下移 / 删除，首行上移、末行下移禁用 ' + JSON.stringify({ editing: ed54a.editing, mini: ed54a.mini }));
    await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); const r=c.querySelector('.cp-row'); r.querySelector('.cp-mini:not([disabled])').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.map(p=>p.pid).join(',') === '2048,1001'`, '题目下移', 30);
    await sleep(120);
    const mv54a = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); return { dom:[...c.querySelectorAll('.cp-row .cp-pid')].map(x=>x.textContent.trim()).join(','), dirty: window.COURSE._debug.state().dirty };`);
    assert(mv54a.dom === '#2048,#1001' && mv54a.dirty, '题目下移：清单顺序与界面顺序同步变为 2048,1001 并标脏 ' + JSON.stringify(mv54a));
    await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); const rows=[...c.querySelectorAll('.cp-row')]; rows[1].querySelector('.cp-mini').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.map(p=>p.pid).join(',') === '1001,2048'`, '题目上移还原', 30);
    await sleep(120);
    await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); const rows=[...c.querySelectorAll('.cp-row')]; rows[1].querySelector('[data-cact="course-prob-del"]').click(); return true;`);
    await sleep(120);
    const del54a = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); const r=c.querySelectorAll('.cp-row')[1]; return { confirm: r.querySelector('.cp-confirm-t')?.textContent.trim(), ok: !!r.querySelector('[data-cact="course-prob-del-ok"]'), cancel: !!r.querySelector('[data-cact="course-prob-del-cancel"]'), pids: window.COURSE._debug.state().plan.courses.find(x=>x.id==='${card54.cid}').problems.map(p=>p.pid).join(',') };`);
    assert(del54a.confirm === '删除？' && del54a.ok && del54a.cancel && del54a.pids === '1001,2048', '点删除先出现行内「删除？」确认（删除 / 取消），未确认前不动清单 ' + JSON.stringify(del54a));
    await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); const r=c.querySelectorAll('.cp-row')[1]; r.querySelector('[data-cact="course-prob-del-cancel"]').click(); return true;`);
    await sleep(110);
    const del54a2 = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); const r=c.querySelectorAll('.cp-row')[1]; return { confirm: !!r.querySelector('.cp-confirm-t'), delBtn: !!r.querySelector('[data-cact="course-prob-del"]'), pids: window.COURSE._debug.state().plan.courses.find(x=>x.id==='${card54.cid}').problems.map(p=>p.pid).join(',') };`);
    assert(!del54a2.confirm && del54a2.delBtn && del54a2.pids === '1001,2048', '取消删除恢复编辑按钮，清单不变 ' + JSON.stringify(del54a2));
    await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); c.querySelectorAll('.cp-row')[1].querySelector('[data-cact="course-prob-del"]').click(); return true;`);
    await sleep(110);
    await ev(`document.querySelector('.course-card[data-cid="${card54.cid}"] .cp-row [data-cact="course-prob-del-ok"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.find(c=>c.id==='${card54.cid}').problems.map(p=>p.pid).join(',') === '1001'`, '确认删除题目', 30);
    await sleep(130);
    const del54a3 = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); return { rows:c.querySelectorAll('.cp-row').length, count:c.querySelector('.cc-count')?.textContent.trim(), dirty: window.COURSE._debug.state().dirty, toast: document.querySelector('#toast-root')?.textContent.trim() || '' };`);
    assert(del54a3.rows === 1 && del54a3.count === '1 题' && del54a3.dirty && del54a3.toast.includes('已删除题目'), '确认后题目从清单移除（点保存后生效），题数变为 1 ' + JSON.stringify({ rows: del54a3.rows, count: del54a3.count }));
    await ev(`(()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-prob-edit"]').click(); return true;})(); return true;`);
    await sleep(110);
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving`, '保存删除题目', 80);
    await sleep(150);
    const savedDel54 = await ev(`return (async()=>{ const p=await window.__dav54Plan(); return p.courses.find(c=>c.id==='${card54.cid}').problems.map(x=>x.pid).join(','); })()`);
    assert(savedDel54 === '1001', '保存后共享盘清单只剩 1001（删除按「保存」才生效） ' + savedDel54);

    /* 课程菜单：复制 / 删除 / 上移下移禁用态 */
    await ev(`const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); const _b=document.querySelector('.course-card[data-cid="${card54.cid}"] .cc-ico[data-cact="course-menu"]'); if(_b) _b.click(); return !!_b;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .menu-list')`, '课程菜单', 30);
    await sleep(110);
    const mn54 = await ev(`const sh=document.querySelector('#sheet-root .csheet'); return { title: sh.querySelector('.cs-title')?.textContent.trim(), items:[...sh.querySelectorAll('.menu-item')].map(b=>b.textContent.trim()+(b.disabled?'(禁用)':'')).join('|'), foot: sh.querySelector('.cs-foot')?.textContent.trim() || '' };`);
    assert(mn54.title === '《我要的课程名》' && mn54.items === '重命名 / 编辑备注与阶段|复制课程|上移(禁用)|下移(禁用)|分享此课程（生成图片）|删除课程' && mn54.foot.includes('阶段：基础') && mn54.foot.includes('点「保存」后生效'),
      '课程菜单：「⋯」含编辑 / 复制 / 上移 / 下移 / 分享 / 删除，单一课程时上下移禁用 ' + JSON.stringify({ title: mn54.title, items: mn54.items }));
    await takeShot('course-menu-sheet');
    await ev(`document.querySelector('#sheet-root [data-cact="course-dup"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.length === 3 && !document.querySelector('#sheet-root .csheet')`, '复制课程', 40);
    await sleep(150);
    const dup54b = await ev(`const st=window.COURSE._debug.state(); const cp=st.plan.courses.find(c=>c.title.indexOf('副本') > 0); return { n:st.plan.courses.length, title:cp && cp.title, copyId: cp && cp.id, useCount: cp && cp.useCount, pids: cp && cp.problems.map(p=>p.pid).join(','), dirty:st.dirty, cards:document.querySelectorAll('.course-card').length };`);
    assert(dup54b.n === 3 && dup54b.title === '我要的课程名 副本' && dup54b.useCount === 0 && dup54b.pids === '1001' && dup54b.dirty && dup54b.cards === 3, '复制课程：生成「… 副本」，使用次数清零、题目一并复制 ' + JSON.stringify({ title: dup54b.title, pids: dup54b.pids }));
    await ev(`const _c=document.querySelector('.course-card[data-cid="${dup54b.copyId}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); const _b=document.querySelector('.course-card[data-cid="${dup54b.copyId}"] .cc-ico[data-cact="course-menu"]'); if(_b) _b.click(); return !!_b;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .menu-list')`, '副本菜单', 30);
    await sleep(90);
    await ev(`document.querySelector('#sheet-root [data-cact="course-del"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal [data-yes]')`, '删除课程确认框', 30);
    await sleep(90);
    const delC54 = await ev(`const m=document.querySelector('#modal-root .modal'); return { h: m.querySelector('h3')?.textContent.trim(), p: m.querySelector('p')?.textContent || '', yes: m.querySelector('[data-yes]')?.textContent.trim() };`);
    assert(delC54.h === '删除课程' && delC54.p.includes('《我要的课程名 副本》') && delC54.p.includes('共享盘上的资料文件会保留') && delC54.p.includes('点「保存」后才会写入共享盘') && delC54.yes === '删除',
      '删除课程需确认：说明只从清单移除、点保存后生效、共享盘资料文件保留 ' + JSON.stringify({ h: delC54.h }));
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`window.COURSE._debug.state().plan.courses.length === 2`, '确认删除副本课程', 40);
    await sleep(140);
    const delC54b = await ev(`const st=window.COURSE._debug.state(); return { n:st.plan.courses.length, dirty:st.dirty, ids:st.plan.courses.map(c=>c.id).join(','), cards:document.querySelectorAll('.course-card').length };`);
    assert(delC54b.n === 2 && delC54b.dirty && delC54b.cards === 2, '删除课程只从清单移除，未保存前共享盘不变（仍为 dirty） ' + JSON.stringify({ n: delC54b.n, dirty: delC54b.dirty }));
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving`, '保存删除课程', 80);
    await sleep(150);
    const delC54c = await ev(`return (async()=>{ const p=await window.__dav54Plan(); return p.courses.map(c=>c.id).join(','); })()`);
    assert(delC54c.split(',').length === 2 && delC54c.includes(card54.cid) && delC54c.includes('c_t2'), '保存后共享盘清单剩两门课程（原课程与另一位老师新增的课程） ' + delC54c);

    /* 54-E 阶段管理：增删改排序 */
    await ev(`document.querySelector('.stage-chip.stage-manage').click(); return true;`);
    await wait(`window.__YS.V.sub === 'course-stages' && document.querySelectorAll('.stage-item').length === 6`, '阶段管理子页', 40);
    await sleep(150);
    const sg54a = await ev(`return { h: document.querySelector('.course-sub-head .course-h')?.textContent.trim(), names:[...document.querySelectorAll('.stage-item .stage-item-name')].map(x=>x.textContent.trim()).join(','), desc0: document.querySelector('.stage-item .stage-item-desc')?.textContent.trim(), addInput: !!document.querySelector('#course-stage-new'), addBtn: document.querySelector('[data-cact="course-stage-add"]')?.textContent.trim(), back: !document.querySelector('#btn-back').classList.contains('hidden') };`);
    assert(sg54a.h === '阶段管理' && sg54a.names === '零基础,入门,基础,进阶,提高,竞赛' && sg54a.desc0.includes('门课程') && sg54a.addInput && sg54a.addBtn === '添加' && sg54a.back, '阶段管理页：按顺序列出六个默认阶段（含说明与课程数）与新增阶段表单 ' + JSON.stringify({ names: sg54a.names, desc0: sg54a.desc0 }));
    await takeShot('course-stages');
    await ev(`const i=document.querySelector('#course-stage-new'); i.value='CSP-J 冲刺'; document.querySelector('[data-cact="course-stage-add"]').click(); return true;`);
    await wait(`document.querySelectorAll('.stage-item').length === 7`, '新增阶段', 40);
    await sleep(140);
    const sg54b = await ev(`const items=[...document.querySelectorAll('.stage-item')]; const last=items[items.length-1]; return { n:items.length, last: last.querySelector('.stage-item-name')?.textContent.trim(), dirty: window.COURSE._debug.state().dirty, sid: window.COURSE._debug.state().plan.stages[window.COURSE._debug.state().plan.stages.length-1].id };`);
    assert(sg54b.n === 7 && sg54b.last === 'CSP-J 冲刺' && sg54b.dirty, '新增阶段「CSP-J 冲刺」排在最后并标脏 ' + JSON.stringify({ n: sg54b.n, last: sg54b.last }));
    await ev(`const items=[...document.querySelectorAll('.stage-item')]; items[items.length-1].querySelector('[data-cact="course-stage-rename"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal #sf-name')`, '编辑阶段弹窗', 30);
    await sleep(130);
    const sg54c0 = await ev(`return { h: document.querySelector('.modal h3')?.textContent.trim(), name: document.querySelector('#sf-name').value, desc: document.querySelector('#sf-desc').value };`);
    assert(sg54c0.h === '编辑阶段' && sg54c0.name === 'CSP-J 冲刺' && sg54c0.desc === '', '编辑阶段弹窗回填名称与说明 ' + JSON.stringify(sg54c0));
    await ev(`document.querySelector('#sf-name').value='冲刺班'; document.querySelector('#sf-desc').value='赛前集训'; document.querySelector('.modal [data-ok]').click(); return true;`);
    await wait(`[...document.querySelectorAll('.stage-item .stage-item-name')].some(x=>x.textContent.trim()==='冲刺班')`, '重命名阶段', 40);
    await sleep(140);
    const sg54c = await ev(`const items=[...document.querySelectorAll('.stage-item')]; const last=items[items.length-1]; return { names: items.map(x=>x.querySelector('.stage-item-name').textContent.trim()).join(','), lastDesc: last.querySelector('.stage-item-desc')?.textContent.trim() };`);
    assert(sg54c.names === '零基础,入门,基础,进阶,提高,竞赛,冲刺班' && sg54c.lastDesc.includes('赛前集训') && sg54c.lastDesc.includes('0 门课程'), '阶段改名与说明生效 ' + JSON.stringify(sg54c));
    await ev(`const items=[...document.querySelectorAll('.stage-item')]; items[items.length-1].querySelector('[data-cact="course-stage-up"]').click(); return true;`);
    await wait(`[...document.querySelectorAll('.stage-item .stage-item-name')].map(x=>x.textContent.trim()).join(',') === '零基础,入门,基础,进阶,提高,冲刺班,竞赛'`, '阶段上移', 40);
    assert(true, '阶段上移：冲刺班移到竞赛之前');
    await ev(`const items=[...document.querySelectorAll('.stage-item')]; items[items.length-2].querySelector('[data-cact="course-stage-del"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal [data-yes]')`, '删除阶段确认框', 30);
    await sleep(100);
    const sg54d0 = await ev(`const m=document.querySelector('#modal-root .modal'); return { h:m.querySelector('h3')?.textContent.trim(), p:m.querySelector('p')?.textContent || '' };`);
    assert(sg54d0.h === '删除阶段' && sg54d0.p.includes('将删除阶段「冲刺班」') && sg54d0.p.includes('点「保存」后生效'), '删除阶段需确认并提示点保存后生效 ' + JSON.stringify(sg54d0));
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`document.querySelectorAll('.stage-item').length === 6 && !window.COURSE._debug.ui.saving`, '删除阶段', 40);
    await sleep(140);
    const sg54d = await ev(`return { names:[...document.querySelectorAll('.stage-item .stage-item-name')].map(x=>x.textContent.trim()).join(','), stages: window.COURSE._debug.state().plan.stages.map(s=>s.name).join(','), dirty: window.COURSE._debug.state().dirty };`);
    assert(sg54d.names === '零基础,入门,基础,进阶,提高,竞赛' && sg54d.stages === '零基础,入门,基础,进阶,提高,竞赛' && sg54d.dirty, '删除阶段后恢复六个默认阶段（点保存后写入共享盘） ' + JSON.stringify(sg54d));
    const hb54s = await ev(`const r=window.__ysHandleBack(); return { r, sub: window.__YS.V.sub, tab: window.__YS.V.tab };`);
    assert(hb54s.r === 'handled' && !hb54s.sub && hb54s.tab === 'course', '系统返回键从阶段管理回到课程页 ' + JSON.stringify(hb54s));
    await ev(`document.querySelector('[data-cact="course-save"]').click(); return true;`);
    await wait(`window.COURSE._debug.state().dirty === false && !window.COURSE._debug.ui.saving`, '保存阶段改动', 80);
    await sleep(150);

    /* 54-F 使用课程：选班 / 预填打开新建页（不自动提交）/ 回查核对后记使用次数 / 同名二次确认 / 手动标记 */
    await ev(`return (async()=>{
      const DB=window.__YS.DB;
      for (const cid of ['cls_t54','cls_t54u']) { const old=DB.state.classes.find(c=>c.id===cid); if (old) { for (const s of DB.state.students.filter(x=>x.classId===cid)) await DB.del('students', s.id); await DB.del('classes', cid); } }
      await DB.put('classes', { id:'cls_t54', name:'课程使用班', ojClassNo:'420', createdAt: Date.now() });
      await DB.put('classes', { id:'cls_t54u', name:'未绑定班', createdAt: Date.now() });
      await DB.put('students', { id:'stu_t54a', classId:'cls_t54', name:'使用甲', gender:'男', phone:'13800000054', ojAccount:'wc54a', status:'在读', createdAt: Date.now() });
      await DB.put('students', { id:'stu_t54b', classId:'cls_t54', name:'使用乙', gender:'女', phone:'13800000055', ojAccount:'wc54b', status:'在读', createdAt: Date.now() });
      window.OJ.isNative = () => true;
      window.__use54List = [{ hwId:'hw_old54', name:'旧作业', classNo:'420' }];
      window.__use54OpenN = 0;
      window.OJ.fetchHomeworkList = async (c, o) => ({ ok:true, homeworks: window.__use54List.slice() });
      window.OJ.openHomeworkCreate = async a => { window.__use54OpenN++; window.__use54 = a; return { ok:true, filled:{ title:1, desc:1, startAt:1, endAt:1 }, picked:1, tried:1, pass:0, fields:[] }; };
      window.OJ.verifyNewHomework = async (c, t, known) => { window.__use54v = { classNo:String(c), title:t, known:(known||[]).slice() }; return { ok:true, found:true, hw:{ hwId:'hw_made54', name:t }, newCount:1, total:2 }; };
      return true;
    })()`);
    await ev(`(()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-use"]').click(); return true;})(); return true;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .use-body')`, '使用课程面板', 30);
    await sleep(140);
    const use54a = await ev(`const sh=document.querySelector('#sheet-root .csheet'); const sel=sh.querySelector('#use-class'); const d=new Date(Date.now()+7*86400000); const pad=n=>String(n).padStart(2,'0'); const exp=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); return { title:sh.querySelector('.cs-title')?.textContent.replace(/\\s+/g,' ').trim(), opts:[...sel.options].map(o=>o.value + ':' + o.textContent.trim()).join('|'), optCls: sel.value, titleVal: sh.querySelector('#use-title')?.value, endVal: sh.querySelector('#use-end')?.value, exp, endMin: sh.querySelector('#use-end')?.getAttribute('min'), today: window.U.today(), descVal: sh.querySelector('#use-desc')?.value, probs: sh.querySelector('.use-probs')?.textContent.replace(/\\s+/g,' ').trim(), unbound: sh.querySelector('.use-body .muted.small')?.textContent || '', manual: !!sh.querySelector('.use-manual'), openBtn: sh.querySelector('[data-cact="use-open"]')?.textContent.trim(), openDisabled: sh.querySelector('[data-cact="use-open"]')?.disabled, note: sh.querySelector('.use-body > .muted.small:last-of-type')?.textContent || '' };`);
    assert(use54a.title === '使用课程 · 我要的课程名' && use54a.opts.indexOf('cls_t54:课程使用班 · OJ 班号 420 · 2 人') >= 0 && use54a.opts.indexOf('cls_t54u') < 0, '使用面板只列出已绑定 OJ 班号的班级（含班号与人数） ' + JSON.stringify({ opts: use54a.opts.slice(0, 80) }));
    assert(use54a.titleVal === '我要的课程名' && use54a.endVal === use54a.exp && use54a.endMin === use54a.today && use54a.descVal === '' && use54a.probs.includes('共 1 题') && use54a.probs.includes('1. #1001 A+B') && use54a.unbound.includes('未绑定班'), '默认作业名 = 课程名、截止 = 7 天后 23:59、说明默认空（不把课程内部备注发给学生）、列出题目 ' + JSON.stringify({ t: use54a.titleVal, end: use54a.endVal, probs: use54a.probs.slice(0, 30) }));
    assert(use54a.openBtn === '打开 OJ 新建页' && !use54a.openDisabled && !use54a.manual, '未打开前只提供「打开 OJ 新建页」，不显示核对与手动标记 ' + JSON.stringify({ btn: use54a.openBtn }));
    await ev(`const sel=document.querySelector('#use-class'); sel.value='cls_t54'; sel.dispatchEvent(new Event('change', { bubbles:true })); const d=document.querySelector('#use-desc'); d.value='完成第3讲练习'; document.querySelector('[data-cact="use-open"]').click(); return true;`);
    await wait(`window.COURSE._debug.ui.use && window.COURSE._debug.ui.use.stage === 'opened'`, '打开 OJ 新建页（预填）', 60);
    await sleep(150);
    const use54b = await ev(`const u=window.COURSE._debug.ui.use; const sh=document.querySelector('#sheet-root .csheet'); return { use:{ classId:u.classId, title:u.title, endDate:u.endDate, desc:u.desc, baseline:u.baseline }, call: window.__use54, openN: window.__use54OpenN, stateCls: sh.querySelector('.use-state')?.className, stateTxt: sh.querySelector('.use-state')?.textContent.trim(), btns:[...sh.querySelectorAll('.cs-foot button')].map(b=>b.textContent.trim()).join('|'), manual: !!sh.querySelector('[data-cact="use-manual"]'), fields:[...sh.querySelectorAll('.use-body input, .use-body textarea, .use-body select')].map(x=>x.disabled).join(',') };`);
    assert(use54b.call.classNo === '420' && use54b.call.title === '我要的课程名' && use54b.call.desc === '完成第3讲练习' && use54b.call.endAt === use54a.exp + 'T23:59' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(use54b.call.startAt) && use54b.call.problemIds.join(',') === '1001',
      '打开新建作业页：传入班号、标题、说明、开始时间、截止时间（当日 23:59）与题目列表 [' + use54b.call.problemIds.join(',') + '] ' + JSON.stringify({ end: use54b.call.endAt, start: use54b.call.startAt }));
    assert(JSON.stringify(use54b.use.baseline) === JSON.stringify(['hw_old54']) && use54b.openN === 1, '打开前先读取班级现有作业作为基线（hw_old54），用于回查新作业 ' + JSON.stringify(use54b.use.baseline));
    assert(use54b.stateCls.includes('ok') && use54b.stateTxt.includes('已在 OJ 打开新建作业页') && use54b.stateTxt.includes('已预填：标题、说明、开始时间、截止时间') && use54b.stateTxt.includes('已自动勾选题目 1/1') && use54b.btns === '重新打开新建页|我已提交，核对结果' && use54b.manual && use54b.fields === 'true,true,true,true',
      '打开后面板显示预填结果，按钮切换为「重新打开新建页 / 我已提交，核对结果」并锁住表单 ' + JSON.stringify({ st: use54b.stateTxt.slice(0, 60), btns: use54b.btns }));
    await takeShot('course-use-opened');
    await ev(`document.querySelector('#sheet-root [data-cact="use-verify"]').click(); return true;`);
    await wait(`window.COURSE._debug.ui.use && window.COURSE._debug.ui.use.stage === 'done'`, '核对到新作业并记录使用', 60);
    await sleep(180);
    const use54c = await ev(`return (async()=>{
      const u=window.COURSE._debug.ui.use, st=window.COURSE._debug.state(), sh=document.querySelector('#sheet-root .csheet');
      const c=st.plan.courses.find(x=>x.id==='${card54.cid}');
      const p=await window.__dav54Plan(); const pc=p.courses.find(x=>x.id==='${card54.cid}');
      return { v: window.__use54v, doneTxt: sh.querySelector('.use-done-t')?.textContent.trim() || '', doneS: sh.querySelector('.use-done-s')?.textContent.trim() || '', btns:[...sh.querySelectorAll('.use-done .btn')].map(b=>b.textContent.trim()).join('|'), useCount:c.useCount, lastUse:c.lastUse, lastUsedAt:c.lastUsedAt>0, remoteUse:pc.useCount, remoteHw: pc.lastUse && pc.lastUse.hwId, dirty:st.dirty };
    })()`);
    assert(use54c.v && use54c.v.classNo === '420' && use54c.v.title === '我要的课程名' && JSON.stringify(use54c.v.known) === JSON.stringify(['hw_old54']), '核对时用打开前的作业基线对比，找出新作业 hw_made54 ' + JSON.stringify(use54c.v && use54c.v.known));
    assert(use54c.doneTxt.includes('已在「课程使用班」创建作业《我要的课程名》') && use54c.doneTxt.includes('#hw_made54') && use54c.btns === '查看作业|知道了', '核对成功：显示创建的作业与编号，提供「查看作业 / 知道了」 ' + JSON.stringify({ t: use54c.doneTxt, btns: use54c.btns }));
    assert(use54c.useCount === 1 && use54c.lastUse && use54c.lastUse.hwId === 'hw_made54' && use54c.lastUse.classId === 'cls_t54' && use54c.lastUse.className === '课程使用班' && !use54c.dirty && use54c.remoteUse === 1 && use54c.remoteHw === 'hw_made54',
      '核对到新作业才记录使用：使用次数 +1、最近使用班级与作业编号，并自动保存到共享盘 ' + JSON.stringify({ cnt: use54c.useCount, last: use54c.lastUse, remote: use54c.remoteUse }));
    await takeShot('course-use-done');
    await ev(`document.querySelector('#sheet-root [data-cact="sheet-close"]').click(); return true;`);
    await sleep(120);
    const cardAfterUse = await ev(`const c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); return { meta:[...c.querySelectorAll('.cc-meta span')].map(x=>x.textContent.trim()).join('|') };`);
    assert(cardAfterUse.meta.includes('用过 1 次') && cardAfterUse.meta.includes('课程使用班'), '课程卡片展开后显示用过次数与最近使用的班级 ' + cardAfterUse.meta);

    /* 同名作业二次确认 → 再次打开 → 手动标记已使用 */
    await ev(`window.__use54List.push({ hwId:'hw_made54', name:'我要的课程名', classNo:'420' }); (()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-use"]').click(); return true;})(); return true;`);
    await wait(`!!document.querySelector('#sheet-root .csheet .use-body')`, '再次打开使用面板', 30);
    await sleep(120);
    await ev(`const sel=document.querySelector('#use-class'); sel.value='cls_t54'; sel.dispatchEvent(new Event('change', { bubbles:true })); document.querySelector('[data-cact="use-open"]').click(); return true;`);
    await wait(`window.COURSE._debug.ui.use && window.COURSE._debug.ui.use.stage === 'form' && !!window.COURSE._debug.ui.use.confirmSame`, '同名作业二次确认', 60);
    await sleep(140);
    const use54d = await ev(`const u=window.COURSE._debug.ui.use; const sh=document.querySelector('#sheet-root .csheet'); return { msg: u.msg, openN: window.__use54OpenN, stateTxt: sh.querySelector('.use-state')?.textContent.trim() || '', opened: u.opened, btn: sh.querySelector('[data-cact="use-open"]')?.textContent.trim() };`);
    assert(use54d.opened === false && use54d.openN === 1 && use54d.msg.includes('该班已有同名作业《我要的课程名》') && use54d.btn === '打开 OJ 新建页', '班级已有同名作业时先停下并提示，再点一次才继续（不会重复创建） ' + JSON.stringify({ msg: use54d.msg.slice(0, 26), openN: use54d.openN }));
    await ev(`document.querySelector('[data-cact="use-open"]').click(); return true;`);
    await wait(`window.COURSE._debug.ui.use && window.COURSE._debug.ui.use.stage === 'opened' && window.__use54OpenN === 2`, '再次打开新建页', 60);
    await sleep(140);
    const use54e = await ev(`const u=window.COURSE._debug.ui.use; return { baseline:u.baseline, confirmSame:u.confirmSame, openN:window.__use54OpenN, call: window.__use54 };`);
    assert(use54e.baseline.length === 2 && use54e.call.title === '我要的课程名' && use54e.openN === 2, '确认后再次打开新建页，基线包含现有两份作业 ' + JSON.stringify({ baseline: use54e.baseline }));
    await ev(`document.querySelector('#sheet-root [data-cact="use-manual"]').click(); return true;`);
    await wait(`!!document.querySelector('.modal [data-yes]')`, '手动标记确认框', 30);
    await sleep(90);
    const use54f0 = await ev(`const m=document.querySelector('#modal-root .modal'); return { h:m.querySelector('h3')?.textContent.trim(), p:m.querySelector('p')?.textContent || '', yes:m.querySelector('[data-yes]')?.textContent.trim() };`);
    assert(use54f0.h === '手动标记已使用' && use54f0.p.includes('使用次数 +1') && use54f0.p.includes('不核对 OJ 上是否真的建了作业') && use54f0.yes === '标记已使用', '手动标记需确认并说明不核对 OJ' + JSON.stringify(use54f0));
    await ev(`document.querySelector('.modal [data-yes]').click(); return true;`);
    await wait(`window.COURSE._debug.ui.use && window.COURSE._debug.ui.use.stage === 'done'`, '手动标记完成', 60);
    await sleep(180);
    const use54f = await ev(`return (async()=>{ const st=window.COURSE._debug.state(); const c=st.plan.courses.find(x=>x.id==='${card54.cid}'); const p=await window.__dav54Plan(); const sh=document.querySelector('#sheet-root .csheet'); return { cnt:c.useCount, hw:c.lastUse && c.lastUse.hwId, doneTxt:sh.querySelector('.use-done-t')?.textContent.trim() || '', remote:(p.courses.find(x=>x.id==='${card54.cid}')).useCount, dirty:st.dirty, viewBtn: !!sh.querySelector('[data-cact="use-open-hw"]') }; })()`);
    assert(use54f.cnt === 2 && use54f.hw === '' && use54f.doneTxt.includes('已手动标记为已使用（使用次数 +1）') && !use54f.viewBtn && use54f.remote === 2 && !use54f.dirty,
      '手动标记已使用：使用次数再 +1（共 2 次），无作业编号时不显示「查看作业」，已自动保存 ' + JSON.stringify({ cnt: use54f.cnt, hw: use54f.hw, remote: use54f.remote }));
    await ev(`document.querySelector('#sheet-root [data-cact="sheet-close"]').click(); return true;`);
    await sleep(110);
    await ev(`const O=window.OJ, o=window.__ojOrig54; O.isNative=o.isNative; O.searchProblems=o.searchProblems; O.fetchStandaloneProblem=o.fetchStandaloneProblem; O.fetchHomeworkList=o.fetchHomeworkList; O.openHomeworkCreate=o.openHomeworkCreate; O.verifyNewHomework=o.verifyNewHomework; return true;`);

    /* 54-G 三 tab 适配与返回：面板优先关闭 / 设置返回课程 / 子页返回 / 滑动屏蔽 */
    await ev(`(()=>{const _c=document.querySelector('.course-card[data-cid="${card54.cid}"]'); if(_c && !_c.classList.contains('open')) _c.querySelector('.cc-row').click(); document.querySelector('.course-card[data-cid="${card54.cid}"] [data-cact="course-materials"]').click(); return true;})(); return true;`);
    await wait(`!!document.querySelector('#sheet-root .csheet')`, '打开资料面板（测试返回键）', 30);
    const hb54a = await ev(`const r=window.__ysHandleBack(); return { r, sheet: window.COURSE._debug.ui.sheet, root: document.querySelector('#sheet-root').innerHTML.length, tab: window.__YS.V.tab };`);
    assert(hb54a.r === 'handled' && hb54a.sheet === null && hb54a.root === 0 && hb54a.tab === 'course', '系统返回键先关闭课程底部面板，仍留在课程页 ' + JSON.stringify(hb54a));
    await ev(`document.querySelector('#btn-settings').click(); return true;`);
    await wait(`window.__YS.V.tab === 'settings' && !!document.querySelector('#set-hero-ver')`, '从课程页进设置', 40);
    await sleep(150);
    const set54 = await ev(`const g=document.querySelector('#btn-settings'); return { tab:window.__YS.V.tab, tabPrev:window.__YS.V.tabPrev, gearActive:g.classList.contains('active'), barHidden:document.querySelector('#class-bar').classList.contains('hidden'), navActive:document.querySelectorAll('.nav-item.active').length };`);
    assert(set54.tab === 'settings' && set54.tabPrev === 'course' && set54.gearActive && set54.navActive === 0, '课程页点齿轮进设置：记录来源 tabPrev=course，齿轮高亮、底栏不高亮 ' + JSON.stringify(set54));
    const hb54b = await ev(`const r=window.__ysHandleBack(); return { r, tab:window.__YS.V.tab, tabPrev:window.__YS.V.tabPrev, sub:window.__YS.V.sub };`);
    await sleep(160);
    const back54 = await ev(`const g=document.querySelector('#btn-settings'); const a=document.querySelector('.nav-item.active'); return { tab:window.__YS.V.tab, sub:window.__YS.V.sub, tabPrev:window.__YS.V.tabPrev, gearActive:g.classList.contains('active'), navActive:a && a.dataset.tab, page: !!document.querySelector('.course-page') };`);
    assert(hb54b.r === 'handled' && back54.tab === 'course' && !back54.sub && back54.tabPrev === '' && !back54.gearActive && back54.navActive === 'course' && back54.page, '从课程页进入设置后按系统返回键回到课程页（底栏「课程」高亮） ' + JSON.stringify(back54));
    await ev(`document.querySelector('.nav-item[data-tab="home"]').click(); return true;`);
    await sleep(180);
    await ev(`document.querySelector('.nav-item[data-tab="course"]').click(); return true;`);
    await wait(`window.__YS.V.tab === 'course' && !!document.querySelector('.course-page')`, '底栏切回课程页', 40);
    await sleep(160);
    const nav54 = await ev(`return { tab:window.__YS.V.tab, nav:[...document.querySelectorAll('.nav-item')].map(b=>b.dataset.tab).join(','), active:document.querySelector('.nav-item.active')?.dataset.tab, cards:document.querySelectorAll('.course-card').length };`);
    assert(nav54.tab === 'course' && nav54.nav === 'home,stats,course' && nav54.active === 'course' && nav54.cards === 2, '底栏可在点名 / 统计 / 课程之间切换，课程页保留两门课程 ' + JSON.stringify(nav54));
    /* 课程页不参与左右滑动：派发横向滑动不切页 */
    const sw54 = await ev(`return (async()=>{
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      const V=window.__YS.V; const v=document.querySelector('#view');
      const touch=(type,target,x,y)=>target.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,composed:true,
        touches:[new Touch({identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y})],
        targetTouches:[new Touch({identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y})],
        changedTouches:[new Touch({identifier:1,target,clientX:x,clientY:y,pageX:x,pageY:y,screenX:x,screenY:y})]}));
      const x0=Math.round(innerWidth*0.6), y0=240;
      touch('touchstart',v,x0,y0); touch('touchend',v,x0-140,y0); await wait(80);
      const r1={ tab:V.tab };
      touch('touchstart',v,x0,y0); touch('touchend',v,x0+140,y0); await wait(300);
      return { r1, tab: window.__YS.V.tab };
    })()`);
    assert(sw54.r1.tab === 'course' && sw54.tab === 'course', '课程页不参与左右滑动切页（左右横滑后仍停在课程页） ' + JSON.stringify(sw54));
    await takeShot('course-final');

    /* 清理：恢复共享盘配置与 mock、删除测试班级 / 学生 / 本地作业候选与课程缓存 */
    await ev(`return (async()=>{
      const DB=window.__YS.DB;
      for (const cid of ['cls_t54','cls_t54u']) { const old=DB.state.classes.find(c=>c.id===cid); if (old) { for (const s of DB.state.students.filter(x=>x.classId===cid)) await DB.del('students', s.id); await DB.del('classes', cid); } }
      if (DB.state.ojHomeworks.some(h=>h.id==='hw_t54')) await DB.del('ojHomeworks','hw_t54');
      window.SHARE.http = window.__origShareHttp54;
      window.SHARE_CONFIG = window.__origShareCfg54 || null;
      window.COURSE._debug.closeSheet();
      window.COURSE._debug.reset();
      window.__YS.V.tab='home'; window.__YS.V.sub=null; window.__YS.V.tabPrev=''; window.__YS.render();
      return true;
    })()`);
    await sleep(200);

    console.log('55. 课程计划解析器：站内搜索 JSON 接口解析 / 新建作业页预填（字段识别与勾题，不提交）');
    const pr55 = await ev(`return (async()=>{
      const src = await (await fetch('js/oj-parser.js')).text();
      const load = url => new Promise((res, rej) => { const f=document.createElement('iframe'); f.style.position='fixed'; f.style.left='-2000px'; f.style.top='0'; f.style.width='700px'; f.style.height='500px'; f.style.display='block'; f.src=url; f.onload=()=>res(f); f.onerror=()=>rej(new Error('iframe load fail')); document.body.appendChild(f); });
      /* 站内搜索：同源页内 fetch '/api/oj/aggregate-search?q='，解析 id / 标题 / 通过 / 提交，过滤无标题项；401 标记 isLogin */
      const f1 = await load('/__mock/oj-search');
      f1.contentWindow.eval(src);
      const s1 = await f1.contentWindow.YUNYU_OJ_PARSE('problem_search', { q:'A+B' });
      const asked = f1.contentWindow.__asked || '';
      f1.contentWindow.__mode = '401';
      const s2 = await f1.contentWindow.YUNYU_OJ_PARSE('problem_search', { q:'A+B' });
      f1.remove();
      /* 新建作业页预填：识别 title / description / startTime / endTime 与题号 checkbox，不点击提交 */
      const f2 = await load('/__mock/teamnew/420/homework/create');
      f2.contentWindow.eval(src);
      const r = await f2.contentWindow.YUNYU_OJ_PARSE('homework_create_prefill', { title:'第3讲 循环结构', desc:'完成第3讲练习', startAt:'2026-12-31T10:00', endAt:'2027-01-07T23:59', problemIds:['1001','1002','9999'] });
      const d2 = f2.contentDocument;
      const filled = { title:d2.querySelector('#title').value, desc:d2.querySelector('#description').value, start:d2.querySelector('#startTime').value, end:d2.querySelector('#endTime').value };
      const checked = [...d2.querySelectorAll('input[type=checkbox]')].map(b=>b.value + ':' + (b.checked ? '1' : '0')).join(',');
      const submitBtns = d2.querySelectorAll('button[type=submit], input[type=submit]').length;
      /* 非新建页路径：直接返回 empty + pass=1，不做任何填写 */
      const f3 = await load('/__mock/oj-search');
      f3.contentWindow.eval(src);
      const r3 = await f3.contentWindow.YUNYU_OJ_PARSE('homework_create_prefill', { title:'X', problemIds:['1001'] });
      f3.remove(); f2.remove();
      return { s1: { ok:s1.ok, problems:(s1.problems||[]).map(p=>p.id + ':' + p.title + ':' + p.href + ':' + p.accepted + ':' + p.submitted).join('|'), total:s1.total }, asked, s2: { ok:s2.ok, isLogin:!!s2.isLogin, reason:s2.reason || '' },
        pre: { ok:r.ok, mode:r.mode, filled:Object.keys(r.filled||{}).join(','), picked:r.picked, tried:r.tried, fields:(r.fields||[]).length, pass:r.pass }, filled, checked, submitBtns,
        other: { ok:r3.ok, filled:Object.keys(r3.filled||{}).length, picked:r3.picked, tried:r3.tried, pass:r3.pass } };
    })()`);
    assert(pr55.s1.ok && pr55.s1.total === 2 && pr55.s1.problems.split('|').join('#') === '1001:A+B:/problem/1001:12:30#1002:求和:/problem/1002:0:5' && pr55.asked === '/api/oj/aggregate-search?q=A%2BB',
      '站内搜索：请求 /api/oj/aggregate-search?q=，解析题号（去掉 #）、标题、链接、通过 / 提交数，过滤无标题项 ' + JSON.stringify(pr55.s1));
    assert(pr55.s2.ok === false && pr55.s2.isLogin && pr55.s2.reason.includes('请登录'), '站内搜索未登录（401）返回 isLogin 并带登录提示 ' + JSON.stringify(pr55.s2));
    assert(pr55.pre.ok && pr55.pre.filled === 'title,desc,startAt,endAt' && pr55.pre.picked === 2 && pr55.pre.tried === 3 && pr55.submitBtns === 0, '新建作业页预填：识别并填写标题 / 说明 / 开始 / 截止，按题号勾选 2/3 题（找不到的题目留给老师手动选） ' + JSON.stringify(pr55.pre));
    assert(pr55.filled.title === '第3讲 循环结构' && pr55.filled.desc === '完成第3讲练习' && pr55.filled.start === '2026-12-31T10:00' && pr55.filled.end === '2027-01-07T23:59' && pr55.checked === '1001:1,1002:1',
      '预填值写入页面表单并触发 input / change 事件，页面无提交按钮可点（不自动提交） ' + JSON.stringify(pr55.filled));
    assert(pr55.other.ok && pr55.other.filled === 0 && pr55.other.picked === 0 && pr55.other.tried === 0, '不在 /homework/create 页面时不执行任何预填 ' + JSON.stringify(pr55.other));

    console.log('56. 软键盘适配：弹窗 / 底部面板抬到键盘上方，输入控件滚进可视区，底栏与底部操作栏跟随');
    const kb56 = await ev(`return (async()=>{
      const YS = window.__YS;
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const innerH = window.innerHeight;
      const origVV = window.visualViewport;
      const setVV = h => { Object.defineProperty(window, 'visualViewport', { configurable: true, value: { height: h, offsetTop: 0, width: window.innerWidth } }); };
      const fireResize = () => window.dispatchEvent(new Event('resize'));
      const out = { innerH };

      /* 场景一：普通弹窗里有输入框，键盘占掉 320px */
      window.U.modal('<h3>测试弹窗</h3><div style="height:640px"></div><div class="field"><input id="kb-in" class="input" value="x"></div>', m => {});
      await sleep(280);
      setVV(innerH - 320);
      fireResize();
      await sleep(160);
      const mask = document.querySelector('#modal-root .modal-mask');
      const modal = mask.querySelector('.modal');
      const mr0 = mask.getBoundingClientRect();
      const md0 = modal.getBoundingClientRect();
      out.modal = { kb: getComputedStyle(document.documentElement).getPropertyValue('--kb').trim(), cls: document.body.classList.contains('kb-open'), maskBottom: Math.round(mr0.bottom), maskTop: Math.round(mr0.top), modalH: Math.round(md0.height), modalBottom: Math.round(md0.bottom), visibleBottom: innerH - 320 };
      const inp = document.getElementById('kb-in');
      inp.focus();
      await sleep(220);
      const mr1 = mask.getBoundingClientRect();
      const ir = inp.getBoundingClientRect();
      out.reveal = { scrollTop: Math.round(modal.scrollTop), inBottom: Math.round(ir.bottom), maskBottom: Math.round(mr1.bottom), visible: ir.bottom <= mr1.bottom - 8 && ir.top >= mr1.top };
      /* 键盘收起：--kb 移除，弹窗回到底部 */
      window.U.closeModal();
      setVV(innerH);
      fireResize();
      await sleep(160);
      out.closed = { kb: getComputedStyle(document.documentElement).getPropertyValue('--kb').trim(), cls: document.body.classList.contains('kb-open') };

      /* 场景二：底部面板 .csheet（使用课程同款结构），键盘占掉 300px，输入框在可滚动 .cs-body 底部 */
      const sr = document.getElementById('sheet-root') || (() => { const d = document.createElement('div'); d.id = 'sheet-root'; document.body.appendChild(d); return d; })();
      sr.innerHTML = '<div class="csheet-mask"><div class="csheet"><div class="cs-head"><div class="cs-title">测试面板</div></div><div class="cs-body"><div style="height:520px"></div><textarea id="kb-ta" class="input" rows="2"></textarea></div><div class="cs-foot"><button class="btn">确定</button></div></div></div>';
      await sleep(260);
      setVV(innerH - 300);
      fireResize();
      await sleep(160);
      const sm = sr.querySelector('.csheet-mask');
      const cs = sr.querySelector('.csheet');
      const sb = sr.querySelector('.cs-body');
      const sr0 = sm.getBoundingClientRect();
      const cr0 = cs.getBoundingClientRect();
      out.sheet = { maskBottom: Math.round(sr0.bottom), sheetH: Math.round(cr0.height), sheetBottom: Math.round(cr0.bottom), visibleBottom: innerH - 300 };
      const ta = document.getElementById('kb-ta');
      ta.focus();
      await sleep(220);
      const sr1 = sm.getBoundingClientRect();
      const tr = ta.getBoundingClientRect();
      out.sheetReveal = { scrollTop: Math.round(sb.scrollTop), inBottom: Math.round(tr.bottom), maskBottom: Math.round(sr1.bottom), visible: tr.bottom <= sr1.bottom - 8 && tr.top >= 0 };
      sr.innerHTML = '';
      sr.remove();
      setVV(innerH);
      fireResize();
      await sleep(140);

      /* 场景三：原生 adjustResize 已把视口缩小（visualViewport == innerHeight）时不重复抬升；键盘高度很小（<100）忽略 */
      setVV(innerH);
      const ka = YS.applyKeyboardInset();
      const small = (() => { setVV(innerH - 40); const k = YS.applyKeyboardInset(); return k; })();
      setVV(innerH);
      YS.applyKeyboardInset();
      out.native = { k1: ka, k2: small, kb: getComputedStyle(document.documentElement).getPropertyValue('--kb').trim() };

      /* 场景四：底栏 .nav 与课程添加页底部栏 .add-foot 随 --kb 抬起 */
      setVV(innerH - 320);
      const kk = YS.applyKeyboardInset();
      const nav = document.querySelector('.nav');
      const navR = nav ? nav.getBoundingClientRect() : null;
      const af = document.createElement('div'); af.className = 'add-foot'; af.style.height = '10px';
      document.body.appendChild(af);
      const afR = af.getBoundingClientRect();
      const sbPx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom')) || 0;
      out.bars = { k: kk, navBottom: navR ? Math.round(navR.bottom) : null, addFootBottom: Math.round(afR.bottom), expectNav: innerH - 320, expectFoot: innerH - 320 - 60 - sbPx, sb: sbPx };
      af.remove();
      setVV(innerH);
      YS.applyKeyboardInset();

      /* 还原真实 visualViewport */
      try { delete window.visualViewport; } catch (_) {}
      if (window.visualViewport !== origVV) { try { Object.defineProperty(window, 'visualViewport', { configurable: true, value: origVV }); } catch (_) {} }
      window.U.closeModal();
      return out;
    })()`);
    assert(kb56.modal.kb === '320px' && kb56.modal.cls && Math.abs(kb56.modal.maskBottom - kb56.modal.visibleBottom) <= 1 && kb56.modal.maskTop === 0 && kb56.modal.modalBottom <= kb56.modal.visibleBottom + 1 && kb56.modal.modalH <= kb56.modal.visibleBottom + 1,
      '键盘弹出时遮罩下沿抬到键盘上方、弹窗高度不超过剩余可视区 ' + JSON.stringify(kb56.modal));
    assert(kb56.reveal.scrollTop > 0 && kb56.reveal.visible, '聚焦弹窗底部输入框后自动滚进可视区（不被键盘/遮罩挡住） ' + JSON.stringify(kb56.reveal));
    assert(kb56.closed.kb === '' && !kb56.closed.cls, '键盘收起后清除 --kb 与 kb-open ' + JSON.stringify(kb56.closed));
    assert(Math.abs(kb56.sheet.maskBottom - kb56.sheet.visibleBottom) <= 1 && kb56.sheet.sheetBottom <= kb56.sheet.visibleBottom + 1 && kb56.sheet.sheetH <= kb56.sheet.visibleBottom + 1,
      '底部面板（.csheet）同样抬到键盘上方并限制高度 ' + JSON.stringify(kb56.sheet));
    assert(kb56.sheetReveal.scrollTop > 0 && kb56.sheetReveal.visible, '底部面板 .cs-body 内输入框自动滚进可视区 ' + JSON.stringify(kb56.sheetReveal));
    assert(kb56.native.k1 === 0 && kb56.native.k2 === 0 && kb56.native.kb === '', '原生 adjustResize 已缩小时不重复抬升，键盘高度 <100px 忽略 ' + JSON.stringify(kb56.native));
    assert(kb56.bars.k === 320 && kb56.bars.navBottom === kb56.bars.expectNav && Math.abs(kb56.bars.addFootBottom - kb56.bars.expectFoot) <= 1,
      '底栏与课程添加页底部操作栏随键盘抬起 ' + JSON.stringify(kb56.bars));

    console.log('57. 课程列表紧凑模式：折叠行（班型徽章 + 短标题 + 题数）、点击展开、一次只展开一张、班型筛选');
    const cp57 = await ev(`return (async()=>{
      const YS = window.__YS, C = window.COURSE;
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      await C.init();
      const rec = C._debug.state();
      const oldPlan = JSON.stringify(rec.plan);
      const now = Date.now();
      rec.plan = {
        schema: 1, kind: 'coursePlan', rev: 2, updatedAt: now,
        stages: [
          { id: 's1', name: '第1阶段 C++', desc: '语言基础', order: 1 },
          { id: 's2', name: '第2阶段 算法', desc: '算法入门', order: 2 }
        ],
        courses: [
          { id: 't_a', stageId: 's1', order: 1001, title: '春季班 第1次 竞赛入门介绍', note: '重点：什么是竞赛', createdAt: 1, updatedAt: now, useCount: 0, lastUsedAt: 0, lastUse: null, problems: [{ pid: '1001', title: 'A+B', assets: [] }], materials: [] },
          { id: 't_b', stageId: 's1', order: 1002, title: '春季班 第2次 变量与数据类型', note: '重点：int / double / char', createdAt: 2, updatedAt: now, useCount: 2, lastUsedAt: now - 3600000, lastUse: { at: now, classId: 'c1', className: '周末一班', hwId: '1' }, problems: [], materials: [{ id: 'm1', name: '讲义.pdf', kind: 'handout' }] },
          { id: 't_e', stageId: 's1', order: 1500, title: '自定义课程', note: '', createdAt: 3, updatedAt: now, useCount: 0, lastUsedAt: 0, lastUse: null, problems: [], materials: [] },
          { id: 't_c', stageId: 's1', order: 2000, title: '暑假班 第16次 循环结构控制：break、continue', note: '重点：跳出循环', createdAt: 4, updatedAt: now, useCount: 0, lastUsedAt: 0, lastUse: null, problems: [], materials: [] },
          { id: 't_d', stageId: 's2', order: 1001, title: '寒假班 第1次 链表', note: '', createdAt: 5, updatedAt: now, useCount: 0, lastUsedAt: 0, lastUse: null, problems: [], materials: [] }
        ]
      };
      const ui = C._debug.ui;
      ui.stageFilter = 'all'; ui.classFilter = 'all'; ui.expanded = {}; ui.editing = {}; ui.confirmDel = {};
      YS.V.tab = 'course'; YS.V.sub = null; YS.render();
      await sleep(170);
      const cards = () => Array.from(document.querySelectorAll('.course-card'));
      const byId = id => document.querySelector('.course-card[data-cid="' + id + '"]');
      const cardInfo = c => ({
        h: Math.round(c.getBoundingClientRect().height),
        open: c.classList.contains('open'),
        badge: (c.querySelector('.cc-badge') || {}).textContent || '',
        badgeCls: c.querySelector('.cc-badge') ? c.querySelector('.cc-badge').className : '',
        title: (c.querySelector('.cc-title') || {}).textContent || '',
        full: c.querySelector('.cc-row') ? c.querySelector('.cc-row').getAttribute('title') : '',
        count: (c.querySelector('.cc-count') || {}).textContent || '',
        zero: c.querySelector('.cc-count') ? c.querySelector('.cc-count').classList.contains('zero') : false,
        expanded: c.querySelector('.cc-row') ? c.querySelector('.cc-row').getAttribute('aria-expanded') : '',
        note: !!c.querySelector('.cc-note'),
        ops: c.querySelectorAll('.cc-ico').length,
        use: !!c.querySelector('[data-cact="course-use"]'),
        probs: !!c.querySelector('.cc-probs'),
        meta: Array.from(c.querySelectorAll('.cc-meta span')).map(x => x.textContent.trim()).join('|'),
        body: !!c.querySelector('.cc-body'),
        parent: c.parentElement ? c.parentElement.className : '',
        borderTop: parseFloat(getComputedStyle(c).borderTopWidth) || 0,
        marginBottom: parseFloat(getComputedStyle(c).marginBottom) || 0
      });
      const out = {};
      out.all = cards().map(cardInfo);
      out.ids = cards().map(c => c.dataset.cid).join(',');
      out.openCount = document.querySelectorAll('.course-card.open').length;
      out.groups = Array.from(document.querySelectorAll('.stage-group-head')).map(g => g.querySelector('.sg-name').textContent.trim() + '/' + g.querySelector('.sg-count').textContent.trim()).join(';');
      out.lists = Array.from(document.querySelectorAll('.course-list')).map(l => l.querySelectorAll('.course-card').length).join(',');
      /* 列表容器与屏幕左右只留窄缝（页面 16px 内缩 + 容器外扩 10px → 约 6px），内容与标题基本共线 */
      out.gutters = Array.from(document.querySelectorAll('.course-list')).map(l => { const r = l.getBoundingClientRect(); return Math.round(r.left) + '/' + Math.round(window.innerWidth - r.right); }).join(',');
      out.rowLeft = (() => { const c = document.querySelector('.course-card .cc-row'); const r = c.getBoundingClientRect(); const pad = parseFloat(getComputedStyle(c).paddingLeft) || 0; return Math.round(r.left + pad); })();
      out.hLeft = Math.round(document.querySelector('.course-h').getBoundingClientRect().left);
      out.listW = Math.round(document.querySelector('.course-list').getBoundingClientRect().width);
      out.classChips = Array.from(document.querySelectorAll('.class-chip')).map(b => b.textContent.trim().replace(/\\s+/g, ' ')).join('|');
      out.tools = Array.from(document.querySelectorAll('.course-tools button')).map(b => b.textContent.trim()).join(',');
      out.bottomNew = !!document.querySelector('.course-new-btn');

      /* 按班型筛选：暑假班 */
      Array.from(document.querySelectorAll('.class-chip')).find(b => b.textContent.indexOf('暑假班') >= 0).click();
      await sleep(150);
      out.summer = { ids: cards().map(c => c.dataset.cid).join(','), filter: ui.classFilter, groups: Array.from(document.querySelectorAll('.stage-group-head')).map(g => g.querySelector('.sg-name').textContent.trim()).join(';'), active: document.querySelector('.class-chip.active').textContent.trim().replace(/\\s+/g, ' ') };
      /* 全部班型 → 点击 A 展开 */
      Array.from(document.querySelectorAll('.class-chip')).find(b => b.dataset.id === 'all').click();
      await sleep(140);
      byId('t_a').querySelector('.cc-row').click();
      await sleep(150);
      out.aOpen = { open: cards().filter(c => c.classList.contains('open')).map(c => c.dataset.cid).join(','), a: cardInfo(byId('t_a')), bOpen: byId('t_b').classList.contains('open') };
      /* 点 B：A 自动收起，一次只展开一张 */
      byId('t_b').querySelector('.cc-row').click();
      await sleep(150);
      out.bOpen = { open: cards().filter(c => c.classList.contains('open')).map(c => c.dataset.cid).join(','), aOpen: byId('t_a').classList.contains('open'), b: cardInfo(byId('t_b')) };
      /* 再点 B 收起 */
      byId('t_b').querySelector('.cc-row').click();
      await sleep(130);
      out.closedAgain = document.querySelectorAll('.course-card.open').length;
      /* 阶段筛选联动：选第2阶段（只有寒假班） */
      Array.from(document.querySelectorAll('.stage-chip')).find(b => b.dataset.id === 's2').click();
      await sleep(150);
      out.stage2 = { ids: cards().map(c => c.dataset.cid).join(','), chips: Array.from(document.querySelectorAll('.class-chip')).map(b => b.textContent.trim().replace(/\\s+/g, ' ')).join('|'), filter: ui.classFilter };
      /* 留在测试数据上供截图（还原放到截图之后） */
      window.__oldPlan57 = oldPlan;
      ui.stageFilter = 'all'; ui.classFilter = 'all'; ui.expanded = {};
      YS.render();
      await sleep(130);
      return out;
    })()`);
    await takeShot('course-compact');
    assert(cp57.ids === 't_a,t_b,t_e,t_c,t_d' && cp57.openCount === 0 && cp57.all.length === 5 && cp57.all.every(c => !c.open && c.expanded === 'false' && !c.note && c.ops === 0 && !c.use && !c.probs),
      '默认全部折叠为单行：不显示重点 / 编辑与更多 / 使用，点标题才展开 ' + JSON.stringify(cp57.ids));
    assert(cp57.all.every(c => c.h >= 42 && c.h <= 56),
      '折叠行高度约 48px（一屏可看到 8~9 次课） ' + JSON.stringify(cp57.all.map(c => c.h)));
    const ca57 = cp57.all[0], cb57 = cp57.all[1], ce57 = cp57.all[2], cc57 = cp57.all[3], cd57 = cp57.all[4];
    assert(ca57.badge === '春01' && ca57.badgeCls.includes('se-spring') && ca57.title === '竞赛入门介绍' && ca57.full === '春季班 第1次 竞赛入门介绍' && ca57.count === '1 题' && !ca57.zero,
      '「春季班 第1次 竞赛入门介绍」折叠为 春01 徽章 + 短标题 + 题数，悬停可见完整标题 ' + JSON.stringify(ca57));
    assert(cb57.badge === '春02' && cb57.title === '变量与数据类型' && cb57.count === '0 题' && cb57.zero,
      '同阶段下一课次徽章春02；0 题浅灰显示 ' + JSON.stringify({ badge: cb57.badge, count: cb57.count, zero: cb57.zero }));
    assert(cc57.badge === '暑16' && cc57.badgeCls.includes('se-summer') && cc57.title === '循环结构控制：break、continue' && cd57.badge === '寒01' && cd57.badgeCls.includes('se-winter') && cd57.title === '链表',
      '暑假班 / 寒假班解析为 暑16 / 寒01 并按班型着色 ' + JSON.stringify({ c: cc57.badge, d: cd57.badge }));
    assert(ce57.badge === '' && ce57.title === '自定义课程' && ce57.full === '自定义课程',
      '没有班型前缀的自建课程不显示徽章，标题原样显示 ' + JSON.stringify({ badge: ce57.badge, title: ce57.title }));
    assert(cp57.groups === '第1阶段 C++/4 门课程;第2阶段 算法/1 门课程', '阶段分组与课程数正常 ' + cp57.groups);
    assert(cp57.lists === '4,1' && cp57.all.every(c => c.parent === 'course-list' && c.marginBottom === 0) && cp57.all[0].borderTop === 0 && cp57.all[1].borderTop === 1 && cp57.all[4].borderTop === 0,
      '同一阶段课程合并进一个整体列表容器：行间 1px 分隔线、无独立卡片间距 ' + JSON.stringify({ lists: cp57.lists, parents: cp57.all.map(c => c.parent), borders: cp57.all.map(c => c.borderTop) }));
    const gut57 = cp57.gutters.split(',').map(x => x.split('/').map(Number));
    assert(gut57.length === 2 && gut57.every(g => g[0] === g[1] && g[0] >= 2 && g[0] <= 8) && cp57.rowLeft - cp57.hLeft >= 0 && cp57.rowLeft - cp57.hLeft <= 5,
      '列表容器四周只留窄缝（左右约 6px 对称），行内文字与页面标题基本共线 ' + JSON.stringify({ gutters: cp57.gutters, rowLeft: cp57.rowLeft, hLeft: cp57.hLeft, listW: cp57.listW }));
    assert(cp57.classChips.indexOf('全部班型') === 0 && cp57.classChips.includes('春季班 2') && cp57.classChips.includes('暑假班 1') && cp57.classChips.includes('寒假班 1') && !cp57.classChips.includes('秋季班'),
      '班型筛选行只列出当前范围出现过的班型与数量 ' + cp57.classChips);
    assert(cp57.tools === '＋ 新建课程,刷新,保存,分享' && !cp57.bottomNew, '「＋ 新建课程」搬到顶部工具栏，底部不再占位 ' + cp57.tools);
    assert(cp57.summer.ids === 't_c' && cp57.summer.filter === '暑假班' && cp57.summer.groups === '第1阶段 C++' && cp57.summer.active.includes('暑假班'),
      '选「暑假班」只列出该班型课程，空阶段分组自动隐藏 ' + JSON.stringify(cp57.summer));
    assert(cp57.aOpen.open === 't_a' && cp57.aOpen.a.expanded === 'true' && cp57.aOpen.a.note && cp57.aOpen.a.body && cp57.aOpen.a.ops === 2 && cp57.aOpen.a.use && cp57.aOpen.a.probs && cp57.aOpen.a.meta === '' && !cp57.aOpen.bOpen && cp57.aOpen.a.h > 120,
      '展开后显示备注、编辑与更多、使用、资料与题目；从未使用不显示使用次数 ' + JSON.stringify({ open: cp57.aOpen.open, meta: cp57.aOpen.a.meta, h: cp57.aOpen.a.h }));
    assert(cp57.bOpen.open === 't_b' && !cp57.bOpen.aOpen && cp57.bOpen.b.meta.includes('用过 2 次') && cp57.bOpen.b.meta.includes('周末一班') && cp57.bOpen.b.note,
      '点另一张时上一张自动收起（一次只展开一张），用过的显示「用过 N 次」与最近班级 ' + JSON.stringify({ open: cp57.bOpen.open, meta: cp57.bOpen.b.meta }));
    assert(cp57.closedAgain === 0, '再次点击展开卡片可收起 ' + cp57.closedAgain);
    assert(cp57.stage2.ids === 't_d' && cp57.stage2.chips.includes('寒假班 1') && !cp57.stage2.chips.includes('春季班') && cp57.stage2.filter === 'all',
      '切换阶段后班型筛选只显示该阶段出现的班型，失效的班型自动回到全部 ' + JSON.stringify(cp57.stage2));
    await ev(`const c=document.querySelector('.course-card[data-cid="t_a"]'); c.querySelector('.cc-row').click(); return true;`);
    await sleep(160);
    await takeShot('course-compact-open');
    await ev(`const c=document.querySelector('.course-card[data-cid="t_b"]'); c.querySelector('.cc-row').click(); return true;`);
    await sleep(160);
    await takeShot('course-compact-open-used');
    await ev(`const C=window.COURSE, YS=window.__YS; C._debug.state().plan = JSON.parse(window.__oldPlan57); delete window.__oldPlan57; C._debug.ui.stageFilter='all'; C._debug.ui.classFilter='all'; C._debug.ui.expanded={}; YS.render(); return true;`);
    await sleep(130);

    console.log('49. 课程题面优先读共享盘离线题面包：不再打开 OJ 网页抓取，题包缺失/损坏回退');
    await ev(`(async()=>{
      window.SHARE_CONFIG = { dav:'https://dav.jianguoyun.com/dav/yunyu-signin/', user:'tester@example.com', pass:'test-pass-abc' };
      window.__dav49 = { files:{}, calls:[], etag:'"e49"' };
      const b64 = window.__davB64 || (bytes => { let s=''; for (let i=0;i<bytes.length;i++) s+=String.fromCharCode(bytes[i]); return btoa(s); });
      window.SHARE.http = async o => {
        window.__dav49.calls.push(o.method + ' ' + o.url);
        const xml = '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/yunyu-signin/courses/problems.dat</d:href><d:propstat><d:prop><d:getetag>'+window.__dav49.etag+'</d:getetag><d:getlastmodified>Thu, 01 Jan 2027 00:00:00 GMT</d:getlastmodified><d:getcontentlength>'+(window.__dav49.files.body?window.__dav49.files.body.length:0)+'</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>';
        if (o.method === 'PROPFIND') return { status:207, headers:{}, bodyB64: b64(new TextEncoder().encode(xml)) };
        if (o.method === 'GET') { if (!window.__dav49.files.body) return { status:404, headers:{}, bodyB64:'' }; return { status:200, headers:{ etag: window.__dav49.etag }, bodyB64: b64(window.__dav49.files.body) }; }
        return { status:500, headers:{}, bodyB64:'' };
      };
      const pack = { schema:1, kind:'problemCache', planRev:4, updatedAt: 1798700000000, count:2, items:{
        '2': { title:'A + B Problem', url:'https://st.cpolar.cn/problem/2', sections:[
          { key:'description', title:'题目描述', blocks:[{ type:'text', text:'求 $a+b$ 的值' }] },
          { key:'sampleInput', title:'样例输入', blocks:[{ type:'code', text:'1 2' }] } ] },
        '6000': { title:'【例1.2】梯形面积', url:'https://st.cpolar.cn/problem/6000', sections:[
          { key:'description', title:'题目描述', blocks:[{ type:'text', text:'求梯形面积' }, { type:'image', src:'https://st.cpolar.cn/img/6000.png', alt:'' }] } ] } } };
      const env = await SHARE.crypto.encryptAs(pack, 'yunyu-share:v1|problem-cache');
      window.__dav49.files.body = new TextEncoder().encode(JSON.stringify(env));
      const DBx = window.__YS.DB;
      await DBx.del('ojProblemPack', 'pack');
      await window.__YS.OJ.readerCacheClear('problem');
      return true;
    })()`);
    const pk49 = await ev(`return (async()=>{
      const YS=window.__YS, OJ=YS.OJ;
      const pk = await OJ.problemFromPack('2');
      const calls1 = window.__dav49.calls.slice();
      const info = await OJ.problemPackInfo();
      window.__dav49.calls.length = 0;
      const r1 = await YS.openProblemReader({ dataset:{ hw:'', prob:'2', title:'A + B Problem', short:'' } }, { course:true });
      const callR1 = window.__dav49.calls.slice();
      const V1 = Object.assign({}, YS.V.reader, { data: null });
      const domTxt = (document.querySelector('#reader-root .reader-title')||{}).textContent || '';
      const line = (document.querySelector('#reader-root .reader-cache-line')||{}).textContent || '';
      const rec = OJ.readerCacheGet(OJ.readerCacheKey.problem('', '2'));
      window.__dav49.calls.length = 0;
      const r2 = await YS.openProblemReader({ dataset:{ hw:'', prob:'2', title:'A + B Problem', short:'' } }, { course:true });
      const callR2 = window.__dav49.calls.slice();
      const V2 = Object.assign({}, YS.V.reader, { data: null });
      const r3 = await YS.openProblemReader({ dataset:{ hw:'', prob:'6000', title:'', short:'' } }, { course:true });
      const sec = YS.V.reader.data && YS.V.reader.data.sections || [];
      return { pk: pk && { ok:pk.ok, title:pk.title, fromPack:pk.fromPack, s:pk.sections.length }, calls1, info, r1, callR1, V1, domTxt, line, rec, r2, callR2, V2, r3,
        blocks: sec.map(x=>x.blocks.map(b=>b.type).join('+')).join('|'),
        mathInDom: !!document.querySelector('#reader-root .katex, #reader-root .md-math-i') };
    })()`);
    assert(pk49.pk && pk49.pk.ok && pk49.pk.fromPack && pk49.pk.title === 'A + B Problem' && pk49.pk.s === 2 && pk49.calls1.filter(c => c.startsWith('PROPFIND')).length === 1 && pk49.calls1.filter(c => c.startsWith('GET')).length === 1 && pk49.info && pk49.info.count === 2 && pk49.info.planRev === 4,
      '题面包按 ETag 下载一次并缓存到本机 IndexedDB（ojProblemPack） ' + JSON.stringify({ pk: pk49.pk, calls: pk49.calls1, info: pk49.info }));
    assert(pk49.r1 !== 'error' && pk49.V1.fromPack === true && pk49.callR1.every(c => c.startsWith('PROPFIND')) && !pk49.callR1.some(c => c.startsWith('GET')) && pk49.domTxt === 'A + B Problem' && pk49.line.includes('离线题包') && pk49.rec && pk49.rec.src === 'pack',
      '课程点题先读共享盘题包（只查 ETag，不下载题包、不打开 OJ 网页），阅读器标记「来自共享盘离线题包」 ' + JSON.stringify({ r1: pk49.r1, calls: pk49.callR1, line: pk49.line, src: pk49.rec && pk49.rec.src }));
    assert(pk49.r2 === 'cache' && pk49.V2.fromPack === true && pk49.callR2.length === 0,
      '同一题再次打开直接命中本机缓存，继续不联网 ' + JSON.stringify({ r2: pk49.r2, calls: pk49.callR2 }));
    assert(pk49.r3 !== 'error' && pk49.blocks === 'text+image' && pk49.V2.cacheAt > 0,
      '带图片的题面按块还原（text+image），图片地址为绝对地址 ' + JSON.stringify({ r3: pk49.r3, blocks: pk49.blocks }));
    const bad49 = await ev(`return (async()=>{
      const env = await SHARE.crypto.encryptAs({ kind:'problemCache', items:{ '2': { title:'X', sections:[{ key:'description', title:'', blocks:[{ type:'text', text:'x' }] }] } } }, 'yunyu-share:v1|wrong-aad');
      window.__dav49.files.body = new TextEncoder().encode(JSON.stringify(env));
      window.__dav49.etag = '"e50"';
      window.__dav49.calls.length = 0;
      const pk = await window.__YS.OJ.problemFromPack('2');
      return { ok: !!(pk && pk.ok), title: pk && pk.title, calls: window.__dav49.calls.slice() };
    })()`);
    assert(bad49.ok && bad49.title === 'A + B Problem' && bad49.calls.some(c => c.startsWith('GET')),
      '远端题包被换掉/解不开（AAD 不符）时不崩溃，回退沿用本机已缓存的旧题包 ' + JSON.stringify(bad49));
    await ev(`window.SHARE_CONFIG = null; window.__YS.OJ.problemPackClear(); await window.__YS.OJ.readerCacheClear('problem'); return true;`);

    assert(errors.length === 0, '无控制台错误' + (errors.length ? ': ' + errors.join(' | ') : ''));
    console.log('\n全部回归测试通过 ✅');
    ws.close();
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (_) {}
  }
})().catch(e => { console.error('\n测试失败:', e.message); process.exit(1); });
