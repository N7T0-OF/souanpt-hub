# Rust / WebAssembly : analyse de pertinence (28/11/2026)

Conclusion : **aucun module ne justifie Rust aujourd’hui.** Les traitements les plus lourds du hub restent sous 25 ms en JavaScript à des volumes 10 à 100 fois supérieurs à l’usage réel ; un module WebAssembly ajouterait une chaîne de compilation, un fichier `.wasm` à télécharger et à initialiser, et des copies de données entre JavaScript et WASM, pour un gain imperceptible.

## Mesures (Node v24.22.1, moteur V8 identique à Chrome, médiane de 5 essais, code réel du hub)

| Traitement | Volume testé | Médiane | Volume réel attendu |
| --- | --- | --- | --- |
| Lecture CSV (`HubFinance.parseCSV`) | 20 000 lignes, 504 Ko (plafond de sécurité) | 5,2 ms | quelques centaines de lignes par export |
| Vue Finances (`HubFinance.overview`) | 11 000 mouvements, 200 projets (6 419 dans l’année filtrée) | 24,6 ms | quelques centaines de mouvements |
| Emploi : dédoublonnage + classement | 5 000 offres | 10,9 ms | ≤ 300 offres par recherche |
| Palette d’une image (`Toolbox.calc.palette`) | 1 000 × 1 000 px | 3,4 ms | une image à la fois |

Script : `bench.cjs` (bloc-notes de session) — reproductible en chargeant les fichiers du hub dans `vm`.

## Comparaison des technologies

| Technologie | Verdict pour le hub |
| --- | --- |
| JavaScript natif | Conservé : interface, logique, appels API, calculs. Suffisant partout. |
| TypeScript | Utile à terme pour les modules métier (finances, facturation) via JSDoc + `// @ts-check` sans étape de build ; pas de réécriture. |
| Rust + WebAssembly | Non retenu, mesures à l’appui (section suivante) : ~2 ms gagnées sur le plus gros import CSV, rien sur les images ; ne justifie ni le fichier en plus ni la chaîne de compilation. |
| Cloudflare Workers en Rust | Non retenu : les fonctions du hub sont des relais courts limités par le réseau, pas par le CPU. |
| Web Workers | À utiliser si un traitement dépasse un jour ~50 ms (ex. import CSV de plusieurs Mo) : même langage, pas de build. |

## Quand reconsidérer Rust

- Traitement d’images ou de vidéos lourd côté navigateur (ex. compression AVIF, détourage) dépassant ~100 ms par fichier sur un appareil modeste, sans API native équivalente.
- Analyse de très gros fichiers (sauvegarde Sankai Life zip de dizaines de Mo, si sa lecture est ajoutée) : d’abord un Web Worker + `DecompressionStream` natif, Rust seulement si les mesures l’exigent.
- Règle : module isolé, repli JavaScript conservé, taille du `.wasm` et coût d’initialisation mesurés avant intégration.

## Banc JavaScript ↔ Rust/WASM (mesuré le 29/11/2026)

Cible `wasm32-unknown-unknown` installée avec l’accord du propriétaire (`rustup target add`, téléchargement officiel). Banc dans `bench/`, jamais déployé :

- `bench/rust/` : crate sans dépendance (`alloc`, `csv_sum`, `palette_top`), profil `opt-level = "s"`, LTO, `panic = "abort"`.
- `bench/rust/wasm-bench.cjs` : mêmes algorithmes en JavaScript et en WASM ; taille du `.wasm`, compilation + instanciation, copie des données vers la mémoire WASM, exécution, mémoire, et vérification que les deux donnent le même résultat.
- `bench/js-bench.cjs` : mesures JavaScript du code réel du hub (tableau du haut).

Lancer : `cargo build --release --target wasm32-unknown-unknown --offline` dans `bench/rust`, puis `node bench/rust/wasm-bench.cjs bench/rust/target/wasm32-unknown-unknown/release/hubbench.wasm`.

Résultats (Node 24.22.1, ce PC, médianes de 9 passes, 2 lancements concordants) :

| | WASM | JavaScript |
| --- | --- | --- |
| Fichier `.wasm` | 17 984 o bruts, 7 387 o gzip | — |
| Compilation + instanciation | 0,07 à 0,10 ms | — |
| Somme d’une colonne CSV, 20 000 lignes (plafond du hub) | 0,84 ms + 0,25 ms de copie = **1,1 ms** | **3,0 à 3,2 ms** |
| Couleur dominante, image 1 000 × 1 000 px | 0,31 à 0,37 ms + 0,1 ms de copie = **0,4 à 0,5 ms** | **0,46 ms** |
| Mémoire WASM après les essais | 5,7 Mo | — |
| Même résultat | oui | oui |

Conclusion : WASM est environ 3 fois plus rapide sur le CSV, mais le gain absolu est d’environ **2 ms sur le plus gros import possible**, une fois par import. Sur l’image, aucun gain une fois la copie comptée. Coûts en face : 7 Ko de plus à télécharger, une chaîne de compilation Rust pour le déploiement, deux versions à maintenir. **Décision : rester en JavaScript.** Reconsidérer seulement pour un traitement qui dépasse ~100 ms (voir plus haut).
