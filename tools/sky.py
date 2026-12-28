"""Ciel photographique (Poly Haven, CC0) : image de fond, éclairage ambiant et direction du soleil."""
import bpy, json, os, numpy as np, math
from PIL import Image
from common import *
from textures import get
NAME = 'kloofendal_48d_partly_cloudy_puresky'; OUT = os.path.join(SITE, 'a'); os.makedirs(OUT, exist_ok=True)
p = os.path.join(WORK, 'tex', NAME+'_4k.hdr')
if not os.path.exists(p): open(p, 'wb').write(get(json.loads(get('https://api.polyhaven.com/files/'+NAME))['hdri']['4k']['hdr']['url']))
im = bpy.data.images.load(p); w, h = im.size; a = np.empty(w*h*4, np.float32); im.pixels.foreach_get(a); a = a.reshape(h, w, 4)[::-1, :, :3].copy()
L = a.max(2); i, j = np.unravel_index(np.argmax(L), L.shape); el = 90-(i+.5)/h*180; az = (j+.5)/w*360
print('taille', w, h, 'soleil : hauteur %.1f°, colonne %.1f°' % (el, az), 'max', L.max(), 'médiane ciel', np.median(a[:h//2], (0, 1)))
MAXV = 2.0; b = np.clip(a[:int(h*.54)]/MAXV, 0, 1)**(1/2.2)      # moitié haute seulement
Image.fromarray(np.uint8(b*255+np.random.default_rng(0).random(b.shape))).save(f'{OUT}/sky.webp', quality=93, method=5)
# éclairage : soleil retiré (il est rendu à part), sol verdâtre sous l'horizon
e = np.minimum(a, 6.0); e = e[:h//256*256, :w//512*512].reshape(256, h//256, 512, w//512, 3).mean((1, 3)); g = np.array([.23, .22, .17], np.float32)*.9; k = np.clip((np.arange(256)-129)/6, 0, 1)[:, None, None]; e = e*(1-k)+g*k
f = np.ones((256, 512, 4), np.float16); f[..., :3] = e[::-1]; f.astype('<f2').tofile(f'{OUT}/env.bin')
json.dump(dict(el=round(float(el), 2), col=round(float(az), 2), max=MAXV, part=.54, horizon=[round(float(v), 4) for v in a[int(h*.485):int(h*.498)].mean((0, 1))]), open(f'{OUT}/sky.json', 'w')); print(open(f'{OUT}/sky.json').read(), [os.path.getsize(f'{OUT}/{n}')//1024 for n in ('sky.webp', 'env.bin')])
