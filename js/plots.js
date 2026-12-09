/**
 * Plotly figure builders. Each function returns {data, layout} so the same
 * figure can be drawn on the page or rendered off-screen for export.
 *
 * Style follows the lab's matplotlib figures: white panels, black frame,
 * ticks pointing inward on all four sides, no grid, colored data and a
 * thin black GaLa fit.
 */
import { MODELS } from './models.js?v=202612091319';
import { HC_EV_NM } from './config.js?v=202612091319';
import { OUTSIDE_VISIBLE } from './colors.js?v=202612091319';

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

/**
 * Exported figures are drawn at a physical size like the lab's matplotlib
 * figures (100 px per inch: one panel 4 x 3.5 in), with a tight layout, and
 * rendered at a higher scale for print resolution (see export.js).
 */
export const EXPORT_PANEL = { width: 400, height: 350 };

function tightForExport(layout) {
  layout.font.size = 12;
  layout.legend.font = { size: 10 };
  // tight layout: small fixed margins, Plotly grows them just enough for the labels
  layout.margin = { l: 8, r: 8, t: 8, b: 8 };
  for (const [k, ax] of Object.entries(layout)) {
    if (!/^[xy]axis\d*$/.test(k)) continue;
    ax.automargin = true;
    ax.ticklen = 4;
    if (ax.title) ax.title = { ...ax.title, standoff: 4 };
  }
  return layout;
}

/** Thin horizontal black line at y over the full x range (drawn as a trace so it works on log axes). */
function hLine(x0, x1, y, axes = {}) {
  return { x: [x0, x1], y: [y, y], type: 'scatter', mode: 'lines', line: { color: INK, width: 0.5 },
    hoverinfo: 'skip', showlegend: false, ...axes };
}

/**
 * Trace style for measured data. style.dots: filled circles with a thin black
 * edge (like scatter(..., s=20, edgecolor='k', alpha=0.8) in the reference
 * script); otherwise 2 px lines.
 */
function dataStyle(color, dots, { faint = false, small = false } = {}) {
  if (dots) {
    const fill = faint ? withAlpha(color, 0.25) : withAlpha(color, 0.8);
    return { mode: 'markers', marker: { color: fill, size: small ? 4 : 6,
      line: { color: faint ? 'rgba(0,0,0,0.3)' : INK, width: 0.5 } } };
  }
  return { mode: 'lines', line: { color: faint ? withAlpha(color, 0.3) : color, width: small ? 1 : 2 } };
}

/**
 * Plot range [min, max] on the plot's x axis from the "Plot style" settings
 * (entered in eV), or null for automatic. In the nm view the eV limits are
 * converted to wavelength (the order flips: high energy = short wavelength).
 */
function plotRange(style, auto, unit = 'eV') {
  const r = style && style.range;
  if (!r || (r.min === null && r.max === null)) return null;
  if (unit === 'nm') {
    const toNm = (e) => (e === null || e <= 0 ? null : HC_EV_NM / e);
    return [toNm(r.max) ?? auto[0], toNm(r.min) ?? auto[1]];
  }
  return [r.min ?? auto[0], r.max ?? auto[1]];
}

/** Plot x unit from the style settings: 'eV' (default) or 'nm'. */
const plotUnit = (style) => (style && style.unit === 'nm' ? 'nm' : 'eV');
const X_TITLE = { eV: 'Energy (eV)', nm: 'Wavelength (nm)' };

/**
 * Arrays to plot for one fit result in the chosen unit. eV: the preprocessed
 * energy spectrum. nm: the (background-corrected) data per nm with the fit
 * mapped back by the inverse Jacobian (computed in py/gala_web.py).
 */
function viewOf(r, unit) {
  if (unit === 'nm' && r.nm) {
    const v = r.nm;
    return { x: v.wavelength, I: v.intensity, inR: v.in_range, fit: v.fit,
      denseX: v.fit_dense_wavelength, dense: v.fit_dense };
  }
  return { x: r.energy, I: r.intensity, inR: r.in_range, fit: r.fit,
    denseX: r.fit_dense_energy, dense: r.fit_dense };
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
 * @param {object} opts  {narrow, forExport, color, style: {dots, range: {min, max}}}
 */
export function spectrumFigure(spec, { narrow = false, forExport = false, color = OUTSIDE_VISIBLE, style = {} } = {}) {
  const dots = !!style.dots;
  const r = spec.result;
  const norm = r.normalized !== false;
  const unit = r.nm ? plotUnit(style) : 'eV';
  const view = viewOf(r, unit);
  // E holds the x values of the plot (energy in eV or wavelength in nm)
  const E = view.x, I = view.I, inR = view.inR;
  // Points outside the fit range are kept in the line but drawn faintly.
  const yIn = [], yOut = [], res = [], eRes = [];
  for (let k = 0; k < E.length; k++) {
    const inside = inR[k];
    yIn.push(inside ? I[k] : null);
    // connect the faint segments to the fit-range segment
    const nearIn = !dots && (inR[k - 1] || inR[k + 1]);
    yOut.push(!inside || nearIn ? I[k] : null);
    if (inside && view.fit[k] !== null) { eRes.push(E[k]); res.push(I[k] - view.fit[k]); }
  }
  const logY = (ys) => ys.map((v) => (v !== null && v > 0 ? v : null));
  const fitDense = view.dense.map((v) => v ?? null);

  const hover = unit === 'nm'
    ? 'λ = %{x:.1f} nm (%{customdata:.4f} eV)<br>I = %{y:.4g}<extra></extra>'
    : 'E = %{x:.4f} eV (%{customdata:.1f} nm)<br>I = %{y:.4g}<extra></extra>';
  const nm = E.map((x) => HC_EV_NM / x);  // the other unit, shown in the hover text
  const fitLine = { color: INK, width: 1 };
  const anyOut = inR.some((v) => !v);

  const data = [];
  const panel = (axes, log) => {
    const first = !axes.xaxis;
    if (anyOut) {
      data.push({ x: E, y: log ? logY(yOut) : yOut, customdata: nm, type: 'scatter',
        ...dataStyle(color, dots, { faint: true }),
        name: 'Outside fit range', hovertemplate: hover, legendgroup: 'o',
        showlegend: first, connectgaps: false, ...axes });
    }
    data.push({ x: E, y: log ? logY(yIn) : yIn, customdata: nm, type: 'scatter', ...dataStyle(color, dots),
      name: 'Data', hovertemplate: hover, legendgroup: 'd', showlegend: first,
      connectgaps: false, ...axes });
    data.push({ x: view.denseX, y: log ? logY(fitDense) : fitDense, type: 'scatter', mode: 'lines',
      name: `${r.model} fit`, line: fitLine, hoverinfo: 'skip', legendgroup: 'f', showlegend: first, ...axes });
  };
  panel({}, false);
  panel({ xaxis: 'x2', yaxis: 'y2' }, true);
  data.push({ x: eRes, y: res, xaxis: 'x3', yaxis: 'y3', type: 'scatter', name: 'Residual',
    ...dataStyle(color, dots, { small: true }), showlegend: false,
    hovertemplate: (unit === 'nm' ? 'λ = %{x:.1f} nm' : 'E = %{x:.4f} eV') + '<br>data − fit = %{y:.3g}<extra></extra>' });

  const xr = [Math.min(...E), Math.max(...E)];
  const pad = (xr[1] - xr[0]) * 0.02;
  const xrange = plotRange(style, xr, unit) || [xr[0] - pad, xr[1] + pad];
  const visible = (e) => e >= xrange[0] && e <= xrange[1];
  data.push(hLine(xrange[0], xrange[1], 0, { xaxis: 'x3', yaxis: 'y3' }));

  const yLabel = norm ? 'PL intensity (norm.)' : 'PL intensity (a.u.)';
  const linExtra = norm ? { range: [Math.min(0, ...yIn.filter((v, k) => v !== null && visible(E[k]))) * 1.05, 1.05] } : {};
  const lr = logRange([...I.filter((v, k) => inR[k] && visible(E[k])),
    ...fitDense.filter((v, k) => v !== null && visible(view.denseX[k]))]);
  const xTitle = { text: X_TITLE[unit] };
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
    // less space reserved between the panels and the residual strip
    layout.yaxis.domain = [0.35, 1];
    layout.yaxis2.domain = [0.35, 1];
    layout.yaxis3.domain = [0, 0.22];
    tightForExport(layout);
    // two panels side by side (4 x 3.5 in each) plus the residual strip
    return { data, layout, exportSize: { width: 2 * EXPORT_PANEL.width, height: EXPORT_PANEL.height + 150 } };
  }
  return { data, layout };
}

/** Display metadata of the values that can be plotted against time or temperature. */
export function seriesParamMeta(model, key) {
  if (key === 'E_max') return { label: 'E<sub>max</sub>', plain: 'E_max', unit: 'eV' };
  if (key === 'FWHM') return { label: 'FWHM', plain: 'FWHM', unit: 'meV' };
  return MODELS[model].params.find((p) => p.key === key);
}

function seriesValueOf(result, model, key) {
  if (key === 'E_max') return [result.peak_energy, result.peak_energy_err];
  if (key === 'FWHM') {
    return Number.isFinite(result.fwhm)
      ? [result.fwhm * 1000, result.fwhm_err === null ? null : result.fwhm_err * 1000] : [null, null];
  }
  const idx = MODELS[model].params.findIndex((p) => p.key === key);
  return [result.popt[idx], result.perr[idx]];
}

/**
 * Value-vs-parameter plot for series analysis.
 * points: [{name, value, result, color}], opts.lines: draw gray connecting lines.
 */
export function seriesParamFigure(points, model, paramKey, kind, { lines = true, forExport = false } = {}) {
  const meta = seriesParamMeta(model, paramKey);
  const pts = [...points].sort((a, b) => a.value - b.value);
  const vals = pts.map((p) => seriesValueOf(p.result, model, paramKey));
  const layout = baseLayout();
  layout.showlegend = false;
  layout.margin = { l: 72, r: 16, t: 14, b: 50 };
  // HTML label: real subscripts (E<sub>G</sub>, w<sub>h</sub>) instead of underscores
  const title = `${meta.label}${meta.unit ? ` (${meta.unit})` : ''}`;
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
  if (forExport) return { data, layout: tightForExport(layout), exportSize: { ...EXPORT_PANEL } };
  return { data, layout };
}

/**
 * All spectra of a series in one plot, colored along the series.
 * opts.log: logarithmic intensity axis (otherwise linear).
 */
export function seriesSpectraFigure(points, kind, { forExport = false, style = {}, log = false } = {}) {
  const dots = !!style.dots;
  const pts = [...points].sort((a, b) => a.value - b.value);
  const valueUnit = kind === 'time' ? 's' : 'K';
  const norm = pts.every((p) => p.result.normalized !== false);
  const unit = pts.every((p) => p.result.nm) ? plotUnit(style) : 'eV';
  const data = [];
  let emin = Infinity, emax = -Infinity;
  for (const p of pts) {
    const v = viewOf(p.result, unit);
    emin = Math.min(emin, ...v.x);
    emax = Math.max(emax, ...v.x);
  }
  const xrange = plotRange(style, [emin, emax], unit);
  const visible = (e) => !xrange || (e >= xrange[0] && e <= xrange[1]);
  const allPos = [];
  for (const p of pts) {
    const v = viewOf(p.result, unit);
    allPos.push(...v.I.filter((y, k) => y > 0 && visible(v.x[k])));
    const label = `${formatValue(p.value)} ${valueUnit}`;
    data.push({ x: v.x, y: log ? v.I.map((y) => (y > 0 ? y : null)) : v.I,
      type: 'scatter', ...dataStyle(p.color, dots), name: label,
      hovertemplate: `${p.name}<br>${unit === 'nm' ? 'λ = %{x:.1f} nm' : 'E = %{x:.4f} eV'}<br>I = %{y:.4g}<extra></extra>` });
  }
  const yLabel = norm ? 'PL intensity (norm.)' : 'PL intensity (a.u.)';
  const layout = baseLayout();
  layout.margin.t = 20;
  layout.xaxis = axisStyle({ title: { text: X_TITLE[unit] }, ...(xrange ? { range: xrange } : {}) });
  layout.yaxis = log
    ? axisStyle({ type: 'log', range: logRange(allPos), title: { text: yLabel }, exponentformat: 'power' })
    : axisStyle({ title: { text: yLabel }, ...(norm ? { range: [0, 1.05] } : {}) });
  if (forExport) return { data, layout: tightForExport(layout), exportSize: { ...EXPORT_PANEL } };
  return { data, layout };
}

export function formatValue(v) {
  if (!Number.isFinite(v)) return '';
  return Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(3) : String(Number(v.toPrecision(5)));
}
