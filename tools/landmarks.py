"""Monuments modélisés à la main, d'après l'emprise cadastrale et les hauteurs relevées (surface moins terrain)."""
import math, numpy as np
RUB, STO, SLA, TIL, WOO, MET, CON, PLA = 2, 4, 7, 5, 16, 8, 9, 0
WALL, TRIM, ARD, TUI = (204, 192, 168), (212, 202, 180), (98, 104, 114), (142, 117, 107)
class Kit:
    """Pièces d'architecture dans un repère local (u le long de l'axe, v en travers)."""
    def __init__(s, M, inst, K, ox, oy, deg, z0):
        a = math.radians(deg); s.M, s.inst, s.K = M, inst, K; s.U = np.array([math.cos(a), math.sin(a)]); s.V = np.array([-s.U[1], s.U[0]]); s.O = np.array([ox, oy], float); s.z0 = z0; s.a = a
    def p(s, u, v, z): q = s.O+s.U*u+s.V*v; return [q[0], q[1], s.z0+z]
    def poly(s, pts, col, ly, uv=None):
        """Face plane convexe, sommets en sens direct vus de l'extérieur."""
        P = np.array([s.p(*q) for q in pts]); n = np.cross(P[1]-P[0], P[2]-P[0]); n = n/max(np.linalg.norm(n), 1e-9)
        if uv is None:
            if abs(n[2]) < .3: t = np.array([-n[1], n[0], 0]); t /= max(np.linalg.norm(t), 1e-9); uv = np.c_[(P-P[0])@t+3, P[:, 2]-s.z0]
            else: t = np.cross([0, 0, 1.], n); t = t/np.linalg.norm(t) if np.linalg.norm(t) > .02 else np.array([1., 0, 0]); w = np.cross(n, t); uv = np.c_[(P-P[0])@t, (P-P[0])@w]
        s.M.add(P, n, uv, col, ly, [k for i in range(1, len(pts)-1) for k in (0, i, i+1)])
    def walls(s, ring, z0, z1, col=WALL, ly=RUB):
        for (a, b), (c, d) in zip(ring, ring[1:]+ring[:1]): s.poly([(a, b, z0), (c, d, z0), (c, d, z1), (a, b, z1)], col, ly)
    def box(s, u0, u1, v0, v1, z0, z1, col=TRIM, ly=STO):
        s.walls([(u0, v0), (u1, v0), (u1, v1), (u0, v1)], z0, z1, col, ly); s.poly([(u0, v0, z1), (u1, v0, z1), (u1, v1, z1), (u0, v1, z1)], col, ly)
    def slab(s, pts, col, ly, th=.22):
        s.poly(pts, col, ly); s.poly([(u, v, z-th) for u, v, z in pts[::-1]], (104, 92, 76), WOO)
        for a, b in zip(pts, pts[1:]+pts[:1]): s.poly([(a[0], a[1], a[2]-th), (b[0], b[1], b[2]-th), b, a], tuple(c*.8 for c in col), WOO)
    def nave(s, u0, u1, v0, v1, ze, zr, roof=TUI, rl=TIL, ze2=None, vr=None, ov=.35, along=True, wall=True):
        """Volume à deux versants ; along : faîtage suivant u, sinon suivant v."""
        f = (lambda q: q) if along else (lambda q: [(b, a, z) for a, b, z in q][::-1]); a0, a1, b0, b1 = (u0, u1, v0, v1) if along else (v0, v1, u0, u1)
        m = (b0+b1)/2 if vr is None else vr; e2 = ze if ze2 is None else ze2; k0, k1 = (zr-ze)/(m-b0), (zr-e2)/(b1-m)
        s.slab(f([(a0-ov*.6, b0-ov, ze-ov*k0+.1), (a1+ov*.6, b0-ov, ze-ov*k0+.1), (a1+ov*.6, m, zr+.1), (a0-ov*.6, m, zr+.1)]), roof, rl); s.slab(f([(a1+ov*.6, b1+ov, e2-ov*k1+.1), (a0-ov*.6, b1+ov, e2-ov*k1+.1), (a0-ov*.6, m, zr+.1), (a1+ov*.6, m, zr+.1)]), roof, rl)
        if wall:
            s.poly(f([(a0, b0, -.8), (a1, b0, -.8), (a1, b0, ze), (a0, b0, ze)]), WALL, RUB); s.poly(f([(a1, b1, -.8), (a0, b1, -.8), (a0, b1, e2), (a1, b1, e2)]), WALL, RUB)
            s.poly(f([(a1, b0, -.8), (a1, b1, -.8), (a1, b1, e2), (a1, m, zr), (a1, b0, ze)]), WALL, RUB); s.poly(f([(a0, b1, -.8), (a0, b0, -.8), (a0, b0, ze), (a0, m, zr), (a0, b1, e2)]), WALL, RUB)
    def ring(s, cu, cv, r, a0, a1, n, z0, ze, r2, zt, roof=TUI, rl=TIL, ov=.3):
        """Abside : pans de mur et couverture tournante jusqu'au rayon r2."""
        A = np.radians(np.linspace(a0, a1, n+1)); P = lambda t, q, z: (cu+math.cos(t)*q, cv+math.sin(t)*q, z)
        for a, b in zip(A[:-1], A[1:]):
            s.poly([P(a, r, z0), P(b, r, z0), P(b, r, ze), P(a, r, ze)], WALL, RUB); top = [P(b, r2, zt), P(a, r2, zt)] if r2 > .05 else [P(a, 0, zt)]
            s.poly([P(a, r+ov, ze-.1), P(b, r+ov, ze-.1)]+top, roof, rl); s.poly([P(b, r+ov, ze-.1), P(a, r+ov, ze-.1), P(a, r, ze-.15), P(b, r, ze-.15)], (104, 92, 76), WOO)
    def spire(s, u, v, h, z0, z1, col=ARD, ly=SLA, n=4, flare=.35):
        rot = math.pi/4 if n == 4 else math.pi/n; r = h/math.cos(math.pi/n)
        A = [rot+2*math.pi*k/n for k in range(n+1)]; P = lambda t, q, z: (u+math.cos(t)*q, v+math.sin(t)*q, z); zm = z0+(z1-z0)*.12
        for a, b in zip(A[:-1], A[1:]): s.poly([P(a, r*(1+flare*.4), z0), P(b, r*(1+flare*.4), z0), P(b, r*.84, zm), P(a, r*.84, zm)], col, ly); s.poly([P(a, r*.84, zm), P(b, r*.84, zm), (u, v, z1)], col, ly)
        s.box(u-.05, u+.05, v-.05, v+.05, z1-.3, z1+1.7, (60, 62, 62), MET); s.box(u-.05, u+.05, v-.45, v+.45, z1+.95, z1+1.06, (60, 62, 62), MET)
    def win(s, u, v, z, w, h, side, kind='win_church', col=(200, 190, 168)):
        """side : direction de la façade en degrés dans le repère local."""
        x, y, zz = s.p(u, v, z); s.inst.append((s.K[kind], x, y, zz, s.a+math.radians(side), w, h, *col))

def eglise_bray(M, inst, K, gz):
    k = Kit(M, inst, K, -240.5+717759, 94.9+6812717, -26, gz)
    k.nave(0, 32.5, -.3, 12.6, 7.4, 20.2, ze2=7.4, vr=6.3)                                                        # vaisseau principal
    k.slab([(0, -3.9, 4.7), (28.2, -3.9, 4.7), (28.2, -.2, 7.0), (0, -.2, 7.0)], TUI, TIL)                        # bas-côté sud
    k.walls([(0, -.2), (0, -3.6), (28, -3.6), (28, -.2)][:4], -.8, 4.9)
    for x in np.arange(2.2, 28, 4.65): k.box(x-.4, x+.4, -4.7, -3.6, -.8, 3.9); k.slab([(x-.5, -4.8, 3.9), (x+.5, -4.8, 3.9), (x+.5, -3.6, 4.6), (x-.5, -3.6, 4.6)], TRIM, STO, .08)
    for x in np.arange(4.55, 27, 4.65): k.win(x, -3.62, 1.5, 1.35, 2.5, -90)
    k.nave(-.4, 9.4, 9.5, 21.2, 10.8, 17.0, along=False)                                                         # grande travée nord-ouest
    for i in range(4): k.nave(9.6+4.75*i, 14.3+4.75*i, 9.5, 20.3, 9.9, 14.2, along=False, ov=.12)                  # quatre pignons du collatéral nord
    for i in range(5): x = 9.5+4.75*i; k.box(x-.45, x+.45, 20.2, 21.6, -.8, 7.6); k.slab([(x+.55, 21.7, 7.6), (x-.55, 21.7, 7.6), (x-.55, 20.2, 9.0), (x+.55, 20.2, 9.0)], TRIM, STO, .08)
    for i in range(4): k.win(11.95+4.75*i, 20.32, 2.4, 2.0, 6.6, 90)
    k.win(4.5, 21.22, 2.6, 2.8, 8.0, 90)
    k.ring(32.3, 6.3, 6.5, -90, 90, 9, -.8, 11.6, 0, 20.2); k.ring(32.3, 6.3, 10.6, -80, 88, 9, -.8, 5.2, 6.45, 8.2)
    for a in np.linspace(-62, 70, 6): r = math.radians(a); k.win(32.3+10.35*math.cos(r), 6.3+10.35*math.sin(r), 1.6, 1.2, 2.6, a)
    for a in np.linspace(-70, 70, 7): r = math.radians(a); k.win(32.3+6.35*math.cos(r), 6.3+6.35*math.sin(r), 8.4, .95, 2.5, a)
    k.nave(28.4, 41.4, -10.2, -3.4, 4.6, 8.2); k.nave(41.2, 45.8, -.5, 8.8, 3.6, 5.8); k.win(35, -10.22, 1.4, 1.0, 2.0, -90)
    # clocher occidental et flèche d'ardoise
    k.walls([(-5.7, 3.6), (-.1, 3.6), (-.1, 9.2), (-5.7, 9.2)], -.8, 20.6)
    for u, v in ((-5.9, 3.4), (-.3, 3.4), (-.3, 9.0), (-5.9, 9.0)): k.box(u, u+.5, v, v+.5, -.8, 20.4)
    for z in (7.6, 14.2, 20.3): k.box(-5.95, .15, 3.35, 9.45, z, z+.3)
    for s_, u, v in ((180, -5.72, 6.4), (-90, -2.9, 3.58), (90, -2.9, 9.22)):
        for d in (-1.05, 1.05): du, dv = (0, d) if s_ == 180 else (d, 0); k.win(u+du, v+dv, 15.6, 1.15, 3.9, s_)
        k.win(u, v, 9.2, 1.1, 3.4, s_)
    k.spire(-2.9, 6.4, 2.85, 20.6, 31.6); k.box(-6.0, -5.68, 4.9, 7.9, -.8, 4.3); k.win(-6.02, 6.4, .02, 1.9, 3.2, 180, 'barn', (104, 72, 50))
def clocheton(M, inst, K, x, y, deg, gz, zr, half, shaft, top, ly=SLA):
    k = Kit(M, inst, K, x, y, deg, gz); k.walls([(-half, -half), (half, -half), (half, half), (-half, half)], zr-half*1.6, shaft, ARD, ly)
    for s_, u, v in ((0, half, 0), (90, 0, half), (180, -half, 0), (270, 0, -half)): k.win(u*1.01, v*1.01, shaft-1.5, .9, 1.2, s_)
    k.spire(0, 0, half*1.06, shaft, top)
def drapeaux(M, inst, K, x, y, deg, z):
    k = Kit(M, inst, K, x, y, deg, z)
    for d in (-.5, 0, .5):
        k.box(-.02, .9, d*.7-.02, d*.7+.02, 0, .04, (200, 200, 196), MET)
        for i, c in enumerate(((30, 60, 150), (240, 240, 238), (200, 30, 44))): k.poly([(.25+i*.26, d*.7+i*.05, -.75), (.51+i*.26, d*.7+(i+1)*.05, -.75), (.51+i*.26, d*.7+(i+1)*.05, .02), (.25+i*.26, d*.7+i*.05, .02)], c, PLA)
def peniche(M, inst, K, z):
    """Péniche amarrée au quai, à la place où la photo aérienne en montre une."""
    k = Kit(M, inst, K, -359.5+717759, 354+6812717, -14.5, z); H = [(-19, 0), (-17.6, -2.0), (-15, -2.5), (15.5, -2.5), (18.2, -1.7), (19.3, 0), (18.2, 1.7), (15.5, 2.5), (-15, 2.5), (-17.6, 2.0)]
    k.walls(H, -.6, 1.15, (44, 52, 66), 8); k.poly([(u, v, 1.0) for u, v in H], (120, 116, 108), 8); k.walls([(u*1.005, v*1.02) for u, v in H], 1.1, 1.32, (214, 210, 200), 8); k.box(-12.5, 7.5, -1.9, 1.9, 1.0, 2.05, (226, 224, 216), 8); k.box(9, 14.8, -2.0, 2.0, 1.0, 2.5, (232, 230, 222), 8); k.box(10, 13, -1.7, 1.7, 2.5, 4.3, (236, 234, 228), 8)
    for s_, v in ((-90, -1.72), (90, 1.72)): k.win(11.5, v, 3.05, 2.2, .85, s_, 'win_mod', (236, 236, 234))
    k.win(9.98, 0, 3.05, 2.4, .85, 180, 'win_mod', (236, 236, 234)); k.box(-16, -15.8, -.05, .05, 1.0, 5.2, (236, 236, 232), 8)
