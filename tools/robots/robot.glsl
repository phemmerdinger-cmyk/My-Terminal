precision highp float;
uniform vec2 res; uniform vec4 view; uniform float part, yaw, shape, ears, topk, extra; uniform vec3 shell;
const float SP=0.149438, CP=0.988771;
float box(vec3 p, vec3 b, float r){ vec3 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r; }
float cap(vec3 p, vec3 a, vec3 b, float r){ vec3 pa=p-a, ba=b-a; return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.,1.))-r; }
float cone(vec3 p, float h, float r1, float r2){ vec2 q=vec2(length(p.xz),p.y); float b=(r1-r2)/h, a=sqrt(1.-b*b), k=dot(q,vec2(-b,a)); if(k<0.) return length(q)-r1; if(k>a*h) return length(q-vec2(0.,h))-r2; return dot(q,vec2(a,b))-r1; }
float disc(vec3 p, float r, float h, float e){ vec2 d=vec2(length(p.yz)-r+e,abs(p.x)-h+e); return min(max(d.x,d.y),0.)+length(max(d,0.))-e; }
float cylY(vec3 p, float r, float h, float e){ vec2 d=vec2(length(p.xz)-r+e,abs(p.y)-h+e); return min(max(d.x,d.y),0.)+length(max(d,0.))-e; }
float ring(vec3 p, float R, float r){ return length(vec2(length(p.xy)-R,p.z))-r; }
float ringY(vec3 p, float R, float r){ return length(vec2(length(p.xz)-R,p.y))-r; }
float ell(vec3 p, vec3 r){ float k0=length(p/r), k1=length(p/(r*r)); return k0*(k0-1.)/k1; }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float smax(float a,float b,float k){ return -smin(-a,-b,k); }
// materials: 1 shell, 2 dark joint, 3 glass, 4 orange metal, 5 glowing, 6 graphite cloth/hat
vec2 u(vec2 a, float d, float m){ return d<a.x?vec2(d,m):a; }
vec2 head(vec3 p){
  p.xz=mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*p.xz; vec3 a=vec3(abs(p.x),p.yz);
  vec3 b=shape<.5?vec3(.90,.72,.74):shape<1.5?vec3(.86,.80,.80):vec3(1.0,.66,.72); float r=shape<.5?.44:shape<1.5?.70:.50;
  float d=box(p,b,r); d=smin(d,ell(p-vec3(0.,.12,-.12),vec3(b.x*.92,b.y*.98,b.z*1.02)),.12);
  // the face: a recess with a lip, and a curved glass visor sitting in it
  vec2 fb=vec2(b.x*.80,b.y*.66); vec2 q=abs(p.xy-vec2(0.,-.03))-fb+.30; float fr=length(max(q,0.))+min(max(q.x,q.y),0.)-.30;
  d=smax(d,-max(fr,-(p.z-.30)),.05);
  float lip=max(abs(fr-.012)-.022,abs(p.z-(b.z-.10-.17*p.x*p.x-.12*p.y*p.y))-.055)-.014;
  vec2 o=vec2(d,1.); float gl=smax(fr+.018,ell(p-vec3(0.,-.03,-.10),vec3(1.32,1.22,b.z+.055)),.05); gl=max(gl,-(p.z-.12)); o=u(o,gl*.8,3.); o=u(o,lip*.8,4.);
  // ears
  float ex=b.x+.03; vec3 e=a-vec3(ex,-.02,-.02);
  if(ears<.5){ o=u(o,disc(e,.34,.10,.05),2.); o=u(o,disc(e-vec3(.09,0.,0.),.25,.07,.04),1.); o=u(o,length(vec2(length(e.yz)-.285,e.x-.10))-.026,5.); o=u(o,disc(e-vec3(.16,0.,0.),.09,.03,.02),4.); }
  else if(ears<1.5){ o=u(o,disc(e,.25,.10,.04),2.); vec3 f=e-vec3(.09,.16,-.05); f.xy=mat2(.94,.34,-.34,.94)*f.xy; o=u(o,box(f,vec3(.05,.46,.17-.12*clamp(f.y,-.2,.45)),.045),4.); o=u(o,disc(e-vec3(.11,0.,0.),.13,.05,.03),1.); }
  else { o=u(o,disc(e,.24,.13,.06),2.); o=u(o,disc(e-vec3(.12,0.,0.),.17,.05,.03),4.); o=u(o,disc(e-vec3(.17,0.,0.),.08,.03,.02),5.); }
  float t=b.y;
  if(topk<.5){ o=u(o,cylY(p-vec3(0.,t+.02,-.05),.15,.06,.04),2.); o=u(o,cap(p,vec3(0.,t,-.05),vec3(0.,t+.42,-.05),.026),4.); o=u(o,length(p-vec3(0.,t+.50,-.05))-.098,5.); }
  else if(topk<1.5){ o=u(o,cylY(a-vec3(.36,t-.05,-.05),.09,.07,.03),2.); o=u(o,cap(a,vec3(.36,t-.02,-.05),vec3(.54,t+.38,-.12),.023),4.); o=u(o,length(a-vec3(.56,t+.44,-.13))-.074,5.); }
  else if(topk<2.5){ float c=length((p-vec3(0.,t-.32,-.10)).yz)-.62; o=u(o,max(max(c,abs(p.x)-.06),-(p.y-t+.16))-.022,4.); o=u(o,max(max(abs(c-.0)-.012,abs(p.x)-.02),-(p.y-t+.02))-.018,5.); }
  else if(topk<3.5){ vec3 h=p-vec3(0.,t-.20,-.06); float c=max(ell(h,vec3(b.x*.95,.50,b.z*1.05)),-(h.y-.04)); o=u(o,c-.015,6.); o=u(o,max(abs(ell(h,vec3(b.x*.965,.51,b.z*1.065)))-.012,abs(h.y-.085)-.035)-.006,4.); vec3 k=p-vec3(0.,t-.13,b.z-.12); o=u(o,ell(vec3(k.x,k.y+.20*k.x*k.x+.16*k.z,k.z),vec3(.70,.060,.66))*.75,6.); o=u(o,length(h-vec3(0.,.51,0.))-.055,4.); }
  else if(topk<4.5){ vec3 h=p-vec3(0.,t-.24,-.04); float c=max(ell(h,vec3(b.x*.96,.62,b.z*1.10)),-(h.y-.06)); o=u(o,c-.015,7.); for(int i=0;i<3;i++){ float x=(float(i)-1.)*.30; o=u(o,max(max(ell(h,vec3(b.x*.99,.655,b.z*1.13)),abs(h.x-x)-.055),-(h.y-.08))-.012,7.); } o=u(o,ell(h-vec3(0.,.05,.06),vec3(b.x*1.12,.075,b.z*1.34))*.8-.004,7.); o=u(o,max(abs(ell(h,vec3(b.x*.985,.635,b.z*1.125)))-.012,abs(h.y-.13)-.028)-.005,4.); o=u(o,disc((h-vec3(0.,.28,b.z*1.02)).zyx,.10,.05,.03),5.); }
  else if(topk<5.5){ o=u(o,cap(p,vec3(.34,t-.10,-.06),vec3(.40,t+.24,-.06),.034),2.); vec3 h=p-vec3(.42,t+.36,.0); h.xy=mat2(.90,-.44,.44,.90)*h.xy; h.yz=mat2(.80,.60,-.60,.80)*h.yz; float s=max(abs(length(h-vec3(0.,0.,.34))-.46)-.016,h.z-.02); o=u(o,s-.008,1.); o=u(o,cap(h,vec3(0.,0.,-.10),vec3(0.,0.,.18),.018),4.); o=u(o,length(h-vec3(0.,0.,.20))-.052,5.); }
  else if(topk<6.5){ vec3 h=p-vec3(0.,t+.30,-.05); h.yz=mat2(.97,-.24,.24,.97)*h.yz; o=u(o,ringY(h,.46,.050),5.); o=u(o,cylY(p-vec3(0.,t+.0,-.05),.17,.05,.03),2.); }
  else if(topk<7.5){ vec3 h=p-vec3(.05,t+.04,-.04); h.xy=mat2(.985,.17,-.17,.985)*h.xy; o=u(o,cylY(h,.62,.030,.026),6.); o=u(o,cylY(h-vec3(0.,.28,0.),.385+.05*h.y,.27,.035),6.); o=u(o,cylY(h-vec3(0.,.09,0.),.412,.055,.012),4.); }
  else { vec3 h=p-vec3(0.,t-.10,-.04); o=u(o,ell(h-vec3(0.,.05*cos(p.x*3.),0.),vec3(1.12,.075,1.06))*.8,6.); o=u(o,smax(ell(h,vec3(.60,.54,.58)),-(h.y),.04),6.); o=u(o,max(abs(length(h.xz)-.590)-.02,abs(h.y-.12)-.045)*.8,4.); }
  float vz=b.z-.03;
  if(extra>.5&&extra<1.5){ vec3 g=p-vec3(.33,.0,vz-.02); g.xz=mat2(.94,.33,-.33,.94)*g.xz; o=u(o,ring(g,.29,.034),4.); o=u(o,cap(p,vec3(.60,-.06,vz-.13),vec3(ex,-.30,.05),.014),4.); }
  if(extra>1.5&&extra<2.5){ vec3 g=a-vec3(.34,.0,vz-.02); g.xz=mat2(.94,.33,-.33,.94)*g.xz; o=u(o,ring(g,.27,.030),4.); o=u(o,cap(a,vec3(0.,.05,vz+.03),vec3(.10,.03,vz+.03),.026),4.); }
  return o;
}
vec2 body(vec3 p){ // the middle of the head is at the origin, so the body hangs below it
  vec3 a=vec3(abs(p.x),p.yz); vec3 q=p-vec3(0.,-2.18,0.); q.z*=1.10; float d=cone(q,.74,.33,.62)/1.10; d=smin(d,ell(p-vec3(0.,-1.42,0.),vec3(.74,.44,.58)),.16);
  float sc=box(p-vec3(0.,-1.50,.60),vec3(.40,.275,.20),.11); d=smax(d,-sc,.05); vec2 o=vec2(d,1.);
  o=u(o,box(p-vec3(0.,-1.50,.44),vec3(.385,.26,.17-.10*p.x*p.x),.10),3.);
  float bz=abs(box(p-vec3(0.,-1.50,.52),vec3(.415,.29,.30),.12))-.014; o=u(o,max(bz,abs(p.z-.555+.22*p.x*p.x)-.03)-.006,4.);
  o=u(o,cylY(p-vec3(0.,-.90,0.),.27,.22,.04),2.); for(int i=0;i<3;i++) o=u(o,ringY(p-vec3(0.,-.84-.075*float(i),0.),.272,.022),2.);
  o=u(o,ringY(p-vec3(0.,-1.045,0.),.36,.052),4.);
  o=u(o,length(a-vec3(.75,-1.26,.02))-.185,2.);
  o=u(o,ringY(p-vec3(0.,-2.10,0.),.375,.030),5.); o=u(o,cylY(p-vec3(0.,-2.44,0.),.19,.10,.05),2.); o=u(o,ringY(p-vec3(0.,-2.54,0.),.135,.032),5.);
  if(extra>2.5){ vec3 s=a-vec3(.75,-1.27,.02); s.xy=mat2(.90,-.43,.43,.90)*s.xy; float c=max(abs(ell(s,vec3(.29,.33,.32))+.03)-.03,-(s.y+.02)); o=u(o,c-.012,1.); o=u(o,max(abs(ell(s,vec3(.305,.345,.335))+.02)-.02,abs(s.y+.005)-.022)-.008,4.); o=u(o,max(abs(ell(s,vec3(.30,.345,.335))+.02)-.02,abs(s.z)-.03)-.006,max(0.,s.y)>0.?4.:4.); }
  return o;
}
vec2 upper(vec3 p){ vec2 o=vec2(cap(p,vec3(0.,-.06,0.),vec3(0.,-.36,0.),.115+.03*sin(clamp(-p.y*7.,0.,3.14))),1.); o=u(o,length(p-vec3(0.,0.,0.))-.135,2.); o=u(o,length(p-vec3(0.,-.42,0.))-.115,2.); return o; }
vec2 fore(vec3 p){ vec3 q=p-vec3(0.,-.46,0.); vec2 o=vec2(cone(q,.36,.175,.115),1.); o=u(o,ringY(p-vec3(0.,-.47,0.),.178,.022),5.); o=u(o,length(p)-.112,2.); o=u(o,ell(p-vec3(0.,-.67,0.),vec3(.125,.10,.09)),2.);
  for(int i=0;i<3;i++){ float x=(float(i)-1.)*.080; o=u(o,cap(p,vec3(x,-.71,.02),vec3(x*1.25,-.81,.05),.035),2.); } o=u(o,cap(p,vec3(.11,-.64,.04),vec3(.18,-.72,.09),.034),2.); return o; }
vec2 map(vec3 p){ return part<.5?head(p):part<1.5?body(p):part<2.5?upper(p):fore(p); }
vec3 nrm(vec3 p){ vec2 e=vec2(.0016,-.0016); return normalize(e.xyy*map(p+e.xyy).x+e.yyx*map(p+e.yyx).x+e.yxy*map(p+e.yxy).x+e.xxx*map(p+e.xxx).x); }
float softb(vec3 d, vec3 c, vec3 x, vec2 s, float e){ float k=dot(d,c); if(k<=0.) return 0.; vec3 q=d/k-c, y=cross(c,x); vec2 v=abs(vec2(dot(q,x),dot(q,y))); return smoothstep(s.x+e,s.x-e,v.x)*smoothstep(s.y+e,s.y-e,v.y); }
vec3 env(vec3 d, float e){ vec3 c=mix(vec3(.030,.026,.022),vec3(.16,.155,.15),smoothstep(-.4,1.,d.y));
  vec3 a=normalize(vec3(-.62,.68,.55)); c+=vec3(2.7,2.62,2.5)*softb(d,a,normalize(cross(a,vec3(0.,1.,0.))),vec2(.42,.30),.04+e);
  vec3 b=normalize(vec3(.92,.22,.34)); c+=vec3(1.5,.78,.30)*softb(d,b,normalize(cross(b,vec3(0.,1.,0.))),vec2(.16,.62),.04+e);
  vec3 g=normalize(vec3(.1,.30,-1.)); c+=vec3(1.2,1.05,.9)*softb(d,g,vec3(1.,0.,0.),vec2(1.1,.30),.12+e); return c; }
float shadow(vec3 p, vec3 l){ float r=1., t=.05; for(int i=0;i<18;i++){ float h=map(p+l*t).x; r=min(r,9.*h/t); t+=clamp(h,.03,.16); if(r<.01||t>1.8) break; } return clamp(r,0.,1.); }
float occ(vec3 p, vec3 n){ float o=0., s=1.; for(int i=0;i<5;i++){ float h=.02+.075*float(i); o+=(h-map(p+n*h).x)*s; s*=.80; } return clamp(1.-1.35*o,0.,1.); }
vec4 shade(vec2 uv){
  vec3 f=vec3(0.,-SP,-CP), up=vec3(0.,CP,-SP), ro=vec3(view.x,0.,0.)+vec3(uv.x,0.,0.)*view.z+up*(view.y+uv.y*view.z)-f*4.; float t=1.6, m=0.; vec2 h;
  for(int i=0;i<96;i++){ h=map(ro+f*t); if(h.x<.0012){ m=h.y; break; } t+=h.x*.86; if(t>6.6) break; } if(m<.5) return vec4(0.);
  vec3 p=ro+f*t, n=nrm(p), v=-f, r=reflect(f,n); float ao=occ(p,n), fre=pow(1.-max(dot(n,v),0.),5.);
  vec3 L=normalize(vec3(-.55,.80,.62)), alb=shell; float rough=.10, f0=.05, metal=0.; vec3 em=vec3(0.);
  if(m<1.5){ if(part<.5){ vec3 q=p; q.xz=mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*q.xz; float s=min(abs(abs(q.x)-.42),abs(q.z+.18)); if(q.y>.30||q.z<-.1) alb*=mix(.34,1.,smoothstep(.006,.017,s)); }
      else if(part<1.5){ float s=min(abs(p.y+1.86),abs(abs(p.x)-.50)+step(-1.86,-p.y)); alb*=mix(.34,1.,smoothstep(.006,.016,s)); } }
  else if(m<2.5){ alb=vec3(.055,.052,.050); rough=.30; f0=.08; }
  else if(m<3.5){ alb=vec3(.004); rough=.02; f0=.085; }
  else if(m<4.5){ alb=vec3(.92,.30,.035); metal=1.; rough=.18; }
  else if(m<5.5){ alb=vec3(.4,.10,.005); em=vec3(1.35,.27,.008); }
  else if(m<6.5){ alb=vec3(.030,.027,.025); rough=.32; f0=.05; }
  else { alb=vec3(.62,.60,.57); rough=.10; f0=.05; }
  float sh=shadow(p+n*.01,L), dif=max(dot(n,L),0.)*sh, wrap=.5+.5*dot(n,normalize(vec3(.5,.1,.8))), rim=pow(1.-max(dot(n,v),0.),2.4);
  vec3 c=alb*(1.-metal)*(dif*vec3(.98,.94,.88)+wrap*.13*ao*vec3(1.,.93,.86)+(.5+.5*n.y)*.10*ao+max(-n.y,0.)*.13*vec3(1.,.42,.08));
  vec3 F=mix(vec3(f0),alb,metal); F+=(1.-F)*fre*(1.-rough); c+=env(r,rough)*F*mix(1.,ao,.75)*(metal>.5?1.15:1.);
  if(m<1.5||m>6.5) c+=env(r,.22)*.055*ao; c+=rim*ao*mix(vec3(.24,.23,.22),vec3(.62,.25,.03),smoothstep(-.45,.55,n.x))*(m<3.5&&m>2.5?.35:.75); c+=em;
  c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); return vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),1.); }
void main(){ vec4 s=vec4(0.); for(int y=0;y<2;y++) for(int x=0;x<2;x++){ vec4 c=shade(((gl_FragCoord.xy+vec2(float(x),float(y))*.5-.25)/res)*2.-1.); s+=vec4(c.rgb*c.a,c.a); } gl_FragColor=s*.25; }
