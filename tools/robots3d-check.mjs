// node tools/robots3d-check.mjs - how much the drawing costs, with a stub for three.js. The budget is 64
// robots in under 1.5 ms of our own work per frame. The stub does the same matrix arithmetic and counts the
// instances, so what is measured is everything robots3d.js does; only handing the buffers to the card is
// missing. It also catches a part kind sized for too few copies, which otherwise goes unseen on screen.
class V3{constructor(){this.x=this.y=this.z=0}set(a,b,c){this.x=a;this.y=b;this.z=c;return this}}
class Q{constructor(){this.x=this.y=this.z=0;this.w=1}setFromEuler(e){
  const c1=Math.cos(e.x/2),c2=Math.cos(e.y/2),c3=Math.cos(e.z/2),s1=Math.sin(e.x/2),s2=Math.sin(e.y/2),s3=Math.sin(e.z/2);
  this.x=s1*c2*c3+c1*s2*s3;this.y=c1*s2*c3-s1*c2*s3;this.z=c1*c2*s3+s1*s2*c3;this.w=c1*c2*c3-s1*s2*s3;return this}}
class E{constructor(){this.x=this.y=this.z=0}set(a,b,c){this.x=a;this.y=b;this.z=c;return this}}
class M4{constructor(){this.elements=new Float32Array(16)}compose(p,q,s){
  const e=this.elements,{x,y,z,w}=q,x2=x+x,y2=y+y,z2=z+z,xx=x*x2,xy=x*y2,xz=x*z2,yy=y*y2,yz=y*z2,zz=z*z2,wx=w*x2,wy=w*y2,wz=w*z2;
  e[0]=(1-(yy+zz))*s.x;e[1]=(xy+wz)*s.x;e[2]=(xz-wy)*s.x;e[3]=0;
  e[4]=(xy-wz)*s.y;e[5]=(1-(xx+zz))*s.y;e[6]=(yz+wx)*s.y;e[7]=0;
  e[8]=(xz+wy)*s.z;e[9]=(yz-wx)*s.z;e[10]=(1-(xx+yy))*s.z;e[11]=0;
  e[12]=p.x;e[13]=p.y;e[14]=p.z;e[15]=1;return this}}
class Attr{constructor(a,n){this.array=a;this.itemSize=n;this.count=a.length/n;this.needsUpdate=false}
  setXYZ(i,x,y,z){this.array[i*3]=x;this.array[i*3+1]=y;this.array[i*3+2]=z}}
class Geom{constructor(){this.attributes={}}setAttribute(k,a){this.attributes[k]=a}computeVertexNormals(){}dispose(){}}
class Mat{constructor(o){Object.assign(this,o)}dispose(){}}
class IM{constructor(g,m,n){this.geometry=g;this.material=m;this.count=0;this.instanceMatrix=new Attr(new Float32Array(n*16),16);this.instanceColor=null;this.visible=true}
  setMatrixAt(i,m){this.instanceMatrix.array.set(m.elements,i*16)}}
const THREE={Group:class{constructor(){this.children=[]}add(c){this.children.push(c)}},
  Matrix4:M4,Quaternion:Q,Vector3:V3,Euler:E,BufferGeometry:Geom,BufferAttribute:Attr,
  InstancedBufferAttribute:Attr,InstancedMesh:IM,MeshStandardMaterial:Mat,MeshBasicMaterial:Mat,
  PlaneGeometry:class extends Geom{},AdditiveBlending:2};

const { Robots3D } = await import('../src/belt/robots3d.js');
const { makeRobot, stepRobot, hurt, live } = await import('../src/sim/robots.js');
const KINDS=['hauler','welder','inspector','crane'];
const t0=Date.now();
const R=new Robots3D(THREE,null,64);
console.log(`built ${Object.keys(R.kinds).length} part meshes in ${Date.now()-t0} ms`);
let tris=0; for(const k of Object.keys(R.kinds)) tris += R.kinds[k].geometry.attributes.position.count/3;
console.log(`${tris.toFixed(0)} triangles over all the part models`);
const list=[];
for(let i=0;i<64;i++){const u=makeRobot(KINDS[i%4],i);u.x=(i%8)*6-21;u.y=Math.floor(i/8)*6-21;u.welding=(i%3===0);list.push(u);}
for(const u of list.slice(0,12)) for(let k=0;k<2;k++) hurt(u, live(u)[k]);
const dt=1/60;
for(let f=0;f<120;f++){ for(const u of list) stepRobot(u,{to:[u.x+2,u.y+1]},dt); R.draw(list,f*dt,dt); }
const N=600, s=process.hrtime.bigint();
for(let f=0;f<N;f++){ for(const u of list) stepRobot(u,{to:[u.x+2,u.y+1]},dt); R.draw(list,f*dt,dt); }
const perFrame=Number(process.hrtime.bigint()-s)/1e6/N;
const s2=process.hrtime.bigint();
for(let f=0;f<N;f++) R.draw(list,f*dt,dt);
const drawOnly=Number(process.hrtime.bigint()-s2)/1e6/N;
let inst=0; for(const k of Object.keys(R.kinds)) inst+=R.kinds[k].count;
console.log(`64 robots: ${inst} solid instances + ${R.glow.count} glowing, ${R.sparks.length} sparks alive`);
for(const k of Object.keys(R.kinds)) if(R.kinds[k].count) process.stdout.write(`${k}:${R.kinds[k].count} `);
console.log();
console.log(`draw() alone: ${drawOnly.toFixed(3)} ms a frame  (budget 1.5)`);
console.log(`step + draw:  ${perFrame.toFixed(3)} ms a frame`);
console.log(drawOnly<1.5?'PASS 64 robots draw in under 1.5 ms':'FAIL draw is over 1.5 ms');

const r = R.draw(list, 1, dt);
console.log("report:", JSON.stringify(r));
console.log(r.dropped===0?"PASS nothing was dropped for want of room":"FAIL dropped "+r.dropped+" "+JSON.stringify(r.short));
