/* ============================================================
   LMFC Performance — analyse-timeline-edit.js
   Gestes et opérations du panneau « Timeline / Codage vidéo »
   (le lecteur et le dessin sont dans analyse-timeline.js).
     - sélectionner : clic = ce clip, lu et ouvert dans le panneau de codage
       tel qu'enregistré (la séquence précédente est d'abord enregistrée) ;
       ⌘ ou Ctrl + clic = ajouter ou retirer ; glisser dans le vide =
       rectangle (toutes les pistes = une plage de temps) ; ⌘A = tout ;
       Échap = rien. Plusieurs séquences : le panneau se ferme, la
       bibliothèque vise la sélection ;
     - rogner : tirer un bord de segment (le gauche pour le début) déplace le
       début ou la fin du clip, l'image suit le bord tiré, l'enregistrement se
       fait au lâcher ;
     - barre de la sélection : descripteurs (action et ses champs) posés sur
       plusieurs clips, tags (bibliothèque à droite), dupliquer ;
     - glisser un clip vers une autre piste, ⌥ + glisser, dupliquer : analyse-timeline-move.js ;
     - créer un clip (vue « Une vidéo ») : I, O, Entrée ; il est créé tout de
       suite, à coder, et s'ouvre dans le panneau.
   Chaque écriture est une transaction (lmfc_v49.sql) et se défait (⌘Z) sans
   écraser ce qui a changé depuis.
   Raccourcis : seulement quand la timeline est au premier plan (dernier clic
   chez elle), sans fenêtre ouverte et sans champ de saisie sous le focus :
   taper dans une fenêtre de codage ne déclenche rien.
   ============================================================ */

/* Sélection : segments surlignés, barre d'actions (seulement s'il y a une sélection). */
function anTlSel() {
  const { sel } = AN.tl, bar = anDockEl('selbar');
  document.querySelectorAll('#anDock .an-tl-lane .an-seg').forEach(s => {
    const id = Number(s.dataset.seq), on = sel.has(id);
    s.classList.toggle('is-on', on); s.setAttribute('aria-pressed', on);
  });
  if (!bar) return;
  bar.hidden = !sel.size;
  bar.innerHTML = !sel.size ? '' : `<strong aria-live="polite">${anPlural(sel.size, 'séquence sélectionnée', 'séquences sélectionnées')}</strong>
    ${sel.size > 1 ? '<button type="button" class="btn btn-sm btn-primary" data-tl="describe">Ajouter des descripteurs</button>' : ''}
    <button type="button" class="btn btn-sm" data-tl="tags">Tags</button>
    <button type="button" class="btn btn-sm" data-tl="dup" data-value="code" title="Nouvelle séquence sur la même vidéo, même découpage, même codage">Dupliquer</button>
    <button type="button" class="btn btn-sm" data-tl="dup" data-value="vide" title="Nouvelle séquence sur la même vidéo, même découpage, à coder">Dupliquer sans le codage</button>
    <button type="button" class="btn btn-sm btn-ghost" data-tl="clear">Annuler la sélection</button>`;
  anLibRender();   // la bibliothèque compte la sélection
}

/* Clic sur un clip : celui-ci seul, lu, et ouvert dans le panneau tel qu'enregistré. La séquence ouverte
   est d'abord enregistrée ; si elle ne peut pas l'être, on reste dessus. force : relire même si c'est elle ;
   play : la lecture continue (clips à la suite, le panneau suit la lecture). */
async function anTlPick(id, force = false, play = false) {
  const tl = AN.tl, c = AN.clips.find(x => x.id === id);
  if (!c) return;
  if (force || AN.draftClip?.id !== id) {
    if (!await anCodeFlush()) return toast(AN_UNSAVED, 'error');
    anOpenCoding(AN.clips.find(x => x.id === id));
  }
  tl.sel = new Set([id]);
  anTlGo(c, 0, play);
  anTlSel();
}
/* Sélection changée autrement (⌘ clic, rectangle, ⌘A, Échap) : une seule séquence s'ouvre, sinon le panneau se ferme. */
function anTlFollowSel() {
  const ids = [...AN.tl.sel];
  if (ids.length === 1) return anTlPick(ids[0]);
  if (AN.bulk && ids.length > 1) return anOpenBulk(ids);
  if (AN.draftClip || AN.bulk) return anCodeClose();
}

/* ---------- Opérations : une transaction chacune, défaisable ---------- */

async function anTlBulk(ids, op, label) {
  try {
    const changes = await anBulk(ids, op);
    if (changes.length) AN.tl.undo.push({ label, changes });
    toast(changes.length ? `${label[0].toUpperCase()}${label.slice(1)} : ${anPlural(changes.length, 'séquence modifiée', 'séquences modifiées')} sur ${ids.length}.`
      : `Rien à changer : ${ids.length > 1 ? 'ces séquences avaient' : 'cette séquence avait'} déjà ces valeurs.`);
    await anReload();
    anPaneSync();
    return true;
  } catch (err) {   // tout ou rien : aucune séquence n'a été modifiée
    toast(err.message.replace(/\([^)]*tags_check[^)]*\)/, '(20 tags au plus par clip)'), 'error');
    return false;
  }
}

/* Bord d'un clip lâché : le découpage est enregistré, le codage n'est pas touché. */
async function anTlSaveTrim(clip, next) {
  if (!await anCodeFlush()) { toast(AN_UNSAVED, 'error'); return anReload(); }
  try {
    await anSaveTimes(clip, next);
    if (AN.draftClip?.id === clip.id) Object.assign(AN.draft, next);   // la sauvegarde automatique ne le remet pas
    AN.tl.undo.push({ label: 'découpage', trim: { id: clip.id, before: { start_sec: clip.start_sec, end_sec: clip.end_sec }, after: next } });
    toast(`${fmtT(next.start_sec)} → ${fmtT(next.end_sec)} (${(next.end_sec - next.start_sec).toFixed(1).replace('.', ',')} s) · enregistré`);
  } catch (err) {
    toast(err.message, 'error');
  }
  await anReload();   // en cas de refus, le segment reprend sa place
  anPaneSync();
}

/* Défait la dernière opération. Groupée : la base ne remet que ce qui n'a pas changé depuis.
   Découpage : seulement si le clip a toujours celui que l'opération lui avait donné. */
async function anTlUndo() {
  if (!await anCodeFlush()) return toast(AN_UNSAVED, 'error');
  const op = AN.tl.undo.pop();
  if (!op) return;
  try {
    if (op.move) await anTlUndoMove(op.move);
    else if (op.created) await anTlUndoCreated(op.created, op.caps);
    else if (op.trim) {
      await anReload();
      const { id, before, after } = op.trim, c = AN.clips.find(x => x.id === id);
      if (!c || c.start_sec !== after.start_sec || c.end_sec !== after.end_sec) return toast('Découpage laissé tel quel : le clip a été modifié depuis.', 'error');
      await anSaveTimes(c, before);
      toast('Découpage rétabli.');
    } else {
      const { restored, kept } = await anUndo(op.changes);
      toast(`Annulé (${op.label}) : ${anPlural(restored, 'séquence rétablie', 'séquences rétablies')}${kept
        ? `, ${kept} laissée${kept > 1 ? 's' : ''} telle${kept > 1 ? 's' : ''} quelle${kept > 1 ? 's' : ''} car modifiée${kept > 1 ? 's' : ''} depuis` : ''}.`);
    }
    await anReload();
    anPaneSync();
  } catch (err) {
    AN.tl.undo.push(op);
    toast(err.message, 'error');
    anTlRender();
  }
}

/* Début (I) et fin (O) marqués : le clip est créé tout de suite, à coder, et s'ouvre dans le panneau (⌘Z le retire). */
async function anTlCreate() {
  const tl = AN.tl, v = AN.videos.find(x => x.id === tl.video), code = anCodePayload({ tags: [] });
  if (tl.mode !== 'video' || AN.players) return;   // analyse d'un match : pas de création ici
  if (!v || tl.in == null || tl.out == null || tl.out - tl.in < 0.5) return toast('Marquez le début (I) puis la fin (O), à une demi-seconde au moins.', 'error');
  anVid().pause();
  try {
    const id = Number(await anSaveCode({ video_id: v.id, label: nextSeqLabel(AN.clips.filter(c => c.video_id === v.id)) }, { start_sec: tl.in, end_sec: tl.out, tags: [] }));
    anTlCreatedUndo('création', [{ id, code }]);
    Object.assign(tl, { in: null, out: null });
    await anReload();
    anTlPick(id, true);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function anTlMark(which) {
  const tl = AN.tl, t = anTlTime(tl.video);
  if (tl.mode !== 'video' || AN.players) return;
  if (t == null) return toast('La vidéo n’est pas chargée.', 'error');
  tl[which] = Math.round(t * 10) / 10;
  if (tl.in != null && tl.out != null && tl.out <= tl.in) tl[which === 'in' ? 'out' : 'in'] = null;   // marques croisées : on garde la dernière posée
  anTlMarks();
}

/* Clip précédent ou suivant de la timeline affichée. */
function anTlStep(d) {
  const items = anTlPlaced(), m = items[items.findIndex(x => x.c.id === AN.tl.cur) + d];
  if (m) anTlPick(m.c.id);
}

/* ---------- Gestes ---------- */

function anTlClick(e) {
  const tl = AN.tl, b = e.target.closest('[data-tl]'), seg = e.target.closest('.an-tl-lane .an-seg');
  if (tl.dragged) { tl.dragged = false; return; }   // fin d'un rognage : ce n'est pas un clic
  if (seg) {   // clic : ce clip seul, lu et ouvert ; ⌘ ou Ctrl : l'ajouter ou le retirer
    const id = Number(seg.dataset.seq);
    if (!(e.metaKey || e.ctrlKey)) return anTlPick(id);
    if (tl.sel.has(id)) tl.sel.delete(id); else tl.sel.add(id);
    anTlSel();
    return anTlFollowSel();
  }
  if (!b || b.disabled) return;
  const act = b.dataset.tl, ids = [...tl.sel];
  if (act === 'toggle') tl.open = !tl.open;
  else if (act === 'mode') Object.assign(tl, { mode: b.dataset.value, in: null, out: null });
  else if (act === 'loop') tl.loop = !tl.loop;
  else if (act === 'full') tl.full = !tl.full;
  else if (act === 'zoom') tl.zoom = AN_TL_ZOOMS[AN_TL_ZOOMS.indexOf(tl.zoom) + Number(b.dataset.value)] ?? tl.zoom;
  else if (act === 'step') return anTlStep(Number(b.dataset.value));
  else if (act === 'in' || act === 'out') return anTlMark(act);
  else if (act === 'create') return anTlCreate();
  else if (act === 'import') return scPick();   // analyse-import.js
  else if (act === 'chrono') return anChronoOpen();   // analyse-chrono.js
  else if (act === 'undo') return anTlUndo();
  else if (act === 'clear') { tl.sel.clear(); anTlSel(); return anTlFollowSel(); }
  else if (act === 'describe') return anOpenBulk(ids);
  else if (act === 'tags') return anLibFocus();
  else if (act === 'dup') return anTlDuplicate(b.dataset.value === 'code');
  anTlRender();
  if (act === 'full') document.getElementById('anDock').focus({ preventScroll: true });
}

async function anTlChange(e) {
  const t = e.target;
  if ('tlVideo' in t.dataset) {
    const all = t.value === 'all';
    Object.assign(AN.tl, { allVids: all, ...(all ? {} : { video: Number(t.value) }), cur: null, in: null, out: null });
    return anTlRender();
  }
  if (!t.dataset.anVideo) return;
  try { await anSaveVideo(Number(t.dataset.id), { [t.dataset.anVideo]: t.value || null }); } catch (err) { toast(err.message, 'error'); }
  await anReload();   // en cas de refus, le menu reprend la valeur enregistrée
}

/* Un bout de segment tiré : le clip est rogné. L'image suit le bord, le découpage part au lâcher. */
function anTlTrim(e, handle) {
  const tl = AN.tl, seg = handle.closest('.an-seg'), edge = handle.dataset.trim, clip = AN.clips.find(c => c.id === Number(seg.dataset.seq));
  const pps = anDockEl('track').getBoundingClientRect().width / anTlDur(), x0 = e.clientX, left = seg.offsetLeft;
  let next = null;
  e.preventDefault();
  tl.trim = true;
  anTlGo(clip, edge === 'start' ? 0 : clip.end_sec - clip.start_sec);
  const move = (ev) => {
    const max = tl.loaded === clip.video_id && tl.dur ? tl.dur : Infinity;
    next = anTrim(clip, edge, (edge === 'start' ? clip.start_sec : clip.end_sec) + (ev.clientX - x0) / pps, max);
    seg.style.left = `${left + (next.start_sec - clip.start_sec) * pps}px`;
    seg.style.width = `${(next.end_sec - next.start_sec) * pps}px`;
    seg.querySelector('.an-seg-t').textContent = `${fmtT(next.start_sec)} → ${fmtT(next.end_sec)}`;
    if (anTlTime(clip.video_id) != null) anVid().currentTime = next[edge === 'start' ? 'start_sec' : 'end_sec'];
  };
  const up = () => {
    seg.removeEventListener('pointermove', move);
    tl.trim = false; tl.dragged = true;
    setTimeout(() => { tl.dragged = false; }, 0);   // le clic qui suit le lâcher est ignoré, pas le suivant
    if (!next || (next.start_sec === clip.start_sec && next.end_sec === clip.end_sec)) return anTlRender();
    anTlSaveTrim(clip, next);
  };
  seg.setPointerCapture(e.pointerId);
  seg.addEventListener('pointermove', move);
  seg.addEventListener('pointerup', up, { once: true });
}

/* Dans le vide de la timeline : un clic déplace la lecture, un glissé trace un rectangle de sélection. */
function anTlDown(e) {
  if (!e.target.closest('button, select, input, video, a')) e.currentTarget.focus({ preventScroll: true });   // raccourcis actifs
  const handle = e.target.closest('[data-trim]'), track = e.target.closest('[data-el="track"]');
  if (handle && !e.button) return anTlTrim(e, handle);
  const seg = e.target.closest('.an-tl-lane .an-seg');
  if (seg && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey) return anTlDrag(e, seg);
  if (!track || e.button || e.target.closest('.an-seg')) return;
  const tl = AN.tl, items = anTlPlaced(), r = track.getBoundingClientRect(), band = anDockEl('band'), add = e.metaKey || e.ctrlKey, x0 = e.clientX, y0 = e.clientY;
  const tAt = (x) => Math.min(1, Math.max(0, (x - r.left) / r.width)) * anTlDur();
  const moved = (ev) => Math.abs(ev.clientX - x0) > 4 || Math.abs(ev.clientY - y0) > 4;
  const move = (ev) => {
    band.hidden = !moved(ev);
    Object.assign(band.style, { left: `${Math.min(x0, ev.clientX) - r.left}px`, top: `${Math.min(y0, ev.clientY) - r.top}px`,
      width: `${Math.abs(ev.clientX - x0)}px`, height: `${Math.abs(ev.clientY - y0)}px` });
  };
  const up = (ev) => {
    track.removeEventListener('pointermove', move);
    band.hidden = true;
    if (moved(ev)) {
      const top = Math.min(y0, ev.clientY), bottom = Math.max(y0, ev.clientY);
      const lanes = [...track.querySelectorAll('.an-tl-lane')].filter(l => { const b = l.getBoundingClientRect(); return b.bottom > top && b.top < bottom; }).map(l => l.dataset.lane);
      const ids = anInRect(items.map(m => ({ id: m.c.id, action: m.c.action, start_sec: m.at, end_sec: m.at + m.dur })), tAt(x0), tAt(ev.clientX), lanes);
      tl.sel = new Set(add ? [...tl.sel, ...ids] : ids);
      anTlFollowSel();
    } else {
      const t = tAt(x0), m = items.find(x => t >= x.at && t < x.at + x.dur);
      if (tl.mode === 'all') { if (m) anTlGo(m.c, t - m.at); } else if (anTlTime() != null) anVid().currentTime = t;
      if (!add) { tl.sel.clear(); anTlFollowSel(); }
    }
    anTlSel();
  };
  track.setPointerCapture(e.pointerId);
  track.addEventListener('pointermove', move);
  track.addEventListener('pointerup', up, { once: true });
}

/* Tab : la séquence suivante, lue et ouverte au codage. Maj + Tab : retour au début de la séquence en
   cours si la lecture y est entrée de plus d'une seconde, sinon la précédente. Sans séquence en cours :
   celle qui suit (ou précède) la tête de lecture. La lecture continue si elle était en marche. */
function anTlSeq(d) {
  const tl = AN.tl, items = anTlPlaced().sort((a, b) => a.at - b.at || a.c.id - b.c.id), playing = !anVid().paused, t = anTlTime();
  const i = items.findIndex(m => m.c.id === tl.cur), cur = items[i]?.c;
  if (d < 0 && cur && tl.loaded === cur.video_id && t != null && t - cur.start_sec > 1) return anTlPick(cur.id, false, playing);
  const at = tl.mode === 'video' ? t ?? 0 : 0;
  const j = i >= 0 ? i + d : d > 0 ? items.findIndex(m => m.at >= at) : items.findLastIndex(m => m.at < at);
  if (items[j]) anTlPick(items[j].c.id, false, playing);
}

function anTlKey(e) {
  const tl = AN.tl, vid = anVid(), mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase(), onButton = !!e.target.closest?.('button');
  const dock = document.getElementById('anDock'), focus = document.activeElement;
  if (!tl.open || !tl.front || e.altKey || document.querySelector('.modal-backdrop.open')) return;
  if (e.target.closest?.('input, select, textarea, [contenteditable]') || (focus && focus !== document.body && !dock.contains(focus))) return;
  if (mod && k === 'a') { tl.sel = new Set(anTlPlaced().map(m => m.c.id)); anTlSel(); anTlFollowSel(); }
  else if (mod && k === 'z') anTlUndo();
  else if (mod) return;
  else if (k === 'escape') { if (tl.sel.size || AN.draftClip || AN.bulk) { tl.sel.clear(); anTlSel(); anTlFollowSel(); } else if (tl.full) { tl.full = false; anTlRender(); } else return; }
  else if (k === 'b') { tl.loop = !tl.loop; anTlMarks(); }
  else if (k === 'i' && tl.mode === 'video') anTlMark('in');
  else if (k === 'o' && tl.mode === 'video') anTlMark('out');
  else if (k === 'enter' && !onButton && tl.mode === 'video') anTlCreate();
  else if (k === 'tab') anTlSeq(e.shiftKey ? -1 : 1);
  else if (e.target === vid || anTlTime() == null) return;   // le lecteur gère lui-même Espace et les flèches
  else if (k === ' ' && !onButton) { if (vid.paused) vid.play(); else vid.pause(); }
  else if (k === 'arrowleft' || k === 'arrowright') vid.currentTime += (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 10 : 2);
  else return;
  e.preventDefault();
}
