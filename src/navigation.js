import * as THREE from 'three';
import { sectionKey, isPointInSection, isOpenPosition } from './grid.js';
import { buildingCellSize } from './collision.js';
function getSpawnRoads(section) {
  return section.roads.flatMap((road) => {
    const indices = [];
    for (let index = 0; index + 1 < road.points.length; index++) {
      if (
        isPointInSection(road.points[index], section.box) &&
        road.points[index].distanceToSquared(road.points[index + 1]) > 0
      ) {
        indices.push(index);
      }
    }
    return indices.length ? [{ road, indices }] : [];
  });
}

const roadNodeCells = new Map();

function rebuildRoadIndex(roads) {
  roadNodeCells.clear();
  for (const road of roads) {
    road.points.forEach((point, index) => {
      const key = sectionKey(Math.floor(point.x / buildingCellSize), Math.floor(point.z / buildingCellSize));
      if (!roadNodeCells.has(key)) roadNodeCells.set(key, []);
      roadNodeCells.get(key).push({ road, index, point });
    });
  }
}

function chooseNewRoad(obj, distance, sections) {
  const position = obj.position;
  const distanceSquared = distance * distance;
  const currentRoad = obj.userData.road;
  const candidates = [];
  for (
    let x = Math.floor((position.x - distance) / buildingCellSize);
    x <= Math.floor((position.x + distance) / buildingCellSize);
    x++
  ) {
    for (
      let z = Math.floor((position.z - distance) / buildingCellSize);
      z <= Math.floor((position.z + distance) / buildingCellSize);
      z++
    ) {
      const cell = roadNodeCells.get(sectionKey(x, z));
      if (!cell) continue;
      for (const node of cell) {
        if (
          node.road !== currentRoad &&
          node.point.distanceToSquared(position) < distanceSquared &&
          isOpenPosition(node.point, sections)
        ) {
          candidates.push(node);
        }
      }
    }
  }
  if (candidates.length === 0) return null;
  const { road, index } = candidates[Math.floor(Math.random() * candidates.length)];
  const dir = index === 0 || (index < road.points.length - 1 && Math.random() < 0.5) ? 1 : -1;
  return { road, index, dir };
}

function findPathAroundBuilding(ped, targetPos, raycastBuildings) {
  const currentPos = ped.position.clone();
  const directDir = new THREE.Vector3(targetPos.x - currentPos.x, 0, targetPos.z - currentPos.z).normalize();
  const step = ped.userData.speed;

  // Initialize pedestrian state if needed
  if (!ped.userData.pathState) {
    ped.userData.pathState = {
      currentWallDir: null,
      stuckTime: 0,
      lastPos: currentPos.clone(),
      preferredSide: Math.random() < 0.5 ? 1 : -1,
      switchDirTimer: 0,
    };
  }

  const state = ped.userData.pathState;

  // Check if we're stuck
  if (currentPos.distanceTo(state.lastPos) < step * 0.1) {
    state.stuckTime++;
    if (state.stuckTime > 30) {
      // Half second at 60fps
      state.preferredSide *= -1; // Switch wall-following direction
      state.stuckTime = 0;
      state.currentWallDir = null;
    }
  } else {
    state.stuckTime = 0;
    state.lastPos.copy(currentPos);
  }

  // Cast rays to detect walls
  const rayDirections = [
    directDir,
    directDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.25),
    directDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI * 0.25),
    directDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.5),
    directDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI * 0.5),
  ];

  let closestWall = Infinity;
  let closestNormal = null;
  let hasLineOfSight = true;

  for (const dir of rayDirections) {
    const ray = new THREE.Raycaster(currentPos, dir, 0, 10);
    const intersects = raycastBuildings(ray);

    if (intersects.length > 0) {
      if (dir.equals(directDir)) {
        hasLineOfSight = false;
      }
      if (intersects[0].distance < closestWall) {
        closestWall = intersects[0].distance;
        closestNormal = intersects[0].face.normal.clone().applyQuaternion(intersects[0].object.quaternion);
      }
    }
  }

  // If we have line of sight and no close walls, go directly to target
  if (hasLineOfSight && closestWall > step * 2) {
    state.currentWallDir = null;
    return directDir.multiplyScalar(step);
  }

  // If we hit a wall, follow it
  if (closestNormal) {
    // Get perpendicular direction to wall
    const perpDir = new THREE.Vector3(-closestNormal.z, 0, closestNormal.x).normalize();

    // If we don't have a current wall direction or we're stuck, choose one
    if (!state.currentWallDir) {
      state.currentWallDir = perpDir.clone().multiplyScalar(state.preferredSide);
    }

    // Try to move along the wall while staying at a good distance
    const idealDist = step * 2;
    const distanceAdjust =
      closestWall < idealDist ? closestNormal.clone().multiplyScalar(step * 0.5) : new THREE.Vector3();

    // Blend between wall following and target direction
    const moveDir = state.currentWallDir.clone();
    if (hasLineOfSight) {
      moveDir.lerp(directDir, 0.5);
    }
    moveDir.normalize();

    // Check if the proposed direction is clear
    const proposedMove = moveDir.multiplyScalar(step).add(distanceAdjust);
    const travel = proposedMove.length();
    if (travel > step) proposedMove.multiplyScalar(step / travel);
    const checkRay = new THREE.Raycaster(
      currentPos,
      proposedMove.clone().normalize(),
      0,
      Math.min(travel, step),
    );
    const moveIntersects = raycastBuildings(checkRay);

    if (moveIntersects.length === 0) {
      return proposedMove;
    }

    // If proposed move hits a wall, try the opposite wall direction
    state.switchDirTimer++;
    if (state.switchDirTimer > 20) {
      // Switch direction if we've been blocked for a while
      state.preferredSide *= -1;
      state.currentWallDir.multiplyScalar(-1);
      state.switchDirTimer = 0;
    }

    // Try moving directly away from wall as last resort
    if (closestWall < step) {
      return closestNormal.multiplyScalar(step);
    }
  }

  // If all else fails, try to move in a random direction
  if (state.stuckTime > 15) {
    const randomAngle = Math.random() * Math.PI * 2;
    const randomDir = new THREE.Vector3(Math.cos(randomAngle), 0, Math.sin(randomAngle));
    return randomDir.multiplyScalar(step * 0.5);
  }

  return new THREE.Vector3();
}

function moveTransport(car, sections, carElevation) {
  const previous = car.position.clone();
  const data = car.userData;
  const { road, currentIndex, dir } = data;
  if (!road || road.points.length < 2) return;

  car.position.add(data.bounceVelocity);
  data.bounceVelocity.multiplyScalar(0.9);
  car.position.y = carElevation;

  // currentIndex always identifies an open node. On a rejected step head
  // back to that node before continuing along the road in reverse.
  const nextIdx = data.returning ? currentIndex : currentIndex + dir;
  const target = road.points[nextIdx];
  if (!target) {
    const candidate = chooseNewRoad(car, 15, sections);
    if (candidate) {
      data.road = candidate.road;
      data.currentIndex = candidate.index;
      data.dir = candidate.dir;
    } else {
      data.dir = -dir;
    }
    if (!isOpenPosition(car.position, sections)) {
      car.position.copy(previous);
      data.bounceVelocity.set(0, 0, 0);
    }
    return;
  }

  const delta = new THREE.Vector3().subVectors(target, car.position);
  const distance = delta.length();
  if (distance > 0) car.rotation.y = Math.atan2(delta.x, delta.z) + Math.PI / 2;
  if (distance <= data.speed) car.position.copy(target);
  else car.position.addScaledVector(delta, data.speed / distance);
  car.position.y = carElevation;

  if (!isOpenPosition(car.position, sections)) {
    car.position.copy(previous);
    data.bounceVelocity.set(0, 0, 0);
    if (!data.returning) data.dir = -dir;
    data.returning = true;
    car.rotation.y += Math.PI;
  } else if (distance <= data.speed) {
    data.currentIndex = nextIdx;
    data.returning = false;
  }
}

export { getSpawnRoads, rebuildRoadIndex, findPathAroundBuilding, moveTransport };
