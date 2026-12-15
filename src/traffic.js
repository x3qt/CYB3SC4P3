import { attachTransport } from './models.js';
import { transportSkin } from './district.js';
import * as THREE from 'three';
import { isPointInSection } from './grid.js';
import { playerRadius } from './config.js';
import { moveTransport } from './navigation.js';
export function createTraffic({
  state,
  checkBuildingCollisions,
  scene,
  camera,
  carGeometry,
  siteClear,
  disposeObjects,
  reducePlayerHealth,
  sections,
}) {
  const carElevation = 0.0;
  const numCars = 32;
  const transportSupplyInterval = 2.5;
  const transportLowWatermark = 4;
  const transportRefillTarget = 6;
  const carSpeed = 1.0;
  function spawnCars(section) {
    state.transportSupplyTimer = transportSupplyInterval;
    if (state.activeSection.routeIndex === 0 && section.vaultSite && spawnOpeningTransports(section)) return;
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
      const target = Math.min(numCars, state.cars.length + Math.ceil(numCars / routeBands.length));
      for (const { road, index, point } of band) {
        if (state.cars.length >= target) break;
        if (
          state.cars.some((car) => car.position.distanceToSquared(point) < 18 ** 2) ||
          !siteClear(point, 2.5)
        )
          continue;
        spawnCarOnRoad(road, index, point);
      }
    }
    return state.cars.length > 0;
  }

  function spawnCarOnRoad(road, currentIndex, startPos = road.points[currentIndex]) {
    const carMaterial = transportSkin();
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
    attachTransport(car);
    state.cars.push(car);
    scene.add(car);
  }

  function updateTransportSupply(step) {
    state.transportSupplyTimer -= step;
    if (state.transportSupplyTimer > 0) return;
    state.transportSupplyTimer = transportSupplyInterval;

    const { box, spawnRoads } = state.activeSection;
    const available = (car) => isPointInSection(car.position, box) && siteClear(car.position, 0);
    const remaining = state.cars.filter(available).length;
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

    const distantTraffic = state.cars.filter(
      (car) => car.position.distanceToSquared(playerPosition) > 300 ** 2 && !available(car),
    );
    let needed = transportRefillTarget - remaining;
    for (const { road, index, point } of candidates) {
      if (state.cars.some((car) => car.position.distanceToSquared(point) < 18 ** 2)) continue;
      if (state.cars.length >= numCars) {
        const departing = distantTraffic.pop();
        if (!departing) break;
        disposeObjects([departing]);
        state.cars.splice(state.cars.indexOf(departing), 1);
      }
      spawnCarOnRoad(road, index, point);
      if (--needed === 0) break;
    }
  }
  function updateTransports() {
    for (const car of state.cars) moveTransport(car, sections, carElevation);
  }
  function checkCarCollisions() {
    const collisionThreshold = 6;
    for (let i = 0; i < state.cars.length; i++) {
      for (let j = i + 1; j < state.cars.length; j++) {
        if (
          state.cars[i] &&
          state.cars[j] &&
          state.cars[i].position.distanceTo(state.cars[j].position) < collisionThreshold
        ) {
          const dirI = state.cars[i].userData.dir;
          const dirJ = state.cars[j].userData.dir;
          state.cars[i].userData.dir = -dirI;
          state.cars[j].userData.dir = -dirJ;

          const avoidDir = new THREE.Vector3()
            .subVectors(state.cars[i].position, state.cars[j].position)
            .normalize();
          state.cars[i].userData.bounceVelocity.add(avoidDir.multiplyScalar(1));
          state.cars[j].userData.bounceVelocity.add(avoidDir.multiplyScalar(-1));

          state.cars[i].userData.speed = state.cars[i].userData.baseSpeed;
          state.cars[j].userData.speed = state.cars[j].userData.baseSpeed;

          const nextIdxI = state.cars[i].userData.currentIndex + state.cars[i].userData.dir;
          if (nextIdxI >= 0 && nextIdxI < state.cars[i].userData.road.points.length) {
            const targetI = state.cars[i].userData.road.points[nextIdxI];
            const moveDirI = new THREE.Vector3().subVectors(targetI, state.cars[i].position).normalize();
            state.cars[i].rotation.y = Math.atan2(moveDirI.x, moveDirI.z) + Math.PI / 2;
          }
          const nextIdxJ = state.cars[j].userData.currentIndex + state.cars[j].userData.dir;
          if (nextIdxJ >= 0 && nextIdxJ < state.cars[j].userData.road.points.length) {
            const targetJ = state.cars[j].userData.road.points[nextIdxJ];
            const moveDirJ = new THREE.Vector3().subVectors(targetJ, state.cars[j].position).normalize();
            state.cars[j].rotation.y = Math.atan2(moveDirJ.x, moveDirJ.z) + Math.PI / 2;
          }
        }
      }
    }

    for (let i = 0; i < state.cars.length; i++) {
      const d = camera.position.distanceTo(state.cars[i].position);
      if (d < collisionThreshold) {
        const hitDir = new THREE.Vector3().subVectors(camera.position, state.cars[i].position).normalize();
        const pushed = camera.position.clone().addScaledVector(hitDir, 2);
        camera.position.copy(checkBuildingCollisions(camera.position, pushed, playerRadius));
        reducePlayerHealth(1);
      }
    }
  }

  return { spawnCars, updateTransportSupply, checkCarCollisions, updateTransports };
}
