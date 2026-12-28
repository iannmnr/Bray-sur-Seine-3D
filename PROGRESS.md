# État du projet

Site : promenade à la première personne dans Bray-sur-Seine et Mousseaux-lès-Bray (+ 500 m).
Mise en ligne : un push sur `main` publie `site/` (Worker Cloudflare à fichiers statiques, voir `wrangler.jsonc`).

## Reprendre après effacement de la machine
1. `bash tools/setup.sh` (Python, bpy, bibliothèques), `npm i`, puis `graphify hook install` et `graphify update .`
2. `work/venv/bin/python tools/fetch.py` (données IGN/OSM, environ 3 min, reprend où il s'est arrêté)
3. `tools/world.py` (tuiles 3D), `tools/ground.py` (sols), `tools/atlas.py`, `tools/assets.py`, `tools/trees.py`, `tools/sky.py`
4. `npm run build` assemble `src/` dans `site/app.js`
5. Contrôles : `node tools/tests/vues.mjs work/vue 1100 680 '[[x,y,z,cx,cy,cz]]'` et `node tools/tests/marche.mjs work/marche`

## Fait (projet terminé, version en ligne)
- Toute la zone : 400 tuiles, 2 780 corps de bâtiments, 24 000 arbres, routes, trottoirs, clôtures, ponts, eau.
- Église de Bray modélisée à la main (emprise et hauteurs réelles), flèches de Mousseaux et de Mouy, péniche du quai.
- 157 plaques de rue, 14 enseignes d'équipements publics, 3 panneaux d'entrée de ville, drapeaux, voitures garées.
- Client Three.js : marche, collisions, nage lente, ombres, occlusion ambiante, herbe, plan, téléportation, tactile, qualité automatique.

## Contrôles passés
- 10 vues du dessus comparées à la photo aérienne ; marche (rue, trottoir, jardin, mur, berge, pont, changement de tuile) sans erreur de console, en local et sur le site public.
- `tools/tests/acces.py` : 97,7 à 99,3 % des espaces extérieurs atteignables à pied dans 4 secteurs. `tools/tests/tactile.mjs` : téléphone. `tools/tests/perf.mjs` : premier chargement 21,6 Mo.
- Non mesuré : fluidité sur un vrai ordinateur (rendu logiciel seulement ici).

## Choix notés
- Worker à fichiers statiques au lieu de Cloudflare Pages (créé ainsi par Cloudflare, même usage).
- Inventés de façon plausible : façades, clôtures, voitures, lampadaires, emplacement des plaques et enseignes. Réels : emprises, hauteurs, toits, rues et leurs noms, relief, arbres.
- Panoramax ne couvre que la déviation sud : deux photos ont servi de comparaison, aucune n'est publiée. Pas de dossier « Bray 3D » dans Drive.
- Repère : x = E − 717759, z = −(N − 6812717), y = altitude − 50.

## Idées pour la suite
- Façades fidèles à partir de photos personnelles (Grande Rue, place du Général de Gaulle, rue Victor Hugo, quai de l'Île, Grande Rue de Mousseaux).
