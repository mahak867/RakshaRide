import mitsuba as mi, numpy as np
mi.set_variant('llvm_ad_rgb')
_n=[0]
XF=[None]
def mesh(name,P,N,UV,T,bsdf,extra=None):
    if XF[0] is not None:
        R,t=XF[0]; P=np.asarray(P)@R.T+t; N=None if N is None else np.asarray(N)@R.T
    f=lambda x:mi.TensorXf(np.ascontiguousarray(x,np.float32))
    n=len(P); N=f(N) if N is not None else mi.TensorXf(np.zeros((0,3),np.float32)); U=f(UV) if UV is not None else mi.TensorXf(np.zeros((0,2),np.float32))
    m=mi.Mesh(name,mi.TensorXu(np.ascontiguousarray(T,np.uint32)),f(P),N,U)
    _n[0]+=1; p='/tmp/mt_%d_%d.ply'%(__import__('os').getpid(),_n[0]); m.write_ply(p)
    d={'type':'ply','filename':p,'bsdf':bsdf}; d.update(extra or {}); r=mi.load_dict(d); __import__('os').unlink(p); return r
def tex(a,raw=False,filt='bilinear'):
    a=np.ascontiguousarray(a.astype(np.float32)); 
    if a.ndim==2: a=a[...,None]
    return {'type':'bitmap','bitmap':mi.Bitmap(a),'raw':True,'filter_type':filt,'wrap_mode':'repeat'}
def srgb(p,size=None):
    from PIL import Image
    im=Image.open(p); 
    if size: im=im.resize(size,Image.LANCZOS)
    a=np.asarray(im.convert('RGBA'),np.float32)/255; c=a[...,:3]; c=np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
    return c,a[...,3]
def denoise(img,alb,nrm):
    import pyoidn
    return img
