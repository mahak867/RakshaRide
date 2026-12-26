import numpy as np, mt, rider, hm
from mt import mi
from scipy.ndimage import gaussian_filter, zoom
P=rider.P; T4=mi.ScalarTransform4f; cache=rider.cache
def tnoise(n,s,seed): return gaussian_filter(np.random.default_rng(seed).normal(size=(n,n)),s,mode='wrap')
def unit(a): return (a-a.mean())/a.std()
def asphalt(wet=.55,scale=1.):
    def f():
        n=2048; ag=unit(tnoise(n,1.3,1))*.6+unit(tnoise(n,3,2))*.5; pat=unit(tnoise(n,90,3)); crack=np.abs(unit(tnoise(n,30,4)))<.022; crack=gaussian_filter(crack.astype(float),1.)
        c=.075+.018*ag+.012*pat+.012*unit(tnoise(n,14,5)); c=np.clip(c*(1-.7*crack),.012,.3); w=1/(1+np.exp(-(pat-(.7-wet*1.6))*5.)); col=np.stack([c*1.02,c,c*.95],-1)*(1-.45*w[...,None])
        r=np.clip(.62-.5*w+.05*ag,.06,.9); b=(ag*.5-crack*3)*(1-.93*w)
        return mi.load_dict({'type':'bumpmap','arbitrary':mt.tex(b.astype(np.float32)[...]),'scale':.004,'bsdf':{'type':'principled','base_color':mt.tex(col.astype(np.float32)),'roughness':mt.tex(r.astype(np.float32)),'specular':.5}})
    return cache(('asphalt',wet),f)
def quad(name,p,uv,b,emit=None,nee=True):
    p=np.array(p,float); n=np.cross(p[1]-p[0],p[3]-p[0]); n/=np.linalg.norm(n); T=np.array([[0,1,2],[0,2,3]])
    ex={}
    if emit is not None: ex={'e':{'type':'area','radiance':emit,**({} if nee else {'sampling_weight':0.})}}
    return mt.mesh(name,p,np.repeat(n[None],4,0),np.array(uv,float),T,b,ex)
def box(name,lo,hi,b,ex=None):
    import trimesh; m=trimesh.creation.box(bounds=[lo,hi]); m.unmerge_vertices(); return mt.mesh(name,np.array(m.vertices),np.array(m.vertex_normals),None,np.array(m.faces),b,ex or {})
def sky(kind='dusk'):
    h,w=256,512; y=np.linspace(np.pi/2,-np.pi/2,h)[:,None]; x=np.linspace(-np.pi,np.pi,w)[None]
    e=np.clip(np.sin(y),0,1); g=np.exp(-e*7); az=np.exp(-((x-.9)/1.1)**2)
    top=np.array([.035,.06,.14]); hor=np.array([.20,.16,.22]); sun=np.array([.95,.42,.16])
    I=top*(1-g[...,None])+hor*g[...,None]*.8+sun*(np.exp(-e*11)*az)[...,None]*.9
    cl=gaussian_filter(np.random.default_rng(5).normal(size=(h,w)),(3,22),mode='wrap'); cl=np.clip(cl/cl.std(),0,2)*np.exp(-((e-.22)/.16)**2); I=I+cl[...,None]*np.array([.16,.08,.09])*(.3+az[...,None])
    I=np.where(y[...,None]<0,np.array([.02,.02,.025]),I).astype(np.float32)
    return I
TXTFLIP=False
def facade(seed,w,h,shop=True):
    r=np.random.default_rng(seed); px=48; W,H=int(w*px),int(h*px); a=np.ones((H,W,3),np.float32)*np.array([[.34,.29,.22],[.22,.27,.30],[.36,.33,.30],[.30,.20,.17],[.20,.25,.20]][seed%5]); a*=(1+.12*gaussian_filter(r.normal(size=(H,W)),20)[...,None]*20); a*=np.clip(1-.35*np.abs(gaussian_filter(r.normal(size=(H,W)),(40,2)))[...,None]*8,.5,1)
    e=np.zeros((H,W,3),np.float32); fl=3.1
    for k in range(1,int(h/fl)):
        y1=H-int((k*fl+2.3)*px); y0=H-int((k*fl+.9)*px); a[H-int((k*fl+.08)*px):H-int((k*fl-.12)*px)]*=.55
        for x in np.arange(.7,w-1.3,2.1):
            x0,x1=int(x*px),int((x+1.2)*px); a[y1:y0,x0:x1]=.05; a[y1-5:y1,x0-5:x1+5]*=.6
            if r.random()<.42:
                c=np.array([[1,.72,.40],[1,.86,.62],[.72,.86,1]][r.integers(3)]); g=np.linspace(1,.45,y0-y1)[:,None,None]; e[y1:y0,x0:x1]=c*g*r.uniform(.5,1.5); e[y1:y0,(x0+x1)//2-1:(x0+x1)//2+2]=0; e[(y0+y1)//2-1:(y0+y1)//2+2,x0:x1]=0
    if shop:
        x=.3
        while x<w-2.5:
            ww=r.uniform(2.6,4.); x0,x1=int(x*px),int(min(x+ww,w-.3)*px); y0,y1=H-int(.3*px),H-int(2.4*px); c=np.array([[1,.88,.66],[.85,.95,1],[1,.74,.42]][r.integers(3)])
            hh,wd=y0-y1,x1-x0
            if r.random()<.8:
                yy=np.linspace(1,.35,hh)[:,None,None]; I=np.ones((hh,wd,3))*c*yy*.55; I*=1+.25*gaussian_filter(r.normal(size=(hh,wd)),(12,12))[...,None]*12
                ns=4
                for q in range(ns):
                    b=int(hh*(.30+.68*(q+1)/ns)); b0=int(hh*(.30+.68*q/ns)); u=2
                    while u<wd-3:
                        bw=int(r.integers(4,15)); bh=int((b-b0)*r.uniform(.45,.9)); pc=np.array([[.9,.2,.12],[.95,.7,.15],[.15,.45,.8],[.85,.85,.8],[.2,.6,.3],[.6,.35,.2],[.8,.3,.5]][r.integers(7)]); I[max(b-bh,0):b,u:min(u+bw,wd)]*=.25+1.1*pc*r.uniform(.5,1.1); u+=bw+int(r.integers(0,3))
                    I[b-2:b+1]*=.3
                for u in (0,wd//2-1,wd-3): I[:,u:u+3]*=.12
                dx=int(wd*r.uniform(.1,.6)); I[int(hh*.12):,dx:dx+34]=I[int(hh*.12):,dx:dx+34]*.25+c*.10
                e[y1:y0,x0:x1]=gaussian_filter(np.clip(I,0,3),(.6,.6,0))*1.5
            else:
                a[y1:y0,x0:x1]=.17+.05*np.sin(np.arange(hh)*1.3)[:,None,None]
            s0,s1=H-int(2.55*px),H-int(3.15*px); hc=np.array([[.75,.07,.04],[.03,.18,.62],[.04,.42,.16],[.85,.42,.03],[.9,.86,.76],[.45,.05,.30]][r.integers(6)]); e[s1:s0,x0:x1]=hc*.9; a[s1:s0,x0:x1]=.3
            from PIL import Image,ImageDraw,ImageFont
            nm=['TEA & SNACKS','MEDICALS','MOBILE REPAIR','TYRE WORKS','STATIONERY','BAKERY','OPTICALS','TAILOR','FRUIT JUICE','HARDWARE','XEROX','TEXTILES'][r.integers(12)]; im=Image.new('L',(wd*4,(s0-s1)*4)); d=ImageDraw.Draw(im); fs=84
            while True:
                f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',fs); bb=d.textbbox((0,0),nm,font=f)
                if bb[2]<wd*4*.9 or fs<20: break
                fs-=4
            d.text((wd*2,(s0-s1)*2),nm,font=f,fill=255,anchor='mm'); mk=np.asarray(im.resize((wd,s0-s1),Image.LANCZOS))[...,None]/255.
            if TXTFLIP: mk=mk[:,::-1]
            e[s1:s0,x0:x1]=e[s1:s0,x0:x1]*(1-mk)+mk*(np.array([1,.96,.86])*2.6 if hc.sum()<2. else np.array([.12,.02,.02]))
            x+=ww+.25
    return a,e
def street(S,z0=0.,seed=0,wet=.55,lamps=True,zr=(-120,60),city=True):
    """z0 = distance travelled; everything repeats every 44 m."""
    L=44.; asp=asphalt(wet); U=6.
    S['road']=quad('road',[[-7,0,zr[0]],[-7,0,zr[1]],[7,0,zr[1]],[7,0,zr[0]]],[[-7/U,(zr[0]+z0)/U],[-7/U,(zr[1]+z0)/U],[7/U,(zr[1]+z0)/U],[7/U,(zr[0]+z0)/U]],asp)
    pn=cache('paint',lambda:mi.load_dict({'type':'principled','base_color':mt.tex(np.clip(.5+.16*unit(tnoise(512,2,9))[...,None]*np.ones(3),.1,.8).astype(np.float32)),'roughness':.35}))
    for k in range(int((zr[0]+z0)//5.5)-1,int((zr[1]+z0)//5.5)+1):
        a=k*5.5-z0
        if a<zr[0] or a>zr[1]: continue
        S[f'ln{k}']=quad('ln',[[1.72,.004,a],[1.72,.004,a+2.6],[1.86,.004,a+2.6],[1.86,.004,a]],[[0,0],[0,2],[.1,2],[.1,0]],pn)
    for x in(-6.3,6.3): S[f'edge{int(x>0)}']=quad('edge',[[x,.004,zr[0]],[x,.004,zr[1]],[x+.12,.004,zr[1]],[x+.12,.004,zr[0]]],[[0,z0/2],[0,(zr[1]-zr[0]+z0)/2],[.05,(zr[1]-zr[0]+z0)/2],[.05,z0/2]],pn)
    con=cache('conc',lambda:mi.load_dict({'type':'principled','base_color':mt.tex(np.clip(.25+.05*unit(tnoise(512,6,8))[...,None]*np.ones(3),.05,.6).astype(np.float32)),'roughness':.7}))
    for sd in(-1,1):
        S[f'kerb{sd}']=box('kerb',[min(sd*7,sd*7.18),0,zr[0]],[max(sd*7,sd*7.18),.17,zr[1]],P((.3,.29,.27),.7)); S[f'walk{sd}']=quad('walk',[[min(sd*7.1,sd*10),.15,zr[0]],[min(sd*7.1,sd*10),.15,zr[1]],[max(sd*7.1,sd*10),.15,zr[1]],[max(sd*7.1,sd*10),.15,zr[0]]],[[0,z0/2],[0,(z0+200)/2],[1.5,(z0+200)/2],[1.5,z0/2]],con)
    dark=P((.05,.05,.055),.5,metallic=.5)
    if lamps:
        for k in range(int((zr[0]+z0)//22)-1,int((zr[1]+z0)//22)+1):
            z=k*22+6-z0
            if z<max(zr[0],-75) or z>zr[1]: continue
            for sd in(-1,1):
                if (k+(sd>0))%2: continue
                v,f=rider.tube([[sd*7.6,0,z],[sd*7.6,4,z],[sd*7.6,7.4,z],[sd*7.3,8.1,z],[sd*6.4,8.4,z],[sd*5.2,8.5,z]],np.array([[.08,.08],[.07,.07],[.055,.055],[.05,.05],[.045,.045],[.04,.04]]),10)
                S[f'pole{k}{sd}']=mt.mesh('pole',v,hm.normals(v,f),None,hm.tris(f),dark); S[f'lampb{k}{sd}']=box('lb',[sd*4.95-.35,8.42,z-.14],[sd*4.95+.35,8.52,z+.14],dark)
                S[f'lamp{k}{sd}']=quad('lamp',[[sd*4.95-.3,8.41,z-.11],[sd*4.95+.3,8.41,z-.11],[sd*4.95+.3,8.41,z+.11],[sd*4.95-.3,8.41,z+.11]],[[0,0],[1,0],[1,1],[0,1]],{'type':'diffuse'},{'type':'rgb','value':[3300,1850,760]})
    if city:
        W=[(-1,0,11.,13.),(-1,11.5,14.,9.8),(-1,26,17.5,16.5),(1,2,15.,10.),(1,17.6,12.,16.),(1,30.,13.6,12.6)]
        for i,(sd,z,w,h) in enumerate(W):
            fa,fe=cache(('fac',i),lambda:(lambda q:(mi.load_dict(P((0,0,0),.6)|{'base_color':mt.tex(q[0].astype(np.float32)[::-1])}),mt.tex(q[1].astype(np.float32)[::-1]*.55)))(facade(seed+i,w,h)))
            for k in range(-4,3):
                a=z+k*L-(z0%L)
                if a+w<zr[0] or a>zr[1]: continue
                x=sd*10.; p=[[x,.15,a],[x,.15,a+w],[x,h,a+w],[x,h,a]] if sd>0 else [[x,.15,a+w],[x,.15,a],[x,h,a],[x,h,a+w]]
                S[f'b{i}_{k}']=quad('b',p,[[0,0],[1,0],[1,1],[0,1]],fa,fe,nee=False)
    return S
def truck(S,z,x=.35):
    """front of a generic painted truck facing +z at distance z."""
    y=P((.75,.36,.03),.3,clearcoat=.6); r=P((.45,.03,.02),.35); k=P((.02,.02,.022),.5); g=P((.03,.04,.05),.05,specular=.8); ch=P((.6,.6,.62),.2,metallic=1.)
    B=lambda n,a,b,m,ex=None: S.__setitem__('t_'+n,box(n,[x+a[0],a[1],z+a[2]],[x+b[0],b[1],z+b[2]],m,ex))
    B('cab',(-1.15,.75,-2.),(1.15,2.55,0),y); B('top',(-1.2,2.5,-1.9),(1.2,2.95,.12),r); B('body',(-1.2,.9,-7.5),(1.2,3.3,-2.1),r); B('ws',(-1.0,1.65,-.02),(1.0,2.42,.03),g); B('bar',(-1.2,.5,-.1),(1.2,.78,.22),k); B('gr',(-.62,.86,-.02),(.62,1.42,.05),k)
    for i in range(5): B(f'g{i}',(-.6,.9+i*.11,.05),(.6,.93+i*.11,.07),ch)
    for i,xx in enumerate((-1.,1.)): B(f'w{i}',(xx-.16,0,-1.4),(xx+.16,.98,-.45),k); 
    for i,xx in enumerate((-.86,.86)):
        S[f't_rim{i}']={'type':'cylinder','p0':[x+xx,1.05,z],'p1':[x+xx,1.05,z+.09],'radius':.165,'b':{'type':'twosided','b':ch}}
        S[f't_hl{i}']={'type':'disk','to_world':T4().translate([x+xx,1.05,z+.08]).scale(.15),'b':{'type':'diffuse'},'e':{'type':'area','radiance':{'type':'rgb','value':[95,86,66]}}}
        S[f't_sp{i}']={'type':'spot','to_world':T4().look_at([x+xx,1.05,z+.14],[x+xx*.6,.75,z+14],[0,1,0]),'intensity':{'type':'rgb','value':[210,190,150]},'cutoff_angle':24,'beam_width':9}
    for i in range(5): S[f't_mk{i}']={'type':'sphere','center':[x-.9+i*.45,2.98,z+.13],'radius':.035,'b':{'type':'diffuse'},'e':{'type':'area','radiance':{'type':'rgb','value':[14,5,.6]},'sampling_weight':0.}}
    return S
def cam(o,c,fov,w=1280,h=720,spp=32,ap=0.,fd=None,seed=0):
    fd=fd or float(np.linalg.norm(np.array(o)-np.array(c))); t={'type':'thinlens','aperture_radius':ap,'focus_distance':fd} if ap else {'type':'perspective'}
    return dict(t,fov=fov,fov_axis='x',to_world=T4().look_at([float(q) for q in o],[float(q) for q in c],[0,1,0]),film={'type':'hdrfilm','width':w,'height':h,'rfilter':{'type':'box'}},sampler={'type':'independent','sample_count':spp,'seed':seed})
def render(S,camd,skyk=1.,depth=7,extra=None,seed=0):
    d={'type':'scene','integrator':{'type':'aov','aovs':'alb:albedo,nn:sh_normal,pp:position','img':{'type':'path','max_depth':depth}},'cam':camd,**S,**(extra or {})}
    if skyk: d['sky']={'type':'envmap','bitmap':mi.Bitmap(sky()*skyk),'to_world':T4().rotate([0,1,0],180)}
    r=np.array(mi.render(mi.load_dict(d),seed=seed)); return r
