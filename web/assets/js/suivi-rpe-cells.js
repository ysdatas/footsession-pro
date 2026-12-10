/* ============================================================
   LMFC Performance — suivi-rpe-cells.js (suivi-rpe)
   L'état de chaque case de la grille (srConcerned, srCell et la règle d'un
   RPE par demi-journée), sorti de suivi-rpe-page.js, et les séances de
   réathlé (lmfc_v84.sql) : une colonne « Réathlé » par séance attribuée à
   un joueur de l'équipe, comptée dans la charge (durée × RPE, décision 7
   du plan). Sa RPE est notée par le joueur (Ma réathlé) : pas de saisie du
   staff ici, ni de relance, ni de questionnaire.
   ============================================================ */

/* Le joueur est-il de l'équipe affichée (principale ou « joue aussi en ») ? Sans équipes : oui. */
const srInTeam = (p) => !(window.CLUB_TEAMS || []).length || p.team_id === SR.team || (p.other_team_ids || []).includes(SR.team);

/* Séances de réathlé du ... au ... ; leurs réponses vont dans SR.rpe (clé « r12 »). La RLS ne rend que celles
   des joueurs que le compte suit. Sans lmfc_v84.sql : aucune colonne, la page marche comme avant. */
async function srRehabLoad(from, to) {
  const { data, error } = await sb.from('rehab_sessions').select('id, titre, date_seance, heure, duree_min, rehab_session_players(player_id, rpe, rpe_par)')
    .eq('modele', false).gte('date_seance', from).lte('date_seance', to);
  if (error) {
    if (!['42P01', 'PGRST205', 'PGRST200'].includes(error.code)) console.warn('Suivi RPE : séances de réathlé illisibles', error.message);
    return [];
  }
  return (data || []).map(r => ({ id: r.id, key: `r${r.id}`, rehab: true, titre: `Réathlé – ${r.titre}`, date_seance: r.date_seance, heure: r.heure,
    duree_min: r.duree_min, team_id: null, other_team_ids: [], players: (r.rehab_session_players || []).map(x => Number(x.player_id)),
    answers: (r.rehab_session_players || []).filter(x => x.rpe != null).map(x => ({ player_id: Number(x.player_id), rpe: x.rpe, corrige_par: x.rpe_par })) }));
}
/* Colonnes gardées : celles qui ont un joueur de l'équipe ; leurs réponses, au format de session_rpe. */
function srRehabCols(cols, players) {
  const keep = cols.filter(c => players.some(p => c.players.includes(p.id) && srInTeam(p)));
  return { cols: keep, rpe: keep.flatMap(c => c.answers.map(x => [srKey(c.key, x.player_id), x])) };
}

/* La séance concerne-t-elle ce joueur ? Chacun dans sa catégorie : son équipe, une invitation ou une réponse ; un joueur
   d'une autre équipe qui « joue aussi en » seulement s'il est noté présent à la séance (présent, retard…). L'« absent »
   de départ que la feuille de présence enregistre pour tout l'effectif ne le lie pas : sans cela il apparaissait à chaque
   séance de l'autre équipe (« en Espoirs · 6 » l'après-midi alors qu'il n'avait fait que le matin avec elle).
   Un match : la feuille décide dès qu'elle existe, comme player_match_rpe_ok (lmfc_v38.sql). */
function srConcerned(s, p) {
  if (s.rehab) return s.players.includes(p.id) && srInTeam(p);   // séance de réathlé : ses joueurs, de cette équipe
  const att = SR.att.get(srKey(s.key, p.id));
  if (SR.rpe.has(srKey(s.key, p.id)) || att?.invite) return true;
  if (att?.statut === 'non_concerne') return false;   // retiré de cette séance (lmfc_v30.sql)
  if (s.sheet?.length) return rpeOnSheet(s.sheet, p.id);
  if (!(window.CLUB_TEAMS || []).length) return true;
  const ids = sessionTeamIds(s);   // associées : lmfc_v51.sql ; extérieur : lmfc_v54.sql
  return !p.exterieur && (ids.includes(p.team_id) || (!!att && rpeExpected(att) && ids.some(t => (p.other_team_ids || []).includes(t))));
}

/* Un seul RPE par demi-journée (lmfc_v71.sql) : sa réponse donnée à une autre séance de la même demi-journée
   (case grise « N2 », jamais « en attente ») ; s'il a aussi répondu ici, les doublons d'avant. */
const srOthers = (s, p) => (s.match ? [] : (SR.others.get(srKey(s.key, p.id)) || []).filter(x => x.other_rpe != null));
/* Noté « Groupe Espoirs » à cette séance (lmfc_v73.sql) : même case grise, sans valeur tant qu'il n'a pas répondu là-bas. */
const srGroupe = (s, p) => { const a = SR.att.get(srKey(s.key, p.id));
  return a?.statut === 'groupe' ? { other_team: teamName(Number(a.groupe_team_id)) || 'autre groupe', other_label: statutLabel(a), other_rpe: null } : null; };
const srAway = (s, p) => (SR.rpe.has(srKey(s.key, p.id)) ? null : srOthers(s, p)[0] || srGroupe(s, p));
const srDups = (s, p) => (SR.rpe.has(srKey(s.key, p.id)) ? srOthers(s, p) : []);
const srAwayTeam = (w) => w.other_team || w.other_label || 'autre équipe';

/* Noté « Blessé » à cette séance (d'office, lmfc_v82.sql, ou par le staff) : case rouge à la place de « abs. ». */
const srBlesse = (s, p) => SR.att.get(srKey(s.key, p.id))?.statut === 'blesse';

/* État d'une case : { v, staff, dup } réponse ; 'miss' attendue et absente ; 'wait' attendue, délai pas fini ; 'abs' absence enregistrée ;
   'away' attendu ici mais noté à une autre séance de la demi-journée ; null pas concerné (rien, même s'il a répondu ailleurs). */
function srCell(s, p) {
  const r = SR.rpe.get(srKey(s.key, p.id));
  if (r) return { v: r.rpe, staff: !!r.corrige_par, min: s.sheet?.find(x => x.player_id === p.id)?.minutes, dup: srDups(s, p).length > 0 };   // min : charge d'un match
  if (!srConcerned(s, p)) return null;
  if (srAway(s, p)) return 'away';
  if (!rpeExpected(SR.att.get(srKey(s.key, p.id)))) return 'abs';
  return rpeOpen(s.date_seance) ? 'wait' : 'miss';   // le joueur peut encore répondre (rpe.js)
}
