// 3d-ui/cast: panels seen from straight above, cast as one height surface and lit by tracing light over it.
// Every form is a distance shape with a profile: shells flow into the wall, edges wear, dirt stays in corners, lamps light what is next to them,
// metal mirrors the room. A picture is added up from many passes and then kept on ordinary 2D canvases, so scrolling and resting cost nothing.
// Only the place around a part that moves is traced again. No other library is needed.
//   x to the right, y down the page, z towards you, all in CSS pixels.
export const T = { box: 0, disc: 1, cut: 2, hex: 3, rod: 4, gear: 5, mesh: 6, ribs: 7, dots: 8, poly: 9, ring: 10, cross: 11, fan: 12 };
export const EDGE = { round: 0, chamfer: 1, soft: 2, cove: 3, step: 4 };
export const TEX = { plain: 0, leather: 1, brushed: 2, spun: 3, cast: 4, knurl: 5, rubber: 6, paper: 7 };
export const lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
export const hex = c => { if (Array.isArray(c)) return c; const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => lin(v / 255)); };
const STRIDE = 28, MAXPTS = 128, ROWS = 64;

const COMMON = `#version 300 es
precision highp float; precision highp int;
uvec3 pcg(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v; }
vec3 h3(ivec3 p){ return vec3(pcg(uvec3(p+70000))>>8u)/16777216.; }
uniform sampler2D nzA,nzB; float vn(vec2 p){ return texture(nzA,p/16.).g; } float fbm(vec2 p){ return texture(nzA,p/16.).r; }
`;
// all grain comes from two small tiles made once at the start: A cloud and value noise, B the slopes of leather and of cast paint
const GRAIN = `#version 300 es
precision highp float; precision highp int; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
uvec3 pcg(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v; }
vec3 h(ivec2 p,int n,int k){ p=((p%n)+n)%n; return vec3(pcg(uvec3(p,k))>>8u)/16777216.; }
float vn(vec2 p,int n,int k){ vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f); ivec2 c=ivec2(i); return mix(mix(h(c,n,k).x,h(c+ivec2(1,0),n,k).x,f.x),mix(h(c+ivec2(0,1),n,k).x,h(c+ivec2(1,1),n,k).x,f.x),f.y); }
float fbm(vec2 p,int n,int k){ float s=0.,w=.5; for(int i=0;i<4;i++){ s+=w*vn(p,n,k+i); p*=2.; n*=2; w*=.53; } return s*1.02; }
float pebble(vec2 q,int n){ vec2 i=floor(q),f=q-i; float a=9.,b=9.; for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec2 g=vec2(x,y),r=g+h(ivec2(i+g),n,3).xy*.8-f; float d=dot(r,r); if(d<a){b=a;a=d;}else if(d<b)b=d; } return clamp((sqrt(b)-sqrt(a))*1.6,0.,1.); }
void main(){ vec2 u=gl_FragCoord.xy/512.; a=vec4(fbm(u*16.,16,11),vn(u*16.,16,31),0.,1.); vec3 m,c; for(int i=0;i<3;i++){ vec2 e=u+(i==1?vec2(1.,0.):i==2?vec2(0.,1.):vec2(0.))/512.; m[i]=pebble(e*64.,64)*.62; c[i]=fbm(e*128.,128,51)*.26+vn(e*256.,256,71)*.08; } b=vec4((m.yz-m.x)/(64./.34/512.),(c.yz-c.x)/(128./.55/512.)); }`;
const VS = `${COMMON}
layout(location=0) in vec2 q; layout(location=1) in vec4 a0; layout(location=2) in vec4 a1; layout(location=3) in vec4 a2; layout(location=4) in vec4 a3; layout(location=5) in vec4 a4; layout(location=6) in vec4 a5; layout(location=7) in vec4 a6;
uniform vec4 view; uniform vec2 jit; out vec2 p; out vec2 page; flat out vec4 v0,v1,v2,v3,v4,v5,v6;
void main(){ v0=a0;v1=a1;v2=a2;v3=a3;v4=a4;v5=a5;v6=a6; float pad=a5.w+2.; vec2 h=a0.zw; if(int(a1.y)==4) h=vec2(a0.z+max(a0.w,a1.w),max(a0.w,a1.w)); if(int(a1.y)==5) h+=a5.z; if(int(a1.y)==10) h=vec2(a0.z+a0.w); if(int(a1.y)==12) h=vec2(a0.z);
  p=q*(h+pad); float c=cos(a1.x),s=sin(a1.x); page=a0.xy+vec2(c*p.x-s*p.y,s*p.x+c*p.y); gl_Position=vec4((page+jit-view.xy)/view.zw*2.-1.,0.,1.); }`;
const FORM = `${COMMON}
in vec2 p; in vec2 page; flat in vec4 v0,v1,v2,v3,v4,v5,v6; uniform sampler2D pts;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
float cell(vec2 u,out vec2 c){ const vec2 s=vec2(1.,1.7320508); vec2 a=mod(u,s)-s*.5,b=mod(u-s*.5,s)-s*.5; vec2 g=dot(a,a)<dot(b,b)?a:b; c=u-g; g=abs(g); return .5-max(dot(g,s*.5),g.x); }
float sd(vec2 q){ int t=int(v1.y); vec2 h=v0.zw; float r=v1.z;
  if(t==1){ if(abs(h.x-h.y)<.01) return length(q)-h.x; vec2 k=q/h; float l=length(k); return (l-1.)*min(h.x,h.y); }
  if(t==2){ vec2 a=abs(q)-h; return max(max(a.x,a.y),(a.x+a.y+r)*.70711); }
  if(t==3){ q=abs(q); return max(q.x*.8660254+q.y*.5,q.y)-h.x; }
  if(t==5){ float a=atan(q.y,q.x); return length(q)-h.x-v5.z*(abs(fract(a*v1.w/6.2831853)-.5)*2.-.5); }
  if(t==9){ int row=int(v1.w),n=int(v5.z); float d=1e9,s=1.; vec2 b=texelFetch(pts,ivec2(n-1,row),0).xy; for(int i=0;i<n;i++){ vec2 a=texelFetch(pts,ivec2(i,row),0).xy; vec2 e=b-a,w=q-a; vec2 k=w-e*clamp(dot(w,e)/dot(e,e),0.,1.); d=min(d,dot(k,k)); bvec3 c=bvec3(q.y>=a.y,q.y<b.y,e.x*w.y>e.y*w.x); if(all(c)||all(not(c))) s=-s; b=a; } d=s*sqrt(d); return r>0.?abs(d)-r:d; }
  if(t==10) return abs(length(q)-h.x)-h.y;
  if(t==11){ q=abs(q); if(q.y>q.x) q=q.yx; vec2 a=q-vec2(h.x,h.y); return max(a.x,a.y); }
  if(t==12){ float l=length(q),n=v1.w,u=fract(atan(q.y,q.x)/6.2831853*n+l/h.x*v5.z),a=6.2831853*l/n; return max(l-h.x,max((u-v1.z)*a,-u*a)); }
  vec2 e=abs(q)-h+r; float d=length(max(e,0.))+min(max(e.x,e.y),0.)-r; return t==0&&v1.w>0.?abs(d+v1.w)-v1.w:d; }
float prof(float t,int k){ t=clamp(t,0.,1.); if(k==1) return t; if(k==2) return t*t*(3.-2.*t); if(k==3) return 1.-sqrt(1.-t*t); if(k==4) return t>0.?1.:0.; return sqrt(1.-(1.-t)*(1.-t)); }
float H(vec2 q,out float d,out float hole){ int t=int(v1.y); hole=0.; float base=v2.x,up=v2.y,e=max(v2.z,.01);
  if(t==4){ float L=max(v0.z,.001),k=clamp(q.x/(2.*L)+.5,0.,1.),r=mix(v0.w,v1.w,k); vec2 c=vec2(q.x-clamp(q.x,-L,L),q.y); if(v5.z>0.){ float w=.5+.5*cos(q.x*6.2831853/v5.z); r*=.80+.20*sqrt(w); } d=length(c)-r; return base+up*k+sqrt(max(r*r-dot(c,c),0.)); }
  d=sd(q); float s=v5.w,z; if(d>0.) return base+(s>0.?sign(up)*min(s,abs(up))*(1.-sqrt(max(0.,1.-pow(1.-clamp(d/s,0.,1.),2.)))):0.);
  float s0=s>0.?sign(up)*min(s,abs(up)):0.; z=base+s0+(up-s0)*prof(-d/e,int(v2.w));
  if(v5.y!=0.){ vec2 k=q/v0.zw; z+=v5.y*(t==1||t==5?max(0.,1.-dot(k,k)):max(0.,(1.-k.x*k.x)*(1.-k.y*k.y))); }
  if(t==12){ float u=fract(atan(q.y,q.x)/6.2831853*v1.w+length(q)/v0.z*v5.z)/v1.z; z=v2.y<0.?z:base+up*(.12+.88*u*u*(3.-2.*u)); }
  if(t==6&&d<-v5.z){ vec2 c; float a=cell(q/v1.w,c)*v1.w; hole=smoothstep(v1.w*.09,v1.w*.09+1.,a); z-=hole*14.; }
  if(t==7&&d<-1.){ float u=fract((v5.z>0.?q.y:q.x)/v1.w)-.5; float w=sqrt(max(0.,1.-4.*u*u*1.06)); z-=(1.-w)*abs(v5.z); hole=smoothstep(.45,.0,w)*.6; }
  if(t==8&&d<-v5.z){ vec2 u=q/v1.w; u.x+=.5*step(1.,mod(floor(u.y),2.)); vec2 g=(fract(u)-.5)*v1.w; hole=smoothstep(v5.z+.5,v5.z-.5,length(g)); z-=hole*10.; }
  return z; }
float micro(vec2 q,int k){ if(k==2) return (vn(vec2(q.x*.02,q.y*2.4))+vn(vec2(q.x*.05,q.y*5.)))*.16; if(k==3){ float r=length(q); return vn(vec2(r*2.6,3.))*.20+vn(vec2(r*5.,9.))*.10; }
  if(k==5){ vec2 u=mat2(.7071,-.7071,.7071,.7071)*q*.42; return (abs(fract(u.x)-.5)+abs(fract(u.y)-.5))*1.5; } if(k==6) return vn(q*1.5)*.22; if(k==7) return fbm(q*.8)*.12; return 0.; }
void main(){ float d=0.,hole=0.,z=0.; int tex=int(v4.z),t=int(v1.y); bool rod=t==4,more=true; float e=v2.z; float hs[5]; hs[1]=hs[2]=hs[3]=hs[4]=0.; const float s=.4;
  for(int i=0;i<5;i++){ if(!more) break; vec2 q=p+(i==1?vec2(s,0.):i==2?vec2(-s,0.):i==3?vec2(0.,s):i==4?vec2(0.,-s):vec2(0.)); float a,b; hs[i]=H(q,a,b); if(i==0){ z=hs[0]; d=a; hole=b; more=d<=(rod?0.:v5.w)&&(rod||d>-e-1.||v5.y!=0.||t>=6&&t<=8||t==12); } }
  if(d>(rod?0.:v5.w)) discard; vec2 g=vec2(hs[1]-hs[2],hs[3]-hs[4])/(2.*s); if(rod&&d>-.6) g*=.5;
  vec2 mp=tex==3?p:page; if(tex==1) g+=texture(nzB,mp*.34/64.).xy; else if(tex==4) g+=texture(nzB,mp*.55/128.).zw; else if(tex>0){ float m[3]; for(int i=0;i<3;i++) m[i]=micro(mp+(i==1?vec2(.3,0.):i==2?vec2(0.,.3):vec2(0.)),tex); g+=vec2(m[1]-m[0],m[2]-m[0])/.3; }
  // turned and brushed metal: fine grooves throw the light sideways, that makes the bright fans on a lathe-turned disc
  if(tex==3){ float l=length(p)+1e-3; g+=p/l*(fract(sin(floor(l*2.7)*12.9898)*43758.5453)-.5)*.62*smoothstep(1.,4.,l); } else if(tex==2) g.y+=(fract(sin(floor(page.y*2.7)*12.9898)*43758.5453)-.5)*.42;
  float c=cos(v1.x),n=sin(v1.x); vec2 gw=tex==3||tex==0?mat2(c,n,-n,c)*g:mat2(c,n,-n,c)*g; float gl=length(gw); if(gl>9.) gw*=9./gl;
  vec3 col=v3.rgb; float rough=v3.w, metal=v4.x, coat=v4.y, wear=v4.w, emit=v5.x; float seed=floor(v6.w), ink=fract(v6.w)*4.;
  if(v2.y<0.&&!rod){ float w=smoothstep(.98,.62,-d/max(e,.01)); col=mix(col,v6.rgb,w); emit*=1.-w; if(w>.5){ metal=0.; coat=0.; ink=0.; } }
  if(wear>0.){ vec2 u=page+seed*13.7; float nz[3]; for(int i=0;i<3;i++) nz[i]=fbm(u*(i==0?.035:i==1?.17:.6)); float big=nz[0],f=nz[1],fine=nz[2];
    col*=1.-wear*.30*smoothstep(.42,.75,big)*.6; col*=1.+(.5-fine)*wear*.22; rough=clamp(rough+(f-.5)*wear*.35,.05,1.);
    float ed=v2.y>0.&&d<=0.?exp(-pow((-d-e*.45)/(e*.55+1.1),2.)):0.; float chip=smoothstep(0.,.05,f*.62+fine*.38+ed*wear*.42*(.5+big)-(.86-.10*wear)); vec2 sc=mat2(.94,-.34,.34,.94)*u; float scr=smoothstep(.93-.03*wear,.97,vn(vec2(sc.x*.012,sc.y*1.1)))*smoothstep(.55,.75,vn(u*.03+40.))*wear;
    vec3 under=mix(vec3(.17,.155,.14),vec3(.20,.085,.035),smoothstep(.45,.7,big)*.7); float k=max(chip,scr*.55); col=mix(col,under,k); metal=mix(metal,.35,k); rough=mix(rough,.55,k); coat*=1.-k; ink*=1.-chip; gw+=(fine-.5)*chip*.8; }
  col=mix(col,vec3(.004),hole); metal*=1.-hole; coat*=1.-hole;
  float zz=clamp((z+120.)/320.,.0005,.9995); gl_FragDepth=zz; o0=vec4(z,-gw,emit*(1.-hole)); o1=vec4(sqrt(clamp(col,0.,1.)),rough); o2=vec4(metal,coat,ink/2.,1.); }`;
const FULL = `#version 300 es
void main(){ vec2 q=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(q*2.-1.,0.,1.); }`;
const LIGHT = `${COMMON}
uniform sampler2D g0,g1,g2,ink,prev; uniform vec2 size; uniform float dpr,top,reach,lean; uniform int n; uniform vec3 key; uniform vec4 keyc,sky; out vec4 o;
vec3 env(vec3 d){ float u=-d.y; vec3 c=mix(vec3(.34,.35,.38),vec3(.80,.86,.95),smoothstep(-.6,.9,u))*sky.w; c+=sky.rgb*.62*smoothstep(.55,1.,d.z); if(d.z>.02){ vec2 k=vec2(d.x,-d.y)/d.z; vec2 a=abs(k-vec2(-.10,1.15))-vec2(1.15,.42); float b=smoothstep(.10,-.06,max(a.x,a.y)); float bars=smoothstep(.02,.05,abs(fract(k.x*1.3+.5)-.5)); c+=sky.rgb*5.2*b*mix(.25,1.,bars); a=abs(k-vec2(1.75,-.1))-vec2(.16,1.1); c+=vec3(1.,.95,.88)*2.4*smoothstep(.1,-.05,max(a.x,a.y)); a=abs(k-vec2(-1.9,-.2))-vec2(.30,.8); c+=vec3(.8,.9,1.)*1.1*smoothstep(.2,-.1,max(a.x,a.y)); } return c; }
bool march(vec2 p,float z,vec3 d,float j,int N,out vec2 hit){ float R=min((top-z)/max(d.z,.015),reach); if(R<=0.) return false; for(int i=0;i<N;i++){ float s=(float(i)+j)/float(N),t=R*s*s+.4; vec2 q=p+d.xy*t; float h=texture(g0,q*dpr/size).r; if(h>z+d.z*t){ hit=q; return true; } } return false; }
float tall(vec2 q){ ivec2 i=ivec2(q*dpr); return i.y>=int(size.y)||i.y<0?0.:texelFetch(g0,i,0).r; }
void main(){ ivec2 px=ivec2(gl_FragCoord.xy),ux=px; vec2 p=gl_FragCoord.xy/dpr; float wall=0.,hz=0.;
  // a camera without perspective that leans a little: what stands higher lies further up in the picture, and the sides that face us are seen
  if(lean>0.){ vec2 s=p; float d=max(1.5,.9/lean/dpr),h=top; int N=min(160,int((top+72.)/d)); float was=h; bool got=false; for(int i=0;i<N;i++){ if(tall(s+vec2(0.,lean*h))>=h){ got=true; break; } was=h; h-=d; } if(got){ float lo=h,hi=was; for(int i=0;i<5;i++){ float m=(lo+hi)*.5; if(tall(s+vec2(0.,lean*m))>=m) lo=m; else hi=m; } h=lo; } p=s+vec2(0.,lean*h); ux=ivec2(p*dpr); float H=tall(p); hz=h; if(got&&H-h>1.3) wall=1.; }
  vec4 a=texelFetch(g0,ux,0),b=texelFetch(g1,ux,0),c=texelFetch(g2,ux,0); vec2 uv=p*dpr/size; vec4 dk=wall>0.?vec4(0.):texture(ink,uv);
  vec3 alb=b.rgb*b.rgb; float rough=max(b.a,.05),metal=c.x,coat=c.y,k=dk.a*min(1.,c.z*2.); vec3 dc=dk.a>0.?pow(dk.rgb/dk.a,vec3(2.2)):vec3(0.); alb=mix(alb,dc,k); metal*=1.-k; vec3 N=normalize(vec3(a.y,a.z,1.)); float em=c.z>.75?a.w*k:a.w; if(wall>0.){ vec2 t=a.yz; float l=length(t); t=l>.25?t/l:vec2(0.,1.); if(t.y<.05) t=vec2(0.,1.); N=normalize(vec3(t,.04)); em*=.55; a.x=hz; }
  // dirt gathers where the surroundings are higher
  float hi=0.; for(int i=0;i<6;i++){ float w=float(i)*1.0472+.4; hi+=clamp(texture(g0,(p+vec2(cos(w),sin(w))*4.5)*dpr/size).r-a.x,0.,7.); } float dirt=clamp(hi/22.,0.,1.); dirt*=.35+.9*fbm(p*.21+3.); if(wall>0.) dirt=.25*smoothstep(26.,0.,hz)*fbm(p*.3); if(em<=0.) alb*=mix(vec3(1.),vec3(.50,.44,.37),min(dirt,.75));
  vec3 r=h3(ivec3(px,1)),r2=h3(ivec3(px,2)); float f=float(n); vec3 u=fract(r+f*vec3(.8191725,.6710436,.5497005)),w=fract(r2+f*vec3(.7548777,.5698403,.6180340));
  vec3 V=normalize(vec3(0.,lean,1.)); vec2 q0=p+N.xy*(wall>0.?1.6:.5); float z0=a.x+.35+N.z*.25; vec3 outc=alb*em; float F0d=.04-.012*coat; vec3 F0=mix(vec3(F0d),alb,metal); float sr=coat>.01?mix(rough,.07,coat):rough,al=sr*sr; vec2 hit;
  float ang=6.2831853*u.x,rad=sqrt(u.y)*key.z; vec3 K0=normalize(vec3(key.xy,1.)); vec3 X=normalize(cross(K0,vec3(0.,1.,.1))),Y=cross(K0,X); vec3 L=normalize(K0+(X*cos(ang)+Y*sin(ang))*rad); float nl=dot(N,L);
  if(nl>0.&&!march(q0,z0,L,w.z,26,hit)){ vec3 Hh=normalize(L+V); float nh=max(dot(N,Hh),0.),vh=max(dot(V,Hh),0.),a2=max(al*al,.0009),D=a2/(3.14159*pow(nh*nh*(a2-1.)+1.,2.)); vec3 F=F0+(1.-F0)*pow(1.-vh,5.); outc+=keyc.rgb*keyc.w*nl*(alb*(1.-metal)+min(F*D*.25,vec3(5.))); }
  float ps=mix(.28,.92,metal); bool spec=u.z<ps; vec3 A=normalize(cross(N,vec3(0.,1.,.01))),B=cross(N,A); float th=spec?sqrt((1.-w.x)/(1.+(al*al-1.)*w.x)):sqrt(1.-w.y),st=sqrt(max(0.,1.-th*th)),ph=6.2831853*(spec?w.y:w.x); vec3 R=normalize(A*st*cos(ph)+B*st*sin(ph)+N*th),wt;
  if(spec){ wt=(F0+(1.-F0)*pow(1.-max(dot(R,V),0.),5.))/ps; R=reflect(-V,R); } else wt=alb*(1.-metal)*(1.-F0d)/(1.-ps);
  if(dot(R,N)>0.){ vec3 Li=march(q0,z0,R,r.z,18,hit)?(n>0?texture(prev,(hit-vec2(0.,lean*texture(g0,hit*dpr/size).r))*dpr/size).rgb:vec3(.25)):env(R); outc+=min(Li*wt,vec3(9.)); }
  vec3 old=n>0?texelFetch(prev,px,0).rgb:vec3(0.); o=vec4(mix(old,outc,1./(f+1.)),1.); }`;
const SHOW = `#version 300 es
precision highp float; uniform sampler2D a; uniform vec2 size; uniform float H,expo; out vec4 o; float h21(vec2 q){ return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453); }
void main(){ vec2 q=vec2(gl_FragCoord.x,H-gl_FragCoord.y),uv=q/size; vec3 c=texture(a,uv).rgb; vec3 g=max(textureLod(a,uv,2.5).rgb-.9,0.)*.10+max(textureLod(a,uv,4.).rgb-.7,0.)*.12+max(textureLod(a,uv,5.2).rgb-.6,0.)*.10; c=(c+g)*expo; float m=max(c.r,max(c.g,c.b)); const float A=.62; vec3 t=mix(c,A+(1.-A)*(1.-exp(-(c-A)/(1.-A))),step(A,c)); t=mix(t,vec3(dot(t,vec3(.3,.6,.1))),smoothstep(2.5,9.,m)*.35); t=pow(clamp(t,0.,1.),vec3(1./2.2)); t=mix(t,t*t*(3.-2.*t),.30); o=vec4(t+(h21(q)-.5)*.008,1.); }`;

export class Cast {
  constructor({ dpr = Math.min(2, globalThis.devicePixelRatio || 1), key = [-0.55, -1.22, 0.14], keyc = [1, 0.965, 0.91, 1.62], sky = [1, 0.98, 0.95, 0.27], expo = 0.64, passes = 88, reach = 200, lean = 0 } = {}) {
    const cv = this.cv = document.createElement('canvas'), g = this.g = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!g || !(g.getExtension('EXT_color_buffer_float') || g.getExtension('EXT_color_buffer_half_float'))) throw Error('cast: this device cannot draw into light buffers');
    g.getExtension('OES_texture_float_linear'); Object.assign(this, { dpr, key, keyc, sky, expo, passes, reach, lean, sets: {} });
    const sh = (k, s) => { const q = g.createShader(k); g.shaderSource(q, s); g.compileShader(q); if (!g.getShaderParameter(q, g.COMPILE_STATUS)) throw Error('cast: ' + g.getShaderInfoLog(q)); return q; };
    const prog = (v, f) => { const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, v)); g.attachShader(p, sh(g.FRAGMENT_SHADER, f)); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error('cast: ' + g.getProgramInfoLog(p)); const u = {}; for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++) { const k = g.getActiveUniform(p, i).name; u[k] = g.getUniformLocation(p, k); } return { p, u }; };
    this.grain = prog(FULL, GRAIN); this.form = prog(VS, FORM); this.light = prog(FULL, LIGHT); this.show = prog(FULL, SHOW);
    this.vao = g.createVertexArray(); g.bindVertexArray(this.vao); const q = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, q); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    this.buf = g.createBuffer(); for (let i = 1; i < 8; i++) { g.enableVertexAttribArray(i); g.vertexAttribDivisor(i, 1); } g.bindVertexArray(null); this.none = g.createVertexArray();
    this.pts = g.createTexture(); g.bindTexture(g.TEXTURE_2D, this.pts); g.texImage2D(g.TEXTURE_2D, 0, g.RG32F, MAXPTS, ROWS, 0, g.RG, g.FLOAT, null); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
    const mk = () => { const x = g.createTexture(); g.bindTexture(g.TEXTURE_2D, x); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA16F, 512, 512, 0, g.RGBA, g.HALF_FLOAT, null); return x; }, f = g.createFramebuffer(); this.nz = [mk(), mk()]; g.bindFramebuffer(g.FRAMEBUFFER, f); this.nz.forEach((t, i) => g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0 + i, g.TEXTURE_2D, t, 0)); g.drawBuffers([g.COLOR_ATTACHMENT0, g.COLOR_ATTACHMENT1]); g.viewport(0, 0, 512, 512); g.useProgram(this.grain.p); g.bindVertexArray(this.none); g.drawArrays(g.TRIANGLES, 0, 3); g.bindFramebuffer(g.FRAMEBUFFER, null); g.deleteFramebuffer(f);
    this.nz.forEach((t, i) => { g.activeTexture(g.TEXTURE6 + i); g.bindTexture(g.TEXTURE_2D, t); g.generateMipmap(g.TEXTURE_2D); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); }); for (const q of [this.form, this.light]) { g.useProgram(q.p); if (q.u.nzA) g.uniform1i(q.u.nzA, 6); if (q.u.nzB) g.uniform1i(q.u.nzB, 7); } g.activeTexture(g.TEXTURE0);
    this.inkcv = document.createElement('canvas'); this.inkc = this.inkcv.getContext('2d');
  }
  set(w, h) { // buffers for a piece of w x h pixels; a few sizes are kept
    const n = Math.max(w, h) <= 384 ? 384 : Math.max(w, h) <= 1024 ? 1024 : 0, W = n || this.W, H = n || this.HH, k = W + 'x' + H; if (this.sets[k]) return this.sets[k]; const g = this.g, tex = (i, f, t, near) => { const x = g.createTexture(); g.bindTexture(g.TEXTURE_2D, x); g.texImage2D(g.TEXTURE_2D, 0, i, W, H, 0, f, t, null); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, near ? g.NEAREST : g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, near ? g.NEAREST : g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE); return x; };
    const s = { W, H, g0: tex(g.RGBA16F, g.RGBA, g.HALF_FLOAT), g1: tex(g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, 1), g2: tex(g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, 1), ink: tex(g.RGBA8, g.RGBA, g.UNSIGNED_BYTE), ac: [tex(g.RGBA16F, g.RGBA, g.HALF_FLOAT), tex(g.RGBA16F, g.RGBA, g.HALF_FLOAT)] }, fb = (L, z) => { const f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f); L.forEach((t, i) => g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0 + i, g.TEXTURE_2D, t, 0)); g.drawBuffers(L.map((_, i) => g.COLOR_ATTACHMENT0 + i)); if (z) { const d = g.createRenderbuffer(); g.bindRenderbuffer(g.RENDERBUFFER, d); g.renderbufferStorage(g.RENDERBUFFER, g.DEPTH_COMPONENT24, W, H); g.framebufferRenderbuffer(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.RENDERBUFFER, d); } if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) throw Error('cast: buffers refused'); return f; };
    s.gf = fb([s.g0, s.g1, s.g2], 1); s.af = s.ac.map(t => fb([t])); return this.sets[k] = s;
  }
  size(w, h) { const m = Math.min(this.g.getParameter(this.g.MAX_TEXTURE_SIZE), 4096); this.W = Math.min(m, Math.ceil(w * this.dpr)); this.HH = Math.min(m, Math.ceil(h * this.dpr)); }
  // begin a piece: shapes in drawing order, ink(c) paints the prints, wall = colour and roughness of what lies at height 0
  pack(L) { // shapes as numbers for the graphics card
    const ptc = new Float32Array(MAXPTS * ROWS * 2); let row = 0, top = 1; const F = new Float32Array(L.length * STRIDE), runs = [];
    L.forEach((q, i) => { const t = T[q.t], o = i * STRIDE; let p1 = q.p1 || 0, p2 = q.p2 || 0, hw = q.w / 2, hh = q.h / 2, cx = q.x + hw, cy = q.y + hh; if (t === T.poly) { p1 = row; p2 = q.pts.length / 2; for (let k = 0; k < p2; k++) { ptc[(row * MAXPTS + k) * 2] = q.pts[k * 2] - cx; ptc[(row * MAXPTS + k) * 2 + 1] = q.pts[k * 2 + 1] - cy; } row++; }
      if (t === T.ring) { cy = q.y + hw; } if (t === T.rod) { cx = (q.x + q.x2) / 2; cy = (q.y + q.y2) / 2; hw = Math.hypot(q.x2 - q.x, q.y2 - q.y) / 2; hh = q.r; p1 = q.r2 ?? q.r; } const rot = t === T.rod ? Math.atan2(q.y2 - q.y, q.x2 - q.x) : q.rot || 0, up = t === T.rod ? (q.z2 ?? q.z) - q.z : q.up ?? 0; const c = hex(q.col || '#888888'), c2 = hex(q.col2 || q.col || '#888888');
      F.set([cx, cy, hw, hh, rot, t, q.r || 0, p1, q.z || 0, up, q.e ?? 1, EDGE[q.edge || 'round'], ...c, q.rough ?? 0.5, q.metal || 0, q.coat || 0, TEX[q.tex || 'plain'], q.wear || 0, q.emit || 0, q.dome || 0, p2, q.skirt || 0, ...c2, (q.seed || 0) + Math.min(0.99, (q.ink === 'glow' ? 2 : q.ink === undefined ? 1 : q.ink) / 4 + 0.001)], o);
      top = Math.max(top, (q.z || 0) + Math.max(0, up) + (q.dome > 0 ? q.dome : 0) + (t === T.rod ? Math.max(q.r, q.r2 || 0) : 0)); const cut = !!q.cut, R = runs[runs.length - 1]; if (R && R.cut === cut) R.n++; else runs.push({ cut, at: i, n: 1 }); });
    return { F, ptc, row, runs, top: top + 1 };
  }
  load(j) { const g = this.g; if (this.loaded === j.k) return; this.loaded = j.k; const { F, ptc, row } = j.k; g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.pts); if (row) g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, MAXPTS, row, g.RG, g.FLOAT, ptc.subarray(0, MAXPTS * row * 2)); g.bindBuffer(g.ARRAY_BUFFER, this.buf); g.bufferData(g.ARRAY_BUFFER, F, g.DYNAMIC_DRAW); }
  // the same piece with its parts moved a little: what is added up from now on makes the blur of movement
  move(j, shapes) { j.k = this.pack(shapes); j.top = Math.max(j.top, j.k.top); j.anew = true; }
  begin({ x, y, w, h }, shapes, ink, wall) {
    const g = this.g, D = this.dpr, W = Math.round(w * D), H = Math.round(h * D), s = this.set(W, H), k = this.pack(shapes);
    this.inkcv.width = W; this.inkcv.height = H; const c = this.inkc; c.setTransform(D, 0, 0, D, -x * D, -y * D); ink(c, { x, y, w, h }); g.bindTexture(g.TEXTURE_2D, s.ink); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, g.RGBA, g.UNSIGNED_BYTE, this.inkcv); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    return { s, x, y, w, h, W, H, k, top: k.top, n: 0, wall };
  }
  pass(j) {
    const g = this.g, { s, n, W, H } = j, D = this.dpr, fr = v => v - Math.floor(v), jx = fr((n >> 3) * 0.7548777 + 0.5) - 0.5, jy = fr((n >> 3) * 0.5698403 + 0.5) - 0.5, [r, gg, b, rough] = j.wall;
    g.enable(g.SCISSOR_TEST); g.viewport(0, 0, W, H); g.scissor(0, 0, W, H); if (n % 8 === 0 || j.anew) { j.anew = false; this.load(j); // the forms are drawn anew, a fraction of a pixel aside, every eighth pass
    g.bindFramebuffer(g.FRAMEBUFFER, s.gf); g.enable(g.DEPTH_TEST); g.depthMask(true); g.clearBufferfv(g.COLOR, 0, [0, 0, 0, 0]); g.clearBufferfv(g.COLOR, 1, [Math.sqrt(r), Math.sqrt(gg), Math.sqrt(b), rough]); g.clearBufferfv(g.COLOR, 2, [0, 0, 0.5, 1]); g.clearBufferfv(g.DEPTH, 0, [120 / 320]);
    g.useProgram(this.form.p); g.uniform4f(this.form.u.view, j.x, j.y, W / D, H / D); g.uniform2f(this.form.u.jit, jx / D, jy / D); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.pts); g.uniform1i(this.form.u.pts, 0); g.bindVertexArray(this.vao); g.bindBuffer(g.ARRAY_BUFFER, this.buf);
    for (const R of j.k.runs) { g.depthFunc(R.cut ? g.ALWAYS : g.GEQUAL); for (let i = 0; i < 7; i++) g.vertexAttribPointer(i + 1, 4, g.FLOAT, false, STRIDE * 4, (R.at * STRIDE + i * 4) * 4); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, R.n); }
    g.disable(g.DEPTH_TEST); } g.bindVertexArray(this.none); g.bindFramebuffer(g.FRAMEBUFFER, s.af[n & 1]); const { p, u } = this.light; g.useProgram(p); [s.g0, s.g1, s.g2, s.ink, s.ac[1 - (n & 1)]].forEach((t, i) => { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, t); }); g.uniform1i(u.g0, 0); g.uniform1i(u.g1, 1); g.uniform1i(u.g2, 2); g.uniform1i(u.ink, 3); g.uniform1i(u.prev, 4); g.uniform2f(u.size, s.W, s.H); g.uniform1f(u.dpr, D); g.uniform1f(u.top, j.top); g.uniform1f(u.reach, this.reach); g.uniform1f(u.lean, this.lean); g.uniform1i(u.n, n); g.uniform3fv(u.key, this.key); g.uniform4fv(u.keyc, this.keyc); g.uniform4fv(u.sky, this.sky); g.drawArrays(g.TRIANGLES, 0, 3); j.n++;
  }
  // put what is there so far on this.cv, upper left corner
  finish(j) {
    const g = this.g, { s, W, H } = j; if (this.cv.width < W || this.cv.height < H) { this.cv.width = Math.max(this.cv.width, W); this.cv.height = Math.max(this.cv.height, H); } const a = s.ac[(j.n - 1) & 1]; g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, a); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); g.generateMipmap(g.TEXTURE_2D);
    g.bindFramebuffer(g.FRAMEBUFFER, null); const Y = this.cv.height - H; g.viewport(0, Y, W, H); g.scissor(0, Y, W, H); g.useProgram(this.show.p); g.uniform1i(this.show.u.a, 0); g.uniform2f(this.show.u.size, s.W, s.H); g.uniform1f(this.show.u.H, this.cv.height); g.uniform1f(this.show.u.expo, this.expo); g.bindVertexArray(this.none); g.drawArrays(g.TRIANGLES, 0, 3); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
  }
  // has the graphics card finished what it was given? keeps the page smooth and tells how long a pass really takes
  ready() { const g = this.g; if (!this.fence) return true; const q = g.clientWaitSync(this.fence, 0, 0); if (q === g.TIMEOUT_EXPIRED) return false; g.deleteSync(this.fence); this.fence = null; this.took = performance.now() - this.sent; return true; }
  send(n) { const g = this.g; this.fence = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0); g.flush(); this.sent = performance.now(); this.gave = n; }
  free() { const x = this.g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
}
