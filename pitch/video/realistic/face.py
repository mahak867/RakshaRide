import numpy as np, hm, mt, os
from mt import mi
from scipy.ndimage import gaussian_filter, map_coordinates
from PIL import Image
TX='/tmp/fallguard-scenes/vrm-avatar-maker/web/assets/textures'
rng=np.random.default_rng(7)
SCALE=.1 # dm -> m
def skin_maps(who,tint=(.66,.53,.46),size=4096,beard=0.):
    c,_=mt.srgb(f'{TX}/skin_{who}.jpg',(size,size))
    l=c.mean(-1,keepdims=True); 
    c=c**1.12; c=c*np.array(tint,np.float32)
    # subtle blotchy colour variation (blood / melanin)
    def noise(s,seed):
        n=np.random.default_rng(seed).normal(size=(size//4,size//4)).astype(np.float32); n=gaussian_filter(n,s/4,mode='wrap'); n/=n.std(); return np.asarray(Image.fromarray(n).resize((size,size),Image.BICUBIC))
    m=noise(40,1); r=noise(18,2)
    c=c*(1+.035*m[...,None]); c[...,0]*=1+.02*r; c[...,1]*=1-.012*r
    f=np.random.default_rng(3).normal(size=(size,size)).astype(np.float32)
    pores=gaussian_filter(f,1.1,mode='wrap')-gaussian_filter(f,2.6,mode='wrap'); pores/=pores.std()
    pores=np.where(pores<-1.1,(pores+1.1),0)+.12*pores
    lines=gaussian_filter(f,(1.,4.),mode='wrap')+gaussian_filter(np.roll(f,97,0),(5.,1.),mode='wrap'); lines/=lines.std()
    lum=l[...,0]; hi=lum-gaussian_filter(lum,5)
    bump=(.55*pores+.16*lines)+hi*22
    rough=np.clip(.47+.05*m+.03*noise(6,5)-.02*pores,.3,.75)
    return np.clip(c*(1+.03*np.clip(pores,-3,1))[...,None],0.002,.95),bump.astype(np.float32),rough.astype(np.float32)
def skin_bsdf(maps,bump=.00016,spec=.45,oil=.0):
    c,b,r=maps
    return {'type':'bumpmap','arbitrary':mt.tex(b[::-1]),'scale':bump,'bsdf':{'type':'principled','base_color':mt.tex(c[::-1]),'roughness':mt.tex(r[::-1]-oil),'specular':spec,'flatness':.65,'sheen':.25,'sheen_tint':.6}}
def eye_parts(h,blink=0,col='brown'):
    """high-poly eye proxy: inner ball textured, thin wet cornea"""
    V,T,F,FT=h.proxy(hm.D+'/eyes/high-poly/high-poly.mhclo'); return V,T,F,FT
def sample_on(V,T,F,FT,n,mask=None,seed=0):
    t=hm.tris(F); k=np.concatenate([FT[:,[0,1,2]],FT[:,[0,2,3]]]); a=np.concatenate([F[:,[0,1,2]],F[:,[0,2,3]]]); g=(a[:,0]!=a[:,1])&(a[:,1]!=a[:,2])&(a[:,0]!=a[:,2]); a,k=a[g],k[g]
    N=hm.normals(V,F); ar=np.linalg.norm(np.cross(V[a[:,1]]-V[a[:,0]],V[a[:,2]]-V[a[:,0]]),axis=1); r=np.random.default_rng(seed)
    if mask is not None: ar=ar*mask[a].mean(1)
    i=r.choice(len(a),n,p=ar/ar.sum()); u,v=r.random(n),r.random(n); s=u+v>1; u[s],v[s]=1-u[s],1-v[s]; b=np.stack([1-u-v,u,v],1)
    P=(V[a[i]]*b[...,None]).sum(1); Nn=(N[a[i]]*b[...,None]).sum(1); Nn/=np.linalg.norm(Nn,axis=1,keepdims=True); uv=(T[k[i]]*b[...,None]).sum(1)
    w=None if mask is None else (mask[a[i]]*b).sum(1)
    return P,Nn,uv,w
def strands(P,N,D,L,rad,curl=.3,seed=0,seg=5,droop=(0,-1,0)):
    """hairs from roots P growing between N and flow D, length L"""
    r=np.random.default_rng(seed); n=len(P); d=N*.55+D; d+=r.normal(size=(n,3))*.18; d/=np.linalg.norm(d,axis=1,keepdims=True)
    L=np.broadcast_to(L,(n,))*(r.uniform(.6,1.15,n)); pts=[P-N*.02*0]; c=r.normal(size=(n,3))*curl
    p=P.copy(); out=[P-d*L[:,None]/seg*.6,p.copy()]
    for k in range(seg):
        d=d+(D-N*.25)*.16+c*.18; d/=np.linalg.norm(d,axis=1,keepdims=True); p=p+d*(L/seg)[:,None]; out.append(p.copy())
    out.append(p+d*(L/seg)[:,None]*.4)
    O=np.stack(out,1); R=np.linspace(1,.35,O.shape[1])[None]*np.broadcast_to(rad,(n,))[:,None]
    return O,R
def write_curves(path,sets,scale=SCALE):
    with open(path,'w') as f:
        for O,R in sets:
            X=np.concatenate([O*scale,R[...,None]*scale],-1)
            for c in X: f.write('\n'.join('%.6f %.6f %.6f %.7f'%tuple(q) for q in c)+'\n\n')
BX=[.8285,.8265,.8185,.8245]
def vuv(V,T,F,FT):
    u=np.zeros((len(V),2)); u[F.ravel()]=T[FT.ravel()]; return u
def ramp(x,a,b): return np.clip((x-a)/(b-a),0,1)
def facehair(V,T,F,FT,beard=1.,brow=1.,seed=0,moust=1.):
    """returns strand sets for brows, moustache, stubble. V posed (dm), subdivided mesh."""
    uv=vuv(V,T,F,FT); x=uv[:,0]; y=1-uv[:,1]; a=np.abs(y-.517); face=(x>.72)&(y>.2)&(y<.84)
    sets=[]; 
    up=V[np.argmin(np.where(face,np.abs(x-.80)+a,9))]-V[np.argmin(np.where(face,np.abs(x-.95)+a,9))]; up/=np.linalg.norm(up)
    R=V[np.argmin(np.where(face,np.abs(x-.837)+np.abs(y-.553),9))]-V[np.argmin(np.where(face,np.abs(x-.837)+np.abs(y-.481),9))]; R/=np.linalg.norm(R)
    fwd=np.cross(R,up); 
    if fwd@(V[np.argmin(np.where(face,np.abs(x-.87)+a,9))]-V[np.argmin(np.where(face,np.abs(x-.80)+np.abs(a-.1),9))])<0: fwd=-fwd
    def side(uvp): return np.sign((1-uvp[:,1])-.517)[:,None]*R
    # brows
    xc=np.interp(a,[.012,.017,.045,.068],BX); th=np.interp(a,[.012,.02,.045,.068],[.0016,.0034,.0028,.0008])
    m=np.where(face&(a>.0125)&(a<.069),np.clip(1.25-np.abs(x-xc)/th,0,1),0)
    if brow and m.sum():
        P,N,u,_=sample_on(V,T,F,FT,int(780*brow),m,seed+1); ua=np.abs(1-u[:,1]-.517); s=side(u); dx=(u[:,0]-np.interp(ua,[.012,.017,.045,.068],BX))/.005
        k=ramp(ua,.012,.032)[:,None]; D=s*(.35+.75*k)+up*(.85*(1-k)+.28*np.clip(dx,-1,1)[:,None]); D/=np.linalg.norm(D,axis=1,keepdims=True)
        sets.append(strands(P,N*.12,D,np.interp(ua,[.012,.03,.068],[.04,.062,.045]),.0009,.12,seed+2))
    # moustache
    if moust:
        lo=np.interp(a,[0,.018,.03],[.8935,.8945,.906]); hi=np.interp(a,[0,.01,.03],[.8845,.8825,.893])
        m=np.where(face&(a<.031)&(x>hi)&(x<lo),np.interp(a,[0,.003,.02,.031],[.55,1,1,.3]),0)
        P,N,u,_=sample_on(V,T,F,FT,int(1900*moust),m,seed+3); ua=np.abs(1-u[:,1]-.517); s=side(u)
        D=-up*.8+s*np.interp(ua,[0,.03],[.25,.8])[:,None]; D/=np.linalg.norm(D,axis=1,keepdims=True)
        sets.append(strands(P,N*.7,D,.048,.0009,.2,seed+4))
    if beard:
        top=np.interp(a,[0,.012,.024,.034,.07,.103,.108,.125],[.934,.931,.915,.912,.893,.868,.835,.835]); bot=np.interp(a,[0,.05,.1,.125],[.972,.962,.935,.915])
        m=np.where(face&(a<.124)&(x>top)&(x<bot),np.clip((x-top)/.022,0.03,1)*np.clip((bot-x)/.014,0,1),0)
        n=int(8500*beard); P,N,u,_=sample_on(V,T,F,FT,n,m,seed+5); s=side(u); D=-up*.9+s*.1+fwd*.1; D=D/np.linalg.norm(D,axis=1,keepdims=True)
        sets.append(strands(P,N*1.1,np.broadcast_to(D,P.shape),.026,.0009,.25,seed+6))
    return sets
def lashes(h,seed=0):
    out=[]
    for sd,eye in(('l','eye.L'),('r','eye.R')):
        for k,ln in((1,1.),(2,.6)):
            V,T,F,FT=h.body(groups=(f'helper-{sd}-eyelashes-{k}',)); E=h.joint(eye); r=np.random.default_rng(seed+k)
            for f in F:
                q=V[f]; e=[(q[i]+q[(i+1)%4])/2 for i in range(4)]; dist=[np.linalg.norm(p-E) for p in e]; i=int(np.argmin(dist)); a,b=q[i],q[(i+1)%4]; d,c=q[(i-1)%4],q[(i+2)%4]
                for t in r.random(5 if k==1 else 3):
                    p=a+(b-a)*t; w=d+(c-d)*np.clip(t+r.normal()*.25,-.2,1.2); w=p+(w-p)*ln*r.uniform(.6,1.0); s=np.linspace(-.1,1.1,7)[:,None]; mid=p+(w-p)*s
                    cu=(1 if k==1 else -1)*np.array([0,1,0])*(s**2)*np.linalg.norm(w-p)*.35; out.append(mid+cu)
    O=np.array(out); return O,np.linspace(1,.3,7)[None]*np.full((len(O),1),.0014)
def eyes(h,look=(0,0),col='brown',gain=.75):
    V,T,F,FT=h.proxy(hm.D+'/eyes/high-poly/high-poly.mhclo'); c,_=mt.srgb(f'{TX}/eye_{col}.jpg')
    corn=(T[FT][...,0]>.86)&(T[FT][...,1]<.14); corn=corn.all(1); T=T.copy(); FT=FT.copy(); rest=h.V
    side=V[F].mean(1)[:,0]>h.joint('head')[0]
    newT=[T]; n=len(T)
    out=[]
    for sd in(0,1):
        f=(side==bool(sd))&~corn; v=F[f].ravel(); t=T[FT[f]].reshape(-1,2); j=h.joint('eye.L' if sd else 'eye.R'); Rm=h.R[hm.IX['eye.L' if sd else 'eye.R']]
        L=(V-j)@Rm; ic=np.array([.708,.702]) if np.abs(t[:,0].mean()-.7)<.2 else np.array([.291,.291]); ring=np.linalg.norm(t-ic,axis=1); g=(ring<.13)&(ring>.03); A=np.c_[L[v[g]][:,:2],np.ones(g.sum())]; C,_,_,_=np.linalg.lstsq(A,t[g],rcond=None)
        # whole eye re-mapped planar in front, cornea included; inner iris faces behind the cornea dropped
        cf=np.where((side==bool(sd))&corn)[0]; cv=np.unique(F[cf]); m=np.zeros(len(V),int); m[cv]=np.arange(len(cv))+n; newT.append(np.c_[L[cv][:,:2],np.ones(len(cv))]@C); n+=len(cv); FT[cf]=m[F[cf]]
        inn=(side==bool(sd))&~corn; tt=np.linalg.norm(T[FT[inn]]-ic,axis=-1).max(1); idx=np.where(inn)[0]; out+=list(idx[tt<.105])
    T=np.concatenate(newT); k=np.ones(len(F),bool); k[out]=False; V2,T2,F2,FT2=hm.subdiv(V,T,F[k],FT[k]); P,N,U,I=hm.flat(V2,T2,F2,FT2)
    return mt.mesh('eye',P*SCALE,N,U,I,{'type':'principled','base_color':mt.tex(np.clip(c[::-1]*gain,0,1)),'roughness':.22,'specular':.5,'clearcoat':1.,'clearcoat_gloss':.98,'flatness':.4})
def hairbsdf(c=(.012,.008,.006),rough=.38,spec=.5):
    return {'type':'principled','base_color':{'type':'rgb','value':list(c)},'roughness':rough,'specular':spec,'sheen':.2}
def curves(sets,name,bsdf):
    p=f'/tmp/cv_{os.getpid()}_{name}.txt'; write_curves(p,sets); xf_curves(p); s=mi.load_dict({'type':'bsplinecurve','filename':p,'bsdf':bsdf}); os.unlink(p); return s
def tonemap(x,exp=1.,sat=1.):
    x=np.clip(x*exp,0,None); m=np.array([[.59719,.35458,.04823],[.076,.90834,.01566],[.0284,.13383,.83777]]); o=np.array([[1.60475,-.53108,-.07367],[-.10208,1.10813,-.00605],[-.00327,-.07276,1.07602]])
    v=x@m.T; v=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); v=np.clip(v@o.T,0,1); l=v.mean(-1,keepdims=True); v=np.clip(l+(v-l)*sat,0,1)
    return np.where(v<.0031308,12.92*v,1.055*np.maximum(v,1e-8)**(1/2.4)-.055)
def finish(img,exp=1.,grain=.012,seed=0,bloom=.05,vig=.25,sat=1.,dn=True):
    import pyoidn
    c=np.ascontiguousarray(img[...,:3],np.float32); 
    if dn: c=pyoidn.denoise(c,np.ascontiguousarray(np.clip(img[...,4:7] if img.shape[-1]>9 else img[...,3:6],0,1),np.float32),np.ascontiguousarray(img[...,-3:],np.float32),hdr=True)
    H,W=c.shape[:2]; b=np.clip(c-1.2/exp,0,30); g=sum(gaussian_filter(b,(s,s,0)) for s in(W/250,W/90,W/30))/3; c=c+bloom*4*g
    yy,xx=np.mgrid[0:H,0:W]; r=((xx-W/2)/(W/2))**2+((yy-H/2)/(H/2))**2; c=c*(1-vig*np.clip(r/2,0,1))[...,None]
    o=tonemap(c,exp,sat); n=np.random.default_rng(seed).normal(size=(H,W,1)); n=gaussian_filter(n,(.6,.6,0)); n/=n.std(); l=o.mean(-1,keepdims=True); o=np.clip(o+n*grain*(1.2-l),0,1); return (o*255+.5).astype(np.uint8)

def xf_curves(p):
    if mt.XF[0] is None: return
    R,t=mt.XF[0]; o=[]
    for l in open(p):
        q=l.split()
        if len(q)<4: o.append('\n'); continue
        v=R@np.array(q[:3],float)+t; o.append('%.6f %.6f %.6f %s\n'%(v[0],v[1],v[2],q[3]))
    open(p,'w').writelines(o)
