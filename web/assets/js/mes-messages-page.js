/* ============================================================
   LMFC Performance — mes-messages-page.js (mes-messages, espace joueur)
   Messagerie du club (lmfc_v92.sql, club-chat.js) : le joueur écrit au
   staff de son club, une personne à la fois. S'il a des séances ou des
   messages de réathlé, le lien vers son fil de réathlé (lmfc_v87.sql).
   ============================================================ */

(async () => {
  const player = await requirePlayer();
  if (!player) return;
  await mountClubChat(document.getElementById('ccRoot'), {
    player: true,
    extra: rehabNavOn() ? '<a class="cc-extra" href="ma-reathle?vue=messages">Mon fil de réathlé</a>' : '',
  });
})();
