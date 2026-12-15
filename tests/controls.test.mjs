import test from 'node:test';
import assert from 'node:assert/strict';
import { bindControls } from '../src/controls.js';

test('only releasing the active right stick fires, once per gesture', (t) => {
  const elements = new Map();
  const window = new EventTarget();
  window.ontouchstart = null;
  window.matchMedia = () => ({ matches: false });
  const document = new EventTarget();
  document.getElementById = (id) => {
    if (!elements.has(id))
      elements.set(
        id,
        Object.assign(new EventTarget(), {
          style: { setProperty() {}, removeProperty() {} },
          getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 }),
        }),
      );
    return elements.get(id);
  };
  Object.assign(globalThis, { window, document });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  let shots = 0,
    playing = true;
  bindControls({ canPlay: () => playing, shoot: () => shots++, startMusicOnInteraction() {} });
  const start = (side, identifier) =>
    document
      .getElementById(side + '-joystick')
      .dispatchEvent(
        Object.assign(new Event('touchstart'), { targetTouches: [{ identifier, clientX: 65, clientY: 45 }] }),
      );
  const end = (identifier, type = 'touchend') =>
    document.dispatchEvent(Object.assign(new Event(type), { changedTouches: [{ identifier }] }));
  start('left', 1);
  start('right', 2);
  end(1);
  assert.equal(shots, 0);
  end(2);
  end(2);
  assert.equal(shots, 1);
  start('right', 3);
  end(3, 'touchcancel');
  start('right', 4);
  playing = false;
  end(4);
  assert.equal(shots, 1);
});
