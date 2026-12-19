/* ============================================================
   LMFC Performance — match-pdf.js (Retours de match)
   « Feuille en PDF » dans la fenêtre d'un match : la rencontre et son
   score, les titulaires avec leur poste et la composition sur le
   terrain, les remplaçants (minutes, buts, passes, cartons), les non
   entrés et les informations du match.
   Les notes + / = / −, les commentaires sur les joueurs, le commentaire
   général et « À retenir » n'y sont que si le staff coche la case : le
   document dit alors « interne au staff ». Les avis des joueurs n'y
   figurent jamais.
   Ce qui est imprimé est ce qui est à l'écran, hors plateforme compris.
     - mPdfSheet : la feuille triée (pur : tests/match-pdf.test.mjs).
   Dépend de pdf-kit.js, match-compo.js (MC_SYSTEMS, mcLineOf, mcShort),
   matchs-page.js (editing, matchRow, playerOf), procedure-time.js (BILAN_NOTES).
   ============================================================ */

/* Les joueurs par rubrique. Titulaires : du gardien aux attaquants, de gauche à droite ; les autres par numéro puis nom. */
function mPdfSheet(rows, extras, who, systeme) {
  const defs = MC_SYSTEMS[systeme] || null, lines = ['G', 'D', 'M', 'A'];
  const list = [
    ...rows.map(r => {
      const p = who(r.player_id), slot = defs && r.statut === 'titulaire' && r.poste != null ? r.poste : null;
      return { ...r, nom: playerFullName(p) || 'Joueur', court: mcShort(p), numero: p?.numero ?? null, slot, poste: slot === null ? p?.poste || '' : defs[slot][0] };
    }),
    ...extras.map(x => ({ ...x, court: x.nom, slot: null, poste: '', passes: null })),
  ];
  const line = (x) => { const i = lines.indexOf(x.slot === null ? mcLineOf(x.poste) : defs[x.slot][3]); return i < 0 ? 9 : i; };
  const byNum = (a, b) => (a.numero ?? 999) - (b.numero ?? 999) || a.nom.localeCompare(b.nom, 'fr');
  const pick = (ok, sort) => list.filter(ok).sort(sort);
  return {
    titulaires: pick(x => x.statut === 'titulaire', (a, b) => line(a) - line(b) || (a.slot === null || b.slot === null ? 0 : defs[a.slot][1] - defs[b.slot][1]) || byNum(a, b)),
    remplacants: pick(x => x.statut === 'remplacant', byNum),
    nonEntres: pick(x => x.statut === 'non_entre', byNum),
    autres: pick(x => !x.statut, byNum),
    places: list.filter(x => x.slot !== null),
  };
}
/* « Le Mans FC 2 – 1 Laval » : l'équipe qui reçoit d'abord. */
function mPdfTitle(club, m) {
  const away = m.lieu === 'exterieur', teams = away ? [m.adversaire, club] : [club, m.adversaire];
  const score = [m.score_pour, m.score_contre];
  return score.some(v => v == null) ? teams.join(' – ') : `${teams[0]} ${(away ? score.reverse() : score).join(' – ')} ${teams[1]}`;
}

/* ---------- Dessin ---------- */
/* numeros : faux si aucun joueur du match n'a de numéro, la colonne disparaît. */
function mPdfTable(k, list, width, numeros) {
  const n = (v) => (v == null ? '—' : String(v)), keep = (cells) => cells.slice(numeros ? 0 : 1);
  k.table({
    width, size: 8.2, cols: keep([{ label: 'N°', w: 8.5 }, { label: 'Joueur', w: 38, strong: true }, { label: 'Poste', w: 14 }, { label: 'Min', w: 11, align: 'right' },
      { label: 'Buts', w: 12.5, align: 'right' }, { label: 'Passes', w: 16, align: 'right' }, { label: 'Cartons', w: 19 }]),
    rows: list.map(x => keep([n(x.numero), { text: x.nom, bold: true }, x.poste, n(x.minutes), n(x.buts), n(x.passes),
      [x.cartons_jaunes && (x.cartons_jaunes > 1 ? `${x.cartons_jaunes} jaunes` : 'Jaune'), x.carton_rouge && 'Rouge'].filter(Boolean).join(', ')])),
  });
}
/* Le terrain, 68 × 105 m, on attaque vers le haut : même dessin que l'écran (MC_LINES). */
function mPdfPitch(k, list, systeme, x, y, w) {
  const { doc } = k, s = w / 68, h = 105 * s, box = (a, b, c, d) => doc.rect(x + a * s, y + b * s, c * s, d * s, 'S');
  k.fill(x, y, w, h, PDF_PANEL, 2);
  doc.setDrawColor(...PDF_SOFT);
  doc.setLineWidth(0.22);
  box(1, 1, 66, 103); box(13.85, 1, 40.3, 16.5); box(24.85, 1, 18.3, 5.5); box(13.85, 87.5, 40.3, 16.5); box(24.85, 98.5, 18.3, 5.5);
  doc.line(x + s, y + 52.5 * s, x + 67 * s, y + 52.5 * s);
  doc.circle(x + 34 * s, y + 52.5 * s, 9.15 * s, 'S');
  list.forEach(p => {
    const [label, px, py] = MC_SYSTEMS[systeme][p.slot], cx = x + px / 100 * w, cy = y + py / 100 * h - 1;
    doc.setFillColor(...k.ACC);
    doc.circle(cx, cy, 3, 'F');
    k.font(p.numero == null ? 5 : 7.2, 'bold', [255, 255, 255]);
    k.write(p.numero == null ? label : String(p.numero), cx, cy - (p.numero == null ? 0.85 : 1.25), { align: 'center' });
    k.font(5.8, 'bold', PDF_INK);
    let name = pdfStr(p.court);
    while (name.length > 4 && doc.getTextWidth(name) > 15) name = `${name.slice(0, -2).trimEnd()}…`;
    const half = doc.getTextWidth(name) / 2 + 0.8;   // un piston garde son nom dans le terrain
    k.write(name, Math.min(Math.max(cx, x + half), x + w - half), cy + 3.7, { align: 'center' });
  });
  return h;
}

async function mPdfBuild({ terrain, staff }) {
  const m = { ...editing.orig, ...matchRow() }, sheet = mPdfSheet([...editing.rows.values()], editing.extras, playerOf, editing.systeme);
  const club = myProfile.clubs?.nom || 'Le Mans FC', title = mPdfTitle(club, m);
  const comp = typeof chLabel === 'function' ? chLabel(m) : m.competition, team = teamName(m.team_id);
  const day = new Date(`${m.date_match}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const k = await openPdf({ accent: myProfile.clubs?.color, runTitle: title, runRight: staff ? 'Document interne au staff' : club });
  k.cover({
    kicker: staff ? 'Feuille de match · interne au staff' : 'Feuille de match', title,
    subtitle: [comp, team].filter(Boolean).join(' – '),
    facts: [['Date', day.replace(/^./, c => c.toUpperCase())], ['Heure', m.heure?.slice(0, 5)], ['Lieu', [LIEUX[m.lieu], m.stade].filter(Boolean).join(' – ')],
      ['Système', sheet.places.length ? editing.systeme : '']].filter(([, v]) => v),
  });
  const num = [...sheet.titulaires, ...sheet.remplacants, ...sheet.autres].some(x => x.numero != null);
  const n = sheet.titulaires.length, pitch = terrain && sheet.places.length > 0;
  if (n || pitch) {
    k.section('Titulaires', { keep: pitch ? 92 : 30, note: pitch ? `composition en ${editing.systeme}` : '' });
    const y = k.y, page = k.doc.getNumberOfPages(), w = 58;
    if (n) mPdfTable(k, sheet.titulaires, pitch ? k.CW - w - 5 : k.CW, num);
    if (pitch) {
      const end = k.y, last = k.doc.getNumberOfPages();
      k.doc.setPage(page);
      const h = mPdfPitch(k, sheet.places, editing.systeme, k.W - k.M - w, y, w);
      k.doc.setPage(last);
      k.y = last === page ? Math.max(end, y + h + 5) : end;
    }
  }
  if (sheet.remplacants.length) { k.section('Remplaçants', { keep: 16 }); mPdfTable(k, sheet.remplacants, k.CW, num); }
  const names = (list) => list.map(x => `${x.numero == null ? '' : `${x.numero} `}${x.nom}`).join(', ');
  if (sheet.nonEntres.length) { k.section('Non entrés', { keep: 8 }); k.text(names(sheet.nonEntres), { after: 5 }); }
  if (sheet.autres.length) { k.section('Autres joueurs', { keep: 16, note: 'statut non renseigné' }); mPdfTable(k, sheet.autres, k.CW, num); }
  if (m.infos) { k.section('Informations', { keep: 10 }); k.text(m.infos, { after: 5 }); }
  if (staff) mPdfStaff(k, m, sheet);
  k.save(pdfFileName('feuille-match', m.adversaire, m.date_match, staff ? 'staff' : ''));
}
function mPdfStaff(k, m, sheet) {
  const sign = (note) => BILAN_NOTES.find(n => n.key === note), noted = Object.entries(sheet).filter(([g]) => g !== 'places').flatMap(([, l]) => l).filter(x => x.note || x.commentaire);
  if (noted.length) {
    k.section('Notes du staff', { keep: 20 });
    k.table({ cols: [{ label: 'Joueur', w: 2.4, strong: true }, { label: 'Note', w: 0.7 }, { label: 'Commentaire', w: 6 }], size: 8.2, rows: noted.map(x => [x.nom, { text: sign(x.note)?.sign, bold: true }, x.commentaire]) });
  }
  if (m.commentaire) { k.section('Commentaire général', { keep: 10 }); k.text(m.commentaire, { after: 5 }); }
  if (m.a_retenir) { k.section('À retenir', { keep: 10 }); k.text(m.a_retenir, { after: 5 }); }
}

/* ---------- Choix avant l'export ---------- */
/* Seulement ce que le match contient ; null : annulé. Rien à choisir : pas de question. */
function mPdfOptions() {
  const row = matchRow(), rows = [...editing.rows.values()];
  const has = { terrain: !!editing.systeme && rows.some(r => r.statut === 'titulaire' && r.poste != null),
    staff: !!(row.commentaire || row.a_retenir) || rows.some(r => r.note || (r.commentaire || '').trim()) };
  if (!has.terrain && !has.staff) return Promise.resolve({ terrain: false, staff: false });
  return new Promise((resolve) => {
    const back = document.activeElement, box = el('div', { class: 'modal-backdrop open dlg', 'data-busy': '' });
    box.innerHTML = `<div class="modal dlg-box" role="dialog" aria-modal="true" aria-labelledby="mPdfTitle">
      <h2 class="as-h3" id="mPdfTitle">Feuille de match en PDF</h2>
      ${has.terrain ? '<label class="cp-check"><input type="checkbox" data-pdf="terrain" checked> Composition sur le terrain</label>' : ''}
      ${has.staff ? `<label class="cp-check"><input type="checkbox" data-pdf="staff"> Notes et commentaires du staff</label>
        <p class="field-hint">À garder entre vous : le document porte alors « interne au staff ».</p>` : ''}
      <div class="modal-actions"><button type="button" class="btn" data-pdf-no>Annuler</button><button type="button" class="btn btn-primary" data-pdf-go>Télécharger</button></div></div>`;
    const done = (v) => { box.remove(); back?.focus?.(); resolve(v); };
    const on = (key) => !!box.querySelector(`[data-pdf="${key}"]`)?.checked;
    box.addEventListener('click', (e) => {
      if (e.target === box || e.target.closest('[data-pdf-no]')) done(null);
      else if (e.target.closest('[data-pdf-go]')) done({ terrain: on('terrain'), staff: on('staff') });
    });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();   // Échap ne ferme que cette fenêtre, pas le match
      if (e.key === 'Escape') done(null);
      else if (e.key === 'Tab') {   // le focus reste dans la fenêtre
        const f = [...box.querySelectorAll('input, button')], i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    });
    document.body.append(box);
    box.querySelector('[data-pdf-go]').focus();
  });
}

document.getElementById('mPdf')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (!val('m-adv') || !val('m-date')) return toast('Donnez d’abord un adversaire et une date au match.', 'error');
  const opts = await mPdfOptions();
  if (!opts) return;
  btn.disabled = true;
  try { await mPdfBuild(opts); } catch (err) {
    console.error('Feuille de match non générée', err);
    toast(err.message, 'error');
  } finally { btn.disabled = false; }
});
