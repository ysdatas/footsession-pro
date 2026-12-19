/* ============================================================
   LMFC Performance — match-autosave.js (Retours de match)
   Enregistrement automatique de la fenêtre d'un match, sans bouton :
     - chaque changement part 0,8 s après le dernier ; adversaire, date et
       compétition partent en quittant le champ (jamais un nom à moitié
       tapé, ni un match créé sur trois lettres) ;
     - seuls les colonnes et les joueurs touchés sont envoyés : deux
       personnes sur le même match n'écrasent pas leurs saisies ;
     - une seule écriture à la fois ; un nouveau match est créé dès que
       l'adversaire et la date sont là, une seule fois même si la réponse
       se perd (uncertain) ;
     - doublon possible : la comparaison (dupDialog) avant d'écrire ;
     - coupure : nouvel essai seul, de plus en plus espacé ;
     - fermer la fenêtre, suivre un lien : l'enregistrement se termine
       d'abord. S'il est impossible, on demande avant d'abandonner.
   L'état vit dans editing.save. Dépend de matchs-page.js (matchRow) et
   des autres match-*.js, chargés avant.
   ============================================================ */

const MSAVE = { delay: 800, timer: null, retryTimer: null, retries: 0, running: null };
const MSAVE_ID = { 'm-adv': 'adversaire', 'm-date': 'date_match', 'm-comp': 'competition' };   // partent en quittant le champ
const MSAVE_TEXT = { new: 'Pas encore enregistré', pending: 'Modifications en attente', saving: 'Enregistrement en cours…', saved: 'Enregistré',
  dup: 'Doublon possible – choisir', error: 'Erreur d’enregistrement – Réessayer' };
const mSaveJson = (v) => JSON.stringify(v ?? null);
const mSaveNetwork = (e) => !e?.code && /fetch|network|load failed|connexion/i.test(e?.message || String(e));

/* ---------- Ce qui est à l'écran, et ce qui en diffère de la base ---------- */
const mSaveRow = () => new Map(Object.entries(matchRow()).map(([k, v]) => [k, mSaveJson(v)]));
/* Une ligne par joueur (JSON). Cartons et feuille de match (lmfc_v33.sql), case du terrain (lmfc_v94.sql) :
   seulement s'ils servent, la fiche reste utilisable sans ces migrations. */
function mSavePlayers() {
  const all = [...editing.rows.values()], v33 = all.some(r => r.cartons_jaunes != null || r.carton_rouge || r.ext_data);
  return new Map(all.map(r => [r.player_id, JSON.stringify({
    player_id: r.player_id, statut: r.statut || null, minutes: r.minutes ?? null, buts: r.buts ?? null, passes: r.passes ?? null,
    note: r.note || null, commentaire: (r.commentaire || '').trim() || null,
    ...(v33 ? { cartons_jaunes: r.cartons_jaunes ?? null, carton_rouge: r.carton_rouge ?? null, ext_data: r.ext_data ?? null } : {}),
    ...mcRowValue(r),
  })]));
}
function mSaveDiff() {
  const s = editing.save, patch = {}, now = mSavePlayers();
  mSaveRow().forEach((json, k) => { if (json !== (s.row.get(k) ?? 'null')) patch[k] = JSON.parse(json); });
  const players = [...now].filter(([id, json]) => s.players.get(id) !== json).map(([, json]) => JSON.parse(json));
  const gone = [...s.players.keys()].filter(id => !now.has(id));
  return { patch, players, gone, any: !!(Object.keys(patch).length || players.length || gone.length) };
}
const mSavePending = () => !!MSAVE.running || !!(editing?.save?.ready && editing.editable && mSaveDiff().any);
/* Ce qui empêche d'enregistrer, en clair ; '' : rien. */
function mSaveBlocked() {
  if (!val('m-adv') || !val('m-date')) return 'Adversaire et date requis pour enregistrer';
  if (val('m-date') < '1950') return 'Date incomplète : vérifiez l’année';
  const bad = [...document.querySelectorAll('#matchModal input[type="number"]')].find(f => f.validity.rangeOverflow || f.validity.rangeUnderflow || f.validity.badInput);
  if (!bad) return '';
  const who = playerOf(Number(bad.closest('[data-player]')?.dataset.player));
  return `${who ? `${playerName(who)}, ${bad.nextElementSibling?.textContent || ''}` : bad.getAttribute('aria-label')} : de ${bad.min} à ${bad.max}`;
}

/* ---------- Ouverture d'un match (openMatch) ---------- */
/* Champs remplis, joueurs pas encore lus : ce qui est à l'écran est ce qui est en base. */
function mSaveStart(twins = []) {
  clearTimeout(MSAVE.timer);
  clearTimeout(MSAVE.retryTimer);
  MSAVE.retries = 0;
  // both : doublons déjà montrés (bandeau de la fenêtre) ou gardés par le staff, on ne les redemande pas.
  editing.save = { row: mSaveRow(), players: new Map(), ready: false, changed: false, hold: null, uncertain: false, both: new Set(twins.map(t => t.id)) };
  mSaveStatus(editing.id ? 'saved' : 'new');
}
function mSaveReady() {
  editing.save.players = mSavePlayers();
  editing.save.ready = true;
  mSaveTouch();   // ce qui a été saisi pendant la lecture des joueurs
}
/* Valeurs apparues après coup sans saisie (accès des joueurs, première ouverture : match-access.js). */
function mSaveBase(keys) {
  const now = mSaveRow();
  keys.forEach(k => { if (editing?.save && now.has(k)) editing.save.row.set(k, now.get(k)); });
}

/* ---------- Indicateur ---------- */
function mSaveStatus(state, detail = '') {
  const b = document.getElementById('mSaveStatus');
  b.classList.toggle('hidden', !editing?.editable);
  b.dataset.state = state;
  b.dataset.detail = detail;
  b.textContent = state === 'saved' && detail ? `${MSAVE_TEXT.saved} – ${detail}` : state === 'invalid' || (state === 'new' && detail) ? detail : MSAVE_TEXT[state];
  b.title = state === 'error' ? `${detail.replace(/\.$/, '')}. Cliquez pour réessayer tout de suite.` : state === 'dup' ? 'Un match du club a la même date et le même adversaire. Cliquez pour comparer.' : '';
}
const mSaveIdentity = () => JSON.stringify([val('m-adv'), val('m-date'), val('m-comp'), val('m-team')]);
/* Doublon laissé en suspens (« Annuler ») : on n'y revient qu'au clic, à la fermeture, ou si la rencontre change. */
const mSaveHeld = () => editing.save.hold !== null && editing.save.hold === mSaveIdentity();

/* Après chaque changement de la fenêtre. */
function mSaveTouch() {
  if (!editing?.save?.ready || !editing.editable) return;
  clearTimeout(MSAVE.timer);
  const state = document.getElementById('mSaveStatus').dataset.state;
  if (!mSaveDiff().any) { if (!MSAVE.running && state !== 'saved') mSaveStatus(editing.id ? 'saved' : 'new'); return; }
  if (mSaveHeld()) return;
  const why = mSaveBlocked();
  if (!MSAVE.running) mSaveStatus(!why ? 'pending' : editing.id ? 'invalid' : 'new', why);
  if (!why) MSAVE.timer = setTimeout(mSaveAuto, MSAVE.delay);
}
function mSaveAuto() {
  if (!editing?.save?.ready || !editing.editable) return;
  const d = mSaveDiff();
  // Encore dans le champ, ou en train de créer un championnat : on attend la fin.
  const typing = MSAVE_ID[document.activeElement?.id] in d.patch || document.getElementById('m-champ')?.value === 'new';
  if (d.any && !typing && !mSaveHeld()) mSaveFlush();
}

/* ---------- Écriture ---------- */
/* Enregistre maintenant. all : jusqu'au bout (fermeture, lien, réunion de doublons). Vrai : tout est en base. */
async function mSaveFlush(all = false) {
  clearTimeout(MSAVE.timer);
  clearTimeout(MSAVE.retryTimer);
  while (MSAVE.running) if (!await MSAVE.running) return false;
  if (!mSavePending()) return true;
  const ed = editing;
  MSAVE.running = mSaveWrite(ed).finally(() => { MSAVE.running = null; });
  const ok = await MSAVE.running;
  if (ed.save.next) { await openMatch(ed.save.next); return true; }   // « Ouvrir l'existant »
  if (editing !== ed) return ok;
  if (ok && all) return mSaveFlush(true);
  if (ok) { mSaveTouch(); return !mSavePending(); }
  if (!all || MSAVE.retries !== 1) return false;
  await new Promise(r => setTimeout(r, 600));   // coupure passagère : un second essai avant de déranger
  return mSaveFlush(true);
}

async function mSaveWrite(ed) {
  const s = ed.save, why = mSaveBlocked();
  if (why) { mSaveStatus(ed.id ? 'invalid' : 'new', why); return false; }
  const d = mSaveDiff(), row = Object.fromEntries([...mSaveRow()].map(([k, json]) => [k, JSON.parse(json)]));
  try {
    const distinct = await mSaveTwins(ed, d, row);
    if (!distinct) return false;
    mSaveStatus('saving');
    const created = !ed.id, sent = created ? row : d.patch;
    if (created) await mSaveCreate(ed, row);
    else if (Object.keys(sent).length) await mSaveUpdate(ed.id, sent);
    Object.entries(sent).forEach(([k, v]) => s.row.set(k, mSaveJson(v)));
    ed.now = { ...(ed.now || ed.orig), ...sent, id: ed.id };   // orig reste le match tel qu'ouvert (matchRow)
    if (sent.hors_plateforme) ed.hadExtras = true;
    s.changed = true;
    if (d.gone.length) {
      const { error } = await sb.from('match_players').delete().eq('match_id', ed.id).in('player_id', d.gone);
      if (error) throw error;
      d.gone.forEach(id => s.players.delete(id));
    }
    if (d.players.length) {
      const { error } = await sb.from('match_players').upsert(d.players.map(r => ({ club_id: myProfile.club_id, match_id: ed.id, ...r })), { onConflict: 'match_id,player_id' });
      if (error) throw error;
      d.players.forEach(r => s.players.set(r.player_id, JSON.stringify(r)));
    }
    if (distinct.length) await markNotDuplicate(ed.id, distinct).catch(e => toast(`Match enregistré, mais la décision « pas un doublon » ne l’est pas : ${e.message}`, 'error'));
    MSAVE.retries = 0;
    if (editing === ed) {
      mSaveStatus('saved', new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
      mSaveAfter(ed, created, d);
    }
    return true;
  } catch (e) {
    mSaveFailed(ed, e);
    return false;
  }
}

async function mSaveUpdate(id, patch) {
  // .select : une modification refusée par la base ne renvoie aucune ligne, sans erreur.
  const { data, error } = await sb.from('matches').update(patch).eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Modification refusée : droits insuffisants, ou match supprimé.');
}
/* Nouveau match. Si la réponse d'un premier essai s'est perdue, il existe peut-être déjà : on le reprend. */
async function mSaveCreate(ed, row) {
  if (ed.save.uncertain) {
    const { data: found, error } = await sb.from('matches').select('id').eq('created_by', myProfile.id).eq('adversaire', row.adversaire)
      .eq('date_match', row.date_match).gte('created_at', new Date(Date.now() - 15 * 60000).toISOString()).order('created_at', { ascending: false }).limit(1);
    if (error) throw error;
    if (found?.length) {
      await mSaveUpdate(found[0].id, row);
      ed.id = found[0].id;
      return;
    }
  }
  const { data, error } = await sb.from('matches').insert({ ...row, club_id: myProfile.club_id }).select('*').single();
  if (error) { ed.save.uncertain = mSaveNetwork(error); throw error; }
  ed.id = data.id;
  ed.orig = data;
}

/* Doublon possible (nouveau match, ou date, adversaire, équipe, compétition changés) : comparer et choisir avant
   d'écrire. Rend les matchs déclarés distincts (souvent aucun) ; null : rien à écrire pour l'instant. */
async function mSaveTwins(ed, d, row) {
  if (ed.id && !['date_match', 'adversaire', 'competition', 'team_id'].some(k => k in d.patch)) return [];
  const cand = { ...row, id: ed.id, team_id: 'team_id' in row ? row.team_id : ed.orig?.team_id ?? null };
  const twins = mhTwins(cand, allMatches, dupOpts()).filter(t => !ed.save.both.has(t.id));
  if (!twins.length) return [];
  mSaveStatus('dup');
  const choice = await dupDialog(cand, twins);   // match-merge.js
  ed.save.hold = null;
  if (!choice) { ed.save.hold = mSaveIdentity(); return null; }
  if (choice === 'open') {
    const { data, error } = await sb.from('matches').select('*').eq('id', twins[0].id).maybeSingle();
    if (error || !data) throw error || new Error('Match introuvable.');
    ed.save.ready = false;   // cette saisie est abandonnée pour l'autre match
    ed.save.next = data;
    return null;
  }
  twins.forEach(t => ed.save.both.add(t.id));
  return choice === 'distinct' ? twins.map(t => t.id) : [];
}

function mSaveFailed(ed, e) {
  console.error('Match non enregistré', e);
  if (editing !== ed) return;
  const msg = e.message || String(e);
  if (mSaveNetwork(e)) {   // coupure : on réessaie seul, 0,6 s d'abord, puis 2, 4, 8… jusqu'à 30 s
    const n = MSAVE.retries++;
    mSaveStatus(n ? 'error' : 'saving', 'Connexion interrompue.');
    MSAVE.retryTimer = setTimeout(mSaveFlush, n ? Math.min(30000, 1000 * 2 ** n) : 600);
    return;
  }
  const text = e.code === '42501' ? 'Enregistrement refusé : droits insuffisants.' : /hors_plateforme/.test(msg) ? updateNeeded('lmfc_v37.sql') : /'(systeme|poste)'|\.(systeme|poste)\b/.test(msg) ? updateNeeded('lmfc_v94.sql') : msg;
  mSaveStatus('error', text);
  toast(text, 'error');
}

/* Ce que l'écran doit à un enregistrement : le match existe (supprimer, vidéo, relances), la feuille a changé. */
function mSaveAfter(ed, created, d) {
  if (MV.match?.id === ed.id) MV.match = ed.now;
  mRemindShow(ed.now);
  if (created) {
    document.getElementById('m-delete').classList.remove('hidden');
    document.getElementById('matchModalTitle').textContent = 'Modifier le match';
    mvShow(ed.now);
    if (!document.activeElement?.closest('#mpList')) renderRows();   // les liens des fiches reviennent à ce match
  } else if (d.players.length || d.gone.length) {
    if (MV.match && MV.videos.length) mvDraw();
    if (MA.ready) maCount();
  }
}

/* ---------- Fermer, quitter ---------- */
/* Fenêtre refermée, par la croix, Échap, le voile ou « Fermer » : on finit d'enregistrer, puis la liste se met à jour. */
async function mSaveClosed() {
  const ed = editing;
  if (!ed?.save || !ed.editable) return;
  if (ed.save.ready && mSavePending()) {
    ed.save.hold = null;
    const ok = await mSaveFlush(true);
    if (editing !== ed) return;   // un autre match est ouvert : il s'occupe de sa liste
    if (!ok) {
      const b = document.getElementById('mSaveStatus'), why = b.dataset.detail || b.textContent;
      if (!await confirmDialog(`Quitter sans tout enregistrer ?\n\n${why}`, { ok: 'Quitter', cancel: 'Revenir au match' })) return openModal('matchModal');
      ed.save.ready = false;
      clearTimeout(MSAVE.retryTimer);
    } else toast('Match enregistré', 'success');
  }
  if (!ed.save.changed) return;
  ed.save.changed = false;
  await loadMatches();
  renderSquad();
}

(function initMatchAutosave() {
  const modal = document.getElementById('matchModal');
  if (!modal) return;
  // Les écouteurs de la liste, du terrain et des accès passent avant : editing est déjà à jour ici.
  ['input', 'change', 'click', 'drop'].forEach(t => modal.addEventListener(t, mSaveTouch));
  modal.addEventListener('focusout', (e) => {
    if (!MSAVE_ID[e.target.id] || !editing?.save?.ready) return;
    clearTimeout(MSAVE.timer);
    MSAVE.timer = setTimeout(mSaveAuto, 200);
  });
  document.getElementById('mSaveStatus').addEventListener('click', (e) => {
    if (!['error', 'dup', 'invalid'].includes(e.currentTarget.dataset.state)) return;
    editing.save.hold = null;
    mSaveFlush();
  });
  let open = false;
  new MutationObserver(() => {
    const on = modal.classList.contains('open');
    if (open && !on) mSaveClosed();
    open = on;
  }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  // Fermer l'onglet ou recharger : le navigateur prévient s'il reste quelque chose à enregistrer.
  window.addEventListener('beforeunload', (e) => { if (mSavePending()) { mSaveAuto(); e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') mSaveAuto(); });
  // Lien de l'application (fiche d'un joueur, vidéo, menu) : on enregistre d'abord, puis on part.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download') || !mSavePending()) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.getAttribute('href').startsWith('#') && a.id !== 'logoutLink') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    mSaveFlush(true).then(ok => (ok ? a.click() : toast('Match non enregistré : regardez le bas de la fenêtre avant de quitter la page.', 'error')));
  }, true);
})();
