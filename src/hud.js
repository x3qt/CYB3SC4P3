import { createScan } from './scan.js';
import { vaultBeaconColor } from './effects.js';
import * as THREE from 'three';
import { bufferPercent, hackBufferDrain, movingHackBufferDrain } from './player.js';
import { fullCharge, arenaRoute, supervisorUnlockKeys, vaultRange, vaultReadyColor } from './config.js';
import { skimmerTraceTimeout } from './surveillance.js';
export function createHud({ state, camera, sections, hackPenetrationDepth }) {
  const chargeMeter = document.getElementById('chargeMeter');
  const resourceFlashTimeouts = new WeakMap();
  let displayedCharge = 0;
  function updateChargeMeter() {
    const percent = bufferPercent(state.charge);
    if (percent !== displayedCharge) {
      updateMeter(chargeMeter, percent);
      flashResourceMeter(chargeMeter, percent > displayedCharge ? 'restored' : 'damaged');
      displayedCharge = percent;
    }
    if (state.dataVault) {
      const armed = state.charge >= fullCharge;
      const { core, beacon } = state.dataVault.userData;
      const color = armed ? vaultReadyColor : vaultBeaconColor;
      core.material.color.setHex(color);
      beacon.userData.shell.material.color.setHex(color);
      beacon.userData.base.material.color.setHex(color);
      beacon.userData.sweeps.forEach((sweep) => sweep.material.color.setHex(color));
    }
  }

  function updateMeter(el, percent) {
    el.querySelector('b').textContent = percent + '%';
    el.style.setProperty('--fill', percent + '%');
  }
  const healthDisplay = document.getElementById('health');
  const arenaStatus = document.getElementById('arenaStatus');
  const arenaObjective = document.getElementById('arenaObjective');
  const hackStatus = document.getElementById('hackStatus');
  const moonStatus = document.getElementById('moonStatus');
  const patrolStatus = document.getElementById('patrolStatus');
  const enforcerStatus = document.getElementById('enforcerStatus');
  const scanOverlay = document.getElementById('scanOverlay');
  const scanHeading = document.getElementById('scanHeading');
  const scanTarget = document.getElementById('scanTarget');
  const scanSectors = document.getElementById('scanSectors');
  let messageTimeout;
  function showNoiseOverlay() {
    const noiseOverlay = document.getElementById('noiseOverlay');
    noiseOverlay.width = window.innerWidth;
    noiseOverlay.height = window.innerHeight;
    const overlayCtx = noiseOverlay.getContext('2d');
    const imageData = overlayCtx.createImageData(noiseOverlay.width, noiseOverlay.height);
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      const value = Math.random() * 255;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = 255;
    }
    overlayCtx.putImageData(imageData, 0, 0);
    noiseOverlay.style.display = 'block';
    noiseOverlay.style.opacity = '0.09';
  }

  const message = document.getElementById('message');
  function showMessage(text, duration = 4200) {
    message.removeAttribute('data-onboarding');
    clearTimeout(messageTimeout);
    message.innerText = text;
    message.style.opacity = '1';
    messageTimeout = setTimeout(() => {
      message.style.opacity = '0';
    }, duration);
  }

  function objectivePoint() {
    return state.escapeBeam?.userData.site ?? state.droppedKey?.position ?? state.dataVault?.position;
  }

  function updateArenaStatus() {
    const sector = state.activeSection;
    const name = String(sector.routeIndex + 1).padStart(2, '0') + '  /  ' + sector.corporation.name;
    const title = document.getElementById('sector');
    if (title.textContent !== name) {
      title.textContent = name;
      const crest = document.getElementById('crest');
      crest.style.color = '#' + sector.corporation.color.toString(16).padStart(6, '0');
      crest.querySelector('path').setAttribute('d', sector.corporation.glyph);
    }
    const progress = document.getElementById('keys');
    const keyCount = state.keysCollected + ' / ' + arenaRoute.length + ' KEYS';
    if (progress.textContent !== keyCount) progress.textContent = keyCount;
    const point = objectivePoint();
    const marker = document.getElementById('bearing');
    marker.hidden = !point || state.birdViewActive || state.syncing || state.isDead;
    if (!marker.hidden) {
      const dx = point.x - camera.position.x,
        dz = point.z - camera.position.z;
      const relative = Math.atan2(-dx, -dz) - camera.rotation.y;
      const angle = Math.atan2(-Math.sin(relative), Math.cos(relative));
      const distance = Math.ceil(Math.hypot(dx, dz));
      const caption =
        (state.escapeBeam ? 'EXIT' : state.droppedKey ? 'KEY' : 'VAULT') + ' ' + distance + ' m';
      if (marker.textContent !== caption) marker.textContent = caption;
      marker.style.setProperty('--angle', angle + 'rad');
      marker.style.left =
        50 + Math.max(-1, Math.min(1, angle / 1.3)) * Math.min(42, 50 - 5800 / innerWidth) + '%';
    }
    const vaultReady =
      state.dataVault && camera.position.distanceToSquared(state.dataVault.position) <= vaultRange ** 2;
    const phase = state.escaped
      ? 'Extraction complete'
      : state.escapeBeam
        ? 'Reach the extraction beam'
        : state.droppedKey
          ? 'Pick up the encryption key'
          : state.dataVault?.visible === false
            ? 'Vault pending · Look away or move'
            : state.charge >= fullCharge
              ? vaultReady
                ? 'Vault in range · Fire'
                : 'Vault ready · Move closer'
              : 'Shoot cyan transports to fill the buffer';

    const heat =
      state.keysCollected >= supervisorUnlockKeys
        ? 'SUPERVISOR HEAT ' +
          Math.floor(state.moonHeat) +
          '%' +
          (state.moonAttack?.phase === 'track' ? ' · TRACKING SIGNAL' : '')
        : '';
    if (arenaObjective.textContent !== phase) arenaObjective.textContent = phase;
    const depth = hackPenetrationDepth();
    const hack = state.hackActive
      ? 'HACK LIVE · ' +
        depth +
        (depth === 1 ? ' BUILDING' : ' BUILDINGS') +
        ' · −' +
        (state.hackMoving ? movingHackBufferDrain : hackBufferDrain) +
        '%/s'
      : '';
    if (hackStatus.textContent !== hack) hackStatus.textContent = hack;
    if (moonStatus.textContent !== heat) moonStatus.textContent = heat;
    const patrol = !state.isDead && !state.escaped ? state.airplanes[0]?.userData.surveillance : null;
    let trace = '';
    if (state.escapeBeam && !state.isDead && !state.escaped) {
      trace = 'SKIMMER TRACE · GRIDWIDE';
    } else if (patrol?.tracing) {
      const remaining = skimmerTraceTimeout(patrol) - patrol.hiddenTime;
      const cue =
        patrol.hiddenTime > 0
          ? 'STAY DARK ' + remaining.toFixed(1) + ' s'
          : patrol.groundContact
            ? 'GROUND RELAY ACTIVE · BREAK SIGHT'
            : 'EXIT THE CONE OR BREAK SIGHT';
      trace = 'SKIMMER TRACE · ' + cue;
    } else if (patrol?.inCone && patrol.cone.visible) {
      trace = patrol.reacquireTime > 0 ? 'SKIMMER SEARCH · STAY DARK' : 'SKIMMER SWEEP · GET UNDER COVER';
    }
    if (patrolStatus.textContent !== trace) patrolStatus.textContent = trace;
    const enforcement =
      state.isDead || state.escaped || state.huntingPedestrians === 0
        ? ''
        : state.escapeBeam
          ? 'WATCHDOG TRACE · GRIDWIDE'
          : state.sightedEnforcers > 0
            ? 'WATCHDOG TRACE · VISUAL ×' + state.sightedEnforcers
            : patrol?.tracing && patrol.hiddenTime === 0 && patrol.linkedEnforcers.size > 0
              ? 'WATCHDOG TRACE · SKIMMER RELAY'
              : 'WATCHDOG TRACE · CHECKING LAST CONTACT';
    if (enforcerStatus.textContent !== enforcement) enforcerStatus.textContent = enforcement;
  }

  function updateReticleVisibility() {
    const visible =
      state.gameplayReady && !state.isDead && !state.syncing && !state.escaped && !state.birdViewActive;
    document.getElementById('reticle').style.display = visible ? 'block' : 'none';
  }

  const drawScan = createScan(state, sections);
  function updateScanOverlay() {
    const visible =
      state.gameplayReady && state.birdViewActive && !state.isDead && !state.syncing && !state.escaped;
    scanOverlay.hidden = !visible;
    if (!visible) return;
    const point = objectivePoint();
    const projectOntoScan = drawScan(point);
    const player = projectOntoScan(camera.position);
    const heading = Math.PI - camera.rotation.y;
    scanHeading.style.transform = `translate(${player.x}px, ${player.y}px) translate(-50%, -50%) rotate(${heading}rad)`;

    scanTarget.hidden = !point;
    const target = point ? projectOntoScan(point) : null;
    if (target) {
      const label = state.escapeBeam ? 'EXTRACT' : state.droppedKey ? 'KEY' : 'VAULT';
      if (scanTarget.textContent !== label) scanTarget.textContent = label;
      scanTarget.classList.toggle('extraction', !!state.escapeBeam);
      const nearPlayer = Math.hypot(target.x - player.x, target.y - player.y) < 42;
      const labelY = nearPlayer ? Math.min(target.y - 12, player.y - 26) : target.y - 12;
      scanTarget.style.transform = `translate(${Math.min(innerWidth - 46, Math.max(46, target.x))}px, ${labelY}px) translate(-50%, -100%)`;
    }

    for (const section of sections.values()) {
      const center = section.box.getCenter(new THREE.Vector3());
      center.y = 0;
      const screen = projectOntoScan(center);
      section.scanLabel.hidden =
        Math.hypot(screen.x - player.x, screen.y - player.y) < 68 ||
        (target && Math.hypot(screen.x - target.x, screen.y - target.y) < 85) ||
        innerWidth < 640 ||
        innerHeight < 520;
      section.scanLabel.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`;
    }
  }

  function flashResourceMeter(meter, state) {
    if (state === 'damaged' && meter.classList.contains('damaged')) return;
    const restart = meter.classList.contains(state);
    clearTimeout(resourceFlashTimeouts.get(meter));
    meter.classList.remove('damaged');
    meter.classList.remove('restored');
    if (restart) void meter.offsetWidth;
    meter.classList.add(state);
    resourceFlashTimeouts.set(
      meter,
      setTimeout(() => meter.classList.remove(state), 400),
    );
  }

  return {
    chargeMeter,
    updateChargeMeter,
    healthDisplay,
    updateHealth: (percent) => updateMeter(healthDisplay, percent),
    arenaStatus,
    scanOverlay,
    scanSectors,
    showNoiseOverlay,
    showMessage,
    updateArenaStatus,
    updateReticleVisibility,
    updateScanOverlay,
    flashResourceMeter,
  };
}
