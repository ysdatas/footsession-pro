/* ============================================================
   LMFC Performance — app.js
   Initialisation globale : helpers DOM, toasts, modales,
   bascule de la barre latérale.
   ============================================================ */

/* ---------- Helpers DOM ---------- */
const $  = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

/* Construit une URL relative à la racine de l'app (pages à la racine). */
function baseUrl(path) {
  const parts = window.location.pathname.split('/');
  parts[parts.length - 1] = path;
  return parts.join('/');
}

/* ---------- Bibliothèques chargées à la demande ----------
   Version figée et intégrité vérifiée (SRI) ; une seule insertion même
   si plusieurs appels arrivent ensemble. `global` : l'objet attendu. */
const LIBS = {
  jspdf: ['https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', 'sha384-JcnsjUPPylna1s1fvi1u12X5qjY5OL56iySh75FdtrwhO/SWXgMjoVqcKyIIWOLk', 'jspdf'],
  pdflib: ['https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js', 'sha512-z8IYLHO8bTgFqj+yrPyIJnzBDf7DDhWwiEsk4sY+Oe6J2M+WQequeGS7qioI5vT6rXgVRb4K1UVQC5ER7MKzKQ==', 'PDFLib'],
  xlsx: ['https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw', 'XLSX'],
};
const scriptsLoading = new Map();
function loadScriptOnce(src, integrity, global) {
  if (window[global]) return Promise.resolve();
  if (!scriptsLoading.has(src)) scriptsLoading.set(src, new Promise((resolve, reject) => {
    const s = document.createElement('script');
    Object.assign(s, { src, integrity, crossOrigin: 'anonymous' });
    s.onload = () => (window[global] ? resolve() : reject(new Error(`${global} absent`)));
    s.onerror = () => { scriptsLoading.delete(src); s.remove(); reject(new Error('Module indisponible : vérifiez la connexion puis réessayez.')); };
    document.head.append(s);
  }));
  return scriptsLoading.get(src);
}
const loadLib = (name) => loadScriptOnce(...LIBS[name]);

/* ---------- Liens signés du stockage (photos, logos, schémas, images des notes) ----------
   Un lien signé change à chaque demande : le navigateur ne peut alors rien
   reprendre de son cache et retélécharge l'image (trafic sortant Supabase).
   Ici un lien vit 24 h et se garde 23 h dans le navigateur (localStorage,
   partagé entre onglets, vidé à la déconnexion) : même adresse, même image
   en cache. Les liens manquants partent en une seule requête.
   Renvoie Map(chemin → lien). */
const SIGNED_MEMO = 'lmfc-signed', SIGNED_TTL = 86400, SIGNED_KEEP = 23 * 3600 * 1000;
async function signedUrls(bucket, paths) {
  const now = Date.now(), out = new Map(), missing = [];
  let memo = {};
  try { memo = JSON.parse(localStorage.getItem(SIGNED_MEMO) || '{}'); } catch { /* mémoire illisible : on redemande */ }
  [...new Set(paths.filter(Boolean))].forEach(p => {
    const m = memo[`${bucket}/${p}`];
    if (m && m.exp > now) out.set(p, m.url); else missing.push(p);
  });
  if (!missing.length) return out;
  const { data, error } = await sb.storage.from(bucket).createSignedUrls(missing, SIGNED_TTL);
  if (error) console.warn('Liens du stockage indisponibles', bucket, error.message);
  (data || []).forEach(d => { if (d.signedUrl) { out.set(d.path, d.signedUrl); memo[`${bucket}/${d.path}`] = { url: d.signedUrl, exp: now + SIGNED_KEEP }; } });
  try {
    localStorage.setItem(SIGNED_MEMO, JSON.stringify(Object.fromEntries(Object.entries(memo).filter(([, m]) => m.exp > now))));
  } catch { /* stockage plein ou bloqué : pas de mémoire, rien de grave */ }
  return out;
}

/* ---------- Toasts ---------- */
/* Image envoyée (notes, image d'un procédé) : réduite à 1600 px de côté
   (une photo de téléphone passe de 4 Mo à ~300 Ko). PNG gardé pour la
   transparence ; le reste en JPEG. En cas d'échec (format exotique), le
   fichier part tel quel. */
async function shrinkImage(file, max = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 600 * 1024) { bmp.close?.(); return file; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise(res => c.toBlob(res, type, 0.86));
    return blob && blob.size < file.size ? new File([blob], file.name, { type }) : file;
  } catch (e) {
    console.warn('Image envoyée sans réduction', e);
    return file;
  }
}

/* Séparateur entre deux informations d'une même ligne : un filet fin tracé en CSS (.sep), à la place du « · ».
   Dans un texte brut (option, titre, message) on met un tiret « – » à la main. */
const SEP = '<i class="sep" aria-hidden="true"></i>';

/* Remplace le contenu d'une zone sans que la page bouge (tri, filtre) : hauteur tenue le temps
   du remplacement, défilement de la page et des tableaux larges conservé. */
function swapKeepView(zone, html) {
  const wraps = '.cmp-table-wrap, .mh-wrap', y = window.scrollY, x = [...zone.querySelectorAll(wraps)].map(w => w.scrollLeft);
  zone.style.minHeight = `${zone.offsetHeight}px`;
  zone.innerHTML = html;
  zone.querySelectorAll(wraps).forEach((w, i) => { w.scrollLeft = x[i] || 0; });
  window.scrollTo(window.scrollX, y);
  requestAnimationFrame(() => { zone.style.minHeight = ''; });
}

function toast(message, type = '') {
  let stack = document.getElementById('toast-stack');
  if (!stack) {
    stack = el('div', { id: 'toast-stack' });
    document.body.append(stack);
  }
  const t = el('div', { class: 'toast ' + type }, message);
  stack.append(t);
  setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 250); }, 3200);
}

/* ---------- Modales ---------- */
function openModal(id)  { document.getElementById(id)?.classList.add('open'); }
function closeModal(id) { document.getElementById(id)?.classList.remove('open'); }

/* Confirmation et saisie dans la page : remplacent confirm() et prompt() du
   navigateur (fenêtre grise, sans le style du site). Le message se lit comme
   avant : la 1re phrase en titre, le reste en texte. Suppression, retrait ou
   départ : bouton rouge, et le focus part sur « Annuler ».
   confirmDialog(message, { ok, cancel }) → true / false
   promptDialog(message, valeur) → texte, ou null si abandonné
   inputAttrs : autres attributs du champ ({ type: 'date', min, max }). */
function askDialog(message, { input = null, ok = '', cancel = 'Annuler', inputAttrs = {} } = {}) {
  const [p0, ...rest] = String(message).split(/\n\s*\n/);
  const cut = input === null ? p0.search(/\?\s+\S/) : -1;
  const title = cut < 0 ? p0 : p0.slice(0, cut + 1);
  const body = [cut < 0 ? '' : p0.slice(cut + 1).trim(), ...rest].filter(Boolean).join('\n\n');
  const danger = /^(supprimer|retirer|tout effacer|quitter|remplacer)/i.test(title);
  ok = ok || title.match(/^(supprimer|retirer|désactiver|arrêter|fusionner|envoyer|remplacer|rattacher|réunir|modifier|quitter|tout effacer)/i)?.[0].replace(/^./, c => c.toUpperCase()) || 'Confirmer';
  return new Promise((resolve) => {
    const back = document.activeElement;
    const field = input === null ? null : el('input', { type: 'text', value: input, 'aria-label': title, ...inputAttrs });
    const no = el('button', { type: 'button', class: 'btn' }, cancel);
    const yes = el('button', { type: 'button', class: 'btn ' + (danger ? 'btn-danger-fill' : 'btn-primary') }, ok);
    const box = el('div', { class: 'modal-backdrop open dlg', 'data-busy': '' },   // data-busy : le clic sur le voile est géré ici
      el('div', { class: 'modal dlg-box', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
        el('h2', { class: 'as-h3' }, title),
        body && el('p', { class: 'dlg-body' }, body),
        field,
        el('div', { class: 'modal-actions' }, no, yes)));
    const done = (v) => { box.remove(); back?.focus?.(); resolve(v); };
    yes.addEventListener('click', () => done(field ? field.value : true));
    no.addEventListener('click', () => done(field ? null : false));
    box.addEventListener('click', (e) => { if (e.target === box) no.click(); });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();   // les raccourcis de la page (tableau tactique…) restent à l'écart
      if (e.key === 'Escape') no.click();
      else if (e.key === 'Enter' && e.target === field) { e.preventDefault(); yes.click(); }
      else if (e.key === 'Tab') {   // le focus reste dans la fenêtre
        const f = [...box.querySelectorAll('input, button')], i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    });
    document.body.append(box);
    (field || (danger ? no : yes)).focus(); field?.select();
  });
}
function confirmDialog(message, opts) { return askDialog(message, opts); }
function promptDialog(message, value = '') { return askDialog(message, { input: value, ok: 'Valider' }); }

document.addEventListener('click', (e) => {
  // data-busy : une opération en cours (un envoi) garde la fenêtre ouverte.
  if (e.target.classList?.contains('modal-backdrop') && !e.target.hasAttribute('data-busy')) e.target.classList.remove('open');
  const closer = e.target.closest?.('[data-close]');
  if (closer) closeModal(closer.dataset.close);
  const x = e.target.closest?.('.modal-x');
  const box = x?.closest('.modal-backdrop');
  if (box && !box.hasAttribute('data-busy')) box.classList.remove('open');
});
/* Croix de fermeture en haut à droite de chaque fenêtre (sauf data-no-x : un
   choix est attendu). Posée une fois, au chargement de la page. */
function addModalCloseButtons() {
  $$('.modal-backdrop:not([data-no-x]) > .modal').forEach(m => {
    if (m.querySelector(':scope > .modal-x')) return;
    m.insertAdjacentHTML('afterbegin', '<button type="button" class="modal-x" aria-label="Fermer"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>');
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addModalCloseButtons);
else addModalCloseButtons();
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $$('.modal-backdrop.open:not([data-busy])').forEach(m => m.classList.remove('open'));
});

/* ---------- Format ---------- */
const fmtDate = (d) => {
  if (!d) return '';
  const date = new Date(d + 'T00:00:00');
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
};
/* Jour « AAAA-MM-JJ » à l'heure de l'appareil. toISOString() donne le jour UTC :
   entre minuit et 1 h (2 h l'été), c'est encore la veille. */
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = (days = 0) => { const d = new Date(); d.setDate(d.getDate() + days); return isoLocal(d); };
/* Majuscule initiale (« juil. 2024 » → « Juil. 2024 »). */
/* Fonction pas encore activée en base : un message simple pour l'utilisateur,
   le détail technique dans la console (pour l'administrateur technique). */
const UPDATE_NEEDED = 'Cette fonction n’est pas encore disponible : prévenez l’administrateur du club.';
const updateNeeded = (detail) => { console.warn('Base à mettre à jour :', detail); return UPDATE_NEEDED; };

/* Nom d'un joueur, « Prénom NOM » : la seule mise en forme, partagée par les pages. */
const playerFullName = (p) => `${p?.prenom || ''} ${p?.nom || ''}`.trim() || 'Joueur';
/* Relance du staff ouverte (lmfc_v59.sql) : la notification ouvre la page avec « &rappel=… » ;
   la base note l'ouverture (remind_opened, ses relances seulement) et le paramètre disparaît de l'adresse. */
function markReminderOpened() {
  const id = Number(takeUrlParam('rappel'));
  if (!id) return;
  sb.rpc('remind_opened', { p_id: id }).then(({ error }) => { if (error) console.warn('Lecture de la relance non notée', error.message); });
}
/* Recherche sans casse ni accents : « eloDie » trouve « Élodie », « kante » trouve « KANTÉ ». */
const searchKey = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/* Nom d'un joueur qui ouvre sa fiche (clic simple ; Ctrl/Cmd : nouvel onglet). retour : la page
   où revenir (« matchs?id=54 ») : le bouton de retour de la fiche y ramène (player-performance-page.js). */
const playerHref = (id, retour = '') => `player-performance?id=${id}${retour ? `&retour=${encodeURIComponent(retour)}` : ''}`;
const playerLink = (id, text, extra = '', retour = '') => `<a class="player-link" href="${playerHref(id, retour)}"${extra}>${escapeHtml(text)}</a>`;
const capFirst = (s) => { const t = String(s ?? ''); return t.charAt(0).toUpperCase() + t.slice(1); };
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Glisser-déposer pour réordonner une liste ----------
   Les enfants directs de `list` se réordonnent au doigt comme à la
   souris (Pointer Events) : on attrape la poignée [data-drag] (ou,
   à la souris, la ligne entière hors boutons et champs), on glisse,
   on lâche. Au clavier : flèches haut / bas sur la poignée.
   onChange() est appelé une fois le déplacement terminé ; le clic
   qui suit un glissement est ignoré (pas de case cochée par erreur). */
function makeSortable(list, { onChange } = {}) {
  let row = null, pid = null, startY = 0, active = false, justDragged = false;
  const rowOf = (t) => [...list.children].find(c => c.contains(t));
  list.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    const handle = e.target.closest('[data-drag]');
    const mouseRow = e.pointerType === 'mouse' && !e.target.closest('input, button, select, textarea, a, [contenteditable]');
    if (!handle && !mouseRow) return;
    row = rowOf(e.target); pid = e.pointerId; startY = e.clientY; active = false;
    if (handle) e.preventDefault();
  });
  list.addEventListener('pointermove', (e) => {
    if (!row || e.pointerId !== pid) return;
    if (!active) {
      if (Math.abs(e.clientY - startY) < 5) return;
      active = true;
      row.classList.add('is-dragging'); list.classList.add('is-sorting');
      try { list.setPointerCapture(pid); } catch (err) { console.warn('Capture du pointeur impossible', err); }
    }
    e.preventDefault();
    const y = e.clientY;
    const before = [...list.children].find(c => c !== row && y < c.getBoundingClientRect().top + c.offsetHeight / 2);
    if (before) { if (row.nextElementSibling !== before) list.insertBefore(row, before); }
    else if (list.lastElementChild !== row) list.append(row);
    if (y < 70) window.scrollBy(0, -12); else if (y > window.innerHeight - 70) window.scrollBy(0, 12);
  });
  const end = (e) => {
    if (!row || e.pointerId !== pid) return;
    const moved = active;
    row.classList.remove('is-dragging'); list.classList.remove('is-sorting');
    row = null; active = false;
    if (!moved) return;
    justDragged = true; setTimeout(() => { justDragged = false; }, 0);
    onChange?.();
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
  list.addEventListener('click', (e) => { if (justDragged) { e.preventDefault(); e.stopPropagation(); } }, true);
  list.addEventListener('keydown', (e) => {
    const handle = e.target.closest('[data-drag]');
    if (!handle || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const r = rowOf(handle), sib = e.key === 'ArrowUp' ? r.previousElementSibling : r.nextElementSibling;
    if (!sib) return;
    if (e.key === 'ArrowUp') sib.before(r); else sib.after(r);
    handle.focus();
    onChange?.();
  });
}
const dragHandle = (label) => `<span class="drag-handle" data-drag tabindex="0" role="button" aria-label="Déplacer ${escapeHtml(label)} (flèches haut et bas)" title="Glisser pour déplacer"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="5.5" cy="3.5" r="1.4"/><circle cx="10.5" cy="3.5" r="1.4"/><circle cx="5.5" cy="8" r="1.4"/><circle cx="10.5" cy="8" r="1.4"/><circle cx="5.5" cy="12.5" r="1.4"/><circle cx="10.5" cy="12.5" r="1.4"/></svg></span>`;

/* ---------- Barre latérale mobile ----------
   Appelée au chargement, et par la coque joueur quand elle insère son
   menu plus tard (player-nav.js). Ne lie qu'une fois. */
function bindSidebarToggle() {
  const toggle   = document.getElementById('sidebarToggle');
  const sidebar  = document.getElementById('sidebar');
  if (!toggle || !sidebar || toggle.dataset.bound) return;
  toggle.dataset.bound = '1';
  // Voile derrière le menu ouvert : un tap à côté le referme.
  let backdrop = document.getElementById('sidebarBackdrop');
  if (!backdrop) {
    backdrop = el('div', { class: 'sidebar-backdrop', id: 'sidebarBackdrop' });
    sidebar.after(backdrop);
  }
  const setOpen  = (open) => {
    sidebar.classList.toggle('open', open);
    backdrop.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.setAttribute('aria-controls', 'sidebar');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.addEventListener('click', () => setOpen(!sidebar.classList.contains('open')));
  backdrop.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sidebar.classList.contains('open')) setOpen(false); });
}
document.addEventListener('DOMContentLoaded', bindSidebarToggle);

/* ---------- Couleurs : pastilles au lieu du sélecteur système ----------
   Chaque <input type="color"> devient une rangée de pastilles (palette
   commune à toute l'app) + une pastille « autre couleur » qui ouvre le
   sélecteur du système. L'input reste la source de vérité : les pages
   continuent d'écouter ses événements input/change et de lire .value. */
const COLOR_PALETTE = ['#C9A84C', '#E03131', '#F76707', '#FAB005', '#2F9E44', '#1098AD', '#1F6FEB', '#7048E8', '#F1F3F5', '#212529'];
const COLOR_NAMES = ['Or', 'Rouge', 'Orange', 'Jaune', 'Vert', 'Turquoise', 'Bleu', 'Violet', 'Blanc', 'Noir'];
const CLUB_PALETTE = [['#E8B20E', 'Or LMFC'], ['#C8102E', 'Rouge LMFC'], ['#F76707', 'Orange'], ['#2F9E44', 'Vert'],
  ['#1098AD', 'Turquoise'], ['#1F6FEB', 'Bleu'], ['#7048E8', 'Violet'], ['#F1F3F5', 'Blanc']];

function enhanceColorInputs(root = document) {
  $$('input[type="color"]:not([data-enhanced])', root).forEach(input => {
    input.dataset.enhanced = '1';
    const wrap = el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': input.getAttribute('aria-label') || input.title || 'Couleur' });
    input.replaceWith(wrap);
    const set = (c) => {
      input.value = c;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    // data-palette="compact" : les couleurs essentielles, pour les barres flottantes ;
    // data-palette="club" : l'or et le rouge du blason en tête (couleur du club).
    const club = input.dataset.palette === 'club';
    const colors = club ? CLUB_PALETTE.map(([c]) => c) : COLOR_PALETTE;
    const names = club ? CLUB_PALETTE.map(([, n]) => n) : COLOR_NAMES;
    const keep = input.dataset.palette === 'compact' ? [1, 3, 4, 6, 8, 9] : colors.map((_, i) => i);
    colors.forEach((c, i) => keep.includes(i) && wrap.append(el('button', {
      type: 'button', class: 'sw', role: 'radio', title: names[i], 'aria-label': names[i],
      style: `background:${c}`, dataset: { color: c.toLowerCase() }, onclick: () => set(c),
    })));
    const custom = el('button', { type: 'button', class: 'sw sw-custom', role: 'radio', title: 'Autre couleur', 'aria-label': 'Autre couleur',
      onclick: () => (input.showPicker ? input.showPicker() : input.click()) });
    wrap.append(custom, input);

    const sync = () => {
      const v = String(input.value || '').toLowerCase();
      let known = false;
      wrap.querySelectorAll('.sw[data-color]').forEach(b => {
        const on = b.dataset.color === v; known ||= on;
        b.setAttribute('aria-checked', String(on));
      });
      custom.setAttribute('aria-checked', String(!known));
      custom.style.setProperty('--custom', known ? 'transparent' : v);
      wrap.querySelectorAll('button').forEach(b => { b.disabled = input.disabled; });
    };
    // Une valeur posée par le code (input.value = …) met aussi les pastilles à jour.
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(input, 'value', { get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); } });
    new MutationObserver(sync).observe(input, { attributes: true, attributeFilter: ['disabled'] });
    input.addEventListener('input', sync);
    sync();
  });
}
enhanceColorInputs();

/* ---------- Mémoire de navigation ----------
   On revient là où on était. Chaque page retient sa dernière adresse
   (fiche, onglet : ?id=, ?tab=…), ses champs marqués data-remember
   (recherche, filtres) et sa position dans la page. Le menu ouvre la
   dernière page vue de chaque rubrique ; les liens data-back
   (« ← Joueurs ») la dernière adresse de leur page. Mémoire de
   l'onglet du navigateur (sessionStorage), vidée à la déconnexion.
   États temporaires seulement (lot 4.2) : rien d'enregistré en base n'y est.
     - Après NAV_IDLE sans activité, la mémoire repart de zéro : rubriques,
       filtres et fiches d'avant ne reviennent plus.
     - Une fenêtre ou une action ouverte par un lien (matchs?id=54) ne passe
       pas par la mémoire : takeUrlParam la retire de l'adresse dès qu'elle
       est lue ; ni le menu, ni un retour, ni un rechargement ne la rouvrent.
     - Le menu ne ramène pas aux éditeurs (NAV_NO_RETURN : séance, tableau
       tactique), seulement à leur liste : une ancienne séance ne se rouvre
       pas d'elle-même. */
const NAV_MEM = 'lmfc-nav';
const NAV_IDLE = 60 * 60 * 1000;   // 1 h sans clic ni touche : nouvelle navigation
const NAV_NO_RETURN = new Set(['session-edit', 'tactical-board']);
const memRead = () => {
  try {
    const m = JSON.parse(sessionStorage.getItem(NAV_MEM)) || {};
    if (m.seen && Date.now() - m.seen > NAV_IDLE) { sessionStorage.removeItem(NAV_MEM); return {}; }
    return m;
  } catch { return {}; }
};
const memWrite = (m) => { try { sessionStorage.setItem(NAV_MEM, JSON.stringify({ ...m, seen: Date.now() })); } catch { /* stockage bloqué : pas de mémoire */ } };
/* Activité (clic, touche) : la mémoire reste valable ; au plus une écriture par minute. */
let navSeenAt = 0;
['pointerdown', 'keydown'].forEach(t => addEventListener(t, () => {
  if (Date.now() - navSeenAt < 60000) return;
  navSeenAt = Date.now();
  memWrite(memRead());
}, { passive: true, capture: true }));
/* Paramètre d'adresse à usage unique : lu, puis retiré de l'adresse (et donc de la mémoire). */
function takeUrlParam(name) {
  const u = new URL(location.href), v = u.searchParams.get(name);
  if (v === null) return null;
  u.searchParams.delete(name);
  history.replaceState(history.state, '', `${u.pathname}${u.search}${u.hash}`);
  return v;
}
const pageOf = (href) => (String(href).split(/[?#]/)[0].split('/').pop() || 'index').replace(/\.html$/i, '') || 'index';
const PAGE = pageOf(location.pathname);
const hereUrl = () => `${location.pathname.split('/').pop() || '/'}${location.search}${location.hash}`;

function pageState() { return memRead().state?.[PAGE] || {}; }
function savePageState(patch) {
  const m = memRead();
  m.state = { ...m.state, [PAGE]: { ...m.state?.[PAGE], ...patch } };
  memWrite(m);
}
function rememberUrl() {
  if (NAV_NO_RETURN.has(PAGE)) return;   // éditeur : le menu ramène à sa liste
  const m = memRead();
  m.url = { ...m.url, [PAGE]: { u: hereUrl(), t: Date.now() } };
  memWrite(m);
}
/* Dernière adresse connue d'une page (ou null), et la plus récente
   d'une liste de pages (une rubrique et ses pages filles). */
const lastUrl = (page) => (NAV_NO_RETURN.has(page) ? null : memRead().url?.[page]?.u || null);
function latestUrl(pages) {
  const urls = memRead().url || {};
  const best = pages.filter(p => !NAV_NO_RETURN.has(p)).map(p => urls[p]).filter(Boolean).sort((a, b) => b.t - a.t)[0];
  return best?.u || null;
}
function clearNavMemory() { try { sessionStorage.removeItem(NAV_MEM); } catch { /* rien à vider */ } }

/* Page préparée d'avance par le navigateur (lien survolé, voir plus bas) :
   ce qui ne doit arriver qu'à l'affichage réel attend son activation. */
const whenShown = (fn) => (document.prerendering
  ? document.addEventListener('prerenderingchange', () => fn(), { once: true }) : fn());

['pushState', 'replaceState'].forEach(fn => {
  const orig = history[fn].bind(history);
  history[fn] = (...args) => { const r = orig(...args); rememberUrl(); return r; };
});
whenShown(rememberUrl);

/* Champs data-remember : valeur reprise au retour. Une liste remplie
   plus tard (options chargées) se rappelle avec restoreRemembered(). */
function restoreRemembered(root = document) {
  const fields = pageState().fields || {};
  $$('[data-remember]', root).forEach(c => {
    if (!c.id || !(c.id in fields)) return;
    const v = fields[c.id];
    if (c.type === 'checkbox') c.checked = !!v;
    else if (c.tagName !== 'SELECT' || [...c.options].some(o => o.value === v)) c.value = v;
  });
}
const saveField = (e) => {
  const c = e.target.closest?.('[data-remember]');
  if (!c?.id) return;
  savePageState({ fields: { ...pageState().fields, [c.id]: c.type === 'checkbox' ? c.checked : c.value } });
};
document.addEventListener('input', saveField);
document.addEventListener('change', saveField);
/* Questions ouvertes d'une liste <details> (FAQ) : [data-remember-open]. */
document.addEventListener('toggle', (e) => {
  const box = e.target.closest?.('[data-remember-open]');
  if (!box || e.target.tagName !== 'DETAILS') return;
  savePageState({ open: $$('details', box).flatMap((d, i) => (d.open ? [i] : [])) });
}, true);
function restoreOpenDetails() {
  const open = pageState().open || [];
  $$('[data-remember-open]').forEach(box => $$('details', box).forEach((d, i) => { if (open.includes(i)) d.open = true; }));
}
restoreRemembered();
restoreOpenDetails();

/* Position dans la page : retenue en partant, reprise quand on revient
   par le menu ou un lien de retour (le contenu arrive en différé : on
   attend qu'il soit assez haut, 4 s au plus, sans lutter contre un
   défilement de l'utilisateur). */
addEventListener('pagehide', () => {
  const m = memRead();
  m.scroll = { ...m.scroll, [hereUrl()]: Math.round(scrollY) };
  const keys = Object.keys(m.scroll);
  if (keys.length > 40) keys.slice(0, keys.length - 40).forEach(k => delete m.scroll[k]);
  memWrite(m);
});
whenShown(() => {
  const m = memRead();
  if (m.restore !== hereUrl()) return;
  delete m.restore; memWrite(m);
  const y = m.scroll?.[hereUrl()];
  if (!y) return;
  const until = Date.now() + 4000;
  let stop = false;
  const cancel = () => { stop = true; };
  ['wheel', 'touchstart', 'keydown'].forEach(t => addEventListener(t, cancel, { once: true, passive: true }));
  const tick = () => {
    if (stop) return;
    if (document.documentElement.scrollHeight - innerHeight >= y) return scrollTo(0, y);
    if (Date.now() < until) setTimeout(tick, 60);
  };
  setTimeout(tick, 0);
});

/* Liens à mémoire : data-mem="rubrique" (menu, résolu par
   window.resolveNavHref) ou data-back (dernière adresse de la page
   visée). Clic du milieu ou Cmd/Ctrl : lien normal. */
/* Le vrai lien est posé dès le survol (ou le toucher) : la page préparée
   d'avance est bien celle qui s'ouvrira. */
const resolveMemLink = (a) => (a.dataset.mem ? window.resolveNavHref?.(a.dataset.mem) : lastUrl(pageOf(a.getAttribute('href'))));
['pointerover', 'focusin', 'touchstart'].forEach(t => document.addEventListener(t, (e) => {
  const a = e.target.closest?.('a[data-mem], a[data-back]');
  const url = a && resolveMemLink(a);
  if (url && a.getAttribute('href') !== url) a.setAttribute('href', url);
}, { passive: true }));
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-mem], a[data-back]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const url = resolveMemLink(a);
  if (!url) return;
  e.preventDefault();
  const m = memRead(); m.restore = url; memWrite(m);
  location.href = url;
});

/* ---------- Sélection multiple : Tout sélectionner / Tout désélectionner ----------
   selectAllHtml() se pose au-dessus de toute liste à cocher, dans un
   conteneur [data-select-scope] (ou data-select-scope="#autre" pour
   viser une liste ailleurs). Par défaut, les cases visibles et actives
   de la liste sont cochées une à une, avec leur événement change :
   le code de la page n'a rien à savoir. Une page qui tient sa sélection
   autrement écoute l'événement « select-all » (detail.on) sur le
   conteneur et appelle preventDefault(). */
const selectAllHtml = (extra = '') => `<div class="select-all" role="group" aria-label="Sélection">
  <button type="button" class="btn btn-sm" data-select-all="1">Tout sélectionner</button>
  <button type="button" class="btn btn-sm" data-select-all="0">Tout désélectionner</button>${extra}</div>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-select-all]');
  if (!b) return;
  const host = b.closest('[data-select-scope]');
  if (!host) return;
  const on = b.dataset.selectAll === '1';
  const target = host.dataset.selectScope ? document.querySelector(host.dataset.selectScope) : host;
  const evt = new CustomEvent('select-all', { detail: { on }, cancelable: true });
  if (!host.dispatchEvent(evt) || !target) return;
  $$('input[type="checkbox"]', target)
    .filter(c => !c.disabled && c.checked !== on && !c.closest('.select-all, .hidden, [hidden]') && c.getClientRects().length)
    .forEach(c => { c.checked = on; c.dispatchEvent(new Event('change', { bubbles: true })); });
});

/* ---------- Mode sélection : cases, compteur, actions groupées ----------
   Une liste passe en mode sélection (« Sélectionner ») : chaque ligne
   porte une case (selCheckHtml), la barre ci-dessous donne le compteur,
   Tout sélectionner / Tout désélectionner et les actions groupées.
   La page garde sa sélection et écoute les clics [data-bulk] :
   « all », « none », « done » ou la clé d'une action. noun : [singulier,
   pluriel, féminin ?] — « 3 vidéos sélectionnées sur 12 ». */
function bulkBarHtml({ n, total, noun = ['élément', 'éléments', false], actions = [], extra = '' }) {
  const [one, many, fem] = noun;
  const picked = `sélectionné${fem ? 'e' : ''}${n > 1 ? 's' : ''}`;
  return `<div class="bulk-bar" role="toolbar" aria-label="Sélection multiple">
    <span class="bulk-count" role="status"><strong>${n}</strong> ${n > 1 ? many : one} ${picked} sur ${total}</span>
    <span class="select-all">
      <button type="button" class="btn btn-sm" data-bulk="all"${n >= total ? ' disabled' : ''}>Tout sélectionner</button>
      <button type="button" class="btn btn-sm" data-bulk="none"${n ? '' : ' disabled'}>Tout désélectionner</button>${extra}
    </span>
    <span class="bulk-actions">${actions.map(a => `<button type="button" class="btn btn-sm${a.danger ? ' btn-danger' : a.primary ? ' btn-primary' : ''}" data-bulk="${a.key}"${n ? '' : ' disabled'}>${escapeHtml(a.label)}</button>`).join('')}
      <button type="button" class="btn btn-sm" data-bulk="done">Terminer</button>
    </span>
  </div>`;
}
const selCheckHtml = (on) => `<span class="sel-check${on ? ' on' : ''}" aria-hidden="true"></span>`;
/* Confirmation d'une action sur plusieurs éléments : les premiers noms, puis « et N autres ». */
function namesList(names, max = 5) {
  const shown = names.slice(0, max).map(n => `• ${n}`).join('\n');
  return names.length > max ? `${shown}\n… et ${names.length - max} autre${names.length - max > 1 ? 's' : ''}` : shown;
}
/* Maj + clic en mode sélection : toute la plage entre le clic précédent et
   celui-ci, dans l'ordre affiché (ids). Sans clic précédent à l'écran : lui seul. */
function pickRange(ids, from, to) {
  const a = ids.indexOf(from), b = ids.indexOf(to);
  return a < 0 || b < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}
/* Modification groupée (Matchs, Joueurs) : un champ par réglage, « Inchangé »
   par défaut, avec la valeur commune entre parenthèses ou « valeurs multiples ».
   fields : { key, label, options: [[valeur, libellé]…], parse } (liste fermée)
   ou { key, label, list: [suggestions] } (texte libre). Récapitulatif avant
   d'appliquer : nombre, nouvelles valeurs, noms, et ceux que les droits
   excluent (blocked : leurs noms). Renvoie ce qui change ({ clé: valeur }), ou
   null si l'on annule. La base décide ensuite, ligne par ligne (RLS). */
function bulkEditDialog({ noun: [one, many], rows, names, fields, blocked = [] }) {
  const KEEP = '__inchange__';   // valeur de « Inchangé » (jamais un id ni un mot des listes)
  const shown = (f, v) => (f.options ? f.options.find(([o]) => String(o) === String(v ?? ''))?.[1] : v) || 'vide';
  const keepLabel = (f) => { const vals = new Set(rows.map(r => r[f.key] ?? '')); return vals.size > 1 ? 'valeurs multiples' : shown(f, [...vals][0]); };
  const what = `${rows.length} ${rows.length > 1 ? many : one}`;
  document.getElementById('bulkEdit')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div class="modal-backdrop" id="bulkEdit">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="bulkEditTitle">
      <button type="button" class="modal-x" aria-label="Fermer"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      <h2 class="as-h3" id="bulkEditTitle">Modifier ${escapeHtml(what)}</h2>
      <p class="text-muted">Seuls les champs changés s’appliquent ; le reste de chaque fiche ne bouge pas.</p>
      ${fields.map((f, i) => `<div class="field"><label for="bulkEdit-${i}">${escapeHtml(f.label)}</label>${f.options
        ? `<select id="bulkEdit-${i}"><option value="${KEEP}">Inchangé (${escapeHtml(keepLabel(f))})</option>${f.options.map(([v, l]) => `<option value="${escapeHtml(String(v ?? ''))}">${escapeHtml(l)}</option>`).join('')}</select>`
        : `<input id="bulkEdit-${i}" list="bulkEdit-${i}-list" placeholder="Inchangé (${escapeHtml(keepLabel(f))})" autocomplete="off"><datalist id="bulkEdit-${i}-list">${(f.list || []).map(v => `<option value="${escapeHtml(v)}">`).join('')}</datalist>`}</div>`).join('')}
      <div class="modal-actions"><button type="button" class="btn" data-close="bulkEdit">Annuler</button><button type="button" class="btn btn-primary" id="bulkEditOk">Appliquer</button></div>
    </div></div>`);
  openModal('bulkEdit');
  document.getElementById('bulkEdit-0')?.focus();
  return new Promise((resolve) => {
    document.getElementById('bulkEditOk').addEventListener('click', async () => {
      const patch = {}, lines = [];
      fields.forEach((f, i) => {
        const raw = document.getElementById(`bulkEdit-${i}`).value;
        if (f.options ? raw === KEEP : !raw.trim()) return;
        patch[f.key] = f.options ? (f.parse ? f.parse(raw) : raw) : raw.trim();
        lines.push(`${f.label} → ${shown(f, f.options ? raw : raw.trim())}`);
      });
      if (!lines.length) return toast('Choisissez au moins une nouvelle valeur.', 'error');
      if (!await confirmDialog(`Modifier ${what} ?\n\n${lines.join('\n')}\n\n${namesList(names)}`
        + (blocked.length ? `\n\nNon modifiable${blocked.length > 1 ? 's' : ''} avec vos droits (laissé${blocked.length > 1 ? 's' : ''} tel${blocked.length > 1 ? 's' : ''} quel${blocked.length > 1 ? 's' : ''}) :\n${namesList(blocked, 3)}` : ''))) return;
      closeModal('bulkEdit');
      resolve(patch);
    });
  });
}
/* Bilan d'une écriture groupée : la base ne renvoie que les lignes qu'elle a acceptées. */
function bulkReport(done, asked, [one, many, fem], verb) {
  const refused = asked - done, e = fem ? 'e' : '';
  toast(`${done} ${done > 1 ? many : one} ${verb}${e}${done > 1 ? 's' : ''}${refused ? ` – ${refused} refusé${e}${refused > 1 ? 's' : ''} (droits)` : ''}`, refused ? 'error' : 'success');
}

/* ---------- Changement de page quasi instantané ----------
   Chrome, Edge et Android préparent en arrière-plan la page d'un lien
   survolé ou touché (speculationrules, « moderate ») : au clic, elle
   s'affiche aussitôt, données comprises. Safari ignore ces règles.
   Exclues : connexion, séance en création, tableau tactique, lecture
   d'une vidéo, liens d'action ; une page préparée n'enregistre rien
   avant d'être affichée (whenShown). */
if (HTMLScriptElement.supports?.('speculationrules') && !['index', 'onboarding', 'share', 'player-join'].includes(PAGE)) {
  const rules = document.createElement('script');
  rules.type = 'speculationrules';
  rules.textContent = JSON.stringify({ prerender: [{ eagerness: 'moderate', where: { and: [
    { href_matches: '/*' },
    { not: { selector_matches: [
      'a[href*="session-edit"]:not([href*="id="])', 'a[href*="tactical-board"]', 'a[href*="voir-video"]',
      'a[href="/"]', 'a[href*="index"]', 'a[href*="onboarding"]', 'a[href*="/api/"]', 'a[href^="#"]', 'a[href^="javascript"]',
      'a[data-no-prerender]', 'a[download]', 'a[target]', '#logoutLink',
    ].join(', ') } },
  ] } }] });
  document.head.append(rules);
}

/* ---------- Retour arrière instantané ----------
   La page revient telle qu'on l'a laissée (cache du navigateur) ; ses
   données sont relues en fond par les pages qui le prévoient (onRestore),
   les autres se rechargent si on les a quittées depuis plus de 30 s. */
const restoreHandlers = [];
let leftAt = 0;
function onRestore(fn) { restoreHandlers.push(fn); }
addEventListener('pagehide', () => { leftAt = Date.now(); });
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  if (!restoreHandlers.length) { if (Date.now() - leftAt > 30000) location.reload(); return; }
  restoreHandlers.forEach(fn => Promise.resolve().then(fn).catch(err => console.warn('Relecture au retour impossible', err)));
});
