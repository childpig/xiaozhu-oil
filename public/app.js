// 小猪油耗 前端逻辑

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let DATA = { version: 1, car: { name: '我的车', model: '', plate: '', initialOdometer: 0 }, records: [], updatedAt: null };
let currentPage = 'home';

// ---------- 工具 ----------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => t.classList.add('hidden'), 2000);
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function num(v, digits = 2) {
  const n = Number(v);
  if (!isFinite(n)) return '--';
  return n.toFixed(digits).replace(/\.00$/, '');
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ---------- API ----------
async function api(path, options = {}) {
  const opts = { credentials: 'same-origin', ...options };
  if (opts.body && typeof opts.body === 'object') {
    opts.body = JSON.stringify(opts.body);
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  }
  const resp = await fetch(`/api/${path}`, opts);
  let result;
  try { result = await resp.json(); } catch { result = { ok: false, error: '服务返回异常' }; }
  if (!resp.ok || result.ok === false) {
    if (resp.status === 401 && path !== 'login' && path !== 'me') {
      showLogin();
    }
    throw new Error(result.error || `请求失败 (${resp.status})`);
  }
  return result;
}

// ---------- 登录 ----------
function showLogin() {
  $('#app').classList.add('hidden');
  $('#loginPage').classList.remove('hidden');
  $('#passwordInput').value = '';
  $('#loginError').textContent = '';
}

async function checkSession() {
  try {
    const r = await api('me');
    if (r.authed) {
      await loadData();
      showApp();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

function showApp() {
  $('#loginPage').classList.add('hidden');
  $('#app').classList.remove('hidden');
  renderAll();
}

async function doLogin() {
  const pwd = $('#passwordInput').value;
  if (!pwd) { $('#loginError').textContent = '请输入密码'; return; }
  $('#loginBtn').disabled = true;
  $('#loginBtn').textContent = '登录中...';
  try {
    await api('login', { method: 'POST', body: { password: pwd } });
    await loadData();
    showApp();
  } catch (e) {
    $('#loginError').textContent = e.message;
  } finally {
    $('#loginBtn').disabled = false;
    $('#loginBtn').textContent = '进入';
  }
}

async function doLogout() {
  try { await api('logout', { method: 'POST' }); } catch {}
  DATA = { version: 1, car: { name: '我的车', model: '', plate: '', initialOdometer: 0 }, records: [], updatedAt: null };
  showLogin();
}

// ---------- 数据 ----------
async function loadData() {
  const r = await api('data');
  DATA = r.data;
}

let saveTimer = null;
function saveData() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const r = await api('data', { method: 'PUT', body: DATA });
      DATA.updatedAt = r.data.updatedAt;
    } catch (e) { toast('保存失败：' + e.message); }
  }, 300);
}

// ---------- 计算 ----------
function sortedRecords() {
  return [...DATA.records].sort((a, b) => new Date(b.date) - new Date(a.date));
}

function calcCspt(record, index, sorted) {
  // 油耗 = 本次加油量 / 与上一次加油的里程差 * 100
  if (record.cspt && record.cspt > 0) return record.cspt;
  const curOdo = Number(record.odometer);
  if (!curOdo || index >= sorted.length - 1) return null;
  const prev = sorted[index + 1];
  const prevOdo = Number(prev.odometer);
  const dist = curOdo - prevOdo;
  if (!dist || dist <= 0) return null;
  return Number(record.liters) / dist * 100;
}

function stats() {
  const sorted = sortedRecords();
  const n = sorted.length;
  let totalKm = 0, totalFee = 0, cspts = [];
  sorted.forEach((r, i) => {
    totalFee += Number(r.paid || r.amount || 0);
    const c = calcCspt(r, i, sorted);
    if (c && c > 0 && c < 40) cspts.push(c);
  });
  const maxOdo = Math.max(Number(DATA.car.initialOdometer || 0), ...sorted.map(r => Number(r.odometer) || 0));
  const minOdo = Number(DATA.car.initialOdometer || 0);
  totalKm = maxOdo - minOdo;
  const avgCspt = cspts.length ? cspts.reduce((a,b)=>a+b,0)/cspts.length : null;
  const latestCspt = n ? calcCspt(sorted[0], 0, sorted) : null;
  return { totalKm, totalFee, avgCspt, latestCspt, count: n };
}

// ---------- 渲染 ----------
function renderAll() {
  renderHome();
  renderRecords();
  renderStats();
  renderCarSettings();
}

function renderHome() {
  const s = stats();
  $('#carName').textContent = DATA.car.name || '我的车';
  $('#carModel').textContent = DATA.car.model || '未设置车型';
  const sorted = sortedRecords();
  $('#odometer').textContent = sorted.length ? num(sorted[0].odometer, 0) : num(DATA.car.initialOdometer, 0);
  $('#latestCspt').textContent = s.latestCspt ? num(s.latestCspt) : '--';
  $('#avgCspt').textContent = s.avgCspt ? num(s.avgCspt) : '--';
  $('#totalKm').textContent = s.totalKm ? num(s.totalKm, 0) : '--';
  $('#totalFee').textContent = s.totalFee ? num(s.totalFee, 0) : '--';

  const recent = sorted.slice(0, 5);
  const el = $('#recentList');
  if (!recent.length) {
    el.innerHTML = '<div class="empty">还没有记录，点下方「记一笔」开始吧</div>';
    return;
  }
  el.innerHTML = recent.map((r, i) => recordItemHtml(r, i, sorted, false)).join('');
}

function recordItemHtml(r, i, sorted, full) {
  const c = calcCspt(r, i, sorted);
  const csptHtml = c && c > 0 ? `<div class="record-cspt">${num(c)} L/100km</div>` : '';
  const remark = r.remark ? ` · ${escapeHtml(r.remark)}` : '';
  return `<div class="record-item" data-id="${r.id}">
    <div class="record-date">${fmtDate(r.date)}</div>
    <div class="record-main">
      <div class="record-liters">${num(r.liters)} L <span style="font-size:12px;color:#888">@ ${num(r.price)} 元</span></div>
      <div class="record-detail">里程 ${num(r.odometer,0)} km${remark}</div>
    </div>
    <div class="record-amount">
      <div class="record-money">¥${num(r.paid || r.amount, 0)}</div>
      ${csptHtml}
    </div>
  </div>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
}

function renderRecords() {
  const sorted = sortedRecords();
  $('#recordCount').textContent = `${sorted.length} 条`;
  const el = $('#allRecords');
  if (!sorted.length) {
    el.innerHTML = '<div class="empty">暂无加油记录</div>';
    return;
  }
  el.innerHTML = sorted.map((r, i) => recordItemHtml(r, i, sorted, true)).join('');
}

function renderStats() {
  const sorted = sortedRecords();
  if (!sorted.length) {
    $('#chart').innerHTML = '<div class="empty">暂无数据</div>';
    $('#monthlySummary').innerHTML = '';
    $('#chartRange').textContent = '';
    return;
  }
  // 取最近 12 条有油耗的记录倒序显示（时间从旧到新）
  const series = [];
  sorted.forEach((r, i) => {
    const c = calcCspt(r, i, sorted);
    if (c && c > 0 && c < 40) series.push({ date: r.date, cspt: c, idx: i });
  });
  const shown = series.slice(0, 12).reverse();
  $('#chartRange').textContent = shown.length ? `${fmtDate(shown[0].date)} ~ ${fmtDate(shown[shown.length-1].date)}` : '';
  $('#chart').innerHTML = lineChart(shown);

  // 按月汇总
  const months = {};
  sorted.forEach((r, i) => {
    const key = r.date ? r.date.slice(0, 7) : '未知';
    if (!months[key]) months[key] = { liters: 0, fee: 0, cspts: [] };
    months[key].liters += Number(r.liters) || 0;
    months[key].fee += Number(r.paid || r.amount || 0);
    const c = calcCspt(r, i, sorted);
    if (c && c > 0 && c < 40) months[key].cspts.push(c);
  });
  const keys = Object.keys(months).sort().reverse().slice(0, 12);
  $('#monthlySummary').innerHTML = keys.map(k => {
    const m = months[k];
    const avg = m.cspts.length ? m.cspts.reduce((a,b)=>a+b,0)/m.cspts.length : null;
    return `<div class="summary-item">
      <div><div class="summary-month">${k}</div>
      <div class="summary-meta">${num(m.liters)} L · ¥${num(m.fee,0)}</div></div>
      <div class="summary-cspt">${avg ? num(avg) + ' L/100km' : '--'}</div>
    </div>`;
  }).join('');
}

function lineChart(data) {
  if (!data.length) return '<div class="empty">暂无油耗数据</div>';
  const W = 480, H = 200, padL = 36, padR = 12, padT = 16, padB = 28;
  const values = data.map(d => d.cspt);
  let min = Math.min(...values), max = Math.max(...values);
  min = Math.floor((min - 1) * 2) / 2;
  max = Math.ceil((max + 1) * 2) / 2;
  if (max - min < 2) max = min + 2;
  const x = i => padL + (data.length === 1 ? (W-padL-padR)/2 : i * (W-padL-padR)/(data.length-1));
  const y = v => padT + (max - v) / (max - min) * (H - padT - padB);
  const pts = data.map((d, i) => `${x(i)},${y(d.cspt)}`).join(' ');
  const area = `${padL},${H-padB} ${pts} ${x(data.length-1)},${H-padB}`;
  const grid = [0, 1, 2, 3].map(i => {
    const v = min + (max-min) * i / 3;
    const gy = y(v);
    return `<line x1="${padL}" y1="${gy}" x2="${W-padR}" y2="${gy}" stroke="#eee" stroke-width="1"/>
            <text x="${padL-6}" y="${gy+4}" text-anchor="end" font-size="10" fill="#aaa">${v.toFixed(1)}</text>`;
  }).join('');
  const labels = data.map((d, i) => {
    if (data.length > 6 && i % 2 !== 0 && i !== data.length-1) return '';
    return `<text x="${x(i)}" y="${H-8}" text-anchor="middle" font-size="10" fill="#aaa">${d.date.slice(5)}</text>`;
  }).join('');
  const dots = data.map((d, i) => `<circle cx="${x(i)}" cy="${y(d.cspt)}" r="4" fill="#ff8c42" stroke="#fff" stroke-width="2"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ff8c42" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#ff8c42" stop-opacity="0"/>
    </linearGradient></defs>
    ${grid}
    <polygon points="${area}" fill="url(#grad)"/>
    <polyline points="${pts}" fill="none" stroke="#ff8c42" stroke-width="2.5" stroke-linejoin="round"/>
    ${dots}${labels}
  </svg>`;
}

function renderCarSettings() {
  $('#cName').value = DATA.car.name || '';
  $('#cModel').value = DATA.car.model || '';
  $('#cPlate').value = DATA.car.plate || '';
  $('#cInitial').value = DATA.car.initialOdometer || 0;
}

// ---------- 页面切换 ----------
function switchPage(page) {
  currentPage = page;
  $$('.page').forEach(p => p.classList.remove('active'));
  $(`#page-${page}`).classList.add('active');
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.page === page));
  if (page === 'stats') renderStats();
  if (page === 'records') renderRecords();
  window.scrollTo(0, 0);
}

// ---------- 记录表单 ----------
function openRecordModal(record) {
  $('#recordForm').reset();
  const isEdit = !!record;
  $('#modalTitle').textContent = isEdit ? '编辑记录' : '记一笔';
  $('#deleteRecordBtn').classList.toggle('hidden', !isEdit);
  if (isEdit) {
    $('#recordId').value = record.id;
    $('#fDate').value = record.date || '';
    $('#fOdometer').value = record.odometer ?? '';
    $('#fLiters').value = record.liters ?? '';
    $('#fPrice').value = record.price ?? '';
    $('#fAmount').value = record.amount ?? '';
    $('#fPaid').value = record.paid ?? '';
    $('#fRemark').value = record.remark || '';
    updateCalcPreview();
  } else {
    $('#recordId').value = '';
    $('#fDate').value = new Date().toISOString().slice(0, 10);
    const sorted = sortedRecords();
    if (sorted.length) $('#fOdometer').value = Number(sorted[0].odometer) || '';
    $('#calcPreview').textContent = '填完加油量和单价后自动计算';
  }
  $('#recordModal').classList.remove('hidden');
}

function closeModal(id) { $('#' + id).classList.add('hidden'); }

function updateCalcPreview() {
  const liters = Number($('#fLiters').value);
  const price = Number($('#fPrice').value);
  if (liters > 0 && price > 0) {
    const amount = liters * price;
    $('#calcPreview').textContent = `预计金额 ¥${amount.toFixed(2)}`;
    if (!$('#fAmount').value) $('#fAmount').value = amount.toFixed(2);
    if (!$('#fPaid').value) $('#fPaid').value = amount.toFixed(2);
  } else {
    $('#calcPreview').textContent = '填完加油量和单价后自动计算';
  }
}

function saveRecord(e) {
  e.preventDefault();
  const id = $('#recordId').value;
  const rec = {
    id: id || uid(),
    date: $('#fDate').value,
    odometer: Number($('#fOdometer').value),
    liters: Number($('#fLiters').value),
    price: Number($('#fPrice').value),
    amount: Number($('#fAmount').value) || Number($('#fLiters').value) * Number($('#fPrice').value),
    paid: Number($('#fPaid').value) || Number($('#fAmount').value) || Number($('#fLiters').value) * Number($('#fPrice').value),
    remark: $('#fRemark').value.trim(),
  };
  if (id) {
    const idx = DATA.records.findIndex(r => r.id === id);
    if (idx >= 0) DATA.records[idx] = rec;
  } else {
    DATA.records.push(rec);
  }
  saveData();
  closeModal('recordModal');
  renderAll();
  toast('已保存');
}

function deleteRecord() {
  const id = $('#recordId').value;
  if (!id) return;
  if (!confirm('确定删除这条记录吗？')) return;
  DATA.records = DATA.records.filter(r => r.id !== id);
  saveData();
  closeModal('recordModal');
  renderAll();
  toast('已删除');
}

// ---------- 导入导出 ----------
function exportData() {
  const blob = new Blob([JSON.stringify(DATA, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `小猪油耗备份_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('已导出');
}

// 解析 CSV（支持小熊油耗导出格式），返回 { car, records }
function parseBearCsv(text) {
  // 去 BOM 与统一换行
  text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n').filter(l => l.trim());
  if (lines.length < 2) throw new Error('CSV 内容为空');
  const parseLine = (line) => {
    const out = []; let cur = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = !quoted;
      } else if (c === ',' && !quoted) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  const head = parseLine(lines[0]).map(h => h.trim());
  // 表头别名映射：优先小熊油耗中文字段，兼容英文
  const aliases = {
    date: ['加油时间', '日期', 'date', 'time'],
    odometer: ['里程表(km)', '里程表', '里程', 'odometer', 'mileage'],
    liters: ['加油量(L)', '加油量', 'liters', 'volume'],
    price: ['单价(元/L)', '单价', 'price'],
    amount: ['金额(元)', '金额', 'amount'],
    paid: ['实付(元)', '实付', 'paid'],
    distance: ['行驶距离(km)', '行驶距离', 'distance'],
    cspt: ['油耗(L/100km)', '油耗', 'cspt', 'fuel'],
    remark: ['备注', 'remark', 'note'],
  };
  const idx = {};
  for (const [key, names] of Object.entries(aliases)) {
    idx[key] = head.findIndex(h => names.some(n => h === n || h.toLowerCase() === n.toLowerCase().trim()));
  }
  if (idx.date < 0) throw new Error('CSV 缺少「加油时间」列');
  const toNum = (v) => { const n = Number((v || '').trim()); return isFinite(n) ? n : 0; };
  const cleanRemark = (v) => {
    const s = (v || '').trim().replace(/\\+$/, '').trim();
    return s === '-' || s === 'NULL' || s === 'null' ? '' : s;
  };
  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseLine(lines[i]);
    const get = (k) => idx[k] >= 0 ? (cols[idx[k]] || '').trim() : '';
    if (!get('date')) continue;
    const cspt = toNum(get('cspt'));
    records.push({
      id: uid(),
      date: get('date'),
      odometer: toNum(get('odometer')),
      liters: toNum(get('liters')),
      price: toNum(get('price')),
      amount: toNum(get('amount')),
      paid: toNum(get('paid')),
      distance: toNum(get('distance')),
      cspt: cspt > 0 ? cspt : null,
      remark: cleanRemark(get('remark')),
    });
  }
  if (!records.length) throw new Error('CSV 中没有有效记录');
  return { records, car: {} };
}

async function importData(file) {
  try {
    let text = await file.text();
    const isCsv = /\.csv$/i.test(file.name) || !/^\s*[{[]/.test(text);
    const obj = isCsv ? parseBearCsv(text) : JSON.parse(text);
    if (!obj.records || !Array.isArray(obj.records)) throw new Error('文件格式不正确');
    if (!confirm(`将导入 ${obj.records.length} 条记录，覆盖当前数据，确定吗？`)) return;
    DATA = {
      version: 1,
      car: { ...DATA.car, ...(obj.car || {}) },
      records: obj.records,
      updatedAt: null,
    };
    // 重新生成 id（如缺失）
    DATA.records.forEach(r => { if (!r.id) r.id = uid(); });
    saveData();
    renderAll();
    toast(`已导入 ${obj.records.length} 条记录`);
  } catch (e) {
    toast('导入失败：' + e.message);
  }
}

// ---------- 事件绑定 ----------
function bindEvents() {
  $('#loginBtn').addEventListener('click', doLogin);
  $('#passwordInput').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });

  $$('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      if (tab.dataset.action === 'add') openRecordModal();
      else if (tab.dataset.page) switchPage(tab.dataset.page);
    });
  });

  $('#viewAllBtn').addEventListener('click', () => switchPage('records'));
  $('#settingsBtn').addEventListener('click', () => switchPage('me'));
  $('#logoutBtn').addEventListener('click', doLogout);
  $('#exportBtn').addEventListener('click', exportData);
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', e => {
    if (e.target.files[0]) importData(e.target.files[0]);
    e.target.value = '';
  });
  $('#changePwdHint').addEventListener('click', () => alert('访问密码在 Cloudflare 项目的环境变量 SITE_PASSWORD 中设置，修改后需重新部署。'));
  $('#carSettingsBtn').addEventListener('click', () => {
    renderCarSettings();
    $('#carModal').classList.remove('hidden');
  });

  $$('[data-close]').forEach(el => el.addEventListener('click', () => closeModal(el.dataset.close)));

  $('#recordForm').addEventListener('submit', saveRecord);
  $('#deleteRecordBtn').addEventListener('click', deleteRecord);
  $('#fLiters').addEventListener('input', updateCalcPreview);
  $('#fPrice').addEventListener('input', updateCalcPreview);

  $('#carForm').addEventListener('submit', e => {
    e.preventDefault();
    DATA.car = {
      name: $('#cName').value.trim() || '我的车',
      model: $('#cModel').value.trim(),
      plate: $('#cPlate').value.trim(),
      initialOdometer: Number($('#cInitial').value) || 0,
    };
    saveData();
    closeModal('carModal');
    renderAll();
    toast('车辆信息已保存');
  });

  // 点击记录项编辑
  document.addEventListener('click', e => {
    const item = e.target.closest('.record-item');
    if (!item) return;
    const rec = DATA.records.find(r => r.id === item.dataset.id);
    if (rec) openRecordModal(rec);
  });
}

// ---------- 启动 ----------
bindEvents();
checkSession();
