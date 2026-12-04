import { normalizeJob, pack, calculateQuote, toDXF, MAX_PART_ROWS } from './engine.js';
import { createJobStore, serializeJob, parseJob, toCutListCSV, MAX_JOB_FILE_BYTES } from './storage.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const colors = ['#7389d7', '#d79a77', '#78b6a2', '#d3b46b', '#aa92cc', '#76abc7', '#cf91a7', '#97ad79'];
const escapeHTML = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const mm = value => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
const currency = (value, compact = false) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: compact && Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
const clone = value => JSON.parse(JSON.stringify(value));
const defaults = {
  acrylic: { material: 'Acrylic · 3 mm', width: 2440, height: 1220, cost: 2400 },
  mdf: { material: 'MDF · 6 mm', width: 2440, height: 1220, cost: 900 },
  paper: { material: 'Print board · A1', width: 841, height: 594, cost: 180 },
};
function exampleJob() {
  return normalizeJob({
    version: 1, name: 'Retail signage kit', customer: 'Sample retail project', business: '', material: defaults.acrylic.material,
    sheet: { width: 2440, height: 1220, cost: 2400 }, settings: { gap: 4, margin: 10, allowRotation: true },
    parts: [
      { id: 'main-sign', label: 'Main sign', width: 850, height: 420, quantity: 2, color: colors[0] },
      { id: 'counter-display', label: 'Counter display', width: 420, height: 300, quantity: 6, color: colors[1] },
      { id: 'qr-stand', label: 'QR stands', width: 180, height: 240, quantity: 8, color: colors[2] },
      { id: 'name-plate', label: 'Name plates', width: 300, height: 120, quantity: 10, color: colors[3] },
      { id: 'product-tags', label: 'Product tags', width: 100, height: 80, quantity: 20, color: colors[4] },
    ],
    rates: { setup: 250, machinePerMinute: 18, machineMinutesPerSheet: 35, labor: 400, designFee: 300, markupPercent: 25, taxPercent: 0, discount: 0 },
  });
}
const state = { job: exampleJob(), result: null, quote: null, valid: true, dirty: false, saved: false, sheet: 0, selectedPart: null };
let jobStore, storageError, toastTimer, recalcTimer, confirmAction;
try { jobStore = createJobStore(window.localStorage); }
catch (error) { storageError = error; }

function toast(message) {
  $('#toast').textContent = message; $('#toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 4600);
}
function markDirty() {
  state.dirty = true; state.saved = false;
  $('#save-state').textContent = 'Unsaved changes'; $('.job-state').classList.remove('saved');
}
function requestReplace(action, message = 'Save or export your current job first if you want to keep these changes.') {
  if (!state.dirty) { action(); return; }
  confirmAction = action; $('#confirm-title').textContent = 'Replace unsaved changes?';
  $('#confirm-message').textContent = message; $('#confirm-proceed').textContent = 'Replace job';
  $('#confirm-dialog').showModal();
}
$('#confirm-cancel').addEventListener('click', () => { confirmAction = null; $('#confirm-dialog').close(); });
$('#confirm-proceed').addEventListener('click', () => { const action = confirmAction; confirmAction = null; $('#confirm-dialog').close(); action?.(); });
$('#confirm-dialog').addEventListener('cancel', () => { confirmAction = null; });
window.addEventListener('beforeunload', event => { if (state.dirty) { event.preventDefault(); event.returnValue = ''; } });

function updateSavedCount() {
  try { if (!jobStore) throw storageError; $('#saved-count').textContent = String(jobStore.list().length); }
  catch (error) { $('#saved-count').textContent = '—'; $('#saved-count').title = error?.message || 'Local saving unavailable.'; }
}
function syncInputs() {
  const j = state.job;
  const values = {
    'job-name': j.name, customer: j.customer, business: j.business,
    'sheet-width': j.sheet.width, 'sheet-height': j.sheet.height, 'sheet-cost': j.sheet.cost,
    gap: j.settings.gap, margin: j.settings.margin, setup: j.rates.setup, labor: j.rates.labor,
    'machine-rate': j.rates.machinePerMinute, 'machine-time': j.rates.machineMinutesPerSheet,
    'design-fee': j.rates.designFee, markup: j.rates.markupPercent, tax: j.rates.taxPercent, discount: j.rates.discount,
  };
  Object.entries(values).forEach(([id, value]) => { document.getElementById(id).value = value ?? ''; });
  $('#rotation').checked = j.settings.allowRotation;
  const preset = Object.keys(defaults).find(key => defaults[key].material === j.material);
  $('#material-select').value = preset || 'custom'; $('#material-name').hidden = Boolean(preset); $('#material-name').value = j.material;
  const stock = `${j.sheet.width}x${j.sheet.height}`;
  $('#stock-size').value = [...$('#stock-size').options].some(option => option.value === stock) ? stock : 'custom';
  renderParts();
}
function renderParts() {
  $('#parts-body').replaceChildren();
  for (const part of state.job.parts) {
    const row = document.createElement('tr'); row.dataset.part = part.id;
    row.innerHTML = `<td><div class="part-name-cell"><span class="part-swatch" style="--color:${part.color}"></span><input type="text" maxlength="80" aria-label="Part name" data-field="label" value="${escapeHTML(part.label)}"></div></td>
      <td><input type="number" min="1" max="20000" step="0.1" aria-label="${escapeHTML(part.label)} width in mm" data-field="width" value="${part.width}"></td>
      <td><input type="number" min="1" max="20000" step="0.1" aria-label="${escapeHTML(part.label)} height in mm" data-field="height" value="${part.height}"></td>
      <td><input type="number" min="1" max="500" step="1" aria-label="${escapeHTML(part.label)} quantity" data-field="quantity" value="${part.quantity}"></td>
      <td><input type="checkbox" aria-label="Allow ${escapeHTML(part.label)} to rotate" data-field="rotate" ${part.rotate ? 'checked' : ''}></td>
      <td><button class="remove-part" aria-label="Remove ${escapeHTML(part.label)}" title="Remove piece">×</button></td>`;
    row.querySelectorAll('input').forEach(input => input.addEventListener('input', () => {
      const field = input.dataset.field;
      part[field] = field === 'label' ? input.value : field === 'rotate' ? input.checked : input.value === '' ? NaN : Number(input.value);
      markDirty(); scheduleCalculation();
    }));
    row.querySelector('.remove-part').addEventListener('click', () => {
      state.job.parts = state.job.parts.filter(p => p.id !== part.id); state.selectedPart = null;
      markDirty(); renderParts(); calculate();
    });
    $('#parts-body').append(row);
  }
  $('#part-type-count').textContent = String(state.job.parts.length);
  $('#add-part').disabled = state.job.parts.length >= MAX_PART_ROWS;
}
function scheduleCalculation() { clearTimeout(recalcTimer); recalcTimer = setTimeout(calculate, 120); }
function validJob() {
  clearTimeout(recalcTimer);
  return normalizeJob(state.job);
}
function calculate() {
  clearTimeout(recalcTimer);
  try {
    const job = validJob();
    state.result = pack(job); state.quote = calculateQuote(job, state.result); state.valid = true;
    state.sheet = Math.min(state.sheet, Math.max(0, state.result.sheets.length - 1));
    $('#validation-banner').hidden = true;
    renderMetrics(job); renderLayout(job); renderQuote(job); updateExportButtons();
    return true;
  } catch (error) {
    state.valid = false;
    $('#validation-banner').textContent = `Check your inputs: ${error.message} The layout below is the last valid result.`;
    $('#validation-banner').hidden = false;
    $('#metric-quote').textContent = '—'; $('#metric-unit').textContent = 'Fix the highlighted input issue';
    $('#quote-total').textContent = 'Check inputs'; $('#quote-per-piece').textContent = 'Correct the input issue to update pricing';
    updateExportButtons(); return false;
  }
}
function updateExportButtons() {
  const hasPieces = state.valid && Boolean(state.result?.placed);
  for (const id of ['export-dxf', 'export-svg', 'export-csv']) document.getElementById(id).disabled = !hasPieces;
  $('#print-quote').disabled = !hasPieces || Boolean(state.result?.unplaced.length);
  $('#export-json').disabled = !state.valid;
  $('#save-job').disabled = !state.valid;
}
function renderMetrics(job) {
  const { result, quote } = state;
  $('#metric-sheets').textContent = String(result.sheets.length).padStart(2, '0');
  $('#metric-stock').textContent = `${mm(job.sheet.width)} × ${mm(job.sheet.height)} mm stock`;
  $('#metric-utilization').textContent = `${result.utilization.toFixed(1)}%`;
  $('#metric-waste').textContent = `${(result.wasteArea / 1e6).toFixed(2)} m² unused material`;
  $('#metric-pieces').textContent = `${result.placed}/${result.requested}`;
  $('#metric-types').textContent = result.unplaced.length ? `${result.requested - result.placed} pieces need attention` : `${job.parts.length} part types · all fit`;
  $('#metric-quote').textContent = result.unplaced.length || !result.placed ? '—' : currency(quote.total, true);
  $('#metric-unit').textContent = result.unplaced.length ? 'Fix unplaced pieces to quote' : `${currency(quote.costPerPiece)} average / piece`;
  $('#parts-summary').textContent = `${job.parts.length} types · ${result.requested} pieces`;
}
function blend(hex, amount, target = 255) {
  const n = parseInt(hex.slice(1), 16);
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map(c => Math.round(c + (target - c) * amount).toString(16).padStart(2, '0')).join('')}`;
}
function sheetSVG(job, result, sheetIndex, exporting = false) {
  const sheet = result.sheets[sheetIndex]; if (!sheet) return '';
  const { width, height } = job.sheet;
  const gutter = exporting ? 0 : Math.max(width * .058, height * .07);
  const font = Math.max(width / 47, height / 26);
  const viewBox = exporting ? `0 0 ${width} ${height}` : `${-gutter} ${-gutter} ${width + gutter * 2} ${height + gutter * 1.8}`;
  const parts = sheet.placements.map(p => {
    const index = job.parts.findIndex(part => part.id === p.partId) + 1;
    const short = p.width < Math.max(font * 3.5, p.label.length * font * .44 + font * .6) || p.height < font * 2.5;
    const hasLabel = p.width > font * .65 && p.height > font * .8;
    const full = p.width > font * 6 && p.height > font * 3;
    const title = `${p.label}: ${mm(p.width)} × ${mm(p.height)} mm${p.rotated ? ' · rotated 90°' : ''}`;
    const fill = blend(p.color, .69), stroke = blend(p.color, .37), text = blend(p.color, .17, 35);
    return `<g class="part-shape${state.selectedPart === p.partId ? ' selected' : ''}" data-part-id="${escapeHTML(p.partId)}" data-piece-id="${escapeHTML(p.id)}"${exporting ? '' : ` tabindex="0" role="button" aria-label="${escapeHTML(title)}"`}>
      <title>${escapeHTML(title)}</title><rect x="${p.x}" y="${p.y}" width="${p.width}" height="${p.height}" rx="0" fill="${fill}" stroke="${stroke}" stroke-width=".8" vector-effect="non-scaling-stroke"/>
      <clipPath id="clip-${p.id}"><rect x="${p.x + font * .1}" y="${p.y}" width="${Math.max(0, p.width - font * .2)}" height="${p.height}"/></clipPath>
      ${hasLabel ? `<g clip-path="url(#clip-${p.id})" text-anchor="middle" font-family="system-ui,sans-serif" fill="${text}" pointer-events="none"><text x="${p.x + p.width / 2}" y="${p.y + p.height / 2 - (full ? font * .23 : -font * .28)}" font-size="${short ? font * .66 : font * .76}" font-weight="550">${escapeHTML(short ? `P${index}` : p.label)}</text>${full ? `<text x="${p.x + p.width / 2}" y="${p.y + p.height / 2 + font * .86}" font-size="${font * .59}" opacity=".7">${mm(p.width)} × ${mm(p.height)}</text>` : ''}</g>` : ''}</g>`;
  }).join('');
  const rulers = exporting ? '' : `<g fill="#a8afbd" stroke="#d5dae5" stroke-width=".6" vector-effect="non-scaling-stroke"><path d="M0 ${-gutter * .38}H${width}M0 ${-gutter * .55}v${gutter * .34}M${width} ${-gutter * .55}v${gutter * .34}"/><path d="M${-gutter * .35} 0V${height}M${-gutter * .51} 0h${gutter * .32}M${-gutter * .51} ${height}h${gutter * .32}"/></g><g font-family="system-ui,sans-serif" font-size="${font * .7}" fill="#a7afbd"><text x="${width / 2}" y="${-gutter * .6}" text-anchor="middle">${mm(width)} mm</text><text transform="translate(${-gutter * .6},${height / 2}) rotate(-90)" text-anchor="middle">${mm(height)} mm</text></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" ${exporting ? `width="${width}mm" height="${height}mm"` : 'role="group" aria-label="Interactive sheet layout"'} viewBox="${viewBox}"><title>${escapeHTML(job.name)} · Sheet ${sheetIndex + 1}</title><defs><pattern id="sheet-grid" width="${width / 45}" height="${width / 45}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="${width / 1900}" fill="#dfe3eb"/></pattern><pattern id="margin-hatch" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="14" stroke="#e6e9f0" stroke-width="4"/></pattern></defs>${rulers}<rect width="${width}" height="${height}" fill="#fafbfe" stroke="#cbd2df" stroke-width="1" vector-effect="non-scaling-stroke"/><rect width="${width}" height="${height}" fill="url(#sheet-grid)"/><rect width="${width}" height="${height}" fill="url(#margin-hatch)"/><rect x="${job.settings.margin}" y="${job.settings.margin}" width="${width - 2 * job.settings.margin}" height="${height - 2 * job.settings.margin}" fill="#fafbfe"/><rect x="${job.settings.margin}" y="${job.settings.margin}" width="${width - 2 * job.settings.margin}" height="${height - 2 * job.settings.margin}" fill="url(#sheet-grid)"/>${parts}</svg>`;
}
function renderLayout(job) {
  const result = state.result;
  $('#sheet-tabs').replaceChildren();
  result.sheets.forEach((sheet, i) => {
    const button = document.createElement('button'); button.textContent = `Sheet ${String(i + 1).padStart(2, '0')}`;
    button.classList.toggle('active', state.sheet === i); button.setAttribute('aria-pressed', String(state.sheet === i));
    button.addEventListener('click', () => { state.sheet = i; state.selectedPart = null; renderLayout(validJob()); });
    $('#sheet-tabs').append(button);
  });
  const sheet = result.sheets[state.sheet];
  $('#sheet-canvas').innerHTML = sheet ? sheetSVG(job, result, state.sheet) : '<div class="empty-layout"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" stroke="currentColor"/><path d="M12 7v10M7 12h10" stroke="currentColor"/></svg><strong>A sheet full of possibilities.</strong><p>Add a piece that fits your stock to see its layout here.</p></div>';
  $('#selected-piece').textContent = 'Select a piece to see its dimensions.';
  $('#sheet-fill').textContent = `${(sheet?.utilization || 0).toFixed(1)}% used on this sheet`;
  $('#utilization-bar').style.width = `${sheet?.utilization || 0}%`;
  $('#part-legend').replaceChildren();
  job.parts.forEach((part, i) => {
    const button = document.createElement('button'); button.innerHTML = `<span style="--color:${part.color}"></span>P${i + 1} ${escapeHTML(part.label)}`;
    button.dataset.partId = part.id; button.addEventListener('click', () => selectPart(part.id)); $('#part-legend').append(button);
  });
  $$('#sheet-canvas .part-shape').forEach(element => {
    const activate = () => {
      selectPart(element.dataset.partId);
      const p = sheet.placements.find(item => item.id === element.dataset.pieceId);
      $('#selected-piece').textContent = `${p.label} · ${mm(p.width)} × ${mm(p.height)} mm${p.rotated ? ' · 90° rotated' : ''}`;
    };
    element.addEventListener('click', activate);
    element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } });
  });
  const missing = result.unplaced;
  $('#unplaced-notice').hidden = !missing.length;
  if (missing.length) $('#unplaced-notice').textContent = `Not placed: ${missing.map(p => `${p.quantity} × ${p.label} (${p.reason})`).join(' ')} Fix these pieces before creating a quotation.`;
  selectPart(state.selectedPart);
}
function selectPart(id) {
  state.selectedPart = id;
  $$('#sheet-canvas .part-shape, #part-legend button').forEach(element => element.classList.toggle('selected', element.dataset.partId === id));
  $$('#parts-body tr').forEach(element => element.classList.toggle('selected', element.dataset.part === id));
}
function renderQuote(job) {
  const q = state.quote, r = state.result;
  const mapping = { 'cost-material': q.materialCost, 'cost-machine': q.machineCost, 'cost-setup': q.setupCost, 'cost-labor': q.laborCost, 'cost-design': q.designCost, 'cost-base': q.baseCost, 'cost-markup': q.markup, 'cost-discount': -q.discount, 'cost-tax': q.tax };
  Object.entries(mapping).forEach(([id, value]) => { document.getElementById(id).textContent = currency(value); });
  $('#quote-sheets').textContent = `${r.sheets.length} ${r.sheets.length === 1 ? 'sheet' : 'sheets'}`;
  $('#quote-minutes').textContent = `${mm(r.sheets.length * job.rates.machineMinutesPerSheet)} minutes`;
  $('#quote-markup').textContent = `${mm(job.rates.markupPercent)}%`;
  $('#quote-tax').textContent = `${mm(job.rates.taxPercent)}%`;
  const complete = !r.unplaced.length && r.placed > 0;
  $('#quote-total').textContent = complete ? currency(q.total, true) : 'Incomplete';
  $('#quote-per-piece').textContent = complete ? `${currency(q.costPerPiece)} average / piece` : 'Every requested piece needs to fit';
  $('.quote-footnote').textContent = complete ? 'Based on full sheets and your editable rates.' : 'Fit every piece before creating a quote.';
}
function setJob(job, { saved = false, imported = false } = {}) {
  clearTimeout(recalcTimer); state.job = normalizeJob(job); state.sheet = 0; state.selectedPart = null;
  state.dirty = imported; state.saved = saved;
  $('#save-state').textContent = saved ? 'Saved in this browser' : imported ? 'Imported · not saved' : 'Example job · not saved';
  $('.job-state').classList.toggle('saved', saved);
  syncInputs(); calculate();
}
function safeFileName() { return (state.job.name || 'sheetwise-job').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 65) || 'sheetwise-job'; }
function download(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type })); const link = document.createElement('a');
  link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
function currentCalculation() { if (!calculate()) throw new Error('Fix the input values before exporting.'); return validJob(); }
function exportAction(action) { try { action(currentCalculation()); } catch (error) { toast(error.message); } }

const fields = {
  'job-name': ['name'], customer: ['customer'], business: ['business'], 'material-name': ['material'],
  'sheet-width': ['sheet', 'width'], 'sheet-height': ['sheet', 'height'], 'sheet-cost': ['sheet', 'cost'],
  gap: ['settings', 'gap'], margin: ['settings', 'margin'],
  setup: ['rates', 'setup'], labor: ['rates', 'labor'], 'machine-rate': ['rates', 'machinePerMinute'],
  'machine-time': ['rates', 'machineMinutesPerSheet'], 'design-fee': ['rates', 'designFee'],
  markup: ['rates', 'markupPercent'], tax: ['rates', 'taxPercent'], discount: ['rates', 'discount'],
};
Object.entries(fields).forEach(([id, keys]) => {
  document.getElementById(id).addEventListener('input', event => {
    const value = event.target.type === 'number' ? (event.target.value === '' ? NaN : Number(event.target.value)) : event.target.value;
    if (keys.length === 1) state.job[keys[0]] = value; else state.job[keys[0]][keys[1]] = value;
    if (id === 'sheet-width' || id === 'sheet-height') $('#stock-size').value = 'custom';
    markDirty(); scheduleCalculation();
  });
});
$('#rotation').addEventListener('change', event => { state.job.settings.allowRotation = event.target.checked; markDirty(); calculate(); });
$('#material-select').addEventListener('change', event => {
  const preset = defaults[event.target.value];
  if (preset) { state.job.material = preset.material; state.job.sheet = { width: preset.width, height: preset.height, cost: preset.cost }; syncInputs(); }
  else { state.job.material = 'Custom material'; $('#material-name').value = state.job.material; $('#material-name').hidden = false; $('#material-name').focus(); }
  markDirty(); calculate();
});
$('#stock-size').addEventListener('change', event => {
  if (event.target.value === 'custom') { $('#sheet-width').focus(); return; }
  const [width, height] = event.target.value.split('x').map(Number);
  state.job.sheet.width = width; state.job.sheet.height = height;
  $('#sheet-width').value = width; $('#sheet-height').value = height; markDirty(); calculate();
  toast('Sheet size updated. Check that the sheet price matches your stock.');
});
$('#add-part').addEventListener('click', () => {
  if (state.job.parts.length >= MAX_PART_ROWS) { toast(`A job can have up to ${MAX_PART_ROWS} part types.`); return; }
  const index = state.job.parts.length;
  let id; do { id = `part-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`; } while (state.job.parts.some(p => p.id === id));
  state.job.parts.push({ id, label: `New piece ${index + 1}`, width: 200, height: 100, quantity: 1, color: colors[index % colors.length], rotate: true });
  markDirty(); renderParts(); calculate(); $('#parts-body tr:last-child input').focus();
});
$('#optimize').addEventListener('click', () => { if (calculate()) toast(`${state.result.placed} pieces arranged across ${state.result.sheets.length} ${state.result.sheets.length === 1 ? 'sheet' : 'sheets'}.`); });
$('#rates-toggle').addEventListener('click', () => {
  const open = $('#rates-toggle').getAttribute('aria-expanded') !== 'true';
  $('#rates-toggle').setAttribute('aria-expanded', String(open)); $('#rates-fields').hidden = !open;
  $('#rates-toggle>span').textContent = open ? '−' : '＋';
});
$('#load-sample').addEventListener('click', () => requestReplace(() => { setJob(exampleJob()); toast('Example job loaded. Rates are illustrative and editable.'); }));
$('#new-job').addEventListener('click', () => requestReplace(() => {
  const job = exampleJob(); job.name = 'Untitled job'; job.customer = ''; job.parts = [{ id: 'part-1', label: 'New piece', width: 300, height: 200, quantity: 1, color: colors[0], rotate: true }];
  setJob(job); $('#save-state').textContent = 'New job · not saved'; $('#job-name').focus(); $('#job-name').select();
}));
$('#save-job').addEventListener('click', () => {
  try {
    const job = currentCalculation(); if (!jobStore) throw storageError || new Error('Use Export job JSON to keep a copy.');
    const entry = jobStore.save(job); state.job.id = entry.id; state.dirty = false; state.saved = true;
    $('#save-state').textContent = 'Saved in this browser'; $('.job-state').classList.add('saved'); updateSavedCount(); toast('Job saved in this browser.');
  } catch (error) { toast(error.message); }
});
function renderSavedJobs() {
  $('#jobs-list').replaceChildren();
  try {
    if (!jobStore) throw storageError || new Error('Local saving is unavailable. You can still export your job as JSON.');
    const entries = jobStore.list();
    if (!entries.length) { $('#jobs-list').innerHTML = '<div class="jobs-empty">No saved jobs yet. Use Save job to keep your first layout.</div>'; return; }
    entries.forEach(entry => {
      const item = document.createElement('article'); item.className = 'saved-job';
      const count = entry.job.parts.reduce((sum, p) => sum + p.quantity, 0);
      const date = new Date(entry.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      item.innerHTML = `<div class="saved-job-info"><strong>${escapeHTML(entry.name)}</strong><small>${escapeHTML(entry.job.material)} · ${count} pieces · ${date}</small></div><button class="button button-soft open-job">Open job</button><button class="remove-saved" aria-label="Delete ${escapeHTML(entry.name)}" title="Delete saved job">×</button>`;
      item.querySelector('.open-job').addEventListener('click', () => {
        $('#jobs-dialog').close(); requestReplace(() => { setJob(entry.job, { saved: true }); toast('Saved job opened.'); });
      });
      item.querySelector('.remove-saved').addEventListener('click', () => {
        confirmAction = () => {
          try { jobStore.remove(entry.id); updateSavedCount(); renderSavedJobs(); if (state.job.id === entry.id) { delete state.job.id; markDirty(); } toast('Saved copy deleted. Any open layout is still available.'); }
          catch (error) { toast(error.message); }
        };
        $('#confirm-title').textContent = 'Delete this saved job?'; $('#confirm-message').textContent = `This removes “${entry.name}” from this browser. Keep a JSON backup if you need it.`;
        $('#confirm-proceed').textContent = 'Delete saved copy'; $('#confirm-dialog').showModal();
      });
      $('#jobs-list').append(item);
    });
  } catch (error) { const p = document.createElement('p'); p.className = 'jobs-empty'; p.textContent = error.message; $('#jobs-list').append(p); }
}
$('#saved-jobs-button').addEventListener('click', () => { renderSavedJobs(); $('#jobs-dialog').showModal(); });
$('#planner-tab').addEventListener('click', () => $('.planner-grid').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }));
$('#help-button').addEventListener('click', () => $('#help-dialog').showModal());
$$('[data-close]').forEach(button => button.addEventListener('click', () => document.getElementById(button.dataset.close).close()));
$$('dialog').forEach(dialog => dialog.addEventListener('click', event => {
  const r = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) dialog.close();
}));
$('#export-json').addEventListener('click', () => exportAction(job => { download(serializeJob(job), `${safeFileName()}.json`, 'application/json'); toast('Job backup downloaded.'); }));
$('#import-json').addEventListener('click', () => { $('#import-file').click(); });
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > MAX_JOB_FILE_BYTES) throw new Error('Job files must be smaller than 200 KB.');
    const job = parseJob(await file.text());
    // Imported files become a new local job, never silently overwrite a stored ID.
    delete job.id;
    requestReplace(() => { setJob(job, { imported: true }); toast('Job imported. Save it to keep a local copy.'); });
  } catch (error) { toast(`Could not import: ${error.message}`); }
  event.target.value = '';
});
$('#export-dxf').addEventListener('click', () => exportAction(job => {
  download(toDXF(job, state.result, state.sheet), `${safeFileName()}-sheet-${state.sheet + 1}.dxf`, 'application/dxf');
  toast(`Sheet ${state.sheet + 1} DXF downloaded. Rectangular outlines at 1:1 mm.`);
}));
$('#export-svg').addEventListener('click', () => exportAction(job => {
  download(`<?xml version="1.0" encoding="UTF-8"?>\n${sheetSVG(job, state.result, state.sheet, true)}`, `${safeFileName()}-sheet-${state.sheet + 1}.svg`, 'image/svg+xml');
  toast('Sheet SVG downloaded at its physical size in millimetres.');
}));
$('#export-csv').addEventListener('click', () => exportAction(job => {
  download('\ufeff' + toCutListCSV(job, state.result), `${safeFileName()}-cut-list.csv`, 'text/csv;charset=utf-8');
  toast('Cut list downloaded for all placed pieces across all sheets.');
}));

function quoteHTML(job) {
  const q = state.quote, result = state.result;
  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const rows = job.parts.map(p => `<tr><td>${escapeHTML(p.label)}</td><td>${mm(p.width)} × ${mm(p.height)} mm</td><td>${p.quantity}</td></tr>`).join('');
  const totals = [
    [`Material · ${result.sheets.length} ${result.sheets.length === 1 ? 'sheet' : 'sheets'}`, q.materialCost],
    ['Machine time', q.machineCost], ['Setup', q.setupCost], ['Labour', q.laborCost], ['Design', q.designCost],
    [`Markup · ${mm(job.rates.markupPercent)}%`, q.markup], ['Discount', -q.discount], [`Tax · ${mm(job.rates.taxPercent)}%`, q.tax],
  ].map(([label, amount]) => `<div><span>${escapeHTML(label)}</span><strong>${currency(amount)}</strong></div>`).join('');
  return `<article class="quote-document"><div class="document-header"><div><div class="document-brand">${escapeHTML(job.business || 'Project quotation')}</div><div class="document-tag">QUOTATION · PRINT & FABRICATION</div></div><div class="document-number">${today}<br>Currency: INR<br>Prepared with SheetWise</div></div><div class="document-customer"><span>${job.customer ? `Prepared for ${escapeHTML(job.customer)}` : 'Project estimate'}</span><strong>${escapeHTML(job.name)}</strong><span>${escapeHTML(job.material)} · ${mm(job.sheet.width)} × ${mm(job.sheet.height)} mm stock</span></div><table class="document-table"><thead><tr><th>PIECE</th><th>FINISHED SIZE</th><th>QTY</th></tr></thead><tbody>${rows}</tbody></table><div class="document-totals">${totals}<div class="document-grand-total"><span>Estimated total</span><strong>${currency(q.total)}</strong></div></div><div class="document-note">${result.placed} pieces across ${result.sheets.length} ${result.sheets.length === 1 ? 'sheet' : 'sheets'} · ${result.utilization.toFixed(1)}% material utilization.<br>Estimated from the material and processing rates entered for this job. Confirm artwork, stock availability, finishes, and delivery requirements before production.</div><div class="document-footer">Quotation only · Dimensions in millimetres · Not a tax invoice</div></article>`;
}
$('#print-quote').addEventListener('click', () => exportAction(job => {
  if (state.result.unplaced.length || !state.result.placed) { toast('Fit all your pieces before creating a quotation.'); return; }
  $('#quote-document').innerHTML = quoteHTML(job); $('#quote-dialog').showModal();
}));
$('#print-confirm').addEventListener('click', () => window.print());
$('#download-quote').addEventListener('click', () => {
  const documentHTML = $('#quote-document').innerHTML;
  const styles = `*{box-sizing:border-box}body{font:14px/1.6 system-ui,sans-serif;color:#34415a;background:#f2f4f8;margin:0}.quote-document{max-width:800px;margin:28px auto;background:white;padding:42px}.document-header{display:flex;justify-content:space-between;gap:20px;border-bottom:3px solid #626ad0;padding-bottom:24px}.document-brand{font-size:26px;font-weight:700;overflow-wrap:anywhere}.document-tag,.document-number,.document-customer span{font-size:12px;color:#7b88a1}.document-number{text-align:right}.document-customer{margin:25px 0}.document-customer strong{display:block;font-size:20px}.document-table{width:100%;border-collapse:collapse;font-size:13px}.document-table th{text-align:left;background:#eef0f8;padding:10px}.document-table td{padding:11px 10px;border-bottom:1px solid #e8eaf1}.document-table th:last-child,.document-table td:last-child{text-align:right}.document-totals{max-width:320px;margin:25px 0 0 auto}.document-totals>div{display:flex;justify-content:space-between;gap:20px;margin:9px 0}.document-grand-total{background:#eef0ff;padding:14px;font-size:19px;color:#555ebc}.document-note{border-top:1px solid #e5e9f2;margin-top:30px;padding-top:20px;color:#8693ac;font-size:12px}.document-footer{font-size:11px;color:#9ba6ba;margin-top:25px}.print-button{display:block;margin:20px auto;padding:12px 22px;color:white;background:#585ed8;border:0;border-radius:8px;cursor:pointer}@media print{@page{size:A4;margin:14mm}body{background:white}.quote-document{padding:0;margin:0;max-width:none}.print-button{display:none}.document-header,.document-totals,.document-note,tr{break-inside:avoid}thead{display:table-header-group}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media(max-width:600px){.quote-document{margin:0;padding:24px 15px}.document-brand{font-size:20px}.document-number{font-size:10px}.document-table{font-size:11px}}`;
  download(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHTML(state.job.name)} — Quotation</title><style>${styles}</style></head><body><button class="print-button" onclick="window.print()">Print / save PDF</button>${documentHTML}</body></html>`, `${safeFileName()}-quotation.html`, 'text/html;charset=utf-8');
  toast('Printable quotation downloaded. Open it and choose Print / save PDF.');
});

syncInputs(); calculate(); updateSavedCount();
