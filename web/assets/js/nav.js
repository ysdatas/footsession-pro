/* ============================================================
   LMFC Performance — nav.js
   Menu latéral commun à toutes les pages du staff :
     - rubriques filtrées selon le rôle (et pages interdites
       redirigées vers la page d'accueil du rôle) ;
     - ordre et rubriques masquées choisis par chaque utilisateur
       (profiles.prefs.nav, réglable dans Paramètres) ;
     - équipe de travail : celle du compte s'il est rattaché à une équipe
       (profiles.team_id, réglé par l'administrateur), sinon celle choisie
       dans le sélecteur (profiles.prefs.team_id).
   Appelé par requireAuth() une fois le profil chargé.
   ============================================================ */

const STAFF_ROLES = ['admin', 'coach'];            // travail terrain : séances, vidéos, tableau
const ALL_STAFF   = ['admin', 'coach', 'prepa'];   // + préparateur physique
const READER      = 'lecteur';                     // scout : consultation seule (lmfc_v22.sql)
const VIDEO_ANALYST = 'analyste';                  // interface coach, avec droits propres aux équipes attribuées
const COACH_INTERFACE = [...ALL_STAFF, VIDEO_ANALYST];
const COACH_TOOLS = [...STAFF_ROLES, VIDEO_ANALYST];
const REHAB = 'reathle';                           // préparateur réathlétisation : joueurs en lecture, statut « Blessé » (lmfc_v80.sql)

/* Paramètres n'est pas une rubrique : on y va par son nom, en bas du
   menu (renderUserMenu). */
const NAV_ITEMS = [
  { key: 'dashboard',   href: 'dashboard',      label: 'Accueil',           roles: COACH_INTERFACE },
  { key: 'sessions',    href: 'sessions',       label: 'Séances',           roles: COACH_INTERFACE },   // prépa et analyste : selon les droits de lecture
  { key: 'matches',     href: 'matchs',         label: 'Retours de match',  roles: COACH_INTERFACE },
  { key: 'rehab',       href: 'reathletisation', label: 'Réathlé',          roles: ['admin', REHAB] },   // statut « Blessé » (lmfc_v81.sql)
  { key: 'players',     href: 'players',        label: 'Joueurs',           roles: [...ALL_STAFF, VIDEO_ANALYST, READER, REHAB] },
  { key: 'calendar',    href: 'calendrier',     label: 'Calendrier',        roles: COACH_INTERFACE },   // après les 4 onglets du téléphone (lmfc_v28.sql)
  { key: 'messages',    href: 'messages',       label: 'Messages',          roles: [...COACH_INTERFACE, REHAB] },   // messagerie du club (lmfc_v92.sql), jamais le lecteur
  { key: 'rpe',         href: 'suivi-rpe',      label: 'Suivi RPE',         roles: COACH_INTERFACE },   // ressenti des joueurs (lmfc_v29.sql)
  { key: 'performance', href: 'comparaison',    label: 'Performance',       roles: [...ALL_STAFF, VIDEO_ANALYST, READER] },
  { key: 'videos',      href: 'videos',         label: 'Vidéos joueurs',    roles: [...STAFF_ROLES, VIDEO_ANALYST, READER] },
  { key: 'library',     href: 'bibliotheque',   label: 'Bibliothèque vidéo', roles: COACH_INTERFACE },   // lecture selon les droits accordés
  { key: 'schemas',     href: 'schemas',        label: 'Bibliothèque de schémas', roles: [...COACH_TOOLS, REHAB] },   // schémas enregistrés (session-templates.js) ; réathlé : ceux de salle (lmfc_v86.sql)
  { key: 'tactical',    href: 'tactical-board', label: 'Tableau tactique',  roles: [...COACH_TOOLS, REHAB] },   // réathlé : vue « Salle »
  { key: 'analytics',   href: 'analytics',      label: 'Bilan & Analytics', roles: COACH_TOOLS },
  { key: 'faq',         href: 'faq',            label: 'FAQ',               roles: [...ALL_STAFF, VIDEO_ANALYST, READER, REHAB] },
  { key: 'club',        href: 'club',           label: 'Mon club',          roles: ['admin'] },
  { key: 'notifications', href: 'notifications', label: 'Notifications',    roles: ['admin'] },   // lmfc_v16.sql
  { key: 'trash',       href: 'trash',          label: 'Corbeille',         roles: [...COACH_INTERFACE, REHAB] },   // réathlé : ses séances (lmfc_v84.sql)
];

/* Pages sans entrée de menu : rubrique qu'elles « allument ». */
const NAV_PARENT = { 'player': 'players', 'player-performance': 'players', 'session-edit': 'sessions', 'reathle-seance': 'rehab' };

function currentPageName() {
  return (window.location.pathname.split('/').pop() || '').replace(/\.html$/i, '') || 'index';
}

/* Rubriques visibles pour ce rôle, dans l'ordre choisi par l'utilisateur.
   Une rubrique ajoutée plus tard (absente de l'ordre enregistré) se place
   juste après celle qui la précède par défaut, au lieu de finir en bas. */
function orderedNavItems(role, prefs) {
  const order = prefs?.nav?.order || [];
  const hidden = new Set(prefs?.nav?.hidden || []);
  let prev = -1;
  const rank = (item, i) => { const r = order.indexOf(item.key); if (r >= 0) prev = r; return r >= 0 ? r : prev + (i + 1) / 1000; };
  return NAV_ITEMS
    .map((item, i) => ({ ...item, rank: rank(item, i), hidden: hidden.has(item.key) }))
    .filter(item => item.roles.includes(role))
    .sort((a, b) => a.rank - b.rank);
}

/* Faux si la page courante est interdite à ce rôle (redirection lancée
   vers sa page d'accueil : le tableau de bord, interdit au lecteur, le
   renverrait en boucle). */
function navGuard(profile) {
  const page = currentPageName();
  const key = NAV_PARENT[page] || NAV_ITEMS.find(i => i.href === page)?.key;
  const item = NAV_ITEMS.find(i => i.key === key);
  if (!item || item.roles.includes(profile.role)) return true;
  console.warn(`navGuard: page « ${page} » interdite au rôle ${profile.role}`);
  window.location.replace(roleHome(profile.role));   // auth.js
  return false;
}

/* Équipe de travail, ou null (= toutes les équipes). */
function currentTeamId() {
  return teamIdOf(window.CURRENT_PROFILE, window.CLUB_TEAMS || []);
}
function currentTeam() {
  return (window.CLUB_TEAMS || []).find(t => t.id === currentTeamId()) || null;
}
/* Filtre d'équipe d'une requête : l'équipe choisie ET les fiches sans
   équipe. Un joueur ou une séance pas encore rattaché ne doit jamais
   disparaître de l'écran parce qu'une équipe est sélectionnée. */
function byTeam(query, teamId = currentTeamId()) {
  return teamId ? query.or(`team_id.eq.${teamId},team_id.is.null`) : query;
}
/* Même filtre pour les joueurs, qui peuvent jouer dans plusieurs équipes
   (players.other_team_ids, lmfc_v7.sql). */
function byPlayerTeam(query, teamId = currentTeamId()) {
  return teamId ? query.or(`team_id.eq.${teamId},team_id.is.null,other_team_ids.cs.{${teamId}}`) : query;
}
/* Un joueur extérieur (lmfc_v54.sql) n'est d'aucun effectif : il n'entre que là où on l'inscrit. */
const playerInTeam = (p, teamId) => !p.exterieur && (!teamId || p.team_id === teamId || p.team_id == null || (p.other_team_ids || []).includes(teamId));
/* Séances communes à plusieurs équipes (sessions.other_team_ids, lmfc_v51.sql) :
   mêmes colonnes que les joueurs, donc même filtre. */
const bySessionTeam = byPlayerTeam;
const sessionTeamIds = (s) => [s?.team_id, ...(s?.other_team_ids || [])].filter(Boolean);
function teamName(id) {
  return (window.CLUB_TEAMS || []).find(t => t.id === id)?.nom || '';
}
/* « U15 + U14 » : l'équipe principale d'abord. */
const sessionTeamsLabel = (s) => sessionTeamIds(s).map(teamName).filter(Boolean).join(' + ');

/* Fusionne `patch` dans les préférences SANS écraser les autres clés
   (réglages du tableau tactique, menu, équipe…). */
async function savePrefsPatch(patch) {
  const { data, error } = await sb.from('profiles').select('prefs').eq('id', window.CURRENT_PROFILE.id).single();
  if (error) throw error;
  const prefs = { ...(data?.prefs || {}), ...patch };
  const { error: e2 } = await sb.from('profiles').update({ prefs }).eq('id', window.CURRENT_PROFILE.id);
  if (e2) throw e2;
  window.CURRENT_PROFILE.prefs = prefs;
  if (typeof writeAuthCache === 'function') writeAuthCache(window.CURRENT_PROFILE, window.CLUB_TEAMS);
  return prefs;
}

/* Lien de rubrique (menu) : la dernière page vue dans cette rubrique,
   fiche et onglet compris. Depuis la rubrique elle-même, on remonte
   à sa page principale (avec ses filtres). */
window.resolveNavHref = (key) => {
  const item = NAV_ITEMS.find(i => i.key === key);
  if (!item) return null;
  const root = pageOf(item.href);
  const pages = [root, ...Object.keys(NAV_PARENT).filter(p => NAV_PARENT[p] === key)];
  return (pages.includes(PAGE) ? lastUrl(root) : latestUrl(pages)) || item.href;
};

/* Équipes d'un compte (profiles.team_ids, lmfc_v14.sql ; avant : team_id),
   réglées par l'administrateur : vide = toutes. Le profil est passé en
   paramètre : au premier dessin du menu, le profil gardé en mémoire n'est
   pas encore window.CURRENT_PROFILE. */
const accountTeams = (profile, teams) => {
  const ids = (profile?.team_ids?.length ? profile.team_ids : [profile?.team_id]).map(Number).filter(Boolean);
  return teams.filter(t => ids.includes(t.id));
};
/* Une seule équipe : imposée. Plusieurs : le choix du menu parmi elles
   (la première par défaut), jamais « toutes » pour ne rien mélanger. */
const fixedTeamOf = (profile, teams) => { const a = accountTeams(profile, teams); return a.length === 1 ? a[0] : null; };
const teamIdOf = (profile, teams) => {
  const allowed = accountTeams(profile, teams);
  const pref = Number(profile?.prefs?.team_id);
  if ((allowed.length ? allowed : teams).some(t => t.id === pref)) return pref;
  return allowed[0]?.id ?? null;
};

function renderNav(profile, teams = window.CLUB_TEAMS || []) {
  const nav = document.querySelector('#sidebar .nav');
  if (!nav) return;
  // Téléphone : le menu est replié, le logo reste visible dans la barre du
  // haut (sauf sur le tableau tactique, plein écran).
  if (!document.querySelector('.m-appbar, .tb-page')) {
    document.body.insertAdjacentHTML('afterbegin',
      '<header class="m-appbar"><a class="m-brand" href="dashboard" aria-label="LMFC Performance — accueil"><img class="brand-crest" src="assets/img/lmfc-logo.png" alt="" width="30" height="30">LMFC&nbsp;<span class="brand-pro">Performance</span></a></header>');
  }
  // Le logo mène à l'accueil du rôle (le lecteur n'a pas de tableau de bord).
  // Pages du joueur : pas d'auth.js, rien à changer.
  const home = typeof roleHome === 'function' ? roleHome(profile.role) : 'dashboard';
  document.querySelectorAll('#sidebar .brand, .m-brand').forEach(a => { if (a.getAttribute('href') !== home) a.setAttribute('href', home); });
  const page = currentPageName();
  const activeKey = NAV_PARENT[page] || NAV_ITEMS.find(i => i.href === page)?.key;
  const html = orderedNavItems(profile.role, profile.prefs)
    .filter(item => !item.hidden)
    .map(item => `<a class="nav-item${item.key === activeKey ? ' active' : ''}" href="${item.href}" data-mem="${item.key}"${item.key === activeKey ? ' aria-current="page"' : ''}>`
      + `${navIc(item.key)}<span>${escapeHtml(item.label)}</span></a>`)
    .join('');
  // Redessiné seulement s'il a changé : le second passage (profil frais)
  // ne doit ni clignoter ni perdre la position de défilement.
  const changed = nav.innerHTML !== html;
  if (changed) nav.innerHTML = html;
  renderTeamSwitch(nav, profile, teams);
  renderUserMenu(profile);
  if (changed) restoreNavScroll(nav);   // après l'équipe et le bloc « moi », qui réduisent la hauteur du menu
  renderPageKicker(profile, teams);
  if (typeof renderContextBar === 'function') renderContextBar();   // nav-mobile.js
  if (typeof renderTabbar === 'function') renderTabbar(orderedNavItems(profile.role, profile.prefs).filter(i => !i.hidden), activeKey);   // nav-mobile.js
  if (profile === window.CURRENT_PROFILE || window.CURRENT_PROFILE?.id === profile.id) saveNavCache(profile, teams);
}

/* Sélecteur d'équipe, au-dessus du menu ; recréé seulement s'il change.
   Compte rattaché à une équipe : son nom, sans choix possible. */
function renderTeamSwitch(nav, profile, teams) {
  const current = teamIdOf(profile, teams), allowed = accountTeams(profile, teams), fixed = fixedTeamOf(profile, teams);
  const sig = JSON.stringify([teams, current, allowed.map(t => t.id)]);
  const old = document.getElementById('teamSwitch');
  if (old && old.dataset.sig === sig) return;
  old?.remove();
  if (!teams.length) return;
  if (fixed) {
    nav.before(el('div', { class: 'team-switch', id: 'teamSwitch', 'data-sig': sig }, el('span', {}, 'Équipe'),
      el('strong', { class: 'team-fixed', title: 'Équipe de votre compte (réglée par l’administrateur du club)' }, fixed.nom)));
    return;
  }
  const wrap = el('label', { class: 'team-switch', id: 'teamSwitch', 'data-sig': sig }, el('span', {}, 'Équipe'));
  const select = el('select', { 'aria-label': 'Équipe de travail' },
    allowed.length ? null : el('option', { value: '' }, 'Toutes les équipes'),
    (allowed.length ? allowed : teams).map(t => el('option', { value: t.id, selected: t.id === current ? 'selected' : null }, t.nom)));
  select.addEventListener('change', async () => {
    select.disabled = true;
    try {
      await savePrefsPatch({ team_id: select.value ? Number(select.value) : null });
      saveNavCache(window.CURRENT_PROFILE, teams);
      window.location.reload();
    } catch (e) { select.disabled = false; toast(e.message, 'error'); }
  });
  wrap.append(select);
  nav.before(wrap);
}

/* Où suis-je ? Club et équipe de travail, au-dessus du titre de chaque
   page (même ligne que la date de l'accueil). Une page qui montre une autre
   équipe que celle du menu (Suivi RPE) la donne dans body.dataset.team. */
function renderPageKicker(profile, teams = window.CLUB_TEAMS || []) {
  const head = document.querySelector('.page-head > div:first-child');
  if (!head) return;
  const team = teams.find(t => t.id === (Number(document.body.dataset.team) || teamIdOf(profile, teams)));
  const parts = [profile.clubs?.nom || 'Le Mans FC', team ? team.nom : (teams.length ? 'Toutes les équipes' : null)];
  const text = parts.filter(Boolean).map(escapeHtml).join(SEP);   // filet fin entre club et équipe
  const kicker = head.querySelector('.page-kicker');
  // Ligne réservée dans la page (page-kicker vide) : remplie sur place, rien ne bouge.
  if (kicker) { if (kicker.innerHTML !== text) kicker.innerHTML = text; kicker.removeAttribute('aria-hidden'); return; }
  head.insertAdjacentHTML('afterbegin', `<p class="page-kicker">${text}</p>`);
}

/* ---------- Menu instantané ----------
   Le menu dépend du profil (rôle, ordre choisi, équipes), lu sur le
   réseau : à chaque page il apparaissait après coup, et l'équipe et la
   ligne « club · équipe » poussaient la page vers le bas. On garde ce
   qu'il faut pour le dessiner dès la fin du chargement de la page
   (localStorage, même compte seulement) ; requireAuth le redessine avec
   le profil frais, sans rien changer à l'écran si rien n'a changé. */
const NAV_CACHE = 'lmfc-nav-cache';
function saveNavCache(profile, teams) {
  try {
    localStorage.setItem(NAV_CACHE, JSON.stringify({
      profile: { id: profile.id, nom: profile.nom, role: profile.role, team_id: profile.team_id ?? null, team_ids: profile.team_ids || [],
        prefs: { nav: profile.prefs?.nav, team_id: profile.prefs?.team_id ?? null }, clubs: { nom: profile.clubs?.nom } },
      teams: (teams || []).map(t => ({ id: t.id, nom: t.nom })),
    }));
  } catch { /* stockage indisponible : le menu attendra le réseau */ }
}
const clearNavCache = () => { try { localStorage.removeItem(NAV_CACHE); } catch { /* idem */ } };
function renderNavFromCache() {
  if (window.CURRENT_PROFILE || !document.querySelector('#sidebar .nav')) return;
  try {
    const c = JSON.parse(localStorage.getItem(NAV_CACHE) || 'null');
    const uid = JSON.parse(localStorage.getItem('footsession-auth') || 'null')?.user?.id;
    if (!c?.profile || c.profile.role === 'joueur' || !uid || c.profile.id !== uid) return;
    renderNav(c.profile, c.teams || []);
  } catch (e) { console.warn('Menu en mémoire illisible', e); }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderNavFromCache);
else renderNavFromCache();

/* La liste du menu garde sa position d'une page à l'autre ; la rubrique
   active reste visible quand le menu défile (petit écran). */
const NAV_SCROLL = 'lmfc-nav-scroll';
function restoreNavScroll(nav) {
  try { nav.scrollTop = Number(sessionStorage.getItem(NAV_SCROLL)) || 0; } catch { /* stockage indisponible */ }
  const a = nav.querySelector('.active');
  if (a && (a.offsetTop < nav.scrollTop || a.offsetTop + a.offsetHeight > nav.scrollTop + nav.clientHeight)) {
    nav.scrollTop = a.offsetTop - (nav.clientHeight - a.offsetHeight) / 2;
  }
}
window.addEventListener('pagehide', () => {
  const nav = document.querySelector('#sidebar .nav');
  try { if (nav) sessionStorage.setItem(NAV_SCROLL, String(Math.round(nav.scrollTop))); } catch { /* idem */ }
});

/* Bloc « moi » en bas du menu : nom, fonction, déconnexion. Un clic
   sur le nom propose un seul lien, Paramètres, où tout est regroupé. */
function fillUserBlock(name, role) {
  const box = document.querySelector('#sidebar .sidebar-user');
  if (!box) return null;
  const initials = name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  box.querySelector('.avatar') && (box.querySelector('.avatar').textContent = initials);
  box.querySelector('.su-name') && (box.querySelector('.su-name').textContent = name);
  box.querySelector('.su-role') && (box.querySelector('.su-role').textContent = role.toUpperCase());
  return box;
}

const SETTINGS_IC = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

function renderUserMenu(profile) {
  const box = fillUserBlock(profile.nom || 'Utilisateur', ROLE_LABELS[profile.role] || profile.role || '');
  if (!box || box.dataset.menu) return;
  box.dataset.menu = '1';
  const onSettings = currentPageName() === 'settings';
  const trigger = el('button', { type: 'button', class: `su-trigger${onSettings ? ' is-current' : ''}`,
    'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'userMenu', title: 'Paramètres' });
  ['.avatar', '.su-meta'].forEach(sel => { const n = box.querySelector(sel); if (n) trigger.append(n); });
  trigger.insertAdjacentHTML('beforeend', '<svg class="su-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>');
  box.prepend(trigger);

  const menu = el('div', { class: 'user-menu', id: 'userMenu', role: 'menu', hidden: 'hidden' });
  menu.innerHTML = `<a role="menuitem" href="settings">${SETTINGS_IC}Paramètres</a>`;
  box.append(menu);

  const setOpen = (open) => {
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('a').focus();
  };
  trigger.addEventListener('click', (e) => { e.stopPropagation(); setOpen(menu.hidden); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !box.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (!menu.hidden && e.key === 'Escape') { setOpen(false); trigger.focus(); }
  });
}
