"""Télécharge les données ouvertes (IGN, OSM). Relançable : ne refait que ce qui manque."""
import json, os, sys, time, urllib.request, urllib.parse, concurrent.futures as cf
from common import *
from shapely.geometry import shape, mapping
from shapely.ops import unary_union
WFS = "https://data.geopf.fr/wfs/ows?"
def get(url, tries=4, timeout=60):
    for i in range(tries):
        try: return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'open-data-client/1.0'}), timeout=timeout).read()
        except Exception as e:
            err = e; time.sleep(1.5*(i+1))
    raise err
def wfs(typename, bbox=None, cql=None):
    out, start = [], 0
    while True:
        q = dict(SERVICE='WFS', VERSION='2.0.0', REQUEST='GetFeature', TYPENAMES=typename, OUTPUTFORMAT='application/json',
                 SRSNAME='EPSG:2154', COUNT=5000, STARTINDEX=start)
        if bbox: q['BBOX'] = ','.join(map(str, bbox)) + ',EPSG:2154'
        if cql: q['CQL_FILTER'] = cql
        f = json.loads(get(WFS + urllib.parse.urlencode(q)))['features']
        out += f; start += len(f)
        if len(f) < 5000: return out
def save(name, obj):
    with open(os.path.join(RAW, name + '.json'), 'w', encoding='utf8') as f: json.dump(obj, f, ensure_ascii=False)
def have(n): return os.path.exists(os.path.join(RAW, n))

if not have('zone.json'):
    com = wfs('BDTOPO_V3:commune', cql="code_insee IN ('77051','77321')")
    assert len(com) == 2, len(com)
    save('communes', com)
    save('zone', mapping(unary_union([shape(c['geometry']) for c in com]).buffer(500).simplify(5)))
Z = zone(); B = bounds()
print('zone %.1f km2, emprise %.0f x %.0f m' % (Z.area/1e6, B[2]-B[0], B[3]-B[1]))
layers = ['batiment', 'troncon_de_route', 'zone_de_vegetation', 'surface_hydrographique', 'troncon_hydrographique', 'cimetiere',
          'terrain_de_sport', 'construction_surfacique', 'construction_lineaire', 'construction_ponctuelle', 'reservoir', 'haie',
          'troncon_de_voie_ferree', 'equipement_de_transport', 'zone_d_activite_ou_d_interet', 'zone_d_habitation', 'pylone', 'ligne_electrique']
def layer(n, t):
    if have(n + '.json'): return n, 'ok'
    try: f = wfs(t, B)
    except Exception as e: return n, 'ERREUR ' + str(e)[:120]
    f = [k for k in f if k.get('geometry') and shape(k['geometry']).intersects(Z)]
    save(n, f); return n, len(f)
def osm(i, j):
    from pyproj import Transformer
    n = f'osm_{i}_{j}.xml'
    if have(n): return n, 'ok'
    s = 1000; T = Transformer.from_crs(2154, 4326, always_xy=True)
    c = [T.transform(x, y) for x in (B[0]+i*s, B[0]+(i+1)*s) for y in (B[1]+j*s, B[1]+(j+1)*s)]
    bb = (min(a for a, _ in c), min(b for _, b in c), max(a for a, _ in c), max(b for _, b in c))
    d = get('https://api.openstreetmap.org/api/0.6/map?bbox=' + ','.join('%.6f' % v for v in bb))
    open(os.path.join(RAW, n), 'wb').write(d); return n, len(d)
def wms(name, layer, fmt, i, j, step, px, ext):
    os.makedirs(os.path.join(RAW, name), exist_ok=True)
    n = f'{name}/{i}_{j}.{ext}'
    if have(n): return n, 'ok'
    x, y = B[0]+i*step, B[1]+j*step
    from shapely.geometry import box
    if not Z.intersects(box(x, y, x+step, y+step)): return n, 'hors zone'
    u = "https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&STYLES=&CRS=EPSG:2154&LAYERS=" + layer + \
        f"&BBOX={x},{y},{x+step},{y+step}&WIDTH={px}&HEIGHT={px}&FORMAT={fmt}"
    d = get(u)
    if d[:5] == b'<?xml': return n, 'ERREUR ' + d[:200].decode('utf8', 'ignore')
    open(os.path.join(RAW, n), 'wb').write(d); return n, len(d)
W, H = B[2]-B[0], B[3]-B[1]
jobs = [(layer, n, 'BDTOPO_V3:' + n) for n in layers] + [(layer, 'parcelle', 'CADASTRALPARCELS.PARCELLAIRE_EXPRESS:parcelle')]
import math
jobs += [(osm, i, j) for i in range(math.ceil(W/1000)) for j in range(math.ceil(H/1000))]
R = lambda name, lay, fmt, step, px, ext: [(wms, name, lay, fmt, i, j, step, px, ext) for i in range(math.ceil(W/step)) for j in range(math.ceil(H/step))]
jobs += R('mnt', 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', 'image/geotiff', 1000, 1000, 'tif')
jobs += R('mns', 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES.MNS', 'image/geotiff', 500, 1000, 'tif')
jobs += R('ortho', 'HR.ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg', 500, 2500, 'jpg')
jobs += R('irc', 'ORTHOIMAGERY.ORTHOPHOTOS.IRC', 'image/jpeg', 500, 1000, 'jpg')
only = sys.argv[1:] 
if only: jobs = [j for j in jobs if j[0].__name__ in only or j[1] in only]
t = time.time(); err = 0; size = 0
with cf.ThreadPoolExecutor(10) as ex:
    for f in cf.as_completed([ex.submit(j[0], *j[1:]) for j in jobs]):
        try: n, r = f.result()
        except Exception as e: err += 1; print('ECHEC', str(e)[:160]); continue
        if isinstance(r, str) and r.startswith('ERREUR'): err += 1; print(n, r)
        elif '/' not in n and not n.startswith('osm'): print(n, r)
print('%d tâches, %d erreurs, %.0f s' % (len(jobs), err, time.time()-t))
