// Función programada de Netlify: una vez al día lanza un nuevo build para refrescar
// el catálogo de cartas (dist/api/cards.json). Necesita la variable BUILD_HOOK_URL
// (Netlify → Site configuration → Build & deploy → Build hooks).
export default async () => {
    const hook = process.env.BUILD_HOOK_URL;
    if (!hook) {
        console.warn('[catalogo] BUILD_HOOK_URL no configurada; no se refresca el catálogo.');
        return;
    }
    const r = await fetch(hook, { method: 'POST' });
    console.log(`[catalogo] Build solicitado: HTTP ${r.status}`);
};

export const config = { schedule: '@daily' };
