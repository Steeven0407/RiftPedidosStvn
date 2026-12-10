// Lógica compartida para obtener el catálogo de cartas de Riftbound.
// La usan el servidor local (server.js) y el build de Netlify (scripts/catalogo.mjs).
'use strict';

// ---------- Normalización ----------
const asArray = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

// "battlefield" → "Battlefield", "alt art" → "Alt Art" (el frontend usa los nombres en mayúscula)
const titulo = (v) => String(v || '').replace(/\b\w/g, (l) => l.toUpperCase());

// Clave común Riot ↔ Riftcodex: "OGN-078a/298" y "ogn-078a-298" → "ogn-78a-298"
function claveCarta(id) {
  const [set = '', num = '', total = ''] = String(id || '').toLowerCase().split(/[-/]/);
  return `${set}-${num.replace(/^0+(?=\d)/, '')}-${total}`;
}

// Las imágenes de Riot llegan como rutas relativas ("media/en/ogn226298card_image_mockup.png").
// Se sirven desde el CDN de Riot, en una carpeta por versión del contenido:
//   https://map.rgpub.io/public/riftbound/1.5.21/media/en/ogn102298card_image_mockup.png
// RIOT_MEDIA_BASE permite cambiar el host; "{version}" se sustituye por data.version.
const MEDIA_BASE_DEFAULT = 'https://map.rgpub.io/public/riftbound/{version}/';
function riotImage(c, mediaBase) {
  if (!mediaBase) return '';
  const media = c.media || [];
  const m = media.find((x) => x.name === 'card_image_mockup') || media.find((x) => x.type === 'image');
  if (!m || !m.url) return '';
  return /^https?:\/\//.test(m.url) ? m.url : mediaBase.replace(/\/?$/, '/') + m.url.replace(/^\//, '');
}

// Formato de /riftbound/content/v1/contents (data.sets[].cards[])
function normalizeRiotCard(c, set, mediaBase = '') {
  const stats = c.stats || {};
  const tipo = asArray(c.cardTypeIds)[0];
  return {
    id: String(c.id ?? c.publicCode ?? `${set.id}-${c.collectorNumber}`),
    name: c.name || 'Sin nombre',
    number: c.collectorNumber ?? null,
    setId: c.setId || set.id || '',
    setName: set.longName || set.name || c.setId || set.id || '',
    domains: asArray(c.domainIds).map(titulo),
    cost: num(stats.energy),
    type: titulo(tipo),
    rarity: titulo(c.rarityId),
    image: riotImage(c, mediaBase),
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
async function fetchFromRiot(apiKey, mediaBase = '') {
  if (!apiKey) throw new Error('RIOT_API_KEY no configurada');
  const errors = [];
  for (const region of ['americas', 'europe', 'asia']) {
    const url = `https://${region}.api.riotgames.com/riftbound/content/v1/contents?locale=en`;
    const r = await fetch(url, { headers: { 'X-Riot-Token': apiKey } });
    if (!r.ok) { errors.push(`${region}: HTTP ${r.status}`); continue; }
    const json = await r.json();
    const data = json.data || json; // la respuesta viene envuelta: { data: { sets }, metadata }
    const version = data.version || (json.metadata && json.metadata.version) || '';
    const base = (mediaBase || MEDIA_BASE_DEFAULT).replace('{version}', version);
    const cards = [];
    for (const set of data.sets || []) {
      for (const c of set.cards || []) cards.push(normalizeRiotCard(c, set, base));
    }
    if (cards.length) return { cards, version };
    errors.push(`${region}: respuesta sin cartas`);
  }
  throw new Error(errors.join(', '));
}

const CODEX_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (compatible; RiftPedidos/1.0)',
};

// Pide JSON y, si llega otra cosa (p. ej. la página de verificación de Cloudflare), da un error claro.
async function getJson(url, intentos = 3) {
  let ultimo;
  for (let i = 1; i <= intentos; i++) {
    try {
      const r = await fetch(url, { headers: CODEX_HEADERS });
      const tipo = r.headers.get('content-type') || '';
      if (!r.ok || !tipo.includes('json')) {
        const texto = await r.text();
        const titulo = (texto.match(/<title>([^<]*)<\/title>/i) || [])[1];
        throw new Error(`HTTP ${r.status} ${tipo || 'sin content-type'}${titulo ? ` («${titulo.trim()}»)` : ''}`);
      }
      return await r.json();
    } catch (e) {
      ultimo = e;
      if (i < intentos) await new Promise((res) => setTimeout(res, 1500 * i));
    }
  }
  throw new Error(`Riftcodex: ${ultimo.message}`);
}

async function fetchCodexItems() {
  const base = 'https://api.riftcodex.com/cards';
  const size = 100;
  const first = await getJson(`${base}?page=1&size=${size}`);
  const pages = first.pages || 1;
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) => getJson(`${base}?page=${i + 2}&size=${size}`))
  );
  return [first, ...rest].flatMap((p) => p.items || []);
}

async function fetchFromCodex() {
  return (await fetchCodexItems()).map(normalizeCodexCard);
}

// Rellena las imágenes que faltan: primero Riftcodex (mismas imágenes del CDN de Riot),
// luego `fallbackImages` (Map id → url, p. ej. del snapshot anterior). Devuelve cuántas quedan sin imagen.
async function fillImages(cards, fallbackImages, onWarn) {
  if (cards.every((c) => c.image)) return 0;
  try {
    const porClave = new Map();
    for (const it of await fetchCodexItems()) {
      const url = it.media && it.media.image_url;
      if (it.riftbound_id && url) porClave.set(claveCarta(it.riftbound_id), url);
    }
    for (const c of cards) if (!c.image) c.image = porClave.get(claveCarta(c.id)) || '';
  } catch (e) {
    if (onWarn) onWarn(`imágenes de Riftcodex no disponibles: ${e.message}`);
  }
  if (fallbackImages) for (const c of cards) if (!c.image) c.image = fallbackImages.get(c.id) || '';
  return cards.filter((c) => !c.image).length;
}

/**
 * Descarga y normaliza el catálogo: intenta la API oficial de Riot y,
 * si no hay acceso, usa Riftcodex (API pública comunitaria).
 * @param {string} apiKey  RIOT_API_KEY (puede estar vacía)
 * @param {(msg: string) => void} [onRiotError]
 * @param {{ mediaBase?: string, fallbackImages?: Map<string,string>, onWarn?: (msg: string) => void }} [opts]
 */
async function fetchCards(apiKey, onRiotError, opts = {}) {
  let result;
  try {
    const riot = await fetchFromRiot(apiKey, opts.mediaBase || process.env.RIOT_MEDIA_BASE || '');
    result = { source: 'riot', version: riot.version, cards: riot.cards };
    result.missingImages = await fillImages(result.cards, opts.fallbackImages, opts.onWarn);
  } catch (e) {
    if (onRiotError) onRiotError(e.message);
    if (opts.soloRiot) throw e;
    result = { source: 'riftcodex', riotError: e.message, cards: await fetchFromCodex() };
  }
  // Ordenar por expansión y número de colección
  result.cards.sort((a, b) => a.setId.localeCompare(b.setId) || (a.number ?? 0) - (b.number ?? 0));
  result.updatedAt = Date.now();
  return result;
}

module.exports = { fetchCards, fetchFromRiot, fetchFromCodex, fillImages, claveCarta, normalizeRiotCard, normalizeCodexCard };
