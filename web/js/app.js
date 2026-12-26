(() => {
  const S = DB.state;
  const V = { tab: 'home', sub: null, sid: null, filter: 'all', q: '', makeup: new Set(), makeupQ: '', from: '', to: '', perfQ: '',
    ojClassNo: '', ojAlias: '', ojLocalClassId: '', ojMsg: '', ojBusy: false };
  const PRESET_TAGS = ['积极发言', '认真听讲', '完成练习', '走神', '纪律提醒', '未完成练习', '帮助同学', '表现突出'];
  const $ = sel => document.querySelector(sel);

  function render() {
    if (!S.settings.teacherName) { renderSetup(); return; }
    $('#topbar').classList.remove('hidden');
    $('#nav').classList.remove('hidden');
    $('#teacher-line').textContent = [S.settings.teacherName, S.settings.subject, S.settings.semester].filter(Boolean).join(' · ');
    $('#btn-back').classList.toggle('hidden', !V.sub);
    renderClassBar();
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === V.tab));
    const view = $('#view');
    if (V.sub === 'session') view.innerHTML = renderSession(V.sid);
    else if (V.tab === 'home') view.innerHTML = renderHome();
    else if (V.tab === 'students') view.innerHTML = renderStudents();
    else if (V.tab === 'stats') view.innerHTML = renderStats();
    else if (V.tab === 'oj') view.innerHTML = renderOj();
    else if (V.tab === 'export') view.innerHTML = renderExport();
    else if (V.tab === 'settings') view.innerHTML = renderSettings();
    bindView();
    if (V.tab === 'settings' && window.Updater) window.Updater.render();
  }
  function renderClassBar() {
    const bar = $('#class-bar');
    bar.innerHTML = S.classes.map(c => {
      const active = DB.activeClass() && DB.activeClass().id === c.id;
      const running = S.sessions.some(s => s.classId === c.id && s.status === 'in_progress');
      return `<button class="chip ${active ? 'active' : ''}" data-act="pick-class" data-id="${c.id}">${U.esc(c.name)}${running ? '<span class="dot"></span>' : ''}</button>`;
    }).join('') + `<button class="chip" data-act="new-class">＋ 新建班级</button>`;
  }

  /* ---------- 首次引导 ---------- */
  function renderSetup() {
    $('#topbar').classList.add('hidden'); $('#nav').classList.add('hidden');
    $('#view').innerHTML = `<div class="card setup-hero">
      <div class="brand-mark">云</div><h1>云屿签到</h1>
      <p class="muted">单机版课堂签到与学情记录<br>数据仅保存在本机，不上传任何服务器</p>
    </div>
    <div class="card">
      <h3 class="card-t">先设置老师署名</h3>
      <p class="muted small">署名会出现在每一节课、每次导出报表的页眉和文件名中，方便区分不同老师的数据。</p>
      <label class="label">老师姓名 *</label><input class="input" id="su-name" placeholder="例如：张明">
      <div class="form-grid">
        <div><label class="label">任教科目</label><input class="input" id="su-subject" placeholder="例如：信息学"></div>
        <div><label class="label">教学点 / 学校</label><input class="input" id="su-site" placeholder="可选"></div>
      </div>
      <label class="label">当前学期</label><input class="input" id="su-semester" placeholder="例如：2026 秋季">
      <button class="btn block" style="margin-top:16px" data-act="setup-save">进入云屿签到</button>
    </div>`;
    bindView();
  }

  /* ---------- 首页 / 点名入口 ---------- */
  function renderHome() {
    const c = DB.activeClass();
    if (!c) return `<div class="card empty"><span class="big">＋</span>还没有班级<br><button class="btn" style="margin-top:14px" data-act="new-class">新建第一个班级</button></div>`;
    const stus = DB.classStudents(c.id);
    const running = S.sessions.filter(s => s.classId === c.id && s.status === 'in_progress').sort((a,b) => b.startedAt - a.startedAt);
    const recent = S.sessions.filter(s => s.classId === c.id).sort((a,b) => (b.date + (b.startTime||'')).localeCompare(a.date + (a.startTime||''))).slice(0, 12);
    return `
      ${running.map(s => `<div class="banner"><b>有进行中的点名</b><div class="small">${U.esc(s.course)} · ${s.date} ${U.esc(s.startTime||'')}｜已点 ${countOf(s.id).present + countOf(s.id).late} / ${s.rosterSnapshot.length}</div>
        <button class="btn sm amber" data-act="open-session" data-id="${s.id}">继续点名</button></div>`).join('')}
      <div class="card">
        <h3 class="card-t">开始点名 <span class="muted small">${U.esc(c.name)} · ${stus.length} 人</span></h3>
        <div class="form-grid">
          <div class="full"><label class="label">课程名称</label><input class="input" id="ss-course" value="${U.esc(c.name)}课堂" placeholder="例如：信息学入门"></div>
          <div><label class="label">日期</label><input class="input" id="ss-date" type="date" value="${U.today()}"></div>
          <div><label class="label">开始时间</label><input class="input" id="ss-start" type="time" value="${U.nowTime()}"></div>
          <div><label class="label">结束时间</label><input class="input" id="ss-end" type="time"></div>
          <div><label class="label">教室 / 备注</label><input class="input" id="ss-room" placeholder="可选"></div>
        </div>
        <button class="btn block" style="margin-top:12px" data-act="start-session" ${stus.length ? '' : 'disabled'}>开始点名</button>
        ${stus.length ? '' : '<p class="muted small">请先在「学生」页添加或从 OJ 导入学生</p>'}
      </div>
      <div class="card">
        <h3 class="card-t">最近课次</h3>
        ${recent.length ? `<div class="student-list">${recent.map(s => {
          const k = countOf(s.id);
          return `<button class="stu-row" data-act="open-session" data-id="${s.id}">
            <div class="grow"><div class="stu-name">${U.esc(s.course)}</div>
            <div class="stu-meta">${s.date} ${U.esc(s.startTime||'')} · 到课 ${k.present+k.late} / ${s.rosterSnapshot.length}</div></div>
            ${s.status === 'in_progress' ? '<span class="badge late">进行中</span>' : '<span class="badge present">已完成</span>'}
          </button>`;
        }).join('')}</div>` : '<div class="empty">暂无课次记录</div>'}
      </div>`;
  }
  function countOf(sid) {
    const s = DB.sessionOf(sid); if (!s) return { present:0, late:0, leave:0, absent:0, unmarked:0 };
    const k = { present:0, late:0, leave:0, absent:0, unmarked:0, early:0, exempt:0 };
    s.rosterSnapshot.forEach(stuid => {
      const a = DB.attOf(sid, stuid); const stt = a ? a.status : 'unmarked';
      if (k[stt] != null) k[stt]++;
    });
    return k;
  }

  /* ---------- 点名页 ---------- */
  function renderSession(sid) {
    const s = DB.sessionOf(sid);
    if (!s) V.sub = null;
    if (!s) return '<div class="empty">课次不存在</div>';
    const c = DB.state.classes.find(x => x.id === s.classId);
    const k = countOf(sid);
    const marked = s.rosterSnapshot.length - k.unmarked;
    let rows = s.rosterSnapshot.map(id => S.students.find(st => st.id === id)).filter(Boolean);
    if (V.q) rows = rows.filter(st => (st.name + (st.studentNo||'') + (st.ojAccount||'')).toLowerCase().includes(V.q.toLowerCase()));
    if (V.filter === 'unmarked') rows = rows.filter(st => (DB.attOf(sid, st.id)?.status || 'unmarked') === 'unmarked');
    else if (V.filter === 'present') rows = rows.filter(st => ['present','late'].includes(DB.attOf(sid, st.id)?.status));
    else if (V.filter === 'abnormal') rows = rows.filter(st => ['leave','absent','early'].includes(DB.attOf(sid, st.id)?.status));
    const filters = [['all','全部'],['unmarked','未标记'],['present','已到'],['abnormal','异常']];
    return `
      <div class="card">
        <div class="row-between"><div><div style="font-size:17px;font-weight:600">${U.esc(s.course)}</div>
          <div class="muted small">${U.esc(c ? c.name : '')} · ${s.date} ${U.esc(s.startTime||'')} · ${U.esc(s.teacherName||'')}</div></div>
          ${s.status === 'in_progress' ? '<span class="badge late">进行中</span>' : '<span class="badge present">已完成</span>'}
        </div>
        <div class="stats-line"><span class="stat-pill">已到 <b>${k.present + k.late + k.early}</b></span>
          <span class="stat-pill">未标记 <b>${k.unmarked}</b></span>
          <span class="stat-pill">请假 <b>${k.leave}</b></span>
          <span class="stat-pill">旷课 <b>${k.absent}</b></span></div>
        <div class="progress"><i style="width:${s.rosterSnapshot.length ? Math.round(marked / s.rosterSnapshot.length * 100) : 0}%"></i></div>
        <div class="toolbar">
          <input class="input" id="ss-q" placeholder="搜索姓名 / 学号 / OJ账号" value="${U.esc(V.q)}">
          ${s.status === 'in_progress' ? '<button class="btn sm secondary" data-act="all-present">一键全到</button>' : ''}
          <button class="btn sm outline" data-act="makeup-panel">补签</button>
          <button class="btn sm outline" data-act="perf-panel">课堂表现</button>
          ${s.status === 'in_progress' ? '<button class="btn sm" data-act="finish-panel">完成点名</button>' : '<button class="btn sm secondary" data-act="finish-panel">改签/说明</button>'}
        </div>
        <div class="filter-row">${filters.map(([key,label]) => `<button class="chip ${V.filter===key?'active':''}" data-act="session-filter" data-key="${key}">${label}</button>`).join('')}</div>
        <p class="muted small" style="margin:4px 0 10px">点姓名 = 到课 / 撤销；点右侧「⋯」可改请假、迟到、旷课等状态（不会自动重排列表）</p>
        <div class="student-list">
          ${rows.length ? rows.map(st => {
            const a = DB.attOf(sid, st.id); const stt = a?.status || 'unmarked';
            const cls = stt === 'present' ? 'done' : stt === 'absent' ? 'absent' : stt === 'late' ? 'makeup' : '';
            const note = a?.markType === 'makeup' ? `补签${a.lateMinutes ? ' · 迟到' + a.lateMinutes + '分钟' : ''}`
              : stt === 'leave' ? (a?.leaveType || '') + (a?.leaveReason ? ' · ' + a.leaveReason : '') : (st.studentNo || st.ojAccount || '');
            return `<div class="stu-row ${cls}">
              <button class="grow" style="text-align:left" data-act="tap-student" data-id="${st.id}">
                <div class="stu-name">${U.esc(st.name)}</div><div class="stu-meta">${U.esc(note)}</div>
              </button>
              ${U.statusBadge(stt)}
              <button class="status-btn" data-act="status-menu" data-id="${st.id}" title="更多状态">⋯</button>
            </div>`;
          }).join('') : '<div class="empty">没有符合条件的学生</div>'}
        </div>
        <div class="divider"></div>
        <button class="btn secondary sm block" data-act="export-session" data-id="${sid}">导出本次签到表（Excel）</button>
      </div>`;
  }

  function setStatus(sid, stuid, status, extra = {}) {
    const s = DB.sessionOf(sid);
    if (!s) return;
    if (s.status === 'finished' && status === 'unmarked') { U.toast('已完成课次请用具体状态改签'); return; }
    const key = sid + ':' + stuid;
    const prev = DB.attOf(sid, stuid);
    const rec = Object.assign({}, prev || { key, sessionId: sid, studentId: stuid }, {
      status, markType: extra.markType || 'normal', markedAt: Date.now(),
      lateMinutes: extra.lateMinutes ?? (status === 'late' ? U.minutesBetween(s.startTime) : ''),
      leaveType: extra.leaveType || '', leaveReason: extra.leaveReason || '',
      recorder: S.settings.teacherName, modifiedAt: Date.now()
    });
    if (status === 'unmarked' || status === 'exempt') { rec.status = status; }
    DB.put('attendance', rec);
    const st = S.students.find(x => x.id === stuid);
    DB.log('修改签到', `${s.course} ${s.date}：${st?.name || stuid} ${U.STATUS[prev?.status || 'unmarked'].label} → ${U.STATUS[status].label}${status === 'late' ? '（补签）' : ''}`);
    render();
  }

  function openStatusMenu(sid, stuid) {
    const st = S.students.find(x => x.id === stuid);
    const s = DB.sessionOf(sid);
    const cur = DB.attOf(sid, stuid)?.status || 'unmarked';
    const opts = [['present','到课'],['late','迟到（补签）'],['early','早退'],['leave','请假'],['absent','旷课'],['exempt','免考勤']];
    if (s.status === 'in_progress') opts.push(['unmarked','清除为未标记']);
    U.modal(`<h3>${U.esc(st?.name || '')} · 设置状态</h3>
      <div class="opt-list">${opts.map(([k,l]) => `<button class="opt ${cur===k?'active':''}" data-st="${k}">${l}</button>`).join('')}</div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
        const k = b.dataset.st; U.closeModal();
        if (k === 'leave') askLeave(sid, stuid);
        else setStatus(sid, stuid, k, { markType: k === 'late' ? 'makeup' : 'manual' });
      });
    });
  }
  function askLeave(sid, stuid) {
    U.modal(`<h3>登记请假</h3>
      <label class="label">请假类型</label><select class="input" id="lv-type"><option>病假</option><option>事假</option><option>公假</option></select>
      <label class="label">原因</label><input class="input" id="lv-reason" placeholder="可选">
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>确定</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = () => {
        U.closeModal();
        setStatus(sid, stuid, 'leave', { leaveType: m.querySelector('#lv-type').value, leaveReason: m.querySelector('#lv-reason').value.trim(), markType: 'manual' });
      };
    });
  }
  function openMakeupPanel(sid) {
    const s = DB.sessionOf(sid);
    const stus = s.rosterSnapshot.map(id => S.students.find(x => x.id === id)).filter(Boolean)
      .filter(st => !V.makeupQ || st.name.includes(V.makeupQ));
    V.makeup.clear();
    const renderList = container => {
      container.innerHTML = stus.map(st => `<label class="check-line">
        <input type="checkbox" value="${st.id}"><span class="grow">${U.esc(st.name)}</span>${U.statusBadge(DB.attOf(sid, st.id)?.status || 'unmarked')}
      </label>`).join('') || '<div class="empty">没有学生</div>';
    };
    U.modal(`<h3>中途补签（记为迟到）</h3>
      <input class="input" id="mk-q" placeholder="搜索姓名">
      <div id="mk-list" style="max-height:34vh;overflow:auto"></div>
      <div class="form-grid">
        <div><label class="label">迟到分钟</label><input class="input" id="mk-min" type="number" min="0" value="${U.minutesBetween(s.startTime)}"></div>
        <div><label class="label">原因（可选）</label><input class="input" id="mk-reason" placeholder="例如：迟到"></div>
      </div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn amber" data-ok>确认补签</button></div>`, m => {
      renderList(m.querySelector('#mk-list'));
      m.querySelector('#mk-q').oninput = e => { V.makeupQ = e.target.value.trim(); openMakeupPanel(sid); };
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = () => {
        const ids = [...m.querySelectorAll('#mk-list input:checked')].map(x => x.value);
        if (!ids.length) { U.toast('请先勾选学生'); return; }
        const mins = m.querySelector('#mk-min').value; const reason = m.querySelector('#mk-reason').value.trim();
        const apply = () => {
          U.closeModal();
          ids.forEach(id => setStatus(sid, id, 'late', { markType: 'makeup', lateMinutes: mins, leaveReason: reason }));
          U.toast(`已为 ${ids.length} 人补签（迟到）`);
        };
        if (s.endTime && U.nowTime() > s.endTime) U.confirm('超过课次结束时间', '当前时间已晚于设置的结束时间，仍要记为迟到补签吗？', apply, '仍要补签');
        else apply();
      };
    });
  }
  function openFinishPanel(sid) {
    const s = DB.sessionOf(sid); const k = countOf(sid);
    if (s.status === 'finished') {
      U.modal(`<h3>课次已完成</h3>
        <p class="muted">到课 ${k.present+k.late}｜请假 ${k.leave}｜旷课 ${k.absent}｜未标记 ${k.unmarked}</p>
        <p class="muted small">如需修正个别学生，点名单右侧「⋯」改签，所有修改都会留痕。</p>
        <div class="modal-foot"><button class="btn" data-close>知道了</button></div>`, m => { m.querySelector('[data-close]').onclick = U.closeModal; });
      return;
    }
    U.modal(`<h3>完成点名确认</h3>
      <div class="stats-line"><span class="stat-pill">到课 <b>${k.present+k.late}</b></span>
        <span class="stat-pill">请假 <b>${k.leave}</b></span><span class="stat-pill">旷课 <b>${k.absent}</b></span>
        <span class="stat-pill">未标记 <b>${k.unmarked}</b></span></div>
      ${k.unmarked ? `<label class="label">还有 ${k.unmarked} 人未标记，如何处理？</label>
        <label class="radio-row"><input type="radio" name="up" value="absent" checked><span>全部记为旷课</span></label>
        <label class="radio-row"><input type="radio" name="up" value="keep"><span>保持未标记（之后可补签）</span></label>
        <label class="radio-row"><input type="radio" name="up" value="back"><span>返回继续点名</span></label>` : '<p class="muted">全部学生已标记，确认收尾？</p>'}
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>确认完成</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = () => {
        const pol = m.querySelector('input[name="up"]:checked')?.value;
        if (k.unmarked && pol === 'back') { U.closeModal(); return; }
        if (k.unmarked && pol === 'absent') {
          s.rosterSnapshot.forEach(id => { if (!DB.attOf(sid, id)) setStatus(sid, id, 'absent', { markType: 'normal' }); });
        }
        s.status = 'finished'; s.finishedAt = Date.now(); s.unmarkedPolicy = k.unmarked ? pol : 'none';
        DB.put('sessions', s); DB.log('完成点名', `${s.course} ${s.date}，未标记处理：${s.unmarkedPolicy || '无'}`);
        U.closeModal(); U.toast('点名已完成'); render();
      };
    });
  }
  function openPerfPanel(sid) {
    const s = DB.sessionOf(sid);
    const stus = s.rosterSnapshot.map(id => S.students.find(x => x.id === id)).filter(Boolean)
      .filter(st => !V.perfQ || st.name.includes(V.perfQ));
    U.modal(`<h3>课堂表现 · ${U.esc(s.course)}</h3>
      <input class="input" id="pf-q" placeholder="搜索姓名" value="${U.esc(V.perfQ)}">
      <div style="max-height:60vh;overflow:auto;margin-top:10px">
      ${stus.map(st => {
        const p = DB.perfOf(sid, st.id) || { tags: [], score: '', comment: '' };
        return `<div class="card" style="padding:10px;margin-bottom:8px" data-perf="${st.id}">
          <div class="row-between"><b>${U.esc(st.name)}</b><span class="muted small">${(p.tags||[]).join('、')}</span></div>
          <div class="row wrap" style="margin-top:6px">${PRESET_TAGS.map(t => `<button class="chip ${(p.tags||[]).includes(t)?'active':''}" data-tag="${U.esc(t)}">${t}</button>`).join('')}</div>
          <div class="row" style="margin-top:8px"><input class="input" style="flex:1" data-score placeholder="表现分" value="${p.score ?? ''}">
            <input class="input" style="flex:2" data-comment placeholder="评语" value="${U.esc(p.comment||'')}"></div>
        </div>`;
      }).join('')}</div>
      <div class="modal-foot"><button class="btn secondary" data-close>关闭</button><button class="btn" data-ok>保存全部</button></div>`, m => {
      m.querySelector('#pf-q').oninput = e => { V.perfQ = e.target.value.trim(); openPerfPanel(sid); };
      m.querySelectorAll('[data-perf]').forEach(box => {
        const id = box.dataset.perf;
        const p = DB.perfOf(sid, id) || { tags: [], score: '', comment: '' };
        box.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => {
          const t = b.dataset.tag;
          p.tags = p.tags.includes(t) ? p.tags.filter(x => x !== t) : [...p.tags, t];
          b.classList.toggle('active');
          box.querySelector('.muted.small').textContent = p.tags.join('、');
        });
      });
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = () => {
        m.querySelectorAll('[data-perf]').forEach(box => {
          const id = box.dataset.perf;
          const p = Object.assign({}, DB.perfOf(sid, id) || { key: sid + ':' + id, sessionId: sid, studentId: id }, {
            score: box.querySelector('[data-score]').value.trim(), comment: box.querySelector('[data-comment]').value.trim(), updatedAt: Date.now()
          });
          const activeTags = [...box.querySelectorAll('[data-tag].active')].map(b => b.dataset.tag);
          p.tags = activeTags;
          if (p.score !== '' || p.comment || p.tags.length) DB.put('performance', p);
        });
        U.closeModal(); U.toast('课堂表现已保存'); render();
      };
    });
  }

  /* ---------- 学生档案 ---------- */
  function studentForm(stu) {
    const s = stu || {};
    U.modal(`<h3>${stu ? '编辑学生' : '新增学生'}</h3>
      <div class="form-grid">
        <div><label class="label">姓名 *</label><input class="input" id="f-name" value="${U.esc(s.name||'')}"></div>
        <div><label class="label">学号</label><input class="input" id="f-no" value="${U.esc(s.studentNo||'')}"></div>
        <div><label class="label">性别</label><select class="input" id="f-gender"><option value="">未填</option><option ${s.gender==='男'?'selected':''}>男</option><option ${s.gender==='女'?'selected':''}>女</option></select></div>
        <div><label class="label">年龄</label><input class="input" id="f-age" type="number" value="${U.esc(s.age||'')}"></div>
        <div><label class="label">年级</label><input class="input" id="f-grade" value="${U.esc(s.grade||'')}"></div>
        <div><label class="label">学校</label><input class="input" id="f-school" value="${U.esc(s.school||'')}"></div>
        <div><label class="label">联系方式</label><input class="input" id="f-phone" value="${U.esc(s.phone||'')}"></div>
        <div><label class="label">监护人</label><input class="input" id="f-guardian" value="${U.esc(s.guardian||'')}"></div>
        <div><label class="label">监护人电话</label><input class="input" id="f-gphone" value="${U.esc(s.guardianPhone||'')}"></div>
        <div><label class="label">OJ 账号</label><input class="input" id="f-oj" value="${U.esc(s.ojAccount||'')}"></div>
        <div><label class="label">学籍状态</label><select class="input" id="f-status">${['在读','休学','退学','转班'].map(x => `<option ${(s.status||'在读')===x?'selected':''}>${x}</option>`).join('')}</select></div>
        <div class="full"><label class="label">备注</label><input class="input" id="f-note" value="${U.esc(s.note||'')}"></div>
      </div>
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>保存</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = () => {
        const name = m.querySelector('#f-name').value.trim();
        if (!name) { U.toast('请填写姓名'); return; }
        const rec = Object.assign({}, s, {
          id: s.id || U.uid('stu'), classId: (DB.activeClass() || {}).id, name,
          studentNo: m.querySelector('#f-no').value.trim(), gender: m.querySelector('#f-gender').value,
          age: m.querySelector('#f-age').value.trim(), grade: m.querySelector('#f-grade').value.trim(),
          school: m.querySelector('#f-school').value.trim(), phone: m.querySelector('#f-phone').value.trim(),
          guardian: m.querySelector('#f-guardian').value.trim(), guardianPhone: m.querySelector('#f-gphone').value.trim(),
          ojAccount: m.querySelector('#f-oj').value.trim(), status: m.querySelector('#f-status').value,
          note: m.querySelector('#f-note').value.trim(), localEdited: 1, createdAt: s.createdAt || Date.now()
        });
        DB.put('students', rec); DB.log(stu ? '编辑学生' : '新增学生', `${rec.name}（${(DB.activeClass()||{}).name||''}）`);
        U.closeModal(); U.toast('已保存'); render();
      };
    });
  }
  function renderStudents() {
    const c = DB.activeClass();
    if (!c) return `<div class="card empty">请先新建班级</div>`;
    let stus = DB.classStudents(c.id);
    if (V.q) stus = stus.filter(s => (s.name + (s.studentNo||'') + (s.phone||'') + (s.ojAccount||'')).toLowerCase().includes(V.q.toLowerCase()));
    return `<div class="card">
      <h3 class="card-t">${U.esc(c.name)} · 学生档案 <span class="muted small">${stus.length} 人</span></h3>
      <div class="toolbar"><input class="input" id="stu-q" placeholder="搜索姓名 / 学号 / 电话 / OJ账号" value="${U.esc(V.q)}"></div>
      <div class="btn-grid" style="margin-bottom:10px">
        <button class="btn" data-act="new-student">＋ 新增学生</button>
        <button class="btn secondary" data-act="import-students">导入 Excel</button>
        <button class="btn outline" data-act="download-template">下载导入模板</button>
        <button class="btn outline" data-act="export-roster">导出花名册</button>
      </div>
      <div class="student-list">${stus.map(st => `<div class="stu-row">
        <button class="grow" style="text-align:left" data-act="edit-student" data-id="${st.id}">
          <div class="stu-name">${U.esc(st.name)} ${st.status!=='在读'?`<span class="badge">${U.esc(st.status)}</span>`:''}</div>
          <div class="stu-meta">${[st.studentNo, st.grade, st.school, S.settings.maskPhone ? U.maskPhone(st.phone) : st.phone, st.ojAccount ? 'OJ:'+st.ojAccount : ''].filter(Boolean).map(U.esc).join(' · ') || '点击补全档案'}</div>
        </button>
        <button class="status-btn" data-act="del-student" data-id="${st.id}" title="删除">×</button>
      </div>`).join('') || '<div class="empty">暂无学生，可新增或导入 Excel</div>'}</div>
      <p class="muted small">提示：从 OJ 班级号拉取的学生信息属于本机副本，可自由编辑，不会修改网站数据。</p>
    </div>`;
  }

  /* ---------- 统计 ---------- */
  function renderStats() {
    const c = DB.activeClass();
    if (!c) return '<div class="card empty">请先新建班级</div>';
    const stus = DB.classStudents(c.id);
    const sessions = S.sessions.filter(s => s.classId === c.id && s.status === 'finished').sort((a,b)=>b.date.localeCompare(a.date));
    const rows = stus.map(st => {
      let present=0, late=0, leave=0, absent=0, unmarked=0, sum=0, n=0;
      sessions.forEach(s => {
        const a = DB.attOf(s.id, st.id); const k = a?.status || 'unmarked';
        if (k==='present') present++; else if (k==='late'||k==='early') late++; else if (k==='leave') leave++;
        else if (k==='absent') absent++; else unmarked++;
        const p = DB.perfOf(s.id, st.id); if (p && p.score !== '' && p.score != null) { sum += Number(p.score)||0; n++; }
      });
      const counted = present + late + leave + absent;
      const streak = (() => { let c2=0; for (const s of sessions) { if (DB.attOf(s.id, st.id)?.status === 'absent') c2++; else break; } return c2; })();
      return { st, present, late, leave, absent, unmarked, rate: counted ? Math.round((present+late)/counted*100) : null, avg: n ? (sum/n).toFixed(1) : '-', streak };
    });
    const avgRate = (() => { const r = rows.filter(x => x.rate != null); return r.length ? Math.round(r.reduce((a,b)=>a+b.rate,0)/r.length) : '-'; })();
    const warn = rows.filter(x => x.streak >= 2 || (x.rate != null && x.rate < 80));
    return `<div class="card">
      <h3 class="card-t">${U.esc(c.name)} · 出勤概览</h3>
      <div class="stats-line"><span class="stat-pill">已完成课次 <b>${sessions.length}</b></span>
        <span class="stat-pill">学生 <b>${stus.length}</b></span><span class="stat-pill">平均到课率 <b>${avgRate}${avgRate==='-'?'':'%'}</b></span>
        <span class="stat-pill">需关注 <b>${warn.length}</b></span></div>
    </div>
    ${warn.length ? `<div class="card"><h3 class="card-t">重点关注</h3>${warn.map(x => `<div class="row-between" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <span>${U.esc(x.st.name)}</span><span class="muted small">${x.streak>=2?'连续缺勤 '+x.streak+' 次；':''}${x.rate!=null?'到课率 '+x.rate+'%':''}</span></div>`).join('')}</div>` : ''}
    <div class="card"><h3 class="card-t">学生明细</h3>
      <div class="scroll-x"><table><thead><tr><th>姓名</th><th>到课率</th><th>到课</th><th>迟到</th><th>请假</th><th>旷课</th><th>表现分</th></tr></thead>
      <tbody>${rows.map(x => `<tr><td>${U.esc(x.st.name)}</td><td>${x.rate==null?'-':x.rate+'%'}</td><td>${x.present}</td><td>${x.late}</td><td>${x.leave}</td><td>${x.absent}</td><td>${x.avg}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">暂无数据</td></tr>'}</tbody></table></div>
    </div>`;
  }

  /* ---------- OJ 班级号联动 ---------- */
  function renderOj() {
    const st = S;
    const bindings = st.ojClasses;
    const curNo = V.ojClassNo || st.ui.ojClassNo || (bindings[0] && bindings[0].id) || '';
    const binding = bindings.find(b => b.id === curNo) || null;
    const hws = st.ojHomeworks.filter(h => String(h.classNo) === String(curNo))
      .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || ''));
    const hwId = st.ui.ojHwId || (hws[0] && hws[0].hwId) || '';
    const ranks = st.ojRanks.filter(r => r.hwId === hwId).sort((a, b) => Number(a.rank || 999) - Number(b.rank || 999));
    const curHw = hws.find(h => h.hwId === hwId) || null;
    const cols = (ranks[0] && ranks[0].columns) || (curHw && curHw.problems) || [];
    const sum = OJ.summary(curNo, binding && binding.localClassId);
    const native = OJ.isNative();
    const lastLogs = st.ojSyncLogs.slice(-8).reverse();
    const boundStudents = st.students.filter(s => s.ojAccount);
    const unboundRanks = ranks.filter(r => !boundStudents.some(s => s.ojAccount === r.account));

    return `
      <div class="card">
        <h3 class="card-t">OJ 联动 <span class="badge ${native ? 'present' : ''}">${native ? 'APK 已就绪' : '仅查看本机快照'}</span></h3>
        <p class="muted small">站点：${U.esc(st.settings.ojBaseUrl)}｜班级链接：${U.esc(OJ.urlOf.class(curNo || '{class_id}'))}</p>
        <p class="muted small">只需提供班级号，App 拼接链接读取该班学生姓名/账号、全部作业与作业排行榜。不写死账号密码，不修改 OJ 网站数据。</p>
        <div class="btn-grid" style="margin-top:10px">
          <button class="btn" data-act="oj-login">打开 OJ 登录 / 切换账号</button>
          <button class="btn secondary" data-act="oj-sync" data-id="${U.esc(curNo)}" ${curNo ? '' : 'disabled'}>重新拉取班级数据</button>
        </div>
        ${V.ojMsg ? `<div class="banner" style="margin-top:10px;margin-bottom:0">${U.esc(V.ojMsg)}</div>` : ''}
      </div>

      <div class="card">
        <h3 class="card-t">绑定班级号</h3>
        <div class="form-grid">
          <div><label class="label">OJ 班级号 *</label><input class="input" id="oj-no" inputmode="numeric" placeholder="例如：306" value="${U.esc(V.ojClassNo)}"></div>
          <div><label class="label">本机别名</label><input class="input" id="oj-alias" placeholder="例如：wc2026秋季零基础班" value="${U.esc(V.ojAlias)}"></div>
          <div class="full"><label class="label">关联本机班级（用于写入学生档案 / 交叉统计）</label>
            <select class="input" id="oj-local"><option value="">暂不关联</option>${st.classes.map(c => `<option value="${c.id}" ${(V.ojLocalClassId || (binding && binding.localClassId)) === c.id ? 'selected' : ''}>${U.esc(c.name)}</option>`).join('')}</select></div>
        </div>
        <button class="btn block" style="margin-top:10px" data-act="oj-bind">保存绑定并拉取数据</button>
        ${bindings.length ? `<div class="divider"></div><div class="student-list">${bindings.map(b => `
          <div class="stu-row">
            <button class="grow" style="text-align:left" data-act="oj-select" data-id="${U.esc(b.id)}">
              <div class="stu-name">${U.esc(b.alias || b.className || '班级 ' + b.id)} ${curNo === b.id ? '<span class="badge present">当前</span>' : ''}</div>
              <div class="stu-meta">班级号 ${U.esc(b.id)} · 成员 ${b.memberCount || 0} · 作业 ${b.homeworkCount || 0} · ${b.lastSyncAt ? new Date(b.lastSyncAt).toLocaleString('zh-CN') : '尚未同步'}</div>
            </button>
            ${b.diffs && b.diffs.length ? `<button class="btn sm amber" data-act="oj-diffs" data-id="${U.esc(b.id)}">差异 ${b.diffs.length}</button>` : ''}
            <button class="status-btn" data-act="oj-del-bind" data-id="${U.esc(b.id)}" title="解绑">×</button>
          </div>`).join('')}</div>` : '<div class="empty">还没有绑定班级号</div>'}
        ${binding && binding.diffs && binding.diffs.length ? `<p class="muted small">⚠ 有 ${binding.diffs.length} 处「网站姓名 ≠ 本机姓名」，默认保留本机值，点上方「差异」逐项选择。</p>` : ''}
      </div>

      ${binding ? `<div class="card">
        <h3 class="card-t">${U.esc(binding.alias || binding.className || '班级 ' + binding.id)} · 班级作业 <span class="muted small">${hws.length} 项</span></h3>
        <p class="muted small">点击作业刷新并查看排行榜（完成情况）；排行榜按时间留本机快照，离线可回看。</p>
        <div class="student-list" style="margin-top:8px">${hws.length ? hws.map(h => {
          const rs = st.ojRanks.filter(r => r.hwId === h.hwId);
          return `<button class="stu-row" data-act="oj-open-hw" data-id="${U.esc(h.hwId)}">
            <div class="grow"><div class="stu-name">${U.esc(h.name)}</div>
              <div class="stu-meta">${U.esc(h.startTime || '')}${h.endTime ? ' ~ ' + U.esc(h.endTime) : ''}${h.desc ? ' · ' + U.esc(h.desc) : ''}</div></div>
            ${rs.length ? '<span class="badge present">已缓存 ' + rs.length + ' 人</span>' : '<span class="badge">点此拉取排行</span>'}
          </button>`;
        }).join('') : '<div class="empty">暂无作业，点上方「重新拉取班级数据」</div>'}</div>
      </div>` : ''}

      ${curHw ? `<div class="card">
        <h3 class="card-t">排行榜 · ${U.esc(curHw.name)} <span class="muted small">${ranks.length} 人</span></h3>
        <div class="row wrap" style="margin-bottom:8px">
          <button class="btn sm secondary" data-act="oj-open-hw" data-id="${U.esc(curHw.hwId)}">刷新排行榜</button>
          ${ranks[0] ? `<span class="muted small">快照：${new Date(ranks[0].capturedAt).toLocaleString('zh-CN')}</span>` : ''}
        </div>
        ${ranks.length ? `<div class="scroll-x"><table><thead><tr><th>#</th><th>姓名</th><th>OJ账号</th><th>总分</th>${cols.slice(0, 8).map(c => `<th>${U.esc(String(c.label || c.title || c.key).slice(0, 8))}</th>`).join('')}</tr></thead>
          <tbody>${ranks.map(r => `<tr>
            <td>${U.esc(r.rank)}</td><td>${U.esc(r.name)}</td><td>${U.esc(r.account || '')}</td><td><b>${r.score === '' ? '-' : U.esc(r.score)}</b></td>
            ${cols.slice(0, 8).map(c => `<td>${U.esc((r.problems && (r.problems[c.key] ?? r.problems[c.index])) || '') || '—'}</td>`).join('')}
          </tr>`).join('')}</tbody></table></div>` : '<div class="empty">该作业尚无排行榜快照</div>'}
        ${unboundRanks.length ? `<p class="muted small">⚠ 排行榜中有 ${unboundRanks.length} 人未关联本机学生档案（${unboundRanks.slice(0, 5).map(r => U.esc(r.ojUsername || r.name)).join('、')}），不计入本机完成率分母。</p>` : ''}
      </div>` : ''}

      <div class="card">
        <h3 class="card-t">作业与学情汇总 <span class="muted small">本机关联 ${sum.boundCount} / ${sum.studentCount} 人</span></h3>
        <div class="filter-row">
          ${[['homework','按作业'],['student','按学生'],['problem','按题目']].map(([k, l]) => `<button class="chip ${(st.ui.ojSummary || 'homework') === k ? 'active' : ''}" data-act="oj-sum-tab" data-key="${k}">${l}</button>`).join('')}
        </div>
        ${(st.ui.ojSummary || 'homework') === 'homework' ? `
          <div class="scroll-x"><table><thead><tr><th>作业</th><th>排行人数</th><th>已关联</th><th>参与率</th><th>均分</th><th>未交名单</th></tr></thead>
          <tbody>${sum.byHomework.length ? sum.byHomework.map(h => `<tr>
            <td>${U.esc(h.name)}</td><td>${h.rankUsers}</td><td>${h.bound}</td><td>${h.participateRate == null ? '-' : h.participateRate + '%'}</td><td>${U.esc(h.avgScore)}</td>
            <td>${U.esc(h.missingNames.join('、') || '无')}</td></tr>`).join('') : '<tr><td colspan="6" class="muted">暂无作业快照</td></tr>'}</tbody></table></div>` : ''}
        ${(st.ui.ojSummary || 'homework') === 'student' ? `
          <div class="scroll-x"><table><thead><tr><th>姓名</th><th>OJ账号</th><th>出勤率</th><th>作业参与</th><th>均分</th><th>关注</th></tr></thead>
          <tbody>${sum.byStudent.length ? sum.byStudent.map(x => `<tr>
            <td>${U.esc(x.student.name)}</td><td>${U.esc(x.student.ojAccount || '未关联')}</td>
            <td>${x.attendanceRate == null ? '-' : x.attendanceRate + '%'}</td><td>${x.hwJoined}/${x.hwTotal}</td><td>${U.esc(x.avgScore)}</td>
            <td>${x.followUp ? '<span class="badge absent">缺勤+作业落后</span>' : ''}</td></tr>`).join('') : '<tr><td colspan="6" class="muted">暂无本机学生</td></tr>'}</tbody></table></div>` : ''}
        ${(st.ui.ojSummary || 'homework') === 'problem' ? `
          <div class="scroll-x"><table><thead><tr><th>题号</th><th>题目</th><th>通过人数</th><th>通过率</th></tr></thead>
          <tbody>${sum.byProblem.length ? sum.byProblem.map(p => `<tr>
            <td>${U.esc(p.label)}</td><td>${U.esc(p.title)}</td><td>${p.passed}/${p.total}</td><td>${p.rate == null ? '-' : p.rate + '%'}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">请先点击某作业刷新排行榜</td></tr>'}</tbody></table></div>` : ''}
        <button class="btn secondary sm block" style="margin-top:10px" data-act="oj-export" data-id="${U.esc(curNo)}">导出 OJ 作业汇总（Excel，带署名）</button>
      </div>

      ${lastLogs.length ? `<div class="card"><h3 class="card-t">最近同步记录</h3>
        ${lastLogs.map(l => `<div class="row-between small" style="padding:5px 0;border-bottom:1px solid var(--line)">
          <span>${new Date(l.at).toLocaleString('zh-CN')} · ${U.esc(l.classNo)} · ${U.esc(l.mode)}</span>
          <span class="badge ${l.ok ? 'present' : 'absent'}">${l.ok ? '成功' : U.esc(l.reason || '失败').slice(0, 18)}</span></div>`).join('')}
      </div>` : ''}`;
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
        box.querySelector('[data-act="keep"]').onclick = async () => { await OJ.resolveDiff(b.id, acc, false); U.closeModal(); openOjDiffs(b.id); render(); };
        box.querySelector('[data-act="use-site"]').onclick = async () => { await OJ.resolveDiff(b.id, acc, true); U.closeModal(); openOjDiffs(b.id); render(); };
      });
    });
  }

  async function runOjSync(classNo) {
    if (!OJ.isNative()) {
      V.ojMsg = '当前是浏览器预览，实际抓取需在 APK 内打开 OJ 登录后进行；这里可查看已同步的本机快照。';
      render(); return;
    }
    V.ojBusy = true; V.ojMsg = `正在拉取班级 ${classNo} 的学生名单与全部作业…`; render();
    const binding = S.ojClasses.find(c => c.id === String(classNo));
    try {
      const r = await OJ.syncClass(classNo, { localClassId: binding && binding.localClassId });
      if (!r.ok) V.ojMsg = `拉取失败（${r.stage || '未知'}）：${r.reason || '请先在 OJ 登录'}`;
      else {
        V.ojMsg = `同步完成：成员 ${r.memberStat.total}（新增 ${r.memberStat.added}、差异 ${r.memberStat.diff}、网站已无 ${r.memberStat.missing}），作业 ${r.hwStat.total} 项`
          + (r.rankStat ? `；最新作业排行榜 ${r.rankStat.userCount} 人` : '');
        if (r.latestHwId) S.ui.ojHwId = r.latestHwId;
        await DB.saveUi();
      }
    } catch (e) {
      V.ojMsg = e.code === 'NEED_LOGIN' ? '请先点「打开 OJ 登录」完成验证与登录，再点「重新拉取」' : ('同步失败：' + e.message);
    } finally { V.ojBusy = false; render(); }
  }

  /* ---------- 导出 ---------- */
  function renderExport() {
    const c = DB.activeClass();
    if (!c) return '<div class="card empty">请先新建班级</div>';
    const sessions = S.sessions.filter(s => s.classId === c.id).sort((a,b)=>b.date.localeCompare(a.date));
    return `<div class="card">
      <h3 class="card-t">导出 Excel 报表</h3>
      <p class="muted small">所有报表自动带「授课教师：${U.esc(S.settings.teacherName)}」页眉，文件名含老师姓名。</p>
      <div class="form-grid">
        <div><label class="label">开始日期</label><input class="input" type="date" id="ex-from" value="${V.from}"></div>
        <div><label class="label">结束日期</label><input class="input" type="date" id="ex-to" value="${V.to}"></div>
      </div>
      <label class="check-line"><input type="checkbox" id="ex-mask" ${S.settings.maskPhone?'checked':''}><span>联系方式脱敏显示</span></label>
      <button class="btn block" style="margin-top:10px" data-act="export-all">导出综合报表（多 Sheet）</button>
      <div class="btn-grid" style="margin-top:10px">
        <button class="btn secondary" data-act="ex-roster">花名册</button>
        <button class="btn secondary" data-act="ex-matrix">出勤统计</button>
        <button class="btn secondary" data-act="ex-perf">课堂表现</button>
        <button class="btn secondary" data-act="ex-homework">作业完成情况</button>
        <button class="btn secondary" data-act="ex-comp">综合学情</button>
        <button class="btn outline" data-act="ex-session">单次课签到表</button>
      </div>
    </div>
    <div class="card"><h3 class="card-t">选择单次课导出</h3>
      ${sessions.length ? `<select class="input" id="ex-session-id">${sessions.map(s => `<option value="${s.id}">${s.date} ${U.esc(s.course)}</option>`).join('')}</select>
        <button class="btn secondary block" style="margin-top:10px" data-act="ex-session-go">导出选中课次签到表</button>` : '<div class="empty">暂无课次</div>'}
    </div>`;
  }

  /* ---------- 设置 ---------- */
  function renderSettings() {
    const s = S.settings, c = DB.activeClass();
    const link = s.ojClassTemplate ? (s.ojBaseUrl || '').replace(/\/$/, '') + s.ojClassTemplate.replace('{class_id}', c?.ojClassNo || '') : '';
    return `<div class="card">
      <h3 class="card-t">老师署名与偏好</h3>
      <label class="label">老师姓名 *</label><input class="input" id="se-name" value="${U.esc(s.teacherName)}">
      <div class="form-grid">
        <div><label class="label">任教科目</label><input class="input" id="se-subject" value="${U.esc(s.subject)}"></div>
        <div><label class="label">教学点 / 学校</label><input class="input" id="se-site" value="${U.esc(s.site)}"></div>
      </div>
      <label class="label">当前学期</label><input class="input" id="se-semester" value="${U.esc(s.semester)}">
      <label class="label">默认点名模式</label><select class="input" id="se-mode">
        <option value="single" ${s.defaultMode==='single'?'selected':''}>逐个点名（点姓名表示已到）</option>
        <option value="allPresent" ${s.defaultMode==='allPresent'?'selected':''}>一键全到 + 只标例外</option>
      </select>
      <label class="check-line"><input type="checkbox" id="se-mask" ${s.maskPhone?'checked':''}><span>列表默认脱敏联系方式</span></label>
      <button class="btn block" data-act="save-settings">保存设置</button>
    </div>
    <div class="card">
      <h3 class="card-t">OJ 班级号联动 <span class="badge present">已启用</span></h3>
      <p class="muted small">已按样例链接设定模板；cpolar 换域名或网站改版时可直接改模板，无需重打 APK。建议在「OJ」页绑定班级号。</p>
      <label class="label">OJ 站点基址（建议 https）</label><input class="input" id="se-oj-base" value="${U.esc(s.ojBaseUrl)}" placeholder="https://st.cpolar.cn">
      <label class="label">班级页模板（{class_id}）</label><input class="input" id="se-oj-class" value="${U.esc(s.ojClassTemplate)}" placeholder="/teamnew/{class_id}">
      <label class="label">班级作业列表模板（{class_id} / {page}）</label><input class="input" id="se-oj-hws" value="${U.esc(s.ojClassHomeworksTemplate)}" placeholder="/teamnew/{class_id}/homeworks?page={page}">
      <label class="label">作业题目页模板（{hw_id}）</label><input class="input" id="se-oj-prob" value="${U.esc(s.ojProblemTemplate)}" placeholder="/homework/{hw_id}/problem">
      <label class="label">作业排行榜模板（{hw_id}）</label><input class="input" id="se-oj-rank" value="${U.esc(s.ojRankTemplate)}" placeholder="/homework/{hw_id}/ranklist">
      <label class="label">当前本机班级的 OJ 班级号</label><input class="input" id="se-oj-no" value="${U.esc(c?.ojClassNo||'')}" placeholder="例如：306">
      <button class="btn secondary block" style="margin-top:10px" data-act="save-oj">保存 OJ 配置</button>
      ${link ? `<div class="divider"></div><div class="muted small">拼出的班级链接：<br><span class="link">${U.esc(link)}</span></div>
        <button class="btn outline sm" style="margin-top:8px" data-act="copy-link">复制链接</button>` : ''}
    </div>
    <div class="card">
      <h3 class="card-t">备份与恢复</h3>
      <p class="muted small">上次备份：${s.lastBackupAt || '从未备份'}。单机数据不会自动上传，换机或升级前请务必导出备份。</p>
      <div class="btn-grid"><button class="btn teal" data-act="backup">导出全量备份</button>
        <button class="btn outline" data-act="restore">从备份恢复</button></div>
      <div class="divider"></div>
      <button class="btn danger sm" data-act="wipe">清空本机全部数据</button>
    </div>
    <div class="card">
      <h3 class="card-t">检查更新</h3>
      <p class="muted small">版本清单与安装包托管在 GitHub Release，下载走内置 GitHub 镜像并校验 SHA-256。</p>
      <div id="updater-body"><p class="muted small">正在初始化…</p></div>
    </div>
    <div class="card"><h3 class="card-t">关于</h3><p class="muted small">云屿签到 ${(window.UPDATER_CONFIG && window.UPDATER_CONFIG.appVersion) || '2.1.0'} · 单机版 + OJ 班级号联动<br>数据保存在本机 IndexedDB，不依赖后台服务器，不修改 OJ 网站数据。</p></div>`;
  }

  /* ---------- 班级弹窗 ---------- */
  function classForm(c) {
    const s = c || {};
    U.modal(`<h3>${c ? '编辑班级' : '新建班级'}</h3>
      <label class="label">班级名称 *</label><input class="input" id="c-name" value="${U.esc(s.name||'')}" placeholder="例如：高一 3 班">
      <div class="form-grid">
        <div><label class="label">年级</label><input class="input" id="c-grade" value="${U.esc(s.grade||'')}"></div>
        <div><label class="label">学期</label><input class="input" id="c-sem" value="${U.esc(s.semester||'')}"></div>
      </div>
      <label class="label">OJ 班级号（可选，二期联动用）</label><input class="input" id="c-oj" value="${U.esc(s.ojClassNo||'')}">
      <label class="label">备注</label><input class="input" id="c-note" value="${U.esc(s.note||'')}">
      <div class="modal-foot"><button class="btn secondary" data-close>取消</button><button class="btn" data-ok>保存</button></div>`, m => {
      m.querySelector('[data-close]').onclick = U.closeModal;
      m.querySelector('[data-ok]').onclick = async () => {
        const name = m.querySelector('#c-name').value.trim(); if (!name) { U.toast('请填写班级名称'); return; }
        const rec = Object.assign({}, s, { id: s.id || U.uid('cls'), name,
          grade: m.querySelector('#c-grade').value.trim(), semester: m.querySelector('#c-sem').value.trim(),
          ojClassNo: m.querySelector('#c-oj').value.trim(), note: m.querySelector('#c-note').value.trim(), createdAt: s.createdAt || Date.now() });
        await DB.put('classes', rec);
        if (!DB.activeClass()) S.ui.activeClassId = rec.id;
        DB.saveUi(); DB.log(c ? '编辑班级' : '新建班级', rec.name);
        U.closeModal(); U.toast('已保存'); render();
      };
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bindView() {
    const act = async (el) => {
      const a = el.dataset.act, id = el.dataset.id;
      if (a === 'setup-save') {
        const name = $('#su-name').value.trim(); if (!name) { U.toast('请填写老师姓名'); return; }
        Object.assign(S.settings, { teacherName: name, subject: $('#su-subject').value.trim(), site: $('#su-site').value.trim(), semester: $('#su-semester').value.trim() });
        await DB.saveSettings(); await DB.log('初始化', `老师署名：${name}`); render();
      }
      else if (a === 'pick-class') { S.ui.activeClassId = id; await DB.saveUi(); render(); }
      else if (a === 'new-class') classForm(null);
      else if (a === 'start-session') {
        const c = DB.activeClass(); const stus = DB.classStudents(c.id);
        if (!stus.length) { U.toast('请先添加学生'); return; }
        const s = { id: U.uid('ses'), classId: c.id, course: $('#ss-course').value.trim() || c.name + '课堂',
          date: $('#ss-date').value || U.today(), startTime: $('#ss-start').value || U.nowTime(), endTime: $('#ss-end').value || '',
          room: $('#ss-room').value.trim(), teacherName: S.settings.teacherName, status: 'in_progress',
          startedAt: Date.now(), finishedAt: 0, rosterSnapshot: stus.map(x => x.id), unmarkedPolicy: '' };
        await DB.put('sessions', s); await DB.log('开始点名', `${s.course} ${s.date}`);
        if (S.settings.defaultMode === 'allPresent') {
          for (const stuid of s.rosterSnapshot) await setStatus(s.id, stuid, 'present', { markType: 'normal' });
        }
        V.sub = 'session'; V.sid = s.id; V.filter = 'all'; V.q = ''; render();
      }
      else if (a === 'open-session') { V.sub = 'session'; V.sid = id; V.filter = 'all'; V.q = ''; render(); }
      else if (a === 'tap-student') {
        const cur = DB.attOf(V.sid, id)?.status || 'unmarked';
        if (cur === 'unmarked') setStatus(V.sid, id, 'present', { markType: 'normal' });
        else if (cur === 'present') setStatus(V.sid, id, 'unmarked', { markType: 'undo' });
        else openStatusMenu(V.sid, id);
      }
      else if (a === 'status-menu') openStatusMenu(V.sid, id);
      else if (a === 'session-filter') { V.filter = el.dataset.key; render(); }
      else if (a === 'all-present') {
        U.confirm('一键全到', '将未标记的学生全部记为「到课」，已标记异常状态的学生不变。', async () => {
          const s = DB.sessionOf(V.sid);
          for (const stuid of s.rosterSnapshot) if (!DB.attOf(V.sid, stuid)) await setStatus(V.sid, stuid, 'present', { markType: 'normal' });
          U.toast('已全部标为到课');
        }, '确定');
      }
      else if (a === 'makeup-panel') openMakeupPanel(V.sid);
      else if (a === 'finish-panel') openFinishPanel(V.sid);
      else if (a === 'perf-panel') openPerfPanel(V.sid);
      else if (a === 'export-session') EX.writeBook([{ name: '签到表', ws: EX.sessionSheet(id) }], EX.fname('签到表', DB.sessionOf(id)?.course));
      else if (a === 'new-student') studentForm(null);
      else if (a === 'edit-student') studentForm(S.students.find(x => x.id === id));
      else if (a === 'del-student') {
        const st = S.students.find(x => x.id === id);
        U.confirm('删除学生', `确定删除「${st?.name}」？其历史签到记录仍会保留。`,
          async () => { await DB.del('students', id); await DB.log('删除学生', st?.name || ''); render(); }, '删除');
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
              const dup = S.students.find(x => x.classId === c.id && ((r.studentNo && x.studentNo === r.studentNo) || (x.name === r.name && x.phone && x.phone === r.phone)));
              if (dup) { skipped++; continue; }
              await DB.put('students', Object.assign({ id: U.uid('stu'), classId: c.id, status: '在读', source: 'excel_import', createdAt: Date.now() }, r));
              added++;
            }
            await DB.log('导入学生', `新增 ${added}，跳过重复 ${skipped}`);
            U.toast(`导入完成：新增 ${added}，跳过 ${skipped}`); render();
          } catch (e) { U.toast('导入失败：' + e.message); }
        };
        inp.click();
      }
      else if (a === 'save-settings') {
        const name = $('#se-name').value.trim(); if (!name) { U.toast('老师姓名必填'); return; }
        Object.assign(S.settings, { teacherName: name, subject: $('#se-subject').value.trim(), site: $('#se-site').value.trim(),
          semester: $('#se-semester').value.trim(), defaultMode: $('#se-mode').value, maskPhone: $('#se-mask').checked });
        await DB.saveSettings(); await DB.log('修改设置', '老师署名与点名偏好'); U.toast('设置已保存'); render();
      }
      else if (a === 'save-oj') {
        Object.assign(S.settings, {
          ojBaseUrl: $('#se-oj-base').value.trim() || DB.DEFAULT_SETTINGS.ojBaseUrl,
          ojClassTemplate: $('#se-oj-class').value.trim() || DB.DEFAULT_SETTINGS.ojClassTemplate,
          ojClassHomeworksTemplate: $('#se-oj-hws').value.trim() || DB.DEFAULT_SETTINGS.ojClassHomeworksTemplate,
          ojProblemTemplate: $('#se-oj-prob').value.trim() || DB.DEFAULT_SETTINGS.ojProblemTemplate,
          ojRankTemplate: $('#se-oj-rank').value.trim() || DB.DEFAULT_SETTINGS.ojRankTemplate
        });
        const c = DB.activeClass(); if (c) { c.ojClassNo = $('#se-oj-no').value.trim(); await DB.put('classes', c); }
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
            try { await EX.importBackup(f); U.toast('恢复成功'); render(); } catch (e) { U.toast('恢复失败：' + e.message); }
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
      else if (a === 'oj-login') {
        try { await OJ.openLogin(); V.ojMsg = '已打开 OJ 登录页，请人工完成验证与登录；密码不会保存在 APK 里。'; }
        catch (e) { V.ojMsg = e.message; }
        render();
      }
      else if (a === 'oj-bind') {
        const no = ($('#oj-no')?.value || '').trim();
        const alias = ($('#oj-alias')?.value || '').trim();
        const localId = $('#oj-local')?.value || '';
        if (!/^\d+$/.test(no)) { U.toast('请填写纯数字班级号，例如 306'); return; }
        const old = S.ojClasses.find(c => c.id === no);
        await DB.put('ojClasses', Object.assign({}, old || { id: no, createdAt: Date.now() }, {
          id: no, alias, localClassId: localId, updatedAt: Date.now()
        }));
        V.ojClassNo = no; V.ojAlias = alias; V.ojLocalClassId = localId;
        S.ui.ojClassNo = no; S.ui.ojHwId = ''; await DB.saveUi();
        await runOjSync(no);
      }
      else if (a === 'oj-sync') { if (id && /^\d+$/.test(id)) await runOjSync(id); else U.toast('请先绑定有效班级号'); }
      else if (a === 'oj-select') {
        V.ojClassNo = id; S.ui.ojClassNo = id; S.ui.ojHwId = ''; await DB.saveUi(); render();
      }
      else if (a === 'oj-del-bind') {
        const b = S.ojClasses.find(x => x.id === id);
        U.confirm('解除班级号绑定', `确定解绑 ${b?.id || id}？已拉取的本机学生与排行榜快照会保留，不会删除。`,
          async () => {
            await DB.del('ojClasses', id);
            if (V.ojClassNo === id) { V.ojClassNo = ''; S.ui.ojClassNo = S.ojClasses[0]?.id || ''; }
            await DB.saveUi(); await DB.log('解除 OJ 绑定', id); render();
          }, '解绑');
      }
      else if (a === 'oj-diffs') openOjDiffs(id);
      else if (a === 'oj-open-hw') {
        S.ui.ojHwId = id; await DB.saveUi();
        if (OJ.isNative() && V.ojClassNo) {
          V.ojMsg = '正在拉取该作业排行榜…'; render();
          try {
            const r = await OJ.fetchHomeworkDetail(V.ojClassNo, id);
            V.ojMsg = r.ok ? `已刷新排行榜：${r.rankStat.userCount} 人，匹配本机档案 ${r.rankStat.matched} 人` : ('排行榜拉取失败：' + r.reason);
          } catch (e) { V.ojMsg = e.code === 'NEED_LOGIN' ? '请先点「打开 OJ 登录」完成登录' : ('拉取失败：' + e.message); }
        }
        render();
      }
      else if (a === 'oj-sum-tab') { S.ui.ojSummary = el.dataset.key; await DB.saveUi(); render(); }
      else if (a === 'oj-export') EX.ojExport(id || V.ojClassNo);
      else if (a === 'export-all') {
        V.from = $('#ex-from').value; V.to = $('#ex-to').value; S.settings.maskPhone = $('#ex-mask').checked; await DB.saveSettings();
        EX.exportAll(DB.activeClass().id, V.from, V.to);
      }
      else if (a.startsWith('ex-')) {
        const c = DB.activeClass(); V.from = $('#ex-from')?.value || ''; V.to = $('#ex-to')?.value || '';
        S.settings.maskPhone = $('#ex-mask')?.checked ?? S.settings.maskPhone; await DB.saveSettings();
        if (a === 'ex-roster') EX.writeBook([{ name: '花名册', ws: EX.rosterSheet(c.id) }], EX.fname('花名册', c.name));
        else if (a === 'ex-matrix') EX.writeBook([{ name: '出勤统计', ws: EX.matrixSheet(c.id, V.from, V.to) }], EX.fname('出勤统计', c.name));
        else if (a === 'ex-perf') EX.writeBook([{ name: '课堂表现', ws: EX.performanceSheet(c.id, V.from, V.to) }], EX.fname('课堂表现', c.name));
        else if (a === 'ex-homework') EX.writeBook([{ name: '作业完成情况', ws: EX.homeworkSheet(c.id) }], EX.fname('作业完成情况', c.name));
        else if (a === 'ex-comp') EX.writeBook([{ name: '综合学情', ws: EX.comprehensiveSheet(c.id, V.from, V.to) }], EX.fname('综合学情', c.name));
        else if (a === 'ex-session' || a === 'ex-session-go') {
          const sid = $('#ex-session-id')?.value; if (sid) EX.writeBook([{ name: '签到表', ws: EX.sessionSheet(sid) }], EX.fname('签到表', DB.sessionOf(sid)?.course));
        }
      }
    };
    document.querySelectorAll('#view [data-act], #class-bar [data-act]').forEach(el => el.onclick = () => act(el));
    const q = $('#ss-q'); if (q) q.oninput = e => { V.q = e.target.value.trim(); render(); $('#ss-q').focus(); };
    const stuq = $('#stu-q'); if (stuq) stuq.oninput = e => { V.q = e.target.value.trim(); render(); $('#stu-q').focus(); };
  }

  document.addEventListener('click', e => {
    const nav = e.target.closest('.nav-item'); if (nav) { V.tab = nav.dataset.tab; V.sub = null; V.q = ''; render(); return; }
    const back = e.target.closest('#btn-back'); if (back) { V.sub = null; render(); }
  });

  DB.load().then(() => { render(); if (window.Updater) window.Updater.init(); })
    .catch(err => { $('#view').innerHTML = '<div class="card">数据库初始化失败：' + U.esc(err.message) + '</div>'; });
  window.__YS = { DB, V, render, OJ, EX, Updater: window.Updater };
})();
