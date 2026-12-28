"""Rasters mosaïqués de toute la zone (ligne 0 = nord) et surface du sol."""
import numpy as np, os
from PIL import Image
from scipy import ndimage as ndi
from common import *
Image.MAX_IMAGE_PIXELS = None
B = bounds(); W, H = B[2]-B[0], B[3]-B[1]

def mosaic(name, ext, step, px, dtype, ch=None, fill=0):
    cache = os.path.join(WORK, f'{name}.npy')
    if os.path.exists(cache): return np.load(cache, mmap_mode='r')
    s = px/step; out = np.full((int(H*s), int(W*s)) + ((ch,) if ch else ()), fill, dtype)
    for f in os.listdir(os.path.join(RAW, name)):
        i, j = map(int, f.split('.')[0].split('_'))
        a = np.array(Image.open(os.path.join(RAW, name, f)))
        x, y = int(i*px), int(out.shape[0]-(j+1)*px); sy = max(0, -y); ex = min(px, out.shape[1]-x)
        out[y+sy:y+px, x:x+ex] = a[sy:, :ex]
    np.save(cache, out); return out

def sample(a, s, x, y, order=1):
    """Valeur du raster (s px/m) aux points Lambert-93."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    return ndi.map_coordinates(a, [(B[3]-y)*s-.5, (x-B[0])*s-.5], order=order, mode='nearest')

def mnt(): return mosaic('mnt', 'tif', 1000, 1000, np.float32, fill=np.nan)
def mns(): return mosaic('mns', 'tif', 500, 1000, np.float32, fill=np.nan)

def burn(geoms, s):
    """Masque booléen de polygones, s px/m."""
    from PIL import ImageDraw
    im = Image.new('L', (int(W*s), int(H*s))); d = ImageDraw.Draw(im)
    for g in geoms:
        for q in (g.geoms if hasattr(g, 'geoms') else [g]):
            if q.geom_type != 'Polygon' or q.is_empty: continue
            c = lambda r: [((x-B[0])*s-.5, (B[3]-y)*s-.5) for x, y, *_ in r.coords]
            d.polygon(c(q.exterior), fill=1)
            for h in q.interiors: d.polygon(c(h), fill=0)
    return np.array(im, bool)
