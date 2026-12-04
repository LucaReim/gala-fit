/**
 * Plotly figure builders. Each function returns {data, layout} so the same
 * figure can be drawn on the page or rendered off-screen for export.
 *
 * Style follows the lab's matplotlib figures: white panels, black frame,
 * ticks pointing inward on all four sides, no grid, a thin black line at
 * half maximum, colored data and a thin black GaLa fit.
 */
import { MODELS } from './models.js?v=20261204d';
import { HC_EV_NM } from './config.js?v=20261204d';
import { OUTSIDE_VISIBLE } from './colors.js?v=20261204d';

const INK = '#000000';
const FONT = 'Arial, Helvetica, sans-serif';

function axisStyle(extra = {}) {
  const log = extra.type === 'log';
  return {
    showline: true, linecolor: INK, linewidth: 1, mirror: 'ticks',
    ticks: 'inside', ticklen: 5, tickwidth: 1, tickcolor: INK,
    showgrid: false, zeroline: false, color: INK,
    // log axes: labels only at decades, unlabeled minor ticks in between (as in matplotlib)
    ...(log ? { dtick: 1, minor: { ticks: 'inside', ticklen: 3, tickcolor: INK, showgrid: false } } : {}),
    ...extra,
  };
}

function baseLayout() {
  return {
    paper_bgcolor: '#ffffff', plot_bgcolor: '#ffffff',
    font: { family: FONT, color: INK, size: 13 },
    margin: { l: 66, r: 20, t: 20, b: 52 },
    showlegend: true,
    legend: { x: 0.01, xanchor: 'left', y: 0.99, yanchor: 'top', bgcolor: 'rgba(255,255,255,0.85)',
      bordercolor: INK, borderwidth: 0.5, font: { size: 11 } },
    hovermode: 'closest',
  };
}

/** Thin horizontal black line at y over the full x range (drawn as a trace so it works on log axes). */
function hLine(x0, x1, y, axes = {}) {
  return { x: [x0, x1], y: [y, y], type: 'scatter', mode: 'lines', line: { color: INK, width: 0.5 },
    hoverinfo: 'skip', showlegend: false, ...axes };
}

const withAlpha = (rgb, a) => rgb.replace(/^rgb\(([^)]+)\)$/, `rgba($1,${a})`);

function logRange(values) {
  const pos = values.filter((v) => v > 0);
  // lower end: smallest positive value, but not below 1e-4 of the maximum (noise floor)
  const ymin = Math.max(pos.length ? Math.min(...pos) : 1e-3, 1e-4 * Math.max(...pos, 1)) * 0.6;
  const ymax = Math.max(...pos, 1) * 1.18;
  return [Math.log10(ymin), Math.log10(ymax)];
}

/**
 * Linear + log plot of data and fit, with residuals below.
 * @param {object} spec  spectrum entry with .name and .result (from gala_web)
 * @param {object} opts  {narrow, forExport, color}
 */
export function spectrumFigure(spec, { narrow = false, forExport = false, color = OUTSIDE_VISIBLE } = {}) {
  const r = spec.result;
  const norm = r.normalized !== false;
  const E = r.energy, I = r.intensity, inR = r.in_range;
  // Points outside the fit range are kept in the line but drawn faintly.
  const yIn = [], yOut = [], res = [], eRes = [];
  for (let k = 0; k < E.length; k++) {
    const inside = inR[k];
    yIn.push(inside ? I[k] : null);
    // connect the faint segments to the fit-range segment
    const nearIn = inR[k - 1] || inR[k + 1];
    yOut.push(!inside || nearIn ? I[k] : null);
    if (inside && r.fit[k] !== null) { eRes.push(E[k]); res.push(I[k] - r.fit[k]); }
  }
  const logY = (ys) => ys.map((v) => (v !== null && v > 0 ? v : null));
  const fitDense = r.fit_dense.map((v) => v ?? null);

  const hover = 'E = %{x:.4f} eV (%{customdata:.1f} nm)<br>I = %{y:.4g}<extra></extra>';
  const nm = E.map((x) => HC_EV_NM / x);
  const dataLine = { color, width: 2 };
  const outLine = { color: withAlpha(color, 0.3), width: 2 };
  const fitLine = { color: INK, width: 1 };
  const anyOut = inR.some((v) => !v);

  const data = [];
  const panel = (axes, log) => {
    const first = !axes.xaxis;
    if (anyOut) {
      data.push({ x: E, y: log ? logY(yOut) : yOut, customdata: nm, type: 'scatter', mode: 'lines',
        name: 'Outside fit range', line: outLine, hovertemplate: hover, legendgroup: 'o',
        showlegend: first, connectgaps: false, ...axes });
    }
    data.push({ x: E, y: log ? logY(yIn) : yIn, customdata: nm, type: 'scatter', mode: 'lines',
      name: 'Data', line: dataLine, hovertemplate: hover, legendgroup: 'd', showlegend: first,
      connectgaps: false, ...axes });
    data.push({ x: r.fit_dense_energy, y: log ? logY(fitDense) : fitDense, type: 'scatter', mode: 'lines',
      name: `${r.model} fit`, line: fitLine, hoverinfo: 'skip', legendgroup: 'f', showlegend: first, ...axes });
  };
  panel({}, false);
  panel({ xaxis: 'x2', yaxis: 'y2' }, true);
  data.push({ x: eRes, y: res, xaxis: 'x3', yaxis: 'y3', type: 'scatter', mode: 'lines', name: 'Residual',
    line: { color, width: 1 }, showlegend: false,
    hovertemplate: 'E = %{x:.4f} eV<br>data − fit = %{y:.3g}<extra></extra>' });

  const xr = [Math.min(...E), Math.max(...E)];
  const pad = (xr[1] - xr[0]) * 0.02;
  const xrange = [xr[0] - pad, xr[1] + pad];
  data.push(hLine(xrange[0], xrange[1], 0, { xaxis: 'x3', yaxis: 'y3' }));
  if (norm) {
    data.unshift(hLine(xrange[0], xrange[1], 0.5));
    data.unshift(hLine(xrange[0], xrange[1], 0.5, { xaxis: 'x2', yaxis: 'y2' }));
  }

  const yLabel = norm ? 'PL intensity (norm.)' : 'PL intensity (a.u.)';
  const linExtra = norm ? { range: [Math.min(0, ...yIn.filter((v) => v !== null)) * 1.05, 1.05] } : {};
  const lr = logRange([...I.filter((v, k) => inR[k]), ...fitDense.filter((v) => v !== null)]);
  const xTitle = { text: 'Energy (eV)' };
  const layout = baseLayout();
  if (narrow) {
    Object.assign(layout, {
      // narrow screens: panels stacked, only the bottom one carries the x title
      xaxis: axisStyle({ domain: [0, 1], anchor: 'y', range: xrange }),
      yaxis: axisStyle({ domain: [0.70, 1], anchor: 'x', title: { text: yLabel }, ...linExtra }),
      xaxis2: axisStyle({ domain: [0, 1], anchor: 'y2', matches: 'x' }),
      yaxis2: axisStyle({ domain: [0.36, 0.62], anchor: 'x2', type: 'log', range: lr, title: { text: yLabel }, exponentformat: 'power' }),
      xaxis3: axisStyle({ domain: [0, 1], anchor: 'y3', matches: 'x', title: xTitle }),
      yaxis3: axisStyle({ domain: [0, 0.22], anchor: 'x3', title: { text: 'Residual' } }),
    });
  } else {
    Object.assign(layout, {
      xaxis: axisStyle({ domain: [0, 0.46], anchor: 'y', range: xrange, title: xTitle }),
      yaxis: axisStyle({ domain: [0.36, 1], anchor: 'x', title: { text: yLabel }, ...linExtra }),
      xaxis2: axisStyle({ domain: [0.56, 1], anchor: 'y2', matches: 'x', title: xTitle }),
      yaxis2: axisStyle({ domain: [0.36, 1], anchor: 'x2', type: 'log', range: lr, title: { text: yLabel }, exponentformat: 'power' }),
      xaxis3: axisStyle({ domain: [0, 1], anchor: 'y3', matches: 'x', title: xTitle }),
      yaxis3: axisStyle({ domain: [0, 0.2], anchor: 'x3', title: { text: 'Residual' } }),
    });
  }
  if (forExport) {
    layout.title = { text: spec.name, x: 0.01, xanchor: 'left', font: { size: 13 } };
    layout.margin.t = 56;
    layout.legend.y = 1;
  }
  return { data, layout };
}

/** Display metadata of the values that can be plotted against time or temperature. */
export function seriesParamMeta(model, key) {
  if (key === 'E_max') return { plain: 'E_max (peak of fit)', unit: 'eV' };
  return MODELS[model].params.find((p) => p.key === key);
}

function seriesValueOf(result, model, key) {
  if (key === 'E_max') return [result.peak_energy, result.peak_energy_err];
  const idx = MODELS[model].params.findIndex((p) => p.key === key);
  return [result.popt[idx], result.perr[idx]];
}

/**
 * Value-vs-parameter plot for series analysis.
 * points: [{name, value, result, color}], opts.lines: draw gray connecting lines.
 */
export function seriesParamFigure(points, model, paramKey, kind, { lines = true } = {}) {
  const meta = seriesParamMeta(model, paramKey);
  const pts = [...points].sort((a, b) => a.value - b.value);
  const vals = pts.map((p) => seriesValueOf(p.result, model, paramKey));
  const layout = baseLayout();
  layout.showlegend = false;
  layout.margin = { l: 72, r: 16, t: 14, b: 50 };
  const title = `${meta.plain}${meta.unit ? ` (${meta.unit})` : ''}`;
  layout.xaxis = axisStyle({ title: { text: kind === 'time' ? 'Time (s)' : 'Temperature (K)' } });
  layout.yaxis = axisStyle({ title: { text: title }, exponentformat: 'none' });
  const data = [];
  if (lines && pts.length > 1) {
    data.push({ x: pts.map((p) => p.value), y: vals.map((v) => v[0]), type: 'scatter', mode: 'lines',
      line: { color: 'rgb(150,150,150)', width: 1 }, hoverinfo: 'skip' });
  }
  data.push({
    x: pts.map((p) => p.value), y: vals.map((v) => v[0]),
    error_y: { type: 'data', array: vals.map((v) => v[1] ?? 0), visible: true,
      color: lines ? INK : 'rgb(150,150,150)', thickness: 0.8, width: 3 },
    text: pts.map((p) => p.name), type: 'scatter', mode: 'markers',
    marker: { color: pts.map((p) => p.color), size: 8, line: { color: INK, width: 0.5 } },
    hovertemplate: '%{text}<br>%{x:.4g}: %{y:.5g}<extra></extra>',
  });
  return { data, layout };
}

/** All spectra of a series in a linear and a logarithmic panel, colored along the series. */
export function seriesSpectraFigure(points, kind, { forExport = false } = {}) {
  const pts = [...points].sort((a, b) => a.value - b.value);
  const unit = kind === 'time' ? 's' : 'K';
  const norm = pts.every((p) => p.result.normalized !== false);
  const data = [];
  let emin = Infinity, emax = -Infinity;
  const allPos = [];
  for (const p of pts) {
    const r = p.result;
    emin = Math.min(emin, ...r.energy);
    emax = Math.max(emax, ...r.energy);
    allPos.push(...r.intensity.filter((v) => v > 0));
    const label = `${formatValue(p.value)} ${unit}`;
    const hover = `${p.name}<br>E = %{x:.4f} eV<br>I = %{y:.4g}<extra></extra>`;
    data.push({ x: r.energy, y: r.intensity, type: 'scatter', mode: 'lines', name: label,
      line: { color: p.color, width: 2 }, legendgroup: label, hovertemplate: hover });
    data.push({ x: r.energy, y: r.intensity.map((v) => (v > 0 ? v : null)), xaxis: 'x2', yaxis: 'y2',
      type: 'scatter', mode: 'lines', name: label, line: { color: p.color, width: 2 }, legendgroup: label,
      showlegend: false, hovertemplate: hover });
  }
  if (norm && pts.length) {
    data.unshift(hLine(emin, emax, 0.5), hLine(emin, emax, 0.5, { xaxis: 'x2', yaxis: 'y2' }));
  }
  const yLabel = norm ? 'PL intensity (norm.)' : 'PL intensity (a.u.)';
  const layout = baseLayout();
  layout.margin.t = forExport ? 40 : 20;
  layout.xaxis = axisStyle({ domain: [0, 0.46], anchor: 'y', title: { text: 'Energy (eV)' } });
  layout.yaxis = axisStyle({ anchor: 'x', title: { text: yLabel }, ...(norm ? { range: [0, 1.05] } : {}) });
  layout.xaxis2 = axisStyle({ domain: [0.56, 1], anchor: 'y2', matches: 'x', title: { text: 'Energy (eV)' } });
  layout.yaxis2 = axisStyle({ anchor: 'x2', type: 'log', range: logRange(allPos), title: { text: yLabel }, exponentformat: 'power' });
  return { data, layout };
}

export function formatValue(v) {
  if (!Number.isFinite(v)) return '';
  return Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(3) : String(Number(v.toPrecision(5)));
}
