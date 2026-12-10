/* ============================================================
   LMFC Performance — sessions-list-page.js (Chemin B / Supabase)
   Liste des séances : recherche, tri, et regroupement en dossiers
   hebdomadaires numérotés depuis le début de saison du club.
   ============================================================ */

let myProfile = null;
let sessionsCache = [];
let saisonStart = null;          // date de reprise du club (peut être nulle)
let sortBy = 'date';
let sortAsc = false;
let grouped = true;              // dossiers par semaine actifs par défaut
const openWeeks = new Set();     // semaines dépliées (clé = lundi ISO)
let plannedLater = 0;            // séances vides à plus de 14 jours : au calendrier, pas ici

/* Réglages d'affichage mémorisés localement : ils n'ont pas à voyager
   en base, ils ne concernent que le confort de lecture sur ce poste. */
const VIEW_KEY = 'footsession-sessions-view';

/* Sens de lecture par défaut de chaque critère. */
const SORT_DEFAULT_ASC = { date: false, titre: true, equipe: true, travail: false };

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  myProfile = ctx.profile;

  document.getElementById('uName').textContent = myProfile.nom || 'Utilisateur';
  document.getElementById('uRole').textContent = (ROLE_LABELS[myProfile.role] || myProfile.role).toUpperCase();
  document.getElementById('uAvatar').textContent = (myProfile.nom || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });

  if (canEditTeamContent(myProfile.role)) document.getElementById('btnNew').classList.remove('hidden');

  restoreView();
  document.getElementById('searchSession').addEventListener('input', render);
  document.getElementById('sortBy').addEventListener('change', (e) => {
    sortBy = e.target.value;
    // Chaque critère a un sens de lecture naturel : les séances récentes et
    // les plus chargées d'abord, mais les noms et les équipes de A à Z.
    sortAsc = SORT_DEFAULT_ASC[sortBy];
    persistView(); syncControls(); render();
  });
  document.getElementById('sortDir').addEventListener('click', () => { sortAsc = !sortAsc; persistView(); syncControls(); render(); });
  document.getElementById('groupToggle').addEventListener('click', () => { grouped = !grouped; persistView(); syncControls(); render(); });

  await loadList();
  onRestore(loadList);   // retour arrière : liste relue (app.js)
})();

function restoreView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}');
    if (['date', 'titre', 'equipe', 'travail'].includes(v.sortBy)) sortBy = v.sortBy;
    if (typeof v.sortAsc === 'boolean') sortAsc = v.sortAsc;
    if (typeof v.grouped === 'boolean') grouped = v.grouped;
  } catch (e) { /* réglages illisibles : on garde les valeurs par défaut */ }
  syncControls();
}
function persistView() {
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ sortBy, sortAsc, grouped })); } catch (e) {}
}
function syncControls() {
  document.getElementById('sortBy').value = sortBy;
  const dir = document.getElementById('sortDir');
  dir.textContent = sortAsc ? '↑' : '↓';
  dir.title = sortAsc ? 'Ordre croissant — cliquer pour inverser' : 'Ordre décroissant — cliquer pour inverser';
  document.getElementById('groupToggle').classList.toggle('active', grouped);
}

async function loadList() {
  const wrap = document.getElementById('listWrap');
  try {
    // team_id n'existe qu'après la migration des équipes : on ne le
    // demande que si le club a des équipes (donc la migration est passée).
    const withTeams = (window.CLUB_TEAMS || []).length > 0;
    let query = sb.from('sessions')
      .select(`id, titre, date_seance, equipe, duree_min, principes_jeu, fusionnee_dans,${withTeams ? ' team_id, other_team_ids,' : ''} procedures(id, duree_min, nb_sequences, duree_sequence_min, temps_recup_min, principes_jeu)`)
      .order('date_seance', { ascending: false }).order('id', { ascending: false });
    query = bySessionTeam(query);   // séances communes : lmfc_v51.sql
    const [{ data: sessions, error }, { data: club }] = await Promise.all([
      query,
      sb.from('clubs').select('saison_start').eq('id', myProfile.club_id).maybeSingle(),
    ]);
    if (error) throw error;

    // Une saison se pose d'un coup au calendrier : vides et lointaines, ces séances y restent,
    // elles n'encombrent pas le haut de cette liste.
    const far = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
    const near = (sessions || []).filter(s => s.procedures?.length || s.date_seance <= far);
    plannedLater = (sessions || []).length - near.length;
    sessionsCache = near.map(s => ({ ...s, equipe: sessionTeamsLabel(s) || s.equipe }));
    // Sans date de reprise renseignée, la semaine de la séance la plus
    // ancienne fait office de Semaine 1.
    saisonStart = club?.saison_start
      || sessionsCache.map(s => s.date_seance).filter(Boolean).sort()[0]
      || null;

    render();
  } catch (e) { wrap.innerHTML = `<p class="text-danger">${escapeHtml(e.message)}</p>`; }
}

/* ---------- Tri ---------- */
function sortSessions(list) {
  const dir = sortAsc ? 1 : -1;
  const byDate = (a, b) => (a.date_seance || '').localeCompare(b.date_seance || '') || (a.id - b.id);
  const cmp = {
    date: byDate,
    titre: (a, b) => (a.titre || '').localeCompare(b.titre || '', 'fr', { sensitivity: 'base' }),
    equipe: (a, b) => (a.equipe || '').localeCompare(b.equipe || '', 'fr', { sensitivity: 'base' }) || byDate(a, b),
    travail: (a, b) => sessionWorkMin(a.procedures) - sessionWorkMin(b.procedures) || byDate(a, b),
  }[sortBy] || byDate;
  return [...list].sort((a, b) => cmp(a, b) * dir);
}

/* ---------- Rendu ---------- */
function render() {
  const wrap = document.getElementById('listWrap');
  const q = (document.getElementById('searchSession').value || '').toLowerCase().trim();
  const match = (s) => !q || `${s.titre || ''} ${s.equipe || ''} ${sessionPrinciple(s, s.procedures)} ${fmtDateFr(s.date_seance)}`.toLowerCase().includes(q);

  const visible = sortSessions(sessionsCache.filter(match));
  const total = sessionsCache.length;
  document.getElementById('sessSub').textContent = q
    ? `${visible.length} résultat${visible.length > 1 ? 's' : ''} sur ${total} séance${total > 1 ? 's' : ''}`
    : `${total} séance${total > 1 ? 's' : ''} au total${plannedLater ? ` – ${plannedLater} prévue${plannedLater > 1 ? 's' : ''} plus loin, au calendrier` : ''}`;

  if (!total) { wrap.innerHTML = `<div class="empty">Aucune séance enregistrée.</div>`; return; }
  if (!visible.length) { wrap.innerHTML = `<div class="empty">Aucune séance ne correspond à « ${escapeHtml(q)} ».</div>`; return; }

  wrap.innerHTML = grouped ? renderGrouped(visible, !!q) : renderFlat(visible);
}

function renderFlat(list) {
  return `<div class="card" style="padding:6px;">${table(list)}</div>`;
}

/* Dossiers hebdomadaires. Les semaines sont présentées dans l'ordre
   chronologique choisi ; celle en cours est dépliée d'office. */
function renderGrouped(list, searching) {
  const weeks = new Map();
  list.forEach(s => {
    const key = mondayOf(s.date_seance) || 'sans-date';
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key).push(s);
  });

  const thisMonday = mondayOf(new Date().toISOString().slice(0, 10));
  const keys = [...weeks.keys()].sort((a, b) => a.localeCompare(b));
  // La date reste l'axe des dossiers : les autres tris s'appliquent à l'intérieur.
  if (!sortAsc) keys.reverse();

  return keys.map(key => {
    const items = weeks.get(key);
    const isCurrent = key === thisMonday;
    // Pendant une recherche, tout est ouvert pour ne rien masquer.
    const open = searching || openWeeks.has(key);   // repliées à l'arrivée, la semaine en cours comprise (marquée is-current)
    const travail = items.reduce((sum, s) => sum + sessionWorkMin(s.procedures), 0);

    let titre, plage;
    if (key === 'sans-date') {
      titre = 'Sans date'; plage = '';
    } else {
      const n = weekNumber(key, saisonStart);
      titre = n && n >= 1 ? `Semaine ${n}` : 'Avant la reprise';
      plage = weekRangeLabel(key);
    }

    return `<div class="week-folder${open ? ' open' : ''}${isCurrent ? ' is-current' : ''}" data-week="${key}">
      <button class="week-head" type="button" data-do="toggleWeek" data-arg="${key}">
        <span class="week-chevron"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
        <span class="week-title">${escapeHtml(titre)}</span>
        <span class="week-range">${escapeHtml(plage)}${isCurrent ? '<span class="week-now">En cours</span>' : ''}</span>
        <span class="week-meta">${items.length} séance${items.length > 1 ? 's' : ''} | ${fmtMin(travail)} min de travail</span>
      </button>
      <div class="week-body">${table(items)}</div>
    </div>`;
  }).join('');
}

window.toggleWeek = (key) => {
  const el = document.querySelector(`.week-folder[data-week="${key}"]`);
  if (!el) return;
  const nowOpen = !el.classList.contains('open');
  el.classList.toggle('open', nowOpen);
  if (nowOpen) openWeeks.add(key); else openWeeks.delete(key);
};

function table(list) {
  const canWrite = canEditTeamContent(myProfile.role);
  return `<table class="table ss-table">
    <thead><tr><th>Titre</th><th>Date</th><th>Équipe</th><th>Durée séance</th><th>Temps de travail</th><th>Procédés</th><th></th></tr></thead>
    <tbody>
      ${list.map(s => `
        <tr>
          <td><a class="ss-title" href="session-edit?id=${s.id}">${escapeHtml(s.titre)}</a>${s.fusionnee_dans ? '<span class="ss-note" title="Vide : son contenu est dans la séance gardée. Ouvrez-la pour annuler la fusion.">fusionnée</span>' : ''}</td>
          <td class="ss-num">${escapeHtml(fmtDateFr(s.date_seance))}</td>
          <td>${escapeHtml(s.equipe || '—')}</td>
          <td class="ss-num">${fmtMin(s.duree_min)} min</td>
          <td class="ss-num">${fmtMin(sessionWorkMin(s.procedures))} min</td>
          <td class="ss-num">${(s.procedures || []).length}</td>
          <td style="text-align:right;white-space:nowrap;">
            <a class="btn btn-sm" href="session-edit?id=${s.id}">Ouvrir</a>
            <button class="btn btn-sm" type="button" title="Fiche détaillée" data-do="pdf" data-arg="${s.id}">PDF</button>
            <button class="btn btn-sm" type="button" title="Tout sur une feuille, pour le staff" data-do="coachPdf" data-arg="${s.id}">Fiche</button>
            ${canWrite ? `<button class="btn btn-sm btn-danger" type="button" data-do="deleteSession" data-arg="${s.id}">Supprimer</button>` : ''}
          </td>
        </tr>`).join('')}
    </tbody>
  </table>`;
}

window.deleteSession = async (id, btn) => {
  if (!await confirmDialog(`Supprimer cette séance et tous ses procédés ?${await trashNote()}`)) return;
  try {
    // Sans droit de modification sur cette séance, la base ne supprime rien (0 ligne) : on le dit.
    const { data: gone, error } = await sb.from('sessions').delete().eq('id', id).select('id');
    if (!error && !gone?.length) throw new Error('Vous ne pouvez pas supprimer cette séance (droits d’accès).');
    if (error) throw error;
    sessionsCache = sessionsCache.filter(s => s.id !== id);
    render();
    toast('Séance supprimée.', 'success');
  } catch (e) { toast(e.message, 'error'); }
};

/* Boutons de la liste : data-do="action" (et data-arg), une seule écoute.
   La politique de contenu du site (web/_headers) interdit les onclick="…". */
const LIST_DO = {
  toggleWeek: (b) => toggleWeek(b.dataset.arg),
  pdf: (b) => generateSessionPDF(Number(b.dataset.arg)),
  coachPdf: (b) => generateCoachPDF(Number(b.dataset.arg)),
  deleteSession: (b) => deleteSession(Number(b.dataset.arg), b),
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]');
  if (b && Object.hasOwn(LIST_DO, b.dataset.do)) LIST_DO[b.dataset.do](b);
});
