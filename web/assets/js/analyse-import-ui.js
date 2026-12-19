/* ============================================================
   LMFC Performance — analyse-import-ui.js
   Fenêtre « Importer un XML Sportscode » de la timeline d'Analyse (vue « Une
   vidéo ») : la vidéo du match ouverte, son XML, et chaque ligne du XML
   reliée à une fiche joueur (analyse-import.js pour la lecture et le plan).
     - Joueurs : une ligne par joueur reconnu (« Tigane BRENNER »), à changer
       ou à ne pas importer ; une ligne qui ne nomme personne se relie à la main ;
     - Actions : chaque action cochée ou non, et ce qu'elle devient (Passe, Tir…
       ou « À coder ») ; choix retenu sur cet appareil (lmfc.sc.map) ;
     - la vidéo n'est envoyée qu'une fois : chaque autre joueur reçoit une ligne
       de vidéo qui pointe sur le même fichier (player_videos.storage_path), le
       fichier n'est retiré du stockage que quand plus aucune ligne ne s'en sert
       (video_path_in_use, lmfc_v74.sql) ;
     - chaque action du XML donne DEUX séquences (lmfc_v96.sql) : le clip
       d'analyse (onglet Analyse, codé, toujours réservé au staff) et la capsule
       du joueur (Vidéos joueurs). Ensuite elles vivent à part : coder, rogner
       ou supprimer l'une ne touche pas l'autre, et les clips que le joueur se
       fait n'entrent jamais dans l'Analyse ;
     - « Capsules visibles par les joueurs » : chacun voit le match et SES
       capsules, pas celles des autres (RLS de video_sequences : son joueur
       seulement) ; sinon elles restent réservées au staff (staff_only).
     - le XML est gardé avec ses liens (sportscode_imports, lmfc_v79.sql) : « Reprendre
       l'import » rouvre la fenêtre sans rechoisir le fichier, pour ajouter d'autres
       actions (déjà là : laissées) ou modifier celles déjà créées (« Modifier aussi… » :
       nouveau codage, même découpage, même titre) ; les séquences créées sont
       numérotées (« Passe 1 », « Passe 2 »…, scNumber).
   Écriture : player_videos (insert), save_sequence_code un clip d'analyse à la fois,
   puis les capsules par lots de 200 ; tout passe par la RLS (staff vidéo, joueur modifiable).
   Ouverte depuis la timeline d'Analyse (scPick, ⌘Z retire l'import quand il ne
   touche que le joueur ouvert) ou depuis un match (scOpen, match-video.js).
   ============================================================ */

const SC_MAX = 20 * 1024 * 1024;   // un export XML de match pèse quelques centaines de Ko
const SC = { plan: null, assign: {}, picks: {}, players: null, busy: false, done: false, file: '', ctx: null, list: [], vids: new Map(), have: new Map(), caps: [] };
const scPlural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const scMapLoad = () => { try { return JSON.parse(localStorage.getItem('lmfc.sc.map')) || {}; } catch { return {}; } };
function scMapSave() {
  const map = scMapLoad();
  Object.entries(SC.picks).forEach(([t, p]) => { map[scNorm(t)] = p; });
  try { localStorage.setItem('lmfc.sc.map', JSON.stringify(map)); } catch { /* sans stockage : deviné la prochaine fois */ }
}
const scName = (id) => playerFullName(SC.players.find(p => p.id === Number(id)) || {});
const scVideo = () => SC.ctx.video;

function scEnsure() {
  if (document.getElementById('scImport')) return;
  document.body.insertAdjacentHTML('beforeend', `<input type="file" id="scFile" accept=".xml,text/xml,application/xml" hidden>
    <div class="modal-backdrop" id="scImport"><div class="modal sc-modal" role="dialog" aria-modal="true" aria-labelledby="scTitle">
      <button type="button" class="modal-x" data-close="scImport" aria-label="Fermer"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      <h2 class="as-h3" id="scTitle">Importer un XML Sportscode</h2>
      <p class="sc-sub" id="scSub"></p>
      <h3 class="as-h4 sc-sec">Joueurs du XML</h3><div class="sc-groups" id="scRows"></div>
      <h3 class="as-h4 sc-sec">Actions</h3><div class="sc-groups" id="scTypes"></div>
      <label class="sc-check" for="scVisible"><input type="checkbox" id="scVisible" checked> Capsules visibles par les joueurs
        <small>chaque action donne un clip d’analyse (staff) et une capsule dans Vidéos joueurs ; chacun voit les siennes, jamais celles des autres</small></label>
      <label class="sc-check" for="scUpdate"><input type="checkbox" id="scUpdate"> Modifier aussi les séquences déjà importées
        <small>elles prennent l’action et les libellés choisis ci-dessus ; leur découpage et leur titre ne changent pas</small></label>
      <label class="sc-off" for="scOff">Décalage <input type="number" id="scOff" step="0.1" value="0"> s
        <small>si la vidéo envoyée ne commence pas au même moment que celle de Sportscode</small></label>
      <p class="sc-status" id="scStatus" role="status" aria-live="polite"></p>
      <div class="modal-actions"><button type="button" class="btn" data-close="scImport">Annuler</button>
        <button type="button" class="btn btn-primary" id="scGo">Créer</button></div>
    </div></div>`);
  document.getElementById('scFile').addEventListener('change', scFileChosen);
  const box = document.getElementById('scImport');
  box.addEventListener('change', (e) => {
    const who = e.target.closest('[data-sc-who]'), on = e.target.closest('[data-sc-on]'), act = e.target.closest('[data-sc-act]');
    if (who) SC.assign[who.dataset.scWho] = who.value;
    if (on) SC.picks[on.dataset.scOn].on = on.checked;
    if (act) Object.assign(SC.picks[act.dataset.scAct], { action: act.value, on: true });
    if (who || on || act) scDraw();
  });
  box.addEventListener('input', (e) => { if (e.target.id === 'scOff') scCount(); });
  document.getElementById('scUpdate').addEventListener('change', scCount);
  document.getElementById('scGo').addEventListener('click', scCreate);
}

/* Ouvre l'import sur une vidéo : ctx = { video (ligne player_videos), clips() (ses séquences déjà là), dur() (durée connue, 0 sinon),
   done(made) (après la création) }. La timeline d'Analyse (scPick) et le match (match-video.js) l'appellent. */
function scOpen(ctx) {
  SC.ctx = ctx;
  scEnsure();
  const input = document.getElementById('scFile');
  input.value = '';
  input.click();
}

/* Bouton de la timeline d'Analyse (vue « Une vidéo ») : la vidéo ouverte ; ⌘Z retire l'import s'il ne touche que ce joueur. */
function scPick() {
  const v = AN.videos.find(x => x.id === AN.tl.video);
  if (AN.tl.mode !== 'video' || !v) return toast('Choisissez d’abord la vue « Une vidéo » et la vidéo du match.', 'error');
  scOpen({ video: v, clips: () => AN.clips.filter(c => c.video_id === v.id), dur: () => (AN.tl.loaded === v.id ? AN.tl.dur : 0),
    done: async (made) => {
          await anReload();
    } });
}

/* Reprendre l'import gardé de cette vidéo (sportscode_imports, lmfc_v79.sql) : pas de fichier à rechoisir. */
async function scResume(ctx) {
  SC.ctx = ctx;
  scEnsure();
  const { data, error } = await sb.from('sportscode_imports').select('file_name, instances, assign')
    .eq('storage_path', ctx.video.storage_path).maybeSingle();
  if (error || !data) {
    if (error) console.error('Import Sportscode gardé illisible', error);
    return toast(error ? error.message : 'Aucun import gardé pour cette vidéo : choisissez le fichier XML.', 'error');
  }
  await scStart(data.instances, data.file_name, data.assign);
}

async function scFileChosen(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > SC_MAX) return toast('Fichier trop lourd pour un export XML de Sportscode (20 Mo au plus).', 'error');
  let list;
  try { list = scRead(await file.text()); } catch (err) {
    console.error('Import Sportscode : lecture impossible', err);
    return toast(err.message, 'error');
  }
  await scStart(list, file.name, null);
}

/* Les lignes de vidéo du même fichier (joueurs qui l'ont) et leurs séquences déjà là : Map pid → video_id, pid → clips. */
async function scLoadHave(v) {
  const { data: rows, error } = await sb.from('player_videos').select('id, player_id').eq('storage_path', v.storage_path);
  if (error) throw error;
  const vids = new Map([[v.player_id, v.id], ...(rows || []).map(r => [r.player_id, r.id])]), have = new Map();
  const { data: clips, error: e2 } = await sb.from('video_sequences').select('id, video_id, player_id, start_sec, end_sec, label')
    .in('video_id', [...vids.values()]).eq('clip_analyse', true);
  if (e2) throw e2;
  (clips || []).forEach(c => have.set(c.player_id, [...(have.get(c.player_id) || []), c]));
  return { vids, have };
}

/* Fenêtre ouverte sur une liste d'actions (fichier choisi ou import gardé) ; saved : liens déjà faits à la main. */
async function scStart(list, fileName, saved) {
  try {
    if (!SC.players) {   // les joueurs que ce compte voit (RLS) : on ne relie qu'à eux
      const { data, error } = await sb.from('players').select('id, nom, prenom, team_id, other_team_ids').order('nom');
      if (error) throw error;
      SC.players = data || [];
    }
    Object.assign(SC, await scLoadHave(scVideo()));
    // À égalité de prénom : les joueurs qui ont la vidéo (le match), puis ceux de l'équipe du joueur de la vidéo.
    const owner = SC.players.find(p => p.id === scVideo().player_id), team = owner?.team_id;
    const prefer = [(p) => SC.vids.has(p.id), (p) => team != null && (p.team_id === team || (p.other_team_ids || []).includes(team))];
    SC.plan = scPlan(list, SC.players, prefer);
  } catch (err) {
    console.error('Import Sportscode : lecture impossible', err);
    return toast(err.message, 'error');
  }
  Object.assign(SC, { file: fileName, done: false, list });
  const known = new Set(SC.players.map(p => String(p.id)));
  SC.assign = Object.fromEntries(SC.plan.rows.map(r => [r.key,
    saved && r.key in saved && (saved[r.key] === '' || known.has(String(saved[r.key]))) ? saved[r.key] : r.player_id ?? '']));
  const map = scMapLoad();
  SC.picks = Object.fromEntries(scTypes(SC.plan, Object.fromEntries(SC.plan.rows.map(r => [r.key, 1])))
    .map(([t]) => [t, map[scNorm(t)] || { action: scGuess(t), on: true }]));
  document.getElementById('scOff').value = '0';
  document.getElementById('scUpdate').checked = !!SC.ctx?.edit;   // « Modifier l'import XML » (match-video.js) : coché d'office
  scDraw();
  openModal('scImport');
}

function scDraw() {
  const linked = SC.plan.rows.filter(r => r.player_id != null).length;
  document.getElementById('scSub').textContent = `${SC.plan.total} actions dans « ${SC.file} » : ${scPlural(linked, 'joueur reconnu', 'joueurs reconnus')}`
    + `${SC.plan.rows.length > linked ? `, ${SC.plan.rows.length - linked} ligne${SC.plan.rows.length - linked > 1 ? 's' : ''} à relier` : ''}. Vidéo « ${scVideo()?.titre || ''} ».`;
  const team = (p) => (window.CLUB_TEAMS || []).find(t => t.id === p.team_id)?.nom;
  const people = SC.players.map(p => [p.id, `${playerFullName(p)}${team(p) ? ` – ${team(p)}` : ''}`]);
  document.getElementById('scRows').innerHTML = SC.plan.rows.map(r => `<div class="sc-row${SC.assign[r.key] ? '' : ' is-off'}">
      <span class="sc-pick"><b>${escapeHtml(r.name)}</b><small>${r.items.length}</small></span>
      <select data-sc-who="${escapeHtml(r.key)}" aria-label="Fiche joueur pour « ${escapeHtml(r.name)} »"><option value="">Ne pas importer</option>${people.map(([id, l]) =>
        `<option value="${id}"${String(id) === String(SC.assign[r.key]) ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></div>`).join('');
  const opts = [['', 'À coder'], ...Object.entries(AN_ACTIONS).map(([a, A]) => [a, A.one])];
  const types = scTypes(SC.plan, SC.assign);
  types.forEach(([t]) => { SC.picks[t] ??= { action: scGuess(t), on: true }; });
  document.getElementById('scTypes').innerHTML = types.length ? types.map(([t, n]) => `<div class="sc-row${SC.picks[t].on ? '' : ' is-off'}">
      <label class="sc-pick"><input type="checkbox" data-sc-on="${escapeHtml(t)}"${SC.picks[t].on ? ' checked' : ''}><b>${escapeHtml(t)}</b><small>${n}</small></label>
      <select data-sc-act="${escapeHtml(t)}" aria-label="Action de l’Analyse pour « ${escapeHtml(t)} »">${opts.map(([v, l]) =>
        `<option value="${v}"${v === SC.picks[t].action ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select></div>`).join('')
    : '<p class="sc-none">Reliez au moins une ligne à un joueur.</p>';
  scCount();
}

const scOff = () => Number(document.getElementById('scOff').value) || 0;
const scDur = () => SC.ctx.dur();
/* Séquences par joueur choisi : { pid: items }. */
function scByPlayer() {
  const by = new Map();
  SC.plan.rows.forEach(r => { const pid = Number(SC.assign[r.key]); if (pid) by.set(pid, [...(by.get(pid) || []), ...r.items]); });
  return by;
}
/* Séquences déjà là pour ce joueur : celles lues à l'ouverture, et celles de la timeline ouverte (Analyse). */
const scClipsOf = (pid) => [...(pid === scVideo().player_id ? SC.ctx.clips() : []), ...(SC.have.get(pid) || [])];
const scUpdating = () => document.getElementById('scUpdate').checked;
function scCount() {
  const by = scByPlayer();
  let n = 0, same = 0, u = 0;
  by.forEach((items, pid) => {
    const r = scDrafts(items, SC.picks, scClipsOf(pid), { off: scOff(), dur: scDur() });
    n += r.out.length; same += r.skipped; u += r.upd.length;
  });
  if (!scUpdating()) u = 0;
  const go = document.getElementById('scGo');
  go.textContent = n || u ? [n && `Créer ${scPlural(n, 'séquence')}`, u && `${n ? 'modifier' : 'Modifier'} ${u}`].filter(Boolean).join(', ')
    + (by.size > 1 ? ` pour ${by.size} joueurs` : '') : 'Rien à créer';
  go.disabled = !(n || u) || SC.busy;
  document.getElementById('scStatus').textContent = same ? `${scPlural(same, 'action déjà importée', 'actions déjà importées')} : ${scUpdating() ? 'modifiées' : 'laissées telles quelles'}.` : '';
}

/* La même vidéo pour chaque joueur choisi : la sienne si elle existe déjà (même fichier), sinon une ligne créée. Rend Map pid → video_id. */
async function scVideos(v, pids, errors) {
  const vids = new Map([[v.player_id, v.id]]), others = pids.filter(p => p !== v.player_id);
  if (!others.length) return vids;
  const { data, error } = await sb.from('player_videos').select('id, player_id').eq('storage_path', v.storage_path).in('player_id', others);
  if (error) throw error;
  (data || []).forEach(h => vids.set(h.player_id, h.id));
  for (const pid of others.filter(p => !vids.has(p))) {
    const row = { club_id: v.club_id, player_id: pid, storage_path: v.storage_path, titre: v.titre, description: v.description ?? null, lieu: v.lieu ?? null,
      ...(v.thumb ? { thumb: v.thumb } : {}), ...(v.match_id ? { match_id: v.match_id } : {}) };   // match : lmfc_v75.sql
    const { data: got, error: err } = await sb.from('player_videos').insert(row).select('id').single();
    if (err) errors.push(`${scName(pid)} : ${err.message}`); else vids.set(pid, got.id);
  }
  return vids;
}

async function scCreate() {
  if (SC.done) return closeModal('scImport');
  if (SC.busy) return;
  const v = scVideo(), by = scByPlayer(), go = document.getElementById('scGo'), status = document.getElementById('scStatus');
  const visible = document.getElementById('scVisible').checked, made = [], caps = [], errors = [];
  let changed = 0;
  SC.busy = true;
  SC.caps = [];
  go.disabled = true;
  scMapSave();
  try {
    const vids = await scVideos(v, [...by.keys()], errors);
    const { data: have, error } = await sb.from('video_sequences').select('id, video_id, start_sec, end_sec, label')
      .in('video_id', [...vids.values()]).eq('clip_analyse', true);
    if (error) throw error;
    const plans = [...by].filter(([pid]) => vids.has(pid)).map(([pid, items]) => {
      const clips = (have || []).filter(c => c.video_id === vids.get(pid));
      const r = scDrafts(items, SC.picks, clips, { off: scOff(), dur: scDur() });
      return { pid, vid: vids.get(pid), out: scNumber(r.out, clips.map(c => c.label)), upd: scUpdating() ? r.upd : [] };
    });
    const jobs = plans.flatMap(p => p.out.map(x => ({ ...x, pid: p.pid, vid: p.vid })));
    const edits = plans.flatMap(p => p.upd.map(x => ({ ...x, pid: p.pid, vid: p.vid })));
    for (const [i, j] of jobs.entries()) {
      go.textContent = `Création… ${i + 1} / ${jobs.length}`;
      try {
        made.push({ id: Number(await anSaveCode({ video_id: j.vid, label: j.label }, j.draft)), code: anCodePayload(j.draft), pid: j.pid });
        caps.push({ club_id: v.club_id, player_id: j.pid, video_id: j.vid, label: j.label || null, start_sec: j.draft.start_sec, end_sec: j.draft.end_sec, staff_only: !visible });
      }
      catch (err) { errors.push(`${scName(j.pid)} : ${err.message}`); }
    }
    // Modifier : nouveau codage ; découpage et titre gardés (save_sequence_code ne change pas le titre d'une séquence).
    for (const [i, j] of edits.entries()) {
      go.textContent = `Modification… ${i + 1} / ${edits.length}`;
      try { await anSaveCode({ id: j.id, video_id: j.vid, label: null }, j.draft); changed++; }
      catch (err) { errors.push(`${scName(j.pid)} : ${err.message}`); }
    }
    // Capsules des joueurs, à part (la RLS ne montre à un joueur que celles de son joueur).
    for (let k = 0; k < caps.length; k += 200) {
      const { data, error: e2 } = await sb.from('video_sequences').insert(caps.slice(k, k + 200)).select('id');
      if (e2) errors.push(`capsules des joueurs : ${e2.message}`); else SC.caps.push(...data.map(r => r.id));
    }
  } catch (err) {
    console.error('Import Sportscode : arrêt', err);
    errors.push(err.message);
  } finally {
    SC.busy = false;
  }
  await scKeep(v);
  if (made.length && !changed && made.every(x => x.pid === v.player_id)) anTlCreatedUndo(`import Sportscode (${made.length})`, made, SC.caps);
  if (errors.length) {
    console.warn('Import Sportscode : refus', errors);
    status.textContent = `${made.length} créée${made.length > 1 ? 's' : ''}. Refusé : ${errors.slice(0, 3).join(' ; ')}${errors.length > 3 ? ` (et ${errors.length - 3} autres)` : ''}`;
    Object.assign(go, { textContent: 'Fermer', disabled: false });
    SC.done = true;   // le bouton ferme : rien n'est recréé
  } else closeModal('scImport');
  await SC.ctx.done(made);
  if (made.length && typeof anChronoAsk === 'function') anChronoAsk(v.id);   // mi-temps pas posées : le chrono est proposé
  if (made.length || changed) {
    toast([made.length && `${scPlural(made.length, 'clip d’analyse', 'clips d’analyse')} pour ${scPlural(new Set(made.map(x => x.pid)).size, 'joueur')}`,
      SC.caps.length && `${scPlural(SC.caps.length, 'capsule')} dans Vidéos joueurs${visible ? ', visibles par chacun' : ', réservées au staff'}`,
      changed && scPlural(changed, 'séquence modifiée', 'séquences modifiées')].filter(Boolean).join(' ; ') + '.', 'success');
  }
}

/* Garde le XML et ses liens pour cette vidéo (sportscode_imports, lmfc_v79.sql) : « Reprendre l'import ». */
async function scKeep(v) {
  const { error } = await sb.from('sportscode_imports').upsert({ club_id: v.club_id, storage_path: v.storage_path, file_name: SC.file.slice(0, 200),
    instances: SC.list, assign: SC.assign, updated_at: new Date().toISOString() }, { onConflict: 'club_id,storage_path' });
  if (error && !['42P01', 'PGRST205'].includes(error.code)) console.warn('Import Sportscode non gardé : il faudra rechoisir le fichier', error.message);
}
