import * as THREE from 'three';

export function bindControls({ camera, canPlay, toggleHack, toggleScan, shoot, startMusicOnInteraction }) {
  const hasTouchControls = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const showDesktopHints = !hasTouchControls || window.matchMedia('(any-pointer: fine)').matches;
  const movementDirection = new THREE.Vector2(0, 0);
  const lookingDirection = new THREE.Vector2(0, 0);
  const touchLookSpeed = 3; // Radians per second at full stick.
  const touchLookDeadZone = 0.08;
  let movementTouchId = null;
  let lookingTouchId = null;

  const leftJoystick = document.getElementById('left-joystick');
  const rightJoystick = document.getElementById('right-joystick');
  const flyButton = document.getElementById('fly-button');
  const mapButton = document.getElementById('map-button');

  function updateJoystickDirection(touch, joystick, directionObj) {
    const rect = joystick.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const dx = touch.clientX - centerX;
    const dy = touch.clientY - centerY;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const maxDistance = rect.width / 2;
    const normalizedDistance = Math.min(distance / maxDistance, 1);
    const angle = Math.atan2(dy, dx);
    directionObj.set(Math.cos(angle) * normalizedDistance, -Math.sin(angle) * normalizedDistance);
    joystick.style.setProperty('--dx', directionObj.x * maxDistance * 0.57 + 'px');
    joystick.style.setProperty('--dy', -directionObj.y * maxDistance * 0.57 + 'px');
  }

  function resetStick(stick, direction) {
    direction.set(0, 0);
    stick.style.removeProperty('--dx');
    stick.style.removeProperty('--dy');
  }

  if (hasTouchControls) {
    document.getElementById('fire-button').addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (!canPlay()) return;
      startMusicOnInteraction();
      shoot();
    });
    leftJoystick.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (canPlay() && movementTouchId === null && e.targetTouches.length > 0) {
          const touch = e.targetTouches[0];
          if (touch.identifier !== lookingTouchId) {
            movementTouchId = touch.identifier;
            updateJoystickDirection(touch, leftJoystick, movementDirection);
            startMusicOnInteraction();
          }
        }
      },
      { passive: false },
    );

    rightJoystick.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (canPlay() && lookingTouchId === null && e.targetTouches.length > 0) {
          const touch = e.targetTouches[0];
          if (touch.identifier !== movementTouchId) {
            lookingTouchId = touch.identifier;
            updateJoystickDirection(touch, rightJoystick, lookingDirection);
            startMusicOnInteraction();
          }
        }
      },
      { passive: false },
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (let i = 0; i < e.touches.length; i++) {
          const touch = e.touches[i];
          if (touch.identifier === movementTouchId) {
            updateJoystickDirection(touch, leftJoystick, movementDirection);
          } else if (touch.identifier === lookingTouchId) {
            updateJoystickDirection(touch, rightJoystick, lookingDirection);
          }
        }
      },
      { passive: false },
    );

    function releaseJoysticks(e) {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const touch = e.changedTouches[i];
        if (touch.identifier === movementTouchId) {
          if (e.cancelable) e.preventDefault();
          movementTouchId = null;
          resetStick(leftJoystick, movementDirection);
        }
        if (touch.identifier === lookingTouchId) {
          if (e.cancelable) e.preventDefault();
          lookingTouchId = null;
          resetStick(rightJoystick, lookingDirection);
        }
      }
    }
    document.addEventListener('touchend', releaseJoysticks, { passive: false });
    document.addEventListener('touchcancel', releaseJoysticks, { passive: false });

    flyButton.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (!canPlay()) return;
        toggleHack();
        startMusicOnInteraction();
      },
      { passive: false },
    );

    mapButton.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (!canPlay()) return;
        toggleScan();
        startMusicOnInteraction();
      },
      { passive: false },
    );

    [flyButton, mapButton].forEach((button) =>
      button.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false }),
    );
  } else {
    document.getElementById('controls').style.display = 'none';
  }

  const keys = {};

  const rotationSpeed = 0.001;
  document.addEventListener('pointerlockchange', () => {
    const message = document.getElementById('message');
    if (message.hasAttribute('data-onboarding')) message.style.opacity = '0';
  });
  window.addEventListener('mousedown', (e) => {
    if (!canPlay() || e.button !== 0 || document.pointerLockElement !== document.body) return;
    shoot();
  });
  document.addEventListener('click', (event) => {
    if (!canPlay()) return;
    if (event.target.id === 'mapAttribution') return;
    if (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents) return;
    if (document.pointerLockElement !== document.body) {
      document.body.requestPointerLock?.()?.catch?.((error) => console.warn('Pointer lock failed:', error));
    }
  });
  document.addEventListener('keydown', (e) => {
    if (!canPlay()) return;
    keys[e.key.toLowerCase()] = true;
    if (e.key.toLowerCase() === 'm' && !e.repeat) toggleScan();
    if (e.key.toLowerCase() === 'f' && !e.repeat) {
      toggleHack();
    }
  });

  window.addEventListener('keyup', (e) => {
    keys[e.key.toLowerCase()] = false;
  });
  window.addEventListener('blur', () => {
    for (const key of Object.keys(keys)) keys[key] = false;
    resetStick(leftJoystick, movementDirection);
    resetStick(rightJoystick, lookingDirection);
    movementTouchId = null;
    lookingTouchId = null;
  });
  window.addEventListener('mousemove', (e) => {
    if (!canPlay() || document.pointerLockElement !== document.body) return;
    camera.rotation.y -= e.movementX * rotationSpeed;
    camera.rotation.x -= e.movementY * rotationSpeed;
    camera.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, camera.rotation.x));
  });

  function updateLook(simulationStep) {
    const lookAmount = lookingDirection.length();
    if (lookAmount > touchLookDeadZone) {
      const strength = (lookAmount - touchLookDeadZone) / (1 - touchLookDeadZone);
      const response = strength * (0.4 + 0.6 * strength);
      const turn = (touchLookSpeed * simulationStep * response) / lookAmount;
      camera.rotation.y -= lookingDirection.x * turn;
      camera.rotation.x += lookingDirection.y * turn;
      camera.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, camera.rotation.x));
    }
  }
  return { keys, movementDirection, hasTouchControls, showDesktopHints, flyButton, updateLook };
}
