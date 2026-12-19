/* ============================================================
   LMFC Performance — player-videos.js (staff)
   Les vidéos d'UN joueur, rangées pour qu'on s'y retrouve :
     1. « À traiter » : les séquences que le joueur vous a envoyées
        et qui attendent votre retour ;
     2. chaque vidéo envoyée au joueur, avec SOUS elle ses séquences,
        chacune marquée « Joueur » ou « Staff » (qui l'a créée) et,
        pour celles du joueur, son statut (Brouillon, À traiter, Vu,
        Répondu, Modifié).
   Le circuit est rappelé en tête (« Comment ça marche ? »).
   Lecteur (consultation seule) : il regarde vidéos et séquences, sans
   sélection, compilation, envoi, suppression ni retour.
   Utilisé par la fiche joueur (onglet Vidéos) et par la page Vidéos
   joueurs (videos-page.js) :
     mountPlayerVideos(root, { player, profile, onChange, upload })
     openVideoWorkspace({ video, url, player, profile, seqId, onChange })
     openVideoUpload({ players, playerId, profile, onDone })
   Dépend de app.js, video-status.js, video-workspace.js, video-compile.js.
   Sécurité : RLS (player_videos, video_sequences, video_views).
   ============================================================ */

const PV = {
  root: null, player: null, profile: null, onChange: null,
  token: 0,   // change à chaque montage : un chargement en retard ne redessine pas une autre vue
  videos: [], seqs: [], urls: new Map(), signError: null,
  open: new Set(),     // vidéos dont les séquences sont dépliées
  hidden: new Set(),   // vidéos de match que le joueur ne voit pas (match_videos_hidden, lmfc_v89.sql)
  // Sélection : séquences (compiler, supprimer) ou vidéos (supprimer, télécharger).
  // ids dans l'ordre des clics : c'est l'ordre de compilation.
  pick: { on: false, kind: 'seqs', ids: [] },
};
const pvPlural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const pvName = playerFullName;   // app.js
const pvDay = (d) => new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const pvReader = () => isReader(PV.profile?.role);   // auth.js
/* Créée par le joueur (son compte) ou par le staff. */
const pvByPlayer = (s) => !!PV.player?.auth_user_id && s.created_by === PV.player.auth_user_id;

async function mountPlayerVideos(root, { player, profile, onChange = null, upload = true }) {
  Object.assign(PV, { root, player, profile, onChange, upload, token: PV.token + 1 });
  PV.pick = { on: false, kind: 'seqs', ids: [] };
  const want = Number(takeUrlParam('video')) || null, token = PV.token;   // lien direct (Retours de match › « Regarder ») : sert une fois
  ensureVideoModals();
  if (!root.dataset.pvBound) {
    root.dataset.pvBound = '1';
    root.addEventListener('click', pvClick);
  }
  await pvLoad();
  const v = want && token === PV.token && PV.videos.find(x => x.id === want);
  if (v) openVideoWorkspace({ video: v, url: PV.urls.get(v.id), player: PV.player, profile: PV.profile, onChange: pvLoad });
}

/* La page quitte la vue du joueur (retour à la liste) : plus rien à redessiner. */
function unmountPlayerVideos() { PV.token++; PV.pick.on = false; }

async function pvLoad() {
  const box = PV.root, token = PV.token;
  try {
    const [vRes, sRes, wRes, hRes] = await Promise.all([
      sb.from('player_videos')
        .select('*, video_views(watched_seconds, max_position_seconds, last_heartbeat_at)')
        .eq('player_id', PV.player.id).order('created_at', { ascending: false }),
      sb.from('video_sequences').select('*').eq('player_id', PV.player.id).eq('clip_analyse', false).order('start_sec'),   // capsules, pas l'Analyse (lmfc_v96.sql)
      sb.rpc('video_watch_detail', { p_player: PV.player.id }),   // vidéos regardées (lmfc_v58.sql)
      sb.rpc('match_videos_hidden', { p_player: PV.player.id }),   // vidéos de match que le joueur ne voit pas (lmfc_v89.sql)
    ]);
    if (hRes.error && hRes.error.code !== 'PGRST202') console.warn('Vidéos de match cachées : liste illisible', hRes.error.message);
    PV.hidden = new Set((hRes.data || []).map(Number));
    if (wRes.error) console.warn('Suivi des vidéos indisponible (lmfc_v58.sql ?)', wRes.error.message);
    PV.watch = new Map((wRes.data || []).map(w => [Number(w.video_id), w]));
    if (vRes.error) throw vRes.error;
    if (sRes.error) console.warn('Séquences indisponibles (platform_v2.sql non passée ?) :', sRes.error.message);
    if (token !== PV.token) return;
    PV.videos = vRes.data || [];
    PV.seqs = sRes.data || [];
    pvRender();
    PV.onChange?.({ videos: PV.videos, seqs: PV.seqs });
    // Liens de lecture (miniatures) en fond : la liste est déjà affichée.
    const before = PV.urls.size;
    await pvSign(PV.videos);
    if (token === PV.token && (PV.urls.size !== before || PV.signError)) pvRender();
  } catch (e) {
    console.error('Vidéos du joueur illisibles', e);
    if (token === PV.token) box.innerHTML = `<p class="text-danger">${escapeHtml(e.message)}</p>`;
  }
}

/* Liens de lecture, en une requête (miniatures et lecture). */
async function pvSign(videos) {
  const missing = videos.filter(v => !PV.urls.has(v.id));
  if (!missing.length) return;
  try {
    const urls = await videoUrls(missing.map(v => v.storage_path));
    missing.forEach(v => urls.has(v.storage_path) && PV.urls.set(v.id, urls.get(v.storage_path)));
    PV.signError = null;
  } catch (e) { PV.signError = e; console.warn('Liens de lecture indisponibles', e); }
}

/* ---------- Rendu ---------- */
const pvVideoOf = (s) => PV.videos.find(v => v.id === s.video_id);
const pvToSee = () => PV.seqs.filter(seqToSee).sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at));
/* Suivi d'une vidéo (lmfc_v58.sql, lmfc_v93.sql), en HTML : un chiffre principal, une barre, une ligne de détail.
   Avec séquences : elles font la progression (vues / commencées / à voir) ; la part de la vidéo entière,
   qui reste à 0 % quand le joueur ne regarde que les séquences, n'est donnée que si elle compte.
   Sans séquence : la part de la vidéo regardée (« vue » = 80 % lus, video_watch_status).
   « Ouverte N fois » : chaque ouverture compte, même sans rien regarder (pas « lectures »). */
function pvWatch(v) {
  const w = PV.watch?.get(v.id);
  if (!w) {
    const views = v.video_views || [];
    if (!views.length) return '<span class="pvx-watch-main is-none">Pas encore vue par le joueur</span>';
    const posMax = views.reduce((m, x) => Math.max(m, x.max_position_seconds || 0), 0);
    const pct = v.duree_sec ? Math.min(100, Math.round(posMax / v.duree_sec * 100)) : null;
    return `<span class="pvx-watch-main">Vue ${views.length}×${pct !== null ? ` – ${pct} %` : ''} par le joueur</span>`;
  }
  const opened = w.lectures ? `ouverte ${w.lectures} fois${w.derniere ? `, dernière le ${pvDay(w.derniere)}` : ''}` : 'pas encore ouverte';
  const bar = (parts, label) => `<span class="pvx-watch-bar" role="img" aria-label="${escapeHtml(label)}">${parts
    .filter(([n]) => n > 0).map(([n, cls]) => `<i class="${cls}" style="--w:${n}%"></i>`).join('')}</span>`;
  if (w.sequences) {
    const n = w.sequences, vues = w.sequences_vues || 0, encours = w.sequences_commencees || 0, rest = n - vues - encours;
    const pct = (x) => Math.round(x / n * 1000) / 10;
    const whole = w.progression ? ` · vidéo entière : ${w.progression} %` : '';
    return `<span class="pvx-watch-main${vues === n ? ' is-done' : ''}"><b>${vues}</b> / ${n} séquence${n > 1 ? 's' : ''} vue${vues > 1 ? 's' : ''}</span>
      ${bar([[pct(vues), 'is-seen'], [pct(encours), 'is-part']], `${vues} vues, ${encours} commencées, ${rest} à voir sur ${n}`)}
      <span class="pvx-watch-sub">${[encours ? `${encours} commencée${encours > 1 ? 's' : ''}` : '', rest ? `${rest} à voir` : 'toutes vues', opened].filter(Boolean).join(' · ')}${whole}</span>`;
  }
  if (w.statut === 'a_voir') return `<span class="pvx-watch-main is-none">Pas encore ouverte par le joueur</span>`;
  const p = w.progression ?? 0;
  return `<span class="pvx-watch-main${w.statut === 'vue' ? ' is-done' : ''}">${w.statut === 'vue' ? 'Regardée' : 'Commencée'} : <b>${p} %</b></span>
    ${w.progression !== null ? bar([[p, w.statut === 'vue' ? 'is-seen' : 'is-part']], `${p} % de la vidéo regardée`) : ''}
    <span class="pvx-watch-sub">${opened}</span>`;
}

/* Une séquence : miniature, titre, qui l'a créée, statut, durée, note du joueur. */
function pvSeq(s, { withVideo = false } = {}) {
  const len = s.end_sec - s.start_sec, mine = pvByPlayer(s), note = (s.player_note || '').trim();
  const n = (s.drawings || []).length;
  const meta = [withVideo ? (pvVideoOf(s)?.titre || 'Vidéo') : null, fmtDur(len),
    n ? pvPlural(n, 'annotation', 'annotations') : null,
    s.submitted_at && mine ? `envoyée le ${pvDay(s.submitted_at)}` : null].filter(Boolean).join(' – ');
  const rank = PV.pick.on && PV.pick.kind === 'seqs' ? PV.pick.ids.indexOf(s.id) + 1 : 0;
  const pickable = PV.pick.on && PV.pick.kind === 'seqs';
  const attrs = pickable ? `data-pv-pick="${s.id}" aria-pressed="${!!rank}"` : `data-pv-open="${s.video_id}" data-pv-seq="${s.id}"`;
  return `<button type="button" class="pvx-seq${pickable ? ' is-pickable' : ''}${rank ? ' is-picked' : ''}" ${attrs}>
    ${pickable ? `<span class="vp-pick" aria-hidden="true">${rank || ''}</span>` : ''}
    ${thumbHtml(PV.urls.get(s.video_id), s.start_sec, fmtDur(len), s.thumb)}
    <span class="pvx-seq-body">
      <span class="pvx-seq-top"><strong>${escapeHtml(s.label || 'Séquence')}</strong>
        <span class="pvx-who ${mine ? 'is-player' : 'is-staff'}">${mine ? 'Joueur' : 'Staff'}</span>
        ${mine ? statusPill(s, 'staff') : ''}</span>
      <span class="pvx-seq-meta">${escapeHtml(meta)}</span>
      ${note ? `<em>« ${escapeHtml(note.length > 90 ? `${note.slice(0, 87)}…` : note)} »</em>` : ''}
    </span>
  </button>`;
}

function pvVideo(v) {
  const seqs = PV.seqs.filter(s => s.video_id === v.id)
    .sort((a, b) => (pvByPlayer(b) - pvByPlayer(a)) || (a.start_sec - b.start_sec));
  const ofPlayer = seqs.filter(pvByPlayer).length;
  const pickVideos = PV.pick.on && PV.pick.kind === 'videos';
  const on = pickVideos && PV.pick.ids.includes(v.id);
  const manage = canManagePlayerVideos(PV.profile.role);
  const count = seqs.length
    ? `${pvPlural(seqs.length, 'séquence', 'séquences')}${ofPlayer ? ` dont ${ofPlayer} du joueur` : ''}`
    : 'Pas encore de séquence';
  // Séquences repliées : un clic sur la ligne « n séquences » les montre (moins de défilement) ;
  // toutes ouvertes pour en sélectionner plusieurs.
  const open = PV.open.has(v.id) || (PV.pick.on && PV.pick.kind === 'seqs');
  const hidden = v.masque ? '<span class="pvx-seq-meta pvx-hidden pvx-masked">Masquée : le joueur ne la voit pas, ni ses séquences.</span>'
    : PV.hidden?.has(v.id) ? '<span class="pvx-seq-meta pvx-hidden">Le joueur ne la voit pas : match pas ouvert à lui (Retours de match › Accès des joueurs).</span>' : '';
  // Masquer au joueur (lmfc_v91.sql) : sans la migration, la colonne manque et le bouton aussi.
  const maskBtn = manage && !PV.pick.on && 'masque' in v
    ? `<button class="vp-card-mask${v.masque ? ' is-on' : ''}" type="button" data-pv-mask="${v.id}" aria-pressed="${!!v.masque}"
        aria-label="${escapeHtml(`${v.masque ? 'Montrer au joueur' : 'Masquer au joueur'} la vidéo « ${v.titre || 'Vidéo'} »`)}" title="${v.masque ? 'Masquée au joueur : la montrer' : 'Masquer au joueur'}">${v.masque ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.7 5.1A10 10 0 0 1 22 12a13 13 0 0 1-1.7 2.7M6.6 6.6A13.5 13.5 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M2 2l20 20M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>' : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'}</button>` : '';
  return `<article class="pvx-video${on ? ' is-picked' : ''}">
    <div class="pvx-video-head">
      <button type="button" class="pvx-video-open${pickVideos ? ' is-pickable' : ''}" ${pickVideos
        ? `data-pv-pick="${v.id}" aria-pressed="${on}"` : `data-pv-open="${v.id}"`}>
        ${pickVideos ? `<span class="vp-pick" aria-hidden="true">${on ? '✓' : ''}</span>` : ''}
        ${thumbHtml(PV.urls.get(v.id), 1, 'Vidéo', v.thumb, manage && !v.thumb ? `player_videos:${v.id}` : null)}
        <span class="pvx-video-body">
          <strong>${escapeHtml(v.titre || 'Vidéo')}</strong>
          <span class="pvx-seq-meta">Envoyée le ${escapeHtml(pvDay(v.created_at))}</span>
          <span class="pvx-watch">${pvWatch(v)}</span>
          ${hidden}
        </span>
      </button>
      ${maskBtn}
      ${manage && !PV.pick.on ? `<button class="vp-card-del" type="button" data-pv-del="${v.id}" aria-label="Supprimer la vidéo « ${escapeHtml(v.titre)} »" title="Supprimer la vidéo">✕</button>` : ''}
    </div>
    ${pickVideos ? '' : `<button type="button" class="pvx-fold" data-pv-fold="${v.id}" aria-expanded="${open}"${seqs.length ? '' : ' disabled'}>
      <span>${escapeHtml(count)}</span>${seqs.length ? `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>` : ''}</button>`}
    ${pickVideos || (!open && seqs.length) ? '' : `<div class="pvx-seqs">${seqs.length ? seqs.map(s => pvSeq(s)).join('')
      : pvReader() ? '<p class="pvx-noseq">Pas encore de séquence.</p>'
      : '<p class="pvx-noseq">Ouvrez la vidéo, puis « Sélectionner une portion » pour en créer une. Le joueur peut aussi le faire de son côté.</p>'}</div>`}
  </article>`;
}

function pvRender() {
  const box = PV.root, p = PV.player;
  const todo = pvToSee();
  const manage = canManagePlayerVideos(PV.profile.role);
  const k = PV.pick;
  if (k.on && ((k.kind === 'seqs' && !PV.seqs.length) || (k.kind === 'videos' && !(manage && PV.videos.length)))) {
    k.on = false; k.ids = [];
  }
  const pool = k.kind === 'videos' ? PV.videos : PV.seqs;
  k.ids = k.ids.filter(id => pool.some(x => x.id === id));
  const chosenByPlayer = PV.seqs.filter(s => s.selected).length;
  const bar = !k.on ? '' : bulkBarHtml({
    n: k.ids.length, total: pool.length,
    noun: k.kind === 'videos' ? ['vidéo', 'vidéos', true] : ['séquence', 'séquences', true],
    extra: k.kind === 'seqs' && chosenByPlayer ? `<button class="btn btn-sm" type="button" data-bulk="player" title="Les séquences que le joueur a sélectionnées">Sélection du joueur (${chosenByPlayer})</button>` : '',
    actions: k.kind === 'videos'
      ? [{ key: 'dl', label: 'Télécharger les originaux' }, { key: 'del-videos', label: 'Supprimer', danger: true }]
      : [{ key: 'compile', label: 'Compiler', primary: true }, ...(manage ? [{ key: 'del-seqs', label: 'Supprimer', danger: true }] : [])],
  });
  const tools = k.on || pvReader() ? '' : `
    ${PV.seqs.length ? '<button class="btn btn-sm" type="button" data-pv-pick-start="seqs" title="Compiler ou supprimer plusieurs séquences">Sélectionner des séquences</button>' : ''}
    ${manage && PV.videos.length ? '<button class="btn btn-sm" type="button" data-pv-pick-start="videos" title="Supprimer ou télécharger plusieurs vidéos">Sélectionner des vidéos</button>' : ''}
    ${manage && PV.upload ? '<button class="btn btn-sm btn-primary" type="button" data-pv-upload>+ Envoyer des vidéos</button>' : ''}`;

  box.innerHTML = `
    ${pvReader() ? '' : `<details class="pvx-flow">
      <summary>Comment ça marche ?</summary>
      <ol>
        <li><strong>Vous envoyez une vidéo</strong> au joueur (match, entraînement).</li>
        <li><strong>Il la découpe en séquences</strong> et les annote (flèches, zones, son analyse).</li>
        <li><strong>Il vous les envoie</strong> : elles arrivent dans « À traiter ».</li>
        <li><strong>Vous répondez</strong> dans la séquence ; il voit votre retour.</li>
      </ol>
      <p>Vous pouvez aussi créer vos propres séquences (marquées « Staff ») pour les montrer au joueur ou les compiler.</p>
    </details>`}

    <section class="vp-section" aria-labelledby="pvxTodo">
      <h2 id="pvxTodo">À traiter${todo.length ? `<span class="vp-count">${todo.length}</span>` : ''}</h2>
      ${todo.length
        ? `<p class="pvx-lead">Séquences envoyées par ${escapeHtml(pvName(p))}, en attente ${pvReader() ? 'd’un retour du staff' : 'de votre retour'}.</p>
           <div class="pvx-seqs is-todo">${todo.map(s => pvSeq(s, { withVideo: true })).join('')}</div>`
        : '<p class="vp-empty">Rien à traiter : quand le joueur vous enverra une séquence, elle apparaîtra ici.</p>'}
    </section>

    <section class="vp-section" aria-labelledby="pvxVideos">
      <div class="vp-section-head pvx-head">
        <h2 id="pvxVideos">Vidéos envoyées${PV.videos.length ? ` <span class="pvx-count">${PV.videos.length}</span>` : ''}</h2>
        <div class="pvx-tools">${tools}</div>
      </div>
      ${bar}
      ${PV.videos.length ? `<div class="pvx-videos">${PV.videos.map(pvVideo).join('')}</div>`
        : `<p class="vp-empty">Aucune vidéo envoyée à ${escapeHtml(pvName(p))}.${manage ? ' « + Envoyer des vidéos » pour commencer.' : ''}</p>`}
    </section>`;
  loadThumbs(box);
}

function pvClick(e) {
  if (e.currentTarget !== PV.root) return;
  const fold = e.target.closest('[data-pv-fold]');
  if (fold) {
    const id = Number(fold.dataset.pvFold);
    if (!PV.open.delete(id)) PV.open.add(id);
    pvRender();
    return PV.root.querySelector(`[data-pv-fold="${id}"]`)?.focus();
  }
  if (pvReader() && !e.target.closest('[data-pv-open]')) return;   // consultation : ouvrir, rien d'autre
  const k = PV.pick;
  const picked = e.target.closest('[data-pv-pick]');
  if (picked) {
    const id = Number(picked.dataset.pvPick);
    k.ids = k.ids.includes(id) ? k.ids.filter(x => x !== id) : [...k.ids, id];
    return pvRender();
  }
  const start = e.target.closest('[data-pv-pick-start]');
  if (start) { Object.assign(k, { on: true, kind: start.dataset.pvPickStart, ids: [] }); return pvRender(); }
  const pool = k.kind === 'videos' ? PV.videos : PV.seqs;
  const bulk = e.target.closest('[data-bulk]')?.dataset.bulk;
  if (bulk === 'all') { k.ids = [...k.ids, ...pool.map(x => x.id).filter(id => !k.ids.includes(id))]; return pvRender(); }
  if (bulk === 'player') { k.ids = PV.seqs.filter(s => s.selected).map(s => s.id); return pvRender(); }
  if (bulk === 'none') { k.ids = []; return pvRender(); }
  if (bulk === 'done') { k.on = false; k.ids = []; return pvRender(); }
  if (bulk === 'compile') return pvCompile();
  if (bulk === 'del-seqs') return pvDeleteSeqs();
  if (bulk === 'del-videos') return pvDeleteVideos(k.ids);
  if (bulk === 'dl') return pvDownload();
  if (e.target.closest('[data-pv-upload]')) {
    return openVideoUpload({ players: [PV.player], playerId: PV.player.id, profile: PV.profile, onDone: pvLoad });
  }
  const del = e.target.closest('[data-pv-del]');
  if (del) return pvDeleteVideos([Number(del.dataset.pvDel)]);
  const mask = e.target.closest('[data-pv-mask]');
  if (mask) return pvMask(Number(mask.dataset.pvMask), mask);
  const open = e.target.closest('[data-pv-open]');
  if (open) {
    const v = PV.videos.find(x => x.id === Number(open.dataset.pvOpen));
    if (v) openVideoWorkspace({ video: v, url: PV.urls.get(v.id), player: PV.player, profile: PV.profile,
      seqId: Number(open.dataset.pvSeq) || null, onChange: pvLoad,
      playlist: seqPlaylist([...PV.root.querySelectorAll('[data-pv-open][data-pv-seq]')], (b) => {
        const s = PV.seqs.find(x => x.id === Number(b.dataset.pvSeq)), vid = s && PV.videos.find(x => x.id === s.video_id);
        return vid && { seqId: s.id, video: vid, player: PV.player, label: s.label, url: PV.urls.get(vid.id) };
      }) });
  }
}

/* ---------- Actions groupées ---------- */
/* Masquer au joueur, ou montrer à nouveau (lmfc_v91.sql) : la base décide. */
async function pvMask(id, btn) {
  const v = PV.videos.find(x => x.id === id);
  if (!v) return;
  btn.disabled = true;
  const { data, error } = await sb.rpc('player_video_set_masque', { p_video: id, p_masque: !v.masque });
  btn.disabled = false;
  if (error) {
    console.error('Vidéo non masquée', id, error);
    return toast(error.code === 'PGRST202' ? updateNeeded('lmfc_v91.sql') : error.message, 'error');
  }
  v.masque = data === true;
  toast(v.masque ? `« ${v.titre || 'Vidéo'} » masquée : ${pvName(PV.player)} ne la voit plus.` : `« ${v.titre || 'Vidéo'} » de nouveau visible par ${pvName(PV.player)}.`, 'success');
  pvRender();
  PV.onChange?.();
}

function pvCompile() {
  const seqs = PV.pick.ids.map(id => PV.seqs.find(s => s.id === id)).filter(Boolean);
  if (!seqs.length) return;
  openCompileSheet({ player: PV.player, seqs, videoOf: pvVideoOf, urlOf: (s) => PV.urls.get(s.video_id), onSaved: pvLoad, profile: PV.profile });
}
async function pvDeleteVideos(ids) {
  if (!(await deleteVideos(PV.videos.filter(v => ids.includes(v.id))))) return;
  PV.pick.ids = [];
  await pvLoad();
}
/* Supprimer des vidéos, d'un joueur ou de plusieurs (Vidéos joueurs). La base
   décide vidéo par vidéo (RLS) : le bilan compte celles qu'elle a vraiment
   supprimées (avant, une vidéo refusée passait pour supprimée). Corbeille : les
   fichiers restent jusqu'à la suppression définitive. Vrai si la base a répondu. */
async function deleteVideos(list) {
  if (!list.length) return false;
  const who = new Set(list.map(v => v.player_id)).size;
  if (!await confirmDialog(`Supprimer ${list.length > 1 ? `ces ${list.length} vidéos` : `« ${list[0].titre} »`}${who > 1 ? ` de ${who} joueurs` : ''} ?${list.length > 1 ? `\n\n${namesList(list.map(v => v.titre))}` : ''}\n\n${who > 1 ? 'Les joueurs n’y auront' : 'Le joueur n’y aura'} plus accès, leurs séquences partent avec elles.${await trashNote()}`)) return false;
  try {
    const { data, error } = await sb.from('player_videos').delete().in('id', list.map(v => v.id)).select('id');
    if (error) throw error;
    const gone = list.filter(v => (data || []).some(r => r.id === v.id));
    if (!(await trashReady())) {
      await Promise.all(gone.map(v => removeVideoFile(v.storage_path).catch(err => console.warn('Suppression du fichier vidéo :', v.storage_path, err))));
    }
    bulkReport(gone.length, list.length, ['vidéo', 'vidéos', true], 'supprimé');
    return true;
  } catch (err) { console.error('Suppression des vidéos impossible', err); toast(err.message, 'error'); return false; }
}
async function pvDeleteSeqs() {
  const list = PV.seqs.filter(s => PV.pick.ids.includes(s.id));
  if (!list.length) return;
  if (!await confirmDialog(`Supprimer ${list.length > 1 ? `ces ${list.length} séquences` : 'cette séquence'} ?\n\n${namesList(list.map(s => s.label || 'Séquence'))}${await trashNote()}`)) return;
  try {
    // RLS peut refuser certaines lignes sans retourner d'erreur : compter les
    // identifiants effectivement supprimés et garder les refusés sélectionnés.
    const { data, error } = await sb.from('video_sequences').delete().in('id', list.map(s => s.id)).select('id');
    if (error) throw error;
    const deleted = new Set((data || []).map(row => row.id));
    PV.pick.ids = PV.pick.ids.filter(id => !deleted.has(id));
    bulkReport(deleted.size, list.length, ['séquence', 'séquences', true], 'supprimé');
    await pvLoad();
  } catch (err) { console.error('Suppression des séquences impossible', err); toast(err.message, 'error'); }
}
/* Fichiers d'origine, tels qu'envoyés : l'un après l'autre (le navigateur
   peut demander d'autoriser les téléchargements multiples). */
async function pvDownload() {
  const list = PV.videos.filter(v => PV.pick.ids.includes(v.id));
  await pvSign(list);
  await downloadVideos(list, (v) => PV.urls.get(v.id), PV.signError);
}
/* urlOf(vidéo) : son lien signé (absent : comptée introuvable). */
async function downloadVideos(list, urlOf, signError = null) {
  let missing = 0;
  for (const v of list) {
    const u = urlOf(v);
    if (!u) { missing++; continue; }
    const name = (v.titre || 'video').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(0, 60);
    const a = el('a', { href: u.startsWith('/api/videos/') ? `${u}&dl=1&n=${encodeURIComponent(name)}` : u, download: '' });
    document.body.append(a); a.click(); a.remove();
    await new Promise(r => setTimeout(r, 700));
  }
  if (missing) toast(signError ? `Lecture impossible : ${signError.message}` : `${missing} vidéo${missing > 1 ? 's' : ''} introuvable${missing > 1 ? 's' : ''}.`, 'error');
}

/* ---------- Fenêtres : poste de travail et envoi (posées une seule fois) ---------- */
function ensureVideoModals() {
  if (document.getElementById('wsModal')) return;
  document.body.insertAdjacentHTML('beforeend', `
  <div class="modal-backdrop" id="videoModal">
    <div class="modal modal-upl">
      <h3>Envoyer des vidéos</h3>
      <div class="field">
        <label>Fichiers vidéo (MP4 conseillé)</label>
        <label class="file-pick"><input type="file" id="v-file" accept="video/*" multiple>
          <span class="btn btn-sm">+ Choisir des vidéos</span></label>
        <p class="field-hint">Choisissez-les toutes d’un coup. Le joueur est reconnu dans le nom du fichier (« Eliott-1.mp4 » → Eliott) ; sinon, choisissez-le sur la ligne. Titre = nom du fichier, modifiable.</p>
      </div>
      <div class="upl-assign hidden" id="v-assign-box">
        <label class="sr-only" for="v-assign">Attribuer des vidéos à un joueur</label>
        <select id="v-assign"></select>
        <span class="upl-missing" id="v-missing" role="status"></span>
      </div>
      <div class="upl-list" id="v-files"></div>
      <div class="field"><label for="v-desc">Description <span class="label-opt">(facultative, commune aux vidéos)</span></label><textarea id="v-desc" rows="2"></textarea></div>
      <p class="field-hint">Vidéos brutes : le joueur et vous pourrez ensuite les découper en séquences.</p>
      <div class="upl-total hidden" id="v-total" role="status" aria-live="polite"></div>
      <div class="modal-actions">
        <button class="btn" type="button" id="v-cancel">Annuler</button>
        <button class="btn btn-primary" id="v-submit" type="button">Envoyer</button>
      </div>
    </div>
  </div>
  <div class="modal-backdrop" id="wsModal">
    <div class="modal modal-xl">
      <div class="ws-head"><span class="ws-who" id="wsTitle">Joueur</span>
        <button class="btn btn-sm" type="button" data-close="wsModal">Fermer</button></div>
      <div id="wsRoot"></div>
    </div>
  </div>`);
  document.getElementById('v-submit').addEventListener('click', uploadVideos);
  // Fermeture du poste de travail (bouton, Échap, clic à côté) : on coupe
  // la vidéo et on rafraîchit la liste si quelque chose a changé.
  new MutationObserver(() => {
    if (document.getElementById('wsModal').classList.contains('open')) return;
    document.getElementById('wsRoot').innerHTML = '';
    if (pvWs.dirty) { pvWs.dirty = false; pvWs.after?.(); }
  }).observe(document.getElementById('wsModal'), { attributes: true, attributeFilter: ['class'] });
}

const pvWs = { dirty: false, after: null, list: [], i: -1, profile: null, ws: null, busy: false, analyse: false };
/* playlist : les séquences dans l'ordre de la liste affichée ({ seqId,
   video, player, label, url? }) ; « ‹ Précédent » et « Suivant › » passent
   de l'une à l'autre sans fermer le lecteur. Chaque séquence est relue
   par la base au montage (RLS) et son lien signé par le Worker : une
   séquence non autorisée ne s'affiche jamais.
   analyse : clips d'analyse au lieu des capsules (analyse-view.js). */
async function openVideoWorkspace({ video, url, player, profile, seqId = null, onChange = null, playlist = null, analyse = false }) {
  ensureVideoModals();
  if (!url) {
    try { url = await videoUrl(video.storage_path); } catch (e) { console.warn('Lien de lecture indisponible', e); }
  }
  if (!url) return toast(PV.signError ? `Lecture impossible : ${PV.signError.message}` : 'Vidéo introuvable dans le stockage.', 'error');
  pvWs.dirty = false; pvWs.after = onChange; pvWs.profile = profile; pvWs.analyse = analyse;
  pvWs.list = seqId && playlist ? playlist : [];
  pvWs.i = pvWs.list.findIndex(it => it.seqId === seqId);
  openModal('wsModal');
  await wsMount({ seqId, video, player, url });
}
async function wsMount(it) {
  document.getElementById('wsTitle').textContent = pvName(it.player);
  document.getElementById('playerVideo')?.pause();
  const { list, i } = pvWs;
  pvWs.ws = await mountVideoWorkspace(document.getElementById('wsRoot'), {
    video: it.video, src: it.url, player: it.player, mode: 'staff', userId: pvWs.profile.id, focusSeq: it.seqId, analyse: pvWs.analyse,
    readOnly: isReader(pvWs.profile.role),   // lecteur : consultation seule
    onChange: () => { pvWs.dirty = true; },
    // Précédent / Suivant sous l'image, avec Lecture/Pause et Stop (video-workspace.js), dans l'ordre de la liste.
    nav: list.length > 1 && i >= 0 ? { index: i, total: list.length, label: list[i].label, onStep: wsStep } : null,
  });
  // La suivante, si elle vient d'une autre vidéo : lien signé et index chargés d'avance.
  const next = pvWs.list[pvWs.i + 1];
  if (next && next.video.id !== it.video.id) preloadSeq(next);
}
async function preloadSeq(it) {
  try {
    it.url ||= await videoUrl(it.video.storage_path);
    if (it.url) Object.assign(document.createElement('video'), { preload: 'metadata', muted: true, src: it.url });
  } catch (e) { console.warn('Séquence suivante non préparée', e); }
}
async function wsStep(d) {
  const it = pvWs.list[pvWs.i + d];
  if (!it || pvWs.busy || (await pvWs.ws?.canLeave()) === false) return;
  pvWs.busy = true;
  try {
    it.url ||= await videoUrl(it.video.storage_path);
    if (!it.url) return toast('Séquence indisponible : vidéo introuvable ou accès retiré.', 'error');
    pvWs.i += d;
    await wsMount(it);
  } catch (e) {
    console.error('Séquence suivante illisible', e);
    toast(`Séquence indisponible : ${e.message}`, 'error');
  } finally { pvWs.busy = false; }
}
/* Séquences d'une liste affichée, dans l'ordre, sans doublon (une séquence
   « À traiter » apparaît aussi sous sa vidéo). */
function seqPlaylist(buttons, find) {
  const seen = new Set();
  return buttons.map(find).filter(it => it && !seen.has(it.seqId) && seen.add(it.seqId));
}

/* ---------- Envoi de vidéos ----------
   Plusieurs fichiers d'un coup, chacun à son joueur : reconnu dans le nom
   du fichier (« Eliott-1.mp4 »), sinon choisi sur la ligne ou pour les
   lignes cochées (« Attribuer à… »). Envoyés l'un après l'autre (la connexion
   est le goulot : en parallèle, chacun irait moins vite). Chaque ligne
   montre son pourcentage, la ligne du bas l'avancement global. Un échec
   n'arrête pas les suivants ; « Réessayer » ne renvoie que les échecs.
   Joueurs portant un `group` (nom d'équipe) : listes rangées par équipe ;
   prefer(p) départage deux joueurs du même nom (playerFromFile). */
const upl = { items: [], ctrl: null, stamp: 0, profile: null, onDone: null, players: [], fallback: null, prefer: null };   // item : { file, title, player, on, state, pct, err }
const $up = (id) => document.getElementById(id);
/* « match_vs_laval.mp4 » → « Match vs laval » */
const titleFromFile = (name) => {
  const t = name.replace(/\.[^.]+$/, '').replace(/[_\s]+/g, ' ').trim() || 'Vidéo';
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const fileExt = (name) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] || 'mp4').toLowerCase();
const pctText = (p) => `${Math.floor(p * 100)} %`;
const fmtSize = (b) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} Ko`
  : `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',')} Mo`);
const uploadFingerprint = (file, clubId) => `lmfc-video-upload:${clubId}:${encodeURIComponent(`${file.name}|${file.size}|${file.lastModified}|${file.type}`)}`;
const readUploadState = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const writeUploadState = (key, value) => { try { value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key); } catch (e) { console.warn('Reprise locale indisponible', e); } };

function openVideoUpload({ players, playerId = null, profile, onDone = null, prefer = null }) {
  ensureVideoModals();
  if (upl.ctrl) return openModal('videoModal');   // envoi en cours : on le retrouve tel quel
  // Fichier sans nom de joueur reconnu : le joueur ouvert (page d'un joueur), sinon à choisir.
  Object.assign(upl, { profile, onDone, players, prefer, fallback: players.some(p => p.id === playerId) ? playerId : null });
  $up('v-desc').value = '';
  $up('v-file').value = '';
  upl.items = [];
  renderUploads();
  openModal('videoModal');
}

function renderUploads() {
  const busy = !!upl.ctrl;
  const box = $up('v-files');
  box.innerHTML = upl.items.map((it, i) => {
    const status = {
      big: `<span class="upl-err">Trop volumineuse : ${fmtSize(it.file.size)}, ${VIDEO_MAX_TEXT} au maximum</span>`,
      sending: `<span class="upl-pct" data-pct>${it.pct >= 1 ? 'Finalisation…' : pctText(it.pct)}</span>`,
      done: '<span class="upl-ok">Envoyée ✓</span>',
      error: `<span class="upl-err">${escapeHtml(it.err)}</span>`,
    }[it.state] || `<span class="upl-size">${fmtSize(it.file.size)}</span>`;
    const locked = busy || it.state === 'done', off = locked ? ' disabled' : '';
    return `
      <div class="upl-row is-${it.state}" data-i="${i}">
        <input type="checkbox" class="upl-on" data-upl-on="${i}" aria-label="Cocher « ${escapeHtml(it.title)} »"${it.on ? ' checked' : ''}${off}>
        <input class="upl-title" value="${escapeHtml(it.title)}" maxlength="140" aria-label="Titre de la vidéo ${i + 1}"${off}>
        <select class="upl-player${it.player ? '' : ' is-none'}" data-upl-player="${i}" aria-label="Joueur de la vidéo ${i + 1}"${off || it.resume?.uploadId ? ' disabled' : ''}>
          <option value="">— Joueur —</option>${uplOptions(it.player)}</select>
        ${status}
        <button type="button" class="upl-x" data-upl-remove="${i}" aria-label="Retirer ${escapeHtml(it.title)}" ${locked ? 'disabled' : ''}>×</button>
        <div class="upl-bar"><span style="width:${it.state === 'done' ? 100 : Math.round(it.pct * 100)}%"></span></div>
      </div>`;
  }).join('');
  box.classList.toggle('hidden', !upl.items.length);
  box.classList.toggle('is-multi', upl.items.length > 1);
  $up('v-assign-box').classList.toggle('hidden', upl.items.length < 2);
  uplAssignState();
  const todo = upl.items.filter(it => it.state === 'ready' || it.state === 'error');
  const btn = $up('v-submit');
  if (!busy) {
    btn.disabled = !todo.length;
    btn.textContent = upl.items.some(it => it.state === 'error') ? 'Réessayer'
      : todo.length > 1 ? `Envoyer les ${todo.length} vidéos` : 'Envoyer';
  }
  $up('v-cancel').textContent = busy ? 'Arrêter l’envoi' : upl.items.some(it => it.state === 'done') ? 'Fermer' : 'Annuler';
  $up('v-assign').disabled = busy;
  $up('v-file').disabled = busy;
  $up('v-desc').disabled = busy;
  $up('v-file').nextElementSibling.textContent = upl.items.length ? '+ Ajouter d’autres vidéos' : '+ Choisir des vidéos';
  $up('videoModal').toggleAttribute('data-busy', busy);   // ni Échap ni clic à côté ne ferment
}

/* « Attribuer à… » : les vidéos cochées, sinon toutes ; et le nombre de vidéos sans joueur. */
function uplAssignState() {
  const n = upl.items.filter(it => it.on).length;
  $up('v-assign').innerHTML = `<option value="">${n ? `Attribuer ${n > 1 ? `les ${n} vidéos cochées` : 'la vidéo cochée'} à…` : 'Attribuer toutes les vidéos à…'}</option>`
    + uplOptions(null);
  const none = upl.items.filter(it => !it.player && it.state !== 'done').length;
  $up('v-missing').textContent = none ? `${none} vidéo${none > 1 ? 's' : ''} sans joueur` : '';
}

/* Joueurs d'une liste : par équipe (optgroup) quand ils en portent une, dans l'ordre reçu. */
function uplOptions(selected) {
  const opt = (p) => `<option value="${p.id}"${p.id === selected ? ' selected' : ''}>${escapeHtml(pvName(p))}</option>`;
  if (!upl.players.some(p => p.group)) return upl.players.map(opt).join('');
  const groups = new Map();
  upl.players.forEach(p => { const g = p.group || 'Sans équipe'; groups.set(g, [...(groups.get(g) || []), p]); });
  return [...groups].map(([g, list]) => `<optgroup label="${escapeHtml(g)}">${list.map(opt).join('')}</optgroup>`).join('');
}

/* Avancement : mis à jour sur place, sans redessiner les champs. */
function showUploadProgress(it, done, total) {
  const row = $up('v-files').querySelector(`[data-i="${upl.items.indexOf(it)}"]`);
  if (row) {
    row.querySelector('.upl-bar > span').style.width = `${Math.round(it.pct * 100)}%`;
    const pct = row.querySelector('[data-pct]');
    if (pct) pct.textContent = it.pct >= 1 ? 'Finalisation…' : pctText(it.pct);
  }
  const all = (done + it.pct * it.file.size) / total.bytes;
  const n = total.list.indexOf(it) + 1;
  $up('v-total').textContent = total.list.length > 1
    ? `Vidéo ${n} sur ${total.list.length} — ${pctText(all)} au total` : `Envoi : ${pctText(all)}`;
  $up('v-submit').textContent = `Envoi… ${pctText(all)}`;
}

document.addEventListener('change', (e) => {
  if (e.target.id !== 'v-file') return;
  const known = new Set(upl.items.map(it => `${it.file.name}|${it.file.size}|${it.file.lastModified}`));
  [...e.target.files].forEach(file => {
    if (known.has(`${file.name}|${file.size}|${file.lastModified}`)) return;
    const player = playerFromFile(file.name, upl.players, upl.prefer)?.id ?? upl.fallback;   // video-status.js
    const resumeKey = uploadFingerprint(file, upl.profile.club_id), resume = readUploadState(resumeKey);
    const chosenPlayer = resume?.player && upl.players.some(p => String(p.id) === String(resume.player)) ? resume.player : player;
    upl.items.push({ file, title: resume?.title || titleFromFile(file.name), player: chosenPlayer, on: false,
      state: file.size > VIDEO_MAX_BYTES ? 'big' : 'ready', pct: 0, resumeKey, resume,
      err: resume ? 'Envoi interrompu : « Réessayer » reprend les morceaux reçus.' : '' });
  });
  e.target.value = '';   // un second choix s'ajoute au premier
  renderUploads();
});
document.addEventListener('change', (e) => {
  const t = e.target, row = t.closest('#v-files .upl-row');
  if (t.id === 'v-assign' && t.value) {
    const all = !upl.items.some(it => it.on);
    upl.items.forEach(it => { if ((all || it.on) && it.state !== 'done') it.player = Number(t.value); it.on = false; });
    renderUploads();
  } else if (row && t.dataset.uplOn) {
    upl.items[Number(row.dataset.i)].on = t.checked;
    uplAssignState();
  } else if (row && t.dataset.uplPlayer) {
    upl.items[Number(row.dataset.i)].player = Number(t.value) || null;
    t.classList.toggle('is-none', !t.value);
    uplAssignState();
  }
});
document.addEventListener('input', (e) => {
  const row = e.target.classList.contains('upl-title') && e.target.closest('.upl-row');
  if (row) upl.items[Number(row.dataset.i)].title = e.target.value;
});
document.addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-upl-remove]');
  if (rm && !upl.ctrl) {
    const [it] = upl.items.splice(Number(rm.dataset.uplRemove), 1);
    writeUploadState(it?.resumeKey, null);
    if (it?.resume?.uploadId) discardVideoUpload(it.resume.path, it.resume).catch(err => console.warn('MPU non abandonné', err));
    renderUploads(); return;
  }
  if (e.target.id !== 'v-cancel') return;
  if (!upl.ctrl) return closeModal('videoModal');
  if (await confirmDialog('Arrêter l’envoi ?\n\nLes vidéos déjà envoyées sont gardées.')) upl.ctrl.abort();
});
window.addEventListener('beforeunload', (e) => { if (upl.ctrl) e.preventDefault(); });

async function uploadVideos() {
  const list = upl.items.filter(it => it.state === 'ready' || it.state === 'error');
  if (!list.length) { toast('Ajoutez au moins une vidéo.', 'error'); return; }
  const allowed = new Set(upl.players.map(p => p.id)), none = list.filter(it => !allowed.has(it.player));
  if (none.length) {
    toast(`${none.length > 1 ? `${none.length} vidéos sans joueur` : 'Une vidéo sans joueur'} : choisissez-le sur la ligne.`, 'error');
    $up('v-files').querySelector(`[data-i="${upl.items.indexOf(none[0])}"] .upl-player`)?.focus();
    return;
  }
  const clubId = upl.profile.club_id;
  const description = $up('v-desc').value.trim() || null;
  const total = { list, bytes: list.reduce((s, it) => s + it.file.size, 0) || 1 };
  let done = 0, sent = 0, failed = 0;
  upl.ctrl = new AbortController();
  list.forEach(it => { it.state = 'ready'; it.pct = 0; it.err = ''; });
  $up('v-submit').disabled = true;
  $up('v-total').classList.remove('hidden');
  renderUploads();
  for (const it of list) {
    if (upl.ctrl.signal.aborted) break;
    it.state = 'sending'; renderUploads(); showUploadProgress(it, done, total);
    upl.stamp = Math.max(Date.now(), upl.stamp + 1);   // chemins distincts, même envoyés dans la même milliseconde
    const playerId = it.player, path = it.resume?.path || `r2/${clubId}/${playerId}/${upl.stamp}.${fileExt(it.file.name)}`;
    if (it.resume && String(it.resume.player) !== String(playerId)) {
      it.state = 'error'; it.err = 'Le joueur est fixé pour reprendre cet envoi. Retirez la ligne et ajoutez de nouveau le fichier.'; failed++; continue;
    }
    if (!it.resume) { it.resume = { path, player: playerId, title: it.title }; writeUploadState(it.resumeKey, it.resume); }
    // Miniature prise sur le fichier pendant l'envoi : les listes l'affichent sans lire la vidéo.
    const thumbP = fileThumb(it.file);
    try {
      await uploadVideoFile(path, it.file, {
        signal: upl.ctrl.signal,
        onProgress: (p) => { it.pct = p; showUploadProgress(it, done, total); },
        resume: it.resume,
        onState: (state) => { it.resume = state ? { ...state, player: playerId, title: it.title } : null; writeUploadState(it.resumeKey, it.resume); },
      });
      const thumb = await thumbP;
      // Si l'INSERT a réussi mais que sa réponse s'est perdue, reconnaître sa
      // ligne avant d'insérer à nouveau ou de supprimer l'objet R2.
      const existing = await sb.from('player_videos').select('id').eq('storage_path', path).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        writeUploadState(it.resumeKey, null); it.resume = null; it.state = 'done'; sent++; done += it.file.size; continue;
      }
      const { error } = await sb.from('player_videos').insert({
        club_id: clubId, player_id: playerId, storage_path: path,
        titre: it.title.trim() || titleFromFile(it.file.name), description, ...(thumb && { thumb }),
      });
      if (error) throw error; // conserver R2 et le checkpoint : l'INSERT peut avoir été validé malgré l'erreur réseau
      writeUploadState(it.resumeKey, null); it.resume = null;
      it.state = 'done'; sent++;
    } catch (err) {
      if (err.name === 'AbortError') { it.state = 'ready'; it.pct = 0; break; }
      console.error('Envoi vidéo', it.file.name, err);
      it.state = 'error'; it.err = err.message || 'Échec de l’envoi.'; failed++;
    }
    done += it.file.size;
  }
  const stopped = upl.ctrl.signal.aborted;
  upl.ctrl = null;
  $up('v-total').classList.add('hidden');
  renderUploads();
  if (sent) await upl.onDone?.();
  const who = new Set(list.filter(it => it.state === 'done').map(it => it.player)).size;
  const sentTxt = `${sent} vidéo${sent > 1 ? 's envoyées' : ' envoyée'}${who > 1 ? ` à ${who} joueurs` : ''}`;
  if (!failed && !stopped) {
    closeModal('videoModal');
    toast(`${sentTxt}. ${sent > 1 ? 'Elles apparaissent' : 'Elle apparaît'} dans l’espace ${who > 1 ? 'de chaque joueur' : 'du joueur'}.`, 'success');
  } else if (stopped) {
    toast(sent ? `Envoi arrêté : ${sentTxt}.` : 'Envoi arrêté.', 'info');
  } else {
    toast(`${sent ? `${sentTxt}, ` : ''}${failed} en échec : corrigez ou réessayez.`, 'error');
  }
}
