/* LMFC Performance — mes-videos-page.js
   Mes vidéos (mes-videos), espace joueur.
   Script sorti de la page pour la politique de contenu (CSP : aucun script en ligne). */
/* Les vidéos envoyées par le staff (sources) et les séquences créées
   par le joueur : deux rubriques, une carte par contenu, jamais de
   doublon. Une séquence s'ouvre directement (voir-video?seq=…).
   Troisième rubrique « Mes matchs » (lmfc_v76.sql, my_matches()) : les matchs que
   le staff lui a ouverts, avec infos, score et sa vidéo du match. Chaque vidéo
   reçue se télécharge (bouton à droite de la carte). */
const PV_TABS = ['videos', 'seqs', 'matchs'];
const pv = { videos: [], seqs: [], matchs: null, urls: new Map(), filter: 'all',
  tab: PV_TABS.includes(new URLSearchParams(location.search).get('tab')) ? new URLSearchParams(location.search).get('tab') : 'videos' };
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/* Séquence ouverte : la liste affichée, dans son ordre, passe au lecteur
   (voir-video) pour Précédent / Suivant. */
document.getElementById('pvContent').addEventListener('click', (e) => {
  if (!e.target.closest('a.vp-card[href*="&seq="]')) return;
  const list = [...document.querySelectorAll('#pvContent a.vp-card[href*="&seq="]')].map(a => {
    const q = new URL(a.href).searchParams;
    return { id: Number(q.get('id')), seq: Number(q.get('seq')), label: a.querySelector('strong')?.textContent || '' };
  });
  try { sessionStorage.setItem('lmfc-vv-list', JSON.stringify(list)); } catch { /* stockage bloqué : pas de Précédent / Suivant */ }
});

(async () => {
  const box = document.getElementById('pvContent');
  try {
    const player = await requirePlayer();
    if (!player) return;
    markReminderOpened();   // relance « vidéos à regarder » ouverte (app.js, lmfc_v59.sql)
    const [{ data: videos, error }, { data: seqs }, mRes] = await Promise.all([
      sb.from('player_videos').select('id, titre, description, created_at, storage_path, thumb, match_id')
        .eq('player_id', player.id).order('created_at', { ascending: false }),
      sb.from('video_sequences').select('*').eq('player_id', player.id),
      sb.rpc('my_matches'),
    ]);
    if (error) throw error;
    // Mes matchs : sans lmfc_v76.sql (PGRST202), la rubrique reste cachée.
    if (mRes.error && mRes.error.code !== 'PGRST202') console.error('Mes matchs illisibles', mRes.error);
    pv.matchs = mRes.error ? null : (mRes.data || []);
    document.getElementById('pvTabMatchs').classList.toggle('hidden', !pv.matchs);
    if (pv.tab === 'matchs' && !pv.matchs) pv.tab = 'videos';
    pv.videos = videos || [];
    pv.dlMatchs = player.telecharge_matchs === true;   // l'administrateur décide (lmfc_v83.sql)
    pv.seqs = (seqs || []).sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
    if (pv.videos.length) {
      try {
        const urls = await videoUrls(pv.videos.map(v => v.storage_path));
        pv.videos.forEach(v => urls.has(v.storage_path) && pv.urls.set(v.id, urls.get(v.storage_path)));
      } catch (e) { console.warn('Miniatures indisponibles', e); }   // la liste reste utilisable
    }
    const answered = pv.seqs.filter(s => seqStatus(s) === 'answered').length;
    document.getElementById('pvSub').textContent = `Bonjour ${player.prenom || player.nom}`
      + (answered ? ` — ${plural(answered, 'retour', 'retours')} de ton staff t’attend${answered > 1 ? 'ent' : ''}.` : ' — ouvre une vidéo, sélectionne une portion : elle devient ta séquence.');
    render();
  } catch (e) {
    console.error('mes-videos', e);
    box.innerHTML = `<p class="text-danger">${escapeHtml(e.message)}</p>`;
  }
})();

function render() {
  document.querySelector('[data-count="videos"]').textContent = pv.videos.length || '';
  document.querySelector('[data-count="seqs"]').textContent = pv.seqs.length || '';
  document.querySelector('[data-count="matchs"]').textContent = pv.matchs?.length || '';
  document.querySelectorAll('#pvTabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === pv.tab)));
  document.getElementById('pvChips').classList.toggle('hidden', pv.tab !== 'seqs' || !pv.seqs.length);
  document.querySelectorAll('#pvChips [data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === pv.filter)));
  const box = document.getElementById('pvContent');
  if (pv.tab === 'matchs') {
    box.innerHTML = pv.matchs.length ? `<div class="vp-cards">${pv.matchs.map(matchCard).join('')}</div>`
      : '<div class="empty">Aucun match pour le moment. Ton staff ne t’en a encore ouvert aucun.</div>';
    return;
  }
  if (pv.tab === 'videos') {
    box.innerHTML = pv.videos.length ? `<div class="vp-cards">${pv.videos.map(v => {
      const list = pv.seqs.filter(s => s.video_id === v.id);
      const back = list.filter(s => seqStatus(s) === 'answered').length;
      return `<div class="vp-card is-video"><a class="vp-card-open" href="voir-video?id=${v.id}">
        ${thumbHtml(pv.urls.get(v.id), 1, 'Source', v.thumb)}
        <span class="vp-card-body">
          <span class="vp-card-top"><strong>${escapeHtml(v.titre)}</strong>${back ? `<span class="vw-status is-attn">${plural(back, 'retour', 'retours')}</span>` : ''}</span>
          <span class="vp-card-meta">${escapeHtml(new Date(v.created_at).toLocaleDateString('fr-FR'))} | ${list.length ? plural(list.length, 'séquence', 'séquences') : 'pas encore de séquence'}</span>
          ${v.description ? `<em>${escapeHtml(v.description).replace(/\n/g, '<br>')}</em>` : ''}
        </span>
      </a>${canDl(v) ? `<button class="vp-card-dl" type="button" data-dl-video="${v.id}" aria-label="Télécharger la vidéo « ${escapeHtml(v.titre)} »" title="Télécharger">
        <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg></button>` : ''}</div>`;
    }).join('')}</div>` : '<div class="empty">Aucune vidéo pour le moment. Ton staff ne t’a encore rien envoyé.</div>';
  } else {
    const list = pv.seqs.filter(s => pv.filter === 'all' || (pv.filter === 'draft' ? !s.submitted_at : !!s.submitted_at));
    box.innerHTML = list.length ? `<div class="vp-cards">${list.map(s => {
      const v = pv.videos.find(x => x.id === s.video_id), len = s.end_sec - s.start_sec, n = (s.drawings || []).length;
      return `<a class="vp-card" href="voir-video?id=${s.video_id}&seq=${s.id}">
        ${thumbHtml(pv.urls.get(s.video_id), s.start_sec, fmtDur(len), s.thumb)}
        <span class="vp-card-body">
          <span class="vp-card-top"><strong>${escapeHtml(s.label || 'Séquence')}</strong>${statusPill(s)}</span>
          <span class="vp-card-meta">${escapeHtml(v?.titre || 'Vidéo')} | ${n ? plural(n, 'annotation', 'annotations') : 'sans habillage'}</span>
        </span>
      </a>`;
    }).join('')}</div>` : `<div class="empty">${pv.seqs.length ? 'Aucune séquence dans ce filtre.' : 'Pas encore de séquence. Ouvre une vidéo, puis « Sélectionner une portion ».'}</div>`;
  }
  loadThumbs(box);
}

document.getElementById('pvTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  pv.tab = b.dataset.tab;
  const u = new URL(location.href);
  if (pv.tab !== 'videos') u.searchParams.set('tab', pv.tab); else u.searchParams.delete('tab');
  history.replaceState(null, '', u);
  render();
});
document.getElementById('pvChips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]'); if (!b) return;
  pv.filter = b.dataset.filter; render();
});

/* Vidéo d'un match : téléchargeable si l'administrateur l'a permis à ce joueur ; les autres, toujours.
   Le Worker décide aussi (seconde signature, lmfc_v83.sql) : ce test ne fait que cacher le bouton. */
const canDl = (v) => !v.match_id || pv.dlMatchs;

/* Télécharger une vidéo reçue. Le lien est signé à la demande par le Worker, qui ne
   signe que les vidéos que la RLS laisse voir à ce compte (player_videos : les siennes) ;
   ?dl=1 : le fichier arrive en pièce jointe, avec le titre pour nom. */
document.getElementById('pvContent').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-dl-video]');
  if (!btn) return;
  const v = pv.videos.find(x => x.id === Number(btn.dataset.dlVideo));
  if (!v) return;
  btn.disabled = true;
  try {
    const u = await videoUrl(v.storage_path);
    if (!u) throw new Error('vidéo introuvable ou non autorisée');
    if (u.startsWith('/api/videos/') && !u.includes('&d=')) throw new Error('l’administrateur du club ne te l’a pas permis');
    const name = (v.titre || 'video').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '-').slice(0, 60);
    const a = document.createElement('a');
    a.href = u.startsWith('/api/videos/') ? `${u}&dl=1&n=${encodeURIComponent(name)}` : u;
    a.download = '';
    document.body.append(a); a.click(); a.remove();
  } catch (err) {
    console.error('Téléchargement de la vidéo impossible', v.id, err);
    toast(`Téléchargement impossible : ${err.message}`, 'error');
  } finally { btn.disabled = false; }
});

/* Un match ouvert par le staff : infos, score, et sa vidéo du match s'il l'a reçue. */
const LIEUX = { domicile: 'Domicile', exterieur: 'Extérieur', neutre: 'Terrain neutre' };
function matchCard(m) {
  const score = m.score_pour != null && m.score_contre != null ? `${m.score_pour} – ${m.score_contre}` : null;
  const when = new Date(`${m.date_match}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
    + (m.heure ? ` à ${String(m.heure).slice(0, 5).replace(':', 'h')}` : '');
  const meta = [m.competition, LIEUX[m.lieu], m.stade].filter(Boolean).map(escapeHtml).join(' | ');
  return `<article class="vp-card mm-card">
    <span class="vp-card-body">
      <span class="vp-card-top"><strong>${m.equipe ? `${escapeHtml(m.equipe)} – ` : ''}${escapeHtml(m.adversaire)}</strong>${score ? `<span class="mm-score" aria-label="Score : ${score}">${score}</span>` : ''}</span>
      <span class="vp-card-meta">${escapeHtml(when)}</span>
      ${meta ? `<span class="vp-card-meta">${meta}</span>` : ''}
      ${m.video_id ? `<span class="mm-actions"><a class="btn btn-sm mm-video" href="voir-video?id=${Number(m.video_id)}">Voir la vidéo du match</a>${pv.dlMatchs
        ? `<button class="btn btn-sm" type="button" data-dl-video="${Number(m.video_id)}">Télécharger</button>` : ''}</span>`
        : '<span class="vp-card-meta">Vidéo du match pas encore disponible.</span>'}
    </span>
  </article>`;
}
