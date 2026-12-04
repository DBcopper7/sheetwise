import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const ignored = new Set(['.git', 'node_modules', 'coverage', 'test-results', 'playwright-report', 'dist', '.sites-runtime', '.sites-checkout', '.openai']);

async function collect(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collect(filename));
    else if (/\.(m?js)$/.test(entry.name)) files.push(filename);
  }
  return files;
}

const files = await collect(root);
let failures = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) failures += 1;
}
console.log(`Checked ${files.length} JavaScript files; ${failures} syntax errors.`);
process.exitCode = failures ? 1 : 0;
