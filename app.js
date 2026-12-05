// 小猪油耗 前端逻辑

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let DATA = { version: 1, car: { name: '我的车', model: '', plate: '', initialOdometer: 0 }, records: [], updatedAt: null };
let currentPage = 'oil';
// 统计时间范围：三个月 / 半年 / 一年 / 全部（仿小熊油耗切换）
let PERIOD = '1y';
// 详单页有独立的时间筛选（APP 默认全部）
let DETAIL_PERIOD = 'all';
const PERIOD_LABELS = { '3m': '三个月', '6m': '半年', '1y': '一年', 'all': '全部' };
const PERIOD_MONTHS = { '3m': 3, '6m': 6, '1y': 12 };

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
  // 历史导入数据自带官方 cspt，优先原样保留（保证 118 条既有值不变）
  if (record.cspt && record.cspt > 0) return record.cspt;
  const curOdo = Number(record.odometer);
  if (!curOdo || index >= sorted.length - 1) return null;
  const prev = sorted[index + 1];
  const prevOdo = Number(prev.odometer);
  const dist = curOdo - prevOdo;
  if (!dist || dist <= 0) return null;
  // 仿 APP 闭环规则：连续两次「加满」或连续两次「油灯亮」才算得出油耗
  // 两条记录都带状态字段时才按此规则判断；老数据无字段则沿用旧的里程差算法
  const hasFlag = (r) => r && (r.fullTank === true || r.fullTank === false ||
                               r.lightOn === true || r.lightOn === false);
  if (hasFlag(record) || hasFlag(prev)) {
    const bothFull = record.fullTank === true && prev.fullTank === true;
    const bothLight = record.lightOn === true && prev.lightOn === true;
    if (!bothFull && !bothLight) return null;
    // 中间有漏记的加油，无法形成闭环
    if (record.prevMissed === true) return null;
  }
  return Number(record.liters) / dist * 100;
}

// 按当前时间范围过滤记录（以最新一条记录日期为终点往前推）
function rangeRecords(period = PERIOD) {
  const all = sortedRecords();
  if (period === 'all' || !all.length) return all;
  const end = new Date(all[0].date);
  if (isNaN(end)) return all;
  const start = new Date(end.getTime());
  start.setMonth(start.getMonth() - (PERIOD_MONTHS[period] || 12));
  return all.filter(r => {
    const d = new Date(r.date);
    return !isNaN(d) && d >= start && d <= end;
  });
}

// 在完整列表上计算油耗（过滤后仍需用上一条记录算差值）
function indexMap(all) {
  return new Map(all.map((r, i) => [r.id, i]));
}

function stats() {
  const all = sortedRecords();
  const sorted = rangeRecords();
  const n = sorted.length;
  const idx = indexMap(all);
  let totalFee = 0, cspts = [], totalLiters = 0, totalDistance = 0;
  sorted.forEach(r => {
    const fee = Number(r.paid || r.amount || 0);
    totalFee += fee;
    totalLiters += Number(r.liters) || 0;
    totalDistance += Number(r.distance) || 0;
    const c = calcCspt(r, idx.get(r.id), all);
    if (c && c > 0 && c < 40) cspts.push(c);
  });
  const odos = sorted.map(r => Number(r.odometer) || 0).filter(v => v > 0);
  const totalKm = odos.length ? Math.max(...odos) - Math.min(...odos) : 0;
  const avgCspt = cspts.length ? cspts.reduce((a,b)=>a+b,0)/cspts.length : null;
  // 最新油耗始终取全量最新一条（与 APP 行为一致）
  const latestCspt = all.length ? calcCspt(all[0], 0, all) : null;
  // 相伴天数：全量首条到今天（固定，不随统计范围变化）
  let companionDays = null;
  if (all.length) {
    const first = new Date(all[all.length - 1].date);
    if (!isNaN(first)) companionDays = Math.max(0, Math.floor((Date.now() - first.getTime()) / 86400000));
  }
  // 区间跨度天数：用于平均行程、成本/天
  let rangeDays = null;
  if (n) {
    const first = new Date(sorted[n - 1].date);
    const last = new Date(sorted[0].date);
    if (!isNaN(first) && !isNaN(last)) rangeDays = Math.max(1, Math.floor((last - first) / 86400000));
  }
  return {
    totalKm, totalFee, avgCspt, latestCspt, count: n,
    totalLiters, totalDistance, companionDays, rangeDays,
    avgTrip: rangeDays && totalKm ? totalKm / rangeDays : null,
    avgFeePerKm: totalKm ? totalFee / totalKm : null,
    avgOilPerKm: totalKm ? totalFee / totalKm : null,
    feePerKm: totalDistance ? totalFee / totalDistance : null,
    feePerDay: rangeDays ? totalFee / rangeDays : null,
  };
}

// 按月聚合：{ liters, fee, distance, cspts:[] }（跟随统计范围）
function monthlyStats() {
  const all = sortedRecords();
  const sorted = rangeRecords();
  const idx = indexMap(all);
  const months = {};
  sorted.forEach(r => {
    const key = r.date ? r.date.slice(0, 7) : '未知';
    if (!months[key]) months[key] = { liters: 0, fee: 0, distance: 0, cspts: [] };
    months[key].liters += Number(r.liters) || 0;
    months[key].fee += Number(r.paid || r.amount || 0);
    months[key].distance += Number(r.distance) || 0;
    const c = calcCspt(r, idx.get(r.id), all);
    if (c && c > 0 && c < 40) months[key].cspts.push(c);
  });
  return months;
}

// ---------- 渲染 ----------
function renderAll() {
  renderOil();
  renderFee();
  renderRecords();
  renderCarSettings();
}

function renderOil() {
  const s = stats();
  $('#oilCarName').textContent = DATA.car.name || '我的车';
  $('#oilCarModel').textContent = DATA.car.model || '未设置车型';
  $('#latestCspt').textContent = s.latestCspt ? num(s.latestCspt) : '--';
  $('#avgCspt').textContent = s.avgCspt ? num(s.avgCspt) : '--';
  $('#avgTrip').textContent = s.avgTrip ? num(s.avgTrip, 1) : '--';
  $('#avgFeePerKm').textContent = s.avgFeePerKm ? num(s.avgFeePerKm) : '--';
  $('#totalKm').textContent = s.totalKm ? num(s.totalKm, 0) : '--';
  $('#totalFee').textContent = s.totalFee ? num(s.totalFee, 0) : '--';
  $('#totalDiscount').textContent = '0';

  // 油耗变化趋势（当前时间范围内最近 12 条有效油耗，时间正序）
  const all = sortedRecords();
  const sorted = rangeRecords();
  const idx = indexMap(all);
  const series = [];
  sorted.forEach(r => {
    const c = calcCspt(r, idx.get(r.id), all);
    if (c && c > 0 && c < 40) series.push({ date: r.date, cspt: c });
  });
  const trend = series.slice(0, 12).reverse();
  $('#oilTrendChart').innerHTML = trend.length
    ? trendChart(trend, s.avgCspt)
    : '<div class="empty">暂无油耗数据</div>';

  // 油费月度统计（按年份着色，最近三年）
  const months = monthlyStats();
  const keys = Object.keys(months).filter(k => k !== '未知').sort().slice(-36);
  const feeSeries = keys.map(k => ({ label: k, fee: months[k].fee, year: k.slice(0, 4) }));
  $('#oilFeeChart').innerHTML = feeSeries.length
    ? monthBarChart(feeSeries)
    : '<div class="empty">暂无月度数据</div>';

  // 最近记录（始终显示最新 5 条，不随统计范围变化）
  const recent = all.slice(0, 5);
  const el = $('#recentList');
  if (!recent.length) {
    el.innerHTML = '<div class="empty">还没有记录，点下方「记一笔」开始吧</div>';
    return;
  }
  el.innerHTML = recent.map((r, i) => recordItemHtml(r, i, all, false)).join('');
}

function renderFee() {
  const s = stats();
  $('#feeCarName').textContent = DATA.car.name || '我的车';
  // 相伴时间展示：X 年 X 月 X 天
  $('#companionDays').textContent = companionText(s.companionDays);
  $('#feeTotal').textContent = s.totalFee ? num(s.totalFee, 1) : '--';
  $('#feeOilTotal').textContent = s.totalFee ? num(s.totalFee, 1) : '--';
  $('#feeExpenseTotal').textContent = '0.0';
  $('#feePerKm').textContent = s.feePerKm ? num(s.feePerKm) : '--';
  $('#feeOilPerKm').textContent = s.avgOilPerKm ? num(s.avgOilPerKm) : '--';
  $('#feePerDay').textContent = s.feePerDay ? num(s.feePerDay) : '--';

  const months = monthlyStats();
  const keys = Object.keys(months).filter(k => k !== '未知').sort().slice(-12);
  // 支出月度统计（柱状图 + 平均值虚线）
  const monthSeries = keys.map(k => ({ label: k, fee: months[k].fee, year: k.slice(0, 4) }));
  $('#feeMonthChart').innerHTML = monthSeries.length
    ? monthBarChart(monthSeries, true)
    : '<div class="empty">暂无月度数据</div>';
  // 费用构成（环形图，当前只有油费）
  $('#feeDonutChart').innerHTML = s.totalFee
    ? donutChart([{ label: '油费', value: s.totalFee, color: '#2b9bf0' }], Math.round(s.totalFee))
    : '<div class="empty">暂无费用数据</div>';
  // 按月汇总
  $('#feeMonthlySummary').innerHTML = keys.slice().reverse().map(k => {
    const m = months[k];
    return `<div class="summary-item">
      <div><div class="summary-month">${k}</div>
      <div class="summary-meta">${num(m.liters)} L · ${num(m.distance, 0)} km</div></div>
      <div class="summary-cspt">¥${num(m.fee, 0)}</div>
    </div>`;
  }).join('');
}

function companionText(days) {
  if (days == null) return '--';
  const y = Math.floor(days / 365);
  const m = Math.floor((days % 365) / 30);
  const d = days % 30;
  return `${y} 年 ${m} 月 ${d} 天`;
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

// ---------- 详单页（仿 APP 时间轴） ----------
const PUMP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="6" width="11" height="13" rx="2"/><path d="M4 10h11M15 9h2l2 3v6a1.5 1.5 0 0 1-3 0h-1"/><path d="M7 6V3h5v3"/></svg>';
const GAUGE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17a9 9 0 1 1 16 0"/><path d="M12 13l4-4"/><circle cx="12" cy="14" r="1.4"/></svg>';
const EDIT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/></svg>';

function detailTripHtml(r, i, all) {
  const c = calcCspt(r, i, all);
  if (!c || c <= 0 || i >= all.length - 1) return '';
  const dist = Number(r.odometer) - Number(all[i + 1].odometer);
  if (!dist || dist <= 0) return '';
  const consumed = dist * c / 100;
  const costPerKm = Number(r.price) * c / 100;
  return `<div class="tl-item">
    <span class="tl-icon trip">${GAUGE_SVG}</span>
    <div class="tl-trip">
      <span>${num(costPerKm, 2)} 元/公里</span>
      <span>-${num(consumed, 2)} 升</span>
      <span>+${num(dist, 0)} 公里</span>
      <span class="trip-arrow">›</span>
    </div>
  </div>`;
}

function detailItemHtml(r, i, all) {
  const c = calcCspt(r, i, all);
  const csptHtml = c && c > 0
    ? `<span class="tl-cspt ${c >= 10 ? 'red' : 'green'}">${num(c)}<span class="u">升/百公里</span></span>` : '';
  const d = new Date(r.date);
  const valid = !isNaN(d);
  // APP 详单：当年记录只显示 月/日，跨年才带年份
  const curYear = sortedRecords().length ? new Date(sortedRecords()[0].date).getFullYear() : new Date().getFullYear();
  const year = (valid && d.getFullYear() !== curYear) ? `${d.getFullYear()}/` : '';
  const md = valid ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}` : (r.date || '');
  const remark = (r.remark || '').trim();
  return `<div class="tl-item">
    <span class="tl-icon">${PUMP_SVG}</span>
    <div class="tl-card" data-id="${r.id}">
      <div class="tl-top">
        <div><span class="tl-date"><span class="year">${year}</span>${md}</span></div>
        ${csptHtml}
        <div class="tl-odo">${num(r.odometer, 0)}<span class="u">公里</span><span class="tl-arrow">▲</span></div>
      </div>
      <div class="tl-row">
        <span>${num(r.paid || r.amount, 2)} 元</span>
        <span>${num(r.price)} 元/升</span>
        <span class="liters">+${num(r.liters)} 升</span>
      </div>
      <div class="tl-bottom">
        <span>${remark ? escapeHtml(remark) : '—'}</span>
        <button class="tl-edit" data-edit="${r.id}" aria-label="编辑">${EDIT_SVG}</button>
      </div>
    </div>
    ${(!c || c <= 0) ? '<div class="tl-hint">需要加满两次，或者油量灯亮后加油两次，才能算出油耗。</div>' : ''}
  </div>`;
}

function renderRecords() {
  const all = sortedRecords();
  const shown = rangeRecords(DETAIL_PERIOD);
  const idx = indexMap(all);
  let fee = 0;
  const cspts = [];
  shown.forEach(r => {
    fee += Number(r.paid || r.amount || 0);
    const c = calcCspt(r, idx.get(r.id), all);
    if (c && c > 0 && c < 40) cspts.push(c);
  });
  const odos = shown.map(r => Number(r.odometer) || 0).filter(v => v > 0);
  $('#detailCarName').textContent = DATA.car.name || '我的车';
  $('#detailTotalFee').textContent = num(fee, 0);
  $('#detailAvgCspt').textContent = cspts.length ? num(cspts.reduce((a, b) => a + b, 0) / cspts.length) : '--';
  $('#detailTotalKm').textContent = odos.length ? num(Math.max(...odos) - Math.min(...odos), 0) : '--';
  $('#detailCount').textContent = shown.length;
  $('#detailFilterLabel').textContent = PERIOD_LABELS[DETAIL_PERIOD];

  const el = $('#allRecords');
  if (!shown.length) {
    el.innerHTML = '<div class="empty">暂无加油记录</div>';
    return;
  }
  el.innerHTML = shown.map((r, i) => detailTripHtml(r, i, all) + detailItemHtml(r, i, all)).join('');
}

// 油耗变化趋势：绿色折线 + 浅绿填充 + 绿色均值虚线 + 数据点标注
function trendChart(data, avgCspt) {
  const W = 480, H = 210, padL = 34, padR = 14, padT = 24, padB = 30;
  const values = data.map(d => d.cspt);
  let min = Math.min(...values), max = Math.max(...values);
  min = Math.floor(min - 0.6);
  max = Math.ceil(max + 0.6);
  if (max - min < 2) max = min + 2;
  const x = i => padL + (data.length === 1 ? (W-padL-padR)/2 : i * (W-padL-padR)/(data.length-1));
  const y = v => padT + (max - v) / (max - min) * (H - padT - padB);
  const pts = data.map((d, i) => `${x(i)},${y(d.cspt)}`).join(' ');
  const area = `${padL},${H-padB} ${pts} ${x(data.length-1)},${H-padB}`;
  const grid = [0, 1, 2, 3].map(i => {
    const v = min + (max-min) * i / 3;
    const gy = y(v);
    return `<line x1="${padL}" y1="${gy}" x2="${W-padR}" y2="${gy}" stroke="#d8dde3" stroke-width="1" stroke-dasharray="4 3"/>
            <text x="${padL-6}" y="${gy+4}" text-anchor="end" font-size="11" fill="#aab0b6">${v.toFixed(1)}</text>`;
  }).join('');
  const avgLine = avgCspt && avgCspt >= min && avgCspt <= max
    ? `<line x1="${padL}" y1="${y(avgCspt)}" x2="${W-padR}" y2="${y(avgCspt)}" stroke="#2fbf5c" stroke-width="1.5" stroke-dasharray="6 4"/>
       <text x="${W-padR}" y="${y(avgCspt)-5}" text-anchor="end" font-size="11" fill="#2fbf5c">平均:${num(avgCspt)}</text>` : '';
  const labels = data.map((d, i) => {
    if (data.length > 8 && i % 2 !== 0 && i !== data.length-1) return '';
    return `<text x="${x(i)}" y="${H-10}" text-anchor="middle" font-size="10" fill="#aab0b6">${d.date.slice(5)}</text>`;
  }).join('');
  const dots = data.map((d, i) => `<circle cx="${x(i)}" cy="${y(d.cspt)}" r="3.5" fill="#fff" stroke="#2fbf5c" stroke-width="2"/>`).join('');
  // 标注首末值
  const marks = [0, data.length - 1].filter((v, i, a) => a.indexOf(v) === i).map(i =>
    `<text x="${x(i)}" y="${y(data[i].cspt)-10}" text-anchor="middle" font-size="11" font-weight="600" fill="#2fbf5c">${num(data[i].cspt)}</text>`
  ).join('');
  return `<svg viewBox="0 0 ${W} ${H}">
    <defs><linearGradient id="oilTrendGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2fbf5c" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#2fbf5c" stop-opacity="0.02"/>
    </linearGradient></defs>
    ${grid}
    <polygon points="${area}" fill="url(#oilTrendGrad)"/>
    ${avgLine}
    <polyline points="${pts}" fill="none" stroke="#2fbf5c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${marks}${labels}
  </svg>`;
}

// 月度柱状图（可选平均值红色虚线 + 数值标注）
function monthBarChart(data, showAvg) {
  const W = 480, H = 210, padL = 34, padR = 14, padT = 24, padB = 34;
  const vals = data.map(d => d.fee);
  const maxV = Math.max(...vals, 1);
  const avg = vals.reduce((a,b)=>a+b,0) / vals.length;
  const yMax = Math.ceil(maxV * 1.15 / 100) * 100 || 100;
  const y = v => padT + (yMax - v) / yMax * (H - padT - padB);
  const slot = (W - padL - padR) / data.length;
  const barW = Math.min(26, slot * 0.6);
  const yearColors = { '2024': '#e83ea8', '2025': '#3b6df7', '2026': '#e83ea8' };
  const bars = data.map((d, i) => {
    const cx = padL + slot * i + slot / 2;
    const bh = H - padB - y(d.fee);
    const color = d.year ? (yearColors[d.year] || '#2b9bf0') : '#2b9bf0';
    return `<rect x="${cx - barW/2}" y="${y(d.fee)}" width="${barW}" height="${bh}" rx="2" fill="${color}"/>
      <text x="${cx}" y="${y(d.fee)-5}" text-anchor="middle" font-size="10" fill="#777">${Math.round(d.fee)}</text>`;
  }).join('');
  const labels = data.map((d, i) => {
    if (data.length > 12 && i % 2 !== 0 && i !== data.length-1) return '';
    const cx = padL + slot * i + slot / 2;
    const label = d.label.slice(5) + '月';
    return `<text x="${cx}" y="${H-12}" text-anchor="middle" font-size="10" fill="#aab0b6">${label}</text>`;
  }).join('');
  const grid = [0, 0.5, 1].map(f => {
    const gy = padT + f * (H - padT - padB);
    return `<line x1="${padL}" y1="${gy}" x2="${W-padR}" y2="${gy}" stroke="#eef0f2" stroke-width="1"/>`;
  }).join('');
  const avgLine = showAvg
    ? `<line x1="${padL}" y1="${y(avg)}" x2="${W-padR}" y2="${y(avg)}" stroke="#f2483e" stroke-width="1.5" stroke-dasharray="5 3"/>
       <text x="${W-padR}" y="${y(avg)-5}" text-anchor="end" font-size="11" fill="#f2483e">${num(avg,0)}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}">${grid}${avgLine}${bars}${labels}</svg>`;
}

// 环形图：中心显示总额
function donutChart(items, centerValue) {
  const S = 240, cx = S/2, cy = S/2, r = 82, sw = 26;
  const total = items.reduce((a,b) => a + b.value, 0) || 1;
  let acc = 0;
  const arcs = items.map(it => {
    const frac = it.value / total;
    const dash = frac * 2 * Math.PI * r;
    const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}"
      stroke-width="${sw}" stroke-dasharray="${dash} ${2*Math.PI*r - dash}"
      stroke-dashoffset="${-acc * 2 * Math.PI * r}" transform="rotate(-90 ${cx} ${cy})"/>`;
    acc += frac;
    return el;
  }).join('');
  return `<svg viewBox="0 0 ${S} ${S}" style="max-width:220px;margin:0 auto">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#eaf4ff" stroke-width="${sw}"/>
    ${arcs}
    <text x="${cx}" y="${cy-4}" text-anchor="middle" font-size="34" font-weight="700" fill="#212121">${centerValue}</text>
    <text x="${cx}" y="${cy+24}" text-anchor="middle" font-size="15" fill="#555">费用总计</text>
  </svg>`;
}

function renderCarSettings() {
  $('#cName').value = DATA.car.name || '';
  $('#cModel').value = DATA.car.model || '';
  $('#cPlate').value = DATA.car.plate || '';
  $('#cInitial').value = DATA.car.initialOdometer || 0;
}

// ---------- 统计时间范围切换 ----------
function updatePeriodLabels() {
  $$('[data-period-btn] .period-label').forEach(el => { el.textContent = PERIOD_LABELS[PERIOD]; });
}

let periodTarget = 'stats';
function openPeriodModal(target = 'stats') {
  periodTarget = target;
  const cur = target === 'detail' ? DETAIL_PERIOD : PERIOD;
  $$('.period-opt').forEach(b => b.classList.toggle('selected', b.dataset.period === cur));
  $('#periodModal').classList.remove('hidden');
}

// ---------- 页面切换 ----------
function switchPage(page) {
  currentPage = page;
  $$('.page').forEach(p => p.classList.remove('active'));
  const target = $(`#page-${page}`);
  if (!target) return;
  target.classList.add('active');
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.page === page));
  if (page === 'oil') renderOil();
  if (page === 'fee') renderFee();
  if (page === 'records') renderRecords();
  window.scrollTo(0, 0);
}

// ---------- 记录表单 ----------
function setChoice(name, value) {
  $$(`.choice-btn[data-name="${name}"]`).forEach(b =>
    b.classList.toggle('selected', b.dataset.value === String(value)));
}
function getChoice(name) {
  const b = $(`.choice-btn[data-name="${name}"].selected`);
  return b ? b.dataset.value : 'false';
}
function updateFullWarn() {
  const warn = $('#fillWarn');
  if (warn) warn.classList.toggle('hidden', getChoice('fullTank') !== 'true');
}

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
    setChoice('fullTank', record.fullTank === true ? 'true' : 'false');
    setChoice('lightOn', record.lightOn === true ? 'true' : 'false');
    setChoice('prevMissed', record.prevMissed === true ? 'true' : 'false');
    updateCalcPreview();
  } else {
    $('#recordId').value = '';
    $('#fDate').value = new Date().toISOString().slice(0, 10);
    const sorted = sortedRecords();
    if (sorted.length) $('#fOdometer').value = Number(sorted[0].odometer) || '';
    // APP 默认：没加满 / 没有亮 / 记录了
    setChoice('fullTank', 'false');
    setChoice('lightOn', 'false');
    setChoice('prevMissed', 'false');
    $('#calcPreview').textContent = '填完加油量和单价后自动计算';
  }
  updateFullWarn();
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
  const old = id ? DATA.records.find(r => r.id === id) : null;
  const rec = {
    id: id || uid(),
    date: $('#fDate').value,
    odometer: Number($('#fOdometer').value),
    liters: Number($('#fLiters').value),
    price: Number($('#fPrice').value),
    amount: Number($('#fAmount').value) || Number($('#fLiters').value) * Number($('#fPrice').value),
    paid: Number($('#fPaid').value) || Number($('#fAmount').value) || Number($('#fLiters').value) * Number($('#fPrice').value),
    fullTank: getChoice('fullTank') === 'true',
    lightOn: getChoice('lightOn') === 'true',
    prevMissed: getChoice('prevMissed') === 'true',
    remark: $('#fRemark').value.trim(),
  };
  // 编辑时保留导入数据自带的官方油耗值，避免被重算覆盖
  if (old && old.cspt && old.cspt > 0) rec.cspt = old.cspt;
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

  // 统计范围切换（仿 APP：请选择 → 三个月/半年/一年/全部）
  $$('[data-period-btn]').forEach(b => b.addEventListener('click', () => openPeriodModal('stats')));
  const detailFilterBtn = $('#detailFilterBtn');
  if (detailFilterBtn) detailFilterBtn.addEventListener('click', () => openPeriodModal('detail'));
  $$('.period-opt').forEach(b => b.addEventListener('click', () => {
    $$('.period-opt').forEach(x => x.classList.remove('selected'));
    b.classList.add('selected');
  }));
  $('#periodConfirm').addEventListener('click', () => {
    const sel = $('.period-opt.selected');
    const val = sel ? sel.dataset.period : '1y';
    closeModal('periodModal');
    if (periodTarget === 'detail') {
      DETAIL_PERIOD = val;
      renderRecords();
      toast('详单筛选：' + PERIOD_LABELS[DETAIL_PERIOD]);
    } else {
      PERIOD = val;
      updatePeriodLabels();
      renderOil();
      renderFee();
      toast('统计范围：' + PERIOD_LABELS[PERIOD]);
    }
  });

  // 详单页顶部按钮
  $('#viewAllBtn').addEventListener('click', () => switchPage('records'));
  const detailBack = $('#detailBackBtn');
  if (detailBack) detailBack.addEventListener('click', () => switchPage('oil'));
  const detailCollapse = $('#detailCollapseBtn');
  if (detailCollapse) detailCollapse.addEventListener('click', () => {
    $('#detailSumGrid').classList.toggle('collapsed');
    detailCollapse.classList.toggle('collapsed');
  });
  const detailAdd = $('#detailAddBtn');
  if (detailAdd) detailAdd.addEventListener('click', () => openRecordModal());
  // 车辆切换 / 详单 / 分享等入口
  const openCar = () => { renderCarSettings(); $('#carModal').classList.remove('hidden'); };
  ['#carSwitchBtn', '#feeCarSwitchBtn', '#carSettingsBtn', '#detailCarBtn'].forEach(sel => {
    const el = $(sel); if (el) el.addEventListener('click', openCar);
  });
  const feeDetailBtn = $('#feeDetailBtn');
  if (feeDetailBtn) feeDetailBtn.addEventListener('click', () => switchPage('records'));
  const shareEl = $('#shareBtn');
  if (shareEl) shareEl.addEventListener('click', () => {
    if (navigator.share) navigator.share({ title: '小猪油耗', url: location.href }).catch(()=>{});
    else { navigator.clipboard?.writeText(location.href); toast('链接已复制'); }
  });
  $('#logoutBtn').addEventListener('click', doLogout);
  $('#exportBtn').addEventListener('click', exportData);
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', e => {
    if (e.target.files[0]) importData(e.target.files[0]);
    e.target.value = '';
  });
  $('#changePwdHint').addEventListener('click', () => alert('访问密码在 Cloudflare 项目的环境变量 SITE_PASSWORD 中设置，修改后需重新部署。'));

  $$('[data-close]').forEach(el => el.addEventListener('click', () => closeModal(el.dataset.close)));

  $('#recordForm').addEventListener('submit', saveRecord);
  $('#deleteRecordBtn').addEventListener('click', deleteRecord);
  $('#fLiters').addEventListener('input', updateCalcPreview);
  $('#fPrice').addEventListener('input', updateCalcPreview);

  // 加满 / 亮灯 / 上次是否记录：胶囊二选一
  $$('.choice-btn').forEach(btn => btn.addEventListener('click', () => {
    $$(`.choice-btn[data-name="${btn.dataset.name}"]`).forEach(x => x.classList.remove('selected'));
    btn.classList.add('selected');
    if (btn.dataset.name === 'fullTank') updateFullWarn();
  }));
  // 帮助问号：APP 官方说明
  const HELP = {
    full: '「油箱加满」表示本次加油后的状态。加油至跳枪时即可勾选；为凑整金额少量补油，通常只会带来很小的误差。勾选后需连续两次都加满，才能算出油耗。',
    light: '「油灯亮了」即油量警告灯。加油前警告灯已经亮起时勾选。连续两次都在油灯亮时加油，也能算出油耗。',
    prev: '「上次忘记」仅当本次加油前有一次或多次加油未记录时勾选，例如忘记记录或车辆外借后无法确认加油量。\n\n这三个选项是油耗计算的基础：连续两次加满，或连续两次油灯亮，才能算出油耗。'
  };
  $$('.help-q').forEach(el => el.addEventListener('click', () => {
    alert(HELP[el.dataset.help] || '');
  }));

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
    const item = e.target.closest('.record-item, .tl-card');
    if (!item) return;
    const rec = DATA.records.find(r => r.id === item.dataset.id);
    if (rec) openRecordModal(rec);
  });
}

// ---------- 启动 ----------
bindEvents();
checkSession();
