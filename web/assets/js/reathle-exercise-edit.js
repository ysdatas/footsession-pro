/* ============================================================
   LMFC Performance — reathle-exercise-edit.js (page reathletisation)
   La fenêtre d'un exercice de la banque (lmfc_v85.sql) : nom, catégorie,
   matériel, muscles, consignes, photo (rehabUpload : stockage « rehab-media »,
   jamais effacée), et MES tags. Son auteur et l'admin le modifient ou le
   suppriment (corbeille) ; les autres le lisent et y posent leurs propres tags.
   ============================================================ */

const RXE = { row: null, image: null, file: null, preview: null, busy: false };
/* « a, b, A » → ['a', 'b'] : sans vide ni doublon (la casse ne compte pas), la première écriture gardée, comme rehab_clean_list. */
const rxList = (v) => String(v || '').split(',').map(x => x.trim()).filter((x, i, all) => x && all.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i);
const rxCanWrite = (r) => !r || rehabCanWrite(r);   // reathle-common.js : l'admin, ou son auteur

function bindExerciseEdit() {
  rxEl('rxForm').addEventListener('submit', (e) => { e.preventDefault(); rxSave(); });
  rxEl('rxFile').addEventListener('change', () => {
    const f = rxEl('rxFile').files[0];
    if (!f) return;
    if (RXE.preview) URL.revokeObjectURL(RXE.preview);
    RXE.file = f; RXE.preview = URL.createObjectURL(f);
    rxPhotoRender();
  });
  rxEl('rxNoPhoto').addEventListener('click', () => { RXE.file = null; RXE.image = null; rxEl('rxFile').value = ''; rxPhotoRender(); });
  rxEl('rxDelete').addEventListener('click', rxDelete);
}

function rxOpen(r) {
  const write = rxCanWrite(r);
  RXE.row = r; RXE.image = r?.image_path || null; RXE.file = null; rxEl('rxFile').value = '';
  rxEl('rxTitle').textContent = r ? r.nom : 'Nouvel exercice';
  rxEl('rxOwner').textContent = r && !write ? 'Exercice d’un autre préparateur : vous pouvez seulement y poser vos tags.' : '';
  rxEl('rxNom').value = r?.nom || '';
  rxEl('rxCategorie').value = r?.categorie || '';
  rxEl('rxMateriel').value = (r?.materiel || []).join(', ');
  rxEl('rxMuscles').value = (r?.muscles || []).join(', ');
  rxEl('rxConsignes').value = r?.consignes || '';
  rxEl('rxTags').value = r ? rxTagsOf(r.id).join(', ') : '';
  ['rxNom', 'rxCategorie', 'rxMateriel', 'rxMuscles', 'rxConsignes', 'rxFile'].forEach(id => { rxEl(id).disabled = !write; });
  rxEl('rxForm').querySelector('label[for="rxFile"]').classList.toggle('hidden', !write);
  rxEl('rxDelete').classList.toggle('hidden', !r || !write);
  rxPhotoRender();
  openModal('rxModal');
  rxEl(write ? 'rxNom' : 'rxTags').focus();
}

/* Aperçu : la photo choisie, sinon celle de l'exercice ; la place est réservée. */
function rxPhotoRender() {
  const url = RXE.file ? RXE.preview : RX.urls.get(RXE.image);
  rxEl('rxPreview').innerHTML = url ? `<img src="${escapeHtml(url)}" alt="Photo de l’exercice" width="240" height="180">`
    : '<span class="text-muted">Aucune photo.</span>';
  rxEl('rxNoPhoto').classList.toggle('hidden', !(RXE.file || RXE.image) || !rxCanWrite(RXE.row));
}

async function rxSave() {
  if (RXE.busy) return;
  const r = RXE.row, write = rxCanWrite(r), nom = rxEl('rxNom').value.trim();
  if (write && !nom) { toast('Le nom est obligatoire.', 'error'); return rxEl('rxNom').focus(); }
  RXE.busy = true; rxEl('rxSave').disabled = true;
  try {
    let id = r?.id;
    if (write) {
      const image_path = RXE.file ? await rehabUpload(RXE.file) : RXE.image;
      const row = { nom, categorie: rxEl('rxCategorie').value.trim() || null, materiel: rxList(rxEl('rxMateriel').value),
        muscles: rxList(rxEl('rxMuscles').value), consignes: rxEl('rxConsignes').value.trim() || null, image_path };
      const q = r ? sb.from('rehab_exercises').update(row).eq('id', r.id) : sb.from('rehab_exercises').insert({ ...row, club_id: window.CURRENT_PROFILE?.club_id });
      const { data, error } = await q.select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Vous ne pouvez pas modifier cet exercice : seul son auteur ou l’administrateur le peut.');
      id = data[0].id;
    }
    await rxSaveTags(id, r ? rxTagsOf(r.id) : []);
    closeModal('rxModal');
    toast(r ? 'Exercice enregistré.' : 'Exercice ajouté à la banque.', 'success');
    await loadRehabExercises();
  } catch (e) {
    console.error('Exercice non enregistré', e);
    toast(rehabError(e, REHAB_BANK), 'error');
  } finally {
    RXE.busy = false; rxEl('rxSave').disabled = false;
  }
}

/* Mes tags : ajoutés et retirés par différence ; la casse seule ne compte pas. */
async function rxSaveTags(id, before) {
  const want = rxList(rxEl('rxTags').value), had = new Set(before.map(x => x.toLowerCase())), keep = new Set(want.map(x => x.toLowerCase()));
  const gone = before.filter(x => !keep.has(x.toLowerCase())), added = want.filter(x => !had.has(x.toLowerCase()));
  if (gone.length) {
    const { error } = await sb.from('rehab_exercise_tags').delete().eq('exercise_id', id).eq('user_id', window.CURRENT_USER?.id).in('label', gone);
    if (error) throw error;
  }
  if (added.length) {
    const { error } = await sb.from('rehab_exercise_tags').upsert(added.map(label => ({ exercise_id: id, label })),
      { onConflict: 'user_id,exercise_id,key', ignoreDuplicates: true });
    if (error) throw error;
  }
}

async function rxDelete() {
  const r = RXE.row;
  if (!r || !await confirmDialog(`Supprimer l’exercice « ${r.nom} » de la banque ?\n\nIl va dans la corbeille ; les séances qui l’utilisent le gardent.`, { ok: 'Supprimer' })) return;
  const { data, error } = await sb.from('rehab_exercises').delete().eq('id', r.id).select('id');
  if (error || !data?.length) {
    if (error) console.error('Exercice non supprimé', error);
    return toast(error ? rehabError(error, REHAB_BANK) : 'Vous ne pouvez pas supprimer cet exercice : seul son auteur ou l’administrateur le peut.', 'error');
  }
  closeModal('rxModal');
  toast('Exercice supprimé.', 'success');
  await loadRehabExercises();
}
