"""Modélise dans Blender les objets répétés (fenêtres, portes, lampadaires…) et les exporte en maillages compacts.
Couleurs portées par les sommets ; alpha : 0 = couleur fixe, 255 = teinte de l'instance, 128 = vitrage.
Repère d'un objet de façade : x = largeur (1 = largeur d'instance), y = sortie du mur, z = hauteur (1 = hauteur d'instance)."""
import bpy, bmesh, math, json, os, sys, numpy as np
from common import *
import world as Wd
TINT, FIX, GLASS = 255, 0, 128
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
class Obj:
    """Accumule des pièces Blender dans un seul objet."""
    def __init__(s, name): s.name, s.parts = name, []
    def box(s, x0, x1, y0, y1, z0, z1, col, a=FIX, bevel=0):
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
        for v in bm.verts: v.co.x = x0+(v.co.x+.5)*(x1-x0); v.co.y = y0+(v.co.y+.5)*(y1-y0); v.co.z = z0+(v.co.z+.5)*(z1-z0)
        if bevel: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES')
        else:   # la face plaquée contre le mur est inutile
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.y < -.9 and y0 <= .001], context='FACES')
        return s.push(bm, col, a)
    def quad(s, pts, col, a=FIX):
        bm = bmesh.new(); bm.faces.new([bm.verts.new(p) for p in pts]); return s.push(bm, col, a)
    def cyl(s, x, y, z0, z1, r0, r1, col, n=10, a=FIX):
        bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r0, radius2=r1, depth=z1-z0)
        for v in bm.verts: v.co.x += x; v.co.y += y; v.co.z += (z0+z1)/2
        return s.push(bm, col, a, smooth=True)
    def arch(s, w, z0, z1, y, col, a=FIX, n=8, inner=None):
        """Plaque verticale terminée par un arc."""
        r = w/2; pts = [(-r, y, z0), (r, y, z0)]+[(r*math.cos(t), y, z1-r+r*math.sin(t)) for t in np.linspace(0, math.pi, n)]; return s.quad(pts, col, a)
    def push(s, bm, col, a, smooth=False):
        me = bpy.data.meshes.new(s.name); bm.normal_update(); bm.to_mesh(me); bm.free(); ob = bpy.data.objects.new(s.name, me); bpy.context.collection.objects.link(ob)
        for p in me.polygons: p.use_smooth = smooth
        s.parts.append((ob, col, a)); return s
    def data(s):
        P, N, C, I = [], [], [], []; n = 0
        for ob, col, a in s.parts:
            me = ob.data; me.calc_loop_triangles(); nl = [c.vector for c in me.corner_normals]
            for t in me.loop_triangles:
                for li, vi in zip(t.loops, t.vertices): P.append(me.vertices[vi].co[:]); N.append(nl[li][:]); C.append((*col, a)); I.append(n); n += 1
        P, N, C = np.array(P, np.float32), np.array(N, np.float32), np.array(C, np.uint8)
        key = np.concatenate([np.round(P*1e4), np.round(N*100), C], 1); u, idx, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        return P[idx], N[idx], C[idx], inv.ravel().astype(np.uint16)
WOODW = (226, 222, 212); DARK = (26, 30, 34); STONE = (206, 194, 168); IRON = (46, 50, 52)

def window(o, w, panes, frame=WOODW, fw=.055, rec=.0, stone=True, bars=2, curtain=True):
    """Fenêtre à deux vantaux, en unités normalisées sur une largeur réelle w."""
    f = fw/w; hb = .5
    if stone:
        o.box(-.5-.13/w, -.5, 0, .025, -.02, 1.08, STONE).box(.5, .5+.13/w, 0, .025, -.02, 1.08, STONE).box(-.5, .5, 0, .025, 1.0, 1.10, STONE)
        o.box(-.5-.16/w, .5+.16/w, 0, .085, -.055, 0, STONE)
    else: o.box(-.5-.05/w, .5+.05/w, 0, .06, -.035, 0, (214, 210, 200))
    o.quad([(.5, .012, 0), (-.5, .012, 0), (-.5, .012, 1), (.5, .012, 1)], DARK, GLASS)
    if curtain: o.quad([(-.30, .0135, .02), (-.46, .0135, .02), (-.46, .0135, .98), (-.36, .0135, .98)], (196, 192, 184), GLASS+1).quad([(.46, .0135, .02), (.30, .0135, .02), (.36, .0135, .98), (.46, .0135, .98)], (196, 192, 184), GLASS+1)
    o.box(-.5, -.5+f, .0, .045, 0, 1, frame).box(.5-f, .5, .0, .045, 0, 1, frame).box(-.5, .5, .0, .045, 1-.045, 1, frame).box(-.5, .5, .0, .045, 0, .055, frame)
    o.box(-f*.9, f*.9, .0, .05, .04, .98, frame)
    for k in range(1, bars+1): z = k/(bars+1); o.box(-.5+f, .5-f, .0, .03, z-.009, z+.009, frame)
def shutters(o, w, sh, plank=True):
    """Volets battants ouverts contre la façade."""
    for s in (-1, 1):
        x0, x1 = (-1.0, -.5-.02/w) if s < 0 else (.5+.02/w, 1.0)
        o.box(x0, x1, .015, .05, 0, 1, (235, 235, 235), TINT)
        for z in (.12, .5, .86): o.box(x0+.02, x1-.02, .05, .068, z-.022, z+.022, (205, 205, 205), TINT)
        if plank:
            for k in range(1, 4): x = x0+(x1-x0)*k/4; o.box(x-.004, x+.004, .049, .0515, .01, .99, (120, 120, 120), TINT)
        else:
            for k in range(14): z = .06+k*.064; o.box(x0+.05, x1-.05, .05, .058, z, z+.035, (215, 215, 215), TINT)

def build():
    reset(); L = {}
    def new(n): L[n] = Obj(n); return L[n]
    o = new('win_old_sh'); window(o, 1.0, 2); shutters(o, 1.0, 1)
    o = new('win_old'); window(o, 1.0, 2)
    o = new('win_mod'); window(o, 1.25, 2, frame=(238, 238, 236), stone=False, bars=0); o.box(-.5, .5, 0, .07, 1.0, 1.13, (236, 236, 233))
    o = new('win_mod_sh'); window(o, 1.25, 2, frame=(238, 238, 236), stone=False, bars=0); shutters(o, 1.25, 1, plank=False)
    o = new('win_small'); window(o, .65, 1, stone=False, bars=0, curtain=False)
    o = new('door_old'); o.box(-.5-.14, -.5, 0, .03, 0, 1.06, STONE).box(.5, .64, 0, .03, 0, 1.06, STONE).box(-.64, .64, 0, .03, 1.0, 1.1, STONE).box(-.66, .66, 0, .28, -.1, .012, (190, 182, 164))
    o.box(-.5, .5, .004, .03, 0, .84, (225, 225, 225), TINT).quad([(.46, .012, .87), (-.46, .012, .87), (-.46, .012, .98), (.46, .012, .98)], DARK, GLASS).box(-.5, .5, 0, .04, .84, .87, (210, 210, 210), TINT).box(-.5, -.45, 0, .04, .84, 1, (210, 210, 210), TINT).box(.45, .5, 0, .04, .84, 1, (210, 210, 210), TINT)
    for z0, z1 in ((.05, .26), (.31, .52), (.57, .80)):
        for x0, x1 in ((-.42, -.05), (.05, .42)): o.box(x0, x1, .03, .042, z0, z1, (200, 200, 200), TINT)
    o.box(.36, .40, .03, .075, .43, .47, (180, 150, 80))
    o = new('door_mod'); o.box(-.55, .55, 0, .3, -.1, .012, (196, 192, 184)).box(-.5, .5, .004, .035, 0, 1, (232, 232, 232), TINT).quad([(.30, .037, .35), (-.02, .037, .35), (-.02, .037, .9), (.30, .037, .9)], DARK, GLASS)
    o.box(-.55, -.5, 0, .05, 0, 1.03, (236, 236, 233)).box(.5, .55, 0, .05, 0, 1.03, (236, 236, 233)).box(-.55, .55, 0, .05, 1, 1.03, (236, 236, 233)).box(-.42, -.38, .035, .08, .42, .52, (150, 150, 150))
    o = new('garage'); o.box(-.5, .5, .0, .02, 0, 1, (228, 228, 228), TINT)
    for k in range(5): o.box(-.49, .49, .02, .032, k*.2+.012, k*.2+.188, (238, 238, 238), TINT)
    o.box(-.53, -.5, 0, .04, 0, 1.02, (222, 218, 208)).box(.5, .53, 0, .04, 0, 1.02, (222, 218, 208)).box(-.53, .53, 0, .04, 1.0, 1.03, (222, 218, 208))
    o = new('barn'); o.box(-.5, .5, 0, .03, 0, 1, (215, 215, 215), TINT)
    for k in range(1, 12): x = -.5+k/12; o.box(x-.002, x+.002, .029, .034, .01, .99, (90, 90, 90), TINT)
    for s in (-1, 1):
        for z in (.15, .8): o.box(min(.03*s, .48*s), max(.03*s, .48*s), .03, .055, z-.025, z+.025, (190, 190, 190), TINT)
    o.box(-.006, .006, .03, .06, 0, 1, (120, 120, 120), TINT).box(-.56, .56, 0, .06, 1.0, 1.07, (140, 116, 88))
    o = new('shop'); o.box(-.5, .5, .0, .10, .84, 1, (235, 235, 235), TINT).box(-.5, .5, .10, .16, .97, 1.01, (205, 205, 205), TINT).box(-.5, -.46, 0, .10, 0, .84, (225, 225, 225), TINT).box(.46, .5, 0, .10, 0, .84, (225, 225, 225), TINT).box(-.46, .12, 0, .08, 0, .17, (215, 215, 215), TINT)
    o.quad([(.12, .03, .17), (-.46, .03, .17), (-.46, .03, .84), (.12, .03, .84)], DARK, GLASS).quad([(.44, .02, .02), (.16, .02, .02), (.16, .02, .84), (.44, .02, .84)], DARK, GLASS).box(.12, .16, 0, .09, 0, .84, (225, 225, 225), TINT).box(-.18, -.165, 0, .05, .17, .84, (225, 225, 225), TINT).box(.43, .46, 0, .06, 0, .84, (215, 215, 215), TINT).box(.17, .19, .02, .05, .35, .5, (170, 170, 170))
    o = new('dormer'); w = 1.0      # lucarne : façade à y=0, corps vers l'arrière
    window(o, 1.0, 2, stone=False)
    c = (226, 216, 194); o.box(-.68, -.5, -.02, .0, -.25, 1.06, c).box(.5, .68, -.02, .0, -.25, 1.06, c).box(-.68, .68, -.02, .0, 1.0, 1.06, c)
    for s in (-1, 1): q = [(s*.68, 0, -.25), (s*.68, -2.2, -.25), (s*.68, -2.2, 1.06), (s*.68, 0, 1.06)]; o.quad(q if s < 0 else q[::-1], (196, 176, 150))
    o.quad([(.68, 0, 1.06), (-.68, 0, 1.06), (0, 0, 1.55)], c)
    for s in (-1, 1):
        q = [(0, .14, 1.60), (s*.84, .14, .98), (s*.84, -2.6, .98), (0, -2.6, 1.60)]; o.quad(q if s > 0 else q[::-1], (235, 235, 235), TINT); q = [(0, .14, 1.53), (s*.84, .14, .92), (s*.84, .14, .98), (0, .14, 1.60)]; o.quad(q if s < 0 else q[::-1], (150, 120, 92))
    o = new('velux'); o.box(-.5, .5, -.5, .5, -.05, .05, (74, 78, 82)); o.quad([(-.42, -.42, .055), (.42, -.42, .055), (.42, .42, .055), (-.42, .42, .055)], DARK, GLASS)
    o = new('win_church'); o.arch(1.24, -.04, 1.05, .015, STONE).arch(1.0, 0, 1, .02, (44, 50, 60), GLASS)
    for x in (-.17, .17): o.box(x-.02, x+.02, .02, .06, 0, .93, STONE)
    for k in range(1, 6): o.box(-.48, .48, .02, .03, k*.14, k*.14+.008, (70, 70, 70))
    # mobilier, en mètres
    o = new('lamp'); g = (120, 126, 128); o.cyl(0, 0, 0, .9, .085, .075, g).cyl(0, 0, .9, 6.6, .06, .035, g).box(-.03, .03, 0, 1.15, 6.52, 6.58, g).box(-.13, .13, .7, 1.35, 6.44, 6.55, (92, 98, 102), bevel=.02).quad([(-.1, .8, 6.435), (.1, .8, 6.435), (.1, 1.28, 6.435), (-.1, 1.28, 6.435)][::-1], (244, 240, 226))
    o = new('lamp_old'); g = (38, 52, 48); o.cyl(0, 0, 0, .35, .15, .11, g, 12).cyl(0, 0, .35, .42, .13, .13, g, 12).cyl(0, 0, .42, 3.1, .055, .04, g, 10).cyl(0, 0, 3.1, 3.16, .10, .10, g, 12).cyl(0, 0, 3.16, 3.62, .11, .19, (236, 232, 214), 6).cyl(0, 0, 3.62, 3.68, .22, .22, g, 6).cyl(0, 0, 3.68, 3.86, .20, .05, g, 6).cyl(0, 0, 3.86, 3.98, .02, .01, g, 6)
    o = new('pole'); o.cyl(0, 0, 0, 7.8, .15, .10, (168, 164, 154), 10).box(-.7, .7, -.05, .05, 7.35, 7.45, (120, 118, 112))
    for x in (-.6, -.2, .2, .6): o.cyl(x, 0, 7.45, 7.6, .03, .03, (90, 60, 44), 6)
    o = new('bench'); wd = (128, 92, 62)
    for k in range(4): o.box(-.85, .85, -.18+k*.11, -.10+k*.11, .43, .47, wd, bevel=.008)
    for k in range(3): o.box(-.85, .85, -.25-k*.03, -.215-k*.03, .56+k*.13, .65+k*.13, wd, bevel=.008)
    for x in (-.65, .65): o.box(x-.03, x+.03, -.2, .22, 0, .43, IRON).box(x-.025, x+.025, -.32, -.24, .4, .95, IRON)
    o = new('bollard'); o.cyl(0, 0, 0, .85, .05, .045, IRON, 12).cyl(0, 0, .85, .95, .065, .03, IRON, 12)
    o = new('bin'); o.cyl(0, 0, .1, .85, .2, .23, (66, 84, 72), 12).cyl(0, 0, .85, .9, .24, .24, (44, 58, 50), 12)
    o = new('post'); o.cyl(0, 0, 0, 1.4, .03, .03, IRON, 8)
    o = new('sign_stop'); o.cyl(0, 0, 0, 2.2, .03, .03, (150, 152, 152), 8)
    for r, y, c in ((.42, .035, (236, 236, 234)), (.385, .037, (176, 26, 30))): o.quad([(r*math.cos(math.pi/8+k*math.pi/4), y, 2.55+r*math.sin(math.pi/8+k*math.pi/4)) for k in range(8)][::-1], c)
    o.quad([(.42*math.cos(math.pi/8+k*math.pi/4), .03, 2.55+.42*math.sin(math.pi/8+k*math.pi/4)) for k in range(8)], (120, 122, 122))
    for x in (-.2, -.07, .07, .2): o.box(x-.045, x+.045, .037, .040, 2.47, 2.63, (240, 240, 238))
    o = new('sign_yield'); o.cyl(0, 0, 0, 2.1, .03, .03, (150, 152, 152), 8)
    for r, y, c in ((.52, .035, (182, 28, 30)), (.34, .037, (240, 240, 238))): o.quad([(0, y, 2.55-r), (-r*.87, y, 2.55+r*.5), (r*.87, y, 2.55+r*.5)], c)
    o.quad([(0, .03, 2.03), (.45, .03, 2.81), (-.45, .03, 2.81)], (120, 122, 122))
    car(new('car')); return L
def car(o):
    """Berline compacte générique, profil lissé par sections."""
    # sections : x avant-arrière -> (demi-largeur bas, demi-largeur haut, z bas, z ceinture, z toit, demi-largeur toit)
    S = [(-2.05, .62, .66, .42, .62, .64, .55), (-1.9, .78, .82, .26, .74, .78, .7), (-1.2, .82, .86, .2, .86, .92, .74), (-.62, .83, .87, .19, .92, 1.0, .74), (.02, .83, .87, .19, .94, 1.44, .58), (.8, .83, .87, .19, .96, 1.47, .58), (1.45, .82, .86, .2, .97, 1.36, .56), (1.9, .8, .84, .24, .96, 1.02, .62), (2.05, .68, .74, .4, .82, .86, .6)]
    ring = lambda q: [(-q[1], q[3]), (-q[2], (q[3]+q[4])/2), (-q[2]*.985, q[4]), (-q[6], q[5]), (q[6], q[5]), (q[2]*.985, q[4]), (q[2], (q[3]+q[4])/2), (q[1], q[3])]
    R_ = [[(y, s[0], z) for y, z in ring(s)] for s in S]
    for i in range(len(S)-1):
        for k in range(7):
            q = [R_[i][k], R_[i+1][k], R_[i+1][k+1], R_[i][k+1]]; glass = (k in (2, 4) and 3 <= i <= 6) or (k == 3 and i in (3, 6)); o.quad(q[::-1], DARK if glass else (235, 235, 235), GLASS if glass else TINT)
    o.quad(R_[0], (225, 225, 225), TINT); o.quad(R_[-1][::-1], (225, 225, 225), TINT)
    for s in (-1, 1):
        for x in (-1.28, 1.28):
            bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=.31, radius2=.31, depth=.2)
            for v in bm.verts: a, b, c = v.co; v.co = (c+s*.77, x+a, .31+b)
            o.push(bm, (24, 24, 25), FIX); bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=.2, radius2=.2, depth=.21)
            for v in bm.verts: a, b, c = v.co; v.co = (c+s*.775, x+a, .31+b)
            o.push(bm, (168, 170, 172), FIX)
        o.box(min(s*.42, s*.72), max(s*.42, s*.72), -2.04, -1.95, .58, .70, (236, 238, 236)); o.box(min(s*.5, s*.76), max(s*.5, s*.76), 1.98, 2.055, .7, .84, (150, 20, 22)); o.box(min(s*.86, s*1.02), max(s*.86, s*1.02), -.62, -.48, .92, 1.04, (40, 40, 42))
    o.box(-.26, .26, 2.03, 2.07, .5, .61, (236, 236, 230)); o.box(-.26, .26, -2.07, -2.03, .4, .51, (236, 236, 230)); o.box(-.7, .7, -2.045, -2.02, .3, .44, (30, 30, 32))

if __name__ == '__main__':
    L = build(); os.makedirs(os.path.join(SITE, 'a'), exist_ok=True); A, meta = {}, {}
    for i, k in enumerate(Wd.KINDS):
        P, N, C, I = L[k].data(); P = P*[-1, 1, 1] if False else P
        # Blender (x, y, z) -> site (x local, y haut, z = -profondeur) : façade tournée vers +z
        A[f'{k}_p'] = np.c_[-P[:, 0], P[:, 2], P[:, 1]].astype(np.float32); A[f'{k}_n'] = np.round(np.c_[-N[:, 0], N[:, 2], N[:, 1], np.zeros(len(N))]*127).astype(np.int8); A[f'{k}_c'] = C; A[f'{k}_i'] = I
        meta[k] = len(I)//3
    Wd.write_tile(os.path.join(SITE, 'a', 'kinds.bin'), {}, A); print(meta, os.path.getsize(os.path.join(SITE, 'a', 'kinds.bin'))//1024, 'Ko')
    if '--blend' in sys.argv: bpy.ops.wm.save_as_mainfile(filepath=os.path.join(WORK, 'objets.blend'))
