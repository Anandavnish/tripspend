// TripSpend Phase 1 App Controller
// Clean, plain JavaScript with zero build step or external libraries.

const state = {
  trips: [],
  activeTrip: null,
  expenses: [],
  activeStop: '',
  selectedCategoryId: null,
  selectedPaymentMode: 'UPI',
  pendingPhoto: null, // { dataUrl, size }
  listFilterStop: '__ALL__',
  listSearch: '',
  theme: 'light',

  // Edit expense modal temporary state
  editCategoryId: null,
  editPaymentMode: 'UPI',
  editPhotoState: { mode: 'keep', dataUrl: null, size: 0 }, // 'keep' | 'replace' | 'remove'

  // Category modal temporary state
  editingCategoryIcon: 'misc',

  // Undo delete buffer
  undoTimer: null,
  lastDeleted: null, // { expense, photo }

  // PWA install prompt
  deferredInstallPrompt: null,

  // Navigation & hardware back-button tracking
  currentView: 'viewAdd',
  openModals: [],
  ignoreNextPop: false
};

// ---------- Helpers ----------

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatINR(amount) {
  const num = Number(amount) || 0;
  const hasDecimals = Math.abs(num - Math.round(num)) > 0.001;
  return '₹' + num.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2
  });
}

function todayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nowTimeStr() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function toTimestamp(dateStr, timeStr) {
  const safeTime = timeStr && /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : '12:00';
  const parsed = new Date(`${dateStr}T${safeTime}:00`);
  return Number.isNaN(parsed.getTime()) ? Date.now() : parsed.getTime();
}

function formatDayHeading(dateStr) {
  const today = todayDateStr();
  if (dateStr === today) return 'Today';

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  if (dateStr === yStr) return 'Yesterday';

  const d = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function formatTime12h(timeStr) {
  if (!timeStr || !timeStr.includes(':')) return '';
  const [hStr, mStr] = timeStr.split(':');
  let h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return timeStr;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${mStr} ${ampm}`;
}

function formatTripDates(start, end) {
  if (!start && !end) return 'Dates not set';
  const fmt = (s) => {
    const d = new Date(`${s}T12:00:00`);
    return Number.isNaN(d.getTime())
      ? s
      : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  };
  if (start && end) {
    const d1 = new Date(`${start}T12:00:00`);
    const d2 = new Date(`${end}T12:00:00`);
    const days = Math.round((d2 - d1) / 86400000) + 1;
    const duration = days > 0 ? ` (${days} ${days === 1 ? 'day' : 'days'})` : '';
    return `${fmt(start)} – ${fmt(end)}${duration}`;
  }
  return start ? `From ${fmt(start)}` : `Until ${fmt(end)}`;
}

function sanitizeAmountInput(raw) {
  let clean = raw.replace(/[^0-9.]/g, '');
  const parts = clean.split('.');
  if (parts.length > 2) {
    clean = parts[0] + '.' + parts.slice(1).join('');
  }
  if (parts.length === 2 && parts[1].length > 2) {
    clean = parts[0] + '.' + parts[1].slice(0, 2);
  }
  return clean;
}

function formatFileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

// Compress bill photo in the browser so offline storage & future sync stay lightweight.
function compressImage(file, maxEdge = 1024, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxEdge || height > maxEdge) {
          if (width >= height) {
            height = Math.round((height * maxEdge) / width);
            width = maxEdge;
          } else {
            width = Math.round((width * maxEdge) / height);
            height = maxEdge;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        // Approximate decoded byte length
        const sizeBytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
        resolve({ dataUrl, size: sizeBytes });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Toast / Undo ----------

function showToast(message, options = {}) {
  const container = $('toastContainer');
  container.innerHTML = '';

  const toast = document.createElement('div');
  toast.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  toast.appendChild(span);

  if (options.undoLabel && typeof options.onUndo === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.textContent = options.undoLabel;
    btn.addEventListener('click', () => {
      clearTimeout(state.undoTimer);
      toast.remove();
      options.onUndo();
    });
    toast.appendChild(btn);
  }

  container.appendChild(toast);
  clearTimeout(state.undoTimer);
  state.undoTimer = setTimeout(() => {
    toast.remove();
    if (options.undoLabel) state.lastDeleted = null;
  }, options.duration || 2600);
}

// ---------- Theme ----------

function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  $('themeToggleBtn').innerHTML = state.theme === 'dark' ? getIcon('sun') : getIcon('moon');
  $('manageThemeBtn').textContent = state.theme === 'dark' ? 'Switch to Light' : 'Switch to Dark';
  $('metaThemeColor').setAttribute('content', state.theme === 'dark' ? '#151e1c' : '#0f766e');
}

async function toggleTheme() {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  await DB.setMeta('theme', next);
}

// ---------- Static Icons ----------

function mountStaticIcons() {
  $('headerTripChevron').innerHTML = getIcon('chevronDown');
  $('summaryArrowIcon').innerHTML = getIcon('chevronRight');
  $('photoBtnIcon').innerHTML = getIcon('camera');
  $('searchIcon').innerHTML = getIcon('search');
  $('navAddIcon').innerHTML = getIcon('plusCircle');
  $('navStatsIcon').innerHTML = getIcon('chart');
  $('navListIcon').innerHTML = getIcon('list');
  $('navManageIcon').innerHTML = getIcon('sliders');
  $('exportCsvIcon').innerHTML = getIcon('download');
  $('exportExcelIcon').innerHTML = getIcon('download');
  $('installHeaderIcon').innerHTML = getIcon('download');
}

// ---------- PWA Install Prompt ----------

function isAppInstalled() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIOSDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
}

function updateInstallUI() {
  const headerBtn = $('installHeaderBtn');
  const manageBtn = $('installAppManageBtn');
  const statusText = $('installStatusText');

  if (isAppInstalled()) {
    headerBtn.classList.add('hidden');
    manageBtn.textContent = 'Installed ✓';
    manageBtn.disabled = true;
    statusText.textContent = 'TripSpend is installed on this device.';
    return;
  }

  manageBtn.disabled = false;
  if (state.deferredInstallPrompt) {
    headerBtn.classList.remove('hidden');
    manageBtn.textContent = 'Install app';
    statusText.textContent = 'Add TripSpend to your phone home screen for instant offline access.';
  } else if (isIOSDevice()) {
    headerBtn.classList.add('hidden');
    manageBtn.textContent = 'How to add';
    statusText.textContent = 'On iPhone/iPad: open in Safari, tap Share, then "Add to Home Screen".';
  } else {
    headerBtn.classList.add('hidden');
    manageBtn.textContent = 'Install app';
    statusText.textContent = 'Add TripSpend to your home screen from the browser menu (or tap Install once available).';
  }
}

async function handleInstallClick() {
  if (isAppInstalled()) {
    showToast('Already installed on this device ✓');
    return;
  }
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    updateInstallUI();
    if (outcome === 'accepted') {
      showToast('Installing TripSpend...');
    }
    return;
  }
  if (isIOSDevice()) {
    showToast('Tap Share → Add to Home Screen in Safari', { duration: 4500 });
    return;
  }
  showToast('Open browser menu (⋮) → Install app / Add to Home Screen', { duration: 4500 });
}

// ---------- Navigation, Modals & Hardware Back Button ----------

function switchView(viewId, fromPop = false) {
  const prevView = state.currentView;
  document.querySelectorAll('.view').forEach((el) => {
    el.classList.toggle('active', el.id === viewId);
  });
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewId);
  });
  state.currentView = viewId;

  if (!fromPop && prevView !== viewId) {
    history.pushState({ type: 'view', viewId }, '');
  }

  if (viewId === 'viewList') renderExpenseList();
  if (viewId === 'viewStats') renderStatsView();
  if (viewId === 'viewManage') renderManageView();
  if (viewId === 'viewAdd') {
    renderSummaryStrip();
    renderHomeDonut();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function openModal(id, opts = {}) {
  $(id).classList.remove('hidden');
  state.openModals = state.openModals.filter((m) => m !== id);
  state.openModals.push(id);

  if (opts.replaceHistory) {
    history.replaceState({ type: 'modal', modalId: id }, '');
  } else {
    history.pushState({ type: 'modal', modalId: id }, '');
  }
}

function closeModal(id, opts = {}) {
  const el = $(id);
  if (!el || el.classList.contains('hidden')) return;
  el.classList.add('hidden');
  state.openModals = state.openModals.filter((m) => m !== id);

  if (
    !opts.fromPop &&
    !opts.skipHistory &&
    history.state &&
    history.state.type === 'modal' &&
    history.state.modalId === id
  ) {
    state.ignoreNextPop = true;
    history.back();
  }
}

function openPhotoViewer(dataUrl) {
  $('photoViewerImg').src = dataUrl;
  openModal('photoViewerModal');
}

function handlePopState(event) {
  if (state.ignoreNextPop) {
    state.ignoreNextPop = false;
    return;
  }

  // Priority 1: close the topmost open modal/sheet/photo viewer
  if (state.openModals.length > 0) {
    const topModalId = state.openModals[state.openModals.length - 1];
    closeModal(topModalId, { fromPop: true });
    return;
  }

  // Priority 2: go back to the previous tab/screen
  const targetView =
    event.state && event.state.type === 'view' ? event.state.viewId : null;
  if (targetView) {
    switchView(targetView, true);
    return;
  }

  // Priority 3: fall back to home screen before allowing app exit
  if (state.currentView !== 'viewAdd') {
    switchView('viewAdd', true);
  }
}

// ---------- Data Loading ----------

async function loadTripData() {
  state.trips = await DB.getAllTrips();
  const savedTripId = await DB.getMeta('activeTripId');
  state.activeTrip =
    state.trips.find((t) => t.id === savedTripId) || state.trips[0];

  if (state.activeTrip && state.activeTrip.id !== savedTripId) {
    await DB.setMeta('activeTripId', state.activeTrip.id);
  }

  state.expenses = state.activeTrip
    ? await DB.getExpensesByTrip(state.activeTrip.id)
    : [];

  // Restore last active stop (only if it still exists on the active trip)
  const savedStop = await DB.getMeta('activeStop', '');
  const stops = state.activeTrip ? state.activeTrip.stops || [] : [];
  if (stops.length === 0) {
    state.activeStop = '';
  } else if (stops.includes(savedStop)) {
    state.activeStop = savedStop;
  } else {
    state.activeStop = stops[0];
  }

  // Restore last payment mode
  const savedPay = await DB.getMeta('lastPaymentMode', 'UPI');
  state.selectedPaymentMode = PAYMENT_MODES.includes(savedPay) ? savedPay : 'UPI';

  // Ensure selected category is still valid for this trip
  const cats = state.activeTrip ? state.activeTrip.categories || [] : [];
  if (!cats.some((c) => c.id === state.selectedCategoryId)) {
    state.selectedCategoryId = null;
  }

  // Reset stop filter if invalid
  if (state.listFilterStop !== '__ALL__' && !stops.includes(state.listFilterStop)) {
    state.listFilterStop = '__ALL__';
  }

  renderAll();
}

function renderAll() {
  $('headerTripName').textContent = state.activeTrip ? state.activeTrip.name : 'No trip';
  renderSummaryStrip();
  renderHomeDonut();
  renderStopSelector();
  renderQuickCategories();
  renderQuickPaymentModes();
  renderAutoMetaHint();
  renderStatsView();
  renderExpenseList();
  renderManageView();
  refreshSyncUI();
}

// ---------- Shared Chart Data Builder ----------

function buildCategoryBreakdown() {
  const cats = (state.activeTrip && state.activeTrip.categories) || [];
  const colorMap = new Map();
  cats.forEach((c, idx) => colorMap.set(c.id, getCategoryColor(idx)));

  const grouped = new Map();
  let extraColorIdx = cats.length;

  for (const exp of state.expenses) {
    const key = exp.categoryId || exp.categoryName || 'misc';
    if (!grouped.has(key)) {
      const color = colorMap.get(exp.categoryId) || getCategoryColor(extraColorIdx++);
      grouped.set(key, {
        id: key,
        name: exp.categoryName || 'Misc',
        amount: 0,
        count: 0,
        color
      });
    }
    const row = grouped.get(key);
    row.amount += Number(exp.amount) || 0;
    row.count += 1;
  }

  return Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
}

// ---------- Quick Add Rendering ----------

function renderSummaryStrip() {
  const total = state.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const today = todayDateStr();
  const todayTotal = state.expenses
    .filter((e) => e.date === today)
    .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  $('summaryTripTotal').textContent = formatINR(total);
  $('summaryTodayTotal').textContent = formatINR(todayTotal);

  // Optional mini budget progress bar
  const budget = Number(state.activeTrip && state.activeTrip.budget) || 0;
  const wrap = $('homeBudgetWrap');
  if (budget > 0) {
    wrap.classList.remove('hidden');
    const pct = Math.min(100, (total / budget) * 100);
    const fill = $('homeBudgetFill');
    fill.style.width = `${pct.toFixed(1)}%`;
    fill.classList.toggle('warn', total > budget * 0.8 && total <= budget);
    fill.classList.toggle('over', total > budget);
    const remaining = budget - total;
    $('homeBudgetText').innerHTML =
      remaining >= 0
        ? `<span>${Math.round((total / budget) * 100)}% of ${escapeHtml(formatINR(budget))}</span><span>${escapeHtml(formatINR(remaining))} left</span>`
        : `<span>${Math.round((total / budget) * 100)}% of ${escapeHtml(formatINR(budget))}</span><span class="over-text">${escapeHtml(formatINR(Math.abs(remaining)))} over</span>`;
  } else {
    wrap.classList.add('hidden');
  }
}

function renderHomeDonut() {
  const container = $('homeCategoryDonut');
  if (!container) return;
  const total = state.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const items = buildCategoryBreakdown();
  renderCategoryDonut(container, items, total, {
    size: 176,
    strokeWidth: 22,
    maxLegendChips: 6,
    showValuesInLegend: true,
    emptyText: 'Add your first expense to see the category donut'
  });
}

// ---------- Stats / Dashboard Rendering ----------

function renderStatsView() {
  if (!state.activeTrip) return;

  const total = state.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const dayMap = new Map();
  let biggest = null;

  for (const exp of state.expenses) {
    const amt = Number(exp.amount) || 0;
    const dKey = exp.date || todayDateStr();
    dayMap.set(dKey, (dayMap.get(dKey) || 0) + amt);
    if (!biggest || amt > (Number(biggest.amount) || 0)) {
      biggest = exp;
    }
  }

  const activeDays = dayMap.size;
  const avgPerDay = activeDays > 0 ? total / activeDays : 0;

  // KPI tiles
  $('kpiTotal').textContent = formatINR(total);
  $('kpiAvgDay').textContent = formatINR(Math.round(avgPerDay));
  $('kpiBiggest').textContent = biggest ? formatINR(biggest.amount) : '₹0';
  $('kpiBiggestSub').textContent = biggest
    ? `${biggest.categoryName}${biggest.note ? ' • ' + biggest.note : ''}`
    : '—';
  $('kpiCount').textContent = String(state.expenses.length);
  $('kpiDaysSub').textContent =
    activeDays === 1 ? '1 active day' : `${activeDays} active days`;

  // Budget card
  const budget = Number(state.activeTrip.budget) || 0;
  const budgetBody = $('statsBudgetBody');
  const budgetBtn = $('statsSetBudgetBtn');
  if (budget > 0) {
    budgetBtn.textContent = 'Edit budget';
    const pctRaw = (total / budget) * 100;
    const pctBar = Math.min(100, pctRaw);
    const remaining = budget - total;
    const stateClass = total > budget ? 'over' : total > budget * 0.8 ? 'warn' : '';
    budgetBody.innerHTML = `
      <div class="stats-budget-numbers">
        <span class="stats-budget-main">${escapeHtml(formatINR(total))} <span class="kpi-sub">of ${escapeHtml(formatINR(budget))}</span></span>
        <span class="stats-budget-sub ${remaining < 0 ? 'over' : ''}">${
          remaining >= 0
            ? `${escapeHtml(formatINR(remaining))} left`
            : `${escapeHtml(formatINR(Math.abs(remaining)))} over`
        }</span>
      </div>
      <div class="budget-track lg">
        <div class="budget-fill ${stateClass}" style="width:${pctBar.toFixed(1)}%;"></div>
      </div>
      <div class="budget-meta-line" style="margin-top:6px;">
        <span>${Math.round(pctRaw)}% used</span>
        <span>${activeDays > 0 ? `Pace: ${escapeHtml(formatINR(Math.round(avgPerDay)))}/day` : 'No expenses yet'}</span>
      </div>
    `;
  } else {
    budgetBtn.textContent = 'Set budget';
    budgetBody.innerHTML =
      '<p class="chart-empty" style="padding:4px 0;">Optional: set a total trip budget to track how much is left.</p>';
  }

  // Category Donut + Horizontal Breakdown
  const catItems = buildCategoryBreakdown();
  renderCategoryDonut($('statsCategoryDonut'), catItems, total, {
    size: 196,
    strokeWidth: 24,
    maxLegendChips: 8,
    showValuesInLegend: true,
    emptyText: 'No category expenses yet'
  });
  renderHorizontalBreakdown(
    $('statsCategoryBars'),
    catItems,
    total,
    'Category details appear after your first expense.'
  );

  // Daily Bar Chart (oldest -> newest)
  const dailyData = Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateStr, amount]) => {
      const d = new Date(`${dateStr}T12:00:00`);
      const label = Number.isNaN(d.getTime())
        ? dateStr
        : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      return { date: dateStr, label, amount };
    });
  renderDailyBarChart($('statsDailyBars'), dailyData);

  // Stop / City Breakdown
  const hasStopsConfigured = (state.activeTrip.stops || []).length > 0;
  const stopMap = new Map();
  for (const exp of state.expenses) {
    const k = exp.stop || 'No stop';
    if (!stopMap.has(k)) stopMap.set(k, { name: k, amount: 0, count: 0 });
    const row = stopMap.get(k);
    row.amount += Number(exp.amount) || 0;
    row.count += 1;
  }
  const hasTaggedExpenses = Array.from(stopMap.keys()).some((k) => k !== 'No stop');
  $('statsStopsCard').classList.toggle('hidden', !hasStopsConfigured && !hasTaggedExpenses);
  renderHorizontalBreakdown(
    $('statsStopsBars'),
    Array.from(stopMap.values()),
    total,
    'No stop data yet.'
  );

  // Payment Mode Breakdown
  const payColors = { UPI: '#0f766e', Cash: '#d97706', Card: '#2563eb' };
  const payMap = new Map();
  for (const exp of state.expenses) {
    const k = exp.paymentMode || 'UPI';
    if (!payMap.has(k)) {
      payMap.set(k, { name: k, amount: 0, count: 0, color: payColors[k] || '#475569' });
    }
    const row = payMap.get(k);
    row.amount += Number(exp.amount) || 0;
    row.count += 1;
  }
  renderHorizontalBreakdown(
    $('statsPaymentBars'),
    Array.from(payMap.values()),
    total,
    'No payment data yet.'
  );
}

function renderStopSelector() {
  const row = $('stopSelectorRow');
  const stops = (state.activeTrip && state.activeTrip.stops) || [];
  if (stops.length === 0) {
    row.classList.add('hidden');
    row.innerHTML = '';
    return;
  }
  row.classList.remove('hidden');
  row.innerHTML = stops
    .map(
      (stop) => `
      <button
        type="button"
        class="stop-chip ${stop === state.activeStop ? 'active' : ''}"
        data-stop="${escapeHtml(stop)}"
      >${escapeHtml(stop)}</button>
    `
    )
    .join('');

  row.querySelectorAll('.stop-chip').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeStop = btn.dataset.stop;
      await DB.setMeta('activeStop', state.activeStop);
      renderStopSelector();
      renderAutoMetaHint();
    });
  });
}

function renderQuickCategories() {
  const grid = $('quickCategoryGrid');
  const cats = (state.activeTrip && state.activeTrip.categories) || [];
  grid.innerHTML = cats
    .map(
      (cat) => `
      <button
        type="button"
        class="cat-btn ${cat.id === state.selectedCategoryId ? 'active' : ''}"
        data-cat-id="${escapeHtml(cat.id)}"
        role="radio"
        aria-checked="${cat.id === state.selectedCategoryId}"
      >
        <span class="cat-icon">${getIcon(cat.icon)}</span>
        <span class="cat-label">${escapeHtml(cat.name)}</span>
      </button>
    `
    )
    .join('');

  grid.querySelectorAll('.cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedCategoryId = btn.dataset.catId;
      renderQuickCategories();
    });
  });
}

function renderQuickPaymentModes() {
  const row = $('quickPaymentRow');
  row.innerHTML = PAYMENT_MODES.map(
    (mode) => `
      <button
        type="button"
        class="pay-btn ${mode === state.selectedPaymentMode ? 'active' : ''}"
        data-mode="${escapeHtml(mode)}"
        role="radio"
        aria-checked="${mode === state.selectedPaymentMode}"
      >${escapeHtml(mode)}</button>
    `
  ).join('');

  row.querySelectorAll('.pay-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.selectedPaymentMode = btn.dataset.mode;
      await DB.setMeta('lastPaymentMode', state.selectedPaymentMode);
      renderQuickPaymentModes();
    });
  });
}

function renderPendingPhoto() {
  const bar = $('photoPreviewBar');
  const btn = $('photoAttachBtn');
  if (state.pendingPhoto) {
    bar.classList.remove('hidden');
    $('photoPreviewImg').src = state.pendingPhoto.dataUrl;
    $('photoPreviewMeta').textContent = `Bill attached (${formatFileSize(state.pendingPhoto.size)})`;
    btn.classList.add('has-photo');
    $('photoBtnLabel').textContent = '1 Bill';
  } else {
    bar.classList.add('hidden');
    $('photoPreviewImg').removeAttribute('src');
    btn.classList.remove('has-photo');
    $('photoBtnLabel').textContent = 'Bill';
  }
}

function renderAutoMetaHint() {
  const parts = ['Auto-tags current date & time'];
  if (state.activeStop) parts.push(state.activeStop);
  $('autoMetaHint').textContent = parts.join(' • ');
}

async function handleSaveExpense() {
  const amountVal = parseFloat($('amountInput').value);
  if (!amountVal || amountVal <= 0) {
    showToast('Enter an amount first');
    $('amountInput').focus();
    return;
  }

  const cats = (state.activeTrip && state.activeTrip.categories) || [];
  const category = cats.find((c) => c.id === state.selectedCategoryId);
  if (!category) {
    showToast('Tap a category to save');
    return;
  }

  const date = todayDateStr();
  const time = nowTimeStr();
  const expense = {
    id: generateId('exp'),
    tripId: state.activeTrip.id,
    amount: Math.round(amountVal * 100) / 100,
    categoryId: category.id,
    categoryName: category.name,
    categoryIcon: category.icon,
    paymentMode: state.selectedPaymentMode,
    stop: state.activeStop || '',
    note: $('noteInput').value.trim(),
    date,
    time,
    timestamp: toTimestamp(date, time),
    hasPhoto: Boolean(state.pendingPhoto)
  };

  await DB.saveExpense(expense);
  if (state.pendingPhoto) {
    await DB.savePhoto(expense.id, state.pendingPhoto.dataUrl, state.pendingPhoto.size);
  }

  state.expenses.unshift(expense);
  state.expenses.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  // Reset form for next quick entry (keep activeStop and paymentMode!)
  $('amountInput').value = '';
  $('amountClearBtn').classList.add('hidden');
  $('noteInput').value = '';
  state.selectedCategoryId = null;
  state.pendingPhoto = null;
  $('photoInput').value = '';

  renderSummaryStrip();
  renderHomeDonut();
  renderQuickCategories();
  renderPendingPhoto();
  triggerQuietSync();

  // Tactile confirmation on the Save button
  const saveBtn = $('saveExpenseBtn');
  saveBtn.textContent = `Saved ${formatINR(expense.amount)} ✓`;
  saveBtn.classList.add('saved');
  if (navigator.vibrate) navigator.vibrate(25);

  setTimeout(() => {
    saveBtn.textContent = 'Save Expense';
    saveBtn.classList.remove('saved');
  }, 1100);
}

// ---------- Expense List Rendering & Swipe ----------

function renderExpenseList() {
  const filterRow = $('listFilterRow');
  const stops = (state.activeTrip && state.activeTrip.stops) || [];

  if (stops.length > 0) {
    const chips = [
      { value: '__ALL__', label: 'All' },
      ...stops.map((s) => ({ value: s, label: s }))
    ];
    filterRow.innerHTML = chips
      .map(
        (c) => `
        <button
          type="button"
          class="filter-chip ${state.listFilterStop === c.value ? 'active' : ''}"
          data-filter-stop="${escapeHtml(c.value)}"
        >${escapeHtml(c.label)}</button>
      `
      )
      .join('');
    filterRow.querySelectorAll('.filter-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.listFilterStop = btn.dataset.filterStop;
        renderExpenseList();
      });
    });
  } else {
    filterRow.innerHTML = '';
  }

  const query = state.listSearch.trim().toLowerCase();
  const filtered = state.expenses.filter((e) => {
    if (state.listFilterStop !== '__ALL__' && e.stop !== state.listFilterStop) {
      return false;
    }
    if (!query) return true;
    return (
      (e.note || '').toLowerCase().includes(query) ||
      (e.categoryName || '').toLowerCase().includes(query) ||
      (e.stop || '').toLowerCase().includes(query) ||
      (e.paymentMode || '').toLowerCase().includes(query)
    );
  });

  const filteredSum = filtered.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  $('listSummaryLine').textContent =
    filtered.length > 0
      ? `${filtered.length} ${filtered.length === 1 ? 'expense' : 'expenses'} • ${formatINR(filteredSum)}`
      : '';

  const container = $('expenseListContainer');
  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <strong>${state.expenses.length === 0 ? 'No expenses yet' : 'No matching expenses'}</strong>
        <span>${state.expenses.length === 0 ? 'Add your first expense from the Add tab.' : 'Try clearing the search or stop filter.'}</span>
      </div>
    `;
    return;
  }

  // Group by date string (newest date first)
  const groups = new Map();
  for (const exp of filtered) {
    const key = exp.date || todayDateStr();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(exp);
  }

  const sortedDates = Array.from(groups.keys()).sort((a, b) => b.localeCompare(a));

  container.innerHTML = sortedDates
    .map((dateStr) => {
      const items = groups.get(dateStr);
      const dayTotal = items.reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const rowsHtml = items
        .map((exp) => {
          const title = exp.note ? exp.note : exp.categoryName;
          const subtitleParts = [];
          if (exp.note) subtitleParts.push(`<span>${escapeHtml(exp.categoryName)}</span>`);
          if (exp.stop) subtitleParts.push(`<span class="exp-badge">${escapeHtml(exp.stop)}</span>`);
          subtitleParts.push(`<span class="exp-badge">${escapeHtml(exp.paymentMode || 'UPI')}</span>`);
          subtitleParts.push(`<span>${escapeHtml(formatTime12h(exp.time))}</span>`);
          if (exp.hasPhoto) {
            subtitleParts.push(`<span class="exp-photo-dot" title="Bill attached">${getIcon('image')}</span>`);
          }

          return `
            <div class="expense-swipe-wrap" data-exp-id="${escapeHtml(exp.id)}">
              <button type="button" class="swipe-delete-bg" data-delete-id="${escapeHtml(exp.id)}">Delete</button>
              <div class="expense-row" data-edit-id="${escapeHtml(exp.id)}">
                <div class="exp-icon-badge">${getIcon(exp.categoryIcon)}</div>
                <div class="exp-main">
                  <div class="exp-title">${escapeHtml(title)}</div>
                  <div class="exp-meta">${subtitleParts.join('')}</div>
                </div>
                <div class="exp-amount">${escapeHtml(formatINR(exp.amount))}</div>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <div class="day-group">
          <div class="day-header">
            <span class="day-title">${escapeHtml(formatDayHeading(dateStr))}</span>
            <span class="day-total">${escapeHtml(formatINR(dayTotal))}</span>
          </div>
          <div class="day-items">${rowsHtml}</div>
        </div>
      `;
    })
    .join('');

  attachSwipeAndTapHandlers(container);
}

function attachSwipeAndTapHandlers(container) {
  let openRow = null;

  const closeOpenRow = () => {
    if (openRow) {
      openRow.style.transform = 'translateX(0)';
      openRow = null;
    }
  };

  container.querySelectorAll('.swipe-delete-bg').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteExpenseWithUndo(btn.dataset.deleteId);
    });
  });

  container.querySelectorAll('.expense-row').forEach((row) => {
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let dragging = false;
    let moved = false;

    row.addEventListener('touchstart', (e) => {
      if (openRow && openRow !== row) closeOpenRow();
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      currentX = 0;
      dragging = true;
      moved = false;
    }, { passive: true });

    row.addEventListener('touchmove', (e) => {
      if (!dragging) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      // Ignore vertical scroll gestures
      if (!moved && Math.abs(dy) > Math.abs(dx)) {
        dragging = false;
        return;
      }

      if (Math.abs(dx) > 6) moved = true;
      if (dx < 0) {
        row.classList.add('swiping');
        currentX = Math.max(-96, dx);
        row.style.transform = `translateX(${currentX}px)`;
      }
    }, { passive: true });

    row.addEventListener('touchend', () => {
      row.classList.remove('swiping');
      dragging = false;
      if (currentX < -48) {
        row.style.transform = 'translateX(-84px)';
        openRow = row;
      } else {
        row.style.transform = 'translateX(0)';
        if (openRow === row) openRow = null;
      }
    });

    row.addEventListener('click', () => {
      if (moved) {
        moved = false;
        return;
      }
      if (openRow === row) {
        closeOpenRow();
        return;
      }
      openEditExpenseModal(row.dataset.editId);
    });
  });
}

async function deleteExpenseWithUndo(expenseId) {
  const index = state.expenses.findIndex((e) => e.id === expenseId);
  if (index === -1) return;

  const expense = state.expenses[index];
  const photo = expense.hasPhoto ? await DB.getPhoto(expense.id) : null;

  await DB.deleteExpense(expense.id);
  if (photo) await DB.deletePhoto(expense.id);
  if (state.activeTrip && state.activeTrip.tripCode) {
    await SyncService.queueDeletion(expense.id, state.activeTrip.tripCode);
  }

  state.expenses.splice(index, 1);
  state.lastDeleted = { expense, photo };

  renderSummaryStrip();
  renderHomeDonut();
  renderStatsView();
  renderExpenseList();
  triggerQuietSync();

  showToast(`Deleted ${formatINR(expense.amount)}`, {
    undoLabel: 'Undo',
    duration: 5000,
    onUndo: async () => {
      if (!state.lastDeleted) return;
      const { expense: restored, photo: restoredPhoto } = state.lastDeleted;
      state.lastDeleted = null;
      await SyncService.removePendingDeletion(restored.id);
      await DB.saveExpense(restored);
      if (restoredPhoto) {
        await DB.savePhoto(restored.id, restoredPhoto.dataUrl, restoredPhoto.size);
      }
      state.expenses.push(restored);
      state.expenses.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      renderSummaryStrip();
      renderHomeDonut();
      renderStatsView();
      renderExpenseList();
      triggerQuietSync();
      showToast('Expense restored');
    }
  });
}

// ---------- Edit Expense Modal ----------

async function openEditExpenseModal(expenseId) {
  const exp = state.expenses.find((e) => e.id === expenseId);
  if (!exp) return;

  $('editExpenseId').value = exp.id;
  $('editAmountInput').value = String(exp.amount);
  $('editDateInput').value = exp.date || todayDateStr();
  $('editTimeInput').value = exp.time || nowTimeStr();
  $('editNoteInput').value = exp.note || '';

  state.editCategoryId = exp.categoryId;
  state.editPaymentMode = exp.paymentMode || 'UPI';
  state.editPhotoState = { mode: 'keep', dataUrl: null, size: 0 };

  renderEditCategoryGrid(exp);
  renderEditPaymentModes();

  const stops = (state.activeTrip && state.activeTrip.stops) || [];
  const stopGroup = $('editStopGroup');
  const stopSelect = $('editStopSelect');
  if (stops.length > 0 || exp.stop) {
    stopGroup.classList.remove('hidden');
    const options = Array.from(new Set(['', ...stops, ...(exp.stop ? [exp.stop] : [])]));
    stopSelect.innerHTML = options
      .map(
        (s) =>
          `<option value="${escapeHtml(s)}" ${s === exp.stop ? 'selected' : ''}>${
            s ? escapeHtml(s) : 'None'
          }</option>`
      )
      .join('');
  } else {
    stopGroup.classList.add('hidden');
  }

  // Load existing photo if present
  let existingPhoto = null;
  if (exp.hasPhoto) {
    existingPhoto = await DB.getPhoto(exp.id);
    if (existingPhoto) {
      state.editPhotoState = {
        mode: 'keep',
        dataUrl: existingPhoto.dataUrl,
        size: existingPhoto.size
      };
    }
  }
  renderEditPhotoArea();
  openModal('editExpenseModal');
}

function renderEditCategoryGrid(fallbackExp) {
  const grid = $('editCategoryGrid');
  const cats = [...((state.activeTrip && state.activeTrip.categories) || [])];

  // If the expense's old category was later removed, include it so editing stays faithful
  if (
    fallbackExp &&
    !cats.some((c) => c.id === fallbackExp.categoryId)
  ) {
    cats.push({
      id: fallbackExp.categoryId,
      name: fallbackExp.categoryName,
      icon: fallbackExp.categoryIcon
    });
  }

  grid.innerHTML = cats
    .map(
      (cat) => `
      <button
        type="button"
        class="mini-cat-btn ${cat.id === state.editCategoryId ? 'active' : ''}"
        data-edit-cat="${escapeHtml(cat.id)}"
      >
        ${getIcon(cat.icon)}
        <span>${escapeHtml(cat.name)}</span>
      </button>
    `
    )
    .join('');

  grid.querySelectorAll('.mini-cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editCategoryId = btn.dataset.editCat;
      renderEditCategoryGrid(fallbackExp);
    });
  });
}

function renderEditPaymentModes() {
  const row = $('editPaymentRow');
  row.innerHTML = PAYMENT_MODES.map(
    (mode) => `
      <button
        type="button"
        class="pay-btn ${mode === state.editPaymentMode ? 'active' : ''}"
        data-edit-pay="${escapeHtml(mode)}"
      >${escapeHtml(mode)}</button>
    `
  ).join('');

  row.querySelectorAll('.pay-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editPaymentMode = btn.dataset.editPay;
      renderEditPaymentModes();
    });
  });
}

function renderEditPhotoArea() {
  const area = $('editPhotoArea');
  const hasVisiblePhoto =
    state.editPhotoState.mode !== 'remove' && Boolean(state.editPhotoState.dataUrl);

  if (hasVisiblePhoto) {
    area.innerHTML = `
      <img src="${state.editPhotoState.dataUrl}" class="edit-photo-thumb" id="editPhotoThumb" alt="Bill photo">
      <button type="button" class="btn-small-secondary" id="editPhotoReplaceBtn">Replace</button>
      <button type="button" class="photo-remove-btn" id="editPhotoRemoveBtn">Remove</button>
    `;
    $('editPhotoThumb').addEventListener('click', () =>
      openPhotoViewer(state.editPhotoState.dataUrl)
    );
    $('editPhotoReplaceBtn').addEventListener('click', () => $('editPhotoInput').click());
    $('editPhotoRemoveBtn').addEventListener('click', () => {
      state.editPhotoState = { mode: 'remove', dataUrl: null, size: 0 };
      renderEditPhotoArea();
    });
  } else {
    area.innerHTML = `
      <button type="button" class="btn-small-secondary" id="editPhotoAddBtn">+ Attach bill photo</button>
    `;
    $('editPhotoAddBtn').addEventListener('click', () => $('editPhotoInput').click());
  }
}

async function handleEditExpenseSubmit(e) {
  e.preventDefault();
  const id = $('editExpenseId').value;
  const exp = state.expenses.find((item) => item.id === id);
  if (!exp) return;

  const amountVal = parseFloat($('editAmountInput').value);
  if (!amountVal || amountVal <= 0) {
    showToast('Enter a valid amount');
    return;
  }

  const cats = (state.activeTrip && state.activeTrip.categories) || [];
  const cat = cats.find((c) => c.id === state.editCategoryId);

  const date = $('editDateInput').value || todayDateStr();
  const time = $('editTimeInput').value || nowTimeStr();

  const updated = {
    ...exp,
    amount: Math.round(amountVal * 100) / 100,
    categoryId: cat ? cat.id : exp.categoryId,
    categoryName: cat ? cat.name : exp.categoryName,
    categoryIcon: cat ? cat.icon : exp.categoryIcon,
    paymentMode: state.editPaymentMode,
    stop: $('editStopGroup').classList.contains('hidden') ? '' : $('editStopSelect').value,
    date,
    time,
    timestamp: toTimestamp(date, time),
    note: $('editNoteInput').value.trim(),
    hasPhoto:
      state.editPhotoState.mode === 'remove'
        ? false
        : Boolean(state.editPhotoState.dataUrl)
  };

  await DB.saveExpense(updated);

  if (state.editPhotoState.mode === 'replace' && state.editPhotoState.dataUrl) {
    updated.photoPath = null; // Force re-upload of replaced receipt on next sync
    await DB.savePhoto(updated.id, state.editPhotoState.dataUrl, state.editPhotoState.size);
  } else if (state.editPhotoState.mode === 'remove') {
    updated.photoPath = null;
    await DB.deletePhoto(updated.id);
  }

  await DB.saveExpense(updated);

  const idx = state.expenses.findIndex((item) => item.id === id);
  state.expenses[idx] = updated;
  state.expenses.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  closeModal('editExpenseModal');
  renderSummaryStrip();
  renderHomeDonut();
  renderStatsView();
  renderExpenseList();
  triggerQuietSync();
  showToast('Expense updated');
}

// ---------- Manage View (Trips, Stops, Categories) ----------

function renderManageView() {
  if (!state.activeTrip) return;

  // Trips list
  const tripList = $('tripListContainer');
  tripList.innerHTML = state.trips
    .map(
      (trip) => `
      <div class="trip-item ${trip.id === state.activeTrip.id ? 'active' : ''}">
        <div class="trip-item-info" data-switch-trip="${escapeHtml(trip.id)}">
          <div class="trip-item-name">${escapeHtml(trip.name)}</div>
          <div class="trip-item-meta">${escapeHtml(formatTripDates(trip.startDate, trip.endDate))}</div>
        </div>
        <button type="button" class="btn-small-secondary" data-edit-trip="${escapeHtml(trip.id)}">Edit</button>
      </div>
    `
    )
    .join('');

  tripList.querySelectorAll('[data-switch-trip]').forEach((el) => {
    el.addEventListener('click', () => selectTrip(el.dataset.switchTrip));
  });
  tripList.querySelectorAll('[data-edit-trip]').forEach((btn) => {
    btn.addEventListener('click', () => openTripModal(btn.dataset.editTrip));
  });

  // Stops list
  const stopsContainer = $('manageStopsList');
  const stops = state.activeTrip.stops || [];
  if (stops.length === 0) {
    stopsContainer.innerHTML =
      '<span class="card-subtitle">No stops set (Quick-Add stays extra minimal).</span>';
  } else {
    stopsContainer.innerHTML = stops
      .map(
        (stop) => `
        <span class="chip-removable">
          <span>${escapeHtml(stop)}</span>
          <button type="button" class="chip-remove-x" data-remove-stop="${escapeHtml(stop)}" aria-label="Remove ${escapeHtml(stop)}">×</button>
        </span>
      `
      )
      .join('');

    stopsContainer.querySelectorAll('[data-remove-stop]').forEach((btn) => {
      btn.addEventListener('click', () => removeStop(btn.dataset.removeStop));
    });
  }

  // Categories list
  const catList = $('manageCategoriesList');
  const cats = state.activeTrip.categories || [];
  catList.innerHTML = cats
    .map(
      (cat) => `
      <button type="button" class="manage-cat-item" data-manage-cat="${escapeHtml(cat.id)}">
        <span class="manage-cat-icon">${getIcon(cat.icon)}</span>
        <span>${escapeHtml(cat.name)}</span>
      </button>
    `
    )
    .join('');

  catList.querySelectorAll('[data-manage-cat]').forEach((btn) => {
    btn.addEventListener('click', () => openCategoryModal(btn.dataset.manageCat));
  });

  // Trip Code display
  $('manageTripCode').textContent = state.activeTrip.tripCode || '------';
}

// ---------- Cloud Sync UI Helpers ----------

async function refreshSyncUI() {
  const cfg = await SyncService.getConfig();
  const pill = $('headerSyncPill');
  const dot = $('headerSyncDot');
  const label = $('headerSyncLabel');
  const statusText = $('syncStatusText');

  if (cfg) {
    $('supabaseUrlInput').value = cfg.url;
    $('supabaseKeyInput').value = cfg.anonKey;
    pill.classList.remove('hidden');
    if (!navigator.onLine) {
      dot.className = 'sync-dot offline';
      label.textContent = 'Offline';
      statusText.textContent = 'Offline — new expenses are saved locally and sync when online.';
    } else {
      const last = await DB.getMeta('lastSyncedAt', 0);
      dot.className = 'sync-dot';
      label.textContent = 'Synced';
      statusText.textContent = last
        ? `Connected • Last synced ${new Date(last).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`
        : 'Connected • Ready to sync.';
    }
  } else {
    pill.classList.add('hidden');
    statusText.textContent = 'Local-only right now. Add Supabase to sync across phones.';
  }
}

async function runManualSync(silent = false) {
  if (!state.activeTrip) return;
  const cfg = await SyncService.getConfig();
  if (!cfg) {
    if (!silent) {
      $('supabaseConfigDetails').open = true;
      showToast('Add your Supabase URL & key first');
    }
    return;
  }

  const dot = $('headerSyncDot');
  const label = $('headerSyncLabel');
  dot.className = 'sync-dot syncing';
  label.textContent = 'Syncing';

  try {
    const res = await SyncService.syncTrip(state.activeTrip);
    if (res.skipped) {
      await refreshSyncUI();
      if (!silent && res.reason === 'offline') showToast('You are offline');
      return;
    }
    await loadTripData();
    if (!silent) {
      const totalChanges = (res.pulled || 0) + (res.pushed || 0) + (res.deleted || 0);
      showToast(totalChanges > 0 ? `Synced (${res.pushed}↑ ${res.pulled}↓)` : 'Already up to date ✓');
    }
  } catch (err) {
    dot.className = 'sync-dot error';
    label.textContent = 'Error';
    $('syncStatusText').textContent = `Sync failed: ${err.message}`;
    if (!silent) showToast('Sync failed — check Supabase settings');
  }
}

function triggerQuietSync() {
  SyncService.getConfig().then((cfg) => {
    if (cfg && navigator.onLine) runManualSync(true);
  });
}

async function selectTrip(tripId) {
  if (!tripId || (state.activeTrip && state.activeTrip.id === tripId)) {
    closeModal('tripSwitchModal');
    return;
  }
  await DB.setMeta('activeTripId', tripId);
  state.listFilterStop = '__ALL__';
  closeModal('tripSwitchModal');
  await loadTripData();
  showToast(`Switched to ${state.activeTrip.name}`);
}

function openTripSwitcher() {
  const list = $('tripSwitchList');
  list.innerHTML = state.trips
    .map(
      (trip) => `
      <div class="trip-item ${trip.id === state.activeTrip.id ? 'active' : ''}">
        <div class="trip-item-info" data-modal-switch="${escapeHtml(trip.id)}">
          <div class="trip-item-name">${escapeHtml(trip.name)}</div>
          <div class="trip-item-meta">${escapeHtml(formatTripDates(trip.startDate, trip.endDate))}</div>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-modal-switch]').forEach((el) => {
    el.addEventListener('click', () => selectTrip(el.dataset.modalSwitch));
  });

  openModal('tripSwitchModal');
}

function openTripModal(tripId = null, focusBudget = false, opts = {}) {
  const isEdit = Boolean(tripId);
  const trip = isEdit ? state.trips.find((t) => t.id === tripId) : null;

  $('tripModalTitle').textContent = isEdit ? 'Edit trip' : 'New trip';
  $('tripFormId').value = trip ? trip.id : '';
  $('tripNameInput').value = trip ? trip.name : '';
  $('tripStartInput').value = trip ? trip.startDate || '' : '';
  $('tripEndInput').value = trip ? trip.endDate || '' : '';
  $('tripBudgetInput').value = trip && Number(trip.budget) > 0 ? String(trip.budget) : '';
  $('tripStopsInput').value = trip ? (trip.stops || []).join(', ') : '';

  $('deleteTripBtn').classList.toggle('hidden', !isEdit || state.trips.length <= 1);
  openModal('tripModal', opts);
  if (focusBudget) {
    setTimeout(() => $('tripBudgetInput').focus(), 100);
  }
}

async function handleTripFormSubmit(e) {
  e.preventDefault();
  const id = $('tripFormId').value;
  const name = $('tripNameInput').value.trim();
  if (!name) return;

  const startDate = $('tripStartInput').value;
  const endDate = $('tripEndInput').value;
  const budgetRaw = parseFloat($('tripBudgetInput').value);
  const budget = !Number.isNaN(budgetRaw) && budgetRaw > 0 ? Math.round(budgetRaw * 100) / 100 : 0;
  const stopsRaw = $('tripStopsInput').value;
  const stops = Array.from(
    new Set(
      stopsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  if (id) {
    const existing = state.trips.find((t) => t.id === id);
    if (!existing) return;
    await DB.saveTrip({
      ...existing,
      name,
      startDate,
      endDate,
      budget,
      stops
    });
    closeModal('tripModal');
    await loadTripData();
    triggerQuietSync();
    showToast('Trip updated');
  } else {
    const newTrip = await DB.saveTrip({
      id: generateId('trip'),
      name,
      startDate,
      endDate,
      budget,
      stops,
      categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      tripCode: generateTripCode()
    });
    await DB.setMeta('activeTripId', newTrip.id);
    closeModal('tripModal');
    await loadTripData();
    triggerQuietSync();
    showToast(`Created "${name}"`);
  }
}

async function handleDeleteTrip() {
  const id = $('tripFormId').value;
  if (!id || state.trips.length <= 1) return;
  const trip = state.trips.find((t) => t.id === id);
  if (!trip) return;

  const ok = window.confirm(`Delete "${trip.name}" and all its logged expenses? This cannot be undone.`);
  if (!ok) return;

  await DB.deleteTripAndData(id);
  closeModal('tripModal');
  await loadTripData();
  showToast('Trip deleted');
}

async function handleAddStop(e) {
  e.preventDefault();
  const input = $('newStopInput');
  const stop = input.value.trim();
  if (!stop || !state.activeTrip) return;

  const stops = state.activeTrip.stops || [];
  if (stops.some((s) => s.toLowerCase() === stop.toLowerCase())) {
    showToast('Stop already exists');
    return;
  }

  state.activeTrip = await DB.saveTrip({
    ...state.activeTrip,
    stops: [...stops, stop]
  });

  if (!state.activeStop) {
    state.activeStop = stop;
    await DB.setMeta('activeStop', stop);
  }

  input.value = '';
  renderAll();
  showToast(`Added "${stop}"`);
}

async function removeStop(stop) {
  if (!state.activeTrip) return;
  const nextStops = (state.activeTrip.stops || []).filter((s) => s !== stop);
  state.activeTrip = await DB.saveTrip({
    ...state.activeTrip,
    stops: nextStops
  });
  if (state.activeStop === stop) {
    state.activeStop = nextStops[0] || '';
    await DB.setMeta('activeStop', state.activeStop);
  }
  if (state.listFilterStop === stop) state.listFilterStop = '__ALL__';
  renderAll();
}

function openCategoryModal(catId = null) {
  const cats = (state.activeTrip && state.activeTrip.categories) || [];
  const existing = catId ? cats.find((c) => c.id === catId) : null;

  $('categoryModalTitle').textContent = existing ? 'Edit category' : 'Add category';
  $('categoryFormId').value = existing ? existing.id : '';
  $('categoryNameInput').value = existing ? existing.name : '';
  state.editingCategoryIcon = existing ? existing.icon : 'misc';

  $('deleteCategoryBtn').classList.toggle('hidden', !existing || cats.length <= 1);
  renderIconPicker();
  openModal('categoryModal');
}

function renderIconPicker() {
  const grid = $('categoryIconPicker');
  grid.innerHTML = CATEGORY_ICON_KEYS.map(
    (key) => `
      <button
        type="button"
        class="icon-pick-btn ${key === state.editingCategoryIcon ? 'active' : ''}"
        data-pick-icon="${escapeHtml(key)}"
        aria-label="${escapeHtml(key)}"
      >${getIcon(key)}</button>
    `
  ).join('');

  grid.querySelectorAll('[data-pick-icon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingCategoryIcon = btn.dataset.pickIcon;
      renderIconPicker();
    });
  });
}

async function handleCategoryFormSubmit(e) {
  e.preventDefault();
  if (!state.activeTrip) return;

  const id = $('categoryFormId').value;
  const name = $('categoryNameInput').value.trim();
  if (!name) return;

  const cats = [...(state.activeTrip.categories || [])];
  if (id) {
    const idx = cats.findIndex((c) => c.id === id);
    if (idx !== -1) {
      cats[idx] = { ...cats[idx], name, icon: state.editingCategoryIcon };
    }
  } else {
    cats.push({
      id: generateId('cat'),
      name,
      icon: state.editingCategoryIcon
    });
  }

  state.activeTrip = await DB.saveTrip({
    ...state.activeTrip,
    categories: cats
  });

  closeModal('categoryModal');
  renderAll();
  showToast(id ? 'Category updated' : 'Category added');
}

async function handleDeleteCategory() {
  if (!state.activeTrip) return;
  const id = $('categoryFormId').value;
  const cats = state.activeTrip.categories || [];
  if (!id || cats.length <= 1) return;

  const nextCats = cats.filter((c) => c.id !== id);
  state.activeTrip = await DB.saveTrip({
    ...state.activeTrip,
    categories: nextCats
  });
  if (state.selectedCategoryId === id) state.selectedCategoryId = null;
  closeModal('categoryModal');
  renderAll();
  showToast('Category removed');
}

// ---------- Event Wiring ----------

function bindEvents() {
  // Bottom nav
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Header & summary
  $('tripSwitcherBtn').addEventListener('click', openTripSwitcher);
  $('installHeaderBtn').addEventListener('click', handleInstallClick);
  $('installAppManageBtn').addEventListener('click', handleInstallClick);
  $('themeToggleBtn').addEventListener('click', toggleTheme);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    updateInstallUI();
  });
  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    updateInstallUI();
    showToast('TripSpend installed ✓');
  });
  $('manageThemeBtn').addEventListener('click', toggleTheme);
  $('summaryStripBtn').addEventListener('click', () => switchView('viewStats'));
  $('homeOpenStatsBtn').addEventListener('click', () => switchView('viewStats'));
  $('headerSyncPill').addEventListener('click', () => runManualSync(false));
  $('statsSetBudgetBtn').addEventListener('click', () => {
    if (state.activeTrip) openTripModal(state.activeTrip.id, true);
  });

  // Export buttons
  $('exportCsvBtn').addEventListener('click', () => {
    if (!state.activeTrip) return;
    exportTripToCSV(state.activeTrip, state.expenses);
    showToast('CSV downloaded');
  });
  $('exportExcelBtn').addEventListener('click', () => {
    if (!state.activeTrip) return;
    exportTripToExcel(state.activeTrip, state.expenses);
    showToast('Excel workbook downloaded');
  });

  // Cloud Sync (Supabase + Trip Code)
  $('syncNowBtn').addEventListener('click', () => runManualSync(false));
  $('copyTripCodeBtn').addEventListener('click', async () => {
    const code = state.activeTrip && state.activeTrip.tripCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Copied trip code ${code}`);
    } catch {
      showToast(`Trip code: ${code}`);
    }
  });
  $('joinTripCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('joinTripCodeInput').value.trim().toUpperCase();
    if (!code) return;
    try {
      const joined = await SyncService.joinTripByCode(code);
      $('joinTripCodeInput').value = '';
      await loadTripData();
      showToast(`Joined "${joined.name}"`);
    } catch (err) {
      showToast(err.message || 'Could not join trip');
    }
  });
  $('supabaseConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = $('supabaseUrlInput').value;
    const key = $('supabaseKeyInput').value;
    await SyncService.saveConfig(url, key);
    await refreshSyncUI();
    await runManualSync(false);
  });
  $('clearSupabaseBtn').addEventListener('click', async () => {
    await SyncService.saveConfig('', '');
    $('supabaseUrlInput').value = '';
    $('supabaseKeyInput').value = '';
    await refreshSyncUI();
    showToast('Disconnected from Supabase');
  });

  window.addEventListener('online', () => {
    refreshSyncUI();
    triggerQuietSync();
  });
  window.addEventListener('offline', () => refreshSyncUI());

  $('tripBudgetInput').addEventListener('input', (e) => {
    const clean = sanitizeAmountInput(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });

  // Amount input sanitization
  const amountInput = $('amountInput');
  amountInput.addEventListener('input', () => {
    const clean = sanitizeAmountInput(amountInput.value);
    if (clean !== amountInput.value) amountInput.value = clean;
    $('amountClearBtn').classList.toggle('hidden', !clean);
  });

  $('amountClearBtn').addEventListener('click', () => {
    amountInput.value = '';
    $('amountClearBtn').classList.add('hidden');
    amountInput.focus();
  });

  $('editAmountInput').addEventListener('input', (e) => {
    const clean = sanitizeAmountInput(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });

  // Bill photo attachment (Quick-Add)
  $('photoAttachBtn').addEventListener('click', () => $('photoInput').click());
  $('photoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      state.pendingPhoto = await compressImage(file);
      renderPendingPhoto();
    } catch {
      showToast('Could not process that image');
    }
  });
  $('photoPreviewImg').addEventListener('click', () => {
    if (state.pendingPhoto) openPhotoViewer(state.pendingPhoto.dataUrl);
  });
  $('photoRemoveBtn').addEventListener('click', () => {
    state.pendingPhoto = null;
    $('photoInput').value = '';
    renderPendingPhoto();
  });

  // Bill photo attachment (Edit Modal)
  $('editPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file);
      state.editPhotoState = {
        mode: 'replace',
        dataUrl: compressed.dataUrl,
        size: compressed.size
      };
      renderEditPhotoArea();
    } catch {
      showToast('Could not process that image');
    } finally {
      e.target.value = '';
    }
  });

  // Save expense
  $('saveExpenseBtn').addEventListener('click', handleSaveExpense);
  $('noteInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveExpense();
    }
  });

  // Expense list search
  $('listSearchInput').addEventListener('input', (e) => {
    state.listSearch = e.target.value;
    renderExpenseList();
  });

  // Edit expense modal
  $('editExpenseForm').addEventListener('submit', handleEditExpenseSubmit);
  $('deleteExpenseFromModalBtn').addEventListener('click', async () => {
    const id = $('editExpenseId').value;
    closeModal('editExpenseModal');
    await deleteExpenseWithUndo(id);
  });

  // Trips & switcher
  $('newTripBtn').addEventListener('click', () => openTripModal(null));
  $('switcherNewTripBtn').addEventListener('click', () => {
    closeModal('tripSwitchModal', { skipHistory: true });
    openTripModal(null, false, { replaceHistory: true });
  });
  $('tripForm').addEventListener('submit', handleTripFormSubmit);
  $('deleteTripBtn').addEventListener('click', handleDeleteTrip);

  // Stops
  $('addStopForm').addEventListener('submit', handleAddStop);

  // Categories
  $('newCategoryBtn').addEventListener('click', () => openCategoryModal(null));
  $('categoryForm').addEventListener('submit', handleCategoryFormSubmit);
  $('deleteCategoryBtn').addEventListener('click', handleDeleteCategory);

  // Modal close buttons & backdrop tap
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // Android / browser hardware back button support
  window.addEventListener('popstate', handlePopState);
}

// ---------- Service Worker ----------

function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Only auto-reload when upgrading an existing SW (not on very first install)
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {
        // Non-fatal: app still works offline via IndexedDB once loaded
      });
  }
}

// ---------- Boot ----------

async function init() {
  history.replaceState({ type: 'view', viewId: 'viewAdd' }, '');
  mountStaticIcons();
  bindEvents();
  await DB.ensureSeeded();
  const savedTheme = await DB.getMeta('theme', 'light');
  applyTheme(savedTheme);
  await loadTripData();
  updateInstallUI();
  registerServiceWorker();
  triggerQuietSync();

  // Gently focus amount input on first launch for quick logging
  if (document.visibilityState === 'visible') {
    setTimeout(() => $('amountInput').focus(), 120);
  }
}

init().catch((err) => {
  console.error('Failed to initialize TripSpend:', err);
  showToast('Storage error. Please reload.');
});
