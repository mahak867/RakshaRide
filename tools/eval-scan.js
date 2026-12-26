#!/usr/bin/env node
// SIMULATED evaluation of the one-photo pothole scan (lib/scan.js): depth pictures of a road with known potholes, spoiled
// the way real ones are: phone tilted sideways, wrong pitch, held higher than assumed, and smooth distortion ("warp"),
// noise and 8-bit rounding from the depth model. 30 potholes and 30 empty roads per row. Not a test on real photos.
// Usage: node tools/eval-scan.js
const S = require("../lib/scan.js"), { rng } = require("../lib/pointcloud.js");
const R=rng(11),G=()=>Math.sqrt(-2*Math.log(R()+1e-12))*Math.cos(6.283*R());
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
function disp(W,H,o,hole){ // true geometry with roll, smooth model warp, noise, optional 8 bit
  const p=(50+(o.dp||0))*Math.PI/180,h=1.3+(o.dh||0),ro=(o.roll||0)*Math.PI/180,tv=Math.tan(Math.PI/6),th=tv*W/H,a1=R()*6.28,a2=R()*6.28;
  const D=new Float32Array(W*H);let mn=1e9,mx=-1e9;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){let u0=(2*(x+.5)/W-1)*th,v0=(2*(y+.5)/H-1)*tv,u=u0*Math.cos(ro)-v0*Math.sin(ro),v=u0*Math.sin(ro)+v0*Math.cos(ro);
    const down=Math.sin(p)+v*Math.cos(p);let d;if(down<.05)d=.02;else{let z=h/down;const X=z*u,Z=z*(Math.cos(p)-v*Math.sin(p));
      let dep=0;if(hole){const e=((X-hole.cx)/hole.rx)**2+((Z-hole.cz)/hole.rz)**2;if(e<1)dep=hole.d/100*(1-e*e)}
      z*=1+dep/h;d=1/z}
    d*=1+(o.warp||0)*Math.sin(2.1*x/W*3.14+a1)*Math.cos(1.6*y/H*3.14+a2);
    D[y*W+x]=2.5*d+.15+(o.noise||0)*G();mn=Math.min(mn,D[y*W+x]);mx=Math.max(mx,D[y*W+x])}
  for(let i=0;i<D.length;i++){D[i]=(D[i]-mn)/(mx-mn);if(o.q)D[i]=Math.round(D[i]*255)/255}
  return D}
const COND={ideal:{},"8-bit":{q:1},"pitch +4":{dp:4},"pitch -4":{dp:-4},"roll 5":{roll:5},"held +15cm":{dh:.15},"warp 1%":{warp:.01},"warp 2%":{warp:.02},"mix":{dp:3,roll:4,dh:.08,warp:.012,noise:.004,q:1},"mix float":{dp:3,roll:4,dh:.08,warp:.012,noise:.004}};
for(const [c,o] of Object.entries(COND))for(const [n,L,W] of [["",S,160]]){
  const H=W*.75,e=[],b=[],sz=[];let miss=0,fp=0;const s=R;
  for(let i=0;i<30;i++){const hole={cx:(R()-.5)*.4,cz:1.2+.8*R(),rx:.15+.2*R(),rz:.15+.2*R(),d:3+9*R()};
    const r=L.analyze(disp(W,H,o,hole),L.camera({W,H,heightM:1.3,pitchDeg:50,vfovDeg:60}));if(!r.best){miss++;continue}
    e.push(Math.abs(r.best.maxDepthCm-hole.d));b.push(r.best.maxDepthCm-hole.d);sz.push(Math.max(Math.abs(r.best.widthCm-200*hole.rx),Math.abs(r.best.lengthCm-200*hole.rz)))}
  for(let i=0;i<30;i++)if(L.analyze(disp(W,H,o,null),L.camera({W,H,heightM:1.3,pitchDeg:50,vfovDeg:60})).best)fp++;
  console.log(c.padEnd(11),n,`depth |e| ${mean(e).toFixed(2)} bias ${mean(b).toFixed(2)} | size ${mean(sz).toFixed(1)} max ${Math.max(...sz)} | miss ${miss}/30 fp ${fp}/30`)}
