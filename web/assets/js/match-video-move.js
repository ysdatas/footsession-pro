/* ============================================================
   LMFC Performance — match-video-move.js (Retours de match)
   Rubrique « Vidéo et analyse » d'un match : une vidéo mise sur le mauvais
   match se rattache au bon, sans renvoyer le fichier.
     - « Changer de match » : toutes les lignes de cette vidéo (un joueur
       chacune) passent sur le match choisi, titre compris ; séquences,
       capsules, import XML et vues suivent (ils tiennent au fichier et aux
       lignes, pas au match). Si le match n'a plus de vidéo, sa suppression
       est proposée (le match part, ses vidéos restent : lmfc_v75.sql,
       match_id vidé) ;
     - « Rattacher une vidéo déjà envoyée » : une vidéo détachée (son match
       supprimé, ou envoyée hors d'un match) rejoint ce match.
   Droits : ceux de player_videos (RLS) ; une ligne refusée est comptée.
   Dépend de match-video.js (MV, mvLoad, mvTitle, mvCan), matchs-page.js
   (allMatches, matchLabel, deleteMatch), app.js (el, toast).
   ============================================================ */

/* Fenêtre à liste : rend la valeur choisie, ou null. */
function mvChoose(title, body, options, ok) {
  return new Promise((resolve) => {
    const back = document.activeElement;
    const sel = el('select', { 'aria-label': title }, ...options.map(([v, l]) => el('option', { value: v }, l)));
    const no = el('button', { type: 'button', class: 'btn' }, 'Annuler');
    const yes = el('button', { type: 'button', class: 'btn btn-primary' }, ok);
    const box = el('div', { class: 'modal-backdrop open dlg', 'data-busy': '' },
      el('div', { class: 'modal dlg-box', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        el('h2', { class: 'as-h3' }, title), el('p', { class: 'dlg-body' }, body), sel, el('div', { class: 'modal-actions' }, no, yes)));
    const done = (v) => { box.remove(); back?.focus?.(); resolve(v); };
    yes.addEventListener('click', () => done(sel.value));
    no.addEventListener('click', () => done(null));
    box.addEventListener('click', (e) => { if (e.target === box) done(null); });
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') done(null); });
    document.body.append(box);
    sel.focus();
  });
}

async function mvMove(rows) {
  const from = MV.match, others = (allMatches || []).filter(m => m.id !== from.id)
    .sort((a, b) => String(b.date_match).localeCompare(String(a.date_match)));
  if (!others.length) return toast('Aucun autre match : créez d’abord le bon match.', 'error');
  const pick = await mvChoose('Changer de match', `« ${rows[0].titre} » passe sur le match choisi, pour les ${rows.length} joueur${rows.length > 1 ? 's' : ''} qui la voient. Séquences, capsules et import XML suivent.`,
    others.map(m => [m.id, matchLabel(m)]), 'Rattacher');
  if (pick == null) return;
  const to = others.find(m => m.id === Number(pick));
  const { data, error } = await sb.from('player_videos').update({ match_id: to.id, titre: mvTitle(to) })
    .eq('storage_path', rows[0].storage_path).eq('match_id', from.id).select('id');
  if (error) { console.error('Vidéo non rattachée', error); return toast(error.message, 'error'); }
  const n = data?.length || 0;
  toast(`Vidéo rattachée à ${matchLabel(to)}${n < rows.length ? ` (${rows.length - n} ligne${rows.length - n > 1 ? 's' : ''} refusée${rows.length - n > 1 ? 's' : ''})` : ''}.`, n < rows.length ? 'info' : 'success');
  await mvLoad();
  if (!MV.videos.length && n === rows.length) deleteMatch();   // ce match n'a plus de vidéo : le supprimer ? (confirmation dans deleteMatch)
}

/* Vidéos sans match : une par fichier, la plus récente d'abord. */
async function mvAttach() {
  const { data, error } = await sb.from('player_videos').select('id, storage_path, titre, created_at').is('match_id', null)
    .order('created_at', { ascending: false }).limit(2000);
  if (error) { console.error('Vidéos sans match illisibles', error); return toast(error.message, 'error'); }
  const by = new Map();
  (data || []).forEach(v => by.set(v.storage_path, [...(by.get(v.storage_path) || []), v]));
  if (!by.size) return toast('Aucune vidéo détachée : toutes sont déjà rattachées à un match.');
  const pick = await mvChoose('Rattacher une vidéo déjà envoyée', 'Vidéos qui ne sont reliées à aucun match (match supprimé, ou envoyée depuis une fiche joueur).',
    [...by].map(([path, rows]) => [path, `${rows[0].titre} · ${fmtDateFr(rows[0].created_at.slice(0, 10))} · ${rows.length} joueur${rows.length > 1 ? 's' : ''}`]), 'Rattacher');
  if (pick == null) return;
  const { data: got, error: err } = await sb.from('player_videos').update({ match_id: MV.match.id, titre: mvTitle(MV.match) })
    .eq('storage_path', pick).is('match_id', null).select('id');
  if (err) { console.error('Vidéo non rattachée', err); return toast(err.message, 'error'); }
  toast(`Vidéo rattachée à ce match (${got?.length || 0} joueur${(got?.length || 0) > 1 ? 's' : ''}).`, 'success');
  await mvLoad();
}

(() => {
  const box = document.getElementById('mvBox');
  if (!box) return;
  box.querySelector('.mv-tools')?.insertAdjacentHTML('beforeend', '<button type="button" class="btn btn-sm" data-mv-attach>Rattacher une vidéo déjà envoyée</button>');
  box.addEventListener('click', (e) => {
    const mv = e.target.closest('[data-mv-move]'), at = e.target.closest('[data-mv-attach]');
    if (MV.busy || !mvCan() || !MV.match || (!mv && !at)) return;
    if (at) return mvAttach();
    mvMove(MV.videos[Number(mv.dataset.mvMove)]);
  });
})();
