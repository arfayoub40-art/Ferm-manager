'use strict';
// Tiny local static server so the app runs on http://localhost (a Firebase-authorized
// origin with working IndexedDB), instead of file://.
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8'
};

function createServer(root) {
  const base = path.resolve(root);
  return http.createServer((req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (p === '/') p = '/index.html';
      // No service worker inside the desktop app: files always come from the installed version.
      if (p === '/sw.js') { res.writeHead(404); return res.end('Not found'); }
      const file = path.resolve(base, '.' + p);
      if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      fs.createReadStream(file).pipe(res);
    } catch (e) { res.writeHead(500); res.end('Error'); }
  });
}

// Fixed first port keeps the same browser origin (and local cache) between launches.
function listen(root, start = 47831, tries = 20) {
  return new Promise((resolve, reject) => {
    let port = start;
    const attempt = () => {
      const server = createServer(root);
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && port < start + tries) { port += 1; attempt(); } else reject(err);
      });
      server.listen(port, '127.0.0.1', () => resolve({ server, port }));
    };
    attempt();
  });
}

module.exports = { createServer, listen };
