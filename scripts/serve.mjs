import http from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function reply(response, status, message, head = false) {
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(status === 405 ? { Allow: 'GET, HEAD' } : {}),
  });
  response.end(head ? undefined : message);
}

/** A small local-only static server. No package installation is required. */
export function createStaticServer({ root = PROJECT_ROOT } = {}) {
  const canonicalRoot = realpath(root);
  return http.createServer(async (request, response) => {
    const head = request.method === 'HEAD';
    if (request.method !== 'GET' && !head) {
      reply(response, 405, 'Method not allowed.\n');
      return;
    }

    try {
      // Inspect the raw decoded path before normalization can erase traversal.
      const pathname = decodeURIComponent((request.url || '/').split('?')[0]);
      const segments = pathname.split('/');
      if (!pathname.startsWith('/') || pathname.includes('\0') || pathname.includes('\\') || segments.some(segment => segment.startsWith('.'))) {
        reply(response, 403, 'Forbidden.\n', head);
        return;
      }

      const rootPath = await canonicalRoot;
      const candidate = path.resolve(rootPath, `.${pathname}`);
      if (!isInside(rootPath, candidate)) {
        reply(response, 403, 'Forbidden.\n', head);
        return;
      }

      let filename = await realpath(candidate);
      if (!isInside(rootPath, filename)) {
        reply(response, 403, 'Forbidden.\n', head);
        return;
      }

      let metadata = await stat(filename);
      if (metadata.isDirectory()) {
        filename = await realpath(path.join(filename, 'index.html'));
        if (!isInside(rootPath, filename)) {
          reply(response, 403, 'Forbidden.\n', head);
          return;
        }
        metadata = await stat(filename);
      }

      if (!metadata.isFile()) {
        reply(response, 404, 'Not found.\n', head);
        return;
      }

      response.writeHead(200, {
        'Content-Type': MIME_TYPES[path.extname(filename).toLowerCase()] || 'application/octet-stream',
        'Content-Length': metadata.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (head) {
        response.end();
        return;
      }
      await pipeline(createReadStream(filename), response);
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const status = error instanceof URIError ? 400 : ['ENOENT', 'ENOTDIR'].includes(error.code) ? 404 : 500;
      reply(response, status, status === 400 ? 'Bad request.\n' : status === 404 ? 'Not found.\n' : 'Server error.\n', head);
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be an integer between 1 and 65535.');
    process.exitCode = 1;
  } else {
    const server = createStaticServer();
    server.once('error', error => {
      console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Try PORT=8081 npm start.` : `Unable to start server: ${error.message}`);
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`SheetWise is ready at http://localhost:${port}`);
      console.log('Press Ctrl+C to stop.');
    });
  }
}
