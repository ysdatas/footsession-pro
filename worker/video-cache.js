/* ============================================================
   LMFC Performance — cache Cloudflare des vidéos (worker/index.js).
   Le fichier est gardé par tranches de 8 Mo dans le cache du centre de
   données Cloudflare (caches.default). Une lecture partielle (Range) qui
   tombe dans une tranche déjà gardée n'interroge plus R2 : démarrage et
   sauts dans la vidéo plus rapides pour tous ceux qui regardent après le
   premier (même match, mêmes capsules).
   - La clé est une adresse /api/videos/cache/… que le Worker refuse (404) :
     une tranche ne sort que par read(), donc après la vérification du
     lien signé.
   - Une réponse porte au plus la fin de la tranche (206 plus court que la
     plage demandée : permis par HTTP, le lecteur demande la suite).
   - Le contenu d'un chemin ne change pas (chemin horodaté, jamais réutilisé
     par le site) : une tranche reste un jour.
   - Sans cache (tests, autre hôte) ou sans tranche, R2 répond comme avant ;
     la tranche est alors remplie en arrière-plan (ctx.waitUntil).
   ============================================================ */

export const SLICE = 8 * 1024 * 1024;
const cacheOf = () => globalThis.caches?.default || null;
const sliceUrl = (request, key, i) => `${new URL(request.url).origin}/api/videos/cache/${key}/${i}`;

/* « bytes=a-b » ou « bytes=a- » → { start, end } (end null si ouverte). « bytes=-n » : non géré ici. */
function openRange(header) {
  const m = /^bytes=(\d+)-(\d*)$/.exec((header || '').trim());
  return m && { start: Number(m[1]), end: m[2] === '' ? null : Number(m[2]) };
}

/* Plage servie par le cache, ou null (pas de cache, pas de tranche, plage non gérée). */
export async function fromCache(request, key) {
  const cache = cacheOf(), r = openRange(request.headers.get('range'));
  if (!cache || !r || (r.end !== null && r.end < r.start)) return null;
  const i = Math.floor(r.start / SLICE), off = i * SLICE;
  const last = Math.min(r.end ?? Infinity, off + SLICE - 1);
  const hit = await cache.match(new Request(sliceUrl(request, key, i), { headers: { range: `bytes=${r.start - off}-${last - off}` } }));
  const m = hit?.status === 206 && /^bytes (\d+)-(\d+)\/\d+$/.exec(hit.headers.get('content-range') || '');
  const size = Number(hit?.headers.get('x-video-size'));
  if (!m || !size) { await hit?.body?.cancel(); return null; }   // 416 ou réponse inattendue : R2 tranchera
  return {
    body: hit.body, start: off + Number(m[1]), end: off + Number(m[2]), size,
    type: hit.headers.get('content-type') || '', etag: hit.headers.get('x-video-etag') || '',
  };
}

/* Remplit en arrière-plan la tranche qui contient `start` (après un passage par R2). */
export function fillCache(request, env, ctx, key, { start, size, type, etag }) {
  const cache = cacheOf();
  if (!cache || typeof ctx?.waitUntil !== 'function' || !(start < size)) return;
  const i = Math.floor(start / SLICE), offset = i * SLICE, length = Math.min(SLICE, size - offset);
  ctx.waitUntil((async () => {
    const obj = await env.VIDEOS.get(key, { range: { offset, length } });
    if (!obj?.body) return;
    await cache.put(sliceUrl(request, key, i), new Response(obj.body, {
      headers: {
        'content-type': type, 'content-length': String(length), 'cache-control': 'public, max-age=86400',
        'x-video-size': String(size), 'x-video-etag': etag,
      },
    }));
  })().catch(e => console.warn('Cache vidéo non rempli :', key, i, e)));
}
