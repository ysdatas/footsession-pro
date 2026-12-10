/* ============================================================
   LMFC Performance — club-page.js
   Page « Mon club » : identité (nom, couleur, logo), équipes,
   accès par adresse e-mail et membres (admin, analyste vidéo, coach,
   préparateur physique, lecteur, joueur).
   ============================================================ */

let logoFile = null;
let myProfile = null;
let roster = [];        // fiches joueurs du club
let isAdmin = false;
let membersById = new Map();   // profils du club, par id (panneau « Accès »)
/* Fonctions proposées (Donner un accès, fonction d'un membre) : le lecteur
   (scout, lmfc_v22.sql) consulte sans rien modifier, ses équipes ou tout le club. */
const ROLE_CHOICES = { ...ROLE_LABELS, lecteur: 'Lecteur (consultation seule)' };
const noTeamsLabel = (role) => (role === 'lecteur' ? 'Tout le club' : 'Aucune équipe');

(async () => {
  try {
    const ctx = await requireAuth();
    if (!ctx) return;
    myProfile = ctx.profile;
    isAdmin = myProfile.role === 'admin';

    document.getElementById('uName').textContent = myProfile.nom || 'Utilisateur';
    document.getElementById('uRole').textContent = (ROLE_LABELS[myProfile.role] || myProfile.role).toUpperCase();
    document.getElementById('uAvatar').textContent = (myProfile.nom || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });

    const club = myProfile.clubs;
    document.getElementById('clubSub').textContent = club?.nom || 'Club';
    document.getElementById('clubName').value = club?.nom || '';
    const colorInput = document.getElementById('clubColor');
    colorInput.value = club?.color || DEFAULT_CLUB_COLOR;
    // Choisir une couleur l'applique tout de suite à l'interface et
    // l'enregistre (administrateur) : rien à valider en plus.
    let colorTimer = null;
    colorInput.addEventListener('input', () => applyClubColor(colorInput.value));
    colorInput.addEventListener('change', () => {
      if (!isAdmin) return;
      clearTimeout(colorTimer);
      colorTimer = setTimeout(async () => {
        const color = colorInput.value;
        const { error } = await sb.from('clubs').update({ color }).eq('id', myProfile.club_id);
        if (error) {
          console.error('Couleur du club : enregistrement refusé', error);
          applyClubColor(myProfile.clubs?.color);
          colorInput.value = myProfile.clubs?.color || DEFAULT_CLUB_COLOR;
          return toast(`Couleur non enregistrée : ${error.message}`, 'error');
        }
        if (myProfile.clubs) myProfile.clubs.color = color;
        toast('Couleur du club enregistrée', 'success');
      }, 250);
    });

    if (club?.logo_path) {
      const logoUrl = (await signedUrls('logos', [club.logo_path])).get(club.logo_path);
      if (logoUrl) showLogo(logoUrl);
    }

    renderTeams(isAdmin);
    if (isAdmin) {
      for (const id of ['clubName', 'clubColor', 'logoTile']) document.getElementById(id).disabled = false;
      document.getElementById('saveClub').classList.remove('hidden');
      document.getElementById('accessCard').classList.remove('hidden');
    } else {
      document.getElementById('viewerNote').classList.remove('hidden');
    }

    document.getElementById('logoTile').addEventListener('click', () => document.getElementById('clubLogoFile').click());
    document.getElementById('clubLogoFile').addEventListener('change', (e) => {
      logoFile = e.target.files[0] || null;
      if (logoFile) showLogo(URL.createObjectURL(logoFile));
    });

    document.getElementById('saveClub').addEventListener('click', async () => {
      const btn = document.getElementById('saveClub'); btn.disabled = true;
      try {
        const updates = { nom: document.getElementById('clubName').value.trim(), color: document.getElementById('clubColor').value };
        if (logoFile) {
          const path = `${myProfile.club_id}/logo-${Date.now()}.${logoFile.name.split('.').pop()}`;
          const { error: upErr } = await sb.storage.from('logos').upload(path, logoFile, { upsert: true });
          if (upErr) throw upErr;
          updates.logo_path = path;
        }
        const { error } = await sb.from('clubs').update(updates).eq('id', myProfile.club_id);
        if (error) throw error;
        toast('Club mis à jour', 'success');
        setTimeout(() => location.reload(), 700);
      } catch (e) { toast(e.message || 'Erreur', 'error'); }
      finally { btn.disabled = false; }
    });

    await loadMembers();
  } catch (e) {
    document.getElementById('clubSub').textContent = 'Erreur de chargement.';
    console.error('club-page.js init error:', e);
  }
})();

function showLogo(src) {
  const img = document.getElementById('logoPreview');
  img.src = src;
  img.classList.remove('hidden');
  document.getElementById('logoEmpty').classList.add('hidden');
}

const playerName = playerFullName;   // app.js

/* ---------- Accès (e-mail + fonction + fiche) et membres ---------- */
async function loadMembers() {
  const list = document.getElementById('memberList');
  const [{ data: members, error }, { data: players, error: rosterError }, access, , logins] = await Promise.all([   // 4e : exceptions (club-access.js)
    // select('*') : team_id n'existe qu'après lmfc_v7.sql.
    sb.from('profiles').select('*').eq('club_id', myProfile.club_id).order('nom'),
    sb.from('players').select('id, nom, prenom, auth_user_id, team_id').eq('club_id', myProfile.club_id).order('nom'),
    isAdmin ? sb.from('club_access').select('*').is('claimed_at', null).order('created_at', { ascending: false }) : { data: [] },
    isAdmin ? loadAccessExceptions() : null,   // club-access.js (avant : après les membres)
    isAdmin ? sb.rpc('club_member_logins', { p_days: LOGIN_DAYS }) : { data: [] },   // lmfc_v56.sql, club-invite.js
  ]);
  if (logins?.error) console.warn('Dernières connexions indisponibles (lmfc_v56.sql ?)', logins.error.message);
  const loginOf = new Map((logins?.data || []).map(l => [l.profile_id, l]));
  if (error || rosterError) {
    list.innerHTML = `<p class="text-danger">${escapeHtml((error || rosterError).message)}</p>`;
    return;
  }
  roster = players || [];
  membersById = new Map((members || []).map(m => [m.id, m]));
  if (access.error) console.warn('Accès indisponibles (migration platform_v2.sql non passée ?) :', access.error.message);
  const pending = access.data || [];

  if (isAdmin) renderAccess(pending);

  const teams = window.CLUB_TEAMS || [];
  const fiche = (m) => roster.find(p => p.auth_user_id === m.id);
  const rowHtml = (m) => {
    const linked = fiche(m);
    // Équipes du compte (lmfc_v14.sql : plusieurs ; avant : une seule).
    const ids = (m.team_ids?.length ? m.team_ids : [m.team_id]).filter(Boolean);
    const teamsTxt = ids.map(teamName).filter(Boolean).join(', ');
    const acc = isAdmin && m.role !== 'joueur' ? accessSummary(m) : { bits: [], none: false };
    const sub = m.role === 'joueur' ? (linked ? `Fiche : ${escapeHtml(playerName(linked))}` : 'Aucune fiche associée')
      : [m.responsabilite && escapeHtml(respLabel(m.responsabilite)), ROLE_LABELS[m.role] || m.role, teamsTxt && escapeHtml(teamsTxt), ...acc.bits].filter(Boolean).join(' – ')
        + (acc.none ? ' <span class="badge badge-red">Aucun accès</span>' : '');
    const self = m.id === myProfile.id;
    // Coach, préparateur, lecteur : rattachés à une ou plusieurs équipes, ils ne voient qu'elles. Lecteur sans équipe : tout le club (lmfc_v39.sql).
    const reader = m.role === 'lecteur';
    const teamSelect = 'team_ids' in m && teams.length && !['joueur', 'admin', 'reathle'].includes(m.role)   // réathlé : tout le club
      ? `<details class="team-multi" data-reader="${reader}">
          <summary title="Équipes dont ce compte voit${reader ? '' : ' et gère'} les joueurs">${escapeHtml(teamsTxt || noTeamsLabel(m.role))}</summary>
          <div class="team-multi-list" role="group" aria-label="Équipes du compte">
            ${teams.map(t => `<label><input type="checkbox" value="${t.id}"${ids.includes(t.id) ? ' checked' : ''}> ${escapeHtml(t.nom)}</label>`).join('')}
            <small>${reader ? 'Aucune cochée : tout le club, en lecture.' : 'Aucune cochée : aucun joueur, sauf ce que donne « Accès ».'}</small>
          </div>
        </details>` : '';
    const controls = isAdmin && !self
      ? `<div class="member-controls" data-id="${m.id}">
          <select class="role-select" aria-label="Fonction">
            ${Object.keys(ROLE_CHOICES).map(r => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${ROLE_CHOICES[r]}</option>`).join('')}
          </select>
          <select class="player-link-select ${m.role === 'joueur' ? '' : 'hidden'}" aria-label="Fiche joueur">
            <option value="">Choisir le joueur…</option>
            ${linkOptions(m, linked)}
          </select>
          ${teamSelect}
          ${'responsabilite' in m && m.role !== 'joueur' ? `<select class="resp-select" aria-label="Responsabilité (intitulé, sans droit)">${respOptions(m.responsabilite || '')}</select>` : ''}
          ${!['joueur', 'admin'].includes(m.role) ? `<button type="button" class="btn btn-sm" data-rights title="${['lecteur', 'reathle'].includes(m.role) ? 'Exceptions par joueur' : 'Lecture sur toutes les équipes, exceptions par joueur'}">Accès</button>` : ''}
          <button type="button" class="btn btn-sm btn-danger" data-remove>Retirer</button>
        </div>`
      : `<span class="badge badge-gold">${self ? 'Vous | ' : ''}${ROLE_LABELS[m.role] || m.role}</span>`;
    const search = fold(`${m.nom || ''} ${linked ? `${playerName(linked)} ${teamName(linked.team_id) || ''}` : ''} ${ROLE_LABELS[m.role] || ''} ${teamsTxt}`);
    const login = isAdmin ? lastLoginText(loginOf.get(m.id)) : '';
    return `<div class="member-row${acc.none ? ' is-noaccess' : ''}" data-search="${escapeHtml(search)}"><span class="member-name">${escapeHtml(m.nom || 'Membre')}<small>${sub}</small>${login
      ? `<small class="member-login">${escapeHtml(login)}</small>` : ''}</span>${controls}</div>`;
  };
  // Groupes repliés à l'arrivée ; ceux que l'admin a ouverts le restent après une modification.
  const opened = new Set([...list.querySelectorAll('.member-group[open]')].map(g => g.dataset.group));
  list.innerHTML = memberGroups(members || [], fiche, teams).map(([title, rows, hint]) => `
    <details class="member-group${hint ? ' is-warn' : ''}" data-group="${escapeHtml(title)}"${opened.has(title) ? ' open' : ''}>
      <summary>${escapeHtml(title)} <span>${rows.length}</span></summary>
      ${hint ? `<p class="member-hint">${hint}</p>` : ''}
      ${rows.map(rowHtml).join('')}
    </details>`).join('') || '<p class="text-muted">Aucun membre.</p>';
  document.getElementById('memberCount').textContent = members?.length ? `· ${members.length}` : '';
  filterMembers();
}

/* Fiches proposées à un compte : les libres (et la sienne), puis celles d'un autre
   compte, pour réattribuer (lmfc_v37.sql ; l'écran demande confirmation). */
function linkOptions(m, linked) {
  const opt = (p) => `<option value="${p.id}"${linked?.id === p.id ? ' selected' : ''}>${escapeHtml(playerName(p))}</option>`;
  const taken = roster.filter(p => p.auth_user_id && p.auth_user_id !== m.id);
  return roster.filter(p => !taken.includes(p)).map(opt).join('')
    + (taken.length ? `<optgroup label="Liées à un autre compte">${taken.map(p => opt(p).replace('</option>',
      ` – ${escapeHtml(membersById.get(p.auth_user_id)?.nom || 'autre compte')}</option>`)).join('')}</optgroup>` : '');
}

/* Membres rangés : le staff (admin, coach, préparateur), les joueurs dont le
   compte attend sa fiche, puis les joueurs par équipe de leur fiche (ordre
   des équipes du club), enfin ceux sans équipe. Ordre alphabétique partout. */
const ROLE_RANK = { admin: 0, analyste: 1, coach: 2, prepa: 3, reathle: 4, lecteur: 5 };
const fold = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const byName = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' });
function memberGroups(members, fiche, teams) {
  const staff = members.filter(m => m.role !== 'joueur')
    .sort((a, b) => (ROLE_RANK[a.role] ?? 9) - (ROLE_RANK[b.role] ?? 9) || byName(a.nom || '', b.nom || ''));
  const players = members.filter(m => m.role === 'joueur');
  const sortPlayers = (list) => list.sort((a, b) => byName(`${fiche(a)?.nom || ''} ${fiche(a)?.prenom || ''}`, `${fiche(b)?.nom || ''} ${fiche(b)?.prenom || ''}`) || byName(a.nom || '', b.nom || ''));
  const noFiche = players.filter(m => !fiche(m)).sort((a, b) => byName(a.nom || '', b.nom || ''));
  const linked = players.filter(m => fiche(m));
  return [
    ['Staff', staff],
    ['Joueurs sans fiche', noFiche, 'Choisissez leur fiche : sans elle, le joueur ne voit aucune donnée.'],
    ...teams.map(t => [`Joueurs – ${t.nom}`, sortPlayers(linked.filter(m => fiche(m).team_id === t.id))]),
    [teams.length ? 'Joueurs sans équipe' : 'Joueurs', sortPlayers(linked.filter(m => !teams.some(t => t.id === fiche(m).team_id)))],
  ].filter(([, rows]) => rows.length);
}

/* Recherche : seuls les membres dont le nom (compte ou fiche), la fonction ou
   l'équipe contient le texte ; les groupes vides disparaissent. */
function filterMembers() {
  const q = fold(document.getElementById('memberSearch').value.trim());
  document.querySelectorAll('#memberList .member-group').forEach(g => {
    let shown = 0;
    g.querySelectorAll('.member-row').forEach(r => {
      const hit = !q || r.dataset.search.includes(q);
      r.classList.toggle('hidden', !hit);
      shown += hit;
    });
    g.classList.toggle('hidden', !shown);
    if (q && shown) g.open = true;
  });
}
document.getElementById('memberSearch').addEventListener('input', filterMembers);

let pendingAccess = [], inviteReady = false;
function renderAccess(pending) {
  pendingAccess = pending;
  if (!inviteReady) { initInviteForm(); inviteReady = true; }   // club-invite.js (lmfc_v55.sql)
  else document.getElementById('accTeams').innerHTML = teamChecks('accTeam');
  const sel = document.getElementById('accPlayer');
  const taken = new Set(pending.map(a => a.player_id).filter(Boolean));
  sel.innerHTML = '<option value="">Choisir le joueur…</option>' + roster
    .filter(p => !p.auth_user_id && !taken.has(p.id))
    .map(p => `<option value="${p.id}">${escapeHtml(playerName(p))}</option>`).join('');
  syncAccessForm();
  document.getElementById('pendingList').innerHTML = pending.length
    ? `<div class="access-list"><h4>En attente de première connexion</h4>${pending.map(a => {
        const p = roster.find(x => x.id === a.player_id);
        // Staff sans périmètre (invitation d'avant lmfc_v55.sql) : la base ne l'activera pas tant qu'il manque.
        const scope = scopeText(a), missing = needsScope(a.role) && !scope;
        const sub = [respLabel(a.responsabilite), ROLE_LABELS[a.role] || a.role, p && playerName(p), scope].filter(Boolean).map(escapeHtml).join(' | ');
        return `<div class="member-row"><span class="member-name">${escapeHtml(a.nom || a.email)}<small>${a.nom ? `${escapeHtml(a.email)} | ` : ''}${sub}${missing
            ? ' <span class="badge badge-red" title="Le compte restera sans accès à sa connexion tant que ses équipes ne sont pas choisies">Périmètre à définir</span>' : ''}</small></span>
          <span class="acc-actions">${needsScope(a.role) ? `<button class="btn btn-sm${missing ? ' btn-primary' : ''}" type="button" data-access-scope="${a.id}">Périmètre…</button>` : ''}
          <button class="btn btn-sm" type="button" data-access-delete="${a.id}">Annuler</button></span></div>`;
      }).join('')}</div>`
    : '';
}

// « Donner un accès » : les rôles proches de l'administration sont regroupés.
const accAdminOption = document.getElementById('accRole').querySelector('option[value="admin"]');
accAdminOption.before(new Option(ROLE_CHOICES.analyste, 'analyste'));
accAdminOption.before(new Option(ROLE_CHOICES.reathle, 'reathle'));   // lmfc_v80.sql
accAdminOption.before(new Option(ROLE_CHOICES.lecteur, 'lecteur'));
const syncAccessForm = () => syncInviteForm();   // club-invite.js : joueur, périmètre du staff

document.getElementById('accessForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('accEmail').value.trim().toLowerCase();
  const role = document.getElementById('accRole').value;
  const playerId = Number(document.getElementById('accPlayer').value) || null;
  if (role === 'joueur' && !playerId) return toast('Choisissez la fiche du joueur.', 'error');
  const f = inviteFields();   // club-invite.js : nom, responsabilité, équipes, lecture club
  if (f.error) return toast(f.error, 'error');
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    const { error } = await sb.from('club_access').insert({
      club_id: myProfile.club_id, email, role, player_id: role === 'joueur' ? playerId : null, created_by: myProfile.id, ...f,
    });
    if (error) throw error;
    e.target.reset(); syncAccessForm();
    toast('Accès enregistré : il s’activera à la première connexion avec cette adresse.', 'success');
    await loadMembers();
  } catch (err) {
    console.error('Accès non enregistré', err);
    toast(err.code === '23505' ? 'Cette adresse ou ce joueur a déjà un accès en attente.'
      : /perimetre/.test(err.message || '') ? 'Choisissez au moins une équipe, ou « Lecture sur toutes les équipes ».'
      : /team_ids|lecture_club|responsabilite|nom/.test(err.message || '') ? updateNeeded('lmfc_v55.sql')
      : /club_access/.test(err.message || '') ? updateNeeded('platform_v2.sql') : err.message, 'error');
  } finally { if (btn) btn.disabled = false; }
});

document.getElementById('pendingList').addEventListener('click', async (e) => {
  const s = e.target.closest('[data-access-scope]');
  if (s) { if (await editInviteScope(pendingAccess.find(a => a.id === Number(s.dataset.accessScope)))) await loadMembers(); return; }   // club-invite.js
  const b = e.target.closest('[data-access-delete]'); if (!b) return;
  const { error } = await sb.from('club_access').delete().eq('id', Number(b.dataset.accessDelete));
  if (error) return toast(error.message, 'error');
  await loadMembers();
});

/* Fonction d’un membre : Admin / Coach / Préparateur / Lecteur directement ; Joueur une fois la fiche choisie. */
document.getElementById('memberList').addEventListener('change', async (e) => {
  const box = e.target.closest('.member-controls'); if (!box) return;
  const profileId = box.dataset.id;
  // Responsabilité (lmfc_v55.sql) : un intitulé, sans droit ; le rôle et les équipes restent ceux choisis.
  if (e.target.classList.contains('resp-select')) {
    const { data, error } = await sb.from('profiles').update({ responsabilite: e.target.value || null }).eq('id', profileId).select('id');
    if (error || !data?.length) return toast(error?.message || 'Modification refusée.', 'error');
    toast(e.target.value ? `Responsabilité : ${respLabel(e.target.value)}` : 'Responsabilité retirée', 'success');
    return loadMembers();
  }
  const multi = e.target.closest('.team-multi');
  if (multi) {
    // Enregistré à chaque case ; la liste reste ouverte pour en cocher d'autres.
    const team_ids = [...multi.querySelectorAll('input:checked')].map(b => Number(b.value));
    const { data, error } = await sb.from('profiles').update({ team_ids }).eq('id', profileId).select('team_ids');
    if (error || !data?.length) {
      console.error('Équipes du compte non enregistrées', error);
      toast(error?.message || 'Modification refusée.', 'error');
      return loadMembers();
    }
    const names = data[0].team_ids.map(teamName).filter(Boolean).join(', ');
    const reader = multi.dataset.reader === 'true';
    multi.querySelector('summary').textContent = names || noTeamsLabel(reader ? 'lecteur' : 'coach');
    toast(names ? `Équipes du compte : ${names}` : reader ? 'Plus aucune équipe : tout le club, en lecture' : 'Plus aucune équipe : le compte ne voit que ce que donne « Accès »', 'success');
    membersById.get(profileId).team_ids = data[0].team_ids;
    return;
  }
  const role = box.querySelector('.role-select').value;
  const linkSel = box.querySelector('.player-link-select');
  linkSel.classList.toggle('hidden', role !== 'joueur');
  let rpc;
  if (role === 'joueur') {
    if (!linkSel.value) { toast('Choisissez la fiche du joueur pour appliquer la fonction.', 'info'); return; }
    // Fiche liée à un autre compte : elle le quitte, sur confirmation.
    const card = roster.find(p => p.id === Number(linkSel.value)), other = card?.auth_user_id && card.auth_user_id !== profileId && membersById.get(card.auth_user_id);
    if (other && !await confirmDialog(`La fiche de ${playerName(card)} est liée au compte « ${other.nom || 'sans nom'} ». La rattacher à « ${membersById.get(profileId)?.nom || 'ce compte'} » ?\n\n« ${other.nom || 'L’autre compte'} » n’aura plus de fiche.`)) return loadMembers();
    rpc = sb.rpc('club_link_player', { p_profile_id: profileId, p_player_id: Number(linkSel.value) });
  } else {
    rpc = sb.rpc('club_set_member_role', { p_profile_id: profileId, p_role: role });
  }
  const { error } = await rpc;
  if (error) toast(error.message, 'error'); else toast('Membre mis à jour', 'success');
  await loadMembers();
});

// Liste d'équipes ouverte : un clic ailleurs la referme.
document.addEventListener('click', (e) => {
  document.querySelectorAll('.team-multi[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
});

document.getElementById('memberList').addEventListener('click', async (e) => {
  const r = e.target.closest('[data-rights]');
  if (r) return openAccessPanel(membersById.get(r.closest('.member-controls').dataset.id));   // club-access.js
  const b = e.target.closest('[data-remove]'); if (!b) return;
  const profileId = b.closest('.member-controls').dataset.id;
  const name = b.closest('.member-row').querySelector('.member-name').firstChild.textContent;
  if (!await confirmDialog(`Retirer ${name} du club ? Son compte n’aura plus accès aux données du club.`)) return;
  const { error } = await sb.rpc('club_remove_member', { p_profile_id: profileId });
  if (error) return toast(error.message, 'error');
  toast('Membre retiré', 'success');
  await loadMembers();
});

/* ---------- Équipes ---------- */
function renderTeams(isAdmin) {
  const list = document.getElementById('teamList');
  const teams = window.CLUB_TEAMS || [];
  list.innerHTML = teams.length ? teams.map(t => `
    <div class="team-row" data-id="${t.id}">
      ${isAdmin && teams.length > 1 ? dragHandle(t.nom) : ''}
      <strong>${escapeHtml(t.nom)}</strong>
      ${isAdmin ? `<span class="flex gap-sm">
        <button class="btn btn-sm" type="button" data-action="rename">Renommer</button>
        <button class="btn btn-sm btn-danger" type="button" data-action="delete">Supprimer</button></span>` : ''}
    </div>`).join('')
    : '<p class="text-muted">Aucune équipe pour l\'instant : tout le club est affiché ensemble.</p>';
  if (!isAdmin) return;
  document.getElementById('teamForm').classList.remove('hidden');
  if (!list.dataset.sortable) { list.dataset.sortable = '1'; makeSortable(list, { onChange: saveTeamOrder }); }
}

/* Ordre des équipes (sélecteur du menu, listes) : enregistré au lâcher. */
async function saveTeamOrder() {
  const ids = [...document.querySelectorAll('#teamList .team-row')].map(r => Number(r.dataset.id));
  try {
    const results = await Promise.all(ids.map((id, i) => sb.from('teams').update({ sort_order: i }).eq('id', id)));
    const failed = results.find(r => r.error);
    if (failed) throw failed.error;
    await reloadTeams();
    toast('Ordre des équipes enregistré', 'success');
  } catch (err) {
    console.error('Ordre des équipes non enregistré', err);
    toast(err.message, 'error');
    await reloadTeams().catch(e => console.error('Rechargement des équipes impossible', e));
  }
}

async function reloadTeams() {
  const { data, error } = await sb.from('teams').select('id, nom, sort_order').order('sort_order').order('nom');
  if (error) throw error;
  window.CLUB_TEAMS = data || [];
  renderTeams(true);
  renderNav(myProfile);
}

document.getElementById('teamForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('teamName');
  const nom = input.value.trim();
  if (!nom) return;
  // Nom proche d'une équipe existante (« U 15 », « u15 », « U15 ») : la base n'en voit qu'un exact ; on demande.
  const teamKey = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const twin = (window.CLUB_TEAMS || []).find(t => teamKey(t.nom) === teamKey(nom));
  if (twin && !await confirmDialog(`Créer l’équipe « ${nom} » ?\n\nUne équipe au nom presque identique existe déjà : « ${twin.nom} ». Deux équipes séparent joueurs, séances, matchs et statistiques.`, { ok: 'Créer quand même' })) return;
  try {
    const { error } = await sb.from('teams').insert({ club_id: myProfile.club_id, nom });
    if (error) throw error;
    input.value = '';
    await reloadTeams();
    toast('Équipe ajoutée', 'success');
  } catch (err) { toast(err.code === '23505' ? 'Cette équipe existe déjà.' : err.message, 'error'); }
});

document.getElementById('teamList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const id = Number(btn.closest('.team-row').dataset.id);
  const team = (window.CLUB_TEAMS || []).find(t => t.id === id);
  try {
    if (btn.dataset.action === 'rename') {
      const nom = (await promptDialog('Nouveau nom de l\'équipe', team?.nom || ''))?.trim();
      if (!nom) return;
      const { error } = await sb.from('teams').update({ nom }).eq('id', id);
      if (error) throw error;
    } else {
      if (!await confirmDialog(`Supprimer l'équipe « ${team?.nom} » ? Les joueurs et séances ne sont pas supprimés : ils redeviennent « sans équipe ».${await trashNote()}`)) return;
      const { error } = await sb.from('teams').delete().eq('id', id);
      if (error) throw error;
    }
    await reloadTeams();
  } catch (err) { toast(err.message, 'error'); }
});
