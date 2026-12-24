import * as THREE from 'three';
import { CFG, R } from '../physics/turbine.ts';
import { rng } from '../physics/wind.ts';

export const wakeUniforms = {
  uTime: { value: 0 }, uU: { value: 12 }, uShear: { value: 0.2 }, uC: { value: 0.25 }, uSigma: { value: 75 },
  uCentre: { value: new THREE.Vector2(115, 85) }, uSpacing: { value: 850 }, uOpacity: { value: 0 }, uUp: { value: new THREE.Vector2(115, 85) },
};

const COMMON = `
uniform float uTime,uU,uShear,uC,uSigma,uSpacing,uOpacity; uniform vec2 uCentre,uUp;
/* wake centre (y,z) and Gaussian deficit growing downstream of the upstream rotor */
float deficit(vec3 p){
  float x0=-uSpacing; if(p.x<x0) return 0.;
  float s=clamp((p.x-x0)/uSpacing,0.,1.6);
  float sig=mix(42.,uSigma,s);
  vec2 c=mix(uUp,uCentre,s);
  float cdef=mix(min(.55,uC*2.2),uC,sqrt(clamp(s,0.,1.)));
  if(s>1.) cdef=uC/(1.+(s-1.));
  vec2 d=vec2(p.y-c.x,p.z-c.y);
  return cdef*exp(-dot(d,d)/(2.*sig*sig));
}
vec3 speedColor(float d){ // cyan free stream -> blue -> violet-amber in the wake core
  vec3 a=vec3(.30,.85,1.0), b=vec3(.20,.35,1.0), c=vec3(1.0,.55,.12);
  float t=clamp(d/.32,0.,1.); return t<.5?mix(a,b,t*2.):mix(b,c,t*2.-1.);
}`;

/** streak particles advected with the analytic mean field (illustrative) */
export function makeParticles(count: number) {
  const r = rng(5);
  const pos = new Float32Array(count * 6), seed = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    const core = r() < 0.55;
    const y = core ? CFG.hubHeight + (r() - 0.5) * 2.3 * R : 8 + r() * 250;
    const z = core ? (r() - 0.35) * 2.9 * R : (r() - 0.45) * 620;
    const ph = r();
    for (let e = 0; e < 2; e++) seed.set([y, z, ph, e], (i * 2 + e) * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: wakeUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 seed; ${COMMON} varying vec4 vc;
    void main(){
      float span=1350., x0=-1050.;
      vec3 p=vec3(0., seed.x, seed.y);
      float free=uU*pow(max(seed.x,5.)/115.,uShear);
      vec3 mid=vec3(-.5*uSpacing, seed.x, seed.y);
      float u=free*(1.-deficit(mid));
      float x=x0+mod(seed.z*span+uTime*u*3.2, span);
      p.x=x;
      float d=deficit(p);
      float swirl=d*14.;
      p.y+=sin(x*.045+seed.z*40.-uTime*1.7)*swirl*.35;
      p.z+=cos(x*.038+seed.z*71.-uTime*1.3)*swirl*.35;
      p.x-=seed.w*u*(1.-d)*1.35;
      float fade=smoothstep(x0,x0+90.,x)*(1.-smoothstep(150.,300.,x));
      vc=vec4(speedColor(d), uOpacity*fade*(1.-seed.w)*(.34+.5*smoothstep(.03,.2,d)));
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`,
    fragmentShader: `varying vec4 vc; void main(){ gl_FragColor=vec4(vc.rgb*vc.a,1.); }`,
  });
  const l = new THREE.LineSegments(g, mat);
  l.frustumCulled = false;
  return l;
}

/** translucent wake envelope (2 sigma) from the upstream rotor */
export function makeWakeEnvelope() {
  const g = new THREE.CylinderGeometry(1, 1, 1, 72, 60, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: wakeUniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `${COMMON} varying vec3 wp; varying vec3 vn; varying float vs; varying vec2 ang;
    void main(){
      float s=position.x*1.2;
      float x=-uSpacing+s*uSpacing;
      float sig=mix(42.,uSigma,clamp(s,0.,1.6));
      vec2 c=mix(uUp,uCentre,clamp(s,0.,1.6));
      float rad=1.85*sig*(1.+.05*sin(position.x*60.-uTime*2.+atan(position.y,position.z)*5.));
      vec3 p=vec3(x, c.x+position.y*rad, c.y+position.z*rad);
      wp=p; vs=position.x; ang=position.yz; vn=vec3(0.,position.y,position.z);
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`,
    fragmentShader: `${COMMON} varying vec3 wp,vn; varying float vs; varying vec2 ang;
    void main(){
      vec3 v=normalize(cameraPosition-wp);
      float f=pow(1.-abs(dot(v,normalize(vn))),2.2);
      float bands=.6+.4*sin(vs*95.-uTime*3.+sin(atan(ang.x,ang.y)*3.)*2.);
      float a=uOpacity*(.012+.13*f)*bands*smoothstep(0.,.05,vs)*(1.-smoothstep(.7,1.,vs));
      vec3 col=mix(vec3(1.,.5,.15),vec3(.15,.45,1.),smoothstep(0.,.7,vs));
      gl_FragColor=vec4(col*a,1.);
    }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

/** helical tip vortices behind the upstream rotor (illustrative visualisation only) */
export function makeTipVortices() {
  const N = 700;
  const t = new Float32Array(N * 9), idx = new Float32Array(N * 9);
  for (let b = 0; b < 3; b++) for (let i = 0; i < N; i++) idx.set([i / (N - 1), b, 0], (b * N + i) * 3);
  const group = new THREE.Group();
  for (let b = 0; b < 3; b++) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(t.slice(b * N * 3, (b + 1) * N * 3), 3));
    g.setAttribute('h', new THREE.BufferAttribute(idx.slice(b * N * 3, (b + 1) * N * 3), 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: wakeUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 h; ${COMMON} varying float a;
      void main(){
        float s=h.x; float x=-uSpacing+s*520.;
        float om=.9247; float ang=om*(uTime-s*520./(uU*.72))+h.y*2.0944;
        float rad=85.*(1.+.13*smoothstep(0.,.5,s));
        vec3 p=vec3(x, uUp.x+rad*cos(ang), uUp.y+rad*sin(ang));
        a=uOpacity*(1.-s)*.65;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
      fragmentShader: `varying float a; void main(){ gl_FragColor=vec4(vec3(.35,.75,1.)*a,1.); }`,
    });
    const l = new THREE.Line(g, mat);
    l.frustumCulled = false;
    group.add(l);
  }
  return group;
}

/** incident wind-speed map on the downstream rotor swept area */
export function makeDiskMap() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...wakeUniforms, uDisk: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec3 wp; void main(){ vec4 w=modelMatrix*vec4(position,1.); wp=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${COMMON} uniform float uDisk; varying vec3 wp;
    void main(){
      float r=length(vec2(wp.y-115.,wp.z)); if(r>85.5) discard;
      float free=uU*pow(max(wp.y,5.)/115.,uShear);
      float u=free*(1.-deficit(vec3(0.,wp.y,wp.z)));
      float t=clamp((u/uU-.66)/.42,0.,1.);
      vec3 col=t<.5?mix(vec3(.45,.05,.55),vec3(.05,.35,.9),t*2.):mix(vec3(.05,.35,.9),vec3(.2,.95,.85),t*2.-1.);
      float iso=smoothstep(.93,1.,abs(fract(u*1.)*2.-1.));
      float ring=smoothstep(1.1,0.,abs(r-84.4))+.4*smoothstep(.6,0.,abs(r-42.5));
      gl_FragColor=vec4(col+iso*.25+ring*.5, uDisk*(.3+iso*.25+ring*.6));
    }`,
  });
  const m = new THREE.Mesh(new THREE.CircleGeometry(R + 1, 96).rotateY(Math.PI / 2), mat);
  m.position.set(3.2, CFG.hubHeight, 0);
  m.renderOrder = 3;
  return m;
}
