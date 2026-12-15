import * as THREE from 'three';
const baseLat = 53.89;
const baseLon = 27.55;
const metersPerLat = 111320;
const metersPerLon = 111320 * Math.cos((baseLat * Math.PI) / 180);
function latLonToXY(lat, lon) {
  const x = (lon - baseLon) * metersPerLon;
  const y = (lat - baseLat) * metersPerLat;
  return { x: -x, y };
}

const mapOriginLat = baseLat;
const mapOriginLon = baseLon;
const sectionLatSpan = 0.006;
const sectionLonSpan = 0.012;
const sectionDirections = {
  north: { x: 0, z: 1 },
  south: { x: 0, z: -1 },
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
};
const wallHeight = 300;
function sectionKey(x, z) {
  return x + ',' + z;
}

function sectionBounds(x, z) {
  const minLat = mapOriginLat + z * sectionLatSpan;
  const maxLat = mapOriginLat + (z + 1) * sectionLatSpan;
  const minLon = mapOriginLon + x * sectionLonSpan;
  const maxLon = mapOriginLon + (x + 1) * sectionLonSpan;
  const east = latLonToXY(minLat, maxLon);
  const west = latLonToXY(maxLat, minLon);
  const box = new THREE.Box3(
    new THREE.Vector3(east.x, 0, east.y),
    new THREE.Vector3(west.x, wallHeight, west.y),
  );
  return { minLat, maxLat, minLon, maxLon, box };
}

function isPointInSection(point, sectionBox) {
  return (
    point.x >= sectionBox.min.x &&
    point.x <= sectionBox.max.x &&
    point.z >= sectionBox.min.z &&
    point.z <= sectionBox.max.z
  );
}

function isOpenPosition(point, sections) {
  for (const { box } of sections.values()) if (isPointInSection(point, box)) return true;
  return false;
}

export {
  sectionKey,
  sectionBounds,
  sectionDirections,
  wallHeight,
  isPointInSection,
  isOpenPosition,
  latLonToXY,
};

// A straight line between two shared-edge crossings stays in the intervening
// sector. Search only when a direct step is blocked, on a grid of at most 9 tiles.
export function sectorCrossings(start, goal, sections) {
  const tiles = Array.from(sections.values());
  const first = tiles.find((tile) => isPointInSection(start, tile.box));
  if (!first) return [];
  const visited = new Set([first]);
  const queue = [{ tile: first, path: [] }];
  for (const { tile, path } of queue) {
    if (isPointInSection(goal, tile.box)) return path;
    for (const neighbor of tiles) {
      if (visited.has(neighbor)) continue;
      const edge = tile.box.clone().intersect(neighbor.box);
      if (edge.isEmpty()) continue;
      // Diagonal neighbors share a corner, which is not an open passage.
      if (edge.min.x === edge.max.x && edge.min.z === edge.max.z) continue;
      // Cross near the destination side without clipping the wall at a corner.
      const crossing = edge.clampPoint(goal, new THREE.Vector3());
      crossing.lerp(edge.getCenter(new THREE.Vector3()), 0.1);
      crossing.y = start.y;
      visited.add(neighbor);
      queue.push({ tile: neighbor, path: [...path, crossing] });
    }
  }
  return [];
}
