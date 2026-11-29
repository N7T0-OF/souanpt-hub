# Architecture

`app.html` contient l'interface du dashboard, ses pages et plusieurs contrôleurs historiques. `js/core.js` contient les données du site créateur (`SiteConfig`, projets, avis), `generateSite()` et `deployPortfolio()`. `js/ui.js` orchestre la navigation, l'éditeur et `PublishUI`. `js/canvas.js` fournit `EdCanvas`, l'édition directe dans l'iframe, les fenêtres contextuelles et les contrôles de la barre latérale publique.

`js/clients.js` pilote Clients & Projets (`CP`) et réunit annuaire, pipeline, liste et projets locaux. `js/client-workspace.js` conserve un dossier par jeton de projet ; il lie les devis, portails et factures sans recopier leurs contenus. `js/client-metrics.js` calcule les comptes depuis les collections existantes ; `js/client-import.js` lit seulement les noms des dossiers choisis. `js/registry.js` gère le registre de liens publics.

`js/hub-data.js` est la liste canonique des collections synchronisées et sauvegardées. `js/hub-sync.js` réconcilie les versions GitHub, `js/cloud.js` pilote Firebase/Firestore lorsqu'il est disponible. `js/gh-auth.js` gère la connexion GitHub relayée. Les fonctions Cloudflare dans `functions/` servent les URL publiques `/u`, `/c`, `/request`, `/estimate` et des API ; `cloudflare/*.js` contient les Workers d'authentification, de notifications et d'analytics.

Le dashboard statique et les portfolios publiés ont des cycles de déploiement distincts. Un projet professionnel privé de `ClientWorkspace` n'est pas automatiquement une création du portfolio `hub_projects`.

## Pôles et responsabilités (3.31.0)

- **Emploi** (`js/jobs.js`, chargé à la demande par `js/lazy.js`) : offres, candidatures (salarié) et missions (freelance), suivi, relances. Une mission acceptée devient un dossier client.
- **Business** (`js/business.js`, `js/clients.js`, `js/client-workspace.js`, `js/quote.js`) : clients, devis, portails, factures, règlements, dépenses.
- **Projets** : projets clients = dossiers `hub_workspaces` ; projets propres = `hub_finance.projects` (pas de second système de clients ni de factures).
- **Finances** (`js/finance.js`) : calculs uniquement à partir des sources ci-dessus (voir `FINANCES.md`), vue d’ensemble, import CSV, export.
- **Temps** (`js/mission-pay.js`) : chrono et tarif par projet.
- **Sankai Life** : fiche projet propre + passerelle en lecture seule (GitHub), application Android indépendante.
- **Démarrage** : le SDK Firebase n’est inséré que si `FIREBASE_CONFIG` est active ; les modules d’une seule page passent par `HubLazy.need()`.

## Espaces fusionnés (3.31.3)

`js/business-nav.js` (`BizNav`) réunit plusieurs pages sous une seule entrée de la barre latérale, avec une barre d’onglets au-dessus de la page affichée :

| Espace | Entrée | Onglets (pages) |
| --- | --- | --- |
| Clients & Projets (3.27) | `cp` | Projets (`cp`) · Demandes & Devis (`devis`) · Portails (`portals`) |
| Finances (3.31.3) | `finances` | Factures & dépenses (`facturation`) · Vue d’ensemble · Projets & produits · Revenus & import (vues de `finances`) |
| Fichiers & outils (3.31.3) | `storage` | Stockage (`storage`) · Outils (`tools`) |

Les pages gardent leurs identifiants : `showPage(id)`, raccourcis (G puis …), recherche, notifications et liens existants continuent de marcher. Les pastilles sont déplacées dans les onglets ; l’entrée de l’espace reprend celle qui demande une action (demandes à traiter, factures à suivre). L’entrée rouvre le dernier onglet vu. La page Finances n’affiche plus ses propres onglets quand l’espace les fournit. La barre mobile (`js/mobile-tabbar.js`) n’a plus qu’un onglet par espace et s’appuie sur `BizNav.leadOf`.

Chargement à la demande (`js/lazy.js`) : `jobs`, `clientImport`, `devicePair`, et depuis 3.31.3 `finance` et `toolbox`. Finances et Outils sont aussi préchargés au calme quelques secondes après le démarrage ; chaque point d’entrée attend le module (`BizNav.open`, `showPage`, dossier client, formulaire de dépense, recherche, Emploi).

3.31.4 : `js/lazy.js` charge aussi `storageUi` (page Stockage) et `qrcode` (bibliothèque QR) ; `HubLazy.needAll([...])` enchaîne plusieurs modules (fenêtre de connexion par QR = `qrcode` puis `devicePair`). Les pages des espaces fusionnés portent la classe `pg-merged` : leur titre (déjà dans l’onglet) est masqué, l’en-tête ne reste que s’il porte des commandes.

## Lisibilité (3.31.5)

- Gris secondaires relevés (`--muted` #808080, `--muted2` #969696, `--muted3` #ababab) : contraste ≥ 4,5:1 sur les fonds (norme WCAG AA) ; avant, #444 donnait 1,97:1.
- Plancher de lisibilité sur téléphone : `scripts/mobile-readability.mjs` génère dans `app.html` (entre les marqueurs `lisibilite:debut` / `lisibilite:fin`) des règles qui agrandissent sous 820 px les textes de 7 à 10 px (8 → 10,5 px, 9 → 11 px, 10 → 11,5 px), y compris les tailles écrites dans les gabarits (`style="font-size:9px"`). Pastilles et touches de clavier exclues. Après un changement de taille de police : `node scripts/mobile-readability.mjs` (un test échoue sinon). Mesure : 316 textes sous 10,5 px sur les 12 pages en largeur téléphone → 12, sans débordement.
- Notifications : panneau pleine largeur et dans l’écran sur téléphone, bouton de fermeture, filtre actif visible, actions sous le texte.

## Service worker : versions et hors connexion (3.31.7)

- `app.html` porte sa version (`<meta name="hub-build">`, écrite au déploiement, identique à `VERSION` de `sw.js`, contrôlé par `validateDistribution`). `js/lazy.js` redemande chaque module avec `?build=<version>` ; le service worker sert alors les fichiers de **cette** version. Il garde la version courante et la précédente (registre `souanpt-meta`) : une page restée ouverte sur l’ancienne version ne reçoit jamais un module plus récent ; les versions plus anciennes sont supprimées.
- Mise à jour ignorée : l’ancienne version continue de tout servir, en entier, jusqu’au lancement suivant. Une version qui ne peut pas être entièrement téléchargée ou stockée (réseau, stockage plein) n’est jamais installée. Entrée de cache perdue → le fichier vient du réseau.
- Polices Google gardées dès l’installation (feuille + fichiers) : disponibles hors connexion.
- Application installée : `navigator.storage.persist()` demande au navigateur de ne pas effacer les données pour faire de la place (sans fenêtre sur Chrome, Edge, Safari).
- Vérifié dans le navigateur sur un artefact de production, serveur arrêté : lancement, Finances et Outils (modules demandés avec `?build=`), polices DM Mono et Syne servies depuis l’appareil. Tests : `sw-shell` (mises à jour successives v1 → v2 → v3, mise à jour ignorée, entrée perdue, fichier manquant, stockage plein, développement local).
