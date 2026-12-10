/* ============================================================
   LMFC Performance — player-nav.js
   Espace joueur : la MÊME coque que le staff (nav.js, layout.css).
   - Ordinateur : barre latérale à gauche (blason, rubriques, « moi »
     en bas avec la déconnexion).
   - Téléphone : barre du haut avec le blason, menu repliable, et
     onglets en bas, à portée de pouce.
   Rubriques : Accueil · Calendrier · Performance · Vidéos · Objectifs.
   Les pages 100 % joueur portent <body data-shell="player"> : la
   coque s'affiche dès le chargement. La page Performance, partagée
   avec le staff, l'affiche seulement pour un compte joueur.
   Contient aussi la garde commune de ces pages (requirePlayer).
   Dépend de app.js (el, escapeHtml), nav-mobile.js (navIc) et nav.js (fillUserBlock).
   ============================================================ */

const PLAYER_NAV = [
  ['mon-espace', 'Accueil', 'Accueil', 'dashboard'],
  ['calendrier', 'Calendrier', 'Calendrier', 'calendar'],
  ['player-performance', 'Ma performance', 'Perf.', 'performance'],   // noms courts : ceux de la barre du staff (TAB_SHORT)
  ['mes-videos', 'Mes vidéos', 'Vidéos', 'videos'],
  ['mon-programme', 'Objectifs & préventions', 'Objectifs', 'target'],
];
/* Ma réathlé (lmfc_v84.sql) : dans le menu seulement si le joueur a des séances de réathlé
   (mémoire de l'appareil, relue une fois par onglet : rehabNavCheck) ; pas dans les onglets du bas. */
const REHAB_NAV = ['ma-reathle', 'Ma réathlé', 'Réathlé', 'rehab'], REHAB_FLAG = 'lmfc-rehab';
/* Messages (lmfc_v92.sql) : écrire au staff du club ; dans le menu, pas dans les onglets du bas. */
const MSG_NAV = ['mes-messages', 'Messages', 'Messages', 'messages'];
const rehabNavOn = () => { try { return localStorage.getItem(REHAB_FLAG) === '1'; } catch { return false; } };
// Icônes : celles du menu du staff (NAV_IC, nav-mobile.js), une seule collection.
const SIDEBAR_HTML = `
  <button class="sidebar-toggle" id="sidebarToggle" aria-label="Menu"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h14M3 10h14M3 14h14"/></svg></button>
  <aside class="sidebar" id="sidebar">
    <a class="brand" href="mon-espace" aria-label="LMFC Performance — accueil"><img class="brand-crest" src="assets/img/lmfc-logo.png" alt="" width="36" height="36"><span class="brand-name">LMFC <span class="brand-pro">Performance</span></span></a>
    <nav class="nav" aria-label="Espace joueur"></nav>
    <div class="sidebar-user">
      <div class="avatar" id="uAvatar">…</div>
      <div class="su-meta"><div class="su-name" id="uName">Mon espace</div><div class="su-role" id="uRole">JOUEUR</div></div>
      <a class="logout" href="#" id="logoutLink" title="Déconnexion" aria-label="Déconnexion"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H4v14h4M13 14l4-4-4-4M17 10H8"/></svg></a>
    </div>
  </aside>
  <div class="sidebar-backdrop" id="sidebarBackdrop"></div>`;

/* Rubrique du joueur : sa dernière adresse (la lecture d'une vidéo
   compte pour « Mes vidéos »). */
function playerNavHref(key) {
  if (!PLAYER_NAV.some(([k]) => k === key) && key !== REHAB_NAV[0] && key !== MSG_NAV[0]) return null;
  const pages = key === 'mes-videos' ? ['mes-videos', 'voir-video'] : [key];
  return (pages.includes(PAGE) ? lastUrl(key) : latestUrl(pages)) || key;
}

const playerSignOut = async () => {
  clearNavMemory();
  try { sessionStorage.removeItem(PLAYER_CACHE); sessionStorage.removeItem('lmfc-auth'); localStorage.removeItem(REHAB_FLAG); } catch { /* idem */ }
  await sb.auth.signOut();
  window.location.href = '/';
};

function renderPlayerShell() {
  if (document.body.classList.contains('pa-body')) return;
  let page = (location.pathname.split('/').pop() || '').replace(/\.html$/i, '');
  if (page === 'voir-video') page = 'mes-videos';
  document.body.classList.add('pa-body');
  window.resolveNavHref = playerNavHref;   // la page Performance charge aussi nav.js
  if (!document.getElementById('sidebar')) document.body.insertAdjacentHTML('afterbegin', SIDEBAR_HTML);
  const sidebar = document.getElementById('sidebar');
  sidebar.querySelector('.brand')?.setAttribute('href', 'mon-espace');
  sidebar.querySelector('.nav').setAttribute('aria-label', 'Espace joueur');
  sidebar.querySelector('.nav').innerHTML = [...PLAYER_NAV, MSG_NAV, ...(rehabNavOn() || page === REHAB_NAV[0] ? [REHAB_NAV] : [])].map(([key, long, , icon]) => {
    const on = key === page;
    return `<a class="nav-item${on ? ' active' : ''}" href="${key}" data-mem="${key}"${on ? ' aria-current="page"' : ''}>${navIc(icon)}<span>${long}</span></a>`;
  }).join('');
  if (!document.querySelector('.m-appbar')) {
    document.body.insertAdjacentHTML('afterbegin',
      '<header class="m-appbar"><a class="m-brand" href="mon-espace" aria-label="LMFC Performance — accueil"><img class="brand-crest" src="assets/img/lmfc-logo.png" alt="" width="30" height="30">LMFC&nbsp;<span class="brand-pro">Performance</span></a></header>');
  }
  if (typeof renderContextBar === 'function') renderContextBar();   // nav-mobile.js
  document.body.insertAdjacentHTML('beforeend',
    `<nav class="pa-tabbar" aria-label="Raccourcis">${PLAYER_NAV.map(([key, , short, icon]) => {
      const on = key === page;
      return `<a class="pa-tab${on ? ' is-active' : ''}" href="${key}" data-mem="${key}"${on ? ' aria-current="page"' : ''}>${navIc(icon)}<span>${short}</span></a>`;
    }).join('')}</nav>`);
  const out = document.getElementById('logoutLink');
  if (out && !out.dataset.bound) {
    out.dataset.bound = '1';
    out.addEventListener('click', (e) => { e.preventDefault(); playerSignOut(); });
  }
  bindSidebarToggle();
}
/* Ancien nom, encore appelé par la page Performance. */
const renderPlayerNav = renderPlayerShell;

/* Le bloc « moi » prend le nom du joueur une fois sa fiche connue. */
function setPlayerShellUser(player) {
  renderPlayerShell();
  fillUserBlock(`${player?.prenom || ''} ${player?.nom || ''}`.trim() || 'Joueur', 'Joueur');
}

/* Garde des pages du joueur : connecté, compte joueur, fiche liée.
   Un compte staff est renvoyé vers son espace. Renvoie la fiche
   du joueur (select *) ou null (redirection en cours). */
const PLAYER_CACHE = 'lmfc-player';   // profil et fiche de la page précédente (par onglet)
async function requirePlayer() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { window.location.href = '/'; return null; }
  window.CURRENT_USER = session.user;
  const uid = session.user.id;
  // Profil et fiche ensemble (avant : l'un après l'autre).
  const load = () => Promise.all([
    sb.from('profiles').select('role, club_id, clubs(nom, color)').eq('id', uid).maybeSingle(),
    sb.from('players').select('*').eq('auth_user_id', uid).maybeSingle(),
  ]);
  let cached = null;
  try { cached = JSON.parse(sessionStorage.getItem(PLAYER_CACHE) || 'null'); } catch { /* stockage indisponible */ }
  if (cached?.uid !== uid) cached = null;
  let profile, player;
  if (cached) {
    // La page démarre sans attendre ; relu en fond, le moindre changement recharge la page.
    ({ profile, player } = cached);
    load().then(([p, pl]) => {
      if (p.error || pl.error) return console.warn('Espace joueur non relu (réseau)', (p.error || pl.error).message);
      const next = { uid, profile: p.data, player: pl.data };
      try { sessionStorage.setItem(PLAYER_CACHE, JSON.stringify(next)); } catch { /* idem */ }
      if (JSON.stringify(next) !== JSON.stringify(cached)) window.location.reload();
    }).catch(e => console.warn('Espace joueur non relu (réseau)', e));
  } else {
    const [p, pl] = await load();
    if (pl.error) throw pl.error;
    profile = p.data; player = pl.data;
    if (profile?.role === 'joueur' && player) {
      try { sessionStorage.setItem(PLAYER_CACHE, JSON.stringify({ uid, profile, player })); } catch { /* idem */ }
    }
  }
  // Avec ou sans mémoire, les derniers scripts de la page doivent être chargés
  // avant qu'elle reprenne la main (réseau lent : la fiche peut arriver avant eux).
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  if (profile && profile.role !== 'joueur') {
    window.location.replace(profile.club_id ? 'dashboard' : 'onboarding');
    return null;
  }
  if (!player) { window.location.href = '/'; return null; }
  window.PLAYER_CLUB = profile?.clubs?.nom || '';
  if (typeof applyClubColor === 'function' && profile?.clubs) applyClubColor(profile.clubs.color);
  setPlayerShellUser(player);
  rehabNavCheck();
  return player;
}

/* Une fois par onglet : a-t-il des séances de réathlé (30 derniers jours et à venir) ou des messages
   du staff (lmfc_v87.sql) ? Le menu suit. */
async function rehabNavCheck() {
  try { if (sessionStorage.getItem(`${REHAB_FLAG}-vu`)) return; sessionStorage.setItem(`${REHAB_FLAG}-vu`, '1'); } catch { return; }
  const from = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const [{ data, error }, msg] = await Promise.all([sb.rpc('my_rehab_sessions', { p_from: from }),
    sb.from('rehab_messages').select('id').limit(1)]);
  if (error) { if (error.code !== 'PGRST202') console.warn('Ma réathlé : séances illisibles', error.message); return; }
  rehabNavSet(!!data?.length || !!msg.data?.length);
}
function rehabNavSet(on) {
  try { if (on) localStorage.setItem(REHAB_FLAG, '1'); else localStorage.removeItem(REHAB_FLAG); } catch { /* sans stockage */ }
  const nav = document.querySelector('#sidebar .nav'), item = nav?.querySelector(`[data-mem="${REHAB_NAV[0]}"]`);
  if (on && nav && !item) nav.insertAdjacentHTML('beforeend', `<a class="nav-item" href="${REHAB_NAV[0]}" data-mem="${REHAB_NAV[0]}">${navIc(REHAB_NAV[3])}<span>${REHAB_NAV[1]}</span></a>`);
  if (!on && item && !item.classList.contains('active')) item.remove();
}

if (document.body?.dataset.shell === 'player') renderPlayerShell();
