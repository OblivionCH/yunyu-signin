window.EX = (() => {
  const safe = s => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  const teacher = () => DB.state.settings.teacherName || '未署名';
  const fname = (title, extra = '') => `${U.today()}_${safe(teacher())}${extra ? '_' + safe(extra) : ''}_${safe(title)}.xlsx`;

  function makeSheet(title, subtitle, headers, rows, widths) {
    const sig = `授课教师：${teacher()}${DB.state.settings.site ? '｜教学点：' + DB.state.settings.site : ''}${DB.state.settings.semester ? '｜学期：' + DB.state.settings.semester : ''}｜导出时间：${U.today()} ${U.nowTime()}`;
    const aoa = [[title], [sig], [subtitle || ''], [], headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(headers.length - 1, 1) } },
                     { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(headers.length - 1, 1) } }];
    ws['!cols'] = (widths || headers.map(() => 14)).map(w => ({ wch: w }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 3, c: 0 }, e: { r: 3 + rows.length, c: headers.length - 1 } }) };
    return ws;
  }
  function writeBook(sheets, filename) {
    const wb = XLSX.utils.book_new();
    sheets.forEach(s => XLSX.utils.book_append_sheet(wb, s.ws, s.name.slice(0, 30)));
    XLSX.writeFile(wb, filename);
    U.toast('已导出 ' + filename);
  }
  const phone = v => DB.state.settings.maskPhone ? U.maskPhone(v) : (v || '');

  function rosterSheet(classId) {
    const c = DB.state.classes.find(x => x.id === classId);
    const stus = DB.classStudents(classId);
    return makeSheet(`花名册 · ${c ? c.name : '全部班级'}`, `在读人数：${stus.length}`,
      ['授课教师', '班级', '学号', '姓名', '性别', '年龄', '年级', '学校', '联系方式', '监护人', '监护人电话', 'OJ账号', '学籍状态', '备注'],
      stus.map(s => [teacher(), c ? c.name : '', s.studentNo || '', s.name, s.gender || '', s.age || '', s.grade || '', s.school || '',
        phone(s.phone), s.guardian || '', phone(s.guardianPhone), s.ojAccount || '', s.status || '在读', s.note || '']),
      [10, 14, 12, 12, 6, 6, 10, 16, 14, 10, 14, 14, 10, 20]);
  }
  function sessionSheet(sid) {
    const s = DB.sessionOf(sid);
    if (!s) return null;
    const c = DB.state.classes.find(x => x.id === s.classId);
    const stus = DB.classStudents(s.classId);
    const rows = stus.map(st => {
      const a = DB.attOf(sid, st.id); const p = DB.perfOf(sid, st.id);
      return [teacher(), c ? c.name : '', s.date, s.course, st.name, st.studentNo || '',
        U.STATUS[a?.status || 'unmarked'].label, a?.markType === 'makeup' ? '补签' : '', a?.lateMinutes || '',
        a?.leaveType || '', a?.leaveReason || '', a?.markedAt ? new Date(a.markedAt).toLocaleString('zh-CN') : '',
        (p?.tags || []).join('、'), p?.score ?? '', p?.comment || ''];
    });
    return makeSheet(`签到表 · ${s.course}`, `${s.date} ${s.startTime || ''}${s.endTime ? '-' + s.endTime : ''}｜应到 ${stus.length} 人`,
      ['授课教师', '班级', '日期', '课程', '姓名', '学号', '签到状态', '补签', '迟到分钟', '请假类型', '请假原因', '标记时间', '课堂表现标签', '表现分', '评语'],
      rows, [10, 14, 12, 14, 12, 12, 10, 8, 9, 10, 16, 18, 22, 9, 22]);
  }
  function matrixSheet(classId, from, to) {
    const c = DB.state.classes.find(x => x.id === classId);
    const stus = DB.classStudents(classId);
    const sessions = DB.state.sessions.filter(s => s.classId === classId && (!from || s.date >= from) && (!to || s.date <= to) && s.status === 'finished')
      .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    const headers = ['授课教师', '班级', '姓名', '学号', ...sessions.map(s => `${s.date} ${s.course}`), '到课率', '迟到', '请假', '旷课', '未标记'];
    const rows = stus.map(st => {
      let present = 0, late = 0, leave = 0, absent = 0, unmarked = 0;
      const cells = sessions.map(s => {
        const a = DB.attOf(s.id, st.id); const stt = a?.status || 'unmarked';
        if (stt === 'present') present++; else if (stt === 'late' || stt === 'early') late++;
        else if (stt === 'leave') leave++; else if (stt === 'absent') absent++; else unmarked++;
        return U.STATUS[stt].label + (a?.markType === 'makeup' ? '(补签)' : '');
      });
      const counted = present + late + leave + absent;
      return [teacher(), c ? c.name : '', st.name, st.studentNo || '', ...cells,
        counted ? `${Math.round((present + late) / counted * 100)}%` : '-', late, leave, absent, unmarked];
    });
    return makeSheet(`出勤统计 · ${c ? c.name : '全部'}`, `课次：${sessions.length}｜区间：${from || '全部'} 至 ${to || '全部'}`,
      headers, rows, [10, 14, 12, 12, ...sessions.map(() => 15), 10, 7, 7, 7, 9]);
  }
  function performanceSheet(classId, from, to) {
    const c = DB.state.classes.find(x => x.id === classId);
    const sessions = DB.state.sessions.filter(s => s.classId === classId && (!from || s.date >= from) && (!to || s.date <= to));
    const rows = [];
    sessions.forEach(s => DB.classStudents(classId).forEach(st => {
      const p = DB.perfOf(s.id, st.id);
      if (p && ((p.tags && p.tags.length) || p.score !== '' || p.comment)) {
        rows.push([teacher(), c ? c.name : '', s.date, s.course, st.name, (p.tags || []).join('、'), p.score ?? '', p.comment || '']);
      }
    }));
    return makeSheet(`课堂表现 · ${c ? c.name : '全部'}`, `记录条数：${rows.length}`,
      ['授课教师', '班级', '日期', '课程', '姓名', '表现标签', '表现分', '评语'], rows, [10, 14, 12, 14, 12, 28, 9, 28]);
  }
  function currentRankRows(classNo) {
    const hws = DB.state.ojHomeworks.filter(h => !classNo || String(h.classNo) === String(classNo))
      .sort((a, b) => (b.startTime || '').localeCompare(a.startTime || ''));
    const hwId = DB.state.ui.ojHwId || (hws[0] && hws[0].hwId) || '';
    return { hwId, hw: hws.find(h => h.hwId === hwId) || hws[0] || null,
      rows: DB.state.ojRanks.filter(r => r.hwId === hwId) };
  }
  function homeworkSheet(classId) {
    const c = DB.state.classes.find(x => x.id === classId);
    const stus = DB.classStudents(classId);
    const { hw, rows: ojRows } = currentRankRows((c && c.ojClassNo) || DB.state.ui.ojClassNo || '');
    const rows = stus.map(st => {
      const m = ojRows.find(r => r.account && r.account === st.ojAccount);
      return [teacher(), c ? c.name : '', st.name, st.ojAccount || '未关联',
        m ? (m.score ?? '') : '', m ? (m.solved ?? '') : '', m ? (m.rank ?? '') : '',
        m ? (m.capturedAt ? '已拉取' : '') : (st.ojAccount ? '尚未拉取排行榜' : '未关联 OJ 账号')];
    });
    return makeSheet(`作业完成情况 · ${c ? c.name : '全部'}`,
      hw ? `作业：${hw.name}｜排行 ${ojRows.length} 人｜未关联账号不计入完成率` : '班级号联动后显示作业排行榜；未关联账号不计入完成率',
      ['授课教师', '班级', '姓名', 'OJ账号', '得分', '通过题数', '排名', '状态/说明'], rows, [10, 14, 12, 16, 10, 10, 10, 22]);
  }
  function comprehensiveSheet(classId, from, to) {
    const c = DB.state.classes.find(x => x.id === classId);
    const stus = DB.classStudents(classId);
    const sessions = DB.state.sessions.filter(s => s.classId === classId && (!from || s.date >= from) && (!to || s.date <= to) && s.status === 'finished');
    const rows = stus.map(st => {
      let present = 0, late = 0, leave = 0, absent = 0, unmarked = 0, scored = 0, sum = 0;
      sessions.forEach(s => {
        const a = DB.attOf(s.id, st.id); const stt = a?.status || 'unmarked';
        if (stt === 'present') present++; else if (stt === 'late' || stt === 'early') late++;
        else if (stt === 'leave') leave++; else if (stt === 'absent') absent++; else unmarked++;
        const p = DB.perfOf(s.id, st.id);
        if (p && p.score !== '' && p.score != null) { sum += Number(p.score) || 0; scored++; }
      });
      const counted = present + late + leave + absent;
      const ojRows = currentRankRows((c && c.ojClassNo) || DB.state.ui.ojClassNo || '').rows;
      const m = st.ojAccount ? ojRows.find(r => r.account === st.ojAccount) : null;
      return [teacher(), c ? c.name : '', st.name, st.ojAccount || '', present + late, late, leave, absent, unmarked,
        counted ? `${Math.round((present + late) / counted * 100)}%` : '-', scored ? (sum / scored).toFixed(1) : '',
        m ? (m.score ?? '') : '', m ? (m.solved ?? '') : ''];
    });
    return makeSheet(`综合学情 · ${c ? c.name : '全部'}`, `统计课次：${sessions.length}`,
      ['授课教师', '班级', '姓名', 'OJ账号', '到课(含迟到)', '迟到', '请假', '旷课', '未标记', '出勤率', '平均表现分', '作业得分', '通过题数'],
      rows, [10, 14, 12, 14, 12, 7, 7, 7, 9, 10, 12, 10, 10]);
  }
  function exportAll(classId, from, to) {
    const c = DB.state.classes.find(x => x.id === classId);
    const suffix = c ? c.name : '';
    writeBook([
      { name: '花名册', ws: rosterSheet(classId) },
      { name: '出勤统计', ws: matrixSheet(classId, from, to) },
      { name: '课堂表现', ws: performanceSheet(classId, from, to) },
      { name: '作业完成情况', ws: homeworkSheet(classId) },
      { name: '综合学情', ws: comprehensiveSheet(classId, from, to) }
    ], fname('云屿签到_综合报表', suffix));
  }
  function ojRankSheet(hwId) {
    const rowsAll = DB.state.ojRanks.filter(r => r.hwId === String(hwId))
      .sort((a, b) => Number(a.rank || 999) - Number(b.rank || 999));
    const cols = (rowsAll[0] && rowsAll[0].columns) || [];
    const first = rowsAll[0] || {};
    return makeSheet(`作业排行榜 · ${first.hwName || hwId || '全部'}`,
      `快照时间：${rowsAll[0] ? new Date(rowsAll[0].capturedAt).toLocaleString('zh-CN') : '-'}｜排行 ${rowsAll.length} 人`,
      ['授课教师', '排名', '姓名', 'OJ账号', '总分', '通过题数', ...cols.map(c => String(c.label || c.title || c.key).slice(0, 24))],
      rowsAll.map(r => [teacher(), r.rank, r.name, r.account || '', r.score ?? '', r.solved ?? '',
        ...cols.map(c => (r.problems && (r.problems[c.key] ?? r.problems[c.index])) || '')]),
      [10, 7, 14, 14, 9, 9, ...cols.map(() => 22)]);
  }
  function ojExport(classNo) {
    const st = DB.state;
    const binding = st.ojClasses.find(c => c.id === String(classNo)) || st.ojClasses[0] || null;
    const no = binding ? binding.id : (classNo || '');
    const sum = window.OJ ? OJ.summary(no, binding && binding.localClassId) : { byHomework: [], byStudent: [], byProblem: [], currentHomework: null };
    const curHw = sum.currentHomework;
    const sheets = [
      { name: '作业汇总', ws: makeSheet(`OJ 作业汇总 · ${binding ? (binding.alias || binding.className || binding.id) : no}`,
        `班级号：${no}｜作业 ${sum.byHomework.length} 项`,
        ['授课教师', '班级号', '作业名称', '开始时间', '结束时间', '排行人数', '已关联学生', '参与率', '平均分', '最高分', '未交名单'],
        sum.byHomework.map(h => [teacher(), no, h.name, h.startTime, h.endTime, h.rankUsers, h.bound,
          h.participateRate == null ? '' : h.participateRate + '%', h.avgScore, h.maxScore, h.missingNames.join('、')]),
        [10, 10, 18, 20, 20, 10, 12, 10, 9, 9, 30]) },
      { name: '学生学情', ws: makeSheet(`OJ 学情与出勤交叉 · ${binding ? (binding.alias || binding.id) : no}`,
        '未关联 OJ 账号的学生不计入作业参与率；缺勤与作业落后自动标记',
        ['授课教师', '班级号', '姓名', 'OJ账号', '出勤率', '旷课次数', '作业参与', '作业总数', '作业均分', '重点关注'],
        sum.byStudent.map(x => [teacher(), no, x.student.name, x.student.ojAccount || '',
          x.attendanceRate == null ? '' : x.attendanceRate + '%', x.absent, x.hwJoined, x.hwTotal, x.avgScore, x.followUp ? '缺勤+作业落后' : '']),
        [10, 10, 12, 14, 10, 10, 10, 10, 10, 18]) },
      { name: '题目通过率', ws: makeSheet(`题目通过率 · ${curHw ? curHw.name : '未选择作业'}`,
        `作业：${curHw ? curHw.name : '-'}｜排行 ${sum.byProblem[0] ? sum.byProblem[0].total : 0} 人`,
        ['授课教师', '班级号', '作业', '题号', '题目', '通过人数', '排行人数', '通过率'],
        sum.byProblem.map(p => [teacher(), no, curHw ? curHw.name : '', p.label, p.title, p.passed, p.total,
          p.rate == null ? '' : p.rate + '%']),
        [10, 10, 18, 8, 36, 10, 10, 10]) }
    ];
    if (curHw) sheets.push({ name: '排行榜明细', ws: ojRankSheet(curHw.hwId) });
    writeBook(sheets, fname('云屿签到_OJ作业汇总', binding ? (binding.alias || binding.id) : no));
  }
  function exportTemplate() {
    const ws = makeSheet('云屿签到 · 学生导入模板', '请按列填写，姓名必填；OJ账号用于后续联动班级作业排行榜',
      ['姓名', '学号', '性别', '年龄', '年级', '学校', '联系方式', '监护人', '监护人电话', 'OJ账号', '备注'],
      [['示例学生', '202601', '男', 12, '六年级', '示例小学', '13800138000', '家长姓名', '13900139000', 'oj_user_01', '']],
      [12, 12, 8, 7, 10, 16, 14, 10, 14, 16, 20]);
    writeBook([{ name: '导入模板', ws }], '云屿签到_学生导入模板.xlsx');
  }
  function parseStudentsFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => {
        try {
          const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
          const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
          const map = { '姓名': 'name', '名字': 'name', '学号': 'studentNo', '性别': 'gender', '年龄': 'age', '年级': 'grade', '学校': 'school',
            '联系方式': 'phone', '电话': 'phone', '手机': 'phone', '监护人': 'guardian', '监护人电话': 'guardianPhone',
            '家长电话': 'guardianPhone', 'OJ账号': 'ojAccount', 'oj账号': 'ojAccount', 'OJ用户名': 'ojAccount', '备注': 'note' };
          const out = [];
          rows.forEach(r => {
            const o = {};
            Object.keys(r).forEach(k => { const f = map[String(k).trim()]; if (f) o[f] = String(r[k]).trim(); });
            if (o.name) out.push(o);
          });
          resolve(out);
        } catch (err) { reject(err); }
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  }
  function downloadBackup() {
    const blob = new Blob([JSON.stringify(DB.snapshot(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${U.stamp()}_${safe(teacher())}_云屿签到备份.yunyusignin`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    DB.state.settings.lastBackupAt = U.today(); DB.saveSettings();
    U.toast('备份已导出，请保存到安全位置');
  }
  function importBackup(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async e => { try { await DB.importSnapshot(JSON.parse(e.target.result)); resolve(); } catch (err) { reject(err); } };
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
  }
  return { rosterSheet, sessionSheet, matrixSheet, performanceSheet, homeworkSheet, comprehensiveSheet,
           ojRankSheet, ojExport,
           exportAll, writeBook, fname, exportTemplate, parseStudentsFile, downloadBackup, importBackup };
})();
