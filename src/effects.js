import { wallHeight } from './grid.js';
import * as THREE from 'three';
const keyPickupRadius = 5;
const vaultBeaconColor = 0xff914c;
const moonStrikeRadius = 28;
function createVaultBeacon() {
  const height = 60;
  const lowerRadius = 8;
  const upperRadius = 1.5;
  const sides = 6;
  const beacon = new THREE.Group();
  const shell = new THREE.Mesh(
    new THREE.CylinderGeometry(upperRadius, lowerRadius, height, sides),
    glowMaterial(vaultBeaconColor, 0.18),
  );
  shell.position.y = height / 2;
  const spine = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 1.25, height - 9, sides, 1, true),
    glowMaterial(0xffe4b0, 0.3),
  );
  spine.position.y = (height + 9) / 2;

  const base = new THREE.Mesh(new THREE.RingGeometry(8.4, 9.1, sides), glowMaterial(vaultBeaconColor, 0.6));
  base.rotation.x = -Math.PI / 2;
  base.position.y = 0.12;

  const sweepGeometry = new THREE.CylinderGeometry(1, 1, 1, sides, 1, true);
  const sweeps = Array.from(
    { length: 3 },
    () => new THREE.Mesh(sweepGeometry, glowMaterial(vaultBeaconColor, 0)),
  );
  beacon.add(shell, spine, base, ...sweeps);
  beacon.userData = { shell, spine, base, sweeps, height, lowerRadius, upperRadius, phase: 0 };
  return beacon;
}

function glowMaterial(color, opacity) {
  return new THREE.MeshBasicMaterial({
    color,
    opacity,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createEscapeBeam(site, radius) {
  const height = 1400;
  const beam = new THREE.Group();
  beam.position.copy(site);
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(16, 8, height, 32, 1, true),
    glowMaterial(0xc1fff7, 0.65),
  );
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(31, 15, height, 32, 1, true),
    glowMaterial(0x24f4ff, 0.32),
  );
  const haze = new THREE.Mesh(
    new THREE.CylinderGeometry(64, 24, height, 32, 1, true),
    glowMaterial(0x08b9ff, 0.15),
  );
  core.position.y = column.position.y = haze.position.y = height / 2;
  beam.add(core, column, haze);

  const bandGeometry = new THREE.CylinderGeometry(1.15, 1, 1, 32, 1, true);
  const bands = Array.from({ length: 4 }, () => new THREE.Mesh(bandGeometry, glowMaterial(0x73fff3, 0)));
  beam.add(...bands);

  const base = new THREE.Mesh(new THREE.RingGeometry(radius - 1.4, radius, 32), glowMaterial(0xcafff4, 0.9));
  base.rotation.x = -Math.PI / 2;
  base.position.y = 0.15;
  beam.add(base);
  beam.userData = { site, radius, height, haze: haze.material, bands, phase: 0 };
  return beam;
}

function updateEscapeBeam(escapeBeam, elapsed) {
  if (!escapeBeam) return;
  const effect = escapeBeam.userData;
  effect.phase = (effect.phase + elapsed * 0.4) % 1;
  effect.haze.opacity = 0.12 + 0.05 * (1 - Math.cos(effect.phase * Math.PI * 2));
  effect.bands.forEach((band, index) => {
    const progress = (effect.phase + index / effect.bands.length) % 1;
    const width = 16 + 30 * progress;
    band.position.y = 24 + (effect.height - 48) * progress;
    band.scale.set(width, 40 + progress * 24, width);
    band.material.opacity = 0.64 * Math.sin(progress * Math.PI);
  });
}

function createDroppedKey(origin) {
  const key = new THREE.Group();
  key.position.copy(origin);
  const glyph = new THREE.Group();
  glyph.position.y = 3.4;
  const material = glowMaterial(0xffed90, 0.9);
  const handle = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.98, 6), material);
  handle.position.y = 0.95;
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.8, 0.38), material);
  shaft.position.y = -0.67;
  const bit = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.38, 0.38), material);
  bit.position.set(0.27, -1.28, 0);
  glyph.add(handle, shaft, bit);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(keyPickupRadius - 0.35, keyPickupRadius, 32),
    glowMaterial(0xffdd79, 0.6),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.15;
  key.add(glyph, ring);
  key.userData = { glyph, ring, age: 0, pickupDelay: 0.35 };

  return key;
}

function updateDroppedKey(droppedKey, elapsed) {
  if (!droppedKey) return;
  const effect = droppedKey.userData;
  effect.age += elapsed;
  const wave = Math.sin(effect.age * 4);
  effect.glyph.position.y = 3.4 + 0.45 * wave;
  effect.glyph.rotation.y += elapsed * 1.85;
  effect.glyph.scale.setScalar(Math.max(0.001, THREE.MathUtils.smoothstep(effect.age, 0.16, 0.35)));
  effect.ring.material.opacity = 0.6 + wave * 0.2;
}

function createMoonBlast() {
  const root = new THREE.Group();
  const column = new THREE.Group();
  const beamLayers = [
    { top: 7, base: 5, color: 0xffeee2, opacity: 0.95 },
    { top: 19, base: 15, color: 0xff3421, opacity: 0.82 },
    { top: 41, base: moonStrikeRadius, color: 0xff002a, opacity: 0.4 },
  ].map(({ top, base, color, opacity }) => {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(top, base, 1, 28, 1, true),
      glowMaterial(color, opacity),
    );
    column.add(mesh);
    return { mesh, opacity };
  });

  const impact = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), glowMaterial(0xff5a27, 0.6));
  impact.position.y = 1;
  const shockwave = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), glowMaterial(0xff8a54, 0.9));
  shockwave.rotation.x = -Math.PI / 2;
  shockwave.position.y = 0.08;

  const sparkGeometry = new THREE.BufferGeometry();
  const sparks = new THREE.BufferAttribute(new Float32Array(72 * 3), 3);
  sparkGeometry.setAttribute('position', sparks);
  const debris = new THREE.Points(
    sparkGeometry,
    new THREE.PointsMaterial({
      color: 0xffa556,
      size: 2.2,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  debris.frustumCulled = false;
  const sparkVelocities = new Float32Array(sparks.array.length);

  root.add(column, impact, shockwave, debris);
  root.visible = false;

  return { root, column, beamLayers, impact, shockwave, sparks, debris, sparkVelocities, age: 0 };
}

function updateMoonBlast(moonBlast, elapsed) {
  if (!moonBlast?.root.visible) return;
  const { root, beamLayers, impact, shockwave, sparks, debris, sparkVelocities, radius } = moonBlast;
  moonBlast.age += elapsed;
  const age = moonBlast.age;
  const progress = Math.min(1, age / 0.7);
  if (progress === 1) {
    root.visible = false;
    return;
  }

  const columnFade = Math.max(0, 1 - age / 0.46);
  for (const { mesh, opacity } of beamLayers) {
    mesh.visible = columnFade > 0;
    mesh.material.opacity = opacity * columnFade;
    mesh.scale.x = mesh.scale.z = ((0.55 + 0.45 * columnFade) * radius) / moonStrikeRadius;
  }

  const expansion = 1 - (1 - progress) ** 3;
  shockwave.scale.setScalar(2 + (radius - 2) * expansion);
  shockwave.material.opacity = 0.95 * (1 - progress);
  impact.scale.set(4 + 12 * expansion, 5 + 17 * expansion, 4 + 12 * expansion);
  impact.material.opacity = 0.73 * (1 - progress) ** 2;
  debris.material.opacity = 1 - progress;
  for (let i = 0; i < sparks.array.length; i += 3) {
    sparks.array[i] = sparkVelocities[i] * age;
    sparks.array[i + 1] = Math.max(0.15, sparkVelocities[i + 1] * age - 36 * age * age);
    sparks.array[i + 2] = sparkVelocities[i + 2] * age;
  }
  sparks.needsUpdate = true;
}

export {
  keyPickupRadius,
  vaultBeaconColor,
  moonStrikeRadius,
  createVaultBeacon,
  glowMaterial,
  createEscapeBeam,
  updateEscapeBeam,
  createDroppedKey,
  updateDroppedKey,
  createMoonBlast,
  updateMoonBlast,
};

const wallParticleColor = 0x78baff;
const wallParticleDensity = 4;
export function createWallParticles(wall, direction) {
  const spacing = 5;
  const particleCountBase =
    direction === 'x'
      ? Math.floor(wall.geometry.parameters.width / spacing)
      : Math.floor(wall.geometry.parameters.depth / spacing);
  const particleCount = Math.max(0, Math.floor(particleCountBase * wallParticleDensity));

  if (particleCount <= 0) {
    console.warn(
      `Skipping particle system for wall with ${direction === 'x' ? 'width' : 'depth'} ${direction === 'x' ? wall.geometry.parameters.width : wall.geometry.parameters.depth}`,
    );
    return;
  }

  const positions = new Float32Array(particleCount * 3);
  const speeds = new Float32Array(particleCount);
  const baseYs = new Float32Array(particleCount);

  for (let i = 0; i < particleCount; i++) {
    let x, z;
    if (direction === 'x') {
      x = wall.position.x - wall.geometry.parameters.width / 2 + (i % particleCountBase) * spacing;
      z = wall.position.z;
    } else {
      x = wall.position.x;
      z = wall.position.z - wall.geometry.parameters.depth / 2 + (i % particleCountBase) * spacing;
    }
    const y = Math.random() * wallHeight * 0.3;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    speeds[i] = 1 + Math.random() * 2;
    baseYs[i] = y;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: wallParticleColor,
    size: 0.5,
    transparent: true,
    depthWrite: false,
  });

  const particleSystem = new THREE.Points(geometry, material);
  particleSystem.userData = { speeds, baseYs, direction, wall: wall };
  return particleSystem;
}

export function updateWallParticles(system, viewpoint, elapsed) {
  const { speeds, baseYs, wall } = system.userData;
  const distance = wall.userData.box.distanceToPoint(viewpoint);
  system.material.opacity = Math.max(0.2, 0.8 * (1 - distance / 200));
  const position = system.geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i) + speeds[i] * elapsed * 60;
    position.setY(i, y > wallHeight ? baseYs[i] : y);
  }
  position.needsUpdate = true;
}

// A burst stays in a single draw. The same fragments can scatter from a hit
// or spiral upwards during departure.
export function packetBurst(color, size, ascending = false) {
  const count = ascending ? 210 : 66;
  const geometry = new THREE.BufferGeometry();
  const random = new Float32Array(count * 3);
  for (let i = 0; i < random.length; i++) random[i] = Math.random();
  geometry.setAttribute('position', new THREE.BufferAttribute(random, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    uniforms: {
      age: { value: 0 },
      tint: { value: new THREE.Color(color).convertLinearToSRGB() },
      size: { value: size },
      lift: { value: ascending },
    },
    vertexShader: `
    uniform float age,size;
    uniform bool lift;
    varying float alpha;
    void main(){
      float t=clamp(age*1.25-position.y*.25,0.,1.);
      float angle=position.x*6.283+(lift?3.*t:0.);
      float radius=(.12+position.z)*(lift?1.-t:1.-pow(1.-t,3.))*size;
      float y=lift?95.*t*t+position.y*4.:size*(position.y*2.2*t-t*t);
      vec3 p=vec3(radius*cos(angle),max(-1.6,y),radius*sin(angle));
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp((lift?165.:95.)*(.6+position.z)/max(.2,-mv.z),1.,21.);
      alpha=smoothstep(.0,.08,t)*(1.-smoothstep(.34,1.,t));
    }`,
    fragmentShader: `
    uniform vec3 tint;
    varying float alpha;
    void main(){
      vec2 p=abs(gl_PointCoord-.5);
      float d=max(p.x,p.y*.53);
      gl_FragColor=vec4(tint+.2,alpha*(1.-smoothstep(.1,.32,d)));
    }`,
  });
  const cloud = new THREE.Points(geometry, material);
  cloud.frustumCulled = false;
  return cloud;
}
