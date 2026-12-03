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
      if (b.label) { c.fillStyle = css('--muted'); c.font = '600 10px system-ui'; c.fillText(b.label, left + 4, y1 + 11); }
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

let registered = false;
function ensure() {
  if (!window.Chart) return false;
  if (!registered) { window.Chart.register(nowLine, bands, arrows); registered = true; }
  return true;
}

export function destroyAll() { for (const ch of live.values()) ch.destroy(); live.clear(); }

// kind: 'line' | 'bar'. datasets: [{label, data, color, type?, dash?, fill?, stack?, hidden?}]
export function chart(canvasId, { labels, datasets, yTitle, yMin, yMax, stacked, now, bandList, dirs, tickEvery, tickFmt, tooltipFmt, legend = true, beginAtZero }) {
  if (!ensure()) return null;
  const el = document.getElementById(canvasId);
  if (!el) return null;
  live.get(canvasId)?.destroy();

  const grid = css('--grid'), muted = css('--muted'), ink2 = css('--ink-2'), surface = css('--surface');
  const ds = datasets.map(d => {
    const isBar = (d.type || 'line') === 'bar';
    return {
      type: d.type || 'line',
      label: d.label,
      data: d.data,
      borderColor: d.color,
      backgroundColor: isBar ? d.color : d.fillColor || d.color,
      borderWidth: isBar ? 0 : (d.width ?? 2),
      borderDash: d.dash || [],
      borderRadius: isBar ? 4 : 0,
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
      layout: { padding: { top: dirs ? 18 : 4 } },
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: {
          stacked: !!stacked,
          grid: { display: false }, border: { color: css('--axis') },
          ticks: {
            color: muted, font: { size: 10 }, maxRotation: 0, autoSkip: !tickEvery,
            callback(v, i) {
              if (tickEvery && i % tickEvery) return null;
              const l = this.getLabelForValue(v);
              return tickFmt ? tickFmt(l, i) : l;
            },
          },
        },
        y: {
          stacked: !!stacked, min: yMin, max: yMax, beginAtZero,
          grid: { color: grid }, border: { display: false },
          ticks: { color: muted, font: { size: 10 }, maxTicksLimit: 6 },
          title: yTitle ? { display: true, text: yTitle, color: muted, font: { size: 11 } } : undefined,
        },
      },
      plugins: {
        legend: {
          display: legend && datasets.length > 1, position: dirs ? 'bottom' : 'top', align: 'start',
          labels: { color: ink2, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3, font: { size: 11 }, filter: i => !i.text?.startsWith('_') },
        },
        tooltip: {
          backgroundColor: css('--surface'), titleColor: css('--ink'), bodyColor: ink2,
          borderColor: css('--ring'), borderWidth: 1, padding: 9, boxPadding: 4, usePointStyle: false,
          filter: i => !i.dataset.label?.startsWith('_') && i.raw != null,
          callbacks: tooltipFmt ? { label: tooltipFmt } : {},
        },
        nowLine: { index: now },
        bands: { list: bandList || [] },
        arrows: { dirs, every: 3 },
      },
    },
  });
  live.set(canvasId, ch);
  return ch;
}
