import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJob, pack, calculateQuote, toDXF, MAX_PIECES, MAX_SHEETS } from '../src/engine.js';

function job(overrides = {}) {
  return {
    version: 1, name: 'Test job', material: 'Example acrylic',
    sheet: { width: 100, height: 100, cost: 100 },
    settings: { gap: 0, margin: 0, allowRotation: true },
    parts: [{ id: 'panel', label: 'Panel', width: 50, height: 50, quantity: 4 }],
    rates: {}, ...overrides,
  };
}

function verifyGeometry(input, result) {
  const normalized = normalizeJob(input), { margin, gap } = normalized.settings;
  const ids = new Set(), counts = new Map();
  for (const sheet of result.sheets) {
    for (const p of sheet.placements) {
      assert.ok(!ids.has(p.id), `Duplicate placed ID ${p.id}`); ids.add(p.id);
      const original = normalized.parts.find(part => part.id === p.partId);
      assert.ok(original);
      assert.equal(p.width, p.rotated ? original.height : original.width);
      assert.equal(p.height, p.rotated ? original.width : original.height);
      if (p.rotated) assert.ok(normalized.settings.allowRotation && original.rotate);
      assert.ok(p.x >= margin - 1e-6 && p.y >= margin - 1e-6);
      assert.ok(p.x + p.width <= normalized.sheet.width - margin + 1e-6);
      assert.ok(p.y + p.height <= normalized.sheet.height - margin + 1e-6);
      counts.set(p.partId, (counts.get(p.partId) || 0) + 1);
    }
    for (let i = 0; i < sheet.placements.length; i++) {
      for (let j = i + 1; j < sheet.placements.length; j++) {
        const a = sheet.placements[i], b = sheet.placements[j];
        const separated = a.x + a.width + gap <= b.x + 1e-6 || b.x + b.width + gap <= a.x + 1e-6
          || a.y + a.height + gap <= b.y + 1e-6 || b.y + b.height + gap <= a.y + 1e-6;
        assert.ok(separated, `Overlap or insufficient gap: ${a.id} / ${b.id}`);
      }
    }
    assert.ok(sheet.utilization >= 0 && sheet.utilization <= 100 + 1e-6);
  }
  for (const missing of result.unplaced) counts.set(missing.partId, (counts.get(missing.partId) || 0) + missing.quantity);
  for (const part of normalized.parts) assert.equal(counts.get(part.id), part.quantity);
  assert.equal(result.placed, ids.size);
  assert.equal(result.requested, result.placed + result.unplaced.reduce((sum, p) => sum + p.quantity, 0));
  assert.ok(Math.abs(result.partArea + result.wasteArea - result.sheetArea) < 1e-5);
}

test('normalization preserves job identity and quote names while stripping unknown state', () => {
  const raw = job({ id: 'quote-42', customer: '  Example customer  ', business: 'My studio', layout: { unsafe: true } });
  raw.parts[0].mystery = 'ignored';
  const normalized = normalizeJob(raw);
  assert.equal(normalized.id, 'quote-42');
  assert.equal(normalized.customer, 'Example customer');
  assert.equal(normalized.business, 'My studio');
  assert.equal(normalized.rates.designFee, 0);
  assert.equal(normalized.parts[0].rotate, true);
  assert.match(normalized.parts[0].color, /^#[0-9a-f]{6}$/);
  assert.equal('layout' in normalized, false);
  assert.equal('mystery' in normalized.parts[0], false);
});

test('invalid imports, duplicate IDs, oversized quantities, unsafe colors, and non-finite inputs are rejected', () => {
  const invalid = [
    null, [], job({ version: 2 }), job({ sheet: { width: NaN, height: 100 } }),
    job({ sheet: { width: 100, height: -1 } }),
    job({ settings: { margin: 50 } }), job({ settings: { allowRotation: 'yes' } }),
    job({ customer: 'x'.repeat(121) }), job({ business: 'bad\nname' }),
    job({ id: '<script>' }), job({ rates: { taxPercent: 101 } }),
    job({ parts: [{ width: 10, height: 10, quantity: 1.1 }] }),
    job({ parts: [{ width: 10, height: 10, quantity: MAX_PIECES + 1 }] }),
    job({ parts: [{ width: 10, height: 10, quantity: 300 }, { width: 10, height: 10, quantity: 201 }] }),
    job({ parts: Array.from({ length: 41 }, () => ({ width: 1, height: 1, quantity: 1 })) }),
    job({ parts: [{ id: 'same', width: 1, height: 1, quantity: 1 }, { id: 'same', width: 1, height: 1, quantity: 1 }] }),
    job({ parts: [{ width: 1, height: 1, quantity: 1, color: 'url(evil)' }] }),
    job({ parts: [{ width: Infinity, height: 1, quantity: 1 }] }),
  ];
  for (const value of invalid) assert.throws(() => normalizeJob(value));
});

test('four exact quarter sheets use one sheet with correct area and cut length', () => {
  const input = job(), result = pack(input);
  assert.equal(result.sheets.length, 1);
  assert.equal(result.placed, 4);
  assert.equal(result.utilization, 100);
  assert.equal(result.wasteArea, 0);
  assert.equal(result.cutLength, 800);
  verifyGeometry(input, result);
});

test('part gap is enforced between pieces without wasting an extra gap at the far edge', () => {
  const input = job({ settings: { gap: 5, margin: 0, allowRotation: false }, parts: [{ id: 'strip', width: 47.5, height: 100, quantity: 2 }] });
  const result = pack(input);
  assert.equal(result.sheets.length, 1);
  assert.equal(Math.max(...result.sheets[0].placements.map(p => p.x + p.width)), 100);
  verifyGeometry(input, result);
  input.parts[0].width = 48;
  assert.equal(pack(input).sheets.length, 2);
});

test('edge margins are exact and oversized pieces are reported explicitly', () => {
  const input = job({ settings: { margin: 10, gap: 3 }, parts: [{ id: 'panel', width: 80, height: 80, quantity: 1 }] });
  let result = pack(input);
  assert.equal(result.sheets.length, 1);
  assert.equal(result.sheets[0].placements[0].x, 10);
  assert.equal(result.sheets[0].placements[0].y, 10);
  verifyGeometry(input, result);
  input.parts[0].width = 81;
  result = pack(input);
  assert.equal(result.sheets.length, 0);
  assert.equal(result.unplaced[0].quantity, 1);
  assert.match(result.unplaced[0].reason, /Too large/);
});

test('rotation can make a piece fit and either global or per-part orientation locks are respected', () => {
  const input = job({ sheet: { width: 100, height: 60, cost: 10 }, parts: [{ id: 'long', width: 60, height: 100, quantity: 1 }] });
  let result = pack(input);
  assert.equal(result.placed, 1);
  assert.equal(result.sheets[0].placements[0].rotated, true);
  verifyGeometry(input, result);
  input.settings.allowRotation = false;
  result = pack(input); assert.equal(result.placed, 0); assert.match(result.unplaced[0].reason, /rotation/);
  input.settings.allowRotation = true; input.parts[0].rotate = false;
  assert.equal(pack(input).placed, 0);
});

test('multi-sheet counts, utilization, and unused material are conserved', () => {
  const input = job(); input.parts[0].quantity = 9;
  const result = pack(input);
  assert.equal(result.sheets.length, 3);
  assert.equal(result.partArea, 22500);
  assert.equal(result.sheetArea, 30000);
  assert.equal(result.wasteArea, 7500);
  assert.equal(result.utilization, 75);
  verifyGeometry(input, result);
});

test('an impossible part does not hide other pieces or consume a blank sheet', () => {
  const input = job({ parts: [
    { id: 'oversized', label: 'Big sign', width: 200, height: 200, quantity: 3 },
    { id: 'small', label: 'Small sign', width: 50, height: 50, quantity: 2 },
  ] });
  const result = pack(input);
  assert.equal(result.sheets.length, 1);
  assert.equal(result.placed, 2);
  assert.equal(result.requested, 5);
  assert.deepEqual(result.unplaced.map(p => [p.partId, p.quantity]), [['oversized', 3]]);
  verifyGeometry(input, result);
});

test('sheet limit is bounded and every excess piece remains visible in unplaced counts', () => {
  const input = job({ parts: [{ id: 'full', width: 100, height: 100, quantity: MAX_SHEETS + 1 }] });
  const result = pack(input);
  assert.equal(result.sheets.length, MAX_SHEETS);
  assert.equal(result.unplaced[0].quantity, 1);
  assert.match(result.unplaced[0].reason, /project limit/);
  verifyGeometry(input, result);
});

test('randomized mixed layouts never overlap, exceed margins, or lose quantities', () => {
  let seed = 49287;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let sample = 0; sample < 70; sample++) {
    const input = job({
      sheet: { width: 1000, height: 600, cost: 100 },
      settings: { margin: Math.floor(random() * 20), gap: Math.floor(random() * 10), allowRotation: random() > .2 },
      parts: Array.from({ length: 7 }, (_, i) => ({
        id: `part-${i}`, width: 20 + Math.floor(random() * 800), height: 20 + Math.floor(random() * 550),
        quantity: 1 + Math.floor(random() * 6), rotate: random() > .25,
      })),
    });
    const result = pack(input);
    verifyGeometry(input, result);
    if (input.settings.allowRotation) {
      const baseline = pack({ ...input, settings: { ...input.settings, allowRotation: false } });
      assert.ok(result.placed >= baseline.placed);
      if (result.placed === baseline.placed) assert.ok(result.sheets.length <= baseline.sheets.length);
    }
  }
});

test('packing is deterministic and does not mutate editable job inputs', () => {
  const input = job({ sheet: { width: 2440, height: 1220, cost: 1800 }, settings: { gap: 3, margin: 10, allowRotation: true }, parts: [
    { id: 'a', width: 850, height: 420, quantity: 2 }, { id: 'b', width: 420, height: 300, quantity: 6 },
    { id: 'c', width: 180, height: 240, quantity: 8 }, { id: 'd', width: 300, height: 120, quantity: 10 },
    { id: 'e', width: 100, height: 80, quantity: 20 },
  ] });
  const original = structuredClone(input);
  const result = pack(input);
  assert.deepEqual(result, pack(input));
  assert.deepEqual(input, original);
  assert.equal(result.placed, 46);
  verifyGeometry(input, result);
});

test('quotes round monetary inputs in decimal and use integer-cent intermediates', () => {
  const input = job({ sheet: { width: 100, height: 100, cost: 100.105 }, rates: {
    machineMinutesPerSheet: 1.5, machinePerMinute: 10.075, setup: 10.075, labor: 20.005, designFee: 1.005,
    markupPercent: 12.5, discount: 4.555, taxPercent: 18,
  } });
  const quote = calculateQuote(input, pack(input));
  assert.deepEqual(quote, {
    materialCost: 100.11, machineCost: 15.12, setupCost: 10.08, laborCost: 20.01, designCost: 1.01,
    baseCost: 146.33, markup: 18.29, discount: 4.56, subtotal: 160.06, tax: 28.81, total: 188.87,
    costPerPiece: 47.22, materialUtilization: 100,
  });
});

test('an excessive discount is capped at the pre-tax quote rather than creating a negative balance', () => {
  const input = job({ rates: { discount: 100000, taxPercent: 18 } });
  const quote = calculateQuote(input);
  assert.equal(quote.discount, 100);
  assert.equal(quote.subtotal, 0);
  assert.equal(quote.tax, 0);
  assert.equal(quote.total, 0);
});

test('empty jobs have finite empty metrics and no exportable sheet', () => {
  const input = job({ parts: [], rates: {} }), result = pack(input), quote = calculateQuote(input, result);
  assert.equal(result.sheets.length, 0);
  assert.equal(result.utilization, 0);
  assert.equal(result.cutLength, 0);
  assert.equal(quote.total, 0);
  assert.equal(quote.costPerPiece, 0);
  assert.throws(() => toDXF(input, result), /Choose a sheet/);
});

test('DXF uses millimetres, closed polylines, distinct layers, and correct top-to-bottom conversion', () => {
  const input = job({ sheet: { width: 200, height: 100, cost: 1 }, settings: { gap: 3, margin: 10, allowRotation: false }, parts: [{ id: 'p', label: 'Unicode 名', width: 60, height: 30, quantity: 1 }] });
  const result = pack(input), dxf = toDXF(input, result);
  assert.match(dxf, /\$ACADVER\r\n1\r\nAC1024/);
  assert.match(dxf, /\$INSUNITS\r\n70\r\n4/);
  assert.match(dxf, /0\r\nEOF\r\n$/);
  assert.ok([...dxf].every(character => character.charCodeAt(0) <= 127));
  const lines = dxf.trim().split(/\r?\n/), entities = [];
  let current;
  for (let i = 0; i < lines.length; i += 2) {
    const code = lines[i], value = lines[i + 1];
    if (code === '0') { if (current) entities.push(current); current = value === 'LWPOLYLINE' ? { xs: [], ys: [] } : null; }
    if (!current) continue;
    if (code === '8') current.layer = value;
    if (code === '70') current.closed = Number(value);
    if (code === '90') current.vertexCount = Number(value);
    if (code === '10') current.xs.push(Number(value));
    if (code === '20') current.ys.push(Number(value));
  }
  assert.equal(entities.length, 2);
  assert.deepEqual(entities[0], { layer: 'SHEET', closed: 1, vertexCount: 4, xs: [0, 200, 200, 0], ys: [0, 0, 100, 100] });
  assert.deepEqual(entities[1], { layer: 'PARTS', closed: 1, vertexCount: 4, xs: [10, 70, 70, 10], ys: [60, 60, 90, 90] });
});
