import * as THREE from 'three';
import { sectionKey } from './grid.js';
function buildCollisionEdges(points) {
  let signedArea = 0;
  const origin = points[0];
  for (let i = 1; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    signedArea += (a.x - origin.x) * (b.z - origin.z) - (a.z - origin.z) * (b.x - origin.x);
  }
  const winding = Math.sign(signedArea) || 1;
  const edges = [];
  for (let i = 0; i < points.length; i++) {
    const { x, z } = points[i];
    const end = points[(i + 1) % points.length];
    const dx = end.x - x;
    const dz = end.z - z;
    const length = Math.hypot(dx, dz);
    if (length === 0) continue;
    const tx = dx / length;
    const tz = dz / length;
    edges.push({ x, z, tx, tz, length, nx: winding * tz, nz: -winding * tx });
  }
  return edges;
}

const collisionEpsilon = 1e-5;
const buildingCellSize = 32;

function createCollisionIndex() {
  const buildingCells = new Map();

  function rebuildBuildingIndex(buildings) {
    buildingCells.clear();
    for (const building of buildings) {
      const { min, max } = building.userData.box;
      for (let x = Math.floor(min.x / buildingCellSize); x <= Math.floor(max.x / buildingCellSize); x++) {
        for (let z = Math.floor(min.z / buildingCellSize); z <= Math.floor(max.z / buildingCellSize); z++) {
          const key = sectionKey(x, z);
          if (!buildingCells.has(key)) buildingCells.set(key, []);
          buildingCells.get(key).push(building);
        }
      }
    }
  }

  function buildingsInBounds(minX, minZ, maxX, maxZ) {
    const candidates = new Set();
    for (let x = Math.floor(minX / buildingCellSize); x <= Math.floor(maxX / buildingCellSize); x++) {
      for (let z = Math.floor(minZ / buildingCellSize); z <= Math.floor(maxZ / buildingCellSize); z++) {
        const cell = buildingCells.get(sectionKey(x, z));
        if (cell) for (const building of cell) candidates.add(building);
      }
    }
    return candidates;
  }

  function raycastBuildings(raycaster, filter) {
    const { origin, direction } = raycaster.ray;
    const endX = origin.x + direction.x * raycaster.far;
    const endZ = origin.z + direction.z * raycaster.far;
    const candidates = Array.from(
      buildingsInBounds(
        Math.min(origin.x, endX),
        Math.min(origin.z, endZ),
        Math.max(origin.x, endX),
        Math.max(origin.z, endZ),
      ),
    );
    return raycaster.intersectObjects(filter ? candidates.filter(filter) : candidates, false);
  }

  function isSpawnClear(position) {
    const cell = buildingCells.get(
      sectionKey(Math.floor(position.x / buildingCellSize), Math.floor(position.z / buildingCellSize)),
    );
    return !cell || !cell.some((building) => building.userData.box.containsPoint(position));
  }

  // Sweep a circle against the sides and vertices of each nearby footprint.
  function firstMovementContact(position, move, radius) {
    const endX = position.x + move.x;
    const endZ = position.z + move.z;
    const lengthSquared = move.lengthSq();
    const candidates = buildingsInBounds(
      Math.min(position.x, endX) - radius,
      Math.min(position.z, endZ) - radius,
      Math.max(position.x, endX) + radius,
      Math.max(position.z, endZ) + radius,
    );
    let contact = null;
    let timeLimit = 1;
    for (const building of candidates) {
      const { box, collisionEdges } = building.userData;
      if (position.y < box.min.y - collisionEpsilon || position.y > box.max.y + collisionEpsilon) continue;
      for (const edge of collisionEdges) {
        const x = position.x - edge.x;
        const z = position.z - edge.z;
        const distance = x * edge.nx + z * edge.nz;
        const approach = move.x * edge.nx + move.z * edge.nz;
        if (approach < -collisionEpsilon && distance >= -collisionEpsilon) {
          const time = Math.max(0, (radius - distance) / approach);
          if (time <= timeLimit) {
            const along = (x + move.x * time) * edge.tx + (z + move.z * time) * edge.tz;
            if (along >= 0 && along <= edge.length) {
              contact = { time, nx: edge.nx, nz: edge.nz };
              timeLimit = time;
            }
          }
        }

        const dot = x * move.x + z * move.z;
        if (dot >= 0) continue;
        const discriminant = dot * dot - lengthSquared * (x * x + z * z - radius * radius);
        if (discriminant < 0) continue;
        const time = Math.max(0, (-dot - Math.sqrt(discriminant)) / lengthSquared);
        if (time > timeLimit) continue;
        const hitX = x + move.x * time;
        const hitZ = z + move.z * time;
        const length = Math.hypot(hitX, hitZ);
        if (length > collisionEpsilon) {
          contact = { time, nx: hitX / length, nz: hitZ / length };
          timeLimit = time;
        }
      }
    }
    return contact;
  }

  function checkBuildingCollisions(currentPos, nextPos, radius) {
    const position = currentPos.clone();
    const move = new THREE.Vector3(nextPos.x - currentPos.x, 0, nextPos.z - currentPos.z);
    // Recheck the remaining slide after each contact so it can't cross a second wall.
    for (
      let remainingContacts = 3;
      remainingContacts > 0 && move.lengthSq() > collisionEpsilon * collisionEpsilon;
      remainingContacts--
    ) {
      const hit = firstMovementContact(position, move, radius);
      if (!hit) return position.add(move);
      position.addScaledVector(move, hit.time);
      position.x += hit.nx * collisionEpsilon;
      position.z += hit.nz * collisionEpsilon;
      move.multiplyScalar(1 - hit.time);
      const inward = Math.min(0, move.x * hit.nx + move.z * hit.nz);
      move.x -= hit.nx * inward;
      move.z -= hit.nz * inward;
    }
    return position;
  }

  return { rebuildBuildingIndex, buildingsInBounds, raycastBuildings, isSpawnClear, checkBuildingCollisions };
}

export { createCollisionIndex, buildCollisionEdges, buildingCellSize };
