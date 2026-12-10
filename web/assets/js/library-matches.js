/* ============================================================
   LMFC Performance — library-matches.js (bibliotheque)
   Bibliothèque vidéo, rubrique « Matchs » : les vidéos de match envoyées
   depuis Retours de match (player_videos.match_id, lmfc_v75.sql), une carte
   par fichier (le même fichier est donné à chaque joueur de la feuille).
     - recherche (adversaire, compétition, titre) ; filtres équipe
       (catégorie), lieu (domicile, extérieur, neutre), compétition ;
       tri par date ou par adversaire ;
     - « Lire » : lien signé par le Worker (la RLS décide) ; « Ouvrir le
       match » : sa fiche dans Retours de match.
   Lecture seule. Le staff vidéo (admin, coach, analyste, lecteur) la voit ;
   la RLS ne rend que les vidéos des joueurs que le compte voit.
   mountLibMatches(root)
   ============================================================ */

const LM = { root: null, rows: [], loaded: false, q: '', team: '', lieu: '', comp: '', sort: 'recent' };
const LM_LIEUX = { domicile: 'Domicile', exterieur: 'Extérieur', neutre: 'Terrain neutre' };
const lmDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const lmNorm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function mountLibMatches(root) {
  LM.root = root;
  if (!root.dataset.bound) {
    root.dataset.bound = '1';
    root.innerHTML = `
      <div class="lib-toolbar">
        <input type="search" class="lib-search" data-lm="q" placeholder="Rechercher : adversaire, compétition…" aria-label="Rechercher un match" autocomplete="off">
        <select data-lm="team" aria-label="Équipe"><option value="">Toutes les équipes</option></select>
        <select data-lm="lieu" aria-label="Lieu"><option value="">Domicile et extérieur</option>
          ${Object.entries(LM_LIEUX).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <select data-lm="comp" aria-label="Compétition"><option value="">Toutes les compétitions</option></select>
        <select data-lm="sort" aria-label="Trier"><option value="recent">Plus récent d’abord</option>
          <option value="ancien">Plus ancien d’abord</option><option value="adv">Adversaire (A → Z)</option></select>
      </div>
      <p class="lib-status" data-lm="status" role="status" aria-live="polite">Chargement…</p>
      <div class="lib-results is-grid" data-lm="list" role="list"></div>`;
    root.addEventListener('input', (e) => { const k = e.target.dataset.lm; if (k && k in LM) { LM[k] = e.target.value; lmRender(); } });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-lm-play]');
      const r = b && LM.rows.find(x => x.storage_path === b.dataset.lmPlay);
      if (r) libPlay(r.storage_path, lmTitle(r));   // library.js : lien signé, visionneuse
    });
  }
  if (!LM.loaded) await lmLoad();
}

async function lmLoad() {
  const status = LM.root.querySelector('[data-lm="status"]');
  try {
    const { data: vids, error } = await sb.from('player_videos')
      .select('storage_path, titre, thumb, duree_sec, match_id, created_at').not('match_id', 'is', null)
      .order('created_at', { ascending: false }).limit(5000);
    if (error) throw error;
    const byPath = new Map();
    (vids || []).forEach(v => { if (!byPath.has(v.storage_path)) byPath.set(v.storage_path, v); });   // un fichier, une carte
    const ids = [...new Set([...byPath.values()].map(v => v.match_id))];
    const [mRes, tRes] = ids.length ? await Promise.all([
      sb.from('matches').select('id, date_match, heure, adversaire, competition, lieu, score_pour, score_contre, team_id').in('id', ids),
      sb.from('teams').select('id, nom'),
    ]) : [{ data: [] }, { data: [] }];
    if (mRes.error) throw mRes.error;
    if (tRes.error) console.warn('Équipes illisibles', tRes.error.message);
    const matches = new Map((mRes.data || []).map(m => [m.id, m]));
    const teams = new Map((tRes.data || []).map(t => [t.id, t.nom]));
    LM.rows = [...byPath.values()].filter(v => matches.has(v.match_id))
      .map(v => { const m = matches.get(v.match_id); return { ...v, m, equipe: teams.get(m.team_id) || '' }; });
    LM.loaded = true;
    lmOptions('team', [...new Set(LM.rows.map(r => r.equipe).filter(Boolean))]);
    lmOptions('comp', [...new Set(LM.rows.map(r => r.m.competition).filter(Boolean))]);
    lmRender();
  } catch (e) {
    console.error('Vidéos de match illisibles', e);
    status.textContent = `Vidéos de match indisponibles : ${e.message}`;
  }
}

function lmOptions(key, values) {
  const sel = LM.root.querySelector(`[data-lm="${key}"]`);
  sel.append(...values.sort((a, b) => a.localeCompare(b, 'fr')).map(v => el('option', { value: v }, v)));
  sel.classList.toggle('hidden', values.length < 2);
}

const lmTitle = (r) => `${r.equipe ? `${r.equipe} – ` : ''}${r.m.adversaire || 'Adversaire'}`;
function lmRender() {
  const q = lmNorm(LM.q).trim();
  const list = LM.rows.filter(r => (!LM.team || r.equipe === LM.team) && (!LM.lieu || r.m.lieu === LM.lieu)
      && (!LM.comp || r.m.competition === LM.comp)
      && (!q || lmNorm(`${r.m.adversaire} ${r.m.competition} ${r.titre} ${r.equipe}`).includes(q)))
    .sort(LM.sort === 'adv' ? (a, b) => String(a.m.adversaire).localeCompare(String(b.m.adversaire), 'fr')
      : (a, b) => (LM.sort === 'ancien' ? 1 : -1) * String(a.m.date_match).localeCompare(String(b.m.date_match)));
  LM.root.querySelector('[data-lm="status"]').textContent = !LM.rows.length
    ? 'Aucune vidéo de match. Envoyez-la depuis Retours de match › Vidéo et analyse.'
    : `${list.length} vidéo${list.length > 1 ? 's' : ''} de match${list.length < LM.rows.length ? ` sur ${LM.rows.length}` : ''}`;
  LM.root.querySelector('[data-lm="list"]').innerHTML = list.map(r => {
    const score = r.m.score_pour != null && r.m.score_contre != null ? `${r.m.score_pour} – ${r.m.score_contre}` : '';
    const meta = [lmDate(r.m.date_match), r.m.competition, LM_LIEUX[r.m.lieu]].filter(Boolean).join(' – ');
    const img = /^data:image\//.test(r.thumb || '') ? `<img src="${escapeHtml(r.thumb)}" alt="" loading="lazy" decoding="async">` : '';
    return `<article class="lib-card" role="listitem">
      <button class="lib-card-thumb" type="button" data-lm-play="${escapeHtml(r.storage_path)}" aria-label="${escapeHtml(`Lire « ${lmTitle(r)} »`)}">
        <span class="lib-thumb">${img}${r.duree_sec ? `<span class="lib-thumb-badge">${libDuration(r.duree_sec)}</span>` : ''}</span></button>
      <div class="lib-card-body">
        <h2 class="lib-card-title as-h4"><button type="button" data-lm-play="${escapeHtml(r.storage_path)}">${escapeHtml(lmTitle(r))}</button>${score ? ` <span class="lm-score">${escapeHtml(score)}</span>` : ''}</h2>
        <p class="lib-card-meta">${escapeHtml(meta)}</p>
        ${r.titre && r.titre !== r.m.adversaire ? `<p class="lib-card-meta">${escapeHtml(r.titre)}</p>` : ''}
        <div class="lib-card-actions">
          <button class="btn btn-sm" type="button" data-lm-play="${escapeHtml(r.storage_path)}"><span class="arr arr-play" aria-hidden="true"></span>Lire</button>
          <a class="btn btn-sm" href="matchs?id=${Number(r.m.id)}">Ouvrir le match</a>
        </div>
      </div>
    </article>`;
  }).join('');
}
