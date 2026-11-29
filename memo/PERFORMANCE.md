# Performance (mesures réelles, 28/11/2026)

Toutes les valeurs ci-dessous ont été mesurées ; rien n’est estimé.

## Poids chargé au démarrage de `app.html`

Méthode : tailles des fichiers référencés par `app.html` et gzip niveau 9 (script `measure.cjs` du bloc-notes de session) ; Firebase mesuré sur gstatic.com avec `Accept-Encoding: gzip, br`.

| | Avant (3.30.0) | Après (3.31.0) |
| --- | --- | --- |
| `app.html` | 369 242 o (88 389 gzip) | 376 466 o (89 830 gzip) |
| Scripts locaux | 41 fichiers, 1 122 408 o (364 870 gzip), 40 bloquants | 42 fichiers, 1 155 237 o (373 365 gzip), 41 bloquants (Emploi sorti, `lazy.js` + `finance.js` entrés) |
| Total local | 1 491 650 o (453 259 gzip) | 1 531 703 o (463 195 gzip) |
| SDK Firebase (3 fichiers gstatic) | 512 200 o, 150 843 o transférés, **toujours chargé** | **non chargé** tant que Firebase est désactivé |
| Requêtes de scripts au démarrage (navigateur) | 44 | 42 |

Gain net au démarrage, Firebase désactivé : environ 141 Ko transférés en moins (604 Ko → 463 Ko, −23 %) et 472 Ko de JavaScript en moins à analyser et exécuter, malgré l’ajout du module Finances (57 Ko). Emploi (40 Ko) n’est plus lu au démarrage (`js/lazy.js`) ; il se charge à l’ouverture de sa page, ou au calme (`requestIdleCallback`) seulement s’il existe des candidatures suivies (pastille de relance).

Mesure navigateur après changement (serveur local, cache chaud, iframe, 3 essais) : DOMContentLoaded 35–42 ms, aucune requête Firebase, tas JS 5,6–8,6 Mo. Pas de comparaison « cache froid » avant/après réalisée : ces temps ne servent qu’à vérifier l’absence de régression.

## Observations sans action

- Sonde du relais (`/api/auth?op=status`) : séquentielle, s’arrête au premier relais valide → une seule requête en production ; les 4 requêtes vues en local viennent d’une origine de test refusée par CORS.
- Service worker : seulement les fichiers statiques et la page hors ligne pour la navigation ; aucune réponse d’API ni donnée privée en cache.
- Recherche d’emploi : appels uniquement à la demande (bouton) ; Remotive en cache 6 h et Himalayas 1 h côté relais ; aucun appel automatique périodique (l’ancienne synchro Behance de 30 min est supprimée depuis 3.29.2).

## Budgets proposés (à partir de ces mesures)

- JavaScript local au démarrage ≤ 470 Ko gzip ; tout nouveau module d’une seule page passe par `HubLazy`.
- Aucune bibliothèque tierce chargée au démarrage sans besoin (Firebase seulement s’il est actif).
- Traitement local ≤ 16 ms pour les volumes réels (voir `RUST-ANALYSIS.md`).

## Pistes suivantes (non faites, par prudence)

- Sortir d’autres modules d’une seule page (`behance-quick.js`, `toolbox.js` hors recherche) vers `HubLazy` : plusieurs points d’appel à adapter.
- `canvas.js` (143 Ko) et `quote.js` (98 Ko) sont chargés même hors éditeur / devis : candidats au chargement à la demande, mais très couplés au reste.
- CSS en ligne de `app.html` (≈ 150 Ko) : une partie pourrait être chargée avec les pages concernées.

## Audit des scripts bloquants (3.31.1, 29/11/2026)

Après 3.31.1 : 40 scripts locaux au démarrage (39 bloquants), 1 124 460 o (363 802 gzip) ; total avec `app.html` 1 501 095 o (453 675 gzip) — revenu au poids de 3.30.0 malgré le module Finances, et toujours sans le SDK Firebase (512 Ko). Sortis du démarrage : Emploi (40 Ko), import de dossiers `client-import.js` (24 Ko, chargé par « Importer un dossier »), connexion par QR `device-pair.js` (11 Ko, chargé par « Connecter » ou tout de suite si l’adresse porte `#pair=`).

| Catégorie | Scripts | Décision |
| --- | --- | --- |
| Nécessaires au démarrage | preview-mode, hub-data, cloud, registry, core (SiteConfig, Auth, GH, générateur), gh-auth, hub-sync, ui (navigation), system, mobile-nav, mobile-tabbar, business-nav, command-palette (Ctrl/⌘K), shortcuts, quote (contient le centre de notifications), client-metrics, lazy, hub-drop | gardés |
| Utilisés par la vue d’ensemble ou les pastilles | business (« À traiter », relances d’échéance), finance (dossiers, formulaire de dépense), mission-pay, clients, client-workspace | gardés (couplés aux pages communes) |
| Générateur du site (aperçu, publication depuis n’importe quelle page) | behance-viewer, site-ambiance, site-seo, haunt, hub-images | gardés : « Publier » est accessible partout et appelle `generateSite` de façon synchrone |
| Éditeur seulement (≈ 190 Ko) | canvas, behance-editor, editor-seo, editor-toolbar, editor-lite | candidat n°1, mais nombreux `onclick` en ligne dans `app.html` et appels croisés avec ui.js : demande une passe dédiée |
| Une page ou une action | storage-ui (Stockage, 13 appels en ligne), analytics, toolbox (Outils + index de la recherche), behance-quick (5 points d’appel), vendor/qrcode (factures, Sankai, Outils, QR) | candidats : chaque point d’appel doit attendre le chargement |
| Sortis en 3.31 / 3.31.1 | jobs, client-import, device-pair | à la demande (`HubLazy`) |

## Mesure reproductible avant / après (3.31.2)

Commande : `node bench/startup-weight.cjs 92b296b` (3.30.0) puis `node bench/startup-weight.cjs` (copie de travail). Brut = octets à analyser ; transfert = gzip niveau 9 / brotli niveau 11 des fichiers locaux + taille servie par gstatic pour Firebase (mesurée en ligne : 512 200 o bruts, 150 843 o transférés).

| | 3.30.0 | 3.31.2, Firebase désactivé | 3.31.2, Firebase activé |
| --- | --- | --- | --- |
| Requêtes de scripts | 44 | 40 | 43 |
| Brut (page + scripts) | 2 000 429 o | 1 508 013 o (−24,6 %) | 2 020 213 o (+1,0 %) |
| Transfert gzip | 603 853 o | 456 097 o (−24,5 %) | 606 940 o (+0,5 %) |
| Transfert brotli | 543 376 o | 394 792 o (−27,3 %) | 545 635 o (+0,4 %) |

Lecture : le gain vient surtout de Firebase non chargé quand il est désactivé ; avec Firebase actif, la version est très légèrement plus lourde (nouveaux modules Finances et Emploi). Les anciens chiffres « 141 Ko » et « 472 Ko » mélangeaient brut et compressé : ce tableau les remplace. Temps à froid : non mesurés (pas d’environnement avec limitation réseau ici) ; à faire avec Lighthouse ou DevTools (cache désactivé + 3G simulée).

## Temps de démarrage mesurés, froid et chaud (3.31.2)

Protocole reproductible : `git archive 92b296b | tar -x -C <dossier>`, puis `node bench/static-server.cjs 5610=<dossier> 5611=.` (en-têtes comme Cloudflare Pages : `max-age=0` + ETag). Navigateur intégré (Chromium), page `app.html` sans compte connecté. **Froid** = première visite d’un nouveau sous-domaine `rN.localhost` (cache HTTP, cache de code et stockage vides : 40 ou 41 scripts téléchargés en entier) ; **chaud** = 2ᵉ et 3ᵉ visite (chaque script revalidé, réponse 304). 5 séries par version, médianes, 29/11/2026.

| Médiane (ms) | 3.30.0 (Firebase toujours chargé depuis gstatic) | 3.31.2 (Firebase désactivé) |
| --- | --- | --- |
| Froid : premier affichage (FCP) | 132 | 132 |
| Froid : DOMContentLoaded | 141 (139 à 261) | 137 (125 à 305) |
| Chaud, 2ᵉ visite : DOMContentLoaded | 41 | 39 |
| Chaud, 3ᵉ visite : DOMContentLoaded | 47 | 35 |

Lecture honnête : sur ce PC, avec un serveur local et une bonne connexion pour gstatic, **aucune différence mesurable** au démarrage (les écarts sont dans le bruit, n = 5). Le gain de la 3.31 est en octets (−148 584 o transférés en brotli) ; il ne compte que sur un réseau lent. Ordre de grandeur **calculé, non mesuré** : à 1,6 Mbit/s (3G rapide) ≈ 0,74 s de téléchargement en moins, à 10 Mbit/s ≈ 0,12 s. Pour une vraie mesure réseau : Lighthouse ou DevTools (limitation réseau + appareil mobile), sur le site déployé.

## 3.31.3 : Finances et Outils chargés à la demande

`node bench/startup-weight.cjs 7988bf6` (3.31.2) puis `node bench/startup-weight.cjs`, Firebase désactivé :

| | 3.31.2 | 3.31.3 |
| --- | --- | --- |
| Scripts bloquants | 40 | 38 |
| Brut | 1 506 969 o | 1 414 209 o (−6,2 %) |
| Transfert gzip | 456 637 o | 427 491 o (−6,4 %) |
| Transfert brotli | 395 438 o | 369 437 o (−6,6 %) |

Depuis 3.30.0 (2 000 429 o bruts, 543 376 o brotli, 44 scripts) : −29,3 % brut, −32,0 % transférés, 6 scripts de moins au démarrage. Les deux modules arrivent ensuite au calme (≈ 2,5 s après le chargement) ou dès l’ouverture de leur page.

## 3.31.4 : Stockage et QR code à la demande

`node bench/startup-weight.cjs 1e948c0` (3.31.3) puis `node bench/startup-weight.cjs`, Firebase désactivé :

| | 3.31.3 | 3.31.4 |
| --- | --- | --- |
| Scripts bloquants | 38 | 36 |
| Brut | 1 411 585 o | 1 371 213 o (−2,9 %) |
| Transfert gzip | 427 456 o | 412 565 o (−3,5 %) |
| Transfert brotli | 369 520 o | 356 265 o (−3,6 %) |

Depuis 3.30.0 : 44 → 36 scripts au démarrage, −31,5 % brut, −34,4 % transférés (brotli). Les QR codes (partage, Sankai Life, facture, connexion par QR) attendent la bibliothèque ; l’impression d’une facture ouvre sa fenêtre pendant le clic puis y écrit la facture, pour ne pas être bloquée par le navigateur.

## 3.31.6 : démarrage du raccourci depuis l’appareil

Avant : le service worker ne gardait rien (page hors ligne et icônes seulement). Chaque ouverture du raccourci retéléchargeait `app.html`, environ 36 scripts et la feuille Google Fonts, qui bloque le premier affichage : sur réseau mobile, l’écran de lancement du téléphone (logo sur fond noir, généré par Android d’après le manifeste) restait affiché pendant tout ce temps.

Maintenant (`sw.js`, liste écrite au déploiement par `scripts/prepare-deploy.mjs`) : 53 fichiers publics (1,63 Mo bruts, ≈ 450 Ko transférés une seule fois) gardés sur l’appareil avec leur empreinte ; le tableau de bord, ses scripts, les modules à la demande et les polices sont servis sans réseau. Une nouvelle version ne retélécharge que les fichiers modifiés et ne remplace l’ancienne que si elle est complète.

Mesures (navigateur intégré, artefact de production servi en local) : lancement servi entièrement par l’appareil (36 scripts sur 36, navigation comprise), premier affichage à 84 ms ; serveur arrêté, l’application s’ouvre quand même (version, menu, module Finances). L’écran de lancement d’Android ne peut pas être supprimé (il couvre le temps de démarrage du navigateur), mais il ne fait plus que passer. Couleur de fond du manifeste alignée sur celle de l’application (#080808) pour éviter un flash.
