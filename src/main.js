import {
  createSupervisor,
  isModelAsset,
  createWatchdog,
  poseWatchdog,
  poseAircraft,
  poseTransport,
} from './models.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  createSky,
  orientDistrict,
  updateDistrict,
  pavement,
  beginPulse,
  setSectorStyle,
  decryptSector,
  setXRay,
  openIce,
} from './district.js';
import { bindControls } from './controls.js';
import {
  packetBurst,
  createWallParticles,
  updateWallParticles,
  moonStrikeRadius,
  updateEscapeBeam,
  updateDroppedKey,
  createMoonBlast,
  updateMoonBlast,
} from './effects.js';
import { createSectorSync } from './transition.js';
import * as THREE from 'three';
import { sectionKey, sectionBounds, sectionDirections, wallHeight, isPointInSection } from './grid.js';
import { createCollisionIndex, buildCollisionEdges } from './collision.js';
import { createMapLoader, generateMapData } from './maps.js';
import { createSitePlanner } from './sites.js';
import { getSpawnRoads, rebuildRoadIndex, findPathAroundBuilding } from './navigation.js';
import { createAudio } from './audio.js';
import { movementDelta, drainBuffer, simulationStep } from './player.js';
import {
  playerHeight,
  playerRadius,
  fullCharge,
  cyberpunkColors,
  pedestrianAlertDistance,
  arenaRoute,
  supervisorUnlockKeys,
  escapeRadius,
} from './config.js';
import { createHud } from './hud.js';
import { createTraffic } from './traffic.js';
import { createSurveillance } from './surveillance.js';
import { createExtraction } from './extraction.js';
import { createProgression } from './progression.js';
const state = {
  cars: [],
  pedestrians: [],
  neonAds: [],
  airplanes: [],
  buildings: [],
  roads: [],
  charge: 0,
  isDead: false,
  syncing: false,
  huntingPedestrians: 0,
  sightedEnforcers: 0,
  transportSupplyTimer: 0,
  activeSection: null,
  gameplayReady: false,

  keysCollected: 0,
  dataVault: null,
  droppedKey: null,
  extractionSite: null,
  escapeBeam: null,
  escaped: false,
  extractionSequence: null,
  moonHeat: 0,
  moonStrikeProgress: 0,
  moonAttack: null,
  birdViewActive: false,
  hackActive: false,
  hackMoving: false,
};

const { rebuildBuildingIndex, buildingsInBounds, raycastBuildings, isSpawnClear, checkBuildingCollisions } =
  createCollisionIndex();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x040348);
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 10000);
camera.rotation.order = 'YXZ';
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
const groundMaterial = pavement();
scene.add(createSky());
const ground = new THREE.Mesh(groundGeometry, groundMaterial);
ground.rotation.x = -Math.PI / 2;

const sun = createSupervisor();
sun.position.set(0, 1000, 0);
sun.visible = false;

const transportCharge = 5;

const explosions = [];
const passages = [];

const cityBounds = new THREE.Box3();
let wallParticleSystems = [];
let walls = [];

const sections = new Map();
const liveBuildings = new Map();

let playerHealth = 100;

const pedestrianElevation = 2.25;

const carGeometry = new RoundedBoxGeometry(9, 4.5, 3, 1, 0.52);
carGeometry.translate(0, 4.5 / 2, 0);

const { loadMapSection, buildMapSection } = createMapLoader({
  disposeObjects,
  cyberpunkColors,
  useGeneratedMap: location.protocol === 'file:',
});

const corporations = [
  { name: 'Veyrspan Data', glyph: 'M1 4H9L16 18L23 4H31L16 31Z M13 4H19L16 10Z', color: 0x799aff },
  { name: 'Nullglass Exchange', glyph: 'M2 5H8L23 20V5H30V28H24L9 13V28H2Z', color: 0xff78d3 },
  {
    name: 'Cindervane Logic',
    glyph: 'M16 1L30 9L24 13L16 9L9 13V20L16 24L24 20L30 24L16 32L2 24V9Z',
    color: 0x84df93,
  },
  { name: 'Sablevector Relay', glyph: 'M3 3H30L24 10H12L30 23L24 30H2L7 23H18L1 10Z', color: 0x8ce3ff },
  { name: 'Korrivex Transit', glyph: 'M3 2H10V14L21 2H30L17 16L30 30H21L10 19V30H3Z', color: 0xa4a6f7 },
  { name: 'Nacreline Storage', glyph: 'M1 16L16 1L31 16L16 31Z M10 16L16 10L22 16L16 22Z', color: 0xe5f2ff },
  { name: 'Duskframe Works', glyph: 'M2 3H19L30 14V19L19 30H2Z M10 10V23H16L22 16L16 10Z', color: 0xdb96bc },
  { name: 'Virelock Security', glyph: 'M1 4H8L16 21L24 4H31L19 29H13Z M14 4H18V13H14Z', color: 0x75c0ec },
  { name: 'Vespercoil Networks', glyph: 'M2 3H30L25 10H7Z M9 13H23L16 30Z', color: 0xc3e89c },
];

const playerShotRange = 1000;
const playerLaserOriginX = 0;
const playerLaserOriginY = -0.5;
const playerLaserOriginZ = -1;

const pedLaserOriginX = 0.7;
const pedLaserOriginY = 1.5;
const pedLaserOriginZ = 0;

const moveSpeed = 1.0;

const pedestrianSpeed = 0.22;
const angryPedestrianSpeed = 0.4;
const extractionSteeringInterval = 0.15;
const pedestrianShootingInterval = 60;
const pedestrianShootingRange = 120;
const enableWallAnimation = true;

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
  context.save();
  context.translate(66, 66);
  context.scale(3.8, 3.8);
  context.fillStyle = '#fff';
  context.fill(new Path2D(section.corporation.glyph), 'evenodd');
  context.restore();
  context.font = '900 76px system-ui';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.shadowBlur = 32;
  context.fillStyle = 'rgba(255, 255, 255, .65)';
  context.fillText(name.toUpperCase(), 578, canvas.height / 2, 757);
  context.shadowBlur = 8;
  context.fillStyle = '#fff';
  context.fillText(name.toUpperCase(), 578, canvas.height / 2, 757);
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
    state.neonAds.push(sign);
  }
}

let sceneLoaded = false;

const extractionStrikeRadius = 38;
const supervisorLockAlert = document.getElementById('supervisorLockAlert');

const { blocksObjectiveSite, siteClear, streetObjective, findOffRoadSpawn } = createSitePlanner({
  playerRadius,
  playerHeight,
  escapeRadius,
  buildingsInBounds,
  checkBuildingCollisions,
});

let firstMoonLock = true;
let moonRing;
let moonBlast;
const openingStageDuration = 1600;
const interceptionDuration = 1600;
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
const mapAttribution = document.getElementById('mapAttribution');
let hintIndex = Math.floor(Math.random() * interceptionHints.length);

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
      if (child.geometry && child.geometry !== carGeometry && !isModelAsset(child.geometry)) {
        geometries.add(child.geometry);
      }
      if (child.material && child.material !== wallMaterial) {
        materials.add(child.material);
      }
    });
  }
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

const wallThickness = 5;
const wallBuffer = 10;
const wallMaterial = new THREE.MeshBasicMaterial({ visible: false });

function rebuildSectionWalls() {
  disposeObjects([...walls, ...wallParticleSystems]);
  walls = [];
  wallParticleSystems = [];

  cityBounds.makeEmpty();
  for (const section of sections.values()) {
    const { box, x, z } = section;
    cityBounds.union(box);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    for (const [direction, offset] of Object.entries(sectionDirections)) {
      if (sections.has(sectionKey(x + offset.x, z + offset.z))) {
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
      if (enableWallAnimation) {
        const particles = createWallParticles(wall, alongX ? 'x' : 'z');
        if (particles) {
          scene.add(particles);
          wallParticleSystems.push(particles);
        }
      }
    }
  }

  const center = cityBounds.getCenter(new THREE.Vector3());
  const size = cityBounds.getSize(new THREE.Vector3());
  const margin = 2 * (wallBuffer + wallThickness);
  ground.position.set(center.x, 0, center.z);
  ground.scale.set(size.x + margin, size.z + margin, 1);

  const residentSections = Array.from(sections.values());
  state.buildings = [...new Set(residentSections.flatMap((section) => section.buildings)), ...walls];
  state.roads = residentSections.flatMap((section) => section.roads);
  rebuildBuildingIndex(state.buildings);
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

  state.neonAds = state.neonAds.filter((ad) => !section.holoAds.includes(ad));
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
  if (state.extractionSite?.point) {
    // Keep the original spawn clear when another sector includes overlapping geometry.
    section.buildings = section.buildings.filter((building) => {
      if (!blocksObjectiveSite(building, state.extractionSite.point, state.extractionSite.radius))
        return true;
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
  setSectorStyle(section);
  section.holoAds = [];
  section.scanLabel = document.createElement('div');
  section.scanLabel.className = 'scanSectorLabel';
  section.scanLabel.textContent = section.corporation.name;
  hud.scanSectors.appendChild(section.scanLabel);
  sections.set(sectionId, section);
  scene.add(section.group);
  for (const [key, previous] of sections) {
    if (Math.abs(previous.x) > 1 || Math.abs(previous.z) > 1) {
      releaseSection(previous);
      sections.delete(key);
    }
  }
  state.activeSection = section;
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
    state.roads.push(route);
    section.spawnRoads = getSpawnRoads(section);
  }
  rebuildRoadIndex(state.roads);
}

function spawnSectionTraffic(section) {
  traffic.spawnCars(section);
  if (state.activeSection.routeIndex > 0) spawnPedestrians(section);
  spawnNeonAdsByBuildings(section);
  if (surveillance.isPatrolSector()) surveillance.spawnAirplanes(section);
  hud.updateChargeMeter();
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

let skipOpening = false;
function waitForOpeningStage(duration = openingStageDuration) {
  if (skipOpening) return Promise.resolve();
  return new Promise((resolve) => {
    function finish(event) {
      if (event) skipOpening = true;
      clearTimeout(timer);
      window.removeEventListener('pointerdown', finish);
      window.removeEventListener('keydown', finish);
      resolve();
    }
    const timer = setTimeout(finish, duration);
    window.addEventListener('pointerdown', finish);
    window.addEventListener('keydown', finish);
  });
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
    state.extractionSite = findOffRoadSpawn(origin);
    if (!state.extractionSite) {
      const start = arenaRoute[0];
      const bounds = sectionBounds(start.x, start.z);
      origin = buildMapSection(start.x, start.z, bounds.box, generateMapData(start.x, start.z, bounds));
      activateSection(origin);
      state.extractionSite = findOffRoadSpawn(origin);
    }
    if (!state.extractionSite) {
      showOpeningStage('error', 'NO SAFE JACK-IN POINT');
      offerMapRetry(loadInitialSection);
      return;
    }
    camera.position.copy(state.extractionSite.point);
    camera.position.y = playerHeight;
    camera.rotation.set(0.055, -Math.PI / 4, 0);
    orientDistrict(camera.rotation.y);
    if (!reducedMotion.matches && !skipOpening) beginPulse(camera.position, 'entry');
    progression.placeDataVault();
    spawnSectionTraffic(state.activeSection);
    scene.add(directionalLight, ambientLight, ground, sun);
    sceneLoaded = true;
    startGameplay();
  } catch (error) {
    console.error('Failed to set up initial sector', error);
    if (state.dataVault) disposeObjects([state.dataVault]);
    state.dataVault = null;
    disposeObjects(state.cars);
    state.cars = [];
    state.extractionSite = null;
    showOpeningStage('error', 'SECTOR SYNC FAILED');
    offerMapRetry(loadInitialSection);
  }
}

function startGameplay() {
  openingBackdrop.hidden = true;
  introDiv.hidden = true;
  interceptHint.hidden = true;
  state.gameplayReady = true;
  hud.arenaStatus.hidden = false;
  if (showDesktopHints) document.getElementById('info').style.display = 'block';
  if (hasTouchControls) document.getElementById('controls').style.display = 'block';
  hud.chargeMeter.style.display = 'block';
  hud.healthDisplay.style.display = 'block';
  hud.updateReticleVisibility();
  document.body.classList.toggle('touch', hasTouchControls);
  hud.updateArenaStatus();
  hud.showMessage(
    hasTouchControls
      ? 'Left stick to move · Aim with the right stick · Release to fire'
      : 'Click to capture mouse   /   Esc to release',
    5800,
  );
  document.getElementById('message').dataset.onboarding = '';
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
  const enforcerCount = Math.min(
    18 + state.activeSection.routeIndex * 2,
    4 + state.activeSection.routeIndex * 4,
  );
  const entrySector = sections.get(sectionKey(arenaRoute[0].x, arenaRoute[0].z));
  const introSite =
    state.activeSection.routeIndex === 1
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

    const torso = createWatchdog();
    torso.position.set(currentPos.x, pedestrianElevation, currentPos.z);
    torso.userData = {
      type: 'pedestrian',
      dir: new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize(),
      speed: pedestrianSpeed,
      walkCycle: 0,
      pursuit: null,
      sightTimer: Math.random() * surveillance.enforcerSightInterval,
      shootTimer: 0,
      radius: 1.5,
      bounceVelocity: new THREE.Vector3(),
      stuckTimer: 0,
      lastPosition: currentPos.clone(),
    };

    poseWatchdog(torso, false);
    state.pedestrians.push(torso);
    scene.add(torso);
    spawned++;
  }
}

function addExplosionVisual(x, y, z, radius, color) {
  const explosion = packetBurst(color, radius * 1.65);
  explosion.position.set(x, y, z);
  explosion.userData.startTime = performance.now();
  scene.add(explosion);
  explosions.push(explosion);
}

function showTransportExplosion(x, y, z) {
  addExplosionVisual(x, y + 2, z, 4, 0x56ffdc);
  audio.playExplosionSound();
}

function createPedestrianExplosion(x, y, z) {
  addExplosionVisual(x, y, z, 2, 0xff3769);
  audio.playExplosionSound();

  const distanceToPlayer = camera.position.distanceTo(new THREE.Vector3(x, y, z));
  if (distanceToPlayer < 10 && !state.isDead) {
    reducePlayerHealth(5);
  }
}

function toggleScan() {
  state.birdViewActive = !state.birdViewActive;
  document.getElementById('map-button').classList.toggle('active', state.birdViewActive);
  hud.updateReticleVisibility();
}

function showDeathScreen() {
  if (state.isDead) return;
  state.isDead = true;
  clearMoonStrike(true);
  if (document.pointerLockElement) document.exitPointerLock();
  state.birdViewActive = true;
  retryMapButton.hidden = true;
  retryMapButton.onclick = null;
  document.getElementById('reticle').style.display = 'none';
  const gameOverDiv = document.getElementById('gameOver');
  gameOverDiv.style.display = 'block';
  gameOverDiv.innerText = 'LINK SEVERED';
  gameOverDiv.style.color = '#ff8b99';
  gameOverDiv.style.border = '1px solid #ff8b99';
  if (hasTouchControls) document.getElementById('controls').style.display = 'none';
  document.body.classList.remove('hack');
  document.body.classList.add('severed');
  hud.showNoiseOverlay();
  hud.arenaStatus.hidden = true;
  const score = document.createElement('small');
  score.textContent =
    state.keysCollected +
    ' / ' +
    arenaRoute.length +
    ' KEYS  ·  ' +
    state.activeSection.corporation.name.toUpperCase();
  gameOverDiv.append(score);
  const retry = document.createElement('button');
  retry.textContent = 'Reconnect';
  retry.onclick = () => location.reload();
  gameOverDiv.append(retry);

  audio.stopAudio();

  audio.playDeath();
}

function raiseMoonAlert() {
  if (state.keysCollected >= supervisorUnlockKeys) {
    sun.visible = true;
    state.moonHeat = Math.max(state.moonHeat, state.keysCollected * 8);
  }
}

function clearMoonStrike(keepBlast = false) {
  state.moonAttack = null;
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
  if (state.keysCollected < supervisorUnlockKeys) return;
  const extracting = Boolean(state.escapeBeam);
  if (extracting) state.moonHeat = Math.min(100, state.moonHeat + 5 * step);

  if (!state.moonAttack) {
    // Apply current heat even during a cooldown that started at a lower heat.
    const cooldown = 9.5 - state.moonHeat * 0.075 - (extracting ? 0.85 : 0);
    state.moonStrikeProgress += step / cooldown;
    if (state.moonStrikeProgress < 1) return;
    state.moonStrikeProgress = 0;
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
    const trackTime = firstMoonLock && !extracting ? 1.25 : 0.75 - state.moonHeat * 0.002;
    state.moonAttack = { phase: 'track', time: trackTime, radius };
    return;
  }

  state.moonAttack.time -= step;
  if (state.moonAttack.phase === 'track') {
    moonRing.position.set(camera.position.x, 0.18, camera.position.z);
    if (state.moonAttack.time <= 0) {
      state.moonAttack.phase = 'lock';
      state.moonAttack.time = extracting ? 0.72 : firstMoonLock ? 1.2 : 0.85;
      firstMoonLock = false;
      moonRing.material.color.setHex(0xff2020);
      supervisorLockAlert.hidden = false;
      audio.playMoonWarning(state.moonAttack.time);
    }
  } else if (state.moonAttack.time <= 0 && state.moonAttack.phase === 'lock') {
    supervisorLockAlert.hidden = true;
    const target = moonRing.position;
    const radius = state.moonAttack.radius;
    fireMoonBlast(target, radius);
    state.moonAttack = { phase: 'beam', time: 0.3 };
    if (Math.hypot(camera.position.x - target.x, camera.position.z - target.z) < radius) {
      reducePlayerHealth(25);
    }
  } else if (state.moonAttack.time <= 0) {
    clearMoonStrike(true);
  }
}

const syncOverlay = document.getElementById('gameOver');
const expandMap = createSectorSync({
  load: loadMapSection,
  prepare: prepareNextSector,
  commit: finishSector,
  pause(paused) {
    state.syncing = paused;
    hud.updateReticleVisibility();
    syncOverlay.style.display = paused ? 'block' : 'none';
    syncOverlay.classList.toggle('syncing', paused);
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
  const previous = state.activeSection;
  const id = sectionKey(section.x, section.z);
  const oldCars = state.cars;
  const oldPlanes = state.airplanes;
  const oldCount = state.pedestrians.length;
  const oldSupplyTimer = state.transportSupplyTimer;
  const tracing = state.airplanes.find((plane) => plane.userData.surveillance?.tracing);
  const patrol = tracing?.userData.surveillance;
  const oldRoute = patrol && { route: patrol.route, waypoint: patrol.waypoint };
  state.cars = [];
  state.airplanes = tracing ? [tracing] : [];
  // Setup runs synchronously while paused. The next sector's layout and
  // difficulty depend on its route index.
  try {
    activateSection(section);
    progression.placeDataVault();
    spawnSectionTraffic(state.activeSection);
    decryptSector(previous);
  } catch (error) {
    if (state.dataVault) disposeObjects([state.dataVault]);
    state.dataVault = null;
    disposeObjects([
      ...state.cars,
      ...state.airplanes.filter((p) => p !== tracing),
      ...state.pedestrians.splice(oldCount),
    ]);
    state.transportSupplyTimer = oldSupplyTimer;
    state.cars = oldCars;
    state.airplanes = oldPlanes;
    if (patrol) Object.assign(patrol, oldRoute);
    const failed = sections.get(id);
    if (failed) {
      sections.delete(id);
      releaseSection(failed);
    }
    state.activeSection = previous;
    rebuildSectionWalls();
    rebuildRoadIndex(state.roads);
    mapAttribution.hidden = ![...sections.values()].some((tile) => tile.fromOpenStreetMap);
    throw error;
  }
  return { previous, removed: [...oldCars, ...oldPlanes.filter((p) => p !== tracing)] };
}

function finishSector({ previous, removed }) {
  if (!reducedMotion.matches) {
    const passage = openIce(previous, state.activeSection);
    passages.push(passage);
    scene.add(passage);
  }
  progression.takeDroppedKey();
  state.keysCollected++;
  clearMoonStrike();
  clearBuildingHighlight();
  if (state.hackActive) setHackActive(false);
  disposeObjects(removed);
  if (state.keysCollected === 1) {
    flyButton.classList.remove('locked');
    document.getElementById('hackShortcut').textContent = 'Hack';
  }
  hud.updateChargeMeter();
  raiseMoonAlert();
  progression.showKeyPickup();
}

function isSolidBuilding(building) {
  return !building.userData.isWall && !building.userData.isCleared;
}

function hackPenetrationDepth() {
  return state.keysCollected;
}

function findShotBlocker(ray, pierced = new Set()) {
  const depth = state.hackActive ? hackPenetrationDepth() : 0;
  for (const hit of raycastBuildings(ray, (building) => !building.userData.isCleared)) {
    if (hit.object.userData.isWall) return hit;
    if (pierced.has(hit.object)) continue;
    if (pierced.size >= depth) return hit;
    pierced.add(hit.object);
  }
  return null;
}

function shoot() {
  if (state.birdViewActive) return;
  if (!reducedMotion.matches)
    document.getElementById('reticle').animate([{ scale: '1.4' }, { scale: '1' }], { duration: 140 });
  audio.playLaserSound();
  const forwardDir = camera.getWorldDirection(new THREE.Vector3());
  const localOffset = new THREE.Vector3(playerLaserOriginX, playerLaserOriginY, playerLaserOriginZ);
  const origin = camera.position.clone().add(localOffset.applyQuaternion(camera.quaternion));

  // Aim from the reticle, and draw the beam from the offset muzzle.
  const ray = new THREE.Raycaster(camera.position, forwardDir, 0, playerShotRange);
  const vaultTargets = state.dataVault?.visible ? state.dataVault.userData.shotTargets : [];
  const targets = [...state.cars, ...state.pedestrians, ...vaultTargets];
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
  const laserGeometry = new THREE.CylinderGeometry(0.06, 0.04, length, 8);
  const laserMaterial = new THREE.MeshBasicMaterial({ color: 0x9ffff0 });
  const laser = new THREE.Mesh(laserGeometry, laserMaterial);
  laser.position.copy(midpoint);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  laser.setRotationFromQuaternion(quaternion);
  scene.add(laser);
  setTimeout(() => disposeObjects([laser]), 145);

  if (hitTarget && !reducedMotion.matches)
    document.getElementById('reticle').animate(
      [
        { rotate: '45deg', color: '#ffdf84' },
        { rotate: '45deg', color: '#fff' },
      ],
      { duration: 190 },
    );
  if (!hitTarget && blocker)
    addExplosionVisual(laserEndPoint.x, laserEndPoint.y, laserEndPoint.z, 0.9, 0x9fffea);
  if (vaultTargets.includes(hitTarget)) {
    progression.hitDataVault();
    return;
  }

  if (hitTarget) {
    let obj = hitTarget;
    while (obj && !obj.userData.type && obj.parent) obj = obj.parent;
    if (obj && ['car', 'pedestrian'].includes(obj.userData.type)) {
      const hitPosition = obj.position.clone();
      surveillance.alertEnforcersNear(hitPosition, hitPosition, obj);

      if (obj.userData.type === 'car') {
        disposeObjects([obj]);
        const idx = state.cars.indexOf(obj);
        if (idx > -1) state.cars.splice(idx, 1);
        showTransportExplosion(obj.position.x, obj.position.y, obj.position.z);
        regenerateHealth(2);
        state.charge = Math.min(fullCharge, state.charge + transportCharge);
        hud.updateChargeMeter();
      } else if (obj.userData.type === 'pedestrian') {
        disposeObjects([obj]);
        const idx = state.pedestrians.indexOf(obj);
        if (idx > -1) state.pedestrians.splice(idx, 1);
        createPedestrianExplosion(obj.position.x, obj.position.y, obj.position.z);
      }
    }
  }
}

function updateTraffic() {
  if (state.syncing || state.escaped) return;

  traffic.updateTransports();

  // Update pedestrians
  state.pedestrians = state.pedestrians.filter((ped) => {
    if (ped.userData.bounceVelocity.lengthSq() > 1e-6) {
      const next = ped.position.clone().add(ped.userData.bounceVelocity);
      ped.position.copy(checkBuildingCollisions(ped.position, next, ped.userData.radius));
      ped.userData.bounceVelocity.multiplyScalar(0.9);
    }

    if (!state.isDead) surveillance.updateEnforcerPursuit(ped, simulationStep);
    const pursuit = ped.userData.pursuit;
    let moveDir;
    if (pursuit && !state.isDead) {
      ped.userData.speed = angryPedestrianSpeed;
      const target = pursuit.searchPoint ?? pursuit.lastKnown;
      if (ped.position.distanceToSquared(target) <= 3 ** 2) {
        moveDir = new THREE.Vector3();
      } else if (state.escapeBeam) {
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
    for (let otherPed of state.pedestrians) {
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
    state.cars.forEach((car) => {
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

    poseWatchdog(ped, canMove && !hasCollided, playerDist);
    // Pedestrian shooting logic
    if (pursuit?.seeing && !state.isDead) {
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
        if (
          state.dataVault?.visible &&
          raycaster.intersectObjects(state.dataVault.userData.shotTargets, false).length
        ) {
          return true;
        }

        // Play laser sound and create laser visual
        audio.playLaserSound(true);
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
        surveillance.alertEnforcersNear(ped.position, camera.position, ped);
      }
    }
    return true;
  });

  traffic.checkCarCollisions();
  surveillance.updateAirplanes();
  const wasHunting = state.huntingPedestrians > 0;
  state.huntingPedestrians = 0;
  state.sightedEnforcers = 0;
  for (const enforcer of state.pedestrians) {
    if (!enforcer.userData.pursuit) continue;
    state.huntingPedestrians++;
    if (enforcer.userData.pursuit.seeing) state.sightedEnforcers++;
  }
  if (state.huntingPedestrians > 0 && !wasHunting) {
    hud.showMessage('Watchdogs are tracing you. Break sight and turn off the street.');
    audio.playEnforcerSignal(true);
  } else if (state.huntingPedestrians === 0 && wasHunting) {
    hud.showMessage('Watchdog trace dropped.');
    audio.playEnforcerSignal(false);
  }
}

function updateExplosions() {
  const currentTime = performance.now();
  for (let i = explosions.length - 1; i >= 0; i--) {
    const explosion = explosions[i];
    const elapsed = (currentTime - explosion.userData.startTime) / 1000;
    explosion.material.uniforms.age.value = elapsed / 0.5;
    if (elapsed > 0.5) {
      disposeObjects([explosion]);
      explosions.splice(i, 1);
    }
  }
}

function setHackActive(active) {
  if (active && hackPenetrationDepth() === 0) return;
  state.hackActive = active;
  document.body.classList.toggle('hack', active);
  state.hackMoving = false;
  flyButton.classList.toggle('active', active);
  if (!active) {
    camera.position.y = playerHeight;
    clearBuildingHighlight();
  }
  hud.updateReticleVisibility();
}

function toggleHack() {
  if (hackPenetrationDepth() === 0) {
    hud.showMessage('Hack locked. Secure the first encryption key.');
  } else if (!state.hackActive && state.charge <= 0) {
    hud.showMessage('Hack offline. Breach a data transport to refill the buffer.');
  } else {
    setHackActive(!state.hackActive);
  }
}

const highlightedBuildings = new Set();
function clearBuildingHighlight() {
  for (const building of highlightedBuildings) setXRay(building, false);
  highlightedBuildings.clear();
}
function updateBuildingHighlight() {
  const direction = camera.getWorldDirection(new THREE.Vector3());
  const ray = new THREE.Raycaster(camera.position, direction, 0, playerShotRange);
  if (state.dataVault?.visible) {
    const vaultHit = ray.intersectObjects(state.dataVault.userData.shotTargets, false)[0];
    if (vaultHit) ray.far = vaultHit.distance;
  }
  const pierced = new Set();
  findShotBlocker(ray, pierced);
  for (const building of highlightedBuildings) {
    if (!pierced.has(building)) {
      setXRay(building, false);
      highlightedBuildings.delete(building);
    }
  }
  for (const building of pierced) {
    if (!highlightedBuildings.has(building)) {
      setXRay(building, true);
      highlightedBuildings.add(building);
    }
  }
}

let previousFrameTime;
let pendingSimulationTime = 0;

function updatePlayer() {
  const currentPos = camera.position.clone();
  const nextPos = movementDelta(camera.rotation.y, keys, movementDirection, moveSpeed).add(currentPos);
  nextPos.y = playerHeight;
  const resolvedPosition = checkBuildingCollisions(currentPos, nextPos, playerRadius);

  if (state.hackActive) {
    surveillance.alertEnforcersNear(resolvedPosition);
    state.hackMoving =
      (resolvedPosition.x - currentPos.x) ** 2 + (resolvedPosition.z - currentPos.z) ** 2 > 1e-8;
    state.charge = drainBuffer(state.charge, state.hackMoving, simulationStep);
    hud.updateChargeMeter();
    if (state.charge <= 0) {
      setHackActive(false);
      hud.showMessage('Buffer dry. Hack offline.');
    }
  }

  // Apply collision check for player movement in both modes
  camera.position.copy(resolvedPosition);
  camera.position.y = playerHeight;

  updateLook(simulationStep);
}

function updateHoloads(viewpoint, time, elapsed, power = 1) {
  for (const ad of state.neonAds) {
    ad.visible = viewpoint != null && ad.position.distanceToSquared(viewpoint) < 670 ** 2;
    if (!ad.visible) continue;
    const { phase, restY, material } = ad.userData;
    const signal = Math.sin(time * 1.6 + phase);
    const flicker = 0.15 + 0.42 * Math.sin(time * 8 + phase) ** 2;
    ad.rotation.y += 0.22 * elapsed;
    ad.position.y = restY + signal * 1.4;
    material.opacity = (0.82 + 0.15 * signal) * (power + (1 - power) * flicker);
  }
}

function animate(frameTime) {
  if (state.escaped && !state.extractionSequence) return;
  requestAnimationFrame(animate);
  const elapsed = Math.min(0.1, (frameTime - (previousFrameTime ?? frameTime)) / 1000);
  previousFrameTime = frameTime;
  if (!sceneLoaded) return;
  if (state.extractionSequence) {
    extraction.updateExtractionSequence(elapsed);
    return;
  }

  if (state.gameplayReady) pendingSimulationTime += elapsed;
  while (
    !state.isDead &&
    !state.syncing &&
    !state.escaped &&
    pendingSimulationTime + 1e-9 >= simulationStep
  ) {
    pendingSimulationTime -= simulationStep;
    updateTraffic();
    if (!state.isDead) {
      traffic.updateTransportSupply(simulationStep);
      updatePlayer();
      progression.updateKeyPickup(simulationStep);
      progression.updateEscape();
      if (!state.syncing && !state.escaped) updateMoon(simulationStep);
    }
  }
  if (state.escaped) return;
  hud.updateArenaStatus();
  if (state.isDead || state.syncing || state.escaped) pendingSimulationTime = 0;

  updateExplosions();
  for (let i = passages.length - 1; i >= 0; i--) {
    const progress = passages[i].material.uniforms.progress;
    progress.value += elapsed / 1.45;
    if (progress.value >= 1) disposeObjects(passages.splice(i, 1));
  }
  progression.updateVaultBeacon(elapsed);
  updateDroppedKey(state.droppedKey, elapsed);
  progression.updateVaultBurst(elapsed);
  surveillance.updateSkimmerSweep(elapsed);
  updateEscapeBeam(state.escapeBeam, elapsed);
  updateMoonBlast(moonBlast, elapsed);
  const time = frameTime / 1000;
  if (sun.visible) {
    sun.lookAt(camera.position);
    if (!reducedMotion.matches) sun.userData.halo.rotation.z += elapsed * (state.moonAttack ? 1.95 : 0.33);
  }
  if (!reducedMotion.matches) {
    updateDistrict(time, elapsed);
    for (const plane of state.airplanes) poseAircraft(plane, time, elapsed);
    for (const car of state.cars) poseTransport(car, time, elapsed);
  }
  updateHoloads(state.birdViewActive ? null : camera.position, time, elapsed);

  for (const system of wallParticleSystems) updateWallParticles(system, camera.position, elapsed);

  const canHighlight = state.hackActive && !state.isDead && !state.syncing && !state.escaped;
  if (canHighlight) updateBuildingHighlight();
  else clearBuildingHighlight();
  hud.chargeMeter.classList.toggle('pulse', canHighlight);

  const mapView = state.isDead;
  if (mapView) {
    const center = cityBounds.getCenter(new THREE.Vector3());
    const size = cityBounds.getSize(new THREE.Vector3());
    const fieldOfView = Math.tan((birdCamera.fov * Math.PI) / 360);
    const span = Math.max(size.z, size.x / birdCamera.aspect);
    birdCamera.position.set(center.x, (span * 0.55) / fieldOfView + wallHeight, center.z);
    birdCamera.lookAt(center.x, 0, center.z);
    birdCamera.rotation.y += Math.PI;
  }
  hud.updateScanOverlay();
  if (!hud.scanOverlay.hidden) {
    scene.updateMatrixWorld();
    return;
  }
  renderer.render(scene, mapView ? birdCamera : camera);
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  birdCamera.aspect = window.innerWidth / window.innerHeight;
  birdCamera.updateProjectionMatrix();
  if (state.extractionSequence) {
    state.extractionSequence.shotCamera.aspect = camera.aspect;
    state.extractionSequence.shotCamera.updateProjectionMatrix();
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (state.isDead) {
    hud.showNoiseOverlay();
  }
});

const audio = createAudio({
  finished: () => state.isDead || state.escaped,
  extracting: () => !!state.escapeBeam,
  ready: () => state.gameplayReady,
});
document.addEventListener('click', audio.startMusicOnInteraction);
document.getElementById('again').onclick = () => location.reload();

const hud = createHud({ state, camera, sections, hackPenetrationDepth });
const traffic = createTraffic({
  state,
  checkBuildingCollisions,
  scene,
  camera,
  carGeometry,
  siteClear,
  disposeObjects,
  reducePlayerHealth,
  sections,
});
const surveillance = createSurveillance({
  state,
  raycastBuildings,
  checkBuildingCollisions,
  scene,
  camera,
  cityBounds,
  sections,

  hud,
  audio,
});
const extraction = createExtraction({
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
});
const progression = createProgression({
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
});

const { keys, movementDirection, hasTouchControls, showDesktopHints, flyButton, updateLook } = bindControls({
  camera,
  canPlay: () => state.gameplayReady && !state.isDead && !state.syncing && !state.escaped,
  toggleHack,
  toggleScan,
  shoot,
  startMusicOnInteraction: audio.startMusicOnInteraction,
});

function reducePlayerHealth(amount) {
  playerHealth = Math.max(0, playerHealth - amount);
  hud.updateHealth(playerHealth);
  hud.flashResourceMeter(hud.healthDisplay, 'damaged');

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
  if (!state.isDead && playerHealth < 100 && amount > 0) {
    playerHealth = Math.min(100, playerHealth + amount);
    hud.updateHealth(playerHealth);
    hud.flashResourceMeter(hud.healthDisplay, 'restored');
  }
}
playOpening();
