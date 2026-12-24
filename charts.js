// Lightweight zero-dependency SVG chart renderers.
// CategoryDonut matches the interactive flat-cap ring style with 2° gaps,
// tap-to-highlight slices, auto-reset after 3.5s, and center total/detail hub.

const CHART_PALETTE = [
  '#0f766e', // teal
  '#d97706', // amber
  '#2563eb', // blue
  '#db2777', // rose/pink
  '#7c3aed', // violet
  '#059669', // emerald
  '#dc2626', // red
  '#0891b2', // cyan
  '#65a30d', // lime
  '#475569'  // slate
];

function getCategoryColor(index) {
  return CHART_PALETTE[index % CHART_PALETTE.length];
}

function formatCompactINR(amount) {
  const num = Number(amount) || 0;
  return '₹' + Math.round(num).toLocaleString('en-IN');
}

// Keep active selection timers per container so re-renders or switches stay clean
const donutTimers = new WeakMap();

/**
 * Renders an interactive SVG Category Donut Chart inside `container`.
 * @param {HTMLElement} container
 * @param {Array<{id: string, name: string, amount: number, color: string, count?: number}>} rawItems
 * @param {number} totalAmount
 * @param {Object} options { size, strokeWidth, maxLegendChips, showValuesInLegend, emptyText }
 */
function renderCategoryDonut(container, rawItems, totalAmount, options = {}) {
  if (!container) return;

  const size = options.size || 184;
  const strokeWidth = options.strokeWidth || 22;
  const maxLegendChips = options.maxLegendChips || 6;
  const showValuesInLegend = options.showValuesInLegend !== false;
  const emptyText = options.emptyText || 'Log an expense to see your category breakdown';

  // Clear any old auto-reset timer attached to this container
  const prevTimer = donutTimers.get(container);
  if (prevTimer) {
    clearTimeout(prevTimer);
    donutTimers.delete(container);
  }

  // Reserve room for the expanded selected stroke (+4) so edges never clip
  const maxStroke = strokeWidth + 4;
  const radius = (size - maxStroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;

  const activeSlices = rawItems
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  if (totalAmount <= 0 || activeSlices.length === 0) {
    container.innerHTML = `
      <div class="donut-wrap donut-empty">
        <div class="donut-canvas" style="width:${size}px;height:${size}px;">
          <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-label="No spending yet">
            <circle
              cx="${center}" cy="${center}" r="${radius}"
              stroke="var(--surface-strong)"
              stroke-width="${strokeWidth}"
              fill="transparent"
            />
          </svg>
          <div class="donut-center">
            <span class="donut-center-sub">TOTAL SPENT</span>
            <span class="donut-center-amount">₹0</span>
          </div>
        </div>
        <p class="donut-empty-hint">${escapeHtml(emptyText)}</p>
      </div>
    `;
    return;
  }

  const hasMultiple = activeSlices.length > 1;
  let accumulated = 0;

  const slices = activeSlices.map((item) => {
    const fraction = item.amount / totalAmount;
    const startDeg = accumulated * 360;
    const sliceDeg = fraction * 360;
    const gapDeg = hasMultiple ? Math.min(2, sliceDeg * 0.35) : 0;
    const drawFraction = hasMultiple
      ? Math.max(0.003, (sliceDeg - gapDeg) / 360)
      : 1;

    const dashArray = hasMultiple
      ? `${circumference * drawFraction} ${circumference * (1 - drawFraction)}`
      : `${circumference} 0`;
    const dashOffset = hasMultiple
      ? -circumference * (accumulated + gapDeg / 2 / 360)
      : 0;

    accumulated += fraction;
    return {
      ...item,
      percentage: fraction * 100,
      dashArray,
      dashOffset,
      startDeg,
      endDeg: startDeg + sliceDeg
    };
  });

  let selectedId = null;

  const renderState = () => {
    const selected = selectedId ? slices.find((s) => s.id === selectedId) : null;

    const circlesHtml = slices
      .map((s) => {
        const isSel = selected && selected.id === s.id;
        const sw = isSel ? strokeWidth + 4 : strokeWidth;
        const op = selected && !isSel ? '0.32' : '1';
        return `<circle
          class="donut-slice"
          data-slice-id="${escapeHtml(s.id)}"
          cx="${center}" cy="${center}" r="${radius}"
          stroke="${s.color}"
          stroke-width="${sw}"
          stroke-dasharray="${s.dashArray}"
          stroke-dashoffset="${s.dashOffset}"
          stroke-linecap="butt"
          fill="transparent"
          opacity="${op}"
        />`;
      })
      .join('');

    const centerHtml = selected
      ? `
        <span class="donut-center-sub" style="color:${selected.color};">${escapeHtml(selected.name)}</span>
        <span class="donut-center-amount">${escapeHtml(formatCompactINR(selected.amount))}</span>
        <span class="donut-center-meta" style="color:${selected.color};">${selected.percentage.toFixed(1)}% of total</span>
      `
      : `
        <span class="donut-center-sub">TOTAL SPENT</span>
        <span class="donut-center-amount">${escapeHtml(formatCompactINR(totalAmount))}</span>
        <span class="donut-center-meta">${slices.length} ${slices.length === 1 ? 'category' : 'categories'}</span>
      `;

    const visibleLegend = slices.slice(0, maxLegendChips);
    const extraCount = slices.length - visibleLegend.length;

    const legendHtml =
      visibleLegend
        .map((s) => {
          const isSel = selected && selected.id === s.id;
          const labelValue = showValuesInLegend
            ? `${escapeHtml(s.name)} • ${escapeHtml(formatCompactINR(s.amount))}`
            : `${escapeHtml(s.name)} • ${s.percentage.toFixed(0)}%`;
          return `
            <button
              type="button"
              class="donut-legend-chip ${isSel ? 'selected' : ''}"
              data-legend-id="${escapeHtml(s.id)}"
              style="${isSel ? `border-color:${s.color};background:${s.color}1f;color:${s.color};` : ''}"
            >
              <span class="donut-legend-dot" style="background:${s.color};"></span>
              <span>${labelValue}</span>
            </button>
          `;
        })
        .join('') +
      (extraCount > 0
        ? `<span class="donut-legend-chip muted"><span class="donut-legend-dot" style="background:var(--text-muted);"></span>+${extraCount} more</span>`
        : '');

    container.innerHTML = `
      <div class="donut-wrap">
        <div class="donut-canvas" style="width:${size}px;height:${size}px;">
          <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Category spending donut chart">
            <g transform="rotate(-90 ${center} ${center})">
              <circle
                cx="${center}" cy="${center}" r="${radius}"
                stroke="var(--surface-strong)"
                stroke-width="${strokeWidth}"
                fill="transparent"
              />
              ${circlesHtml}
            </g>
          </svg>
          <div class="donut-center">${centerHtml}</div>
        </div>
        <div class="donut-legend">${legendHtml}</div>
      </div>
    `;

    const selectSlice = (id) => {
      const old = donutTimers.get(container);
      if (old) clearTimeout(old);

      if (selectedId === id) {
        selectedId = null;
        renderState();
        return;
      }

      selectedId = id;
      renderState();
      if (navigator.vibrate) navigator.vibrate(12);

      const t = setTimeout(() => {
        selectedId = null;
        renderState();
      }, 3500);
      donutTimers.set(container, t);
    };

    // Angle-based touch/click on the donut ring (same reliable hit-testing as Expense Tracker)
    const canvasEl = container.querySelector('.donut-canvas');
    canvasEl.addEventListener('click', (e) => {
      const rect = canvasEl.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dx = x - center;
      const dy = y - center;
      const dist = Math.hypot(dx, dy);

      const minR = Math.max(10, radius - strokeWidth - 8);
      const maxR = radius + strokeWidth + 14;

      if (dist < minR) {
        if (selectedId) {
          const old = donutTimers.get(container);
          if (old) clearTimeout(old);
          selectedId = null;
          renderState();
        }
        return;
      }
      if (dist > maxR) return;

      const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const normDeg = (rawDeg + 90 + 360) % 360;
      const hit = slices.find((s) => normDeg >= s.startDeg && normDeg <= s.endDeg);
      if (hit) selectSlice(hit.id);
    });

    container.querySelectorAll('[data-legend-id]').forEach((btn) => {
      btn.addEventListener('click', () => selectSlice(btn.dataset.legendId));
    });
  };

  renderState();
}

/**
 * Renders a lightweight scrollable vertical bar chart for daily spend.
 * @param {HTMLElement} container
 * @param {Array<{date: string, label: string, amount: number}>} dailyData (sorted oldest -> newest)
 */
function renderDailyBarChart(container, dailyData) {
  if (!container) return;

  if (!dailyData || dailyData.length === 0) {
    container.innerHTML = '<p class="chart-empty">No daily data yet.</p>';
    return;
  }

  const maxVal = Math.max(...dailyData.map((d) => d.amount), 1);

  container.innerHTML = `
    <div class="bar-chart-scroll">
      <div class="bar-chart-grid">
        ${dailyData
          .map((d) => {
            const pct = Math.max(4, Math.round((d.amount / maxVal) * 100));
            return `
              <div class="bar-col" title="${escapeHtml(d.label)}: ${escapeHtml(formatINR(d.amount))}">
                <span class="bar-val">${escapeHtml(d.amount >= 1000 ? `₹${(d.amount / 1000).toFixed(d.amount >= 10000 ? 0 : 1)}k` : `₹${Math.round(d.amount)}`)}</span>
                <div class="bar-track">
                  <div class="bar-fill" style="height:${pct}%;"></div>
                </div>
                <span class="bar-label">${escapeHtml(d.label)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

/**
 * Renders clean horizontal bar breakdown rows (for Stops, Categories, Payment modes).
 */
function renderHorizontalBreakdown(container, items, totalAmount, emptyMsg = 'No expenses yet.') {
  if (!container) return;
  const active = items.filter((i) => i.amount > 0).sort((a, b) => b.amount - a.amount);

  if (active.length === 0 || totalAmount <= 0) {
    container.innerHTML = `<p class="chart-empty">${escapeHtml(emptyMsg)}</p>`;
    return;
  }

  container.innerHTML = active
    .map((item, idx) => {
      const pct = (item.amount / totalAmount) * 100;
      const color = item.color || getCategoryColor(idx);
      const countText =
        typeof item.count === 'number'
          ? ` • ${item.count} ${item.count === 1 ? 'entry' : 'entries'}`
          : '';
      return `
        <div class="h-bar-row">
          <div class="h-bar-top">
            <span class="h-bar-name">
              <span class="h-bar-dot" style="background:${color};"></span>
              ${escapeHtml(item.name)}
            </span>
            <span class="h-bar-value">${escapeHtml(formatINR(item.amount))}</span>
          </div>
          <div class="h-bar-track">
            <div class="h-bar-fill" style="width:${Math.max(2, pct).toFixed(1)}%;background:${color};"></div>
          </div>
          <div class="h-bar-meta">${pct.toFixed(1)}%${escapeHtml(countText)}</div>
        </div>
      `;
    })
    .join('');
}
