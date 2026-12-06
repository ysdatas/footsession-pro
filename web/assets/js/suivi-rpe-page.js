/* ============================================================
   LMFC Performance — suivi-rpe-page.js (suivi-rpe)
   Suivi RPE du staff (lmfc_v29.sql), équipe par équipe ; les n dernières
   séances (nombre au choix, gardé sur l'appareil), une semaine (‹ ›), un mois (‹ ›) ou des dates (du … au …), avec
   les matchs de la même période (lmfc_v38.sql), mêlés aux séances :
     - capsules : les équipes du compte (toutes s'il n'est pas
       restreint), indépendantes du menu « Équipe » ; ?team= dans
       l'adresse. La RLS décide toujours de ce qui est lu ;
     - Tableau de bord (suivi-rpe-dash.js) : tuiles, graphiques, charge
       ressentie, tableau des séances ;
     - Courbatures (suivi-rpe-grid.js, soreness.js, lmfc_v35.sql) : alertes non vues (même
       muscle 3 jours de suite, « Vu ») et la grille joueurs × jours de séance ;
     - Détail joueurs (suivi-rpe-grid.js) : la grille joueurs × séances (jusqu'à
       aujourd'hui) ; chaque case : la valeur du joueur (couleur de
       rpe.js), « ? » si sa réponse est attendue et manque (rpeExpected),
       « … » si elle est attendue mais que le délai (J+2) court encore,
       « abs. » si une absence est enregistrée, vide si la séance ne le
       concerne pas ; « staff » marque une saisie du staff ; une case :
       saisir ou corriger (même feuille que le joueur) ; une séance :
       l'éditeur ; un joueur : sa fiche ; la cloche d'une case « … » :
       relancer le joueur (suivi-rpe-remind.js, lmfc_v50.sql).
   Lecture seule par la RLS (séances et procédés, matchs et feuilles,
   présences, joueurs, session_rpe, match_rpe) ; écriture par rpe_set() et
   match_rpe_set(), qui décident. Un match porte key « m12 », car une
   séance et un match peuvent avoir le même numéro.
   Dépend de auth.js, nav.js, app.js, procedure-time.js, rpe.js,
   rpe-stats.js, analytics-charts.js, suivi-rpe-dash.js.
   ============================================================ */

const SR = { cache: new Map(), remind: null, scope: 'seance', resp: null, n: (() => { try { return Number(localStorage.getItem('lmfc.sr.n')) || 10; } catch { return 10; } })(), period: null, sore: { rows: [], alerts: [], error: null }, soreTeam: null, team: null, view: 'dash', sessions: [], players: [], cells: [], att: new Map(), rpe: new Map(), others: new Map(), seq: 0 };
const srKey = (s, p) => `${s}:${p}`;
const srIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const srToday = () => srIso(new Date());
const srDays = (iso, n) => { const d = new Date(`${iso}T12:00`); d.setDate(d.getDate() + n); return srIso(d); };
const srMonday = (iso) => srDays(iso, -((new Date(`${iso}T12:00`).getDay() + 6) % 7));
/* Mois de iso : du 1er au dernier jour ; n : décalage en mois. */
const srMonth = (iso, n = 0) => { const d = new Date(`${iso.slice(0, 7)}-01T12:00`); d.setMonth(d.getMonth() + n);
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12); return { mode: 'month', from: srIso(d), to: srIso(end) }; };
const srMonthName = (iso) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(`${iso}T12:00`)).replace(/^./, c => c.toUpperCase());
const srShort = (iso) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${iso}T12:00`));
// L'heure, seulement les jours à plusieurs séances : elle seule les distingue alors.
const srHour = (s) => (SR.sessions.some(x => x.key !== s.key && x.date_seance === s.date_seance) && s.heure?.slice(0, 5)) || '';
const srWhen = (s) => [srShort(s.date_seance), srHour(s)].filter(Boolean).join(' ');
const srHref = (s) => (s.match ? `matchs?id=${s.id}` : `session-edit?id=${s.id}`);
/* Un match en colonne : durée = la plus longue de la feuille, sinon 90 min (charge sans minutes jouées). */
const srMatch = (m) => ({ id: m.id, key: `m${m.id}`, match: true, titre: `Match – ${m.adversaire}`, adversaire: m.adversaire, date_seance: m.date_match, heure: m.heure,
  team_id: m.team_id, sheet: m.match_players, duree_min: Math.max(0, ...m.match_players.map(r => r.minutes || 0)) || 90 });
/* Équipes proposées : celles du compte, toutes s'il n'est pas restreint. */
const srTeams = () => { const all = window.CLUB_TEAMS || [], mine = accountTeams(window.CURRENT_PROFILE, all); return mine.length ? mine : all; };

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  fillUserBlock(ctx.profile.nom || 'Utilisateur', ROLE_LABELS[ctx.profile.role] || ctx.profile.role);
  const formsLink = document.getElementById('btnSrForms');
  if (formsLink) formsLink.classList.toggle('hidden', !['admin', 'prepa'].includes(ctx.profile.role));   // coach, analyste : les réponses sont ici
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  if (window.Chart) setChartDefaults();
  const url = new URL(location.href), teams = srTeams(), asked = Number(url.searchParams.get('team'));
  SR.team = (teams.find(t => t.id === asked) || teams.find(t => t.id === currentTeamId()) || teams[0])?.id ?? null;
  SR.scope = url.searchParams.get('type') === 'matchs' ? 'match' : 'seance';
  SR.view = { joueurs: 'grid', reponses: 'resp', courbatures: 'sore', historique: 'hist' }[url.searchParams.get('vue')] || 'dash';
  if (SR.scope === 'match' && SR.view === 'sore') SR.view = 'dash';   // les courbatures suivent les jours de séance
  document.getElementById('srBody').addEventListener('click', srClick);
  document.getElementById('btnSrRemind').addEventListener('click', srTeamRemind);
  document.getElementById('btnSrSore').addEventListener('click', srSoreRemind);   // suivi-rpe-remind.js (lmfc_v79.sql)
  document.getElementById('btnSrForm').addEventListener('click', srFormRemind);
  document.getElementById('srBar').addEventListener('click', (e) => {
    const n = e.target.closest('[data-sr-n]'), v = e.target.closest('[data-sr-view]'), sc = e.target.closest('[data-sr-scope]');
    if (sc && sc.dataset.srScope !== SR.scope) {
      SR.scope = sc.dataset.srScope;
      if (SR.scope === 'match' && SR.view === 'sore') SR.view = 'dash';
      srUrl(); srPressed(); loadSr(); return;
    }
    if (n && n.dataset.srN === 'n') { if (SR.period) srChoose(SR.n); return; }   // retour aux n dernières
    if (n) srChoose(n.dataset.srN);
    if (v && v.dataset.srView !== SR.view) { SR.view = v.dataset.srView; srUrl(); renderSr(); }
    srPressed();
  });
  // Nombre de séances : à la validation (Entrée, sortie du champ) ; les flèches du champ aussi.
  let srNWait = 0;
  document.getElementById('srN').addEventListener('input', (e) => { clearTimeout(srNWait); srNWait = setTimeout(() => { if (e.target.value) srChoose(e.target.value); }, 500); });
  document.getElementById('srN').addEventListener('change', (e) => { clearTimeout(srNWait); srChoose(e.target.value); });
  document.getElementById('srTeams').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sr-team]');
    if (!b || Number(b.dataset.srTeam) === SR.team) return;
    SR.team = Number(b.dataset.srTeam);
    srUrl(); renderSrTeams(); loadSr();
  });
  document.getElementById('srPeriod').addEventListener('click', (e) => {
    const m = e.target.closest('[data-sr-month]');
    if (m && !m.disabled) { SR.period = srMonth(SR.period.from, Number(m.dataset.srMonth)); srPressed(); loadSr(); return; }
    const w = e.target.closest('[data-sr-week]');
    if (!w || w.disabled) return;
    const from = srDays(SR.period.from, 7 * Number(w.dataset.srWeek));
    SR.period = { mode: 'week', from, to: srDays(from, 6) };
    srPressed(); loadSr();
  });
  document.getElementById('srPeriod').addEventListener('change', () => {
    const from = document.getElementById('srFrom').value, to = document.getElementById('srTo').value;
    if (!from || !to || from > to) return;
    SR.period = { mode: 'dates', from, to };
    loadSr();
  });
  renderSrTeams(); srPressed(); loadSr();
  faLoad();   // alertes des questionnaires (form-alerts.js, lmfc_v62.sql)
})();

/* Les n dernières séances (nombre au choix, gardé sur l'appareil), une semaine (celle d'aujourd'hui pour commencer),
   un mois (celui d'aujourd'hui) ou des dates (4 semaines). */
function srChoose(v) {
  const today = srToday();
  if (v === 'week') SR.period = SR.period?.mode === 'week' ? SR.period : { mode: 'week', from: srMonday(today), to: srDays(srMonday(today), 6) };
  else if (v === 'month') SR.period = SR.period?.mode === 'month' ? SR.period : srMonth(today);
  else if (v === 'dates') SR.period = SR.period?.mode === 'dates' ? SR.period : { mode: 'dates', from: SR.period?.from || srDays(today, -27), to: SR.period?.to || today };
  else { SR.period = null; SR.n = Math.min(200, Math.max(1, Math.round(Number(v)) || 10)); try { localStorage.setItem('lmfc.sr.n', SR.n); } catch { /* sans stockage */ } }
  srPressed(); loadSr();
}

function srUrl() {
  const u = new URL(location.href);
  if (SR.team) u.searchParams.set('team', SR.team); else u.searchParams.delete('team');
  if (SR.scope === 'match') u.searchParams.set('type', 'matchs'); else u.searchParams.delete('type');
  if (SR.view === 'dash') u.searchParams.delete('vue'); else u.searchParams.set('vue', { grid: 'joueurs', resp: 'reponses', sore: 'courbatures', hist: 'historique' }[SR.view]);
  // Les filtres de l'historique ne restent dans l'adresse que dans sa vue.
  if (SR.view !== 'hist') ['joueur', 'du', 'au', 'form'].forEach(k => u.searchParams.delete(k));
  history.replaceState(null, '', u);
}
function srPressed() {
  const mode = SR.period?.mode || 'n', p = SR.period, today = srToday(), box = document.getElementById('srPeriod'), n = document.getElementById('srN');
  document.querySelectorAll('button[data-sr-n]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.srN === mode)));
  n.value = SR.n;
  n.closest('.sr-n').classList.toggle('is-on', mode === 'n');
  box.classList.toggle('hidden', !p);
  box.innerHTML = !p ? '' : p.mode === 'week'
    ? `<button class="btn btn-sm" type="button" data-sr-week="-1" aria-label="Semaine précédente"><span class="arr arr-prev" aria-hidden="true"></span></button>
       <strong>Semaine du ${srShort(p.from)} au ${srShort(p.to)}</strong>
       <button class="btn btn-sm" type="button" data-sr-week="1" aria-label="Semaine suivante"${p.to >= today ? ' disabled' : ''}><span class="arr arr-next" aria-hidden="true"></span></button>`
    : p.mode === 'month'
    ? `<button class="btn btn-sm" type="button" data-sr-month="-1" aria-label="Mois précédent"><span class="arr arr-prev" aria-hidden="true"></span></button>
       <strong>${srMonthName(p.from)}</strong>
       <button class="btn btn-sm" type="button" data-sr-month="1" aria-label="Mois suivant"${p.to >= today ? ' disabled' : ''}><span class="arr arr-next" aria-hidden="true"></span></button>`
    : `<label for="srFrom">Du</label><input type="date" id="srFrom" value="${p.from}" max="${today}">
       <label for="srTo">au</label><input type="date" id="srTo" value="${p.to}" max="${today}">`;
  document.querySelectorAll('[data-sr-view]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.srView === SR.view)));
  document.querySelectorAll('[data-sr-scope]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.srScope === SR.scope)));
  document.querySelector('[data-sr-view="sore"]')?.classList.toggle('hidden', SR.scope === 'match');
  // Historique : ses propres dates et tous les questionnaires ; séances / matchs et période ne servent pas.
  const hist = SR.view === 'hist';
  document.querySelector('[data-sr-scope]')?.parentElement.classList.toggle('hidden', hist);
  document.querySelector('[data-sr-n]')?.parentElement.classList.toggle('hidden', hist);
  if (hist) box.classList.add('hidden');
}
function renderSrTeams() {
  document.body.dataset.team = SR.team || '';   // la ligne « club – équipe » et la barre du haut suivent la capsule
  renderPageKicker(window.CURRENT_PROFILE);
  document.getElementById('srTeams').innerHTML = srTeams().map(t => `<button type="button" class="sr-team" data-sr-team="${t.id}"
    aria-pressed="${t.id === SR.team}">${escapeHtml(t.nom)}</button>`).join('');
}

/* Clé du jeu de données affiché : équipe + (n dernières séances | période). */
const srCacheKey = () => `${SR.scope}|${SR.team}|${SR.period ? `${SR.period.from}>${SR.period.to}` : SR.n}`;
const SR_FIELDS = ['sessions', 'att', 'rpe', 'others', 'sore', 'players', 'cells', 'resp', 'remind'];   // resp : vue Réponses, lue à la demande

/* force = true : une saisie vient d'être enregistrée, on relit tout. Sinon un jeu déjà lu depuis moins d'une minute s'affiche
   sans attendre le réseau ; sinon l'écran reste tel quel (légèrement atténué) pendant la lecture, rien ne bouge. */
async function loadSr(force = false) {
  const status = document.getElementById('srStatus'), body = document.getElementById('srBody'), seq = ++SR.seq, key = srCacheKey();
  if (force) SR.cache.clear();
  const hit = SR.cache.get(key);
  if (hit && Date.now() - hit.at < 60000) { SR_FIELDS.forEach(f => { SR[f] = hit[f]; }); body.classList.remove('is-loading'); renderSr(); return; }
  if (!SR.sessions.length) status.textContent = 'Chargement…';
  body.classList.add('is-loading');
  try {
    const isMatch = SR.scope === 'match', to = SR.period && SR.period.to < srToday() ? SR.period.to : srToday(), none = { data: [] };
    const [s, p, remind] = await Promise.all([
      isMatch ? none : bySessionTeam(sb.from('sessions').select('id, titre, date_seance, heure, team_id, other_team_ids, duree_min, rpe_attendue, procedures(nb_sequences, duree_sequence_min, duree_min, temps_recup_min)'), SR.team)
        .lte('date_seance', SR.period && SR.period.to < srToday() ? SR.period.to : srToday()).gte('date_seance', SR.period?.from || '1900-01-01').is('fusionnee_dans', null)
        .order('date_seance', { ascending: false }).order('heure', { ascending: false, nullsFirst: false }).limit(SR.period ? 200 : SR.n),
      sb.from('players').select(`id, nom, prenom, auth_user_id, exterieur, photo_path${(window.CLUB_TEAMS || []).length ? ', team_id, other_team_ids' : ''}`).order('nom'),
      srRemindLoad(),   // relances (lmfc_v50.sql) ; null sans la migration
    ]);
    if (s.error || p.error) throw s.error || p.error;
    const ids = s.data.map(x => x.id);
    const days = [...new Set(s.data.map(x => x.date_seance))];
    // Matchs : les n derniers joués, ou ceux de la période.
    const [m, [a, o, r, so, al]] = await Promise.all([!isMatch ? none : byTeam(sb.from('matches').select('id, adversaire, date_match, heure, team_id, match_players(player_id, statut, minutes), match_rpe(player_id, rpe, corrige_par)'), SR.team)
      .lte('date_match', to).gte('date_match', SR.period?.from || '1900-01-01')
      .order('date_match', { ascending: false }).limit(SR.period ? 200 : SR.n),
    ids.length ? Promise.all([
      sb.from('attendance').select('session_id, player_id, statut, present, invite, groupe_team_id').in('session_id', ids),
      sb.rpc('rpe_slot_others', { p_sessions: ids }),   // lmfc_v61.sql : la même demi-journée, dans les autres équipes
      sb.from('session_rpe').select('session_id, player_id, rpe, corrige_par').in('session_id', ids),
      sb.from('player_soreness').select('player_id, jour, niveau, muscles').in('jour', days),   // lmfc_v35.sql
      sb.from('soreness_alerts').select('id, player_id, jour, muscles').is('vu_at', null).order('jour', { ascending: false }),
    ]) : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }]]);
    if (a.error || r.error) throw a.error || r.error;
    if (m.error) throw m.error;
    const matches = m.data || [];
    if (seq !== SR.seq) return;   // une autre équipe a été choisie entre-temps
    // Du plus ancien au plus récent, comme l'évolution du joueur ; travail prévu = temps de travail des procédés.
    SR.sessions = [...s.data.map(x => ({ ...x, key: x.id, travail: sessionWorkMin(x.procedures) })), ...matches.map(srMatch)]
      .sort((x, y) => x.date_seance.localeCompare(y.date_seance) || (x.heure || '').localeCompare(y.heure || ''));
    SR.att = new Map(a.data.map(x => [srKey(x.session_id, x.player_id), x]));
    // Autres séances de la demi-journée ; sans lmfc_v61.sql, rien : la grille reste comme avant.
    if (o.error && o.error.code !== 'PGRST202') console.warn('RPE : demi-journée illisible', o.error.message);
    SR.others = new Map();
    (o.data || []).forEach(x => { const k = srKey(x.session_id, x.player_id); SR.others.set(k, [...(SR.others.get(k) || []), x]); });
    SR.rpe = new Map([...r.data.map(x => [srKey(x.session_id, x.player_id), x]), ...matches.flatMap(x => x.match_rpe.map(y => [srKey(`m${x.id}`, y.player_id), y]))]);
    // Courbatures : sans lmfc_v35.sql, la vue le dit ; le reste de la page marche.
    SR.sore = { rows: so.data || [], alerts: al.data || [], error: so.error || al.error || null };
    if (SR.sore.error) console.warn('Courbatures indisponibles', SR.sore.error);
    SR.players = p.data.filter(pl => SR.sessions.some(se => srConcerned(se, pl)));
    SR.cells = SR.players.map(pl => SR.sessions.map(se => srCell(se, pl)));
    SR.remind = remind;
    SR.resp = null;   // réponses aux formulaires : lues à l'ouverture de la vue Réponses
    SR.cache.set(key, { at: Date.now(), ...Object.fromEntries(SR_FIELDS.map(f => [f, SR[f]])) });
    body.classList.remove('is-loading');
    renderSr();
  } catch (e) {
    console.error('Suivi RPE illisible', e);
    status.textContent = '';
    body.classList.remove('is-loading');
    body.innerHTML = `<div class="empty text-danger">${escapeHtml(['42P01', 'PGRST205'].includes(e?.code)
      ? 'Le RPE n’est pas encore installé : passez lmfc_v29.sql dans Supabase.' : e?.message || String(e))}</div>`;
  }
}

/* La séance concerne-t-elle ce joueur ? Chacun dans sa catégorie : son équipe, une invitation ou une réponse ; un joueur
   d'une autre équipe qui « joue aussi en » seulement s'il est noté présent à la séance (présent, retard…). L'« absent »
   de départ que la feuille de présence enregistre pour tout l'effectif ne le lie pas : sans cela il apparaissait à chaque
   séance de l'autre équipe (« en Espoirs · 6 » l'après-midi alors qu'il n'avait fait que le matin avec elle).
   Un match : la feuille décide dès qu'elle existe, comme player_match_rpe_ok (lmfc_v38.sql). */
function srConcerned(s, p) {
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

function renderSr() {
  srTeamBtn(); srOtherBtns();
  const team = (window.CLUB_TEAMS || []).find(t => t.id === SR.team), body = document.getElementById('srBody');
  if (SR.view === 'hist') { renderSrHist(body); return; }   // suivi-rpe-hist.js : ses propres données
  if (!SR.sessions.length) {
    document.getElementById('srStatus').textContent = team ? team.nom : '';
    body.innerHTML = `<div class="empty">${SR.scope === 'match' ? (SR.period ? 'Aucun match de cette équipe sur cette période.' : 'Aucun match joué pour cette équipe.')
      : SR.period ? 'Aucune séance de cette équipe sur cette période.' : 'Aucune séance passée pour cette équipe. Le RPE s’ouvre pour chaque séance posée au Calendrier, sans attendre le coach.'}</div>`;
    return;
  }
  document.getElementById('srStatus').textContent = [team?.nom, SR.period ? `du ${srShort(SR.period.from)} au ${srShort(SR.period.to)}` : (SR.scope === 'match' ? (SR.sessions.length > 1 ? `${SR.sessions.length} derniers matchs` : 'dernier match')
    : SR.sessions.length > 1 ? `${SR.sessions.length} dernières séances` : 'dernière séance')].filter(Boolean).join(' – ');
  if (SR.view === 'dash') { renderSrDash(body, SR.sessions, SR.players, SR.cells); return; }
  if (SR.view === 'resp') { renderSrResp(body); return; }   // suivi-rpe-resp.js
  if (SR.view === 'sore') { renderSrSore(body); return; }   // suivi-rpe-grid.js
  renderSrGrid(body);   // suivi-rpe-grid.js
}

async function srClick(e) {
  const seen = e.target.closest('[data-sore-seen]');
  if (seen) {
    seen.disabled = true;
    const { error } = await sb.rpc('soreness_alert_seen', { p_alert: Number(seen.dataset.soreSeen) });
    if (error) { seen.disabled = false; return toast(error.message, 'error'); }
    SR.sore.alerts = SR.sore.alerts.filter(a => a.id !== Number(seen.dataset.soreSeen));
    return renderSr();
  }
  const st = e.target.closest('[data-sore-team]');
  if (st) { SR.soreTeam = st.dataset.soreTeam ? Number(st.dataset.soreTeam) : null; return renderSr(); }   // courbatures : une équipe
  const bell = e.target.closest('[data-sr-bell]');
  if (bell) return srBellClick(bell);
  const b = e.target.closest('[data-sr]');
  if (!b) return;
  const [j, i] = b.dataset.sr.split(':').map(Number), s = SR.sessions[j], p = SR.players[i];
  // Même demi-journée ailleurs : enregistrer ici y retire l'autre réponse (rpe_set, lmfc_v61.sql).
  const elsewhere = srDups(s, p).length ? srDups(s, p) : srOthers(s, p).slice(0, 1);
  const note = elsewhere.length ? `Un seul RPE par demi-journée : ${elsewhere.map(x => `${x.other_label}${x.other_rpe != null ? ` (${x.other_rpe})` : ''}`).join(', ')}${
    elsewhere.some(x => x.other_rpe != null) ? ' sera retiré si vous enregistrez une valeur ici.' : ' : enregistrer ici fixe sa demi-journée sur cette séance.'}` : '';
  openRpeSheet({ session: { id: s.id, titre: s.titre, date: s.date_seance, heure: s.heure, match: s.match }, value: SR.rpe.get(srKey(s.key, p.id))?.rpe ?? null,
    player: { id: p.id, nom: playerFullName(p) }, note, onSaved: () => loadSr(true) });
}
