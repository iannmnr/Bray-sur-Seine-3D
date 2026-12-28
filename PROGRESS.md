# Bray-sur-Seine 3D : état du projet

But : visiter à pied, à la première personne, Bray-sur-Seine (77051) et Mousseaux-lès-Bray (77321) + 500 m.

## État
- [x] Page minimale sur main
- [x] Phase 0 : site relié à Cloudflare (Worker statique, `wrangler.jsonc`, dossier publié `site`, chaque push sur main est publié)
- [ ] 1. Carré de 300 m au centre de Bray, jouable et en ligne
- [ ] 2. Tout Bray, tout Mousseaux, 500 m autour
- [ ] 3. Lieux importants, végétation, mobilier, lumière
- [ ] 4. Optimisation, vérifications, rapport final

## Règles
- Pas de Google Maps, Street View ni ChatGPT. Aucune dépense. Aucun nom ni adresse personnelle (dépôt public).
- Travail sur `claude/affectionate-cerf-5yropp`, versions testées poussées sur `main` (publiée par Cloudflare).
- Ne jamais présenter une façade inventée comme réelle.
- Relance horaire : tâche planifiée « Reprise Bray-sur-Seine 3D », à supprimer à la fin.

## Reprendre sur une machine vierge
1. `bash tools/setup.sh` (Blender en module Python dans `work/venv`)
2. `work/venv/bin/python tools/fetch.py` (données IGN et OSM dans `work/raw`, non versionnées)
3. `graphify hook install && graphify update .`
