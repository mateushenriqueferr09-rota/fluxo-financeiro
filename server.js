import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT || 3000);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const appRoutes = new Set(['/', '/lancamentos', '/historico', '/relatorios']);

createServer(async (req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (pathname === '/manus-routes.json') {
    res.setHeader('Content-Type', types['.json']);
    res.end(await readFile(join(root, 'public/manus-routes.json')));
    return;
  }
  const requested = normalize(join(root, pathname === '/' ? 'index.html' : pathname.slice(1)));
  let file = requested.startsWith(root) ? requested : join(root, 'index.html');
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not file');
  } catch {
    if (appRoutes.has(pathname)) file = join(root, 'index.html');
    else {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }
  }
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  res.end(await readFile(file));
}).listen(port, '0.0.0.0', () => console.log(`Fluxo running on ${port}`));
