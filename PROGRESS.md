# État du projet

Site : promenade à la première personne dans Bray-sur-Seine et Mousseaux-lès-Bray (+ 500 m).
Mise en ligne : un push sur `main` publie `site/` (Worker Cloudflare à fichiers statiques, voir `wrangler.jsonc`).

## Reprendre après effacement de la machine
1. `bash tools/setup.sh` (Python, bpy, bibliothèques), `npm i`, puis `graphify hook install` et `graphify update .`
2. `work/venv/bin/python tools/fetch.py` (données IGN/OSM, environ 3 min, reprend où il s'est arrêté)
3. `tools/world.py` (tuiles 3D), `tools/ground.py` (sols), `tools/atlas.py`, `tools/assets.py`, `tools/trees.py`, `tools/sky.py`
4. `npm run build` assemble `src/` dans `site/app.js` et `site/worker.js` (à relancer aussi après tout changement de `site/a` ou `site/w` : l'empreinte des données en dépend)
5. Contrôles : `node tools/tests/vues.mjs work/vue 1100 680 '[[x,y,z,cx,cy,cz]]'` et `node tools/tests/marche.mjs work/marche`

## Fait (projet terminé, version en ligne)
- Toute la zone : 400 tuiles, 2 780 corps de bâtiments, 24 000 arbres, routes, trottoirs, clôtures, ponts, eau.
- Église de Bray modélisée à la main (emprise et hauteurs réelles), flèches de Mousseaux et de Mouy, péniche du quai.
- 157 plaques de rue, 14 enseignes d'équipements publics, 3 panneaux d'entrée de ville, drapeaux, voitures garées.
- Client Three.js : marche, collisions, nage lente, ombres, occlusion ambiante, herbe, plan, téléportation, tactile.
- Deux modes au choix (accueil et menu) : **Performances** (niveaux mini, low, light ; 250 à 450 m détaillés) et **Qualité** (medium, high, ultra ; 600 m à 1,7 km détaillés et texturés). Mode conseillé et niveau de départ d'après la carte graphique (`src/gpu.js`), puis ajustement en marchant (`adapt` dans `src/main.js`). `?q=ultra` force un niveau, `?mode=perf|beau` un mode.
- Interface (`site/index.html`, `src/hud.js`, `src/plan.js`, `src/spring.js`) : entrée par un vol de caméra jusqu'à la rue, chargement dans le bouton d'entrée, volet de pause qui laisse voir la ville, grand plan déplaçable et zoomable (élan, résistance aux bords, reprise en plein vol), joystick avec course au-delà du bord. Règles : seuls `transform` et `opacity` bougent ; rien n'est animé quand l'action vient du clavier (classe `net`) ; flou de fond uniquement menu ouvert en Qualité ; réglages système « moins de mouvement, de transparence, plus de contraste » respectés.
- Arrivées (`src/landing.js`) : boutons, clic sur le plan ou sortie du passe-muraille posent toujours le promeneur à l'endroit dégagé le plus proche d'où l'on peut rejoindre une rue à pied, jamais dans une voiture, un bâtiment, une cour fermée ou un objet. On attend que tout soit chargé à 86 m alentour avant de se poser. Contrôle : `tools/tests/arrivees.mjs i/3 4` (les 13 lieux, les 706 voitures, 1 600 points au hasard).
- Optimisations : textures compressées BC1/BC3 fabriquées en arrière-plan (`src/jobs.js`, `src/worker.js`, `src/crew.js`, repli sans compression ni arrière-plan), tuiles triées par groupes de détail (`GROUPS` dans `tools/world.py`), maillage du sol à 3 finesses, ombres à une zone par image (`src/sun.js`), rendu direct 8 bits (`src/post.js`), 60 images/s au plus, 30 à l'arrêt, 5 derrière un menu, aucune image 3D derrière le grand plan, données en cache longue durée (`site/_headers`).

## Contrôles passés
- 10 vues du dessus comparées à la photo aérienne ; marche (rue, trottoir, jardin, mur, berge, pont, changement de tuile) sans erreur de console, en local et sur le site public.
- `tools/tests/acces.py` : 97,7 à 99,3 % des espaces extérieurs atteignables à pied dans 4 secteurs. `tools/tests/tactile.mjs` : téléphone. `tools/tests/interface.mjs sortie [calme]` : entrée, plan, pause, clavier.
- `tools/tests/bench.mjs <niveau>` (1366×768), mémoire graphique avant → après : léger 345 → 96 Mo, normal 527 → 214 Mo, élevé 739 → 283 Mo ; nouveaux niveaux : mini 78 Mo, ultra 394 Mo. Triangles dessinés : 2 à 4 fois moins. Premier chargement 12 à 14 Mo en Performances, 24 à 26 Mo en Qualité.
- `tools/tests/pannes.mjs` : démarre malgré une requête sur cinq en échec. `gpu.mjs` (détection de 25 cartes), `cadence.mjs` (réglage automatique sur machines simulées), `memoire.mjs` (pas de fuite sur une longue balade).
- Non mesuré : fluidité sur un vrai ordinateur (rendu logiciel seulement ici).

## Choix notés
- Worker à fichiers statiques au lieu de Cloudflare Pages (créé ainsi par Cloudflare, même usage).
- Inventés de façon plausible : façades, clôtures, voitures, lampadaires, emplacement des plaques et enseignes. Réels : emprises, hauteurs, toits, rues et leurs noms, relief, arbres.
- Panoramax ne couvre que la déviation sud : deux photos ont servi de comparaison, aucune n'est publiée. Pas de dossier « Bray 3D » dans Drive.
- Repère : x = E − 717759, z = −(N − 6812717), y = altitude − 50.

## Idées pour la suite
- Façades fidèles à partir de photos personnelles (Grande Rue, place du Général de Gaulle, rue Victor Hugo, quai de l'Île, Grande Rue de Mousseaux).
