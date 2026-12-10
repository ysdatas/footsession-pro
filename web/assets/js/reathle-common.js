/* ============================================================
   LMFC Performance — reathle-common.js : séances de réathlé côté staff
   (lmfc_v84.sql), communes à la page Réathlé et à l'éditeur.
     - rehabCanWrite(séance) : l'admin, ou le réathlé qui l'a créée
       (rehab_can_write décide ; ceci ne sert qu'à montrer les boutons) ;
     - rehabNotify() : livre les notifications que la base a mises en file
       pour MES changements (/api/push/calendar, comme le calendrier) ;
     - rehabDelete(séance) : confirmation, corbeille, notifications ;
     - rehabError(e) : le message à montrer (migration absente, refus) ;
     - rehabUpload(fichier) : une photo réduite dans « rehab-media »
       (dossier du club, lmfc_v85.sql) → son chemin.
   ============================================================ */

const REHAB_UPDATE = 'Les séances de réathlé ne sont pas encore installées : passez lmfc_v84.sql dans Supabase.';
const rehabMissing = (e) => ['42P01', 'PGRST205', 'PGRST202', 'PGRST200'].includes(e?.code);
const REHAB_BANK = 'La banque d’exercices n’est pas encore installée : passez lmfc_v85.sql dans Supabase.';
const rehabError = (e, missing = REHAB_UPDATE) => (rehabMissing(e) ? missing : e?.message || String(e));
const rehabCanWrite = (s) => window.CURRENT_PROFILE?.role === 'admin'
  || (window.CURRENT_PROFILE?.role === 'reathle' && s?.created_by === window.CURRENT_USER?.id);

async function rehabNotify() {
  for (let i = 0; i < 8; i++) {
    const r = await siteApi('push/calendar', { method: 'POST' }, 'Notifications')
      .catch((e) => { console.warn('Notifications de réathlé non envoyées', e.message); return null; });
    if (!r?.more) return;
  }
}

/* true si supprimée. Elle part dans la corbeille avec ses exercices et ses joueurs. */
async function rehabDelete(s) {
  const what = s.modele ? `le modèle « ${s.titre} »` : `la séance « ${s.titre} » du ${rhDay(s.date_seance)}`;
  if (!await confirmDialog(`Supprimer ${what} ?\n\nElle va dans la corbeille${s.modele ? '' : ' ; les joueurs sont prévenus si elle était à venir'}.`,
    { ok: 'Supprimer' })) return false;
  const { data, error } = await sb.from('rehab_sessions').delete().eq('id', s.id).select('id');
  if (error) { console.error('Séance de réathlé non supprimée', error); toast(rehabError(error), 'error'); return false; }
  if (!data?.length) { toast('Vous ne pouvez pas supprimer cette séance : seul son auteur ou l’administrateur le peut.', 'error'); return false; }
  toast(s.modele ? 'Modèle supprimé.' : 'Séance supprimée.', 'success');
  await rehabNotify();
  return true;
}

/* Photo d'exercice : JPEG, PNG ou WebP, réduite (shrinkImage, app.js), nom au hasard ; jamais remplacée ni effacée. */
async function rehabUpload(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file?.type || '')) throw new Error('Choisissez une photo en JPEG, PNG ou WebP.');
  const img = await shrinkImage(file, 1280);
  const ext = { 'image/png': 'png', 'image/webp': 'webp' }[img.type] || 'jpg';
  const path = `${window.CURRENT_PROFILE?.club_id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from(REHAB_MEDIA).upload(path, img, { contentType: img.type || 'image/jpeg', upsert: false });
  if (error) { console.error('Photo d’exercice non envoyée', error); throw new Error('La photo n’a pas pu être envoyée. Vérifiez la connexion.'); }
  return path;
}
