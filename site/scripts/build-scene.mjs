// Run from site/scripts, or supply --figure FILE --crops FILE --out DIR.
import sharp from 'sharp';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';

const {values:args} = parseArgs({options:Object.fromEntries(['out','figure','crops'].map(k=>[k,{type:'string'}]))});
const local = p => fileURLToPath(new URL(p,import.meta.url));
const side = 96, N = side ** 2, tau = Math.PI*2;
const clamp = (x,a=0,b=1) => Math.min(b,Math.max(a,x));
const mix = (a,b,t) => a+(b-a)*t;
const blend = (a,b,t) => a.map((v,i)=>mix(v,b[i],t));
const length = v => Math.hypot(...v);
const unit = v => {
  const n=length(v);
  return v.map(x=>x/n);
};
const dot = (a,b) => a.reduce((s,x,i)=>s+x*b[i],0);
const byte = x => Math.round(clamp(x,0,255));
const seq = (n,f) => Array.from({length:n},(_,i)=>f(i));
function generator(seed) {
  return () => {
    seed=(seed+0x6d2b79f5)>>>0;
    let t=Math.imul(seed^(seed>>>15),seed|1);
    t ^= t+Math.imul(t^(t>>>7),t|61);
    return ((t^(t>>>14))>>>0)/4294967296;
  };
}
const random=generator(42);
const point=(x,y,z,c,s=128)=>[x,y,z,...c.map(byte),byte(s)];
const label=(id,text,...at)=>({id,text,at});
const states=[];
function state(id,points,diameter,labels=[]) {
  assert.equal(points.length,N);
  assert.ok(points.every(p=>p.length===7 && p.every(Number.isFinite)));
  states.push({id,points,point:diameter,labels});
}

const figure=args.figure || local('../../outputs/grad_cam.png');
const manifest=JSON.parse(await readFile(args.crops || local('./crops.json'),'utf8'));
const boxes=manifest.find(b=>b.id===5).variants;
const {data:raster,info}=await sharp(figure).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true});
// The manifest rectangles sit inside each tile. Stop at the surrounding white gutter.
function panel(box) {
  const ink=(x,y)=>{
    const p=(y*info.width+x)*3;
    return Math.min(raster[p],raster[p+1],raster[p+2])<249;
  };
  let {left,top,width,height}=box, right=left+width,bottom=top+height;
  const along=(vertical,pos)=>seq(15,i=>(i+.5)/15).filter(t=>vertical
    ? ink(pos,top+Math.floor(t*height)) : ink(left+Math.floor(t*width),pos)).length>=8;
  while(left>0 && along(true,left-1)) left--;
  while(right<info.width && along(true,right)) right++;
  while(top>0 && along(false,top-1)) top--;
  while(bottom<info.height && along(false,bottom)) bottom++;
  return {left,top,width:right-left,height:bottom-top};
}
const photoBox=panel(boxes['input-1']), overlayBox=panel(boxes['overlay-1']);
function sample(box,average) {
  const sx=box.width/side,sy=box.height/side;
  return seq(N,i=>{
    const x=(i%side)*sx,y=Math.floor(i/side)*sy, c=[0,0,0];
    if(!average) {
      const k=3*((box.top+Math.floor(y+.5*sy))*info.width+box.left+Math.floor(x+.5*sx));
      return [...raster.subarray(k,k+3)];
    }
    for(let row=Math.floor(y);row<Math.ceil(y+sy);row++) for(let col=Math.floor(x);col<Math.ceil(x+sx);col++){
      const w=(Math.min(row+1,y+sy)-Math.max(row,y))*(Math.min(col+1,x+sx)-Math.max(col,x))/(sx*sy);
      const k=3*((box.top+row)*info.width+box.left+col);
      for(let ch=0;ch<3;ch++) c[ch]+=w*raster[k+ch];
    }
    return c.map(byte);
  });
}
const pixels=sample(photoBox,true);
// Mirror the clean rows above the caption in every displayed use of the crop.
// recoverMap reads the original figure directly.
for(let r=93;r<=95;r++) for(let c=29;c<=67;c++)
  pixels[r*side+c]=pixels[(185-r)*side+c];
const photoPoints=pixels.map((c,i)=>point((i%96-47.5)*.022,(95-Math.floor(i/96))*.022+.045,0,c));

// Continuous extension of the Matplotlib jet lookup table.
const knots=[
  [[0,0],[.35,0],[.66,1],[.89,1],[1,.5]],
  [[0,0],[.125,0],[.375,1],[.64,1],[.91,0],[1,0]],
  [[0,.5],[.11,1],[.34,1],[.65,0],[1,0]]
];
function jet(t) {
  return knots.map(row=>{
    const i=row.findIndex(([x])=>x>=t);
    if(i<=0) return row[i===0?0:row.length-1][1]*255;
    const [x,a]=row[i-1],[y,b]=row[i];
    return mix(a,b,(t-x)/(y-x))*255;
  });
}
const lut=seq(4097,i=>jet(i/4096));
function weights(i) {
  const kernel=p=>{
    const u=clamp((p+.5)/32-.5,0,2);
    return seq(3,j=>Math.max(0,1-Math.abs(j-u)));
  };
  const wx=kernel(i%96),wy=kernel(Math.floor(i/96));
  return wy.flatMap(y=>wx.map(x=>x*y));
}
const basis=seq(N,weights), alpha=.45;
function recoverMap() {
  const photo=sample(photoBox,false),overlay=sample(overlayBox,false);
  const target=overlay.map((c,i)=>c.map((v,j)=>(v-(1-alpha)*photo[i][j])/alpha));
  // Part of the lower panel title covers the last rows of the photo.
  // The full residual uses the original raster. Omit the caption from the fit.
  const clean=seq(N,i=>Math.floor(i/96)<93 || i%96<29 || i%96>67);
  // Initialize at knot centres. Refine all nine coefficients against every pixel in RGB space.
  const values=seq(9,k=>{
    const i=(16+32*Math.floor(k/3))*96+16+32*(k%3);
    let error=Infinity,value=0;
    for(let j=0;j<=4096;j+=8) {
      const e=lut[j].reduce((s,v,c)=>s+(v-target[i][c])**2,0);
      if(e<error){error=e;value=j/4096;}
    }
    return value;
  });
  // The saved palette uses 256 bins. First fit a continuous ramp, then
  // refine against the quantized palette used to write the PNG.
  const palette256=seq(256,j=>jet(j/255).map(Math.floor));
  let quantized=false;
  function predicted(t){
    return quantized?palette256[Math.min(255,Math.floor(t*256))]:lut[Math.round(t*4096)];
  }
  function loss(){
    let s=0;
    for(let i=0;i<N;i++){
      if(!clean[i]) continue;
      const c=predicted(clamp(dot(basis[i],values))),t=target[i];
      for(let k=0;k<3;k++) s+=(c[k]-t[k])**2;
    }
    return s;
  }
  function refine(initial){
    let best=loss();
    for(let step=initial;step>1e-5;step/=2){
      for(let pass=0;pass<16;pass++){
        let improved=false;
        for(let k=0;k<9;k++){
          const start=values[k];let chosen=start;
          for(const sign of [-1,1]){
            values[k]=clamp(start+sign*step);
            const e=loss();
            if(e<best){best=e;chosen=values[k];improved=true;}
          }
          values[k]=chosen;
        }
        if(!improved) break;
      }
    }
  }
  refine(.125);
  quantized=true;
  refine(.004);
  const heat=basis.map(w=>clamp(dot(w,values)));
  let error=0,fitError=0;
  for(let i=0;i<N;i++) for(let c=0;c<3;c++){
    const prediction=(1-alpha)*photo[i][c]+alpha*predicted(heat[i])[c];
    const sq=(prediction-overlay[i][c])**2;
    error+=sq;
    if(clean[i]) fitError+=sq;
  }
  return {values,heat,rmse:Math.sqrt(error/(3*N)),fitRmse:Math.sqrt(fitError/(3*clean.filter(Boolean).length))};
}
const cam=recoverMap();

// Model each animal in its own frame. The field uses distances in world units.
const ell=(x,y,z,a,b,c)=>{
  const k=Math.hypot(x/a,y/b,z/c);
  return k<1e-9?-Math.min(a,b,c):k*(k-1)/Math.hypot(x/(a*a),y/(b*b),z/(c*c));
};
function capsule(x,y,z,a,b,r) {
  const u=x-a[0],v=y-a[1],w=z-a[2], dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
  const t=clamp((u*dx+v*dy+w*dz)/(dx*dx+dy*dy+dz*dz));
  return Math.hypot(u-t*dx,v-t*dy,w-t*dz)-r;
}
const smooth=(a,b,k)=>Math.min(a,b)-Math.max(k-Math.abs(a-b),0)**2/(4*k);
const tail=[[-.27,.28,-.25],[-.4,.17,-.23],[-.46,.11,-.04],[-.45,.092,.19],[-.36,.09,.36],[-.17,.081,.45],[.02,.078,.47],[.15,.08,.45]];
function animal(dog) {
  const hx=dog?-.055:.018, hy=dog?1.67:1.25,hz=dog ? 0.09:.114;
  const yaw=dog?-.22:.23, roll=dog ? 0.205:-.035;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cr=Math.cos(roll),sr=Math.sin(roll);
  function head(x,y,z){
    const a=(x-hx)*cy-(z-hz)*sy,b=y-hy;
    return [a*cr+b*sr,b*cr-a*sr,(x-hx)*sy+(z-hz)*cy];
  }
  function field(x,y,z,material=false) {
    const ax=Math.abs(x);
    let d=dog?ell(x,y-.86,z-.005+.25*(.86-y),.397,.69,.342)
             :ell(x,y-.61,z+.055+.17*(.61-y),.279,.54,.268);
    let id='coat';
    function add(f,name,k=.035){
      if(f<d) id=name;
      d=smooth(d,f,k);
    }
    if(dog){
      add(ell(ax-.316,y-.35,z+.165,.242,.333,.331),'haunch',.12);
      add(ell(ax-.217-.035*(.5-y),y-.456,z-.246-.06*(.46-y),.103,.423,.118),'leg',.075);
      add(ell(ax-.235,y-.096,z-.337,.133,.087,.193),'paw');
      add(ell(ax-.418,y-.093,z+.006,.126,.084,.19),'haunch');
      add(ell(x,y-1.36,z-.08,.247,.35,.226),'chest',.1);
      add(capsule(x,y,z,[.33,.31,-.31],[.59,.19,-.45],.112),'tail',.09);
      add(capsule(x,y,z,[.59,.19,-.45],[.71,.32,-.39],.088),'tail',.075);
      add(capsule(x,y,z,[.71,.32,-.39],[.741,.425,-.34],.055),'tail',.044);
    }else{
      add(ell(ax-.187,y-.295,z+.11,.184,.276,.235),'haunch',.075);
      add(ell(ax-.121,y-.38,z-.163,.07,.32,.083),'leg',.05);
      add(ell(ax-.132,y-.095,z-.225,.096,.084,.14),'paw');
      add(ell(x,y-.97,z-.065,.19,.29,.192),'chest',.08);
      if(y<.52 && x<.3) for(let i=1;i<tail.length;i++)
        add(capsule(x,y,z,tail[i-1],tail[i],.064-.003*i),'tail',.025);
    }
    const [u,v,w]=head(x,y,z),a=Math.abs(u);
    if(dog){
      add(ell(u,v,w,.365,.338,.314),'head',.08);
      add(ell(a-.337+.08*v+.24*v*v,v+.107,w-.037+.12*v,.116,.319,.168),'ear',.045);
      add(ell(u,v+.127,w-.245,.196,.128,.238),'snout',.06);
      add(ell(u,v+.209,w-.305,.145,.069,.142),'chin',.025);
      add(ell(a-.068,v+.145,w-.343,.118,.086,.135),'lip',.025);
      add(ell(u,v+.064,w-.439,.106,.067,.055),'nose',.012);
      add(ell(a-.152,v-.065,w-.266,.052,.053,.036),'eye',.009);
    }else{
      add(ell(u,v,w,.295,.245,.228),'head',.06);
      // Tapered ears with a slight outward lean and a flattened front.
      const t=clamp((v-.092)/.295),r=.139*(1-t)+.008;
      const cone=Math.max((Math.hypot((a-.157-.083*t)/r,(w+.016+.039*t)/(.72*r))-1)*r*.68,.092-v,v-.387);
      add(cone,'ear',.024);
      add(ell(a-.063,v+.068,w-.188,.092,.068,.085),'snout',.025);
      add(ell(u,v+.048,w-.259,.043,.028,.024),'nose',.006);
      add(ell(a-.129,v-.039-.22*(a-.129),w-.199+.49*(a-.129),.067,.037,.033),'eye',.008);
    }
    if(dog) {
      add(ell(x,y-1.359,z-.096,.322,.084,.317),'collar',.007);
      add(ell(x+.038,y-1.286,z-.398,.049,.064,.023),'tag',.006);
    }
    return material?{id,u,v,w}:d;
  }
  return field;
}
const palette={
  ivory:[241,222,188], biscuit:[208,164,106], tan:[187,125,76], ginger:[218,139,72],
  stripe:[132,77,48], brown:[132,78,49], shadow:[76,51,43], black:[39,35,36],
  pink:[198,125,113], iris:[160,183,123], teal:[57,128,123], brass:[252,197,92]
};
function material(dog,m,x,y,z) {
  const {id,u,v,w}=m,a=Math.abs(u),p=palette;
  if(id==='eye'){
    const ex=(a-(dog ? 0.152:.127))/(dog ? 0.052:.067),ey=(v-(dog ? 0.065:.038))/(dog ? 0.053:.037);
    if(Math.hypot(ex+.22*Math.sign(u),ey-.29)<.17 && w>0) return [248,242,219];
    if(dog) return blend(p.black,p.brown,.44*clamp(-ey));
    if(Math.abs(ex)<.29 || Math.hypot(ex,ey)>.92) return p.black;
    return p.iris;
  }
  if(id==='nose') return dog?p.black:blend(p.pink,p.shadow,.35);
  if(id==='collar') return p.teal;
  if(id==='tag') return p.brass;
  if(id==='ear'){
    if(dog) return blend(p.brown,p.shadow,clamp((-v-.03)*1.15+.12*Math.cos(w*23+v*6)));
    const t=clamp((v-.092)/.295);
    return w>.003 && Math.abs(a-.157-.083*t)<.083*(1-t) && t>.08?p.pink:p.ginger;
  }
  if(dog){
    if(['snout','chin','lip'].includes(id)){
      // A soft shadow between the lower jaw and the paired upper lips.
      const fold=id==='chin' && w>.33 ? clamp((v+.227)*30)*.58 : 0;
      if(fold>0) return blend(p.ivory,p.shadow,fold);
      return id==='chin'?blend(p.ivory,p.tan,.17):p.ivory;
    }
    if(id==='head') {
      const patch=((u-.177)/.235)**2+((v-.099)/.31)**2;
      return patch<1 || (u<-.15 && w<.16)?p.tan:p.ivory;
    }
    if(id==='paw') {
      const toes=Math.cos((x-.012)*75);
      return blend(p.ivory,p.biscuit,z>.35?clamp(toes*2-1)*.48:0);
    }
    const bib=clamp((y-.59)*.43,0,.25)-Math.abs(x-.028*Math.sin(y*9))+.015*Math.sin(24*y+14*x);
    if(z>.10 && y<1.53 && bib>0) return blend(p.biscuit,p.ivory,clamp(bib*25));
    if((z<-.06 && y>.5)||id==='tail') return p.tan;
    return p.biscuit;
  }
  if(id==='snout'||id==='paw'||(id==='leg'&&y<.24)|| (z>.11 && y>.65+.7*Math.abs(x)+.045*Math.sin(x*16) && Math.abs(x)<.08+.13*(y-.6) && y<1.18)) return p.ivory;
  if(id==='head' && v<-.06 && w>.05) return p.ivory;
  const stripe=id==='head'?Math.cos(48*a+12*v+5*w)
    :id==='tail'?Math.cos(32*x+18*z):Math.cos(27*y+8*Math.atan2(z,x)+2*Math.sin(x*19+y*5));
  const mask=id==='head'?clamp((v-.062)*13)+clamp((a-.177)*17):1;
  return blend(p.ginger,p.stripe,clamp((stripe-.25)*1.8)*clamp(mask)*.83);
}
function sculpt(dog,count){
  const field=animal(dog),h=.0015,step=.021, candidates=[];
  function normal(x,y,z){
    return unit([field(x+h,y,z)-field(x-h,y,z),field(x,y+h,z)-field(x,y-h,z),field(x,y,z+h)-field(x,y,z-h)]);
  }
  function candidate(x,y,z,spacing,fine=false){
    const d=field(x,y,z);
    if(Math.abs(d)>spacing*.92) return;
    const n=normal(x,y,z);
    x-=d*n[0];y-=d*n[1];z-=d*n[2];
    const m=field(x,y,z,true);
    const feature=['eye','nose','tag'].includes(m.id);
    if(fine && !feature) return;
    const detail=feature?3.1:m.id==='collar'?1.8:['head','snout','lip','ear'].includes(m.id)?1.27:1;
    candidates.push({x,y,z,m,n,detail,rank:random()});
  }
  for(let iy=0;iy<(dog?100:81);iy++) for(let ix=-36;ix<=40;ix++) for(let iz=-30;iz<=30;iz++){
    candidate((ix+random())*step,(iy+random())*step,(iz+random())*step,step);
  }
  // Extra candidates keep the curved eye surfaces solid at small screen sizes.
  const fine=.009, minY=dog?1.20:1.14,maxY=dog?1.89:1.38;
  for(let y=minY;y<maxY;y+=fine) for(let x=-.35;x<.31;x+=fine) for(let z=.17;z<.63;z+=fine){
    candidate(x+random()*fine,y+random()*fine,z+random()*fine,fine,true);
  }
  // Approximate a surface Voronoi cell in each sample's tangent plane.
  // Equal-angle sectors give an area-weighted centroid without resampling
  // the fur from a noisy set of candidate positions.
  function relaxCoat(samples) {
    const fixed=new Set(['eye','nose','tag','collar']);
    const width=.073;
    const key=(x,y,z)=>(x+64)*32768+(y+16)*256+z+64;
    const rays=seq(24,i=>[Math.cos(i*tau/24),Math.sin(i*tau/24)]);
    for(let pass=0;pass<5;pass++){
      const buckets=new Map();
      for(const q of samples){
        const k=key(Math.floor(q.x/width),Math.floor(q.y/width),Math.floor(q.z/width));
        if(!buckets.has(k)) buckets.set(k,[]);
        buckets.get(k).push(q);
      }
      const updates=samples.map(q=>{
        if(fixed.has(q.m.id)) return;
        const n=q.n;
        const u=unit(Math.abs(n[1])<.85?[n[2],0,-n[0]]:[0,n[2],-n[1]]);
        const v=[n[1]*u[2]-n[2]*u[1],n[2]*u[0]-n[0]*u[2],n[0]*u[1]-n[1]*u[0]];
        const radii=rays.map(()=>width/2);
        const gx=Math.floor(q.x/width),gy=Math.floor(q.y/width),gz=Math.floor(q.z/width);
        for(let x=-1;x<=1;x++) for(let y=-1;y<=1;y++) for(let z=-1;z<=1;z++){
          const bucket=buckets.get(key(gx+x,gy+y,gz+z));
          if(!bucket) continue;
          for(const other of bucket){
            if(other===q || dot(q.n,other.n)<.48) continue;
            const delta=[other.x-q.x,other.y-q.y,other.z-q.z];
            const d2=dot(delta,delta);
            if(d2>width*width) continue;
            const a=dot(u,delta),b=dot(v,delta);
            for(let j=0;j<rays.length;j++){
              const along=a*rays[j][0]+b*rays[j][1];
              if(along>0) radii[j]=Math.min(radii[j],d2/(2*along));
            }
          }
        }
        let su=0,sv=0,area=0;
        for(let j=0;j<rays.length;j++){
          const r=radii[j],sector=r*r;
          su+=sector*r*rays[j][0];sv+=sector*r*rays[j][1];area+=sector;
        }
        const delta=u.map((t,k)=>.54*(su*t+sv*v[k])/area);
        let x=q.x+delta[0],y=q.y+delta[1],z=q.z+delta[2];
        const d=field(x,y,z),nn=normal(x,y,z);
        x-=d*nn[0];y-=d*nn[1];z-=d*nn[2];
        const m=field(x,y,z,true);
        if(m.id===q.m.id) return {x,y,z,m,n:nn};
      });
      updates.forEach((move,i)=>{if(move) Object.assign(samples[i],move);});
    }
  }
  candidates.sort((a,b)=>a.rank-b.rank);
  // Dart throwing with a smaller exclusion radius on the face.
  const cells=new Map(), result=[],cell=.046;
  const light=unit([-.7,1,.87]),right=unit([.95,.4,-.38]);
  for(const radius of [dog ? 0.047:.036,dog ? 0.04:.03,.024,.016,.008,0]){
    for(const q of candidates){
      if(q.used) continue;
      const {x,y,z,detail}=q,r=radius/detail;
      const cx=Math.floor(x/cell),cy=Math.floor(y/cell),cz=Math.floor(z/cell);
      const key=(dx,dy,dz)=>(cx+dx+64)*16384+(cy+dy+1)*128+cz+dz+64;
      let near=false;
      for(let i=-2;i<=2&&!near;i++)for(let j=-2;j<=2&&!near;j++)for(let k=-2;k<=2&&!near;k++){
        const bucket=cells.get(key(i,j,k));
        if(bucket) near=bucket.some(b=>(b.x-x)**2+(b.y-y)**2+(b.z-z)**2<(r+radius/b.detail)**2*.25);
      }
      if(near) continue;
      q.used=true;
      const key0=key(0,0,0);
      if(!cells.has(key0)) cells.set(key0,[]);
      cells.get(key0).push(q);
      result.push({...q,variation:.976+.048*random(),j:(random()-.5)*.009/detail});
      if(result.length===count) {
        relaxCoat(result);
        return result.map(shade);
      }
    }
  }
  throw Error('Surface has too few samples');
  function shade({x,y,z,n,m,detail,j,variation}) {
    const keyLight=Math.max(0,dot(n,light)), rim=Math.max(0,dot(n,right))**2;
    const clearance=field(x+.09*n[0],y+.09*n[1],z+.09*n[2]);
    const ao=.76+.24*clamp(clearance/.09),ambient=.59+.10*clamp(y/1.6)+.07*n[1];
    const coat=material(dog,m,x,y,z);
    const c=coat.map((v,i)=>v*ao*variation*(ambient+keyLight*[.45,.36,.29][i])+rim*[16,26,42][i]);
    return point(x+n[0]*j+(dog ? 0.47:-.57),Math.max(.01,y+n[1]*j),z+n[2]*j,c, (dog?143:125)/Math.sqrt(detail));
  }
}
// Whiskers trace six tapered arcs tangent to the whisker pads.
function whiskers() {
  const hairs=[];
  for(const sign of [-1,1]) for(let row=0;row<3;row++) for(let j=0;j<16;j++){
    const t=j/15,u=sign*(.108+.26*t),v=-.068-row*.015+(.044-.033*row)*t-.024*t*t;
    const w=.257+.041*t-.077*t*t,roll=-.035,yaw=.23;
    const a=u*Math.cos(roll)-v*Math.sin(roll),b=u*Math.sin(roll)+v*Math.cos(roll);
    hairs.push(point(-.57+.018+a*Math.cos(yaw)+w*Math.sin(yaw),1.25+b,.114+w*Math.cos(yaw)-a*Math.sin(yaw),blend([224,205,171],[161,149,130],t),51-24*t));
  }
  return hairs;
}
const hairs=whiskers();
const pets=[...sculpt(false,3456-hairs.length),...hairs,...sculpt(true,5760)];
state('pets',pets,.037);
state('photo',photoPoints,.024,[label('input','One test photo',0,2.22,0)]);

const kernels=[
  [-1,0,1,-2,0,2,-1,0,1],[-1,-2,-1,0,0,0,1,2,1],[-1,-1,-1,-1,8,-1,-1,-1,-1],[1,2,1,2,4,2,1,2,1]
];
function convolve(map,w,kernel){
  return seq(w*w,i=>{
    const x=i%w,y=Math.floor(i/w);
    let v=0;
    for(let j=0;j<9;j++)
      v+=kernel[j]*map[clamp(y+Math.floor(j/3)-1,0,w-1)*w+clamp(x+j%3-1,0,w-1)];
    return v;
  });
}
function normalise(a){
  const lo=Math.min(...a),span=Math.max(...a)-lo || 1;
  return a.map(x=>(x-lo)/span);
}
const filters=generator(42);
function block(previous,w,level){
  const responses=previous.map(m=>kernels.map(k=>convolve(m,w,k)));
  return seq(previous.length*4,i=>{
    const main=responses[Math.floor(i/4)][i%4],other=responses[Math.floor(filters()*previous.length)][Math.floor(filters()*4)];
    const gain=.2+filters()*.6, sign=filters()<.5?-1:1;
    const active=main.map((v,j)=>Math.max(0,level===1?v:v+sign*gain*other[j]));
    const pool=seq((w/2)**2,j=>{
      const base=2*(j%(w/2))+Math.floor(j/(w/2))*2*w;
      return Math.max(active[base],active[base+1],active[base+w],active[base+w+1]);
    });
    return normalise(pool);
  });
}
function ramp(v){
  return v<.68?blend([66,84,103],[247,223,182],v/.68):blend([247,223,182],[228,153,59],(v-.68)/.32);
}
let maps=[pixels.map(c=>dot(c,[.2126,.7152,.0722])/255)];
const means=[];
for(let level=1;level<=4;level++){
  const g=2**level,w=side/g;
  maps=block(maps,w*2,level);
  const points=[];
  maps.forEach((map,m)=>{
    // Small multiples in parallel rows. Offset alternate folios in depth.
    const col=m%g,row=Math.floor(m/g);
    const z=((row%2)*2-1)*.12+(col/(g-1)-.5)*.46;
    const cx=(col+.5-g/2)*2.90/g,cy=1.09-(row+.5-g/2)*2.08/g;
    map.forEach((v,j)=>{
      const u=((j%w+.5)/w-.5)*2.51/g, t=(.5-(Math.floor(j/w)+.5)/w)*1.82/g;
      points.push(point(cx+u,cy+t+.17*u,z-.48*u+.19*t,ramp(Math.sqrt(v)),86+80*Math.sqrt(v)));
    });
    if(level===4) means.push(map.reduce((a,b)=>a+b)/map.length);
  });
  const total=[32,64,128,256][level-1];
  state('block'+level,points,.021,[label('shape',maps.length+' of '+total+' maps, '+w+' x '+w,0,2.26,0)]);
}
const pooled=[];
means.forEach((mean,m)=>{
  const x=(m%16-7.5)*.18,y=1.1+(7.5-Math.floor(m/16))*.124;
  for(let j=0;j<36;j++){
    const v=1-(j+.5)/18,a=j*2.399963,r=.018+.039*mean,s=Math.sqrt(1-v*v);
    pooled.push(point(x+r*s*Math.cos(a),y+r*v,.36*mean+r*s*Math.sin(a),ramp(mean),110+40*mean));
  }
});
state('pooled',pooled,.013,[label('means','256 map averages',0,2.2,0)]);
// Each row describes the left half of a 24-cell portrait.
// The right half shares its silhouette. The dog has a chestnut patch.
const catMask=[
  '..g.........', '..gg........', '..gpg.......', '..gppg......',
  '..gpppg.....', '..gpppgggggg', '..ggppggsgsg', '..ggggggsgss',
  '.ggggggggsgs', '.sgggggggggg', '.ssggbkkgggg', '.gggbGkGGggg',
  '.gggggGGgggg', '.ssggggggggc', '.ggggggcmcpp', 'wwwggcmmmmmp',
  '.ggwwcmmmtmt', 'wwggggmmmmtt', '...ggggccccc', '....gggccccc',
  '......ggcccc', '.........ccc',
];
const dogMask=[
  '........cccc', '......cccccc', '....bbcccccc', '...bbbcccccc',
  '..bbbccccccc', '.bbbbscccccc', '.bbbbscccccc', 'bbbdbsccggcc',
  'bbdbsccccccc', 'bbdbscckkccc', 'bbdbsckkkccc', 'bbdbsccbbccc',
  'bbdbscccccmm', '.bbbsccmmnnn', '.bbbsccmmmnn', '..bbscmmmmmt',
  '..bbsccmtmmt', '...b.ccmmttm', '......ccmmmm', '.......ccccc',
  '.......eeeee', '.........eee',
];
const pixelColors={
  g:palette.ginger,s:palette.stripe,p:palette.pink,c:palette.ivory,m:[244,226,190],
  t:[118,81,55],G:[138,179,110],k:palette.black,b:palette.brown,
  d:[103,64,46],n:[55,43,40],w:[219,203,177],e:palette.teal,h:[255,246,218]
};
function portrait(dog){
  const rows=dog?dogMask:catMask,cells=[],cellsWide=24, pitch=.064;
  const blazeEdge=[11,12,13,13,14,14,14,13,13,13,13,14,15,16,17,18,18,19];
  for(let r=0;r<rows.length;r++) {
    assert.equal(rows[r].length,cellsWide/2);
    for(let x=0;x<cellsWide;x++){
      const mirror=Math.min(x,23-x);
      const ink=rows[r][mirror];
      if(ink==='.') continue;
      const ear=dog?mirror<6&&r<18:r<7&&mirror<8;
      let rgb=pixelColors[ink];
      if(dog && ink==='c' && r<blazeEdge.length && x>=blazeEdge[r]) rgb=palette.tan;
      if(dog && ink==='g') rgb=x>11?palette.biscuit:[224,208,181];
      if(dog && r===11 && mirror>5 && ink==='b') rgb=[138,102,71];
      if(!dog && ink==='p' && r<7 && mirror<r-1) rgb=[186,113,99];
      if(!dog && ink==='c' && r>17) rgb=[232,209,174];
      if(dog && r===21 && mirror===11) rgb=palette.brass;
      const cheek=ink==='m'||(!dog&&ink==='c'&&r>=13);
      const nose=dog?ink==='n':ink==='p'&&r>=13;
      const mound=clamp(1-((x-11.5)/12)**2-((r-12)/14)**2);
      const z=(ear?-.085:.035)+.085*mound+(cheek ? .075 : 0)+(nose ? .142 : 0);
      const fold=ear && dog ? .09*Math.cos((mirror+1)*.87+r*.13) : 0;
      const light=.95-.065*(x/23)-.045*(r/21)+.09*mound+fold;
      const glint=dog?r===9&&(x===7||x===15):r===11&&(x===6||x===17);
      cells.push({x,y:r,z,c:rgb.map(v=>v*light),glint});
    }
  }
  const points=[];
  cells.forEach(({x,y,z,c,glint},i)=>{
    const total=N/2;
    const slots=Math.floor((i+1)*total/cells.length)-Math.floor(i*total/cells.length);
    assert.ok(slots>=9);
    const cx=(dog ? .825 : -.825)+(x-11.5)*pitch,cy=1.13+(10.5-y)*pitch;
    // Nine regular samples make the front face. The rest describe the shallow return edges.
    for(let j=0;j<slots;j++){
      let dx,dy,dz=0,rgb=c;
      if(j<9) {
        dx=(j%3-1)/3;dy=(Math.floor(j/3)-1)/3;
        if(glint && (j===6||j===7)) rgb=pixelColors.h;
      }
      else {
        const edge=(j-9)%4, along=((Math.floor((j-9)/4)+i)%3-1)/3;
        dx=edge<2?(edge?1:-1)/3:along;
        dy=edge>=2?(edge===3?1:-1)/3:along;
        dz=-.028-.018*Math.floor((j-9)/4);
        rgb=c.map(v=>.76*v);
      }
      points.push(point(cx+dx*pitch,cy+dy*pitch,z+dz,rgb,128));
    }
  });
  assert.equal(points.length,N/2);
  return points;
}
const scores=[...portrait(false),...portrait(true)];
state('scores',scores,.029,[label('cat','Cat',-.825,.20,0),label('dog','Dog',.825,.20,0)]);

// Recover integer counts from the published metrics alongside the figure.
async function loadCounts() {
  const sources=[join(dirname(figure),'metrics.json'),local('../../outputs/metrics.json')];
  for(const source of new Set(sources)) {
    try {
      const metrics=JSON.parse(await readFile(source,'utf8'));
      const total=metrics.split.test;
      const keys=['SimpleCNN (from scratch)','ResNet18 (transfer learning)'];
      return {perModel:total,hits:keys.map(k=>Math.round(total*metrics.models[k].test_accuracy))};
    } catch(error) {
      if(error.code!=='ENOENT' || !args.figure) throw error;
    }
  }
  // Standalone two-file fixture. Diagonals from the two Fig. 3 matrices in run.ts.
  return {perModel:600,hits:[248+203,287+279]};
}
const {perModel,hits}=await loadCounts();
const answers=[],counts=[0,0],splits={7:0,8:0};
for(let m=0;m<2;m++){
  const ox=m===0?-.78:.78;let wrong=0;
  for(let j=0;j<perModel;j++){
    const right=j<hits[m];
    const index=j+perModel*m,n=Math.floor((index+1)*N/(2*perModel))-Math.floor(index*N/(2*perModel));
    splits[n]++;
    const x=ox+((right?j%20:wrong%20)-9.5)*.064;
    const y=right ? 0.50+Math.floor(j/20)*.052:.035;
    const z=right?-.13:.26+Math.floor(wrong/20)*.077;
    if(right) counts[m]++;else wrong++;
    const c=right?(m===0?[168,185,199]:[241,181,88]):[203,108,85];
    for(let k=0;k<n;k++){
      const a=(k-1)*tau/(n-1),r=k===0?0:.012;
      answers.push(point(x+r*Math.cos(a),y+(right?r*Math.sin(a):0),z+(right?0:r*Math.sin(a)),c,128));
    }
  }
}
assert.deepEqual(counts,hits);
assert.deepEqual(splits,{7:384,8:816});
state('answers',answers,.013,[
  label('scratch','Scratch CNN '+hits[0]+' right',-.78,1.84,-.13),
  label('resnet','ResNet18 '+hits[1]+' right',.78,2.12,-.13),
  label('scratch-errors',(perModel-hits[0])+' wrong',-.78,.19,.52),
  label('resnet-errors',(perModel-hits[1])+' wrong',.78,.19,.30)
]);
const relief=photoPoints.map(([x,y],i)=>{
  const t=cam.heat[i],c=blend(pixels[i],blend([242,172,65],[204,76,45],t*t),.74*t);
  return point(x,.06+y*.44+t*.87,(1.09-y)*.898+t*.426,c);
});
state('relief',relief,.025,[label('cam','ResNet18 Grad-CAM',0,1.87,-.3)]);
// Recursive balanced partitions give a bijection. Reuse block 4's permutation
// for the beads, so all 36 samples of each map converge on its own mean.
function match(reference,points){
  const order=new Uint16Array(N);
  function split(src,dst){
    if(src.length===1){order[src[0]]=dst[0];return;}
    const spans=[0,1,2].map(k=>{
      const bounds=(idx,p)=>{
        let lo=Infinity,hi=-Infinity;
        for(const i of idx){lo=Math.min(lo,p[i][k]);hi=Math.max(hi,p[i][k]);}
        return hi-lo;
      };
      return bounds(src,reference)*bounds(dst,points);
    });
    const k=spans.indexOf(Math.max(...spans));
    src.sort((a,b)=>reference[a][k]-reference[b][k]||a-b);
    dst.sort((a,b)=>points[a][k]-points[b][k]||a-b);
    const mid=src.length>>1;
    split(src.slice(0,mid),dst.slice(0,mid));
    split(src.slice(mid),dst.slice(mid));
  }
  const ids=seq(N,i=>i);
  split(ids.slice(),ids);
  return Array.from(order);
}
function align(target,source){
  const s=states[target],order=match(states[source].points,s.points);
  s.points=order.map(i=>s.points[i]);
  return order;
}
align(0,1);
for(let i=2;i<=5;i++){
  const order=align(i,i-1);
  if(i===5) states[6].points=order.map(j=>pooled[j]);
}
align(8,9);
const midpoint=states[6].points.map((p,i)=>blend(p,states[8].points[i],.5));
states[7].points=match(midpoint,scores).map(i=>scores[i]);
const distance=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
const travel=states.slice(1).map((s,j)=>{
  const a=states[j].points;
  const d=s.points.map((p,i)=>distance(a[i],p)).sort((x,y)=>x-y);
  const scrambled=s.points.reduce((sum,p,i)=>sum+distance(p,a[(i*5021+673)%N]),0)/N;
  return {from:states[j].id,to:s.id,mean:d.reduce((x,y)=>x+y)/N,p95:d[Math.floor(.95*N)],scrambled};
});

const binary=Buffer.alloc(states.length*N*10);
const metadata=states.map(({id,points,point,labels},s)=>{
  const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
  for(const p of points) for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}
  const scale=Math.ceil(100*Math.max(...lo.map(Math.abs),...hi.map(Math.abs)))/100;
  points.forEach((p,i)=>{
    for(let k=0;k<3;k++) binary.writeInt16LE(Math.round(p[k]*32767/scale),s*N*10+i*6+k*2);
    binary.set(p.slice(3),s*N*10+N*6+i*4);
  });
  return {id,scale,center:blend(lo,hi,.5),size:hi.map((x,k)=>x-lo[k]),point,labels};
});
async function save(path,data){await mkdir(dirname(path),{recursive:true});await writeFile(path,data);}
await save(args.out?join(args.out,'cloud.bin'):local('../src/assets/scene/cloud.bin'),binary);
await save(args.out?join(args.out,'scene.json'):local('../src/data/scene.json'),JSON.stringify({version:2,n:N,states:metadata},null,2)+'\n');

// Preview the same points, projected onto a perspective image plane.
function splat(s,angle,w,h){
  const buffer=Buffer.alloc(w*h*3);
  for(let j=0;j<buffer.length;j+=3) {buffer[j]=16;buffer[j+1]=21;buffer[j+2]=28;}
  const yaw=angle*Math.PI/180,elevation=(s.id==='answers' ? 0.24:s.id==='relief' ? 0.36:.065);
  const cy=Math.cos(yaw),sy=Math.sin(yaw),ce=Math.cos(elevation),se=Math.sin(elevation);
  const dots=s.points.map(([x,y,z,r,g,b,size])=>{
    y-=s.id==='relief' ? 0.94:1.03;
    const across=x*cy-z*sy,depth=x*sy+z*cy,up=y*ce-depth*se;
    const d=y*se+depth*ce,scale=(s.id==='pets'?h*.405:s.id==='relief'?h*.35:h*.39)*6/(6-d);
    return {x:w/2+across*scale,y:h*.49-up*scale,d,r,g,b,radius:Math.max(.52,scale*s.point*size/256)};
  }).sort((a,b)=>a.d-b.d);
  for(const p of dots){
    const radius=p.radius+.55;
    for(let y=Math.max(0,Math.ceil(p.y-radius));y<=Math.min(h-1,Math.floor(p.y+radius));y++){
      for(let x=Math.max(0,Math.ceil(p.x-radius));x<=Math.min(w-1,Math.floor(p.x+radius));x++){
        const a=clamp((radius-Math.hypot(x-p.x,y-p.y))*1.2);
        if(!a) continue;
        const j=3*(y*w+x);
        buffer[j]=mix(buffer[j],p.r,a);buffer[j+1]=mix(buffer[j+1],p.g,a);buffer[j+2]=mix(buffer[j+2],p.b,a);
      }
    }
  }
  return buffer;
}
async function preview(){
  const w=380,h=274,footer=35,tiles=[];
  const captions=['Front','35° left','35° right','One test photo','Block 1 · 4 sheets','Block 2 · 16 sheets','Block 3 · 64 sheets','Block 4 · 256 sheets','256 averages','Two possible answers',hits.join(' right     /     ')+' right','ResNet18 · Grad-CAM'];
  for(let i=0;i<12;i++){
    const s=states[Math.max(0,i-2)],angle=i===1?-35:i===2?35:s.id==='relief'?25:s.id.startsWith('block')?-9:0;
    const left=(i%3)*w,top=Math.floor(i/3)*(h+footer);
    tiles.push({input:splat(s,angle,w,h),raw:{width:w,height:h,channels:3},left,top});
    if(s.id==='scores') {
      const labels=s.labels.map(({text,at:[x,y,z]})=>{
        const scale=h*.39*6/(6-z);
        return '<text x="'+(w*.5+x*scale)+'" y="'+(h*.49-(y-1.03)*scale)+'">'+text+'</text>';
      }).join('');
      const art='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><g text-anchor="middle" font-family="sans-serif" font-size="13" fill="#e3dac9">'+labels+'</g></svg>';
      tiles.push({input:Buffer.from(art),left,top});
    }
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+footer+'"><path d="M16 1H364" stroke="#39404a"/><text x="16" y="23" font-family="sans-serif" font-size="13" fill="#d9d2c4">'+captions[i]+'</text></svg>';
    tiles.push({input:Buffer.from(svg),left,top:top+h});
  }
  const canvas=sharp({create:{width:w*3,height:(h+footer)*4,channels:3,background:'#10151c'}}).composite(tiles);
  for(let q=86;q>=50;q-=4){
    const jpg=await canvas.clone().jpeg({quality:q,mozjpeg:true}).toBuffer();
    if(jpg.length<450000) return jpg;
  }
  throw Error('Preview exceeds size limit');
}
if(args.out) await save(join(args.out,'preview.jpg'),await preview());
console.log(JSON.stringify({photoBox,overlayBox,knots:cam.values,rmse:cam.rmse,fitRmse:cam.fitRmse,hits,splits,travel},null,2));
