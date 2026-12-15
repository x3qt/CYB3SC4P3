import * as THREE from 'three';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { sectionBounds, sectionKey, latLonToXY } from './grid.js';
import { buildCollisionEdges } from './collision.js';
const buildingHeightMin = 25;
const buildingHeightMax = 75;
async function fetchMapData(x, z) {
  const url = './maps/' + sectionKey(x, z) + '.json';
  const deadline = performance.now() + 30_000;
  let lastError;

  for (const retryDelay of [0, 1000, 2000]) {
    if (deadline - performance.now() <= retryDelay) break;
    if (retryDelay) await new Promise((resolve) => setTimeout(resolve, retryDelay));

    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(10_000, remaining));
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        cache: retryDelay ? 'reload' : 'default',
      });
      if (!response.ok) {
        const status = response.status;
        lastError = new Error('Map snapshot returned HTTP ' + status);
        if (status === 408 || status === 429 || status >= 500) continue;
        throw lastError;
      }
      const data = await response.json();
      if (!Array.isArray(data?.elements) || data.elements.length === 0) {
        throw new Error('Invalid map snapshot');
      }
      return data;
    } catch (error) {
      if (controller.signal.aborted)
        lastError = new Error('Map snapshot request timed out', { cause: error });
      else if (error instanceof TypeError) lastError = error;
      else throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError ?? new Error('Map snapshot load timed out');
}

function generateMapData(x, z, { minLat, maxLat, minLon, maxLon }) {
  const elements = [];
  const blocks = 6;
  let seed = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663) ^ 83492791) >>> 0;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  function addWay(points, tags, closed = false) {
    const nodes = points.map(([column, row]) => {
      const id = elements.length + 1;
      const lat = minLat + ((maxLat - minLat) * row) / blocks;
      const lon = minLon + ((maxLon - minLon) * column) / blocks;
      elements.push({ type: 'node', id, lat, lon });
      return id;
    });
    if (closed) nodes.push(nodes[0]);
    elements.push({ type: 'way', id: elements.length + 1, nodes, tags });
  }

  // Roads on the minimum edges connect the generated sectors at their seams.
  for (const street of [1, 2, 3, 4, 5, 0]) {
    for (let block = 0; block < blocks; block++) {
      addWay(
        [
          [block, street],
          [block + 0.5, street],
          [block + 1, street],
        ],
        { highway: 'residential' },
      );
      addWay(
        [
          [street, block],
          [street, block + 0.5],
          [street, block + 1],
        ],
        { highway: 'residential' },
      );
    }
  }

  for (let column = 0; column < blocks; column++) {
    for (let row = 0; row < blocks; row++) {
      for (const [u, v] of [
        [0.15, 0.15],
        [0.56, 0.15],
        [0.15, 0.56],
        [0.56, 0.56],
      ]) {
        if (random() < 0.2) continue;
        const left = column + u;
        const bottom = row + v;
        const right = left + 0.18 + random() * 0.1;
        const top = bottom + 0.18 + random() * 0.1;
        addWay(
          [
            [left, bottom],
            [right, bottom],
            [right, top],
            [left, top],
          ],
          { building: 'yes' },
          true,
        );
      }
    }
  }
  return { elements };
}

function createMapLoader({ cyberpunkColors, disposeObjects, useGeneratedMap = false }) {
  const fontReady = useGeneratedMap
    ? null
    : fetch('./fonts/droid_sans_regular.typeface.json', { signal: AbortSignal.timeout(5000) })
        .then((response) => response.json())
        .then((data) => new FontLoader().parse(data))
        .catch((error) => {
          console.warn('Street labels unavailable', error);
          return null;
        });
  async function loadMapSection(x, z) {
    const bounds = sectionBounds(x, z);
    if (!useGeneratedMap) {
      try {
        const [data, font] = await Promise.all([fetchMapData(x, z), fontReady]);
        return buildMapSection(x, z, bounds.box, data, true, font);
      } catch (error) {
        console.warn(
          'Map snapshot unavailable for sector ' + sectionKey(x, z) + '. Generating that sector.',
          error,
        );
      }
    }
    return buildMapSection(x, z, bounds.box, generateMapData(x, z, bounds));
  }

  function buildMapSection(x, z, box, data, fromOpenStreetMap = false, font = null) {
    const section = { x, z, box, group: new THREE.Group(), buildings: [], roads: [], fromOpenStreetMap };
    try {
      const nodes = {};
      data.elements.forEach((el) => {
        if (el.type === 'node') nodes[el.id] = el;
      });
      data.elements.forEach((el) => {
        if (el.type === 'way' && Array.isArray(el.nodes)) {
          const points = [];
          el.nodes.forEach((id) => {
            const node = nodes[id];
            if (Number.isFinite(node?.lat) && Number.isFinite(node?.lon)) {
              const coord = latLonToXY(node.lat, node.lon);
              points.push(new THREE.Vector3(coord.x, 0, coord.y));
            }
          });
          if (points.length < 2) return;
          const isClosed = points.length > 3 && points[0].distanceTo(points[points.length - 1]) < 1;
          if (el.tags) {
            if (el.tags.highway) {
              const streetMaterial = new THREE.LineBasicMaterial({ color: 0x111111 });
              const streetGeometry = new THREE.BufferGeometry().setFromPoints(points);
              const streetLine = new THREE.Line(streetGeometry, streetMaterial);
              streetLine.position.y = 0.01;
              section.group.add(streetLine);
              const neonMaterial = new THREE.LineBasicMaterial({
                color: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
              });
              const neonLine = new THREE.Line(streetGeometry, neonMaterial);
              neonLine.position.y = 0.02;
              section.group.add(neonLine);
              section.roads.push({ points });
              if (el.tags.name && font) {
                const midIndex = Math.floor(points.length / 2);
                const midPoint = points[midIndex];
                const nextPoint = points[midIndex + 1] || points[midIndex - 1];
                const direction = nextPoint
                  ? new THREE.Vector3().subVectors(nextPoint, midPoint).normalize()
                  : new THREE.Vector3(1, 0, 0);
                const angle = Math.atan2(direction.z, direction.x);
                const textGeo = new TextGeometry(el.tags.name, {
                  font,
                  size: 1,
                  depth: 0.5,
                  curveSegments: 2,
                });
                const textMaterial = new THREE.MeshPhongMaterial({
                  color: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
                  emissive: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
                  emissiveIntensity: 0.7,
                });
                const textMesh = new THREE.Mesh(textGeo, textMaterial);
                textMesh.position.set(midPoint.x, 0.02, midPoint.z);
                textMesh.rotation.y = -angle;
                section.group.add(textMesh);
              }
            } else if (el.tags.building && isClosed) {
              const shapePoints = points.map((p) => new THREE.Vector2(p.x, p.z));
              const shape = new THREE.Shape(shapePoints);
              const buildingHeight =
                buildingHeightMin + Math.random() * (buildingHeightMax - buildingHeightMin);
              const extrudeSettings = { steps: 1, depth: buildingHeight, bevelEnabled: false };
              const buildingGeometry = new THREE.ExtrudeGeometry(shape, extrudeSettings);
              const buildingMaterial = new THREE.MeshPhongMaterial({
                color: 0x111111,
                emissive: cyberpunkColors[Math.floor(Math.random() * cyberpunkColors.length)],
                // Match the old half-bright facade after sRGB output conversion.
                emissiveIntensity: 0.214,
              });
              const buildingMesh = new THREE.Mesh(buildingGeometry, buildingMaterial);
              buildingMesh.rotation.x = Math.PI / 2;
              buildingMesh.position.y = buildingHeight;
              section.group.add(buildingMesh);
              section.buildings.push(buildingMesh);
              const box = new THREE.Box3().setFromObject(buildingMesh);
              buildingMesh.userData.box = box;
              buildingMesh.userData.collisionEdges = buildCollisionEdges(points.slice(0, -1));
              buildingMesh.userData.isCleared = false;
              if (fromOpenStreetMap && Number.isSafeInteger(el.id)) buildingMesh.userData.wayId = el.id;
            } else if (el.tags.waterway) {
              const riverMaterial = new THREE.LineBasicMaterial({ color: 0x0000ff, linewidth: 15 });
              const riverGeometry = new THREE.BufferGeometry().setFromPoints(points);
              const riverLine = new THREE.Line(riverGeometry, riverMaterial);
              riverLine.position.y = 0;
              section.group.add(riverLine);
            }
          }
        }
      });
    } catch (error) {
      disposeObjects([section.group]);
      throw error;
    }
    return section;
  }

  return { loadMapSection, buildMapSection };
}

export { createMapLoader, generateMapData, fetchMapData };
