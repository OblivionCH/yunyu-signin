window.EX = (() => {
  const safe = s => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  const teacher = () => DB.state.settings.teacherName || '未署名';
  const fname = (title, extra = '') => `${U.today()}_${safe(teacher())}${extra ? '_' + safe(extra) : ''}_${safe(title)}.xlsx`;

  function makeSheet(title, subtitle, headers, rows, widths) {
    const sig = `授课教师：${teacher()}${DB.state.settings.site ? '｜教学点：' + DB.state.settings.site : ''}｜导出时间：${U.today()} ${U.nowTime()}`;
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
      ['授课教师', '班级', '姓名', '性别', '监护人', '联系方式', 'OJ账号', '学籍状态'],
      stus.map(s => [teacher(), c ? c.name : '', s.name, s.gender || '', s.guardian || '',
        phone(s.phone), s.ojAccount || '', s.status || '在读']),
      [10, 14, 12, 6, 10, 14, 14, 10]);
  }
  /* 课次名单以开课时的 rosterSnapshot 为准：已删除（软删除）学生仍保留在历史课次中，避免导出漏人 */
  const sessionStudents = s => {
    const ids = (s && Array.isArray(s.rosterSnapshot) && s.rosterSnapshot.length)
      ? s.rosterSnapshot : DB.classStudents(s.classId).map(x => x.id);
    return ids.map(id => DB.state.students.find(x => x.id === id)).filter(Boolean);
  };
  function sessionSheet(sid) {
    const s = DB.sessionOf(sid);
    if (!s) return null;
    const c = DB.state.classes.find(x => x.id === s.classId);
    const stus = sessionStudents(s);
    const rows = stus.map(st => {
      const a = DB.attOf(sid, st.id); const p = DB.perfOf(sid, st.id);
      return [teacher(), c ? c.name : '', s.date, s.course, st.name, st.ojAccount || '',
        U.STATUS[a?.status || 'unmarked'].label, a?.markType === 'makeup' ? '补签' : '', a?.lateMinutes || '',
        a?.leaveType || '', a?.leaveReason || '', a?.markedAt ? new Date(a.markedAt).toLocaleString('zh-CN') : '',
        (p?.tags || []).join('、'), p?.score ?? '', p?.comment || ''];
    });
    return makeSheet(`签到表 · ${s.course}`, `${s.date} ${s.startTime || ''}${s.endTime ? '-' + s.endTime : ''}｜应到 ${stus.length} 人`,
      ['授课教师', '班级', '日期', '课程', '姓名', 'OJ账号', '签到状态', '补签', '迟到分钟', '请假类型', '请假原因', '标记时间', '课堂表现标签', '表现分', '评语'],
      rows, [10, 14, 12, 14, 12, 12, 10, 8, 9, 10, 16, 18, 22, 9, 22]);
  }
  function matrixSheet(classId, from, to) {
    const c = DB.state.classes.find(x => x.id === classId);
    const stus = DB.classStudents(classId);
    const sessions = DB.state.sessions.filter(s => s.classId === classId && (!from || s.date >= from) && (!to || s.date <= to) && s.status === 'finished')
      .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    const headers = ['授课教师', '班级', '姓名', 'OJ账号', ...sessions.map(s => `${s.date} ${s.course}`), '到课率', '迟到', '请假', '旷课', '未标记'];
    const rows = stus.map(st => {
      let present = 0, late = 0, leave = 0, absent = 0, unmarked = 0;
      const cells = sessions.map(s => {
        const a = DB.attOf(s.id, st.id); const stt = a?.status || 'unmarked';
        if (stt === 'present') present++; else if (stt === 'late' || stt === 'early') late++;
        else if (stt === 'leave') leave++; else if (stt === 'absent') absent++; else unmarked++;
        return U.STATUS[stt].label + (a?.markType === 'makeup' ? '(补签)' : '');
      });
      const counted = present + late + leave + absent;
      return [teacher(), c ? c.name : '', st.name, st.ojAccount || '', ...cells,
        counted ? `${Math.round((present + late) / counted * 100)}%` : '-', late, leave, absent, unmarked];
    });
    return makeSheet(`出勤统计 · ${c ? c.name : '全部'}`, `课次：${sessions.length}｜区间：${from || '全部'} 至 ${to || '全部'}`,
      headers, rows, [10, 14, 12, 12, ...sessions.map(() => 15), 10, 7, 7, 7, 9]);
  }
  function performanceSheet(classId, from, to) {
    const c = DB.state.classes.find(x => x.id === classId);
    const sessions = DB.state.sessions.filter(s => s.classId === classId && (!from || s.date >= from) && (!to || s.date <= to));
    const rows = [];
    sessions.forEach(s => sessionStudents(s).forEach(st => {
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
  function exportTemplate() {
    const ws = makeSheet('云屿签到 · 学生导入模板', '请按列填写，姓名必填；OJ账号用于后续联动班级作业排行榜',
      ['姓名', '性别', '监护人', '联系方式', 'OJ账号', '学籍状态'],
      [['示例学生', '男', '家长姓名', '13800138000', 'oj_user_01', '在读']],
      [14, 8, 12, 16, 16, 12]);
    writeBook([{ name: '导入模板', ws }], '云屿签到_学生导入模板.xlsx');
  }
  function parseStudentsFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => {
        try {
          const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
          const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
          const map = { '姓名': 'name', '名字': 'name', '性别': 'gender', '监护人': 'guardian', '家长': 'guardian',
            '联系方式': 'phone', '电话': 'phone', '手机': 'phone', '联系电话': 'phone',
            'OJ账号': 'ojAccount', 'oj账号': 'ojAccount', 'OJ用户名': 'ojAccount',
            '学籍状态': 'status', '状态': 'status' };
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
  /* ---------- 签到情况截图（Canvas 生成 PNG，离线可用） ---------- */
  const SHOT_FONT = (weight, size) => `${weight} ${size}px -apple-system,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
  const SHOT_STATUS = {
    present: { label: '到课', bg: '#E8F8EE', fg: '#15803D' },
    late: { label: '迟到', bg: '#FFF4E4', fg: '#B45309' },
    early: { label: '早退', bg: '#FFF4E4', fg: '#B45309' },
    leave: { label: '请假', bg: '#E6F0FF', fg: '#1D4ED8' },
    absent: { label: '旷课', bg: '#FEEEEE', fg: '#DC2626' },
    exempt: { label: '免考勤', bg: '#F1F5F9', fg: '#64748B' },
    unmarked: { label: '未标记', bg: '#F1F5F9', fg: '#64748B' }
  };
  function shotRoundRect(ctx, x, y, w, h, r, corners) {
    const [tl, tr, br, bl] = corners || [r, r, r, r];
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y); ctx.arcTo(x + w, y, x + w, y + tr, tr);
    ctx.lineTo(x + w, y + h - br); ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
    ctx.lineTo(x + bl, y + h); ctx.arcTo(x, y + h, x, y + h - bl, bl);
    ctx.lineTo(x, y + tl); ctx.arcTo(x, y, x + tl, y, tl);
    ctx.closePath();
  }
  function shotFit(ctx, text, maxW) {
    let t = String(text == null ? '' : text);
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function loadShotIcon() {
    return new Promise(resolve => {
      try {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = 'img/app-icon.png';
      } catch (_) { resolve(null); }
    });
  }
  function shotRows(sid) {
    const s = DB.sessionOf(sid);
    if (!s) return null;
    const c = DB.state.classes.find(x => x.id === s.classId) || { id: s.classId, name: '' };
    const stus = sessionStudents(s);
    const rows = stus.map(st => {
      const a = DB.attOf(sid, st.id);
      const p = DB.perfOf(sid, st.id);
      const stt = a && a.status ? a.status : 'unmarked';
      let note = '';
      if (a && a.markType === 'makeup') note = '补签' + (a.lateMinutes ? ` · 迟到 ${a.lateMinutes} 分钟` : '');
      else if (stt === 'leave') note = [a && a.leaveType, a && a.leaveReason].filter(Boolean).join(' · ');
      else if ((stt === 'late' || stt === 'early') && a && a.lateMinutes) note = `迟到 ${a.lateMinutes} 分钟`;
      if (!note && p && p.tags && p.tags.length) note = p.tags.join('、');
      if (!note) note = st.ojAccount ? 'OJ:' + st.ojAccount : (st.guardian || '');
      return { st, name: U.stuName(st), status: stt, note };
    });
    const k = { expected: rows.length, present: 0, leave: 0, absent: 0, unmarked: 0 };
    rows.forEach(r => {
      if (['present', 'late', 'early'].includes(r.status)) k.present++;
      else if (r.status === 'leave') k.leave++;
      else if (r.status === 'absent') k.absent++;
      else k.unmarked++;
    });
    return { s, c, rows, k };
  }
  async function sessionShot(sid) {
    const data = shotRows(sid);
    if (!data) throw new Error('课次不存在');
    const { s, c, rows, k } = data;
    const icon = await loadShotIcon();
    const W = 750, PAD = 24, CARD_X = PAD, CARD_W = W - PAD * 2, HEAD_H = 196;
    const STAT_H = 104, ROW_H = 78, COL_GAP = 12, ROW_GAP = 12, CARD_PAD = 16;
    const cols = 2, lineCount = Math.max(1, Math.ceil(rows.length / cols));
    const headerBottom = PAD + HEAD_H;
    const statsTop = headerBottom + 24;
    const statsBottom = statsTop + STAT_H;
    const secTop = statsBottom + 28;
    const gridTop = secTop + 34 + 14;
    const gridH = rows.length ? lineCount * ROW_H + (lineCount - 1) * ROW_GAP : 104;
    const footTop = gridTop + gridH + 24;
    const H = footTop + 98 + PAD;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');

    // 外底色 + 白卡片
    ctx.fillStyle = '#EEF3FB';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF';
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28);
    ctx.fill(); ctx.restore();

    // 顶部蓝色渐变头
    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]);
    ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg;
    ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 70, PAD + 4, 130, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(CARD_X + 90, PAD + HEAD_H + 30, 90, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 64, PAD + 24, 64, 64);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)';
    ctx.font = SHOT_FONT(600, 20);
    ctx.fillText('云屿签到 · 签到情况', CARD_X + 28, PAD + 34);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = SHOT_FONT(700, 38);
    ctx.fillText(shotFit(ctx, s.course || c.name + '课堂', CARD_W - 56 - 76), CARD_X + 28, PAD + 88);
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.font = SHOT_FONT(500, 23);
    const when = `${s.date || ''} ${s.startTime || ''}${s.endTime ? '–' + s.endTime : ''}`.trim();
    ctx.fillText(shotFit(ctx, [c.name, when].filter(Boolean).join(' · '), CARD_W - 56), CARD_X + 28, PAD + 132);
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.font = SHOT_FONT(400, 20);
    ctx.fillText(shotFit(ctx, `授课教师：${s.teacherName || teacher()}`, CARD_W - 56), CARD_X + 28, PAD + 164);

    // 统计条：应到 / 已到 / 请假 / 旷课 / 未标记
    const tiles = [
      ['应到', k.expected, '#1D4ED8', '#EEF4FF'],
      ['已到', k.present, '#15803D', '#E8F8EE'],
      ['请假', k.leave, '#B45309', '#FFF4E4'],
      ['旷课', k.absent, '#DC2626', '#FEEEEE'],
      ['未标记', k.unmarked, '#64748B', '#F1F5F9']
    ];
    const sGap = 10, sInner = CARD_PAD * 2;
    const tileW = (CARD_W - sInner - sGap * (tiles.length - 1)) / tiles.length;
    tiles.forEach(([label, val, fg, bg], i) => {
      const tx = CARD_X + CARD_PAD + i * (tileW + sGap);
      ctx.fillStyle = bg;
      shotRoundRect(ctx, tx, statsTop, tileW, STAT_H, 18); ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = fg;
      ctx.font = SHOT_FONT(700, 36);
      ctx.fillText(String(val), tx + tileW / 2, statsTop + 42);
      ctx.fillStyle = '#64748B';
      ctx.font = SHOT_FONT(500, 19);
      ctx.fillText(label, tx + tileW / 2, statsTop + 77);
    });

    // 明细标题
    const rate = k.expected ? Math.round(k.present / k.expected * 100) : 0;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#172033';
    ctx.font = SHOT_FONT(700, 27);
    ctx.fillText('点名明细', CARD_X + 22, secTop + 17);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7B879B';
    ctx.font = SHOT_FONT(400, 20);
    ctx.fillText(`${k.expected} 人 · 已到率 ${rate}%`, CARD_X + CARD_W - 22, secTop + 18);

    // 学生卡片（两列）
    if (!rows.length) {
      ctx.fillStyle = '#F8FAFD';
      shotRoundRect(ctx, CARD_X + CARD_PAD, gridTop, CARD_W - CARD_PAD * 2, gridH, 18); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 24);
      ctx.fillText('暂无学生名单', CARD_X + CARD_W / 2, gridTop + gridH / 2);
    } else {
      const stuW = (CARD_W - CARD_PAD * 2 - COL_GAP) / cols;
      rows.forEach((r, i) => {
        const col = i % cols, line = Math.floor(i / cols);
        const x = CARD_X + CARD_PAD + col * (stuW + COL_GAP);
        const y = gridTop + line * (ROW_H + ROW_GAP);
        ctx.fillStyle = '#F8FAFD';
        shotRoundRect(ctx, x, y, stuW, ROW_H, 16); ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#E3EAF5';
        shotRoundRect(ctx, x + 0.75, y + 0.75, stuW - 1.5, ROW_H - 1.5, 16); ctx.stroke();

        const stl = SHOT_STATUS[r.status] || SHOT_STATUS.unmarked;
        ctx.font = SHOT_FONT(600, 20);
        const pillW = Math.max(64, ctx.measureText(stl.label).width + 28);
        const pillH = 36, pillX = x + stuW - 14 - pillW, pillY = y + (ROW_H - pillH) / 2;
        ctx.fillStyle = stl.bg;
        shotRoundRect(ctx, pillX, pillY, pillW, pillH, 18); ctx.fill();
        ctx.fillStyle = stl.fg;
        ctx.textAlign = 'center';
        ctx.fillText(stl.label, pillX + pillW / 2, pillY + pillH / 2 + 1);

        ctx.textAlign = 'left';
        const maxNameW = stuW - 16 - 14 - pillW - 12;
        ctx.fillStyle = '#172033';
        ctx.font = SHOT_FONT(600, 25);
        ctx.fillText(shotFit(ctx, r.name, maxNameW), x + 16, y + 28);
        ctx.fillStyle = '#7B879B';
        ctx.font = SHOT_FONT(400, 19);
        if (r.note) ctx.fillText(shotFit(ctx, r.note, maxNameW + 12), x + 16, y + 56);
      });
    }

    // 页脚
    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, `授课教师：${s.teacherName || teacher()}`, 300), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText('云屿签到 · 本图由应用本地生成，数据仅保存在本机', CARD_X + CARD_W / 2, footTop + 62);

    return {
      dataUrl: cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(s.course || '课堂')}_签到情况.png`,
      width: W, height: H, stats: k
    };
  }

  /* ---------- 横屏截图通用底板：固定横版比例（宽 > 高），对应横屏全屏表格状态 ---------- */
  function wideShotBase({ title, brand, subtitle, meta, info, colCount, rowCount, nameW, minColW, headRowH, rowH, icon }) {
    const PAD = 24, HEAD_H = 152, FOOT_H = 92;
    const infoGap = 22, infoH = 34, legendGap = 16, legendH = 30, footGap = 20;
    const tableH = headRowH + Math.max(1, rowCount) * rowH;
    const H = PAD + HEAD_H + infoGap + infoH + tableH + legendGap + legendH + footGap + FOOT_H + PAD;
    const W = Math.max(1280, Math.ceil(H * 1.85), PAD * 2 + 32 + 18 + nameW + colCount * Math.min(minColW, 320));
    const CARD_X = PAD, CARD_W = W - PAD * 2, TBL_X = CARD_X + 16, TBL_W = CARD_W - 32;
    const infoY = PAD + HEAD_H + infoGap, tableTop = infoY + infoH;
    const legendTop = tableTop + tableH + legendGap, footTop = legendTop + legendH + footGap;
    const colW = Math.min((TBL_W - nameW) / Math.max(1, colCount), 320);
    const nameX = TBL_X + Math.max(0, Math.floor((TBL_W - nameW - colW * colCount) / 2));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');
    ctx.fillStyle = '#EEF3FB'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF'; shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28); ctx.fill(); ctx.restore();
    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]); ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg; ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 70, PAD + 4, 130, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(CARD_X + 90, PAD + HEAD_H + 30, 90, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 64, PAD + 20, 64, 64);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.font = SHOT_FONT(600, 20);
    ctx.fillText(brand, CARD_X + 28, PAD + 26);
    ctx.fillStyle = '#FFFFFF'; ctx.font = SHOT_FONT(700, 38);
    ctx.fillText(shotFit(ctx, title, CARD_W - 56 - 76), CARD_X + 28, PAD + 70);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = SHOT_FONT(500, 23);
    ctx.fillText(shotFit(ctx, subtitle, CARD_W - 56), CARD_X + 28, PAD + 110);
    ctx.fillStyle = 'rgba(255,255,255,.78)'; ctx.font = SHOT_FONT(400, 19);
    ctx.fillText(shotFit(ctx, meta, CARD_W - 56), CARD_X + 28, PAD + 136);
    ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 19); ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, info, CARD_W - 40), TBL_X, infoY + 10);
    return { cv, ctx, W, H, CARD_X, CARD_W, TBL_X, TBL_W, nameW, nameX, colW, tableTop, headRowH, rowH, tableH, legendTop, footTop };
  }
  function wideShotFinish(m, legend) {
    const { ctx, CARD_X, CARD_W, TBL_X, legendTop, footTop } = m;
    let lx = TBL_X, ly = legendTop + 12;
    ctx.font = SHOT_FONT(400, 18); ctx.textAlign = 'left';
    legend.forEach(([lab, color]) => {
      const w = 21 + ctx.measureText(lab).width + 24;
      if (lx + w > CARD_X + CARD_W - 20) { lx = TBL_X; ly += 24; }
      ctx.fillStyle = color; shotRoundRect(ctx, lx, ly - 8, 15, 15, 4); ctx.fill();
      ctx.fillStyle = '#7B879B'; ctx.fillText(lab, lx + 21, ly);
      lx += w;
    });
    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, `授课教师：${teacher()}`, 360), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText('云屿签到 · 横屏视图截图 · 本图由应用本地生成，数据仅保存在本机', CARD_X + CARD_W / 2, footTop + 62);
  }

  /* 横屏状态：做题详情截图 */
  async function matrixShotWide(classId) {
    const c = DB.state.classes.find(x => x.id === classId) || (DB.activeClass && DB.activeClass());
    const classNo = c ? String(c.ojClassNo || '') : '';
    if (!classNo) throw new Error('请先关联班号');
    if (!window.OJ || typeof window.OJ.homeworkReport !== 'function') throw new Error('统计模块未就绪');
    const report = window.OJ.homeworkReport(classNo, c.id, '');
    const hws = report.homeworks.filter(h => h.hasSnapshot);
    if (!hws.length) throw new Error('还没有已缓存的作业完成情况');
    const rows = report.overall, n = hws.length;
    const icon = await loadShotIcon();
    const m = wideShotBase({
      title: '做题详情（横屏）', brand: '云屿签到 · 学情统计',
      subtitle: `${c.name || '班级'} · OJ 班 ${classNo}`,
      meta: `已缓存 ${report.snapCount}/${report.totalHw} 项 · 共 ${report.totals.problems} 题 · 平均完成率 ${report.totals.avgRate == null ? '—' : report.totals.avgRate + '%'}`,
      info: '格内为完成题数/总题数 · 姓名下为作业/题数 · 绿=全部，黄=部分，红=未完成',
      colCount: n, rowCount: rows.length, nameW: 220, minColW: 150, headRowH: 56, rowH: 54, icon
    });
    const { ctx, W, H, TBL_X, TBL_W, nameW, nameX, colW, tableTop, headRowH, rowH } = m;
    ctx.fillStyle = '#EEF4FF'; shotRoundRect(ctx, TBL_X, tableTop, TBL_W, headRowH, 14); ctx.fill();
    ctx.fillStyle = '#4B5B76'; ctx.font = SHOT_FONT(600, 21); ctx.textAlign = 'left';
    ctx.fillText('学生', nameX + 14, tableTop + headRowH / 2 + 1);
    ctx.textAlign = 'center'; ctx.fillStyle = '#1D4ED8'; ctx.font = SHOT_FONT(600, 20);
    hws.forEach((h, i) => ctx.fillText(shotFit(ctx, h.name || '作业', colW - 20), nameX + nameW + i * colW + colW / 2, tableTop + headRowH / 2 + 1));
    const MX = { done: { bg: '#E8F8EE', fg: '#15803D' }, partial: { bg: '#FFF4E4', fg: '#B45309' }, none: { bg: '#FEEEEE', fg: '#DC2626' }, empty: { bg: '#F1F5F9', fg: '#8290A5' } };
    rows.forEach((x, r) => {
      const ry = tableTop + headRowH + r * rowH;
      if (r % 2 === 1) { ctx.fillStyle = '#FAFBFE'; ctx.fillRect(TBL_X, ry, TBL_W, rowH); }
      if (r > 0) { ctx.strokeStyle = '#EEF2F8'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(TBL_X, ry); ctx.lineTo(TBL_X + TBL_W, ry); ctx.stroke(); }
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 21);
      ctx.fillText(shotFit(ctx, U.stuName(x.student), nameW - 18), nameX + 14, ry + 19);
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 17);
      ctx.fillText(shotFit(ctx, x.bound ? `作业 ${x.doneHw}/${x.totalHw} · 题 ${x.solved}/${x.totalProblems}` : '未关联 OJ', nameW - 18), nameX + 14, ry + 41);
      hws.forEach((h, i) => {
        const y = x.byHw.find(b => b.hwId === h.hwId);
        const col = (x.bound && y && MX[y.status]) ? MX[y.status] : MX.empty;
        const label = (!x.bound || !y) ? '—' : `${y.solved}/${y.total}`;
        const pw = Math.min(colW - 24, 140), ph = 38;
        const px = nameX + nameW + i * colW + (colW - pw) / 2, py = ry + (rowH - ph) / 2;
        ctx.fillStyle = col.bg; shotRoundRect(ctx, px, py, pw, ph, 10); ctx.fill();
        ctx.fillStyle = col.fg; ctx.font = SHOT_FONT(600, 20); ctx.textAlign = 'center';
        ctx.fillText(label, px + pw / 2, py + ph / 2 + 1);
      });
    });
    wideShotFinish(m, [['全部完成', '#B7E4C8'], ['部分完成', '#F7DFAE'], ['未完成', '#F6CACA'], ['未关联 / 无记录', '#E2E8F0']]);
    return {
      dataUrl: m.cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(c.name || '班级')}_做题详情_横屏.png`,
      width: W, height: H, hwCount: n, studentCount: rows.length, landscape: true
    };
  }

  /* 横屏状态：出勤统计截图 */
  async function attendanceShotWide(classId) {
    const c = DB.state.classes.find(x => x.id === classId) || (DB.activeClass && DB.activeClass());
    if (!c) throw new Error('请先选择班级');
    const stus = DB.classStudents(c.id);
    const sessions = DB.state.sessions.filter(s => s.classId === c.id && s.status === 'finished')
      .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    if (!sessions.length) throw new Error('还没有已完成的课次');
    const rows = stus.map(st => {
      let att = 0;
      const cells = sessions.map(s => {
        const inRoster = s.rosterSnapshot.includes(st.id);
        const a = DB.attOf(s.id, st.id);
        const k = inRoster ? (a && a.status ? a.status : 'unmarked') : 'nodata';
        if (k === 'present' || k === 'late' || k === 'early') att++;
        return k;
      });
      return { name: U.stuName(st), att, total: sessions.length, cells };
    });
    const n = sessions.length, icon = await loadShotIcon();
    const totalAtt = rows.reduce((s2, x) => s2 + x.att, 0);
    const avgAtt = rows.length ? Math.round(totalAtt / (n * rows.length) * 100) : 0;
    const m = wideShotBase({
      title: '出勤统计（横屏）', brand: '云屿签到 · 学情统计',
      subtitle: `${c.name || '班级'} · ${n} 次课 · ${stus.length} 人`,
      meta: `已完成 ${n} 次课 · 到课率 ${avgAtt}% · 授课教师：${teacher()}`,
      info: '格内为当次签到情况 · 姓名后为 到课/总课次（到课含迟到、早退）',
      colCount: n, rowCount: rows.length, nameW: 260, minColW: 130, headRowH: 50, rowH: 46, icon
    });
    const { ctx, W, H, TBL_X, TBL_W, nameW, nameX, colW, tableTop, headRowH, rowH } = m;
    ctx.save(); shotRoundRect(ctx, TBL_X, tableTop, TBL_W, m.tableH, 14); ctx.clip();
    const bg = ctx.createLinearGradient(TBL_X, tableTop, TBL_X, tableTop + headRowH);
    bg.addColorStop(0, '#EEF5FF'); bg.addColorStop(1, '#E3EEFF');
    ctx.fillStyle = bg; ctx.fillRect(TBL_X, tableTop, TBL_W, headRowH);
    ctx.strokeStyle = '#D7E4FA'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(TBL_X, tableTop + headRowH); ctx.lineTo(TBL_X + TBL_W, tableTop + headRowH); ctx.stroke();
    ctx.fillStyle = '#54647C'; ctx.font = SHOT_FONT(700, 20); ctx.textAlign = 'left';
    ctx.fillText('姓名', nameX + 14, tableTop + headRowH / 2 + 1);
    ctx.textAlign = 'center'; ctx.fillStyle = '#2459DB'; ctx.font = SHOT_FONT(700, 19);
    sessions.forEach((s, i) => ctx.fillText(shotFit(ctx, s.date.slice(5), colW - 14), nameX + nameW + i * colW + colW / 2, tableTop + headRowH / 2 + 1));
    if (!rows.length) {
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 22); ctx.textAlign = 'center';
      ctx.fillText('暂无学生', TBL_X + TBL_W / 2, tableTop + headRowH + rowH / 2);
    } else rows.forEach((x, r) => {
      const ry = tableTop + headRowH + r * rowH;
      if (r % 2 === 1) { ctx.fillStyle = '#F8FAFE'; ctx.fillRect(TBL_X, ry, TBL_W, rowH); }
      if (r > 0) { ctx.strokeStyle = '#EEF2F8'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(TBL_X, ry); ctx.lineTo(TBL_X + TBL_W, ry); ctx.stroke(); }
      const attTxt = `${x.att}/${x.total}`, low = x.total && x.att / x.total < 0.8;
      ctx.font = SHOT_FONT(700, 16);
      const bw = Math.max(42, ctx.measureText(attTxt).width + 16), bh = 26;
      const bx = nameX + nameW - 14 - bw, by = ry + (rowH - bh) / 2;
      ctx.fillStyle = low ? '#FDE8E8' : '#E9F1FF'; shotRoundRect(ctx, bx, by, bw, bh, 8); ctx.fill();
      ctx.fillStyle = low ? '#DC2626' : '#2459DB'; ctx.textAlign = 'center';
      ctx.fillText(attTxt, bx + bw / 2, by + bh / 2 + 1);
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 21);
      ctx.fillText(shotFit(ctx, x.name, bx - (nameX + 14) - 10), nameX + 14, ry + rowH / 2 + 1);
      x.cells.forEach((k, i) => {
        const col = k === 'nodata' ? { label: '—', bg: '#F1F5F9', fg: '#8290A5' } : (SHOT_STATUS[k] || SHOT_STATUS.unmarked);
        const pw = Math.min(colW - 16, 100), ph = 30;
        const px = nameX + nameW + i * colW + (colW - pw) / 2, py = ry + (rowH - ph) / 2;
        ctx.fillStyle = col.bg; shotRoundRect(ctx, px, py, pw, ph, 9); ctx.fill();
        ctx.fillStyle = col.fg; ctx.font = SHOT_FONT(600, 17); ctx.textAlign = 'center';
        ctx.fillText(col.label, px + pw / 2, py + ph / 2 + 1);
      });
    });
    ctx.restore();
    ctx.strokeStyle = '#E3ECFB'; ctx.lineWidth = 1.5; shotRoundRect(ctx, TBL_X, tableTop, TBL_W, m.tableH, 14); ctx.stroke();
    wideShotFinish(m, [['到课', '#B7E4C8'], ['迟到/早退', '#F7DFAE'], ['请假', '#BBD2F7'], ['旷课', '#F6CACA'], ['未标记', '#E2E8F0']]);
    return {
      dataUrl: m.cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(c.name || '班级')}_出勤统计_横屏.png`,
      width: W, height: H, sessionCount: n, studentCount: rows.length, landscape: true
    };
  }

  /* ---------- 做题详情截图（学生作业汇总 × 学生完成矩阵，保存并唤起微信发送） ---------- */
  async function matrixShot(classId, opts) {
    if (opts && opts.landscape) return matrixShotWide(classId);
    const c = DB.state.classes.find(x => x.id === classId) || (DB.activeClass && DB.activeClass());
    const classNo = c ? String(c.ojClassNo || '') : '';
    if (!classNo) throw new Error('请先关联班号');
    if (!window.OJ || typeof window.OJ.homeworkReport !== 'function') throw new Error('统计模块未就绪');
    const report = window.OJ.homeworkReport(classNo, c.id, '');
    const hws = report.homeworks.filter(h => h.hasSnapshot);
    if (!hws.length) throw new Error('还没有已缓存的作业完成情况');
    const rows = report.overall;
    const icon = await loadShotIcon();
    const PAD = 24, HEAD_H = 196, HEAD_ROW_H = 64, ROW_H = 64, FOOT_H = 98;
    const n = hws.length, minHwW = 116;
    let W, nameW = 148, hwW;
    if (n <= 4) { W = 750; hwW = ((W - PAD * 2) - 32 - 18 - nameW) / n; }
    else { hwW = minHwW; W = PAD * 2 + 32 + 18 + nameW + n * hwW; }
    if (n === 1) nameW = 140;
    const CARD_X = PAD, CARD_W = W - PAD * 2, TBL_X = CARD_X + 16;
    const headerBottom = PAD + HEAD_H;
    const infoTop = headerBottom + 20;
    const tableTop = infoTop + 34;
    const tableH = HEAD_ROW_H + rows.length * ROW_H;
    const legendTop = tableTop + tableH + 20;
    const footTop = legendTop + 34 + 22;
    const H = footTop + FOOT_H + PAD;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');

    ctx.fillStyle = '#EEF3FB';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF';
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28);
    ctx.fill(); ctx.restore();

    // 顶部蓝色渐变头
    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]);
    ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg;
    ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 70, PAD + 4, 130, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(CARD_X + 90, PAD + HEAD_H + 30, 90, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 64, PAD + 24, 64, 64);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)';
    ctx.font = SHOT_FONT(600, 20);
    ctx.fillText('云屿签到 · 学情统计', CARD_X + 28, PAD + 34);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = SHOT_FONT(700, 38);
    ctx.fillText(shotFit(ctx, '做题详情', CARD_W - 56 - 76), CARD_X + 28, PAD + 88);
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.font = SHOT_FONT(500, 23);
    ctx.fillText(shotFit(ctx, `${c.name || '班级'} · OJ 班 ${classNo}`, CARD_W - 56), CARD_X + 28, PAD + 132);
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.font = SHOT_FONT(400, 20);
    ctx.fillText(shotFit(ctx, `已缓存 ${report.snapCount}/${report.totalHw} 项 · 共 ${report.totals.problems} 题 · 平均完成率 ${report.totals.avgRate == null ? '—' : report.totals.avgRate + '%'}`, CARD_W - 56), CARD_X + 28, PAD + 164);

    // 说明行
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7B879B';
    ctx.font = SHOT_FONT(400, 19);
    ctx.fillText(shotFit(ctx, '格内为完成题数/总题数 · 姓名下为作业/题数 · 绿=全部，黄=部分，红=未完成', CARD_W - 40), CARD_X + 20, infoTop + 10);

    // 表头
    ctx.fillStyle = '#EEF4FF';
    shotRoundRect(ctx, TBL_X, tableTop, CARD_W - 32, HEAD_ROW_H, 14); ctx.fill();
    ctx.fillStyle = '#4B5B76'; ctx.font = SHOT_FONT(600, 20); ctx.textAlign = 'left';
    ctx.fillText('学生', TBL_X + 12, tableTop + HEAD_ROW_H / 2 + 1);
    ctx.textAlign = 'center'; ctx.fillStyle = '#1D4ED8'; ctx.font = SHOT_FONT(600, 19);
    hws.forEach((h, i) => {
      const cx = TBL_X + nameW + i * hwW + hwW / 2;
      ctx.fillText(shotFit(ctx, h.name || '作业', hwW - 16), cx, tableTop + HEAD_ROW_H / 2 + 1);
    });

    // 学生行
    rows.forEach((x, r) => {
      const ry = tableTop + HEAD_ROW_H + r * ROW_H;
      if (r % 2 === 1) { ctx.fillStyle = '#FAFBFE'; ctx.fillRect(TBL_X, ry, CARD_W - 32, ROW_H); }
      if (r > 0) {
        ctx.strokeStyle = '#EEF2F8'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(TBL_X, ry); ctx.lineTo(TBL_X + CARD_W - 32, ry); ctx.stroke();
      }
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 20);
      ctx.fillText(shotFit(ctx, U.stuName(x.student), nameW - 14), TBL_X + 12, ry + 22);
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 16);
      const smeta = x.bound ? `作业 ${x.doneHw}/${x.totalHw} · 题 ${x.solved}/${x.totalProblems}` : '未关联 OJ';
      ctx.fillText(shotFit(ctx, smeta, nameW - 14), TBL_X + 12, ry + 47);
      hws.forEach((h, i) => {
        const y = x.byHw.find(b => b.hwId === h.hwId);
        const MX = { done: { bg: '#E8F8EE', fg: '#15803D' }, partial: { bg: '#FFF4E4', fg: '#B45309' }, none: { bg: '#FEEEEE', fg: '#DC2626' }, empty: { bg: '#F1F5F9', fg: '#8290A5' } };
        const col = (x.bound && y && MX[y.status]) ? MX[y.status] : MX.empty;
        const label = (!x.bound || !y) ? '—' : `${y.solved}/${y.total}`;
        const pw = Math.min(hwW - 22, 86), ph = 36;
        const px = TBL_X + nameW + i * hwW + (hwW - pw) / 2, py = ry + (ROW_H - ph) / 2;
        ctx.fillStyle = col.bg;
        shotRoundRect(ctx, px, py, pw, ph, 10); ctx.fill();
        ctx.fillStyle = col.fg; ctx.font = SHOT_FONT(600, 19); ctx.textAlign = 'center';
        ctx.fillText(label, px + pw / 2, py + ph / 2 + 1);
      });
    });

    // 图例
    const legend = [['全部完成', '#B7E4C8'], ['部分完成', '#F7DFAE'], ['未完成', '#F6CACA'], ['未关联 / 无记录', '#E2E8F0']];
    let lx = TBL_X;
    ctx.font = SHOT_FONT(400, 18);
    legend.forEach(([lab, color]) => {
      ctx.fillStyle = color;
      shotRoundRect(ctx, lx, legendTop + 4, 15, 15, 4); ctx.fill();
      ctx.fillStyle = '#7B879B'; ctx.textAlign = 'left';
      ctx.fillText(lab, lx + 21, legendTop + 13);
      lx += 21 + ctx.measureText(lab).width + 24;
    });

    // 页脚
    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, `授课教师：${teacher()}`, 300), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText('云屿签到 · 本图由应用本地生成，数据仅保存在本机', CARD_X + CARD_W / 2, footTop + 62);

    return {
      dataUrl: cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(c.name || '班级')}_做题详情.png`,
      width: W, height: H, hwCount: n, studentCount: rows.length
    };
  }

  /* ---------- 出勤统计截图（学生 × 签到日期，保存并唤起微信发送） ---------- */
  async function attendanceShot(classId, opts) {
    if (opts && opts.landscape) return attendanceShotWide(classId);
    /* opts.snap：共享盘的班级快照（只读出勤统计）也能按同一版式生成截图 */
    const snap = opts && opts.snap;
    const c = snap ? { id: 'shared', name: snap.className || '班级' } : (DB.state.classes.find(x => x.id === classId) || (DB.activeClass && DB.activeClass()));
    if (!c) throw new Error('请先选择班级');
    const shotTeacher = snap ? (snap.teacherName || '') : teacher();
    const stus = snap ? (snap.students || []) : DB.classStudents(c.id);
    const sessions = snap
      ? (snap.sessions || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
      : DB.state.sessions.filter(s => s.classId === c.id && s.status === 'finished')
        .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    if (!sessions.length) throw new Error('还没有已完成的课次');
    const attOf = snap
      ? (sid, stuid) => (snap.attendance || []).find(a => a.sessionId === sid && a.studentId === stuid) || null
      : (sid, stuid) => DB.attOf(sid, stuid);
    const rows = stus.map(st => {
      let att = 0;
      const cells = sessions.map(s => {
        const inRoster = (s.rosterSnapshot || []).includes(st.id);
        const a = attOf(s.id, st.id);
        const k = inRoster ? (a && a.status ? a.status : 'unmarked') : 'nodata';
        if (k === 'present' || k === 'late' || k === 'early') att++;
        return k;
      });
      return { st, name: U.stuName(st), att, total: sessions.length, cells };
    });
    const icon = await loadShotIcon();
    const n = sessions.length;
    const PAD = 24, HEAD_H = 178, HEAD_ROW_H = 52, ROW_H = 46, FOOT_H = 92;
    let W, nameW = 212, colW;
    if (n <= 4) { W = 750; colW = ((W - PAD * 2) - 32 - nameW) / n; }
    else { colW = 104; W = PAD * 2 + 32 + nameW + n * colW; }
    const CARD_X = PAD, CARD_W = W - PAD * 2, TBL_X = CARD_X + 16, TBL_W = CARD_W - 32;
    const headerBottom = PAD + HEAD_H;
    const infoTop = headerBottom + 16;
    const tableTop = infoTop + 30;
    const bodyRows = Math.max(1, rows.length);
    const tableH = HEAD_ROW_H + bodyRows * ROW_H;
    const legendTop = tableTop + tableH + 16;
    const footTop = legendTop + 28 + 22;
    const H = footTop + FOOT_H + PAD;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');

    ctx.fillStyle = '#EEF3FB';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF';
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28);
    ctx.fill(); ctx.restore();

    // 顶部蓝色渐变头
    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]);
    ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg;
    ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 70, PAD + 4, 130, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(CARD_X + 90, PAD + HEAD_H + 30, 90, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 64, PAD + 20, 64, 64);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)';
    ctx.font = SHOT_FONT(600, 20);
    ctx.fillText('云屿签到 · 学情统计', CARD_X + 28, PAD + 28);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = SHOT_FONT(700, 38);
    ctx.fillText(shotFit(ctx, '出勤统计', CARD_W - 56 - 76), CARD_X + 28, PAD + 78);
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.font = SHOT_FONT(500, 23);
    ctx.fillText(shotFit(ctx, `${c.name || '班级'} · ${n} 次课 · ${stus.length} 人`, CARD_W - 56), CARD_X + 28, PAD + 118);
    const totalAtt = rows.reduce((s2, x) => s2 + x.att, 0);
    const avgAtt = rows.length ? Math.round(totalAtt / (n * rows.length) * 100) : 0;
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.font = SHOT_FONT(400, 20);
    ctx.fillText(shotFit(ctx, `已完成 ${n} 次课 · 到课率 ${avgAtt}% · 授课教师：${shotTeacher}`, CARD_W - 56), CARD_X + 28, PAD + 150);

    // 说明行
    ctx.textAlign = 'left';
    ctx.fillStyle = '#7B879B';
    ctx.font = SHOT_FONT(400, 18);
    ctx.fillText(shotFit(ctx, '格内为当次签到情况 · 姓名后为 到课/总课次（到课含迟到、早退）', TBL_W), TBL_X, infoTop + 9);

    // 表格底：圆角裁剪，表头浅蓝渐变，行间细线 + 斑马纹
    ctx.save();
    shotRoundRect(ctx, TBL_X, tableTop, TBL_W, tableH, 14);
    ctx.clip();
    const bg2 = ctx.createLinearGradient(TBL_X, tableTop, TBL_X, tableTop + HEAD_ROW_H);
    bg2.addColorStop(0, '#EEF5FF'); bg2.addColorStop(1, '#E3EEFF');
    ctx.fillStyle = bg2;
    ctx.fillRect(TBL_X, tableTop, TBL_W, HEAD_ROW_H);
    ctx.strokeStyle = '#D7E4FA'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(TBL_X, tableTop + HEAD_ROW_H); ctx.lineTo(TBL_X + TBL_W, tableTop + HEAD_ROW_H); ctx.stroke();
    ctx.fillStyle = '#54647C'; ctx.font = SHOT_FONT(700, 18); ctx.textAlign = 'left';
    ctx.fillText('姓名', TBL_X + 12, tableTop + HEAD_ROW_H / 2 + 1);
    ctx.textAlign = 'center'; ctx.fillStyle = '#2459DB'; ctx.font = SHOT_FONT(700, 18);
    sessions.forEach((s, i) => {
      const cx = TBL_X + nameW + i * colW + colW / 2;
      ctx.fillText(shotFit(ctx, s.date.slice(5), colW - 12), cx, tableTop + HEAD_ROW_H / 2 + 1);
    });

    // 学生行
    if (!rows.length) {
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 22); ctx.textAlign = 'center';
      ctx.fillText('暂无学生', TBL_X + TBL_W / 2, tableTop + HEAD_ROW_H + ROW_H / 2);
    } else {
      rows.forEach((x, r) => {
        const ry = tableTop + HEAD_ROW_H + r * ROW_H;
        if (r % 2 === 1) { ctx.fillStyle = '#F8FAFE'; ctx.fillRect(TBL_X, ry, TBL_W, ROW_H); }
        if (r > 0) {
          ctx.strokeStyle = '#EEF2F8'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(TBL_X, ry); ctx.lineTo(TBL_X + TBL_W, ry); ctx.stroke();
        }
        // 次数统计：放在姓名后面，做成小徽标
        const attTxt = `${x.att}/${x.total}`;
        const low = x.total && x.att / x.total < 0.8;
        ctx.font = SHOT_FONT(700, 15);
        const bw = Math.max(34, ctx.measureText(attTxt).width + 14), bh = 24;
        const bx = TBL_X + nameW - 12 - bw, by = ry + (ROW_H - bh) / 2;
        ctx.fillStyle = low ? '#FDE8E8' : '#E9F1FF';
        shotRoundRect(ctx, bx, by, bw, bh, 7); ctx.fill();
        ctx.fillStyle = low ? '#DC2626' : '#2459DB'; ctx.textAlign = 'center';
        ctx.fillText(attTxt, bx + bw / 2, by + bh / 2 + 1);
        ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 19);
        ctx.fillText(shotFit(ctx, x.name, bx - (TBL_X + 12) - 8), TBL_X + 12, ry + ROW_H / 2 + 1);
        x.cells.forEach((k, i) => {
          const col = k === 'nodata' ? { label: '—', bg: '#F1F5F9', fg: '#8290A5' } : (SHOT_STATUS[k] || SHOT_STATUS.unmarked);
          const pw = Math.min(colW - 14, 74), ph = 28;
          const px = TBL_X + nameW + i * colW + (colW - pw) / 2, py = ry + (ROW_H - ph) / 2;
          ctx.fillStyle = col.bg;
          shotRoundRect(ctx, px, py, pw, ph, 9); ctx.fill();
          ctx.fillStyle = col.fg; ctx.font = SHOT_FONT(600, 16); ctx.textAlign = 'center';
          ctx.fillText(col.label, px + pw / 2, py + ph / 2 + 1);
        });
      });
    }
    ctx.restore();
    ctx.strokeStyle = '#E3ECFB'; ctx.lineWidth = 1.5;
    shotRoundRect(ctx, TBL_X, tableTop, TBL_W, tableH, 14); ctx.stroke();

    // 图例
    const legend = [['到课', '#B7E4C8'], ['迟到/早退', '#F7DFAE'], ['请假', '#BBD2F7'], ['旷课', '#F6CACA'], ['未标记', '#E2E8F0']];
    let lx = TBL_X;
    ctx.font = SHOT_FONT(400, 18);
    legend.forEach(([lab, color]) => {
      ctx.fillStyle = color;
      shotRoundRect(ctx, lx, legendTop + 4, 15, 15, 4); ctx.fill();
      ctx.fillStyle = '#7B879B'; ctx.textAlign = 'left';
      ctx.fillText(lab, lx + 21, legendTop + 13);
      lx += 21 + ctx.measureText(lab).width + 24;
    });

    // 页脚
    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, `授课教师：${shotTeacher}`, 300), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText(shotFit(ctx, snap ? '云屿签到 · 本图由应用本地生成 · 数据来源：共享盘快照' : '云屿签到 · 本图由应用本地生成，数据仅保存在本机', CARD_W - 48), CARD_X + CARD_W / 2, footTop + 62);

    return {
      dataUrl: cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(shotTeacher)}_${safe(c.name || '班级')}_出勤统计.png`,
      width: W, height: H, sessionCount: n, studentCount: rows.length
    };
  }

  /* ---------- 单次作业截图：题号/标题、各题通过情况、学生三态做题明细（保存相册 + 唤起微信） ---------- */
  async function homeworkShot(classId, hwId) {
    const c = DB.state.classes.find(x => x.id === classId) || DB.activeClass();
    if (!c || !c.ojClassNo) throw new Error('当前班级尚未关联班号');
    const report = OJ.homeworkReport(String(c.ojClassNo), c.id, String(hwId));
    const h = report.homeworks.find(x => x.hwId === String(hwId)) || report.selected;
    if (!h || !h.hasSnapshot) throw new Error('该次作业尚未同步，暂无可截图的数据');
    const icon = await loadShotIcon();
    const W = 750, PAD = 24, CARD_X = PAD, CARD_W = W - PAD * 2, INNER = CARD_X + 16, INNER_W = CARD_W - 32;
    const HEAD_H = 176, TILE_H = 92, SEC_H = 32, PROB_ROW_H = 40, STU_HEAD_H = 34, STU_ROW_H = 44;
    const st = h.stats, probs = h.problems || [], rows = h.rows || [];
    const tilesY = PAD + HEAD_H + 20;
    const probY = tilesY + TILE_H + 24;
    const probListY = probY + SEC_H;
    const probListH = probs.length ? probs.length * PROB_ROW_H : 46;
    const stuY = probListY + probListH + 20;
    const stuHeadY = stuY + SEC_H;
    const stuListY = stuHeadY + STU_HEAD_H;
    const stuListH = rows.length ? rows.length * STU_ROW_H : 56;
    const footTop = stuListY + stuListH + 22;
    const H = footTop + 90 + PAD;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');
    ctx.fillStyle = '#EEF3FB'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF'; shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28); ctx.fill(); ctx.restore();

    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]); ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg; ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 60, PAD + 4, 120, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 56, PAD + 22, 56, 56);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.font = SHOT_FONT(600, 19);
    ctx.fillText('云屿签到 · 单次作业', CARD_X + 26, PAD + 30);
    ctx.fillStyle = '#FFFFFF'; ctx.font = SHOT_FONT(700, 31);
    ctx.fillText(shotFit(ctx, h.name, CARD_W - 52 - 66), CARD_X + 26, PAD + 80);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = SHOT_FONT(500, 21);
    const snapTxt = h.capturedAt ? '快照 ' + new Date(h.capturedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '尚未快照';
    ctx.fillText(shotFit(ctx, [c.name, probs.length + ' 题', snapTxt].filter(Boolean).join(' · '), CARD_W - 52), CARD_X + 26, PAD + 124);
    ctx.fillStyle = 'rgba(255,255,255,.78)'; ctx.font = SHOT_FONT(400, 19);
    ctx.fillText(shotFit(ctx, '授课教师：' + teacher(), CARD_W - 52), CARD_X + 26, PAD + 156);

    const tiles = [
      ['全部完成', st.done, '#15803D', '#E8F8EE'],
      ['部分完成', st.partial, '#B45309', '#FFF4E4'],
      ['未完成', st.none, '#DC2626', '#FEEEEE'],
      ['人均题数', st.avgSolved, '#1D4ED8', '#EEF4FF']
    ];
    const gap = 10, tw = (INNER_W - gap * 3) / 4;
    tiles.forEach(([lab, val, fg, bg], i) => {
      const x = INNER + i * (tw + gap);
      ctx.fillStyle = bg; shotRoundRect(ctx, x, tilesY, tw, TILE_H, 16); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = fg; ctx.font = SHOT_FONT(700, 32);
      ctx.fillText(String(val), x + tw / 2, tilesY + 36);
      ctx.fillStyle = '#64748B'; ctx.font = SHOT_FONT(500, 18);
      ctx.fillText(lab, x + tw / 2, tilesY + 70);
    });

    const secTitle = (y, title, right) => {
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(700, 24);
      ctx.fillText(title, INNER, y + 16);
      if (right) { ctx.textAlign = 'right'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 18); ctx.fillText(shotFit(ctx, right, 380), INNER + INNER_W, y + 16); }
      ctx.textAlign = 'left';
    };
    secTitle(probY, '各题通过情况', probs.length ? probs.length + ' 道题 · 通过人数/通过率' : '');
    if (!probs.length) {
      ctx.fillStyle = '#F8FAFD'; shotRoundRect(ctx, INNER, probListY, INNER_W, probListH, 12); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 20);
      ctx.fillText('暂无题目信息', INNER + INNER_W / 2, probListY + probListH / 2);
    } else st.problemRates.forEach((p, i) => {
      const ry = probListY + i * PROB_ROW_H;
      if (i % 2 === 1) { ctx.fillStyle = '#F8FAFE'; shotRoundRect(ctx, INNER, ry, INNER_W, PROB_ROW_H, 8); ctx.fill(); }
      ctx.fillStyle = '#EEF4FF'; shotRoundRect(ctx, INNER + 4, ry + 7, 30, 26, 7); ctx.fill();
      ctx.fillStyle = '#2459DB'; ctx.font = SHOT_FONT(700, 17); ctx.textAlign = 'center';
      ctx.fillText(shotFit(ctx, p.short, 26), INNER + 19, ry + 20);
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 19);
      const titleMax = INNER_W - 52 - 180;
      ctx.fillText(shotFit(ctx, p.title, titleMax), INNER + 44, ry + 15);
      ctx.fillStyle = '#DCE7F8'; shotRoundRect(ctx, INNER + 44, ry + 28, Math.min(titleMax, 280), 5, 3); ctx.fill();
      ctx.fillStyle = (p.rate != null && p.rate >= 80) ? '#16A34A' : (p.rate != null && p.rate < 50 ? '#DC2626' : '#2459DB');
      shotRoundRect(ctx, INNER + 44, ry + 28, Math.max(2, Math.min(titleMax, 280) * (p.rate || 0) / 100), 5, 3); ctx.fill();
      ctx.textAlign = 'right'; ctx.font = SHOT_FONT(600, 18); ctx.fillStyle = '#4B5B76';
      ctx.fillText(`${p.passed}/${p.total}`, INNER + INNER_W - 16, ry + 14);
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 15);
      ctx.fillText(p.rate == null ? '' : p.rate + '%', INNER + INNER_W - 16, ry + 30);
    });

    secTitle(stuY, '学生完成情况', '绿=通过 · 橙=做过未通过 · 灰=未做过');
    const nameW = 128, numW = 50, scoreW = 54;
    const probAreaW = INNER_W - nameW - numW - scoreW;
    const colW = probs.length ? Math.min(58, Math.floor(probAreaW / probs.length)) : 0;
    ctx.fillStyle = '#EEF4FF'; shotRoundRect(ctx, INNER, stuHeadY, INNER_W, STU_HEAD_H - 4, 9); ctx.fill();
    ctx.font = SHOT_FONT(700, 17); ctx.fillStyle = '#4B5B76';
    ctx.textAlign = 'left'; ctx.fillText('学生', INNER + 10, stuHeadY + 15);
    ctx.textAlign = 'center'; ctx.fillText('题目', INNER + nameW + probAreaW / 2, stuHeadY + 15);
    ctx.fillText('题数', INNER + nameW + probAreaW + numW / 2, stuHeadY + 15);
    ctx.fillText('得分', INNER + nameW + probAreaW + numW + scoreW / 2, stuHeadY + 15);
    if (!rows.length) {
      ctx.fillStyle = '#F8FAFD'; shotRoundRect(ctx, INNER, stuListY, INNER_W, stuListH, 12); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 20);
      ctx.fillText('暂无关联 OJ 账号的学生', INNER + INNER_W / 2, stuListY + stuListH / 2);
    } else rows.forEach((x, r) => {
      const ry = stuListY + r * STU_ROW_H;
      if (r % 2 === 1) { ctx.fillStyle = '#F8FAFE'; ctx.fillRect(INNER, ry, INNER_W, STU_ROW_H); }
      if (r > 0) { ctx.strokeStyle = '#EEF2F8'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(INNER, ry); ctx.lineTo(INNER + INNER_W, ry); ctx.stroke(); }
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 19);
      ctx.fillText(shotFit(ctx, U.stuName(x.student), nameW - 16), INNER + 10, ry + STU_ROW_H / 2);
      probs.forEach((p, i) => {
        const state = x.attempted[i] ? (x.cells[i] ? 'pass' : 'tried') : 'none';
        const col = state === 'pass' ? { bg: '#16A34A', fg: '#FFFFFF' } : state === 'tried' ? { bg: '#F59E0B', fg: '#FFFFFF' } : { bg: '#EEF2F8', fg: '#98A5B8' };
        const bw = Math.max(20, Math.min(colW - 4, 44)), bh = 26;
        const bx = INNER + nameW + i * colW + (colW - bw) / 2, by = ry + (STU_ROW_H - bh) / 2;
        ctx.fillStyle = col.bg; shotRoundRect(ctx, bx, by, bw, bh, 6); ctx.fill();
        ctx.fillStyle = col.fg; ctx.textAlign = 'center'; ctx.font = SHOT_FONT(700, 14);
        ctx.fillText(shotFit(ctx, p.short, bw - 4), bx + bw / 2, by + bh / 2 + 1);
      });
      ctx.textAlign = 'center'; ctx.fillStyle = '#4B5B76'; ctx.font = SHOT_FONT(500, 17);
      ctx.fillText(`${x.solved}/${x.total}`, INNER + nameW + probAreaW + numW / 2, ry + STU_ROW_H / 2);
      ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(700, 18);
      ctx.fillText(x.score === '' ? '—' : shotFit(ctx, String(x.score), scoreW - 8), INNER + nameW + probAreaW + numW + scoreW / 2, ry + STU_ROW_H / 2);
    });

    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, '授课教师：' + teacher(), 300), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText('云屿签到 · 本图由应用本地生成，数据仅保存在本机', CARD_X + CARD_W / 2, footTop + 62);

    return {
      dataUrl: cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(c.name || '班级')}_${safe(h.name)}_作业情况.png`,
      width: W, height: H, hwId: h.hwId, studentCount: rows.length, problemCount: probs.length
    };
  }

  /* ---------- 单个学生各次作业完成情况截图（做题详情点姓名弹窗，保存相册 + 唤起微信） ---------- */
  async function studentHwShot(classId, studentId) {
    const c = DB.state.classes.find(x => x.id === classId) || (DB.activeClass && DB.activeClass());
    if (!c || !c.ojClassNo) throw new Error('当前班级尚未关联班号');
    if (!window.OJ || typeof window.OJ.homeworkReport !== 'function') throw new Error('统计模块未就绪');
    const report = window.OJ.homeworkReport(String(c.ojClassNo), c.id, '');
    const x = report.overall.find(o => o.student.id === studentId);
    if (!x) throw new Error('未找到该学生');
    const icon = await loadShotIcon();
    const W = 750, PAD = 24, CARD_X = PAD, CARD_W = W - PAD * 2, INNER = CARD_X + 16, INNER_W = CARD_W - 32;
    const HEAD_H = 178, TILE_H = 90, SEC_H = 34, ROW_H = 84;
    const tilesY = PAD + HEAD_H + 20;
    const tilesBottom = x.bound ? tilesY + TILE_H : tilesY + 54;
    const secY = tilesBottom + 22;
    const listY = secY + SEC_H;
    const listH = x.byHw.length ? x.byHw.length * ROW_H : 60;
    const footTop = listY + listH + 22;
    const H = footTop + 90 + PAD;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');
    ctx.fillStyle = '#EEF3FB'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF'; shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28); ctx.fill(); ctx.restore();

    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]); ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg; ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 60, PAD + 4, 120, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 56, PAD + 22, 56, 56);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.font = SHOT_FONT(600, 19);
    ctx.fillText('云屿签到 · 做题详情', CARD_X + 26, PAD + 30);
    ctx.fillStyle = '#FFFFFF'; ctx.font = SHOT_FONT(700, 32);
    ctx.fillText(shotFit(ctx, U.stuName(x.student) + ' · 各次作业完成情况', CARD_W - 52 - 66), CARD_X + 26, PAD + 80);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = SHOT_FONT(500, 20);
    ctx.fillText(shotFit(ctx, `${c.name || '班级'} · OJ 账号 ${x.account || '未关联'} · 已缓存作业 ${report.snapCount}/${report.totalHw} 项`, CARD_W - 52), CARD_X + 26, PAD + 124);
    ctx.fillStyle = 'rgba(255,255,255,.78)'; ctx.font = SHOT_FONT(400, 19);
    ctx.fillText(shotFit(ctx, '授课教师：' + teacher(), CARD_W - 52), CARD_X + 26, PAD + 156);

    if (x.bound) {
      const tiles = [
        ['完成作业', `${x.doneHw}/${x.totalHw}`, '#15803D', '#E8F8EE'],
        ['完成题目', `${x.solved}/${x.totalProblems}`, '#1D4ED8', '#EEF4FF'],
        ['完成率', x.rate == null ? '—' : x.rate + '%', '#B45309', '#FFF4E4'],
        ['题目完成率', x.problemRate == null ? '—' : x.problemRate + '%', '#0F766E', '#E6F7F5']
      ];
      const gap = 10, tw = (INNER_W - gap * 3) / 4;
      tiles.forEach(([lab, val, fg, bg], i) => {
        const tx = INNER + i * (tw + gap);
        ctx.fillStyle = bg; shotRoundRect(ctx, tx, tilesY, tw, TILE_H, 16); ctx.fill();
        ctx.textAlign = 'center'; ctx.fillStyle = fg; ctx.font = SHOT_FONT(700, 28);
        ctx.fillText(shotFit(ctx, String(val), tw - 16), tx + tw / 2, tilesY + 34);
        ctx.fillStyle = '#64748B'; ctx.font = SHOT_FONT(500, 17);
        ctx.fillText(lab, tx + tw / 2, tilesY + 68);
      });
    } else {
      ctx.fillStyle = '#F1F5F9'; shotRoundRect(ctx, INNER, tilesY, INNER_W, 54, 14); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 19);
      ctx.fillText('该学生未关联 OJ 账号，无法统计作业完成情况', INNER + INNER_W / 2, tilesY + 27);
    }

    ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(700, 24);
    ctx.fillText('各次作业完成情况', INNER, secY + 16);
    ctx.textAlign = 'right'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 18);
    ctx.fillText(shotFit(ctx, `${x.byHw.length} 项 · 已缓存 ${report.snapCount}/${report.totalHw}`, 300), INNER + INNER_W, secY + 16);
    ctx.textAlign = 'left';

    const SHW_BADGE = {
      done: { label: '全部完成', bg: '#E8F8EE', fg: '#15803D' },
      partial: { label: '部分完成', bg: '#FFF4E4', fg: '#B45309' },
      none: { label: '未完成', bg: '#FEEEEE', fg: '#DC2626' },
      unsynced: { label: '未拉取', bg: '#F1F5F9', fg: '#64748B' }
    };
    if (!x.byHw.length) {
      ctx.fillStyle = '#F8FAFD'; shotRoundRect(ctx, INNER, listY, INNER_W, listH, 12); ctx.fill();
      ctx.textAlign = 'center'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 20);
      ctx.fillText('暂无作业', INNER + INNER_W / 2, listY + listH / 2);
    } else x.byHw.forEach((y, i) => {
      const ry = listY + i * ROW_H;
      if (i % 2 === 1) { ctx.fillStyle = '#F8FAFE'; ctx.fillRect(INNER, ry, INNER_W, ROW_H); }
      if (i > 0) { ctx.strokeStyle = '#EEF2F8'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(INNER, ry); ctx.lineTo(INNER + INNER_W, ry); ctx.stroke(); }
      const st = y.synced ? (SHW_BADGE[y.status] || SHW_BADGE.none) : SHW_BADGE.unsynced;
      ctx.font = SHOT_FONT(600, 17);
      const bw = Math.max(76, ctx.measureText(st.label).width + 26), bh = 30;
      const bx = INNER + INNER_W - 12 - bw, by = ry + (ROW_H - bh) / 2;
      ctx.fillStyle = st.bg; shotRoundRect(ctx, bx, by, bw, bh, 15); ctx.fill();
      ctx.fillStyle = st.fg; ctx.textAlign = 'center';
      ctx.fillText(st.label, bx + bw / 2, by + bh / 2 + 1);
      const textW = bx - (INNER + 12) - 12;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(600, 20);
      ctx.fillText(shotFit(ctx, y.name, textW), INNER + 12, ry + 22);
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 15);
      const meta = y.synced
        ? `${(y.startTime || '').slice(0, 10)} · 完成 ${y.solved}/${y.total} 题${y.score === '' || y.score == null ? '' : ' · 得分 ' + y.score}`
        : `${(y.startTime || '').slice(0, 10)} · 该次作业完成情况尚未拉取`;
      ctx.fillText(shotFit(ctx, meta, textW), INNER + 12, ry + 48);
      if (y.synced) {
        const missed = y.missed.length ? `未通过：${y.missed.map(p => p.short + ' ' + p.title).join('；')}` : (y.total ? '全部题目已通过' : '无题目编号信息');
        ctx.fillStyle = y.missed.length ? '#DC2626' : '#15803D';
        ctx.fillText(shotFit(ctx, missed, textW), INNER + 12, ry + 69);
      }
    });

    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, '授课教师：' + teacher(), 300), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText('云屿签到 · 本图由应用本地生成，数据仅保存在本机', CARD_X + CARD_W / 2, footTop + 62);

    return {
      dataUrl: cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(c.name || '班级')}_${safe(U.stuName(x.student))}_作业完成情况.png`,
      width: W, height: H, studentId, hwCount: x.byHw.length
    };
  }

  /* ---------- 学生档案汇总截图（出勤统计「汇总」弹窗，保存相册 + 唤起微信） ---------- */
  async function profilesShot(classId) {
    const c = DB.state.classes.find(x => x.id === classId) || (DB.activeClass && DB.activeClass());
    if (!c) throw new Error('请先选择班级');
    const stus = DB.classStudents(c.id);
    if (!stus.length) throw new Error('还没有学生');
    let report = null;
    if (c.ojClassNo && window.OJ && typeof window.OJ.homeworkReport === 'function') {
      try { report = window.OJ.homeworkReport(String(c.ojClassNo), c.id, ''); } catch (_) { report = null; }
    }
    const rows = stus.map(st => {
      const o = report ? report.overall.find(x => x.student.id === st.id) : null;
      const bound = !!(o && o.bound);
      const passedRec = (st.ojAccount && window.OJ && typeof window.OJ.userStatsOf === 'function') ? window.OJ.userStatsOf(st.ojAccount) : null;
      return {
        name: U.stuName(st), initial: (String(st.name || '').trim() || '学').slice(0, 1),
        gender: st.gender || '未填', phone: phone(st.phone) || '未填',
        hw: bound ? (o.totalHw ? `${o.doneHw}/${o.totalHw}` : '—') : '—',
        prob: bound ? (o.totalProblems ? `${o.solved}/${o.totalProblems}` : '—') : '—',
        passed: passedRec && passedRec.passed != null ? String(passedRec.passed) : '—'
      };
    });
    const icon = await loadShotIcon();
    const W = 750, PAD = 24, CARD_X = PAD, CARD_W = W - PAD * 2, INNER = CARD_X + 16, INNER_W = CARD_W - 32;
    const HEAD_H = 166, COLS = 2, GAP_X = 12, GAP_Y = 10, CARD_H = 122;
    const infoY = PAD + HEAD_H + 14;
    const gridTop = infoY + 32;
    const lines = Math.max(1, Math.ceil(rows.length / COLS));
    const gridH = lines * CARD_H + (lines - 1) * GAP_Y;
    const footTop = gridTop + gridH + 20;
    const H = footTop + 88 + PAD;

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('当前环境不支持画布');
    ctx.fillStyle = '#EEF3FB'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.shadowColor = 'rgba(23,32,51,.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#FFFFFF'; shotRoundRect(ctx, CARD_X, PAD, CARD_W, H - PAD * 2, 28); ctx.fill(); ctx.restore();

    ctx.save();
    shotRoundRect(ctx, CARD_X, PAD, CARD_W, HEAD_H, 28, [28, 28, 0, 0]); ctx.clip();
    const hg = ctx.createLinearGradient(CARD_X, PAD, CARD_X + CARD_W, PAD + HEAD_H);
    hg.addColorStop(0, '#3170F0'); hg.addColorStop(0.55, '#2459DB'); hg.addColorStop(1, '#1B44BC');
    ctx.fillStyle = hg; ctx.fillRect(CARD_X, PAD, CARD_W, HEAD_H);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath(); ctx.arc(CARD_X + CARD_W - 60, PAD + 4, 120, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (icon) ctx.drawImage(icon, CARD_X + CARD_W - 28 - 56, PAD + 22, 56, 56);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.font = SHOT_FONT(600, 19);
    ctx.fillText('云屿签到 · 学情统计', CARD_X + 26, PAD + 28);
    ctx.fillStyle = '#FFFFFF'; ctx.font = SHOT_FONT(700, 32);
    ctx.fillText(shotFit(ctx, '学生档案汇总', CARD_W - 52 - 66), CARD_X + 26, PAD + 72);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = SHOT_FONT(500, 20);
    ctx.fillText(shotFit(ctx, `${c.name || '班级'} · ${stus.length} 人 · 授课教师：${teacher()}`, CARD_W - 52), CARD_X + 26, PAD + 112);
    ctx.fillStyle = 'rgba(255,255,255,.78)'; ctx.font = SHOT_FONT(400, 18.5);
    ctx.fillText(shotFit(ctx, '含性别、联系方式、完成作业/题目与全站通过题数（全站 AC）', CARD_W - 52), CARD_X + 26, PAD + 142);

    ctx.textAlign = 'left'; ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 18);
    ctx.fillText(shotFit(ctx, '按班级名单顺序 · 「—」表示未关联 OJ 账号或名单缺该项数据', INNER_W), INNER, infoY + 8);

    const cardW = (INNER_W - GAP_X * (COLS - 1)) / COLS;
    rows.forEach((r, i) => {
      const col = i % COLS, line = Math.floor(i / COLS);
      const x0 = INNER + col * (cardW + GAP_X), y0 = gridTop + line * (CARD_H + GAP_Y);
      ctx.fillStyle = '#F8FAFD'; shotRoundRect(ctx, x0, y0, cardW, CARD_H, 14); ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#E3EAF5'; shotRoundRect(ctx, x0 + 0.75, y0 + 0.75, cardW - 1.5, CARD_H - 1.5, 14); ctx.stroke();
      const av = ctx.createLinearGradient(x0 + 12, y0 + 11, x0 + 44, y0 + 43);
      av.addColorStop(0, '#38bdf8'); av.addColorStop(1, '#2563eb');
      ctx.fillStyle = av; ctx.beginPath(); ctx.arc(x0 + 28, y0 + 27, 15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; ctx.font = SHOT_FONT(700, 15); ctx.textAlign = 'center';
      ctx.fillText(shotFit(ctx, r.initial, 22), x0 + 28, y0 + 28);
      ctx.textAlign = 'left'; ctx.fillStyle = '#172033'; ctx.font = SHOT_FONT(700, 19);
      const nameShown = shotFit(ctx, r.name, cardW - 50 - 52);
      ctx.fillText(nameShown, x0 + 50, y0 + 22);
      const nameW = ctx.measureText(nameShown).width;
      ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 13.5);
      ctx.fillText(shotFit(ctx, r.gender, 44), x0 + 50 + nameW + 8, y0 + 23);
      ctx.fillStyle = '#4B5B76'; ctx.font = SHOT_FONT(400, 14.5);
      ctx.fillText(shotFit(ctx, `电话 ${r.phone}`, cardW - 26), x0 + 13, y0 + 48);
      const tiles = [['完成作业', r.hw], ['完成题目', r.prob], ['全站通过题数', r.passed]];
      const tg = 5, tw = (cardW - 26 - tg * 2) / 3, ty = y0 + 68, th = 40;
      tiles.forEach(([lab, val], j) => {
        const tx = x0 + 13 + j * (tw + tg);
        ctx.fillStyle = '#EEF4FF'; shotRoundRect(ctx, tx, ty, tw, th, 8); ctx.fill();
        ctx.textAlign = 'center'; ctx.fillStyle = j === 2 ? '#1D4ED8' : '#172033'; ctx.font = SHOT_FONT(700, 16);
        ctx.fillText(shotFit(ctx, String(val), tw - 6), tx + tw / 2, ty + 12);
        ctx.fillStyle = '#7B879B'; ctx.font = SHOT_FONT(400, 10.5);
        ctx.fillText(lab, tx + tw / 2, ty + 28);
      });
    });

    ctx.strokeStyle = '#E6ECF6'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(CARD_X + 20, footTop); ctx.lineTo(CARD_X + CARD_W - 20, footTop); ctx.stroke();
    ctx.font = SHOT_FONT(500, 20); ctx.fillStyle = '#4B5B76'; ctx.textAlign = 'left';
    ctx.fillText(shotFit(ctx, '授课教师：' + teacher(), 300), CARD_X + 22, footTop + 28);
    ctx.font = SHOT_FONT(400, 19); ctx.fillStyle = '#7B879B'; ctx.textAlign = 'right';
    ctx.fillText(`生成时间：${U.today()} ${U.nowTime()}`, CARD_X + CARD_W - 22, footTop + 28);
    ctx.textAlign = 'center'; ctx.fillStyle = '#A3AEC0'; ctx.font = SHOT_FONT(400, 17);
    ctx.fillText('云屿签到 · 本图由应用本地生成，数据仅保存在本机', CARD_X + CARD_W / 2, footTop + 62);

    return {
      dataUrl: cv.toDataURL('image/png'),
      filename: `${U.today()}_${safe(teacher())}_${safe(c.name || '班级')}_学生档案汇总.png`,
      width: W, height: H, studentCount: rows.length
    };
  }

  return { rosterSheet, sessionSheet, matrixSheet, performanceSheet, homeworkSheet, comprehensiveSheet,
           sessionShot, matrixShot, attendanceShot, homeworkShot, studentHwShot, profilesShot,
           exportAll, writeBook, fname, exportTemplate, parseStudentsFile, downloadBackup, importBackup };
})();
