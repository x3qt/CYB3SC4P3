import * as THREE from 'three';

const time = { value: 0 };
const sunAxis = { value: new THREE.Vector2() };

export function orientDistrict(yaw) {
  sunAxis.value.set(-Math.sin(yaw), -Math.cos(yaw));
}
// Shared world-space pulse for entering the network, opening ICE, and leaving.
const wave = { value: new THREE.Vector4(0, 0, -1, 0) };
let age = 0;
export function beginPulse(origin, mode) {
  age = 0;
  wave.value.set(origin.x, origin.z, 0, mode === 'entry' ? 1 : mode === 'escape' ? 3 : 2);
}
export function updateDistrict(seconds, delta) {
  time.value = seconds;
  const pulse = wave.value;
  if (!pulse.w) return;
  age += delta;
  pulse.z = pulse.w === 3 ? age * 9 + age ** 3 * 6 : age * (pulse.w === 1 ? 145 : 390);
  if (pulse.w !== 3 && age > 2.6) pulse.w = 0;
}
export function setSectorStyle(section) {
  const tint = new THREE.Color(section.corporation.color).convertLinearToSRGB();
  for (const building of section.buildings) {
    const uniforms = building.material.uniforms;
    if (uniforms.sector.value >= 0) continue;
    uniforms.sector.value = section.routeIndex;
    if (section.routeIndex) uniforms.accent.value.lerp(tint, 0.54);
  }
}
export function decryptSector(section) {
  for (const building of section.buildings) building.material.uniforms.unlocked.value = 1;
}
export function setXRay(building, on) {
  const m = building.material;
  m.uniforms.xray.value = Number(on);
  m.transparent = on;
  m.depthWrite = !on;
  m.needsUpdate = true;
}

// Palette values in these shaders are authored in display space.
const common = `
uniform float time;
uniform vec4 wave;
uniform vec2 sunAxis;
varying vec3 world;
varying vec3 local;
varying vec2 coord;
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float line(float d,float width){
  float aa=max(.0001,fwidth(d));
  return 1.-smoothstep(width-aa*.55,width+aa*.55,abs(d));
}
float front(){
  return wave.z-distance(world.xz,wave.xy)-world.y*.34;
}
vec3 fog(vec3 c){
  if(wave.w>0.){
    float d=front();
    if(wave.w==1.)c*=mix(.045,1.,smoothstep(-2.,4.,d));
    c+=vec3(.16,.95,.89)*(exp(-abs(d)*.24)+.23*exp(-abs(d)*.04));
  }
  float d=distance(world,cameraPosition);
  if(wave.w==3.)return mix(c,vec3(.048,.038,.15),1.-exp(-d*.0012));
  return mix(c,vec3(.23,.18,.42),1.-exp(-d*.0035));
}
`;
function surface(fragment, uniforms = {}, options = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { time, wave, sunAxis, ...uniforms },
    vertexShader: `
    varying vec3 world;
    varying vec3 local;
    varying vec2 coord;
    void main(){
      coord=uv;
      local=position;
      world=(modelMatrix*vec4(position,1.)).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    }`,
    fragmentShader: common + fragment,
    ...options,
  });
}

export function createSky() {
  const sky = new THREE.Mesh(
    new THREE.BoxGeometry(),
    surface(
      `
 void main(){
   vec3 dir=normalize(local);
   float h=dir.y;
   float az=atan(dir.x,dir.z);
   vec2 stars=vec2(az,h)*210.;
   vec3 c=mix(vec3(.015,.018,.085),vec3(.36,.16,.53),exp(-max(0.,h)*5.));
   c+=vec3(.9,.26,.4)*exp(-abs(h)*13.);
   c+=step(.984,hash(floor(stars)))*(1.-smoothstep(.02,.23,length(fract(stars)-.5)))*.65;
   float r=distance(dir,normalize(vec3(sunAxis.x,.39,sunAxis.y)));
   c+=vec3(.86,.12,.19)*exp(-5.*r);
   c+=vec3(.38,.17,.27)*(line(r-.213,.0007)+line(r-.226,.0004)*.5);
   h-=.10;float stripe=smoothstep(.03,.07,fract(h*39.)-max(0.,.31-h)*2.65);
   vec3 sun=mix(vec3(1.,.07,.42),vec3(1.,.91,.54),smoothstep(.09,.43,h));
   c=mix(c,sun,(1.-smoothstep(.175,.178,r))*max(stripe,step(.31,h)));
   h=dir.y;for(int i=0;i<3;i++){
     float layer=float(i);
     float x=az*(38.-layer*9.)+layer*7.;
     float seed=hash(vec2(floor(x),layer));
     float roof=(.035+seed*seed*.145)*(1.-layer*.29);
     float antenna=step(.79,seed)*step(abs(fract(x)-.5),.024)*.034;
     if(h<roof+antenna){
       c=mix(vec3(.32,.19,.46),vec3(.095,.092,.24),layer*.44);
       c+=vec3(.29,.12,.19)*exp(-abs(h)*22.);
       c+=vec3(.35,.25,.36)*step(.76,hash(vec2(floor(x*5.),floor(h*210.))))*step(.6,fract(h*210.));
     }
   }
   gl_FragColor=vec4(c,1.);
 }`,
      {},
      {
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 world;varying vec2 coord;varying vec3 local;
 void main(){world=position;coord=uv;local=position;gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;}`,
      },
    ),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  return sky;
}

export function pavement() {
  return surface(
    `
 void main(){
   vec2 p=world.xz;
   vec2 delta=p-cameraPosition.xz;
   float dist=length(delta);
   vec2 tile=mod(p+2.,4.)-2.;
   float grid=max(line(tile.x,.019),line(tile.y,.019));
   float crosshair=max(line(tile.x,.045)*line(tile.y,.21),line(tile.y,.045)*line(tile.x,.21));
   float grain=mix(hash(floor(p*vec2(6.,48.))),.5,smoothstep(3.,25.,dist));
   float reflection=length(normalize(delta)-sunAxis);
   vec3 c=vec3(.028,.044,.107)+vec3(.046,.025,.077)*grain;
   c+=vec3(.45,.065,.21)*exp(-reflection*5.)*(.25+grain)*smoothstep(2.,24.,dist);
   c+=(vec3(.032,.21,.33)*grid+vec3(.12,.52,.62)*crosshair)*exp(-dist*.032);
   gl_FragColor=vec4(fog(c),1.);
 }`,
    {},
    { side: THREE.DoubleSide },
  );
}

// ExtrudeGeometry emits two triangles per wall after the caps. Reuse its
// texture coordinates for distance along the wall and total span.
export function facade(geometry, height, hex) {
  const { position, uv } = geometry.attributes;
  const sides = geometry.groups[1];
  for (let i = 0; i < sides.start; i++) uv.setXY(i, 0, -1);
  for (let i = sides.start; i < sides.start + sides.count; i += 6) {
    const distance = (j) =>
      Math.hypot(position.getX(j) - position.getX(i), position.getY(j) - position.getY(i));
    const width = distance(i + 1);
    for (let j = i; j < i + 6; j++) uv.setXY(j, distance(j), width);
  }
  const emissive = new THREE.Color(hex);
  const material = surface(
    `
 uniform vec3 accent;
 uniform float height;
 uniform float sector;
 uniform float unlocked;
 uniform float xray;
 void main(){
   float x=coord.x;
   float y=world.y;
   float edge=min(x,coord.y-x);
   float top=height-y;
   float type=mod(sector,3.);
   vec2 cell=vec2(x/(2.1+type*.76),y/(3.6+floor(sector/3.)*.8));
   if(type==2.)cell.x+=.5*mod(floor(cell.y),2.);
   vec2 pane=abs(fract(cell)-.5);
   float n=hash(floor(cell)+floor(height));
   float lit=step(.73,n);
   float bank=hash(vec2(floor(cell.x/5.),floor(cell.y)));
   float glass=line(pane.x,.397)*line(pane.y,type==1.?.13:.28)*step(4.,y)*step(1.,edge)*step(2.,top);
   vec3 c=vec3(.032,.044,.11)+vec3(.064,.061,.14)*smoothstep(0.,height,y);
   c+=glass*(vec3(.035,.056,.095)+accent*lit*(.07+.45*bank*bank));
   c+=glass*line(pane.y-.19,.018)*lit*accent*.42;
   c+=accent*.1*line(mod(x,8.4)-.12,.05);
   float rim=min(min(abs(top-.64),abs(y-.32)),abs(edge-.26));
   float band=abs(y-3.25);
   float signal=step(.2,fract(x*.055-time*.035));
   c+=accent*(.38*exp(-rim*1.6)+line(rim,.067)*1.25);
   c+=accent*(.24*exp(-band*1.7)+line(band,.058)*.94)*signal;
   c+=accent*line(y-1.6,.57)*step(.5,fract(x*3.))*step(.84,fract(x*.07));
   c+=accent*line(edge-.64,.07)*line(mod(y+time*5.,24.)-2.,1.4);
   float trim=max(line(edge,.14),line(top,.17));
   vec3 mint=vec3(.24,1.,.88);
   if(sector>0.)c+=accent*line(mod(y,12.+sector)-1.,.122)*.58;
   if(unlocked>.5)c=mix(c,c*.46+mint*(.06*glass+.68*trim),.68);
   if(wave.w==3.){
     float reveal=smoothstep(-10.,10.,front());
     float base=line(y,.28);
     float contour=max(trim,base);
     vec3 shell=vec3(.018,.035,.092)+mint*(.04*glass+.58*contour);
     c=mix(c,shell,reveal);
   }
   if(coord.y<0.){
      vec2 tile=mod(world.xz,9.)-4.5;
      float grid=max(line(tile.x,.055),line(tile.y,.055));
      c=vec3(.033,.048,.12)+.09*accent+.12*grid*mint;
      if(wave.w==3.)c=mix(c,vec3(.02,.09,.16)+grid*mint*.13,smoothstep(-5.,8.,front()));
   }
   if(xray>.5){
     float scan=exp(-abs(y-height*fract(time*.65))*.75);
     float grid=max(line(pane.x,.012),line(pane.y,.012));
     gl_FragColor=vec4(vec3(.69,.46,1.)+scan*.4,.043+.42*grid+.72*trim+.34*scan);
   }else gl_FragColor=vec4(fog(c),1.);
 }`,
    {
      sector: { value: -1 },
      unlocked: { value: 0 },
      xray: { value: 0 },
      height: { value: height },
      accent: { value: emissive.clone().convertLinearToSRGB() },
    },
  );
  material.emissive = emissive;
  return material;
}

export function transitLanes(roads) {
  const positions = [],
    uv = [];
  for (const { points } of roads) {
    // A shared miter keeps the outside of each bend connected.
    const normals = points
      .slice(1)
      .map((b, i) => new THREE.Vector2(b.z - points[i].z, points[i].x - b.x).normalize());
    const offsets = points.map((_, i) => {
      const before = normals[i - 1] ?? normals[i],
        after = normals[i] ?? before;
      const bisector = before.clone().add(after).normalize();
      return bisector.multiplyScalar(3.2 / Math.max(0.65, bisector.dot(after)));
    });
    let s = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const length = a.distanceTo(b);
      if (!length) continue;

      for (const [p, w] of [
        [a, -1],
        [a, 1],
        [b, 1],
        [a, -1],
        [b, 1],
        [b, -1],
      ]) {
        const offset = offsets[p === a ? i - 1 : i];
        positions.push(p.x + w * offset.x, 0.03, p.z + w * offset.y);
        uv.push(w, s + (p === a ? 0 : length));
      }
      s += length;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return new THREE.Mesh(
    geo,
    surface(
      `
 void main(){
   float d=abs(coord.x);
   float rim=abs(d-.74);
   float packet=exp(-mod(coord.y-time*10.,31.)*.62);
   float dash=step(.69,fract(coord.y/5.));
   vec3 c=vec3(.022,.061,.14);
   c+=vec3(.05,.69,.94)*(.29*exp(-rim*11.)+line(rim,.013)*(.68+packet));
   c+=vec3(.39,.91,1.)*(line(d,.017)*dash*.55+line(d-.59,.027)*packet);
   gl_FragColor=vec4(fog(c),1.);
 }`,
      {},
      { side: THREE.DoubleSide },
    ),
  );
}

export function transportSkin() {
  return surface(`
 void main(){
   vec2 border=min(coord,1.-coord);
   float edge=min(border.x,border.y);
   float y=local.y;
   vec3 cyan=vec3(.04,1.,.87);
   vec3 c=vec3(.025,.079,.15)+cyan*(.32*exp(-edge*16.)+line(edge-.052,.017));
   c+=cyan*line(y-2.25,1.02)*step(.38,fract(coord.x*12.-time*1.2))*step(.12,border.x);
   c+=vec3(.72,1.,1.)*(line(y-.6,.095)+line(y-3.9,.095));
   c+=cyan*.48*exp(-abs(y-2.25));
   gl_FragColor=vec4(fog(c),1.);
 }`);
}

// A single line batch follows actual roof perimeters, without triangle diagonals.
export function roofNetwork(buildings) {
  const positions = [];
  for (const { userData } of buildings) {
    if (userData.isWall) continue;
    const y = userData.box.max.y + 0.18;
    for (const { x, z, tx, tz, length } of userData.collisionEdges) {
      positions.push(x, y, z, x + tx * length, y, z + tz * length);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = surface(
    `
 void main(){
   float a=smoothstep(-6.,12.,front())*exp(-distance(world,cameraPosition)*.00096);
   gl_FragColor=vec4(.17,1.,.86,a);
 }`,
    {},
    { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending },
  );
  return new THREE.LineSegments(geometry, material);
}

// Transient, non-colliding strips on the newly opened sector boundary.
export function openIce(previous, next) {
  const alongX = previous.z !== next.z;
  const { min, max } = previous.box;
  const span = alongX ? max.x - min.x : max.z - min.z;
  const progress = { value: 0 };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(span, 68),
    surface(
      `
 uniform float progress;
 void main(){
   vec2 cell=vec2(floor(local.x*.72),floor(local.y*.9+time*11.));
   float drop=hash(vec2(cell.x,0.))*.44;
   float t=(progress-drop)*1.8;
   float beam=1.-smoothstep(.0,.13,abs(coord.y+t-1.));
   float code=step(.73,hash(cell))*(1.-smoothstep(.08,.39,abs(fract(local.x*.72)-.5)));
   float opacity=(.04+.48*code+beam*.7)*(1.-smoothstep(.0,.17,coord.y+t-1.))*smoothstep(.0,.07,progress);
   gl_FragColor=vec4(.19,1.,.83,opacity);
 }`,
      { progress },
      { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending },
    ),
  );
  mesh.position.set(
    alongX ? (min.x + max.x) / 2 : next.x > previous.x ? min.x : max.x,
    34,
    alongX ? (next.z > previous.z ? max.z : min.z) : (min.z + max.z) / 2,
  );
  if (!alongX) mesh.rotation.y = Math.PI / 2;
  return mesh;
}
