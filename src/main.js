import { bindControls } from './controls.js';
import {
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
} from './effects.js';
import { createSectorSync } from './transition.js';
import * as THREE from 'three';
import {
  sectionKey,
  sectionBounds,
  sectionDirections,
  wallHeight,
  isPointInSection,
  isOpenPosition,
} from './grid.js';
import { createCollisionIndex, buildCollisionEdges } from './collision.js';
import { createMapLoader, generateMapData } from './maps.js';
import { createSitePlanner, nearestRoadPoint } from './sites.js';
import { getSpawnRoads, rebuildRoadIndex, findPathAroundBuilding, moveTransport } from './navigation.js';
import { createAudio } from './audio.js';
import {
  movementDelta,
  drainBuffer,
  bufferPercent,
  simulationStep,
  hackBufferDrain,
  movingHackBufferDrain,
} from './player.js';
const { rebuildBuildingIndex, buildingsInBounds, raycastBuildings, isSpawnClear, checkBuildingCollisions } =
  createCollisionIndex();
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x040348);
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 10000);
camera.rotation.order = 'YXZ';
const playerHeight = 4;
const playerRadius = 0.25;
// Replaced by the off-road spawn after the first sector loads.
camera.position.set(0, playerHeight, 0);
const birdCamera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 10000);
birdCamera.rotation.order = 'YXZ';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const directionalLight = new THREE.DirectionalLight(0xffffff, Math.PI);
directionalLight.position.set(100, 100, 100);
const ambientLight = new THREE.AmbientLight(0x808080, Math.PI);

const groundGeometry = new THREE.PlaneGeometry(1, 1);
const groundMaterial = new THREE.MeshPhongMaterial({ color: 0x080808, side: THREE.DoubleSide });
const ground = new THREE.Mesh(groundGeometry, groundMaterial);
ground.rotation.x = -Math.PI / 2;

const sunGeometry = new THREE.SphereGeometry(25, 25, 25);
const sunMaterial = new THREE.MeshPhongMaterial({
  color: 0xff0000,
  emissive: 0xff0000,
  emissiveIntensity: 5,
});
const sun = new THREE.Mesh(sunGeometry, sunMaterial);
sun.position.set(0, 1000, 0);
sun.visible = false;

const fullCharge = 100;
const transportCharge = 5;
const keyBufferReward = 15;

let cars = [];
let pedestrians = [];
let neonAds = [];
let explosions = [];
let airplanes = [];
let cityBounds = new THREE.Box3();
let wallParticleSystems = [];
let walls = [];
let buildings = [];
let roads = [];
const sections = new Map();
const liveBuildings = new Map();

const chargeMeter = document.getElementById('chargeMeter');
const resourceFlashTimeouts = new WeakMap();
let charge = 0;
let displayedCharge = 0;
function updateChargeMeter() {
  const percent = bufferPercent(charge);
  const label = 'DECRYPT BUFFER ' + percent + '%';
  if (chargeMeter.textContent !== label) chargeMeter.textContent = label;
  if (percent !== displayedCharge) {
    flashResourceMeter(chargeMeter, percent > displayedCharge ? 'restored' : 'damaged');
    displayedCharge = percent;
  }
  if (dataVault) {
    const armed = charge >= fullCharge;
    const { core, beacon } = dataVault.userData;
    const color = armed ? vaultReadyColor : vaultBeaconColor;
    core.material.color.setHex(color);
    beacon.userData.shell.material.color.setHex(color);
    beacon.userData.base.material.color.setHex(color);
    beacon.userData.sweeps.forEach((sweep) => sweep.material.color.setHex(color));
  }
}

let playerHealth = 100;
let isDead = false;
let syncing = false;
let huntingPedestrians = 0;
let sightedEnforcers = 0;
const pedestrianElevation = 2.25;
const carElevation = 0.0;
const healthDisplay = document.getElementById('health');

const carGeometry = new THREE.BoxGeometry(9, 4.5, 3);
carGeometry.translate(0, 4.5 / 2, 0);

const pedTorsoGeometry = new THREE.CylinderGeometry(0.6, 0.8, 2.5, 8);
pedTorsoGeometry.translate(0, 1.25, 0);
const pedHeadGeometry = new THREE.SphereGeometry(0.5, 12, 12);
const pedArmUpperGeometry = new THREE.CylinderGeometry(0.25, 0.25, 1.25, 8);
const pedArmLowerGeometry = new THREE.CylinderGeometry(0.2, 0.2, 1.25, 8);
const pedLegUpperGeometry = new THREE.CylinderGeometry(0.35, 0.35, 1.5, 8);
const pedLegLowerGeometry = new THREE.CylinderGeometry(0.3, 0.3, 1.5, 8);
const pedEyeGeometry = new THREE.SphereGeometry(0.1, 8, 8);

const cyberpunkColors = [0xff0066, 0x00ffcc, 0x6600ff, 0xff6600, 0x00ff00];
const { loadMapSection, buildMapSection } = createMapLoader({
  disposeObjects,
  cyberpunkColors,
  useGeneratedMap: location.protocol === 'file:',
});
const wallParticleColor = 0xffff99;

const airplaneGeometry = new THREE.BoxGeometry(4, 2, 10);
const airplaneMaterial = new THREE.MeshPhongMaterial({
  color: 0xff00ff,
  emissive: 0xff00ff,
  emissiveIntensity: 0.9,
});

const corporations = [
  { name: 'Veyrspan Data', color: 0x799aff },
  { name: 'Nullglass Exchange', color: 0xff78d3 },
  { name: 'Cindervane Logic', color: 0x84df93 },
  { name: 'Sablevector Relay', color: 0x8ce3ff },
  { name: 'Korrivex Transit', color: 0xa4a6f7 },
  { name: 'Nacreline Storage', color: 0xe5f2ff },
  { name: 'Duskframe Works', color: 0xdb96bc },
  { name: 'Virelock Security', color: 0x75c0ec },
  { name: 'Vespercoil Networks', color: 0xc3e89c },
];

const playerShotRange = 1000;
const playerLaserOriginX = 0;
const playerLaserOriginY = -0.5;
const playerLaserOriginZ = -1;

const pedLaserOriginX = 0.7;
const pedLaserOriginY = 1.5;
const pedLaserOriginZ = 0;

const moveSpeed = 1.0;
const numCars = 32;
const transportSupplyInterval = 2.5;
const transportLowWatermark = 4;
const transportRefillTarget = 6;
let transportSupplyTimer = transportSupplyInterval;
const numAirplanes = 9;
const carSpeed = 1.0;
const airplaneSpeed = 0.3;
const airplaneAltitude = 300;
const patrolAltitude = 88;
const skimmerPatrolSpeed = 30;
const skimmerPursuitSpeed = 48;
const skimmerFollowDistance = 40;
const extractionSkimmerCount = 3;
const patrolScanRadius = 138;
const patrolAlertRadius = 180;
const patrolRadioRadius = 145;
const patrolScanInterval = 0.15;
const patrolAcquireTime = 0.45;
const patrolLoseTime = 0.75;
const patrolLinkedLoseTime = 1.2;
const patrolReacquireDelay = 3;
const patrolLinkLimit = 6;
const patrolSweepColor = 0x965eff;
const patrolTraceColor = 0xe69aff;
const enforcerTraceColor = 0xffc078;
const pedestrianSpeed = 0.22;
const angryPedestrianSpeed = 0.4;
const pedestrianAlertDistance = 120;
const enforcerSpotDistance = 38;
const enforcerSightInterval = 0.2;
const enforcerTrailTime = 6;
const enforcerSearchTime = 4;
const extractionSteeringInterval = 0.15;
const pedestrianShootingInterval = 60;
const pedestrianShootingRange = 120;
const enableWallAnimation = true;
const wallParticleDensity = 4;

function spawnNeonAdsByBuildings(section) {
  if (!section.vaultSite || section.holoAds.length > 0) return;
  const rooftops = section.buildings
    .map((building) => {
      const box = building.userData.box;
      const center = box.getCenter(new THREE.Vector3());
      const distance = Math.hypot(center.x - section.vaultSite.x, center.z - section.vaultSite.z);
      return { box, center, distance };
    })
    .sort((a, b) => a.distance - b.distance);
  const { name, color } = section.corporation;
  // Spread signs across the sector instead of clustering all of them near the vault.
  const local = rooftops.slice(0, 6);
  const remaining = rooftops.slice(6);
  const spacing = Math.max(1, Math.floor(remaining.length / 8));
  const selected = local.concat(remaining.filter((_, index) => index % spacing === 0).slice(0, 8));
  if (selected.length === 0) return;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = 'rgba(90, 102, 145, .14)';
  context.fillRect(28, 36, 968, 184);
  context.shadowColor = '#fff';
  context.shadowBlur = 21;
  context.fillStyle = 'rgba(255, 255, 255, .86)';
  context.fillRect(22, 36, 980, 3);
  context.fillRect(22, 217, 980, 3);
  context.fillRect(22, 52, 9, 152);
  context.fillRect(993, 52, 9, 152);
  context.shadowBlur = 0;
  context.fillStyle = 'rgba(255, 255, 255, .095)';
  for (let y = 44; y < 216; y += 9) context.fillRect(35, y, 954, 2);
  context.font = '700 79px monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.shadowBlur = 32;
  context.fillStyle = 'rgba(255, 255, 255, .65)';
  context.fillText(name.toUpperCase(), canvas.width / 2, canvas.height / 2, 912);
  context.shadowBlur = 8;
  context.fillStyle = '#fff';
  context.fillText(name.toUpperCase(), canvas.width / 2, canvas.height / 2, 912);
  section.holoTexture = new THREE.CanvasTexture(canvas);
  section.holoTexture.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.PlaneGeometry(1, 1);
  for (const { box, center } of selected) {
    const size = box.getSize(new THREE.Vector3());
    const width = Math.max(38, Math.min(90, size.x * 0.75));
    const sign = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({
      color,
      map: section.holoTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const front = new THREE.Mesh(geometry, material);
    const back = new THREE.Mesh(geometry, material);
    front.scale.set(width, width / 4, 1);
    back.scale.copy(front.scale);
    front.position.z = 0.05;
    back.position.z = -0.05;
    back.rotation.y = Math.PI;
    sign.add(front, back);
    sign.position.set(center.x, box.max.y + width / 8 + 5, center.z);
    sign.rotation.y = Math.random() * Math.PI * 2;
    sign.userData = { material, restY: sign.position.y, phase: Math.random() * Math.PI * 2 };
    section.group.add(sign);
    section.holoAds.push(sign);
    neonAds.push(sign);
  }
}

let activeSection;
let sceneLoaded = false;
let gameplayReady = false;
const arenaRoute = [
  { x: 0, z: 0 },
  { x: 0, z: -1 },
  { x: -1, z: -1 },
  { x: -1, z: 0 },
  { x: -1, z: 1 },
  { x: 0, z: 1 },
  { x: 1, z: 1 },
  { x: 1, z: 0 },
  { x: 1, z: -1 },
];
const sectorCues = [
  'Nine encryption keys. One way out. Open Scan to find the first vault.',
  'Watchdogs online. Break their trace around a corner.',
  'Skimmer online. Stay out of the violet sweep or it will relay your position to Watchdogs.',
  'Supervisor online. On lock, sprint out of the red ring.',
  'Skimmer closing on the vault. Spend buffer on Hack and breach transports to top it back up.',
  'Open Scan and follow the teal dashes through ICE. Ground traces carry across.',
  'Vault approach under sweep. Crack it in a gap, then move in for the key.',
  'Supervisor Heat rising. Keep moving between locks and use cover to break traces.',
  'Last vault. Crack it, grab the key, then get ready to run.',
];
const skimmerUnlockKeys = 2;
const supervisorUnlockKeys = 3;
const vaultRange = 100;
const vaultReadyColor = 0xffed80;
const escapeRadius = 15;
const extractionBurstTime = 0.25;
const extractionDepartureTime = 0.76;
const extractionStrikeRadius = 38;
const arenaStatus = document.getElementById('arenaStatus');
const arenaObjective = document.getElementById('arenaObjective');
const hackStatus = document.getElementById('hackStatus');
const moonStatus = document.getElementById('moonStatus');
const supervisorLockAlert = document.getElementById('supervisorLockAlert');
const patrolStatus = document.getElementById('patrolStatus');
const enforcerStatus = document.getElementById('enforcerStatus');
const scanOverlay = document.getElementById('scanOverlay');
const scanHeading = document.getElementById('scanHeading');
const scanTarget = document.getElementById('scanTarget');
const scanSectors = document.getElementById('scanSectors');
let scanPassages;
const { blocksObjectiveSite, siteClear, streetObjective, findOffRoadSpawn } = createSitePlanner({
  playerRadius,
  playerHeight,
  escapeRadius,
  buildingsInBounds,
  checkBuildingCollisions,
});
let keysCollected = 0;
let dataVault = null;
let droppedKey = null;
let extractionSite;
let escapeBeam = null;
let extractionSweepTimer = 0;
let escaped = false;
let extractionSequence = null;
let moonHeat = 0;
let moonStrikeProgress = 0;
let moonAttack = null;
let firstMoonLock = true;
let moonRing;
let moonBlast;
let messageTimeout;
const openingStageDuration = 3000;
const interceptionDuration = 5000;
const objectiveMessageDuration = 12000;
const interceptionHints = [
  'Crack open a data transport for 5% Decrypt Buffer and 2% Link Integrity.',
  'Work the curb. Traffic hits cost Link Integrity.',
  'Roads gone quiet? Replacement transports enter when supply runs low.',
  'Open Scan for the active vault. Follow the teal dashes through open ICE.',
  'Full buffer. Move closer to the amber vault and fire. The crack spends the whole buffer and drops a key.',
  'Pick up the encryption key to restore 15% Decrypt Buffer. The first eight keys each open a sector.',
  'The first key unlocks Hack. Each later key lets your shots pierce one more building. ICE and vaults stop fire.',
  'Hack drains 1% buffer per second, or 2% on the move. Breach transports to refill it.',
  'Hear the violet sweep ring? You’re inside the cone. Get out or get under cover.',
  'Exit the cone or break sight with the skimmer and its violet-marked relays. Taking out the relays drops the trace faster.',
  'Break sight, then turn again. Watchdogs check where they last saw you and the exits nearby.',
  'Vault hits, firefights, and Hack draw nearby Watchdogs. Their trace carries across sectors.',
  'The Supervisor comes online in Sector 4. On lock, sprint out of the red ring before the beam hits.',
  'Nine keys light the extraction beam. Every Watchdog and skimmer comes for you. Keep moving.',
];
const openingBackdrop = document.getElementById('openingBackdrop');
const introDiv = document.getElementById('intro');
const interceptHint = document.getElementById('interceptHint');
const retryMapButton = document.getElementById('retry-map');
const breachOverlay = document.getElementById('breachOverlay');
const extractionReport = document.getElementById('extractionReport');
const extractionFlash = document.getElementById('extractionFlash');
const mapAttribution = document.getElementById('mapAttribution');
let hintIndex = Math.floor(Math.random() * interceptionHints.length);
let breachOverlayTimeout;
let vaultBurst;
let decryptionWave;
const buildingsWithHackedMesh = new Set();

function startLoadingDots(container, label) {
  let dots = 3;
  container.innerText = label + '...';
  return setInterval(() => {
    dots = (dots % 3) + 1;
    container.innerText = label + '.'.repeat(dots);
  }, 500);
}

function offerMapRetry(retry) {
  if (document.pointerLockElement) document.exitPointerLock();
  retryMapButton.hidden = false;
  retryMapButton.onclick = (event) => {
    event.stopPropagation();
    retryMapButton.hidden = true;
    retryMapButton.onclick = null;
    return retry();
  };
}

function disposeObjects(objects) {
  const geometries = new Set();
  const materials = new Set();
  for (const object of objects) {
    if (object.parent) object.parent.remove(object);
    object.traverse((child) => {
      if (child.geometry && child.geometry !== carGeometry && child.geometry !== airplaneGeometry) {
        geometries.add(child.geometry);
      }
      if (child.material && child.material !== wallMaterial && child.material !== airplaneMaterial) {
        materials.add(child.material);
      }
    });
  }
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

function addParticleSystemToWall(wall, direction) {
  if (!enableWallAnimation) return;
  const spacing = 5;
  const particleCountBase =
    direction === 'x'
      ? Math.floor(wall.geometry.parameters.width / spacing)
      : Math.floor(wall.geometry.parameters.depth / spacing);
  const particleCount = Math.max(0, Math.floor(particleCountBase * wallParticleDensity * 1));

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
    transparent: false,
  });

  const particleSystem = new THREE.Points(geometry, material);
  particleSystem.userData = { speeds, baseYs, direction, wall: wall };
  scene.add(particleSystem);
  wallParticleSystems.push(particleSystem);
}

const wallThickness = 5;
const wallBuffer = 10;
const wallMaterial = new THREE.MeshBasicMaterial({ visible: false });

function appendGroundStrip(positions, x, z, endX, endZ, width, y) {
  const length = Math.hypot(endX - x, endZ - z);
  if (length === 0) return;
  const dx = (((endZ - z) / length) * width) / 2;
  const dz = (((x - endX) / length) * width) / 2;
  positions.push(
    x + dx,
    y,
    z + dz,
    x - dx,
    y,
    z - dz,
    endX + dx,
    y,
    endZ + dz,
    endX + dx,
    y,
    endZ + dz,
    x - dx,
    y,
    z - dz,
    endX - dx,
    y,
    endZ - dz,
  );
}

function groundOverlay(positions, color, depthTest = true) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  return new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      depthTest,
      depthWrite: false,
    }),
  );
}

function appendOpenPassage(positions, box, offset) {
  if (offset.z > 0) {
    for (let x = box.min.x; x < box.max.x; x += 50) {
      appendGroundStrip(positions, x, box.max.z, Math.min(x + 34, box.max.x), box.max.z, 8, 0.2);
    }
  } else if (offset.x > 0) {
    for (let z = box.min.z; z < box.max.z; z += 50) {
      appendGroundStrip(positions, box.min.x, z, box.min.x, Math.min(z + 34, box.max.z), 8, 0.2);
    }
  }
}

function rebuildSectionWalls() {
  disposeObjects([...walls, ...wallParticleSystems]);
  if (scanPassages) disposeObjects([scanPassages]);
  scanPassages = null;
  walls = [];
  wallParticleSystems = [];
  const passages = [];

  cityBounds.makeEmpty();
  for (const section of sections.values()) {
    const { box, x, z } = section;
    cityBounds.union(box);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    for (const [direction, offset] of Object.entries(sectionDirections)) {
      if (sections.has(sectionKey(x + offset.x, z + offset.z))) {
        appendOpenPassage(passages, box, offset);
        continue;
      }

      const alongX = offset.z !== 0;
      const geometry = new THREE.BoxGeometry(
        alongX ? size.x + wallBuffer * 2 : wallThickness,
        wallHeight,
        alongX ? wallThickness : size.z + wallBuffer * 2,
      );
      const wall = new THREE.Mesh(geometry, wallMaterial);
      wall.position.set(
        center.x - offset.x * (size.x / 2 + wallBuffer + wallThickness / 2),
        wallHeight / 2,
        center.z + offset.z * (size.z / 2 + wallBuffer + wallThickness / 2),
      );
      const wallBox = new THREE.Box3().setFromObject(wall);
      wall.userData = {
        isWall: true,
        direction,
        section,
        box: wallBox,
        collisionEdges: buildCollisionEdges([
          { x: wallBox.min.x, z: wallBox.min.z },
          { x: wallBox.max.x, z: wallBox.min.z },
          { x: wallBox.max.x, z: wallBox.max.z },
          { x: wallBox.min.x, z: wallBox.max.z },
        ]),
      };
      scene.add(wall);
      walls.push(wall);
      addParticleSystemToWall(wall, alongX ? 'x' : 'z');
    }
  }

  if (passages.length > 0) {
    scanPassages = groundOverlay(passages, 0x4affc4, false);
    scanPassages.visible = false;
    scanPassages.renderOrder = 1;
    scanPassages.material.transparent = true;
    scene.add(scanPassages);
  }

  const center = cityBounds.getCenter(new THREE.Vector3());
  const size = cityBounds.getSize(new THREE.Vector3());
  const margin = 2 * (wallBuffer + wallThickness);
  ground.position.set(center.x, 0, center.z);
  ground.scale.set(size.x + margin, size.z + margin, 1);

  const residentSections = Array.from(sections.values());
  buildings = [...new Set(residentSections.flatMap((section) => section.buildings)), ...walls];
  roads = residentSections.flatMap((section) => section.roads);
  rebuildBuildingIndex(buildings);
}

function retainSectionBuildings(section) {
  section.buildings = section.buildings.map((building) => {
    const { wayId } = building.userData;
    if (wayId === undefined) return building;
    let retained = liveBuildings.get(wayId);
    if (retained) {
      disposeObjects([building]);
    } else {
      retained = { mesh: building, references: 0 };
      liveBuildings.set(wayId, retained);
      scene.add(building);
    }
    retained.references++;
    return retained.mesh;
  });
}

function releaseSection(section) {
  const removed = [section.group];
  removeHackedBuildingMesh(section);
  neonAds = neonAds.filter((ad) => !section.holoAds.includes(ad));
  section.holoTexture?.dispose();
  section.scanLabel.remove();
  for (const building of section.buildings) {
    const { wayId } = building.userData;
    if (wayId === undefined) continue;
    const retained = liveBuildings.get(wayId);
    if (--retained.references === 0) {
      liveBuildings.delete(wayId);
      removed.push(building);
    }
  }
  if (section.buildings.some((building) => highlightedBuildings.has(building))) clearBuildingHighlight();
  disposeObjects(removed);
}

function activateSection(section) {
  if (extractionSite?.point) {
    // Keep the original spawn clear when another sector includes overlapping geometry.
    section.buildings = section.buildings.filter((building) => {
      if (!blocksObjectiveSite(building, extractionSite.point, extractionSite.radius)) return true;
      disposeObjects([building]);
      return false;
    });
  }
  retainSectionBuildings(section);
  const sectionId = sectionKey(section.x, section.z);
  const replaced = sections.get(sectionId);
  if (replaced) releaseSection(replaced);
  const routeIndex = arenaRoute.findIndex((tile) => tile.x === section.x && tile.z === section.z);
  section.routeIndex = routeIndex;
  section.corporation = corporations[routeIndex];
  section.holoAds = [];
  section.scanLabel = document.createElement('div');
  section.scanLabel.className = 'scanSectorLabel';
  section.scanLabel.textContent = section.corporation.name;
  scanSectors.appendChild(section.scanLabel);
  sections.set(sectionId, section);
  scene.add(section.group);
  for (const [key, previous] of sections) {
    if (Math.abs(previous.x) > 1 || Math.abs(previous.z) > 1) {
      releaseSection(previous);
      sections.delete(key);
    }
  }
  activeSection = section;
  mapAttribution.hidden = ![...sections.values()].some((tile) => tile.fromOpenStreetMap);
  rebuildSectionWalls();

  section.spawnRoads = getSpawnRoads(section);
  if (section.spawnRoads.length === 0) {
    // A route inside the section keeps the breach objective available without mapped roads.
    const { min, max } = section.box;
    const insetX = (max.x - min.x) / 4;
    const insetZ = (max.z - min.z) / 4;
    const route = {
      points: [
        new THREE.Vector3(min.x + insetX, 0, min.z + insetZ),
        new THREE.Vector3(max.x - insetX, 0, min.z + insetZ),
        new THREE.Vector3(max.x - insetX, 0, max.z - insetZ),
        new THREE.Vector3(min.x + insetX, 0, max.z - insetZ),
        new THREE.Vector3(min.x + insetX, 0, min.z + insetZ),
      ],
    };
    section.roads.push(route);
    roads.push(route);
    section.spawnRoads = getSpawnRoads(section);
  }
  rebuildRoadIndex(roads);
}

function spawnSectionTraffic(section) {
  transportSupplyTimer = transportSupplyInterval;
  spawnCars(section);
  if (activeSection.routeIndex > 0) spawnPedestrians(section);
  spawnNeonAdsByBuildings(section);
  if (isPatrolSector()) spawnAirplanes(section);
  updateChargeMeter();
}

function showOpeningStage(stage, text) {
  introDiv.dataset.stage = stage;
  introDiv.textContent = text;
  introDiv.hidden = false;
}

function nextInterceptHint() {
  interceptHint.textContent = interceptionHints[hintIndex];
  hintIndex = (hintIndex + 1) % interceptionHints.length;
}

function startInterceptHints() {
  nextInterceptHint();
  interceptHint.hidden = false;
  return setInterval(nextInterceptHint, interceptionDuration);
}

function stopInterceptHints(timer) {
  clearInterval(timer);
  interceptHint.hidden = true;
}

function waitForOpeningStage(duration = openingStageDuration) {
  return new Promise((resolve) => setTimeout(resolve, duration));
}

function requestInitialSector() {
  const start = arenaRoute[0];
  const request = { settled: false };
  request.result = loadMapSection(start.x, start.z)
    .then(
      (section) => ({ section }),
      (error) => ({ error }),
    )
    .finally(() => {
      request.settled = true;
    });
  return request;
}

async function playOpening() {
  showOpeningStage('studio', 'X3QT');
  const request = requestInitialSector();
  await waitForOpeningStage();
  showOpeningStage('title', 'CYB3SC4P3');
  await waitForOpeningStage();
  await loadInitialSection(request);
}

async function loadInitialSection(request = requestInitialSector()) {
  showOpeningStage('connection', 'INTERCEPTING CONNECTION...');
  const hints = startInterceptHints();
  const interceptDots = startLoadingDots(introDiv, 'INTERCEPTING CONNECTION');
  await waitForOpeningStage(interceptionDuration);
  clearInterval(interceptDots);

  let syncDots;
  if (!request.settled) {
    showOpeningStage('sync', 'SYNCING SECTOR GRID...');
    syncDots = startLoadingDots(introDiv, 'SYNCING SECTOR GRID');
  }
  const { section, error } = await request.result;
  stopInterceptHints(hints);
  if (syncDots !== undefined) clearInterval(syncDots);
  if (!section) {
    console.error('Failed to load initial map section:', error);
    showOpeningStage('error', 'SECTOR SYNC FAILED');
    offerMapRetry(loadInitialSection);
    return;
  }

  try {
    let origin = section;
    activateSection(origin);
    extractionSite = findOffRoadSpawn(origin);
    if (!extractionSite) {
      const start = arenaRoute[0];
      const bounds = sectionBounds(start.x, start.z);
      origin = buildMapSection(start.x, start.z, bounds.box, generateMapData(start.x, start.z, bounds));
      activateSection(origin);
      extractionSite = findOffRoadSpawn(origin);
    }
    if (!extractionSite) {
      showOpeningStage('error', 'NO SAFE JACK-IN POINT');
      offerMapRetry(loadInitialSection);
      return;
    }
    camera.position.copy(extractionSite.point);
    camera.position.y = playerHeight;
    placeDataVault();
    spawnSectionTraffic(activeSection);
    scene.add(directionalLight, ambientLight, ground, sun);
    sceneLoaded = true;
    startGameplay();
  } catch (error) {
    console.error('Failed to set up initial sector', error);
    if (dataVault) disposeObjects([dataVault]);
    dataVault = null;
    disposeObjects(cars);
    cars = [];
    extractionSite = null;
    showOpeningStage('error', 'SECTOR SYNC FAILED');
    offerMapRetry(loadInitialSection);
  }
}

function startGameplay() {
  openingBackdrop.hidden = true;
  introDiv.hidden = true;
  interceptHint.hidden = true;
  gameplayReady = true;
  arenaStatus.hidden = false;
  if (showDesktopHints) document.getElementById('info').style.display = 'block';
  if (hasTouchControls) document.getElementById('controls').style.display = 'block';
  chargeMeter.style.display = 'block';
  healthDisplay.style.display = 'block';
  updateReticleVisibility();
  showMessage(sectorCues[0], objectiveMessageDuration);
}

const noiseTexture = document.createElement('canvas');
noiseTexture.width = 100;
noiseTexture.height = 100;
const ctx = noiseTexture.getContext('2d');
const imageData = ctx.createImageData(100, 100);
for (let i = 0; i < imageData.data.length; i += 4) {
  const value = Math.random() * 255;
  imageData.data[i] = value;
  imageData.data[i + 1] = value;
  imageData.data[i + 2] = value;
  imageData.data[i + 3] = 255;
}
ctx.putImageData(imageData, 0, 0);

function showNoiseOverlay() {
  const noiseOverlay = document.getElementById('noiseOverlay');
  noiseOverlay.width = window.innerWidth;
  noiseOverlay.height = window.innerHeight;
  const overlayCtx = noiseOverlay.getContext('2d');
  const imageData = overlayCtx.createImageData(noiseOverlay.width, noiseOverlay.height);
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    const value = Math.random() * 255;
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  overlayCtx.putImageData(imageData, 0, 0);
  noiseOverlay.style.display = 'block';
  noiseOverlay.style.opacity = '0.5';
}

function spawnCars(section) {
  if (activeSection.routeIndex === 0 && section.vaultSite && spawnOpeningTransports(section)) return;
  for (const { road, indices } of section.spawnRoads.slice(0, numCars)) {
    const distantIndices = indices.filter(
      (index) => road.points[index].distanceToSquared(camera.position) > 900,
    );
    const candidates = distantIndices.length ? distantIndices : indices;
    const currentIndex = candidates[Math.floor(Math.random() * candidates.length)];
    spawnCarOnRoad(road, currentIndex);
  }
}

function spawnOpeningTransports({ box, spawnRoads, vaultSite }) {
  const start = camera.position;
  const dx = vaultSite.x - start.x;
  const dz = vaultSite.z - start.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared === 0) return false;

  const routeBands = [[], [], []];
  for (const { road, indices } of spawnRoads) {
    for (const index of indices) {
      const point = road.points[index].clone().lerp(road.points[index + 1], 0.5);
      if (!isPointInSection(point, box) || point.distanceToSquared(start) < 35 ** 2) continue;
      const x = point.x - start.x;
      const z = point.z - start.z;
      const along = Math.max(0, Math.min(1, (x * dx + z * dz) / lengthSquared));
      const distance = (x - dx * along) ** 2 + (z - dz * along) ** 2;
      routeBands[Math.min(2, Math.floor(along * 3))].push({ road, index, point, distance });
    }
  }
  for (const band of routeBands) {
    band.sort((a, b) => a.distance - b.distance);
    const target = Math.min(numCars, cars.length + Math.ceil(numCars / routeBands.length));
    for (const { road, index, point } of band) {
      if (cars.length >= target) break;
      if (cars.some((car) => car.position.distanceToSquared(point) < 18 ** 2) || !siteClear(point, 2.5))
        continue;
      spawnCarOnRoad(road, index, point);
    }
  }
  return cars.length > 0;
}

function spawnCarOnRoad(road, currentIndex, startPos = road.points[currentIndex]) {
  const carMaterial = new THREE.MeshPhongMaterial({
    color: 0x0a0a1a,
    emissive: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
    emissiveIntensity: 1.5,
  });
  const car = new THREE.Mesh(carGeometry, carMaterial);
  car.position.set(startPos.x, carElevation, startPos.z);
  const speed = carSpeed + Math.random() * 0.5;
  car.userData = {
    type: 'car',
    road,
    currentIndex,
    dir: startPos === road.points[currentIndex] && currentIndex > 0 && Math.random() < 0.5 ? -1 : 1,
    speed,
    baseSpeed: speed,
    bounceVelocity: new THREE.Vector3(),
  };
  const target = road.points[currentIndex + car.userData.dir];
  const moveDir = new THREE.Vector3().subVectors(target, car.position);
  car.rotation.y = Math.atan2(moveDir.x, moveDir.z) + Math.PI / 2;
  cars.push(car);
  scene.add(car);
}

function updateTransportSupply(step) {
  transportSupplyTimer -= step;
  if (transportSupplyTimer > 0) return;
  transportSupplyTimer = transportSupplyInterval;

  const { box, spawnRoads } = activeSection;
  const available = (car) => isPointInSection(car.position, box) && siteClear(car.position, 0);
  const remaining = cars.filter(available).length;
  if (remaining >= transportLowWatermark) return;

  const playerPosition = camera.position;
  const candidates = [];
  for (const { road, indices } of spawnRoads) {
    for (const index of indices) {
      const start = road.points[index];
      const midpoint = start.clone().lerp(road.points[index + 1], 0.5);
      for (const point of [start, midpoint]) {
        if (!isPointInSection(point, box)) continue;
        const distance = point.distanceToSquared(playerPosition);
        if (distance < 30 ** 2 || !siteClear(point, 2.5)) continue;
        candidates.push({ road, index, point, distance });
      }
    }
  }
  // Prefer arrivals a short way up the road, outside the player's immediate space.
  candidates.sort((a, b) => (a.distance < 90 ** 2) - (b.distance < 90 ** 2) || a.distance - b.distance);

  const distantTraffic = cars.filter(
    (car) => car.position.distanceToSquared(playerPosition) > 300 ** 2 && !available(car),
  );
  let needed = transportRefillTarget - remaining;
  for (const { road, index, point } of candidates) {
    if (cars.some((car) => car.position.distanceToSquared(point) < 18 ** 2)) continue;
    if (cars.length >= numCars) {
      const departing = distantTraffic.pop();
      if (!departing) break;
      disposeObjects([departing]);
      cars.splice(cars.indexOf(departing), 1);
    }
    spawnCarOnRoad(road, index, point);
    if (--needed === 0) break;
  }
}

function findIntroEnforcerSite(section) {
  if (!section) return null;
  const origin = camera.position;
  return streetObjective(section.roads, section.box, origin, 4, (point) => {
    const direction = new THREE.Vector3(
      point.x - origin.x,
      pedestrianElevation + 1 - origin.y,
      point.z - origin.z,
    );
    const distance = direction.length();
    if (distance < 35 || distance > pedestrianAlertDistance) return false;
    const hits = raycastBuildings(new THREE.Raycaster(origin, direction.divideScalar(distance), 0, distance));
    return (
      hits.length > 0 && !hits[0].object.userData.isWall && hits.every((hit) => hit.object === hits[0].object)
    );
  });
}

function spawnPedestrians(section) {
  const { spawnRoads, box } = section;
  if (spawnRoads.length === 0) return;
  const enforcerCount = Math.min(18 + activeSection.routeIndex * 2, 4 + activeSection.routeIndex * 4);
  const entrySector = sections.get(sectionKey(arenaRoute[0].x, arenaRoute[0].z));
  const introSite =
    activeSection.routeIndex === 1
      ? (findIntroEnforcerSite(section) ?? findIntroEnforcerSite(entrySector))
      : null;
  let spawned = 0;
  for (let attempt = 0; attempt < enforcerCount * 4 && spawned < enforcerCount; attempt++) {
    const { road, indices } = spawnRoads[Math.floor(Math.random() * spawnRoads.length)];
    const index = indices[Math.floor(Math.random() * indices.length)];
    const start = road.points[index];
    const end = road.points[index + 1];
    const segment = new THREE.Vector3().subVectors(end, start).normalize();
    const side = Math.random() < 0.5 ? -1 : 1;
    const offset = new THREE.Vector3(-segment.z, 0, segment.x).multiplyScalar(side);
    const currentPos = start.clone().lerp(end, Math.random()).addScaledVector(offset, 5);
    const intro = attempt === 0 && introSite;
    if (intro) currentPos.copy(introSite);
    currentPos.y = pedestrianElevation;
    let steps = 0;
    while (!isSpawnClear(currentPos) && steps < 20) {
      currentPos.addScaledVector(offset, 2);
      steps++;
    }
    if ((!isPointInSection(currentPos, box) && !intro) || !isSpawnClear(currentPos)) continue;

    const bodyColors = [0x111133, 0x222244, 0x333355, 0x112233];
    const headColors = [0xffcc99, 0xffaa77, 0xffddaa];
    const chosenBodyColor = bodyColors[Math.floor(Math.random() * bodyColors.length)];
    const chosenHeadColor = headColors[Math.floor(Math.random() * headColors.length)];

    const pedMat = new THREE.MeshPhongMaterial({
      color: chosenBodyColor,
      emissive: 0x222255,
      emissiveIntensity: 0.8,
    });
    const torso = new THREE.Mesh(pedTorsoGeometry.clone(), pedMat);
    torso.position.set(currentPos.x, pedestrianElevation, currentPos.z);
    torso.userData = {
      type: 'pedestrian',
      dir: new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize(),
      speed: pedestrianSpeed,
      walkCycle: 0,
      pursuit: null,
      sightTimer: Math.random() * enforcerSightInterval,
      shootTimer: 0,
      radius: 1.5,
      bounceVelocity: new THREE.Vector3(),
      stuckTimer: 0,
      lastPosition: currentPos.clone(),
    };

    const headMat = new THREE.MeshPhongMaterial({ color: chosenHeadColor });
    const head = new THREE.Mesh(pedHeadGeometry.clone(), headMat);
    head.position.set(0, 2.5, 0);
    torso.add(head);

    const eyeMat = new THREE.MeshBasicMaterial({
      color: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
      transparent: true,
      opacity: 0.7,
    });
    const leftEye = new THREE.Mesh(pedEyeGeometry.clone(), eyeMat);
    leftEye.position.set(0.15, 0.25, 0.3);
    head.add(leftEye);
    const rightEye = new THREE.Mesh(pedEyeGeometry.clone(), eyeMat);
    rightEye.position.set(-0.15, 0.25, 0.3);
    head.add(rightEye);

    const armMat = new THREE.MeshPhongMaterial({ color: chosenBodyColor });
    const leftUpperArm = new THREE.Mesh(pedArmUpperGeometry.clone(), armMat);
    leftUpperArm.position.set(0.7, 1.25, 0);
    leftUpperArm.userData = { isArm: true, isLeft: true };
    torso.add(leftUpperArm);
    const leftLowerArm = new THREE.Mesh(pedArmLowerGeometry.clone(), armMat);
    leftLowerArm.position.set(0, -1.25, 0);
    leftUpperArm.add(leftLowerArm);

    const rightUpperArm = new THREE.Mesh(pedArmUpperGeometry.clone(), armMat);
    rightUpperArm.position.set(-0.7, 1.25, 0);
    rightUpperArm.userData = { isArm: true, isLeft: false };
    torso.add(rightUpperArm);
    const rightLowerArm = new THREE.Mesh(pedArmLowerGeometry.clone(), armMat);
    rightLowerArm.position.set(0, -1.25, 0);
    rightUpperArm.add(rightLowerArm);

    const legMat = new THREE.MeshPhongMaterial({ color: chosenBodyColor });
    const torsoBottomY = -0.5;
    const upperLegHeight = 1;
    const lowerLegHeight = 1;

    const leftUpperLeg = new THREE.Mesh(pedLegUpperGeometry.clone(), legMat);
    leftUpperLeg.position.set(0.35, torsoBottomY, 0);
    leftUpperLeg.userData = { isLeg: true, isLeft: true };
    torso.add(leftUpperLeg);
    const leftLowerLeg = new THREE.Mesh(pedLegLowerGeometry.clone(), legMat);
    leftLowerLeg.position.set(0, -(upperLegHeight / 2) - lowerLegHeight / 2, 0);
    leftUpperLeg.add(leftLowerLeg);

    const rightUpperLeg = new THREE.Mesh(pedLegUpperGeometry.clone(), legMat);
    rightUpperLeg.position.set(-0.35, torsoBottomY, 0);
    rightUpperLeg.userData = { isLeg: true, isLeft: false };
    torso.add(rightUpperLeg);
    const rightLowerLeg = new THREE.Mesh(pedLegLowerGeometry.clone(), legMat);
    rightLowerLeg.position.set(0, -(upperLegHeight / 2) - lowerLegHeight / 2, 0);
    rightUpperLeg.add(rightLowerLeg);

    const augmentationGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const augmentationMat = new THREE.MeshBasicMaterial({
      color: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
      transparent: true,
      opacity: 0.7,
    });
    const augmentation1 = new THREE.Mesh(augmentationGeo, augmentationMat);
    augmentation1.position.set(0.3, 2.5, 0.3);
    torso.add(augmentation1);
    const augmentation2 = new THREE.Mesh(augmentationGeo, augmentationMat);
    augmentation2.position.set(-0.3, 2.5, -0.3);
    torso.add(augmentation2);

    pedestrians.push(torso);
    scene.add(torso);
    spawned++;
  }
}

function spawnAirplanes(section) {
  const carryingPatrol = airplanes[0]?.userData.surveillance;
  if (carryingPatrol) {
    carryingPatrol.route = patrolRoute(section);
    carryingPatrol.waypoint = 0;
  } else if (isPatrolSector()) {
    spawnSurveillancePatrol(patrolRoute(section));
  }
  if (activeSection.routeIndex < 4) return;
  for (let i = airplanes.length; i < numAirplanes; i++) {
    const airplane = new THREE.Mesh(airplaneGeometry, airplaneMaterial);
    airplane.position.set(
      cityBounds.min.x + Math.random() * (cityBounds.max.x - cityBounds.min.x),
      airplaneAltitude,
      cityBounds.min.z + Math.random() * (cityBounds.max.z - cityBounds.min.z),
    );
    airplane.rotation.y = Math.random() * Math.PI * 2;
    airplane.userData = {
      type: 'airplane',
      speed: airplaneSpeed + Math.random(),
      direction: new THREE.Vector3(Math.sin(airplane.rotation.y), 0, Math.cos(airplane.rotation.y)),
    };
    airplanes.push(airplane);
    scene.add(airplane);
  }
}

function isPatrolSector() {
  return activeSection.routeIndex >= skimmerUnlockKeys;
}

function patrolRoute(section, vault = section.vaultSite) {
  const { min, max } = section.box;
  const insetX = (max.x - min.x) * 0.2;
  const insetZ = (max.z - min.z) * 0.2;
  const route = [
    new THREE.Vector3(min.x + insetX, patrolAltitude, min.z + insetZ),
    new THREE.Vector3(max.x - insetX, patrolAltitude, min.z + insetZ),
    new THREE.Vector3(max.x - insetX, patrolAltitude, max.z - insetZ),
    new THREE.Vector3(min.x + insetX, patrolAltitude, max.z - insetZ),
  ];
  if (vault) {
    // Tighten the patrol after each key while keeping the loop inside its sector.
    const progress = Math.max(
      0,
      Math.min(
        1,
        (activeSection.routeIndex - skimmerUnlockKeys) / (arenaRoute.length - 1 - skimmerUnlockKeys),
      ),
    );
    const farthest = Math.max(...route.map((point) => Math.hypot(point.x - vault.x, point.z - vault.z)));
    // Leave a turn beyond the sweep so players still get a window to approach.
    const maxPull = Math.max(0, 1 - (patrolScanRadius + 38) / farthest);
    const pull = Math.min(progress * 0.58, maxPull);
    for (const point of route) {
      point.x += (vault.x - point.x) * pull;
      point.z += (vault.z - point.z) * pull;
    }
  }
  return route;
}

function spawnSurveillancePatrol(route, startIndex = 0) {
  const airframe = new THREE.MeshPhongMaterial({
    color: patrolSweepColor,
    emissive: patrolSweepColor,
    emissiveIntensity: 0.85,
  });
  const patrol = new THREE.Mesh(airplaneGeometry, airframe);
  const airframeScale = 1.6;
  patrol.scale.setScalar(airframeScale);

  const cone = new THREE.Mesh(
    new THREE.CylinderGeometry(0, patrolScanRadius, patrolAltitude, 28, 1, true),
    new THREE.MeshBasicMaterial({
      color: patrolSweepColor,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      opacity: 0.12,
    }),
  );
  // Counter the airframe scale so the visible search area matches the sensor.
  cone.scale.setScalar(1 / airframeScale);
  cone.position.y = -patrolAltitude / (2 * airframeScale);
  const scanBand = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 28, 1, true),
    glowMaterial(patrolSweepColor, 0),
  );
  patrol.add(cone, scanBand);

  patrol.position.copy(route[startIndex]);
  patrol.userData = {
    type: 'airplane',
    surveillance: {
      cone,
      scanBand,
      airframeScale,
      sweepPhase: 0,
      inCone: false,
      route,
      waypoint: (startIndex + 1) % route.length,
      timeUntilScan: patrolScanInterval,
      cueCooldown: 0,
      exposure: 0,
      hiddenTime: 0,
      reacquireTime: 0,
      groundContact: false,
      tracing: false,
      lastKnown: new THREE.Vector3(),
      linkedEnforcers: new Set(),
    },
  };
  airplanes.push(patrol);
  scene.add(patrol);
  return patrol;
}

function surveillanceLineOfSight(origin, target) {
  const direction = new THREE.Vector3().subVectors(target, origin);
  const distance = direction.length();
  if (distance === 0) return true;
  const ray = new THREE.Raycaster(origin, direction.divideScalar(distance), 0, distance);
  return raycastBuildings(ray).length === 0;
}

function enforcerCanSee(enforcer, target, range) {
  if (enforcer.position.distanceToSquared(target) > range ** 2) return false;
  const eyes = enforcer.position.clone();
  eyes.y += 2;
  return surveillanceLineOfSight(eyes, target);
}

function reportEnforcerContact(enforcer, point) {
  const data = enforcer.userData;
  const pursuit = data.pursuit;
  if (pursuit) {
    pursuit.lastKnown.copy(point);
    pursuit.trailTime = enforcerTrailTime;
    pursuit.searchPoint = null;
    return;
  }
  data.pursuit = {
    lastKnown: point.clone(),
    trailTime: enforcerTrailTime,
    seeing: false,
    searchPoint: null,
    searchTime: 0,
  };
  data.sightTimer = 0;
  data.shootTimer = 0;
  const marker = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.85),
    new THREE.MeshBasicMaterial({ color: data.skimmerLinked ? patrolTraceColor : enforcerTraceColor }),
  );
  marker.position.y = 3.8;
  marker.raycast = () => {};
  data.traceMarker = marker;
  enforcer.add(marker);
}

function alertEnforcersNear(origin, point = origin, excluded = null) {
  for (const enforcer of pedestrians) {
    if (
      enforcer !== excluded &&
      !enforcer.userData.pursuit &&
      enforcer.position.distanceToSquared(origin) < pedestrianAlertDistance ** 2
    ) {
      reportEnforcerContact(enforcer, point);
    }
  }
}

function findEnforcerSearchExit(enforcer, anchor) {
  const road = nearestRoadPoint(roads, anchor);
  const heading = road.direction ?? enforcer.userData.dir;
  const start = enforcer.position;
  const side = heading.x * enforcer.userData.dir.x + heading.z * enforcer.userData.dir.z < 0 ? -1 : 1;
  const exit = (distance) =>
    checkBuildingCollisions(
      start,
      start.clone().addScaledVector(heading, distance),
      enforcer.userData.radius,
    );
  const preferred = exit(side * 23);
  return preferred.distanceToSquared(start) > 12 ** 2 ? preferred : exit(-side * 23);
}

function updateEnforcerPursuit(enforcer, step) {
  const data = enforcer.userData;
  if (escapeBeam) reportEnforcerContact(enforcer, camera.position);
  data.sightTimer -= step;
  if (data.sightTimer <= 0) {
    const range = data.pursuit ? pedestrianAlertDistance : enforcerSpotDistance;
    const seeing = enforcerCanSee(enforcer, camera.position, range);
    if (seeing && !escapeBeam) reportEnforcerContact(enforcer, camera.position);
    data.sightTimer = enforcerSightInterval;
    if (data.pursuit) data.pursuit.seeing = seeing;
  }

  const pursuit = data.pursuit;
  if (!pursuit || pursuit.seeing || escapeBeam) return;
  if (!pursuit.searchPoint) {
    pursuit.trailTime -= step;
    const dx = pursuit.lastKnown.x - enforcer.position.x;
    const dz = pursuit.lastKnown.z - enforcer.position.z;
    if (dx * dx + dz * dz > 5 ** 2 && pursuit.trailTime > 0) return;
    pursuit.searchPoint = findEnforcerSearchExit(enforcer, pursuit.lastKnown);
    pursuit.searchTime = enforcerSearchTime;
  }
  pursuit.searchTime -= step;
  if (pursuit.searchTime <= 1e-8) {
    data.pursuit = null;
    data.pathState = null;
    if (data.traceMarker) {
      disposeObjects([data.traceMarker]);
      delete data.traceMarker;
    }
  }
}

function alertNearbyEnforcers(position, linked) {
  if (linked.size >= patrolLinkLimit) return;
  const nearby = [];
  for (const enforcer of pedestrians) {
    if (linked.has(enforcer)) continue;
    const distance = Math.hypot(enforcer.position.x - position.x, enforcer.position.z - position.z);
    if (distance <= patrolAlertRadius) nearby.push({ enforcer, distance });
  }
  nearby.sort((a, b) => a.distance - b.distance);
  for (const { enforcer } of nearby.slice(0, patrolLinkLimit - linked.size)) {
    linked.add(enforcer);
    enforcer.userData.skimmerLinked = true;
    reportEnforcerContact(enforcer, camera.position);
    enforcer.userData.traceMarker.material.color.setHex(patrolTraceColor);
  }
}

function scanFromPatrol(airplane, patrol) {
  if (!patrol.tracing && patrol.reacquireTime <= 0 && !isPatrolSector()) return;
  const player = camera.position;
  const position = airplane.position;
  const inCone =
    Math.hypot(player.x - position.x, player.z - position.z) <=
    (patrolScanRadius * (position.y - player.y)) / patrolAltitude;
  patrol.inCone = inCone;
  if (escapeBeam) return;
  const visible = inCone && surveillanceLineOfSight(position, player);
  patrol.cueCooldown = Math.max(0, patrol.cueCooldown - patrolScanInterval);
  if (inCone && patrol.cueCooldown === 0) {
    playSkimmerSweep();
    patrol.cueCooldown = 0.45;
  } else if (!inCone) {
    patrol.cueCooldown = 0;
  }

  if (!patrol.tracing) {
    if (patrol.reacquireTime > 0) {
      patrol.reacquireTime -= patrolScanInterval;
      if (patrol.reacquireTime > 1e-8) return;
      patrol.reacquireTime = 0;
      patrol.cone.visible = isPatrolSector();
      if (!patrol.cone.visible) return;
    }
    patrol.exposure = visible ? patrol.exposure + patrolScanInterval : 0;
    if (patrol.exposure + 1e-8 < patrolAcquireTime) return;
    patrol.tracing = true;
    patrol.cone.material.color.setHex(patrolTraceColor);
    patrol.scanBand.material.color.setHex(patrolTraceColor);
    showMessage('Skimmer has your signal. Exit the cone or break sight.');
  }

  for (const enforcer of patrol.linkedEnforcers) {
    if (!pedestrians.includes(enforcer)) patrol.linkedEnforcers.delete(enforcer);
  }

  patrol.groundContact =
    !visible &&
    inCone &&
    [...patrol.linkedEnforcers].some((enforcer) => {
      const ground = enforcer.position;
      return (
        Math.hypot(ground.x - position.x, ground.z - position.z) <= patrolRadioRadius &&
        enforcerCanSee(enforcer, player, pedestrianAlertDistance)
      );
    });

  if (visible || patrol.groundContact) {
    patrol.lastKnown.copy(player);
    patrol.hiddenTime = 0;
    if (visible) alertNearbyEnforcers(position, patrol.linkedEnforcers);
    for (const enforcer of patrol.linkedEnforcers) reportEnforcerContact(enforcer, player);
    return;
  }

  patrol.hiddenTime += patrolScanInterval;
  if (patrol.hiddenTime + 1e-8 >= skimmerTraceTimeout(patrol)) {
    for (const enforcer of patrol.linkedEnforcers) {
      delete enforcer.userData.skimmerLinked;
      enforcer.userData.traceMarker?.material.color.setHex(enforcerTraceColor);
    }
    patrol.linkedEnforcers.clear();
    patrol.tracing = false;
    patrol.exposure = 0;
    patrol.hiddenTime = 0;
    patrol.reacquireTime = patrolReacquireDelay;
    patrol.searchAngle = Math.atan2(position.z - patrol.lastKnown.z, position.x - patrol.lastKnown.x);
    patrol.cone.material.color.setHex(patrolSweepColor);
    patrol.scanBand.material.color.setHex(patrolSweepColor);
    showMessage('Skimmer lost your signal. It’s sweeping where it last saw you.', 3000);
  }
}

function skimmerTraceTimeout(patrol) {
  return patrol.linkedEnforcers.size > 0 ? patrolLinkedLoseTime : patrolLoseTime;
}

function updateSkimmerSweep(elapsed) {
  for (const airplane of airplanes) {
    const patrol = airplane.userData.surveillance;
    if (!patrol) continue;
    const { cone, scanBand, airframeScale } = patrol;
    scanBand.visible = cone.visible;
    if (!cone.visible) continue;
    patrol.sweepPhase = (patrol.sweepPhase + elapsed * (patrol.tracing ? 0.95 : 0.65)) % 1;
    const phase = patrol.sweepPhase;
    const pulse = Math.sin(Math.PI * phase);
    const radius = (patrolScanRadius * phase) / airframeScale;
    cone.material.opacity = (patrol.tracing ? 0.18 : 0.085) + 0.065 * pulse;
    scanBand.position.y = (-patrolAltitude * phase) / airframeScale;
    scanBand.scale.set(radius, 2.2 / airframeScale, radius);
    scanBand.material.opacity = pulse * (patrol.tracing ? 0.6 : 0.4);
  }
}

function startExtractionPursuit() {
  for (const enforcer of pedestrians) reportEnforcerContact(enforcer, camera.position);
  huntingPedestrians = pedestrians.length;

  const route = patrolRoute(activeSection, null);
  const ingress = route
    .map((point, index) => ({ index, distance: point.distanceToSquared(camera.position) }))
    .sort((a, b) => a.distance - b.distance);
  const skimmers = airplanes.filter((airplane) => airplane.userData.surveillance);
  for (let index = 0; skimmers.length < extractionSkimmerCount; index++) {
    skimmers.push(spawnSurveillancePatrol(route, ingress[index].index));
  }
  skimmers.forEach((airplane, index) => {
    const patrol = airplane.userData.surveillance;
    patrol.tracing = true;
    patrol.hiddenTime = 0;
    patrol.reacquireTime = 0;
    patrol.lastKnown.copy(camera.position);
    patrol.extractionStandoff = skimmerFollowDistance + index * 16;
    patrol.sweepPhase = index / skimmers.length;
    patrol.cone.visible = true;
    patrol.cone.material.color.setHex(patrolTraceColor);
    patrol.scanBand.material.color.setHex(patrolTraceColor);
  });
}

function updateSurveillancePatrol(airplane, step) {
  const patrol = airplane.userData.surveillance;
  const position = airplane.position;
  const searching = !patrol.tracing && patrol.reacquireTime > 0;
  let target = escapeBeam
    ? camera.position
    : patrol.tracing
      ? patrol.lastKnown
      : patrol.route[patrol.waypoint];
  if (searching) {
    const angle = patrol.searchAngle + (patrolReacquireDelay - patrol.reacquireTime) * 0.5;
    target = patrol.lastKnown.clone();
    target.x += skimmerFollowDistance * Math.cos(angle);
    target.z += skimmerFollowDistance * Math.sin(angle);
  }
  const direction = new THREE.Vector3(target.x - position.x, 0, target.z - position.z);
  const distance = direction.length();
  const standoff = patrol.tracing ? (patrol.extractionStandoff ?? skimmerFollowDistance) : 0;
  if (distance > standoff) {
    const speed = patrol.tracing ? skimmerPursuitSpeed : skimmerPatrolSpeed;
    airplane.rotation.y = Math.atan2(direction.x, direction.z);
    direction.multiplyScalar(Math.min(speed * step, distance - standoff) / distance);
    const next = position.clone().add(direction);
    if (isOpenPosition(next, sections)) {
      position.copy(next);
    } else if (patrol.tracing || searching) {
      // Follow the edge of an unopened sector until the pursuit route is clear.
      next.z = position.z;
      if (isOpenPosition(next, sections)) position.x = next.x;
      next.x = position.x;
      next.z += direction.z;
      if (isOpenPosition(next, sections)) position.z = next.z;
    }
  } else if (!patrol.tracing && !searching) {
    patrol.waypoint = (patrol.waypoint + 1) % patrol.route.length;
  }

  patrol.timeUntilScan -= step;
  if (patrol.timeUntilScan <= 0) {
    patrol.timeUntilScan += patrolScanInterval;
    scanFromPatrol(airplane, patrol);
  }
}

function addExplosionVisual(x, y, z, radius) {
  const explosionGeo = new THREE.SphereGeometry(radius, 8, 8);
  const explosionMat = new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0.8 });
  const explosion = new THREE.Mesh(explosionGeo, explosionMat);
  explosion.position.set(x, y, z);
  explosion.userData.startTime = performance.now();
  scene.add(explosion);
  explosions.push(explosion);
}

function showTransportExplosion(x, y, z) {
  addExplosionVisual(x, y, z, 5);
  playExplosionSound();
}

function createPedestrianExplosion(x, y, z) {
  addExplosionVisual(x, y, z, 2);
  playExplosionSound();

  const distanceToPlayer = camera.position.distanceTo(new THREE.Vector3(x, y, z));
  if (distanceToPlayer < 10 && !isDead) {
    reducePlayerHealth(5);
  }
}

function checkCarCollisions() {
  const collisionThreshold = 6;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      if (cars[i] && cars[j] && cars[i].position.distanceTo(cars[j].position) < collisionThreshold) {
        const dirI = cars[i].userData.dir;
        const dirJ = cars[j].userData.dir;
        cars[i].userData.dir = -dirI;
        cars[j].userData.dir = -dirJ;

        const avoidDir = new THREE.Vector3().subVectors(cars[i].position, cars[j].position).normalize();
        cars[i].userData.bounceVelocity.add(avoidDir.multiplyScalar(1));
        cars[j].userData.bounceVelocity.add(avoidDir.multiplyScalar(-1));

        cars[i].userData.speed = cars[i].userData.baseSpeed;
        cars[j].userData.speed = cars[j].userData.baseSpeed;

        const nextIdxI = cars[i].userData.currentIndex + cars[i].userData.dir;
        if (nextIdxI >= 0 && nextIdxI < cars[i].userData.road.points.length) {
          const targetI = cars[i].userData.road.points[nextIdxI];
          const moveDirI = new THREE.Vector3().subVectors(targetI, cars[i].position).normalize();
          cars[i].rotation.y = Math.atan2(moveDirI.x, moveDirI.z) + Math.PI / 2;
        }
        const nextIdxJ = cars[j].userData.currentIndex + cars[j].userData.dir;
        if (nextIdxJ >= 0 && nextIdxJ < cars[j].userData.road.points.length) {
          const targetJ = cars[j].userData.road.points[nextIdxJ];
          const moveDirJ = new THREE.Vector3().subVectors(targetJ, cars[j].position).normalize();
          cars[j].rotation.y = Math.atan2(moveDirJ.x, moveDirJ.z) + Math.PI / 2;
        }
      }
    }
  }

  for (let i = 0; i < cars.length; i++) {
    const d = camera.position.distanceTo(cars[i].position);
    if (d < collisionThreshold) {
      const hitDir = new THREE.Vector3().subVectors(camera.position, cars[i].position).normalize();
      const pushed = camera.position.clone().addScaledVector(hitDir, 2);
      camera.position.copy(checkBuildingCollisions(camera.position, pushed, playerRadius));
      reducePlayerHealth(1);
    }
  }
}

let birdViewActive = false;
function toggleScan() {
  birdViewActive = !birdViewActive;
  document.getElementById('map-button').classList.toggle('active', birdViewActive);
  updateReticleVisibility();
}

function showMessage(text, duration = 8000) {
  const message = document.getElementById('message');
  clearTimeout(messageTimeout);
  message.innerText = text;
  message.style.opacity = '1';
  messageTimeout = setTimeout(() => {
    message.style.opacity = '0';
  }, duration);
}

function showDeathScreen() {
  if (isDead) return;
  isDead = true;
  clearMoonStrike(true);
  if (document.pointerLockElement) document.exitPointerLock();
  birdViewActive = true;
  retryMapButton.hidden = true;
  retryMapButton.onclick = null;
  document.getElementById('reticle').style.display = 'none';
  const gameOverDiv = document.getElementById('gameOver');
  gameOverDiv.style.display = 'block';
  gameOverDiv.innerText = 'LINK SEVERED';
  gameOverDiv.style.color = '#ff8b99';
  gameOverDiv.style.border = '1px solid #ff8b99';
  if (hasTouchControls) document.getElementById('controls').style.display = 'none';
  showNoiseOverlay();

  stopAudio();

  playDeath();
}

function updateVaultBeacon(elapsed) {
  if (!dataVault) return;
  const { core, beacon } = dataVault.userData;
  if (
    !dataVault.visible &&
    vaultSiteOutOfSight(dataVault.position, camera.getWorldDirection(new THREE.Vector3()))
  ) {
    dataVault.visible = true;
  }
  const effect = beacon.userData;
  const ready = charge >= fullCharge;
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
  const next = arenaRoute[activeSection.routeIndex + 1];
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
  let point = findVaultSite(activeSection);
  if (!point) {
    const { x, z } = activeSection;
    const bounds = sectionBounds(x, z);
    activateSection(buildMapSection(x, z, bounds.box, generateMapData(x, z, bounds)));
    point = findVaultSite(activeSection);
  }
  if (!point) throw new Error('No clear street position for the data vault');

  activeSection.vaultSite = point.clone();
  dataVault = new THREE.Group();
  dataVault.position.copy(point);
  dataVault.visible = vaultSiteOutOfSight(point, camera.getWorldDirection(new THREE.Vector3()));
  const core = new THREE.Mesh(
    new THREE.DodecahedronGeometry(4.5),
    new THREE.MeshBasicMaterial({ color: vaultBeaconColor, wireframe: true }),
  );
  core.position.y = playerHeight + 1;
  const beacon = createVaultBeacon();
  dataVault.userData = { core, beacon, shotTargets: [core, beacon.userData.shell] };
  dataVault.add(core, beacon);
  updateVaultBeacon(0);
  scene.add(dataVault);
  dataVault.updateMatrixWorld(true);
}

function updateArenaStatus() {
  const target = escapeBeam?.userData.site;
  const distance = target
    ? Math.ceil(Math.hypot(camera.position.x - target.x, camera.position.z - target.z) / 10) * 10
    : 0;
  const vaultReady = dataVault && camera.position.distanceToSquared(dataVault.position) <= vaultRange ** 2;
  const phase = escaped
    ? 'Extraction complete'
    : escapeBeam
      ? 'Reach the extraction beam'
      : droppedKey
        ? 'Pick up the encryption key'
        : dataVault?.visible === false
          ? 'Vault pending · Look away or move'
          : charge >= fullCharge
            ? vaultReady
              ? 'Vault in range · Fire'
              : 'Vault ready · Move closer'
            : 'Breach data transports to fill the buffer';
  const keyCount = 'KEYS ' + keysCollected + '/' + arenaRoute.length;
  const label = keyCount + ' · ' + phase + (target && !escaped ? ' · ' + distance + ' m' : '');
  const heat =
    keysCollected >= supervisorUnlockKeys
      ? 'SUPERVISOR HEAT ' +
        Math.floor(moonHeat) +
        '%' +
        (moonAttack?.phase === 'track' ? ' · TRACKING SIGNAL' : '')
      : '';
  if (arenaObjective.textContent !== label) arenaObjective.textContent = label;
  const depth = hackPenetrationDepth();
  const hack = hackActive
    ? 'HACK LIVE · ' +
      depth +
      (depth === 1 ? ' BUILDING' : ' BUILDINGS') +
      ' · −' +
      (hackMoving ? movingHackBufferDrain : hackBufferDrain) +
      '%/s'
    : '';
  if (hackStatus.textContent !== hack) hackStatus.textContent = hack;
  if (moonStatus.textContent !== heat) moonStatus.textContent = heat;
  const patrol = !isDead && !escaped ? airplanes[0]?.userData.surveillance : null;
  let trace = '';
  if (escapeBeam && !isDead && !escaped) {
    trace = 'SKIMMER TRACE · GRIDWIDE';
  } else if (patrol?.tracing) {
    const remaining = skimmerTraceTimeout(patrol) - patrol.hiddenTime;
    const cue =
      patrol.hiddenTime > 0
        ? 'STAY DARK ' + remaining.toFixed(1) + ' s'
        : patrol.groundContact
          ? 'GROUND RELAY ACTIVE · BREAK SIGHT'
          : 'EXIT THE CONE OR BREAK SIGHT';
    trace = 'SKIMMER TRACE · ' + cue;
  } else if (patrol?.inCone && patrol.cone.visible) {
    trace = patrol.reacquireTime > 0 ? 'SKIMMER SEARCH · STAY DARK' : 'SKIMMER SWEEP · GET UNDER COVER';
  }
  if (patrolStatus.textContent !== trace) patrolStatus.textContent = trace;
  const enforcement =
    isDead || escaped || huntingPedestrians === 0
      ? ''
      : escapeBeam
        ? 'WATCHDOG TRACE · GRIDWIDE'
        : sightedEnforcers > 0
          ? 'WATCHDOG TRACE · VISUAL ×' + sightedEnforcers
          : patrol?.tracing && patrol.hiddenTime === 0 && patrol.linkedEnforcers.size > 0
            ? 'WATCHDOG TRACE · SKIMMER RELAY'
            : 'WATCHDOG TRACE · CHECKING LAST CONTACT';
  if (enforcerStatus.textContent !== enforcement) enforcerStatus.textContent = enforcement;
}

function raiseMoonAlert() {
  if (keysCollected >= supervisorUnlockKeys) {
    sun.visible = true;
    moonHeat = Math.max(moonHeat, keysCollected * 8);
  }
}

function addHackedBuildingMesh(section) {
  if (section.hackedBuildingMesh) return;
  const positions = [];
  const colors = [];
  const surfaces = [];
  const point = new THREE.Vector3();
  for (const building of section.buildings) {
    if (buildingsWithHackedMesh.has(building)) continue;
    const frame = new THREE.WireframeGeometry(building.geometry);
    const vertices = frame.getAttribute('position');
    if (vertices.count === 0) {
      frame.dispose();
      continue;
    }
    const material = highlightedBuildings.get(building)?.originalMaterial ?? building.material;
    const color = material.emissive ?? material.color;
    building.updateMatrixWorld(true);
    for (let index = 0; index < vertices.count; index++) {
      point.fromBufferAttribute(vertices, index).applyMatrix4(building.matrixWorld);
      positions.push(point.x, point.y, point.z);
      colors.push(color.r, color.g, color.b);
    }
    frame.dispose();
    surfaces.push({
      building,
      material,
      offset: material.polygonOffset,
      factor: material.polygonOffsetFactor,
      units: material.polygonOffsetUnits,
    });
    // Bias the filled triangles so the lines can sit on the same surface.
    material.polygonOffset = true;
    material.polygonOffsetFactor = 1;
    material.polygonOffsetUnits = 1;
    buildingsWithHackedMesh.add(building);
  }
  if (positions.length === 0) return;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  const mesh = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  section.group.add(mesh);
  section.hackedBuildingMesh = { mesh, surfaces };
}

function removeHackedBuildingMesh(section) {
  const overlay = section.hackedBuildingMesh;
  if (!overlay) return;
  for (const { building, material, offset, factor, units } of overlay.surfaces) {
    material.polygonOffset = offset;
    material.polygonOffsetFactor = factor;
    material.polygonOffsetUnits = units;
    buildingsWithHackedMesh.delete(building);
  }
  disposeObjects([overlay.mesh]);
  delete section.hackedBuildingMesh;
}

function wireframeExtractionCity(origin) {
  for (const section of sections.values()) removeHackedBuildingMesh(section);
  const footprint = [];
  const meshSignals = [];
  let extent = 1;
  for (const building of buildings) {
    if (!isSolidBuilding(building)) continue;
    const oldMaterial = building.material;
    building.material = new THREE.MeshBasicMaterial({
      color: oldMaterial.emissive || 0x111111,
      wireframe: true,
    });
    oldMaterial.dispose();
    building.userData.isCleared = true;
    const center = building.userData.box.getCenter(new THREE.Vector3());
    const distance = Math.hypot(center.x - origin.x, center.z - origin.z);
    extent = Math.max(extent, distance);
    meshSignals.push({ material: building.material, color: building.material.color.clone(), distance });
    for (const { x, z, tx, tz, length } of building.userData.collisionEdges) {
      appendGroundStrip(footprint, x, z, x + tx * length, z + tz * length, 0.8, 0.09);
    }
  }
  if (footprint.length > 0) scene.add(groundOverlay(footprint, 0x91a7ff));
  decryptionWave = { meshSignals, extent, age: 0, pulseColor: new THREE.Color(0xa4ffec) };
}

function finishDecryptionWave() {
  if (!decryptionWave) return;
  for (const { material, color } of decryptionWave.meshSignals) material.color.copy(color);
  decryptionWave = null;
}

function updateDecryptionWave(elapsed) {
  if (!decryptionWave) return;
  decryptionWave.age += elapsed;
  if (decryptionWave.age >= 1.15) {
    finishDecryptionWave();
    return;
  }
  const { meshSignals, extent, age, pulseColor } = decryptionWave;
  const band = extent * (age * 1.45 - 0.12);
  const width = Math.max(25, extent * 0.16);
  for (const { material, color, distance } of meshSignals) {
    const glow = Math.max(0, 1 - Math.abs(distance - band) / width);
    material.color.copy(color).lerp(pulseColor, glow * 0.95);
  }
}

function fractureVault() {
  const origin = dataVault.position.clone();
  if (vaultBurst) disposeObjects([vaultBurst.group]);
  disposeObjects([dataVault]);
  dataVault = null;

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
  group.add(ring, flash, shards);
  scene.add(group);
  vaultBurst = { group, ring, flash, shards, position, velocity, age: 0 };
  updateVaultBurst(0);
  playVaultFracture();
  return origin;
}

function updateKeyPickup(step) {
  if (!droppedKey || isDead || syncing || escaped || !retryMapButton.hidden) return;
  const effect = droppedKey.userData;
  effect.pickupDelay = Math.max(0, effect.pickupDelay - step);
  if (effect.pickupDelay > 0) return;
  const { x, z } = droppedKey.position;
  if (Math.hypot(camera.position.x - x, camera.position.z - z) > keyPickupRadius) return;
  const next = arenaRoute[keysCollected + 1];
  if (next) expandMap(next.x, next.z);
  else beginEscape();
}

function takeDroppedKey() {
  disposeObjects([droppedKey]);
  droppedKey = null;
  charge = Math.min(fullCharge, charge + keyBufferReward);
  clearTimeout(breachOverlayTimeout);
  breachOverlay.hidden = true;
  void breachOverlay.offsetWidth;
  breachOverlay.hidden = false;
  breachOverlayTimeout = setTimeout(() => {
    breachOverlay.hidden = true;
  }, 1150);
  playPickup();
}

function updateVaultBurst(elapsed) {
  if (!vaultBurst) return;
  const { group, ring, flash, shards, position, velocity } = vaultBurst;
  vaultBurst.age += elapsed;
  const age = vaultBurst.age;
  const progress = age / 1.1;
  if (progress >= 1) {
    disposeObjects([group]);
    vaultBurst = null;
    return;
  }
  const fade = 1 - progress;
  ring.scale.setScalar(4 + 58 * (1 - fade ** 3));
  ring.material.opacity = 0.9 * fade ** 1.8;
  flash.scale.y = 24 + 68 * progress;
  flash.position.y = flash.scale.y / 2;
  flash.material.opacity = 0.8 * fade ** 5;
  shards.material.opacity = fade;
  for (let i = 0; i < velocity.length; i += 3) {
    position.array[i] = velocity[i] * age;
    position.array[i + 1] = Math.max(0.2, 6 + velocity[i + 1] * age - 30 * age * age);
    position.array[i + 2] = velocity[i + 2] * age;
  }
  position.needsUpdate = true;
}

function showKeyPickup() {
  const progress =
    keysCollected === 1
      ? 'HACK UNLOCKED · YOUR SHOTS NOW PIERCE ONE BUILDING'
      : 'KEY ' +
        keysCollected +
        '/' +
        arenaRoute.length +
        ' TAKEN · Hack now pierces up to ' +
        hackPenetrationDepth() +
        ' buildings per shot.';
  showMessage(progress + ' · ' + sectorCues[keysCollected], objectiveMessageDuration);
}

function beginEscape() {
  const { point: site, radius } = extractionSite;
  if (hackActive) setHackActive(false);
  keysCollected++;
  clearBuildingHighlight();
  addHackedBuildingMesh(activeSection);
  takeDroppedKey();
  escapeBeam = createEscapeBeam(site, radius);
  updateEscapeBeam(escapeBeam, 0);
  scene.add(escapeBeam);
  startExtractionPursuit();
  moonHeat = Math.max(moonHeat, 82);
  clearMoonStrike();
  moonStrikeProgress = 0.65;
  raiseMoonAlert();
  updateChargeMeter();
  showMessage('ALL NINE KEYS SECURED · GRIDWIDE TRACE · REACH THE EXTRACTION BEAM', objectiveMessageDuration);
}

function hitDataVault() {
  if (!dataVault || !retryMapButton.hidden || isDead || syncing || escaped) return;
  alertEnforcersNear(dataVault.position);
  if (charge < fullCharge) {
    showMessage('Vault sealed. Fill the Decrypt Buffer before you fire.');
    return;
  }
  if (camera.position.distanceToSquared(dataVault.position) > vaultRange * vaultRange) {
    showMessage('Move closer to the vault.');
    return;
  }
  charge = 0;
  if (hackActive) setHackActive(false);
  droppedKey = createDroppedKey(fractureVault());
  scene.add(droppedKey);
  updateChargeMeter();
  showMessage('Vault cracked. Pick up the encryption key.', objectiveMessageDuration);
}

function clearMoonStrike(keepBlast = false) {
  moonAttack = null;
  supervisorLockAlert.hidden = true;
  if (moonRing) moonRing.visible = false;
  if (moonBlast && !keepBlast) moonBlast.root.visible = false;
}

function fireMoonBlast(target, radius = moonStrikeRadius) {
  if (!moonBlast) {
    moonBlast = createMoonBlast();
    scene.add(moonBlast.root);
  }
  const { root, column, sparkVelocities } = moonBlast;
  moonBlast.age = 0;
  moonBlast.radius = radius;
  root.position.copy(target);
  const toSupervisor = sun.position.clone().sub(target);
  column.position.copy(toSupervisor).multiplyScalar(0.5);
  column.scale.y = toSupervisor.length();
  column.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toSupervisor.normalize());

  for (let i = 0; i < sparkVelocities.length; i += 3) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 12 + Math.random() * 35;
    sparkVelocities[i] = Math.cos(angle) * speed;
    sparkVelocities[i + 1] = 12 + Math.random() * 46;
    sparkVelocities[i + 2] = Math.sin(angle) * speed;
  }
  root.visible = true;
  updateMoonBlast(moonBlast, 0);
}

function updateMoon(step) {
  if (keysCollected < supervisorUnlockKeys) return;
  const extracting = Boolean(escapeBeam);
  if (extracting) moonHeat = Math.min(100, moonHeat + 5 * step);

  if (!moonAttack) {
    // Apply current heat even during a cooldown that started at a lower heat.
    const cooldown = 9.5 - moonHeat * 0.075 - (extracting ? 0.85 : 0);
    moonStrikeProgress += step / cooldown;
    if (moonStrikeProgress < 1) return;
    moonStrikeProgress = 0;
    if (!moonRing) {
      moonRing = new THREE.Mesh(
        new THREE.RingGeometry(moonStrikeRadius - 1.2, moonStrikeRadius, 36),
        new THREE.MeshBasicMaterial({ color: 0xffa167, side: THREE.DoubleSide }),
      );
      moonRing.rotation.x = -Math.PI / 2;
      scene.add(moonRing);
    }
    moonRing.visible = true;
    moonRing.position.set(camera.position.x, 0.18, camera.position.z);
    moonRing.material.color.setHex(0xffa167);
    const radius = extracting ? extractionStrikeRadius : moonStrikeRadius;
    moonRing.scale.setScalar(radius / moonStrikeRadius);
    const trackTime = firstMoonLock && !extracting ? 1.25 : 0.75 - moonHeat * 0.002;
    moonAttack = { phase: 'track', time: trackTime, radius };
    return;
  }

  moonAttack.time -= step;
  if (moonAttack.phase === 'track') {
    moonRing.position.set(camera.position.x, 0.18, camera.position.z);
    if (moonAttack.time <= 0) {
      moonAttack.phase = 'lock';
      moonAttack.time = extracting ? 0.72 : firstMoonLock ? 1.2 : 0.85;
      firstMoonLock = false;
      moonRing.material.color.setHex(0xff2020);
      supervisorLockAlert.hidden = false;
      playMoonWarning(moonAttack.time);
    }
  } else if (moonAttack.time <= 0 && moonAttack.phase === 'lock') {
    supervisorLockAlert.hidden = true;
    const target = moonRing.position;
    const radius = moonAttack.radius;
    fireMoonBlast(target, radius);
    moonAttack = { phase: 'beam', time: 0.3 };
    if (Math.hypot(camera.position.x - target.x, camera.position.z - target.z) < radius) {
      reducePlayerHealth(25);
    }
  } else if (moonAttack.time <= 0) {
    clearMoonStrike(true);
  }
}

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

function updateEscape() {
  if (!escapeBeam || isDead || syncing || escaped) return;
  const point = escapeBeam.userData.site;
  if (Math.hypot(camera.position.x - point.x, camera.position.z - point.z) > escapeBeam.userData.radius)
    return;

  escaped = true;

  clearMoonStrike();
  clearBuildingHighlight();
  if (document.pointerLockElement) document.exitPointerLock();
  for (const id of ['reticle', 'controls', 'gameOver', 'info', 'chargeMeter', 'health']) {
    document.getElementById(id).style.display = 'none';
  }
  document.getElementById('message').style.opacity = '0';
  arenaStatus.hidden = scanOverlay.hidden = breachOverlay.hidden = true;
  if (scanPassages) scanPassages.visible = false;
  stopAudio();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    wireframeExtractionCity(point);
    finishDecryptionWave();
    openingBackdrop.hidden = false;
    showExtractionReport();
    playVictoryMusic();
  } else {
    startExtractionSequence(point);
  }
}

function createExtractionDeparture() {
  const origin = camera.position.clone();
  origin.y = 0;
  const group = new THREE.Group();
  group.position.copy(origin);

  const ring = new THREE.Mesh(new THREE.RingGeometry(0.91, 1, 40), glowMaterial(0xc4fff4, 0));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.16;
  const streak = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 1.1, 1, 12, 1, true),
    glowMaterial(0xe0fff8, 0),
  );
  group.add(ring, streak);
  scene.add(group);

  const bearing = camera.rotation.y + 0.65;
  let eye = origin.clone().add(new THREE.Vector3(0, 16, 2));
  for (const turn of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const angle = bearing + turn;
    const candidate = origin.clone().add(new THREE.Vector3(Math.sin(angle) * 9, 7, Math.cos(angle) * 9));
    if (!siteClear(candidate, 1)) continue;
    eye = candidate;
    break;
  }
  return { group, ring, streak, origin, eye, burst: false };
}

function updateExtractionDeparture(departure, shotCamera, age) {
  const { origin, eye, ring, streak } = departure;
  shotCamera.position.copy(eye);
  shotCamera.lookAt(origin.x, origin.y + 2.3, origin.z);
  if (age >= extractionBurstTime && !departure.burst) {
    departure.burst = true;
    wireframeExtractionCity(origin);
    playDeparture();
  }
  const progress = Math.min(1, Math.max(0, (age - extractionBurstTime) / 0.51));
  ring.scale.setScalar(1.7 + 15 * progress);
  ring.material.opacity = departure.burst ? 0.88 * (1 - progress) ** 2 : 0.36;
  streak.scale.y = 5 + progress * 28;
  streak.position.y = streak.scale.y / 2;
  streak.material.opacity = departure.burst ? 0.94 * (1 - progress) ** 3 : 0;
  renderer.render(scene, shotCamera);
}

function startExtractionSequence(site) {
  let heroSign;
  let nearestDistance = Infinity;
  for (const ad of neonAds) {
    const distance = ad.position.distanceToSquared(site);
    if (distance >= nearestDistance) continue;
    nearestDistance = distance;
    heroSign = ad;
  }
  const focus = heroSign?.position.clone() ?? site.clone();
  const bearing = (heroSign?.rotation.y ?? 0.85) + 0.28;
  const shotCamera = new THREE.PerspectiveCamera(52, camera.aspect, 0.1, 10000);
  const sweep = new THREE.Group();
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(2, 32, 1, 24, 1, true),
    glowMaterial(0xff3553, 0.18),
  );
  const ring = new THREE.Mesh(new THREE.RingGeometry(30, 32, 40), glowMaterial(0xff566c, 0.74));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.2;
  sweep.add(column, ring);
  sweep.visible = false;
  scene.add(sweep);
  escapeBeam.visible = false;
  extractionFlash.hidden = false;
  const departure = createExtractionDeparture();
  extractionSequence = {
    shotCamera,
    sweep,
    column,
    ring,
    focus,
    bearing,
    departure,
    age: 0,
    gridVisible: false,
    musicPlaying: false,
  };
}

function updateExtractionSequence(elapsed) {
  const shot = extractionSequence;
  shot.age += elapsed;
  const { age, focus, shotCamera, sweep, column, ring } = shot;
  updateDecryptionWave(elapsed);
  if (age < extractionDepartureTime) {
    updateExtractionDeparture(shot.departure, shotCamera, age);
    return;
  }
  if (shot.departure) {
    disposeObjects([shot.departure.group]);
    shot.departure = null;
    extractionFlash.hidden = true;
    sweep.visible = true;
  }
  if (age >= 1.25 && !shot.musicPlaying) {
    shot.musicPlaying = true;
    playVictoryMusic();
  }
  if (age >= 2.35 && !shot.gridVisible) {
    shot.gridVisible = true;
    openingBackdrop.classList.add('extraction-outro');
    openingBackdrop.hidden = false;
  }
  if (age >= 3.15) {
    disposeObjects([sweep]);
    extractionSequence = null;
    showExtractionReport();
    return;
  }

  const angle = shot.bearing + age * 0.14;
  const distance = 155 + age * 7;
  shotCamera.position.set(
    focus.x + Math.sin(angle) * distance,
    Math.max(90, focus.y + 38 + 7 * age),
    focus.z + Math.cos(angle) * distance,
  );
  shotCamera.lookAt(focus.x, Math.max(24, focus.y - 16), focus.z);

  sweep.position.set(focus.x + (age - 1.55) * 66, 0, focus.z - 35);
  const toSupervisor = sun.position.clone().sub(sweep.position);
  column.position.copy(toSupervisor).multiplyScalar(0.5);
  column.scale.y = toSupervisor.length();
  column.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), toSupervisor.normalize());
  const pulse = Math.sin(Math.PI * Math.min(age / 2.55, 1));
  column.material.opacity = 0.24 * pulse;
  ring.material.opacity = 0.85 * pulse;

  const power = Math.min(1, (age - extractionDepartureTime) / 0.85);
  updateHoloads(shotCamera.position, age, elapsed, power);
  renderer.render(scene, shotCamera);
}

const syncOverlay = document.getElementById('gameOver');
const expandMap = createSectorSync({
  load: loadMapSection,
  prepare: prepareNextSector,
  commit: finishSector,
  pause(paused) {
    syncing = paused;
    updateReticleVisibility();
    syncOverlay.style.display = paused ? 'block' : 'none';
  },
  showLoading() {
    syncOverlay.style.color = '#8cffe8';
    syncOverlay.style.border = '1px solid #8cffe8';
    const dots = startLoadingDots(syncOverlay, 'CRACKING SECTOR ICE');
    const hints = startInterceptHints();
    return () => {
      clearInterval(dots);
      stopInterceptHints(hints);
    };
  },
  showFailure(error, retry) {
    console.error('Failed to set up sector', error);
    syncOverlay.innerText = 'SECTOR SYNC FAILED';
    syncOverlay.style.color = syncOverlay.style.borderColor = '#ff8b99';
    offerMapRetry(retry);
  },
});

function prepareNextSector(section) {
  const previous = activeSection;
  const id = sectionKey(section.x, section.z);
  const oldCars = cars;
  const oldPlanes = airplanes;
  const oldCount = pedestrians.length;
  const oldSupplyTimer = transportSupplyTimer;
  const tracing = airplanes.find((plane) => plane.userData.surveillance?.tracing);
  const patrol = tracing?.userData.surveillance;
  const oldRoute = patrol && { route: patrol.route, waypoint: patrol.waypoint };
  cars = [];
  airplanes = tracing ? [tracing] : [];
  // Setup runs synchronously while paused. The next sector's layout and
  // difficulty depend on its route index.
  try {
    activateSection(section);
    placeDataVault();
    spawnSectionTraffic(activeSection);
    addHackedBuildingMesh(previous);
  } catch (error) {
    if (dataVault) disposeObjects([dataVault]);
    dataVault = null;
    disposeObjects([...cars, ...airplanes.filter((p) => p !== tracing), ...pedestrians.splice(oldCount)]);
    transportSupplyTimer = oldSupplyTimer;
    cars = oldCars;
    airplanes = oldPlanes;
    if (patrol) Object.assign(patrol, oldRoute);
    const failed = sections.get(id);
    if (failed) {
      sections.delete(id);
      releaseSection(failed);
    }
    activeSection = previous;
    rebuildSectionWalls();
    rebuildRoadIndex(roads);
    mapAttribution.hidden = ![...sections.values()].some((tile) => tile.fromOpenStreetMap);
    throw error;
  }
  return { removed: [...oldCars, ...oldPlanes.filter((p) => p !== tracing)] };
}

function finishSector({ removed }) {
  takeDroppedKey();
  keysCollected++;
  clearMoonStrike();
  clearBuildingHighlight();
  if (hackActive) setHackActive(false);
  for (const entity of removed) {
    const { x, y, z } = entity.position;
    addExplosionVisual(x, y, z, 5);
  }
  disposeObjects(removed);
  if (keysCollected === 1) {
    flyButton.classList.remove('locked');
    document.getElementById('hackShortcut').textContent = 'F Hack';
  }
  updateChargeMeter();
  raiseMoonAlert();
  showKeyPickup();
}

function isSolidBuilding(building) {
  return !building.userData.isWall && !building.userData.isCleared;
}

function hackPenetrationDepth() {
  return keysCollected;
}

function findShotBlocker(ray, pierced = new Set()) {
  const depth = hackActive ? hackPenetrationDepth() : 0;
  for (const hit of raycastBuildings(ray, (building) => !building.userData.isCleared)) {
    if (hit.object.userData.isWall) return hit;
    if (pierced.has(hit.object)) continue;
    if (pierced.size >= depth) return hit;
    pierced.add(hit.object);
  }
  return null;
}

function shoot() {
  playLaserSound();
  const forwardDir = camera.getWorldDirection(new THREE.Vector3());
  const localOffset = new THREE.Vector3(playerLaserOriginX, playerLaserOriginY, playerLaserOriginZ);
  const origin = camera.position.clone().add(localOffset.applyQuaternion(camera.quaternion));

  // Aim from the reticle, and draw the beam from the offset muzzle.
  const ray = new THREE.Raycaster(camera.position, forwardDir, 0, playerShotRange);
  const vaultTargets = dataVault?.visible ? dataVault.userData.shotTargets : [];
  const targets = [...cars, ...pedestrians, ...vaultTargets];
  const target = ray.intersectObjects(targets, true)[0];
  ray.far = target?.distance ?? playerShotRange;
  const blocker = findShotBlocker(ray);
  let hitTarget = blocker ? null : target?.object;
  let laserEndPoint = blocker?.point ?? target?.point ?? ray.ray.at(playerShotRange, new THREE.Vector3());
  const muzzleDirection = laserEndPoint.clone().sub(origin);
  const muzzleRange = muzzleDirection.length();
  if (muzzleRange > 0) {
    const muzzleRay = new THREE.Raycaster(
      origin,
      muzzleDirection.multiplyScalar(1 / muzzleRange),
      0,
      muzzleRange,
    );
    const vaultHit = muzzleRay.intersectObjects(vaultTargets, false)[0];
    muzzleRay.far = vaultHit?.distance ?? muzzleRange;
    const muzzleBlocker = findShotBlocker(muzzleRay);
    if (muzzleBlocker) {
      laserEndPoint = muzzleBlocker.point;
      hitTarget = null;
    } else if (vaultHit) {
      laserEndPoint = vaultHit.point;
      hitTarget = vaultHit.object;
    }
  }

  const direction = new THREE.Vector3().subVectors(laserEndPoint, origin).normalize();
  const length = origin.distanceTo(laserEndPoint);
  const midpoint = new THREE.Vector3().addVectors(origin, direction.clone().multiplyScalar(length / 2));
  const laserGeometry = new THREE.CylinderGeometry(0.2, 0.2, length, 8);
  const laserMaterial = new THREE.MeshBasicMaterial({ color: 0x9ffff0 });
  const laser = new THREE.Mesh(laserGeometry, laserMaterial);
  laser.position.copy(midpoint);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  laser.setRotationFromQuaternion(quaternion);
  scene.add(laser);
  setTimeout(() => disposeObjects([laser]), 500);

  if (vaultTargets.includes(hitTarget)) {
    hitDataVault();
    return;
  }

  if (hitTarget) {
    let obj = hitTarget;
    while (obj && !obj.userData.type && obj.parent) obj = obj.parent;
    if (obj && ['car', 'pedestrian'].includes(obj.userData.type)) {
      const hitPosition = obj.position.clone();
      alertEnforcersNear(hitPosition, hitPosition, obj);

      if (obj.userData.type === 'car') {
        disposeObjects([obj]);
        const idx = cars.indexOf(obj);
        if (idx > -1) cars.splice(idx, 1);
        showTransportExplosion(obj.position.x, obj.position.y, obj.position.z);
        regenerateHealth(2);
        charge = Math.min(fullCharge, charge + transportCharge);
        updateChargeMeter();
      } else if (obj.userData.type === 'pedestrian') {
        disposeObjects([obj]);
        const idx = pedestrians.indexOf(obj);
        if (idx > -1) pedestrians.splice(idx, 1);
        createPedestrianExplosion(obj.position.x, obj.position.y, obj.position.z);
      }
    }
  }
}

function updateTraffic() {
  if (syncing || escaped) return;

  // Update cars
  cars.forEach((car) => moveTransport(car, sections, carElevation));

  // Update pedestrians
  pedestrians = pedestrians.filter((ped) => {
    if (ped.userData.bounceVelocity.lengthSq() > 1e-6) {
      const next = ped.position.clone().add(ped.userData.bounceVelocity);
      ped.position.copy(checkBuildingCollisions(ped.position, next, ped.userData.radius));
      ped.userData.bounceVelocity.multiplyScalar(0.9);
    }

    if (!isDead) updateEnforcerPursuit(ped, simulationStep);
    const pursuit = ped.userData.pursuit;
    let moveDir;
    if (pursuit && !isDead) {
      ped.userData.speed = angryPedestrianSpeed;
      const target = pursuit.searchPoint ?? pursuit.lastKnown;
      if (ped.position.distanceToSquared(target) <= 3 ** 2) {
        moveDir = new THREE.Vector3();
      } else if (escapeBeam) {
        if (!pursuit.steering) {
          pursuit.steering = new THREE.Vector3(target.x - ped.position.x, 0, target.z - ped.position.z)
            .normalize()
            .multiplyScalar(ped.userData.speed);
          pursuit.steerTimer = Math.random() * extractionSteeringInterval;
        }
        pursuit.steerTimer -= simulationStep;
        if (pursuit.steerTimer <= 0) {
          pursuit.steering = findPathAroundBuilding(ped, target, raycastBuildings);
          pursuit.steerTimer += extractionSteeringInterval;
        }
        moveDir = pursuit.steering;
      } else {
        moveDir = findPathAroundBuilding(ped, target, raycastBuildings);
      }
    } else {
      ped.userData.speed = pedestrianSpeed;
      const currentPos = ped.position.clone();
      moveDir = ped.userData.dir.clone().normalize();
      // Check for obstacles ahead
      const forwardRay = new THREE.Raycaster(currentPos, moveDir, 0, ped.userData.radius * 4);
      const intersects = raycastBuildings(forwardRay);

      // Check if stuck or penetrating
      const movementDelta = currentPos.distanceTo(ped.userData.lastPosition);
      if (movementDelta < ped.userData.speed * 0.2) {
        ped.userData.stuckTimer += 1;
        if (ped.userData.stuckTimer > 10) {
          // Lowered threshold to react faster
          const randomDir = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
          const unstuckPos = currentPos.clone().addScaledVector(randomDir, ped.userData.speed * 2);
          const unstuckCheck = checkBuildingCollisions(currentPos, unstuckPos, ped.userData.radius);
          if (!unstuckCheck.equals(currentPos)) {
            ped.userData.dir = randomDir;
            ped.userData.stuckTimer = 0;
            moveDir = randomDir;
          }
        }
      } else {
        ped.userData.stuckTimer = 0;
      }

      if (intersects.length > 0 && intersects[0].distance < ped.userData.radius * 4) {
        const normal = intersects[0].face.normal
          .clone()
          .applyQuaternion(intersects[0].object.quaternion)
          .normalize();
        const perpDir = new THREE.Vector3(-normal.z, 0, normal.x).normalize();

        const leftDir = perpDir;
        const rightDir = perpDir.clone().multiplyScalar(-1);
        const chosenDir = Math.random() < 0.5 ? leftDir : rightDir;

        const chosenRay = new THREE.Raycaster(currentPos, chosenDir, 0, ped.userData.radius * 4);
        const chosenIntersects = raycastBuildings(chosenRay);

        if (chosenIntersects.length > 0 && chosenIntersects[0].distance < ped.userData.radius * 2) {
          const altDir = chosenDir === leftDir ? rightDir : leftDir;
          const altRay = new THREE.Raycaster(currentPos, altDir, 0, ped.userData.radius * 4);
          const altIntersects = raycastBuildings(altRay);

          if (altIntersects.length > 0 && altIntersects[0].distance < ped.userData.radius * 2) {
            moveDir = normal;
          } else {
            moveDir = altDir;
          }
        } else {
          moveDir = chosenDir;
        }

        ped.userData.dir = moveDir.clone().normalize();
      }

      moveDir.multiplyScalar(ped.userData.speed);
      ped.userData.lastPosition.copy(currentPos);
    }

    // Pedestrian collision detection with other pedestrians
    const collisionThresholdSquared = (ped.userData.radius * 2) ** 2;
    let hasCollided = false;
    for (let otherPed of pedestrians) {
      if (otherPed === ped) continue;
      if (ped.position.distanceToSquared(otherPed.position) < collisionThresholdSquared) {
        hasCollided = true;
        const avoidDir = new THREE.Vector3().subVectors(ped.position, otherPed.position).normalize();
        ped.userData.bounceVelocity.addScaledVector(avoidDir, 0.5);
        otherPed.userData.bounceVelocity.addScaledVector(avoidDir, -0.5);
        const blendFactor = 0.3;
        ped.userData.dir.lerp(avoidDir, blendFactor).normalize();
        otherPed.userData.dir.lerp(avoidDir.clone().multiplyScalar(-1), blendFactor).normalize();
        break;
      }
    }

    const nextPos = ped.position.clone().add(moveDir);
    ped.position.copy(checkBuildingCollisions(ped.position, nextPos, ped.userData.radius));

    // Boundary clamping
    ped.position.x = Math.max(
      cityBounds.min.x + ped.userData.radius * 2,
      Math.min(cityBounds.max.x - ped.userData.radius * 2, ped.position.x),
    );
    ped.position.z = Math.max(
      cityBounds.min.z + ped.userData.radius * 2,
      Math.min(cityBounds.max.z - ped.userData.radius * 2, ped.position.z),
    );

    const targetPos = ped.position.clone().add(moveDir);
    ped.lookAt(targetPos.x, ped.position.y, targetPos.z);

    let canMove = true;
    cars.forEach((car) => {
      const d = ped.position.distanceTo(car.position);
      if (d < 5) {
        canMove = false;
        const avoidDir = new THREE.Vector3().subVectors(ped.position, car.position).normalize();
        const next = ped.position.clone().addScaledVector(avoidDir, ped.userData.speed);
        ped.position.copy(checkBuildingCollisions(ped.position, next, ped.userData.radius));
        ped.userData.bounceVelocity.addScaledVector(avoidDir, ped.userData.speed * 2);
      }
    });

    const playerDist = ped.position.distanceTo(camera.position);
    if (playerDist < 5) {
      createPedestrianExplosion(ped.position.x, ped.position.y, ped.position.z);
      disposeObjects([ped]);
      return false;
    }

    if (canMove && !hasCollided) {
      ped.userData.walkCycle += ped.userData.speed;
      const swing = Math.sin(ped.userData.walkCycle);
      ped.children.forEach((child) => {
        if (child.userData.isArm) {
          child.rotation.x = child.userData.isLeft ? -swing * 0.5 : swing * 0.5;
          if (child.children[0]) child.children[0].rotation.x = -swing * 0.3;
        } else if (child.userData.isLeg) {
          child.rotation.x = (child.userData.isLeft ? 1 : -1) * swing * 0.5;
          if (child.children[0]) child.children[0].rotation.x = -swing * 0.3;
        }
      });
    }

    // Pedestrian shooting logic
    if (pursuit?.seeing && !isDead) {
      ped.userData.shootTimer += 1;
      if (ped.userData.shootTimer >= pedestrianShootingInterval) {
        ped.userData.shootTimer = 0;

        // Calculate shooting origin and direction
        const localOffset = new THREE.Vector3(pedLaserOriginX, pedLaserOriginY, pedLaserOriginZ);
        const worldOffset = localOffset.clone().applyQuaternion(ped.quaternion);
        const origin = ped.position.clone().add(worldOffset);
        const direction = new THREE.Vector3().subVectors(camera.position, origin).normalize();
        const distanceToPlayer = origin.distanceTo(camera.position);

        // Check if player is out of range
        if (distanceToPlayer > pedestrianShootingRange) return true;

        // Check line-of-sight with all buildings (including walls)
        const raycaster = new THREE.Raycaster(origin, direction, 0, distanceToPlayer);
        const intersects = raycastBuildings(raycaster);

        // If any building blocks the shot and is closer than the player
        if (intersects.length > 0 && intersects[0].distance < distanceToPlayer) {
          return true; // Shot blocked by a building
        }
        if (dataVault?.visible && raycaster.intersectObjects(dataVault.userData.shotTargets, false).length) {
          return true;
        }

        // Play laser sound and create laser visual
        playLaserSound(true);
        const laserEndOffset = 1.0;
        const offsetDirection = direction.clone().multiplyScalar(-1);
        const laserEndPoint = camera.position.clone().add(offsetDirection.multiplyScalar(laserEndOffset));
        const laserLength = origin.distanceTo(laserEndPoint);
        const midpoint = origin.clone().add(direction.clone().multiplyScalar(laserLength / 2));
        const laserGeometry = new THREE.CylinderGeometry(0.2, 0.2, laserLength, 8);
        const laserMaterial = new THREE.MeshBasicMaterial({ color: 0xff0000 });
        const laser = new THREE.Mesh(laserGeometry, laserMaterial);
        laser.position.copy(midpoint);
        const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
        laser.setRotationFromQuaternion(quaternion);
        scene.add(laser);
        setTimeout(() => disposeObjects([laser]), 500);

        // Apply 70% hit chance for this shot
        if (Math.random() < 0.7) {
          reducePlayerHealth(1);
        }

        // Alert nearby pedestrians
        alertEnforcersNear(ped.position, camera.position, ped);
      }
    }
    return true;
  });

  checkCarCollisions();

  // Update airplanes
  airplanes.forEach((airplane) => {
    if (airplane.userData.surveillance) {
      if (!isDead) updateSurveillancePatrol(airplane, simulationStep);
      return;
    }
    const moveDir = airplane.userData.direction.clone();
    const step = airplane.userData.speed;

    if (
      airplane.position.x <= cityBounds.min.x ||
      airplane.position.x >= cityBounds.max.x ||
      airplane.position.z <= cityBounds.min.z ||
      airplane.position.z >= cityBounds.max.z
    ) {
      airplane.userData.direction.multiplyScalar(-1);
      airplane.rotation.y += Math.PI;
      airplane.position.x = Math.max(
        cityBounds.min.x + 1,
        Math.min(cityBounds.max.x - 1, airplane.position.x),
      );
      airplane.position.z = Math.max(
        cityBounds.min.z + 1,
        Math.min(cityBounds.max.z - 1, airplane.position.z),
      );
    } else {
      airplane.position.add(moveDir.multiplyScalar(step));
    }

    airplane.position.y = airplaneAltitude;
  });
  if (escapeBeam && !isDead) {
    extractionSweepTimer = Math.max(0, extractionSweepTimer - simulationStep);
    if (extractionSweepTimer === 0 && airplanes.some((airplane) => airplane.userData.surveillance?.inCone)) {
      playSkimmerSweep();
      extractionSweepTimer = 0.45;
    }
  }

  const wasHunting = huntingPedestrians > 0;
  huntingPedestrians = 0;
  sightedEnforcers = 0;
  for (const enforcer of pedestrians) {
    if (!enforcer.userData.pursuit) continue;
    huntingPedestrians++;
    if (enforcer.userData.pursuit.seeing) sightedEnforcers++;
  }
  if (huntingPedestrians > 0 && !wasHunting) {
    showMessage('Watchdogs are tracing you. Break sight and turn off the street.');
    playEnforcerSignal(true);
  } else if (huntingPedestrians === 0 && wasHunting) {
    showMessage('Watchdog trace dropped.');
    playEnforcerSignal(false);
  }
}

function updateExplosions() {
  const currentTime = performance.now();
  for (let i = explosions.length - 1; i >= 0; i--) {
    const explosion = explosions[i];
    const elapsed = (currentTime - explosion.userData.startTime) / 1000;
    explosion.scale.setScalar(1 + elapsed * 2);
    explosion.material.opacity = Math.max(0, 0.8 - elapsed);
    if (elapsed > 0.5) {
      disposeObjects([explosion]);
      explosions.splice(i, 1);
    }
  }
}

let hackActive = false;
let hackMoving = false;

function setHackActive(active) {
  if (active && hackPenetrationDepth() === 0) return;
  hackActive = active;
  hackMoving = false;
  flyButton.classList.toggle('active', active);
  if (!active) {
    camera.position.y = playerHeight;
    clearBuildingHighlight();
  }
  updateReticleVisibility();
}

function toggleHack() {
  if (hackPenetrationDepth() === 0) {
    showMessage('Hack locked. Secure the first encryption key.');
  } else if (!hackActive && charge <= 0) {
    showMessage('Hack offline. Breach a data transport to refill the buffer.');
  } else {
    setHackActive(!hackActive);
  }
}

function updateReticleVisibility() {
  const visible = gameplayReady && !isDead && !syncing && !escaped && !birdViewActive;
  document.getElementById('reticle').style.display = visible ? 'block' : 'none';
}

function projectOntoScan(point) {
  const projected = point.clone().project(birdCamera);
  return {
    x: ((projected.x + 1) * window.innerWidth) / 2,
    y: ((1 - projected.y) * window.innerHeight) / 2,
  };
}

function updateScanOverlay() {
  const visible = gameplayReady && birdViewActive && !isDead && !syncing && !escaped;
  scanOverlay.hidden = !visible;
  if (scanPassages) scanPassages.visible = visible;
  if (!visible) return;

  birdCamera.updateMatrixWorld(true);
  const playerPoint = camera.position.clone();
  playerPoint.y = 0;
  const forward = new THREE.Vector3(-Math.sin(camera.rotation.y), 0, -Math.cos(camera.rotation.y));
  const player = projectOntoScan(playerPoint);
  const facing = projectOntoScan(playerPoint.clone().addScaledVector(forward, 35));
  const heading = Math.atan2(facing.x - player.x, player.y - facing.y);
  scanHeading.style.transform = `translate(${player.x}px, ${player.y}px) translate(-50%, -50%) rotate(${heading}rad)`;

  const point = escapeBeam?.userData.site ?? droppedKey?.position ?? dataVault?.position;
  scanTarget.hidden = !point;
  const target = point ? projectOntoScan(point) : null;
  if (target) {
    const label = escapeBeam
      ? 'EXTRACTION POINT'
      : (droppedKey ? 'ENCRYPTION KEY · ' : 'VAULT · ') + activeSection.corporation.name;
    if (scanTarget.textContent !== label) scanTarget.textContent = label;
    scanTarget.classList.toggle('extraction', !!escapeBeam);
    const nearPlayer = Math.hypot(target.x - player.x, target.y - player.y) < 42;
    const labelY = nearPlayer ? Math.min(target.y - 12, player.y - 26) : target.y - 12;
    scanTarget.style.transform = `translate(${target.x}px, ${labelY}px) translate(-50%, -100%)`;
  }

  for (const section of sections.values()) {
    const center = section.box.getCenter(new THREE.Vector3());
    center.y = 0;
    const screen = projectOntoScan(center);
    section.scanLabel.hidden =
      Math.hypot(screen.x - player.x, screen.y - player.y) < 25 ||
      (target && Math.hypot(screen.x - target.x, screen.y - target.y) < 45);
    section.scanLabel.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`;
  }
}

const highlightedBuildings = new Map();
let hackPreview;
let hackSweepPhase = 0;

function restoreBuildingHighlight(building, highlight) {
  building.material = highlight.originalMaterial;
  scene.remove(highlight.sweep);
  highlightedBuildings.delete(building);
}

function clearBuildingHighlight() {
  for (const [building, highlight] of highlightedBuildings) restoreBuildingHighlight(building, highlight);
}

function updateBuildingHighlight(elapsed) {
  const direction = camera.getWorldDirection(new THREE.Vector3());
  const ray = new THREE.Raycaster(camera.position, direction, 0, playerShotRange);
  if (dataVault?.visible) {
    const vaultHit = ray.intersectObjects(dataVault.userData.shotTargets, false)[0];
    if (vaultHit) ray.far = vaultHit.distance;
  }
  const pierced = new Set();
  findShotBlocker(ray, pierced);
  for (const [building, highlight] of highlightedBuildings) {
    if (!pierced.has(building)) restoreBuildingHighlight(building, highlight);
  }
  if (pierced.size === 0) return;

  if (!hackPreview) {
    hackPreview = {
      wireMaterials: new Map(),
      sweepMaterial: glowMaterial(0xd8a2ff, 0.25),
      sweepGeometry: new THREE.PlaneGeometry(1, 1),
    };
  }
  if (highlightedBuildings.size === 0) hackSweepPhase = 0;
  for (const building of pierced) {
    if (highlightedBuildings.has(building)) continue;
    const sweep = new THREE.Mesh(hackPreview.sweepGeometry, hackPreview.sweepMaterial);
    sweep.rotation.x = -Math.PI / 2;
    const box = building.userData.box;
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(sweep.position);
    sweep.scale.set(size.x + 1.8, size.z + 1.8, 1);
    scene.add(sweep);
    const color = building.material.emissive?.getHex() ?? 0x8affe2;
    let wireMaterial = hackPreview.wireMaterials.get(color);
    if (!wireMaterial) {
      wireMaterial = glowMaterial(color, 0.45);
      wireMaterial.wireframe = true;
      hackPreview.wireMaterials.set(color, wireMaterial);
    }
    highlightedBuildings.set(building, { originalMaterial: building.material, sweep });
    building.material = wireMaterial;
  }
  hackSweepPhase = (hackSweepPhase + elapsed * 0.85) % 1;
  for (const [building, { sweep }] of highlightedBuildings) {
    const { min, max } = building.userData.box;
    sweep.position.y = min.y + (max.y - min.y) * hackSweepPhase;
  }
  const pulse = Math.sin(hackSweepPhase * Math.PI);
  hackPreview.sweepMaterial.opacity = pulse * 0.34;
  for (const material of hackPreview.wireMaterials.values()) material.opacity = 0.38 + pulse * 0.42;
}

let previousFrameTime;
let pendingSimulationTime = 0;

function updatePlayer() {
  const currentPos = camera.position.clone();
  const nextPos = movementDelta(camera.rotation.y, keys, movementDirection, moveSpeed).add(currentPos);
  nextPos.y = playerHeight;
  const resolvedPosition = checkBuildingCollisions(currentPos, nextPos, playerRadius);

  if (hackActive) {
    alertEnforcersNear(resolvedPosition);
    hackMoving = (resolvedPosition.x - currentPos.x) ** 2 + (resolvedPosition.z - currentPos.z) ** 2 > 1e-8;
    charge = drainBuffer(charge, hackMoving, simulationStep);
    updateChargeMeter();
    if (charge <= 0) {
      setHackActive(false);
      showMessage('Buffer dry. Hack offline.');
    }
  }

  // Apply collision check for player movement in both modes
  camera.position.copy(resolvedPosition);
  camera.position.y = playerHeight;

  updateLook(simulationStep);
}

function updateHoloads(viewpoint, time, elapsed, power = 1) {
  for (const ad of neonAds) {
    ad.visible = viewpoint != null && ad.position.distanceToSquared(viewpoint) < 670 ** 2;
    if (!ad.visible) continue;
    const { phase, restY, material } = ad.userData;
    const signal = Math.sin(time * 1.6 + phase);
    const flicker = 0.15 + 0.42 * Math.sin(time * 8 + phase) ** 2;
    ad.rotation.y += 0.6 * elapsed;
    ad.position.y = restY + signal * 1.4;
    material.opacity = (0.82 + 0.15 * signal) * (power + (1 - power) * flicker);
  }
}

function animate(frameTime) {
  if (escaped && !extractionSequence) return;
  requestAnimationFrame(animate);
  const elapsed = Math.min(0.1, (frameTime - (previousFrameTime ?? frameTime)) / 1000);
  previousFrameTime = frameTime;
  if (!sceneLoaded) return;
  if (extractionSequence) {
    updateExtractionSequence(elapsed);
    return;
  }

  if (gameplayReady) pendingSimulationTime += elapsed;
  while (!isDead && !syncing && !escaped && pendingSimulationTime + 1e-9 >= simulationStep) {
    pendingSimulationTime -= simulationStep;
    updateTraffic();
    if (!isDead) {
      updateTransportSupply(simulationStep);
      updatePlayer();
      updateKeyPickup(simulationStep);
      updateEscape();
      if (!syncing && !escaped) updateMoon(simulationStep);
    }
  }
  if (escaped) return;
  updateArenaStatus();
  if (isDead || syncing || escaped) pendingSimulationTime = 0;

  updateExplosions();
  updateVaultBeacon(elapsed);
  updateDroppedKey(droppedKey, elapsed);
  updateVaultBurst(elapsed);
  updateSkimmerSweep(elapsed);
  updateEscapeBeam(escapeBeam, elapsed);
  updateMoonBlast(moonBlast, elapsed);
  const time = frameTime / 1000;
  updateHoloads(birdViewActive ? null : camera.position, time, elapsed);

  if (enableWallAnimation) {
    const cameraPos = camera.position;
    wallParticleSystems.forEach((system) => {
      if (!system.userData.wall.userData.isPassable) {
        const positions = system.geometry.attributes.position.array;
        const speeds = system.userData.speeds;
        const baseYs = system.userData.baseYs;
        const distToWall = Math.min(cameraPos.distanceTo(system.position), 200);
        const detailFactor = 1 - distToWall / 200;
        system.material.opacity = Math.max(0.2, detailFactor * 0.8);
        for (let i = 0; i < positions.length / 3; i++) {
          positions[i * 3 + 1] += speeds[i] * elapsed * 60;
          if (positions[i * 3 + 1] > wallHeight) {
            positions[i * 3 + 1] = baseYs[i];
          }
        }
        system.geometry.attributes.position.needsUpdate = true;
      }
    });
  }

  const canHighlight = hackActive && !isDead && !syncing && !escaped;
  if (canHighlight) updateBuildingHighlight(elapsed);
  else clearBuildingHighlight();
  chargeMeter.classList.toggle('pulse', canHighlight);

  const mapView = isDead || birdViewActive;
  if (mapView) {
    const center = cityBounds.getCenter(new THREE.Vector3());
    const size = cityBounds.getSize(new THREE.Vector3());
    const fieldOfView = Math.tan((birdCamera.fov * Math.PI) / 360);
    const span = Math.max(size.z, size.x / birdCamera.aspect);
    birdCamera.position.set(center.x, (span * 0.55) / fieldOfView + wallHeight, center.z);
    birdCamera.lookAt(center.x, 0, center.z);
    birdCamera.rotation.y += Math.PI;
  }
  updateScanOverlay();
  if (scanPassages?.visible) scanPassages.material.opacity = 0.78 + 0.22 * Math.sin(time * 2.8);
  renderer.render(scene, mapView ? birdCamera : camera);
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  birdCamera.aspect = window.innerWidth / window.innerHeight;
  birdCamera.updateProjectionMatrix();
  if (extractionSequence) {
    extractionSequence.shotCamera.aspect = camera.aspect;
    extractionSequence.shotCamera.updateProjectionMatrix();
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (isDead) {
    showNoiseOverlay();
  }
});

const {
  playLaserSound,
  playEnforcerSignal,
  playExplosionSound,
  playVictoryMusic,
  playSkimmerSweep,
  playVaultFracture,
  playMoonWarning,
  playDeath,
  playPickup,
  playDeparture,
  startMusicOnInteraction,
  stopAudio,
} = createAudio({
  finished: () => isDead || escaped,
  extracting: () => !!escapeBeam,
  ready: () => gameplayReady,
});
document.addEventListener('click', startMusicOnInteraction);

const { keys, movementDirection, hasTouchControls, showDesktopHints, flyButton, updateLook } = bindControls({
  camera,
  canPlay: () => gameplayReady && !isDead && !syncing && !escaped,
  toggleHack,
  toggleScan,
  shoot,
  startMusicOnInteraction,
});

function flashResourceMeter(meter, state) {
  if (state === 'damaged' && meter.classList.contains('damaged')) return;
  const restart = meter.classList.contains(state);
  clearTimeout(resourceFlashTimeouts.get(meter));
  meter.classList.remove('damaged');
  meter.classList.remove('restored');
  if (restart) void meter.offsetWidth;
  meter.classList.add(state);
  resourceFlashTimeouts.set(
    meter,
    setTimeout(() => meter.classList.remove(state), 400),
  );
}

function reducePlayerHealth(amount) {
  playerHealth = Math.max(0, playerHealth - amount);
  healthDisplay.innerText = 'LINK INTEGRITY ' + playerHealth + '%';
  flashResourceMeter(healthDisplay, 'damaged');

  // Use the same hit indicator effect as when shot
  const hitIndicator = document.getElementById('hitIndicator');
  hitIndicator.style.animation = 'blink 0.5s';
  setTimeout(() => {
    hitIndicator.style.animation = '';
  }, 500);

  if (playerHealth <= 0) {
    showDeathScreen();
  }
}

function regenerateHealth(amount = 1) {
  if (!isDead && playerHealth < 100 && amount > 0) {
    playerHealth = Math.min(100, playerHealth + amount);
    healthDisplay.innerText = 'LINK INTEGRITY ' + playerHealth + '%';
    flashResourceMeter(healthDisplay, 'restored');
  }
}
playOpening();
