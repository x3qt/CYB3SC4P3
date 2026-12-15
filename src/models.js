import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const graphite = 0x202642,
  ceramic = 0x626e96,
  joint = 0x0b1025,
  silver = 0xadc2db;
const signal = -1,
  white = -2;
const rigs = new WeakMap();
const parts = new Map();
const shared = new WeakSet();
export const isModelAsset = (asset) => shared.has(asset);

// Bake the plates of each rigid body into one draw, keeping pivots at the joints.
// The final paint channel distinguishes signal strips from unlit armor.
function part(parent, name, material, build, x = 0, y = 0, z = 0) {
  if (!parts.has(name)) {
    const plates = [];
    function plate(color, w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
      const shape = new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d) * 0.19);
      shape.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
      const tint = new THREE.Color(color < 0 ? 0xffffff : color).convertLinearToSRGB();
      const paint = new THREE.BufferAttribute(new Float32Array(shape.attributes.position.count * 4), 4);
      for (let i = 0; i < paint.count; i++) paint.setXYZW(i, tint.r, tint.g, tint.b, Math.max(0, -color));
      shape.setAttribute('paint', paint);
      plates.push(shape);
    }
    build(plate);
    const geometry = mergeGeometries(plates);
    parts.set(name, geometry);
    shared.add(geometry);
  }
  const mesh = new THREE.Mesh(parts.get(name), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function enamel(hex) {
  return new THREE.ShaderMaterial({
    uniforms: { accent: { value: new THREE.Color(hex).convertLinearToSRGB() } },
    vertexShader: `
    attribute vec4 paint;
    varying vec4 pigment;
    varying vec3 n;
    varying vec3 view;
    void main(){
      pigment=paint;
      n=normalMatrix*normal;
      vec4 mv=modelViewMatrix*vec4(position,1.);
      view=-mv.xyz;
      gl_Position=projectionMatrix*mv;
    }`,
    fragmentShader: `
    varying vec4 pigment;
    varying vec3 n;
    varying vec3 view;
    uniform vec3 accent;
    void main(){
      vec3 normalV=normalize(n);
      vec3 eye=normalize(view);
      float rim=pow(1.-clamp(dot(normalV,eye),0.,1.),3.);
      float key=.5+.5*dot(normalV,normalize(vec3(-.6,.8,.42)));
      vec3 c=pigment.rgb*(.44+key*.69)+rim*(.19*accent+vec3(.09,.1,.22));
      if(pigment.a>.5)c=pigment.a>1.5?vec3(.85,1.,1.):accent;
      gl_FragColor=vec4(mix(c,vec3(.23,.18,.42),1.-exp(-length(view)*.002)),1.);
    }`,
  });
}
function lamp(material, hex) {
  material.uniforms.accent.value.setHex(hex).convertLinearToSRGB();
}

export function createWatchdog() {
  const root = new THREE.Group(),
    paint = enamel(0xff486b);
  const chest = part(root, 'chest', paint, (b) => {
    b(joint, 1.08, 1.81, 0.78, 0, 1.05);
    b(ceramic, 1.54, 0.9, 0.98, 0, 1.55, 0, -0.12);
    b(graphite, 1.16, 0.63, 0.36, 0, 1.54, 0.46, -0.14);
    b(graphite, 1.18, 0.52, 0.86, 0, 0.19);
    b(graphite, 0.96, 1.33, 0.45, 0, 1.33, -0.54);
    for (const s of [-1, 1]) {
      b(signal, 0.57, 0.082, 0.08, s * 0.28, 1.55, 0.65, 0, 0, s * 0.33);
      b(signal, 0.09, 0.96, 0.08, s * 0.29, 1.4, -0.78);
      b(silver, 0.1, 0.52, 0.1, s * 0.61, 1.54, 0.49);
    }
    for (let i = 0; i < 3; i++) b(graphite, 1.02, 0.13, 0.86, 0, 0.54 + i * 0.19);
  });
  const head = part(
    chest,
    'head',
    paint,
    (b) => {
      b(graphite, 0.95, 0.89, 0.9);
      b(ceramic, 1.06, 0.36, 1.04, 0, 0.31, 0, -0.1);
      b(joint, 0.96, 0.37, 0.31, 0, 0.02, 0.39);
      b(signal, 0.94, 0.13, 0.14, 0, 0.03, 0.515);
      b(white, 0.38, 0.04, 0.04, 0, 0.035, 0.59);
      b(graphite, 0.61, 0.27, 0.54, 0, -0.29, 0.21);
      for (const s of [-1, 1]) {
        b(silver, 0.15, 0.57, 0.52, s * 0.51, -0.04, 0);
        b(signal, 0.12, 0.15, 0.26, s * 0.51, 0.02, 0.24);
        b(graphite, 0.095, 0.64, 0.14, s * 0.43, 0.48, -0.32, -0.28);
      }
    },
    0,
    2.48,
    0.085,
  );
  const limbs = [];
  for (const s of [-1, 1]) {
    const arm = part(
      chest,
      'upperArm',
      paint,
      (b) => {
        b(joint, 0.39, 1.12, 0.47, 0, -0.43);
        b(ceramic, 0.64, 0.63, 0.89, 0, -0.05);
        b(signal, 0.66, 0.08, 0.91, 0, -0.17);
        b(graphite, 0.49, 0.5, 0.5, 0, -0.59);
      },
      s * 0.995,
      1.73,
      0,
    );
    const elbow = part(
      arm,
      'forearm',
      paint,
      (b) => {
        b(graphite, 0.51, 0.89, 0.6, 0, -0.45);
        b(ceramic, 0.52, 0.54, 0.32, 0, -0.39, 0.22);
        b(signal, 0.53, 0.092, 0.62, 0, -0.76);
        b(joint, 0.43, 0.45, 0.52, 0, -1);
      },
      0,
      -0.98,
      0,
    );
    const hip = part(
      root,
      'thigh',
      paint,
      (b) => {
        b(joint, 0.45, 1.03, 0.49, 0, -0.46);
        b(graphite, 0.61, 0.79, 0.69, 0, -0.41);
        b(ceramic, 0.46, 0.54, 0.19, 0, -0.38, 0.29);
      },
      s * 0.39,
      0.04,
      0,
    );
    const knee = part(
      hip,
      'shin',
      paint,
      (b) => {
        b(joint, 0.42, 1.15, 0.42, 0, -0.45);
        b(graphite, 0.54, 0.85, 0.66, 0, -0.42);
        b(ceramic, 0.48, 0.56, 0.45, 0, -0.13, 0.25, -0.15);
        b(signal, 0.26, 0.055, 0.1, 0, -0.08, 0.48);
      },
      0,
      -1.02,
      0,
    );
    const foot = part(
      knee,
      'boot',
      paint,
      (b) => {
        b(graphite, 0.62, 0.34, 1, 0, -0.06, 0.17);
        b(joint, 0.65, 0.115, 1.03, 0, -0.205, 0.17);
      },
      0,
      -1,
      0,
    );
    limbs.push({ s, arm, elbow, hip, knee, foot });
  }
  const detail = [...root.children];
  const distant = part(root, 'distant', paint, (b) => {
    b(graphite, 1.82, 2.1, 0.94, 0, 1.06);
    b(signal, 1.35, 0.4, 1.1, 0, 2.37);
    for (const s of [-1, 1]) b(graphite, 0.62, 2.2, 0.64, s * 0.39, -1.06);
  });
  distant.raycast = () => {};
  distant.visible = false;
  rigs.set(root, { paint, head, chest, limbs, detail, distant });
  return root;
}

export function poseWatchdog(root, moving, distance = 0) {
  const { detail, distant } = rigs.get(root);
  const far = distance > 125;
  if (distant.visible !== far) {
    for (const obj of detail) obj.visible = !far;
    distant.visible = far;
  }
  const { paint, head, chest, limbs } = rigs.get(root);
  const data = root.userData;
  const hunting = !!data.pursuit;
  lamp(
    paint,
    data.skimmerLinked ? 0xe292ff : data.pursuit?.seeing ? 0xff253b : hunting ? 0xffb345 : 0xff557e,
  );
  if (moving) data.walkCycle += data.speed * 1.52;
  const phase = data.walkCycle;
  chest.rotation.x = hunting ? 0.17 : 0.04;
  chest.rotation.y = 0.11 * Math.cos(phase);
  head.rotation.y = hunting ? -chest.rotation.y : 0.34 * Math.sin(phase * 0.24);
  head.rotation.x = -chest.rotation.x;
  // Plant the support foot and lift the trailing heel. Solve the knee from
  // the ankle target so the sole stays parallel to the street.
  for (const { s, arm, elbow, hip, knee, foot } of limbs) {
    const stride = s * Math.sin(phase) * (hunting ? 0.95 : 0.76);
    const lift = Math.max(0, s * Math.cos(phase)) * (hunting ? 0.52 : 0.32);
    const down = Math.sqrt(4 - stride * stride) - lift;
    const bend = Math.acos(
      THREE.MathUtils.clamp((down * down + stride * stride - 1.02 ** 2 - 1) / 2.04, -1, 1),
    );
    hip.rotation.x = -Math.atan2(stride, down) - Math.atan2(Math.sin(bend), 1.02 + Math.cos(bend));
    knee.rotation.x = bend;
    foot.rotation.x = -hip.rotation.x - bend;
    arm.rotation.x = stride * 0.54 + (hunting ? 0.13 : 0.04);
    arm.rotation.z = s * 0.1;
    elbow.rotation.x = hunting ? -1.27 : -0.48;
  }
}

export function createAircraft(patrol) {
  const root = new THREE.Group(),
    paint = enamel(patrol ? 0xc477ff : 0x719bff);
  const hull = part(root, 'hull', paint, (b) => {
    b(graphite, 4.2, 2.55, 10);
    b(ceramic, 3.8, 1.72, 7.8, 0, 0.51, 1.83, -0.12);
    b(joint, 3.2, 0.98, 5.6, 0, -0.42, 3.11);
    b(signal, 3.05, 0.24, 0.28, 0, -0.37, 5.95);
    for (const s of [-1, 1]) {
      b(joint, 1.76, 2, 7, s * 2.15, 0, -1.45);
      b(signal, 1.32, 1.36, 0.3, s * 2.15, 0, -5);
      b(white, 0.82, 0.62, 0.32, s * 2.15, 0, -5.04);
      b(signal, 0.17, 0.19, 6, s * 1.42, 1.39, 0.27, -0.11);
    }
  });
  const wings = [];
  for (const s of [-1, 1]) {
    wings.push(
      part(
        hull,
        'wing' + s,
        paint,
        (b) => {
          b(graphite, 9.7, 0.83, 4.2, s * 4, 0, -1.63, 0, s * 0.49);
          b(ceramic, 8.9, 0.65, 2.7, s * 4, 0.31, -1.19, 0, s * 0.49);
          b(signal, 9.1, 0.22, 0.21, s * 4.86, -0.18, 0.38, 0, s * 0.49);
          b(signal, 7.42, 0.22, 0.21, s * 3, -0.25, -3.55, 0, s * 0.49);
          b(graphite, 1.22, 1.1, 5.4, s * 8, 0, -4.45);
          b(signal, 1.24, 0.3, 1.76, s * 8, 0, -6.43);
          b(ceramic, 0.35, 2.12, 2.54, s * 8, 0.89, -5.41, -0.5, 0, -s * 0.28);
        },
        s * 2.05,
        0,
        0.28,
      ),
    );
  }
  const sensor = part(
    hull,
    'sensor',
    paint,
    (b) => {
      b(joint, 3.8, 1.8, 3.8);
      b(signal, 3.88, 0.27, 3.88);
      b(ceramic, 3.28, 0.49, 3.28, 0, -0.82);
      b(signal, 2.65, 0.3, 2.65, 0, -1.19);
      b(white, 1.8, 0.36, 0.41, 0, -1.31);
    },
    0,
    -1.75,
    1.1,
  );
  rigs.set(root, { hull, sensor, wings, paint, lastYaw: 0 });
  return root;
}

function bank(rig, yaw, dt) {
  const delta = Math.sin(yaw - rig.lastYaw);
  rig.lastYaw = yaw;
  rig.roll = THREE.MathUtils.damp(rig.roll ?? 0, THREE.MathUtils.clamp(delta * 6, -0.32, 0.32), 9, dt);
  return rig.roll;
}

export function poseAircraft(plane, t, dt) {
  const rig = rigs.get(plane);
  const { hull, sensor, wings, paint } = rig;
  const trace = plane.userData.surveillance?.tracing;
  hull.rotation.z = bank(rig, plane.rotation.y, dt);
  sensor.rotation.y = t * (trace ? 3.6 : 1.6);
  wings[0].rotation.z = 0.15 + 0.11 * Math.sin(t * 2.1);
  wings[1].rotation.z = -wings[0].rotation.z;
  if (plane.userData.surveillance) lamp(paint, trace ? 0xf9a8ff : 0xbf74ff);
}

export function attachTransport(car) {
  const paint = enamel(0x33ffee);
  const frame = part(car, 'frame', paint, (b) => {
    for (const s of [-1, 1]) {
      b(graphite, 1.35, 3.96, 3.08, s * 3.48, 2.25, 0);
      b(ceramic, 1.01, 2.54, 3.19, s * 3.48, 2.33, 0);
      b(graphite, 8.63, 0.65, 3.12, 0, 2.25 + s * 1.67, 0);
      b(signal, 6.18, 0.085, 3.15, 0, 2.25 + s * 1.58, 0);
      b(joint, 1, 1.12, 2.79, s * 3.99, 2.29, 0);
      b(s < 0 ? white : signal, 0.19, 0.3, 2.5, s * 4.48, 2.4, 0);
      b(signal, 0.82, 0.1, 3.22, s * 3.46, 3.3, 0);
      b(graphite, 1.19, 0.71, 3.22, s * 3.45, 0.71, 0);
    }
  });
  const core = new THREE.Mesh(car.geometry, car.material);
  core.scale.set(0.73, 0.65, 0.93);
  core.position.y = 0.79;
  frame.add(core);
  // Keep the original bounds as the sole picking surface.
  car.material = new THREE.MeshBasicMaterial({ visible: false });
  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(15, 5),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 v;void main(){
      float d=abs(v.y-.5);
      float fade=1.-smoothstep(.15,1.,v.x);
      float jets=smoothstep(.55,.65,v.x)*exp(-abs(d-.21)*44.);
      gl_FragColor=vec4(.02,.96,.88,fade*(.39*exp(-d*d*13.)+jets*2.));
    }`,
    }),
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(3.2, 0.12, 0);
  car.add(wake);
  for (const mesh of [frame, core, wake]) mesh.raycast = () => {};
  rigs.set(car, { frame, lastYaw: car.rotation.y, phase: Math.random() * 6.28 });
}
export function poseTransport(car, t, dt) {
  const rig = rigs.get(car);
  rig.frame.position.y = 0.15 + 0.13 * Math.sin(t * 3 + rig.phase);
  rig.frame.rotation.x = bank(rig, car.rotation.y, dt);
}

export function createSupervisor() {
  const root = new THREE.Group();
  const iris = new THREE.Mesh(
    new THREE.IcosahedronGeometry(28, 1),
    new THREE.MeshBasicMaterial({ color: 0x240e27 }),
  );
  const halo = new THREE.Group();
  for (let i = 0; i < 8; i++) {
    const arc = new THREE.Mesh(
      new THREE.RingGeometry(38, 42, 12, 1, (i * Math.PI) / 4, 0.61),
      new THREE.MeshBasicMaterial({ color: 0xff3959, side: THREE.DoubleSide }),
    );
    halo.add(arc);
  }
  const lens = new THREE.Mesh(
    new THREE.RingGeometry(7, 18, 32),
    new THREE.MeshBasicMaterial({ color: 0xff174f }),
  );
  lens.position.z = 28;
  const pupil = new THREE.Mesh(
    new THREE.CircleGeometry(5, 24),
    new THREE.MeshBasicMaterial({ color: 0xffe6d6 }),
  );
  pupil.position.z = 29;
  root.add(iris, halo, lens, pupil);
  root.userData.halo = halo;
  return root;
}
