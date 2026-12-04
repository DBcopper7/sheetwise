import { normalizeJob } from './engine.js';

export const MAX_JOB_FILE_BYTES = 200_000;
const MAX_SAVED_JOBS = 200;
const MAX_STORE_BYTES = 10_000_000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
let fallbackCounter = 0;

const clone = value => JSON.parse(JSON.stringify(value));
const byteLength = text => new TextEncoder().encode(text).byteLength;

function newId() {
  if (globalThis.crypto?.randomUUID) return `job-${globalThis.crypto.randomUUID()}`;
  fallbackCounter += 1;
  return `job-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function corruption(cause) {
  return new Error('Saved jobs could not be read because the stored data is invalid. Nothing was changed. Export your current job as JSON before repairing browser storage.', { cause });
}

function validDate(value) {
  if (typeof value !== 'string') return false;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString() === value;
}

function validateEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.id !== 'string' || !SAFE_ID.test(raw.id)) {
    throw new TypeError('Saved job ID is invalid.');
  }
  if (!validDate(raw.createdAt) || !validDate(raw.updatedAt) || raw.createdAt > raw.updatedAt) {
    throw new TypeError('Saved job timestamps are invalid.');
  }
  const job = normalizeJob(raw.job);
  if (job.id !== raw.id || raw.name !== job.name) throw new TypeError('Saved job metadata does not match its contents.');
  return { id: raw.id, name: job.name, createdAt: raw.createdAt, updatedAt: raw.updatedAt, job };
}

/**
 * Local-only storage, injected so the module is also testable in Node.
 * list(), get(), and save() return independent entries:
 * { id, name, createdAt, updatedAt, job }. get() returns null when absent.
 * remove() returns whether it removed a saved job. No recovery/reset operation
 * is automatic: malformed stored data must never be silently overwritten.
 */
export function createJobStore(storage, { key = 'sheetwise.jobs.v1', limit = 50 } = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new TypeError('A browser-compatible storage object is required.');
  }
  if (typeof key !== 'string' || !key.length || key.length > 200) throw new TypeError('Storage key is invalid.');
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SAVED_JOBS) {
    throw new RangeError(`Saved job limit must be between 1 and ${MAX_SAVED_JOBS}.`);
  }

  function read() {
    let text;
    try { text = storage.getItem(key); }
    catch (cause) { throw new Error('Saved jobs are unavailable in this browser. Export your current job as JSON to keep a copy.', { cause }); }
    if (text === null) return [];
    try {
      if (typeof text !== 'string' || text.length > MAX_STORE_BYTES || byteLength(text) > MAX_STORE_BYTES) throw new RangeError('Saved data is too large.');
      const envelope = JSON.parse(text);
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || envelope.version !== 1 || !Array.isArray(envelope.jobs) || envelope.jobs.length > MAX_SAVED_JOBS) {
        throw new TypeError('Saved data format is invalid.');
      }
      const ids = new Set();
      return envelope.jobs.map(raw => {
        const entry = validateEntry(raw);
        if (ids.has(entry.id)) throw new TypeError('Saved job IDs must be unique.');
        ids.add(entry.id);
        return entry;
      });
    } catch (cause) { throw corruption(cause); }
  }

  function write(entries) {
    const text = JSON.stringify({ version: 1, jobs: entries });
    try { storage.setItem(key, text); }
    catch (cause) {
      const full = cause?.name === 'QuotaExceededError' || cause?.name === 'NS_ERROR_DOM_QUOTA_REACHED';
      throw new Error(full
        ? 'Browser storage is full. Export this job as JSON, or remove a saved job before trying again.'
        : 'The job could not be saved in this browser. Export it as JSON to keep a copy.', { cause });
    }
  }

  return Object.freeze({
    list() {
      return clone(read().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)));
    },
    get(id) {
      const entry = read().find(item => item.id === id);
      return entry ? clone(entry) : null;
    },
    save(input) {
      const entries = read();
      const job = normalizeJob(input);
      let id = job.id;
      if (!id) {
        do { id = newId(); } while (entries.some(entry => entry.id === id));
      }
      const index = entries.findIndex(entry => entry.id === id);
      if (index < 0 && entries.length >= limit) {
        throw new RangeError(`You can save up to ${limit} jobs in this browser. Export or remove one before saving another.`);
      }
      const now = new Date().toISOString();
      const existing = index < 0 ? null : entries[index];
      // Preserve monotonic metadata if the computer clock has moved backwards.
      const updatedAt = existing && existing.updatedAt > now ? existing.updatedAt : now;
      const saved = normalizeJob({ ...job, id });
      const entry = { id, name: saved.name, createdAt: existing?.createdAt ?? now, updatedAt, job: saved };
      if (index < 0) entries.push(entry); else entries[index] = entry;
      write(entries);
      return clone(entry);
    },
    remove(id) {
      const entries = read();
      const filtered = entries.filter(entry => entry.id !== id);
      if (filtered.length === entries.length) return false;
      write(filtered);
      return true;
    },
  });
}

function checkFileSize(text) {
  if (typeof text !== 'string') throw new TypeError('A job file must contain JSON text.');
  if (text.length > MAX_JOB_FILE_BYTES || byteLength(text) > MAX_JOB_FILE_BYTES) {
    throw new RangeError('Job files must be smaller than 200 KB.');
  }
}

export function serializeJob(job) {
  const text = JSON.stringify(normalizeJob(job), null, 2);
  checkFileSize(text);
  return text;
}

export function parseJob(text) {
  checkFileSize(text);
  let value;
  try { value = JSON.parse(text); }
  catch (cause) { throw new TypeError('This file is not valid JSON.', { cause }); }
  return normalizeJob(value);
}

function csvText(value) {
  let text = String(value ?? '');
  // CSV quoting alone does not stop spreadsheet formula execution. Prefix
  // formula-like strings with an apostrophe, including whitespace-prefixed
  // expressions and spreadsheet control-character prefixes.
  if (/^\s*[=+@-]/u.test(text) || /^[\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function csvNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('The cut list contains an invalid number.');
  return String(Number(value.toFixed(4)));
}

/** One row per physical piece; coordinates are in mm from the sheet's top-left. */
export function toCutListCSV(input, result) {
  const job = normalizeJob(input);
  if (!result || !Array.isArray(result.sheets)) throw new TypeError('A packed layout is required to export a cut list.');
  const parts = new Map(job.parts.map(part => [part.id, part]));
  const rows = [['SHEET', 'PART', 'MATERIAL', 'WIDTH_MM', 'HEIGHT_MM', 'X_MM', 'Y_MM', 'ROTATED_90_DEG'].join(',')];
  result.sheets.forEach((sheet, index) => {
    if (!Array.isArray(sheet.placements)) throw new TypeError('The cut list contains an invalid sheet.');
    for (const piece of sheet.placements) {
      const part = parts.get(piece.partId);
      if (!part) throw new TypeError('The cut list references a part that is not in this job.');
      rows.push([
        String(index + 1), csvText(part.label), csvText(job.material),
        csvNumber(piece.width), csvNumber(piece.height), csvNumber(piece.x), csvNumber(piece.y),
        piece.rotated ? 'YES' : 'NO',
      ].join(','));
    }
  });
  return `${rows.join('\r\n')}\r\n`;
}
