import * as THREE from 'three';
const hackBufferDrain = 1; // Percentage points per second.
const movingHackBufferDrain = 2;
// Keep the movement and combat values calibrated to 60 simulation updates per second.
const simulationStep = 1 / 60;

function movementDelta(yaw, keys, stick, moveSpeed) {
  const usingJoystick = stick.lengthSq() > 0;
  const x = usingJoystick ? stick.x : Number(!!keys.d) - Number(!!keys.a);
  const y = usingJoystick ? stick.y : Number(!!keys.w) - Number(!!keys.s);

  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  return new THREE.Vector3(x * cos - y * sin, 0, -x * sin - y * cos)
    .clampLength(0, 1)
    .multiplyScalar(moveSpeed);
}
function drainBuffer(charge, moving, step) {
  const remaining = charge - (moving ? movingHackBufferDrain : hackBufferDrain) * step;
  return remaining > 1e-8 ? remaining : 0;
}
function bufferPercent(charge) {
  return charge > 0 ? Math.max(1, Math.floor(charge)) : 0;
}

export { movementDelta, drainBuffer, bufferPercent, simulationStep, hackBufferDrain, movingHackBufferDrain };
