/* ============================================================
   LMFC Performance — tactical-gym.js (tableau tactique, vue « Salle »)
   Plan de réathlétisation, phase 5 (lmfc_v86.sql) : une salle vue de dessus
   et son matériel, dessinés au canvas comme les cônes et les haies de
   drawEquip (tactical-board.js) : aucune image, aucune requête, rien ne bouge.
     - drawGymFloor(c) : le sol en dalles, les murs, deux zones de tapis ;
     - drawGymEquip(c, kind, x, y, s, color) : un objet centré en (x, y), de
       taille s (it.r), tenu dans le cadre de sélection du matériel
       (±1,15 s de large, ±1,7 s de haut) ; tourner l'objet le couche ;
     - les boutons de la palette (tactical-board.html, [data-gym-icon])
       montrent le même dessin ; le groupe « Salle » s'affiche en vue Salle.
   Chargé AVANT tactical-board.js, qui appelle ces fonctions.
   ============================================================ */

const GYM = { metal: '#b3bcc6', dark: '#2c3138', black: '#17191c', rubber: '#3b4149', wood: '#b9875a' };
const gymColor = (color, fallback) => (color && color !== '#C9A84C' ? color : fallback);

/* Sol de salle : dalles, murs, zones de tapis plus claires. */
function drawGymFloor(c) {
  c.fillStyle = '#1b1e22';
  c.fillRect(0, 0, LW, LH);
  c.strokeStyle = 'rgba(255,255,255,0.035)'; c.lineWidth = 1;
  for (let x = 40; x < LW; x += 40) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, LH); c.stroke(); }
  for (let y = 40; y < LH; y += 40) { c.beginPath(); c.moveTo(0, y); c.lineTo(LW, y); c.stroke(); }
  const m = PITCH_MARGIN;
  // Zones de tapis : renforcement à gauche, étirements à droite.
  c.fillStyle = 'rgba(255,255,255,0.045)'; c.strokeStyle = 'rgba(255,255,255,0.14)'; c.lineWidth = 1.5;
  [[m + 10, m + 10, LW * 0.36, LH - 2 * m - 20], [LW * 0.66, m + 10, LW * 0.34 - m - 10, (LH - 2 * m) * 0.45]].forEach(([x, y, w, h]) => {
    c.fillRect(x, y, w, h); c.strokeRect(x, y, w, h);
  });
  // Murs : bande sombre et liseré.
  c.fillStyle = '#2a2e34';
  c.fillRect(0, 0, LW, m); c.fillRect(0, LH - m, LW, m); c.fillRect(0, 0, m, LH); c.fillRect(LW - m, 0, m, LH);
  c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = 2;
  c.strokeRect(m, m, LW - 2 * m, LH - 2 * m);
  // Porte : une ouverture dans le mur du bas, avec son arc.
  const dx = LW / 2 - 40;
  c.fillStyle = '#1b1e22'; c.fillRect(dx, LH - m - 1, 80, m + 1);
  c.setLineDash([5, 5]); c.beginPath(); c.arc(dx, LH - m, 80, -Math.PI / 2, 0); c.stroke(); c.setLineDash([]);
}

const rr = (c, x, y, w, h, r, fill, stroke, lw = 1.4) => {
  c.beginPath(); c.roundRect(x, y, w, h, r);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
};
const disk = (c, x, y, r, fill, stroke, lw = 1.4) => {
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
};
const seg = (c, pts, color, lw) => {
  c.strokeStyle = color; c.lineWidth = lw; c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
};

/* Chaque objet : (c, x, y, s, color) ; vue de dessus, debout dans son cadre. */
const GYM_DRAW = {
  dumbbell: (c, x, y, s, k) => {
    seg(c, [[x - s * 0.8, y], [x + s * 0.8, y]], GYM.metal, s * 0.2);
    [-1, 1].forEach(d => rr(c, x + d * s * 0.95 - s * 0.2, y - s * 0.5, s * 0.4, s, s * 0.1, gymColor(k, GYM.dark), GYM.metal, 1));
  },
  barbell: (c, x, y, s, k) => {
    seg(c, [[x, y - s * 1.65], [x, y + s * 1.65]], GYM.metal, s * 0.14);
    [-1, 1].forEach(d => [1.05, 1.3].forEach(o => rr(c, x - s * 0.85, y + d * s * o - s * 0.1, s * 1.7, s * 0.2, s * 0.06, gymColor(k, GYM.dark), GYM.metal, 1)));
  },
  kettlebell: (c, x, y, s, k) => {
    c.strokeStyle = GYM.metal; c.lineWidth = s * 0.22; c.beginPath(); c.arc(x, y - s * 0.55, s * 0.5, Math.PI, 0); c.stroke();
    disk(c, x, y + s * 0.2, s * 0.85, gymColor(k, GYM.dark), GYM.metal, 1.2);
  },
  bench: (c, x, y, s, k) => {
    [-1, 1].forEach(d => rr(c, x - s * 0.75, y + d * s * 1.45 - s * 0.1, s * 1.5, s * 0.2, s * 0.08, GYM.metal));
    rr(c, x - s * 0.5, y - s * 1.6, s, s * 3.2, s * 0.25, gymColor(k, GYM.dark), GYM.metal, 1.2);
  },
  mat: (c, x, y, s, k) => {
    rr(c, x - s * 1.05, y - s * 1.6, s * 2.1, s * 3.2, s * 0.18, gymColor(k, '#46566b'), 'rgba(255,255,255,.35)', 1);
    for (let i = 1; i < 4; i++) seg(c, [[x - s * 1.05, y - s * 1.6 + i * s * 0.8], [x + s * 1.05, y - s * 1.6 + i * s * 0.8]], 'rgba(0,0,0,.25)', 1);
  },
  trampoline: (c, x, y, s, k) => {
    disk(c, x, y, s * 1.1, GYM.dark, GYM.metal, s * 0.12);
    for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; seg(c, [[x + Math.cos(a) * s * 0.85, y + Math.sin(a) * s * 0.85], [x + Math.cos(a) * s * 1.05, y + Math.sin(a) * s * 1.05]], GYM.metal, 1); }
    disk(c, x, y, s * 0.82, gymColor(k, GYM.black), 'rgba(255,255,255,.2)', 1);
  },
  band: (c, x, y, s, k) => {
    c.strokeStyle = gymColor(k, '#e03131'); c.lineWidth = s * 0.16; c.beginPath();
    for (let i = 0; i <= 24; i++) { const t = i / 24, py = y - s * 1.35 + t * s * 2.7, px = x + Math.sin(t * Math.PI * 3) * s * 0.45; i ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.stroke();
    [-1, 1].forEach(d => rr(c, x - s * 0.45, y + d * s * 1.45 - s * 0.12, s * 0.9, s * 0.24, s * 0.1, GYM.black, GYM.metal, 1));
  },
  swissball: (c, x, y, s, k) => {
    disk(c, x, y, s * 1.1, gymColor(k, '#4c6ef5'), 'rgba(0,0,0,.3)', 1);
    c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = s * 0.12; c.beginPath(); c.arc(x, y, s * 0.75, Math.PI * 1.1, Math.PI * 1.5); c.stroke();
  },
  medball: (c, x, y, s, k) => {
    disk(c, x, y, s * 0.8, gymColor(k, '#7a5230'), GYM.black, 1.2);
    seg(c, [[x - s * 0.8, y], [x + s * 0.8, y]], GYM.black, 1.2);
    c.beginPath(); c.ellipse(x, y, s * 0.35, s * 0.8, 0, 0, Math.PI * 2); c.stroke();
  },
  abwheel: (c, x, y, s, k) => {
    seg(c, [[x - s * 1.05, y], [x + s * 1.05, y]], GYM.metal, s * 0.14);
    [-1, 1].forEach(d => rr(c, x + d * s * 0.85 - s * 0.2, y - s * 0.14, s * 0.4, s * 0.28, s * 0.1, GYM.black));
    rr(c, x - s * 0.28, y - s * 0.8, s * 0.56, s * 1.6, s * 0.2, gymColor(k, GYM.dark), GYM.metal, 1.2);
  },
  plyobox: (c, x, y, s, k) => {
    rr(c, x - s * 1.05, y - s * 1.05, s * 2.1, s * 2.1, s * 0.1, gymColor(k, GYM.wood), 'rgba(0,0,0,.35)', 1.2);
    rr(c, x - s * 0.7, y - s * 0.7, s * 1.4, s * 1.4, s * 0.06, null, 'rgba(0,0,0,.25)', 1);
  },
  bosu: (c, x, y, s, k) => {
    disk(c, x, y, s * 1.1, GYM.black);
    const g = c.createRadialGradient(x - s * 0.3, y - s * 0.3, s * 0.1, x, y, s);
    g.addColorStop(0, '#9cc2ea'); g.addColorStop(1, gymColor(k, '#2f6fb0'));
    disk(c, x, y, s * 0.95, g);
  },
  step: (c, x, y, s, k) => {
    [-1, 1].forEach(d => rr(c, x + d * s * 0.85 - s * 0.2, y - s * 0.65, s * 0.4, s * 1.3, s * 0.08, GYM.black));
    rr(c, x - s * 1.05, y - s * 0.5, s * 2.1, s, s * 0.15, gymColor(k, '#c6ccd3'), GYM.dark, 1.2);
    for (let i = 1; i < 6; i++) seg(c, [[x - s * 1.05 + i * s * 0.35, y - s * 0.4], [x - s * 1.05 + i * s * 0.35, y + s * 0.4]], 'rgba(0,0,0,.18)', 1);
  },
  trx: (c, x, y, s, k) => {
    disk(c, x, y - s * 1.45, s * 0.2, GYM.metal);
    [-1, 1].forEach(d => {
      seg(c, [[x, y - s * 1.45], [x + d * s * 0.6, y + s * 1.1]], gymColor(k, '#f2c21e'), s * 0.14);
      rr(c, x + d * s * 0.6 - s * 0.3, y + s * 1.1, s * 0.6, s * 0.22, s * 0.1, GYM.black, GYM.metal, 1);
    });
  },
  balanceboard: (c, x, y, s, k) => {
    disk(c, x, y, s * 1.1, gymColor(k, GYM.wood), 'rgba(0,0,0,.35)', 1.2);
    disk(c, x, y, s * 0.72, null, 'rgba(0,0,0,.25)', 1);
    seg(c, [[x - s * 0.5, y], [x + s * 0.5, y]], 'rgba(0,0,0,.3)', 1); seg(c, [[x, y - s * 0.5], [x, y + s * 0.5]], 'rgba(0,0,0,.3)', 1);
  },
  foamroller: (c, x, y, s, k) => {
    rr(c, x - s * 0.42, y - s * 1.45, s * 0.84, s * 2.9, s * 0.4, gymColor(k, '#3d8f5f'), 'rgba(0,0,0,.3)', 1);
    for (let i = 1; i < 7; i++) seg(c, [[x - s * 0.42, y - s * 1.45 + i * s * 0.41], [x + s * 0.42, y - s * 1.45 + i * s * 0.41]], 'rgba(0,0,0,.25)', 1);
  },
  bike: (c, x, y, s, k) => {
    [-1, 1].forEach(d => rr(c, x - s * 0.85, y + d * s * 1.4 - s * 0.1, s * 1.7, s * 0.2, s * 0.08, GYM.black));
    rr(c, x - s * 0.3, y - s * 1.3, s * 0.6, s * 2.6, s * 0.2, gymColor(k, GYM.dark), GYM.metal, 1.2);
    seg(c, [[x - s * 0.8, y - s * 1.05], [x + s * 0.8, y - s * 1.05]], GYM.metal, s * 0.14);
    c.fillStyle = GYM.black; c.beginPath(); c.ellipse(x, y + s * 0.65, s * 0.32, s * 0.45, 0, 0, Math.PI * 2); c.fill();
  },
  treadmill: (c, x, y, s, k) => {
    rr(c, x - s * 1.05, y - s * 1.6, s * 2.1, s * 3.2, s * 0.15, GYM.dark, GYM.metal, 1.2);
    rr(c, x - s * 0.75, y - s * 1.0, s * 1.5, s * 2.45, s * 0.08, GYM.black);
    rr(c, x - s * 0.95, y - s * 1.55, s * 1.9, s * 0.42, s * 0.1, gymColor(k, GYM.metal));
  },
  rower: (c, x, y, s, k) => {
    rr(c, x - s * 0.18, y - s * 1.0, s * 0.36, s * 2.65, s * 0.1, GYM.metal);
    disk(c, x, y - s * 1.15, s * 0.55, gymColor(k, GYM.dark), GYM.metal, 1.2);
    [-1, 1].forEach(d => rr(c, x + d * s * 0.42 - s * 0.2, y - s * 0.45, s * 0.4, s * 0.5, s * 0.08, GYM.black));
    rr(c, x - s * 0.4, y + s * 0.5, s * 0.8, s * 0.5, s * 0.12, GYM.black, GYM.metal, 1);
  },
  legpress: (c, x, y, s, k) => {
    rr(c, x - s * 1.05, y - s * 1.6, s * 2.1, s * 3.2, s * 0.12, null, GYM.metal, 1.4);
    [-1, 1].forEach(d => seg(c, [[x + d * s * 0.7, y - s * 1.5], [x + d * s * 0.7, y + s * 0.3]], GYM.metal, s * 0.1));
    rr(c, x - s * 0.85, y - s * 1.2, s * 1.7, s * 0.4, s * 0.08, gymColor(k, GYM.metal), GYM.black, 1);
    rr(c, x - s * 0.6, y + s * 0.45, s * 1.2, s * 1.0, s * 0.2, GYM.dark, GYM.metal, 1);
  },
  rack: (c, x, y, s, k) => {
    rr(c, x - s * 1.05, y - s * 1.05, s * 2.1, s * 2.1, 0, null, GYM.metal, s * 0.08);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => rr(c, x + a * s * 1.05 - s * 0.16, y + b * s * 1.05 - s * 0.16, s * 0.32, s * 0.32, 0, GYM.dark, GYM.metal, 1));
    seg(c, [[x - s * 1.15, y + s * 0.3], [x + s * 1.15, y + s * 0.3]], gymColor(k, GYM.metal), s * 0.12);
  },
  cable: (c, x, y, s, k) => {
    rr(c, x - s * 1.05, y - s * 1.6, s * 2.1, s * 0.75, s * 0.1, gymColor(k, GYM.dark), GYM.metal, 1.2);
    [-1, 1].forEach(d => {
      disk(c, x + d * s * 0.7, y - s * 1.22, s * 0.18, GYM.metal);
      seg(c, [[x + d * s * 0.7, y - s * 1.05], [x + d * s * 0.25, y + s * 1.2]], 'rgba(220,225,230,.8)', 1.2);
    });
    rr(c, x - s * 0.45, y + s * 1.15, s * 0.9, s * 0.25, s * 0.1, GYM.black, GYM.metal, 1);
  },
};

/* Appelé par drawEquip pour tout ce qui n'est pas du matériel de terrain ; c est déjà sauvegardé. */
function drawGymEquip(c, kind, x, y, s, color) {
  const draw = GYM_DRAW[kind];
  if (!draw) return false;
  c.shadowColor = 'rgba(0,0,0,0.35)'; c.shadowBlur = 5; c.shadowOffsetY = 2;
  draw(c, x, y, s, color);
  return true;
}

/* Le groupe « Salle » de la palette ne s'affiche qu'en vue Salle (resizeCanvas). */
function gymSync() {
  document.getElementById('gymEquip')?.classList.toggle('hidden', state.view !== 'salle');
}

/* Icônes des boutons : le dessin lui-même, sur 24 px (48 px de pixels). */
document.querySelectorAll('canvas[data-gym-icon]').forEach(cv => {
  const c = cv.getContext('2d'), draw = GYM_DRAW[cv.dataset.gymIcon];
  if (!draw) return;
  c.lineJoin = 'round'; c.lineCap = 'round';
  draw(c, 24, 24, 14, null);
});
