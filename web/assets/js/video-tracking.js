/* ============================================================
   LMFC Performance — video-tracking.js
   Enregistre les sessions de visionnage via la RPC
   public.track_video_view() : le compte joueur n'a AUCUN droit
   de lecture ni d'écriture direct sur video_views (les
   statistiques internes sont réservées au staff).
   Voir supabase/fix_audit_2026_09.sql.
   ============================================================ */

/* seqId : la séquence regardée (« Mes vidéos » → séquence), notée à l'ouverture de la lecture (lmfc_v58.sql).
   Enchaînement (video-workspace.js) : l'événement « vw-sequence » sur la vidéo donne la séquence lue ;
   chacune ouvre alors sa propre lecture, pour le compteur « séquences regardées » du staff. */
function initVideoTracking({ videoId, videoElId, seqId = null }) {
  const video = document.getElementById(videoElId);
  if (!video) return;

  let viewId = null;
  let lastReported = 0;
  let heartbeatTimer = null;
  let starting = null;
  let gen = 0;   // change avec la séquence : une ouverture en cours pour l'ancienne est oubliée

  async function track(payload) {
    const { data, error } = await sb.rpc('track_video_view', {
      p_video_id: videoId,
      p_view_id: viewId,
      p_position: Math.max(0, Math.floor(video.currentTime || 0)),
      p_delta: 0,
      p_completed: false,
      p_duration: null,
      ...payload,
    });
    if (error) throw error;
    return data;
  }

  async function startView() {
    if (viewId || starting) return starting;
    const g = gen;
    starting = (async () => {
      try {
        const duration = Number.isFinite(video.duration) ? Math.round(video.duration) : null;
        const id = await track({ p_view_id: null, p_duration: duration, ...(seqId ? { p_sequence_id: seqId } : {}) });
        if (g !== gen) return;
        viewId = id;
        lastReported = Math.floor(video.currentTime || 0);
      } catch (e) {
        // Silencieux : le visionnage doit rester fluide même si le suivi échoue.
        console.warn('video-tracking: startView failed', e);
      } finally {
        if (g === gen) starting = null;
      }
    })();
    return starting;
  }

  /* Temps réellement regardé (lmfc_v89.sql) : seule la lecture continue compte, par tranche de 5 s
     de la vidéo (la courbe du staff). Un saut du curseur, la pause, le chargement ne comptent pas. */
  const BIN = 5;
  let lastT = null, played = 0;
  const bins = new Map(), seen = new Set();
  const addSpan = (a, b) => {
    for (let t = a; t < b;) {
      const i = Math.floor(t / BIN), end = Math.min(b, (i + 1) * BIN);
      bins.set(i, (bins.get(i) || 0) + (end - t));
      seen.add(i);
      t = end;
    }
  };
  video.addEventListener('timeupdate', () => {
    const t = video.currentTime || 0;
    if (lastT !== null && !video.paused && !video.seeking) {
      const d = t - lastT;
      // Entre deux « timeupdate » (≈ 0,25 s) : au-delà, c'est un saut, pas de la lecture.
      if (d > 0 && d <= 1.5 * Math.max(1, video.playbackRate || 1)) { addSpan(lastT, t); played += d; }
    }
    lastT = t;
  });
  video.addEventListener('seeking', () => { lastT = null; });
  video.addEventListener('seeked', () => { lastT = video.currentTime || 0; });

  /* last : dernier envoi de cette lecture (changement de séquence) : le reste est arrondi, pas reporté. */
  async function sendHeartbeat(last = false) {
    if (!viewId) return;
    const position = Math.floor(video.currentTime || 0);
    // Secondes entières envoyées ; le reste attend le prochain envoi.
    const delta = Math.min(30, last ? Math.round(played) : Math.floor(played));
    played = last ? 0 : played - delta;
    const out = {};
    bins.forEach((v, i) => { const n = Math.floor(v); if (n > 0) { out[i] = n; bins.set(i, v - n); } });
    lastReported = position;
    // « Terminée » : au moins 90 % de la vidéo réellement regardée pendant cette lecture.
    const completed = !!(video.duration && seen.size * BIN >= video.duration * 0.9);

    try {
      await track({ p_position: position, p_delta: delta, p_completed: completed, ...(Object.keys(out).length ? { p_bins: out } : {}) });
    } catch (e) {
      console.warn('video-tracking: heartbeat failed', e);
    }
  }

  video.addEventListener('vw-sequence', (e) => {
    const next = e.detail?.seqId ?? null;
    if (next === seqId) return;
    sendHeartbeat(true);   // l'appel part avec l'ancienne lecture, avant le changement ci-dessous
    seqId = next; viewId = null; starting = null; gen++;
    if (!video.paused) startView();
  });

  video.addEventListener('play', async () => {
    await startView();
    if (!heartbeatTimer) heartbeatTimer = setInterval(sendHeartbeat, 5000);
  });

  video.addEventListener('pause', () => {
    sendHeartbeat();
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  });

  video.addEventListener('ended', sendHeartbeat);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendHeartbeat();
  });
  window.addEventListener('pagehide', () => { sendHeartbeat(); });
}
