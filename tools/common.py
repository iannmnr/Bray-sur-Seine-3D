"""Constantes et outils partagés. Lambert-93, 1 unité = 1 m.
Repère du site : x = E - E0, z = -(N - N0), y = altitude - H0."""
import os, json
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, 'work'); RAW = os.path.join(WORK, 'raw'); SITE = os.path.join(ROOT, 'site')
E0, N0, H0 = 717759.0, 6812717.0, 50.0
TILE = 250.0   # côté d'une tuile du monde (m)
INSEE = ('77051', '77321')
SUN_AZ, SUN_EL = 215.0, 47.86   # soleil : azimut depuis le nord, hauteur (celle du ciel photographié)
os.makedirs(RAW, exist_ok=True)

def load(name):
    with open(os.path.join(RAW, name + '.json'), encoding='utf8') as f: return json.load(f)
def zone():
    from shapely.geometry import shape
    return shape(load('zone'))
def bounds():
    """Emprise de la zone, calée sur la grille de tuiles."""
    import math
    x0, y0, x1, y1 = zone().bounds
    return (E0 + math.floor((x0-E0)/TILE)*TILE, N0 + math.floor((y0-N0)/TILE)*TILE,
            E0 + math.ceil((x1-E0)/TILE)*TILE, N0 + math.ceil((y1-N0)/TILE)*TILE)
