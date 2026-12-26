"""Overlay the entry's captions, cards and app screens on the rendered plates. python3 comp.py stills T.. | video OUT"""
import sys,os,math,subprocess,glob,numpy as np
from PIL import Image,ImageDraw,ImageFilter
sys.path[:0]=[os.path.dirname(os.path.dirname(os.path.abspath(__file__)))]
import scene3d as s3
from scipy.ndimage import gaussian_filter
W,H=1920,1080; R3='/tmp/fallguard-scenes'
SEG=[('A',9,3.5,1),('B',12.5,4,1),('C1',16.5,1.3,1),('C2',17.8,1.2,1),('L',19,4,2),('D',23,5.6,2),('E',28.6,4.6,1),('E2',33.2,1.8,1),('F',35,4,1)]
def plates(n,dur,step):
    """25 fps 1080p frames of one shot, motion-interpolated, cached as png"""
    d=f'{R3}/pl/{n}'; need=int(round(dur*25))
    if len(glob.glob(d+'/*.png'))<need:
        os.makedirs(d,exist_ok=True); L=f'{d}.txt'; fs=sorted(glob.glob(f'{R3}/fr/{n}/*.png'))
        if step==2: fs=[f for f in fs if int(os.path.basename(f)[:4])%2==0]
        fs=fs+[fs[-1]]*3; open(L,'w').write(''.join(f"file '{f}'\nduration {step/12.5}\n" for f in fs))
        subprocess.run(['ffmpeg','-loglevel','error','-y','-r',str(12.5/step),'-f','concat','-safe','0','-i',L,'-vf','minterpolate=fps=25:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=none,scale=1920:1080:flags=lanczos','-frames:v',str(need),d+'/%04d.png'],check=True)
    return sorted(glob.glob(d+'/*.png'))[:need]
_q={}
def quad(t):
    """phone screen corners in the picture for shot D (TL TR BR BL)"""
    if not _q:
        import shots,hm,rider,mitsuba
        V=rider.cache('scoot',rider.scooter); ex=V['metal_exhaust']; ex=(ex[0]-[.078,0,0],)+tuple(ex[1:]); V=dict(V,metal_exhaust=ex)
        Rm=hm.rot([0,1,0],38)@hm.rot([0,0,1],shots.LR); m=min((v@Rm.T)[:,1].min() for v,_,_ in V.values()); _q['q']=shots.phonepts()@Rm.T+np.array([shots.RX+.35,-m-.012,-.2]); _q['s']=shots
    s=_q['s']; q=_q['q']; c=q.mean(0); X=s.nrm(q[1]-q[0]); Y=s.nrm(q[0]-q[3]); vd=np.cross(X,Y); u=s.ez(t,-.5,5.8); d=.60-.05*u; an=math.radians(9); up=s.nrm(Y*math.cos(an)+X*math.sin(an)); rt=np.cross(-vd,up); o=c+vd*d-rt*.05+up*.05; sh=-rt*.095-up*.012
    o=o+sh; f=s.nrm(c+sh-o); r=s.nrm(np.cross(f,up)); u2=np.cross(r,f); k=(W/2)/math.tan(math.radians(36)/2); p=q-o; z=p@f; return np.stack([W/2+p@r/z*k,H/2-p@u2/z*k],-1)
def warp(img,q):
    """perspective-place img on quad q"""
    w,h=img.size; src=np.array([[0,0],[w,0],[w,h],[0,h]],float); A=[];b=[]
    for (x,y),(X,Y) in zip(q,src): A+=[[x,y,1,0,0,0,-X*x,-X*y],[0,0,0,x,y,1,-Y*x,-Y*y]]; b+=[X,Y]
    co=np.linalg.solve(np.array(A),np.array(b)); m=img.convert('RGBA').transform((W,H),Image.PERSPECTIVE,tuple(co),Image.BICUBIC); return m
def screenimg(fn,pw=430,ph=900):
    s=Image.new('RGB',(pw,ph),(18,18,18)); fn(s,ImageDraw.Draw(s),pw,ph); s=s.resize((pw*2,ph*2),Image.LANCZOS); return s
_s={}
def scr(key,fn):
    if key not in _s: _s[key]=screenimg(fn)
    return _s[key]
def shotD(c,t):
    """t = scene time 10..15.6"""
    u=(t-10)/5; n=max(0,20-int(u*20)); vl="Say “I'm OK” twice to cancel" if u<.55 else "No answer, no tap…"
    img=scr((n,vl),s3.countdown_screen(n,vl)) if t<15 else scr('sent',s3.sent_screen)
    m=warp(img,quad(t-10)); a=np.asarray(m,float); base=np.asarray(c,float); al=a[...,3:]/255; al=gaussian_filter(al,(.7,.7,0))
    sc=a[...,:3]*np.array([1.,.985,.95])*.97; glow=gaussian_filter(sc*al,(38,38,0))*.16; out=base*(1-al)+(sc+base*.0)*al+glow*(1-al*.6)
    c=Image.fromarray(np.clip(out,0,255).astype(np.uint8))
    if t<15:
        s3.card(c,140,200,820,"What the phone does now",["Siren, vibration and a spoken prompt","20 s to cancel: tap, or say “I'm OK” twice","Help or “not OK” lets the SOS go ahead","Its impact record is already on the server"])
        ImageDraw.Draw(c).text((140,520),"Countdown shown 4× faster than real time",font=s3.fx("Inter-Medium.otf",22),fill=(230,226,218))
    s3.caption(c,"04 · 20-SECOND COUNTDOWN","The rider doesn't answer, so the SOS goes out","screen redrawn from the app"); s3.badge(c); return c
rng=np.random.default_rng(5); GR=[gaussian_filter(rng.normal(size=(H,W)),.6)*4.4 for _ in range(6)]
def grain(im,k):
    a=np.asarray(im,float); l=a.mean(-1,keepdims=True)/255; g=np.roll(GR[k%6],(k*37%H,k*91%W),(0,1))[...,None]; return Image.fromarray(np.clip(a+g*(.55+.9*l*(1-l)*2),0,255).astype(np.uint8))
_ph,_card=s3.phone,s3.card
def phone_b(c,x,y,sc,fn): _ph(c,60+int(161*(1-sc/.9)),130+int(337*(1-sc/.9)),sc*.833,fn)
def frame(tv):
    """tv = video time 9..39"""
    k=int(round(tv*25)); n,t0,d,st=[s for s in SEG if tv>=s[1]-1e-6][-1]; ps=plates(n,d,st); c=grain(Image.open(ps[min(int(round((tv-t0)*25)),len(ps)-1)]).convert('RGB'),k); t=tv-13
    if n=='D': return shotD(c,t)
    s3.render3d=lambda _t: c
    s3.phone,s3.card=_ph,_card
    if n=='B':
        s3.phone=phone_b; s3.card=lambda c_,x,y,w,*a: _card(c_,430,640,w,*a)
        rr=ImageDraw.ImageDraw.rounded_rectangle   # the orange flash ring follows the phone's new place
        def ring(self,xy,radius=0,**kw):
            if kw.get('outline')==(255,82,0) and xy[0]==84: xy=(36,106,60+322+24,130+675+24)
            return rr(self,xy,radius,**kw)
        ImageDraw.ImageDraw.rounded_rectangle=ring
        try: return s3.render_scene(t)
        finally: ImageDraw.ImageDraw.rounded_rectangle=rr
    return s3.render_scene(t)
if __name__=='__main__':
    if sys.argv[1]=='stills':
        ts=[float(x) for x in sys.argv[2:]]; ims=[frame(t).resize((960,540),Image.LANCZOS) for t in ts]; S=Image.new('RGB',(1920,540*((len(ims)+1)//2)))
        for i,m in enumerate(ims): S.paste(m,(i%2*960,i//2*540))
        S.save(R3+'/comp.jpg',quality=88)
    elif sys.argv[1]=='final':   # python3 comp.py final OUT FADEFRAMES : old silent video with the 3D part replaced
        old='/tmp/fallguard-scenes/new.mp4'; fd=int(sys.argv[3]); N=W*H*3
        rd=subprocess.Popen(['ffmpeg','-loglevel','error','-i',old,'-map','0:v:0','-f','rawvideo','-pix_fmt','rgb24','-'],stdout=subprocess.PIPE,bufsize=N)
        ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','25','-i','-','-c:v','libx264','-preset','medium','-crf','21','-tune','grain','-pix_fmt','yuv420p','-movflags','+faststart',sys.argv[2]],stdin=subprocess.PIPE)
        k=0; prev=mine=oldlast=None
        while True:
            b=rd.stdout.read(N)
            if len(b)<N: break
            o=np.frombuffer(b,np.uint8).reshape(H,W,3).astype(float)
            if 225<=k<975:
                f=np.asarray(frame(k/25),float); mine=f; oldlast=o; w=s3.ease((k-225+1)/fd); f=prev*(1-w)+f*w if k-225<fd else f
            else:
                f=o; prev=o if k==224 else prev
                if 975<=k<975+fd: f=o+(1-s3.ease((k-975+1)/fd))*(mine-oldlast)
            ff.stdin.write(np.clip(f+.5,0,255).astype(np.uint8).tobytes()); k+=1
        ff.stdin.close(); ff.wait(); print('frames',k)
    else:
        a,b=int(sys.argv[3])if len(sys.argv)>3 else 225,int(sys.argv[4])if len(sys.argv)>4 else 975
        ff=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','25','-i','-','-c:v','libx264','-crf','14','-preset','veryfast','-pix_fmt','yuv420p',sys.argv[2]],stdin=subprocess.PIPE)
        for k in range(a,b): ff.stdin.write(frame(k/25).tobytes())
        ff.stdin.close(); ff.wait()
