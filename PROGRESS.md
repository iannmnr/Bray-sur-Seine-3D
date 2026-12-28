# État du projet

Site : promenade à la première personne dans Bray-sur-Seine et Mousseaux-lès-Bray (+ 500 m).
Mise en ligne : un push sur `main` publie `site/` (Worker Cloudflare à fichiers statiques, voir `wrangler.jsonc`).

## Reprendre après effacement de la machine
1. `bash tools/setup.sh` (Python, bpy, bibliothèques), `npm i`, puis `graphify hook install` et `graphify update .`
2. `work/venv/bin/python tools/fetch.py` (données IGN/OSM, environ 3 min, reprend où il s'est arrêté)
3. `tools/world.py` (tuiles 3D), `tools/ground.py` (sols), `tools/atlas.py`, `tools/assets.py`, `tools/trees.py`, `tools/sky.py`
4. `npm run build` assemble `src/` dans `site/app.js`
5. Contrôles : `node tools/tests/vues.mjs work/vue 1100 680 '[[x,y,z,cx,cy,cz]]'` et `node tools/tests/marche.mjs work/marche`

## Fait
- Toute la zone : 400 tuiles, 2 780 corps de bâtiments, 24 000 arbres, routes, trottoirs, clôtures, ponts, eau.
- Église de Bray modélisée à la main (emprise et hauteurs réelles), flèches de Mousseaux et de Mouy.
- Client Three.js : marche, collisions, ombres, plan, noms de rues, téléportation, tactile, qualité automatique.

## Choix notés
- Worker à fichiers statiques au lieu de Cloudflare Pages (créé ainsi par Cloudflare, même usage).
- Façades, clôtures, voitures et lampadaires : inventés de façon plausible. Emprises, hauteurs, toits, rues, arbres : réels.
- Repère : x = E − 717759, z = −(N − 6812717), y = altitude − 50.

## À faire
- Vues de contrôle du dessus à 10 endroits, tour des lieux, herbe en relief, occlusion ambiante, finitions.
