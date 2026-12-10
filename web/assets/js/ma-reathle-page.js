/* ============================================================
   LMFC Performance — ma-reathle-page.js (ma-reathle), espace joueur
   Ses séances de réathlé (my_rehab_sessions, lmfc_v84.sql) : à venir, puis
   passées (la plus récente en haut). Chaque séance : quand, où, objectif,
   exercices et leur photo (rehab-view.js, lmfc_v85.sql). Du jour de la séance à J+2 : « Séance faite »
   avec la RPE (1 à 10, échelle de rpe.js) et un ressenti, ou « Pas faite » ;
   rehab_session_done décide. #s12 dans l'adresse : la séance 12 (calendrier).
   ============================================================ */

const MR = { rows: [], open: new Set(), pick: new Map(), urls: new Map() };
const mrIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  const player = await requirePlayer();
  if (!player) return;
  document.querySelector('main').addEventListener('click', mrClick);
  await mrLoad();
  const target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
  target?.scrollIntoView({ block: 'start' });
})();

async function mrLoad() {
  const { data, error } = await sb.rpc('my_rehab_sessions');
  if (error) {
    console.error('Ma réathlé : séances illisibles', error);
    document.getElementById('mrNext').innerHTML = `<div class="empty">${escapeHtml(error.code === 'PGRST202'
      ? 'Les séances de réathlé ne sont pas encore installées.' : 'Tes séances n’ont pas pu être chargées. Vérifie la connexion.')}</div>`;
    return;
  }
  MR.rows = data || [];
  MR.urls = await rehabMediaUrls(MR.rows.flatMap(r => r.blocks || []));   // photos : avant l'affichage, rien ne bouge
  if (typeof rehabNavSet === 'function') rehabNavSet(MR.rows.length > 0);   // player-nav.js
  mrRender();
}

function mrRender() {
  const today = mrIso(new Date());
  const next = MR.rows.filter(r => r.date_seance >= today), past = MR.rows.filter(r => r.date_seance < today).reverse();
  document.getElementById('mrNext').innerHTML = next.length ? next.map(mrCard).join('') : '<div class="empty">Aucune séance prévue.</div>';
  document.getElementById('mrPast').innerHTML = past.length ? past.map(mrCard).join('') : '<p class="text-muted">Aucune séance passée.</p>';
}

function mrCard(r) {
  const today = r.date_seance === mrIso(new Date());
  const where = [r.lieu, r.duree_min ? `${r.duree_min} min` : ''].filter(Boolean).join(' | ');
  return `<article class="card mr-card${today ? ' is-today' : ''}" id="s${r.id}">
    <div class="mr-head"><h3>${escapeHtml(r.titre)}</h3>
      <span class="mr-when">${escapeHtml(`${today ? 'Aujourd’hui' : rhDay(r.date_seance)}${r.heure ? ` à ${rhHour(r.heure)}` : ''}`)}${where ? ` | ${escapeHtml(where)}` : ''}</span></div>
    ${r.objectif ? `<p class="mr-goal">${escapeHtml(r.objectif)}</p>` : ''}
    ${rehabBlocksHtml(r.blocks, MR.urls)}
    ${mrDoneHtml(r)}
  </article>`;
}

/* « Faite » : la réponse, ou la saisie (RPE puis ressenti) si la séance est dans son délai. */
function mrDoneHtml(r) {
  const open = rpeOpen(r.date_seance);
  if (r.fait_le && !MR.open.has(r.id)) {
    return `<div class="mr-done"><p class="mr-done-state">Faite | RPE ${r.rpe} – ${escapeHtml(rpeLabel(r.rpe))}${r.rpe_staff ? ' (saisie par le staff)' : ''}</p>
      ${r.ressenti ? `<p class="text-muted">« ${escapeHtml(r.ressenti)} »</p>` : ''}
      ${open ? `<button class="btn btn-sm" type="button" data-mr-edit="${r.id}">Modifier</button>
        <button class="btn btn-sm" type="button" data-mr-undo="${r.id}">Pas faite</button>` : ''}</div>`;
  }
  if (!open) return r.date_seance > mrIso(new Date()) ? '' : '<div class="mr-done"><p class="text-muted">Pas notée.</p></div>';
  const v = MR.pick.get(r.id) ?? r.rpe ?? null;
  return `<div class="mr-done" role="group" aria-labelledby="mrQ${r.id}">
    <p class="mr-done-state" id="mrQ${r.id}">Séance faite ? Ton effort sur toute la séance :</p>
    <div class="mr-scale">${RPE_SCALE.map(([n, label]) => `<button type="button" data-mr-rpe="${r.id}:${n}" aria-pressed="${n === v}"
      style="--rpe:${rpeColor(n)}" aria-label="${n} – ${escapeHtml(label)}">${n}</button>`).join('')}</div>
    <p class="mr-scale-label" aria-live="polite">${v ? `${v} – ${escapeHtml(rpeLabel(v))}` : ''}</p>
    <label class="sr-only" for="mrTxt${r.id}">Ressenti</label>
    <textarea id="mrTxt${r.id}" rows="2" maxlength="500" placeholder="Ressenti : facile, douleur, gêne…">${escapeHtml(r.ressenti || '')}</textarea>
    <p><button class="btn btn-primary btn-sm" type="button" data-mr-save="${r.id}">Enregistrer</button></p>
  </div>`;
}

async function mrClick(e) {
  const pick = e.target.closest('[data-mr-rpe]'), save = e.target.closest('[data-mr-save]');
  const edit = e.target.closest('[data-mr-edit]'), undo = e.target.closest('[data-mr-undo]');
  if (pick) {
    const [id, n] = pick.dataset.mrRpe.split(':').map(Number);
    MR.pick.set(id, n);
    const card = document.getElementById(`s${id}`);
    card.querySelectorAll('[data-mr-rpe]').forEach(b => b.setAttribute('aria-pressed', String(b === pick)));
    card.querySelector('.mr-scale-label').textContent = `${n} – ${rpeLabel(n)}`;
    return;
  }
  if (edit) { MR.open.add(Number(edit.dataset.mrEdit)); mrRender(); document.querySelector(`#s${edit.dataset.mrEdit} [data-mr-rpe]`)?.focus(); return; }
  if (save) {
    const id = Number(save.dataset.mrSave), rpe = MR.pick.get(id) ?? MR.rows.find(r => r.id === id)?.rpe;
    if (!rpe) return toast('Choisis d’abord ton effort, de 1 à 10.', 'error');
    return mrSend(id, rpe, document.getElementById(`mrTxt${id}`).value, save);
  }
  if (undo) return mrSend(Number(undo.dataset.mrUndo), null, null, undo);
}

async function mrSend(id, rpe, ressenti, btn) {
  btn.disabled = true;
  const { error } = await sb.rpc('rehab_session_done', { p_session: id, p_rpe: rpe, p_ressenti: ressenti });
  btn.disabled = false;
  if (error) { console.error('Séance de réathlé non enregistrée', error); return toast(error.message, 'error'); }
  const r = MR.rows.find(x => x.id === id);
  Object.assign(r, rpe == null ? { fait_le: null, rpe: null, ressenti: null } : { fait_le: r.fait_le || new Date().toISOString(), rpe, ressenti: (ressenti || '').trim() || null, rpe_staff: false });
  MR.open.delete(id); MR.pick.delete(id);
  mrRender();
  toast(rpe == null ? 'Séance remise à faire.' : 'Bien joué, c’est noté !', 'success');
  document.getElementById(`s${id}`)?.querySelector('button')?.focus();
}
