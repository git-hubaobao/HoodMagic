import {Socket} from 'node:net';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

// Guard trusted Node dependency/bootstrap paths, NOT an OS boundary. No DNS or
// named pipes for outgoing socket.connect; localhost remains available to CDP.
export function installLoopbackGuard() {
  const blocked = [];
  const original = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = typeof first === 'number' ? {port: first, host: args[1]} : first;
    if (!options || options.path || !options.port || !['127.0.0.1', '::1', 'localhost'].includes(options.host)) {
      const target = options?.host ?? '(non-loopback or unspecified host)';
      blocked.push(target);
      throw new Error(`Fixture refused non-loopback Node connection: ${target}`);
    }
    return original.apply(this, args);
  };
  return blocked;
}

const MIME = {js: 'text/javascript', html: 'text/html', svg: 'image/svg+xml', css: 'text/css', json: 'application/json', png: 'image/png', ico: 'image/x-icon'};

export async function serve({root, routes, csp}) {
  const requested = new Set();
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405).end();
        return;
      }
      const path = new URL(req.url, 'http://127.0.0.1').pathname;
      const file = routes.get(path);
      if (!file) {
        res.writeHead(404).end();
        return;
      }
      requested.add(path);
      const body = await readFile(join(root, file));
      res.writeHead(200, {
        'Content-Type': MIME[file.split('.').at(-1)] ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requested,
    close: async () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
