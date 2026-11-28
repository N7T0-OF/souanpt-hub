# Business : facturation et suivi (3.20.0)

Inspiré des outils libres de facturation pour indépendants (Invoice Ninja, Crater, InvoiceShelf, Akaunting). Module `js/business.js` (`Biz`), branché sur la page Facturation et la Vue d'ensemble.

## Fonctionnalités

- **Mes infos** (⚙ dans l'en-tête Facturation) : nom ou raison sociale (obligatoire pour facturer), SIRET, adresse, e-mail, téléphone, mention TVA (défaut « TVA non applicable, art. 293 B du CGI »), délai de paiement (jours, défaut 30), plafond annuel (défaut 77 700 €, modifiable — à vérifier chaque année), IBAN facultatif, mentions de retard B2B. Stocké dans `hub_business` : sauvegarde GitHub privée (registre `HubData`, `sync: null` → pas de miroir Firestore), jamais lu par le générateur du site.
- **Numérotation continue** `FA-AAAA-NNN` par année d'émission, attribuée à la création (ou au premier export pour les anciennes prestations), jamais réutilisée (`seq` + plus grand numéro existant).
- **Échéance** (`dueAt` = création + délai) ; « EN RETARD » = ouverte (en attente / acompte) et échéance dépassée (remplace l'ancien seuil fixe de 14 jours). **Encaissement daté** (`paidAt`) au passage à « Payée ».
- **Facture imprimable / PDF** 🧾 : A4, émetteur, client (e-mail si connu dans Clients), ligne, total, mentions TVA, délai, IBAN, pénalités de retard et indemnité de 40 € (art. L441-10 C. com.), tampon « PAYÉE ». Fenêtre d'impression du navigateur → « Enregistrer en PDF ».
- **Relance** ✉ : brouillon d'e-mail pré-rédigé (rappel avant échéance, relance après), compteur de relances affiché. Rien n'est envoyé automatiquement.
- **Dupliquer** ⧉ (nouveau numéro, nouvelle échéance), suppression confirmée.
- **Tableau de bord du CA** (remplace l'ancienne rangée de 4 compteurs) : encaissé ce mois / cette année, en attente, en retard, 12 derniers mois (couleur d'accent), barre vers le plafond (rouge à 90 %).
- **Vue d'ensemble → ⚡ À traiter** : factures en retard, échéances de la semaine, avis à valider, demandes à traiter — chaque ligne mène à sa page. Badge Facturation = factures **en retard** seulement.
- **Export CSV** : numéro, échéance et date d'encaissement en plus.

## Couleur dynamique (3.20.0)

- Tableau de bord : `--green` vaut `var(--accent)` ; les `#2e9a63` fixes sont devenus `var(--green)` ; les toasts « succès » prennent l'accent avec une encre lisible (`showToast`) ; les statuts Terminé/Actif (couleurs combinées à une opacité hexadécimale) lisent l'accent via `hubAccentHex()`.
- Pages vues par le client (devis en ligne `functions/estimate`, formulaire de demande `functions/request`) : l'accent du site est enregistré dans le document à sa création (`accent`, déjà public) et appliqué par `accentVars()` (accent, encre WCAG, teintes). Les anciens liens sans `accent` gardent le citron.

## Compléments 3.21.0

- **Dépenses** (`hub_expenses`, registre `HubData` `sync: null` → sauvegarde GitHub privée uniquement) : libellé, montant (virgule acceptée, arrondi au centime), date, catégorie (Logiciels & abonnements, Matériel, Formation, Déplacements, Publicité, Frais bancaires, Sous-traitance, Autre). Entrée refusée sans libellé ou montant positif. « ＋ Dépense » dans le tableau de bord, la recherche globale ou la fiche.
- **Périodes** : Ce mois, Ce trimestre, Cette année (défaut), 12 mois, Personnalisé (du… au…, bornes incluses) ; choix mémorisé sur l'appareil (`hub_biz_period`). Indicateurs de la période : Encaissé (date d'encaissement), Dépenses, **Résultat** (encaissé − dépenses, arrondi au centime) ; « À encaisser » reste global (dont en retard). Graphique 12 mois : encaissements (accent) + dépenses (gris).
- **Meilleurs clients** de la période (5) avec étiquette « récurrent » (≥ 2 factures non annulées au total) ; liste des dernières dépenses (suppression confirmée).
- **Rapport CSV** de la période (résumé, encaissements, dépenses ; séparateur « ; », décimales à virgule, BOM pour Excel).
- **Dossier client → facture** (`Biz.fromWorkspace`) : dans le dossier, « Facturer · reste » (mission − déjà facturé, factures annulées exclues) ou « Acompte X % » (portail, si rien n'est encore facturé). Le formulaire est prérempli (projet, client, montant, rappel du dossier) ; à l'ajout, la facture est rattachée **au dossier par son jeton** (`Biz.consumeWorkspace` → `ClientWorkspace.attach`), sans proposer de portail. « Annuler » oublie le dossier (aucun rattachement fantôme).
- **Fiche client** (Annuaire) : « X € réglés · N en retard » dans le résumé ; section Facturation (réglé, à encaisser, en retard, 3 dernières factures) et bouton « + Facture » prérempli.
- La recherche de la page Facturation trouve aussi les numéros (FA-…).

## Factures détaillées, modèles et rappels (3.24.0)

- **Lignes** : `inv.lines = [{ label, qty, unit }]` (50 max, libellé requis, quantité ≥ 0, virgule acceptée). Le total `price` est toujours recalculé depuis les lignes et arrondi au centime (`Biz.totalOf`) ; le nom de la prestation devient le libellé de la 1ʳᵉ ligne. Une facture ancienne sans `lines` vaut une ligne (nom × 1 × prix) : rien à migrer.
- **Éditeur** (✎ sur chaque ligne de Facturation, « 🧾 Facture détaillée », recherche globale) : client, date d'émission, échéance (doit suivre l'émission), lignes (ajout, retrait, « Depuis le catalogue »), note imprimée sur la facture. Facture déjà payée : avertissement avant modification. « Facture détaillée » crée un brouillon (`draft: true`, numéro attribué) supprimé s'il est abandonné ; un brouillon ne compte jamais comme « à encaisser ».
- **Modèles** (`hub_inv_templates`, 30 max, registre `HubData` `sync: null`) : « ☆ Enregistrer comme modèle » (lignes + note), « Appliquer un modèle » ; même nom = remplacé.
- **PDF** : toutes les lignes (quantité, prix unitaire, total), note encadrée ; montants à 2 décimales dès qu'il y a des centimes (796,50 €), montants ronds sans décimales (1 200 €). La duplication copie lignes et note.
- **Rappels d'échéance** dans la cloche (catégorie Paiements, `Notify` local `hub_sys_notifs`) : une notification **par jour** résumant les factures en retard, une par facture arrivant à échéance dans ≤ 3 jours ; identifiants déterministes → jamais de doublon. Vérifiés 6 s après le chargement puis toutes les 6 h onglet visible. Bouton « Ouvrir » vers la page concernée (liste blanche : facturation, avis, devis, cp).

## Être payé et rémunération par mission (3.30.0)

- `Biz.payLink(inv)` : lien de paiement en ligne depuis Paramètres → Intégrations (Stripe d’abord, sinon PayPal ; un lien PayPal.me reçoit le montant : `…/120.5EUR`). Sur la facture non payée : bloc « Payer en ligne » avec le lien et un QR code (librairie locale) ; dans la relance : « Payer en ligne : … ». La fenêtre des informations de facturation indique si un lien est configuré.
- `js/mission-pay.js` (`MissionPay`), section « ⏱ Temps & rémunération » de chaque dossier client : mode forfait / jour (7 h) / heure, tarif (en forfait : taux horaire visé), chrono ▶/⏸, +15 min, +1 h, correction (« 3h30 », « 90 min »), puis prévu, encaissé (factures payées du dossier), reste et taux réel (encaissé, sinon prévu, ÷ heures). Indique si la mission est au-dessus ou en dessous du taux visé. Données `hub_mission_pay` par jeton de dossier (sauvegarde GitHub privée).
