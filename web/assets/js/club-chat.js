/* ============================================================
   LMFC Performance — club-chat.js : messagerie du club (lmfc_v92.sql),
   commune au staff (messages.html) et au joueur (mes-messages.html).
     - à gauche ses conversations (non-lus en gras), « + Nouveau message » :
       une personne (à deux : la conversation existante est reprise) ou
       plusieurs avec un titre (groupe ; le joueur : une personne à la fois) ;
     - à droite la conversation ouverte : messages (200 derniers), saisie,
       « Retirer » sur ses messages de moins de 10 min ; groupe : Ajouter
       (staff), Renommer, Quitter ; téléphone : l'une ou l'autre, retour ;
     - temps réel : abonnement Realtime à la conversation ouverte (la règle de
       lecture s'applique), relecture toutes les 20 s en repli ; lu à
       l'ouverture et à chaque message reçu, page visible ;
     - envoyé : /api/push/chat prévient les autres membres (sans le texte) ;
     - ?c=<id> (lien de la notification) ouvre la conversation.
   Texte seul, échappé (escapeHtml). La base décide de tout.
   Le choix des personnes est dans club-chat-people.js (ccPeople).
   mountClubChat(root, { player, extra })
   ============================================================ */

const CC_MISSING = 'La messagerie du club n’est pas encore installée : passez lmfc_v92.sql dans Supabase.';
const CC = { root: null, player: false, convs: [], open: null, rows: [], chan: null, live: false, poll: null, dir: null, rendered: false };
const ccMine = (m) => m.sender === window.CURRENT_USER?.id;
const ccCanRetire = (m) => ccMine(m) && !m.retire_le && Date.now() - new Date(m.created_at) < 10 * 60000;
const ccName = (c) => c.titre || c.membres.map(m => m.nom).join(', ') || 'Conversation';
const ccWhen = (iso) => {
  const d = new Date(iso), today = new Date().toDateString() === d.toDateString();
  return new Intl.DateTimeFormat('fr-FR', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' }).format(d);
};
const ccTime = (iso) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  .format(new Date(iso));
const $cc = (sel) => CC.root.querySelector(sel);
/* Staff : le nom d'un joueur mène à sa fiche (players.auth_user_id ; la RLS ne rend que les joueurs qu'il voit). */
const ccPlayerIds = new Map();   // auth_user_id → players.id, ou null
async function ccLoadPlayerIds() {
  if (CC.player) return;
  const want = [...new Set(CC.convs.flatMap(c => c.membres.filter(m => m.joueur && !ccPlayerIds.has(m.user_id)).map(m => m.user_id)))];
  if (!want.length) return;
  const { data, error } = await sb.from('players').select('id, auth_user_id').in('auth_user_id', want);
  if (error) return console.warn('Fiches des joueurs de la messagerie illisibles', error.message);
  want.forEach(u => ccPlayerIds.set(u, null));
  (data || []).forEach(p => ccPlayerIds.set(p.auth_user_id, p.id));
}
const ccMember = (m, conv) => {
  const pid = !CC.player && m.joueur && ccPlayerIds.get(m.user_id);
  return pid ? playerLink(pid, m.nom, ' title="Ouvrir sa fiche"', `messages?c=${conv}`) : escapeHtml(m.nom);
};

async function mountClubChat(root, { player = false, extra = '' } = {}) {
  Object.assign(CC, { root, player });
  root.innerHTML = `<div class="cc">
    <aside class="cc-side" aria-label="Conversations">
      <button class="btn btn-primary cc-new" type="button" data-cc-new>+ Nouveau message</button>
      ${extra}
      <ul class="cc-convs" data-cc-convs><li class="rc-empty">Chargement…</li></ul>
    </aside>
    <section class="cc-main" data-cc-main aria-live="polite"><p class="cc-pick">${player ? 'Choisis une conversation, ou écris un nouveau message.' : 'Choisissez une conversation, ou écrivez un nouveau message.'}</p></section>
  </div>`;
  root.addEventListener('click', ccClick);
  document.addEventListener('visibilitychange', ccVisibility);
  await ccLoadConvs();
  const want = Number(takeUrlParam('c'));   // notification : sert une fois (app.js)
  if (want) ccOpen(want);
}

async function ccLoadConvs() {
  const { data, error } = await sb.rpc('club_conversations_list');
  if (error) {
    console.error('Conversations illisibles', error);
    $cc('[data-cc-convs]').innerHTML = `<li class="rc-empty">${escapeHtml(error.code === 'PGRST202' ? CC_MISSING : 'Les conversations n’ont pas pu être chargées.')}</li>`;
    $cc('[data-cc-new]').disabled = true;
    return;
  }
  CC.convs = data || [];
  await ccLoadPlayerIds();
  ccRenderConvs();
}

function ccRenderConvs() {
  $cc('[data-cc-convs]').innerHTML = CC.convs.length ? CC.convs.map(c => `<li>
    <button type="button" class="rm-thread${c.non_lus ? ' is-unread' : ''}" data-cc-open="${Number(c.id)}" aria-current="${Number(c.id) === CC.open}">
      <strong>${escapeHtml(ccName(c))}</strong><time datetime="${escapeHtml(c.dernier)}">${escapeHtml(ccWhen(c.dernier))}</time>
      <span class="rm-last">${c.non_lus ? `<b class="rm-n">${c.non_lus}</b> · ` : ''}${c.apercu ? `${escapeHtml(c.auteur || '')} : ${escapeHtml(c.apercu)}` : 'Pas encore de message'}</span>
    </button></li>`).join('')
    : '<li class="rc-empty">Aucune conversation. « + Nouveau message » pour écrire à quelqu’un du club.</li>';
}

/* ---------- Conversation ouverte ---------- */
async function ccOpen(id) {
  ccUnsubscribe();
  Object.assign(CC, { open: Number(id), rows: [], rendered: false });
  const c = CC.convs.find(x => Number(x.id) === CC.open);
  CC.root.querySelector('.cc').classList.add('is-open');
  const staffGroup = c?.groupe && !CC.player;
  $cc('[data-cc-main]').innerHTML = `
    <header class="cc-head">
      <button type="button" class="btn btn-sm cc-back" data-cc-back aria-label="Retour aux conversations"><span class="arr arr-prev" aria-hidden="true"></span></button>
      <div class="cc-title"><h2 class="as-h3">${!c ? 'Conversation' : c.groupe || c.titre ? escapeHtml(ccName(c)) : c.membres.map(m => ccMember(m, c.id)).join(', ') || 'Conversation'}</h2>
        ${c?.groupe ? `<p class="text-muted">${c.membres.map(m => ccMember(m, c.id)).join(', ')}</p>` : ''}</div>
      ${c?.groupe ? `<div class="cc-acts">${staffGroup ? '<button type="button" class="btn btn-sm" data-cc-add>Ajouter</button>' : ''}
        <button type="button" class="btn btn-sm" data-cc-rename>Renommer</button>
        <button type="button" class="btn btn-sm" data-cc-leave>Quitter</button></div>` : ''}
    </header>
    <div class="rc">
      <ol class="rc-list" aria-label="Messages"><li class="rc-empty">Chargement…</li></ol>
      <form class="rc-form" data-cc-form>
        <label class="sr-only" for="ccBody">Votre message</label>
        <textarea id="ccBody" rows="2" maxlength="2000" placeholder="Écrire un message…" required></textarea>
        <button type="submit" class="btn btn-primary">Envoyer</button>
      </form>
      <p class="rc-hint">Texte seul. Ctrl + Entrée pour envoyer.</p>
    </div>`;
  $cc('[data-cc-form]').addEventListener('submit', ccSend);
  $cc('#ccBody').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.target.form.requestSubmit(); }
  });
  ccRenderConvs();
  await ccLoadMsgs();
  ccSubscribe();
}

async function ccLoadMsgs() {
  const id = CC.open;
  const { data, error } = await sb.from('club_messages').select('id, conversation_id, sender, auteur, body, created_at, retire_le')
    .eq('conversation_id', id).order('created_at', { ascending: false }).limit(200);
  if (id !== CC.open) return;   // une autre conversation ouverte entre-temps
  if (error) {
    console.error('Messages illisibles', error);
    $cc('.rc-list').innerHTML = '<li class="rc-empty">Les messages n’ont pas pu être chargés. Vérifiez la connexion.</li>';
    return;
  }
  CC.rows = (data || []).reverse();
  ccRenderMsgs();
  ccMarkRead();
}

function ccRenderMsgs() {
  const list = $cc('.rc-list');
  if (!list) return;
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;   // en bas : on y reste
  list.innerHTML = CC.rows.length ? CC.rows.map(m => `<li class="rc-msg${ccMine(m) ? ' is-me' : ''}${m.retire_le ? ' is-gone' : ''}">
      <div class="rc-meta"><span class="rc-who">${escapeHtml(ccMine(m) ? 'Vous' : m.auteur || 'Staff')}</span>
        <time datetime="${escapeHtml(m.created_at)}">${escapeHtml(ccTime(m.created_at))}</time>
        ${ccCanRetire(m) ? `<button type="button" class="rc-retire" data-cc-retire="${Number(m.id)}">Retirer</button>` : ''}</div>
      <p class="rc-body">${m.retire_le ? 'Message retiré.' : escapeHtml(m.body)}</p></li>`).join('')
    : '<li class="rc-empty">Aucun message pour l’instant.</li>';
  if (stick || !CC.rendered) list.scrollTop = list.scrollHeight;
  CC.rendered = true;
}

async function ccSend(e) {
  e.preventDefault();
  const field = $cc('#ccBody'), btn = $cc('[data-cc-form] button'), body = field.value.trim();
  if (!body) return;
  btn.disabled = true;
  const { data, error } = await sb.from('club_messages').insert({ conversation_id: CC.open, body })
    .select('id, conversation_id, sender, auteur, body, created_at, retire_le').single();
  btn.disabled = false;
  if (error) {
    console.error('Message non envoyé', error);
    return toast(error.code === '42501' ? 'Vous ne pouvez plus écrire dans cette conversation.' : 'Le message n’a pas été envoyé. Vérifiez la connexion.', 'error');
  }
  field.value = '';
  ccUpsert(data);
  $cc('.rc-list').scrollTop = 1e9;
  ccLoadConvs();
  siteApi('push/chat', { method: 'POST' }, 'Notifications').catch((err) => console.warn('Notification de message non envoyée', err.message));
}

function ccUpsert(row) {
  if (!row || Number(row.conversation_id) !== CC.open) return;
  const i = CC.rows.findIndex(m => m.id === row.id);
  if (i >= 0) CC.rows[i] = { ...CC.rows[i], ...row }; else CC.rows.push(row);
  CC.rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  ccRenderMsgs();
}

async function ccMarkRead() {
  if (document.visibilityState !== 'visible' || !CC.open) return;
  const { error } = await sb.rpc('club_conversation_read', { p_conv: CC.open });
  if (error) return console.warn('Conversation non marquée comme lue', error.message);
  const c = CC.convs.find(x => Number(x.id) === CC.open);
  if (c?.non_lus) { c.non_lus = 0; ccRenderConvs(); }
}

/* Realtime sur la conversation ouverte ; tant qu'il ne tient pas, relecture toutes les 20 s. */
function ccSubscribe() {
  if (!CC.open || CC.chan) return;
  CC.chan = sb.channel(`club-msg-${CC.open}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'club_messages', filter: `conversation_id=eq.${CC.open}` }, (p) => {
      if (!p.new?.id) return;
      const known = CC.rows.some(m => m.id === p.new.id);
      ccUpsert(p.new);
      if (!known && !ccMine(p.new)) { ccMarkRead(); ccLoadConvs(); }
    })
    .subscribe((status) => { CC.live = status === 'SUBSCRIBED'; });
  clearInterval(CC.poll);
  CC.poll = setInterval(() => { if (!CC.live && document.visibilityState === 'visible') { ccLoadMsgs(); ccLoadConvs(); } }, 20000);
}
function ccUnsubscribe() {
  if (CC.chan) sb.removeChannel(CC.chan);
  clearInterval(CC.poll);
  Object.assign(CC, { chan: null, live: false, poll: null });
}
function ccVisibility() {
  if (!CC.open) return;
  if (document.visibilityState === 'hidden') ccUnsubscribe();
  else { ccLoadMsgs(); ccLoadConvs(); ccSubscribe(); }
}

/* ---------- Actions ---------- */
async function ccClick(e) {
  const open = e.target.closest('[data-cc-open]');
  if (open) return ccOpen(open.dataset.ccOpen);
  if (e.target.closest('[data-cc-back]')) {
    ccUnsubscribe(); CC.open = null;
    CC.root.querySelector('.cc').classList.remove('is-open');
    return ccRenderConvs();
  }
  if (e.target.closest('[data-cc-new]')) return ccPeople({ group: !CC.player });
  if (e.target.closest('[data-cc-add]')) return ccPeople({ add: CC.open });
  const retire = e.target.closest('[data-cc-retire]');
  if (retire) {
    if (!await confirmDialog('Retirer ce message ?\n\nSon texte est effacé pour tout le monde ; « Message retiré » reste à sa place.')) return;
    const { error } = await sb.rpc('club_message_retire', { p_id: Number(retire.dataset.ccRetire) });
    if (error) { console.error('Message non retiré', error); return toast(error.message, 'error'); }
    const m = CC.rows.find(x => x.id === Number(retire.dataset.ccRetire));
    if (m) Object.assign(m, { body: null, retire_le: new Date().toISOString() });
    ccRenderMsgs(); return ccLoadConvs();
  }
  if (e.target.closest('[data-cc-rename]')) {
    const c = CC.convs.find(x => Number(x.id) === CC.open);
    const t = await promptDialog('Nom de la conversation', c?.titre || '');
    if (t === null) return;
    const { error } = await sb.rpc('club_conversation_rename', { p_conv: CC.open, p_titre: t });
    if (error) return toast(error.message, 'error');
    await ccLoadConvs(); return ccOpen(CC.open);
  }
  if (e.target.closest('[data-cc-leave]')) {
    if (!await confirmDialog('Quitter cette conversation ?\n\nVous ne la verrez plus. Les autres la gardent.', { ok: 'Quitter' })) return;
    const { error } = await sb.rpc('club_conversation_leave', { p_conv: CC.open });
    if (error) return toast(error.message, 'error');
    ccUnsubscribe(); CC.open = null;
    CC.root.querySelector('.cc').classList.remove('is-open');
    $cc('[data-cc-main]').innerHTML = '<p class="cc-pick">Conversation quittée.</p>';
    return ccLoadConvs();
  }
}
