/* ============================================================
   LMFC Performance — reathle-sessions.js (page reathletisation, onglet Séances)
   Séances de réathlé (lmfc_v84.sql) du mois choisi (‹ Décembre 2026 ›),
   puis les modèles du club. Une séance : date, heure, titre (ouvre
   l'éditeur reathle-seance), joueurs, séances faites, Dupliquer, Supprimer.
   Un modèle : Utiliser (nouvelle séance d'après lui), Modifier, Supprimer.
   Les joueurs : rehabPlayers (reathle-page.js). La RLS décide de ce qui est lu.
   ============================================================ */

const RS = { month: null, rows: [], models: [], seq: 0 };
const rsIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const rsMonthName = (iso) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })
  .format(new Date(`${iso}T12:00`)).replace(/^./, c => c.toUpperCase());
function rsRange(iso) {
  const d = new Date(`${iso.slice(0, 7)}-01T12:00`);
  return { from: rsIso(d), to: rsIso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)) };
}
const rsName = (id) => { const p = (typeof rehabPlayers !== 'undefined' ? rehabPlayers : []).find(x => x.id === Number(id)); return p ? playerFullName(p) : 'Joueur'; };

function bindRehabSessions() {
  RS.month = (() => { try { return sessionStorage.getItem('lmfc.rs.month') || rsIso(new Date()); } catch { return rsIso(new Date()); } })();
  document.getElementById('rsMonth').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rs-month]');
    if (!b) return;
    const d = new Date(`${RS.month.slice(0, 7)}-01T12:00`);
    d.setMonth(d.getMonth() + Number(b.dataset.rsMonth));
    RS.month = rsIso(d);
    try { sessionStorage.setItem('lmfc.rs.month', RS.month); } catch { /* sans stockage */ }
    loadRehabSessions();
  });
  document.getElementById('rehabSessions').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-rs-del]');
    if (!del) return;
    const s = [...RS.rows, ...RS.models].find(x => x.id === Number(del.dataset.rsDel));
    if (s && await rehabDelete(s)) loadRehabSessions();
  });
}

async function loadRehabSessions() {
  const seq = ++RS.seq, { from, to } = rsRange(RS.month);
  document.getElementById('rsMonthName').textContent = rsMonthName(RS.month);
  const [s, m] = await Promise.all([
    sb.from('rehab_sessions').select('id, titre, date_seance, heure, duree_min, lieu, modele, created_by, rehab_session_players(player_id, fait_le, rpe)')
      .eq('modele', false).gte('date_seance', from).lte('date_seance', to)
      .order('date_seance').order('heure', { ascending: true, nullsFirst: false }),
    sb.from('rehab_sessions').select('id, titre, duree_min, objectif, modele, created_by, rehab_blocks(id)').eq('modele', true).order('titre'),
  ]);
  if (seq !== RS.seq) return;
  const err = s.error || m.error;
  if (err) {
    console.error('Séances de réathlé illisibles', err);
    const msg = `<div class="empty">${escapeHtml(rehabError(err))}</div>`;
    document.getElementById('rsList').innerHTML = msg;
    document.getElementById('rsModels').innerHTML = '';
    return;
  }
  RS.rows = s.data || [];
  RS.models = m.data || [];
  renderRehabSessions();
}

function renderRehabSessions() {
  const list = document.getElementById('rsList'), models = document.getElementById('rsModels');
  const today = rsIso(new Date());
  list.innerHTML = !RS.rows.length ? `<div class="empty">Aucune séance de réathlé en ${escapeHtml(rsMonthName(RS.month).toLowerCase())}.</div>`
    : `<table class="table rs-table"><thead><tr><th scope="col">Date</th><th scope="col">Séance</th><th scope="col">Joueurs</th>
        <th scope="col">Faites</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${RS.rows.map(r => {
        const who = r.rehab_session_players || [], done = who.filter(x => x.fait_le).length;
        return `<tr class="${r.date_seance === today ? 'is-today' : ''}">
          <td class="rs-when">${escapeHtml(rhDay(r.date_seance))}<small>${escapeHtml(rhHour(r.heure))}</small></td>
          <td><a class="rs-title" href="reathle-seance?id=${r.id}">${escapeHtml(r.titre)}</a>${r.lieu ? `<small class="text-muted"> | ${escapeHtml(r.lieu)}</small>` : ''}</td>
          <td>${who.length ? escapeHtml(who.map(x => rsName(x.player_id)).join(', ')) : '<span class="text-muted">Personne</span>'}</td>
          <td class="rs-num">${who.length ? `${done}/${who.length}` : '—'}</td>
          <td class="rs-actions"><a class="btn btn-sm" href="reathle-seance?copie=${r.id}">Dupliquer</a>
            ${rehabCanWrite(r) ? `<button class="btn btn-sm rs-del" type="button" data-rs-del="${r.id}">Supprimer</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table>`;
  models.innerHTML = !RS.models.length ? '<div class="empty">Aucun modèle. Dans une séance, « Enregistrer comme modèle » l’ajoute ici.</div>'
    : `<table class="table rs-table"><thead><tr><th scope="col">Modèle</th><th scope="col">Durée</th><th scope="col">Exercices</th>
        <th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${RS.models.map(r => `<tr>
          <td><span class="rs-title">${escapeHtml(r.titre)}</span>${r.objectif ? `<small class="text-muted"> | ${escapeHtml(r.objectif)}</small>` : ''}</td>
          <td class="rs-num">${r.duree_min ? `${r.duree_min} min` : '—'}</td>
          <td class="rs-num">${(r.rehab_blocks || []).length}</td>
          <td class="rs-actions"><a class="btn btn-sm btn-primary" href="reathle-seance?modele=${r.id}">Utiliser</a>
            ${rehabCanWrite(r) ? `<a class="btn btn-sm" href="reathle-seance?id=${r.id}">Modifier</a>
            <button class="btn btn-sm rs-del" type="button" data-rs-del="${r.id}">Supprimer</button>` : ''}</td></tr>`).join('')}</tbody></table>`;
}
