"""Construit la géométrie du monde, tuile par tuile (250 m), à partir des données IGN / OSM."""
import sys, os, math, json, gzip, struct, hashlib, collections, time, glob
import numpy as np, shapely, mapbox_earcut as earcut
import xml.etree.ElementTree as ET
from shapely.geometry import shape, Polygon, LineString, MultiPolygon, Point, box
from shapely.ops import unary_union
from shapely import STRtree
from scipy import ndimage as ndi
from PIL import Image, ImageDraw
from common import *
import rasters as R, landmarks
B = R.B
G = 2.5                       # pas de la grille du sol
NG = int(TILE/G)+1
OUT = os.path.join(SITE, 'w')
# couches de matières (voir tools/atlas.py)
PLASTER, AGED, RUBBLE, BRICK, STONE, TILE_OLD, TILE_MEC, SLATE, METAL, CONCRETE, ASPHALT, GRAVEL, GRASS, SOIL, FOREST, COBBLE, WOOD, HEDGE = range(18)
WIRE, PICKET = 30, 31
# types d'objets répétés (voir tools/assets.py)
KINDS = ['win_old_sh', 'win_old', 'win_mod', 'win_mod_sh', 'win_small', 'door_old', 'door_mod', 'garage', 'barn', 'shop', 'dormer', 'velux', 'win_church', 'lamp', 'lamp_old', 'pole', 'bench', 'bollard', 'car', 'sign_stop', 'sign_yield', 'bin', 'post']
K = {k: i for i, k in enumerate(KINDS)}

def rnd(key, n=8):
    h = hashlib.md5(str(key).encode()).digest(); return [b/256. for b in h[:n]]
def polys(g):
    if g is None or g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    if hasattr(g, 'geoms'): return [p for q in g.geoms for p in polys(q)]
    return []
def lines(g):
    if g is None or g.is_empty: return []
    if g.geom_type in ('LineString', 'LinearRing'): return [g]
    if hasattr(g, 'geoms'): return [p for q in g.geoms for p in lines(q)]
    return []
def flat(g): return shapely.force_2d(g)

# ------------------------------------------------------------------ sol
class Ground:
    def __init__(s, water):
        t = time.time(); m = np.array(R.mnt()); bad = ~np.isfinite(m) | (m < -100)
        if bad.any(): m[bad] = 0; m = m[tuple(ndi.distance_transform_edt(bad, return_distances=False, return_indices=True))]
        s.wmask = R.burn(water, 1)
        lev = ndi.gaussian_filter(np.where(s.wmask, m, 0), 40)/np.maximum(ndi.gaussian_filter(s.wmask.astype(np.float32), 40), 1e-4)
        s.level = np.where(ndi.binary_dilation(s.wmask, iterations=30), lev, 0).astype(np.float32)
        d = ndi.distance_transform_edt(s.wmask)
        s.mnt = m
        g = ndi.gaussian_filter(m, 1.3)
        g = np.where(s.wmask, s.level - np.minimum(.25 + d*.45, 2.6), np.where((s.level > 0) & (g < s.level+.12) & (ndi.binary_dilation(s.wmask, iterations=4)), s.level+.12, g))
        nx, ny = int(R.W/G)+1, int(R.H/G)+1
        X, Y = np.meshgrid(B[0]+np.arange(nx)*G, B[1]+np.arange(ny)*G)
        s.g = R.sample(g, 1, X, Y).astype(np.float32)      # s.g[j,i] : j vers le nord
        s.nx, s.ny = nx, ny; print('sol %.0f s' % (time.time()-t))
    def z(s, x, y):
        fx, fy = (np.asarray(x, float)-B[0])/G, (np.asarray(y, float)-B[1])/G
        i = np.clip(np.floor(fx).astype(int), 0, s.nx-2); j = np.clip(np.floor(fy).astype(int), 0, s.ny-2); fx = fx-i; fy = fy-j
        a, b, c, d = s.g[j, i], s.g[j, i+1], s.g[j+1, i], s.g[j+1, i+1]
        return np.where(fx >= fy, a+fx*(b-a)+fy*(d-b), a+fy*(c-a)+fx*(d-c))

# ------------------------------------------------------------------ maillage d'une tuile
class Mesh:
    # groupes de dessin : S volumes, R voirie, H détails de près, L leur version simple, W grillages, B barreaux simplifiés
    def __init__(s): s.P, s.N, s.U, s.C, s.I, s.n = [], [], [], [], [], 0; s.g, s.at, s.T = 'S', None, []
    def add(s, P, N, U, col, layer, I):
        P = np.asarray(P, float).reshape(-1, 3); n = len(P)
        N = np.broadcast_to(np.asarray(N, float), (n, 3)); U = np.asarray(U, float).reshape(-1, 2)
        c = np.zeros((n, 4), np.uint8); c[:, :3] = np.clip(col, 0, 255); c[:, 3] = layer
        s.P.append(P); s.N.append(N); s.U.append(U); s.C.append(c); I = np.asarray(I, np.uint32).reshape(-1); s.I.append(I+s.n); s.n += n
        x, y = s.at if s.at is not None else P.mean(0)[:2]; s.T.append((s.g, x, y, len(I)//3))
    def quad(s, a, b, c, d, N, col, layer, uv=None):
        a, b, c, d = map(np.asarray, (a, b, c, d))
        if uv is None:
            w = np.linalg.norm(b-a); h = np.linalg.norm(d-a); uv = [(0, 0), (w, 0), (w, h), (0, h)]
        s.add([a, b, c, d], N, uv, col, layer, [0, 1, 2, 0, 2, 3])
    def box(s, c, ax, hx, hy, z0, z1, col, layer, top=True):
        """Boîte orientée : centre c, axe ax, demi-tailles hx (le long) et hy."""
        ax = np.array(ax); ay = np.array([-ax[1], ax[0]]); c = np.array(c)
        q = [c-ax*hx-ay*hy, c+ax*hx-ay*hy, c+ax*hx+ay*hy, c-ax*hx+ay*hy]; u = 0
        for k in range(4):
            p, r = q[k], q[(k+1) % 4]; L = np.linalg.norm(r-p); n = np.array([(r-p)[1], -(r-p)[0], 0])/max(L, 1e-6)
            s.quad([*p, z0], [*r, z0], [*r, z1], [*p, z1], n, col, layer, [(u, 0), (u+L, 0), (u+L, z1-z0), (u, z1-z0)]); u += L
        if top: s.quad([*q[0], z1], [*q[1], z1], [*q[2], z1], [*q[3], z1], (0, 0, 1), col, layer)

def tri2d(p):
    """Triangule un polygone 2D (avec trous) -> sommets, indices."""
    rings = [np.array(p.exterior.coords)[:-1, :2]] + [np.array(r.coords)[:-1, :2] for r in p.interiors]
    v = np.concatenate(rings); e = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    I = earcut.triangulate_float64(v, e).reshape(-1, 3)
    a, b, c = v[I[:, 0]], v[I[:, 1]], v[I[:, 2]]
    cr = (b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1])-(b[:, 1]-a[:, 1])*(c[:, 0]-a[:, 0]); I[cr < 0] = I[cr < 0][:, ::-1]
    return v, I[np.abs(cr) > 1e-7]

# ------------------------------------------------------------------ toits
class Roof:
    """Toit d'un corps de bâtiment dans son repère : u le long du faîtage, v en travers."""
    def __init__(s, c, a, L, W, kind, eave, rise):
        s.c, s.a, s.b, s.L, s.W, s.kind, s.e, s.r = np.array(c), np.array(a), np.array([-a[1], a[0]]), L, W, kind, eave, rise
    def uv(s, p): d = np.asarray(p, float)[..., :2]-s.c; return d@s.a, d@s.b
    def z(s, p):
        u, v = s.uv(p)
        if s.kind == 'flat': return np.full(np.shape(u), s.e+0.0)
        if s.kind == 'shed': return s.e+s.r*(v+s.W)/(2*s.W)
        if s.kind == 'hip': return s.e+s.r*np.minimum(s.W-np.abs(v), s.L-np.abs(u))/s.W
        return s.e+s.r*(1-np.abs(v)/s.W)
    def faces(s, poly):
        """Découpe le polygone en pans plans ; renvoie [(polygone, normale)]."""
        big = 500.; P = lambda q: Polygon([s.c+s.a*u+s.b*v for u, v in q])
        if s.kind == 'flat': return [(poly, np.array([0, 0, 1.]))]
        k = s.r/s.W
        if s.kind == 'shed': n = np.array([*(-s.b*k/2), 1]); return [(poly, n/np.linalg.norm(n))]
        out = []
        if s.kind == 'gable': reg = [([(-big, 0), (big, 0), (big, big), (-big, big)], s.b), ([(-big, -big), (big, -big), (big, 0), (-big, 0)], -s.b)]
        else:
            l = s.L-s.W
            reg = [([(-l, 0), (l, 0), (l+big, big), (-l-big, big)], s.b), ([(-l-big, -big), (l+big, -big), (l, 0), (-l, 0)], -s.b),
                   ([(l, 0), (l+big, -big), (l+big, big)], s.a), ([(-l, 0), (-l-big, big), (-l-big, -big)], -s.a)]
        for q, d in reg:
            n = np.array([*(d*k), 1]); n /= np.linalg.norm(n)
            for g in polys(poly.intersection(P(q))):
                if g.area > .02: out.append((g, n))
        return out

def decompose(p, depth=0):
    """Découpe une emprise en L, T, U… en corps presque rectangulaires."""
    p = p.simplify(.15); m = shapely.minimum_rotated_rectangle(p)
    if depth > 4 or p.area < 45 or p.area/max(m.area, .01) > .87 or p.interiors: return [p]
    c = np.array(p.exterior.coords)[:-1, :2]
    if Polygon(c).exterior.is_ccw is False: c = c[::-1]
    best = None; n = len(c)
    for i in range(n):
        a, b, d = c[i-1], c[i], c[(i+1) % n]; e1, e2 = b-a, d-b
        if e1[0]*e2[1]-e1[1]*e2[0] >= -.05*np.linalg.norm(e1)*np.linalg.norm(e2): continue
        for e in (e1, -e2):
            e = e/np.linalg.norm(e); cut = LineString([b-e*.01, b+e*200])
            parts = [q for q in shapely.ops.split(p, cut).geoms if q.area > 4]
            if len(parts) < 2: continue
            sc = sum(shapely.minimum_rotated_rectangle(q).area for q in parts)/p.area + .02*len(parts) + (.15 if min(q.area for q in parts) < 8 else 0)
            if best is None or sc < best[0]: best = (sc, parts)
    if best is None or best[0] > m.area/p.area-.04: return [p]
    return [r for q in best[1] for r in decompose(q, depth+1)]

def frame(p):
    r = np.array(shapely.minimum_rotated_rectangle(p).exterior.coords)[:4, :2]
    e1, e2 = r[1]-r[0], r[2]-r[1]; l1, l2 = np.linalg.norm(e1), np.linalg.norm(e2); c = r.mean(0)
    return (c, e1/l1, l1/2, l2/2) if l1 >= l2 else (c, e2/l2, l2/2, l1/2)

def fit_roof(p, ground, hgt, light, big_flat):
    """Choisit la forme du toit qui colle le mieux au relevé de surface IGN."""
    c, a, L, W = frame(p); x0, y0, x1, y1 = p.bounds
    X, Y = np.meshgrid(np.arange(x0+.25, x1, .5), np.arange(y0+.25, y1, .5)); X, Y = X.ravel(), Y.ravel()
    inn = p.buffer(-min(.9, W*.35)); m = shapely.contains_xy(inn, X, Y) if not inn.is_empty else np.zeros(len(X), bool)
    X, Y = X[m], Y[m]
    if len(X) > 4000: k = np.random.default_rng(0).choice(len(X), 4000, False); X, Y = X[k], Y[k]
    eave = ground + (hgt or 0); b = np.array([-a[1], a[0]])
    if len(X) < 10:
        e = eave if hgt else ground+2.6
        return Roof(c, a, L, W, 'gable' if W > 1.2 and not light else 'shed', e, min(W*.8, 3) if not light else .35)
    Z = R.sample(R.mns(), 2, X, Y); D = np.c_[X, Y]-c; u, v = D@a, D@b
    top = np.percentile(Z, 85)
    if not hgt or hgt < 1.6 or eave > top+.8: eave = max(ground+2.0, np.percentile(Z, 20)-.2)
    flat_rm = np.std(Z); cand = []
    for kind, (A, LL, WW, uu, vv) in {'gA': (a, L, W, u, v), 'gB': (b, W, L, v, -u)}.items():
        for kd, t in (('gable', 1-np.abs(vv)/WW), ('hip', np.minimum(WW-np.abs(vv), LL-np.abs(uu))/WW)):
            if kd == 'hip' and LL < WW: continue
            M = np.c_[np.ones(len(t)), t]; s, *_ = np.linalg.lstsq(M, Z, rcond=None); rm = np.std(Z-M@s)
            if s[1] > .3: cand.append((rm*(1.0 if kd == 'gable' else 1.06)*(1 if kind == 'gA' else 1.05), kd, A, LL, WW, s))
    med = float(np.median(Z))
    if not cand or min(cand, key=lambda q: q[0])[0] > flat_rm*.93 or (big_flat and flat_rm < .55):
        if light or (p.area < 40): return Roof(c, a, L, W, 'shed', max(med-.3, ground+2), .5)
        if flat_rm < .8 or big_flat: return Roof(c, a, L, W, 'flat', med, 0)
        cand = cand or [(0, 'gable', a, L, W, (med-1, 2))]
    _, kd, A, LL, WW, s = min(cand, key=lambda q: q[0])
    ridge = s[0]+s[1]*1.08
    e = eave if eave < ridge-.4 else s[0]
    lo, hi = (.12, .8) if (big_flat or light) else (.42, 1.15)
    rise = float(np.clip(ridge-e, WW*lo, WW*hi)); e = max(min(e, ridge-rise+.6), ground+1.9)
    return Roof(c, A, LL, WW, kd, float(e), rise)

# ------------------------------------------------------------------ bâtiments
OLD = [(222, 209, 182), (232, 224, 206), (212, 197, 168), (205, 188, 160), (228, 212, 178), (200, 190, 172), (236, 231, 219), (217, 199, 172), (224, 205, 186), (208, 200, 186)]
NEW = [(233, 224, 205), (239, 234, 222), (227, 211, 181), (222, 205, 178), (241, 238, 231), (229, 217, 202), (216, 206, 190)]
SHUT_OLD = [(238, 236, 228), (206, 208, 204), (128, 146, 152), (96, 116, 104), (142, 154, 140), (112, 86, 66), (150, 60, 52), (222, 214, 196), (170, 184, 190), (86, 96, 104)]
SHUT_NEW = [(240, 240, 238), (240, 240, 238), (222, 216, 204), (120, 92, 68), (104, 110, 114), (150, 118, 86)]
DOORS = [(92, 62, 44), (70, 84, 78), (120, 40, 36), (232, 230, 224), (60, 72, 92), (110, 88, 66), (54, 58, 60), (150, 150, 146)]

class Building:
    pass

def prep_buildings(ground, center, ortho, sub=None):
    """Lit les emprises IGN, ajuste les toits et choisit un style."""
    out = []; Zn = zone(); raw = load('batiment')
    for f in raw if sub is None else raw[sub::4]:
        p = f['properties']
        for gi, g in enumerate(polys(flat(shape(f['geometry'])))):
            g = shapely.make_valid(g.simplify(.08)); g = max(polys(g), key=lambda q: q.area, default=None)
            if g is None or g.area < 3: continue
            g = shapely.geometry.polygon.orient(g, 1.0); b = Building(); b.id = p['cleabs']+str(gi); b.p = g; b.nature = p['nature']
            b.use = p['usage_1']; b.light = bool(p['construction_legere']) or g.area < 14; b.h = p['hauteur']; b.fl = p['nombre_d_etages']
            b.mur = (p['materiaux_des_murs'] or '')[:1]; b.toit = (p['materiaux_de_la_toiture'] or '')[:1]
            b.year = int(p['date_d_apparition'][:4]) if p['date_d_apparition'] else None
            c = np.array(g.exterior.coords)[:-1, :2]; b.zs = ground.z(c[:, 0], c[:, 1]); b.gz = float(np.median(b.zs)); b.gmin = float(b.zs.min())
            b.old = center.contains(g.centroid) if b.year is None else b.year < 1935
            big = g.area > 420 and b.use in ('Industriel', 'Commercial et services', 'Agricole', 'Indifférencié', 'Sportif')
            b.big = big or b.nature == 'Serre'
            parts = [g] if (b.big or b.light) else decompose(g)
            hh = b.h if b.h and b.h > 1.5 else None
            b.parts = []
            for q in parts:
                r = fit_roof(q, b.gz, hh, b.light, b.big); b.parts.append((shapely.geometry.polygon.orient(q, 1.0), r))
            b.top = max(r.e+r.r*.5 for _, r in b.parts)
            # couleur du toit lue sur la photo aérienne
            q = g.buffer(-.8); q = q if not q.is_empty else g
            x0, y0, x1, y1 = q.bounds; X, Y = np.meshgrid(np.linspace(x0, x1, 14), np.linspace(y0, y1, 14)); m = shapely.contains_xy(q, X, Y)
            i = ((B[3]-Y[m])*5).astype(int); j = ((X[m]-B[0])*5).astype(int)
            px = ortho[np.clip(i, 0, ortho.shape[0]-1), np.clip(j, 0, ortho.shape[1]-1)] if m.any() else np.array([[150, 110, 90]])
            b.rc = np.median(px, 0).astype(float); out.append(b)
    return out

def roof_style(b, r):
    R_, G_, B_ = b.rc; lum = b.rc.mean(); red = R_-B_
    if b.nature == 'Serre': return METAL, (214, 224, 222)
    flatish = r.kind == 'flat' or r.r/r.W < .3
    if b.toit == '2' or (red < 4 and lum < 125 and not flatish): return SLATE, np.array([112, 118, 126])*(.8+.4*rnd(b.id)[3])
    if red > 9 and not (flatish and b.big):
        c = b.rc*np.array([1.03, .985, .95]); c = c*(112/max(c.mean(), 60))**.5; c = c*.72+c.mean()*np.array([1.05, 1, .95])*.28
        return (TILE_OLD if b.old else TILE_MEC), c
    if flatish and lum > 175: return METAL, np.clip(b.rc*.95, 0, 225)
    if flatish: return (GRAVEL if r.kind == 'flat' and not b.light else METAL), np.clip(b.rc*.95, 60, 210)
    return TILE_MEC if red > 2 else SLATE, np.clip(b.rc, 80, 170)

def wall_style(b):
    q = rnd(b.id)
    if b.nature == 'Eglise': return RUBBLE, (206, 192, 164)
    if b.nature == 'Serre': return METAL, (222, 232, 230)
    if b.light: return ((WOOD, (150, 132, 112)) if q[0] < .4 else (CONCRETE, (186, 182, 174)) if q[0] < .7 else (PLASTER, OLD[int(q[1]*9.99)]))
    if b.use == 'Agricole' or (b.use in ('Annexe', 'Indifférencié') and b.old and q[0] < .34): return RUBBLE, (204+q[1]*18, 188+q[1]*18, 158+q[1]*18)
    if b.big and b.use != 'Sportif': return (METAL, [(214, 214, 208), (188, 196, 200), (200, 190, 172), (150, 162, 168)][int(q[1]*3.99)]) if q[0] < .7 else (CONCRETE, (196, 192, 184))
    if b.mur == '4' and q[2] < .45: return BRICK, (166+q[3]*12, 118+q[3]*14, 98+q[3]*12)
    if b.mur == '2': return RUBBLE, (188, 158, 122)
    if b.old:
        c = OLD[int(q[1]*9.99)]
        if b.mur == '1' and q[0] < .13: return RUBBLE, (214, 198, 168)
        return (AGED if q[0] < .27 else RUBBLE if q[0] < .32 else BRICK if q[0] < .35 else PLASTER), (c if not .32 <= q[0] < .35 else (164, 122, 104))
    return PLASTER, NEW[int(q[1]*6.99)]

def build_building(b, M, inst, seg, ctx):
    q = rnd(b.id, 16); wl, wc = wall_style(b); H = b.top-b.gz
    c2 = b.parts
    if '37138324' in b.id:      # église de Bray : modèle fait main
        landmarks.eglise_bray(M, inst, K, b.gz)
        for g in polys(b.p):
            cs = np.array(g.exterior.coords)[:, :2]
            for a, d in zip(cs[:-1], cs[1:]): seg.append((*a, *d, b.gmin-1, b.gz+6))
        return
    if '36957351' in b.id: landmarks.clocheton(M, inst, K, E0+51.0, N0+595.6, -1, b.gz, 12.2, 1.9, 15.4, 23.4)
    if '37136250' in b.id: landmarks.clocheton(M, inst, K, E0-883.2, N0-518.4, 10, b.gz, 11, 1.15, 12.4, 15.6)
    base = b.gmin-.6
    shutc = (SHUT_OLD if b.old else SHUT_NEW)[int(q[4]*(9.99 if b.old else 5.99))]; doorc = DOORS[int(q[5]*7.99)]
    others = ctx['btree']; blist = ctx['blist']
    door_done = False; edges = []
    for pi, (p, r) in enumerate(c2):
        rl, rcol = roof_style(b, r); rcol = np.asarray(rcol, float)
        # --- toit : débord hors des voisins, corps prolongé dans le corps voisin
        rp = p
        if len(c2) > 1 and r.kind == 'gable':
            for s in (1, -1):
                e0 = r.c+r.a*s*r.L; pr = Point(e0+r.a*s*.5)
                for pj, (p2, r2) in enumerate(c2):
                    if pj != pi and p2.contains(pr):
                        ext = Polygon([r.c+r.a*s*(r.L-.05)-r.b*r.W, r.c+r.a*s*(r.L+r2.W)-r.b*r.W, r.c+r.a*s*(r.L+r2.W)+r.b*r.W, r.c+r.a*s*(r.L-.05)+r.b*r.W])
                        x = unary_union([rp, ext.intersection(b.p)]).buffer(.02).buffer(-.02); x = polys(x); rp = max(x, key=lambda g: g.area) if x else rp
        ov = 0 if r.kind == 'flat' else (.12 if b.light else .28 if not b.big else .2)
        near = [blist[k].p for k in others.query(rp.buffer(ov+.05)) if blist[k] is not b]
        ro = rp.buffer(ov, join_style='mitre') if ov else rp
        if near: ro = ro.difference(unary_union(near).buffer(.01))
        ro = [g for g in polys(ro) if g.area > 1]; th = .16 if not b.light else .06
        for g in ro:
            for h, n in r.faces(g):
                v, I = tri2d(h); z = r.z(v); u_, v_ = r.uv(v)
                if abs(n@np.array([*r.a, 0])) > .1 and r.kind != 'flat': u_, v_ = v_, u_
                P = np.c_[v, z]; M.add(P, n, np.c_[u_, v_/max(n[2], .3)] if r.kind != 'flat' else v-r.c, rcol, rl, I)
                if r.kind != 'flat': M.g = 'H'; M.add(P-[0, 0, th], (0, 0, -1), np.c_[u_, v_], (120, 104, 86), WOOD, I[:, ::-1]); M.g = 'S'
            # rives et gouttières
            cs = np.array(g.exterior.coords)[:, :2]
            for a, d in zip(cs[:-1], cs[1:]):
                L = np.linalg.norm(d-a)
                if L < .05: continue
                n = np.array([(d-a)[1], -(d-a)[0], 0])/L; pts = [a, d]; va, vd = r.uv(a)[1], r.uv(d)[1]
                if r.kind == 'gable' and va*vd < -1e-6: pts = [a, a+(d-a)*(va/(va-vd)), d]
                up = .22 if r.kind == 'flat' else 0
                for s, e in zip(pts[:-1], pts[1:]):
                    zs, ze = float(r.z(s)), float(r.z(e))
                    M.quad([*s, zs-th], [*e, ze-th], [*e, ze+up], [*s, zs+up], n, rcol*.8 if r.kind != 'flat' else (190, 188, 182), WOOD if r.kind != 'flat' and not b.big else CONCRETE)
                    if up: M.quad([*e, ze], [*s, zs], [*s, zs+up], [*e, ze+up], -n, (170, 168, 162), CONCRETE)
                    if r.kind in ('gable', 'hip') and not b.light and L > 1.2 and abs(zs-ze) < .05:   # gouttière
                        M.g = 'H'; o = n[:2]*.11; zc = [152, 156, 158] if b.old else [226, 224, 218]
                        M.quad([*s, zs-.05], [*(s+o), zs-.05], [*(e+o), ze-.05], [*e, ze-.05], (0, 0, 1), np.array(zc)*.45, METAL)
                        M.quad([*(s+o), zs-.15], [*(e+o), ze-.15], [*(e+o), ze-.03], [*(s+o), zs-.03], n, zc, METAL); M.g = 'S'
        # faîtage
        if r.kind in ('gable', 'hip') and not b.light and not b.big:
            l = r.L if r.kind == 'gable' else max(r.L-r.W, 0); zr = r.e+r.r
            if l > .5:
                ln = LineString([r.c-r.a*(l+.2), r.c+r.a*(l+.2)]).intersection(unary_union(ro) if ro else p)
                for g in lines(ln):
                    a, d = np.array(g.coords[0]), np.array(g.coords[-1]); w = r.b*.13
                    for sg in (1, -1):
                        n = np.array([*(r.b*sg*.6), .8])
                        A, D = (a, d) if sg < 0 else (d, a)
                        M.quad([*(A+w*sg), zr-.05], [*(D+w*sg), zr-.05], [*D, zr+.09], [*A, zr+.09], n, rcol*.92, STONE if b.old else rl)
        # cheminées
        if b.use in ('Résidentiel', 'Commercial et services', 'Indifférencié') and not b.light and not b.big and r.kind != 'flat' and p.area > 32 and H > 3:
            for s, pr in ((1, q[6]), (-1, q[7])):
                if pr < (.62 if b.old else .42) and pi == 0:
                    cc = r.c+r.a*s*max(r.L-.55-(0 if r.kind == 'gable' else r.W*.8), 0)+r.b*(q[8]-.5)*r.W*.5
                    if not p.contains(Point(cc)): continue
                    zr = r.e+r.r; h = .75+q[9]*.6; col, ly = ((156, 112, 94), BRICK) if q[10] < .65 else (wc, PLASTER)
                    M.box(cc, r.b, .42 if b.old else .3, .24, float(r.z(cc))-.4, zr+h, col, ly); M.box(cc, r.b, .48 if b.old else .36, .3, zr+h, zr+h+.08, (178, 172, 160), CONCRETE)
                    M.g = 'H'
                    for k in (-.18, .18): M.box(cc+r.b*k, r.b, .09, .09, zr+h+.08, zr+h+.38, (176, 104, 78), STONE)
                    M.g = 'S'
        # --- murs
        cs = np.array(p.exterior.coords)[:, :2]; per = 0
        for a, d in zip(cs[:-1], cs[1:]):
            L = np.linalg.norm(d-a)
            if L < .04: continue
            t = (d-a)/L; n = np.array([t[1], -t[0]]); pts = [a, d]; (ua, va), (ud, vd) = r.uv(a), r.uv(d)
            cuts = []
            if r.kind in ('gable', 'hip') and va*vd < -1e-6: cuts.append(va/(va-vd))
            if r.kind == 'hip':
                for su in (1, -1):
                    for sv in (1, -1):   # arêtiers
                        fa = (r.W-sv*va)-(r.L-su*ua); fd = (r.W-sv*vd)-(r.L-su*ud)
                        if fa*fd < -1e-6: cuts.append(fa/(fa-fd))
            pts = [a]+[a+(d-a)*k for k in sorted(cuts)]+[d]
            for s, e in zip(pts[:-1], pts[1:]):
                us, ue = per+np.linalg.norm(s-a), per+np.linalg.norm(e-a); zs, ze = float(r.z(s))-.02, float(r.z(e))-.02
                M.quad([*s, base], [*e, base], [*e, ze], [*s, zs], [*n, 0], wc, wl, [(us, base-b.gz), (ue, base-b.gz), (ue, ze-b.gz), (us, zs-b.gz)])
            per += L
            if len(c2) == 1 or b.p.exterior.distance(Point((a+d)/2)) < .3:
                edges.append((a, d, L, t, n, r)); seg.append((*a, *d, base, min(float(r.z(a)), float(r.z(d)))))
    # --- ouvertures
    if b.nature in ('Serre',) or (b.light and b.p.area < 9): return
    roads = ctx['rtree']; rl_ = ctx['rlines']
    info = []
    for (a, d, L, t, n, r) in edges:
        if L < 1.5: continue
        k = max(2, int(L/.5)); s = (np.arange(k)+.5)*L/k; pt = a+t*s[:, None]+n*.55
        blk = np.zeros(k); pts = shapely.points(pt)
        ix, jx = others.query(pts, predicate='within')
        for i, j in zip(ix, jx):
            o = blist[j]
            if o is not b: blk[i] = max(blk[i], o.top-b.gz)
        for q2, r2 in c2:     # autre aile du même bâtiment
            blk[shapely.contains_xy(q2, pt[:, 0], pt[:, 1])] = 99
        mid = a+t*L/2+n*.6; dist = 99; face = 0
        k2 = roads.query_nearest(Point(mid), max_distance=45)
        if len(k2):
            l = rl_[k2[0]]; pp = l.interpolate(l.project(Point(mid))); v = np.array([pp.x, pp.y])-mid; dist = np.linalg.norm(v); face = float(v@n)/max(dist, .1)
        info.append((a, t, n, L, r, s, blk, dist, face))
    if not info: return
    street = [i for i in info if i[8] > .6 and i[7] < 30 and (i[6] < 1).sum()*.5 > 1.6]
    front = min(street, key=lambda i: i[7]-min(i[3], 10)*.4) if street else max(info, key=lambda i: (i[6] < 1).sum())
    eave = np.median([r.e for _, r in c2])-b.gz
    nf = max(1, int(round(eave/2.85))); 
    if b.fl and abs(b.fl-nf) <= 1: nf = max(1, int(b.fl))
    fh = eave/nf
    if fh < 2.15 and nf > 1: nf -= 1; fh = eave/nf
    church = b.nature == 'Eglise'; agri = b.use == 'Agricole'; annex = b.use in ('Annexe', 'Indifférencié') and not b.old or b.light
    shop = b.use == 'Commercial et services' and b.old
    def put(kind, i, s, z, w, h, col, off=0.0):
        x, y = i[0]+i[1]*s+i[2]*off; inst.append((K[kind], x, y, z, math.atan2(i[2][1], i[2][0]), w, h, *col))
    for ei, i in enumerate(info):
        a, t, n, L, r, s, blk, dist, face = i; isf = i is front; isst = face > .6 and dist < 14; e = rnd(b.id+str(ei), 16)
        gab = r.kind == 'gable' and abs(n@r.a) > .7
        def ok(x, w, z0, z1):
            m = np.abs(s-x) <= w/2+.3
            if x-w/2 < .25 or x+w/2 > L-.25 or not m.any(): return False
            pt = a+t*x; return blk[m].max() < z0+.15 and float(r.z(pt))-b.gz > z1+.22 and float(r.z(pt+t*w/2))-b.gz > z1+.1 and float(r.z(pt-t*w/2))-b.gz > z1+.1
        zg = b.gz
        if church:
            nb = int(L/4.2)
            for k in range(nb):
                x = (k+.5)*L/nb
                if eave > 4 and ok(x, 1.4, 1.8, min(eave-.6, 5.5)): put('win_church', i, x, zg+1.9, 1.3, min(eave-2.6, 4.0), (200, 190, 168))
            if isf and ok(L/2, 1.8, 0, 2.6): put('barn', i, L/2, zg, 1.8, 2.7, (96, 66, 46))
            continue
        if b.big or agri:
            if isf or (e[0] < .25 and L > 8):
                w = min(3.6, L-1); h = min(eave-.5, 3.6)
                if w > 1.8 and h > 1.8 and ok(L*.5, w, 0, h): put('barn' if agri or b.old else 'garage', i, L*.5, zg, w, h, doorc if agri else (206, 208, 206))
            if b.big and not agri and e[1] < .6:
                for k in range(int(L/6)):
                    x = (k+.5)*L/int(L/6)
                    if abs(x-L*.5) > 3 and ok(x, 1.8, 1.4, 2.5): put('win_mod', i, x, zg+1.4, 1.8, 1.1, (236, 236, 234))
            elif e[2] < .5 and ok(L*.2, .7, 1.5, 2.2): put('win_small', i, L*.2, zg+1.5, .7, .6, (120, 100, 80))
            continue
        if annex:
            if isf:
                if L > 3 and ok(L/2, 2.4, 0, 2.1): put('garage', i, L/2, zg, 2.4, min(2.1, eave-.3), SHUT_NEW[int(e[3]*5.99)])
                elif ok(L/2, .85, 0, 1.95): put('door_mod' if not b.light else 'barn', i, L/2, zg, .85, 1.95, doorc)
            elif e[4] < .3 and ok(L/2, .7, 1.2, 1.8): put('win_small', i, L/2, zg+1.2, .7, .6, (230, 230, 226))
            continue
        # habitations et commerces
        sp = (2.55 if shutc is not None else 2.1) if b.old else 3.3
        nb = max(1, int((L-.5)/sp)); xs = (np.arange(nb)+.5)*L/nb; used = set()
        dens = 1.0 if isf or isst else (.75 if not gab else (.34 if b.old else .5))
        if isf:
            if shop and L > 3.2:
                w = min(L-.8, 5.2)
                if ok(L/2, w, 0, 2.7) and fh > 2.5: put('shop', i, L/2, zg, w, 2.75, SHUT_OLD[int(e[5]*9.99)]); used |= {k for k, x in enumerate(xs) if abs(x-L/2) < w/2+.7}
            if len(used) == 0:
                k = int(e[6]*nb) if nb < 4 else nb//2; h = min(2.25, fh-.25)
                if not b.old and L > 6.5 and e[7] < .6:
                    kg = 0 if k else nb-1
                    if kg != k and ok(xs[kg], 2.4, 0, 2.1): put('garage', i, xs[kg], zg, 2.4, min(2.1, fh-.2), shutc); used.add(kg)
                if ok(xs[k], 1.0, 0, h-.1): put('door_old' if b.old else 'door_mod', i, xs[k], zg, 1.0, h, doorc); used.add(k)
        elif not gab and not isst and e[8] < .5:
            k = int(e[9]*nb)
            if ok(xs[k], .9, 0, 2.1) and fh > 2.3: put('door_old' if b.old else 'door_mod', i, xs[k], zg, .9, 2.1, doorc); used.add(k)
        for f in range(nf):
            z0 = zg+f*fh+(.95 if b.old or f else 1.0); h = min(1.5 if b.old else 1.2, fh-1.3); w = 1.0 if b.old else 1.25
            if f == nf-1 and b.old and nf > 2: h = min(h, 1.2)
            if h < .55: h = .6; w = .8
            for k, x in enumerate(xs):
                if f == 0 and k in used: continue
                if rnd(f'{b.id}{ei}{f if not isf else 0}{k}')[0] > dens: continue
                small = not (isf or isst) and e[10] < .3
                kd = 'win_small' if small or h <= .6 else ('win_old_sh' if q[11] < .78 else 'win_old') if b.old else ('win_mod_sh' if q[11] < .45 else 'win_mod')
                ww, hh = (.65, .75) if small else (w, h)
                if ok(x, ww*(2.05 if kd.endswith('sh') else 1), z0-zg, z0-zg+hh): put(kd, i, x, z0, ww, hh, shutc if kd != 'win_old' else (232, 226, 210))
                elif ok(x, ww, z0-zg, z0-zg+hh): put('win_old' if b.old else 'win_mod', i, x, z0, ww, hh, (232, 230, 224))
        # lucarnes / fenêtres de toit
        if not gab and r.kind == 'gable' and r.r > 2.2 and abs(n@r.b) > .9 and (isf or isst or e[11] < .5):
            nd = int(L/4.2)
            if nd and e[12] < (.45 if b.old else .6):
                for k in range(nd):
                    x = (k+.5)*L/nd; rr = r.r/r.W
                    dep = (.55 if b.old else 1.5)/rr; pt = a+t*x-n*dep; z = float(r.z(pt))
                    if not b.p.contains(Point(a+t*x-n*(dep+1.6))) or blk[np.argmin(abs(s-x))] > z-b.gz: continue
                    _, rcol = roof_style(b, r)
                    if b.old: put('dormer', i, x, z-.05, 1.0, 1.25, np.clip(rcol, 0, 255), -dep)
                    else: inst.append((K['velux'], pt[0], pt[1], z+.03, math.atan2(n[1], n[0]), .8, 1.0, int(np.degrees(math.atan(rr))), 0, 0))

# ------------------------------------------------------------------ OpenStreetMap
def read_osm():
    from pyproj import Transformer
    T = Transformer.from_crs(4326, 2154, always_xy=True); N, Wy = {}, {}
    for f in glob.glob(os.path.join(RAW, 'osm_*.xml')):
        for e in ET.parse(f).getroot():
            t = {x.get('k'): x.get('v') for x in e.findall('tag')}
            if e.tag == 'node': N[e.get('id')] = (float(e.get('lon')), float(e.get('lat')), t)
            elif e.tag == 'way': Wy[e.get('id')] = ([x.get('ref') for x in e.findall('nd')], t)
    ids = list(N); X, Y = T.transform([N[i][0] for i in ids], [N[i][1] for i in ids]); pos = {i: (x, y) for i, x, y in zip(ids, X, Y)}
    nodes = [(pos[i], N[i][2]) for i in ids if N[i][2]]
    ways = [([pos[r] for r in refs if r in pos], t) for refs, t in Wy.values() if t]
    return nodes, ways

# ------------------------------------------------------------------ routes, trottoirs, clôtures
PAVED = ('Route à 1 chaussée', 'Route à 2 chaussées', 'Rond-point', 'Bretelle', 'Type autoroutier')
def prep_roads(osm):
    rd = []
    for f in load('troncon_de_route'):
        p = f['properties']
        if p['fictif']: continue
        for l in lines(shape(f['geometry'])):
            c = np.array(l.coords); w = p['largeur_de_chaussee'] or (3.2 if p['nature'] in PAVED else 2.6)
            name = p['nom_voie_ban_gauche'] or p['nom_voie_ban_droite'] or ''
            rd.append(dict(l=LineString(c[:, :2]), c=c, w=float(w), nat=p['nature'], paved=p['nature'] in PAVED, urb=bool(p['urbain']), imp=int(p['importance'] or 6), lv=int(p['position_par_rapport_au_sol'] or 0), name=name, lanes=p['nombre_de_voies'] or 1))
    return rd

def drape(poly, tile, M, ground, dz, col, layer, cell=5.0, skirt=None, uvs=None, clip=None):
    """Pose un polygone sur le sol, découpé par la grille pour épouser le relief."""
    if poly.is_empty: return
    tile = np.asarray(tile, float); x0, y0, x1, y1 = poly.bounds; ix = np.arange(math.floor((x0-tile[0])/cell), math.floor((x1-tile[0])/cell)+1); iy = np.arange(math.floor((y0-tile[1])/cell), math.floor((y1-tile[1])/cell)+1)
    IX, IY = np.meshgrid(ix, iy); IX, IY = IX.ravel(), IY.ravel()
    bx = shapely.box(tile[0]+IX*cell, tile[1]+IY*cell, tile[0]+(IX+1)*cell, tile[1]+(IY+1)*cell)
    shapely.prepare(poly); full = shapely.contains(poly, bx); hit = shapely.intersects(poly, bx) & ~full
    for b in bx[full]:
        c = np.array(b.exterior.coords)[:4]; order = np.argsort(np.arctan2(c[:, 1]-c[:, 1].mean(), c[:, 0]-c[:, 0].mean())); c = c[order]
        M.add(np.c_[c, ground.z(c[:, 0], c[:, 1])+dz], (0, 0, 1), c-tile, col, layer, [0, 1, 2, 0, 2, 3])
    for g in shapely.intersection(poly, bx[hit]):
        for q in polys(g):
            if q.area < .003: continue
            v, I = tri2d(q)
            if len(I): M.add(np.c_[v, ground.z(v[:, 0], v[:, 1])+dz], (0, 0, 1), v-tile, col, layer, I)
    if skirt:
        lo, scol, sl = skirt[:3]; fl = skirt[3] if len(skirt) > 3 else 0      # fl : largeur de l'accotement en pente
        for r in lines(poly.boundary):
            c = np.array(shapely.segmentize(r, 5).coords)[:, :2]
            for a, d in zip(c[:-1], c[1:]):
                L = np.linalg.norm(d-a)
                if L < .02: continue
                m = (a+d)/2
                if clip and min(m[0]-clip[0], clip[2]-m[0], m[1]-clip[1], clip[3]-m[1]) < .02: continue
                t = (d-a)/L; n = np.array([t[1], -t[0]]);
                if poly.contains(Point(m+n*.03)): a, d, n = d, a, -n
                za, zd = float(ground.z(*a)), float(ground.z(*d))
                if fl:
                    a2, d2 = a+(n-t*.15)*fl, d+(n+t*.15)*fl; P = [[*a, za+dz], [*d, zd+dz], [*d2, float(ground.z(*d2))+lo], [*a2, float(ground.z(*a2))+lo]]; Q = np.array(P)
                    I = [0, 1, 2, 0, 2, 3] if (Q[1, 0]-Q[0, 0])*(Q[2, 1]-Q[0, 1])-(Q[1, 1]-Q[0, 1])*(Q[2, 0]-Q[0, 0]) > 0 else [0, 2, 1, 0, 3, 2]; M.add(P, (n[0]*.15, n[1]*.15, .98), Q[:, :2]-tile, scol, sl, I); continue
                M.quad([*a, za+lo], [*d, zd+lo], [*d, zd+dz], [*a, za+dz], [*n, 0], scol, sl)

def dashes(l, w, on, off, start=0):
    out = []; s = start
    while s < l.length:
        g = shapely.ops.substring(l, s, min(s+on, l.length)); s += on+off
        if g.length > .3: out.append(g.buffer(w/2, cap_style='flat'))
    return out

def fences(ground, blds, paved, roads, water, center):
    """Clôtures plausibles sur les limites de parcelles, toujours percées d'un passage."""
    btree = STRtree([b.p for b in blds]); par = [g for f in load('parcelle') for g in polys(flat(shape(f['geometry'])))]
    pubp = STRtree([shape(f['geometry']).centroid for f in load('zone_d_activite_ou_d_interet') if f['properties']['nature'] in ('Mairie', 'Culte chrétien', 'Eglise', 'Eglise ', 'Espace public', 'Poste', 'Square', 'Place', 'Halle', 'Marché', 'Office de tourisme', 'Salle de spectacle ou conférence', 'Divers public ou administratif') or (f['properties'].get('toponyme') or '').startswith(('Place', 'Église', 'Mairie', 'Square', 'Cinéma'))])
    keep = [g for g in par if g.area < 9000 and len(btree.query(g, predicate='intersects')) and not len(pubp.query(g, predicate='contains'))]
    u = unary_union([g.boundary.simplify(.15) for g in keep])
    u = shapely.ops.linemerge(u) if u.geom_type != 'LineString' else u
    homes = unary_union([b.p.buffer(38) for b in blds if not b.light])
    cut = unary_union([b.p for b in blds]).buffer(.35)
    ru = unary_union([r['l'].buffer(r['w']/2+.6) for r in roads if r['nat'] != 'Sentier'])
    pub = unary_union(par).buffer(.05)
    out = []
    for g in lines(u):
        q = rnd(g.wkb.hex()[:80], 12)
        g = g.intersection(homes).difference(cut).difference(ru).difference(paved).difference(water)
        for l in lines(shapely.ops.linemerge(g) if g.geom_type.startswith('Multi') else g):
            if l.length < 1.6: continue
            m = l.interpolate(.5, normalized=True); front = not pub.contains(m.buffer(1.2)); old = center.contains(m)
            gap = 2.8 if front else 1.3
            if l.length > gap+1.2:
                s = l.length*(.3+.4*q[0]); segs = [shapely.ops.substring(l, 0, s-gap/2), shapely.ops.substring(l, s+gap/2, l.length)]
            else: segs = []         # trop court : reste ouvert
            kind = (('stone' if q[1] < .8 else 'hedge') if old else (('low' if q[1] < .5 else 'hedge' if q[1] < .85 else 'stone') if front else ('wire' if q[1] < .45 else 'hedge' if q[1] < .82 else 'panel')))
            out += [(x, kind, q, front) for x in segs if x.length > .4]
    return out

def build_fence(l, kind, q, front, M, seg, ground):
    c = np.array(shapely.segmentize(l, 6).coords)[:, :2]
    for a, d in zip(c[:-1], c[1:]):
        L = np.linalg.norm(d-a)
        if L < .15: continue
        t = (d-a)/L; m = (a+d)/2; M.g, M.at = 'S', m; za, zd = float(ground.z(*a)), float(ground.z(*d)); z = min(za, zd)
        if kind == 'stone':
            h = 1.7+q[2]*.7; col = np.array((206, 190, 160))+q[3]*14
            M.box(m, t, L/2+.02, .17, z-.4, z+h, col, RUBBLE if q[4] < .7 else AGED, top=False); M.box(m, t, L/2+.05, .24, z+h, z+h+.09, (168, 112, 88) if q[5] < .6 else (190, 184, 170), TILE_OLD if q[5] < .6 else CONCRETE)
        elif kind == 'low':
            M.box(m, t, L/2, .1, z-.4, z+.75, NEW[int(q[2]*6.99)], PLASTER, top=False); M.box(m, t, L/2, .14, z+.75, z+.81, (196, 190, 178), CONCRETE); h = 1.45
            col = (238, 238, 234) if q[3] < .5 else (84, 100, 88) if q[3] < .8 else (120, 88, 62)
            M.g = 'B'; M.quad([*a, z+.86], [*d, z+.86], [*d, z+1.46], [*a, z+1.46], [-t[1], t[0], 0], col, PICKET, [(0, 0), (L, 0), (L, .6), (0, .6)]); M.g = 'H'
            for k in np.arange(.12, L, .24): M.box(a+t*k, t, .045, .014, z+.86, z+1.42+.08*math.sin(k*1.9), col, METAL if q[3] < .8 else WOOD)
            for hz in (.95, 1.3): M.box(m, t, L/2, .02, z+hz, z+hz+.05, col, METAL)
        elif kind == 'panel':
            h = 1.75; M.box(m, t, L/2, .03, z-.2, z+h, [(150, 128, 104), (188, 186, 180), (120, 126, 126)][int(q[2]*2.99)], WOOD if q[2] < .7 else CONCRETE); M.box(a, t, .05, .05, z-.2, z+h+.05, (140, 134, 126), CONCRETE)
        elif kind == 'wire':
            h = 1.5; n = [-t[1], t[0], 0]
            M.g = 'W'; M.quad([*a, za-.02], [*d, zd-.02], [*d, zd+h], [*a, za+h], n, (92, 116, 92), WIRE); M.g = 'H'
            for k in np.arange(0, L, 2.4): M.box(a+t*k, t, .022, .022, z-.2, z+h+.04, (92, 116, 92), METAL)
        else:
            h = 1.35+q[2]*.75; hw = .32+q[3]*.14; k = max(1, int(L/1.2)); P = []; col = np.array((104, 122, 66))*(.82+.36*q[4])
            n = np.array([-t[1], t[0]]); r = np.random.default_rng(int(q[5]*1e6)); M.g = 'L'
            for s in (1, -1): p, o = (d, a) if s > 0 else (a, d); w = n*s*hw; M.quad([*(p+w), z-.25], [*(o+w), z-.25], [*(o+w*.86), z+h*.94], [*(p+w*.86), z+h*.94], [*(n*s*.95), .3], col*.96, HEDGE)
            w = n*hw*.86; M.quad([*(a-w), z+h*.94], [*(d-w), z+h*.94], [*(d+w), z+h*.94], [*(a+w), z+h*.94], (0, 0, 1), col, HEDGE); M.g = 'H'
            for s in (1, -1):
                xs = np.linspace(0, L, k+1); prof = [(1.0, -.25), (1.12, h*.45), (.92, h*.9), (0, h+.04)]
                G2 = np.array([[np.r_[a+t*x+n*s*hw*w*(1+(r.random()-.5)*.22), z+zz+(r.random()-.5)*.1] for x in xs] for w, zz in prof])
                for i in range(3):
                    for j in range(k):
                        p0, p1, p2, p3 = G2[i, j], G2[i, j+1], G2[i+1, j+1], G2[i+1, j]
                        if s > 0: p0, p1, p2, p3 = p1, p0, p3, p2
                        nn = np.cross(p1-p0, p3-p0); nn /= max(np.linalg.norm(nn), 1e-6)
                        nn = nn*.6+np.array([*(n*s*[.8, .8, .4][i]), [.0, .3, 1][i]])*.4; nn /= np.linalg.norm(nn)
                        u0, u1 = xs[j], xs[j+1]; uv = [(u0, i*.7), (u1, i*.7), (u1, i*.7+.7), (u0, i*.7+.7)]
                        M.add([p0, p1, p2, p3], nn, uv, col, HEDGE, [0, 1, 2, 0, 2, 3])
                e0 = G2[:, 0] if s > 0 else G2[:, -1]
        M.g, M.at = 'S', None; seg.append((*a, *d, z-.4, z+h))

# ------------------------------------------------------------------ arbres
def trees(ground, blds, water, bridges):
    t = time.time(); s = 2; mns = np.asarray(R.mns()); zg = ndi.zoom(ground.mnt, 2, order=1, grid_mode=True, mode='nearest')
    chm = np.where(np.isfinite(mns), mns-zg, 0).astype(np.float32); del zg
    bm = ndi.binary_dilation(R.burn([b.p for b in blds]+bridges, 2), iterations=2) | R.burn([zone().buffer(40).symmetric_difference(box(*B))], 2)
    chm[bm] = 0; chm[(chm < 2.2) | (chm > 45)] = 0; chm = ndi.gaussian_filter(chm, 1.4)
    wm = np.repeat(np.repeat(ground.wmask, 2, 0), 2, 1); chm[ndi.binary_erosion(wm, iterations=6)] = 0; del wm
    pts = np.zeros(chm.shape, bool)
    for lo, hi, r in ((2.0, 5, 4), (5, 10, 6), (10, 16, 8), (16, 24, 11), (24, 50, 14)):
        mx = ndi.maximum_filter(chm, size=2*r+1); pts |= (chm == mx) & (chm > lo) & (chm <= hi)
    i, j = np.nonzero(pts); h = chm[i, j]*1.06; x = B[0]+(j+.5)/s; y = B[3]-(i+.5)/s
    pop = STRtree([g for f in load('zone_de_vegetation') if f['properties']['nature'] == 'Peupleraie' for g in polys(flat(shape(f['geometry'])))])
    P = shapely.points(np.c_[x, y]); ip = np.zeros(len(x), bool); ip[pop.query(P, predicate='within')[0]] = True
    r = np.random.default_rng(7).random(len(x)); ty = np.where(h < 3.6, 3, np.where(ip | ((h > 17) & (r < .22)), 2, np.where(r < .55, 0, 1)))
    ty = np.where((h > 6) & (r > .965), 4, ty)
    rad = np.where(ty == 2, .10*h+.9, np.where(ty == 3, h*.42, np.where(ty == 4, h*.2+.4, .2*h+1.0))); rad = np.clip(rad, .7, 6.2)
    print('arbres', len(x), 'types', np.bincount(ty), '%.0f s' % (time.time()-t)); return np.c_[x, y, ground.z(x, y), h, rad, ty]

# ------------------------------------------------------------------ écriture
def write_tile(path, meta, arrays):
    """En-tête JSON + tableaux binaires alignés sur 4 octets, le tout compressé en gzip."""
    blob = b''; sec = {}
    for k, a in arrays.items():
        a = np.ascontiguousarray(a); sec[k] = [str(a.dtype), list(a.shape), len(blob)]; b = a.tobytes(); blob += b+b'\0'*(-len(b) % 4)
    h = json.dumps(dict(meta, s=sec), separators=(',', ':')).encode(); h += b' '*(-(len(h)+4) % 4)
    with open(path, 'wb') as f: f.write(gzip.compress(struct.pack('<I', len(h))+h+blob, 7, mtime=0))
CARC = [(236, 236, 236), (222, 222, 220), (52, 56, 60), (30, 32, 36), (150, 154, 158), (176, 180, 184), (40, 62, 104), (126, 24, 28), (96, 104, 96), (196, 186, 164)]
Q = 200.  # précision 5 mm
GROUPS = dict(S=0, L=1, R=5, H=6, W=10, B=11)     # H, L et B : un bloc par quart de tuile
def pack_mesh(M, cx, cy):
    if not M.n: return {}
    key = np.repeat([GROUPS[g]+((x > cx)+2*(y > cy) if g in 'HLB' else 0) for g, x, y, _ in M.T], [t[3] for t in M.T]); od = np.argsort(key, kind='stable'); gr = np.r_[0, np.cumsum(np.bincount(key, minlength=15))]*3
    P, N, U, C, I = map(np.concatenate, (M.P, M.N, M.U, M.C, M.I))
    P = np.c_[P[:, 0]-cx, P[:, 2]-H0, -(P[:, 1]-cy)]; N = np.c_[N[:, 0], N[:, 2], -N[:, 1]]; N = N/np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6)
    A = np.c_[np.clip(np.round(P*Q), -32767, 32767)].astype(np.int16); Nn = np.c_[np.round(N*127), np.zeros(len(N))].astype(np.int8); Uu = np.round(U*50).astype(np.int64)
    Uu = ((Uu+32768) % 65536-32768).astype(np.int16)
    full = np.concatenate([A.view(np.uint8).reshape(len(A), 6), Nn.view(np.uint8), Uu.view(np.uint8).reshape(len(A), 4), C], 1); u, inv = np.unique(full, axis=0, return_inverse=True)
    # triangles par groupe, sommets dans l'ordre d'usage (meilleure compression et cache de sommets)
    I = inv.ravel()[I.astype(np.int64).reshape(-1, 3)[od].ravel()]; first = np.full(len(u), len(I)); np.minimum.at(first, I, np.arange(len(I))); od = np.argsort(first); rank = np.empty(len(u), int); rank[od] = np.arange(len(u)); u = u[od]
    I = rank[I]
    return dict(gr=gr.astype(np.uint32), p=u[:, :6].copy().view(np.int16).reshape(-1, 3), n=u[:, 6:10].copy().view(np.int8), u=u[:, 10:14].copy().view(np.int16).reshape(-1, 2), c=u[:, 14:18].copy(), i=I.astype(np.uint16 if len(u) < 65536 else np.uint32))

# ------------------------------------------------------------------ assemblage
def cached(name, deps, fn):
    """Résultat gardé dans work/cache tant que le code dont il dépend ne change pas."""
    import pickle, inspect
    k = hashlib.md5('v2'.join(inspect.getsource(d) if callable(d) else str(d) for d in deps).encode()).hexdigest()[:12]
    d = os.path.join(WORK, 'cache'); os.makedirs(d, exist_ok=True); f = f'{d}/{name}_{k}.pkl'; t = time.time()
    if os.path.exists(f):
        with open(f, 'rb') as h: return pickle.load(h)
    r = fn()
    for o in glob.glob(f'{d}/{name}_*.pkl'): os.remove(o)
    with open(f, 'wb') as h: pickle.dump(r, h, protocol=5)
    print(name, 'calculé en %.0f s' % (time.time()-t), flush=True); return r

def prep_all(args):
    global _P; gr, ctr, sub = args; ortho = R.mosaic('ortho', 'jpg', 500, 2500, np.uint8, 3); return prep_buildings(gr, ctr, ortho, sub)

def loc(pts): return Polygon([(E0+x, N0+y) for x, y in pts])
def centers():
    return unary_union([loc([(-430, 360), (-400, 180), (-345, 60), (-200, -25), (20, -70), (115, 10), (105, 120), (0, 225), (-180, 345), (-330, 410)]),
                        Point(E0-880, N0-500).buffer(230), Point(E0+60, N0+600).buffer(170)])

def deck_line(r, ground):
    """Profil en long d'un pont : altitudes IGN, raccordées au sol aux extrémités."""
    c = r['c'].copy(); d = np.r_[0, np.cumsum(np.hypot(*np.diff(c[:, :2], axis=0).T))]; return c, d

def prep():
    G_ = globals(); t0 = time.time()
    water = [g for f in load('surface_hydrographique') if f['properties'].get('persistance') == 'Permanent' for g in polys(flat(shape(f['geometry'])).intersection(box(*B)))]
    import multiprocessing as mp
    gr = cached('sol', [Ground], lambda: Ground(water)); ctr = centers(); shapely.prepare(ctr); R.mosaic('ortho', 'jpg', 500, 2500, np.uint8, 3); R.mns()
    def allb():
        with mp.get_context('fork').Pool(4) as p: return [b for l in p.map(prep_all, [(gr, ctr, k) for k in range(4)]) for b in l]
    bl = cached('batiments', [Ground, Roof, decompose, frame, fit_roof, prep_buildings, centers], allb); print(len(bl), 'corps de bâtiments, %.0f s' % (time.time()-t0), flush=True)
    nodes, ways = read_osm(); rd = prep_roads(None)
    bld_u = unary_union([b.p for b in bl])
    def voirie():
        flatrd = [r for r in rd if r['paved'] and r['lv'] == 0]
        Ru = unary_union([r['l'].buffer(r['w']/2, join_style='round') for r in flatrd])
        park = [Polygon(c) for c, t in ways if t.get('amenity') == 'parking' and len(c) > 3 and c[0] == c[-1]]
        Pk = unary_union([p.buffer(0) for p in park]).difference(bld_u.buffer(.05)).difference(Ru)
        RP = Ru.difference(bld_u.buffer(.02))
        par = unary_union([g for f in load('parcelle') for g in polys(flat(shape(f['geometry'])))])
        urb = [r for r in flatrd if r['urb'] and r['imp'] <= 5]
        Sz = unary_union([r['l'].buffer(r['w']/2+(2.6 if ctr.contains(r['l'].centroid) else 1.7), cap_style='flat') for r in urb])
        SW = Sz.difference(Ru.buffer(.01)).difference(bld_u.buffer(.02)).difference(Pk).difference(par.buffer(-.4)).difference(unary_union(water))
        SW = SW.buffer(-.3).buffer(.3, join_style='mitre'); SW = unary_union([g for g in polys(SW) if g.area > 3])
        return Ru, Pk, RP, SW
    Ru, Pk, RP, SW = cached('voirie', [prep_roads, prep_buildings, centers, voirie], voirie)
    print('voirie %.0f s' % (time.time()-t0))
    fc = cached('clotures', [fences, voirie, prep_buildings], lambda: fences(gr, bl, unary_union([RP, SW, Pk]), rd, unary_union(water), ctr)); print(len(fc), 'clôtures %.0f s' % (time.time()-t0))
    bridges = [r for r in rd if r['lv'] > 0 and r['l'].length > 6]
    T = cached('arbres', [trees, Ground, prep_buildings], lambda: trees(gr, bl, water, [r['l'].buffer(r['w']/2+2) for r in bridges]))
    paved = unary_union([RP, SW, Pk]); T = T[~shapely.contains_xy(RP.buffer(.3), T[:, 0], T[:, 1])]
    # sol abaissé sous les surfaces rapportées
    X, Y = np.meshgrid(B[0]+np.arange(gr.nx)*G, B[1]+np.arange(gr.ny)*G); shapely.prepare(paved); low = shapely.contains_xy(paved, X, Y)
    G_.update(gr=gr, bl=bl, rd=rd, ways=ways, nodes=nodes, water=water, RP=RP, SW=SW, Pk=Pk, paved=paved, fc=fc, T=T, low=low, bridges=bridges, ctr=ctr, bld_u=bld_u,
              ctx=dict(btree=STRtree([b.p for b in bl]), blist=bl, rtree=STRtree([r['l'] for r in rd if r['nat'] not in ('Sentier', 'Chemin')]), rlines=[r['l'] for r in rd if r['nat'] not in ('Sentier', 'Chemin')]))
    street(); print('préparé en %.0f s' % (time.time()-t0))

def street():
    """Mobilier urbain, marquages et panneaux."""
    G_ = globals(); marks, props = [], []; rt = STRtree([r['l'] for r in rd]); zebra = []
    for g in polys(unary_union([r['l'].buffer(r['w']/2) for r in rd if r['nat'] == 'Rond-point'])):      # liseré blanc autour de l'îlot des ronds-points
        marks += [Polygon(h).buffer(.38).difference(Polygon(h).buffer(.2)) for h in g.interiors if Polygon(h).area > 8]
    for r in rd:
        if not r['paved'] or r['lv'] or r['nat'] == 'Rond-point' or r['l'].length < 14: continue
        l = r['l']; c = shapely.ops.substring(l, 4, l.length-4) if l.length > 20 else l
        if r['w'] >= 5.5 and r['lanes'] >= 2 and r['imp'] <= 4: marks += dashes(c, .12, 3, 10 if not r['urb'] else 4)
        if not r['urb'] and r['w'] >= 5.5:
            for s in (1, -1): marks += dashes(c.offset_curve(s*(r['w']/2-.3)), .15, 20, 6)
        if r['urb'] and r['imp'] <= 5:
            old = ctr.contains(l.centroid); s = 12.; k = 0; side = 1 if rnd(l.wkb.hex()[:60])[0] < .5 else -1
            while s < l.length-6:
                p, p2 = l.interpolate(s), l.interpolate(s+.5); d = np.array([p2.x-p.x, p2.y-p.y])/.5; n = np.array([-d[1], d[0]])*side
                q = np.array([p.x, p.y])+n*(r['w']/2+.75)
                if not bld_u.contains(Point(q).buffer(.35)) and not RP.contains(Point(q)) and bld_u.distance(Point(q)) > .3: props.append(('lamp_old' if old else 'lamp', *q, math.atan2(-n[1], -n[0])))
                s += 29
    for (x, y), t in nodes:
        P = Point(x, y); hw = t.get('highway'); k = rt.nearest(P); r = rd[k]; l = r['l']; near = l.distance(P) < 3
        if hw == 'crossing' and near and r['paved'] and t.get('crossing') != 'unmarked' and t.get('crossing:markings') != 'no':
            s = l.project(P); a, b = l.interpolate(max(0, s-1)), l.interpolate(min(l.length, s+1)); d = np.array([b.x-a.x, b.y-a.y]); d /= max(np.linalg.norm(d), 1e-6); n = np.array([-d[1], d[0]]); c = np.array([l.interpolate(s).x, l.interpolate(s).y])
            w = r['w']
            for o in np.arange(-w/2+.45, w/2-.2, 1.0): q = c+n*o; zebra.append(Polygon([q-d*1.35-n*.25, q+d*1.35-n*.25, q+d*1.35+n*.25, q-d*1.35+n*.25]))
        if hw in ('stop', 'give_way') and near:
            s = l.project(P); a, b = l.interpolate(max(0, s-1)), l.interpolate(min(l.length, s+1)); d = np.array([b.x-a.x, b.y-a.y]); d /= max(np.linalg.norm(d), 1e-6)
            if s < l.length/2: d = -d          # sens de circulation vers l'intersection la plus proche
            q = np.array([x, y])+np.array([d[1], -d[0]])*(r['w']/2+.7); props.append(('sign_stop' if hw == 'stop' else 'sign_yield', *q, math.atan2(-d[1], -d[0])))
        if t.get('power') == 'pole': props.append(('pole', x, y, rnd(x)[0]*3))
        if t.get('amenity') == 'bench': props.append(('bench', x, y, math.radians(90-float(t['direction'])) if t.get('direction', 'x').isdigit() else 0))
        if t.get('amenity') == 'waste_basket': props.append(('bin', x, y, 0))
        if t.get('barrier') == 'bollard': props.append(('bollard', x, y, 0))
    # voitures garées : parkings puis bords de rue (positions inventées)
    zu = unary_union(zebra).buffer(2) if zebra else Polygon(); ru = unary_union([r['l'].buffer(r['w']/2) for r in rd if r['paved']])
    crect = lambda x, y, a, l=4.3, w=1.9: Polygon([(x+math.cos(a)*u-math.sin(a)*v, y+math.sin(a)*u+math.cos(a)*v) for u, v in ((-l/2, -w/2), (l/2, -w/2), (l/2, w/2), (-l/2, w/2))])
    for g in polys(Pk):
        if g.area < 90: continue
        R4 = np.array(g.minimum_rotated_rectangle.exterior.coords)[:4]; e1, e2 = R4[1]-R4[0], R4[3]-R4[0]
        if np.linalg.norm(e1) < np.linalg.norm(e2): e1, e2 = e2, e1
        L1, L2 = np.linalg.norm(e1), np.linalg.norm(e2); e1, e2 = e1/L1, e2/L2; o = 2.7; rows = []
        while o < L2-2: rows.append(o); o += 10.8 if len(rows) % 2 else 5.1
        for ri, o in enumerate(rows):
            for u in np.arange(1.6, L1-1.4, 2.6):
                q = R4[0]+e1*u+e2*o; h = rnd(f'{q[0]:.1f}{q[1]:.1f}')
                if h[0] < .42 and g.buffer(.3).contains(crect(*q, math.atan2(e2[1], e2[0]))): props.append(('car', *q, math.atan2(e2[1], e2[0])+(math.pi if h[1] < .6 else 0)))
    for r in rd:
        if not r['paved'] or r['lv'] or not r['urb'] or r['w'] < 5 or r['imp'] < 3 or r['l'].length < 40: continue
        l = r['l']; sd = 1 if rnd(l.wkb.hex()[:70])[1] < .5 else -1
        for u in np.arange(12, l.length-12, 6.2):
            p, p2 = l.interpolate(u), l.interpolate(u+.5); d = np.array([p2.x-p.x, p2.y-p.y])/.5; q = np.array([p.x, p.y])+np.array([-d[1], d[0]])*sd*(r['w']/2-.95); h = rnd(f'{q[0]:.1f}{q[1]:.1f}')
            a = math.atan2(d[1], d[0])
            if h[0] < .2 and not zu.contains(Point(q)) and not bld_u.intersects(crect(*q, a)): props.append(('car', *q, a+(math.pi if sd > 0 else 0)))
    G_.update(marks=marks, zebra=zebra, props=props, mtree=STRtree(marks), ztree=STRtree(zebra), FL=public())

def bridge_mesh(r, M, seg):
    c = r['c']; w = r['w']/2; pv = r['paved']; hw = w+(1.35 if pv else .3); wat = unary_union(water)
    for a, d in zip(c[:-1], c[1:]):
        L = np.linalg.norm((d-a)[:2])
        if L < .1: continue
        k = max(1, int(L/8)); t = (d-a)[:2]/L; n = np.array([-t[1], t[0]])
        for i in range(k):
            A, D = a+(d-a)*i/k, a+(d-a)*(i+1)/k; up = np.array([0, 0, 1])
            f = lambda q, o, dz: [*(q[:2]+n*o), q[2]+dz]
            M.quad(f(A, -w, .03), f(D, -w, .03), f(D, w, .03), f(A, w, .03), up, (134, 132, 129), ASPHALT if pv else GRAVEL)
            for s in (1, -1):
                lo, hi = (w, hw) if s > 0 else (-hw, -w)
                if pv:
                    M.quad(f(A, lo, .17), f(D, lo, .17), f(D, hi, .17), f(A, hi, .17), up, (160, 156, 150), ASPHALT)
                    q = [f(A, s*w, .0), f(D, s*w, .0), f(D, s*w, .17), f(A, s*w, .17)]; M.quad(*(q if s > 0 else [q[1], q[0], q[3], q[2]]), [*(-n*s), 0], (184, 180, 172), CONCRETE)
                q = [f(A, s*hw, -1.25), f(D, s*hw, -1.25), f(D, s*hw, .22), f(A, s*hw, .22)]; M.quad(*(q if s < 0 else [q[1], q[0], q[3], q[2]]), [*(n*s), 0], (196, 192, 182), CONCRETE)
                Lk = L/k; mid = (A+D)/2
                for hz in (.55, .8, 1.08): M.box(mid[:2]+n*s*(hw-.08), t, Lk/2, .025, mid[2]+hz-.02, mid[2]+hz+.03, (92, 110, 104), METAL)
                for u in np.arange(0, Lk, 2.0): z = A[2]+(D[2]-A[2])*u/Lk; M.box(A[:2]+t*u+n*s*(hw-.08), t, .035, .035, z+.1, z+1.1, (92, 110, 104), METAL)
                seg.append((*(A[:2]+n*s*(hw-.1)), *(D[:2]+n*s*(hw-.1)), mid[2]-.2, mid[2]+1.1))
            M.quad(f(A, hw, -1.25), f(D, hw, -1.25), f(D, -hw, -1.25), f(A, -hw, -1.25), -up, (150, 146, 138), CONCRETE)
    if pv and r['l'].length > 40:
        for s in np.arange(18, r['l'].length-10, 32):
            p = r['l'].interpolate(s); q = r['l'].interpolate(s+1); t = np.array([q.x-p.x, q.y-p.y]); t /= np.linalg.norm(t); z = np.interp(s, deck_line(r, gr)[1], c[:, 2])
            M.box((p.x, p.y), t, .9, hw-.2, float(gr.z(p.x, p.y))-1.5, z-1.2, (198, 192, 178), STONE)

def tile(key):
    ti, tj = key; x0, y0 = E0+ti*TILE, N0+tj*TILE; bx = box(x0, y0, x0+TILE, y0+TILE); cx, cy = x0+TILE/2, y0+TILE/2; o = (x0, y0); clip = (x0, y0, x0+TILE, y0+TILE)
    M, inst, seg = Mesh(), [], []
    for b in bl:
        c = b.p.centroid
        if x0 <= c.x < x0+TILE and y0 <= c.y < y0+TILE: build_building(b, M, inst, seg, ctx)
    nb = M.n
    M.g = 'R'; rp = RP.intersection(bx); drape(rp, o, M, gr, .03, (134, 132, 129), ASPHALT, cell=G, skirt=(-.05, (138, 134, 124), GRAVEL, .5), clip=clip)
    drape(Pk.intersection(bx), o, M, gr, .03, (140, 138, 135), ASPHALT, cell=G, skirt=(-.05, (138, 134, 124), GRAVEL, .4), clip=clip)
    sw = SW.intersection(bx); curb = sw.intersection(RP.buffer(.16)); drape(sw.difference(curb), o, M, gr, .12, (158, 154, 148), ASPHALT, cell=G, skirt=(-.3, (178, 174, 166), CONCRETE), clip=clip)
    drape(curb, o, M, gr, .125, (190, 186, 178), CONCRETE, cell=G, skirt=(-.3, (186, 182, 174), CONCRETE), clip=clip)
    for g in marks_in(mtree, marks, bx): drape(g, o, M, gr, .045, (232, 232, 228), ASPHALT)
    for g in marks_in(ztree, zebra, bx): drape(g, o, M, gr, .045, (236, 236, 232), ASPHALT)
    M.g = 'S'
    for r in bridges:
        c = r['l'].centroid
        if bx.contains(c): bridge_mesh(r, M, seg)
    for l, kind, q, front in fc:
        c = l.interpolate(.5, normalized=True)
        if x0 <= c.x < x0+TILE and y0 <= c.y < y0+TILE: build_fence(l, kind, q, front, M, seg, gr)
    for k, x, y, a in props:
        if x0 <= x < x0+TILE and y0 <= y < y0+TILE: inst.append((K[k], x, y, float(gr.z(x, y))+(.14 if k in ('lamp', 'lamp_old', 'bench', 'bin') else 0), a, 1, 1, *(CARC[int(rnd(x)[2]*len(CARC)*.999)] if k == 'car' else (128, 128, 128))))
        if k == 'car' and x0 <= x < x0+TILE and y0 <= y < y0+TILE:
            t_, n_, c_ = np.array([math.cos(a), math.sin(a)]), np.array([-math.sin(a), math.cos(a)]), np.array([x, y]); Z = float(gr.z(x, y)); Rq = [c_+t_*u+n_*v for u, v in ((-2, -.85), (2, -.85), (2, .85), (-2, .85))]
            for u_, v_ in zip(Rq, Rq[1:]+Rq[:1]): seg.append((*u_, *v_, Z-.3, Z+1.4))
    if x0 <= E0-359.5 < x0+TILE and y0 <= N0+354 < y0+TILE: landmarks.peniche(M, inst, K, float(R.sample(gr.level, 1, np.array([E0-359.5]), np.array([N0+356]))[0]))
    for q, nn, z, n, fl in FL:
        if fl and x0 <= q[0] < x0+TILE and y0 <= q[1] < y0+TILE: landmarks.drapeaux(M, inst, K, q[0]+nn[0]*.05, q[1]+nn[1]*.05, math.degrees(math.atan2(nn[1], nn[0])), z+1.25)
    # eau : surface plane par petites cellules
    W = Mesh()
    for g in water:
        q = g.buffer(.6).intersection(bx)
        if q.is_empty: continue
        for h in shapely.intersection(q, [box(x0+i*50, y0+j*50, x0+(i+1)*50, y0+(j+1)*50) for i in range(5) for j in range(5)]):
            for p in polys(h):
                if p.area > .05: v, I = tri2d(p); W.add(np.c_[v, np.maximum(R.sample(gr.level, 1, v[:, 0], v[:, 1]), 40)], (0, 0, 1), v-o, (0, 0, 0), 0, I)
    i0, j0 = int(round((x0-B[0])/G)), int(round((y0-B[1])/G)); g = gr.g[j0:j0+NG, i0:i0+NG].copy(); lw = low[j0:j0+NG, i0:i0+NG]
    for r in bridges:      # le terrain ne doit pas dépasser du tablier des ponts
        d_ = r['l'].buffer(r['w']/2+(1.35 if r['paved'] else .3)+1.2, cap_style='flat')
        if not d_.intersects(bx): continue
        X, Y = np.meshgrid(x0+np.arange(NG)*G, y0+np.arange(NG)*G); m = shapely.contains_xy(d_, X, Y); c = r['c']; S = np.r_[0, np.cumsum(np.hypot(*np.diff(c[:, :2], axis=0).T))]
        if m.any(): t_ = shapely.line_locate_point(LineString(c[:, :2]), shapely.points(X[m], Y[m])); dz = np.interp(t_, S, c[:, 2]); g[m] = np.where(g[m] < dz+2.5, np.minimum(g[m], dz-.35), g[m])
    A = dict(h=np.round((g-H0+100)*200).astype(np.uint16), low=lw.astype(np.uint8)); A.update(pack_mesh(M, cx, cy))
    w = pack_mesh(W, cx, cy)
    if w: A['wp'], A['wi'] = w['p'], w['i']
    P = lambda x, y, z: np.round(np.c_[x-cx, z-H0, -(y-cy)]*Q).astype(np.int16)
    if inst:
        a = np.array([i[:7] for i in inst], float); col = np.clip(np.array([i[7:10] for i in inst], float), 0, 255)
        A['ip'] = P(a[:, 1], a[:, 2], a[:, 3]); A['ir'] = np.c_[np.round((a[:, 4] % (2*np.pi))/(2*np.pi)*65535) % 65536, a[:, 5]*100, a[:, 6]*100].astype(np.uint16); A['ic'] = np.c_[a[:, 0], col].astype(np.uint8)
    im = Image.new('L', (250, 250)); dr = ImageDraw.Draw(im)      # emprise des bâtiments à 1 m : évite d'arriver dans une maison
    for b in bl:
        if b.p.intersects(bx): dr.polygon([(px-x0, y0+TILE-py) for px, py, *_ in b.p.exterior.coords], fill=255)
    if im.getbbox(): A['bm'] = np.packbits(np.array(im).ravel() > 0)
    t = T[(T[:, 0] >= x0) & (T[:, 0] < x0+TILE) & (T[:, 1] >= y0) & (T[:, 1] < y0+TILE)]
    if len(t): A['tp'] = P(t[:, 0], t[:, 1], t[:, 2]); A['tr'] = np.c_[t[:, 5], np.clip(t[:, 4]*25, 0, 255), np.clip(t[:, 3]*5, 0, 255), (t[:, 0]*37 % 1)*255].astype(np.uint8)
    if seg:
        s = np.array(seg); A['sg'] = np.round(np.c_[s[:, 0]-cx, -(s[:, 1]-cy), s[:, 2]-cx, -(s[:, 3]-cy), s[:, 4]-H0, s[:, 5]-H0]*100).astype(np.int16)
    write_tile(f'{OUT}/{ti}_{tj}.bin', {}, A); return key, M.n, sum(len(i)//1 for i in M.I)//3, len(inst), len(t), os.path.getsize(f'{OUT}/{ti}_{tj}.bin'), nb
def marks_in(tree, arr, bx): return [arr[i] for i in tree.query(bx) if bx.contains(arr[i].centroid)]

def tiles():
    Z = zone(); nx, ny = int(R.W/TILE), int(R.H/TILE); i0, j0 = int(round((B[0]-E0)/TILE)), int(round((B[1]-N0)/TILE))
    return [(i0+i, j0+j) for i in range(nx) for j in range(ny) if Z.intersects(box(B[0]+i*TILE, B[1]+j*TILE, B[0]+(i+1)*TILE, B[1]+(j+1)*TILE))]

ACC = {'Eugene': 'Eugène', 'Chateau': 'Château', 'Cite': 'Cité', "l'Eglise": "l'Église", 'General': 'Général', "l'Ile": "l'Île", 'Residence': 'Résidence', 'Emile': 'Émile', 'Gheon': 'Ghéon', 'Monte a Regret': 'Monte à Regret', 'Sainte Genevieve': 'Sainte-Geneviève', "l'Echelle": "l'Échelle", "l'Epinée": "l'Épinée", "l'Etang": "l'Étang", 'Hopital': 'Hôpital', 'Etangs': 'Étangs', 'Maraichers': 'Maraîchers', 'Patures': 'Pâtures', 'du Pave': 'du Pavé', 'trou bleu': 'Trou Bleu', 'Fosses la Tour': 'Fossés la Tour'}
def accent(n):
    for a, b_ in ACC.items(): n = n.replace(a, b_)
    return n
def far_bin():
    """Silhouettes de toute la zone (maisons simplifiées et arbres) pour l'horizon, triées par tuile."""
    M = Mesh(); rng = []; by = collections.defaultdict(list)
    for b in bl: c = b.p.centroid; by[(int((c.x-E0)//TILE), int((c.y-N0)//TILE))].append(b)
    ni = 0
    for k, L in sorted(by.items()):
        for b in L:
            if b.p.area < 24: continue
            wl, wc = wall_style(b)
            for p, r in b.parts:
                q = p.simplify(.5); _, rc = roof_style(b, r)
                for h, n in r.faces(q): v, I = tri2d(h); M.add(np.c_[v, r.z(v)], n, v*0, rc, 0, I)
                cs = np.array(q.exterior.coords)[:, :2]
                for a, d in zip(cs[:-1], cs[1:]):
                    ln = np.linalg.norm(d-a)
                    if ln < .3: continue
                    n = np.array([(d-a)[1], -(d-a)[0], 0])/ln; m = (a+d)/2; pts = [a, d] if r.kind != 'gable' or float(r.z(m)) < max(float(r.z(a)), float(r.z(d)))+.3 else [a, m, d]
                    top = [[*e, float(r.z(e))] for e in pts[::-1]]; P = [[*a, b.gz-.8], [*d, b.gz-.8]]+top; M.add(P, n, np.zeros((len(P), 2)), wc, 0, [i for j in range(1, len(P)-1) for i in (0, j, j+1)])
        t = sum(len(i) for i in M.I); rng.append([*k, ni, t]); ni = t
    P, N, C, I = map(np.concatenate, (M.P, M.N, M.C, M.I)); P = np.c_[P[:, 0]-E0, P[:, 2]-H0, -(P[:, 1]-N0)]; N = np.c_[N[:, 0], N[:, 2], -N[:, 1]]; N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6)
    t = T; A = dict(p=np.round(P*6).astype(np.int16), n=np.c_[np.round(N*127), np.zeros(len(N))].astype(np.int8), c=C.astype(np.uint8), i=I.astype(np.uint32), r=np.array(rng, np.int32).astype('<i4').view(np.uint32),
        tp=np.round(np.c_[t[:, 0]-E0, t[:, 2]-H0, -(t[:, 1]-N0)]*6).astype(np.int16), tr=np.c_[t[:, 5], np.clip(t[:, 4]*25, 0, 255), np.clip(t[:, 3]*5, 0, 255), (t[:, 0]*37 % 1)*255].astype(np.uint8))
    write_tile(f'{OUT}/far.bin', {}, A); print('horizon : %d sommets, %d triangles, %.0f Ko' % (len(P), len(I)//3, os.path.getsize(f'{OUT}/far.bin')/1e3))
SPOTS = [("Église de Bray", None, (-262, -86, 60)), ('Mairie de Bray', (-31, 60), None), ('Place Carnot', (-96, 216), None), ('Place Gambetta', (-316, 295), None), ('Pont sur la Seine', None, (-316.5, -372, 100)), ('Quai de Seine', None, (-262, -335, 330)), ('Cinéma', (-169, 110), None), ('Collège', (100, 274*-1), None),
    ('Église de Mousseaux', (-873, -517), None), ('Mairie de Mousseaux', (-872, -477), None), ('Église de Mouy', (58, 595), None), ('Camping', (687, 18), None), ('Base aquatique', (451, 47), None)]
def spots():
    pr = [r for r in rd if r['paved'] and r['lv'] == 0]; tr = STRtree([r['l'] for r in pr]); out = []
    for n, p, fix in SPOTS:
        if fix: out.append(dict(n=n, x=fix[0], z=fix[1], a=fix[2])); continue
        P = Point(E0+p[0], N0+p[1]); r = pr[tr.nearest(P)]; q = r['l'].interpolate(r['l'].project(P)); d = np.array([q.x-P.x, q.y-P.y]); d /= max(np.linalg.norm(d), .1); q = np.array([q.x, q.y])+d*(r['w']/2-.6)
        out.append(dict(n=n, x=round(float(q[0]-E0), 1), z=round(float(-(q[1]-N0)), 1), a=round(math.degrees(math.atan2(-d[0], -d[1])) % 360)))
    return out
PUBLIC = [('Mairie de', 'Mairie', 1), ('Poste de', 'La Poste', 0), ('Brigade de Gendarmerie', 'Gendarmerie nationale', 1), ("Centre d'Incendie", 'Sapeurs-pompiers', 0), ('Collège', None, 1), ('École', None, 1), ('Cinéma', 'Cinéma le Renaissance', 0), ('France Services de', 'France Services', 0), ("Bureau d'Information", 'Office de tourisme', 0), ('Services Administratifs', 'Bassée-Montois', 0)]
def public():
    """Enseignes et drapeaux des équipements publics : façade la mieux tournée vers la rue."""
    out = []; hv = [b for b in bl if not b.light and b.p.area > 40]; bt = STRtree([b.p for b in hv]); pr = [r for r in rd if r['paved'] and r['lv'] == 0]; rt = STRtree([r['l'] for r in pr])
    for f in load('zone_d_activite_ou_d_interet'):
        n = f['properties'].get('toponyme') or ''; m = next((k for k in PUBLIC if n.startswith(k[0])), None)
        if not m: continue
        P = shape(f['geometry']).centroid; b = hv[bt.nearest(P)]; l = pr[rt.nearest(b.p)]['l']; best = None
        c = np.array(b.p.exterior.coords)[:, :2]; c = c[::-1] if b.p.exterior.is_ccw else c
        for a, d in zip(c[:-1], c[1:]):
            ln = np.linalg.norm(d-a)
            if ln < 3: continue
            t = (d-a)/ln; nn = np.array([-t[1], t[0]]); q = (a+d)/2; r = np.array(l.interpolate(l.project(Point(q))).coords[0])-q; h = np.linalg.norm(r)
            if bld_u.contains(Point(q+nn*.3)): continue
            sc = h-min(ln, 25)*.6-(r@nn)/max(h, .1)*14
            if best is None or sc < best[0]: best = (sc, q, nn)
        if not best: continue
        q, nn = best[1:]; zt = max([float(R_.z(q-nn*.05)) for p_, R_ in b.parts if p_.buffer(.1).contains(Point(q-nn*.05))] or [b.gz+4]); zg = float(gr.z(*(q+nn*.1))); out.append((q, nn, min(zg+3.25, zt-.45), m[1] or n, m[2]))
    return out
def signs():
    """Plaques de rue sur les murs proches des carrefours et panneaux d'entrée de ville (vrais noms, emplacement choisi)."""
    out, used = [], collections.defaultdict(list); hv = [b for b in bl if not b.light and b.p.area > 25]; bt = STRtree([b.p for b in hv]); ends = collections.defaultdict(list)
    for r in rd:
        if r['paved'] and not r['lv']:
            for p in (r['l'].coords[0], r['l'].coords[-1]): ends[(round(p[0], 1), round(p[1], 1))].append(r)
    for e, L in ends.items():
        if len({r['name'] for r in L}) < 2: continue
        E = np.array(e)
        for r in L:
            n = accent(r['name'])
            if not n or not r['urb'] or any(np.linalg.norm(E-u) < 32 for u in used[n]): continue
            best = None
            for bi in bt.query(Point(e).buffer(24)):
                b = hv[bi]; c = np.array(b.p.exterior.coords)[:, :2]
                if b.p.exterior.is_ccw: c = c[::-1]
                for a, d in zip(c[:-1], c[1:]):
                    ln = np.linalg.norm(d-a)
                    if ln < 2.2: continue
                    t = (d-a)/ln; nn = np.array([-t[1], t[0]])      # normale vers l'extérieur (contour horaire)
                    q = a+t*.75 if np.linalg.norm(a-E) < np.linalg.norm(d-E) else d-t*.75; o = q+nn*.06; s = r['l'].project(Point(q)); f = np.array(r['l'].interpolate(s).coords[0]); g_ = f-q; dist = np.linalg.norm(g_)
                    if dist < .5 or dist > r['w']/2+7 or g_@nn/dist < .85 or s < .5 or s > r['l'].length-.5: continue
                    sc = np.linalg.norm(q-E)+dist*.5
                    if best and sc >= best[0]: continue
                    if bld_u.contains(Point(q+nn*.25)) or LineString([q+nn*.3, f]).intersects(bld_u): continue
                    zt = max([float(R_.z(q-nn*.05)) for p_, R_ in b.parts if p_.buffer(.1).contains(Point(q-nn*.05))] or [0]); zg = float(gr.z(*o))
                    if zt-zg < 3.1: continue
                    best = (sc, o, zg+2.62, math.atan2(nn[1], nn[0]))
            if best: used[n].append(E); out.append([*[round(float(v), 2) for v in (best[1][0]-E0, best[2]-H0, -(best[1][1]-N0), best[3])], n, 0])
    for q, nn, z, n, fl in public(): o = q+nn*.09; out.append([*[round(float(v), 2) for v in (o[0]-E0, z-H0, -(o[1]-N0), math.atan2(nn[1], nn[0]))], n, 2])
    com = [(f['properties']['nom_officiel'], shape(f['geometry'])) for f in load('communes')]; done = []
    for e, L in ends.items():
        u, v = [r for r in L if r['urb'] and r['imp'] <= 4 and r['nat'] != 'Rond-point'], [r for r in L if not r['urb'] and r['imp'] <= 4 and r['w'] >= 4 and r['nat'] != 'Rond-point']
        if not u or not v: continue
        u.sort(key=lambda r: -r['l'].length)
        if u[0]['l'].length < 25: continue
        l = u[0]['l']; l = l if np.hypot(l.coords[0][0]-e[0], l.coords[0][1]-e[1]) < 1 else LineString(l.coords[::-1]); p, q = np.array(l.interpolate(2).coords[0]), np.array(l.interpolate(5).coords[0]); d = (q-p)/max(np.linalg.norm(q-p), .1)
        nm = [n for n, g in com if g.contains(l.interpolate(min(40, l.length)))]
        o = p+np.array([d[1], -d[0]])*(u[0]['w']/2+1.5)
        if not nm or any(np.linalg.norm(o-k) < 60 for k in done) or bld_u.distance(Point(o)) < .8: continue
        done.append(o); out.append([*[round(float(v), 2) for v in (o[0]-E0, float(gr.z(*o))-H0, -(o[1]-N0), math.atan2(-d[1], -d[0]))], nm[0], 1])
    print('panneaux : %d plaques, %d enseignes, %d entrées de ville' % tuple(sum(x[5] == k for x in out) for k in (0, 2, 1))); return out
def world_json(done):
    names = collections.defaultdict(list)
    for r in rd:
        if r['name'] or r['paved']: names[r['name']].append([round(float(v), 1) for p in shapely.simplify(r['l'], .8).coords for v in (p[0]-E0, -(p[1]-N0))]+[round(r['w'], 1)])
    com = [dict(n=f['properties']['nom_officiel'], p=[[round(x-E0), round(-(y-N0))] for x, y in max(polys(flat(shape(f['geometry'])).simplify(6)), key=lambda g: g.area).exterior.coords]) for f in load('communes')]
    pl = [dict(n=f['properties']['toponyme'], k=f['properties']['nature'], x=round(shape(f['geometry']).centroid.x-E0), z=round(-(shape(f['geometry']).centroid.y-N0))) for f in load('zone_d_activite_ou_d_interet') if f['properties'].get('toponyme')]
    pos = {}; wires = []
    for c, t in ways:
        if t.get('power') == 'minor_line' and t.get('cables') != 'underground': wires.append([round(float(v), 1) for x, y in c for v in (x-E0, float(gr.z(x, y))-H0, -(y-N0))])
    br = [dict(p=[[round(float(x-E0), 2), round(float(z-H0), 2), round(float(-(y-N0)), 2)] for x, y, z in r['c']], w=round(r['w']/2+(1.35 if r['paved'] else .3), 2)) for r in bridges]
    json.dump(dict(tile=TILE, step=G, h0=H0, kinds=KINDS, bounds=[B[0]-E0, -(B[3]-N0), B[2]-E0, -(B[1]-N0)], tiles=[list(k) for k in sorted(done)], roads=[dict(n=accent(n), l=l) for n, l in names.items()], communes=com, places=pl, spots=spots(), signs=signs(), wires=wires, bridges=br), open(f'{OUT}/world.json', 'w'), ensure_ascii=False, separators=(',', ':'))

def main():
    import multiprocessing as mp
    os.makedirs(OUT, exist_ok=True); prep(); al = tiles()
    if len(sys.argv) > 1:   # sous-ensemble : rayon en mètres autour de x,y (repère local)
        x, y, rad = map(float, sys.argv[1:4]); ks = [k for k in al if math.hypot((k[0]+.5)*TILE-x, (k[1]+.5)*TILE-y) < rad]
    else: ks = al
    t = time.time(); tot = np.zeros(6)
    with mp.get_context('fork').Pool(4) as p:
        for r in p.imap_unordered(tile, ks, chunksize=1): tot += r[1:]
    far_bin(); world_json(al if len(sys.argv) < 2 else ks); print(len(ks), 'tuiles, sommets %d, triangles %d, objets %d, arbres %d, %.1f Mo, %.0f s' % (*tot[:4], tot[4]/1e6, time.time()-t))

if __name__ == '__main__':
    import world; world.main()     # module nommé : le cache doit pouvoir être relu par les autres scripts
