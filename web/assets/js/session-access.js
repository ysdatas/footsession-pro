/* ============================================================
   LMFC Performance — session-access.js (page séance)
   Droits d'accès d'une séance (lmfc_v10.sql), réglés par l'administrateur
   principal seul (lmfc_v77.sql, is_admin_principal) ; avant cette migration,
   par son créateur ou l'administrateur :
     - accès de base : staff de l'équipe de la séance (défaut : coachs
       en modification, préparateurs et « lecture sur toutes les
       équipes » en lecture, lmfc_v19.sql) ou tout le staff du club ;
     - par personne : Aucun / Lecture / Modification (« Modification »
       seulement pour un compte admin ou coach ; l'Analyste reçoit son
       niveau selon les équipes attribuées).
   Seuls les écarts au réglage de base sont enregistrés (session_access).
   ============================================================ */

const ACCESS_LEVELS = [['aucun', 'Aucun'], ['lecture', 'Lecture'], ['modification', 'Modification']];
const access = {
  ready: false,        // table session_access présente (lmfc_v10.sql) et droit de régler
  base: 'equipe',      // sessions.acces
  creator: null,       // sessions.created_by
  staff: [],           // comptes staff du club
  overrides: new Map(),// profile_id → niveau (écarts au réglage de base)
  removed: new Set(),  // réglages à supprimer à l'enregistrement
  saved: '[]',         // réglages tels qu'enregistrés (JSON) : rien à envoyer s'ils n'ont pas changé
};

/* Niveau sans réglage nominatif : même règle que session_level() et
   team_level() côté base (lmfc_v19.sql). */
function accessDefault(m) {
  // Toutes les équipes de la séance comptent (sessions.other_team_ids, lmfc_v51.sql).
  const inSession = (m.team_ids || []).some(t => t === sessionTeamId || sessionOtherTeams.includes(t));
  if (m.role === 'analyste') return sessionTeamId && inSession ? 'modification' : 'aucun';
  if (m.role === 'admin' || m.id === access.creator) return 'modification';
  if (access.base === 'club') return m.role === 'coach' ? 'modification' : 'lecture';
  const teams = m.team_ids || [], coach = m.role === 'coach';
  if (sessionTeamId && inSession) return coach ? 'modification' : 'lecture';   // staff d'une équipe de la séance
  if (!sessionTeamId && teams.length) return 'lecture';
  if (!hasTeams()) return coach ? 'modification' : 'lecture';                                       // club sans équipe
  return m.lecture_club ? 'lecture' : 'aucun';
}

/* Le compte règle-t-il les droits ? L'administrateur principal (lmfc_v77.sql) ;
   sans la migration (PGRST202), l'ancienne règle : créateur ou admin. */
async function canManageAccess() {
  if (!CAN_WRITE) return false;
  const { data, error } = await sb.rpc('is_admin_principal');
  if (!error) return data === true;
  if (error.code !== 'PGRST202') { console.error('Droits d’accès : administrateur principal illisible', error); return false; }
  return myProfile.role === 'admin' || access.creator === myProfile.id;
}

/* Charge le bloc si le compte peut régler les droits (administrateur principal).
   staffReady : la liste du staff, déjà demandée à l'ouverture de la page. */
async function initAccess(session, staffReady) {
  access.base = session?.acces || 'equipe';
  access.creator = session?.created_by || myProfile.id;
  const restrictedTeamScope = myProfile.role === 'analyste';
  if (restrictedTeamScope) access.base = 'equipe';
  if (!await canManageAccess()) return;
  const [{ data: staff, error }, rows] = await Promise.all([
    staffReady,
    sb.from('session_access').select('profile_id, niveau').eq('session_id', session?.id ?? -1),   // erreur : lmfc_v10.sql non passée
  ]);
  if (error || rows.error) return console.warn('Droits d’accès indisponibles', error || rows.error);
  access.staff = staff || [];
  access.overrides = new Map((rows.data || []).map(r => [r.profile_id, r.niveau]));
  access.saved = JSON.stringify([...access.overrides]);
  access.sid = session?.id;
  access.ready = true;
  document.getElementById('accessCard').classList.remove('hidden');
  document.getElementById('accessBase').value = access.base;
  document.getElementById('accessBase').disabled = restrictedTeamScope;
  renderAccess();
  document.getElementById('accessBase').addEventListener('change', e => { access.base = e.target.value; markDirty(); renderAccess(); });
  document.getElementById('accessList').addEventListener('click', e => {
    const b = e.target.closest('[data-access]');
    if (!b || b.disabled) return;
    const id = b.closest('[data-member]').dataset.member, m = access.staff.find(x => x.id === id);
    if (b.dataset.access === accessDefault(m)) { access.overrides.delete(id); access.removed.add(id); }
    else { access.overrides.set(id, b.dataset.access); access.removed.delete(id); }
    markDirty();
    renderAccess();
  });
}

function renderAccess() {
  if (!access.ready) return;
  const team = sessionTeamsLabel({ team_id: sessionTeamId, other_team_ids: sessionOtherTeams });
  const several = sessionOtherTeams.length > 0;
  document.getElementById('accessHint').textContent = myProfile.role === 'analyste'
    ? 'L’accès reste limité aux équipes qui vous sont attribuées.'
    : access.base === 'club'
    ? 'Tout le staff du club consulte la séance ; administrateur et coachs la modifient.'
    : `Le staff ${team ? `${several ? 'des équipes' : 'de l’équipe'} ${team}` : 'du club'} consulte la séance (ainsi que le staff sans équipe fixe) ; ses coachs et son créateur la modifient. Seul l’administrateur principal règle ces droits.`;
  document.getElementById('accessList').innerHTML = access.staff.map(m => {
    const teamManagedAnalyst = m.role === 'analyste';
    const fixed = m.role === 'admin' || m.id === access.creator || teamManagedAnalyst;
    const level = teamManagedAnalyst ? accessDefault(m) : fixed ? 'modification' : (access.overrides.get(m.id) || accessDefault(m));
    const tag = m.id === access.creator ? 'Créateur' : (ROLE_LABELS[m.role] || m.role);
    return `<div class="access-row" data-member="${escapeHtml(m.id)}">
      <span class="access-name">${escapeHtml(m.nom || 'Sans nom')}<span class="access-role">${[tag, ...(m.team_ids || []).map(teamName).filter(Boolean)].map(escapeHtml).join(' | ')}</span></span>
      ${fixed ? `<span class="access-fixed">${teamManagedAnalyst ? (level === 'modification' ? 'Équipe attribuée' : 'Hors équipes attribuées') : 'Accès complet'}</span>` : `<span class="access-seg" role="group" aria-label="Accès de ${escapeHtml(m.nom || '')}">
        ${ACCESS_LEVELS.map(([k, label]) => `<button type="button" data-access="${k}" aria-pressed="${k === level}"
          ${k === 'modification' && !['admin', 'coach'].includes(m.role) ? 'disabled title="Réservé aux comptes admin ou coach"' : ''}>${label}</button>`).join('')}
      </span>`}
    </div>`;
  }).join('');
}

/* Enregistre les écarts au réglage de base (après la séance, qui fournit son id). */
async function saveAccess(sid) {
  if (!access.ready || (!access.removed.size && JSON.stringify([...access.overrides]) === access.saved && sid === access.sid)) return;
  access.sid = sid;
  // Un écart devenu égal au réglage de base (base changée) n'a plus lieu d'être.
  access.overrides.forEach((niveau, id) => {
    const m = access.staff.find(x => x.id === id);
    if (!m || niveau === accessDefault(m)) { access.overrides.delete(id); access.removed.add(id); }
  });
  if (access.removed.size) {
    const { error } = await sb.from('session_access').delete().eq('session_id', sid).in('profile_id', [...access.removed]);
    if (error) throw error;
    access.removed.clear();
  }
  const saved = JSON.stringify([...access.overrides]);
  const rows = [...access.overrides].map(([profile_id, niveau]) => ({ session_id: sid, profile_id, niveau }));
  if (rows.length) {
    const { error } = await sb.from('session_access').upsert(rows, { onConflict: 'session_id,profile_id' });
    if (error) throw error;
  }
  access.saved = saved;
}
