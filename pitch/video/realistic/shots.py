import sys,os,time,math; import numpy as np, rider, face, mt, hm, world as W
from mt import mi; from PIL import Image; from scipy.ndimage import map_coordinates, gaussian_filter
OUT='/tmp/fallguard-scenes/fr'; FPS=12.5; RX=5.0; T4=mi.ScalarTransform4f; P=rider.P
R=lambda *a: np.array(a,float)
def ez(x,a,b): u=np.clip((x-a)/(b-a),0,1); return u*u*(3-2*u)
def lens(S,on=1.):
    v,n,f=rider.cache('scoot',rider.scooter)['lens_head']; S['lens']=mt.mesh('lens',v,n,None,f,rider.MAT['lens'],{'e':{'type':'area','radiance':{'type':'rgb','value':[6*on,5.6*on,4.6*on]},'sampling_weight':0.}})
def hl(S,o,d,k=1.): S['hl']={'type':'spot','to_world':T4().look_at([float(q) for q in o],[float(q) for q in np.array(o)+d],[0,1,0]),'intensity':{'type':'rgb','value':[34*k,31*k,25*k]},'cutoff_angle':30,'beam_width':9}
def softkey(o,c,s,col):
    """soft light panel at o facing c"""
    o,c=R(*o),R(*c); d=c-o; d/=np.linalg.norm(d); u=np.cross([0,1,0],d); u/=np.linalg.norm(u); v=np.cross(d,u); return {'key':W.quad('key',[o-u*s-v*s,o+u*s-v*s,o+u*s+v*s,o-u*s+v*s],[[0,0],[1,0],[1,1],[0,1]],{'type':'null'},{'type':'rgb','value':col})}
def project(cam,p,w,h):
    o,c,fov=cam; f=R(*c)-R(*o); f/=np.linalg.norm(f); r=np.cross(f,[0,1,0]); r/=np.linalg.norm(r); u=np.cross(r,f); q=np.asarray(p)-R(*o); z=q@f; k=(w/2)/math.tan(math.radians(fov)/2); return np.stack([w/2+(q@r)/z*k,h/2-(q@u)/z*k],-1),z
def mblur(rgb,pos,cam,vel,mask,sh=.5,n=9):
    """blur moving pixels along their screen velocity. vel = world motion per output frame (m)."""
    H_,W_=rgb.shape[:2]; a,_=project(cam,pos.reshape(-1,3),W_,H_); b,_=project(cam,(pos-np.array(vel)).reshape(-1,3),W_,H_); d=np.clip(np.nan_to_num(a-b),-60,60).reshape(H_,W_,2)*sh*mask[...,None]
    d=gaussian_filter(d,(3,3,0)); yy,xx=np.mgrid[0:H_,0:W_]; acc=0
    for s in np.linspace(-.5,.5,n): 
        acc=acc+np.stack([map_coordinates(rgb[...,k],[yy+d[...,1]*s,xx+d[...,0]*s],order=1,mode='nearest') for k in range(3)],-1)
    return acc/n
def rideS(t,head=(0,0,0),blink=0.,roll=0.,street=True,z0=0.,v=11.1,rider_=True,bob=0.):
    mt.XF[0]=(hm.rot([0,0,1],roll),R(RX,bob,0)); S={}
    if rider_: S=rider.build(head=head,blink=blink); S.pop('_h')
    rider.add_scooter(S,skip=('lens_head',)); lens(S); mt.XF[0]=None
    if street: W.street(S,z0=z0+v*t)
    return S
def bk(t,ts): return max([math.exp(-((t-a)/.055)**2) for a in ts]+[0])*.95
def shotA(t,spp,w,h):
    u=ez(t,-.4,3.9); bob=.004*math.sin(t*9); S=rideS(t,head=(-4+3*math.sin(t*1.1),1.2*math.sin(t*1.7),1.*math.sin(t*.9)),blink=bk(t,[1.3]),roll=.6*math.sin(t*1.3),bob=bob,z0=3); hl(S,R(RX,1.0,.75),R(0,-.11,1))
    o=R(RX-2.0+.85*u,1.0+.42*u,3.75-1.45*u); c=R(RX-.12,1.02+.24*u,-.2); fov=42; k=softkey((RX-2.6,2.9,3.6),(RX,1.2,-.2),.8,[9,7,5])
    return S,(o,c,fov),k,.012,float(np.linalg.norm(o-R(RX,1.4,-.2))),dict(v=11.1)
def shotB(t,spp,w,h):
    zt=-32+27.5*(t/4.); g=ez(t,.7,1.1)*(1-ez(t,1.9,2.4)); S=rideS(t,head=(-2-30*g+2*math.sin(t*1.3),2*math.sin(t*1.7)+5*g,0),blink=bk(t,[.62,2.15]),bob=.003*math.sin(t*9),z0=45); hl(S,R(RX,1.0,.75),R(0,-.11,1)); W.truck(S,zt,RX-2.55)
    o=R(RX-.38,1.5,1.72); a=math.radians(5.2); c=o+R(-math.sin(a),-.055,-math.cos(a))*2; k=softkey((RX-1.7,2.6,2.6),(RX,1.4,-.2),.7,[8,6.4,4.6]); return S,(o,c,45),k,.012,2.0,dict(v=11.1,truck=(RX-2.55,zt),ring=ez(t,.2,.6))
def gravel(S,c,n=900,r=(1.6,2.6),seed=3):
    import trimesh; q=np.random.default_rng(seed); b=trimesh.creation.icosphere(subdivisions=1); V=[];F=[];k=0
    for i in range(n):
        s=q.uniform(.0025,.0085)*q.uniform(.6,1.4); v=b.vertices*q.uniform(.55,1.2,3)*s*(1+.25*q.normal(size=(len(b.vertices),1))); p=q.normal(size=2)*np.array(r)*.5; v=v@hm.rot([q.random(),1,q.random()],q.uniform(0,360)).T+[c[0]+p[0],s*.45,c[2]+p[1]]; V.append(v); F.append(b.faces+k); k+=len(v)
    V=np.concatenate(V); F=np.concatenate(F); S['gravel']=mt.mesh('gravel',V,None,None,F,P((.24,.20,.16),.9))
def shotC1(t,spp,w,h):
    roll=-(5+48*ez(t,.1,1.35)**1.3); S=rideS(t,head=(0,0,-roll*.45),roll=roll,z0=80,v=9.); S['hl']=None; S.pop('hl'); hl(S,R(RX+.6,.8,.7),R(.25,-.1,1)); gravel(S,(RX+.2,0,3.0-9*t*.35),1100,(3.2,5.))
    o=R(RX-1.7,.42,3.5); c=R(RX+.15,.72,-.1); return S,(o,c,44),softkey((RX-2.4,2.8,3.2),(RX,1.,0),.9,[8,6.3,4.4]),.01,3.9,dict(v=9.,roll=roll)
LR=-71.
_o=rider.scooter
def _sc():
    d=dict(_o())
    for k in('phone_body','glass_cam'):
        v,n,f=d[k]; v=v*[1,1,-1]+[0,0,-.15]; n=n*[1,1,-1]; v=v-(np.array([0,.616,-.788])*.0108 if k=='glass_cam' else 0); d[k]=(v,n,np.asarray(f)[:,::-1])
    return d
rider.scooter=_sc
def lying(S,x,z,yaw,wh=0.,screen=None):
    d=rider.cache('scoot',rider.scooter); ex=d['metal_exhaust']; d['metal_exhaust']=(ex[0]-[.078,0,0],ex[1],ex[2])
    Rm=hm.rot([0,1,0],yaw)@hm.rot([0,0,1],LR); m=min((v@Rm.T)[:,1].min() for v,_,_ in rider.cache('scoot',rider.scooter).values()); t=R(x,-m-.012,z); mt.XF[0]=(Rm,t); rider.add_scooter(S,skip=('lens_head',)); lens(S,.9)
    if screen is not None: S['screen']=phonescreen(screen)
    mt.XF[0]=None; d['metal_exhaust']=ex; o=Rm@R(0,1.0,.72)+t; hl(S,o,Rm@R(0,-.02,1),.7); return Rm,t
# phone face in scooter coordinates (sculta X,Y,Z -> -x,z,y); body is 74 x 155 mm, tilted 38 deg about X
def phonepts(e=0.0004,m=.0025):
    a=math.radians(38); u=R(0,math.cos(a),math.sin(a)); n=R(0,math.sin(a),-math.cos(a)); c=R(0,1.135,-.075)+n*(.0052+e); r=R(-1,0,0)
    return np.array([c+r*sx*(.037-m)+u*sy*(.0775-m) for sx,sy in((-1,1),(1,1),(1,-1),(-1,-1))])  # TL TR BR BL as the rider sees it
def phonescreen(col,k=1.):
    p=phonepts(); return W.quad('scr',p[::-1],[[0,0],[1,0],[1,1],[0,1]],{'type':'principled','base_color':{'type':'rgb','value':.02},'roughness':.1},{'type':'rgb','value':[c*k for c in col]})
def sparks(S,c,t,n=46):
    q=np.random.default_rng(int(t*1000)); V=[];F=[];k=0
    for i in range(n):
        d=q.normal(size=3)*[.55,.35,.5]+[0,.35,-.9]; d/=np.linalg.norm(d); a=R(*c)+d*q.uniform(.02,.7); a[1]=abs(a[1])+.01; b=a+d*q.uniform(.015,.06); v,f=rider.tube([a,(a+b)/2,b],.0016,5); V.append(v); F.append(f+k); k+=len(v)
    V=np.concatenate(V); F=np.concatenate(F); S['sparks']=mt.mesh('sp',V,None,None,hm.tris(F),{'type':'diffuse'},{'e':{'type':'area','radiance':{'type':'rgb','value':[60,26,7]},'sampling_weight':0.}})
def shotC2(t,spp,w,h):
    u=1-(1-min(t/1.25,1))**2; S={}; z=-5.2+5.0*u; yaw=-8+46*u; lying(S,RX+.35,z,yaw); W.street(S,z0=120); gravel(S,(RX+.2,0,.6),1600,(2.6,3.6))
    if t<1.1: sparks(S,(RX+.75,.02,z+.1),t); S['splight']={'type':'point','position':[RX+.75,.18,z+.1],'intensity':{'type':'rgb','value':[1.6*(1-u),.75*(1-u),.22*(1-u)]}}
    o=R(RX-1.35,.34,2.5); c=R(RX+.2,.3,-.6); return S,(o,c,48),softkey((RX-2.6,2.6,2.6),(RX,.4,0),.9,[6,4.8,3.4]),.008,3.2,dict(v=0.)
def rider_down(S,x,z,yaw,br=0.):
    # lying on his back beside the road, breathing; no injuries shown
    X=hm.rot([0,1,0],yaw)@hm.rot([1,0,0],-90); mt.XF[0]=(X,R(0,0,0)); mt.XF[0]=None
    def b(): return None
    o=X@R(0,1.0,-.45); mt.XF[0]=(X,R(x,.045,z)-R(o[0],0,o[2])-R(0,(X@R(0,0,-.455))[1],0)); s=rider.build(lie=True,lean=12,head=(-16,8,0),blink=.95); s.pop('_h'); mt.XF[0]=None
    for k,v in s.items(): S['r_'+k]=v
def shotL(t,spp,w,h):
    S={}; lying(S,RX+.35,-.2,38,screen=(1.2,.35,.04) if t>3.2 else (.9,.88,.8)); W.street(S,z0=120); gravel(S,(RX+.2,0,.6),1600,(2.6,3.6)); rider_down(S,RX-.1,-2.7,60)
    u=ez(t,-.5,4.5); o=R(RX-1.5+.35*u,.62+.12*u,2.35-.45*u); c=R(RX+.15,.33,-.9); return S,(o,c,46),softkey((RX-2.8,2.9,1.8),(RX,.3,-1.4),.9,[8,6.3,4.6]),.007,2.6,dict(v=0.)
def camroll(cam,deg): return cam
def shotD(t,spp,w,h):
    S={}; Rm,tr=lying(S,RX+.35,-.2,38,screen=(1.9,.42,.03)); W.street(S,z0=120); gravel(S,(RX+.2,0,.6),1600,(2.6,3.6))
    q=phonepts()@Rm.T+tr; c=q.mean(0); X=nrm(q[1]-q[0]); Y=nrm(q[0]-q[3]); vd=np.cross(X,Y)
    u=ez(t,-.5,5.8); d=.60-.05*u; an=math.radians(9); up=nrm(Y*math.cos(an)+X*math.sin(an)); rt=np.cross(-vd,up); o=c+vd*d-rt*.05+up*.05; sh=-rt*.095-up*.012
    return S,(o+sh,c+sh,36,up),softkey(tuple(c+vd*1.1+R(0,.9,.3)),tuple(c),.4,[2.6,2.2,1.9]),.006,d,dict(v=0.,quad=q.tolist())
def nrm(v): v=np.asarray(v,float); return v/np.linalg.norm(v)
def shotE(t,spp,w,h):
    S={}; g=ez(t,1.2,1.6)*(1-ez(t,2.6,3.)); mt.XF[0]=(hm.rot([0,1,0],0),R(0,0,0))
    mor={'macrodetails/caucasian-female-young':.55,'macrodetails/african-female-young':.22,'macrodetails/asian-female-young':.23,'macrodetails/universal-female-young-averagemuscle-averageweight':1.,'head/head-oval':.5,'mouth/mouth-lowerlip-volume-incr':.25,'mouth/mouth-angles-up':.55,'eyebrows/eyebrows-angle-up':.6,'eyebrows/eyebrows-trans-up':.35}
    s=rider.build(lean=8,head=(9*g+1.2*math.sin(t*1.4),2+3*g+1.*math.sin(t*1.1),0),blink=bk(t,[.9,3.1]),mor=mor,skin='young_asian_female',female=True,cap=True,coat=True); h_=s.pop('_h'); s.pop('shoes',None); S.update(s); mt.XF[0]=None; e=(h_.joint('eye.L')+h_.joint('eye.R'))*.05
    wall=P((.52,.58,.60),.6); S['wall']=W.quad('wall',[[-5,-1,-4.2],[6,-1,-4.2],[6,4,-4.2],[-5,4,-4.2]],[[0,0],[1,0],[1,1],[0,1]],wall); S['ceil']=W.quad('ce',[[-5,2.75,-4.2],[6,2.75,-4.2],[6,2.75,3],[-5,2.75,3]],[[0,0],[1,0],[1,1],[0,1]],P((.6,.6,.6),.8)); S['floor']=W.quad('fl',[[-5,0,3],[6,0,3],[6,0,-4.2],[-5,0,-4.2]],[[0,0],[1,0],[1,1],[0,1]],P((.35,.38,.38),.25))
    for i,(x,z) in enumerate(((-2.6,-2.9),(.2,-2.9),(2.8,-2.9),(-1.2,-.6),(1.8,-.6))): S[f'pan{i}']=W.quad('pan',[[x-.6,2.72,z-.15],[x+.6,2.72,z-.15],[x+.6,2.72,z+.15],[x-.6,2.72,z+.15]],[[0,0],[1,0],[1,1],[0,1]],{'type':'diffuse'},{'type':'rgb','value':[5.5,6.2,6.6]})
    for i,(x0,x1,y0,y1,c_) in enumerate(((-3.4,-2.2,.0,2.15,(.30,.42,.44)),(1.2,2.5,.0,2.15,(.30,.42,.44)),(-1.7,.7,1.25,2.1,(.75,.77,.78)))): S[f'pr{i}']=W.box('pr',[x0,y0,-4.2],[x1,y1,-4.14],P(c_,.4))
    for i,(x,y,c_) in enumerate(((-1.45,1.7,(.1,1.6,.6)),(2.9,1.6,(.2,.9,2.2)),(3.15,1.6,(2.2,.5,.1)),(-3.9,1.5,(1.8,1.5,1.)))): S[f'li{i}']=W.quad('li',[[x,y,-4.1],[x+.22,y,-4.1],[x+.22,y+.14,-4.1],[x,y+.14,-4.1]],[[0,0],[1,0],[1,1],[0,1]],{'type':'diffuse'},{'type':'rgb','value':[q*2 for q in c_]},nee=False)
    S['bed']=W.box('bed',[2.0,.45,-3.4],[4.2,.7,-2.4],P((.7,.72,.74),.8)); S['desk']=W.box('desk',[-1.6,e[1]-.62,.02],[1.6,e[1]-.58,1.],P((.45,.40,.34),.35))
    m0=R(e[0]+.42,e[1]-.56,.62) # monitor back edge, right foreground
    mt.XF[0]=(hm.rot([0,1,0],-28),m0); S['mon']=W.box('mon',[-.26,0.02,-.012],[.26,.36,.012],P((.03,.03,.035),.4)); S['mscr']=W.quad('ms',[[.25,.03,-.0125],[-.25,.03,-.0125],[-.25,.35,-.0125],[.25,.35,-.0125]],[[0,0],[1,0],[1,1],[0,1]],{'type':'diffuse'},{'type':'rgb','value':[3.4,4.6,6.]}); mt.XF[0]=None
    u=ez(t,-.5,5.); o=R(e[0]-.42+.10*u,e[1]+.02,1.45-.12*u); a=math.radians(-9); d=nrm(R(e[0]+.235,e[1]-.075,0)-o); return S,(o,o+d*1.4,40),softkey((e[0]-.9,e[1]+.35,1.7),(e[0],e[1],0),.6,[4.6,4.1,3.5]),.011,float(np.linalg.norm(o-R(*e))),dict(v=0.,sky=.0)
def ambtex():
    from PIL import ImageDraw,ImageFont; im=Image.new('RGB',(620,140),(200,202,204)); ImageDraw.Draw(im).text((310,70),'AMBULANCE',font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',84),fill=(170,12,12),anchor='mm'); return mt.tex(((np.asarray(im)/255.)**2.2).astype(np.float32))
def shotE2(t,spp,w,h):
    S={}; W.street(S,z0=120); lying(S,RX+.35,1.3,38); z=-15+10*(1-(1-min(t/1.8,1))**2); x=RX-1.7; wh=P((.78,.79,.8),.25,clearcoat=.8); B=lambda n,a,b,m,ex=None: S.__setitem__('a_'+n,W.box(n,[x+a[0],a[1],z+a[2]],[x+b[0],b[1],z+b[2]],m,ex))
    B('hood',(-.88,.42,-1.),(.88,1.05,0),wh); B('cab',(-.88,.42,-5.),(.88,2.25,-.75),wh); B('ws',(-.76,1.12,-.80),(.76,1.85,-.72),P((.02,.03,.04),.05,specular=.8,clearcoat=1.)); B('st',(-.885,.80,-5.),(.885,.92,.008),P((.6,.02,.02),.3)); B('gr',(-.4,.55,-.02),(.4,.78,.02),P((.02,.02,.02),.4)); B('bmp',(-.9,.3,-.2),(.9,.45,.08),P((.05,.05,.055),.5)); B('bar',(-.62,2.25,-1.35),(.62,2.31,-1.1),P((.1,.1,.1),.4))
    f=int(t*5)%2
    for i,(xx,col) in enumerate(((-.38,(30,.8,.5)),(.38,(.6,2.4,34)))):
        on=1. if (i==f) else .08; B(f'be{i}',(xx-.22,2.31,-1.32),(xx+.22,2.44,-1.13),{'type':'diffuse'},{'e':{'type':'area','radiance':{'type':'rgb','value':[c*on for c in col]},'sampling_weight':0.}}); S[f'a_pl{i}']={'type':'point','position':[x+xx,2.6,z-.9],'intensity':{'type':'rgb','value':[c*on*.55 for c in col]}}
    for i,xx in enumerate((-.66,.66)):
        S[f'a_hl{i}']={'type':'disk','to_world':T4().translate([x+xx,.76,z+.03]).scale(.11),'b':{'type':'diffuse'},'e':{'type':'area','radiance':{'type':'rgb','value':[60,58,52]}}}; S[f'a_sp{i}']={'type':'spot','to_world':T4().look_at([x+xx,.76,z+.1],[x+xx+.4,.3,z+12],[0,1,0]),'intensity':{'type':'rgb','value':[70,66,58]},'cutoff_angle':26,'beam_width':9}
        for j,zz in enumerate((-.85,-4.)): S[f'a_wh{i}{j}']={'type':'sphere','center':[x+xx*.92,.33,z+zz],'radius':.33,'b':P((.02,.02,.02),.8)}
    S['a_txt']=W.quad('atx',[[x-.62,1.90,z-.742],[x+.62,1.90,z-.742],[x+.62,2.18,z-.742],[x-.62,2.18,z-.742]],[[0,0],[1,0],[1,1],[0,1]],{'type':'principled','base_color':rider.cache('amb',ambtex),'roughness':.4})
    o=R(RX-1.0,.55,4.3); c=R(RX-.75,.85,-2.); return S,(o,c,46),softkey((RX-2.8,2.9,4.),(RX,.4,1.),.8,[4,3.2,2.4]),.012,3.3,dict(v=0.)
def pothole():
    def f():
        n=760; s=1.7; x=np.linspace(-s,s,n); X,Z=np.meshgrid(x,x,indexing='ij'); q=lambda sg,sd: W.unit(W.tnoise(n,sg,sd)); a=np.arctan2(Z/.24,X/.31); r=np.hypot(X/.31,Z/.24); r=r*(1+.10*np.sin(3*a+1)+.06*np.sin(5*a+.4)+.035*np.sin(11*a))+.035*q(7,2)
        d=np.clip((1.02-r)/.28,0,1); d=d*d*(3-2*d); hgt=-.07*d*(1+.10*q(9,5))+d*(.006*q(4,6)+.004*q(1.6,7)); rim=np.exp(-((r-1.05)/.05)**2)*.004*q(5,8); ag=q(1.2,9); hgt=hgt+rim+(1-d)*(.0009*ag+.0008*q(60,3)); 
        cr=np.exp(-(np.abs(q(26,12))/.035)**2)*np.exp(-np.clip(r-1,0,9)/.55); hgt-=cr*.006
        base=.085+.016*ag+.006*q(3,4)+.010*q(60,13)+.02*np.clip(q(.8,21)-1.6,0,2); col=np.stack([base*1.02,base,base*.95],-1); dirt=np.stack([.105+.02*q(3,14),.09+.018*q(3,14),.075+.015*q(3,14)],-1); k=np.clip(d*1.3,0,1)[...,None]; col=col*(1-k)+dirt*k*(.75+.3*q(8,15)[...,None]*.5); fr=np.exp(-((r-1.02)/.07)**2)[...,None]; col=col*(1-.4*fr)+fr*.4*np.array([.16,.15,.14]); col*=(1-.65*cr[...,None]); col=np.clip(col,.01,.5)
        P_=np.stack([X,hgt,Z],-1).reshape(-1,3); i=np.arange((n-1)*n).reshape(n-1,n)[:,:-1].ravel(); F=np.stack([i,i+1,i+n+1,i+n],-1); uv=np.stack([(Z+s)/(2*s),(X+s)/(2*s)],-1).reshape(-1,2)
        return P_,hm.normals(P_,F),uv,hm.tris(F),mt.tex(col.astype(np.float32)[::-1]),mt.tex(np.clip(.55+.1*ag-.25*(q(60,13)>.6),.15,.9).astype(np.float32)[::-1])
    return rider.cache('poth',f)
def shotF(t,spp,w,h):
    S={}; mt.XF[0]=None; p,n,uv,f,c_,r_=pothole(); S['road']=mt.mesh('ph',p,n,uv,f,{'type':'twosided','b':{'type':'principled','base_color':c_,'roughness':r_,'specular':.5}})
    S['water']=W.quad('wat',[[-.3,-.050,-.26],[-.3,-.050,.26],[.3,-.050,.26],[.3,-.050,-.26]],[[0,0],[1,0],[1,1],[0,1]],{'type':'principled','base_color':{'type':'rgb','value':[.028,.022,.016]},'roughness':.03,'specular':.9})
    st={}; W.street(st,z0=3); 
    for k,v in st.items():
        if not k.startswith(('road','ln','edge')): S['s_'+k]=v
    q=np.random.default_rng(8); gravel(S,(.05,0,0),260,(1.0,.8),5); S['rd2']=W.quad('rd2',[[-7,-.004,-60],[-7,-.004,40],[7,-.004,40],[7,-.004,-60]],[[0,0],[0,16],[2.3,16],[2.3,0]],W.asphalt(.55)) if False else None; S.pop('rd2')
    for i,(x0,x1,z0,z1) in enumerate(((-7,-1.69,-60,40),(1.69,7,-60,40),(-1.7,1.7,-60,-1.69),(-1.7,1.7,1.69,40))): S[f'rd{i}']=W.quad('rd',[[x0,0,z0],[x0,0,z1],[x1,0,z1],[x1,0,z0]],[[x0/6,z0/6],[x0/6,z1/6],[x1/6,z1/6],[x1/6,z0/6]],W.asphalt(.45))
    u=ez(t,-.3,3.6); o=R(-.42+.30*u,.60+.16*u,1.75-.22*u); c=o+R(.27-.10*u,-.40-.05*u,-1.); return S,(o,c,54),softkey((-1.5,1.6,-1.2),(0,0,0),.6,[8,7.4,6.6]),.004,float(np.linalg.norm(o-R(0,0,0))),dict(v=0.,grid=t)
SH={'A':(shotA,3.5),'B':(shotB,4.),'C1':(shotC1,1.3),'C2':(shotC2,1.2),'L':(shotL,4.),'D':(shotD,5.6),'E':(shotE,4.6),'E2':(shotE2,1.8),'F':(shotF,4.)}
EXP={'E':1.45,'F':1.35}
def frame(n,t,spp=20,w=1280,h=720,seed=0,save=None):
    fn,_=SH[n]; S,cam,key,ap,fd,m=fn(t,spp,w,h); S={k:v for k,v in S.items() if v is not None}
    cd=W.cam(cam[0],cam[1],cam[2],w,h,spp,ap,fd); 
    if len(cam)>3: cd['to_world']=T4().look_at([float(q) for q in cam[0]],[float(q) for q in cam[1]],[float(q) for q in cam[3]])
    im=W.render(S,cd,m.get('sky',1.),6,key,seed=seed); import pyoidn
    c=np.ascontiguousarray(np.nan_to_num(im[...,:3]),np.float32); c=pyoidn.denoise(c,np.ascontiguousarray(np.clip(im[...,3:6],0,1),np.float32),np.ascontiguousarray(im[...,6:9],np.float32),hdr=True); pos=im[...,9:12]
    if m.get('v'): 
        q=(pos-R(RX,0,0))@hm.rot([0,0,1],m.get('roll',0.)); far=((np.abs(q[...,0])>.66)|(q[...,2]<-1.35)|(q[...,1]<.03)|(q[...,2]>1.4)|(q[...,1]>1.95)); far&=np.abs(pos).sum(-1)>1e-4; mk=gaussian_filter(far.astype(float),1.2)*far
        c=mblur(c,pos,cam[:3],(0,0,-m['v']/FPS),mk)
    if 'truck' in m:   # radio beacon rings on the road, drawn in world space
        g=(pos[...,1]<.02)&(np.abs(pos).sum(-1)>1e-4); 
        for (x,z,p0) in((RX,0.,0.),(m['truck'][0],m['truck'][1],.5)):
            rr=np.hypot(pos[...,0]-x,pos[...,2]-z)
            for k in range(3):
                r=((t*.9+p0+k/3)%1)*5.5; c=c+(np.exp(-((rr-r)/(.045+.01*np.abs(pos[...,2])))**2)*(1-r/5.5)*g*m['ring'])[...,None]*np.array([.10,.75,1.1])*.8
    if 'grid' in m:
        a=ez(t,1.5,2.1); sw=-1.2+2.6*ez(t,1.4,2.4); X,Y,Z=pos[...,0],pos[...,1],pos[...,2]; on=(np.abs(X)<.72)&(np.abs(Z)<.62)&(Z<sw); L=lambda q: np.exp(-((np.abs((q/.12+.5)%1-.5)*.12)/.0028)**2); dp=np.clip(-Y/.07,0,1); gc=np.array([1.1,.78,.02])*(1-dp[...,None])+np.array([1.5,.22,.02])*dp[...,None]
        c=c*(1-.25*(on*a)[...,None])+((np.maximum(L(X),L(Z))*on*a)[...,None]*gc)*.9; e=np.exp(-((Z-sw)/.012)**2)*(np.abs(X)<.72)*(sw<.62)*a; c=c+e[...,None]*np.array([1.6,1.1,.1])
        th=np.arctan2(Z/.24,X/.31); re=np.hypot(X/.31,Z/.24)*(1+.10*np.sin(3*th+1)+.06*np.sin(5*th+.4)+.035*np.sin(11*th)); c=c+(np.exp(-((re-1.0)/.014)**2)*ez(t,2.,2.5)*on)[...,None]*np.array([2.2,.55,.04])
    full=np.concatenate([c,im[...,3:9]],-1); o=face.finish(full,EXP.get(n,1.1),grain=0.,dn=False)
    if save: Image.fromarray(o).save(save)
    return o,cam,m
if __name__=='__main__':
    if sys.argv[1]=='test':
        for a in sys.argv[2:]:
            n,t=a.split(':'); t0=time.time(); frame(n,float(t),16,960,540,save=f'/tmp/fallguard-scenes/t_{n}.png'); print(n,round(time.time()-t0,1),flush=True)
    else:
        for n in sys.argv[2:]:
            os.makedirs(f'{OUT}/{n}',exist_ok=True); N=int(math.ceil(SH[n][1]*FPS))+1
            for i in range(0,N,int(os.environ.get('STEP','1'))):
                p=f'{OUT}/{n}/{i:04d}.png'
                if os.path.exists(p): continue
                t0=time.time(); frame(n,i/FPS,int(os.environ.get('SPP','20')),seed=i,save=p); print(n,i,N,round(time.time()-t0,1),flush=True)
