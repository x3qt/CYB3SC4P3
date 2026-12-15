import * as THREE from 'three';
import { sectionKey, isPointInSection } from './grid.js';
function nearestRoadPoint(roads, point) {
  let nearest = null;
  let direction = null;
  let distanceSquared = Infinity;
  for (const road of roads) {
    for (let i = 1; i < road.points.length; i++) {
      const start = road.points[i - 1];
      const end = road.points[i];
      const dx = end.x - start.x;
      const dz = end.z - start.z;
      const lengthSquared = dx * dx + dz * dz;
      if (lengthSquared === 0) continue;
      const offset = ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared;
      const t = Math.max(0, Math.min(1, offset));
      const x = start.x + t * dx;
      const z = start.z + t * dz;
      const distance = (point.x - x) ** 2 + (point.z - z) ** 2;
      if (distance < distanceSquared) {
        distanceSquared = distance;
        nearest = new THREE.Vector3(x, 0, z);
        const length = Math.sqrt(lengthSquared);
        direction = new THREE.Vector3(dx / length, 0, dz / length);
      }
    }
  }
  return { point: nearest, distanceSquared, direction };
}

function createSitePlanner({
  playerRadius,
  playerHeight,
  escapeRadius,
  buildingsInBounds,
  checkBuildingCollisions,
}) {
  function blocksObjectiveSite(building, point, radius) {
    const { min, max } = building.userData.box;
    return (
      min.y <= playerHeight &&
      max.y >= 0 &&
      point.x + radius > min.x &&
      point.x - radius < max.x &&
      point.z + radius > min.z &&
      point.z - radius < max.z
    );
  }

  function siteClear(point, radius) {
    const nearby = buildingsInBounds(point.x - radius, point.z - radius, point.x + radius, point.z + radius);
    return ![...nearby].some((building) => blocksObjectiveSite(building, point, radius));
  }

  function streetObjective(availableRoads, bounds, desired, radius, acceptSite = () => true) {
    const usable = (point) => siteClear(point, radius) && acceptSite(point);
    const junctions = new Map();
    for (const road of availableRoads) {
      road.points.forEach((point, index) => {
        if (!isPointInSection(point, bounds)) return;
        const key = sectionKey(Math.round(point.x / 2), Math.round(point.z / 2));
        if (!junctions.has(key)) junctions.set(key, { point, directions: new Set() });
        const { directions } = junctions.get(key);
        for (const neighbor of [road.points[index - 1], road.points[index + 1]]) {
          if (!neighbor || point.distanceToSquared(neighbor) < 1) continue;
          const angle = Math.atan2(neighbor.z - point.z, neighbor.x - point.x);
          directions.add((Math.round(angle / (Math.PI / 4)) + 8) % 8);
        }
      });
    }

    const ordered = [...junctions.values()]
      .map((node) => ({ ...node, distance: node.point.distanceToSquared(desired) }))
      .sort((a, b) => a.distance - b.distance);
    // Prefer a real junction near the desired spot; avoid distant detours on sparse maps.
    const local = Math.min(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) / 3;
    const crossing = ordered.find(
      (node) => node.distance <= local * local && node.directions.size >= 3 && usable(node.point),
    );
    if (crossing) return crossing.point.clone();
    const roadPoint = ordered.find((node) => node.directions.size > 0 && usable(node.point));
    if (roadPoint) return roadPoint.point.clone();

    // A sparse city may have no usable junction or road vertex in this section.
    if (usable(desired)) return desired.clone();
    let closest = null;
    let distance = Infinity;
    for (let x = bounds.min.x + 12; x < bounds.max.x; x += 24) {
      for (let z = bounds.min.z + 12; z < bounds.max.z; z += 24) {
        const point = new THREE.Vector3(x, 0, z);
        const nextDistance = point.distanceToSquared(desired);
        if (nextDistance < distance && usable(point)) {
          closest = point;
          distance = nextDistance;
        }
      }
    }
    return closest;
  }

  function findOffRoadSpawn(section) {
    const { box, roads } = section;
    const center = box.getCenter(new THREE.Vector3());
    center.y = 0;
    const junction = streetObjective(roads, box, center, 5) ?? center;
    let compactSite = null;

    function checkSite(point) {
      if (!isPointInSection(point, box) || !siteClear(point, 5)) return null;
      const road = nearestRoadPoint(roads, point);
      if (
        !road.point ||
        !isPointInSection(road.point, box) ||
        road.distanceSquared < 12 ** 2 ||
        road.distanceSquared > 75 ** 2
      )
        return null;

      const start = point.clone();
      start.y = road.point.y = playerHeight;
      const exit = checkBuildingCollisions(start, road.point, playerRadius);
      if (exit.distanceToSquared(road.point) > 0.01) return null;

      if (siteClear(point, escapeRadius)) return { point, radius: escapeRadius };
      if (!compactSite) compactSite = { point, radius: 5 };
      return null;
    }

    // Prefer a clear pocket at the central junction with a walkable approach to a road.
    for (let distance = 0; distance <= 72; distance += 6) {
      const samples = distance === 0 ? 1 : 16;
      for (let index = 0; index < samples; index++) {
        const angle = (index * Math.PI * 2) / samples;
        const point = new THREE.Vector3(
          junction.x + distance * Math.cos(angle),
          0,
          junction.z + distance * Math.sin(angle),
        );
        const site = checkSite(point);
        if (site) return site;
      }
    }
    if (compactSite) return compactSite;

    let closest = null;
    let closestDistance = Infinity;
    for (let x = box.min.x + 12; x < box.max.x; x += 24) {
      for (let z = box.min.z + 12; z < box.max.z; z += 24) {
        const point = new THREE.Vector3(x, 0, z);
        const distance = point.distanceToSquared(center);
        if (distance >= closestDistance) continue;
        const site = checkSite(point);
        if (site) {
          closest = site;
          closestDistance = distance;
        }
      }
    }
    return closest ?? compactSite;
  }

  return { blocksObjectiveSite, siteClear, streetObjective, findOffRoadSpawn };
}

export { createSitePlanner, nearestRoadPoint };
