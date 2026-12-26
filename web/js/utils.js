window.U = (() => {
  const uid = (p = 'id') => p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
  const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const stamp = () => { const d = new Date(); return `${today()}_${pad(d.getHours())}${pad(d.getMinutes())}`; };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const maskPhone = s => { const t = String(s || '').trim(); return t.length >= 7 ? t.slice(0,3) + '****' + t.slice(-4) : t; };
  /* 轻提示：同一时间只保留一条，避免连续操作时多条提示叠在一起挡住界面 */
  const toast = (msg, ms = 2200) => {
    const root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = '';
    const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg;
    root.appendChild(el); setTimeout(() => { if (el.parentNode === root) el.remove(); }, ms);
  };
  const modal = (html, onMount) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-mask"><div class="modal">${html}</div></div>`;
    root.querySelector('.modal-mask').addEventListener('click', e => { if (e.target.classList.contains('modal-mask')) closeModal(); });
    if (onMount) onMount(root.querySelector('.modal'));
  };
  const closeModal = () => { document.getElementById('modal-root').innerHTML = ''; };
  const confirm = (title, text, onOk, okLabel = '确定') => {
    modal(`<h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>
      <div class="modal-foot"><button class="btn secondary" data-no>取消</button><button class="btn" data-yes>${esc(okLabel)}</button></div>`,
      m => { m.querySelector('[data-no]').onclick = closeModal; m.querySelector('[data-yes]').onclick = () => { closeModal(); onOk(); }; });
  };
  const STATUS = {
    unmarked: { label: '未标记', cls: 'unmarked' },
    present:  { label: '到课',   cls: 'present' },
    late:     { label: '迟到',   cls: 'late' },
    early:    { label: '早退',   cls: 'late' },
    leave:    { label: '请假',   cls: 'leave' },
    absent:   { label: '旷课',   cls: 'absent' },
    exempt:   { label: '免考勤', cls: 'unmarked' }
  };
  const statusBadge = st => { const m = STATUS[st] || STATUS.unmarked; return `<span class="badge ${m.cls}">${m.label}</span>`; };
  const minutesBetween = (startHHMM, endHHMM) => {
    if (!startHHMM || !/^\d{1,2}:\d{2}$/.test(startHHMM)) return 0;
    const [h, m] = startHHMM.split(':').map(Number);
    const start = h * 60 + m;
    const now = new Date(); const cur = now.getHours() * 60 + now.getMinutes();
    return Math.max(0, cur - start);
  };
  const stuName = st => (st && String(st.name || '').trim()) ? st.name : '未填姓名';
  const stuNameHtml = st => (st && String(st.name || '').trim()) ? esc(st.name) : '<span class="muted">未填姓名</span>';
  return { uid, today, nowTime, stamp, esc, maskPhone, toast, modal, closeModal, confirm, STATUS, statusBadge, minutesBetween,
    stuName, stuNameHtml };
})();
