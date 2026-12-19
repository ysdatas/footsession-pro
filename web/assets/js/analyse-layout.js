/* ============================================================
   LMFC Performance — analyse-layout.js
   Espace de travail du panneau « Timeline / Codage vidéo », réglé à la main
   comme un banc de montage :
     - deux séparateurs : entre le lecteur et le panneau de droite (codage,
       tags), et entre le haut (lecteur + panneau) et les pistes. Un troisième,
       à droite des pistes : le tirer vers la gauche fait descendre le panneau
       de droite jusqu'en bas (pistes sous la vidéo seule) ; double-clic sur
       le séparateur vertical : retour aux pistes sur toute la largeur. Les tirer
       (souris ou doigt), ou les flèches du clavier quand ils ont le focus,
       donne la place voulue à chacun ; double-clic : réglage de départ ;
     - deux réglages de hauteur, normal et plein écran, gardés sur cet
       appareil (lmfc.an.layout) ;
     - boucle : le clip en cours se rejoue tant qu'elle est active, au lieu
       de laisser filer le match (ou de passer au clip suivant).
   ============================================================ */

const AN_LAYOUT_KEY = 'lmfc.an.layout';
const AN_LAYOUT_DEF = { side: 380, top: 420, topFull: 0, tall: false };   // topFull 0 : 62 % de l'écran

function anLayout() {
  try { return { ...AN_LAYOUT_DEF, ...JSON.parse(localStorage.getItem(AN_LAYOUT_KEY) || '{}') }; } catch { return { ...AN_LAYOUT_DEF }; }
}
function anLayoutSave(l) {
  try { localStorage.setItem(AN_LAYOUT_KEY, JSON.stringify(l)); } catch (err) { console.warn('Réglage de l’espace non gardé', err); }
}

/* Bornes : le lecteur garde au moins 320 px de large, le panneau 240 ; le haut 160 px, les pistes 120. */
function anLayoutClamp(l, dock) {
  const body = dock.querySelector('.an-dock-body'), w = body.clientWidth || window.innerWidth, h = AN.tl.full ? body.clientHeight : window.innerHeight;
  const lim = (v, lo, hi) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));
  const topFull = l.topFull || Math.round(h * 0.62);
  return { side: lim(l.side, 240, w - 320), top: lim(l.top, 160, window.innerHeight - 200), topFull: lim(topFull, 160, h - 120), tall: !!l.tall };
}

/* Applique le réglage au panneau (variables CSS --an-side, --an-top). */
function anLayoutApply() {
  const dock = document.getElementById('anDock');
  if (!dock) return;
  const l = anLayoutClamp(anLayout(), dock);
  dock.style.setProperty('--an-side', `${l.side}px`);
  dock.classList.toggle('is-tall', l.tall);
  dock.style.setProperty('--an-top', `${AN.tl.full ? l.topFull : l.top}px`);
  dock.querySelectorAll('[data-split]').forEach(s => s.setAttribute('aria-valuenow', s.dataset.split !== 'top' ? l.side : AN.tl.full ? l.topFull : l.top));
}

function anLayoutSet(key, value) {
  const dock = document.getElementById('anDock'), k = key === 'top' && AN.tl.full ? 'topFull' : key;
  anLayoutSave(anLayoutClamp({ ...anLayout(), [k]: value }, dock));
  anLayoutApply();
}

/* Séparateurs : tirer, flèches (20 px, Maj : 80 px), double-clic pour revenir au départ. */
function anSplitMount(dock) {
  dock.addEventListener('pointerdown', (e) => {
    const sp = e.target.closest('[data-split]');
    if (!sp || e.button !== 0) return;
    e.preventDefault();
    const side = sp.dataset.split !== 'top', body = dock.querySelector('.an-dock-body').getBoundingClientRect();
    sp.setPointerCapture(e.pointerId);
    sp.classList.add('is-drag');
    const move = (ev) => {
      if (sp.dataset.split === 'tall' && !anLayout().tall) anLayoutSave({ ...anLayout(), tall: true });   // le panneau descend jusqu'en bas
      anLayoutSet(side ? 'side' : 'top', side ? body.right - ev.clientX - 12 : ev.clientY - body.top);
    };
    const up = () => { sp.classList.remove('is-drag'); sp.removeEventListener('pointermove', move); };
    sp.addEventListener('pointermove', move);
    sp.addEventListener('pointerup', up, { once: true });
    sp.addEventListener('pointercancel', up, { once: true });
  });
  dock.addEventListener('dblclick', (e) => {
    const sp = e.target.closest('[data-split]');
    if (!sp) return;
    if (sp.dataset.split === 'side' && anLayout().tall) { anLayoutSave({ ...anLayout(), tall: false }); return anLayoutApply(); }   // pistes sur toute la largeur
    const k = sp.dataset.split !== 'top' ? 'side' : AN.tl.full ? 'topFull' : 'top';
    anLayoutSave({ ...anLayout(), [k]: AN_LAYOUT_DEF[k] });
    anLayoutApply();
  });
  dock.addEventListener('keydown', (e) => {
    const sp = e.target.closest?.('[data-split]');
    if (!sp) return;
    const side = sp.dataset.split !== 'top', l = anLayoutClamp(anLayout(), dock), step = e.shiftKey ? 80 : 20;
    if (e.key === 'Enter' && side) {   // Entrée : panneau jusqu'en bas, ou retour
      e.preventDefault(); e.stopPropagation();
      anLayoutSave({ ...l, tall: !l.tall }); anLayoutApply();
      return dock.querySelector(`[data-split="${l.tall ? 'tall' : 'side'}"]`)?.focus();
    }
    if (sp.dataset.split === 'tall' && e.key === 'ArrowLeft') anLayoutSave({ ...l, tall: true });
    const d = { ArrowLeft: side ? step : 0, ArrowRight: side ? -step : 0, ArrowUp: side ? 0 : -step, ArrowDown: side ? 0 : step }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();   // pas d'avance de 2 s dans la vidéo
    anLayoutSet(side ? 'side' : 'top', (side ? l.side : AN.tl.full ? l.topFull : l.top) + d);
  });
  window.addEventListener('resize', anLayoutApply);
}

/* Boucle : le clip en cours repart de son début quand la lecture atteint sa fin. Rend vrai si elle a joué. */
function anTlLoopTick() {
  const tl = AN.tl, vid = anVid(), c = tl.loop && AN.clips.find(x => x.id === tl.cur);
  if (!c || vid.paused || tl.trim || tl.loaded !== c.video_id) return false;
  if (vid.currentTime >= c.end_sec - 0.05 && vid.currentTime < c.end_sec + 1.5) { vid.currentTime = c.start_sec; return true; }
  return false;
}
