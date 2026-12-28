"""Jardins accessibles : part des espaces extérieurs atteignables à pied depuis la rue."""
import sys; sys.path.insert(0,'tools')
import world as W, numpy as np, shapely, glob
from common import *
from scipy import ndimage as ndi
from PIL import Image, ImageDraw
import gzip,struct,json,numpy as np,sys
def rd(p):
    b=gzip.decompress(open(p,'rb').read()); n=struct.unpack('<I',b[:4])[0]; h=json.loads(b[4:4+n]); return {k:np.frombuffer(b,t,int(np.prod(s)),4+n+o).reshape(s) for k,(t,s,o) in h['s'].items()}
W.prep()
def zone(cx, cz, r, name):
    s=5; n=int(2*r*s); x0,y1=E0+cx-r,N0-cz+r; im=Image.new('L',(n,n)); d=ImageDraw.Draw(im); k=0
    for ti in range(int((cx-r)//TILE),int((cx+r)//TILE)+1):
        for tj in range(int((-cz-r)//TILE),int((-cz+r)//TILE)+1):
            t=rd(f'site/w/{ti}_{tj}.bin'); 
            if 'sg' not in t: continue
            g=t['sg'].reshape(-1,6).astype(float)/100; ox,oy=E0+(ti+.5)*TILE,N0+(tj+.5)*TILE
            for a in g: d.line([((ox+a[0]-x0)*s,(y1-(oy-a[1]))*s),((ox+a[2]-x0)*s,(y1-(oy-a[3]))*s)],fill=255,width=1); k+=1
    wall=np.array(im)>0; blocked=ndi.distance_transform_edt(~wall)<.36*s
    bx=shapely.box(x0,y1-2*r,x0+2*r,y1); b=Image.new('L',(n,n)); db=ImageDraw.Draw(b)
    for q in W.bl:
        if q.p.intersects(bx): db.polygon([((x-x0)*s,(y1-y)*s) for x,y,*_ in q.p.exterior.coords],fill=255)
    inb=np.array(b)>0; rdm=Image.new('L',(n,n)); dr=ImageDraw.Draw(rdm)
    for g in W.polys(W.RP.intersection(bx)): dr.polygon([((x-x0)*s,(y1-y)*s) for x,y,*_ in g.exterior.coords],fill=255)
    road=np.array(rdm)>0; free=~blocked&~inb; lab,m=ndi.label(free); ids=np.unique(lab[road&free]); ok=np.isin(lab,ids[ids>0]); out=~inb&free
    sz=np.bincount(lab[free&~ok]) if (free&~ok).any() else np.zeros(1); big=np.sort(sz)[::-1][:6]/s/s
    print(name,'segments',k,'| accessible %.1f %%'%(100*(ok&out).sum()/out.sum()),'| poches fermées > 20 m² :',int((sz/s/s>20).sum()),'plus grandes',big.round().tolist())
    Image.fromarray(np.uint8(np.stack([np.where(inb,90,np.where(ok,70,np.where(free,255,0))),np.where(inb,90,np.where(ok,170,60)),np.where(inb,90,70)],-1))).resize((700,700)).save(f'work/acc_{name}.png')
Z=[(-150,-150,250,'centre'),(120,230,200,'college'),(-870,460,200,'mousseaux'),(-350,250,200,'ouest')]
for z in Z: zone(*z)
