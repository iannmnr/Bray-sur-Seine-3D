"""Télécharge les textures CC0 (Poly Haven) utilisées par le monde. Relançable."""
import json, os, sys, urllib.request, concurrent.futures as cf
from common import *
UA = {'User-Agent': 'open-data-client/1.0'}
D = os.path.join(WORK, 'tex'); os.makedirs(D, exist_ok=True)
def get(u): return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60).read()
def tex(a, res='1k'):
    f = None
    for m, k in (('Diffuse', 'diff'), ('nor_gl', 'nor'), ('arm', 'arm')):
        p = f'{D}/{a}_{k}.jpg'
        if os.path.exists(p): continue
        f = f or json.loads(get('https://api.polyhaven.com/files/' + a))
        if m not in f: print('absent', a, m); continue
        open(p, 'wb').write(get(f[m][res]['jpg']['url']))
    return a
def fetch(names):
    with cf.ThreadPoolExecutor(8) as ex:
        for f in [ex.submit(tex, n) for n in names]:
            try: f.result()
            except Exception as e: print('ECHEC', str(e)[:150])
if __name__ == '__main__': fetch(sys.argv[1:])
