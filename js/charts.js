// Thin wrapper around Chart.js with theme tokens, a "now" marker, threshold bands and wind arrows.

const live = new Map(); // canvas id -> chart

export function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
export const series = n => css(`--s${n}`);

const nowLine = {
  id: 'nowLine',
  afterDatasetsDraw(chart, _a, opts) {
    if (opts.index == null || opts.index < 0) return;
    const x = chart.scales.x.getPixelForValue(opts.index);
    const { top, bottom } = chart.chartArea;
    const c = chart.ctx;
    c.save();
    c.strokeStyle = css('--ink-2'); c.lineWidth = 1; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(x, top); c.lineTo(x, bottom); c.stroke();
    c.setLineDash([]); c.fillStyle = css('--ink-2'); c.font = '600 10px system-ui';
    c.fillText('now', x + 3, top + 10);
    c.restore();
  },
};

// Horizontal bands: options.plugins.bands = [{ from, to, color }]
const bands = {
  id: 'bands',
  beforeDatasetsDraw(chart, _a, opts) {
    const list = opts.list || [];
    const y = chart.scales.y, { left, right, top, bottom } = chart.chartArea, c = chart.ctx;
    c.save();
    for (const b of list) {
      const y1 = Math.max(top, Math.min(bottom, y.getPixelForValue(b.to)));
      const y2 = Math.max(top, Math.min(bottom, y.getPixelForValue(b.from)));
      c.fillStyle = b.color; c.fillRect(left, y1, right - left, y2 - y1);
      if (b.label) { c.fillStyle = css('--muted'); c.font = '600 10px system-ui'; c.textAlign = 'right'; c.fillText(b.label, right - 4, y1 + 11); c.textAlign = 'left'; }
    }
    c.restore();
  },
};

// Wind direction arrows along the top: options.plugins.arrows = { dirs: [], every: 3 }
const arrows = {
  id: 'arrows',
  afterDatasetsDraw(chart, _a, opts) {
    if (!opts.dirs) return;
    const every = opts.every || 3, c = chart.ctx, top = chart.chartArea.top;
    c.save(); c.strokeStyle = css('--ink-2'); c.lineWidth = 1.5; c.lineCap = 'round';
    opts.dirs.forEach((d, i) => {
      if (d == null || i % every) return;
      const x = chart.scales.x.getPixelForValue(i), y = top - 10;
      const a = ((d + 180) * Math.PI) / 180; // pointing downwind
      const dx = Math.sin(a) * 6, dy = -Math.cos(a) * 6;
      c.beginPath(); c.moveTo(x - dx, y - dy); c.lineTo(x + dx, y + dy);
      const ha = Math.atan2(dy, dx);
      c.lineTo(x + dx - 4 * Math.cos(ha - 0.5), y + dy - 4 * Math.sin(ha - 0.5));
      c.moveTo(x + dx, y + dy);
      c.lineTo(x + dx - 4 * Math.cos(ha + 0.5), y + dy - 4 * Math.sin(ha + 0.5));
      c.stroke();
    });
    c.restore();
  },
};

// Emoji/text above the plot: options.plugins.icons = { list: [], every: 1 }
const icons = {
  id: 'icons',
  afterDatasetsDraw(chart, _a, opts) {
    if (!opts.list) return;
    const every = opts.every || 1, c = chart.ctx, top = chart.chartArea.top;
    c.save(); c.textAlign = 'center'; c.textBaseline = 'bottom'; c.font = '15px system-ui';
    const S = 22;
    opts.list.forEach((t, i) => {
      if (!t || i % every) return;
      const x = chart.scales.x.getPixelForValue(i);
      if (typeof t === 'string') { c.fillText(t, x, top - 3); return; }
      // An image (weather icon): draw when ready, redraw the chart once it loads.
      if (t.complete && t.naturalWidth) c.drawImage(t, x - S / 2, top - S - 1, S, S);
      else {
        // Redraw every chart waiting on this icon once it loads, skipping charts closed in the meantime.
        if (!t._charts) {
          t._charts = new Set();
          t.addEventListener('load', () => { t._charts.forEach(ch => ch.ctx && ch.draw()); t._charts = null; }, { once: true });
        }
        t._charts.add(chart);
      }
    });
    c.restore();
  },
};

// Colored status ribbon under the x axis: options.plugins.ribbon = { colors: [] }
const ribbon = {
  id: 'ribbon',
  afterDatasetsDraw(chart, _a, opts) {
    if (!opts.colors) return;
    const x = chart.scales.x, c = chart.ctx, y = chart.chartArea.bottom + 2;
    const w = (x.getPixelForValue(1) - x.getPixelForValue(0)) || 4;
    c.save();
    opts.colors.forEach((col, i) => {
      if (!col) return;
      c.fillStyle = col;
      c.fillRect(x.getPixelForValue(i) - w / 2 + 0.5, y, Math.max(1, w - 1), 6);
    });
    c.restore();
  },
};

let registered = false;
function ensure() {
  if (!window.Chart) return false;
  if (!registered) { window.Chart.register(nowLine, bands, arrows, icons, ribbon); registered = true; }
  return true;
}

export function destroyAll() { for (const ch of live.values()) ch.destroy(); live.clear(); }

// kind: 'line' | 'bar'. datasets: [{label, data, color, type?, dash?, fill?, stack?, hidden?}]
export function chart(canvasId, { labels, datasets, yTitle, yMin, yMax, stacked, now, bandList, dirs, tickEvery, tickFmt, tooltipFmt, tooltipTitle, legend = true, beginAtZero, iconList, iconEvery, ribbonColors, onPick, grace }) {
  if (!ensure()) return null;
  const el = document.getElementById(canvasId);
  if (!el) return null;
  live.get(canvasId)?.destroy();

  const grid = css('--grid'), muted = css('--muted'), ink2 = css('--ink-2'), surface = css('--surface');
  const swatch = k => { const c = datasets[k]?.color; return Array.isArray(c) ? c[0] : c; };
  const ds = datasets.map(d => {
    const isBar = (d.type || 'line') === 'bar';
    return {
      type: d.type || 'line',
      label: d.label,
      data: d.data,
      borderColor: isBar && stacked ? surface : d.color,
      backgroundColor: isBar ? d.color : d.fillColor || d.color,
      borderWidth: isBar ? (stacked ? { top: 2 } : 0) : (d.width ?? 2),
      borderDash: d.dash || [],
      borderRadius: isBar && !stacked ? 4 : 0,
      borderSkipped: isBar ? 'start' : undefined,
      barPercentage: 0.82, categoryPercentage: 0.9,
      pointRadius: d.points ? 3 : 0,
      pointHoverRadius: 5,
      pointHoverBorderColor: surface, pointHoverBorderWidth: 2,
      pointBackgroundColor: d.color,
      tension: 0.3,
      fill: d.fill ?? false,
      stack: d.stack,
      hidden: d.hidden,
      spanGaps: true,
      order: isBar ? 2 : 1,
    };
  });

  const ch = new window.Chart(el, {
    data: { labels, datasets: ds },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      layout: { padding: { top: iconList ? 28 : dirs ? 20 : 4 } },
      interaction: { mode: 'index', intersect: false },
      onClick: onPick ? (_e, _els, ch) => {
        const pts = ch.getElementsAtEventForMode(_e, 'index', { intersect: false }, false);
        if (pts.length) onPick(pts[0].index);
      } : undefined,
      scales: {
        x: {
          stacked: !!stacked,
          grid: { display: false }, border: { color: css('--axis') },
          ticks: {
            padding: ribbonColors ? 12 : 3,
            color: muted, font: { size: 10 }, maxRotation: 0, autoSkip: !tickEvery,
            callback(v, i) {
              if (tickEvery && i % tickEvery) return null;
              const l = this.getLabelForValue(v);
              return tickFmt ? tickFmt(l, i) : l;
            },
          },
        },
        y: {
          stacked: !!stacked, min: yMin, max: yMax, beginAtZero, grace,
          grid: { color: grid }, border: { display: false },
          ticks: { color: muted, font: { size: 10 }, maxTicksLimit: 6 },
          title: yTitle ? { display: true, text: yTitle, color: muted, font: { size: 11 } } : undefined,
        },
      },
      plugins: {
        legend: {
          display: legend && datasets.length > 1, position: dirs || iconList ? 'bottom' : 'top', align: 'start',
          labels: {
            color: ink2, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3, font: { size: 11 }, padding: 12,
            filter: i => !i.text?.startsWith('_'),
            // Every swatch is a solid rounded square in the series colour (no dashes or translucent fills).
            generateLabels: c => window.Chart.defaults.plugins.legend.labels.generateLabels(c).map(l => ({
              ...l, fillStyle: swatch(l.datasetIndex), strokeStyle: swatch(l.datasetIndex), lineWidth: 0, lineDash: [], borderRadius: 3,
            })),
          },
        },
        tooltip: {
          backgroundColor: css('--surface'), titleColor: css('--ink'), bodyColor: ink2,
          borderColor: css('--ring'), borderWidth: 1, padding: 9, boxPadding: 4, usePointStyle: false,
          filter: i => !i.dataset.label?.startsWith('_') && i.raw != null,
          callbacks: {
            labelColor: i => ({ backgroundColor: swatch(i.datasetIndex), borderColor: swatch(i.datasetIndex), borderWidth: 0, borderRadius: 3 }),
            ...(tooltipFmt ? { label: tooltipFmt } : {}), ...(tooltipTitle ? { title: tooltipTitle } : {}),
          },
        },
        icons: { list: iconList, every: iconEvery },
        ribbon: { colors: ribbonColors },
        nowLine: { index: now },
        bands: { list: bandList || [] },
        arrows: { dirs, every: 3 },
      },
    },
  });
  live.set(canvasId, ch);
  return ch;
}
