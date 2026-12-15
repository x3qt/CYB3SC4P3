import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, Raycaster, Vector3, Box3 } from 'three';
import { attachTransport, createWatchdog, poseTransport, poseWatchdog, isModelAsset } from '../src/models.js';
import { transportSkin, openIce, setXRay, setSectorStyle, decryptSector } from '../src/district.js';
import { sectionBounds } from '../src/grid.js';
import { createMapLoader } from '../src/maps.js';

test('transport motion and wake leave the gameplay pick surface unchanged', () => {
  const geometry = new BoxGeometry(9, 4.5, 3).translate(0, 2.25, 0);
  const car = new Mesh(geometry, transportSkin());
  attachTransport(car);
  const ray = new Raycaster(new Vector3(0, 2, 10), new Vector3(0, 0, -1));
  for (const time of [0, 0.5, 1.2]) {
    poseTransport(car, time, 0.016);
    car.updateMatrixWorld(true);
    const hits = ray.intersectObject(car, true);
    assert.ok(hits.length > 0);
    assert.ok(hits.every((hit) => hit.object === car && hit.distance === 8.5));
  }
});

test('Watchdogs share plates but animate and signal independently across detail changes', () => {
  const a = createWatchdog(),
    b = createWatchdog();
  assert.equal(a.children[0].geometry, b.children[0].geometry);
  assert.ok(isModelAsset(a.children[0].geometry));
  assert.notEqual(a.children[0].material, b.children[0].material);
  a.userData = { walkCycle: 0, speed: 0.4, pursuit: { seeing: true } };
  const color = (obj) => obj.children[0].material.uniforms.accent.value;
  for (let i = 0; i < 32; i++) {
    poseWatchdog(a, true, i < 16 ? 300 : 10);
    assert.equal(a.children[0].visible, i >= 16);
    const bounds = new Box3().setFromObject(a);
    assert.ok(Number.isFinite(bounds.min.y) && Number.isFinite(bounds.max.y));
  }
  assert.notEqual(color(a).getHex(), color(b).getHex());
});

test('Hack restores opaque surfaces without losing decrypted sector styling', async () => {
  const loader = createMapLoader({ cyberpunkColors: [0xff6688], useGeneratedMap: true });
  const section = await loader.loadMapSection(0, 0);
  section.routeIndex = 0;
  section.corporation = { color: 0xffffff };
  setSectorStyle(section);
  const wall = section.buildings[0];
  setXRay(wall, true);
  assert.equal(wall.material.depthWrite, false);
  decryptSector(section);
  setXRay(wall, false);
  assert.equal(wall.material.depthWrite, true);
  assert.equal(wall.material.transparent, false);
  assert.equal(wall.material.uniforms.unlocked.value, 1);
});

test('ICE dissolves on the common edge in all four grid directions', () => {
  const start = { x: 0, z: 0, ...sectionBounds(0, 0) };
  for (const [x, z] of [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ]) {
    const next = { x, z, ...sectionBounds(x, z) };
    const gate = openIce(start, next);
    const overlap = start.box.clone().intersect(next.box);
    assert.ok(overlap.containsPoint(gate.position));
    assert.ok(
      Math.abs(gate.geometry.parameters.width - overlap.getSize(new Vector3()).getComponent(x ? 2 : 0)) <
        0.001,
    );
  }
});
