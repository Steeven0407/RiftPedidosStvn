// Servidor local de RiftPedidos STVN (sin dependencias) para desarrollo.
// En Netlify no se usa: el sitio sale de dist/ y /api/cards es un JSON estático generado en el build
// (scripts/catalogo.mjs).
// - Sirve los archivos estáticos (pedidos.html, pedidos.min.css, pedidos.min.js)
// - Expone /api/cards: intenta la API oficial de Riot (riftbound-content-v1)
//   con RIOT_API_KEY y, si no hay acceso, usa Riftcodex (API pública comunitaria).
// La API key nunca se envía al navegador.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { fetchCards } = require('./lib/cards');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const CACHE_FILE = path.join(ROOT, '.cards-cache.json');
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

// ---------- Consola con los colores del proyecto ----------
const COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const rgb = (r, g, b) => (t) => (COLOR ? `\x1b[38;2;${r};${g};${b}m${t}\x1b[0m` : t);
const bgRgb = (r, g, b) => (t) => (COLOR ? `\x1b[48;2;${r};${g};${b}m${t}\x1b[0m` : t);
const bold = (t) => (COLOR ? `\x1b[1m${t}\x1b[22m` : t);
const c = {
  gold: rgb(255, 195, 0), text: rgb(232, 238, 247), muted: rgb(143, 166, 194),
  ok: rgb(63, 174, 106), err: rgb(239, 77, 90), tag: bgRgb(0, 29, 61),
};
const hora = () => c.muted(new Date().toLocaleTimeString('es-CO', { hour12: false }));
const etiqueta = (t) => c.tag(c.gold(bold(` ◆ ${t} `)));
const log = {
  info: (tag, msg) => console.log(`${hora()} ${etiqueta(tag)} ${c.text(msg)}`),
  ok: (tag, msg) => console.log(`${hora()} ${etiqueta(tag)} ${c.ok('✔')} ${c.text(msg)}`),
  warn: (tag, msg) => console.warn(`${hora()} ${etiqueta(tag)} ${c.gold('⚠ ' + msg)}`),
  error: (tag, msg, err) => console.error(`${hora()} ${etiqueta(tag)} ${c.err('✖ ' + msg)}`, ...(err ? [err] : [])),
};

// ---------- API key: primero variables de entorno, luego .env ----------
function loadApiKey() {
  if (process.env.RIOT_API_KEY) return process.env.RIOT_API_KEY.trim();
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const m = env.match(/^\s*RIOT_API_KEY\s*=\s*(.+)\s*$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  } catch { /* sin .env */ }
  return '';
}
const RIOT_API_KEY = loadApiKey();

let memoryCache = null; // { source, updatedAt, cards, riotError }

async function getCards(force = false) {
  if (!force && memoryCache && Date.now() - memoryCache.updatedAt < CACHE_TTL_MS) return memoryCache;
  if (!force && !memoryCache) {
    try {
      const disk = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (Date.now() - disk.updatedAt < CACHE_TTL_MS) return (memoryCache = disk);
    } catch { /* sin caché en disco */ }
  }

  const result = await fetchCards(RIOT_API_KEY, (msg) =>
    log.warn('cards', `Riot API no disponible (${msg}). Usando Riftcodex.`), {
    onWarn: (msg) => log.warn('cards', msg),
  });
  memoryCache = result;
  try { fs.writeFileSync(CACHE_FILE, JSON.stringify(result)); } catch { /* ignorar */ }
  log.ok('cards', `${result.cards.length} cartas cargadas desde ${result.source}` +
    (result.version ? ` (v${result.version})` : ''));
  if (result.missingImages) log.warn('cards', `${result.missingImages} cartas sin imagen`);
  return result;
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const PUBLIC = new Set(['pedidos.html', 'pedidos.min.css', 'pedidos.min.js']);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/cards') {
    try {
      const data = await getCards(url.searchParams.get('refresh') === '1');
      const body = Buffer.from(JSON.stringify(data));
      res.writeHead(200, {
        'Content-Type': MIME['.json'],
        'Cache-Control': 'no-store',
        'Content-Length': body.length, // permite al cliente mostrar progreso real
      });
      res.end(body);
    } catch (e) {
      log.error('cards', 'No se pudieron obtener las cartas', e);
      res.writeHead(502, { 'Content-Type': MIME['.json'] });
      res.end(JSON.stringify({ error: 'No se pudieron obtener las cartas: ' + e.message }));
    }
    return;
  }

  const file = url.pathname === '/' ? 'pedidos.html' : decodeURIComponent(url.pathname.slice(1));
  if (!PUBLIC.has(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('No encontrado');
    return;
  }
  fs.readFile(path.join(ROOT, file), (err, buf) => {
    if (err) { res.writeHead(500); res.end('Error'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    // En local, las etiquetas SEO apuntan a localhost (en Netlify lo reemplaza build.mjs)
    res.end(file.endsWith('.html') ? buf.toString('utf8').replaceAll('__SITE_URL__', `http://localhost:${PORT}`) : buf);
  });
});

server.on('error', (e) => {
  log.error('server', e.code === 'EADDRINUSE' ? `El puerto ${PORT} ya está en uso` : 'Error del servidor', e.code === 'EADDRINUSE' ? undefined : e);
  process.exit(1);
});

server.listen(PORT, () => {
  const linea = c.muted('─'.repeat(44));
  console.log('');
  console.log(`  ${c.gold('◆')} ${bold(c.text('RiftPedidos'))} ${bold(c.gold('STVN'))}`);
  console.log(`  ${linea}`);
  console.log(`  ${c.muted('Local:')}  ${c.gold(`http://localhost:${PORT}`)}`);
  console.log(`  ${c.muted('Cartas:')} ${RIOT_API_KEY ? c.ok('RIOT_API_KEY detectada') : c.gold('sin RIOT_API_KEY · se usará Riftcodex')}`);
  console.log(`  ${linea}`);
  console.log('');
});
