"""MakeHuman (CC0) body -> posed, subdivided numpy meshes for Mitsuba."""
import numpy as np, json, os, glob
D='/tmp/fallguard-scenes/makehuman/makehuman/data'
A='/tmp/fallguard-scenes/makehuman-py3-assets/base'
V3='/tmp/fallguard-scenes/vrm-avatar-maker'
def load_obj(p,groups=False):
    v,vt,f,ft,g=[],[],[],[],[]; cur=''
    for l in open(p,errors='replace'):
        s=l.split()
        if not s: continue
        if s[0]=='v': v.append([float(x) for x in s[1:4]])
        elif s[0]=='vt': vt.append([float(x) for x in s[1:3]])
        elif s[0]=='g': cur=' '.join(s[1:])
        elif s[0]=='f':
            a=[x.split('/') for x in s[1:]]
            i=[int(x[0])-1 for x in a]; t=[int(x[1])-1 if len(x)>1 and x[1] else 0 for x in a]
            if len(i)==3: i.append(i[2]); t.append(t[2])
            f.append(i[:4]); ft.append(t[:4]); g.append(cur)
    r=(np.array(v),np.array(vt) if vt else np.zeros((1,2)),np.array(f),np.array(ft))
    return r+(np.array(g),) if groups else r
_t={}
def target(name):
    if name not in _t:
        p=f'{D}/targets/{name}.target'; i,d=[],[]
        for l in open(p):
            if l[0]=='#' or not l.strip(): continue
            s=l.split(); i.append(int(s[0])); d.append([float(x) for x in s[1:4]])
        _t[name]=(np.array(i,int),np.array(d).reshape(-1,3))
    return _t[name]
BV,BT,BF,BFT,BG=load_obj(D+'/3dobjs/base.obj',True)
SK=json.load(open(D+'/rigs/default.mhskel')); WJ=json.load(open(D+'/rigs/default_weights.mhw'))['weights']
BN=list(SK['bones'])
order=[]
def _o(b):
    if b in order: return
    p=SK['bones'][b]['parent']
    if p: _o(p)
    order.append(b)
for b in BN: _o(b)
IX={b:i for i,b in enumerate(order)}
W=np.zeros((len(BV),len(order)),np.float32)
for b,l in WJ.items():
    if b in IX:
        for v,w in l: W[v,IX[b]]+=w
s=W.sum(1); W[s==0,IX['root']]=1; W/=W.sum(1,keepdims=True)
def rot(axis,deg):
    a=np.array(axis,float); a/=np.linalg.norm(a); t=np.radians(deg); K=np.array([[0,-a[2],a[1]],[a[2],0,-a[0]],[-a[1],a[0],0]])
    return np.eye(3)+np.sin(t)*K+(1-np.cos(t))*K@K
class Human:
    def __init__(s,morphs):
        s.V=BV.copy()
        for n,w in morphs.items():
            i,d=target(n); s.V[i]+=w*d
        J=SK['joints']; s.head={b:s.V[J[SK['bones'][b]['head']]].mean(0) for b in order}; s.tail={b:s.V[J[SK['bones'][b]['tail']]].mean(0) for b in order}
        s.M=None
    def pose(s,P,offset=(0,0,0),root=np.eye(3)):
        """P: bone -> 3x3 world-axis rotation applied about the bone head, on top of the parent's."""
        R=[None]*len(order); T=[None]*len(order)
        for b in order:
            i=IX[b]; p=SK['bones'][b]['parent']; r=P.get(b,np.eye(3)); h=s.head[b]
            if p: Rp,Tp=R[IX[p]],T[IX[p]]
            else: Rp,Tp=root,np.array(offset,float)
            R[i]=Rp@r; T[i]=Rp@(h-r@h)+Tp
        s.R=np.array(R); s.T=np.array(T); return s
    def skin(s,V,w):
        return np.einsum('ij,jkl,il->ik',w,s.R,V,optimize=True)+w@s.T
    def joint(s,b,tail=False):
        i=IX[b]; return s.R[i]@(s.tail[b] if tail else s.head[b])+s.T[i]
    def body(s,extra=lambda V:V,groups=('body',)):
        m=np.isin(BG,groups); return s.skin(extra(s.V),W),BT,BF[m],BFT[m]
    def proxy(s,mhclo,obj=None,inflate=0.0,edit=None):
        L=[l.split('#')[0].split() for l in open(mhclo,errors='replace')]
        sc=np.ones(3); refs,ws,off=[],[],[]; on=False
        for t in L:
            if not t: continue
            if t[0] in('x_scale','y_scale','z_scale'):
                a='xyz'.index(t[0][0]); sc[a]=abs(s.V[int(t[1])][a]-s.V[int(t[2])][a])/float(t[3])
            elif t[0]=='obj_file' and obj is None: obj=os.path.join(os.path.dirname(mhclo),t[1])
            elif t[0]=='verts': on=True
            elif on:
                if t[0]=='delete_verts': on=False
                if t[0][0].isalpha(): continue
                try: x=[float(z) for z in t]
                except ValueError: on=False; continue
                if len(x)==1: refs.append([int(x[0])]*3); ws.append([1,0,0]); off.append([0,0,0])
                else: refs.append([int(z) for z in x[:3]]); ws.append(x[3:6]); off.append(x[6:9] if len(x)>=9 else [0,0,0])
        refs=np.array(refs,int).reshape(-1,3); ws=np.array(ws); off=np.array(off)
        v,vt,f,ft=load_obj(obj); refs=refs[:len(v)]; ws=ws[:len(v)]; off=off[:len(v)]
        P=(s.V[refs]*ws[...,None]).sum(1)+off*sc
        if inflate: P=P+inflate*normals(P,f)
        if edit is not None: P=edit(P)
        w=(W[refs]*ws[...,None]).sum(1); w=np.clip(w,0,None); w/=w.sum(1,keepdims=True)
        return s.skin(P,w),vt,f,ft
def normals(V,F):
    n=np.zeros_like(V); a=V[F[:,2]]-V[F[:,0]]; b=V[F[:,3]]-V[F[:,1]]; c=np.cross(a,b)
    tri=F[:,3]==F[:,2]
    c[tri]=np.cross(V[F[tri,1]]-V[F[tri,0]],V[F[tri,2]]-V[F[tri,0]])
    for k in range(4): np.add.at(n,F[:,k],c)
    return n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-12)
def subdiv(V,T,F,FT):
    """One Catmull-Clark step (positions), linear for UVs."""
    nv,nf=len(V),len(F); fp=V[F].mean(1)
    E=np.sort(np.stack([F,np.roll(F,-1,1)],-1).reshape(-1,2),1); ue,inv,cnt=np.unique(E,axis=0,return_inverse=True,return_counts=True); inv=inv.reshape(-1)
    fi=np.repeat(np.arange(nf),4); s=np.zeros((len(ue),3)); np.add.at(s,inv,fp[fi])
    mid=V[ue].mean(1); inter=cnt==2; ep=mid.copy(); ep[inter]=(V[ue[inter]].sum(1)+s[inter])/4
    n=np.zeros(nv); Q=np.zeros((nv,3)); 
    for k in range(4): np.add.at(n,F[:,k],1); np.add.at(Q,F[:,k],fp)
    m=np.zeros(nv); Rm=np.zeros((nv,3)); b=np.zeros(nv); Rb=np.zeros((nv,3))
    for k in(0,1):
        np.add.at(m,ue[:,k],1); np.add.at(Rm,ue[:,k],mid)
        bd=cnt!=2; np.add.at(b,ue[bd,k],1); np.add.at(Rb,ue[bd,k],mid[bd])
    nn=np.maximum(n,1)[:,None]; NV=(Q/nn+2*Rm/np.maximum(m,1)[:,None]+(nn-3)*V)/nn
    bv=b>0; NV[bv]=.5*V[bv]+.5*Rb[bv]/b[bv][:,None]; NV[n==0]=V[n==0]
    e=inv.reshape(nf,4)+nv; c=np.arange(nf)+nv+len(ue)
    G=np.concatenate([np.stack([F[:,k],e[:,k],c,e[:,k-1]],1) for k in range(4)])
    TE=np.sort(np.stack([FT,np.roll(FT,-1,1)],-1).reshape(-1,2),1); ut,ti=np.unique(TE,axis=0,return_inverse=True); ti=ti.reshape(nf,4)+len(T)
    tc=np.arange(nf)+len(T)+len(ut); NT=np.concatenate([T,T[ut].mean(1),T[FT].mean(1)])
    GT=np.concatenate([np.stack([FT[:,k],ti[:,k],tc,ti[:,k-1]],1) for k in range(4)])
    return np.concatenate([NV,ep,fp]),NT,G,GT
def tris(F):
    t=np.concatenate([F[:,[0,1,2]],F[:,[0,2,3]]]); return t[(t[:,0]!=t[:,1])&(t[:,1]!=t[:,2])&(t[:,0]!=t[:,2])]
def flat(V,T,F,FT,N=None):
    """split by (v,vt) -> P,N,UV,tris"""
    if N is None: N=normals(V,F)
    k=F.astype(np.int64)*(len(T)+1)+FT; u,i=np.unique(k,return_inverse=True); i=i.reshape(F.shape)
    vi=u//(len(T)+1); ti=u%(len(T)+1); 
    keep=np.ones(len(F),bool)
    return V[vi],N[vi],T[ti],tris(i)
