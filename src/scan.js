import { patrolScanRadius } from './surveillance.js';
import { Box3 } from 'three';
import { sectionKey } from './grid.js';

// Grid coordinates increase west and north. Flip both axes for north-up.
export function scanProjection(bounds, width, height, top, bottom) {
  const { min, max } = bounds;
  const scale = Math.min((width - 44) / (max.x - min.x), (height - top - bottom) / (max.z - min.z));
  const cx = (min.x + max.x) / 2,
    cz = (min.z + max.z) / 2;
  return ({ x, z }) => ({
    x: width / 2 + (cx - x) * scale,
    y: (height + top - bottom) / 2 + (cz - z) * scale,
  });
}

function drawDistricts(ctx, sections, active, project) {
  const path = (points) => {
    points.forEach((point, i) => {
      const { x, y } = project(point);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
  };
  for (const section of sections.values()) {
    const { box, roads, buildings } = section;
    const a = project(box.max),
      b = project(box.min);
    ctx.save();
    ctx.beginPath();
    ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.fillStyle = section === active ? '#10263d' : '#0e192c';
    ctx.fill();
    ctx.strokeStyle = '#59679b';
    ctx.stroke();
    ctx.clip();
    ctx.beginPath();
    for (const road of roads) path(road.points);
    ctx.strokeStyle = section === active ? '#447899' : '#304664';
    ctx.lineWidth = 0.85;
    ctx.stroke();
    ctx.beginPath();
    for (const building of buildings) {
      path(building.userData.collisionEdges);
      ctx.closePath();
    }
    ctx.fillStyle = '#070e21';
    ctx.fill();
    ctx.strokeStyle = section === active ? '#6699be' : '#485a75';
    ctx.stroke();
    ctx.restore();
  }
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#60ffe3';
  ctx.beginPath();
  for (const {
    box: { min, max },
    x,
    z,
  } of sections.values()) {
    if (sections.has(sectionKey(x + 1, z))) path([min, { x: min.x, z: max.z }]);
    if (sections.has(sectionKey(x, z + 1))) path([max, { x: min.x, z: max.z }]);
  }
  ctx.stroke();
}

export function createScan(state, sections) {
  const canvas = document.getElementById('scanMap');
  const base = document.createElement('canvas');
  let project, lastSection, lastSize;
  return function draw(target) {
    const w = innerWidth,
      h = innerHeight,
      dpr = Math.min(devicePixelRatio, 2);
    const size = [w, h, dpr, sections.size].join('/');
    if (lastSection !== state.activeSection || lastSize !== size) {
      lastSection = state.activeSection;
      lastSize = size;
      const bounds = new Box3();
      for (const section of sections.values()) bounds.union(section.box);
      const touch = document.body.classList.contains('touch');
      const compact = h <= 520 && w > h;
      const legendTop = document.getElementById('scanLegend').getBoundingClientRect().top;
      project = scanProjection(
        bounds,
        w,
        h,
        compact ? 79 : w < 760 ? 147 : 120,
        touch ? h - legendTop + 10 : compact ? 54 : 104,
      );
      canvas.width = base.width = w * dpr;
      canvas.height = base.height = h * dpr;
      const ctx = base.getContext('2d');
      canvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.scale(dpr, dpr);
      drawDistricts(ctx, sections, state.activeSection, project);
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(base, 0, 0, w, h);
    function dots(objects, color, r) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const { position } of objects) {
        const { x, y } = project(position);
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    dots(state.cars, '#41fbe0', 2);
    dots(state.pedestrians, '#ff5079', 2);
    const skimmers = state.airplanes.filter((plane) => plane.userData.surveillance);
    for (const { position, userData } of skimmers) {
      if (!userData.surveillance.cone.visible) continue;
      const { x, y } = project(position);
      const radius = x - project({ x: position.x + patrolScanRadius, z: position.z }).x;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#aa66ff22';
      ctx.fill();
      ctx.strokeStyle = '#c780ff99';
      ctx.stroke();
    }
    dots(skimmers, '#bf86ff', 4);
    if (target) {
      const { x, y } = project(target);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = state.escapeBeam ? '#7effda' : '#ffce65';
      ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
    }
    return project;
  };
}
