# Audit des parcours : raccourcis, incohérences, code (14/12/2026)

Base : `main` à `b054c76`. Chaque point a été vérifié dans le code, avec le fichier et la ligne en référence.
Rien n'a été modifié. Effort : **S** = moins d'une heure, **M** = une demi-journée, **L** = plus.

---

## 1. Raccourcis manquants (la fonction existe, le chemin pour y aller est long)

| # | Constat | Proposition | Effort |
|---|---|---|---|
| 1.1 | **Retours de match › Vidéo et analyse** : sur la vidéo du match, il n'y a que « Importer un XML », « Modifier l'import » et « La donner aussi à… ». Aucun bouton ne l'ouvre. Pour la regarder ou la découper, il faut passer par Vidéos joueurs, choisir un joueur, puis retrouver le match (`match-video.js:72-77`). | Ajouter un bouton **« Regarder »** qui ouvre `voir-video?id=<ligne>`, une page qui existe déjà. | S |
| 1.2 | **Fiche joueur › « Messages »** : ce bouton n'ouvre que le fil de réathlé (`player-performance-page.js:937`). La messagerie du club ne s'ouvre que sur une conversation (`?c=`, `club-chat.js:46`), jamais sur une personne. Pour écrire à un joueur hors réathlé, il faut aller dans Messages, faire « Nouvelle conversation » et le chercher. | Ajouter **« Écrire »** sur la fiche, qui ouvre `messages?avec=<joueur>` : la conversation à deux est reprise si elle existe, créée sinon. | M |
| 1.3 | **Messages (staff)** : aucun lien entre une conversation avec un joueur et sa fiche (0 lien dans `club-chat*.js`). | Rendre cliquable le nom du joueur en tête de la conversation (`playerLink`). | S |
| 1.4 | **Menu** : pas de compteur de non-lus sur « Messages », pour le staff comme pour le joueur, ni sur « Ma réathlé » (rien dans `nav.js`, `nav-mobile.js` ni `player-nav.js`). Un message ne se voit que par la notification ou en ouvrant la page. | Afficher un chiffre discret à côté de la rubrique, lu une fois par page. | M |
| 1.5 | **Séance › RPE des joueurs** : le bloc montre qui n'a pas répondu (`session-rpe.js`), mais ne permet pas de le relancer. On ne peut relancer que depuis Suivi RPE (`suivi-rpe-remind.js`) et depuis la fiche d'un match (« RPE manquants »). | Ajouter **« Relancer les manquants »** dans ce bloc, avec la même RPC que Suivi RPE. | S |
| 1.6 | **Accueil staff › À traiter** : il y a 7 cartes (séquences, prochaine séance, objectifs, mesures, courbatures, alertes questionnaires, accès en attente ; `dashboard-page.js:96-150`). Aucune carte pour les messages non lus, les joueurs blessés, ni le dernier match pas encore traité (vidéo non envoyée, accès joueurs fermé, avis manquants). | Ajouter 1 ou 2 cartes, **« Dernier match »** et **« Messages non lus »**, au même format. | M |
| 1.7 | **Accueil joueur** : seulement « Pour toi en ce moment » (questionnaires) et « Mes derniers chiffres ». Ni les messages non lus, ni la prochaine séance de réathlé, ni une nouvelle vidéo du staff (`player-home.js` et `player-todo.js` n'en parlent pas). | Ajouter des lignes à « Pour toi en ce moment » : « 2 messages », « Réathlé demain 10 h », « Nouvelle vidéo ». | M |
| 1.8 | **Liste Retours de match** : chaque ligne montre la date, l'adversaire, la compétition et le nombre de joueurs (`matchs-page.js:195-198`), mais pas l'état du retour. C'est ce qui a permis le cas d'Amin : on ne voyait pas que l'accès joueurs n'était pas ouvert. | Ajouter une petite ligne grise : « Vidéo · Accès : feuille · 8/14 avis ». | S |

## 2. Incohérences dans les parcours

| # | Constat | Proposition | Effort |
|---|---|---|---|
| 2.1 | **Deux messageries en parallèle.** La messagerie réathlé (`rehab_messages`, lmfc_v87) passe par l'onglet Messages de Réathlé, par Ma réathlé › Messages et par le bouton de la fiche. La messagerie du club (`club_messages`, lmfc_v92) passe par Messages et Mes messages. Un joueur blessé a donc deux boîtes, avec deux sortes de notifications (`/api/push/message` et `/api/push/chat`). Le staff ne sait pas où écrire. | **À décider.** (a) Faire du fil de réathlé une conversation de la messagerie du club, marquée « Réathlé » : une seule boîte, les droits restent dans la RLS ; c'est une migration. (b) Garder les deux, mais montrer les fils de réathlé dans Mes messages et dans Messages. | L / M |
| 2.2 | **La page `analyse-match` n'a plus aucun lien** depuis le 06/12 (`match-video.js:15`), mais elle reste en ligne avec ses 29 scripts. | Décider : la relier depuis 1.1 (« Analyse du match ») ou la retirer. | S |
| 2.3 | **Le menu admin compte 18 rubriques**, plus Paramètres (`nav.js:25-44`). Chacun peut en masquer, mais tout est affiché par défaut. | Masquer d'office des rubriques rares (FAQ, Corbeille, Notifications) pour les nouveaux comptes, ou les regrouper sous « Club ». | S |
| 2.4 | **Le mot « Performance » désigne deux pages** : le comparatif d'équipe côté staff (`comparaison`) et la fiche du joueur côté joueur (« Ma performance », `player-performance`). | Renommer la rubrique du staff en « Comparaison » ou « Équipe ». C'est un simple libellé. | S |

## 3. Code : circuits plus courts et petits défauts

| # | Constat | Proposition | Effort |
|---|---|---|---|
| 3.1 | **La fiche joueur charge 47 scripts, 717 Ko**, avant tout affichage. Parmi eux, environ 400 Ko ne servent qu'à un onglet ou une action : analyse-* (~158 Ko), vidéo (~165 Ko), import Excel (48 Ko), export PDF (34 Ko). C'est la page la plus ouverte sur téléphone. | Charger ces scripts au premier clic sur l'onglet ou le bouton, avec `loadScriptOnce` (`app.js:43`), qui existe déjà. Même idée possible pour `session-edit` (405 Ko) et `matchs` (345 Ko). | M |
| 3.2 | **« Aujourd'hui » est calculé en heure UTC** (`new Date().toISOString().slice(0, 10)`) dans 8 fichiers : `dashboard-page.js:61`, `session-edit-page.js:101,145,174`, `matchs-page.js:298,341`, `sessions-list-page.js:89,148`, `gps-views.js`, `analytics-page.js`, `player-nav.js:152`. Entre minuit et 1 h (2 h en été), c'est encore la veille : une nouvelle séance est préremplie à la veille, et une séance du jour n'est pas marquée « Aujourd'hui » sur l'accueil. | `player-todo.js:22` a déjà la bonne fonction (`ptIso`, en date locale) : la déplacer dans `app.js` sous le nom `todayIso()` et l'utiliser partout. | S |
| 3.3 | **Création d'un joueur** : on insère la fiche, puis on la relit par son nom pour retrouver son id (`players-page.js:506-508`). Si deux homonymes sont créés en même temps, on peut récupérer le mauvais id. | Créer le joueur par une RPC qui renvoie l'id, comme le fait déjà `player_exterieur_create`. | S |
| 3.4 | **`esc` est recopié** dans `player-performance-page.js:67` et `comparaison-page.js:31` alors que `escapeHtml` est déjà dans `app.js`, chargé sur ces deux pages. (`share-page.js` n'a pas `app.js` : sa copie est voulue.) | Remplacer par `const esc = escapeHtml`. | S |

---

## Suivi

Faits le 14/12, non poussés : 1.1, 1.3, 1.5, 1.8, 3.2, essayés sur la démo. Les 108 tests passent.

## Ordre proposé

1. **Corrections rapides, utiles tout de suite** (S) : 1.1 Regarder la vidéo du match, 1.3 nom cliquable, 1.5 relancer depuis la séance, 1.8 état du match dans la liste, 3.2 date locale.
2. **Choisir pour la messagerie** (2.1), puis 1.2 et 1.4 dans la foulée : ils en dépendent.
3. **Accueils** (1.6, 1.7).
4. **Vitesse de la fiche joueur** (3.1).
5. Le reste (2.2, 2.3, 2.4, 3.3, 3.4) au fil de l'eau.

Points non audités : le tableau tactique, l'import Excel et le PDF en détail. Rien n'a été essayé sur un vrai compte : l'audit vient de la lecture du code.
