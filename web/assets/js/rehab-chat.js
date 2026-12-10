/* ============================================================
   LMFC Performance — rehab-chat.js : un fil de messagerie de réathlé
   (lmfc_v87.sql), le même pour le staff et le joueur.
     - rehabChatOpen(box, playerId) : le fil du joueur dans box (200 derniers
       messages), la saisie, « Retirer » sur ses messages de moins de 10 min ;
       un seul fil ouvert à la fois ; rehabChatClose() le referme ;
     - temps réel : abonnement Realtime au fil ouvert seulement (Supabase
       applique la règle de lecture) ; coupé quand la page est cachée ;
       repli : relecture toutes les 20 s si l'abonnement ne tient pas ;
     - lu : rehab_thread_read à l'ouverture et à chaque message reçu, page
       visible ; RC.onRead (facultatif) prévient la liste des fils ;
     - envoyé : /api/push/message prévient les destinataires (la base les
       choisit, sans le texte) ;
     - RC.onChange (facultatif) : un message envoyé ou retiré ici ;
     - rehabChatDialog(player, label) : le fil dans une fenêtre (fiche joueur).
   Texte seul, échappé (escapeHtml).
   ============================================================ */

const RC_MISSING = 'La messagerie n’est pas encore installée : passez lmfc_v87.sql dans Supabase.';
const RC = { box: null, pid: null, rows: [], chan: null, live: false, poll: null, onRead: null, onChange: null };
const rcTime = (iso) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  .format(new Date(iso));
const rcMine = (m) => m.sender === window.CURRENT_USER?.id;
const rcCanRetire = (m) => rcMine(m) && !m.retire_le && Date.now() - new Date(m.created_at) < 10 * 60000;

async function rehabChatOpen(box, playerId) {
  rehabChatClose();
  Object.assign(RC, { box, pid: Number(playerId), rows: [], rendered: false });
  box.innerHTML = `<div class="rc">
    <ol class="rc-list" aria-live="polite" aria-label="Messages"><li class="rc-empty">Chargement…</li></ol>
    <form class="rc-form">
      <label class="sr-only" for="rcBody">Votre message</label>
      <textarea id="rcBody" rows="2" maxlength="2000" placeholder="Écrire un message…" required></textarea>
      <button type="submit" class="btn btn-primary">Envoyer</button>
    </form>
    <p class="rc-hint">Texte seul. Pas d’informations médicales détaillées : elles se disent de vive voix.</p>
  </div>`;
  box.querySelector('.rc-form').addEventListener('submit', rcSend);
  box.querySelector('#rcBody').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.target.form.requestSubmit(); }
  });
  box.querySelector('.rc-list').addEventListener('click', rcRetire);
  document.addEventListener('visibilitychange', rcVisibility);
  await rcLoad();
  rcSubscribe();
}

function rehabChatClose() {
  if (RC.chan) sb.removeChannel(RC.chan);
  clearInterval(RC.poll);
  document.removeEventListener('visibilitychange', rcVisibility);
  Object.assign(RC, { box: null, pid: null, rows: [], chan: null, live: false, poll: null });
}

async function rcLoad() {
  const pid = RC.pid;
  const { data, error } = await sb.from('rehab_messages').select('id, sender, auteur, du_joueur, body, created_at, retire_le')
    .eq('player_id', pid).order('created_at', { ascending: false }).limit(200);
  if (pid !== RC.pid) return;   // un autre fil ouvert entre-temps
  if (error) {
    console.error('Messages illisibles', error);
    RC.box.querySelector('.rc-list').innerHTML = `<li class="rc-empty">${escapeHtml(['42P01', 'PGRST205'].includes(error.code)
      ? RC_MISSING : 'Les messages n’ont pas pu être chargés. Vérifiez la connexion.')}</li>`;
    return;
  }
  RC.rows = (data || []).reverse();
  rcRender();
  rcMarkRead();
}

function rcRender() {
  const list = RC.box?.querySelector('.rc-list');
  if (!list) return;
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;   // en bas : on y reste
  list.innerHTML = RC.rows.length ? RC.rows.map(m => `<li class="rc-msg${rcMine(m) ? ' is-me' : ''}${m.retire_le ? ' is-gone' : ''}">
      <div class="rc-meta"><span class="rc-who">${escapeHtml(rcMine(m) ? 'Vous' : m.auteur || 'Staff')}</span>
        <time datetime="${escapeHtml(m.created_at)}">${escapeHtml(rcTime(m.created_at))}</time>
        ${rcCanRetire(m) ? `<button type="button" class="rc-retire" data-rc-retire="${Number(m.id)}">Retirer</button>` : ''}</div>
      <p class="rc-body">${m.retire_le ? 'Message retiré.' : escapeHtml(m.body)}</p></li>`).join('')
    : '<li class="rc-empty">Aucun message pour l’instant.</li>';
  if (stick || !RC.rendered) list.scrollTop = list.scrollHeight;
  RC.rendered = true;
}

async function rcSend(e) {
  e.preventDefault();
  const field = RC.box.querySelector('#rcBody'), btn = RC.box.querySelector('.rc-form button');
  const body = field.value.trim();
  if (!body) return;
  btn.disabled = true;
  const { data, error } = await sb.from('rehab_messages').insert({ player_id: RC.pid, body })
    .select('id, sender, auteur, du_joueur, body, created_at, retire_le').single();
  btn.disabled = false;
  if (error) {
    console.error('Message non envoyé', error);
    toast(['42P01', 'PGRST205'].includes(error.code) ? RC_MISSING
      : error.code === '42501' ? 'Vous ne pouvez pas écrire dans ce fil.' : 'Le message n’a pas été envoyé. Vérifiez la connexion.', 'error');
    return;
  }
  field.value = '';
  rcUpsert(data);
  RC.onChange?.(RC.pid);
  RC.box.querySelector('.rc-list').scrollTop = 1e9;
  siteApi('push/message', { method: 'POST' }, 'Notifications')
    .catch((err) => console.warn('Notification de message non envoyée', err.message));
}

async function rcRetire(e) {
  const b = e.target.closest('[data-rc-retire]');
  if (!b || !await confirmDialog('Retirer ce message ?\n\nSon texte est effacé pour tout le monde ; « Message retiré » reste à sa place.')) return;
  const { error } = await sb.rpc('rehab_message_retire', { p_id: Number(b.dataset.rcRetire) });
  if (error) { console.error('Message non retiré', error); toast(error.message, 'error'); return; }
  const m = RC.rows.find(x => x.id === Number(b.dataset.rcRetire));
  if (m) Object.assign(m, { body: null, retire_le: new Date().toISOString() });
  rcRender();
  RC.onChange?.(RC.pid);
}

function rcUpsert(row) {
  if (!row || Number(row.player_id ?? RC.pid) !== RC.pid) return;
  const i = RC.rows.findIndex(m => m.id === row.id);
  if (i >= 0) RC.rows[i] = { ...RC.rows[i], ...row }; else RC.rows.push(row);
  RC.rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  rcRender();
}

async function rcMarkRead() {
  if (document.visibilityState !== 'visible' || !RC.pid) return;
  const { error } = await sb.rpc('rehab_thread_read', { p_player: RC.pid });
  if (error) console.warn('Fil non marqué comme lu', error.message);
  else RC.onRead?.(RC.pid);
}

/* Realtime sur le fil ouvert ; tant qu'il ne tient pas, relecture toutes les 20 s. */
function rcSubscribe() {
  if (!RC.pid || RC.chan) return;
  RC.chan = sb.channel(`rehab-msg-${RC.pid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rehab_messages', filter: `player_id=eq.${RC.pid}` }, (p) => {
      if (!p.new?.id) return;
      const mineAlready = RC.rows.some(m => m.id === p.new.id);
      rcUpsert(p.new);
      if (!mineAlready && !rcMine(p.new)) rcMarkRead();
    })
    .subscribe((status) => { RC.live = status === 'SUBSCRIBED'; });
  clearInterval(RC.poll);
  RC.poll = setInterval(() => { if (!RC.live && document.visibilityState === 'visible') rcLoad(); }, 20000);
}

function rcVisibility() {
  if (!RC.pid) return;
  if (document.visibilityState === 'hidden') {
    if (RC.chan) sb.removeChannel(RC.chan);
    RC.chan = null; RC.live = false;
  } else { rcLoad(); rcSubscribe(); }
}

/* Fiche joueur : « Messages » pour l'admin, le réathlé et le coach qui le suit (la base décide) ;
   ?messages=1 (lien de la notification) ouvre le fil d'emblée. */
function mountRehabChat(player, level, role) {
  const b = document.getElementById('btnRehabChat');
  if (!b || !player || player.exterieur || level === 'aucun' || !['admin', 'reathle', 'coach'].includes(role)) return;
  const label = playerFullName(player);
  b.classList.remove('hidden');
  b.onclick = () => rehabChatDialog(player, label);
  if (new URL(location.href).searchParams.get('messages') === '1') rehabChatDialog(player, label);
}

/* Fiche joueur : le fil dans une fenêtre, refermée par la croix, Échap ou le voile. */
function rehabChatDialog(player, label) {
  document.getElementById('rcDialog')?.remove();
  const body = el('div', { class: 'rc-dialog-body' });
  const box = el('div', { class: 'modal-backdrop open', id: 'rcDialog' },
    el('div', { class: 'modal rc-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Messages : ${label}` },
      el('h2', { class: 'as-h3' }, `Messages | ${label}`), body));
  box.firstChild.insertAdjacentHTML('afterbegin', '<button type="button" class="modal-x" aria-label="Fermer"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>');
  document.body.append(box);
  new MutationObserver((_, obs) => {
    if (box.classList.contains('open')) return;
    obs.disconnect(); rehabChatClose(); box.remove();
  }).observe(box, { attributes: true, attributeFilter: ['class'] });
  rehabChatOpen(body, player.id).then(() => body.querySelector('#rcBody')?.focus());
}
