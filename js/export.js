/**
 * Export: builds the files the user ticked and downloads them
 * (a single file directly, several files as one ZIP via JSZip).
 */
import { MODELS, SERIES_PARAMS, fwhmNm } from './models.js?v=202612081223';
import { CITATION, CSV_CITE_LINE, HC_EV_NM } from './config.js?v=202612081223';
import { spectrumFigure, seriesParamFigure, seriesSpectraFigure } from './plots.js?v=202612081223';

// PNG at 4x the layout size: a 4 x 3.5 in panel becomes 1600 x 1400 px (400 dpi).
const PNG_SCALE = 4;

const stem = (name) => name.replace(/\.[^.]+$/, '').replace(/[^\w.\-]+/g, '_');
const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows) => [CSV_CITE_LINE, ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';

function paramsCsv(ctx) {
  const fitted = ctx.spectra.filter((s) => s.result);
  const meta = MODELS[ctx.model].params;
  const s = ctx.settings;
  const header = ['file', 'model'];
  if (ctx.series.enabled) header.push(ctx.series.kind === 'time' ? 'time_s' : 'temperature_K');
  meta.forEach((m) => header.push(`${m.plain}${m.unit ? `_${m.unit}` : ''}`, `${m.plain}_err`));
  header.push('lambda_G_nm', 'lambda_G_nm_err', 'E_max_eV', 'E_max_err', 'lambda_max_nm', 'lambda_max_nm_err', 'FWHM_meV', 'FWHM_meV_err', 'FWHM_nm', 'FWHM_nm_err', 'R2', 'RMS', 'reduced_chi2_unit_weights', 'n_points',
    'x_unit', 'background_correction', 'background_mode', 'background_points', 'background_edge', 'background_value',
    'background_points_low_nm', 'background_points_high_nm', 'background_mean_low_nm', 'background_mean_high_nm',
    'jacobian', 'normalized', 'range_min_eV', 'range_max_eV', 'auto_start_E_G',
    'start_values', 'lower_bounds', 'upper_bounds', 'fixed', 'warnings');
  const rows = [header];
  for (const spec of fitted) {
    const r = spec.result;
    const row = [spec.name, r.model];
    if (ctx.series.enabled) row.push(ctx.seriesValue(spec).value);
    r.popt.forEach((v, i) => row.push(v, r.fixed[i] ? 0 : r.perr[i]));
    const eg = r.popt[0];
    const pk = r.peak_energy, pkErr = r.peak_energy_err;
    const pkNm = Number.isFinite(pk) ? HC_EV_NM / pk : null;
    const bg = s.background;
    row.push(HC_EV_NM / eg, r.perr[0] === null ? null : HC_EV_NM / eg ** 2 * r.perr[0],
      pk, pkErr, pkNm, pkErr === null || pkNm === null ? null : pkNm / pk * pkErr,
      Number.isFinite(r.fwhm) ? r.fwhm * 1000 : null, Number.isFinite(r.fwhm_err) ? r.fwhm_err * 1000 : null,
      ...fwhmNm(r, HC_EV_NM),
      r.r2, r.rms, r.red_chi2, r.n_points, spec.unit,
      ...backgroundCells(bg, r.background),
      s.jacobian, s.normalize,
      s.range.min, s.range.max, s.autoX0, r.p0_used.join(' '), r.lower.join(' '), r.upper.join(' '),
      r.fixed.map((f) => (f ? 1 : 0)).join(' '), r.messages.join(' | '));
    rows.push(row);
  }
  return csv(rows);
}

/** Background columns: settings at export time and the values the fit actually used. */
function backgroundCells(bg, used) {
  const on = bg.enabled, lin = on && bg.mode === 'linear';
  return [on, on ? bg.mode : null, on && !lin ? bg.nPoints : null, on && !lin ? bg.edge : null,
    used && used.mode === 'constant' ? used.value : null,
    lin ? bg.nLow : null, lin ? bg.nHigh : null,
    used && used.mode === 'linear' ? used.low_nm_mean : null,
    used && used.mode === 'linear' ? used.high_nm_mean : null];
}

function curvesCsv(spec) {
  const r = spec.result;
  const rows = [['energy_eV', 'wavelength_nm', 'intensity_normalized', 'fit', 'residual', 'in_fit_range']];
  r.energy.forEach((e, k) => {
    const f = r.fit[k];
    rows.push([e, HC_EV_NM / e, r.intensity[k], f, f === null ? null : r.intensity[k] - f, r.in_range[k] ? 1 : 0]);
  });
  return csv(rows);
}

function preprocessedCsv(spec) {
  const r = spec.result;
  const rows = [['energy_eV', 'wavelength_nm', r.normalized === false ? 'intensity' : 'intensity_normalized']];
  r.energy.forEach((e, k) => rows.push([e, HC_EV_NM / e, r.intensity[k]]));
  return csv(rows);
}

function dataUrlToBlob(url) {
  const [head, body] = url.split(',');
  const mime = head.match(/data:([^;]+)/)[1];
  if (head.includes(';base64')) {
    const bin = atob(body);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

async function figureFiles(fig, base, formats) {
  const out = [];
  const { width, height } = fig.exportSize || { width: 800, height: 500 };
  const opts = { width, height };
  const pt = (px) => px * 0.72;  // 100 px per inch in the layout, 72 pt per inch in the PDF
  if (formats.includes('png') || formats.includes('pdf')) {
    const png = await Plotly.toImage(fig, { ...opts, format: 'png', scale: PNG_SCALE });
    if (formats.includes('png')) out.push({ name: `${base}.png`, blob: dataUrlToBlob(png) });
    if (formats.includes('pdf')) {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: width >= height ? 'landscape' : 'portrait', unit: 'pt',
        format: [pt(width), pt(height)], compress: true });
      doc.addImage(png, 'PNG', 0, 0, pt(width), pt(height), undefined, 'FAST');
      doc.setProperties({ title: base, subject: `Please cite: ${CITATION.text}` });
      out.push({ name: `${base}.pdf`, blob: doc.output('blob') });
    }
  }
  if (formats.includes('svg')) {
    const svg = await Plotly.toImage(fig, { ...opts, format: 'svg' });
    out.push({ name: `${base}.svg`, blob: dataUrlToBlob(svg) });
  }
  return out;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * @param {object} ctx      {spectra, model, settings, series, seriesValue, seriesPoints}
 * @param {string[]} choices values of the ticked export checkboxes
 * @param {(text:string)=>void} status
 */
export async function runExport(ctx, choices, status) {
  const fitted = ctx.spectra.filter((s) => s.result);
  if (!choices.length) { status('Please tick at least one item.'); return; }
  if (!fitted.length) { status('Nothing to export yet: no successful fits.'); return; }

  const files = [];
  const multi = fitted.length > 1;
  const dir = (folder, name) => (multi ? `${folder}/${name}` : name);
  if (choices.includes('params')) files.push({ name: 'gala_fit_parameters.csv', text: paramsCsv(ctx) });
  if (choices.includes('curves')) {
    for (const s of fitted) files.push({ name: dir('fitted_curves', `${stem(s.name)}_fit.csv`), text: curvesCsv(s) });
  }
  if (choices.includes('preprocessed')) {
    for (const s of fitted) files.push({ name: dir('preprocessed', `${stem(s.name)}_energy.csv`), text: preprocessedCsv(s) });
  }
  const formats = ['png', 'svg', 'pdf'].filter((f) => choices.includes(f));
  if (formats.length) {
    let k = 0;
    for (const s of fitted) {
      status(`Rendering plot ${++k} of ${fitted.length}…`);
      const fig = spectrumFigure(s, { forExport: true, color: ctx.colorFor(s), style: ctx.plotStyle });
      for (const f of await figureFiles(fig, stem(s.name), formats)) files.push({ name: dir('plots', f.name), blob: f.blob });
    }
  }
  if (choices.includes('series') && ctx.series.enabled && ctx.seriesPoints.length) {
    status('Rendering series plots…');
    for (const key of SERIES_PARAMS[ctx.model]) {
      const fig = seriesParamFigure(ctx.seriesPoints, ctx.model, key, ctx.series.kind, { lines: ctx.series.lines, forExport: true });
      for (const f of await figureFiles(fig, `series_${key}`, ['png', 'svg'])) files.push({ name: `series/${f.name}`, blob: f.blob });
    }
    for (const log of [false, true]) {
      const sf = seriesSpectraFigure(ctx.seriesPoints, ctx.series.kind, { forExport: true, style: ctx.plotStyle, log });
      const base = log ? 'series_spectra_log' : 'series_spectra_linear';
      for (const f of await figureFiles(sf, base, ['png', 'svg'])) files.push({ name: `series/${f.name}`, blob: f.blob });
    }
  }

  if (files.length === 1) {
    const f = files[0];
    download(f.blob || new Blob([f.text], { type: 'text/csv' }), f.name.split('/').pop());
  } else {
    status('Creating ZIP…');
    const zip = new JSZip();
    zip.file('CITATION.txt', `If you use these results, please cite:\n\n${CITATION.text}\n\nBibTeX:\n${CITATION.bibtex}\n`);
    for (const f of files) zip.file(f.name, f.blob || f.text);
    download(await zip.generateAsync({ type: 'blob' }), 'gala_export.zip');
  }
  status(`Downloaded ${files.length} file${files.length === 1 ? '' : 's'}.`);
}
