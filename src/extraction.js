import { beginPulse, updateDistrict, roofNetwork } from './district.js';
import { glowMaterial, packetBurst } from './effects.js';
import * as THREE from 'three';
import { arenaRoute } from './config.js';
export function createExtraction({
  state,
  scene,
  camera,
  renderer,
  sun,
  siteClear,
  openingBackdrop,
  disposeObjects,
  updateHoloads,
  audio,
}) {
  const extractionReport = document.getElementById('extractionReport');
  const extractionFlash = document.getElementById('extractionFlash');
  function showExtractionReport() {
    const network = document.getElementById('extractionNetwork');
    network.replaceChildren();
    const tiles = arenaRoute.map(({ x, z }, index) => ({
      x,
      z,
      left: 50 - x * 17 + z * 10,
      top: 50 + x * 12 + z * 24,
      delay: index * 85,
    }));
    for (let index = 0; index < tiles.length; index++) {
      const tile = tiles[index];
      for (const neighbor of tiles.slice(index + 1)) {
        if (Math.abs(tile.x - neighbor.x) + Math.abs(tile.z - neighbor.z) !== 1) continue;
        const link = document.createElement('span');
        const dx = tile.left - neighbor.left;
        const dy = (tile.top - neighbor.top) / 2;
        link.className = 'extraction-link';
        link.style.left = neighbor.left + '%';
        link.style.top = neighbor.top + '%';
        link.style.width = Math.hypot(dx, dy) + '%';
        link.style.setProperty('--link-angle', Math.atan2(dy, dx) + 'rad');
        link.style.setProperty('--unlock-at', neighbor.delay + 'ms');
        network.appendChild(link);
      }
    }
    for (const tile of tiles) {
      const node = document.createElement('span');
      node.className = 'extraction-node';
      node.style.left = tile.left + '%';
      node.style.top = tile.top + '%';
      node.style.setProperty('--unlock-at', tile.delay + 'ms');
      network.appendChild(node);
    }
    extractionReport.hidden = false;
  }

  function startExtractionSequence(site) {
    const origin = camera.position.clone();
    origin.y = 0;
    const eye = origin.clone().add(new THREE.Vector3(0, 12, 2));
    const heading = camera.rotation.y + 0.65;
    for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const angle = heading + turn;
      const candidate = origin.clone().add(new THREE.Vector3(Math.sin(angle) * 9, 6, Math.cos(angle) * 9));
      if (siteClear(candidate, 1)) {
        eye.copy(candidate);
        break;
      }
    }
    const bearing = Math.atan2(eye.x - origin.x, eye.z - origin.z);
    const group = new THREE.Group();
    group.position.copy(origin);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 64), glowMaterial(0x91ffed, 0.8));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.17;
    const fragments = packetBurst(0x6fffe8, 2.4, true);
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(3, 29, 1, 36, 1, true),
      glowMaterial(0xff214f, 0),
    );
    const search = new THREE.Mesh(new THREE.RingGeometry(27, 29, 48), glowMaterial(0xff4261, 0));
    search.rotation.x = -Math.PI / 2;
    group.add(ring, fragments, column, search);
    const roofs = roofNetwork(state.buildings);
    roofs.position.copy(origin).negate();
    group.add(roofs);
    for (const obj of [...state.pedestrians, ...state.airplanes, ...state.cars]) obj.visible = false;
    scene.add(group);
    state.escapeBeam.visible = false;
    extractionFlash.hidden = false;
    state.extractionSequence = {
      shotCamera: new THREE.PerspectiveCamera(54, camera.aspect, 0.1, 10000),
      age: 0,
      group,
      origin,
      eye,
      bearing,
      ring,
      fragments,
      column,
      search,
      site,
    };
  }

  function updateExtractionSequence(elapsed) {
    const shot = state.extractionSequence;
    shot.age += elapsed;
    const { age, origin, eye, bearing, ring, fragments, column, search, shotCamera } = shot;
    const ramp = (a, b) => THREE.MathUtils.smoothstep(age, a, b);
    if (age >= 0.26 && !shot.launched) {
      shot.launched = true;
      beginPulse(origin, 'escape');
      audio.playDeparture();
    }
    if (age >= 1.15 && !shot.musicPlaying) {
      shot.musicPlaying = true;
      audio.playVictoryMusic();
      extractionFlash.hidden = true;
    }
    if (age >= 4.94 && openingBackdrop.hidden) {
      openingBackdrop.classList.add('extraction-outro');
      openingBackdrop.hidden = false;
    }
    if (age >= 5.85) {
      disposeObjects([shot.group]);
      state.extractionSequence = null;
      showExtractionReport();
      return;
    }
    updateDistrict(age, elapsed);
    // Rise above the highest roof before the wide orbit starts.
    const lift = ramp(0.36, 2.24);
    const orbit = ramp(1.74, 5.84);
    const angle = bearing + orbit * 0.65;
    const radius = Math.hypot(eye.x - origin.x, eye.z - origin.z) + lift * 13 + orbit * 430;
    shotCamera.position.set(
      origin.x + radius * Math.sin(angle),
      eye.y + lift * 105 + orbit * 253,
      origin.z + radius * Math.cos(angle),
    );
    shotCamera.lookAt(origin.x, 2.5 + orbit * 27, origin.z);
    ring.scale.setScalar(1.5 + 86 * ramp(0.28, 2.3));
    ring.material.opacity = 0.88 * (1 - ramp(0.42, 2.3));
    fragments.material.uniforms.age.value = Math.max(0, (age - 0.15) / 1.52);

    // One last search through the empty extraction point.
    search.position.set(shot.site.x - origin.x + (age - 3.15) * 62, 0.16, shot.site.z - origin.z);
    const axis = sun.position.clone().sub(origin).sub(search.position);
    column.position.copy(search.position).addScaledVector(axis, 0.5);
    column.scale.y = axis.length();
    column.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
    const sweep = ramp(1.7, 2.65) * (1 - ramp(3.64, 4.78));
    column.material.opacity = 0.21 * sweep;
    search.material.opacity = 0.9 * sweep;
    updateHoloads(shotCamera.position, age, elapsed, 1 - ramp(0.3, 2.3));
    renderer.render(scene, shotCamera);
  }
  return { startExtractionSequence, updateExtractionSequence, showExtractionReport };
}
