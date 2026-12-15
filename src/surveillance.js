import { createAircraft } from './models.js';
import { glowMaterial } from './effects.js';
import * as THREE from 'three';
import { isOpenPosition, sectorCrossings } from './grid.js';
import { nearestRoadPoint } from './sites.js';
import { simulationStep } from './player.js';
import { pedestrianAlertDistance, arenaRoute } from './config.js';
const numAirplanes = 9;
const airplaneSpeed = 0.3;
const airplaneAltitude = 300;
const patrolAltitude = 88;
const skimmerPatrolSpeed = 30;
const skimmerPursuitSpeed = 48;
const skimmerFollowDistance = 40;
const extractionSkimmerCount = 3;
export const patrolScanRadius = 138;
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
const enforcerSpotDistance = 38;
const enforcerSightInterval = 0.2;
const enforcerTrailTime = 6;
const enforcerSearchTime = 4;
const skimmerUnlockKeys = 2;
export function skimmerTraceTimeout(patrol) {
  return patrol.linkedEnforcers.size > 0 ? patrolLinkedLoseTime : patrolLoseTime;
}

export function createSurveillance({
  state,
  raycastBuildings,
  checkBuildingCollisions,
  scene,
  camera,
  cityBounds,
  sections,

  hud,
  audio,
}) {
  let extractionSweepTimer = 0;
  function spawnAirplanes(section) {
    const carryingPatrol = state.airplanes[0]?.userData.surveillance;
    if (carryingPatrol) {
      carryingPatrol.route = patrolRoute(section);
      carryingPatrol.waypoint = 0;
    } else if (isPatrolSector()) {
      spawnSurveillancePatrol(patrolRoute(section));
    }
    if (state.activeSection.routeIndex < 4) return;
    for (let i = state.airplanes.length; i < numAirplanes; i++) {
      const airplane = createAircraft(false);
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
      state.airplanes.push(airplane);
      scene.add(airplane);
    }
  }

  function isPatrolSector() {
    return state.activeSection.routeIndex >= skimmerUnlockKeys;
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
          (state.activeSection.routeIndex - skimmerUnlockKeys) / (arenaRoute.length - 1 - skimmerUnlockKeys),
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
    const patrol = createAircraft(true);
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
    state.airplanes.push(patrol);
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
  }

  function alertEnforcersNear(origin, point = origin, excluded = null) {
    for (const enforcer of state.pedestrians) {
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
    const road = nearestRoadPoint(state.roads, anchor);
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
    if (state.escapeBeam) reportEnforcerContact(enforcer, camera.position);
    data.sightTimer -= step;
    if (data.sightTimer <= 0) {
      const range = data.pursuit ? pedestrianAlertDistance : enforcerSpotDistance;
      const seeing = enforcerCanSee(enforcer, camera.position, range);
      if (seeing && !state.escapeBeam) reportEnforcerContact(enforcer, camera.position);
      data.sightTimer = enforcerSightInterval;
      if (data.pursuit) data.pursuit.seeing = seeing;
    }

    const pursuit = data.pursuit;
    if (!pursuit || pursuit.seeing || state.escapeBeam) return;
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
    }
  }

  function alertNearbyEnforcers(position, linked) {
    if (linked.size >= patrolLinkLimit) return;
    const nearby = [];
    for (const enforcer of state.pedestrians) {
      if (linked.has(enforcer)) continue;
      const distance = Math.hypot(enforcer.position.x - position.x, enforcer.position.z - position.z);
      if (distance <= patrolAlertRadius) nearby.push({ enforcer, distance });
    }
    nearby.sort((a, b) => a.distance - b.distance);
    for (const { enforcer } of nearby.slice(0, patrolLinkLimit - linked.size)) {
      linked.add(enforcer);
      enforcer.userData.skimmerLinked = true;
      reportEnforcerContact(enforcer, camera.position);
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
    if (state.escapeBeam) return;
    const visible = inCone && surveillanceLineOfSight(position, player);
    patrol.cueCooldown = Math.max(0, patrol.cueCooldown - patrolScanInterval);
    if (inCone && patrol.cueCooldown === 0) {
      audio.playSkimmerSweep();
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
      hud.showMessage('Skimmer has your signal. Exit the cone or break sight.');
    }

    for (const enforcer of patrol.linkedEnforcers) {
      if (!state.pedestrians.includes(enforcer)) patrol.linkedEnforcers.delete(enforcer);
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
      }
      patrol.linkedEnforcers.clear();
      patrol.tracing = false;
      patrol.exposure = 0;
      patrol.hiddenTime = 0;
      patrol.reacquireTime = patrolReacquireDelay;
      patrol.searchAngle = Math.atan2(position.z - patrol.lastKnown.z, position.x - patrol.lastKnown.x);
      patrol.cone.material.color.setHex(patrolSweepColor);
      patrol.scanBand.material.color.setHex(patrolSweepColor);
      hud.showMessage('Skimmer lost your signal. It’s sweeping where it last saw you.', 3000);
    }
  }

  function updateSkimmerSweep(elapsed) {
    for (const airplane of state.airplanes) {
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
    for (const enforcer of state.pedestrians) reportEnforcerContact(enforcer, camera.position);
    state.huntingPedestrians = state.pedestrians.length;

    const route = patrolRoute(state.activeSection, null);
    const ingress = route
      .map((point, index) => ({ index, distance: point.distanceToSquared(camera.position) }))
      .sort((a, b) => a.distance - b.distance);
    const skimmers = state.airplanes.filter((airplane) => airplane.userData.surveillance);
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
    let target = state.escapeBeam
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
    if (!patrol.tracing && !searching) {
      advancePatrol(airplane, sections, step);
    } else {
      patrol.crossings = null;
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
        } else {
          next.z = position.z;
          if (isOpenPosition(next, sections)) position.x = next.x;
          next.x = position.x;
          next.z += direction.z;
          if (isOpenPosition(next, sections)) position.z = next.z;
        }
      }
    }

    patrol.timeUntilScan -= step;
    if (patrol.timeUntilScan <= 0) {
      patrol.timeUntilScan += patrolScanInterval;
      scanFromPatrol(airplane, patrol);
    }
  }

  function updateAirplanes() {
    state.airplanes.forEach((airplane) => {
      if (airplane.userData.surveillance) {
        if (!state.isDead) updateSurveillancePatrol(airplane, simulationStep);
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
    if (state.escapeBeam && !state.isDead) {
      extractionSweepTimer = Math.max(0, extractionSweepTimer - simulationStep);
      if (
        extractionSweepTimer === 0 &&
        state.airplanes.some((airplane) => airplane.userData.surveillance?.inCone)
      ) {
        audio.playSkimmerSweep();
        extractionSweepTimer = 0.45;
      }
    }
  }
  return {
    enforcerSightInterval,
    spawnAirplanes,
    isPatrolSector,
    alertEnforcersNear,
    updateEnforcerPursuit,
    updateSkimmerSweep,
    startExtractionPursuit,
    updateAirplanes,
  };
}

// After a chase the patrol can be several sectors away from its route.
export function advancePatrol(airplane, sections, step) {
  const patrol = airplane.userData.surveillance;
  const waypoint = patrol.route[patrol.waypoint];
  const crossing = patrol.crossings?.[0];
  const target = crossing ?? waypoint;
  const position = airplane.position;
  const distance = position.distanceTo(target);
  const travel = skimmerPatrolSpeed * step;
  const next = distance <= travel ? target : position.clone().lerp(target, travel / distance);
  if (!isOpenPosition(next, sections)) {
    patrol.crossings = sectorCrossings(position, waypoint, sections);
    return;
  }
  if (distance > 0) airplane.rotation.y = Math.atan2(target.x - position.x, target.z - position.z);
  position.copy(next);
  if (distance <= travel) {
    if (crossing) patrol.crossings.shift();
    else patrol.waypoint = (patrol.waypoint + 1) % patrol.route.length;
  }
}
