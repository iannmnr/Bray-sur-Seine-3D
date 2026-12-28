"""Arbres : rameaux dessinés feuille à feuille (atlas avec transparence) et silhouettes 3D normalisées (hauteur 1, rayon 1)."""
import os, math, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from common import *
import world as Wd
OUT = os.path.join(SITE, 'a')
def cluster(seed, n, leaf, w, c0, c1, needle=False, size=512):
    """Un rameau vu de face sur fond transparent, rendu en 2x puis réduit."""
    r = np.random.default_rng(seed); S = size*2; im = Image.new('RGBA', (S, S), (int(c0[0]), int(c0[1]), int(c0[2]), 0)); d = ImageDraw.Draw(im); c = S/2; tips = []
    for k in range(11):          # brindilles
        a = r.random()*6.28; L = S*(.24+.2*r.random()); p = [(c+r.normal(0, S*.04), c+r.normal(0, S*.04))]
        for j in range(5): a += r.normal(0, .25); p.append((p[-1][0]+math.cos(a)*L/5, p[-1][1]+math.sin(a)*L/5))
        d.line(p, fill=(74, 60, 44, 255), width=5); tips += p
    for k in range(n):
        t = k/n; b = tips[int(r.random()*len(tips))]; x, y = b[0]+r.normal(0, S*.055), b[1]+r.normal(0, S*.055)
        if math.hypot(x-c, y-c) > S*.47: continue
        a = math.atan2(y-c, x-c)+r.normal(0, .9); l = leaf*(.7+.6*r.random())*2; ww = l*w; col = np.array(c0)*(1-t)+np.array(c1)*t; col = col*(.78+.44*r.random())+r.normal(0, 4, 3); col = tuple(int(v) for v in np.clip(col, 0, 255))
        q = [(l, 0), (l*.45, ww), (-l*.35, ww*.85), (-l, 0), (-l*.35, -ww*.85), (l*.45, -ww)]; ca, sa = math.cos(a), math.sin(a); f = lambda u, v: (x+u*ca-v*sa, y+u*sa+v*ca)
        d.polygon([f(*p) for p in q], fill=col+(255,)); hi = tuple(int(min(255, v*1.18+6)) for v in col)
        if not needle: d.polygon([f(*p) for p in (q[0], q[1], q[2], q[3])], fill=hi+(255,)); d.line([f(l, 0), f(-l*1.2, 0)], fill=tuple(int(v*.86) for v in col)+(255,), width=2)
    a = np.asarray(im, np.float32); A = a[..., 3:]/255; rgb = a[..., :3]; idx = ndi.distance_transform_edt(A[..., 0] < .5, return_distances=False, return_indices=True); rgb = rgb[tuple(idx)]       # couleur étendue sous la transparence
    o = np.concatenate([rgb, A*255], -1).reshape(size, 2, size, 2, 4).mean((1, 3)); return o
def shape_pts(kind, r):
    """Volumes du houppier (centre, rayon) en unités : rayon 1 dans le plan, hauteur 1."""
    B_ = []
    if kind == 0:
        for k in range(15): a = r.random()*6.28; h = .42+.46*r.random(); q = .62*math.sqrt(max(0, 1-((h-.62)/.42)**2)); B_.append((math.cos(a)*q, h, math.sin(a)*q, .42+.12*r.random()))
        B_.append((0, .78, 0, .5)); B_.append((0, .55, 0, .6))
    elif kind == 1:
        for k in range(12): a = r.random()*6.28; h = .36+.5*r.random(); q = .5*math.sqrt(max(0, 1-((h-.58)/.44)**2)); B_.append((math.cos(a)*q, h, math.sin(a)*q, .4+.18*r.random()))
        B_.append((0, .74, 0, .45))
    elif kind == 2:
        for k in range(15): h = .16+.76*k/14; B_.append((r.normal(0, .16), h, r.normal(0, .16), .78*math.sin(min(1, (1.04-h)*2.2)*1.57)*(.7+.3*min(1, h*4))))
    elif kind == 3:
        for k in range(8): a = r.random()*6.28; B_.append((math.cos(a)*.42, .3+.35*r.random(), math.sin(a)*.42, .5+.12*r.random()))
        B_.append((0, .6, 0, .5))
    else:
        for k in range(12): h = .1+.84*k/11; B_.append((0, h, 0, max(.1, 1.0*(1.02-h))))
    return B_
def tree(kind, seed, cards, ratio):
    """ratio = hauteur / rayon typique, pour garder des cartes carrées une fois mises à l'échelle."""
    r = np.random.default_rng(seed); P, N, U, C, I = [], [], [], [], []; n = 0
    def tube(a, b, ra, rb, m=7):
        nonlocal n
        a, b = np.array(a, float), np.array(b, float); d = b-a; d[1] *= ratio; t = d/np.linalg.norm(d); u = np.cross(t, [0, 0, 1.]) if abs(t[2]) < .9 else np.cross(t, [1., 0, 0]); u /= np.linalg.norm(u); v = np.cross(t, u)
        for k in range(m+1):
            q = 6.2832*k/m; o = u*math.cos(q)+v*math.sin(q)
            for p, rr, vv in ((a, ra, 0), (b, rb, 1)): s = o*rr; P.append(p+s*[1, 1/ratio, 1]); N.append(o); U.append((k/m, vv*np.linalg.norm(d)*.5)); C.append((0, 255))
        for k in range(m): i = n+2*k; I.extend([i, i+1, i+2, i+1, i+3, i+2])
        n += 2*(m+1)
    bl = shape_pts(kind, r); th = {0: .30, 1: .26, 2: .12, 3: .05, 4: .08}[kind]; R0 = {0: .085, 1: .07, 2: .11, 3: .05, 4: .09}[kind]
    if kind != 3:
        j = (r.normal(0, .02), th, r.normal(0, .02)); tube((0, -.03, 0), j, R0*1.25, R0*.85, 9); top = (0, .8 if kind in (2, 4) else .62, 0); tube(j, top, R0*.8, R0*.25, 7)
        if kind < 2:
            for x, y, z, q in bl[:8]: k = .25+.5*r.random(); s = np.array(j)*(1-k)+np.array(top)*k; tube(s, (x*.9, y, z*.9), R0*.42, R0*.1, 5)
    ctr = np.array([0, {0: .58, 1: .55, 2: .5, 3: .3, 4: .4}[kind], 0]); vol = np.array([b[3]**2 for b in bl]); vol /= vol.sum(); tile_ = {0: (0, 1), 1: (1, 0), 2: (2, 2), 3: (0, 1), 4: (3, 3)}[kind]; sz = {0: .34, 1: .33, 2: .55, 3: .42, 4: .42}[kind]
    for k in range(cards):
        b = bl[r.choice(len(bl), p=vol)]; o = r.normal(size=3); o /= np.linalg.norm(o); q = b[3]*(.62+.42*r.random()**.5); p = np.array([b[0]+o[0]*q, b[1]+o[1]*q/ratio, b[2]+o[2]*q])
        if p[1] < .05: p[1] = .05+.1*r.random()
        rad = (p-ctr)*[1, ratio*.8, 1]; nn = rad/max(np.linalg.norm(rad), 1e-6); nn = nn*.8+o*.35+[0, .18, 0]; nn /= np.linalg.norm(nn)
        f = o*.7+r.normal(size=3)*.6; f /= np.linalg.norm(f); u = np.cross(f, r.normal(size=3)); u /= np.linalg.norm(u); v = np.cross(f, u); s = sz*(.75+.55*r.random()); ao = np.clip(np.linalg.norm(rad)/1.0, .35, 1); col = int(r.integers(0, 4)); t = tile_[k % 2]
        for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)): e = (u*du+v*dv)*s; P.append(p+e*[1, 1/ratio, 1]); N.append(nn); U.append(((t+(du+1)/2)/4, (dv+1)/2)); C.append((255, int(255*(.45+.55*ao))))
        I.extend([n, n+1, n+2, n, n+2, n+3]); n += 4
    return dict(p=np.array(P, np.float32), n=np.c_[np.round(np.array(N)*127), np.zeros(n)].astype(np.int8), u=np.array(U, np.float32), c=np.array(C, np.uint8), i=np.array(I, np.uint16))
if __name__ == '__main__':
    A = np.concatenate([cluster(1, 1500, 17, .55, (38, 54, 20), (112, 136, 58)), cluster(2, 1300, 15, .62, (44, 60, 24), (132, 150, 70)), cluster(3, 1500, 13, .7, (48, 64, 32), (134, 150, 92)), cluster(4, 3200, 20, .07, (22, 40, 26), (70, 96, 62), needle=True)], 1)
    Image.fromarray(np.uint8(np.clip(A, 0, 255))).save(f'{OUT}/leaf.webp', quality=86, method=5, exact=True); Image.fromarray(np.uint8(np.clip(A[..., :3]*A[..., 3:]/255+(1-A[..., 3:]/255)*150, 0, 255))).save(f'{WORK}/leaf.png')
    out = {}
    for k, cards, ratio in ((0, 520, 3.4), (1, 380, 3.0), (2, 420, 7.0), (3, 150, 2.3), (4, 360, 4.0)):
        for a, b in tree(k, 11+k, cards, ratio).items(): out[f't{k}_{a}'] = b
    Wd.write_tile(f'{OUT}/trees.bin', {}, out); print([len(out[f't{k}_i'])//3 for k in range(5)], os.path.getsize(f'{OUT}/trees.bin')//1024, os.path.getsize(f'{OUT}/leaf.webp')//1024, 'Ko')
