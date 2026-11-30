// Orthographic inspection view. World space uses X/Z for the die face and Y for height.
// The four measured offsets are reported in the ledger; layer spacing here is illustrative.
const LAYERS = ['D1', 'D2', 'D3', 'D4'];
const TAU = Math.PI * 2;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const ease = (n) => n * n * (3 - 2 * n);

export function siliconTexture(base) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 512;
  const ctx = tile.getContext('2d');
  const background = ctx.createLinearGradient(0, 0, 512, 470);
  background.addColorStop(0, base ? '#244345' : '#547c97');
  background.addColorStop(0.28, base ? '#192e39' : '#344c68');
  background.addColorStop(0.7, base ? '#32474a' : '#605b7b');
  background.addColorStop(1, base ? '#17272d' : '#283c50');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 8) {
    ctx.fillStyle = x % 32 ? '#effdff0b' : '#fff8dd29';
    ctx.fillRect(x, 0, 1, 512);
    ctx.fillRect(0, x, 512, 1);
  }
  for (let bank = 0; bank < 8; bank++) {
    const x = 40 + (bank % 4) * 110,
      y = 44 + Math.floor(bank / 4) * 217;
    ctx.fillStyle = base ? '#172a32' : '#283c50';
    ctx.fillRect(x, y, 96, 180);
    ctx.strokeStyle = '#cedee67a';
    ctx.strokeRect(x, y, 96, 180);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 9; row++) {
        const a = x + 4 + col * 23,
          b = y + 5 + row * 19;
        ctx.fillStyle = (col + row + bank) % 3 ? '#61758a' : '#97909b';
        ctx.fillRect(a, b, 18, 13);
        ctx.fillStyle = '#273948';
        for (let k = 2; k < 13; k += 3) ctx.fillRect(a, b + k, 17, 1);
      }
    }
  }
  for (let i = 0; i < 32; i++) {
    const x = 17 + i * 15.3;
    ctx.fillStyle = i % 3 ? '#d1ae70' : '#ffe2a5';
    ctx.fillRect(x, 14, 7, 9);
    ctx.fillRect(x, 490, 7, 9);
    ctx.fillRect(14, x, 9, 7);
    ctx.fillRect(490, x, 9, 7);
  }
  ctx.fillStyle = '#d8b57f';
  ctx.fillRect(30, 243, 450, 3);
  ctx.fillStyle = '#a2cdda';
  ctx.fillRect(43, 253, 430, 1);
  return tile;
}

export function mountStack(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { update() {}, play() {}, stop() {}, dispose() {} };
  const textures = [siliconTexture(true), siliconTexture(false)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0,
    height = 0,
    dpr = 1,
    yaw = 0.69,
    pitch = 0.39,
    drag = null,
    elapsed = 0,
    playing = false;
  let raf = 0,
    last = 0,
    selected = 2,
    spread = true,
    dimensions = 1,
    offset = 0,
    initial = true;
  let issueLayers = new Set(),
    hasSheet = false,
    stage = 'read';
  const wrapper = canvas.parentElement;
  const label = wrapper.querySelector('[data-layer-label]');
  const viewButton = wrapper.querySelector('[data-stack-view]');
  let scale, centerX, centerY;
  function project(x, y, z) {
    const a = Math.cos(yaw),
      b = Math.sin(yaw),
      depth = (x + offset) * b + z * a;
    return [
      centerX + scale * ((x + offset) * a - z * b),
      centerY + scale * (depth * Math.sin(pitch) - y * Math.cos(pitch)),
    ];
  }
  function path(points) {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  }
  function face(points, fill, stroke, line = 1) {
    path(points.map((p) => project(...p)));
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }
  function wire(a, b, color, line = 1) {
    path([project(...a), project(...b)]);
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.stroke();
  }
  function deck(y, r, t, colors, texture = null) {
    const corners = [
      [-r, -r],
      [r, -r],
      [r, r],
      [-r, r],
    ];
    const top = corners.map(([x, z]) => [x, y, z]);
    for (let i = 0; i < 4; i++) {
      const p = top[i],
        q = top[(i + 1) % 4];
      const front = (q[2] - p[2]) * Math.sin(yaw) - (q[0] - p[0]) * Math.cos(yaw);
      if (front <= 0) continue;
      face([p, q, [q[0], y - t, q[2]], [p[0], y - t, p[2]]], colors[i % 2], colors[3], 0.75);
      wire([p[0], y - t * 0.23, p[2]], [q[0], y - t * 0.23, q[2]], colors[4], 1);
    }
    face(top, colors[2]);
    if (texture) {
      const [p, q, , s] = top.map((v) => project(...v));
      ctx.save();
      ctx.transform(
        (q[0] - p[0]) / 512,
        (q[1] - p[1]) / 512,
        (s[0] - p[0]) / 512,
        (s[1] - p[1]) / 512,
        p[0],
        p[1],
      );
      ctx.drawImage(texture, 0, 0);
      ctx.restore();
    }
    face(top, null, colors[3], 1.05);
  }
  function contacts(bottom, top) {
    for (const edge of [0, 1, 2, 3]) {
      for (let n = 0; n < 12; n++) {
        const t = -0.96 + n * 0.174;
        const [x, z] = [
          [t, -1.02],
          [1.02, t],
          [t, 1.02],
          [-1.02, t],
        ][edge];
        wire(
          [x, bottom, z],
          [x, top, z],
          edge % 2 ? '#ba936e' : '#d6bb89',
          Math.max(1, scale * 0.017),
        );
      }
    }
  }
  function scan(y, strength = 1) {
    const r = 1.44;
    ctx.save();
    ctx.globalAlpha = strength;
    face(
      [
        [-r, y, -r],
        [r, y, -r],
        [r, y, r],
        [-r, y, r],
      ],
      '#81ebe326',
      '#6af5e9b0',
      1.1,
    );
    for (let i = -8; i <= 8; i++) {
      wire([i * 0.16, y, -r], [i * 0.16, y, r], '#b1ffff35', 0.6);
      wire([-r, y, i * 0.16], [r, y, i * 0.16], '#a2fff52d', 0.6);
    }
    ctx.shadowColor = '#7dfff0';
    ctx.shadowBlur = 9;
    wire([-r, y, r], [r, y, r], '#b5fff6', 1.8);
    ctx.restore();
  }
  function draw() {
    if (!width || !height) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    scale = Math.min(width * 0.16, height * 0.242);
    centerX = width * 0.49;
    centerY = height * 0.7;
    const period = 2400,
      phase = clamp(elapsed / period, 0, 1);
    offset =
      playing && stage === 'read' && initial ? -0.83 * (1 - ease(clamp(phase * 2, 0, 1))) : 0;
    // The grid is fixed to the inspection stage while the package enters.
    const packagePosition = offset;
    offset = 0;
    for (let i = -12; i <= 12; i++) {
      const c = i % 4 === 0 ? '#7197b02a' : '#49678124';
      wire([i * 0.47, -0.25, -6], [i * 0.47, -0.25, 6], c, 0.7);
      wire([-6, -0.25, i * 0.47], [6, -0.25, i * 0.47], c, 0.7);
    }
    offset = packagePosition;
    const navy = ['#202c3f', '#384b5c', '#263b4b', '#68798a', '#b1bdc4'];
    const base = ['#304849', '#23373d', '#304d51', '#819a96', '#c3b28a'];
    deck(-0.05, 1.62, 0.16, navy);
    deck(0.085, 1.46, 0.115, base, textures[0]);
    const gap = 0.145 + dimensions * 0.33,
      first = 0.085 + gap;
    const heights = LAYERS.map((_, i) => first + i * gap);
    const scanning = playing && ['read', 'revision'].includes(stage);
    const target = clamp(selected, 0, 3);
    const scanY = scanning
      ? heights[3] + 0.25 - (heights[3] - heights[0] + 0.32) * ease(phase)
      : heights[target] + 0.028;
    let planeDrawn = false;
    for (let layer = 0; layer < 4; layer++) {
      const y = heights[layer],
        prev = layer === 0 ? 0.085 : heights[layer - 1];
      contacts(prev + 0.012, y - 0.11);
      if (!planeDrawn && scanY < y) {
        scan(scanY);
        planeDrawn = true;
      }
      const warning = issueLayers.has(LAYERS[layer]);
      const accent = warning ? '#ffac7e' : layer === target ? '#91f9ed' : '#a9bed4';
      deck(
        y,
        1.1,
        0.11,
        [
          warning ? '#845749' : '#4a5369',
          warning ? '#9a6650' : '#35485c',
          '#435971',
          accent,
          '#d7c0a1',
        ],
        textures[1],
      );
      if (layer === target || warning) {
        wire([-1.1, y - 0.04, 1.102], [1.1, y - 0.04, 1.102], accent, 2);
      }
    }
    if (!planeDrawn) scan(scanY);
    const point = project(1.11, heights[target], -1.02),
      end = Math.min(width - 52, point[0] + Math.max(45, width * 0.1));
    const up = point[1] - 14;
    ctx.strokeStyle = issueLayers.has(LAYERS[target]) ? '#ffb081' : '#93e8e1';
    ctx.fillStyle = ctx.strokeStyle;
    path([point, [end - 10, up], [end, up]]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(...point, 2.5, 0, TAU);
    ctx.fill();
    ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.fillText(LAYERS[target], end + 4, up + 4);
  }
  function tick(t) {
    raf = 0;
    if (last) elapsed += Math.min(t - last, 100);
    last = t;
    const wanted = spread ? 1 : 0;
    dimensions += (wanted - dimensions) * 0.18;
    draw();
    if (((playing && elapsed < 2450) || Math.abs(wanted - dimensions) > 0.005) && !reduced.matches)
      raf = requestAnimationFrame(tick);
  }
  function refresh() {
    if (!raf && !reduced.matches) raf = requestAnimationFrame(tick);
    else draw();
  }
  function size() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    draw();
  }
  const observer = new ResizeObserver(size);
  observer.observe(canvas);
  canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    yaw += (e.clientX - drag.x) * 0.009;
    pitch = clamp(pitch + (e.clientY - drag.y) * 0.005, 0.2, 0.76);
    drag = { x: e.clientX, y: e.clientY };
    draw();
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    yaw += (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) * 0.15;
    pitch = clamp(
      pitch + (e.key === 'ArrowUp' ? 0.08 : e.key === 'ArrowDown' ? -0.08 : 0),
      0.2,
      0.76,
    );
    draw();
  };
  viewButton.onclick = () => {
    spread = !spread;
    viewButton.setAttribute('aria-pressed', String(spread));
    viewButton.textContent = spread ? '분해도' : '조립도';
    if (reduced.matches) dimensions = spread ? 1 : 0;
    last = 0;
    refresh();
  };
  return {
    update(event, sheet, firstEvent, playingNow) {
      hasSheet = !!sheet;
      initial = firstEvent;
      stage = event.kind;
      playing = playingNow;
      issueLayers = new Set((sheet?.reasons || []).map((r) => r.split(' ')[0]));
      selected = issueLayers.size ? Math.max(0, LAYERS.indexOf([...issueLayers][0])) : 2;
      label.textContent = hasSheet ? `정렬 원장 v${sheet.version}` : '원장 대기';
      elapsed = 0;
      last = 0;
      refresh();
    },
    stop() {
      playing = false;
      last = 0;
      draw();
    },
    dispose() {
      observer.disconnect();
      cancelAnimationFrame(raf);
    },
  };
}
