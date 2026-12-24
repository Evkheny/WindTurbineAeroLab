import * as THREE from 'three';
import { rng } from '../physics/wind.ts';

export const envUniforms = { uMix: { value: 0 }, uTime: { value: 0 } };
export const SUN = new THREE.Vector3(-0.55, 0.5, 0.62).normalize();

const NOISE = `
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*vn(p);p=p*2.03+17.1;a*=.5;}return v;}`;

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { ...envUniforms, uSun: { value: SUN } },
    vertexShader: `varying vec3 vd; void main(){ vd=position; vec4 p=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.); gl_Position=p.xyww; }`,
    fragmentShader: `uniform float uMix,uTime; uniform vec3 uSun; varying vec3 vd; ${NOISE}
    void main(){
      vec3 d=normalize(vd); float h=max(d.y,0.); float s=max(dot(d,uSun),0.);
      vec3 sky=mix(vec3(.62,.72,.82),vec3(.09,.22,.46),pow(h,.48));
      sky+=vec3(1.,.82,.58)*(pow(s,900.)*14.+pow(s,12.)*.22);
      vec2 uv=d.xz/(d.y+.14);
      float c=smoothstep(.48,.86,fbm(uv*1.35+vec2(uTime*.004,0.)));
      float c2=fbm(uv*3.1-7.);
      sky=mix(sky,vec3(.93,.94,.97)*(.82+.3*c2)+vec3(.25,.17,.08)*pow(s,6.),c*smoothstep(.015,.2,d.y)*.85);
      vec3 sci=mix(vec3(.018,.035,.065),vec3(.002,.005,.014),pow(h,.35));
      sci+=vec3(.0,.05,.08)*pow(1.-abs(d.y),9.);
      gl_FragColor=vec4(mix(sky,sci,uMix),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(100, 40, 20), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

function noise2(seed: number) {
  const r = rng(seed), t = Float32Array.from({ length: 256 * 256 }, () => r());
  const at = (i: number, j: number) => t[((j & 255) << 8) | (i & 255)];
  return (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y);
    let u = x - i, v = y - j;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
}

export function makeTerrain() {
  const n = noise2(11);
  const fbm = (x: number, y: number) => n(x, y) * 0.55 + n(x * 2.1, y * 2.1) * 0.27 + n(x * 4.3, y * 4.3) * 0.12 + n(x * 9, y * 9) * 0.06;
  // polar grid: dense near the turbines, mountains on the horizon
  const NR = 150, NA = 220, Rmax = 14000;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const grass = new THREE.Color(0x46592f), field = new THREE.Color(0x8a814c), soil = new THREE.Color(0x6d5a41);
  const rock = new THREE.Color(0x56606a), snow = new THREE.Color(0xd9dee4), c = new THREE.Color();
  for (let k = 0; k <= NR; k++) {
    const rr = Rmax * Math.pow(k / NR, 1.8);
    for (let j = 0; j <= NA; j++) {
      const a = (j % NA) / NA * Math.PI * 2;   // first and last column coincide exactly
      const x = -400 + rr * Math.cos(a), z = rr * Math.sin(a);
      const far = THREE.MathUtils.smoothstep(rr, 4200, 7600);
      const hills = THREE.MathUtils.smoothstep(rr, 1300, 3000) * (fbm(x / 700, z / 700) - 0.45) * 110;
      const ridge = 1 - Math.abs(fbm(x / 1800 + 9, z / 1800) * 2 - 1);
      const y = hills + far * (Math.pow(ridge, 2.2) * 1050 + fbm(x / 420, z / 420) * 240 - 180) - 0.2 + (fbm(x / 60, z / 60) - 0.5) * 0.8;
      pos.push(x, y, z);
      const patch = n(Math.floor((x + 40 * n(x / 300, z / 300)) / 190) * 0.73 + 30, Math.floor((z + 130 + 90 * n(x / 340 + 5, z / 340)) / 260) * 0.91 + 80);
      c.copy(grass).lerp(field, patch > 0.6 ? 0.85 : 0).lerp(soil, patch < 0.22 ? 0.6 : 0);
      c.offsetHSL(0, 0, (fbm(x / 25, z / 25) - 0.5) * 0.09);
      if (y > 130) c.lerp(rock, THREE.MathUtils.smoothstep(y, 130, 320));
      if (y > 520) c.lerp(snow, THREE.MathUtils.smoothstep(y + fbm(x / 90, z / 90) * 160, 600, 820));
      col.push(c.r, c.g, c.b);
    }
  }
  for (let k = 0; k < NR; k++)
    for (let j = 0; j < NA; j++) {
      const a = k * (NA + 1) + j, b = a + 1, d = a + NA + 1, e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // weld the normals of the duplicated seam column, otherwise a radial crease is visible
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute, m0 = new THREE.Vector3(), m1 = new THREE.Vector3();
  for (let k = 0; k <= NR; k++) {
    const a = k * (NA + 1), b = a + NA;
    m0.fromBufferAttribute(nrm, a).add(m1.fromBufferAttribute(nrm, b)).normalize();
    nrm.setXYZ(a, m0.x, m0.y, m0.z); nrm.setXYZ(b, m0.x, m0.y, m0.z);
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uMix = envUniforms.uMix;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 wp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nwp=(modelMatrix*vec4(position,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uMix; varying vec3 wp;' + NOISE)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb*=.82+.36*fbm(wp.xz*.045);\ndiffuseColor.rgb*=1.-uMix*.96;')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
      vec2 q=wp.xz/85.; vec2 gr=abs(fract(q-.5)-.5)/fwidth(q);
      float line=1.-min(min(gr.x,gr.y),1.);
      float fade=exp(-length(wp.xz)/1500.);
      gl_FragColor.rgb+=uMix*fade*line*vec3(.02,.13,.19);`);
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** gravel pads and access track */
export function makeRoads(positions: THREE.Vector3[]) {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x9b9180, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4 });
  const flat = (w: number, d: number, x: number, z: number, rot = 0) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m);
    mesh.position.set(x, 0.45, z);
    mesh.rotation.y = rot;
    mesh.receiveShadow = true;
    g.add(mesh);
  };
  for (const p of positions) flat(46, 34, p.x + 16, p.z + 6);
  for (let i = 1; i < positions.length; i++) {
    const a = positions[i - 1], b = positions[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    flat(Math.hypot(dx, dz), 6, (a.x + b.x) / 2 + 20, (a.z + b.z) / 2 + 14, -Math.atan2(dz, dx));
  }
  g.userData.material = m;
  return g;
}
