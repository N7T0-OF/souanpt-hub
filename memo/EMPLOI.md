# Emploi (3.30.0)

Page « Emploi » (Business, raccourci G puis J, `js/jobs.js`, `HubJobs`) : trouver des offres, préparer une candidature adaptée, la suivre. Rien n'est envoyé sans l'utilisateur.

## Sources d'offres

API publiques et gratuites, chacune citée (« via … ») et liée vers l'offre d'origine, comme l'exigent leurs conditions :

| Source | Accès | Remarques |
| --- | --- | --- |
| Remote OK (`remoteok.com/api?tag=`) | direct (CORS ouvert) | lien vers l'offre Remote OK obligatoire |
| Arbeitnow (`arbeitnow.com/api/job-board-api`) | direct (CORS ouvert) | filtrage par mots côté hub, champ `remote` respecté |
| Remotive (`remotive.com/api/remote-jobs`) | relais `/api/jobs?src=remotive` | pas de CORS ; 4 appels/jour max → cache 6 h |
| Himalayas (`himalayas.app/jobs/api/search?q=`) | relais `/api/jobs?src=himalayas` | refuse les appels venus d'un navigateur → relais, cache 1 h |

`functions/api/jobs.js` n'est pas un proxy générique : deux cibles reconstruites, paramètres filtrés, origines de la liste blanche, client annoncé honnêtement. Le mode aperçu bloque tout réseau externe (voulu) : tester la recherche hors aperçu.

La requête par défaut vient du profil créatif de la page Outils (graphiste → « graphic designer », etc., les tableaux d'offres sont en anglais) ou du métier du référencement. Classement : `score()` compare titre (×3), tags (×2) et extrait (×1) aux mots du profil (métier, profil Outils, tags des projets). Doublons entre tableaux écartés (titre + entreprise).

## Candidature adaptée

`prepare()` : projets les plus proches de l'offre (`pickProjects`, tags et titre), lien du portfolio filtré sur le tag le plus présent (`bestTag` → `…/#tag=branding` ; le site publié ouvre alors la grille déjà filtrée), objet et message rédigés en français ou en anglais selon l'offre (`langOf`), depuis un modèle enregistrable (`{poste}`, `{entreprise}`, `{projets}`, `{portfolio}`, `{nom}`, `{metier}`, `{contact}`, `{email}`). Liens des projets : page projet du site publié (`SiteSEO.projectPath`) sinon lien du projet. Actions : copier, ouvrir l'offre, ouvrir l'e-mail (mailto), marquer envoyée.

## Suivi

Statuts : À envoyer, Envoyée, Entretien, Offre, Refusée. Relance proposée 7 jours après l'envoi puis chaque semaine (`followUps`), pastille `#jobs-badge` et notification locale (catégorie générale, bouton Ouvrir). Indicateurs : envoyées cette semaine, taux de réponse, entretiens, à relancer. Données `hub_jobs` (registre HubData, sauvegarde GitHub privée, `sync: null`).

## Outils open source

Reactive Resume (rxresu.me), OpenResume (open-resume.com), Resume Matcher (resumematcher.fyi) : ouverture directe ou ajout dans Outils › dossier « Emploi ».

Tests : `tests/hub-v330.test.mjs`.

## Salarié ou freelance (3.31.0)

`kindOf()` classe chaque offre : « Freelance » (contractor, freelance, prestation, à la mission, temps partiel, commission…) sinon « Salarié » (CDI, CDD, stage, alternance, temps plein). Filtres dans les résultats et dans le suivi ; type choisi à l’ajout manuel. Seule une mission freelance a le bouton 🤝 : confirmation → fiche client (créée si absente) + dossier projet privé dans Clients & Projets, la mission garde le lien (`workspace`, bouton 📂). Un emploi salarié n’est jamais converti. Voir `FINANCES.md` pour la suite (devis, facture, rentabilité).

Études de candidature : Reactive Resume (MIT, dépôt `reactive-resume/reactive-resume`), OpenResume (AGPL-3.0, peu actif depuis 2024), Resume Matcher (Apache-2.0) — liens seulement. Career Ops, StillOpen et Freehire, cités dans la mission, n’ont pas été vérifiés dans cette session (licence, dépendances) : à étudier avant toute intégration.
