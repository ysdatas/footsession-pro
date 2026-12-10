/* ============================================================
   LMFC Performance — reathle-messages.js : onglet Messages de la page Réathlé
   (lmfc_v87.sql), pour les réathlés et l'administrateur.
     - à gauche, les fils (rehab_threads) : un par joueur, le plus récent en
       haut, non-lus en gras avec leur nombre ; « Écrire à… » ouvre le fil
       d'un joueur qui n'en a pas encore ;
     - à droite, le fil ouvert (rehab-chat.js) ; ?joueur=<id> l'ouvre
       d'emblée (lien de la notification) ;
     - la liste suit les nouveaux messages de tous les fils (Realtime,
       relue au plus une fois par seconde) ; le total des non-lus est dans
       le titre de l'onglet.
   Noms des joueurs : rehabPlayers (reathle-page.js).
   ============================================================ */

const RM = { loaded: false, threads: [], open: null, chan: null, timer: null };

function bindRehabMessages() {
  document.getElementById('rmThreads').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm-open]');
    if (b) rmOpen(Number(b.dataset.rmOpen));
  });
  document.getElementById('rmNew').addEventListener('change', (e) => {
    if (e.target.value) rmOpen(Number(e.target.value));
    e.target.value = '';
  });
  RC.onRead = (pid) => {   // rehab-chat.js : fil lu → plus de non-lus sur sa ligne
    const t = RM.threads.find(x => Number(x.player_id) === pid);
    if (t) { t.non_lus = 0; rmRender(); }
  };
  RC.onChange = () => { clearTimeout(RM.timer); RM.timer = setTimeout(rmLoad, 300); };   // son envoi, en tête de liste
}

async function loadRehabMessages() {
  RM.loaded = true;
  await rmLoad();
  const want = Number(new URL(location.href).searchParams.get('joueur')) || RM.open;
  if (want) rmOpen(want);
  if (!RM.chan) {
    RM.chan = sb.channel('rehab-msg-list')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rehab_messages' }, () => {
        clearTimeout(RM.timer); RM.timer = setTimeout(rmLoad, 1000);
      }).subscribe();
  }
}

async function rmLoad() {
  const { data, error } = await sb.rpc('rehab_threads');
  if (error) {
    console.error('Fils de messages illisibles', error);
    document.getElementById('rmThreads').innerHTML = `<li class="rc-empty">${escapeHtml(error.code === 'PGRST202'
      ? RC_MISSING : 'Les messages n’ont pas pu être chargés. Vérifiez la connexion.')}</li>`;
    return;
  }
  RM.threads = data || [];
  rmRender();
}

// Aujourd'hui : l'heure ; sinon le jour.
const rmWhen = (ts) => (new Date(ts).toDateString() === new Date().toDateString()
  ? new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts))
  : new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(ts)));
const rmName = (pid) => {
  const p = rehabPlayers.find(x => x.id === Number(pid));
  return p ? playerFullName(p) : 'Joueur';
};

function rmRender() {
  const unread = RM.threads.reduce((n, t) => n + (t.non_lus || 0), 0);
  const tab = document.querySelector('[data-rehab-view="messages"]');
  tab.textContent = unread ? `Messages (${unread})` : 'Messages';
  document.getElementById('rmThreads').innerHTML = RM.threads.length ? RM.threads.map(t => {
    const pid = Number(t.player_id), n = t.non_lus || 0;
    return `<li><button type="button" class="rm-thread${n ? ' is-unread' : ''}" data-rm-open="${pid}" aria-current="${pid === RM.open}">
      <strong>${escapeHtml(rmName(pid))}</strong>
      ${n ? `<span class="rm-n" aria-label="${n} non lu${n > 1 ? 's' : ''}">${n}</span>` : `<time datetime="${escapeHtml(t.dernier)}">${escapeHtml(rmWhen(t.dernier))}</time>`}
      <span class="rm-last">${escapeHtml(`${t.auteur || ''} : ${t.apercu || ''}`)}</span></button></li>`;
  }).join('') : '<li class="rc-empty">Aucun message pour l’instant. « Écrire à… » commence un fil.</li>';
  const sel = document.getElementById('rmNew');
  if (sel.options.length <= 1 && rehabPlayers.length) {
    sel.append(...rehabPlayers.map(p => new Option(playerFullName(p), p.id)));
  }
}

function rmOpen(pid) {
  if (!pid) return;
  RM.open = pid;
  document.getElementById('rmHead').textContent = rmName(pid);
  const u = new URL(location.href);
  u.searchParams.set('joueur', pid);
  history.replaceState(null, '', u);
  rmRender();
  rehabChatOpen(document.getElementById('rmChat'), pid);
}

/* Noms des joueurs arrivés après les fils (reathle-page.js). */
function rmNames() {
  rmRender();
  if (RM.open) document.getElementById('rmHead').textContent = rmName(RM.open);
}

/* L'onglet quitté : plus d'abonnement (rehab-chat.js et la liste). */
function rehabMessagesLeave() {
  rehabChatClose();
  if (RM.chan) sb.removeChannel(RM.chan);
  RM.chan = null;
  const u = new URL(location.href);
  if (u.searchParams.has('joueur')) { u.searchParams.delete('joueur'); history.replaceState(null, '', u); }
}
