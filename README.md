# LMFC Performance ⚽

> Anciennement « FootSession Pro ». Les identifiants techniques gardent l'ancien nom
> exprès : dépôt `footsession-pro`, Worker Cloudflare `footsession-pro` (le renommer
> créerait un autre Worker, sans le domaine ni le secret), clés du navigateur
> `footsession-*` (les changer déconnecterait tout le monde).

Gestion des séances d'entraînement et suivi individuel des joueurs, pour la cellule
vidéo / coaching d'un club. Design sobre façon outil d'analyse : noir, rouge et or du club, polices IBM Plex Sans et IBM Plex Mono (chiffres).

---

## 🏗 Architecture

| Couche | Technologie |
|---|---|
| Front-end | HTML + CSS + JS statiques dans `web/` — **aucun build, aucun npm** |
| Données / Auth / Storage | **Supabase**, appelé directement depuis le navigateur |
| Vidéos joueurs | **Cloudflare R2** via un petit Worker (`worker/index.js`) : bande passante gratuite |
| Notifications | **Web Push** par le même Worker (`worker/push.js`) ; site installable sur l'écran d'accueil (`manifest.webmanifest`, `sw.js`) |
| Sécurité | **RLS Postgres** + buckets Storage privés + URLs signées |
| Déploiement | **Cloudflare** (`wrangler.jsonc` → `web/` en statique + Worker `/api/videos/…` et `/api/push/…`) |
| Dépôt | `git@github.com:ysdatas/footsession-pro.git`, branche `main` |

Il n'y a **pas de back-end applicatif**, à une exception près : le Worker vidéo, qui ne
fait que ranger et servir les fichiers vidéo (les droits restent ceux de la RLS). L'ancienne version PHP + MySQL a été retirée
du dépôt ; elle reste consultable dans l'historique Git. `DEPLOY.md` est une note de
livraison historique, conservée pour référence.

Le modèle de données est **multi-club** : les données appartiennent au club et tout le
staff les partage. Ce n'est plus « un coach ne voit que ses données ».

> ⚠️ **La sécurité est dans la RLS, pas dans l'interface.** Masquer un bouton ne
> protège rien : toute règle d'accès doit exister comme policy Postgres. Le front ne
> fait que refléter ce que la base autorise déjà.

---

## 🗄 Migrations Supabase — ordre d'exécution

À coller dans **SQL Editor** dans cet ordre. Faire une sauvegarde avant.

```
1.  supabase/schema.sql                        clubs, profils, séances, joueurs, RLS de base
2.  supabase/add_preferences.sql
3.  supabase/add_season_start.sql
4.  supabase/add_session_teams.sql
5.  supabase/add_procedure_sequences.sql
6.  supabase/club_invites_migration.sql
7.  supabase/update_shared_session.sql
8.  supabase/storage_policies.sql
9.  supabase/add_player_videos.sql             rôle joueur, player_videos, video_views, bucket
10. supabase/player_access_migration.sql       liaison compte ↔ fiche, RPC admin
11. supabase/player_performance_migration.sql  mesures, tests, notes, radar, buckets photo
12. supabase/player_video_selections.sql       sélection de séquences par le joueur
13. supabase/fix_audit_2026_09.sql             ⚠️ OBLIGATOIRE — voir ci-dessous
14. supabase/perf_dashboard.sql                moyennes du club (bornes + 3 joueurs minimum)
15. supabase/player_profile_career.sql         identité du joueur + parcours en club
16. supabase/performance_one_row_per_period.sql  une ligne par joueur/saison/mois : fin des doublons
17. supabase/roles_teams_preventions.sql     droits par rôle, équipes, vue joueur filtrée
18. supabase/player_lines.sql               ligne de jeu (Gardiens / Défenseurs / Milieux / Attaquants)
19. supabase/player_program.sql             programme individuel : exercices, images, schémas, vidéos
20. supabase/platform_v2.sql                trois rôles, accès par e-mail, séquences vidéo annotées, vidéo liée au schéma
21. supabase/video_status.sql               statuts des séquences : « Vu » (seen_at) et « Modifié » (edited_at)
22. supabase/lmfc_v3.sql                   statut des objectifs, objectif figé sur son joueur, principe de jeu de la
                                           séance, stockage schemas/logos réservé au staff du club
23. supabase/lmfc_v4.sql                   rôle préparateur physique (prepa), coach en consultation sur les données
                                           physiques, préventions (kind 'prevention'), titre d'objectif facultatif,
                                           photo du joueur (RPC set_player_photo), reprise des anciennes préventions
24. supabase/lmfc_v5.sql                   corbeille : table trash, copie de chaque suppression (et de ce qui
                                           part avec elle, joueur compris), trash_restore(), droits trash_right()
                                           — à repasser si une version précédente l'a déjà été (rejouable)
25. supabase/lmfc_v6.sql                   programme terrain par point : video_id et exercise_ids sur
                                           player_performance_notes (sans clé étrangère : la corbeille
                                           restaure les liens), contrôle guard_note_links (rejouable)
26. supabase/lmfc_v7.sql                   SÉCURITÉ : un compte ne change plus lui-même son rôle, son club ni
                                           son équipe (garde guard_profile_membership_changes corrigée) ;
                                           équipe d'un compte (profiles.team_id), joueur dans plusieurs
                                           équipes (players.other_team_ids), rubriques masquées au joueur
                                           (players.hidden_sections, RPC set_player_hidden_sections) (rejouable)
27. supabase/lmfc_v8.sql                   ce que voit le joueur en détail : hidden_sections accepte aussi un
                                           test ('test:sprint10_sec') ou une mesure ('mesure:weight_kg') (rejouable)
28. supabase/lmfc_v9.sql                   séance enrichie : attendance.statut (present suit le statut) et
                                           attendance.invite, procedures.equipes / staff / filme,
                                           sessions.filmee, table session_bilans (staff seulement, corbeille),
                                           trash_restore générique (toute table équipée du déclencheur),
                                           lien de partage sans commentaire général ni motif d'absence,
                                           commentaires de la cellule recopiés dans sessions.notes (rejouable)
29. supabase/lmfc_v10.sql                  droits d'accès par séance : sessions.acces ('club' pour les séances
                                           existantes, 'equipe' par défaut), table session_access, niveau
                                           session_level / session_access_level, politiques de la séance et de
                                           ses tables, garde du créateur, corbeille discrète (rejouable)
30. supabase/lmfc_v11.sql                  retours de match : tables matches et match_players (statut,
                                           minutes, buts, passes, + / = / −), staff en lecture, admin et
                                           coachs en écriture, corbeille avec les joueurs du match (rejouable)
31. supabase/lmfc_v12.sql                  durées à virgule (procedures.duree_min, temps_recup_min,
                                           duree_sequence_min, sessions.duree_min en numeric), statuts
                                           « groupe_pro » et « autre » (attendance.statut_libre, present
                                           suit la case « participe ») (rejouable)
32. supabase/lmfc_v13.sql                  sauvegarde automatique : sessions.updated_at avancé à chaque
                                           modification (trg_touch_session), verrou contre l'écrasement
                                           entre deux personnes ou deux onglets (rejouable)
33. supabase/lmfc_v14.sql                  membres du club réservés à l'admin (profiles_read : soi-même ou
                                           admin ; club_staff() pour le staff), plusieurs équipes par compte
                                           (profiles.team_ids), session_level en tient compte (rejouable)
34. supabase/lmfc_v15.sql                  terrain d'effectif : sessions.terrain (placement des joueurs,
                                           { "id": [x %, y %] }) (rejouable)
35. supabase/lmfc_v16.sql                  notifications : push_subscriptions (appareils abonnés, services
                                           d'envoi connus seulement), push_subscribe() ; lecture : soi-même
                                           ou l'admin du club (rejouable)
36. supabase/lmfc_v17.sql                  version des schémas : tactical_schemas.updated_at avancé à chaque
                                           écriture (adresse de l'image versionnée) (rejouable)
37. supabase/lmfc_v18.sql                  miniatures des vidéos : video_sequences.thumb et player_videos.thumb
                                           (JPEG 320 px en data URL, ~15 Ko au plus) (rejouable)
38. supabase/lmfc_v19.sql                  droits par équipe et par joueur, appliqués par la base : player_level,
                                           team_level, profiles.lecture_club, staff_player_access (exceptions),
                                           RLS des données joueurs, matchs, stockage et corbeille, session_level
                                           (coach de l'équipe en modification), sequence_recipients (rejouable)
39. supabase/lmfc_v21.sql                  lectures plus rapides, mêmes droits : my_visible_players() et
                                           my_player_ids() calculés une fois par requête au lieu de player_level()
                                           par ligne (séquences : 133 → 14 ms sur 2 000 lignes) (rejouable)
                                           (lmfc_v20.sql : tests de force, branche tests-de-force, pas encore passée)
40. supabase/lmfc_v22.sql                  rôle lecteur (scout) : lecture de tout le club, ni séances ni matchs,
                                           can_read_videos(), et trois règles restrictives par table protégée
                                           (lecteur_no_insert / _update / _delete) : aucune écriture (rejouable)
41. supabase/lmfc_v23.sql                  mesures physiques (taille, poids, masse grasse, plis : données de
                                           santé) fermées au lecteur, règle restrictive
                                           lecteur_no_measurements_read ; tests et radar inchangés (rejouable)
42. supabase/lmfc_v24.sql                  bibliothèque vidéo (1/2) : fichiers (library_files, empreinte SHA-256
                                           unique par club), procédés (library_items), versions, tags, accès
                                           nominatifs ; niveaux library_level (aucun / lecture / modification /
                                           gestion), limites d'octroi, règles lecteur (rejouable)
43. supabase/lmfc_v25.sql                  bibliothèque vidéo (2/2) : tags (sans doublon, renommer, fusionner,
                                           supprimer), recherche, procedures.library_version_id (version figée),
                                           partage refusé si la séance est vue par quelqu'un sans accès à la vidéo,
                                           lien public sans la bibliothèque, suppression protégée (rejouable)
44. supabase/lmfc_v26.sql                  tags des schémas enregistrés (exercise_template_tags) : les tags de la
                                           bibliothèque vidéo, comptés, fusionnés et supprimés avec les schémas ;
                                           lecture staff, écriture admin et coachs, corbeille (rejouable)
45. supabase/lmfc_v27.sql                  matchs : heure, stade, import du calendrier FFF (ext_source, ext_id
                                           unique par club, ext_data = dernière valeur importée, ext_synced_at) ;
                                           droits inchangés (rejouable)
46. supabase/lmfc_v28.sql                  calendrier : sessions.heure, club_events (événements d'une équipe ou du
                                           club ; lecture staff par équipe et joueurs concernés, écriture admin et
                                           coachs de l'équipe), my_calendar() pour le joueur (sans notes du staff),
                                           corbeille avec l'équipe (rejouable)
47. supabase/lmfc_v29.sql                  RPE après la séance : session_rpe (1 à 10, un par joueur et par séance,
                                           saisi par / corrigé par), rpe_set() seule écriture (joueur : ses séances,
                                           jour même à J+2 ; staff du joueur : correction marquée), my_rpe_sessions(),
                                           rpe_history() ; ni autres joueurs ni lecteur ; corbeille (rejouable)
48. supabase/lmfc_v30.sql                  calendrier : séries (sessions.serie_id, club_events.serie_id, une date
                                           par série), sessions.lieu, statut « non_concerne », joueurs ajoutés ou
                                           retirés d'un événement (club_event_players), my_event_ok() dans la RLS
                                           du joueur et my_calendar, calendar_add(), notifications regroupées par
                                           joueur (calendar_notifs, calendar_notifs_take) (rejouable)
49. supabase/lmfc_v31.sql                  bibliothèque : dossiers (library_folders, sans doublon), folder_id des
                                           vidéos (dossier supprimé → sans dossier), library_search et
                                           library_create_item avec p_folder, library_folders_list() (rejouable)
50. supabase/lmfc_v32.sql                  GPS : gps_imports (empreinte unique, annulation), gps_rows (valeurs
                                           brutes et normalisées), gps_player_aliases, gps_settings (indicateurs
                                           ouverts aux joueurs), my_gps() ; my_physical_* appliquent
                                           hidden_sections côté base (rejouable)
51. supabase/lmfc_v33.sql                  retours de match : match_players.cartons_jaunes, carton_rouge,
                                           ext_data (valeurs lues sur la feuille de match) (rejouable)
52. supabase/lmfc_v34.sql                  RPE attendue : sessions.rpe_attendue (1 à 10, facultative), comparée à la
                                           moyenne déclarée (écart) dans la séance, le Suivi RPE et son PDF (rejouable)
53. supabase/lmfc_v35.sql                  courbatures avant la séance : player_soreness (niveau 0 à 10, muscles bas /
                                           haut du corps, une réponse par jour de séance), soreness_alerts (même muscle
                                           3 jours de calendrier de suite) ; soreness_set, my_soreness_today,
                                           soreness_alert_seen, soreness_notifs_take (Worker /api/push/soreness vers le
                                           staff qui suit le joueur) ; jamais le lecteur (rejouable)
54. supabase/lmfc_v36.sql                  avis des joueurs après le match : match_feedback (individuel, collectif,
                                           2 000 caractères, un par joueur et par match), match_feedback_set() seule
                                           écriture (joueur, match joué qui le concerne : règle de my_calendar) ;
                                           lecture : le joueur les siennes, le staff qui le suit et lit le match,
                                           jamais le lecteur ; corbeille avec le match ou le joueur (rejouable)
55. supabase/lmfc_v37.sql                  club_link_player réattribue (le compte change de fiche, la fiche change de
                                           compte) ; matches.hors_plateforme (joueurs de passage d'un match, sans fiche) ;
                                           schémas : created_by posé par la base, partage, lecture par le créateur, le
                                           staff si partagé, l'admin toujours ; modification par le créateur ou l'admin ;
                                           anciens schémas sans créateur : partagés jusqu'à leur attribution ; calendrier :
                                           autant de séances qu'on veut dans la journée (calendar_add ne saute plus une date
                                           déjà prise, index sessions_serie_date_uq retiré) ; RPE : saisie jusqu'à J+14,
                                           une seule réponse du joueur (le staff corrige), rpe_history avec l'heure
                                           (rejouable)
56. supabase/lmfc_v38.sql                  RPE après le match : match_rpe (1 à 10, un par joueur et par match, saisi par /
                                           corrigé par), match_rpe_set() seule écriture (joueur : une réponse, jusqu'à
                                           J+14 ; staff qui suit le joueur et lit le match : correction marquée),
                                           player_match_rpe_ok (sans feuille le groupe, avec feuille ceux qui ont joué),
                                           my_rpe_matches(), rpe_history() avec les matchs ; ni autres joueurs ni
                                           lecteur ; corbeille (rejouable)
57. supabase/lmfc_v39.sql                  cloisons entre équipes : joueur sans équipe réservé à l'admin, lecteur limité à ses
                                           équipes s'il en a, anciennes séances « tout le club » rendues au staff de l'équipe
                                           (sauvegarde lmfc_v39_acces_club), séance et fiche joueur rangées seulement dans ses
                                           équipes, compte lié réservé à Mon club, corbeille par équipe et par créateur,
                                           stockage logos et schemas limité à son club ; retour arrière à l'identique :
                                           lmfc_v39_retour.sql (rejouable)
58. supabase/lmfc_v40.sql                  un coach ne peut plus retirer son dernier rattachement d'équipe à un joueur et
                                           perdre ainsi l'accès à sa fiche ; l'administrateur conserve la gestion libre
59. supabase/lmfc_v41.sql                  rôle Analyste vidéo : joueurs, performance et vidéos joueurs limités aux équipes
                                           affectées ; Pro attribuée par défaut si l'équipe existe ; bibliothèque et
                                           administration globale restent réservées aux rôles actuels ; retour arrière :
                                           lmfc_v41_retour.sql (refusé tant que le rôle est attribué)
60. supabase/lmfc_v42.sql                  interface et outils d'équipe de l'Analyste vidéo : séances, matchs, calendrier,
                                           RPE, GPS, avis de match et schémas dans ses équipes ; plans et feuilles joueur
                                           restent bornés par player_level ; bibliothèque vidéo globale et réglages du club
                                           réservés ; peut se passer après v43 et v46 ; retour : lmfc_v42_retour.sql
                                           (conserve le rôle de v41)
61. supabase/lmfc_v43.sql                  sauvegarde transactionnelle des informations et participants depuis le récapitulatif
                                           calendrier ; retour arrière : lmfc_v43_retour.sql
62. supabase/lmfc_v44.sql                  gestion sécurisée des formulaires personnalisés ; versions immuables et affectation par équipe (un
                                           préparateur sans équipe n'en gère aucune) ; retour arrière : lmfc_v44_retour.sql (refusé si des
                                           formulaires existent)
63. supabase/lmfc_v45.sql                  réponses de formulaires par les joueurs ; contrôle du périmètre (équipe et joueur), instantané des
                                           versions et historique ; renommer ne repropose rien ; les réponses suivent le joueur à la corbeille ;
                                           retour arrière : lmfc_v45_retour.sql (refusé si des réponses existent)
64. supabase/lmfc_v46.sql                  récapitulatif du calendrier : une ligne de feuille de match n'est plus effacée parce qu'elle manque à la
                                           liste (joueur que le compte ne voit pas), un joueur avec des données se retire dans le retour de match,
                                           retirer un joueur d'une séance sans présence saisie le sort bien du calendrier ; ne dépend que de
                                           lmfc_v43.sql ; retour arrière : lmfc_v46_retour.sql (rejouable)
65. supabase/lmfc_v47.sql                  le RPE de séance, le RPE de match, les courbatures et l'avis de match deviennent des formulaires du
                                           club, attribués à toutes les équipes : nom et intitulés modifiables, équipes au choix, questions
                                           ajoutées et copies par catégorie ; leurs réponses restent dans leurs tables ; après lmfc_v45.sql ;
                                           retour arrière : lmfc_v47_retour.sql (refusé si des joueurs ont répondu aux questions ajoutées)
66. supabase/lmfc_v48.sql                  onglet Analyse de la fiche joueur : poste et lieu de chaque vidéo, codage des séquences (passe,
                                           tir, centre, duels, récupération : résultat, contexte, zones, tiers, points x/y, pied, lignes
                                           cassées, tags) ; rejouable, y compris sur sa première version (passe et duels) ; lu par le staff
                                           et le lecteur, écrit par admin, coach et analyste ; le codage suit sa séquence dans la corbeille ;
                                           retour arrière : lmfc_v48_retour.sql (refusé si des séquences sont codées)
67. supabase/lmfc_v49.sql                  timeline de codage de l'onglet Analyse : clips réservés au staff (video_sequences.staff_only,
                                           invisibles du joueur par une règle restrictive), minute du match, catalogue des descripteurs
                                           (catégorie, couleur, archivage), écritures en une transaction (créer un clip et son codage,
                                           modifier plusieurs clips, défaire sans écraser) ; après lmfc_v48.sql ;
                                           retour arrière : lmfc_v49_retour.sql (refusé s'il reste un clip réservé au staff)
68. supabase/lmfc_v50.sql                  relances RPE depuis le Suivi RPE : rpe_reminders (qui a relancé qui, quand, appareils
                                           atteints ; lu par le staff qui suit le joueur), rpe_remind_take (droits de la
                                           correction, joueur concerné, saisie encore ouverte, sans réponse, compte lié, pas
                                           déjà relancé depuis 12 h ; messages préparés par la base, Worker /api/push/rpe),
                                           rpe_remind_done ; après lmfc_v42.sql ; retour arrière : lmfc_v50_retour.sql
69. supabase/lmfc_v51.sql                  séances communes à plusieurs équipes : sessions.other_team_ids (équipes associées,
                                           rangées par la base) ; le staff de chaque équipe a ses droits d'équipe sur la séance,
                                           les joueurs de chaque équipe sont concernés (RPE, calendrier, annonces) ; on n'ajoute
                                           que ses équipes, on ne retire une équipe qu'avec ses droits (créateur et admin
                                           exceptés) ; formulaires de l'équipe principale ; après lmfc_v50.sql ;
                                           retour arrière : lmfc_v51_retour.sql (refusé tant qu'une séance a des équipes associées)
70. supabase/lmfc_v52.sql                  fusion de deux séances, à la demande : session_merge (récapitulatif, puis fusion en une
                                           transaction ; il faut pouvoir modifier les deux), session_merge_undo (défait, dans
                                           l'ordre inverse) ; la source reste, vide, marquée sessions.fusionnee_dans, hors des
                                           listes des joueurs et du calendrier ; doublons mis de côté dans le journal
                                           session_merges ; après lmfc_v51.sql ; retour arrière : lmfc_v52_retour.sql
                                           (refusé tant qu'une fusion est en place)
71. supabase/lmfc_v53.sql                  « Ce n'est pas un doublon » : match_not_duplicates (paire de matchs, qui, quand),
                                           lue par le staff, écrite par qui modifie le contenu des équipes et voit les deux
                                           matchs, retirée par son auteur ou l'admin ; l'alerte de doublon ne revient plus ;
                                           après lmfc_v52.sql ; retour arrière : lmfc_v53_retour.sql (efface les décisions)
72. supabase/lmfc_v54.sql                  joueurs extérieurs (mini-profils) : players.exterieur, origine, exterieur_infos (ni
                                           équipe ni compte), player_exterieur_create (admin, coach, analyste), retrouvés par tout
                                           le staff du club (lecteur exclu) ; une équipe ou un compte en font un joueur du club ;
                                           player_exterieur_attach : tout son historique passe sur une fiche du club (récapitulatif
                                           d'abord, refus en cas de doublon) ; après lmfc_v53.sql ; retour arrière :
                                           lmfc_v54_retour.sql (refusé tant qu'un joueur extérieur existe)
73. supabase/lmfc_v55.sql                  accès préparés avant la première connexion : club_access.nom, responsabilite, team_ids,
                                           lecture_club ; profiles.responsabilite (intitulé, sans droit) ; une invitation du staff
                                           sans équipe ni lecture club n'est pas activée (claim_club_access → 'en_attente') ; à la
                                           première connexion, rôle, équipes, lecture club, responsabilité et nom ; après
                                           lmfc_v54.sql ; retour arrière : lmfc_v55_retour.sql (efface ce qui a été préparé)
74. supabase/lmfc_v56.sql                  dernière connexion des membres (Mon club, admin seulement) : club_member_logins,
                                           dernière vraie connexion d'Auth (auth.users.last_sign_in_at) et nombre de connexions
                                           sur la période (journal d'Auth, null s'il n'est pas fiable) ; rien n'est écrit ni suivi ;
                                           après lmfc_v55.sql ; retour arrière : lmfc_v56_retour.sql
75. supabase/lmfc_v57.sql                  prénoms (« Adnane », « Jean-Pierre ») et noms (« KHARROUBI », accents gardés) des fiches
                                           joueurs, à chaque écriture (déclencheur trg_players_names) ; fiches existantes mises en
                                           forme une fois, noms d'avant gardés (lmfc_v57_noms_avant) ; aperçu avant :
                                           lmfc_v57_apercu.sql (lecture seule) ; après lmfc_v56.sql ; retour arrière :
                                           lmfc_v57_retour.sql (noms d'avant, sauf fiches modifiées depuis)
76. supabase/lmfc_v58.sql                  suivi des vidéos regardées : video_views.sequence_id (séquence regardée, notée par
                                           track_video_view), règle video_watch_status (vue à 80 % du temps lu, ouverte, à voir),
                                           video_watch_summary (par joueur) et video_watch_detail (par vidéo, séquences) ; droits
                                           de lecture de video_views ; après lmfc_v57.sql ; retour arrière : lmfc_v58_retour.sql
77. supabase/lmfc_v59.sql                  relances du staff : rpe_reminders.kind (rpe, avis, video) et opened_at (notification
                                           ouverte : remind_opened) ; remind_take (avis après le match, vidéos pas regardées ;
                                           aperçu sans rien écrire pour compter les destinataires ; la base choisit, trace et
                                           bloque les doublons 12 h ; Worker /api/push/remind) ; rpe_remind_take : lien avec la
                                           relance ; après lmfc_v58.sql ; retour arrière : lmfc_v59_retour.sql (efface les relances
                                           d'avis et de vidéos)
78. supabase/lmfc_v60.sql                  les coachs saisissent les tests et les mesures physiques : can_edit_physical()
                                           (admin, préparateur, analyste, coach) pour l'ajout, la modification et la
                                           suppression sur player_physical_tests et player_physical_measurements, toujours
                                           bornées par player_level() = 'modification' ; is_performance_editor() inchangé ;
                                           après lmfc_v59.sql ; retour arrière : lmfc_v60_retour.sql (aucune donnée effacée)
79. supabase/lmfc_v61.sql                  un seul RPE de séance par demi-journée (matin avant 13 h, après-midi ; sans heure,
                                           toute la journée), toutes équipes confondues : rpe_slot_owner (le RPE déjà donné,
                                           sinon la seule séance où le joueur est noté présent, sinon la seule sans absence,
                                           sinon le joueur choisit son équipe) ; rpe_set refuse l'autre séance au joueur et y
                                           déplace le RPE pour le staff ; déclencheur session_rpe_one_per_half ;
                                           my_rpe_sessions avec equipe et ailleurs ; rpe_slot_others (staff) ; doublons
                                           d'avant gardés ; après lmfc_v60.sql ; retour arrière : lmfc_v61_retour.sql
80. supabase/lmfc_v62.sql                  questionnaires après séance (N2 et Espoirs, Section) et après match (Espoirs et
                                           réserve, Section) : quatre formulaires par club, copies du RPE de séance et du RPE de
                                           match, créés désactivés et sans équipe (le club les attribue dans Formulaires) ;
                                           règle « alerte » dans la question (serie : sous 5 trois jours de suite ; seuil : 3 ou
                                           moins ; douleur : au-dessus de 0, avec la zone) ; form_alerts_open() (14 jours, selon la
                                           RLS des réponses), form_alert_seen() « Vu » ; après lmfc_v61.sql ;
                                           retour arrière : lmfc_v62_retour.sql (refusé si des joueurs ont répondu)
81. supabase/lmfc_v63.sql                  formulaires plus fiables et plus libres : custom_form_submit reconnaît un nombre
                                           envoyé en texte (« 8 ») et « true »/« false », une liste vide vaut sans réponse ;
                                           échelles à niveaux personnalisés (« niveaux » : valeur, libellé, couleur ;
                                           custom_form_version_check), y compris le RPE d'origine (bornes figées) ;
                                           custom_forms_my_pending rend le jour, du plus récent au plus ancien ;
                                           custom_form_delete() efface un formulaire sans réponse, archive les autres
                                           (archive_le, réponses intactes) ; texte de réglage de v62 retiré pour les joueurs ;
                                           après lmfc_v62.sql ; retour arrière : lmfc_v63_retour.sql
82. supabase/lmfc_v64.sql                  questionnaires après le RPE et avis de match proposés dans Mes formulaires pour une
                                           séance ou un match du jour, d'hier ou d'avant-hier seulement (custom_forms_my_pending ;
                                           custom_form_submit refuse plus ancien) ; le RPE garde 14 jours ; après lmfc_v63.sql ;
                                           retour arrière : lmfc_v64_retour.sql
83. supabase/lmfc_v65.sql                  quand poser un formulaire : custom_forms.planning (une fois, chaque jour, jours de la
                                           semaine, avant le match la veille ou le jour, période du/au ; après séance ou match :
                                           période seulement) ; custom_form_plan() ; custom_forms_my_pending et
                                           custom_form_submit suivent le réglage (de J à J-2, jamais avant la création) ;
                                           après lmfc_v64.sql ; retour arrière : lmfc_v65_retour.sql (réglages perdus)
84. supabase/lmfc_v66.sql                  championnats du club : table competitions (nom unique, libellés FFF reconnus),
                                           matches.competition_id (le texte competition reste) ; lecture staff, écriture
                                           admin, coach, analyste, jamais le lecteur ; après lmfc_v65.sql ;
                                           retour arrière : lmfc_v66_retour.sql (championnats et classement perdus)
85. supabase/lmfc_v67.sql                  formulaires : question à choix multiple (type « multi », 24 choix au plus,
                                           silhouette du corps si « corps » : form-body.js ; réponse en liste rangée
                                           dans l'ordre des choix, aucune case = sans réponse) ; custom_form_save
                                           et custom_form_submit ; après lmfc_v66.sql ; retour arrière :
                                           lmfc_v67_retour.sql (formulaires actifs à choix multiple désactivés)
86. supabase/lmfc_v68.sql                  courbatures : fessiers et psoas en plus (bas du corps) ; contrainte
                                           player_soreness_muscles_check et soreness_set() ; après lmfc_v67.sql ;
                                           retour arrière : lmfc_v68_retour.sql (refusé si une réponse les cite)
87. supabase/lmfc_v69.sql                  zone de douleur des questionnaires après séance et match en choix multiple
                                           sur la silhouette (nouvelle version, seule douleur_zone change ; pas les
                                           formulaires « une fois ») ; custom_form_body_zones() ; après lmfc_v68.sql ;
                                           retour arrière : lmfc_v69_retour.sql (question d'avant, nouvelle version)
88. supabase/lmfc_v70.sql                  RPE du joueur : du jour même à deux jours après (rpe_open), et fin de la
                                           règle « un seul RPE par demi-journée » (lmfc_v61.sql) : chaque équipe à
                                           part, plus de statut « ailleurs » ; rpe_set, my_rpe_sessions,
                                           rpe_slot_others, match_rpe_set ; témoin rpe_regles() ; après lmfc_v69.sql ;
                                           retour arrière : lmfc_v70_retour.sql (aucune réponse effacée)
89. supabase/lmfc_v71.sql                  de nouveau un seul RPE par demi-journée, toutes équipes : seule une
                                           réponse donnée ferme l'autre séance (pas une présence) ; déclencheur,
                                           rpe_set (le staff déplace), my_rpe_sessions (« ailleurs »),
                                           rpe_slot_others (+ other_team : case grise « en N2 » du Suivi RPE) ;
                                           témoin rpe_demi_journee() ; après lmfc_v70.sql ;
                                           retour arrière : lmfc_v71_retour.sql (aucune réponse effacée)
90. supabase/lmfc_v72.sql                  tous les moments pour tous les formulaires : planning « seance » (jours de
                                           séance, au réveil), « apres_seance », « apres_match », autant que voulu par
                                           équipe ; custom_form_planning_ok, custom_forms_my_pending ; témoin
                                           custom_form_moments() ; après lmfc_v71.sql ; retour arrière :
                                           lmfc_v72_retour.sql (refusé si un formulaire utilise un nouveau moment)
91. supabase/lmfc_v73.sql                  statut « Groupe <équipe> » dans la liste de présence (attendance.statut
                                           'groupe', groupe_team_id) : le joueur est noté présent à la séance de ce
                                           groupe à la même demi-journée (groupe_de), le renvoi suit les changements ;
                                           la séance d'où il vient ne lui demande plus rien ; témoin
                                           attendance_groupes() ; après lmfc_v72.sql ; retour arrière :
                                           lmfc_v73_retour.sql (« Groupe … » devient « Autre » avec ce motif)
92. supabase/lmfc_v74.sql                  une vidéo de match pour plusieurs joueurs (import XML Sportscode) : chaque
                                           joueur a sa ligne player_videos sur le même fichier ; video_path_in_use()
                                           (témoin) : le fichier n'est retiré qu'à la dernière ligne ; après
                                           lmfc_v73.sql ; retour arrière : lmfc_v74_retour.sql
93. supabase/lmfc_v75.sql                  la vidéo d'un match : player_videos.match_id (Retours de match › « Vidéo et
                                           analyse », envoyée une fois, une ligne par joueur de la feuille) ; témoin
                                           match_videos_ok() ; après lmfc_v74.sql ; retour arrière : lmfc_v75_retour.sql
94. supabase/lmfc_v76.sql                  l'accès des joueurs à un match : matches.acces_joueurs (aucun, équipe,
                                           feuille, joueurs choisis) ; my_matches() (témoin) : infos, score et sa
                                           vidéo du match, rien d'autre ; après lmfc_v75.sql ; retour arrière :
                                           lmfc_v76_retour.sql
95. supabase/lmfc_v77.sql                  droits d'accès des séances réservés à l'administrateur principal
                                           (clubs.admin_principal) : remplacer ADRESSE@A.REMPLACER avant d'exécuter ;
                                           is_admin_principal() (témoin) ; après lmfc_v76.sql ; retour arrière :
                                           lmfc_v77_retour.sql
96. supabase/lmfc_v78.sql                  correctif de v77 : retire la clé étrangère clubs.admin_principal →
                                           profiles (deux relations profiles ↔ clubs : PGRST201 sur la lecture du
                                           profil, plus aucune page ne s'ouvrait) ; club_profile_links() (témoin) ;
                                           après lmfc_v77.sql ; retour arrière : lmfc_v78_retour.sql
97. supabase/lmfc_v79.sql                  relances sans délai de 12 h ; relances « courbatures du jour » et
                                           « formulaire » (rpe_reminders.form_id, Mes formulaires) ;
                                           sportscode_imports : le XML d'une vidéo gardé pour reprendre l'import ;
                                           remind_kinds() (témoin) ; après lmfc_v78.sql ; retour arrière :
                                           lmfc_v79_retour.sql
98. supabase/lmfc_v80.sql                  rôle « Préparateur réathlétisation » ('reathle') : tout le club en
                                           lecture (player_level_for), ni séances ni matchs (team_level,
                                           session_level), aucune écriture ; invitation sans périmètre ;
                                           reathle_role() (témoin) ; après lmfc_v79.sql ; retour arrière :
                                           lmfc_v80_retour.sql (refusé s'il reste un compte réathlé)
99. supabase/lmfc_v81.sql                  statut « Blessé » d'un joueur, sans aucune autre information :
                                           player_blesse (depuis), player_set_blesse() (témoin),
                                           player_unset_blesse() ; staff qui suit le joueur, jamais le
                                           lecteur ; après lmfc_v80.sql ; retour arrière : lmfc_v81_retour.sql
100. supabase/lmfc_v82.sql                 « Blessé » d'office dans les séances : présence « Blessé »
                                           (attendance.auto_blesse) écrite par la base pour chaque séance de ses
                                           équipes à partir de « depuis », jamais sur une présence notée par le
                                           staff ; statut levé : retirée du jour et après ; plus de RPE ni de
                                           questionnaire là où il est blessé (player_session_ok) ;
                                           blesse_seances() (témoin) ; après lmfc_v81.sql ; retour arrière :
                                           lmfc_v82_retour.sql
101. supabase/lmfc_v83.sql                 téléchargement des matchs par les joueurs : players.telecharge_matchs
                                           (faux par défaut, l'administrateur seul le change : set_match_download,
                                           Mon club) ; video_download_paths() (témoin), lue par le Worker qui ne
                                           signe le lien ?dl=1 qu'à qui peut télécharger ; indépendante de v80 à
                                           v82 (après lmfc_v79.sql) ; retour arrière : lmfc_v83_retour.sql
102. supabase/lmfc_v84.sql                 séances de réathlétisation : rehab_sessions (datées ou modèles),
                                           rehab_blocks (exercices), rehab_session_players (attribution ;
                                           « faite », RPE et ressenti du joueur par rehab_session_done) ;
                                           rehab_session_save() ; my_rehab_sessions() (témoin) ; notification
                                           « séance prévue » par la file du calendrier (kind 'reathle') ;
                                           corbeille ; après lmfc_v82.sql ; retour arrière : lmfc_v84_retour.sql
103. supabase/lmfc_v85.sql                 banque d'exercices de réathlé : rehab_exercises (exercices du club,
                                           sans import : nom, catégorie, matériel, muscles, consignes, photo),
                                           rehab_exercise_tags (tags de chacun, invisibles des autres),
                                           rehab_tag_rename() (témoin) ; photos dans le stockage privé
                                           « rehab-media » ; rehab_blocks.exercise_id et image_path (l'exercice
                                           recopié dans la séance) ; corbeille ; après lmfc_v84.sql ; retour
                                           arrière : lmfc_v85_retour.sql (les photos restent stockées)
104. supabase/lmfc_v86.sql                 schémas de salle : exercise_templates.espace ('terrain' ou 'salle',
                                           vue « Salle » du tableau tactique) ; le réathlé lit les schémas de
                                           salle partagés et les siens, crée, partage et supprime les siens,
                                           jamais un schéma de terrain ; stockage « schemas » : il envoie dans
                                           <club>/templates/ et ne lit que leurs images ; corbeille ;
                                           schema_espaces() (témoin) ; après lmfc_v85.sql ; retour arrière :
                                           lmfc_v86_retour.sql
105. supabase/lmfc_v87.sql                 messagerie de réathlé : rehab_messages (un fil par joueur, texte seul,
                                           lu et écrit par le joueur, les réathlés, l'admin et le coach qui le
                                           suit ; retiré par son auteur dans les 10 minutes), rehab_message_reads
                                           (non-lus), rehab_threads(), rehab_unread() (témoin) ; Realtime
                                           (publication supabase_realtime) ; notification « message reçu »
                                           (message_notifs_take, /api/push/message, sans le texte) ; après
                                           lmfc_v86.sql ; retour arrière : lmfc_v87_retour.sql (messages perdus)
106. supabase/lmfc_v88.sql                 rappels des séances de réathlé : la veille à 20 h et 2 h avant (heure
                                           de Paris), envoyés par le Cron Trigger du Worker toutes les 15 minutes
                                           (rehab_reminders_due, secret CRON_SECRET, empreinte seule en base :
                                           cron_keys, cron_secret_set depuis le SQL Editor) ; rehab_reminders
                                           (rappels envoyés) ; après lmfc_v87.sql ; témoin : rehab_reminders_due
                                           ; retour arrière : lmfc_v88_retour.sql
107. supabase/lmfc_v89.sql                 vidéo d'un match visible du joueur seulement si le match lui est ouvert
                                           (Accès des joueurs : player_videos_match_open, video_sequences_match_open) ;
                                           match_videos_hidden() ; temps réellement regardé par tranches de 5 s
                                           (video_views.bins, track_video_view p_bins), part vue et statut sur les
                                           tranches, video_watch_curve() (témoin) ; club_player_directory(),
                                           player_join_team() (le coach ajoute un joueur du club à son équipe) ;
                                           après lmfc_v83.sql ; retour arrière : lmfc_v89_retour.sql
108. supabase/lmfc_v90.sql                 suivi des blessures, dates seulement : player_blessures (début, fin ; une
                                           en cours au plus), tenue par le statut « Blessé » (posé, date changée,
                                           levé) ; antécédents : player_blessure_save(), player_blessure_delete() ;
                                           player_blessures_list() (témoin : durée, séances « Blessé ») ; après
                                           lmfc_v89.sql ; retour arrière : lmfc_v90_retour.sql
109. supabase/lmfc_v91.sql                 masquer une vidéo au joueur : player_videos.masque (règle restrictive
                                           player_videos_masque : le joueur ne la lit plus, ni ses séquences, le
                                           Worker ne la signe plus) ; player_video_set_masque() (témoin ; staff
                                           vidéo qui modifie ce joueur) ; my_matches() l'écarte ; après
                                           lmfc_v90.sql ; retour arrière : lmfc_v91_retour.sql
110. supabase/lmfc_v92.sql                 messagerie du club : club_conversations (à deux ou en groupe),
                                           club_conversation_members, club_messages (texte seul) ; staff entre eux
                                           et avec les joueurs qu'il voit, joueur vers le staff, jamais le lecteur
                                           (club_msg_can_reach) ; club_conversation_start/add/leave/rename/read,
                                           club_message_retire, club_conversations_list() (témoin), club_unread(),
                                           club_message_directory() ; Realtime ; club_message_notifs_take()
                                           (Worker /api/push/chat) ; après lmfc_v91.sql ; retour arrière :
                                           lmfc_v92_retour.sql
111. supabase/lmfc_v93.sql                 étape de réathlé sur la blessure en cours : player_blessures.etape
                                           (soins, salle, terrain, reprise) ; player_blessure_etape() (témoin ;
                                           même staff que le statut) ; player_blessures_list() rend l'étape ;
                                           video_watch_detail() rend sequences_commencees (ouvertes, pas vues) ;
                                           après lmfc_v92.sql ; retour arrière : lmfc_v93_retour.sql
112. supabase/lmfc_v94.sql                 composition sur le terrain : matches.systeme (4-3-3, 4-4-2, 4-2-3-1,
                                           3-5-2, 3-4-3, 5-3-2), match_players.poste (case 0 à 10, titulaire
                                           seulement : un déclencheur la vide si statut n'est plus « titulaire ») ;
                                           droits du match inchangés ; match_compo_ok() (témoin) ; indépendante,
                                           après lmfc_v33.sql ; retour arrière : lmfc_v94_retour.sql
113. supabase/lmfc_v95.sql                 codage : action « Perte de balle » (sequence_codes.action = 'perte',
                                           type de perte), origine du centre (sequence_codes.origine : jeu, corner,
                                           coup franc), plus de pressing sur une récupération ; modification
                                           groupée en une vérification de droits (sequence_ids_codables ;
                                           bulk_update_sequence_codes et undo_sequence_changes en SECURITY
                                           DEFINER : fin du « statement timeout ») ; analyse_v95_ok() (témoin) ;
                                           après lmfc_v94.sql ; retour arrière : lmfc_v95_retour.sql
114. supabase/lmfc_v96.sql                 clips d'analyse séparés des capsules : video_sequences.clip_analyse (toujours
                                           réservé au staff) ; save_sequence_code crée un clip d'analyse ; l'import
                                           XML crée à part la capsule de chaque joueur ; reprise : séquence partagée
                                           et codée (ou importée par le staff) dédoublée, l'originale reste au
                                           joueur, la copie emporte le codage ; analyse_v96_ok() (témoin) ; après
                                           lmfc_v95.sql ; retour arrière : lmfc_v96_retour.sql
115. supabase/lmfc_v97.sql                 chrono du match posé sur la vidéo : player_videos.chrono (début / fin de
                                           chaque mi-temps, buts, noms ; video_chrono_clean) ; set_video_chrono
                                           (staff vidéo en modification, toutes les lignes du même fichier) ;
                                           mi-temps et minute des clips calculées, bandeau de score ;
                                           analyse_v97_ok() (témoin) ; après lmfc_v96.sql ; retour arrière :
                                           lmfc_v97_retour.sql
```

### `lmfc_v24.sql` + `lmfc_v25.sql` — bibliothèque vidéo

- **Séparé** : le fichier R2 (`library_files`, `r2/<club>/lib/<horodatage>.<ext>`, même bucket et
  même Worker que les vidéos joueurs), le procédé (`library_items` : titre, consignes, statut,
  accès), ses versions (`library_versions`), les tags (`library_tags`, `library_item_tags`), les
  exceptions nominatives (`library_access`) et le lien avec la séance (`procedures.library_item_id`,
  `library_version_id`, `library_titre`). Un même fichier n'est envoyé qu'une fois par club
  (empreinte), puis réutilisé par plusieurs procédés et séances.
- **Droits** (`library_level`) : admin → gestion ; créateur (coach) → gestion ; exception
  nominative ; sinon rôle coché (coachs, préparateurs) **et** équipe commune (aucune = tout le club)
  → consultation, ou modification pour les coachs si le procédé le permet. Lecteur et joueur :
  rien. Ajouter : admin et coachs. Hors admin, on n'ouvre une vidéo qu'à ses propres équipes et
  jamais à tout le club (club sans équipes excepté) ; un fichier ne s'attache à un procédé que si
  on le lit déjà ou qu'on en donne l'empreinte. Le Worker signe un chemin `lib` seulement si la RLS
  de `library_files` le montre, et n'efface un fichier que si `library_file_release` l'autorise.
- **Séance** : un procédé garde la version choisie ; remplacer la vidéo n'y change rien (« Passer à
  la v3 » sur clic). `guard_procedure_library` refuse un lien si une personne qui voit la séance
  (`session_level_for`, même règle que `session_level`) ne peut pas lire la vidéo, y compris par
  l'API directe ; le titre figé est posé par le serveur ; une restauration depuis la corbeille passe.
  `get_shared_session` ne renvoie rien de la bibliothèque.
- **Cycle de vie** : archiver (plus proposé aux séances), retirer (absent de la bibliothèque), remettre ;
  les séances gardent leur vidéo. Suppression définitive (`library_purge_item`, `library_purge_version`)
  refusée tant qu'une séance ou la corbeille l'utilise ; les fichiers orphelins sont ensuite effacés
  par le Worker. Pas de corbeille pour la bibliothèque : l'archivage et le retrait en tiennent lieu.
- Tests : `tests/library-sql.test.mjs` (droits, octroi, tags, recherche, 5 000 procédés),
  `tests/library-sessions-sql.test.mjs` (séances, corbeille, suppression), `tests/library-logic.test.mjs`
  (clés de tags), `tests/video-worker.test.mjs` (chemins `lib`).

### `lmfc_v7.sql` — garde des profils

La garde `guard_profile_membership_changes` était `SECURITY DEFINER` : à l'intérieur,
`current_user` valait son propriétaire, jamais `authenticated`, et la condition qui
bloque une mise à jour directe ne s'appliquait pas. N'importe quel compte connecté
pouvait se donner `role = 'admin'` et le `club_id` de son choix. Elle tourne désormais avec
les droits de l'appelant (`SECURITY INVOKER`) : depuis le site, rôle, club et équipe restent
inchangés ; les fonctions du serveur (`create_club`, `claim_club_access`,
`club_set_member_role`…) gardent la main. Test : `tests/teams-sql.test.mjs`.

### `lmfc_v5.sql` — la corbeille

- Un déclencheur garde une copie de chaque ligne supprimée (joueurs avec toute leur fiche :
  mesures, tests, vidéos, séquences, objectifs, programme, parcours, présences, accès en attente ;
  séances et leurs exercices,
  schémas, présences, commentaires ; vidéos et leurs séquences ; objectifs, préventions et
  leurs images ; exercices du programme ; parcours ; modèles ; équipes). Les pages
  suppriment comme avant ; la page **Corbeille** restaure (`trash_restore`, mêmes
  identifiants, liens remis : joueurs d'une équipe, vidéo d'un exercice ; plusieurs passes, pour
  qu'une ligne revenue avant son parent soit reprise) ou supprime pour de bon (fichiers compris).
- Droits = ceux de la suppression d'origine (`trash_right`) ; le joueur n'y a pas accès.
- Tant qu'elle n'est pas passée, rien ne change : une suppression reste définitive (la page le
  dit) et les fichiers partent avec la ligne. Ensuite, vidéos et images restent dans le stockage
  jusqu'à la suppression définitive.
- Vérifiée sur un vrai Postgres : `npm i --no-save @electric-sql/pglite && node tests/trash-sql.test.mjs`.

### `lmfc_v4.sql` — à passer avant de déployer ce code

- Le **coach ne modifie plus** les données physiques, les tests ni l'import Excel
  (`is_performance_editor()` = admin + prepa). Un coach qui faisait ce travail doit passer
  **Préparateur physique** dans *Mon club → Membres*.
- Sans cette migration : les préventions et les objectifs sans titre sont refusés par la base,
  et le rôle « Préparateur physique » ne peut pas être attribué.

### `fix_audit_2026_09.sql` — à ne pas sauter

Les migrations 9 à 12 se contredisaient sur `video_views` : l'une retirait au joueur le
droit de lire ses statistiques, l'autre le lui rendait. Selon l'ordre réellement
appliqué, soit le joueur accédait à des statistiques réservées au staff, soit le
tracking vidéo cessait d'enregistrer **en silence**. Ce fichier tranche, et il est
idempotent :

- statistiques de visionnage **réservées au staff** ;
- tracking via la RPC `track_video_view()` : le compte joueur n'a plus **aucun** droit
  direct (SELECT, INSERT ni UPDATE) sur `video_views` ;
- un joueur ne lit plus l'effectif ni les présences des autres ;
- vraie clé d'unicité pour les saisies manuelles (`source_file_name = ''` au lieu de
  `NULL`, qui ne déclenchait jamais de conflit et dupliquait chaque enregistrement) ;
- les scores « Profil /10 » importés depuis l'Excel ne sont plus écrasés par le
  recalcul de groupe.

`web/assets/js/video-tracking.js` appelle cette RPC : **sans cette migration, le suivi
de visionnage n'enregistre rien.**

---

## 👤 Rôles

| Rôle | Accès |
|---|---|
| `admin` | Tout, plus la gestion du club (**Mon club**) : accès par e-mail, membres, équipes, couleur du club, suppression de fiches ; toute la corbeille |
| `coach` | Séances, fiches joueurs, objectifs et préventions, programme terrain, vidéos et séquences, retours aux joueurs, statistiques de visionnage ; tests physiques et mesures (taille, poids, masse grasse) des joueurs de ses équipes, import Excel compris (`lmfc_v60.sql`) |
| `prepa` | Préparateur physique : données physiques, tests, import Excel, photos des joueurs, objectifs et préventions. Ni vidéos, ni séances, ni tableau tactique. Bibliothèque vidéo : consulte ce qu'on lui ouvre (`lmfc_v24.sql`) |
| `analyste` | Analyste vidéo : mêmes pages de travail que le coach, avec écriture **uniquement dans ses équipes attribuées** : joueurs, performance, séances, matchs, calendrier, RPE, schémas, vidéos et séquences (`lmfc_v41.sql`, `lmfc_v42.sql`). Pro est affectée par défaut si l'équipe existe ; l'admin peut ajouter N2. Pas de réglages du club, gestion des rôles ni gestion de la bibliothèque vidéo globale |
| `lecteur` | Consultation seule (un scout) : **les joueurs des équipes cochées dans Mon club**, ou tous ceux rattachés à une équipe s'il n'en a aucune (`lmfc_v39.sql`) (fiche, parcours, objectifs, préventions, programme, tests physiques et radar, vidéos, séquences, statistiques de visionnage). Ni mesures physiques (taille, poids, masse grasse : données de santé, `lmfc_v23.sql`), ni séances, ni matchs, ni tableau tactique. Aucune écriture, refusée par la base sur chaque table (`lmfc_v22.sql`) ; l'admin peut lui masquer un joueur (exception « aucun ») |
| `reathle` | Préparateur réathlétisation (`lmfc_v80.sql`) : **tous les joueurs du club en lecture** (sauf extérieurs et exceptions « aucun » ; jamais « modification », même par exception), sans équipe à cocher. Arrive sur la page *Réathlé* : pose ou lève le statut « Blessé » (`lmfc_v81.sql`, comme l'admin pour tout le club ; coach, prépa et analyste sur leurs équipes) ; onglet *Séances* : ses séances de réathlé et les modèles du club (`lmfc_v84.sql`, éditeur `reathle-seance.html`), qu'il crée, attribue et modifie (l'admin : toutes ; il lit celles des autres) ; onglet *Exercices* : la banque d'exercices du club (`lmfc_v85.sql`, photo, tags personnels que lui seul voit), où l'éditeur puise par « Depuis la banque » ; *Tableau tactique* en vue Salle et *Bibliothèque de schémas* : ses schémas de salle et ceux qu'on partage (`lmfc_v86.sql`), jamais ceux de terrain ; onglet *Messages* : un fil par joueur, avec lui, les autres réathlés, l'admin et ses coachs (`lmfc_v87.sql`, `reathle-messages.js`, `rehab-chat.js`). Ni séances d'équipe, ni matchs, ni performance, ni vidéos, aucune autre écriture |
| `joueur` | **Uniquement ses données**, en lecture : poids, masse grasse, chronos, radar /10, objectifs, préventions, programme terrain, ses vidéos, son calendrier (séances, matchs et événements de ses équipes, sans les notes du staff). Il découpe, sélectionne et annote ses séquences et les envoie au staff ; il note son RPE après chaque séance (`lmfc_v29.sql`) et donne son avis après chaque match (`lmfc_v36.sql`). Jamais l'asymétrie, les plis cutanés, le ratio Shirado/Sorensen, les statistiques de visionnage ni le RPE des autres |

`platform_v2.sql` avait fondu `analyste`, `prepa` et `viewer` dans `coach` ; `lmfc_v4.sql` rétablit `prepa`, puis `lmfc_v41.sql` rétablit Analyste vidéo avec des droits limités par équipe, complétés par `lmfc_v42.sql`.

**Toute nouvelle table protégée (RLS) doit refuser l'écriture au lecteur** : les trois règles
restrictives de `lmfc_v22.sql` (`lecteur_no_insert`, `lecteur_no_update`, `lecteur_no_delete`,
`not (select public.is_lecteur())`), posées par la boucle de cette migration, ne couvrent que les
tables qui existaient alors. `tests/rights-sql.test.mjs` vérifie que chaque table les porte.

Les droits sont appliqués deux fois : dans l'interface (`auth.js`, `nav.js`) **et** dans la
base (helpers `can_manage_videos()`, `can_manage_player_videos()`, `can_manage_plans()`, `is_performance_editor()`).
Le joueur ne lit plus les tables de performance : il passe par `my_physical_measurements()`
et `my_physical_tests()`, qui ne renvoient que les colonnes qui lui sont destinées.

Le menu latéral (`web/assets/js/nav.js`) est construit selon le rôle ; chacun peut
masquer et réordonner ses rubriques (**Paramètres → Mon menu**, stocké dans
`profiles.prefs.nav`). Une page interdite au rôle renvoie au tableau de bord. Un clic sur son nom, en bas du
menu, propose « Paramètres » (staff) ; la déconnexion est l'icône à côté du nom.

### Équipes

Club → équipe → joueurs / séances. L'admin crée les équipes dans **Mon club** ; le
sélecteur en haut du menu (`profiles.prefs.team_id`) filtre Joueurs, Séances,
Performance, Vidéos et le tableau de bord. Les notes /10 et les moyennes
sont calculées au sein de l'équipe du joueur.

- **Droits appliqués par la base** (`lmfc_v19.sql`). Pour un joueur, `player_level()` :
  admin → modification ; exception réglée par l'admin (`staff_player_access` : aucun /
  lecture / modification) ; joueur d'une de ses équipes (principale ou « joue aussi en ») →
  modification ; club sans équipe → modification ; « Lecture sur toutes les équipes »
  (`profiles.lecture_club`) → lecture ; sinon rien. Un joueur sans aucune équipe n'est vu que
  de l'admin, sauf exception (`lmfc_v39.sql`) : la page Joueurs lui propose de le rattacher.
  Le rôle borne la modification (préparateur : physique ; coach :
  fiches, vidéos, et physique depuis `lmfc_v60.sql`). Toutes les tables d'un joueur (fiche, vidéos, séquences, vues, tests,
  mesures, points, médias, programme, exercices, parcours), le stockage (photos, médias,
  anciennes vidéos : dossier `club/joueur/…`), la corbeille (vue et restauration) et le Worker
  R2 (envoi, suppression) suivent ce niveau. Séances et matchs : `team_level()` (coach de
  l'équipe → modification, préparateur de l'équipe et lecture club → lecture, sans équipe →
  lecture pour qui a une équipe) ; créateur, admin et réglage nominatif passent avant. Les
  séquences qu'un joueur envoie vont à ceux qui ont accès à lui : admins, coachs de son équipe,
  exceptions (`sequence_recipients()` les nomme dans la feuille d'envoi). **Mon club →
  Membres → Accès** : lecture club et exceptions ; un coach ou préparateur sans aucun accès est
  marqué « Aucun accès ». L'interface suit (`my_player_levels()`, `player_level()`) : joueur en
  lecture = pas de crayon, fiche en consultation ; match d'une autre équipe en lecture.
- **Cloisons entre équipes** (`lmfc_v39.sql`, `tests/access-matrix-sql.test.mjs`) : une séance ne
  se crée ou ne se déplace que dans une équipe où l'on modifie (`sessions_insert`,
  `guard_session_access`) ; sur une fiche, un coach n'ajoute ou ne retire que ses équipes et le
  compte lié ne change que par les fonctions de Mon club (`guard_player_links`) ; à la corbeille, un
  match suit son équipe, un schéma privé son créateur, un procédé sa séance (`trash_root_visible`) ;
  les buckets `logos` et `schemas` ne se lisent et ne se listent que dans son club, et l'image d'un
  schéma privé reste cachée à ceux qui ne le lisent pas. Le bucket `schemas` reste public en
  production : le lien de partage sans compte en dépend, une adresse connue reste donc lisible.
- **Compte rattaché à une ou plusieurs équipes** (`profiles.team_ids`, `lmfc_v14.sql` ;
  `team_id` = la première, pour compatibilité) : dans **Mon club → Membres**, l'admin coche
  les équipes d'un coach ou d'un préparateur (aucune = aucun joueur depuis `lmfc_v19.sql`, sauf
  ce que donne « Accès »). Une seule : le
  menu l'affiche sans choix possible. Plusieurs (N2, N3, U19) : le sélecteur ne propose que
  celles-là, sans « Toutes », pour ne jamais mélanger les données. Le compte ne voit que ses
  joueurs et ses séances ; les séances « équipe » sont ouvertes au staff de cette équipe
  (`session_level`). Une équipe supprimée sort de la liste ; seul l'admin la change (garde
  `guard_profile_membership_changes`).
- **Joueur dans plusieurs équipes** : `players.team_id` est l'équipe principale (moyennes
  « équipe »), `players.other_team_ids` les autres (« Joue aussi en », fenêtre **Modifier**).
  Le joueur apparaît dans les listes de chacune (`byPlayerTeam`, `playerInTeam`, `nav.js`) ;
  son compte joueur suit sa fiche.

### Accès : adresse e-mail + fonction (+ fiche joueur)

Plus de codes. L'admin enregistre dans **Mon club → Donner un accès** une adresse e-mail,
une fonction (joueur, coach, préparateur physique, analyste vidéo, lecteur, admin) et, pour un joueur, sa fiche (`club_access`). La
personne crée son compte avec cette adresse sur `index.html` (page unique de connexion)
et confirme l'e-mail ; à la connexion, `claim_club_access()` la rattache au club avec son
rôle et sa fiche. Seule une adresse **confirmée** est acceptée, et un compte déjà membre
d'un autre club n'est jamais déplacé. La liste des membres permet ensuite de changer une
fonction ou de retirer quelqu'un du club (`club_remove_member`).

Les pages ouvertes à un compte joueur sont listées dans `PLAYER_PAGES`
(`web/assets/js/auth.js`). **Toute nouvelle page joueur doit y être ajoutée *et*
disposer des policies RLS correspondantes** — l'une sans l'autre donne une page vide
ou une fuite de données.

---

## 📊 Import Excel du préparateur physique

Page **Joueurs** ou fiche Performance → **Importer l’Excel** (admin, préparateur physique). Un seul fichier met à jour tout le club :

- **une ligne du tableau de contrôle par joueur de l'Excel**, rapprochée des fiches du club sur plusieurs
  critères (`excel-match.js`, pur et testé) : nom et prénom, **date de naissance** (modèle Espoirs),
  équipe choisie dans le menu, dernière taille connue. Une date de naissance différente **écarte** la
  fiche (autre joueur). Reconnu d'office seulement s'il reste un seul candidat sûr (nom et prénom
  exacts, ou même date de naissance) ; sinon « À confirmer » (fiche sans prénom, orthographe proche)
  ou « À choisir » (plusieurs fiches : chacune affichée avec équipe, date de naissance, taille, poste,
  numéro) — rien n'est importé sur ces lignes sans le choix du préparateur ;
- une fiche ne reçoit qu'une seule ligne (déjà associée : grisée ailleurs) ; deux lignes du fichier au
  même nom ne sont pas importables (`excelDuplicateNames`) ;
- la **date de naissance** du classeur remplit les fiches qui n'en ont pas (annoncée dans l'aperçu,
  écrite seulement si la fiche est encore vide) ; une date différente n'est jamais écrasée, elle est
  signalée ;
- l'aperçu montre la **source** (fichier, taille, date, onglets reconnus, saison et mode visés) et,
  par joueur, « Voir » détaille les valeurs lues (mesures par mois, tests par session) ;
- les joueurs du fichier sans fiche peuvent être créés en même temps (cochés à la main) ; une fiche
  née le même jour, ou un homonyme écarté par sa date de naissance, est signalé pour éviter un doublon ;
- **Compléter** (par défaut) : une cellule vide n’efface rien ; **Remplacer** : le fichier fait foi pour la saison.

Réimporter une version corrigée met à jour les valeurs : une ligne par joueur, saison et mois (ou session).
La lecture part toujours de la cellule A1, quelle que soit la zone que déclare le classeur.

Classeur de référence : `Tests_Physiques_N2-5.xlsx`. Onglets lus : `Anthropométrie`,
`Plis cutanés`, `Tests bruts`, `Profil sur 10`, et l'onglet individuel du joueur s'il
existe. Les décalages de colonnes sont documentés au-dessus de `parseExcel()`.

Le **modèle Espoirs** (`Tests_Physiques_Espoirs`) a les mêmes onglets et colonnes, avec
trois différences prises en charge :
- `Plis cutanés` colonne C = **date de naissance** (année de début de saison en C3) : l'âge
  de chaque mesure est calculé au 15 du mois, avec la formule du classeur, et la date de
  naissance remplit la fiche créée par l'import ;
- une seule `Fiche joueur` au lieu d'un onglet par joueur : le ratio Shirado / Sorensen est
  Shirado ÷ Sorensen, la formule du classeur (et du déclencheur de la base) ;
- `Notice` et `Tests de force` (dynamomètre) ne sont pas importés : la plateforme n'a pas
  encore de place pour les tests de force.

Le joueur est reconnu par son **nom de famille**, dans n'importe quel ordre
prénom/nom, et les valeurs numériques ne peuvent pas être prises pour un nom.

> **Règle absolue : une donnée absente du fichier reste absente.** Aucune valeur n'est
> recalculée ni devinée pour compléter une fiche — elle affiche `—`, et le radar ne
> relie que les axes réellement renseignés.

---

## 🧭 Pages

- **Accueil** (`dashboard.html`, `dashboard-page.js`) — où je suis (blason, date, club ·
  fonction · équipe), **À traiter** (séquences vidéo à regarder, prochaine séance, objectifs et
  préventions en cours, joueurs sans mesure ce mois-ci pour l'admin et le prépa, accès en attente
  pour l'admin) et **Accès rapides** (rubriques du rôle, dans l'ordre de son menu).
- **Signature visuelle** (redesign d'octobre 2026, ancien design : étiquette git `design-v1`) —
  aplats sans halo ni dégradé ; liseré rouge et or de 1 px (`--liseret`, posé en couche de fond) en
  haut du menu, des encarts (`--hero-bg`), des fenêtres et de la connexion ; `.page-head` (staff) :
  titre posé sur la page, filet gris amorcé d'un trait rouge ; ligne « club · équipe » au-dessus du
  titre (`renderPageKicker`, `nav.js`). Le rouge marque où l'on est (rubrique du menu, onglet, trait
  devant les rubriques, `--red-ui`), l'or ce que l'on peut faire (boutons principaux). Menu à icônes
  (`NAV_IC`, `nav-mobile.js`) ; accueil : en-tête bordeaux et bandeau de chiffres sans phrases d'explication.
  Contrôles (`main.css`) : boutons 36 px (30 petit, 44 au doigt) avec état appuyé et anneau de focus or,
  libellés en casse normale, liste déroulante fléchée, unité dans le champ (`.input-unit`), croix de
  fermeture ajoutée à chaque fenêtre (`app.js`, sauf `data-no-x`), familles de champs (`.form-kicker`).
- **Téléphone (staff)** — onglets en bas (`nav-mobile.js`, `renderTabbar`) : les quatre premières
  rubriques du menu de chacun + « Menu » (le reste), comme l'espace joueur ; pas sur le tableau
  tactique. Un champ par ligne dans les formulaires ; procédés repliés sans leurs outils.
- **Bilan & Analytics** (`analytics-page.js`, `analytics-charts.js`) — « Rythme » (séances par mois,
  temps par séance) et « Contenu » (types en barre découpée, principes, formats, terrains en
  classements) ; la valeur en tête en or, chaque barre porte son chiffre. Les saisies équivalentes
  sont comptées ensemble (« 7c7 » = « 7v7 », « 40 x 35 » = « 40 m / 35 m » : `label-norm.js`,
  `tests/label-norm.test.mjs`) ; la base n'est pas réécrite. À la saisie d'un procédé, « Effectif »
  et « Taille terrain » proposent ces mêmes écritures, de la plus utilisée par le club à la moins
  utilisée (`loadProcSuggestions`, `session-edit-page.js`).
  Catégories (`analytics-cats.js`, `tests/analytics-cats.test.mjs`) : « Toutes les catégories » ou
  une ou plusieurs équipes du compte (choix gardé pour la page ; par défaut l'équipe de travail).
  Une séance commune compte dans chacune de ses équipes, une présence dans les équipes du joueur
  que la séance réunit (sans équipe : l'équipe principale ; invité d'une autre équipe ou joueur
  non visible : « Toutes » seulement). Plusieurs catégories, ou toutes : tableau de comparaison,
  repris dans le PDF. « Saison » = saison du club (`clubs.saison_start`), au choix depuis la
  première séance.
- **Paramètres** — ce n'est pas une rubrique du menu : un clic sur son nom, en bas du menu,
  propose un seul lien, « Paramètres » (`renderUserMenu`, `nav.js`). La déconnexion est l'icône
  à côté du nom.
- **Page de connexion** (`index.html`) — sobre : blason sur le rond central d'un terrain, ligne
  médiane fine (rouge à gauche, or à droite) d'un bord à l'autre, « LMFC Performance » entre deux
  filets, « Le Mans FC », la connexion, puis la devise en signature discrète (« Tous acteurs pour
  réussir »), sur le fond aux halos rouge et or du club.
- **Couleur du club** (`theme.js`, chargé dans le `<head>` de chaque page) — choisie dans Mon club,
  appliquée aussitôt à toute l'interface (`--gold`, `--gold-rgb`, `--on-gold` : texte noir ou blanc
  selon le contraste) et aux PDF, enregistrée dans `clubs.color`, relue à chaque page
  (`requireAuth`, `requirePlayer`) ; gardée dans le navigateur pour s'afficher dès la première image.
- **Mémoire de navigation** (`app.js`) — chaque rubrique du menu rouvre sa dernière page (fiche,
  onglet), avec ses champs `data-remember` (recherche, filtres), les questions ouvertes de la FAQ
  et la position dans la page ; les liens `data-back` (« ← Joueurs ») retrouvent la liste telle
  qu'on l'a laissée. `sessionStorage`, vidé à la déconnexion et à la connexion.
- **Barre de rubrique** (`nav-mobile.js` : `renderContextBar`, `layout.css`) — quand le titre de la page
  sort de l'écran, la barre du haut affiche « club · équipe » et la rubrique (et la fiche ouverte :
  « Joueurs · Prénom NOM ») : fixe, elle ne pousse rien ; ordinateur, elle glisse depuis le haut ;
  téléphone, elle remplace le logo dans la barre existante. Pages staff et joueur.
- **Menu instantané** (`nav.js`) — le menu, l'équipe, le bloc « moi » et la ligne « club ·
  équipe » sont dessinés dès la fin du chargement de la page à partir du dernier profil connu
  (`localStorage` `lmfc-nav-cache`, même compte seulement, vidé à la déconnexion), puis
  redessinés avec le profil frais seulement s'ils ont changé : plus d'apparition après coup ni
  de page qui saute. La liste garde sa position d'une page à l'autre, la rubrique active reste
  visible ; sur téléphone, le menu glisse et le fond s'assombrit en fondu.
- **Sélection multiple** — « Tout sélectionner / Tout désélectionner » (`selectAllHtml`,
  `[data-select-scope]`, `app.js`) : export PDF, import Excel (joueurs reconnus seulement, jamais un
  rapprochement à confirmer), objectifs pour plusieurs joueurs, menu, compilation vidéo
  (plus « Sélection du joueur »), corbeille.
- **Corbeille** (`trash.html`) — voir `lmfc_v5.sql`.
- **Supprimer un joueur** (administrateur, RLS `players_delete`) — fiche → « Modifier » → « Supprimer
  le joueur », ou *Joueurs* → « Sélectionner » pour plusieurs. Refusé tant que la corbeille n'est pas
  active : la fiche et tout ce qui en dépend doivent rester récupérables.
- **Mode sélection** (`bulkBarHtml`, `selCheckHtml`, `app.js`) — cases, compteur « n sur N »,
  Tout sélectionner (ce qui est affiché, filtres compris : aucune liste n'est paginée) / Tout
  désélectionner, **Maj + clic** pour une plage (`pickRange`), actions groupées : Matchs (modifier :
  compétition, équipe, lieu ; supprimer), Joueurs (modifier : équipe, poste, ligne ; supprimer, admin),
  Vidéos joueurs (vidéos de plusieurs joueurs : supprimer, télécharger les originaux), Vidéos d'un
  joueur, Séquences (compiler, supprimer), Objectifs · Préventions (statut, supprimer). **Modifier**
  (`bulkEditDialog`) : un champ par réglage, « Inchangé (valeur commune ou valeurs multiples) » par
  défaut, seuls les champs changés partent ; récapitulatif avant d'appliquer (nombre, nouvelles valeurs,
  noms, ceux que les droits excluent) ; une seule requête `update … in (…)`, la RLS décide ligne par
  ligne et le bilan le dit (`bulkReport` : « 12 modifiés · 3 refusés (droits) »). Un coach ne range que
  dans ses équipes. Pas de rectangle à la souris ni de Ctrl + clic (en mode sélection, un clic coche
  déjà ; hors de ce mode, Ctrl + clic ouvre la fiche dans un onglet).
- **Gabarit commun** — toutes les pages, staff et joueur, ont la même largeur maximale et les mêmes
  marges (`--page-max`, `--page-pad-top`, `--page-pad-x` dans `main.css`), contenu aligné contre le
  menu ; la place de la barre de défilement est réservée (`scrollbar-gutter`).
- **Séances** — liste, recherche (titre, équipe, principe de jeu, date), export PDF, suppression.
- **Créer / Modifier une séance** — titre + **principe de jeu** (une fois pour la séance,
  `sessions.principes_jeu` ; les procédés en héritent, un ancien procédé garde le sien :
  `sessionPrinciple` / `procPrinciple` de `procedure-time.js`), procédés. Dans l'ordre de la page
  (`lmfc_v9.sql`) :
  - **Présences & statuts** (`session-roster.js`) : Présent, Reprise, Absent, Blessé, Sélection,
    Groupe pro, ou « Autre… » avec un motif libre et une case « participe »
    (`attendance.statut`, `statut_libre` ; `present` suit le statut, Analytics inchangé). Retard,
    Excusé et Malade ne sont plus proposés mais restent affichés sur les anciennes séances ;
    « Tous présents » ; **invité** : recherche dans tout l'effectif du club, ajouté pour cette
    séance seulement (`attendance.invite`, son équipe ne change pas), retiré d'un clic ;
  - **Chaque procédé** porte, dans sa carte (`session-proc-teams.js`), ses **équipes** (couleur,
    nom, joueurs cliqués depuis les présents : présent, reprise, retard, invités ;
    `procedures.equipes`) et son **staff** (nom — comptes du club proposés, saisie libre — et rôle :
    Animation, Consignes, Gestion vidéo… ; `procedures.staff`), « Reprendre de… » un autre
    procédé ; pastilles de couleur, nombre de staff et 🎥 sur l'en-tête replié. Ancienne séance :
    ses chasubles (`sessions.equipes`) sont reprises sur chaque procédé à l'ouverture et y sont
    rangées à la sauvegarde ;
  - **Séance filmée** (Oui / Non, `sessions.filmee`) après les procédés : chaque procédé l'est
    par défaut (case « Procédé filmé » dans sa carte, `procedures.filme = false` pour l'exclure),
    alerte si un procédé filmé n'a personne en « Gestion vidéo », résumé de qui filme quoi ;
  - **Bilan individuel** : + / = / − et commentaire court (140 caractères) par joueur
    (`session_bilans`, lu par le staff seulement), barre de lecture rapide, filtres ;
  - **Droits d'accès** (`session-access.js`, `lmfc_v10.sql`), réglés par le créateur ou
    l'administrateur : accès de base « staff de l'équipe de la séance » (défaut, avec le staff sans
    équipe fixe) ou « tout le staff du club » (les séances d'avant), puis Aucun / Lecture /
    Modification par personne (modification réservée aux comptes admin et coach ; seuls les écarts
    sont enregistrés). Le niveau est calculé en base (`session_access_level`) et s'applique à la
    séance, ses procédés, schémas, présences, bilans et commentaires, donc aux PDF. En lecture
    seule, la page est verrouillée. Le menu Séances s'ouvre au préparateur (ce qu'on lui partage) ;
  - **Commentaire général** (`sessions.notes`) : le seul commentaire de la séance. Les anciens
    « commentaires de la cellule » (`session_comments`) y sont recopiés par `lmfc_v9.sql`, avec
    leur auteur ; le bloc de la cellule a disparu de la page.
  Statuts, notes et équipes d'un procédé : `procedure-time.js` (`statutOf`, `participe`,
  `procTeamsOf`, `procIsFilmed`), partagés par l'éditeur, les PDF et la page de partage.
  **Sauvegarde automatique** (`session-autosave.js`, `lmfc_v13.sql`) : plus de bouton ; chaque
  `markDirty()` enregistre 0,8 s après la dernière modification, une sauvegarde à la fois (un
  changement pendant l'envoi repart juste après). Seul ce qui a changé part (procédés, présences,
  bilans, droits comparés à leur dernier état enregistré) ; la séance est créée dès qu'elle a un
  titre et une date (l'adresse devient `?id=…`, sans rechargement). Indicateur fixe en bas à
  droite : « Modifications en attente », « Enregistrement en cours… », « Enregistré · heure »,
  « Erreur d'enregistrement · Réessayer » avec l'étape en cause au survol (Séance, Procédés,
  Présences, Bilans, Droits d'accès, Schémas ; nouvel essai à 2 s, 4 s, 8 s… 30 s, clic = tout de
  suite ; une coupure réseau est d'abord réessayée sans alarme). Verrou : la mise à jour de la
  séance porte `updated_at = celle lue`. Aucune ligne touchée : la page relit la séance
  (`adoptOwnWrite`) ; si elle contient ce qu'on vient d'envoyer (réponse perdue, page rechargée
  pendant un envoi), c'était notre écriture et on continue ; sinon, vrai conflit : « Modifiée par
  quelqu'un d'autre · choisir » ouvre « Voir la version la plus récente » (recharger) ou « Garder
  ma version » (tout réenregistrer par-dessus). Une création dont la réponse s'est perdue est
  reprise au nouvel essai, jamais doublée (séance : `createSession`, procédé : `insertProcedure`).
  Le lien de partage écrit dans la même file (`exclusiveWrite`). Séance illisible à l'ouverture
  (réseau) : bandeau « Réessayer », rien n'est modifiable ni enregistré (avant : un écran vide
  pouvait écraser la séance). Lecture et écriture d'un procédé : `procFromRow` / `procRow`
  (`procedure-time.js`, relire puis réenregistrer redonne la même ligne). Images de schéma :
  copiées sous un nom neuf (`copySchemaImage`) puis l'ancienne retirée (`setSchema`) ; adresse
  versionnée par `tactical_schemas.updated_at` (`lmfc_v17.sql`) ; image illisible : un essai par
  lien signé, sinon « ouvrez le tableau et enregistrez ». Un lien de l'application attend la fin de l'enregistrement ; fermer l'onglet avec
  des modifications en attente fait prévenir le navigateur ; un onglet masqué enregistre aussitôt.
  Les exports PDF enregistrent d'abord. L'ouverture charge séance, procédés, présences, bilans
  et effectif en une seule vague de requêtes.
  **Terrain d'effectif** (`session-pitch.js`, `lmfc_v15.sql`) : à droite des présences (dessous
  sur téléphone), un petit terrain vertical ; la poignée ⠿ d'un joueur se glisse dessus (pointer
  events, souris et doigt ; un clic le pose sur la ligne du bas), un pion se déplace ou sort du
  terrain pour être retiré (Suppr au clavier), « Vider ». Clic droit (ou appui long) sur un
  pion : couleur du maillot (`COLOR_PALETTE`), pour lui ou tous les pions ; les suivants prennent
  la dernière couleur. Plusieurs pions : un clic (ou toucher) sélectionne un pion, un cadre tracé
  sur l'herbe prend ceux qu'il couvre (Maj : ajoute) ; la barre sous le terrain habille la
  sélection d'une même couleur en une fois (« Tout », « Aucun »). Placement : `sessions.terrain` (`[x %, y %, couleur]`), enregistré
  automatiquement, repris en page 1 du PDF complet à droite des présences (noms sur 3 colonnes
  plus étroites) et, au choix, dans la fiche coach (un quart de page). Les noms des joueurs (présences, bilan, retours de match)
  ouvrent leur fiche (`playerLink`, `app.js`).
  Le schéma d'un procédé pas encore enregistré se dessine tout de suite :
  `tactical-board.html?draft=…` le garde dans le navigateur (`tb_draft_*`) et son image dans
  `schemas/{club}/drafts/` ; dès que le tableau l'enregistre (`tb_draftmeta_*`, événement
  `storage`), la sauvegarde automatique le rattache au procédé (`commitDraftSchemas`).
  **Importer une image** (procédé enregistré) remplace le dessin par une photo ou une capture :
  réduite à 1600 px (`shrinkImage`, `app.js`), rangée sous `schemas/{club}/procedure-{id}-{date}`
  (type réel en `contentType`), `canvas_json` vidé ; fiche,
  PDF et partage la reprennent comme un schéma. « Dessiner à la place » repart d'un terrain vide.
- **PDF** (`pdf-generator.js`, `pdf-coach.js`) — principe de jeu de la séance en tête, objectif
  de chaque procédé, blason LMFC par défaut. Un texte trop long pour son bloc continue sur une
  page de suite au lieu d'être coupé. Le PDF complet garde sa base (page 1 : infos, déroulé,
  présences ; puis une page par procédé avec schéma) et y ajoute : colonne et bandeau « séance
  filmée » (qui gère la vidéo), « FILMÉ » sous le nom du procédé, présences avec la couleur et le
  motif du statut, invités signalés ; sur la page d'un procédé, sous le schéma ses **ÉQUIPES**
  (pastille de couleur, NOM, joueurs séparés par « • ») et sous les rubriques son **STAFF** ; un
  procédé sans schéma les a dans sa sous-ligne du déroulé. Un procédé tient toujours sur sa page
  (la police des rubriques se réduit au besoin). En fin de document : **récapitulatif des joueurs**
  (barre + / = / −, une pastille par joueur, noms et commentaires à la ligne) et **commentaire
  général**. La fiche coach reprend les équipes (couleur et joueurs) et le staff dans chaque quart.
  Avant la fiche coach, une fenêtre propose le format des noms (prénom et nom, ou prénom seul)
  et ce qui y figure, parmi ce que la séance contient ; « Mémoriser » garde ces choix dans
  `profiles.prefs.pdf_coach` (`savePrefsPatch`). Dans le PDF complet, les noms des présences, du
  terrain et du bilan sont des liens vers la fiche du joueur.
- **Durées** — séquences, récupérations et durées acceptent la virgule (1,5 ; 0,5 ; 11,5),
  partout : saisie (`parseDecimal`), calculs, récapitulatif, PDF (`fmtMin`, au centième).
- **Retours de match** (`matchs.html`, `matchs-page.js`, `lmfc_v11.sql`) — onglet **Matchs** :
  liste de l'équipe choisie (score en vert / gris / rouge), fiche du match (adversaire, date,
  compétition, lieu, score, informations, commentaire général, à retenir) et ses joueurs
  (« Ajouter l'effectif » ou recherche dans le club ; statut, minutes, buts, passes, + / = / −,
  commentaire). Onglet **Par joueur** : totaux et frise de ses matchs. Tout le staff consulte,
  admin et coachs saisissent. Heure et stade (`lmfc_v27.sql`) ; `matchs.html?id=…` ouvre un match.
  **Enregistrement automatique** (`match-autosave.js`, sans migration) : chaque changement part 0,8 s après le
  dernier, l'état se lit en bas de la fenêtre (« Enregistré – 16:12 ») ; adversaire, date et compétition partent en
  quittant le champ. Seules les colonnes et les joueurs modifiés sont envoyés : deux personnes sur le même match
  n'écrasent pas ce que l'autre a saisi ailleurs. Un nouveau match est créé dès l'adversaire et la date saisis (une
  seule fois, même si la réponse se perd). Coupure : nouvel essai seul ; refus de la base : la raison s'affiche.
  Fermer la fenêtre ou suivre un lien termine l'enregistrement, ou demande avant d'abandonner.
  Test : `tests/match-autosave.test.mjs`.
  **Feuille en PDF** (`match-pdf.js`, `pdf-kit.js`) : score, titulaires et leur poste, composition sur le terrain,
  remplaçants, non entrés, informations. Notes, commentaires et « À retenir » seulement si la case est cochée (le
  document porte alors « interne au staff ») ; jamais les avis des joueurs. Test : `tests/match-pdf.test.mjs`.
  **Importer depuis la FFF** (`matchs-fff.js`, `fff-import.js`) : la FFF n'ouvre pas d'API aux clubs
  (vérifié en octobre 2026 : requêtes serveur refusées, feuilles de match fermées depuis 2024, API
  annoncée comme fermée prochainement). Le staff copie la page du club sur epreuves.fff.fr (tout
  sélectionner, copier) et la colle : rencontres reconnues (date, heure, stade, compétition, journée,
  équipes, score ou forfait), **notre côté d'après le nom du club** (`clubs.nom` : « LE MANS FC », « LE MANS
  FC 2 », « LE MANS FOOTBALL CLUB 1 » ; jamais « LE MANS VILLARET AS » ni « LE MANS F.C.S. ») : l'adversaire
  n'est jamais proposé, une rencontre sans le club est écartée, un derby interne est à choisir ; l'équipe
  du club proposée match par match d'après la compétition (« N2 », « National 3 », « U17 »…), modifiable ;
  aperçu par
  compétition, état de chaque ligne (Nouveau, Mis à jour, À jour, Gardé). Une rencontre = une clé
  (saison, compétition, journée ou tour, domicile, extérieur ; plateaux : la date) : un report met à
  jour, jamais de doublon (index unique). Un champ modifié par le staff n'est plus remplacé ;
  commentaire, informations, à retenir et joueurs ne sont jamais touchés. Sans la FFF, la saisie
  manuelle reste entière. **Coller la feuille de match** (`match-sheet.js`, `match-sheet-ui.js`,
  `lmfc_v33.sql`) : la page « Le match » d'une rencontre jouée (epreuves.fff.fr) préremplit la fiche :
  score, titulaires, remplaçants entrés ou non, buts (seniors), cartons jaunes et rouges ; noms
  complets ou « PRÉNOM N. » (jeunes) rapprochés des fiches (reconnu / à confirmer / à choisir / non
  reconnu) ; minutes calculées seulement si la durée du match est saisie. Rien ne change avant
  « Préremplir la fiche » ; les valeurs lues restent dans `ext_data` : une correction à la main s'affiche
  « FFF · modifié ». Un joueur sans fiche (un pro qui descend) se garde par **« + Hors plateforme »** :
  il figure sur ce match seulement (`matches.hors_plateforme`, `lmfc_v37.sql` : nom, statut, minutes,
  buts, cartons, lus sur la feuille), sans fiche ni compte, dans aucune statistique de joueur ; réuni
  avec un doublon, il n'apparaît qu'une fois. Tests : `tests/fff-import.test.mjs` (texte réel de la page,
  `tests/fixtures-fff-calendrier.txt`), `tests/match-sheet.test.mjs`, `tests/matches-sql.test.mjs`.
- **Calendrier** (`calendrier.html`, `calendrier-page.js`, `calendar-utils.js`, `calendar.css`, `lmfc_v28.sql`) —
  staff (menu, après Joueurs : les quatre onglets du téléphone ne bougent pas) et joueurs (onglet
  « Agenda »). Rien n'est recopié : séances (`date_seance`, `heure`) et matchs (`date_match`, `heure`)
  sont lus dans leurs tables, une date changée se voit aussitôt ; les autres événements sont dans
  `club_events` (une équipe, ou tout le club). Vues Mois (6 semaines, hauteur fixe ; points et détail
  du jour sur téléphone), Semaine, À venir (60 jours) ; filtre Séances / Matchs / Événements (mémorisé
  sur l'appareil) ; équipe = sélecteur du menu (et ce qui concerne tout le club). Staff : une séance ouvre
  l'éditeur, un match sa fiche (`matchs.html?id=`). Joueur : `my_calendar()` (ses équipes, ses invitations ;
  date, heure, titre, lieu, score, jamais les notes de séance ni les informations du match) et une fiche
  résumée. **« + Ajouter »** (`calendar-edit.js`, `lmfc_v30.sql`) : une **séance** (vraie séance : Séances,
  éditeur, RPE) ou un **événement** ; **Répéter** chaque semaine ou toutes les 2 semaines, jours cochés,
  jusqu'à une date (30 juin par défaut) ou un nombre de fois (`calRepeat`, 120 au plus), aperçu avant
  d'enregistrer ; autant de séances qu'on veut dans la journée (`lmfc_v37.sql` : l'aperçu signale les dates
  où l'équipe en a déjà une) ; `calendar_add`, une transaction, un double clic ne crée rien de plus. **Participants** : l'équipe par défaut ; décocher retire un joueur
  (séance : statut « Non concerné » ; événement : `club_event_players`), la recherche en ajoute un d'une
  autre équipe sans changer son équipe. Modifier ou supprimer un élément d'une série : **cet élément /
  celui-ci et les suivants / toute la série** (la date ne change que pour un seul). Le joueur ne voit que
  ses équipes, ses invitations et les matchs dont il est sur la feuille, et jamais un événement dont il
  est retiré : la règle est dans la base (`my_event_ok`, RLS et `my_calendar`). **Notifications** : chaque
  ajout, modification ou annulation (événements, séances d'une série) part aux joueurs concernés,
  **un message par joueur et par série** (`calendar_notifs_take`, Worker `/api/push/calendar`) ; rien
  pour les séances créées dans l'éditeur hors série. Tests : `tests/calendar-sql.test.mjs`,
  `tests/calendar-series-sql.test.mjs`, `tests/calendar-utils.test.mjs`, `tests/push-worker.test.mjs`.
- **RPE après la séance** (`rpe.js`, `session-rpe.js`, `rpe.css`, `lmfc_v29.sql`) — perception de l'effort
  du joueur, de 1 à 10 (libellés CR-10, couleur du vert au rouge). **Il suit le calendrier, pas le travail du
  coach** : une séance posée au Calendrier, même vide, l'ouvre le jour même (une saison se pose en une
  fois : « + Ajouter », Séance, Répéter). Un événement n'en ouvre pas. « Nouvelle séance » propose d'abord
  les séances vides de l'équipe, de 7 jours avant à 14 jours après (`offerPlanned`) : une seconde séance
  séparerait le RPE du contenu ; dans **Séances**, les séances vides à plus de 14 jours restent au
  calendrier (`plannedLater`). Joueur : carte « Note ton effort » en
  tête de **Mon espace** (séances de ses équipes ou où il est invité, de l'heure de la séance à J+14) et
  bouton dans la fiche d'une séance du **Calendrier** ; chaque séance porte sa date et son heure, une liste
  choisit la séance à noter quand il y en a plusieurs ou du retard, et la suivante s'ouvre après
  l'enregistrement. Dix touches, une confirmation, puis la réponse est définitive pour le joueur (`rpe_set`,
  `lmfc_v37.sql`) : seul le staff la corrige. Le délai se règle à deux endroits : `rpe_open()` et `RPE_DAYS`
  (`rpe.js`). Dans **Suivi RPE** et son PDF, l'heure accompagne la date les jours à plusieurs séances
  (`srHour`). Staff : bloc **RPE des joueurs** dans la séance (réponses sur
  participants, moyenne, plus bas, plus haut, une barre par joueur, « Sans réponse », « noté absent »),
  correction ou saisie à la place du joueur, toujours marquées « saisi par le staff » ; **RPE après les
  séances et les matchs** sur la fiche du joueur (onglet Performance, 20 dernières réponses, un match
  marqué « M », vu aussi par le joueur).
  Séparé du bilan du staff ; aucun calcul de charge ni alerte tant que le staff n'en a pas fixé les
  règles. Un joueur noté absent peut quand même répondre : le bloc le signale. Réponse **attendue**
  (`rpeExpected`) : le joueur participe, ou sa présence n'est pas encore enregistrée ; seule une absence
  enregistrée l'exclut. La carte de Mon espace est toujours là (« Rien à noter… » sinon) ; le Calendrier
  du joueur marque « RPE à noter ». Bloc **Ressenti des joueurs (RPE)** juste sous les présences ; la
  saisie du staff passe par la même feuille que le joueur (bouton « Effacer »).
- **RPE après le match** (`rpe.js`, `rpe-stats.js`, `lmfc_v38.sql`) — mêmes règles que la séance : date et
  heure, de l'heure du match à J+14, une seule réponse, seul le staff corrige. Table `match_rpe`, écriture par
  `match_rpe_set()`. **Qui note** (`player_match_rpe_ok` et `rpeOnSheet`, à garder identiques) : sans feuille
  de match, tout le groupe, pour ne pas dépendre d'un coach qui la remplit ; avec une feuille, ceux qui ont
  joué (minutes renseignées : plus de zéro ; sinon, tous ceux qui ne sont pas « non entré »). Joueur : même
  carte de Mon espace et même liste que les séances (`myRpeItems`), bouton dans la fiche du match au
  **Calendrier**. Test : `tests/match-rpe-sql.test.mjs`.
- **Avis après le match** (`match-feedback.js`, `lmfc_v36.sql`) — deux questions au joueur, en texte libre :
  « Que penses-tu de ta performance individuelle lors de ce match ? » et « … de la performance collective de
  l'équipe ? ». Il les retrouve à tout moment dans la fiche d'un match joué de son **Calendrier**, et sur
  **Mon espace** (carte « Donne ton avis sur le match » : le dernier match joué sans réponse depuis 30 jours,
  sinon le dernier) ; il complète ou modifie quand il veut (un avis par match). Ses réponses vont au staff,
  jamais aux autres joueurs : bloc **Avis des joueurs** dans le match (Retours de match), en lecture, pour le
  staff qui suit le joueur. Écriture par `match_feedback_set()` seulement (match joué qui le concerne).
  Test : `tests/match-feedback-sql.test.mjs`.
- **Suivi RPE** (`suivi-rpe.html`, `suivi-rpe-page.js`, `suivi-rpe-dash.js`, `rpe-stats.js`) — staff :
  **capsules d'équipes** (celles du compte, toutes s'il n'est pas restreint ; indépendantes du menu
  « Équipe », `?team=`). **Tableau de bord** : RPE moyen, réponses / attendues, manquantes, charge
  ressentie moyenne ; RPE moyen par séance (couleurs de l'échelle), charge ressentie par séance, RPE
  moyen de chaque joueur (du plus élevé au plus faible) ; tableau des séances : durée prévue, travail
  prévu (procédés), RPE moyen, charge ressentie, écart à la précédente, réponses. **Charge ressentie =
  RPE × durée totale de la séance (min), en UA** (Foster) ; un match compte les minutes jouées du joueur,
  sinon la durée du match (la plus longue de la feuille, 90 min sans feuille) ; la charge prévue reste dans
  ses colonnes et la charge GPS n'y est jamais additionnée. **Détail joueurs** : la grille joueurs × 10 ou 20
  dernières séances ; valeur colorée, « ? » réponse attendue qui manque, « abs. », marque « staff » ; une case
  ouvre la saisie du staff. Les **matchs** de la période s'ajoutent aux séances, dans l'ordre chronologique,
  marqués « Match » (« M » dans les graphiques et le PDF) ; les boutons 10, 20, 50 comptent les séances ;
  les Courbatures restent aux jours de séance. Lecture par la RLS existante, écriture par `rpe_set()` et
  `match_rpe_set()`. Tests : `tests/rpe-sql.test.mjs`, `tests/match-rpe-sql.test.mjs`,
  `tests/rpe-logic.test.mjs`, `tests/rpe-stats.test.mjs`.
- **Tableau tactique** — Canvas interactif (voir ci-dessous).
- **Joueurs** — une ligne par joueur : nom à gauche, **taille — poids — poste** à droite (dernière
  mesure connue, rien d'inventé), rangés en Gardiens / Défenseurs / Milieux / Attaquants (ligne
  déduite du poste, ou choisie en glissant la ligne, à la souris), recherche, filtre par poste.
  Clic : la fiche ; **double-clic** ou crayon (toujours visible sur écran tactile) : modifier
  prénom, nom, poste, équipe et **« Joue aussi en »** (autres équipes, `other_team_ids`, comme la
  fiche) (admin, coach). **Sélectionner** (admin, coachs) : plusieurs joueurs, « Modifier » (équipe,
  poste, ligne) ou « Supprimer » (admin).
- **Fiche joueur** (`player-performance.html?id=…`, staff) — une seule page, trois onglets sans
  changer de page (`?tab=fiche|performance|videos`, gardé au rechargement) sous l'en-tête (photo,
  identité, club, taille, poids, masse grasse, « Modifier » : identité, équipe principale et
  autres équipes, suppression pour l'admin) :
  - **Fiche** : parcours en frise horizontale (modifiable sur place), puis **Préventions** et
    **Programme terrain**, chacun sur toute la largeur. Pas de liste d'objectifs sur la fiche :
    ils figurent dans le document (PDF) joint par le staff ;
  - **Performance** : radar /10 (comparaison à un 2e joueur), tests, suivi physique (graphique
    dessiné à sa largeur réelle). Sous le titre de chaque bloc, l'interrupteur **Visible par le
    joueur** (admin, coach, prépa) : masqué, le bloc disparaît de son espace (Ma performance et
    les chiffres de son accueil), par exemple pour ne lui montrer que la toile. Pour les tests et
    le suivi physique, une pastille par élément affine : juste les sprints, juste le 505, la
    taille et le poids sans la masse grasse… (`players.hidden_sections`, `lmfc_v7.sql` et
    `lmfc_v8.sql`) ;
  - **Vidéos** (admin, coach) : les vidéos du joueur (`player-videos.js`, comme dans Vidéos joueurs).
  **Générer le PDF** : cases à cocher par rubrique (identité, mesures, tests, radar, points avec
  description, titre de la vidéo et exercices, préventions, tous les exercices, images des points).
  Les PDF joints sont reproduits page par page juste après leur point (`pdf-kit.js` →
  `pdfPages`, pdf-lib 1.17.1 avec intégrité vérifiée : pages vectorielles, en-tête et numéro
  de page du dossier). Chaque exercice est un bloc à part (« Exercice 1 — titre », séance,
  dosage, consignes, puis image et schéma côte à côte), images comprises sans case à cocher. `player.html` renvoie ici (anciens liens). Côté joueur, la même page est « Ma
  performance », sans onglets ni parcours. Pas de présences dans la rubrique Joueurs (elles restent dans
  chaque séance et dans le Bilan).
- **Programme terrain** (onglet Fiche) — chaque **point fort** ou **axe d'amélioration** : sa
  **vidéo** à gauche (une vidéo du joueur, ou importée depuis la fenêtre du point, avec son
  pourcentage), la **description du staff** à droite, ses **exercices** dessous (Exo 1, Exo 2…,
  dans l'ordre choisi ; « + Exo » crée un exercice déjà rattaché). Tous les exercices restent
  listés par séance (consignes, dosage, image légendée, schéma dessiné dans le tableau tactique
  via `tactical-board.html?exercise=ID`). Le joueur voit la même chose dans **Objectifs &
  préventions** (`mon-programme.html`), marque un exercice « fait » et laisse un ressenti (RPC
  `mark_program_exercise`). Liens : `lmfc_v6.sql`.
- **GPS** (onglet de Performance : `gps-page.js`, `gps-import-ui.js`, `gps-import.js`, `gps.css` ;
  fiche joueur : `gps-card.js` ; `lmfc_v32.sql`) — **Importer des données GPS** (admin, préparateur) :
  fichier Catapult (CSV ou Excel) → date (le nom du fichier la donne parfois), équipe, séance du jour →
  **Analyser** → aperçu → **Valider**. Le moteur part des en-têtes, jamais des positions : dictionnaire
  d'indicateurs (variantes FR et EN : un autre fournisseur = d'autres variantes) et familles à seuils
  reconnues quel que soit le seuil (« Dist 15-20km.h », « Dist >25km.h », « D >20 m/min. »,
  « Nb accélérations >3m.s ») ; unités de l'en-tête et des cellules (km → m, m/s → km/h, s → min,
  01:04:19 → 64,32 min) ; contrôles (vitesse plausible, Rythme = distance ÷ temps, distance par minute =
  bande ÷ temps) ; colonnes inconnues signalées, gardées seulement si cochées, sous leur nom ; lignes
  collectives (« Team Average »…) exclues. Joueurs : nom et prénom → reconnu ; nom seul (« CALODAT ») →
  à confirmer ; homonymes → à choisir ; les choix sont mémorisés (`gps_player_aliases`). Le même fichier
  ne s'importe qu'une fois (empreinte) ; rien n'est écrasé ; un import s'**annule** (gardé dans
  l'historique). Valeurs brutes (`raw`) et normalisées (`metrics`) conservées. Comparatif joueurs ×
  indicateurs pour une séance ou une période (moyenne), brut ou **par minute** (alerte si les temps de
  jeu diffèrent de plus de 20 %), sans les gardiens, période précédente. **Visible par les joueurs** :
  aucun indicateur par défaut ; le joueur ne lit que `my_gps()`. Fiche joueur : carte GPS (dernière
  séance, évolution, RPE de la même séance à côté, jamais additionné). Tests : `tests/gps-import.test.mjs`
  (export Catapult réel s'il est dans Téléchargements, sinon `tests/fixtures-gps-catapult.csv`,
  anonymisé), `tests/gps-sql.test.mjs`.
- **Performance de l'effectif** (`comparaison.html`) — tests bruts, évolution, données physiques,
  **Objectifs · Préventions** (`objectives-board.js`, `?tab=objectifs&player=…&new=1`) : tous les
  objectifs et préventions de l'effectif par joueur, filtres par type et par statut, ajout pour un
  ou plusieurs joueurs cochés (une ligne par joueur), titre facultatif, **images importées dans la
  fenêtre** (réduites à 1600 px, une copie dans le dossier de chaque joueur coché), statut modifiable
  sur place, modifier, supprimer (images comprises). Aussi sur la **fiche joueur**. Statut :
  `player_performance_notes.status` (active, achieved, missed) ; type : `kind` (objective,
  prevention) ; le trigger `guard_performance_note` interdit de changer le joueur d'un point.
- **Ordre au glisser-déposer** (`makeSortable`, `app.js`) — doigt et souris, poignée ⋮⋮, flèches
  au clavier : menu (Paramètres → Mon menu, enregistré au lâcher), équipes (Mon club,
  `teams.sort_order`), séquences d'une compilation.
- **FAQ** (`faq.html`) — questions cliquables : prise en main, puis données et calculs.
- **Import XML Sportscode** (fiche joueur › Analyse › Timeline, vue « Une vidéo », `analyse-import.js`,
  `analyse-import-ui.js`, lmfc_v74.sql) — la vidéo du match envoyée une fois, son export XML lu dans le navigateur :
  chaque ligne qui nomme un joueur (« Tigane BRENNER ») est reliée à sa fiche (modifiable, ou « Ne pas importer ») ;
  chaque action cochée ou non et associée à une action (Passe, Tir…) ou « À coder » (choix retenu sur l'appareil) ;
  les libellés qui nomment une valeur (« Réussie », « Pied droit ») la remplissent, les autres deviennent des tags.
  Chaque joueur reçoit le match (même fichier, sans nouvel envoi) et ses séquences ; « Visibles par les joueurs » :
  chacun voit les siennes, jamais celles des autres. Décalage possible, doublons et actions après la fin de la vidéo
  laissés. Aucun fichier coupé : les séquences sont des passages de la vidéo.
- **Vidéo et analyse d'un match** (Retours de match › un match enregistré, `match-video.js`, lmfc_v75.sql) — la vidéo
  du match envoyée une fois depuis le match : chaque joueur de la feuille la reçoit (une ligne player_videos par
  joueur sur le même fichier, reliée au match), « La donner aussi » aux joueurs ajoutés depuis ; « Importer un XML
  Sportscode » ouvre la même fenêtre que l'Analyse. Staff vidéo (admin, coach, analyste) ; la RLS décide par joueur.
- **Accès des joueurs à un match** (Retours de match › un match, `match-access.js`, lmfc_v76.sql) — Personne (défaut),
  l'équipe du match, la feuille de match ou des joueurs choisis. Le joueur le retrouve dans Mes vidéos › Matchs
  (`my_matches()`) : infos, score et sa vidéo du match ; jamais le commentaire, « À retenir » ni les notes du staff.
  « La donner aussi » donne la vidéo du match à la feuille et aux joueurs qui ont accès.
- **Vidéos joueurs** (`videos-page.js`) — la liste des joueurs seule ; « Nouveau » quand un joueur a envoyé des
  séquences que le staff n'a pas ouvertes ; barre des vidéos regardées en % (`video_watch_summary`, lmfc_v58.sql).
  Les séquences ne s'affichent qu'en ouvrant un joueur. Le joueur télécharge chaque vidéo reçue (Mes vidéos, bouton
  à droite de la carte ; lien signé par le Worker, qui ne signe que ce que la RLS lui laisse voir, `?dl=1`).
- **Droits d'accès des séances** (`session-access.js`, lmfc_v77.sql) — réglés par l'administrateur principal seul
  (`clubs.admin_principal`, `is_admin_principal()`, `set_admin_principal()` pour passer la main).
- **Analyse d'un match** (`analyse-match.html?id=`, `analyse-match-page.js`, « Ouvrir l'analyse du match » depuis la
  rubrique) — les blocs de l'onglet Analyse (Avec ballon / Sans ballon, terrains, zones, tableaux, lecture) pour tous
  les joueurs qui ont la vidéo du match, menu « Joueur » en plus (anFetchMatch) ; timeline du match : la vidéo
  commune, chaque segment au nom de son joueur, on y corrige et on y code ; chaque écriture va sur la ligne de vidéo
  du joueur (own_video). Pas de création de séquence ici : import XML ou fiche du joueur.
- **Vidéos** (`videos.html`, staff) — la liste s'affiche dès que les données sont là : miniatures et
  liens de lecture (Worker) arrivent ensuite, sans bloquer la page. Les appels au Worker échouent au
  bout de 15 s et les requêtes à la base au bout de 30 s (`supabase-client.js`) : jamais de
  « Chargement… » sans fin. Bouton **« ‹ Tous les joueurs »** (`.back-pill`, `main.css`), aussi sur la
  fiche joueur.
  Organisation progressive : d'abord **À traiter** (séquences
  envoyées par les joueurs, pas encore commentées) puis les **joueurs**, une ligne chacun
  (« 2 vidéos · 3 séquences » + « 1 à traiter »). Un joueur (`?player=…`, le retour du téléphone
  remonte d'un niveau ; même affichage que l'onglet Vidéos de la fiche, `player-videos.js`) :
  « Comment ça marche ? » (le circuit en 4 étapes), **À traiter**, puis chaque **vidéo envoyée**
  avec, sous elle, ses séquences marquées **Joueur** ou **Staff** (`created_by`) et, pour celles
  du joueur, leur statut. Sélection de séquences (compiler, supprimer) ou de vidéos (supprimer,
  télécharger les originaux). **Sélectionner des vidéos** (vue d'ensemble, admin et coachs) : les
  vidéos de tous les joueurs affichés (la recherche filtre), groupées par joueur, « Toutes ses
  vidéos », Maj + clic ; supprimer (corbeille) ou télécharger d'un coup, bilan des refus de la base
  (`deleteVideos`, `downloadVideos`, `player-videos.js`). Pas de dossiers ni de catégories : ils
  n'existent que dans la Bibliothèque vidéo.
- **Bibliothèque de schémas** (`schemas.html`, `schemas-page.js`, admin et coachs) — dans le menu : la
  fenêtre « Schémas » de la séance (`session-templates.js`) en page (recherche, type, tags) ; « Nouvelle
  séance » ouvre une séance avec ce schéma en procédé (`session-edit.html?template=…`). Page et fenêtre
  séparent **Mes schémas** et **Club** (`lmfc_v37.sql`) : un schéma appartient à celui qui l'enregistre,
  privé tant qu'il ne le partage pas (« Partager », « Rendre privé »). Le staff lit les schémas
  partagés sans les modifier ; l'admin voit tout et attribue un schéma à un admin ou un coach (il
  devient le sien, privé). Les anciens schémas n'ont jamais eu de créateur enregistré : « Créateur
  inconnu », partagés jusqu'à leur attribution. La corbeille montre encore à tout le staff le nom
  d'un schéma supprimé.
- **Bibliothèque vidéo** (`bibliotheque.html`, `bibliotheque-page.js`, `library*.js`, `library.css` ;
  admin, coachs, préparateurs) — procédés filmés du club en grille ou en liste, par pages de 48 au
  défilement ; vignettes lues pour les seules cartes affichées, aucune vidéo chargée avant « Lire ».
  Recherche (titre, consignes, début d'un tag ; casse et accents ignorés), filtre par tags « Tous les
  tags » / « Au moins un », **dossier** (`lmfc_v31.sql`), Actifs / Archivés / Retirés : tout se cumule.
  « Ajouter une vidéo » : fichier + nom suffisent, dossier, description et tags en plus (empreinte et
  miniature calculées sur l'appareil ; vidéo déjà présente → pas de second envoi). **Gérer les
  dossiers** (`library-folders.js`, admin et coachs) : créer (sans doublon « Rondo » / « rondo »),
  renommer, archiver, supprimer (les vidéos restent, sans dossier ; les séances gardent leurs liens),
  ranger plusieurs vidéos d'un coup ; le dossier d'une vidéo se change aussi dans sa fiche. Fiche (`library-item.js`) : lecture, consignes, tags avec suggestions (`library-tags.js`),
  versions, séances qui l'utilisent, accès (`library-access.js`), ajouter à une séance
  (`session-edit.html?id=…&lib=…`). « Gérer les tags » : renommer, fusionner, supprimer.
  Dans la séance (`session-library.js`) : bouton « Bibliothèque vidéo » (nouveau procédé) et
  « + Vidéo de la bibliothèque » dans chaque procédé ; avertissement nominatif si le partage est
  impossible. `?item=<id>` ouvre la fiche.
- **Vidéo source et séquences** — deux écrans qui ne se mélangent pas (`video-workspace.js`) :
  - **Vidéo source** : la vidéo envoyée, jamais modifiée. « Sélectionner une portion » ouvre
    le mode sélection (`video-timeline.js` : poignées début / fin de 44 px, durée, ▶ relire,
    précision image par image avec « Début ici » / « Fin ici ») ; « Créer la séquence » ;
  - **Séquence** : une nouvelle vidéo à part entière — titre (« Séquence N », renommable),
    durée et timeline de 0 à sa fin, miniature, habillage, statut, envoi. Menu ⋯ : renommer,
    ajuster début et fin, image par image, dupliquer, supprimer ; ↶ / ↷ sur tout le montage ;
  - techniquement, une séquence est une ligne de `video_sequences` (début, fin, habillage,
    statut) qui ne lit que sa portion de la source : création instantanée, aucun fichier recopié ;
  - **Habillage** (`video-annotate.js`, `video-ink.js`) : flèche, trajectoire, repère joueur
    (anneau + n°), cercle, zone, projecteur, titre / texte. L'outil « Choisir » sélectionne un
    élément posé : ses seuls réglages apparaissent (couleur, texte, supprimer), on le déplace
    au doigt. Chaque annotation a un instant, une durée et, au choix, un arrêt sur image ;
    stockée dans `drawings` : `{ t, d, freeze, shapes }` ;
  - **Envoi** (`video-send.js`) : contenu (miniature, titre, durée), destinataire, message
    facultatif (l'analyse du joueur), puis une confirmation (destinataire, date, statut) ;
  - **Précédent / Suivant** : staff, `openVideoWorkspace({ …, playlist })` (`player-videos.js`)
    reçoit les séquences dans l'ordre de la liste affichée (« À traiter », ou celles d'un joueur,
    sans doublon : `seqPlaylist`) ; « ‹ Précédent · 3 / 8 · Suivant › » dans l'en-tête de la
    fenêtre, désactivés aux extrémités, lecteur jamais fermé ; même source = simple saut, autre
    source = lien signé et index de la suivante chargés d'avance (`preloadSeq`). Joueur,
    `voir-video.html` : la liste de « Mes vidéos » (`sessionStorage` `lmfc-vv-list`, dans
    l'ordre) ; chaque séquence est relue avec ses droits (ses vidéos seulement) et signée par le
    Worker, une autre ne s'ouvre jamais. Un retour du staff ou une annotation pas encore
    enregistrés font demander avant de changer (`canLeave`). Chaque montage repart d'un
    conteneur neuf : avant, les écouteurs du montage précédent restaient, et un retour envoyé
    partait aussi sur la séquence ouverte juste avant ;
  - **Statuts** (`video-status.js`), un seul badge : Brouillon, Envoyé (« À traiter » côté staff),
    Vu, Retour, Modifié (changée depuis l'envoi). Le trigger `guard_video_sequence` date
    lui-même l'envoi, la lecture et les modifications (jamais l'horloge du téléphone) ;
  - le retour du téléphone passe d'un écran à l'autre (history) ; une annotation non
    enregistrée est protégée ; l'analyse s'enregistre au fil de la frappe.
  - **Compilation** (`video-compile.js`, staff) : un joueur → Séquences → « Compiler des
    séquences », touchées dans l'ordre, réordonnées au glisser-déposer, puis une seule vidéo.
    L'habillage n'est pas dans le fichier source (il est dans `drawings`) : la page rejoue
    chaque séquence dans un `<canvas>` — image, annotations dessinées par `paintInk`
    (`video-ink.js`, le même code qu'à l'écran), arrêts sur image, carton de titre — et
    l'enregistre avec le son (`MediaRecorder` : MP4 sur Chrome / Safari, WebM sinon).
    **Génération rapide** (`video-fastcompile.js`) quand le navigateur le permet : chaque fichier
    (95 Mo au plus, sinon temps réel) est lu d'un bloc par mp4box.js, ses images décodées et réencodées
    (WebCodecs), le son décodé puis réencodé (AAC), mp4-muxer écrit le MP4 — quelques secondes
    au lieu de la durée de la vidéo, même onglet en arrière-plan ; vidéos de téléphone tournées
    comme à l'écran. Bibliothèques chargées à la demande, versions figées avec empreinte SRI.
    Sinon (codec ou son illisible, navigateur ancien) : le temps réel, onglet au premier plan.
    Le fichier est téléchargé, rien n'est stocké ; « Ajouter aux vidéos du joueur » l'envoie
    sur R2 dans le dossier de CE joueur.
- **Mes vidéos** (joueur) — deux rubriques : **Vidéos** (sources) et **Mes séquences**
  (filtres Toutes · Brouillons · Envoyées), une carte avec miniature par contenu.
- **Espace joueur** — la même coque que le staff (`player-nav.js` + `layout.css`) : barre
  latérale (Accueil · Ma performance · Mes vidéos · Objectifs & préventions, son nom en bas avec
  la déconnexion) et, sur téléphone, onglets en bas ; garde `requirePlayer()`.
  **Accueil joueur** (`mon-espace.html`, `player-home.js`) : « Bonjour, Prénom », vidéos reçues,
  retours du staff, objectifs et préventions en cours, exercices à faire, derniers chiffres,
  puis **Mon compte** : changer son e-mail (`auth.updateUser`, actif après le lien de
  confirmation reçu ; en attendant, l'ancienne adresse reste celle de connexion) ou son mot de passe.
  **Objectifs & préventions** (`mon-programme.html`) : objectifs et préventions avec statut et
  images, puis programme terrain, en lecture seule.
  **Ma réathlé** (`ma-reathle.html`, `ma-reathle-page.js`, `lmfc_v84.sql`) : ses séances de
  réathlé, à venir et passées, avec leurs exercices (consignes, séries × répétitions, durée,
  repos, charge, photo de la banque : `lmfc_v85.sql`) ; du jour de la séance à J+2 : « Séance faite » avec sa RPE (1 à 10) et un
  ressenti (`rehab_session_done`). Onglet *Messages* (`?vue=messages`, `lmfc_v87.sql`) : son fil avec
  le staff (réathlés, admin, ses coachs ; `rehab-chat.js`, temps réel par Supabase Realtime, relecture
  toutes les 20 s en repli ; ses messages retirables 10 minutes ; notification « Nouveau message de … »
  sans le texte, par `/api/push/message`). Le coach ouvre le même fil depuis la fiche du joueur
  (« Messages », `?messages=1`). Rappels sur son téléphone la veille à 20 h et 2 h avant la séance
  (`lmfc_v88.sql`, Cron Trigger du Worker, `reminders()` de `worker/push.js`). Dans le menu seulement s'il a des séances de réathlé ou des messages (mémoire
  de l'appareil, relue une fois par onglet : `player-nav.js`) ; elles sont aussi dans son
  calendrier (gris, « Réathlé »), qui ouvre la séance ici. Le staff les voit dans le Suivi RPE
  (colonne « Réat. », comptée dans la charge : durée × RPE ; ni saisie, ni relance, ni
  questionnaire : `suivi-rpe-cells.js`).
- **Points** (objectifs, préventions, points forts, axes) — `notes.js` : un clic ouvre le point
  en grand (images, légendes, consignes) ; « Modifier » ajoute, légende ou retire des images et
  des **PDF** (20 Mo au plus, même table `player_performance_media`, reconnus à leur extension,
  aucune migration) : chaque PDF devient un lien qui s'ouvre dans un nouvel onglet ;
  sans titre, la carte reprend le début de la description.
- **Mon club** (admin) — identité (logo cliquable, couleur en pastilles), équipes, accès par
  e-mail, membres. Membres rangés en groupes repliables : staff (admin, coach, préparateur),
  joueurs sans fiche, joueurs par équipe de leur fiche, joueurs sans équipe ; recherche sans
  accents sur le nom du compte, la fiche, la fonction et l'équipe. **Réattribuer** (`club_link_player`,
  `lmfc_v37.sql`) : la liste « Fiche joueur » d'un compte propose les fiches libres, puis celles d'un autre
  compte ; choisir une autre fiche déplace le lien, et une fiche déjà liée quitte son compte après
  confirmation (il passe dans « Joueurs sans fiche »). Les **membres** sont réservés à l'administrateur, aussi en base
  (`lmfc_v14.sql`) : un compte ne lit que son propre profil ; le staff obtient seulement les
  noms, rôles et équipes du staff (`club_staff()`) pour les procédés, les droits d'accès, la
  corbeille et les PDF, un compte joueur rien.
- **Notifications** (admin) — `notifications.html`, `notifications-page.js` : titre, message,
  page ouverte au toucher, joueurs de l'équipe choisie (seuls ceux qui ont activé les
  notifications se cochent, avec leur nombre d'appareils). Envoi par le Worker
  (`/api/push/send`, 15 joueurs par appel, limite des sous-requêtes du Worker gratuit),
  « M'envoyer un test » sur l'appareil de l'admin. Le joueur active les notifications depuis
  son accueil (`push.js`, encart « Activer » ; sur iPhone, iOS 16.4 au moins et le site
  ajouté à l'écran d'accueil, sinon l'encart explique comment). Les messages ne sont pas
  gardés : un appareil non abonné ne reçoit rien. Un appareil désabonné (réponse 404/410)
  est retiré de la base à l'envoi suivant.
- **Design system** — `main.css` : échelle typographique unique (`--fs-xs` à `--fs-2xl`,
  toutes les tailles de l'app en font partie), espacements, rayons, profondeur, durées
  d'animation ; icônes Lucide en sprite SVG. Le projet reste sans build : pas de React ni
  de Tailwind, le « Liquid Glass » est en CSS natif, réservé à ce qui flotte au-dessus d'un
  terrain ou d'une vidéo. **Logo** : le même partout (« LMFC » + badge `.brand-pro` « Performance ») —
  menu du staff, barre du haut sur téléphone (`nav.js`), espace joueur, connexion. Cibles
  tactiles de 44 px sur téléphone. Règles détaillées : `docs/audit-mobile-ux.md` (vidéo) et
  `docs/audit-voc-plateforme.md` (Voice of Customer et QA mobile de toute la plateforme).
- **Couleurs** — partout (club, paramètres, tableau tactique) des pastilles d'une palette
  commune, plus « autre couleur » (`enhanceColorInputs`, `app.js`).
- **Analytics** — graphiques Chart.js, export PDF.

---

## 🎨 Tableau tactique — prise en main

- **Outils** : sélection, joueur, adversaire, flèche pleine (**passe**), flèche pointillée
  (**trajectoire**), flèche ondulée (**conduite de balle**, `style: 'wavy'`, coude possible), trait, formes (carré, rectangle, cercle, triangle), texte. Une flèche ou un
  trait sélectionné passe en plein ou en pointillé avec « Pointillé » (barre de sélection ou menu
  de l'élément, `style` de l'élément) ; les schémas existants gardent leur tracé.
- **Zones** : choisir une forme puis **glisser** sur le terrain ; la sélectionner
  (outil ↖) puis **tirer un coin** pour la redimensionner.
- **Formations** : menu déroulant (4-3-3, 4-4-2…) place 11 joueurs.
- **Pion en image** : sélectionner un pion → icône image : PNG/JPG importé (maillot détouré,
  forme libre), photo d'un joueur du club (forme ronde, nom repris) ou **maillot du club** dessiné
  à la couleur du pion (col et manches à la couleur du club, `jerseyPng`), « Même image pour toute
  l'équipe », retirer. L'image, réduite à 192 px, est gardée DANS le schéma (`images` : id →
  dataURL ; le pion porte `img` et `imgFit`) : un seul exemplaire pour onze pions, et elle
  suit déplacement, copier-coller, taille, étapes animées, enregistrement et export.
- **Disposition** : le terrain est fixe et plein cadre (herbe texturée jusqu'aux bords) ;
  rien ne le réduit ni ne le déplace. Tout flotte par-dessus, en « verre » (`.glass`,
  `.glass-btn` dans `main.css`) : outils en haut à gauche, joueurs 1 à 11 à gauche,
  Matériel / Terrain / Exporter / Vidéo à droite (un clic ouvre le panneau par-dessus),
  animation en bas, réglages de l'élément juste au-dessus de lui (en bas, au pouce, sur
  téléphone). Pendant qu'on déplace un élément, ses réglages s'effacent et les barres
  s'estompent ; tout revient au relâchement.
- **Couleurs** : plus de panneau. Toucher à nouveau l'équipe active ouvre sa couleur ; la
  pastille au bout des outils règle celle des flèches, zones et textes. Les éléments suivants
  la reprennent, et elle est mémorisée dans le compte (comme dans **Paramètres**). Un élément
  sélectionné change de couleur seul, par la pastille de sa barre.
- **Terrains** : complet, demi-terrain, vierge, futsal, portrait (terrain entier vertical) et
  **demi portrait** : la moitié du vrai terrain, but en bas, médiane en haut, aux vraies
  proportions. Les éléments restent en coordonnées paysage (`portraitSpan()`, `getPos`,
  `applyBaseTransform`) : un pion garde sa place quand on change de vue. **Paramètres** règle la vue
  par défaut. **Salle** (`tactical-gym.js`, `lmfc_v86.sql`) : une salle de sport vue de dessus (dalles,
  murs, zones de tapis) et son groupe « Salle » dans *Matériel* : 22 objets dessinés au canvas
  (haltère, barre, kettlebell, banc, tapis, mini-trampoline, élastique, swiss ball, médecine-ball,
  roue abdominale, box, bosu, step, sangles, plateau, rouleau, vélo, tapis de course, rameur,
  presse, rack, poulie), icônes comprises ; « Ajouter aux schémas » y crée un schéma de salle.
  `?template=<id>` rouvre le dessin d'un schéma de la Bibliothèque (le réathlé : « Ouvrir dans le tableau »).
- **Rotation** : matériel, zones, textes, logos et tracés ont une poignée ronde au-dessus de
  leur cadre ; la glisser les fait tourner sur 360°, l'angle s'affiche pendant le geste, aimant
  tous les 15° (Alt : angle libre). Le bouton « 90° » reste. L'angle (`rot`) est le même à
  toutes les étapes et suit l'enregistrement, les images, le PDF et la vidéo.
- **Téléphone** : un nouveau schéma s'ouvre en terrain vertical ; les barres défilent au doigt ;
  au doigt, la prise d'un pion est élargie et saisir son corps le déplace.
- **Joueurs** : choisir l'équipe (pastille), puis un numéro : chaque clic pose le joueur et
  passe au numéro suivant, une équipe se place en onze clics.
- **Dessin libre** (crayon), en plus des flèches, traits, zones et textes.
- **Textes sur plusieurs lignes** : l'outil Texte ouvre une zone de saisie posée sur le terrain
  (`openTextEditor`) ; Entrée passe à la ligne, Ctrl/Cmd + Entrée ou un clic à côté valide, Échap
  annule. On modifie un texte par double-clic, par son champ dans la barre de l'élément ou par le
  menu clic droit (le champ d'une ligne montre « ↵ » à la place des retours). Le texte est dessiné
  ligne par ligne et son cadre suit ses lignes ; en vue portrait, le cadre (et la poignée de
  rotation) suit le texte, dessiné droit à l'écran.
- **Annuler / Rétablir** : `Ctrl+Z` / `Ctrl+Maj+Z`, y compris étapes et clips.
- **Clips** : plusieurs animations sur le même terrain. Nouveau, dupliquer, découper à l'étape
  affichée (le début reste, la suite devient un nouveau clip), retirer avant / après,
  renommer, supprimer. Vitesse de lecture 0,5× à 2×.
- **Matériel** : cônes et coupelles en plusieurs couleurs, piquet, haie, échelle, cage, ballon.
- **Taille** : un curseur dans la barre de l'élément (glisser → voir → relâcher), plus de
  S / M / L ; les pions suivants gardent la taille choisie. À la souris, tirer un coin marche
  aussi. **Pincer** (deux doigts, ou le pavé tactile : Ctrl + molette / `gesturechange` sur
  Safari) agrandit la sélection, jamais la page (`touch-action: none`, viewport
  `maximum-scale=1` sur cette page). **Paramètres** règle la taille par défaut avec le même curseur.
- **Texte d'un pion** : « Texte » (nom, court libellé) en plus du N°, placé à l'une des 9 places
  autour du pion (`labelPos` : tl, t, tr, l, c, r, bl, b, br), lisible sur pastille sombre, qui
  suit le pion quand il bouge ou grandit. Un pion en image (maillot) peut pivoter.
- **Étapes** : « + Étape » crée l'étape suivante ; cliquer une pastille (1, 2, 3…)
  l'affiche, et chaque déplacement y est enregistré. « ▶ Lire » part de l'étape 1.
  Chaque étape garde ses éléments : flèches, traits et tracés n'appartiennent qu'à leur
  étape ; pions, matériel, zones et textes passent aux étapes suivantes et y bougent
  librement ; supprimer retire l'élément de l'étape affichée et des suivantes. Entre deux
  étapes, ce qui apparaît ou disparaît le fait en fondu (`STEP_ONLY`, `isVisible`,
  `tactical-board.js`).
- **Fiche tactique (PDF)** : titre, objectif, consignes (pré-remplis depuis le procédé ou
  l'exercice), une image par étape et la vidéo liée.
- **Vidéo liée** : associer une vidéo déjà sur la plateforme au procédé ou à l'exercice,
  sans la réimporter ; « ▶ » en haut la lit, la séance affiche « ▶ Vidéo liée ».
- **Export** : image de l'étape affichée, images de toutes les étapes, vidéo (MP4 quand le
  navigateur le permet), présentation plein écran avec sa barre (étapes, lecture, quitter).
  « Cadrer une zone » limite l'export ; Échap ou le même bouton annule, « ✕ » retire le cadrage.
- **Schémas** : « Ajouter aux schémas » (panneau Exporter, admin et coachs) fait du
  schéma affiché un modèle d'exercice, privé à son créateur (`exercise_templates` : nom, image dans
  `schemas/{club}/templates/`, dessin dans `canvas_json`), même en schéma libre, sans séance.
  Dans une séance, « Schémas » → « Insérer » crée le procédé avec le texte du modèle ET
  son schéma : aperçu tout de suite, copie de l'image et du dessin au premier enregistrement
  (`attachTemplateSchema`, `session-edit-page.js`), modifiable ensuite dans le tableau. Un modèle
  créé par ☆ depuis un procédé garde aussi son dessin. La fenêtre « Schémas »
  (`session-templates.js`) cherche par nom (casse et accents ignorés), par type et par tags (« Tous
  les tags » / « Au moins un »), critères combinés ; « + tag » sur une carte. Les tags sont ceux de
  la bibliothèque vidéo (`lmfc_v26.sql`) : jamais deux de même clé, « Gérer les tags » (renommer,
  fusionner, supprimer) vaut pour les deux. Ils classent le modèle sans toucher à son dessin ni aux
  séances. Sans la migration, la fenêtre marche comme avant, sans tags. Tests :
  `tests/templates-tags-sql.test.mjs`, `tests/templates-logic.test.mjs`.
- **Raccourcis** : `Ctrl+Z` annuler, `Suppr` supprimer l'élément sélectionné.
- **Sauvegarde** : auto en LocalStorage (30 s) ; « Enregistrer » (panneau Exporter) enregistre le JSON en
  base ; **Valider ce schéma** enregistre l'image dans le procédé et revient à la séance. L'image gardée
  en base est un **JPEG d'au plus 1 600 px** encodé hors du fil principal (`schemaJpeg` ; avant : le PNG
  de l'écran, 2,5 Mo en Retina, 5 Mo et plus sur iPhone) ; « Exporter » garde le PNG net. Le bouton
  « Enregistrer » porte un **point doré** tant que des modifications ne sont pas en base, puis
  « Enregistré à hh:mm » ; quitter la page avec des modifications non enregistrées fait prévenir le
  navigateur (la copie locale ne remplace pas un schéma déjà en base).
- **Vitesse** (mesures, démo, schéma de 43 éléments, Retina) : le terrain est dessiné une fois par vue
  et par taille puis recopié (`pitchCache`) : 44 → 12 ms par image pendant un déplacement (rendu
  logiciel) ; schéma et procédé lus ensemble à l'ouverture ; logo importé réduit à 400 px (il était
  recopié en taille réelle dans l'historique à chaque geste). Séance : procédés modifiés et schémas en
  brouillon écrits en parallèle (`Promise.allSettled`), un échec n'arrête pas les autres.

> Pour lier un schéma à un procédé, **enregistrez d'abord la séance**.

---

## 📄 Export PDF

Tous les PDF sont générés dans le navigateur avec jsPDF, en texte vectoriel (net à
l'impression, sélectionnable), avec la même composition (`pdf-kit.js`) :

- en-tête sur panneau clair : blason, rubrique du club, titre, faits clés à droite — pas de
  filet sous le logo ;
- rubriques numérotées (01, 02…), tableaux légers dont l'en-tête se répète en haut de page et
  dont aucune ligne n'est coupée, chiffres clés, radar vectoriel, images en grille ;
- pied de page : le numéro de page, rien d'autre ; couleur d'accent = couleur du club.

| Export | Où | Fichier |
|---|---|---|
| Fiche Performance (rubriques et période au choix, préventions comprises) | Performance d'un joueur | `perf-export.js` |
| Séance complète (récapitulatif, un procédé par page) | Séances, séance | `pdf-generator.js` |
| Fiche coach (4 procédés par page) | Séances, séance | `pdf-coach.js` |
| Bilan (chiffres clés, graphiques redessinés pour le papier, comparaison des catégories) | Bilan & Analytics | `analytics-page.js`, `analytics-charts.js`, `analytics-cats.js` |
| Fiche tactique (une image par étape) | Tableau tactique | `tactical-board-ui.js` |

---

## 🛠 Développement

**Fluidité** (mesurée : banc du serveur de test à 250 ms par requête, la latence réelle de la base) :
- **profil en mémoire** (`auth.js`, `requireAuth`) : chaque page repart du profil et des équipes de la page
  précédente (sessionStorage, par onglet) et les relit en fond ; rôle, club ou équipes changés → la page se
  recharge. Espace joueur : profil et fiche lus ensemble, même mémoire (`requirePlayer`, `player-nav.js`).
  Sans attente réseau, `documentParsed()` laisse d'abord les derniers scripts de la page se charger ;
- **une vague de requêtes** par page : accueil, joueurs, fiche joueur (tout ce qui ne dépend que de
  l'identifiant part ensemble ; une requête Supabase ne part qu'à son `then`, d'où `Promise.resolve`),
  bilan (présences dans la requête des séances), Mon club, paramètres, corbeille, objectifs de l'effectif ;
- **page suivante préparée au survol** (`speculationrules`, `app.js`, Chrome/Edge/Android) : exclues la
  connexion, la création de séance, le tableau tactique, la lecture d'une vidéo et les liens d'action ; une
  page préparée n'enregistre rien avant d'être affichée (`whenShown`) ; les liens à mémoire (menu, retour)
  prennent leur vraie adresse dès le survol ;
- **retour arrière instantané** (cache du navigateur) : accueil, séances, joueurs et vidéos relisent leurs
  données en fond (`onRestore`) ; les autres pages se rechargent si on les a quittées depuis plus de 30 s.
- **rien ne bouge au chargement** (CLS, Lighthouse < 0,1 sur téléphone et ordinateur) : ce qui arrive avec
  le profil ou les données a sa place réservée dès la première image. Ligne « Club · équipe » vide dans
  l'en-tête (`page-kicker`, remplie par `nav.js`), cartes vides à la taille des vraies (`is-skel` : accueil,
  Mon espace), en-tête d'une séance existante posé dès l'ouverture, champs de la barre Performance réglés
  pour l'onglet demandé. Fiche joueur : sa mise en page (staff `?id=` ou joueur, onglet demandé) est
  posée par `theme.js` dans le `<head>` (`html[data-pf]`), car les scripts de fin de page arrivent après le
  premier affichage sur un réseau lent. Une nouvelle partie remplie après coup doit faire de même.
  Le rôle du dernier compte connecté est retenu sur l'appareil (`lmfc-role`, `auth.js`) et posé par
  `theme.js` (`html[data-role]`) : l'accueil de l'admin réserve ses deux lignes de boutons et sa 4ᵉ carte ;
- **polices IBM Plex hébergées sur le site** (`assets/fonts`, licence `IBMPlex-OFL.txt`), Plex Sans préchargée par chaque
  page, `font-display: optional` (pas de permutation qui ferait bouger le texte) : plus d'aller-retour vers
  Google Fonts avant le premier affichage (~0,8 s sur téléphone d'après l'audit) ;
- Moyenne des pages : 831 → 372 ms sur le banc ; fiche joueur : 5 à 6 allers-retours successifs → 2.
  Fichiers JS/CSS : leur revérification coûte ~50 à 80 ms par page (mesuré) ; laissée telle quelle, un
  cache plus long risquerait de mélanger deux versions juste après une mise en ligne.

**Accessibilité** (axe-core, WCAG 2.2 AA : aucun défaut sur les 20 pages) : chaque champ a un `<label for>` ou
un `aria-label` ; les titres ne sautent pas de niveau (une carte sous le `h1` est un `h2`, à la taille d'un h3
avec `class="as-h3"`, `as-h4` en dessous) ; textes gris à 4,5:1 au moins (`--text-muted`, `--text-secondary`) ;
`.sr-only` pour un titre lu mais non affiché ; zoom jamais bloqué (`maximum-scale` interdit).

**Journal de temps** (diagnostic, sur le vrai site) : ajouter `?perf=1` à l'adresse d'une page l'active
pour cet appareil (`?perf=0` l'arrête) ; la console affiche chaque requête à la base avec sa durée,
et l'heure à laquelle la page est prête (`perfFetch`, `supabase-client.js`).

Aucune dépendance à installer. Servir le dossier `web/` :

```bash
python3 -m http.server 4173 --directory web
```

Vérifications (Node ≥ 18, aucun framework, aucun `node_modules`) :

```bash
node tests/perf-logic.test.mjs    # détection du joueur dans l'Excel + radar partiel
node tests/excel-import.test.mjs  # import validé sur le vrai Tests_Physiques_N2-5.xlsx
node tests/nav.test.mjs           # menu : rôles (dont analyste), ordre, rubriques masquées, pages interdites
node tests/lines-ranks.test.mjs    # lignes de jeu déduites du poste, classement de chaque test
node tests/video-worker.test.mjs  # Worker vidéo : droits (club, joueur), liens signés, lecture partielle (Range)
node tests/rights-sql.test.mjs    # droits par équipe et par joueur : matrice rôles × données (PGlite)
node tests/access-matrix-sql.test.mjs tests/v39-sql.test.mjs  # droits par profil et retour arrière, sur toutes les migrations réelles (PGlite)
node tests/v42-sql.test.mjs       # Analyste : ce que v42 ouvre, sans rien retirer aux autres comptes (RPE, admin, GPS), dans l'ordre de la production et du README (PGlite)
node tests/v46-sql.test.mjs       # récapitulatif du calendrier : feuille de match, retrait de séance, sur l'état de production et le code complet (PGlite)
node tests/v47-sql.test.mjs       # RPE, courbatures et avis dans Formulaires : réponses intactes, équipes, copies, questions ajoutées, droits, retour arrière (PGlite)
node tests/v62-sql.test.mjs       # questionnaires après séance et match : formulaires créés, alertes (série, seuil, douleur), périmètre, « Vu », retour arrière (PGlite)
node tests/v63-sql.test.mjs       # formulaires : nombres envoyés en texte, niveaux d'échelle, jour des questionnaires, suppression archivée, retour arrière (PGlite)
node tests/v64-sql.test.mjs       # questionnaires proposés de J à J-2 seulement, J-3 refusé, retour arrière (PGlite)
node tests/v65-sql.test.mjs       # quand poser un formulaire : chaque jour, jours de la semaine, avant le match, période, droits, retour arrière (PGlite)
node tests/v66-sql.test.mjs       # championnats : droits, nom unique, club du match, suppression, retour arrière (PGlite)
node tests/player-todo.test.mjs   # « À remplir » du joueur : questionnaire pré-séance / après séance, noms sans équipe, deux jours, ordre
node tests/v70-sql.test.mjs       # RPE sur deux jours (J-3 refusé), deux équipes à la même demi-journée sans « ailleurs », staff, retour (PGlite)
node tests/v71-sql.test.mjs       # un seul RPE par demi-journée (réponse donnée, pas présence), case « en N2 », staff qui déplace, retour (PGlite)
node tests/v72-sql.test.mjs       # formulaires posés les jours de séance, après séance, après match ; plusieurs par équipe ; retour (PGlite)
node tests/v73-sql.test.mjs       # « Groupe Espoirs » : renvoi à la séance du groupe de la même demi-journée, suivi, RPE ; retour (PGlite)
node tests/v74-sql.test.mjs       # vidéo de match partagée : chacun ses séquences, fichier gardé tant qu'une ligne s'en sert ; retour (PGlite)
node tests/v75-sql.test.mjs       # vidéo reliée au match : droits du staff, lecture du joueur, match supprimé ; retour (PGlite)
node tests/sportscode-import.test.mjs # XML Sportscode : joueur reconnu, rangement par code, valeurs reconnues ou tags, décalage, doublons
node tests/v69-sql.test.mjs       # douleur sur la silhouette : zones = form-body.js, version ajoutée, « une fois » laissé, alerte, retour (PGlite)
node tests/v68-sql.test.mjs       # courbatures : fessiers et psoas acceptés, muscle inconnu refusé, retour arrière refusé puis rendu (PGlite)
node tests/v67-sql.test.mjs       # choix multiple : options exigées, liste rangée sans doublon, choix inconnu refusé, vide, retour arrière (PGlite)
node tests/analyst-role-sql.test.mjs  # rôle Analyste vidéo : portée, RLS, outils d'équipe, défaut Pro et retours (PGlite)
node tests/tactical-save.test.mjs  # publication immuable d'image tactique puis référence en base
node tests/page-globals.test.mjs  # deux scripts d'une même page ne déclarent pas le même nom
node tests/calendar-summary-ui.test.mjs  # champs et visibilité du récapitulatif calendrier
node tests/push-worker.test.mjs   # notifications : chiffrement (exemple de la RFC 8291), VAPID, droits
node tests/session-principle.test.mjs  # principe de jeu : séance, anciennes séances, héritage
node tests/video-status.test.mjs   # statuts des séquences vidéo
node tests/trash-sql.test.mjs      # corbeille sur un vrai Postgres (ignoré sans PGlite)
node tests/procedure-time.test.mjs # durées à virgule, statuts de présence
node tests/procedure-rows.test.mjs # un procédé relu puis réenregistré redonne la même ligne
node tests/sessions-v9-sql.test.mjs tests/sessions-v12-sql.test.mjs tests/sessions-v13-sql.test.mjs \
  tests/sessions-access-sql.test.mjs tests/matches-sql.test.mjs tests/push-sql.test.mjs \
  tests/video-thumbs-sql.test.mjs   # séances, droits, membres, matchs, notifications, miniatures (PGlite)
```

**Chargement des pages** :
- `supabase-js` et `chart.js` sont figés sur une version précise, avec contrôle d'intégrité
  (SRI). Le fichier est donc mis en cache par le navigateur et ne change jamais sans qu'on
  le décide. Pour une mise à jour : changer la version et l'empreinte dans toutes les pages.
- jsPDF, pdf-lib et la lecture Excel (`xlsx`, 860 Ko) sont chargés seulement au premier
  export ou import, par `loadLib` (`app.js`, versions et empreintes dans `LIBS`).
- `requireAuth` demande le profil et les équipes en même temps.
- Les photos passent par `signedUrls` (`app.js`) : une requête pour toute la liste, et des
  liens gardés 50 minutes dans l'onglet, ce qui permet au navigateur de reprendre les images
  de son cache.
- Un message à l'écran ne cite jamais de fichier SQL, de secret ni de configuration :
  `updateNeeded` affiche une phrase simple et met le détail dans la console.
- **Vidéos reçues** (mesure du lot 2, banc : 120 ms par requête, 2,5 Mo/s, vidéos 1080p de 86 Mo) :
  chaque miniature était un `<video>` qui lisait l'index et des images de la source ; 8 séquences
  « À traiter » téléchargeaient **15,2 Mo** et s'affichaient en **3,1 s**. Désormais chaque vidéo
  et chaque séquence garde une image fixe (`thumb`, `lmfc_v18.sql`) : la vidéo sur le fichier au
  moment de l'envoi (`fileThumb`, rien ne transite), la séquence la première fois qu'elle passe
  dans le lecteur (`keepThumb`, `video-workspace.js` ; reprise après un nouveau découpage). Vidéos
  d'avant `lmfc_v18` (442 sur 447 au 19/10/2026) : la première vignette affichée à un membre du staff
  qui gère les vidéos garde son image (`keepFirstFrame`, `video-status.js`, seulement si `thumb` est
  encore vide) ; ensuite, joueurs compris, plus aucun extrait de ~3 Mo n'est relu. Liste
  et miniatures : **0,44 s, 0 Mo de vidéo**. Joueurs, vidéos et séquences partent ensemble
  (`SEQ_LIST_COLS` sans les miniatures, chargées pour les seules séquences affichées) ; les liens
  de lecture se signent en fond, prêts avant le clic. Ouvrir une séquence : ~0,5 s (index du MP4
  en tête) à ~0,7 s (index en fin, 2 requêtes de plus : pas assez pour le déplacer à l'envoi).
  Sans image fixe (ancienne vidéo pas encore rouverte), l'ancien affichage reste.

Le second tourne sur une extraction du classeur réel
(`tests/fixtures-tests-physiques.json`) et vérifie les valeurs exactes de plusieurs
joueurs, l'absence de fuite de données entre eux, et que les cellules vides le restent.

---

## ☁️ Déploiement

```bash
npx wrangler deploy
```

`web/` est publié tel quel, avec le Worker `worker/index.js` pour `/api/videos/…` et `/api/push/…`.
Vérifier au préalable que les migrations Supabase correspondantes sont passées : **du
code déployé sans sa migration échoue en silence.**

### Vidéos sur Cloudflare R2 (une seule fois)

1. **R2 Object Storage** → activer (moyen de paiement demandé ; gratuit jusqu'à 10 Go).
2. **Create bucket** `lmfc-performance`, juridiction **Union européenne** (sinon,
   retirer `"jurisdiction"` dans `wrangler.jsonc`). Sans ce bucket, le déploiement échoue.
3. **Workers → footsession-pro → Settings → Variables and Secrets** → **Add** → type
   **Secret** (pas « Text »), nom `VIDEO_URL_SECRET`, valeur = une longue chaîne aléatoire
   (signe les liens de lecture ; la changer invalide seulement les liens en cours). Jamais
   dans le code. Sans lui, l'envoi marche mais aucune vidéo ne se lit : le Worker répond 503
   « Serveur vidéo incomplet : secret VIDEO_URL_SECRET absent ». `keep_vars` (wrangler.jsonc)
   évite qu'un déploiement efface une variable ajoutée à la main.

Les nouvelles vidéos (chemin `r2/{club_id}/{player_id}/…`, 8 Go au plus ; au-delà de 95 Mo, envoi en
morceaux de 50 Mo assemblés par R2, multipart, car le Worker refuse une requête de plus de 100 Mo) vont sur R2 ;
les anciennes restent lisibles dans le bucket Supabase `player-videos`. Tout passe par
`videoUrls` / `uploadVideoFile` / `removeVideoFile` (`web/assets/js/supabase-client.js`).
`uploadVideoFile` passe par XHR (seul moyen d'avoir l'avancement d'un envoi) : « + Envoyer
des vidéos » prend plusieurs fichiers d'un coup, envoyés l'un après l'autre avec le
pourcentage de chacun et du total ; un échec n'arrête pas les suivants (« Réessayer »).
Droits : lire = pouvoir lire la ligne `player_videos` (RLS) ; envoyer ou supprimer =
`can_manage_videos()` et le club du chemin est le sien.

### Notifications (une seule fois)

Vitesse de lecture : le lien signé garde la même échéance pendant une heure (arrondie à l'heure,
6 à 7 h de validité), donc le navigateur réutilise ce qu'il a déjà chargé, et `videoUrls` le
reprend sans rappeler le Worker tant qu'il vaut encore 15 min. Le Worker garde la vidéo par
tranches de 8 Mo dans le cache Cloudflare (`worker/video-cache.js`, `caches.default`) :
démarrage et sauts servis sans R2 dès qu'une tranche a déjà été lue dans ce centre de données
(en-tête `x-video-cache: hit`). Rien à configurer ; le téléchargement (`?dl=1`) passe toujours par R2.
1. Passer `supabase/lmfc_v16.sql`.
2. **Workers → footsession-pro → Settings → Variables and Secrets** → **Add** → type
   **Secret**, nom `VAPID_PRIVATE_KEY`, valeur = la clé privée qui va avec
   `VAPID_PUBLIC_KEY` (`wrangler.jsonc`). Jamais dans le code. Sans elle, l'encart
   « Activer » répond « Notifications pas encore configurées » (503).
3. Nouvelle paire de clés : `crypto.subtle.generateKey` ECDSA P-256 ; publique = point brut
   en base64url (87 caractères) dans `wrangler.jsonc`, privée = le `d` du JWK (43 caractères)
   dans le secret. Changer de clés oblige chaque joueur à toucher « Activer » à nouveau.

Envoi : `worker/push.js` chiffre chaque message pour l'appareil (RFC 8291, `aes128gcm`) et le
signe (VAPID, RFC 8292), avec WebCrypto seulement, sans dépendance. Destinataires et
appareils sont lus avec le jeton de l'admin : la RLS borne l'envoi à son club. `sw.js` ne met
rien en cache : il affiche la notification et ouvre la page demandée.

### E-mails de confirmation (une seule fois)

L'inscription exige une adresse confirmée (c'est ce qui empêche de prendre l'accès d'un
joueur en s'inscrivant avec son adresse : ne pas désactiver « Confirm email »). Le service
d'envoi intégré de Supabase n'écrit qu'aux membres de l'équipe du projet Supabase, à
quelques e-mails par heure : les joueurs ne reçoivent rien. Il faut un SMTP à soi :

1. **Resend** (gratuit jusqu'à 100 e-mails par jour) : ajouter le domaine
   `lmfcperformance.com`, valider les enregistrements DNS (Cloudflare : « Auto configure »),
   créer une clé API (envoi seul).
2. **Supabase → Authentication → Emails → SMTP Settings** : activer le SMTP personnalisé.
   Hôte `smtp.resend.com`, port `465`, utilisateur `resend`, mot de passe = la clé API
   (jamais dans le dépôt), expéditeur `no-reply@lmfcperformance.com`, nom `LMFC Performance`.
3. **Authentication → URL Configuration** : Site URL `https://lmfcperformance.com`,
   Redirect URLs `https://lmfcperformance.com/**` (le lien de l'e-mail ramène sur `index.html`).
4. Rappels des séances de réathlé (`lmfc_v88.sql`, Cron Trigger de `wrangler.jsonc`, toutes
   les 15 minutes) : tirer un secret de 64 caractères (`openssl rand -hex 32` dans un
   terminal), le mettre en **Secret** `CRON_SECRET` comme ci-dessus, puis le même dans le
   SQL Editor : `select public.cron_secret_set('<le secret>');` (la base n'en garde que
   l'empreinte SHA-256). Sans le secret, les journaux du Worker le disent et rien ne part ;
   s'ils diffèrent, Supabase répond « Refusé. ». Changer de secret : refaire les deux.
4. **Emails → Templates → Confirm signup** : coller `supabase/email-confirmation.html`
   (e-mail en français aux couleurs du club).

Variante en place aujourd'hui : SMTP Gmail (`smtp.gmail.com`, port `465`, identifiant et
expéditeur = l'adresse Gmail, mot de passe = un **mot de passe d'application** Google) ;
environ 500 e-mails par jour, l'expéditeur visible est l'adresse Gmail. Passer à Resend
plus tard ne touche pas au code.

`index.html` affiche « Renvoyer l'e-mail de confirmation » après l'inscription et quand
une connexion échoue sur une adresse non confirmée.

---

## 🔒 Sécurité

- **RLS Postgres** sur toutes les tables ; les helpers `my_club_id()`, `can_edit()`,
  `is_staff()`, `is_performance_editor()`, `is_video_stats_staff()` sont en
  `SECURITY DEFINER` pour éviter la récursion de policies.
- Vidéos R2 : liens de lecture signés HMAC (6 h) délivrés par le Worker après contrôle
  RLS ; servies en `video/*` avec `nosniff`, jamais comme une page.
- Notifications : envoi réservé à l'admin (`is_club_admin()` + RLS) ; un appareil ne s'inscrit
  que par `push_subscribe()` et seulement auprès d'Apple, Google, Mozilla ou Microsoft
  (contrainte en base) : le Worker n'écrit jamais ailleurs. Clé privée VAPID en secret Cloudflare.
- Buckets Storage **privés** (`player-videos`, `player-photos`,
  `player-performance-media`, `logos`, `schemas`), accès par **URL signée** à durée
  limitée. Convention de chemin `{club_id}/{player_id}/…`, contrôlée par policy.
- Élévation de privilèges bloquée : le trigger `guard_profile_membership_changes`
  empêche un utilisateur de modifier son propre `role` ou `club_id`.
- Écritures sensibles (rôles, liaison de fiche, tracking vidéo) par **RPC**
  `SECURITY DEFINER`, jamais par écriture directe.
- Échappement systématique des données affichées (`escapeHtml` / `esc`).
- **En-têtes de sécurité** (`web/_headers`, ajoutés par Cloudflare à chaque fichier) : HSTS,
  `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` et une
  **politique de contenu (CSP)** stricte. Conséquences pour le code :
  - **aucun script dans une page** (`<script>…</script>`) ni gestionnaire `onclick="…"`,
    `onerror="…"` : un fichier `assets/js/…`, et pour les boutons générés `data-do="action"`
    avec une liste fermée d'actions par page (`EDIT_DO`, `LIST_DO`) ;
  - toute nouvelle source (CDN, API, police, image d'un autre site) s'ajoute à la CSP de
    `web/_headers`, sinon le navigateur la bloque sans autre message qu'en console.
  Vérifié sur le serveur de test, qui applique `web/_headers` : chaque page sans violation.
- La clé Supabase publiée dans `web/assets/js/supabase-client.js` est la clé
  *publishable* : elle est publique par conception, c'est la RLS qui protège.
