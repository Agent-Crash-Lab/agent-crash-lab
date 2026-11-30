// Compact cleanroom inspection cell. Repeated hardware shares instanced geometry.
import * as T from './vendor/three.module.js';

export function mountCell(canvas) {
  let renderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'low-power',
    });
  } catch {
    return null;
  }
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-7, 7, 5, -5, 0.1, 80);
  scene.background = new T.Color(0xcdd8df);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const ambient = new T.HemisphereLight(0xf7fcff, 0xb3bac2, 2.0);
  const sun = new T.DirectionalLight(0xfff6e9, 2.55);
  sun.position.set(-3, 13, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.2, far: 35 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.025;
  scene.add(ambient, sun);
  const boxGeo = new T.BoxGeometry(1, 1, 1),
    cylGeo = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  const cache = new Map(),
    batches = new Map(),
    unit = new T.Object3D(),
    textures = [];
  const metal = 0xaebcc6,
    white = 0xd4dadb,
    ink = 0x243740,
    graphite = 0x4b5c66,
    orange = 0xd59639;
  const v = (x, y, z) => new T.Vector3(x, y, z);
  function material(color) {
    if (!cache.has(color))
      cache.set(color, new T.MeshStandardMaterial({ color, roughness: 0.51, metalness: 0.19 }));
    return cache.get(color);
  }
  function hardware(geometry, color, p, scale, rotation = null, parent = null) {
    if (parent) {
      const mesh = new T.Mesh(geometry, material(color));
      mesh.scale.copy(scale);
      mesh.position.copy(p);
      if (rotation) mesh.quaternion.copy(rotation);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    }
    const key = geometry.uuid + '-' + color;
    if (!batches.has(key)) batches.set(key, { geometry, color, matrices: [] });
    unit.position.copy(p);
    unit.scale.copy(scale);
    unit.quaternion.identity();
    if (rotation) unit.quaternion.copy(rotation);
    unit.updateMatrix();
    batches.get(key).matrices.push(unit.matrix.clone());
  }
  const box = (x, y, z, w, h, d, color, parent) =>
    hardware(boxGeo, color, v(x, y, z), v(w, h, d), null, parent);
  const cylinder = (x, y, z, r, h, color, parent) =>
    hardware(cylGeo, color, v(x, y, z), v(2 * r, h, 2 * r), null, parent);
  function pipe(a, b, r, color) {
    const delta = b.clone().sub(a);
    hardware(
      cylGeo,
      color,
      a.clone().lerp(b, 0.5),
      v(2 * r, delta.length(), 2 * r),
      new T.Quaternion().setFromUnitVectors(v(0, 1, 0), delta.normalize()),
    );
  }
  function texture(draw, w = 512, h = 256) {
    const image = document.createElement('canvas');
    image.width = w;
    image.height = h;
    draw(image.getContext('2d'), w, h);
    const map = new T.CanvasTexture(image);
    map.colorSpace = T.SRGBColorSpace;
    textures.push(map);
    return map;
  }
  function plaque(text, x, y, z, width = 0.85) {
    const map = texture(
      (g, w, h) => {
        g.fillStyle = '#2a414b';
        g.fillRect(0, 0, w, h);
        g.fillStyle = '#9fe7d9';
        g.fillRect(0, 0, 14, h);
        g.fillStyle = '#f4f8f6';
        g.font = 'bold 61px sans-serif';
        g.fillText(text, 29, 85, w - 58);
      },
      512,
      128,
    );
    const mesh = new T.Mesh(
      new T.PlaneGeometry(width, width / 4),
      new T.MeshBasicMaterial({ map }),
    );
    mesh.position.set(x, y, z);
    scene.add(mesh);
  }
  const grating = texture(
    (g) => {
      g.fillStyle = '#3f4a52';
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#c3cbd0';
      g.fillRect(5, 5, 246, 246);
      g.fillStyle = '#8c979e';
      g.fillRect(9, 9, 238, 238);
      for (let a = 15; a < 245; a += 10)
        for (let b = 15; b < 245; b += 10) {
          g.fillStyle = '#404c55';
          g.fillRect(a, b, 6, 7);
          g.fillStyle = '#bac3c8';
          g.fillRect(a, b + 6, 5, 1);
        }
      g.fillStyle = '#53626b';
      for (const a of [10, 241]) for (const b of [10, 241]) g.fillRect(a, b, 3, 3);
    },
    256,
    256,
  );
  grating.wrapS = grating.wrapT = T.RepeatWrapping;
  grating.repeat.set(11, 8);
  grating.anisotropy = 4;
  const floor = new T.Mesh(
    new T.PlaneGeometry(13.4, 9.4),
    new T.MeshStandardMaterial({ map: grating, roughness: 0.85 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  box(0, -0.14, 0, 13.45, 0.26, 9.45, graphite);
  box(0, 1.97, -4.67, 13.4, 3.94, 0.14, 0xc4cdd1);
  box(-6.65, 1.5, -0.65, 0.12, 3, 8, 0xc5cdd1);
  for (let i = -6; i <= 6; i++) {
    box(i, 2, -4.58, 0.018, 3.9, 0.016, 0x94a4ad);
  }
  box(0, 3.65, -4.55, 13.4, 0.09, 0.12, 0xb7564c);
  // Service cabinets, handles, indicators and filtered-air supply grilles.
  for (let i = 0; i < 8; i++) {
    const x = -4.8 + i * 1.35;
    box(x, 1.38, -3.97, 1.3, 2.75, 0.98, white);
    box(x, 1.45, -3.457, 1.2, 2.48, 0.044, 0xe1e5e5);
    box(x + 0.44, 1.42, -3.413, 0.048, 0.31, 0.045, ink);
    box(x - 0.37, 2.44, -3.415, 0.25, 0.12, 0.04, graphite);
    box(x - 0.42, 2.44, -3.387, 0.044, 0.044, 0.014, 0x2bb29f);
    for (let j = 0; j < 8; j++) box(x, 0.48 + j * 0.055, -3.423, 0.89, 0.019, 0.029, 0x87969c);
  }
  for (let j = 0; j < 3; j++) {
    const y = 2.88 + j * 0.22;
    pipe(v(-6.35, y, 2.7), v(-6.35, y, -4.18), 0.065, metal);
    pipe(v(-6.35, y, -4.18), v(5.9, y, -4.18), 0.065, metal);
    for (const x of [-4, -1, 2, 5]) pipe(v(x, y, -4.18), v(x + 0.1, y, -4.18), 0.094, graphite);
    pipe(v(-6.35, y, 2.7), v(-6.35, 0.22, 2.7), 0.062, metal);
  }
  for (const x of [-5.72, 5.58]) box(x, 0.012, 0.65, 0.045, 0.02, 7.1, 0xe1b64e);
  box(-0.07, 0.012, 4.18, 11.35, 0.02, 0.045, 0xe1b64e);
  // Supply cabinet: filter fins, service joints and a pressure dial face the aisle.
  box(-5.68, 1.3, -1.45, 0.7, 2.58, 1.52, white);
  for (let j = 0; j < 14; j++) box(-5.32, 1.46 + j * 0.047, -1.42, 0.025, 0.018, 1.13, graphite);
  for (const z of [-2.84, -1.08, 0.69]) {
    box(-6.43, 2.95, z, 0.34, 0.1, 0.14, graphite);
    pipe(v(-6.34, 2.88, z), v(-5.72, 2.88, z), 0.065, metal);
    pipe(v(-5.72, 2.88, z), v(-5.72, 2.55, z), 0.065, metal);
  }
  // Load port with a translucent-looking, slotted cassette and incoming carrier.
  box(-3, 0.57, -0.3, 2.15, 1.1, 1.85, white);
  box(-3, 1.16, -0.3, 2.28, 0.12, 1.98, graphite);
  box(-3, 0.6, 0.64, 1.98, 0.85, 0.04, 0xbdc8ca);
  plaque('LOAD  /  01', -3, 0.83, 0.678, 1.32);
  box(-3, 1.78, -0.79, 1.62, 1.07, 0.15, ink);
  for (const x of [-3.8, -2.2]) box(x, 1.72, -0.43, 0.1, 1, 0.85, 0x738d9a);
  for (let j = 0; j < 6; j++) box(-3, 1.32 + j * 0.135, -0.45, 1.6, 0.035, 0.7, metal);
  // Metrology gantry and linear transfer bed.
  box(1.13, 0.54, -0.22, 2.82, 1.07, 2.05, white);
  box(1.13, 1.12, -0.22, 2.92, 0.16, 2.18, graphite);
  plaque('METROLOGY  /  02', 1.13, 0.74, 0.825, 1.87);
  for (const x of [-0.04, 2.28]) {
    box(x, 2.12, -0.87, 0.24, 1.91, 0.33, white);
    box(x, 2.13, -0.68, 0.085, 1.68, 0.026, metal);
  }
  box(1.12, 3.06, -0.84, 2.64, 0.32, 0.49, white);
  box(1.12, 3.04, -0.575, 2.28, 0.075, 0.035, graphite);
  box(1.1, 2.94, -0.37, 0.59, 0.35, 0.82, metal);
  box(1.1, 2.73, 0.01, 0.47, 0.25, 0.49, ink);
  cylinder(1.1, 2.52, 0.01, 0.14, 0.22, graphite);
  cylinder(1.1, 2.395, 0.01, 0.11, 0.035, 0x40caba);
  for (const z of [-0.44, 0.48]) box(2.45, 1.23, z, 3.64, 0.1, 0.085, metal);
  box(3.98, 0.55, 0.03, 1.35, 1.1, 1.42, white);
  box(3.98, 1.14, 0.03, 1.46, 0.13, 1.5, graphite);
  plaque('OUT  /  03', 3.98, 0.78, 0.757, 1.09);
  // Feet, modular access doors, fasteners, and rail bearings.
  for (const x of [-3.85, -2.15, 0.02, 2.22, 3.44, 4.52]) {
    for (const z of [-0.74, 0.53]) cylinder(x, 0.085, z, 0.115, 0.17, ink);
  }
  for (const x of [0.45, 1.78]) {
    box(x, 0.49, 0.82, 1.21, 0.79, 0.036, 0xc7cfd1);
    box(x + 0.39, 0.58, 0.848, 0.047, 0.23, 0.03, graphite);
    for (const dx of [-0.52, 0.52])
      for (const y of [0.2, 0.79]) box(x + dx, y, 0.844, 0.033, 0.033, 0.012, graphite);
  }
  for (const x of [2.72, 3.45])
    for (const z of [-0.44, 0.48]) box(x, 1.17, z, 0.19, 0.19, 0.22, graphite);
  // Instrument HMI and tower light.
  box(2.71, 1.66, -0.94, 0.08, 1.15, 0.09, metal);
  box(2.71, 2.02, -0.94, 0.73, 0.52, 0.1, ink);
  box(2.71, 2.02, -0.879, 0.61, 0.4, 0.012, 0x41677c);
  for (let i = 0; i < 4; i++)
    box(2.65, 2.12 - i * 0.066, -0.868, 0.34 - i * 0.054, 0.015, 0.01, 0x94d5d4);
  cylinder(-0.18, 3.32, -0.84, 0.075, 0.3, graphite);
  cylinder(-0.18, 3.52, -0.84, 0.082, 0.15, 0x35ba96);
  // Horizontal SCARA arm. Both links meet at the inverse-kinematic elbow.
  const pivot = v(-1, 1.78, 1.32),
    arm = new T.Group();
  scene.add(arm);
  cylinder(pivot.x, 0.31, pivot.z, 0.63, 0.62, graphite);
  cylinder(pivot.x, 0.75, pivot.z, 0.47, 0.42, white);
  cylinder(pivot.x, 1.22, pivot.z, 0.26, 0.68, metal);
  cylinder(pivot.x, 1.63, pivot.z, 0.34, 0.26, white);
  const linkA = box(0, 0, 0, 0.26, 0.17, 1, white, arm),
    linkB = box(0, 0, 0, 0.21, 0.13, 1, metal, arm);
  const elbow = cylinder(0, 0, 0, 0.18, 0.25, graphite, arm),
    wrist = cylinder(0, 0, 0, 0.115, 0.32, ink, arm);
  const fork = box(0, 0, 0, 0.42, 0.045, 0.41, metal, arm);
  const chip = new T.Group();
  scene.add(chip);
  box(0, 0, 0, 0.64, 0.08, 0.64, 0x355449, chip);
  for (let i = 0; i < 4; i++) {
    box(0, 0.07 + i * 0.064, 0, 0.52, 0.055, 0.52, 0x536590, chip);
    box(0, 0.085 + i * 0.064, 0.261, 0.49, 0.014, 0.006, 0xe0b46d, chip);
  }
  const beamMat = new T.MeshBasicMaterial({
    color: 0x34e5d9,
    transparent: true,
    opacity: 0.19,
    side: T.DoubleSide,
    depthWrite: false,
  });
  const beam = new T.Mesh(new T.ConeGeometry(0.42, 1, 4, 1, true), beamMat);
  beam.rotation.y = Math.PI / 4;
  scene.add(beam);
  const slice = new T.Mesh(
    new T.BoxGeometry(0.69, 0.018, 0.69),
    new T.MeshBasicMaterial({
      color: 0x69fff0,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    }),
  );
  scene.add(slice);
  for (const { geometry, color, matrices } of batches.values()) {
    const mesh = new T.InstancedMesh(geometry, material(color), matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  let theta = 0.52,
    elevation = 0.58,
    zoom = 1,
    drag = null,
    phase = 1,
    runFrame = 0,
    started = 0,
    active = false;
  let kind = 'read',
    first = true,
    committed = false,
    warning = false,
    width = 0,
    height = 0;
  const tag = canvas.parentElement.querySelector('[data-cell-tag]');
  let measurement = '',
    released = false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function cameraView() {
    if (!width || !height) return;
    const span = Math.max(7.6, (15.2 * height) / width) / zoom;
    camera.left = (-span * width) / height / 2;
    camera.right = -camera.left;
    camera.top = span / 2;
    camera.bottom = -camera.top;
    const target = v(0, 1.15, -0.35);
    camera.position
      .copy(target)
      .add(
        v(
          17 * Math.sin(theta) * Math.cos(elevation),
          17 * Math.sin(elevation),
          17 * Math.cos(theta) * Math.cos(elevation),
        ),
      );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  }
  function aim(link, a, b) {
    link.position.copy(a).lerp(b, 0.5);
    link.scale.z = a.distanceTo(b);
    link.quaternion.setFromUnitVectors(v(0, 0, 1), b.clone().sub(a).normalize());
  }
  function draw() {
    const transfer = kind === 'read' ? Math.min(1, phase / 0.72) : phase;
    const smooth = transfer * transfer * (3 - 2 * transfer);
    const loading = first && kind === 'read';
    const x = loading
      ? -3 + 4.1 * smooth
      : committed
        ? 1.1 + 2.88 * (kind === 'commit' ? smooth : 1)
        : 1.1;
    const z = loading ? 0.53 * (1 - smooth) + 0.01 * smooth : 0.01;
    const lift = loading ? Math.sin(Math.PI * transfer) * 0.27 : 0;
    chip.position.set(x, 1.33 + lift, z);
    // After placing the carrier, retract before the metrology head scans.
    const retract = loading ? Math.max(0, Math.min(1, (phase - 0.72) / 0.28)) : 1;
    const wristX = loading ? x * (1 - retract) - 1.2 * retract : -1.2;
    const wristZ = loading ? z * (1 - retract) + 0.62 * retract : 0.62;
    const dx = wristX - pivot.x,
      dz = wristZ - pivot.z,
      dist = Math.hypot(dx, dz);
    const angle = Math.atan2(dz, dx) + Math.acos(Math.min(1, dist / (2 * 1.48)));
    const mid = v(pivot.x + 1.48 * Math.cos(angle), pivot.y, pivot.z + 1.48 * Math.sin(angle));
    const tip = v(wristX, pivot.y - 0.1, wristZ);
    aim(linkA, pivot, mid);
    aim(linkB, mid.clone().add(v(0, -0.1, 0)), tip);
    elbow.position.copy(mid);
    wrist.position.copy(tip);
    fork.position.copy(tip).y -= 0.18;
    beam.visible = slice.visible =
      !committed && (kind === 'revision' || (kind === 'read' && (!loading || phase > 0.82)));
    const scanY = 1.42 + 0.2 * (1 - phase);
    beam.scale.y = 2.39 - scanY;
    beam.position.set(1.1, (2.39 + scanY) / 2, 0.01);
    slice.position.set(1.1, scanY, 0.01);
    slice.material.color.setHex(warning ? 0xff9a59 : 0x69fff0);
    camera.updateMatrixWorld();
    const loc = v(x, 1.75 + lift, z).project(camera);
    tag.style.left = Math.max(8, Math.min(width - 148, ((loc.x + 1) * width) / 2 + 12)) + 'px';
    tag.style.top = Math.max(43, Math.min(height - 52, ((1 - loc.y) * height) / 2 - 35)) + 'px';
    tag.textContent = released ? '출하 반영' : measurement;
    tag.dataset.warn = String(warning);
    renderer.render(scene, camera);
  }
  function frame(t) {
    phase = Math.min(1, (t - started) / 2400);
    draw();
    if (active && phase < 1) runFrame = requestAnimationFrame(frame);
  }
  const resize = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    cameraView();
    draw();
  });
  resize.observe(canvas);
  function shift(dx, dy) {
    theta = Math.max(-0.27, Math.min(0.98, theta + dx));
    elevation = Math.max(0.3, Math.min(1.07, elevation + dy));
    cameraView();
    draw();
  }
  canvas.onpointerdown = (e) => {
    drag = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.onpointermove = (e) => {
    if (drag) {
      shift(-(e.clientX - drag[0]) * 0.007, (e.clientY - drag[1]) * 0.006);
      drag = [e.clientX, e.clientY];
    }
  };
  canvas.onkeydown = (e) => {
    const delta = {
      ArrowLeft: [-0.12, 0],
      ArrowRight: [0.12, 0],
      ArrowUp: [0, 0.08],
      ArrowDown: [0, -0.08],
    }[e.key];
    if (delta) {
      e.preventDefault();
      shift(...delta);
    }
  };
  const zoomButton = canvas.parentElement.querySelector('[data-cell-zoom]');
  zoomButton.onclick = () => {
    zoom = zoom === 1 ? 1.45 : 1;
    zoomButton.setAttribute('aria-pressed', String(zoom > 1));
    cameraView();
    draw();
  };
  return {
    update(event, sheet, isFirst, playing) {
      cancelAnimationFrame(runFrame);
      kind = event.kind;
      first = isFirst;
      warning = !!sheet?.reasons?.length;
      committed = kind === 'commit' || event.release_state === 'RELEASED';
      released = committed;
      const sample = warning ? sheet.reasons[0].split(' ')[0] : 'D3';
      const row = sheet?.rows?.[sample];
      measurement = sheet ? sample + ' · ' + (row ? row.offset_um + ' µm' : '미도착') : '원장 대기';
      active = playing && !reduced.matches;
      phase = active ? 0 : 1;
      started = performance.now();
      if (width && height) draw();
      if (active) runFrame = requestAnimationFrame(frame);
    },
    stop() {
      active = false;
      cancelAnimationFrame(runFrame);
    },
    dispose() {
      resize.disconnect();
      cancelAnimationFrame(runFrame);
      const resources = new Set(textures);
      scene.traverse((obj) => {
        if (obj.geometry) resources.add(obj.geometry);
        if (obj.material) resources.add(obj.material);
        if (obj.isInstancedMesh) obj.dispose();
      });
      resources.forEach((r) => r.dispose());
      sun.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
