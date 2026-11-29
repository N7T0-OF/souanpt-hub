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
