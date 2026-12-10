/* ============================================================
   LMFC Performance — messages-page.js (messages, staff)
   Messagerie du club (lmfc_v92.sql, club-chat.js) ; l'administrateur et le
   réathlé ont aussi le lien vers les fils de réathlé (lmfc_v87.sql), avec
   leurs non-lus. Jamais le lecteur (menu et nav.js).
   ============================================================ */

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  const p = ctx.profile;
  fillUserBlock(p.nom || 'Utilisateur', ROLE_LABELS[p.role] || p.role);
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  const rehab = ['admin', 'reathle'].includes(p.role);
  await mountClubChat(document.getElementById('ccRoot'), {
    extra: rehab ? '<a class="cc-extra" href="reathletisation?vue=messages">Fils de réathlé (un par joueur blessé) <span data-cc-rehab></span></a>' : '',
  });
  if (rehab) {
    sb.rpc('rehab_unread').then(({ data, error }) => {
      if (error) return console.warn('Non-lus de réathlé', error.message);
      const n = document.querySelector('[data-cc-rehab]');
      if (n && data) n.textContent = `· ${data} non lu${data > 1 ? 's' : ''}`;
    });
  }
})();
