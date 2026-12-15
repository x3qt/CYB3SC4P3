import { beginPulse } from './district.js';
import {
  keyPickupRadius,
  vaultBeaconColor,
  createVaultBeacon,
  glowMaterial,
  createEscapeBeam,
  updateEscapeBeam,
  createDroppedKey,
} from './effects.js';
import * as THREE from 'three';
import { sectionBounds } from './grid.js';
import { generateMapData } from './maps.js';
import {
  playerHeight,
  fullCharge,
  arenaRoute,
  sectorCues,
  vaultRange,
  objectiveMessageDuration,
} from './config.js';
export function createProgression({
  state,
  raycastBuildings,
  scene,
  camera,
  hud,
  buildMapSection,
  streetObjective,
  openingBackdrop,
  retryMapButton,
  disposeObjects,
  activateSection,
  surveillance,
  raiseMoonAlert,
  decryptSector,
  extraction,
  clearMoonStrike,
  expandMap,
  isSolidBuilding,
  hackPenetrationDepth,
  setHackActive,
  clearBuildingHighlight,
  audio,
}) {
  const keyBufferReward = 15;
  const breachOverlay = document.getElementById('breachOverlay');
  let breachOverlayTimeout;
  let vaultBurst;
  function updateVaultBeacon(elapsed) {
    if (!state.dataVault) return;
    const { core, beacon } = state.dataVault.userData;
    if (
      !state.dataVault.visible &&
      vaultSiteOutOfSight(state.dataVault.position, camera.getWorldDirection(new THREE.Vector3()))
    ) {
      state.dataVault.visible = true;
    }
    const effect = beacon.userData;
    const ready = state.charge >= fullCharge;
    effect.phase = (effect.phase + elapsed * (ready ? 0.8 : 0.46)) % 1;
    const pulse = 0.5 - 0.5 * Math.cos(effect.phase * Math.PI * 2);
    core.rotation.y += elapsed * 0.65;
    effect.shell.material.opacity = (ready ? 0.22 : 0.13) + pulse * 0.06;
    effect.spine.material.opacity = (ready ? 0.52 : 0.24) + pulse * 0.14;
    effect.base.material.opacity = 0.5 + pulse * 0.3;
    effect.sweeps.forEach((sweep, index) => {
      const progress = (effect.phase + index / effect.sweeps.length) % 1;
      const y = 3 + (effect.height - 6) * progress;
      const radius = effect.lowerRadius + ((effect.upperRadius - effect.lowerRadius) * y) / effect.height;
      sweep.position.y = y;
      sweep.scale.set(radius + 0.15, 1.3, radius + 0.15);
      sweep.material.opacity = (ready ? 0.8 : 0.55) * Math.sin(Math.PI * progress);
    });
  }

  function findVaultSite(section) {
    const { box, x, z, roads: sectionRoads } = section;
    const desired = box.getCenter(new THREE.Vector3());
    desired.y = 0;
    const next = arenaRoute[state.activeSection.routeIndex + 1];
    const size = box.getSize(new THREE.Vector3());
    if (next) {
      desired.x -= (next.x - x) * size.x * 0.32;
      desired.z += (next.z - z) * size.z * 0.32;
    } else {
      // Put the final vault toward the outside corner so extraction is a return trip.
      desired.x -= Math.sign(x) * size.x * 0.32;
      desired.z += Math.sign(z) * size.z * 0.32;
    }
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const distant = (point) => point.distanceToSquared(camera.position) > 120 ** 2;
    const concealed = (point) => distant(point) && vaultSiteOutOfSight(point, forward);
    return (
      streetObjective(sectionRoads, box, desired, 9, concealed) ??
      streetObjective(sectionRoads, box, desired, 9, distant) ??
      streetObjective(sectionRoads, box, desired, 9) ??
      streetObjective(sectionRoads, box, desired, 3)
    );
  }

  function vaultSiteOutOfSight(point, forward) {
    // Enclose the full beacon so an off-screen core cannot leave the cone in view.
    const toCenter = new THREE.Vector3(
      point.x - camera.position.x,
      30 - camera.position.y,
      point.z - camera.position.z,
    );
    const distance = toCenter.length();
    if (distance <= 32) return false;
    const halfDiagonal = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect));
    const margin = Math.asin(32 / distance);
    const facing = (toCenter.x * forward.x + toCenter.y * forward.y + toCenter.z * forward.z) / distance;
    if (facing < Math.cos(halfDiagonal + margin)) return true;

    const widthAxis = new THREE.Vector3(toCenter.z, 0, -toCenter.x).normalize();
    return [
      [0, 60],
      [-5, 30],
      [0, 30],
      [5, 30],
      [-8, 3],
      [0, 3],
      [8, 3],
    ].every(([offset, y]) => {
      const direction = new THREE.Vector3(toCenter.x, y - camera.position.y, toCenter.z).addScaledVector(
        widthAxis,
        offset,
      );
      const range = direction.length();
      if (range === 0) return false;
      const ray = new THREE.Raycaster(camera.position, direction.multiplyScalar(1 / range), 0, range);
      return raycastBuildings(ray, isSolidBuilding).length > 0;
    });
  }

  function placeDataVault() {
    let point = findVaultSite(state.activeSection);
    if (!point) {
      const { x, z } = state.activeSection;
      const bounds = sectionBounds(x, z);
      activateSection(buildMapSection(x, z, bounds.box, generateMapData(x, z, bounds)));
      point = findVaultSite(state.activeSection);
    }
    if (!point) throw new Error('No clear street position for the data vault');

    state.activeSection.vaultSite = point.clone();
    state.dataVault = new THREE.Group();
    state.dataVault.position.copy(point);
    state.dataVault.visible = vaultSiteOutOfSight(point, camera.getWorldDirection(new THREE.Vector3()));
    const core = new THREE.Mesh(
      new THREE.DodecahedronGeometry(4.5),
      new THREE.MeshBasicMaterial({ color: vaultBeaconColor, wireframe: true }),
    );
    core.position.y = playerHeight + 1;
    const nucleus = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.35),
      new THREE.MeshBasicMaterial({ color: 0x301b39 }),
    );
    const band = new THREE.Mesh(new THREE.TorusGeometry(3.52, 0.083, 6, 48), glowMaterial(0xffdb76, 0.88));
    band.rotation.x = 0.93;
    nucleus.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(nucleus.geometry),
        new THREE.LineBasicMaterial({ color: 0xffe185 }),
      ),
    );
    core.add(nucleus, band);
    const beacon = createVaultBeacon();
    state.dataVault.userData = { core, beacon, shotTargets: [core, beacon.userData.shell] };
    state.dataVault.add(core, beacon);
    updateVaultBeacon(0);
    scene.add(state.dataVault);
    state.dataVault.updateMatrixWorld(true);
  }

  function fractureVault() {
    const origin = state.dataVault.position.clone();
    if (vaultBurst) disposeObjects([vaultBurst.group]);
    const implosion = state.dataVault;
    scene.remove(implosion);
    implosion.position.set(0, 0, 0);
    state.dataVault = null;

    const group = new THREE.Group();
    group.position.copy(origin);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48), glowMaterial(0xffd583, 0.9));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.16;
    const flash = new THREE.Mesh(
      new THREE.CylinderGeometry(1.8, 5, 1, 6, 1, true),
      glowMaterial(0xffe9ab, 0.8),
    );
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(60 * 3), 3);
    geometry.setAttribute('position', position);
    const shards = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: 0xffda8a,
        size: 2.6,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    shards.frustumCulled = false;
    const velocity = [];
    for (let i = 0; i < position.array.length; i += 3) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 12 + Math.random() * 47;
      velocity.push(Math.cos(angle) * speed, 14 + Math.random() * 43, Math.sin(angle) * speed);
    }
    group.add(implosion, ring, flash, shards);
    scene.add(group);
    vaultBurst = { implosion, group, ring, flash, shards, position, velocity, age: 0 };
    updateVaultBurst(0);
    audio.playVaultFracture();
    return origin;
  }

  function updateKeyPickup(step) {
    if (!state.droppedKey || state.isDead || state.syncing || state.escaped || !retryMapButton.hidden) return;
    const effect = state.droppedKey.userData;
    effect.pickupDelay = Math.max(0, effect.pickupDelay - step);
    if (effect.pickupDelay > 0) return;
    const { x, z } = state.droppedKey.position;
    if (Math.hypot(camera.position.x - x, camera.position.z - z) > keyPickupRadius) return;
    const next = arenaRoute[state.keysCollected + 1];
    if (next) expandMap(next.x, next.z);
    else beginEscape();
  }

  function takeDroppedKey() {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      beginPulse(state.droppedKey.position, 'breach');
    disposeObjects([state.droppedKey]);
    state.droppedKey = null;
    state.charge = Math.min(fullCharge, state.charge + keyBufferReward);
    clearTimeout(breachOverlayTimeout);
    breachOverlay.hidden = true;
    void breachOverlay.offsetWidth;
    breachOverlay.hidden = false;
    breachOverlayTimeout = setTimeout(() => {
      breachOverlay.hidden = true;
    }, 1150);
    audio.playPickup();
  }

  function updateVaultBurst(elapsed) {
    if (!vaultBurst) return;
    const { group, ring, flash, shards, position, velocity } = vaultBurst;
    vaultBurst.age += elapsed;
    const age = vaultBurst.age;
    const close = 1 - THREE.MathUtils.smoothstep(age, 0, 0.24);
    vaultBurst.implosion.scale.setScalar(Math.max(0.001, close));
    vaultBurst.implosion.visible = close > 0;
    vaultBurst.implosion.position.y = 4 * (1 - close);
    vaultBurst.implosion.rotation.y = age * 6;
    const progress = Math.max(0, age - 0.19) / 0.91;
    if (progress >= 1) {
      disposeObjects([group]);
      vaultBurst = null;
      return;
    }
    const fade = 1 - progress;
    ring.scale.setScalar(4 + 58 * (1 - fade ** 3));
    ring.material.opacity = 0.9 * fade ** 1.8 * (1 - close);
    flash.scale.set(0.32, 12 + 28 * progress, 0.32);
    flash.position.y = flash.scale.y / 2;
    flash.material.opacity = 0.33 * (1 - close) * fade ** 7;
    shards.material.opacity = fade * (1 - close);
    const flight = Math.max(0, age - 0.19);
    for (let i = 0; i < velocity.length; i += 3) {
      position.array[i] = velocity[i] * flight;
      position.array[i + 1] = Math.max(0.2, 6 + velocity[i + 1] * flight - 30 * flight * flight);
      position.array[i + 2] = velocity[i + 2] * flight;
    }
    position.needsUpdate = true;
  }

  function showKeyPickup() {
    const progress =
      state.keysCollected === 1
        ? 'HACK UNLOCKED · YOUR SHOTS NOW PIERCE ONE BUILDING'
        : 'KEY ' +
          state.keysCollected +
          '/' +
          arenaRoute.length +
          ' TAKEN · Hack now pierces up to ' +
          hackPenetrationDepth() +
          ' buildings per shot.';
    hud.showMessage(progress + ' · ' + sectorCues[state.keysCollected], objectiveMessageDuration);
  }

  function beginEscape() {
    const { point: site, radius } = state.extractionSite;
    if (state.hackActive) setHackActive(false);
    state.keysCollected++;
    clearBuildingHighlight();
    decryptSector(state.activeSection);
    takeDroppedKey();
    state.escapeBeam = createEscapeBeam(site, radius);
    updateEscapeBeam(state.escapeBeam, 0);
    scene.add(state.escapeBeam);
    surveillance.startExtractionPursuit();
    state.moonHeat = Math.max(state.moonHeat, 82);
    clearMoonStrike();
    state.moonStrikeProgress = 0.65;
    raiseMoonAlert();
    hud.updateChargeMeter();
    hud.showMessage(
      'ALL NINE KEYS SECURED · GRIDWIDE TRACE · REACH THE EXTRACTION BEAM',
      objectiveMessageDuration,
    );
  }

  function hitDataVault() {
    if (!state.dataVault || !retryMapButton.hidden || state.isDead || state.syncing || state.escaped) return;
    surveillance.alertEnforcersNear(state.dataVault.position);
    if (state.charge < fullCharge) {
      hud.showMessage('Vault sealed. Fill the Decrypt Buffer before you fire.');
      return;
    }
    if (camera.position.distanceToSquared(state.dataVault.position) > vaultRange * vaultRange) {
      hud.showMessage('Move closer to the vault.');
      return;
    }
    state.charge = 0;
    if (state.hackActive) setHackActive(false);
    state.droppedKey = createDroppedKey(fractureVault());
    scene.add(state.droppedKey);
    hud.updateChargeMeter();
    hud.showMessage('Vault cracked. Pick up the encryption key.', objectiveMessageDuration);
  }

  function updateEscape() {
    if (!state.escapeBeam || state.isDead || state.syncing || state.escaped) return;
    const point = state.escapeBeam.userData.site;
    if (
      Math.hypot(camera.position.x - point.x, camera.position.z - point.z) > state.escapeBeam.userData.radius
    )
      return;

    state.escaped = true;

    clearMoonStrike();
    clearBuildingHighlight();
    if (document.pointerLockElement) document.exitPointerLock();
    for (const id of ['reticle', 'controls', 'gameOver', 'info', 'chargeMeter', 'health']) {
      document.getElementById(id).style.display = 'none';
    }
    document.getElementById('message').style.opacity = '0';
    hud.arenaStatus.hidden = hud.scanOverlay.hidden = breachOverlay.hidden = true;

    audio.stopAudio();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      openingBackdrop.hidden = false;
      extraction.showExtractionReport();
      audio.playVictoryMusic();
    } else {
      extraction.startExtractionSequence(point);
    }
  }

  return {
    updateVaultBeacon,
    placeDataVault,
    updateKeyPickup,
    takeDroppedKey,
    updateVaultBurst,
    showKeyPickup,
    hitDataVault,
    updateEscape,
  };
}
