# Finances et liaison des pôles (3.31.0)

Objectif : savoir ce que chaque projet rapporte et coûte, sans ressaisir ni dupliquer une donnée. Page « Finances » (Business, G puis R, `js/finance.js`, `HubFinance`) et section « 📊 Finances du projet » de chaque dossier client.

## Sources de vérité (une seule par donnée)

| Donnée | Stockage | Module |
| --- | --- | --- |
| Projets clients (missions) | `hub_workspaces` | `ClientWorkspace` (dossiers) |
| Projets propres (applis, produits, Sankai Life, souanpt.hub) | `hub_finance.projects` | `HubFinance` — jamais des clients |
| Factures, acomptes, règlements | `hub_invoices` (`payments[]`, `status`, `paidAt`) | `Biz` |
| Dépenses (générales ou d’un projet) | `hub_expenses` (champ `project` facultatif) | `Biz` |
| Temps passé, tarif horaire | `hub_mission_pay` | `MissionPay` |
| Revenus hors factures (ventes, pub, achats intégrés, abonnements, dons) | `hub_finance.incomes` | `HubFinance` |
| Conditions par projet (modèles, budget, convenu, acompte, étapes) | `hub_finance.terms[clé]` | `HubFinance` |
| Candidatures et missions repérées | `hub_jobs` | `HubJobs` |

Clé de projet : `ws:<jeton>` (dossier client) ou `own:<id>`. Une facture appartient à un projet par `workspaceId` ou par la liste `refs.invoices` du dossier, exactement la règle de `ClientWorkspace.detail()` ; aucune jointure par nom de client dans les calculs. Toutes ces collections sont dans `HubData.LIST` avec `sync: null` : sauvegarde GitHub privée, jamais publiées.

## Statuts : ne jamais mélanger

- **Facturé** : factures émises (hors brouillons et annulées).
- **Encaissé** : `Biz.receipts(inv)` = règlements saisis (date, montant, moyen) + solde à `paidAt` si la facture est marquée payée ; revenus `received`. Une facture n’est **jamais** réglée automatiquement : ouvrir un lien Stripe/PayPal ne prouve rien. Sans webhook vérifié côté serveur (non implémenté, aucun secret de prestataire configuré), la validation reste manuelle (« 💶 Règlements » dans l’éditeur de facture, « ✓ Marquer payée » explicite, statut « acompte » pendant un paiement partiel).
- **En attente** : pour chaque facture émise sur la période, total − tout ce qui a été reçu.
- **Estimé** : revenus `estimated` (gains AdMob non versés, prévisions). Affichés à part (bordure pointillée), jamais additionnés à l’encaissé.
- **Prévu** : revenus `planned`.
- **Bénéfice net réel** = encaissé − dépenses − frais de plateforme. **Bénéfice net estimé** = net réel + en attente + estimé (indicateur séparé).
- Frais de plateforme : champ `fee` d’un revenu + dépenses de catégorie « Frais de plateforme ».

## Trois flux (+ soutien)

`client` (prestations, factures), `products` (créations, packs, templates, Ko-fi, ventes numériques, % sur les ventes, redevances), `apps` (publicité, achats intégrés, abonnements — Sankai Life), `support` (dons). Le flux d’un revenu vient de son modèle (modifiable). Les dépenses d’un projet suivent le type du projet ; sans projet, elles sont des « frais généraux ».

Modèles de rémunération configurables par projet : tarif fixe, horaire, journalier, par étapes (jalons cochables), acompte + solde, commission, % sur les ventes, redevances, ventes numériques, publicité, achats intégrés, abonnements, dons.

## Vue d’ensemble

Filtres : année, mois, projet, client, source (flux), modèle de rémunération. Indicateurs : encaissé, en attente, estimé, dépenses, frais, net réel, net estimé ; graphique mensuel (encaissé, estimé, dépenses) ; répartition des encaissements par flux ; tableau des projets (encaissé net, coûts, bénéfice, temps, €/h), signalement « coûte plus qu’il ne rapporte » (bénéfice < 0 avec des coûts). Export CSV de tous les mouvements filtrés (cellules neutralisées contre l’injection de formules) et version imprimable (PDF via l’impression du navigateur).

## Liaisons entre pôles

- **Emploi → Business** : une offre est « Salarié » ou « Freelance » (`HubJobs.kindOf`). Seule une mission freelance peut devenir un projet : 🤝 dans le suivi → confirmation → fiche client (créée si absente, source `emploi`) + dossier projet privé (`localOnly`), la candidature garde le lien (`workspace`). Un emploi salarié reste une candidature.
- **Dossier client** : devis, portail, factures (existant) + « 📊 Finances du projet » (modèles, budget, convenu, acompte, étapes, facturé, encaissé, reste à percevoir, dépenses + frais, net réel / estimé, historique, « ＋ Dépense du projet ») + « ⏱ Temps & rémunération ».
- **Dépenses** : formulaire Facturation avec projet facultatif ; « ＋ Dépense » depuis une fiche projet le préremplit.
- **Projets propres** : onglet « Projets & produits » (fiches, revenus, import CSV, dépenses liées, feuille de route, tâches, bugs).

## Sankai Life (passerelle, aucune modification de l’application)

Fiche enrichie (`own:sankai`, créée une fois) : présentation, objectifs et fonctionnalités, avancement, publication, liens (GitHub, versions, tickets, changelog, compilations), feuille de route, tâches, bugs et améliorations (listes locales au hub), version actuelle et historique des versions + tickets ouverts lus **en lecture seule** sur GitHub avec la session du propriétaire, revenus (pub, achats intégrés, abonnements, dons) et dépenses (publication, hébergement, développement).

Étude de la passerelle (lecture seule du dépôt Android, 28/11/2026) : paquet `com.sankailife` ; aucun lien profond propre (seulement l’ouverture de fichiers zip/JSON/texte/CSV via `content://`) → lien Android standard `intent://#Intent;package=com.sankailife;end` (ouvre l’app si installée). Sauvegarde de l’app : archive zip avec manifeste JSON versionné (`SauvegardeEngine`) — lecture possible plus tard dans le hub (sur l’appareil, sans envoi) si le format est documenté côté app ; pas fait pour l’instant. Firebase de l’app : jamais supposé partagé, jamais touché. Publicité récompensée AdMob : aucune donnée automatique ; import du rapport CSV exporté depuis AdMob, marqué « estimé » (les gains AdMob ne sont confirmés qu’au versement).

## Import CSV

`parseCSV` (guillemets, « , » / « ; » / tabulation, BOM, 20 000 lignes max, fichier 5 Mo max, lu sur l’appareil), colonnes devinées puis modifiables (date, montant, frais, libellé), aperçu, statut choisi (AdMob reconnu → « estimé »), doublons d’un import précédent ignorés (`importKey`).

## Inspirations open source (idées seulement, aucun code copié)

| Projet | Licence (GitHub, 28/11/2026) | Repris comme idée |
| --- | --- | --- |
| InvoiceShelf | AGPL-3.0 | paiements partiels sur facture, statuts |
| Crater | AGPL-3.0 (inactif depuis 2024) | dépenses par catégorie, rapports |
| Invoice Ninja | licence propre (NOASSERTION) | historique des règlements, lien de paiement |
| Akaunting | licence propre (NOASSERTION) | séparation encaissé / à recevoir |
| Kimai | AGPL-3.0 | temps par projet, taux horaire réel |
| ERPNext | GPL-3.0 | relation projet ↔ client ↔ factures ↔ dépenses |

Copier du code AGPL/GPL imposerait sa licence au hub : seuls les concepts sont repris.

Tests : `tests/hub-v331.test.mjs`.

## Précisions de l’audit (3.31.2)

- Trois notions distinctes dans la vue d’ensemble : **Encaissé sur la période** (argent reçu pendant la période), **Reste à encaisser aujourd’hui** (solde actuel des factures émises sur la période — change quand un paiement arrive), **Reste à encaisser au <fin de période>** (situation figée à cette date : total − règlements datés avant la fin ; affiché pour une période passée). Le bénéfice net estimé utilise le reste à encaisser d’aujourd’hui.
- Une seule règle d’encaissement partout : `Biz.receipts` / `Biz.paidAmount` (Facturation, Finances, vue d’ensemble, dossier client, statistique du site). Les dossiers clients ne comptent plus les factures annulées comme dues.
- Règlements : plusieurs paiements du même montant à des dates différentes sont acceptés (échéancier) ; même montant, même moyen et même date saisis à moins de 15 s → confirmation demandée (doublon probable) ; facture payée sans règlement = son total à la date de paiement ; règlements puis « payée » = règlements + solde, jamais le total en plus ; suppression d’un règlement possible tant que la facture n’est pas payée.
- Sankai Life : « Ouvrir l’app » (Android uniquement) = lien `intent://` standard de Chrome : application installée → elle s’ouvre ; absente → page de téléchargement GitHub (`S.browser_fallback_url`), pas une fiche Play Store inexistante. Ailleurs qu’Android, le bouton n’est pas affiché.
