// Lógica compartida para obtener el catálogo de cartas de Riftbound.
// La usan el servidor local (server.js) y el build de Netlify (scripts/catalogo.mjs).
'use strict';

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
async function fetchFromRiot(apiKey) {
  if (!apiKey) throw new Error('RIOT_API_KEY no configurada');
  const errors = [];
  for (const region of ['americas', 'europe', 'asia']) {
    const url = `https://${region}.api.riotgames.com/riftbound/content/v1/contents?locale=en`;
    const r = await fetch(url, { headers: { 'X-Riot-Token': apiKey } });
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

async function fetchFromCodex() {
  const base = 'https://api.riftcodex.com/cards';
  const size = 100;
  const first = await getJson(`${base}?page=1&size=${size}`);
  const pages = first.pages || 1;
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) => getJson(`${base}?page=${i + 2}&size=${size}`))
  );
  return [first, ...rest].flatMap((p) => p.items || []).map(normalizeCodexCard);
}

/**
 * Descarga y normaliza el catálogo: intenta la API oficial de Riot y,
 * si no hay acceso, usa Riftcodex (API pública comunitaria).
 * @param {string} apiKey  RIOT_API_KEY (puede estar vacía)
 * @param {(msg: string) => void} [onRiotError]
 */
async function fetchCards(apiKey, onRiotError) {
  let result;
  try {
    result = { source: 'riot', cards: await fetchFromRiot(apiKey) };
  } catch (e) {
    if (onRiotError) onRiotError(e.message);
    result = { source: 'riftcodex', riotError: e.message, cards: await fetchFromCodex() };
  }
  // Ordenar por expansión y número de colección
  result.cards.sort((a, b) => a.setId.localeCompare(b.setId) || (a.number ?? 0) - (b.number ?? 0));
  result.updatedAt = Date.now();
  return result;
}

module.exports = { fetchCards, fetchFromRiot, fetchFromCodex, normalizeRiotCard, normalizeCodexCard };
