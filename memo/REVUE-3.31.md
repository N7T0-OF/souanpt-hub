# Revue de la version de travail 3.31 (non commitée)

Base : commit `92b296b` (3.30.0) sur `claude/site-only-pwa`. Rien n’est commité, poussé ni déployé. Pour voir le détail : `git diff 92b296b -- <fichier>`.

## Fichiers modifiés (26)

| Fichier | Changement |
| --- | --- |
| `app.html` | Page Finances et entrée de menu ; SDK Firebase inséré seulement si la configuration est active ; `lazy.js` / `finance.js` ajoutés, `jobs.js` / `client-import.js` / `device-pair.js` retirés du démarrage ; styles Finances, Emploi (types), notifications datées ; indicateurs de la vue d’ensemble = règlements reçus ; connexion par token via `connectGitHubSafe` ; échappement des exports CSV. |
| `js/business.js` | Règlements partiels (`payments`, `receipts`, `paidAmount`, `addPayment` avec garde anti-doublon et `force`, `removePayment`, `markPaid`, fenêtre « 💶 Règlements ») ; encaissé de la période = règlements datés ; dépense rattachable à un projet ; 4 catégories ; `csvCell`. |
| `js/core.js` | `connectGitHubSafe` (token confié au relais uniquement ; `connectGitHub`, qui le gardait dans le navigateur, supprimé) ; `GH.ensurePrivate` (aucune écriture dans un dépôt public : sauvegarde, fichiers privés) ; site publié : badge + bouton son dans `.dock`, son de clic à chaque clic ; `#tag=` ; statistique « CA encaissé » = règlements reçus. |
| `js/gh-auth.js` | Migration qui distingue cookie bloqué et panne ; migration automatique d’une ancienne session par token au démarrage (`autoSecure`). |
| `js/hub-images.js` | Images privées : `ensurePrivate` avant écriture. |
| `js/jobs.js` | Salarié / freelance (`kindOf`), filtres, mission → client + dossier (`toProject`, confirmation). |
| `js/quote.js` | Notifications : date complète + heure, groupes par jour, `<time datetime>` ; échappement des guillemets ; entrées 3.31.0 à 3.31.2. |
| `js/client-workspace.js` | Section « Finances du projet » ; totaux du dossier = règlements reçus, factures annulées exclues. |
| `js/canvas.js` | Confirmation avant de publier « CA encaissé ». |
| `js/ui.js` | Ouverture de Finances, Emploi à la demande, connexion par token prudente. |
| `js/mission-pay.js` | Tarif échappé dans l’attribut. |
| `js/mobile-tabbar.js`, `js/command-palette.js`, `js/shortcuts.js`, `js/hub-data.js` | Finances dans la navigation, la recherche, G puis R, le registre de sauvegarde. |
| `.gitignore` | Sorties de compilation du banc Rust. |
| `memo/*` | Architecture, décisions, emploi, sécurité, travaux en cours, index. |
| `tests/*` (4) | Entrées à la demande, version. |

## Nouveaux fichiers (16)

`js/finance.js`, `js/lazy.js`, `memo/FINANCES.md`, `memo/PERFORMANCE.md`, `memo/RUST-ANALYSIS.md`, `memo/REVUE-3.31.md`, `bench/startup-weight.cjs`, `bench/static-server.cjs`, `bench/js-bench.cjs`, `bench/rust/` (3 fichiers, jamais déployés), `tests/hub-v331.test.mjs`, `tests/hub-v3311.test.mjs`, `tests/audit-v3312.test.mjs`, `tests/restore-device.test.cjs`.

## Tests

195 tests, 0 échec (`node --test tests/*.test.mjs tests/*.test.cjs`). Nouveaux : `hub-v331` (6 : exemple du brief, statuts, flux, import CSV, emploi, câblage), `hub-v3311` (4 : bandeau du site, notifications, anti-doublon et cohérence, chargement à la demande), `audit-v3312` (10 : token confié au relais uniquement, migration automatique, déconnexion, OAuth/redirections, dépôt privé, confidentialité du site publié, reste à encaisser aujourd’hui / en fin de période, cas limites des règlements, anciennes données, parcours complet mission → paiement), `restore-device` (2 : restauration identique sur un appareil vide avec les mêmes totaux, fichier altéré refusé).

## Points encore ouverts

- Temps de démarrage : mesurés en local (froid ≈ 140 ms, chaud ≈ 40 ms, pas d’écart entre 3.30.0 et 3.31.2) ; reste à mesurer sur réseau lent (Lighthouse, site déployé).
- Connexion impossible sans relais (choix assumé) : si Cloudflare tombe, plus de nouvelle connexion jusqu’à son retour ; les données locales restent utilisables.
