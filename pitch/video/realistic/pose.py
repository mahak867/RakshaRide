import numpy as np, hm
def nrm(v): return v/np.linalg.norm(v)
def frame(d,n):
    d=nrm(d); n=nrm(n-d*(n@d)); return np.stack([d,n,np.cross(d,n)],1)
class Poser:
    """world-space posing on top of hm.Human (units dm, y up, facing +z)."""
    def __init__(s,h,offset=(0,0,0),root=np.eye(3)): s.h=h; s.P={}; s.off=np.array(offset,float); s.root=root; s.go()
    def go(s):
        s.h.pose(s.P,s.off,s.root); return s
    def rp(s,b):
        p=hm.SK['bones'][b]['parent']; return s.h.R[hm.IX[p]]
    def local(s,b,r): s.P[b]=r@s.P.get(b,np.eye(3)) if False else r; return s.go()
    def world(s,b,Q): s.P[b]=s.rp(b).T@Q; return s.go()
    def ik(s,a,b,c,target,pole,hint,flex=1.):
        """two-bone: a(head)->b(head)->c(head); pole = where the middle joint points; hint = rest-space hinge direction of the middle joint"""
        h=s.h; A=h.joint(a); a0,b0,c0=h.head[a],h.head[b],h.head[c]; l1=np.linalg.norm(b0-a0); l2=np.linalg.norm(c0-b0); t=np.array(target,float)-A; d=min(np.linalg.norm(t),(l1+l2)*.998); u=nrm(t)
        x=(l1*l1-l2*l2+d*d)/(2*d); y=np.sqrt(max(l1*l1-x*x,0)); p=np.array(pole,float); p=nrm(p-u*(p@u)); B=A+u*x+p*y; C=A+u*d
        hint=np.array(hint,float); s.world(a,frame(B-A,p)@frame(b0-a0,hint).T); s.world(b,frame(C-B,p)@frame(c0-b0,hint).T); return s
    def hand(s,sd,fd,palm,curl=(70,75,50),thumb=((0,1,0),20,20)):
        h=s.h; w=f'wrist.{sd}'; f=lambda k,j:h.head[f'finger{k}-{j}.{sd}']; f0=f(3,1)-h.head[w]; lat=f(2,1)-f(5,1); n0=np.cross(f0,lat)*(1 if sd=='L' else -1) # palm normal, checked below
        s.world(w,frame(fd,palm)@frame(f0,n0).T); ax=nrm(np.cross(nrm(f0),nrm(n0)))
        for k in(2,3,4,5):
            for j in(1,2,3): s.P[f'finger{k}-{j}.{sd}']=hm.rot(ax,curl[j-1]*(1 if k<5 else 1.05))
        tx=f(1,2)-f(1,1); ta=nrm(np.cross(nrm(tx),nrm(n0)))
        s.P[f'finger1-1.{sd}']=hm.rot(ta,thumb[1]); s.P[f'finger1-2.{sd}']=hm.rot(ta,thumb[2]); s.P[f'finger1-3.{sd}']=hm.rot(ta,thumb[2])
        return s.go()
