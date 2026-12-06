// Servidor local de RiftPedidos STVN (sin dependencias).
// - Sirve los archivos estáticos (pedidos.html, .css, .js)
// - Expone /api/cards: intenta la API oficial de Riot (riftbound-content-v1)
//   con RIOT_API_KEY y, si no hay acceso, usa Riftcodex (API pública comunitaria).
// La API key nunca se envía al navegador.

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const CACHE_FILE = path.join(ROOT, '.cards-cache.json');
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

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

// ---------- Normalización ----------
const asArray = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

function normalizeRiotCard(c, set) {
  const stats = c.stats || {};
  return {
    id: String(c.id ?? `${set.id}-${c.collectorNumber}`),
    name: c.name || 'Sin nombre',
    number: c.collectorNumber ?? null,
    setId: c.set || set.id || '',
    setName: set.name || c.set || set.id || '',
    domains: asArray(c.faction ?? c.factions ?? c.domain ?? c.domains),
    cost: num(stats.energy ?? stats.cost ?? c.cost),
    type: c.type || '',
    rarity: c.rarity || '',
    image: (c.art && (c.art.thumbnailURL || c.art.fullURL)) || c.image || '',
  };
}

function normalizeCodexCard(c) {
  const cls = c.classification || {};
  const attrs = c.attributes || {};
  return {
    // riftbound_id se repite en variantes (p. ej. "Metal"), por eso se usa el id único del registro
    id: String(c.id || c.riftbound_id),
    name: c.name || 'Sin nombre',
    number: c.collector_number ?? null,
    setId: (c.set && c.set.set_id) || '',
    setName: (c.set && c.set.label) || (c.set && c.set.set_id) || '',
    domains: asArray(cls.domain),
    cost: num(attrs.energy),
    type: cls.type || '',
    rarity: cls.rarity || '',
    image: (c.media && c.media.image_url) || '',
  };
}

// ---------- Fuentes ----------
async function fetchFromRiot() {
  if (!RIOT_API_KEY) throw new Error('RIOT_API_KEY no configurada');
  const errors = [];
  for (const region of ['americas', 'europe', 'asia']) {
    const url = `https://${region}.api.riotgames.com/riftbound/content/v1/contents?locale=en`;
    const r = await fetch(url, { headers: { 'X-Riot-Token': RIOT_API_KEY } });
    if (!r.ok) { errors.push(`${region}: HTTP ${r.status}`); continue; }
    const data = await r.json();
    const cards = [];
    for (const set of data.sets || []) {
      for (const c of set.cards || []) cards.push(normalizeRiotCard(c, set));
    }
    if (cards.length) return cards;
    errors.push(`${region}: respuesta sin cartas`);
  }
  throw new Error(errors.join(', '));
}

async function fetchFromCodex() {
  const base = 'https://api.riftcodex.com/cards';
  const size = 100;
  const first = await (await fetch(`${base}?page=1&size=${size}`)).json();
  const pages = first.pages || 1;
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) =>
      fetch(`${base}?page=${i + 2}&size=${size}`).then((r) => r.json())
    )
  );
  return [first, ...rest].flatMap((p) => p.items || []).map(normalizeCodexCard);
}

let memoryCache = null; // { source, updatedAt, cards, riotError }

async function getCards(force = false) {
  if (!force && memoryCache && Date.now() - memoryCache.updatedAt < CACHE_TTL_MS) return memoryCache;
  if (!force && !memoryCache) {
    try {
      const disk = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (Date.now() - disk.updatedAt < CACHE_TTL_MS) return (memoryCache = disk);
    } catch { /* sin caché en disco */ }
  }

  let result;
  try {
    result = { source: 'riot', cards: await fetchFromRiot() };
  } catch (e) {
    console.warn(`[cards] Riot API no disponible (${e.message}). Usando Riftcodex.`);
    result = { source: 'riftcodex', riotError: e.message, cards: await fetchFromCodex() };
  }
  // Ordenar por expansión y número de colección
  result.cards.sort((a, b) => a.setId.localeCompare(b.setId) || (a.number ?? 0) - (b.number ?? 0));
  result.updatedAt = Date.now();
  memoryCache = result;
  try { fs.writeFileSync(CACHE_FILE, JSON.stringify(result)); } catch { /* ignorar */ }
  console.log(`[cards] ${result.cards.length} cartas cargadas desde ${result.source}`);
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
const PUBLIC = new Set(['pedidos.html', 'pedidos.css', 'pedidos.js']);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/cards') {
    try {
      const data = await getCards(url.searchParams.get('refresh') === '1');
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    } catch (e) {
      console.error('[cards]', e);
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
    res.end(buf);
  });
});

server.listen(PORT, () => {
  console.log(`RiftPedidos STVN listo en http://localhost:${PORT}`);
  console.log(RIOT_API_KEY ? 'RIOT_API_KEY detectada.' : 'Aviso: RIOT_API_KEY no encontrada; se usará Riftcodex.');
});
