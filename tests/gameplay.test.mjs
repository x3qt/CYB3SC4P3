import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
new vm.Script(script);

// Isolate the game's inline functions from WebGL and audio initialization.
function game(state, ...names) {
  const context = vm.createContext(state);
  for (const name of names) {
    const source = script.match(new RegExp('^( *)(?:async )?function ' + name + '\\([^]*?^\\1}', 'm'));
    assert.ok(source, name);
    vm.runInContext(source[0], context);
  }
  return state;
}
const noop = () => {};

test('sector sync stays paused across failures and awards the key once', async () => {
  let attempts = 0;
  let pickups = 0;
  const button = {};
  const overlay = {style: {}};
  const state = game({
    droppedKey: {}, isDead: false, isVictorious: false, keysCollected: 1,
    document: {getElementById: () => overlay}, retryMapButton: button,
    console: {error: noop}, startLoadingDots: noop, startInterceptHints: noop,
    stopInterceptHints: noop, clearInterval, updateReticleVisibility: noop,
    loadMapSection: async () => {
      if (++attempts < 3) throw Error('offline');
      return {};
    },
    takeDroppedKey: () => pickups++, clearMoonStrike: noop, clearBuildingHighlight: noop,
    isFreeFly: false, cars: [], airplanes: [], disposeObjects: noop,
    activateSection: noop, placeDataVault: noop, sections: [{}], camera: {},
    isPointInSection: () => true, activeSection: {}, spawnSectionTraffic: noop,
    raiseMoonAlert: noop, showKeyPickup: noop
  }, 'expandMap', 'syncNextSector', 'offerMapRetry');
  await state.expandMap(1, 0);
  for (let i = 0; i < 2; i++) {
    assert.equal(state.isVictorious, true);
    assert.equal(button.hidden, false);
    assert.equal(pickups, 0);
    await button.onclick({stopPropagation: noop});
  }
  assert.equal(state.isVictorious, false);
  assert.equal(button.hidden, true);
  assert.equal(pickups, 1);
  assert.equal(state.keysCollected, 2);
});

// Horizontal vectors with the camera facing down the negative Z axis.
class Vector3 {
  constructor(x, y, z) { Object.assign(this, {x, y, z}); }
  applyQuaternion() { return this; }
  normalize() { return this; } // Both camera basis vectors are already unit length.
  clone() { return new Vector3(this.x, this.y, this.z); }
  copy(v) { return Object.assign(this, v); }
  multiplyScalar(k) { this.x *= k; this.z *= k; return this; }
  addScaledVector(v, k) { this.x += v.x * k; this.z += v.z * k; return this; }
  add(v) { return this.addScaledVector(v, 1); }
  clampLength(min, max) { return this.multiplyScalar(max / Math.max(max, Math.hypot(this.x, this.z))); }
}

function player() {
  return game({
    THREE: {Vector3}, camera: {position: new Vector3(0, 1, 0), rotation: {x: 0.4}},
    pitch: 0.4, playerHeight: 1, playerRadius: 1, moveSpeed: 1, keys: {},
    movementDirection: {lengthSq: () => 0}, lookingDirection: {length: () => 0},
    touchLookDeadZone: 0.1, checkBuildingCollisions: (_, next) => next,
    isFreeFly: false, chargeMeter: {}, displayedCharge: 0, dataVault: null,
    flashResourceMeter: noop, flyButton: {classList: {toggle: noop}},
    clearBuildingHighlight: noop, updateReticleVisibility: noop, alertEnforcersNear: noop,
    hackBufferDrain: 1, movingHackBufferDrain: 2, simulationStep: 1 / 60, showMessage: noop
  }, 'updatePlayer', 'setHackActive', 'updateChargeMeter');
}

test('keyboard speed is capped and joystick input retains its magnitude', () => {
  for (const [keys, speed] of [[{w:true}, 1], [{w:true,d:true}, 1], [{a:true,d:true}, 0], [{}, 0.5]]) {
    const state = player();
    state.keys = keys;
    if (speed === 0.5) state.movementDirection = {lengthSq: () => 0.25, x: 0.5, y: 0};
    state.updatePlayer();
    const {x,z} = state.camera.position;
    assert.ok(Math.abs(Math.hypot(x,z) - speed) < 1e-9);
  }
});

test('Hack preserves aim on manual shutdown and depletion, with zero reserved for empty', () => {
  const state = player();
  state.isFreeFly = true;
  state.setHackActive(false);
  assert.equal(state.camera.rotation.x, 0.4);
  state.isFreeFly = true;
  state.charge = 0.03;
  state.updatePlayer();
  assert.equal(state.chargeMeter.textContent, 'DECRYPT BUFFER 1%');
  assert.equal(state.isFreeFly, true);
  state.updatePlayer();
  assert.equal(state.chargeMeter.textContent, 'DECRYPT BUFFER 0%');
  assert.equal(state.isFreeFly, false);
  assert.equal(state.pitch, 0.4);
  assert.equal(state.camera.rotation.x, 0.4);
});
