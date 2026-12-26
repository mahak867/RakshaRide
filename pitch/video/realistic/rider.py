import numpy as np, hm, mt, face, pose, trimesh, os
from mt import mi
from pose import nrm
from scipy.ndimage import gaussian_filter
from PIL import Image
TX=face.TX; T4=mi.ScalarTransform4f
MOR={'macrodetails/caucasian-male-young':.62,'macrodetails/african-male-young':.2,'macrodetails/asian-male-young':.18,'macrodetails/universal-male-young-averagemuscle-averageweight':1.,'head/head-oval':.4,'nose/nose-width2-incr':.25,'nose/nose-hump-incr':.25,'mouth/mouth-lowerlip-volume-incr':.3}
_c={}
def cache(k,f):
    if k not in _c: _c[k]=f()
    return _c[k]
def scooter():
    s=trimesh.load('/tmp/fallguard-scenes/sc/s.glb'); out={}
    for k,g in s.geometry.items():
        v=np.array(g.vertices)*[-1,1,-1]; m=trimesh.Trimesh(v,np.array(g.faces),process=False); m.merge_vertices(merge_norm=True,merge_tex=True)
        m=trimesh.graph.smooth_shade(m,angle=np.radians(35)); out[k]=(np.array(m.vertices),np.array(m.vertex_normals),np.array(m.faces))
    return out
def P(c,r=.4,**k): return dict({'type':'principled','base_color':{'type':'rgb','value':list(c)},'roughness':r},**k)
MAT={'body':P((.42,.018,.012),.22,specular=.5,clearcoat=1.,clearcoat_gloss=.97),'black':P((.018,.018,.02),.55),'metal':P((.62,.62,.64),.22,metallic=1.),'glass':P((.85,.87,.9),.02,metallic=1.),'lens':P((.9,.9,.92),.05,specular=.8,clearcoat=1.),'amber':P((.8,.25,.02),.12,clearcoat=1.),'red':P((.55,.01,.01),.12,clearcoat=1.),'rubber':P((.016,.016,.017),.75),'phone':P((.03,.034,.045),.62,specular=.3)}
def cloth(name,tint=(1,1,1),gain=1.,bump=.0012,rough=.85):
    def f():
        c,_=mt.srgb(f'{TX}/{name}.jpg'); l=c.mean(-1); l=l/np.maximum(gaussian_filter(l,12),.02); n=np.random.default_rng(1).normal(size=l.shape); weave=np.sin(np.arange(l.shape[1])*2.1)[None]*.5+np.sin(np.arange(l.shape[0])*2.1)[:,None]*.5
        b=gaussian_filter(l,1.)*1.1+.10*weave+.05*n; return mi.load_dict({'type':'twosided','b':{'type':'bumpmap','arbitrary':mt.tex(b[::-1]),'scale':bump,'bsdf':{'type':'principled','base_color':mt.tex(np.clip(c[::-1]*np.array(tint,np.float32)*gain,0,.9)),'roughness':rough,'specular':.3,'sheen':.6,'sheen_tint':.4}}})
    return cache(('cloth',name,tint,gain),f)
def coatcloth():
    def f():
        c,_=mt.srgb(f'{TX}/male_casualsuit05.jpg'); l=c.mean(-1); loc=gaussian_filter(l,14); m=np.clip((gaussian_filter(np.abs(c[...,0]-c[...,1]),4)/(gaussian_filter(l,4)+.004)-.35)*6,0,1); jean=np.clip((gaussian_filter(c[...,2]-c[...,0],6)/(loc+.01)-.25)*8,0,1)
        g=np.clip(l/np.maximum(loc,.01),.5,1.4)[...,None]; m=np.clip(gaussian_filter(m,16)*2.2-.35,0,1); g=1+(g-1)*(1-.8*m[...,None]); out=np.array([.72,.74,.75])*np.clip(g,.7,1.08)*(1-m[...,None])+np.array([.03,.20,.22])*m[...,None]
        b=gaussian_filter(l/np.maximum(loc,.01),1.)*.5; return mi.load_dict({'type':'twosided','b':{'type':'bumpmap','arbitrary':mt.tex(b[::-1]),'scale':.001,'bsdf':{'type':'principled','base_color':mt.tex(out[::-1].astype(np.float32)),'roughness':.85,'specular':.3,'sheen':.5}}})
    return cache('coat',f)
def helmet(head,E,up,fw,rt,scale=1.):
    """open-face helmet as a surface of rings from crown to a shaped rim. head frame: centre c, axes rt,up,fw (dm)."""
    nphi,nr=160,46; c=head; ph=np.linspace(0,2*np.pi,nphi,endpoint=False)   # phi=0 is front
    f=np.cos(ph); th_front,th_back,th_side=np.radians(66),np.radians(128),np.radians(124)
    k=1/(1+np.exp(-(np.abs((ph+np.pi)%(2*np.pi)-np.pi)-np.radians(57))/np.radians(4.2))); rim=th_front*(1-k)+(th_side*(1-np.clip(-f,0,1))+th_back*np.clip(-f,0,1))*k
    rx,ryt,rf,rb,ryb=1.13,1.32,1.27,1.38,1.42
    def surf(th,ph,off):
        z=np.cos(ph); x=np.sin(ph); r_z=np.where(z>0,rf,rb); y=np.where(np.cos(th)>0,ryt,ryb)
        s=np.sin(th); s=np.where(np.cos(th)<0,1-(1-s)*.62,s)
        return np.stack(np.broadcast_arrays(x*s*(rx+off),np.cos(th)*(y+off),z*s*(r_z+off)),-1)
    def grid(off,a=0,b=1,rev=False):
        t=np.linspace(a,b,nr)[:,None]*rim[None]; p=surf(t,ph[None],off); X=c+p[...,:1]*rt+p[...,1:2]*up+p[...,2:]*fw; return X*1.
    i=np.arange(nr-1)[:,None]*nphi+np.arange(nphi)[None]; j=np.arange(nr-1)[:,None]*nphi+(np.arange(nphi)[None]+1)%nphi; F=np.stack([i,j,j+nphi,i+nphi],-1).reshape(-1,4)
    parts={}
    O=grid(0.).reshape(-1,3); I=grid(-.13).reshape(-1,3); parts['shell']=(O,F[:,::-1]); parts['liner']=(I,F)
    # rolled rubber trim along rim
    a=surf(rim,ph,0.); b=surf(rim,ph,-.13); m=(a+b)/2; e=nrm2(a-b); d=surf(rim+.02,ph,-.065)-surf(rim-.02,ph,-.065); d=nrm2(d); q=np.linspace(0,2*np.pi,12,endpoint=False)
    ring=np.stack([m+e*np.cos(t)*.082+d*np.sin(t)*.06 for t in q],0); R=c+ring[...,:1]*rt+ring[...,1:2]*up+ring[...,2:]*fw
    n=len(q); ii=np.arange(n)[:,None]*nphi+np.arange(nphi)[None]; jj=np.arange(n)[:,None]*nphi+(np.arange(nphi)[None]+1)%nphi; kk=((np.arange(n)+1)%n)[:,None]*nphi+np.arange(nphi)[None]; ll=((np.arange(n)+1)%n)[:,None]*nphi+(np.arange(nphi)[None]+1)%nphi
    parts['trim']=(R.reshape(-1,3),np.stack([ii,jj,ll,kk],-1).reshape(-1,4))
    # clear visor flipped up on the crown + side pivots
    vp=np.radians(np.linspace(-74,74,60)); vt=np.radians(np.linspace(22,64,14)); G=surf(vt[:,None],vp[None],.10); G=c+G[...,:1]*rt+G[...,1:2]*up+G[...,2:]*fw
    a_=np.arange(13)[:,None]*60+np.arange(59)[None]; parts['visor']=(G.reshape(-1,3),np.stack([a_,a_+1,a_+61,a_+60],-1).reshape(-1,4))
    return parts
def nrm2(v): return v/np.linalg.norm(v,axis=-1,keepdims=True)
def tube(pts,r,seg=10):
    pts=np.array(pts,float); n=len(pts); d=np.gradient(pts,axis=0); d=nrm2(d); u=np.cross(d,[0.1,1,.2]); u=nrm2(u); w=np.cross(d,u); q=np.linspace(0,2*np.pi,seg,endpoint=False); r=np.broadcast_to(r,(n,2)) if np.ndim(r)<2 else r
    V=(pts[:,None]+u[:,None]*np.cos(q)[None,:,None]*r[:,None,:1]+w[:,None]*np.sin(q)[None,:,None]*r[:,None,1:]).reshape(-1,3); a=np.arange(n-1)[:,None]*seg+np.arange(seg)[None]; b=np.arange(n-1)[:,None]*seg+(np.arange(seg)[None]+1)%seg
    return V,np.stack([a,b,b+seg,a+seg],-1).reshape(-1,4)
def build(lean=6,head=(0,0,0),blink=0.,suit='male_casualsuit05',look=(0,0),parts='all',mor=MOR,skin='young_asian_male',off=(0,0),helmet_col=(.80,.80,.78),lie=False,female=False,cap=False,coat=False,breathe=0.):
    """rider seated on the scooter. returns dict of mitsuba shapes, metres, scooter coords (+z forward)."""
    m=dict(mor); 
    if blink: m['expression/units/caucasian/eye-left-closure']=blink; m['expression/units/caucasian/eye-right-closure']=blink
    h=hm.Human(m); hip=np.array([off[0],8.75+off[1],-4.55]); r0=hm.rot([1,0,0],-12+lean); p=pose.Poser(h,offset=(0,0,0),root=r0); p.off=hip-h.joint('pelvis.L')*[0,1,1]-0; p.go()
    for b,a in(('spine04',4),('spine03',4),('spine02',4),('spine01',3)): p.local(b,hm.rot([1,0,0],a))
    p.local('neck01',hm.rot([1,0,0],2)); 
    H=hm.rot([0,1,0],head[0])@hm.rot([1,0,0],head[1])@hm.rot([0,0,1],head[2]); half=hm.rot([0,1,0],head[0]*.4)@hm.rot([1,0,0],head[1]*.4); p.world('neck02',half); p.world('head',H)
    if lie:
        for sd,x in(('L',1),('R',-1)):
            sh=h.joint('upperarm01.'+sd); L=x>0
            p.ik('upperarm01.'+sd,'lowerarm01.'+sd,'wrist.'+sd,[sh[0]-1.35 if L else sh[0]-1.9,sh[1]-(3.5 if L else 4.55),sh[2]+(1.05 if L else -.75)],[x,-.6,-.2],[x*.9,0,-.45]); p.hand(sd,nrm(np.array([-.85,-.3,-.05]) if L else np.array([-.35,-1.,-.05])),nrm(np.array([0.,0.,-1.])),(16,20,14),((0,0,0),6,6))
            hp=h.joint('upperleg01.'+sd); p.ik('upperleg01.'+sd,'lowerleg01.'+sd,'foot.'+sd,[hp[0]+x*(1.2 if x>0 else .5),hp[1]-(7.2 if x>0 else 8.3),hp[2]+.0],[x*.5,.1,1],[0,0,1])
    elif coat:
        for sd,x in(('L',1),('R',-1)):
            p.ik('upperarm01.'+sd,'lowerarm01.'+sd,'wrist.'+sd,[x*1.1,h.joint('upperarm01.'+sd)[1]-3.6,h.joint('upperarm01.'+sd)[2]+3.6],[x*.8,-1,-.4],[x*.35,0,-1]); p.hand(sd,nrm(np.array([-x*.1,-.15,1.])),nrm(np.array([0,-1.,-.1])),(22,26,18),((0,0,0),8,8))
    else:
     for sd,x in(('L',1),('R',-1)):
        p.local('clavicle.'+sd,hm.rot([0,0,1],-4*x)@hm.rot([0,1,0],-8*x))
        g=np.array([x*3.02,10.02,-.50]); wr=g+np.array([x*.12,.52,-.62])
        p.ik('upperarm01.'+sd,'lowerarm01.'+sd,'wrist.'+sd,wr,[x*.62,-.7,-.6],[x*.35,0,-1]) 
        p.hand(sd,nrm(np.array([-x*.10,-.42,.90])),nrm(np.array([0,-.90,-.42])),(66,98,62),((0,0,0),24,34))
        p.ik('upperleg01.'+sd,'lowerleg01.'+sd,'foot.'+sd,[x*1.15,4.25,-.35],[x*.35,.6,1],[0,0,1]); p.world('foot.'+sd,np.eye(3))
    S={}; sk=cache(('skin',skin),lambda:face.skin_bsdf(face.skin_maps(skin)))
    sk=cache(('skinb',skin),lambda:mi.load_dict(sk))
    V,T,F,FT=h.body(); hw=hm.W[:,[i for b,i in hm.IX.items() if b in('head','neck03','neck02','neck01','jaw') or b.startswith(('ori','spec','orb','lev','ris','temp','oculi','tongue','finger','metacarpal','wrist'))]].sum(1); low=hm.W[:,[hm.IX['lowerarm02.L'],hm.IX['lowerarm02.R'],hm.IX['spine01']]].sum(1); k=(hw+low*.6)[F].mean(1)>.35; F1,FT1=F[k],FT[k]
    for _ in range(2): V,T,F1,FT1=hm.subdiv(V,T,F1,FT1)
    a=hm.flat(V,T,F1,FT1); S['skin']=mt.mesh('skin',a[0]*.1,*a[1:],sk)
    S['eye']=face.eyes(h); S['hair']=face.curves(face.facehair(V,T,F1,FT1,beard=0 if female else 1.,brow=.75 if female else 1.,moust=0),'fh',face.hairbsdf()); S['lash']=face.curves([face.lashes(h)],'la',face.hairbsdf((.004,.003,.003)))
    v,t,f,ft=h.proxy(f'{hm.A}/clothes/{suit}/{suit}.mhclo'); v,t,f,ft=hm.subdiv(v,t,f,ft); a=hm.flat(v,t,f,ft); S['suit']=mt.mesh('suit',a[0]*.1,*a[1:],cloth(suit) if not coat else coatcloth())
    if parts!='bust':
        v,t,f,ft=h.proxy(f'{hm.A}/clothes/shoes02/shoes02.mhclo'); a=hm.flat(v,t,f,ft); S['shoes']=mt.mesh('shoes',a[0]*.1,*a[1:],cloth('shoes02'))
    if cap:
        Rh=h.R[hm.IX['head']]; rt,up,fw=Rh[:,0],Rh[:,1],Rh[:,2]; e=(h.joint('eye.L')+h.joint('eye.R'))/2; c=e+up*.30-fw*.80; HM=helmet(c,e,up,fw,rt); k=.80
        v,f=HM['shell']; q=v-c; phi=np.arctan2(q@rt,q@fw); th=np.arccos(np.clip((q@up)/np.linalg.norm(q,axis=1),-1,1)); v=c+q*(.815+.016*np.sin(phi*23+3*np.sin(th*3))*np.clip(th-.5,0,1)+.02*np.sin(phi*5+th*7))[:,None]
        S['cap']=mt.mesh('cap',v*.1,hm.normals(v,f),None,hm.tris(f),{'type':'twosided','b':P((.03,.17,.19),.8,sheen=.6)}); S['_h']=h; return S
    # helmet
    Rh=h.R[hm.IX['head']]; rt,up,fw=Rh[:,0],Rh[:,1],Rh[:,2]; e=(h.joint('eye.L')+h.joint('eye.R'))/2; c=e+up*.22-fw*.86
    HM=helmet(c,e,up,fw,rt); mats={'shell':P(helmet_col,.16,specular=.5,clearcoat=1.,clearcoat_gloss=.98),'liner':P((.02,.02,.022),.95),'trim':P((.015,.015,.016),.5),'visor':{'type':'thindielectric','int_ior':1.35}}
    for n,(v,f) in HM.items(): S['h_'+n]=mt.mesh(n,v*.1,hm.normals(v,f),None,hm.tris(f),{'type':'twosided','b':mats[n]} if n!='visor' else mats[n])
    q=np.linspace(-1,1,60); u_=np.cos(q*np.pi/2)**.62; jaw=np.array([c+rt*(np.sin(x*np.pi/2)*(.93+.0*k))-up*(.55+.93*k)+fw*(.02+.50*k) for x,k in zip(q,u_)])
    v,f=tube(jaw,np.array([.035,.11])[None]*np.ones((60,1))); S['strap']=mt.mesh('strap',v*.1,hm.normals(v,f),None,hm.tris(f),{'type':'twosided','b':P((.02,.02,.022),.8)})
    S['_h']=h; return S
def add_scooter(S,skip=()):
    for k,(v,n,f) in cache('scoot',scooter).items():
        if k in skip: continue
        m=k.split('_')[0]; S['s_'+k]=mt.mesh(k,v,n,None,f,MAT[m])
    return S
