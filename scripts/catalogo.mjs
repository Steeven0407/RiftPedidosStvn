// Publica el catálogo de cartas como archivo estático en dist/api/cards.json.
// Se ejecuta en el build de Netlify. Fuentes, en orden:
//   1) API en vivo (Riot con RIOT_API_KEY, o Riftcodex)
//   2) El catálogo del deploy anterior (process.env.URL/api/cards.json)
//   3) La copia guardada en el repositorio (data/cards-snapshot.json)
// Así el build no falla si Riftcodex bloquea a los servidores de Netlify.
//
// Uso:  npm run build:catalog          (en el build)
//       npm run catalog:snapshot       (en local: actualiza data/cards-snapshot.json)
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import cardsLib from '../lib/cards.js';

const { fetchCards } = cardsLib;
const SNAPSHOT = 'data/cards-snapshot.json';
const DESTINO_DIR = 'dist/api';
const DESTINO = `${DESTINO_DIR}/cards.json`;
const soloSnapshot = process.argv.includes('--snapshot');

// RIOT_API_KEY: variable de entorno de Netlify, o .env en local
function apiKey() {
    if (process.env.RIOT_API_KEY) return process.env.RIOT_API_KEY.trim();
    try {
        const m = readFileSync('.env', 'utf8').match(/^\s*RIOT_API_KEY\s*=\s*(.+)\s*$/m);
        if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    } catch { /* sin .env */ }
    return '';
}

const valido = (d) => d && Array.isArray(d.cards) && d.cards.length > 0;
const edad = (d) => d.updatedAt ? `actualizado ${new Date(d.updatedAt).toISOString().slice(0, 10)}` : 'fecha desconocida';

async function enVivo() {
    const t = Date.now();
    const data = await fetchCards(apiKey(), (msg) => console.warn(`⚠ Riot API no disponible (${msg}). Usando Riftcodex.`));
    if (!valido(data)) throw new Error('el catálogo llegó vacío');
    console.log(`✔ API en vivo: ${data.cards.length} cartas desde ${data.source} en ${((Date.now() - t) / 1000).toFixed(1)} s`);
    return data;
}

async function deployAnterior() {
    const base = process.env.URL; // Netlify la define en el build (URL principal del sitio)
    if (!base) throw new Error('sin URL del sitio (no es un build de Netlify)');
    const r = await fetch(`${base}/api/cards.json`, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (!valido(data)) throw new Error('catálogo vacío');
    console.log(`✔ Deploy anterior: ${data.cards.length} cartas (${edad(data)})`);
    return data;
}

async function snapshot() {
    const data = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
    if (!valido(data)) throw new Error('snapshot vacío');
    console.log(`✔ Copia del repositorio: ${data.cards.length} cartas (${edad(data)})`);
    return data;
}

if (soloSnapshot) {
    // Local: refresca la copia guardada en el repositorio
    try {
        const data = await enVivo();
        await mkdir('data', { recursive: true });
        await writeFile(SNAPSHOT, JSON.stringify(data));
        console.log(`✔ ${SNAPSHOT} actualizado. Haz commit para que Netlify lo use como respaldo.`);
    } catch (e) {
        console.error(`✖ No se pudo actualizar el snapshot: ${e.message}`);
        process.exitCode = 1;
    }
} else {
    let data = null;
    for (const [nombre, fuente] of [['API en vivo', enVivo], ['deploy anterior', deployAnterior], ['copia del repositorio', snapshot]]) {
        try { data = await fuente(); break; }
        catch (e) { console.warn(`⚠ ${nombre} no disponible: ${e.message}`); }
    }
    if (data) {
        await mkdir(DESTINO_DIR, { recursive: true });
        await writeFile(DESTINO, JSON.stringify(data));
        console.log(`✔ ${DESTINO} listo`);
    } else {
        console.error('✖ No hay ninguna fuente de catálogo disponible.');
        process.exitCode = 1;
    }
}
