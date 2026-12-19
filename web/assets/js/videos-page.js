/* ============================================================
   LMFC Performance — videos-page.js (staff)
   Organisation progressive, pensée pour le téléphone :
     1. Vue d'ensemble : la liste des joueurs seule, chacun résumé en
        une ligne (« 2 vidéos | 3 séquences », « Nouveau » s'il a envoyé
        des séquences que le staff n'a pas encore ouvertes, barre des
        vidéos regardées en %). Aucune séquence n'est affichée ici.
     2. Un joueur : ses vidéos rangées par vidéo, avec leurs séquences
        (player-videos.js, le même affichage que l'onglet Vidéos de la
        fiche joueur).
     3. Un contenu s'ouvre dans le poste de travail (video-workspace.js).
   Le retour du téléphone remonte d'un niveau (?player=…).
   Lecteur : consultation seule (ni envoi, ni retour, ni statut « Vu »).
   Sécurité : RLS (player_videos, video_sequences, video_views).
   ============================================================ */

let myProfile = null;
let playersCache = [];
let videosCache = [];
let watchCache = new Map();   // vidéos regardées par joueur (video_watch_summary, lmfc_v58.sql)
let seqsCache = [];
let urlCache = new Map();   // id vidéo → URL signée (miniatures, lecture)
let vpQuery = pageState().vpQuery || '';
const view = { player: null };
/* Sélection de vidéos de plusieurs joueurs (admin, coachs) : liste par joueur, filtrée
   par la recherche ; Maj + clic prend une plage, « Tout » les vidéos d'un joueur. */
const vsel = { on: false, ids: new Set(), anchor: null };
const VIDEO_NOUN = ['vidéo', 'vidéos', true];
let navDepth = 0;           // niveaux ouverts dans cette page (pour le bouton retour)

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  myProfile = ctx.profile;
  view.player = Number(new URLSearchParams(location.search).get('player') || 0) || null;

  document.getElementById('uName').textContent = myProfile.nom || 'Utilisateur';
  document.getElementById('uRole').textContent = (ROLE_LABELS[myProfile.role] || myProfile.role).toUpperCase();
  document.getElementById('uAvatar').textContent = (myProfile.nom || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });

  if (canManagePlayerVideos(myProfile.role)) {
    const btn = document.getElementById('btnNewVideo');
    btn.classList.remove('hidden');
    btn.addEventListener('click', async () => {
      if (upl.ctrl) return openVideoUpload({ players: playersCache, profile: myProfile });   // envoi en cours : rouvert tel quel
      btn.disabled = true;
      try {
        const { players, prefer } = await uploadPlayers();
        openVideoUpload({ players, prefer, playerId: view.player, profile: myProfile, onDone: loadVideos });
      } finally { btn.disabled = false; }
    });
  }

  history.replaceState({ vp: 1, ...view }, '', location.href);
  // Joueurs, vidéos et séquences partent ensemble (avant : les joueurs d'abord).
  await loadVideos(byPlayerTeam(sb.from('players').select(VP_PLAYER_COLS).order('nom')));
  // Retour arrière : la vue affichée est relue (app.js).
  onRestore(() => (view.player ? pvLoad() : loadVideos(byPlayerTeam(sb.from('players').select(VP_PLAYER_COLS).order('nom')))));
})();

const fullName = playerFullName;   // app.js
const VP_PLAYER_COLS = 'id, nom, prenom, club_id, auth_user_id, photo_path';
const initials = (p) => `${(p?.prenom || '')[0] || ''}${(p?.nom || '')[0] || ''}`.toUpperCase() || '?';
/* Photo du joueur (player-photos, lien signé gardé 23 h : app.js), sinon ses initiales.
   Les liens arrivent après la liste : la case garde sa taille, rien ne bouge. */
const vpPhotos = new Map();
const vpAvatarInner = (p) => (vpPhotos.get(p?.photo_path)
  ? `<img src="${escapeHtml(vpPhotos.get(p.photo_path))}" alt="" loading="lazy" draggable="false">` : escapeHtml(initials(p)));
async function vpLoadPhotos() {
  const want = playersCache.map(p => p.photo_path).filter(x => x && !vpPhotos.has(x));
  if (!want.length) return;
  (await signedUrls('player-photos', want)).forEach((url, path) => vpPhotos.set(path, url));
  document.querySelectorAll('.vp-player[data-player] .vp-avatar').forEach(a => {
    const p = playersCache.find(x => x.id === Number(a.closest('[data-player]').dataset.player));
    if (p && vpPhotos.has(p.photo_path) && !a.querySelector('img')) a.innerHTML = vpAvatarInner(p);
  });
}
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const shortDate = (d) => new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });

/* ---------- Chargement (vue d'ensemble) ----------
   Les séquences arrivent sans miniature ni lien : la vue d'ensemble n'en
   montre aucune, elle ne s'en sert que pour compter (vidéos, séquences, nouvelles). */
async function loadVideos(playersQuery = null) {
  const box = document.getElementById('vpView');
  try {
    const [pRes, vRes, sRes, wRes] = await Promise.all([
      playersQuery || { data: playersCache },
      sb.from('player_videos').select('id, player_id, titre, storage_path, created_at, thumb').order('created_at', { ascending: false }),
      sb.from('video_sequences').select(SEQ_LIST_COLS).eq('clip_analyse', false).order('start_sec'),   // capsules (lmfc_v96.sql)
      sb.rpc('video_watch_summary'),
    ]);
    if (wRes.error && wRes.error.code !== 'PGRST202') console.warn('Vidéos regardées indisponibles', wRes.error.message);
    watchCache = new Map((wRes.data || []).map(w => [Number(w.player_id), w]));
    if (pRes.error) console.error('Joueurs illisibles', pRes.error);
    if (vRes.error) throw vRes.error;
    if (sRes.error) console.warn('Séquences indisponibles (platform_v2.sql non passée ?) :', sRes.error.message);
    playersCache = pRes.data || [];
    const ids = new Set(playersCache.map(p => p.id));   // joueurs de l'équipe choisie
    videosCache = (vRes.data || []).filter(v => ids.has(v.player_id));
    seqsCache = (sRes.data || []).filter(s => ids.has(s.player_id));
    render();
    vpLoadPhotos().catch(e => console.warn('Photos des joueurs indisponibles', e));
  } catch (e) {
    console.error('Vidéos illisibles', e);
    box.innerHTML = `<p class="text-danger">${escapeHtml(e.message)} <button class="btn btn-sm" type="button" data-retry>Réessayer</button></p>`;
    box.querySelector('[data-retry]').addEventListener('click', () => {
      box.innerHTML = '<div class="empty">Chargement…</div>';
      loadVideos(byPlayerTeam(sb.from('players').select(VP_PLAYER_COLS).order('nom')));
    });
  }
}
/* Envoi : tous les joueurs que le compte peut modifier, toutes équipes (la page,
   elle, ne montre que l'équipe choisie). La base dit lesquels (my_player_levels,
   lmfc_v19.sql) et le Worker revérifie chaque envoi. Rangés par équipe, la choisie
   d'abord ; un nom de fichier commun à deux équipes va au joueur de la choisie. */
async function uploadPlayers() {
  const [pRes, lRes] = await Promise.all([
    sb.from('players').select('id, nom, prenom, club_id, auth_user_id, team_id, other_team_ids').order('nom'),
    sb.rpc('my_player_levels'),
  ]);
  if (pRes.error || lRes.error) {
    console.error('Joueurs de l’envoi illisibles', pRes.error || lRes.error);
    toast('Liste complète des joueurs indisponible : seuls ceux de l’équipe choisie sont proposés.', 'info');
    return { players: playersCache, prefer: null };
  }
  const can = new Set((lRes.data || []).filter(r => r.niveau === 'modification').map(r => Number(r.player_id)));
  const cur = currentTeamId(), teams = window.CLUB_TEAMS || [];
  const teamOf = (p) => (cur && (p.team_id === cur || (p.other_team_ids || []).includes(cur)) ? cur : p.team_id);
  const rank = (id) => { const i = teams.findIndex(t => t.id === id); return cur && id === cur ? -1 : i < 0 ? teams.length : i; };
  const players = (pRes.data || []).filter(p => can.has(p.id))
    .map(p => ({ ...p, group: teamName(teamOf(p)) || 'Sans équipe', rank: rank(teamOf(p)) }))
    .sort((a, b) => a.rank - b.rank);   // stable : l'ordre alphabétique reste dans chaque équipe
  if (new Set(players.map(p => p.group)).size < 2) players.forEach(p => { delete p.group; });
  return { players, prefer: cur ? (p) => playerInTeam(p, cur) : null };
}

/* URL signées en une seule requête (miniatures sans image fixe ; la lecture signe à l'ouverture). */
async function signUrls(videos) {
  const missing = videos.filter(v => !urlCache.has(v.id));
  if (!missing.length) return;
  try {
    const urls = await videoUrls(missing.map(v => v.storage_path));
    missing.forEach(v => urls.has(v.storage_path) && urlCache.set(v.id, urls.get(v.storage_path)));
  } catch (e) { console.warn('Liens de lecture indisponibles', e); }
}

/* ---------- Navigation : ensemble → joueur ---------- */
function goTo(player, push = true) {
  view.player = player;
  const u = new URL(location.href);
  if (player) u.searchParams.set('player', player); else u.searchParams.delete('player');
  u.searchParams.delete('tab');
  if (push) { navDepth++; history.pushState({ vp: 1, ...view }, '', u); } else history.replaceState({ vp: 1, ...view }, '', u);
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
window.addEventListener('popstate', (e) => {
  if (!e.state?.vp) return;
  navDepth = Math.max(0, navDepth - 1);
  if (document.getElementById('wsModal')?.classList.contains('open')) closeModal('wsModal');
  view.player = e.state.player || null;
  render();
});

/* ---------- Rendu ---------- */
const toSeeOf = (list) => list.filter(seqToSee).sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at));
/* Nouvelle séquence : envoyée par le joueur, pas encore ouverte ni commentée par le staff
   (statut « Envoyé », video-status.js). Ouverte (seen_at) ou répondue, elle n'est plus nouvelle. */
const seqIsNew = (s) => seqStatus(s) === 'sent';

function render() {
  const p = view.player && playersCache.find(x => x.id === view.player);
  document.getElementById('vpBack').classList.toggle('hidden', !p);
  const back = document.getElementById('videoBackLink');
  back.classList.toggle('hidden', !p);
  if (p) {
    back.href = `player-performance?id=${p.id}`;
    document.getElementById('videosTitle').textContent = fullName(p);
    document.getElementById('videosSub').textContent = 'Chargement…';
    return mountPlayerVideos(document.getElementById('vpView'), {
      player: p, profile: myProfile, upload: false,   // l'envoi est dans l'en-tête de la page
      onChange: ({ videos, seqs }) => {
        const todo = toSeeOf(seqs).length;
        document.getElementById('videosSub').textContent =
          `${plural(videos.length, 'vidéo', 'vidéos')} – ${plural(seqs.length, 'séquence', 'séquences')}${todo ? ` – ${todo} à traiter` : ''}`;
      },
    });
  }
  view.player = null;
  unmountPlayerVideos();
  document.getElementById('videosTitle').textContent = 'Vidéos joueurs';
  const stats = playersCache.map(pl => {
    const vids = videosCache.filter(v => v.player_id === pl.id), seqs = seqsCache.filter(s => s.player_id === pl.id);
    const last = [...vids.map(v => v.created_at), ...seqs.map(s => s.submitted_at || s.created_at)].filter(Boolean).sort().pop();
    return { pl, vids: vids.length, seqs: seqs.length, fresh: seqs.filter(seqIsNew).length, last };
  });
  const freshPlayers = stats.filter(x => x.fresh).length, reader = isReader(myProfile.role);
  document.getElementById('videosSub').textContent = freshPlayers
    ? `${plural(freshPlayers, 'joueur a', 'joueurs ont')} de nouvelles séquences à consulter.`
    : reader ? 'Consultation : vidéos et séquences des joueurs du club.' : 'Aucune nouvelle séquence : choisissez un joueur pour voir ses vidéos.';

  const shown = stats
    .filter(x => !vpQuery || searchKey(fullName(x.pl)).includes(searchKey(vpQuery)))
    .sort((a, b) => (Math.sign(b.fresh) - Math.sign(a.fresh)) || String(b.last || '').localeCompare(String(a.last || '')) || fullName(a.pl).localeCompare(fullName(b.pl), 'fr'));
  const box = document.getElementById('vpView');
  const canPick = canManagePlayerVideos(myProfile.role) && videosCache.length > 0;
  if (!canPick) vsel.on = false;
  if (vsel.on) return renderVideoPick(box, shown);
  box.innerHTML = `
    <section class="vp-section" aria-labelledby="vpPlayersTitle">
      <div class="vp-section-head">
        <h2 id="vpPlayersTitle">Joueurs</h2>
        <input type="search" id="vpSearch" value="${escapeHtml(vpQuery)}" placeholder="Rechercher un joueur" aria-label="Rechercher un joueur">
        ${canPick ? '<button class="btn btn-sm" type="button" data-vsel-start title="Supprimer ou télécharger les vidéos de plusieurs joueurs">Sélectionner des vidéos</button>' : ''}
      </div>
      <div class="vp-players">${shown.length ? shown.map(x => `
        <button type="button" class="vp-player" data-player="${x.pl.id}">
          <span class="vp-avatar" aria-hidden="true">${vpAvatarInner(x.pl)}</span>
          <span class="vp-player-main">
            <span class="vp-player-name"><strong>${escapeHtml(fullName(x.pl))}</strong>${x.fresh ? `<span class="vp-new" title="${escapeHtml(plural(x.fresh, 'nouvelle séquence', 'nouvelles séquences'))} pas encore consultée${x.fresh > 1 ? 's' : ''}">Nouveau<span class="sr-only"> : ${escapeHtml(plural(x.fresh, 'séquence', 'séquences'))}</span></span>` : ''}</span>
            <span>${x.vids || x.seqs ? `${plural(x.vids, 'vidéo', 'vidéos')} | ${plural(x.seqs, 'séquence', 'séquences')}` : 'Aucune vidéo'}</span>
            ${vpWatch(watchCache.get(x.pl.id))}
          </span>
          ${x.last ? `<span class="vp-last">${escapeHtml(shortDate(x.last))}</span>` : ''}
          <span class="vp-chevron" aria-hidden="true">›</span>
        </button>`).join('') : '<p class="vp-empty">Aucun joueur ne correspond.</p>'}</div>
    </section>`;
}

/* Vidéos des joueurs affichés (recherche), groupées par joueur, dans l'ordre de la liste. */
const vselGroups = (shown) => shown.map(x => ({ pl: x.pl, vids: videosCache.filter(v => v.player_id === x.pl.id) })).filter(g => g.vids.length);
let vselShown = [];   // joueurs affichés au dernier rendu (ordre de Maj + clic)
function renderVideoPick(box, shown) {
  vselShown = shown;
  const groups = vselGroups(shown), order = groups.flatMap(g => g.vids.map(v => v.id));
  const n = order.filter(id => vsel.ids.has(id)).length;
  box.innerHTML = `<section class="vp-section" aria-labelledby="vpPickTitle">
    <div class="vp-section-head">
      <h2 id="vpPickTitle">Vidéos des joueurs</h2>
      <input type="search" id="vpSearch" value="${escapeHtml(vpQuery)}" placeholder="Rechercher un joueur" aria-label="Rechercher un joueur">
    </div>
    ${bulkBarHtml({ n, total: order.length, noun: VIDEO_NOUN, actions: [{ key: 'dl', label: 'Télécharger les originaux' }, { key: 'delete', label: 'Supprimer', danger: true }] })}
    ${groups.length ? groups.map(g => {
      const all = g.vids.every(v => vsel.ids.has(v.id));
      return `<div class="vp-section-head vp-vgroup"><h3 class="as-h4">${escapeHtml(fullName(g.pl))} <span class="pvx-count">${g.vids.length}</span></h3>
        <button class="btn btn-sm" type="button" data-vsel-player="${g.pl.id}">${all ? 'Tout retirer' : 'Toutes ses vidéos'}</button></div>
        <div class="vp-players">${g.vids.map(v => {
          const on = vsel.ids.has(v.id);
          return `<button type="button" class="vp-player is-selectable${on ? ' is-picked' : ''}" data-vsel="${v.id}" role="checkbox" aria-checked="${on}">
            ${selCheckHtml(on)}${thumbHtml(urlCache.get(v.id), 1, 'Vidéo', v.thumb)}
            <span class="vp-player-main"><strong>${escapeHtml(v.titre || 'Vidéo')}</strong><span>Envoyée le ${escapeHtml(shortDate(v.created_at))}</span></span>
          </button>`;
        }).join('')}</div>`;
    }).join('') : '<p class="vp-empty">Aucune vidéo pour ces joueurs.</p>'}
  </section>`;
  loadThumbs(box);
}
async function videoPickClick(e) {
  const order = vselGroups(vselShown).flatMap(g => g.vids.map(v => v.id));
  const one = e.target.closest('[data-vsel]'), pl = e.target.closest('[data-vsel-player]');
  const act = e.target.closest('[data-bulk]')?.dataset.bulk;
  const picked = () => videosCache.filter(v => vsel.ids.has(v.id) && order.includes(v.id));
  if (one) {
    const id = Number(one.dataset.vsel);
    if (e.shiftKey && vsel.anchor !== null) pickRange(order, vsel.anchor, id).forEach(x => vsel.ids.add(x));
    else if (vsel.ids.has(id)) vsel.ids.delete(id); else vsel.ids.add(id);
    vsel.anchor = id;
  } else if (pl) {
    const vids = videosCache.filter(v => v.player_id === Number(pl.dataset.vselPlayer)).map(v => v.id);
    const all = vids.every(id => vsel.ids.has(id));
    vids.forEach(id => (all ? vsel.ids.delete(id) : vsel.ids.add(id)));
  } else if (act === 'all') order.forEach(id => vsel.ids.add(id));
  else if (act === 'none') vsel.ids.clear();
  else if (act === 'done') Object.assign(vsel, { on: false, ids: new Set(), anchor: null });
  else if (act === 'dl') { const list = picked(); await signUrls(list); return downloadVideos(list, (v) => urlCache.get(v.id)); }
  else if (act === 'delete') { if (await deleteVideos(picked())) { vsel.ids.clear(); await loadVideos(); } return; }
  else return;
  render();
  if (one) document.querySelector(`[data-vsel="${one.dataset.vsel}"]`)?.focus();
}

document.getElementById('vpView').addEventListener('click', (e) => {
  if (view.player) return;   // vue d'un joueur : player-videos.js gère ses clics
  if (vsel.on) return videoPickClick(e);
  if (e.target.closest('[data-vsel-start]')) { vsel.on = true; return render(); }
  const pl = e.target.closest('[data-player]');
  if (pl) return goTo(Number(pl.dataset.player));
});
document.getElementById('vpView').addEventListener('input', (e) => {
  if (!e.target.matches('#vpSearch')) return;
  vpQuery = e.target.value.trim().toLowerCase();
  savePageState({ vpQuery });
  const pos = e.target.selectionStart;
  render();
  const input = document.getElementById('vpSearch');
  input.focus(); input.setSelectionRange(pos, pos);
});
document.getElementById('vpBack').addEventListener('click', () => {
  if (navDepth > 0) history.back();
  else goTo(null, false);
});

/* Part des vidéos mises à disposition du joueur qu'il a regardées (video_watch_summary,
   lmfc_v58.sql : regardée = 80 % de sa durée lue), en barre de 0 à 100 %. Sans vidéo : rien. */
function vpWatch(w) {
  if (!w?.videos) return '';
  const pct = Math.round(100 * w.vues / w.videos);
  const title = `${pct} % des vidéos regardées (${w.vues} sur ${w.videos})`;
  return `<span class="vp-progress${pct >= 100 ? ' is-done' : ''}" title="${escapeHtml(title)}">
    <span class="vp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${escapeHtml(title)}"><span style="width:${pct}%"></span></span>
    <b aria-hidden="true">${pct} %</b></span>`;
}
