import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createStaticServer } from '../scripts/serve.mjs';

let directory;
let server;
let port;

function request(pathname, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'sheetwise-server-'));
  const root = path.join(directory, 'public');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<h1>SheetWise</h1>');
  await writeFile(path.join(root, 'src', 'app.js'), 'export const ready = true;');
  await writeFile(path.join(root, '.env'), 'DO_NOT_SERVE');
  await writeFile(path.join(directory, 'outside.txt'), 'DO_NOT_SERVE');
  await symlink(path.join(directory, 'outside.txt'), path.join(root, 'escape.txt'));
  server = createStaticServer({ root });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  port = server.address().port;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('serves the app shell and ES modules with correct MIME types', async () => {
  const index = await request('/');
  assert.equal(index.status, 200);
  assert.equal(index.body, '<h1>SheetWise</h1>');
  assert.match(index.headers['content-type'], /^text\/html/);

  const module = await request('/src/app.js?v=1');
  assert.equal(module.status, 200);
  assert.match(module.headers['content-type'], /^text\/javascript/);
  assert.match(module.body, /export const ready/);
});

test('HEAD returns headers without a response body', async () => {
  const result = await request('/', 'HEAD');
  assert.equal(result.status, 200);
  assert.ok(Number(result.headers['content-length']) > 0);
  assert.equal(result.body, '');
});

test('rejects raw and encoded traversal, hidden files, and escaping symlinks', async () => {
  for (const pathname of ['/../outside.txt', '/%2e%2e%2foutside.txt', '/src/%2e%2e/%2e%2e/outside.txt', '/.env', '/%2eenv', '/escape.txt']) {
    const result = await request(pathname);
    assert.equal(result.status, 403, pathname);
    assert.doesNotMatch(result.body, /DO_NOT_SERVE/);
  }
});

test('handles missing files, malformed encoding, and unsupported methods', async () => {
  assert.equal((await request('/missing.js')).status, 404);
  assert.equal((await request('/%ZZ')).status, 400);
  const post = await request('/', 'POST');
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, 'GET, HEAD');
});
