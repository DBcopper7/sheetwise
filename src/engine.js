/** SheetWise: deterministic rectangular nesting and transparent cost estimates. */
export const MAX_PART_ROWS = 40;
export const MAX_PIECES = 500;
export const MAX_SHEETS = 50;
const EPSILON = 1e-7;
const COLORS = ['#6977e8', '#3fae95', '#e6a24b', '#ad78cc', '#df7e83', '#4d9bc4', '#93a85e', '#cb8d61'];

function number(value, label, minimum, maximum) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new TypeError(`${label} must be a number between ${minimum} and ${maximum}.`);
  }
  return value;
}

function text(value, fallback, label, maximum = 80) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(`${label} must contain at most ${maximum} characters of text.`);
  }
  return value.trim() || fallback;
}

function identifier(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) {
    throw new TypeError(`${label} must contain only letters, numbers, dashes, or underscores.`);
  }
  return value;
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`);
  return value;
}

function boolean(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new TypeError(`${label} must be true or false.`);
  return value;
}

// Round the number's decimal representation; binary floats such as 10.075
// otherwise sometimes round a paise down before integer arithmetic begins.
function cents(amount) {
  const [mantissa, exponent = '0'] = amount.toString().split('e');
  const fractionDigits = (mantissa.split('.')[1] || '').length;
  const digits = BigInt(mantissa.replace('.', ''));
  const shift = Number(exponent) - fractionDigits + 2;
  if (shift >= 0) return Number(digits * 10n ** BigInt(shift));
  const divisor = 10n ** BigInt(-shift);
  return Number((digits + divisor / 2n) / divisor);
}
const money = amount => cents(amount) / 100;

/** Validate editable inputs and discard all unknown properties and saved layouts. */
export function normalizeJob(raw) {
  record(raw, 'Job');
  if (raw.version !== undefined && raw.version !== 1) throw new TypeError('This job version is not supported.');
  const rawSheet = record(raw.sheet, 'Sheet');
  const rawSettings = raw.settings === undefined ? {} : record(raw.settings, 'Settings');
  const rawRates = raw.rates === undefined ? {} : record(raw.rates, 'Rates');
  const sheet = {
    width: number(rawSheet.width, 'Sheet width', 1, 20_000),
    height: number(rawSheet.height, 'Sheet height', 1, 20_000),
    cost: money(number(rawSheet.cost ?? 0, 'Sheet cost', 0, 10_000_000)),
  };
  const settings = {
    gap: number(rawSettings.gap ?? 3, 'Part gap', 0, 1000),
    margin: number(rawSettings.margin ?? 10, 'Edge margin', 0, 1000),
    allowRotation: boolean(rawSettings.allowRotation, true, 'Rotation setting'),
  };
  if (settings.margin * 2 >= Math.min(sheet.width, sheet.height)) {
    throw new RangeError('Edge margins must leave some usable sheet area.');
  }
  if (!Array.isArray(raw.parts) || raw.parts.length > MAX_PART_ROWS) {
    throw new RangeError(`A job can contain at most ${MAX_PART_ROWS} different part rows.`);
  }
  const ids = new Set();
  let quantity = 0;
  const parts = raw.parts.map((value, i) => {
    const part = record(value, `Part ${i + 1}`);
    const id = identifier(part.id, `part-${i + 1}`, 'Part ID');
    if (ids.has(id)) throw new TypeError('Each part row must have a unique ID.');
    ids.add(id);
    const count = number(part.quantity, `Part ${i + 1} quantity`, 1, MAX_PIECES);
    if (!Number.isInteger(count)) throw new TypeError('Part quantities must be whole numbers.');
    quantity += count;
    const color = part.color ?? COLORS[i % COLORS.length];
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
      throw new TypeError('Part colors must be six-digit hex colors.');
    }
    return {
      id, label: text(part.label, `Part ${i + 1}`, 'Part label'),
      width: number(part.width, `Part ${i + 1} width`, 1, 20_000),
      height: number(part.height, `Part ${i + 1} height`, 1, 20_000),
      quantity: count, color: color.toLowerCase(),
      rotate: boolean(part.rotate, true, 'Part rotation setting'),
    };
  });
  if (quantity > MAX_PIECES) throw new RangeError(`A job can contain at most ${MAX_PIECES} pieces in total.`);
  const rates = {};
  for (const key of ['setup', 'machinePerMinute', 'labor', 'designFee', 'discount']) {
    rates[key] = money(number(rawRates[key] ?? 0, key, 0, 10_000_000));
  }
  rates.machineMinutesPerSheet = number(rawRates.machineMinutesPerSheet ?? 0, 'Machine minutes per sheet', 0, 10_000);
  rates.markupPercent = number(rawRates.markupPercent ?? 0, 'Markup percentage', 0, 500);
  rates.taxPercent = number(rawRates.taxPercent ?? 0, 'Tax percentage', 0, 100);
  const job = {
    version: 1,
    name: text(raw.name, 'Untitled job', 'Job name'),
    customer: text(raw.customer, '', 'Customer name', 120),
    business: text(raw.business, '', 'Business name', 120),
    material: text(raw.material, 'Custom material', 'Material name'),
    sheet, settings, parts, rates,
  };
  if (raw.id !== undefined) job.id = identifier(raw.id, undefined, 'Job ID');
  return job;
}

function contains(outer, inner) {
  return inner.x >= outer.x - EPSILON && inner.y >= outer.y - EPSILON
    && inner.x + inner.w <= outer.x + outer.w + EPSILON
    && inner.y + inner.h <= outer.y + outer.h + EPSILON;
}

function prune(rectangles) {
  return rectangles.filter((rect, i) => rect.w > EPSILON && rect.h > EPSILON
    && !rectangles.some((other, j) => i !== j && contains(other, rect)
      && (j < i || !contains(rect, other))));
}

function occupy(free, used) {
  const rectangles = [];
  for (const rect of free) {
    if (used.x >= rect.x + rect.w - EPSILON || used.x + used.w <= rect.x + EPSILON
      || used.y >= rect.y + rect.h - EPSILON || used.y + used.h <= rect.y + EPSILON) {
      rectangles.push(rect); continue;
    }
    if (used.x > rect.x + EPSILON) rectangles.push({ x: rect.x, y: rect.y, w: used.x - rect.x, h: rect.h });
    if (used.x + used.w < rect.x + rect.w - EPSILON) rectangles.push({ x: used.x + used.w, y: rect.y, w: rect.x + rect.w - used.x - used.w, h: rect.h });
    if (used.y > rect.y + EPSILON) rectangles.push({ x: rect.x, y: rect.y, w: rect.w, h: used.y - rect.y });
    if (used.y + used.h < rect.y + rect.h - EPSILON) rectangles.push({ x: rect.x, y: used.y + used.h, w: rect.w, h: rect.y + rect.h - used.y - used.h });
  }
  return prune(rectangles);
}

function less(left, right) {
  if (!right) return true;
  for (let i = 0; i < left.length; i++) {
    if (Math.abs(left[i] - right[i]) > EPSILON) return left[i] < right[i];
  }
  return false;
}

function orientations(piece, job) {
  const variants = [{ width: piece.width, height: piece.height, rotated: false }];
  if (job.settings.allowRotation && piece.rotate && piece.width !== piece.height) {
    variants.push({ width: piece.height, height: piece.width, rotated: true });
  }
  return variants;
}

function bestFit(sheets, piece, job) {
  let best;
  const gap = job.settings.gap;
  for (let index = 0; index < sheets.length; index++) {
    for (const free of sheets[index].free) {
      for (const variant of orientations(piece, job)) {
        const w = variant.width + gap, h = variant.height + gap;
        if (w > free.w + EPSILON || h > free.h + EPSILON) continue;
        const leftoverX = free.w - w, leftoverY = free.h - h;
        const score = [Math.min(leftoverX, leftoverY), Math.max(leftoverX, leftoverY), index, free.y, free.x, Number(variant.rotated)];
        if (!best || less(score, best.score)) best = { index, x: free.x, y: free.y, w, h, ...variant, score };
      }
    }
  }
  return best;
}

function attempt(job, pieces) {
  const sheets = [], rejected = [];
  const margin = job.settings.margin, gap = job.settings.gap;
  const usableWidth = job.sheet.width - 2 * margin, usableHeight = job.sheet.height - 2 * margin;
  for (const piece of pieces) {
    if (!orientations(piece, job).some(v => v.width <= usableWidth + EPSILON && v.height <= usableHeight + EPSILON)) {
      const canRotateToFit = piece.height <= usableWidth + EPSILON && piece.width <= usableHeight + EPSILON;
      rejected.push({ ...piece, reason: canRotateToFit ? 'Needs rotation or a larger sheet.' : 'Too large for the usable sheet area.' });
      continue;
    }
    let fit = bestFit(sheets, piece, job);
    if (!fit && sheets.length < MAX_SHEETS) {
      // Padding on the far edges lets a last part touch the requested margin;
      // the gap is required between parts, not outside the usable sheet.
      sheets.push({ placements: [], free: [{ x: 0, y: 0, w: usableWidth + gap, h: usableHeight + gap }] });
      fit = bestFit(sheets, piece, job);
    }
    if (!fit) { rejected.push({ ...piece, reason: `Reached the ${MAX_SHEETS}-sheet project limit.` }); continue; }
    const sheet = sheets[fit.index];
    sheet.placements.push({
      id: piece.instanceId, partId: piece.id, label: piece.label,
      x: fit.x + margin, y: fit.y + margin, width: fit.width, height: fit.height,
      rotated: fit.rotated, color: piece.color,
    });
    sheet.free = occupy(sheet.free, fit);
  }
  return { sheets, rejected };
}

/**
 * Best-short-side-fit MaxRects, tried with four deterministic orderings. This
 * is a practical heuristic for rectangles, not a guarantee of a global optimum.
 */
export function pack(input) {
  const job = normalizeJob(input);
  const pieces = job.parts.flatMap(part => Array.from({ length: part.quantity }, (_, i) => ({ ...part, instanceId: `${part.id}--${i + 1}` })));
  const ordering = [
    p => [-(p.width * p.height), -Math.max(p.width, p.height), -Math.min(p.width, p.height)],
    p => [-Math.max(p.width, p.height), -(p.width * p.height), -Math.min(p.width, p.height)],
    p => [-p.height, -p.width, -(p.width * p.height)],
    p => [-p.width, -p.height, -(p.width * p.height)],
  ];
  let best, score;
  for (const rank of ordering) {
    const sorted = pieces.map((piece, index) => ({ piece, index, rank: rank(piece) })).sort((a, b) => {
      for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
      return a.index - b.index;
    }).map(value => value.piece);
    // Also keep the unrotated baseline so enabling rotation can never make
    // this heuristic place fewer pieces or require more sheets.
    const variants = job.settings.allowRotation
      ? [job, { ...job, settings: { ...job.settings, allowRotation: false } }]
      : [job];
    for (const variant of variants) {
      const result = attempt(variant, sorted);
      const lastArea = result.sheets.at(-1)?.placements.reduce((sum, p) => sum + p.width * p.height, 0) ?? 0;
      const candidateScore = [result.rejected.length, result.sheets.length, lastArea];
      if (!best || less(candidateScore, score)) { best = result; score = candidateScore; }
    }
  }
  const unitSheetArea = job.sheet.width * job.sheet.height;
  const sheets = best.sheets.map((sheet, index) => {
    const usedArea = sheet.placements.reduce((sum, p) => sum + p.width * p.height, 0);
    return { index, placements: sheet.placements, usedArea, utilization: usedArea / unitSheetArea * 100 };
  });
  const unplacedMap = new Map();
  for (const piece of best.rejected) {
    const key = `${piece.id}:${piece.reason}`;
    if (!unplacedMap.has(key)) unplacedMap.set(key, { partId: piece.id, label: piece.label, quantity: 0, reason: piece.reason });
    unplacedMap.get(key).quantity++;
  }
  const partArea = sheets.reduce((sum, sheet) => sum + sheet.usedArea, 0);
  const sheetArea = sheets.length * unitSheetArea;
  return {
    sheets, unplaced: [...unplacedMap.values()],
    requested: pieces.length, placed: pieces.length - best.rejected.length,
    partArea, sheetArea, utilization: sheetArea ? partArea / sheetArea * 100 : 0,
    wasteArea: Math.max(0, sheetArea - partArea),
    cutLength: sheets.reduce((sum, sheet) => sum + sheet.placements.reduce((s, p) => s + 2 * (p.width + p.height), 0), 0),
    algorithm: 'MaxRects · best short side · 4 orderings',
  };
}

/** All intermediate monetary values are integer paise/cents, then displayed. */
export function calculateQuote(input, result = pack(input)) {
  const job = normalizeJob(input), rate = job.rates;
  const materialCost = result.sheets.length * cents(job.sheet.cost);
  const machineCost = Math.round(result.sheets.length * rate.machineMinutesPerSheet * cents(rate.machinePerMinute));
  const setupCost = cents(rate.setup), laborCost = cents(rate.labor), designCost = cents(rate.designFee);
  const baseCost = materialCost + machineCost + setupCost + laborCost + designCost;
  const markup = Math.round(baseCost * rate.markupPercent / 100);
  const discount = Math.min(cents(rate.discount), baseCost + markup);
  const subtotal = baseCost + markup - discount;
  const tax = Math.round(subtotal * rate.taxPercent / 100);
  const total = subtotal + tax;
  return {
    materialCost: materialCost / 100, machineCost: machineCost / 100,
    setupCost: setupCost / 100, laborCost: laborCost / 100, designCost: designCost / 100,
    baseCost: baseCost / 100, markup: markup / 100, discount: discount / 100,
    subtotal: subtotal / 100, tax: tax / 100, total: total / 100,
    costPerPiece: result.placed ? Math.round(total / result.placed) / 100 : 0,
    materialUtilization: result.utilization,
  };
}

/** One 1:1 mm sheet per ASCII DXF. Rectangular planning contours, no toolpaths. */
export function toDXF(input, result = pack(input), sheetIndex = 0) {
  const job = normalizeJob(input);
  if (!Number.isInteger(sheetIndex) || sheetIndex < 0 || sheetIndex >= result.sheets.length) {
    throw new RangeError('Choose a sheet that contains placed parts before exporting.');
  }
  const data = [];
  const pair = (code, value) => { data.push(String(code), String(value)); };
  const coordinate = value => Number(value.toFixed(6)).toString();
  pair(0, 'SECTION'); pair(2, 'HEADER'); pair(9, '$ACADVER'); pair(1, 'AC1024');
  pair(9, '$INSUNITS'); pair(70, 4); pair(9, '$MEASUREMENT'); pair(70, 1);
  pair(9, '$EXTMIN'); pair(10, 0); pair(20, 0); pair(30, 0);
  pair(9, '$EXTMAX'); pair(10, coordinate(job.sheet.width)); pair(20, coordinate(job.sheet.height)); pair(30, 0);
  pair(0, 'ENDSEC');
  pair(0, 'SECTION'); pair(2, 'TABLES');
  pair(0, 'TABLE'); pair(2, 'LTYPE'); pair(5, '10'); pair(330, 0); pair(100, 'AcDbSymbolTable'); pair(70, 1);
  pair(0, 'LTYPE'); pair(5, '11'); pair(330, '10'); pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbLinetypeTableRecord');
  pair(2, 'CONTINUOUS'); pair(70, 0); pair(3, 'Solid line'); pair(72, 65); pair(73, 0); pair(40, 0);
  pair(0, 'ENDTAB');
  pair(0, 'TABLE'); pair(2, 'LAYER'); pair(5, '20'); pair(330, 0); pair(100, 'AcDbSymbolTable'); pair(70, 2);
  for (const [name, color, handle] of [['SHEET', 8, '21'], ['PARTS', 3, '22']]) {
    pair(0, 'LAYER'); pair(5, handle); pair(330, '20'); pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbLayerTableRecord');
    pair(2, name); pair(70, 0); pair(62, color); pair(6, 'CONTINUOUS');
  }
  pair(0, 'ENDTAB'); pair(0, 'ENDSEC');
  pair(0, 'SECTION'); pair(2, 'BLOCKS'); pair(0, 'ENDSEC');
  pair(0, 'SECTION'); pair(2, 'ENTITIES'); pair(999, 'SheetWise: rectangular planning layout in millimetres. No machine toolpaths.');
  let handle = 256;
  const rectangle = (x, y, width, height, layer) => {
    pair(0, 'LWPOLYLINE'); pair(5, (handle++).toString(16).toUpperCase());
    pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbPolyline'); pair(90, 4); pair(70, 1);
    for (const [px, py] of [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]) {
      pair(10, coordinate(px)); pair(20, coordinate(py));
    }
  };
  rectangle(0, 0, job.sheet.width, job.sheet.height, 'SHEET');
  for (const part of result.sheets[sheetIndex].placements) {
    rectangle(part.x, job.sheet.height - part.y - part.height, part.width, part.height, 'PARTS');
  }
  pair(0, 'ENDSEC'); pair(0, 'EOF');
  return `${data.join('\r\n')}\r\n`;
}
