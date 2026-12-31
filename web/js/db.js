window.DB = (() => {
  const NAME = 'yunyu_signin_v1';
  const VERSION = 8;
  const STORES = ['meta', 'classes', 'students', 'sessions', 'attendance', 'performance', 'audit',
    'ojClasses', 'ojMembers', 'ojHomeworks', 'ojRanks', 'ojRankHistory', 'ojSyncLogs', 'ojUserStats', 'ojReaderCache',
    'sharedClasses', 'shareState', 'trash', 'courseCache', 'courseAssetCache', 'ojProblemPack'];
  const KEYPATH = { meta: 'key', classes: 'id', students: 'id', sessions: 'id', attendance: 'key', performance: 'key', audit: 'id',
    ojClasses: 'id', ojMembers: 'key', ojHomeworks: 'id', ojRanks: 'key', ojRankHistory: 'id', ojSyncLogs: 'id', ojUserStats: 'key', ojReaderCache: 'key',
    sharedClasses: 'file', shareState: 'classId', trash: 'id', courseCache: 'id', courseAssetCache: 'path', ojProblemPack: 'key' };
  const DATA_STORES = ['classes', 'students', 'sessions', 'attendance', 'performance', 'audit',
    'ojClasses', 'ojMembers', 'ojHomeworks', 'ojRanks', 'ojRankHistory', 'ojSyncLogs', 'ojUserStats'];
  const DEFAULT_SETTINGS = {
    teacherName: '', subject: '', site: '',
    defaultMode: 'single', maskPhone: true, lastBackupAt: '',
    ojDefaultAccount: 'novice',
    ojBaseUrl: 'https://st.cpolar.cn',
    ojClassTemplate: '/teamnew/{class_id}',
    ojTeamsTemplate: '/teamsnew',
    ojClassHomeworksTemplate: '/teamnew/{class_id}/homeworks?page={page}',
    ojProblemTemplate: '/homework/{hw_id}/problem',
    ojProblemDetailTemplate: '/homework/{hw_id}/problem/{prob_id}',
    ojSubmissionsTemplate: '/homework/{hw_id}/submissions',
    ojRankTemplate: '/homework/{hw_id}/ranklist',
    ojUserTemplate: '/user/{user_id}',
    ojLoginTemplate: '/login',
    /* 进入软件自动增量同步：拉作业列表 → 新增作业补快照；进行中/刚截止作业按间隔复查；已截止旧作业不动 */
    ojAutoSync: 1, ojAutoSyncAt: 0, ojAutoSyncSummary: '',
    /* 自动请求总闸的持久计数：当日自动请求次数、连续失败数、熔断日期与原因（防请求过频触发限流封号） */
    ojReqDay: '', ojReqAuto: 0, ojReqFail: 0, ojReqBlockDay: '', ojReqBlockReason: ''
  };
  let conn = null;
  const state = {
    settings: Object.assign({}, DEFAULT_SETTINGS),
    classes: [], students: [], sessions: [], attendance: [], performance: [], audit: [],
    ojClasses: [], ojMembers: [], ojHomeworks: [], ojRanks: [], ojRankHistory: [], ojSyncLogs: [], ojUserStats: [], ojReaderCache: [],
    sharedClasses: [], shareState: [], trash: [], courseCache: [], courseAssetCache: [],
    ui: { activeClassId: '', ojHwId: '' }
  };

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: KEYPATH[s] }); });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function tx(store, mode = 'readonly') { return conn.transaction(store, mode).objectStore(store); }
  const reqP = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  async function load() {
    conn = await open();
    const all = await Promise.all(STORES.map(s => reqP(tx(s).getAll())));
    const meta = all[0] || [];
    STORES.forEach((s, i) => {
      if (s === 'meta') return;
      /* 共享盘题面包（ojProblemPack）体积大，启动时不整体载入内存，按题号按需从 IndexedDB 读取 */
      if (s === 'ojProblemPack') return;
      if (s === 'ojReaderCache') state.ojReaderCache = all[i] || [];
      else state[s] = all[i] || [];
    });
    const row = meta.find(x => x.key === 'settings');
    if (row) state.settings = Object.assign({}, DEFAULT_SETTINGS, row.value);
    const ui = meta.find(x => x.key === 'ui');
    if (ui) state.ui = Object.assign(state.ui, ui.value);
    return state;
  }
  async function put(store, obj) {
    const list = state[store];
    if (list) {
      const kp = KEYPATH[store], val = obj[kp];
      const i = list.findIndex(x => x[kp] === val);
      if (i >= 0) list[i] = obj; else list.push(obj);
    }
    await reqP(tx(store, 'readwrite').put(obj));
    touchShare(store, obj, null);
  }
  async function del(store, key) {
    const list = state[store];
    if (list) {
      const kp = KEYPATH[store];
      const i = list.findIndex(x => x[kp] === key);
      if (i >= 0) list.splice(i, 1);
    }
    await reqP(tx(store, 'readwrite').delete(key));
    touchShare(store, null, key);
  }
  /* 本地班级数据变动时通知共享模块记录「有未存入的修改」（仅提示，不自动写盘） */
  function touchShare(store, obj, delKey) {
    try {
      if (window.SHARE && typeof window.SHARE.markDirty === 'function') {
        if (obj) window.SHARE.markDirty(store, obj, null);
        else if (delKey != null) window.SHARE.markDirty(store, null, delKey);
      }
    } catch (_) {}
  }
  async function get(store, key) { return reqP(tx(store).get(key)); }
  async function metaOf(key) {
    const row = await reqP(tx('meta').get(key));
    return row ? row.value : null;
  }
  async function saveSettings() { await put('meta', { key: 'settings', value: state.settings }); }
  async function saveUi() { await put('meta', { key: 'ui', value: state.ui }); }
  async function log(action, detail) {
    await put('audit', { id: U.uid('log'), at: Date.now(), actor: state.settings.teacherName || '未署名', action, detail });
  }
  async function clearAll() {
    for (const s of STORES) await reqP(tx(s, 'readwrite').clear());
    DATA_STORES.forEach(s => { state[s] = []; });
    state.ojReaderCache = [];
    state.sharedClasses = []; state.shareState = []; state.trash = []; state.courseCache = []; state.courseAssetCache = [];
    state.settings = Object.assign({}, DEFAULT_SETTINGS);
    state.ui = { activeClassId: '', ojHwId: '' };
    await saveSettings(); await saveUi();
  }
  async function importSnapshot(data) {
    if (!data || !data.settings || !Array.isArray(data.classes)) throw new Error('备份文件格式不正确');
    await clearAll();
    state.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings);
    for (const s of DATA_STORES) {
      for (const obj of (data[s] || [])) await reqP(tx(s, 'readwrite').put(obj));
      state[s] = data[s] || [];
    }
    await saveSettings();
    if (data.ui) { state.ui = Object.assign(state.ui, data.ui); await saveUi(); }
  }
  const snapshot = () => {
    const out = {
      format: 'yunyu-signin-backup', version: 2, exportedAt: new Date().toISOString(),
      settings: JSON.parse(JSON.stringify(state.settings)), ui: JSON.parse(JSON.stringify(state.ui))
    };
    DATA_STORES.forEach(s => { out[s] = state[s]; });
    return out;
  };
  const activeClass = () => state.classes.find(c => c.id === state.ui.activeClassId) || state.classes[0] || null;
  const classStudents = cid => state.students.filter(s => s.classId === cid && s.status !== '退学' && !s.removed);
  const sessionAttendance = sid => state.attendance.filter(a => a.sessionId === sid);
  const attOf = (sid, stuid) => state.attendance.find(a => a.key === sid + ':' + stuid) || null;
  const perfOf = (sid, stuid) => state.performance.find(p => p.key === sid + ':' + stuid) || null;
  const sessionOf = sid => state.sessions.find(s => s.id === sid);
  return { state, DEFAULT_SETTINGS, load, put, del, get, saveSettings, saveUi, log, clearAll, importSnapshot, snapshot, metaOf,
           activeClass, classStudents, sessionAttendance, attOf, perfOf, sessionOf };
})();
