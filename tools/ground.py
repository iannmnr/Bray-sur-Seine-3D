"""Textures du sol par tuile : photo aérienne sans les toits + carte des matières. Vue d'ensemble pour le lointain."""
import sys, os, json, math, time, numpy as np, shapely, multiprocessing as mp
from PIL import Image
from scipy import ndimage as ndi
from shapely.geometry import shape, box
from common import *
import rasters as R, world as Wd
OUT = os.path.join(SITE, 'w'); S = 5; M = 16   # px/m, marge (m)
def lum(a): return a@np.array([.3, .59, .11], np.float32)
def burn(gs, x0, y1, w, h, s):
    from PIL import ImageDraw
    im = Image.new('L', (w, h)); d = ImageDraw.Draw(im)
    for g in gs:
        for q in Wd.polys(g): d.polygon([((x-x0)*s, (y1-y)*s) for x, y, *_ in q.exterior.coords], fill=255)
    return np.array(im) > 0
def one(key):
    ti, tj = key; T = TILE; x0, y0 = E0+ti*T-M, N0+tj*T-M; n = int((T+2*M)*S); y1 = y0+T+2*M; bx = box(x0, y0, x0+T+2*M, y1)
    r0, c0 = int(round((R.B[3]-y1)*S)), int(round((x0-R.B[0])*S)); H, W = OR.shape[:2]
    ri, ci = np.clip(np.arange(r0, r0+n), 0, H-1), np.clip(np.arange(c0, c0+n), 0, W-1); a = np.asarray(OR[ri[0]:ri[-1]+1, ci[0]:ci[-1]+1])[ri-ri[0]][:, ci-ci[0]].astype(np.float32)
    e = M*S; raw = Image.fromarray(np.uint8(a[e:-e, e:-e]))
    # toits (et leur dévers) remplacés par le sol voisin
    g = [bl[i].p.buffer(1.3) for i in bt.query(bx)]; m = burn(g, x0, y1, n, n, S)
    void = a.sum(2) < 6; m |= ndi.binary_dilation(void, iterations=2) if void.mean() > .001 else False
    if m.any() and not m.all():
        d, idx = ndi.distance_transform_edt(m, return_indices=True); f = a[tuple(idx)]; f2 = np.stack([ndi.gaussian_filter(f[..., k], 6) for k in range(3)], -1); a = np.where(m[..., None], f2, a)
    elif m.all(): a[:] = (120, 122, 96)
    L = ndi.gaussian_filter(lum(a), 1.5); k = np.exp(-(L/62)**2)[..., None]; a *= 1+.75*k      # ombres portées adoucies, sans leur dominante bleue
    g_ = lum(a)[..., None]; warm = g_*np.array([1.04, 1.01, .86], np.float32); cold = np.clip((a[..., 2:3]-a[..., 1:2]+4)/14, 0, 1); a = a*(1-np.maximum(k*.75, cold*.9))+warm*np.maximum(k*.75, cold*.9)
    e = M*S; o = Image.fromarray(np.uint8(np.clip(a[e:-e, e:-e], 0, 255)))
    # matières à 1 m
    k = 256; X = x0+M+(np.arange(k)+.5)*T/k; Y = y1-M-(np.arange(k)+.5)*T/k; XX, YY = np.meshgrid(X, Y)
    q = np.stack([R.sample(IR[..., c], 2, XX, YY) for c in range(3)], -1).astype(np.float32); ndvi = (q[..., 0]-q[..., 1])/np.maximum(q[..., 0]+q[..., 1], 1)
    veg = np.clip((ndvi-.02)/.10, 0, 1); b2 = box(x0+M, y0+M, x0+M+T, y0+M+T)
    forest = burn([ft_g[i] for i in ft.query(b2)], x0+M, y0+M+T, k, k, k/T).astype(np.float32); urb = burn([bl[i].p.buffer(32) for i in bt.query(b2.buffer(32))], x0+M, y0+M+T, k, k, k/T).astype(np.float32)
    forest, urb = ndi.gaussian_filter(forest, 1.2), ndi.gaussian_filter(urb, 3); grass = veg*(1-forest); soil = (1-veg)*(1-urb)*(1-forest); hard = (1-veg)*urb*(1-forest)
    # bitume visible autour des chaussées (carrefours élargis, accotements) : gris sur la photo, sans végétation
    road = Wd.RP.intersection(b2.buffer(16))
    if not road.is_empty:
        c3 = np.asarray(raw.resize((k, k), Image.BOX), np.float32); gris = np.clip((20-(c3.max(2)-c3.min(2)))/8, 0, 1)*np.clip((215-lum(c3))/25, 0, 1); pr = ndi.gaussian_filter(burn([road.buffer(9)], x0+M, y0+M+T, k, k, k/T).astype(np.float32), 1.5)
        dk = np.asarray(Image.fromarray(np.uint8(255*(1-veg)*pr*gris)).resize(o.size, Image.BILINEAR), np.float32)[..., None]/255; o = Image.fromarray(np.uint8(np.asarray(o, np.float32)*(1-.30*dk)))      # même ton que la chaussée
        t_ = soil*pr*gris; soil, hard = soil-t_, hard+t_; t_ = grass*pr*gris*.8; grass, hard = grass-t_, hard+t_
    o.resize((1024, 1024), Image.LANCZOS).save(f'{OUT}/{ti}_{tj}.webp', quality=80, method=4)
    # moitié gauche : herbe / terre / minéral ; moitié droite : ombre portée du soleil (pour le lointain)
    sh = R.sample(SH, 1, XX, YY); two = np.concatenate([np.stack([grass, soil, hard], -1), np.repeat(sh[..., None], 3, -1)], 1)
    Image.fromarray(np.uint8(np.clip(two, 0, 1)*255)).save(f'{OUT}/{ti}_{tj}m.webp', quality=88, method=4)
    return os.path.getsize(f'{OUT}/{ti}_{tj}.webp')+os.path.getsize(f'{OUT}/{ti}_{tj}m.webp')
def sun_shadow():
    """Part de soleil direct reçue au sol, par lancer de rayons sur le relevé de surface (1 m)."""
    m = np.asarray(R.mns()); H, W = m.shape; d = np.nanmax(m.reshape(H//2, 2, W//2, 2), axis=(1, 3)); g = Wd.gr.mnt; d = np.where(np.isfinite(d) & (d-g < 45), np.maximum(d, g), g).astype(np.float32); d = np.where(d-g < 1.6, g, d)
    az, k = math.radians(SUN_AZ), math.tan(math.radians(SUN_EL)); lit = np.ones(g.shape, np.float32); base = ndi.gaussian_filter(g, 2)+.4
    for s in np.arange(1, 36, 1.0):
        r, c = int(round(-math.cos(az)*s)), int(round(math.sin(az)*s)); lit[np.roll(d, (-r, -c), (0, 1))-s*k > base] = 0
    return ndi.gaussian_filter(lit, .8)
def overview():
    s = 2; a = np.asarray(OR[::s*S//2, ::s*S//2]).astype(np.float32); H, W = a.shape[0]//2*2, a.shape[1]//2*2; a = a[:H, :W].reshape(H//2, 2, W//2, 2, 3).mean((1, 3)); v = a.sum(2) < 6
    idx = ndi.distance_transform_edt(v, return_distances=False, return_indices=True); f = a[tuple(idx)]; f = np.where(v[..., None], np.stack([ndi.gaussian_filter(f[..., k], 25) for k in range(3)], -1), a)
    Image.fromarray(np.uint8(np.clip(f*1.03, 0, 255))).save(f'{OUT}/far.webp', quality=70, method=6)
    h = Wd.gr.g[::10, ::10]; np.round((h-H0+100)*200).astype('<u2').tofile(f'{OUT}/far.h'); print('vue', f.shape, h.shape)
if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); Wd.prep(); bl = Wd.bl; SH = Wd.cached('ombres', [sun_shadow, SUN_AZ, SUN_EL], sun_shadow); bt = shapely.STRtree([b.p for b in bl]); OR = R.mosaic('ortho', 'jpg', 500, 2500, np.uint8, 3); IR = np.asarray(R.mosaic('irc', 'jpg', 500, 1000, np.uint8, 3))
    ft_g = [g for f in load('zone_de_vegetation') if f['properties']['nature'] not in ('Haie', 'Verger', 'Vigne') for g in Wd.polys(shapely.force_2d(shape(f['geometry'])))]; ft = shapely.STRtree(ft_g)
    ks = Wd.tiles()
    if len(sys.argv) > 1: x, y, r = map(float, sys.argv[1:4]); ks = [k for k in ks if math.hypot((k[0]+.5)*TILE-x, (k[1]+.5)*TILE-y) < r]
    t = time.time(); overview()
    with mp.get_context('fork').Pool(4) as p: s = sum(p.imap_unordered(one, ks, chunksize=2))
    print(len(ks), 'sols, %.1f Mo, %.0f s' % (s/1e6, time.time()-t))
