/* ============================================================
   LMFC Performance — analyse-compare.js (analyse-comparaison?a=<joueur>&b=<joueur>)
   Deux joueurs côte à côte sur les critères objectifs de l'analyse vidéo
   (AN_METRICS, analyse-metrics.js) : fiches, radar superposé, une barre par
   critère qui penche vers le meilleur. Base : par match analysé ou par
   90 minutes (minutes des feuilles de match ; inconnues : 90, signalées).
   « Percentiles du club » : rang de chacun parmi les joueurs du club qui ont
   des actions codées (tous, ou même poste). PDF : impression du navigateur.
   Staff ; la RLS décide de ce qui est lu.
   ============================================================ */

const esc = escapeHtml;
const CMP = { players: [], a: null, b: null, per: 'match', scope: 'tous', cache: new Map(), club: null, busy: false };
const CMP_URL = new URL(location.href).searchParams;

/* Tout lire, 1000 lignes à la fois (limite de l'API). */
async function cmpAll(make) {
  const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await make().order('id').range(i, i + 999);
    if (error) throw anDbError('lecture du club impossible', error);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/* Clips et minutes d'un joueur (gardés). */
async function cmpLoad(id) {
  if (!CMP.cache.has(id)) {
    CMP.cache.set(id, (async () => {
      const [{ videos, clips }, mp] = await Promise.all([anFetch(id), sb.from('match_players').select('match_id, minutes').eq('player_id', id)]);
      if (mp.error) console.warn('Minutes jouées illisibles : base 90 min par match', mp.error.message);
      const mins = new Map((mp.data || []).map(r => [r.match_id, r.minutes]));
      return { clips, minutesOf: (vid) => mins.get(videos.find(v => v.id === vid)?.match_id) ?? null };
    })());
  }
  return CMP.cache.get(id);
}

function cmpValues(d) { const base = anBase(d.clips, d.minutesOf); return { base, vals: anMetricValues(d.clips, base, CMP.per) }; }

/* Club : chaque joueur qui a au moins un match codé. */
async function cmpClub() {
  const [videos, seqs, codes, mp] = await Promise.all([
    cmpAll(() => sb.from('player_videos').select('id, player_id, match_id, titre')),
    cmpAll(() => sb.from('video_sequences').select('id, video_id, club_id, label, start_sec, end_sec').eq('clip_analyse', true)),
    cmpAll(() => sb.from('sequence_codes').select('*')),
    cmpAll(() => sb.from('match_players').select('id, player_id, match_id, minutes')),
  ]);
  const owner = new Map(videos.map(v => [v.id, v])), mins = new Map(mp.map(r => [`${r.player_id}:${r.match_id}`, r.minutes]));
  const by = new Map();
  for (const c of anMerge(videos, seqs, codes)) {
    const pid = owner.get(c.video_id).player_id;
    if (!by.has(pid)) by.set(pid, []);
    by.get(pid).push(c);
  }
  return [...by].map(([pid, clips]) => ({ pid, clips, minutesOf: (vid) => mins.get(`${pid}:${owner.get(vid)?.match_id}`) ?? null }))
    .filter(d => anBase(d.clips).matches > 0);
}

/* ---------- Dessin ---------- */

const cmpName = (id) => playerFullName(CMP.players.find(p => p.id === id));
function cmpAge(iso) { if (!iso) return null; const d = new Date(iso), n = new Date(); return n.getFullYear() - d.getFullYear() - (n < new Date(n.getFullYear(), d.getMonth(), d.getDate()) ? 1 : 0); }

function cmpBar() {
  const opt = (sel) => `<option value="">Choisir…</option>${CMP.players.map(p => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc(playerFullName(p))}${p.poste ? ` · ${esc(p.poste)}` : ''}</option>`).join('')}`;
  const seg = (k, v, l) => `<button type="button" class="an-chip${CMP[k] === v ? ' is-on' : ''}" data-cmp="${k}" data-value="${v}" aria-pressed="${CMP[k] === v}">${l}</button>`;
  document.getElementById('cmpBar').innerHTML = `<label class="an-sel"><span>Joueur A</span><select data-cmp-p="a">${opt(CMP.a)}</select></label>
    <label class="an-sel"><span>Joueur B</span><select data-cmp-p="b">${opt(CMP.b)}</select></label>
    <span class="an-cmp-grp" role="group" aria-label="Base de calcul">${seg('per', 'match', 'Par match')}${seg('per', '90', 'Par 90 min')}</span>
    <span class="an-grow"></span>
    <span class="an-cmp-grp" role="group" aria-label="Percentiles du club">
      <button type="button" class="btn btn-sm${CMP.club ? ' btn-primary' : ''}" data-cmp="club"${CMP.busy ? ' disabled' : ''}>${CMP.busy ? 'Calcul…' : CMP.club ? 'Percentiles affichés' : 'Percentiles du club'}</button>
      ${CMP.club ? `${seg('scope', 'tous', 'Tous les joueurs')}${seg('scope', 'poste', 'Même poste')}` : ''}</span>`;
}

function cmpCard(id, side, r) {
  const p = CMP.players.find(x => x.id === id) || {};
  const facts = [p.poste, cmpAge(p.date_naissance) != null && `${cmpAge(p.date_naissance)} ans`, p.pied_fort && `pied ${p.pied_fort}`].filter(Boolean).join(' · ');
  return `<div class="an-cmp-card is-${side}"><a href="player-performance?id=${id}&tab=analyse">${esc(cmpName(id))}</a><p>${esc(facts || '—')}</p>
    <p>${r.base.matches} match${r.base.matches > 1 ? 's' : ''} analysé${r.base.matches > 1 ? 's' : ''} · ${r.base.minutes} min${r.base.unknown ? ` (${r.base.unknown} sans feuille : 90 min)` : ''}</p></div>`;
}

/* Percentiles du club pour un joueur : { clé: 0-100 }, ou null sans calcul. */
function cmpPcts(id, vals) {
  if (!CMP.club) return null;
  const poste = CMP.players.find(p => p.id === id)?.poste;
  const peers = CMP.club.filter(d => CMP.scope === 'tous' || CMP.players.find(p => p.id === d.pid)?.poste === poste).map(cmpValues);
  return Object.fromEntries(AN_METRICS.map(m => [m.key, anPercentile(vals[m.key].v, peers.map(x => x.vals[m.key].v), m.lower)]));
}

/* Radar : percentiles s'ils sont calculés ; sinon chaque axe sur le plus fort des deux (pourcentages sur 100). */
function cmpRadar(A, B, pa, pb) {
  const ms = AN_RADAR.map(k => AN_METRICS.find(m => m.key === k)), R = 110, C = 160;
  // Moins = mieux (pertes) : le plus faible des deux au bord.
  const norm = (m, v, p, o) => (p ? (p[m.key] ?? 0) / 100 : v == null ? 0 : m.kind === 'rate' ? v / 100
    : m.lower ? (v ? Math.min(v, o ?? v) / v : 1) : v / Math.max(v, o ?? 0, 1e-9));
  const pt = (i, f) => { const t = -Math.PI / 2 + (i * 2 * Math.PI) / ms.length; return [C + Math.cos(t) * R * f, C + Math.sin(t) * R * f]; };
  const poly = (fs) => fs.map((f, i) => pt(i, f).map(n => n.toFixed(1)).join(',')).join(' ');
  const fa = ms.map(m => norm(m, A[m.key].v, pa, B[m.key].v)), fb = ms.map(m => norm(m, B[m.key].v, pb, A[m.key].v));
  const rings = [0.25, 0.5, 0.75, 1].map(f => `<polygon points="${poly(ms.map(() => f))}" class="an-cmp-ring"/>`).join('');
  const axes = ms.map((m, i) => { const [x, y] = pt(i, 1), [lx, ly] = pt(i, 1.2);
    return `<line x1="${C}" y1="${C}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="an-cmp-ring"/><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${Math.abs(lx - C) < 4 ? 'middle' : lx < C ? 'end' : 'start'}">${esc(m.label)}</text>`; }).join('');
  return `<svg class="an-cmp-radar" viewBox="-110 10 540 300" role="img" aria-label="Radar : ${esc(cmpName(CMP.a))} et ${esc(cmpName(CMP.b))}${pa ? ', en percentiles du club' : ''}">
    ${rings}${axes}<polygon points="${poly(fa)}" class="is-a"/><polygon points="${poly(fb)}" class="is-b"/></svg>`;
}

function cmpRows(A, B, pa, pb) {
  const groups = [...new Set(AN_METRICS.map(m => m.group))];
  const cell = (m, v, p) => `${anFmt(m, v.v)}${p ? ` <small title="Percentile du club">P${p[m.key] ?? '–'}</small>` : ''}`;
  return groups.map(g => `<tbody><tr class="an-cmp-g"><th colspan="4" scope="rowgroup">${esc(AN_ACTIONS[g].label)}</th></tr>${AN_METRICS.filter(m => m.group === g).map(m => {
    const lean = anLean(A[m.key].v, B[m.key].v, m.lower), w = `${Math.round(Math.abs(lean) * 100)}%`;
    return `<tr><th scope="row">${esc(m.label)}${m.lower ? ' <small>(moins = mieux)</small>' : ''}</th><td class="is-a">${cell(m, A[m.key], pa)}</td>
      <td aria-hidden="true"><div class="an-cmp-lean"><b><span class="is-a" style="width:${lean < 0 ? w : 0}"></span></b><i></i><b><span class="is-b" style="width:${lean > 0 ? w : 0}"></span></b></div></td>
      <td class="is-b">${cell(m, B[m.key], pb)}</td></tr>`;
  }).join('')}</tbody>`).join('');
}

async function cmpDraw() {
  cmpBar();
  const body = document.getElementById('cmpBody');
  if (!CMP.a || !CMP.b) { body.innerHTML = '<div class="empty">Choisissez deux joueurs.</div>'; return; }
  history.replaceState(null, '', `?a=${CMP.a}&b=${CMP.b}`);
  let ra, rb;
  try { [ra, rb] = (await Promise.all([cmpLoad(CMP.a), cmpLoad(CMP.b)])).map(cmpValues); }
  catch (err) { body.innerHTML = `<div class="empty" role="alert">${esc(err.message)}</div>`; return; }
  const pa = cmpPcts(CMP.a, ra.vals), pb = cmpPcts(CMP.b, rb.vals);
  body.innerHTML = `<div class="an-cmp-cards">${cmpCard(CMP.a, 'a', ra)}${cmpCard(CMP.b, 'b', rb)}</div>
    <section class="card an-cmp-main"><div class="an-cmp-radar-box">${cmpRadar(ra.vals, rb.vals, pa, pb)}
      <p class="an-note">${pa ? `Percentiles parmi ${CMP.scope === 'tous' ? 'tous les joueurs codés du club' : 'les joueurs codés du même poste'} (100 : le meilleur ; pertes : le moins).`
        : 'Chaque axe : le plus fort des deux au bord (réussites : sur 100 %).'} Valeurs ${CMP.per === '90' ? 'par 90 minutes' : 'par match analysé'}.</p></div>
      <table class="an-table an-cmp-table"><caption class="sr-only">Critères comparés</caption><thead><tr><th scope="col">Critère</th>
        <th scope="col" class="is-a">${esc(cmpName(CMP.a))}</th><th scope="col"><span class="sr-only">Écart</span></th><th scope="col" class="is-b">${esc(cmpName(CMP.b))}</th></tr></thead>
        ${cmpRows(ra.vals, rb.vals, pa, pb)}</table></section>`;
}

/* ---------- Gestes ---------- */

async function cmpClick(e) {
  const b = e.target.closest('[data-cmp]');
  if (!b || b.disabled) return;
  const { cmp: k, value } = b.dataset;
  if (k === 'club') {
    if (CMP.club) return;
    CMP.busy = true; cmpBar();
    try { CMP.club = await cmpClub(); }
    catch (err) { toast(err.message, 'error'); }
    CMP.busy = false;
  } else CMP[k] = value;
  cmpDraw();
}

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  fillUserBlock(ctx.profile.nom || 'Utilisateur', ROLE_LABELS[ctx.profile.role] || ctx.profile.role);
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  renderPageKicker(ctx.profile);
  if (ctx.profile.role === 'joueur') { location.replace('mes-videos'); return; }
  const { data, error } = await sb.from('players').select('id, nom, prenom, poste, date_naissance, pied_fort').order('nom');
  if (error) { document.getElementById('cmpBody').innerHTML = `<div class="empty" role="alert">${esc(error.message)}</div>`; return; }
  CMP.players = data || [];
  const id = (k) => { const n = Number(CMP_URL.get(k)); return CMP.players.some(p => p.id === n) ? n : null; };
  Object.assign(CMP, { a: id('a'), b: id('b') });
  const bar = document.getElementById('cmpBar');
  bar.addEventListener('click', cmpClick);
  bar.addEventListener('change', (e) => { const k = e.target.dataset.cmpP; if (k) { CMP[k] = Number(e.target.value) || null; cmpDraw(); } });
  document.getElementById('cmpPdf').addEventListener('click', () => window.print());
  cmpDraw();
})();
