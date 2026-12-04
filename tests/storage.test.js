import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobStore, serializeJob, parseJob, toCutListCSV, MAX_JOB_FILE_BYTES } from '../src/storage.js';
import { normalizeJob, pack } from '../src/engine.js';

function fixture(overrides = {}) {
  return {
    version: 1, name: 'Counter signs', material: 'Acrylic 3 mm',
    customer: 'Demo café', business: 'Example print studio',
    sheet: { width: 100, height: 100, cost: 240 },
    settings: { gap: 3, margin: 5, allowRotation: true },
    parts: [{ id: 'plate', label: 'Counter sign', width: 35, height: 25, quantity: 4, color: '#65a8f7', rotate: true }],
    rates: { setup: 20, machinePerMinute: 5, machineMinutesPerSheet: 10, labor: 40, designFee: 10, markupPercent: 25, taxPercent: 0, discount: 0 },
    ...overrides,
  };
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
  };
}

test('saving assigns an ID, survives a new store instance, and does not mutate inputs or return live references', () => {
  const storage = memoryStorage();
  const store = createJobStore(storage);
  const source = fixture();
  const before = structuredClone(source);
  const saved = store.save(source);
  assert.match(saved.id, /^[A-Za-z0-9_-]{1,80}$/);
  assert.equal(saved.job.id, saved.id);
  assert.equal(saved.createdAt, saved.updatedAt);
  assert.deepEqual(source, before);
  saved.job.parts[0].width = 999;
  const reopened = createJobStore(storage);
  assert.equal(reopened.get(saved.id).job.parts[0].width, 35);
  assert.equal(reopened.get(saved.id).job.customer, source.customer);
  assert.equal(reopened.get(saved.id).job.business, source.business);
  const listed = reopened.list();
  listed[0].job.name = 'changed externally';
  assert.equal(reopened.get(saved.id).job.name, 'Counter signs');
  assert.equal(reopened.get('missing'), null);
});

test('updating a saved job preserves identity and creation time without using another slot', () => {
  const storage = memoryStorage();
  const store = createJobStore(storage, { limit: 1 });
  const first = store.save(fixture());
  const updated = store.save({ ...first.job, name: 'Revised signs' });
  assert.equal(updated.id, first.id);
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(store.list().length, 1);
  assert.equal(store.get(first.id).name, 'Revised signs');
  assert.throws(() => store.save(fixture()), /up to 1 jobs/);
  assert.equal(store.remove(first.id), true);
  assert.equal(store.remove(first.id), false);
  assert.deepEqual(store.list(), []);
  assert.doesNotThrow(() => store.save(fixture()));
});

test('malformed storage is never replaced during list, save, or removal', () => {
  const raw = '{this is damaged';
  const storage = memoryStorage({ 'sheetwise.jobs.v1': raw });
  const store = createJobStore(storage);
  for (const action of [() => store.list(), () => store.get('x'), () => store.save(fixture()), () => store.remove('x')]) {
    assert.throws(action, /Nothing was changed/);
    assert.equal(storage.getItem('sheetwise.jobs.v1'), raw);
  }
});

test('duplicate IDs and inconsistent saved metadata are rejected without repairing them implicitly', () => {
  const storage = memoryStorage();
  const store = createJobStore(storage);
  const saved = store.save(fixture());
  for (const jobs of [
    [saved, saved],
    [{ ...saved, name: 'mismatched title' }],
    [{ ...saved, job: { ...saved.job, id: 'other-id' } }],
    [{ ...saved, updatedAt: 'not-a-date' }],
  ]) {
    const raw = JSON.stringify({ version: 1, jobs });
    storage.setItem('sheetwise.jobs.v1', raw);
    assert.throws(() => store.save(fixture()), /stored data is invalid/);
    assert.equal(storage.getItem('sheetwise.jobs.v1'), raw);
  }
});

test('quota and blocked-storage failures are actionable and leave existing saved data intact', () => {
  const storage = memoryStorage();
  const store = createJobStore(storage);
  store.save(fixture());
  const before = storage.getItem('sheetwise.jobs.v1');
  storage.setItem = () => { const error = new Error('Quota reached'); error.name = 'QuotaExceededError'; throw error; };
  assert.throws(() => store.save(fixture()), /Browser storage is full/);
  assert.equal(storage.getItem('sheetwise.jobs.v1'), before);
  const blocked = createJobStore({ getItem() { throw new Error('Denied'); }, setItem() { assert.fail('Must not write after read failure'); } });
  assert.throws(() => blocked.save(fixture()), /unavailable in this browser/);
});

test('invalid jobs cannot replace a valid saved job', () => {
  const storage = memoryStorage();
  const store = createJobStore(storage);
  const saved = store.save(fixture());
  const before = storage.getItem('sheetwise.jobs.v1');
  assert.throws(() => store.save({ ...saved.job, parts: [{ ...saved.job.parts[0], width: -2 }] }));
  assert.equal(storage.getItem('sheetwise.jobs.v1'), before);
});

test('JSON export and import round-trip a normalized job and reject unsupported or oversized data', () => {
  const job = fixture({ id: 'saved-job' });
  assert.deepEqual(parseJob(serializeJob(job)), normalizeJob(job));
  assert.throws(() => parseJob('not json'), /not valid JSON/);
  assert.throws(() => parseJob(JSON.stringify({ ...job, version: 999 })));
  assert.throws(() => parseJob(' '.repeat(MAX_JOB_FILE_BYTES + 1)), /200 KB/);
  assert.throws(() => parseJob('🙂'.repeat(60_000)), /200 KB/);
  assert.throws(() => parseJob(null), /JSON text/);
});

test('CSV cut lists have one row per placed piece and neutralize spreadsheet formulas', () => {
  const job = normalizeJob(fixture({
    material: '=HYPERLINK("unsafe")',
    parts: [{ id: 'plate', label: '  +SUM(1,2)', width: 35, height: 25, quantity: 4, rotate: true }],
  }));
  const result = pack(job);
  const csv = toCutListCSV(job, result);
  assert.equal(csv.trimEnd().split('\r\n').length, result.placed + 1);
  assert.match(csv, /"'\s*\+SUM\(1,2\)"/);
  assert.match(csv, /"'=HYPERLINK\(""unsafe""\)"/);
  assert.match(csv, /^SHEET,PART,MATERIAL,WIDTH_MM,HEIGHT_MM,X_MM,Y_MM,ROTATED_90_DEG\r\n/);
  const ordinary = normalizeJob(fixture({ parts: [{ id: 'plate', label: 'A, "wide" sign', width: 35, height: 25, quantity: 1 }] }));
  assert.match(toCutListCSV(ordinary, pack(ordinary)), /"A, ""wide"" sign"/);
});

test('CSV refuses inconsistent or non-finite layouts', () => {
  const job = normalizeJob(fixture());
  assert.throws(() => toCutListCSV(job, { sheets: [{ placements: [{ partId: 'missing' }] }] }), /not in this job/);
  assert.throws(() => toCutListCSV(job, { sheets: [{ placements: [{ partId: 'plate', width: Infinity, height: 20, x: 0, y: 0 }] }] }), /invalid number/);
});
