/* ============================================================
   LMFC Performance — client Supabase (Chemin B)
   Charge le SDK Supabase via CDN (aucun build, aucun npm requis).
   ============================================================ */

const SUPABASE_URL = 'https://ygnvijxspkrqhasvjfqg.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ebJBeOm5WM5j8mOPHUknoA_zzdcWVG4';

/* Journal de temps (diagnostic) : ?perf=1 dans l'adresse l'active pour cet
   appareil (?perf=0 l'arrête). Chaque requête à la base, sa durée et l'heure
   de la page s'affichent dans la console du navigateur. */
const PERF_LOG = (() => {
  try {
    const q = new URLSearchParams(location.search).get('perf');
    if (q === '1') localStorage.setItem('lmfc-perf', '1');
    if (q === '0') localStorage.removeItem('lmfc-perf');
    return localStorage.getItem('lmfc-perf') === '1';
  } catch { return false; }
})();
const perfRows = [];
function perfFetch(url, opts) {
  if (!PERF_LOG) return fetch(url, opts);
  const t0 = performance.now();
  const done = (status) => {
    perfRows.push({ requête: String(url).replace(SUPABASE_URL, '').split('?')[0], début_ms: Math.round(t0), durée_ms: Math.round(performance.now() - t0), statut: status });
    clearTimeout(perfFetch.timer);
    perfFetch.timer = setTimeout(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      console.log(`[perf] ${location.pathname} · page reçue ${Math.round(nav?.responseEnd || 0)} ms · prête ${Math.round(nav?.domContentLoadedEventEnd || 0)} ms`);
      console.table(perfRows);
    }, 1200);
  };
  return fetch(url, opts).then(r => { done(r.status); return r; }, e => { done(e?.name || 'erreur'); throw e; });
}

// window.supabase est injecté par le script CDN chargé juste avant ce fichier.
// persistSession + autoRefreshToken : l'utilisateur reste connecté d'une visite
// à l'autre sans ressaisir son mot de passe (le jeton est renouvelé tout seul).
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    storageKey: 'footsession-auth',
  },
  // Jamais de « Chargement… » sans fin : une requête sans réponse échoue au
  // bout de 30 s et la page l'affiche. Les envois de fichiers en sont exclus.
  global: {
    fetch: (url, opts = {}) => (opts.signal || /\/storage\/v1\/object/.test(url) && opts.method && opts.method !== 'GET'
      ? perfFetch(url, opts) : perfFetch(url, { ...opts, signal: AbortSignal.timeout(30000) })),
  },
});

/* ---------- Vidéos joueurs ----------
   Les nouvelles vidéos sont sur Cloudflare R2 (chemin « r2/… »), servies
   par le Worker du site (worker/index.js) : bande passante gratuite. Les
   anciennes restent lisibles dans le bucket Supabase « player-videos ». */
const VIDEO_PART_BYTES = 95 * 1024 * 1024;  // une requête au Worker (MAX_BYTES) : au-delà, envoi en morceaux
const VIDEO_MAX_BYTES = 8 * 1024 ** 3;       // = MAX_TOTAL du Worker
const VIDEO_MAX_TEXT = '8 Go';
const VIDEO_CHUNK = 50 * 1024 * 1024;        // morceau d'une grande vidéo (R2 : 5 Mo au moins)
const isR2Video = (path) => path.startsWith('r2/');
async function videoChunkHash(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* Appel au Worker du site (/api/…) avec le jeton de l'utilisateur. */
async function siteApi(route, init = {}, what = 'Serveur') {
  const { data: { session } } = await sb.auth.getSession();
  let r;
  try {
    r = await fetch(`/api/${route}`, {
      signal: AbortSignal.timeout(15000),   // sans réponse en 15 s : erreur affichée, pas d'attente sans fin
      ...init, headers: { authorization: `Bearer ${session?.access_token || ''}`, ...init.headers },
    });
  } catch (e) {
    if (e?.name === 'TimeoutError') throw new Error(`${what} : pas de réponse, réessayez.`);
    throw e;
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `${what} indisponible (${r.status}).`);
  return body;
}
const videoApi = (route, init) => siteApi(`videos/${route}`, init, 'Serveur vidéo');

// Liens de lecture : Map chemin → URL. Une vidéo refusée ou introuvable est absente.
// Un lien R2 encore valable plus de 15 min est repris sans appeler le Worker (rouvrir une
// vidéo ou une capsule démarre aussitôt) ; le Worker donne le même lien pendant une heure.
const videoUrlCache = new Map();
const videoUrlFresh = (u) => Number(new URL(u, location.href).searchParams.get('e')) > Date.now() / 1000 + 900;
async function videoUrls(paths) {
  const urls = new Map();
  for (const p of paths) {
    const u = videoUrlCache.get(p);
    if (u && videoUrlFresh(u)) urls.set(p, u);
  }
  const r2 = paths.filter(p => isR2Video(p) && !urls.has(p)), old = paths.filter(p => !isR2Video(p));
  const chunks = [];
  for (let i = 0; i < r2.length; i += 100) chunks.push(r2.slice(i, i + 100));   // 100 par appel au Worker
  await Promise.all([
    ...chunks.map(async (c) => {
      const { urls: signed } = await videoApi('sign', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: c }),
      });
      Object.entries(signed).forEach(([p, u]) => { urls.set(p, u); videoUrlCache.set(p, u); });
    }),
    old.length && sb.storage.from('player-videos').createSignedUrls(old, 3600).then(({ data, error }) => {
      if (error) throw error;
      (data || []).forEach((d, i) => { if (d?.signedUrl) urls.set(old[i], d.signedUrl); });
    }),
  ]);
  return urls;
}
const videoUrl = async (path) => (await videoUrls([path])).get(path) || null;

/* Une requête d'envoi. XHR plutôt que fetch : seul XHR donne l'avancement
   (onProgress reçoit 0 → 1). Jeton relu à chaque fois : un long envoi dépasse sa durée. */
async function videoXhr(method, url, body, { type, onProgress, signal } = {}) {
  const { data: { session } } = await sb.auth.getSession();
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.setRequestHeader('authorization', `Bearer ${session?.access_token || ''}`);
    if (type) x.setRequestHeader('content-type', type);
    if (onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => {
      let res = {};
      try { res = JSON.parse(x.responseText); } catch { /* réponse vide */ }
      if (x.status >= 200 && x.status < 300) resolve(res);
      else reject(Object.assign(new Error(res.error || `Serveur vidéo indisponible (${x.status}).`), { status: x.status }));
    };
    x.onerror = () => reject(new Error('Connexion interrompue pendant l’envoi.'));
    x.onabort = () => reject(Object.assign(new Error('Envoi annulé.'), { name: 'AbortError' }));
    if (signal?.aborted) return x.onabort();
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    x.send(body);
  });
}
/* Envoi reprenable : le caller persiste uploadId + ETags après chaque morceau.
   Une annulation explicite abandonne le multipart ; une erreur réseau conserve
   son état pour reprendre le même chemin et les mêmes numéros de morceaux. */
async function uploadVideoFile(path, file, { onProgress, signal, resume = null, onState = () => {} } = {}) {
  const url = `/api/videos/file/${path}`, type = file.type || 'video/mp4';
  if (file.size <= VIDEO_PART_BYTES) {
    onState({ path, direct: true });
    const result = await videoXhr('PUT', url, file, { type, onProgress, signal });
    onState({ path, direct: true, complete: true });
    return result;
  }
  const json = 'application/json';
  let state = resume?.path === path ? { ...resume, parts: [...(resume.parts || [])] } : { path, parts: [] };
  const qFor = (id) => `${url}?mpu=${encodeURIComponent(id)}`;
  if (state.uploadId) {
    const { complete } = await videoXhr('GET', `${url}?mpu=${encodeURIComponent(state.uploadId)}&status=1`, null, { signal });
    if (complete) { onState({ ...state, complete: true }); return { ok: true, resumed: true }; }
  }
  if (!state.uploadId) {
    const { uploadId } = await videoXhr('POST', `${url}?mpu=start`, null, { type, signal });
    state = { path, uploadId, parts: [] }; onState(state);
  }
  let q = qFor(state.uploadId);
  try {
    for (let at = 0, n = 1; at < file.size; at += VIDEO_CHUNK, n++) {
      const chunk = file.slice(at, at + VIDEO_CHUNK), progress = (p) => onProgress?.((at + p * chunk.size) / file.size);
      const savedPart = state.parts.find(p => p.partNumber === n);
      if (savedPart) {
        if (savedPart.sha256 && savedPart.sha256 === await videoChunkHash(chunk)) {
          onProgress?.(Math.min(1, (at + chunk.size) / file.size)); continue;
        }
        // Métadonnées de fichier identiques ne garantissent pas le même contenu.
        // Sans empreinte correspondante, repartir avec un MPU propre évite tout mélange.
        const { uploadId } = await videoXhr('POST', `${url}?mpu=start`, null, { type, signal });
        state = { path, uploadId, parts: [] }; q = qFor(uploadId); onState(state); n = 0; at = -VIDEO_CHUNK; continue;
      }
      const sha256 = await videoChunkHash(chunk);
      let part;
      for (let tries = 0; ; tries++) {
        try { part = await videoXhr('PUT', `${q}&part=${n}`, chunk, { type, onProgress: progress, signal }); break; }
        catch (e) {
          if (e.name === 'AbortError') throw e;
          if (e.status === 410) {
            const { uploadId } = await videoXhr('POST', `${url}?mpu=start`, null, { type, signal });
            state = { path, uploadId, parts: [] }; q = qFor(uploadId); onState(state); n = 0; at = -VIDEO_CHUNK; part = null; break;
          }
          if (tries >= 2) throw e;
        }
      }
      if (part) { state.parts.push({ ...part, sha256 }); state.parts.sort((a, b) => a.partNumber - b.partNumber); onState(state); }
    }
    let result;
    try { result = await videoXhr('POST', q, JSON.stringify({ parts: state.parts }), { type: json, signal }); }
    catch (e) {
      if (e.status !== 410) throw e;
      // MPU périmé même si tous les ETags étaient déjà enregistrés : repartir
      // sur un MPU neuf, sinon une reprise sans morceaux manquants bouclerait.
      const { uploadId } = await videoXhr('POST', `${url}?mpu=start`, null, { type, signal });
      state = { path, uploadId, parts: [] }; onState(state);
      return await uploadVideoFile(path, file, { onProgress, signal, resume: state, onState });
    }
    onState({ ...state, complete: true });
    return result;
  } catch (e) {
    if (e.name === 'AbortError') {
      videoXhr('POST', q, JSON.stringify({ abort: true }), { type: json }).catch(err => console.warn('Envoi en morceaux non abandonné', err));
      onState(null);
    }
    throw e;
  }
}
async function removeVideoFile(path) {
  // Une vidéo de match partagée entre plusieurs joueurs (import Sportscode) : le fichier reste tant qu'une ligne s'en sert
  // (lmfc_v74.sql ; sans elle, comme avant).
  const used = await sb.rpc('video_path_in_use', { p_path: path });
  if (used.data === true) return;
  if (isR2Video(path)) return videoApi(`file/${path}`, { method: 'DELETE' });
  const { error } = await sb.storage.from('player-videos').remove([path]);
  if (error) throw error;
}
async function discardVideoUpload(path, state) {
  if (state?.uploadId) await videoXhr('POST', `/api/videos/file/${path}?mpu=${encodeURIComponent(state.uploadId)}`,
    JSON.stringify({ abort: true }), { type: 'application/json' });
}

/* ---------- Corbeille (supabase/lmfc_v5.sql) ----------
   Migration passée : une suppression garde la ligne ET ses fichiers
   (vidéo, images) jusqu'à la suppression définitive depuis la page
   Corbeille. Avant la migration, les fichiers partent avec la ligne,
   comme avant. */
let trashCheck = null;
const trashReady = () => (trashCheck ??= sb.from('trash').select('id', { head: true, count: 'exact' }).limit(1)
  .then(({ error }) => !error, () => false));
/* Fin du message de confirmation d'une suppression. */
const trashNote = async () => ((await trashReady()) ? '\n\nRécupérable depuis la Corbeille.' : '\n\nC’est définitif.');
