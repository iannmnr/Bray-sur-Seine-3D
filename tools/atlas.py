"""Prépare les textures de matières (tableau de couches 1024 px) et le ciel. Sources : Poly Haven, CC0."""
import os, json, urllib.request, numpy as np
from PIL import Image
from common import *
import textures
D = os.path.join(WORK, 'tex'); OUT = os.path.join(SITE, 'a'); os.makedirs(OUT, exist_ok=True)
# (texture, mètres par répétition, contraste, rotation) dans l'ordre des couches de world.py
LAYERS = [('painted_plaster_wall', 3.0, 1.0, 0), ('plaster_stone_wall_01', 3.0, 1, 0), ('old_stone_wall', 2.6, 1, 0), ('brick_wall_006', 1.9, 1, 0), ('grey_plaster_03', 2.5, 1, 0),
          ('clay_roof_tiles', 2.2, 1, 0), ('clay_roof_tiles_03', 1.9, 1, 0), ('grey_roof_tiles_02', 1.7, 1, 0), ('painted_metal_shutter', 1.6, 1, 1), ('concrete_wall_006', 4, .8, 0),
          ('asphalt_04', 4, 1, 0), ('gravel_floor_02', 1.6, 1, 0), ('leafy_grass', 1.8, 1, 0), ('farm_soil', 3.0, 1, 0), ('forest_leaves_03', 2.6, 1, 0), ('cobblestone_floor_08', 1.7, 1, 0),
          ('wood_planks_grey', 1.4, 1, 0), ('hedge', 1.5, 1, 0)]
def hedge():
    """Feuillage de haie : feuilles semées par couches, de l'ombre vers la lumière."""
    r = np.random.default_rng(3); n = 1024; from PIL import ImageDraw
    im = Image.new('RGB', (n, n), (22, 28, 12)); hg = Image.new('L', (n, n), 0); d, h = ImageDraw.Draw(im), ImageDraw.Draw(hg)
    N = 15000
    for k in range(N):
        t = k/N; x, y = r.random(2)*n; a = r.random()*6.28; l = 13+r.random()*13; w = l*.42; c = np.array([46, 60, 24])*(1-t)+np.array([128, 146, 72])*t; c = c*(.75+.5*r.random())+r.normal(0, 5, 3)
        p = [(l, 0), (l*.3, w), (-l*.5, w*.7), (-l, 0), (-l*.5, -w*.7), (l*.3, -w)]; ca, sa = np.cos(a), np.sin(a)
        for ox in (0, -n, n):
            for oy in (0, -n, n):
                q = [(x+ox+u*ca-v*sa, y+oy+u*sa+v*ca) for u, v in p]
                if max(i for i, _ in q) < 0 or min(i for i, _ in q) > n or max(j for _, j in q) < 0 or min(j for _, j in q) > n: continue
                d.polygon(q, fill=tuple(int(v) for v in np.clip(c, 0, 255))); d.line([q[0], q[3]], fill=tuple(int(v) for v in np.clip(c*1.25, 0, 255))); h.polygon(q, fill=int(255*t))
    from scipy import ndimage as ndi
    H = ndi.gaussian_filter(np.asarray(hg, np.float32)/255, 1.6, mode='wrap'); gx, gy = np.gradient(H, axis=1), np.gradient(H, axis=0); nn = np.stack([-gx*9, gy*9, np.ones_like(H)], -1); nn /= np.linalg.norm(nn, axis=-1, keepdims=True)
    im.save(f'{D}/hedge_diff.jpg', quality=95); Image.fromarray(np.uint8((nn*.5+.5)*255)).save(f'{D}/hedge_nor.jpg', quality=95)
    ao = np.uint8(255*np.clip(.35+.75*H, 0, 1)); Image.fromarray(np.stack([ao, np.full_like(ao, 150), ao*0], -1)).save(f'{D}/hedge_arm.jpg', quality=92)
def lin(a): return np.where(a <= .04045, a/12.92, ((a+.055)/1.055)**2.4)
def srgb(a): return np.where(a <= .0031308, a*12.92, 1.055*np.maximum(a, 1e-9)**(1/2.4)-.055)
if __name__ == '__main__':
    textures.fetch([a for a, *_ in LAYERS if a != 'hedge']); hedge(); meta = []; n = 1024
    def put(kind, i, a, q):      # un fichier par couche, en 1024 et en 512 px (ordinateurs modestes)
        im = Image.fromarray(np.uint8(a))
        for z in (1024, 512): (im if z == n else im.resize((z, z), Image.BOX)).save(f'{OUT}/{kind}{z}_{i}.webp', quality=q, method=5)
    for i, (a, rep, con, rot) in enumerate(LAYERS):
        g = lambda k: Image.open(f'{D}/{a}_{k}.jpg').convert('RGB').resize((n, n), Image.LANCZOS)
        d = lin(np.asarray(g('diff'), np.float32)/255); nor = np.asarray(g('nor'), np.float32); arm = np.asarray(g('arm'), np.float32)
        if rot: d = np.rot90(d); arm = np.rot90(arm); nor = np.rot90(nor); nor = np.stack([255-nor[..., 1], nor[..., 0], nor[..., 2]], -1)
        # couleur normalisée : moyenne linéaire 0,35 ; la vraie teinte vient des sommets ou de la photo aérienne
        from scipy import ndimage as ndi
        low = np.stack([ndi.gaussian_filter(d[..., k], 150, mode='wrap') for k in range(3)], -1); m = d.mean((0, 1)); d = d/np.maximum(low, 1e-3)*.75+d/m*.25; d = (1+(d-1)*con)*arm[..., :1]/255*(255/max(arm[..., 0].mean(), 1))*.35
        put('c', i, np.clip(srgb(np.clip(d, 0, 1)), 0, 1)*255+.5, 82)
        put('n', i, np.stack([nor[..., 0], nor[..., 1], arm[..., 1]], -1), 86); meta.append(rep)
    json.dump(meta, open(f'{OUT}/mat.json', 'w')); import glob
    for z in (1024, 512): print('matières %d px : %.1f Mo' % (z, sum(os.path.getsize(f) for f in glob.glob(f'{OUT}/[cn]{z}_*.webp'))/1e6))
