// Compact cleanroom inspection cell. Repeated hardware shares instanced geometry.
import * as T from "./vendor/three.module.js";
import { brandImageUrl } from "./hbm-brand.js";
import { RenderPass } from "./vendor/post/postprocessing/RenderPass.js";
import { EffectComposer } from "./vendor/post/postprocessing/EffectComposer.js";
import { SSAOPass } from "./vendor/post/postprocessing/SSAOPass.js";
import { UnrealBloomPass } from "./vendor/post/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "./vendor/post/postprocessing/ShaderPass.js";
import { OutputPass } from "./vendor/post/postprocessing/OutputPass.js";

// Round the edges of a unit casting while keeping its broad faces planar.
function castingGeometry() {
  const geometry = new T.BoxGeometry(1, 1, 1, 8, 8, 8);
  const { position, normal } = geometry.attributes;
  const point = new T.Vector3(),
    core = new T.Vector3(),
    direction = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    // Concentrate the outer subdivision at the rim so the bevel stays narrow.
    for (const axis of ["x", "y", "z"]) {
      if (Math.abs(point[axis]) === 0.375)
        point[axis] = Math.sign(point[axis]) * 0.46;
    }
    core.copy(point).clampScalar(-0.46, 0.46);
    direction.subVectors(point, core);
    if (!direction.lengthSq()) continue;
    direction.normalize();
    point.copy(core).addScaledVector(direction, 0.04);
    position.setXYZ(i, point.x, point.y, point.z);
    normal.setXYZ(i, direction.x, direction.y, direction.z);
  }
  return geometry;
}

export function mountCell(canvas) {
  let renderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
  } catch {
    return null;
  }
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(34, 1, 0.1, 70);
  scene.background = new T.Color(0xc8d4dc);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.VSMShadowMap;
  const ambient = new T.HemisphereLight(0xf7fcff, 0x637482, 0.8);
  const sun = new T.DirectionalLight(0xfff2dd, 3.4);
  sun.position.set(-3.5, 8.5, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {
    left: -9,
    right: 9,
    top: 9,
    bottom: -9,
    near: 0.2,
    far: 35,
  });
  sun.shadow.bias = -0.00015;
  sun.shadow.radius = 3;
  sun.shadow.blurSamples = 4;
  sun.shadow.normalBias = 0.013;
  scene.add(ambient, sun);
  const fill = new T.DirectionalLight(0xb9d8ff, 1.7);
  fill.position.set(4, 5, -3);
  scene.add(fill);
  const renderTarget = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: 2,
  });
  const composer = new EffectComposer(renderer, renderTarget);
  const beauty = new RenderPass(scene, camera);
  composer.addPass(beauty);
  const occlusion = new SSAOPass(scene, camera, 1, 1, 8);
  occlusion.kernelRadius = 0.3;
  occlusion.minDistance = 0.001;
  occlusion.maxDistance = 0.12;
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), 0.14, 0.35, 1.1);
  const focus = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: occlusion.normalRenderTarget.depthTexture },
      cameraNear: { value: camera.near },
      cameraFar: { value: camera.far },
      focusDistance: { value: 4 },
      focusAmount: { value: 0 },
      resolution: { value: new T.Vector2(1, 1) },
    },
    vertexShader: `varying vec2 vUv;
      void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `
      #include <packing>
      uniform sampler2D tDiffuse,tDepth;
      uniform float cameraNear,cameraFar,focusDistance,focusAmount;
      uniform vec2 resolution;
      varying vec2 vUv;
      void main(){
        float depth=texture2D(tDepth,vUv).x;
        float distance=-perspectiveDepthToViewZ(depth,cameraNear,cameraFar);
        float blur=clamp((abs(distance-focusDistance)-0.75)*2.2,0.0,5.0)*focusAmount;
        vec2 pixel=blur/resolution;
        vec3 color=texture2D(tDiffuse,vUv).rgb*0.28;
        color+=texture2D(tDiffuse,vUv+vec2(pixel.x,0.0)).rgb*0.12;
        color+=texture2D(tDiffuse,vUv-vec2(pixel.x,0.0)).rgb*0.12;
        color+=texture2D(tDiffuse,vUv+vec2(0.0,pixel.y)).rgb*0.12;
        color+=texture2D(tDiffuse,vUv-vec2(0.0,pixel.y)).rgb*0.12;
        color+=texture2D(tDiffuse,vUv+pixel*0.71).rgb*0.06;
        color+=texture2D(tDiffuse,vUv-pixel*0.71).rgb*0.06;
        color+=texture2D(tDiffuse,vUv+vec2(pixel.x,-pixel.y)*0.71).rgb*0.06;
        color+=texture2D(tDiffuse,vUv+vec2(-pixel.x,pixel.y)*0.71).rgb*0.06;
        float edge=dot(vUv-0.5,vUv-0.5);
        gl_FragColor=vec4(color*(1.0-edge*0.17),1.0);
      }`,
  });
  // ShaderPass clones its input uniforms; depth must reference the live render target.
  focus.uniforms.tDepth.value = occlusion.normalRenderTarget.depthTexture;
  const output = new OutputPass();
  composer.addPass(occlusion);
  composer.addPass(bloom);
  composer.addPass(focus);
  composer.addPass(output);
  const boxGeo = new T.BoxGeometry(1, 1, 1),
    castGeo = castingGeometry(),
    cylGeo = new T.CylinderGeometry(0.5, 0.5, 1, 40);
  const cache = new Map(),
    batches = new Map(),
    unit = new T.Object3D(),
    textures = [];
  const metal = 0xb7c3d0,
    white = 0xe3e8eb,
    ink = 0x162731,
    graphite = 0x37434e,
    orange = 0xd59639;
  const v = (x, y, z) => new T.Vector3(x, y, z);
  function material(color) {
    if (!cache.has(color)) {
      const isMetal = color === metal || color === graphite;
      cache.set(
        color,
        new T.MeshPhysicalMaterial({
          color,
          roughness: isMetal ? 0.25 : 0.32,
          metalness: isMetal ? 0.92 : 0.08,
          clearcoat: isMetal ? 0.12 : 0.35,
          clearcoatRoughness: 0.22,
        }),
      );
    }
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
    const key = geometry.uuid + "-" + color;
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
  const cast = (x, y, z, w, h, d, color, parent) =>
    hardware(castGeo, color, v(x, y, z), v(w, h, d), null, parent);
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
    const image = document.createElement("canvas");
    image.width = w;
    image.height = h;
    draw(image.getContext("2d"), w, h);
    const map = new T.CanvasTexture(image);
    map.colorSpace = T.SRGBColorSpace;
    textures.push(map);
    return map;
  }
  // Linear HDR softboxes make the broad painted faces and machined steel reflect differently.
  const envWidth = 512,
    envHeight = 256;
  const radiance = new Float32Array(envWidth * envHeight * 4);
  for (let y = 0; y < envHeight; y++)
    for (let x = 0; x < envWidth; x++) {
      const u = x / envWidth,
        t = y / envHeight;
      const ceiling = Math.max(0, 1 - t * 1.8);
      const softbox =
        Math.exp(-Math.pow((t - 0.24) / 0.032, 8)) *
        Math.pow(Math.max(0, Math.cos(u * Math.PI * 10)), 18);
      const strip =
        Math.exp(-Math.pow((t - 0.42) / 0.016, 2)) *
        Math.pow(Math.max(0, Math.cos(u * Math.PI * 6 + 0.7)), 8);
      const index = (y * envWidth + x) * 4;
      radiance[index] = 0.15 + ceiling * 0.45 + softbox * 7 + strip * 1.3;
      radiance[index + 1] = 0.19 + ceiling * 0.48 + softbox * 7.3 + strip * 1.6;
      radiance[index + 2] = 0.24 + ceiling * 0.5 + softbox * 7.8 + strip * 1.9;
      radiance[index + 3] = 1;
    }
  const environment = new T.DataTexture(
    radiance,
    envWidth,
    envHeight,
    T.RGBAFormat,
    T.FloatType,
  );
  environment.mapping = T.EquirectangularReflectionMapping;
  environment.needsUpdate = true;
  textures.push(environment);
  scene.environment = environment;
  scene.environmentIntensity = 0.8;
  function plaque(text, x, y, z, width = 0.85) {
    const map = texture(
      (g, w, h) => {
        g.fillStyle = "#2a414b";
        g.fillRect(0, 0, w, h);
        g.fillStyle = "#9fe7d9";
        g.fillRect(0, 0, 14, h);
        g.fillStyle = "#f4f8f6";
        g.font = "bold 61px sans-serif";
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
      g.fillStyle = "#3f4a52";
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = "#c3cbd0";
      g.fillRect(5, 5, 246, 246);
      g.fillStyle = "#8c979e";
      g.fillRect(9, 9, 238, 238);
      for (let a = 15; a < 245; a += 10)
        for (let b = 15; b < 245; b += 10) {
          g.fillStyle = "#404c55";
          g.fillRect(a, b, 6, 7);
          g.fillStyle = "#bac3c8";
          g.fillRect(a, b + 6, 5, 1);
        }
      g.fillStyle = "#53626b";
      for (const a of [10, 241])
        for (const b of [10, 241]) g.fillRect(a, b, 3, 3);
    },
    256,
    256,
  );
  grating.wrapS = grating.wrapT = T.RepeatWrapping;
  grating.repeat.set(11, 8);
  grating.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const floor = new T.Mesh(
    new T.PlaneGeometry(13.4, 9.4),
    new T.MeshStandardMaterial({
      map: grating,
      roughness: 0.47,
      metalness: 0.4,
      bumpMap: grating,
      bumpScale: 0.006,
    }),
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
    for (let j = 0; j < 8; j++)
      box(x, 0.48 + j * 0.055, -3.423, 0.89, 0.019, 0.029, 0x87969c);
  }
  // Perforated return-air panels alternate with electrical service doors.
  for (const index of [1, 4, 7]) {
    const x = -4.8 + index * 1.35;
    cast(x, 1.77, -3.422, 0.92, 0.97, 0.035, graphite);
    for (let j = 0; j < 12; j++)
      box(x, 1.35 + j * 0.076, -3.391, 0.86, 0.037, 0.039, metal);
    plaque("FFU  /  0" + index, x, 2.49, -3.386, 0.55);
  }
  for (const x of [-4.7, -0.9, 2.9]) {
    cast(x, 3.52, -4.53, 3.15, 0.12, 0.12, graphite);
    box(x, 3.52, -4.45, 3.06, 0.052, 0.02, 0xf2faff);
  }
  for (let j = 0; j < 3; j++) {
    const y = 2.88 + j * 0.22;
    pipe(v(-6.35, y, 2.7), v(-6.35, y, -4.18), 0.065, metal);
    pipe(v(-6.35, y, -4.18), v(5.9, y, -4.18), 0.065, metal);
    for (const x of [-4, -1, 2, 5])
      pipe(v(x, y, -4.18), v(x + 0.1, y, -4.18), 0.094, graphite);
    pipe(v(-6.35, y, 2.7), v(-6.35, 0.22, 2.7), 0.062, metal);
  }
  for (const x of [-5.72, 5.58])
    box(x, 0.012, 0.65, 0.045, 0.02, 7.1, 0xe1b64e);
  box(-0.07, 0.012, 4.18, 11.35, 0.02, 0.045, 0xe1b64e);
  // Supply cabinet: filter fins, service joints and a pressure dial face the aisle.
  box(-5.68, 1.3, -1.45, 0.7, 2.58, 1.52, white);
  for (let j = 0; j < 14; j++)
    box(-5.32, 1.46 + j * 0.047, -1.42, 0.025, 0.018, 1.13, graphite);
  for (const z of [-2.84, -1.08, 0.69]) {
    box(-6.43, 2.95, z, 0.34, 0.1, 0.14, graphite);
    pipe(v(-6.34, 2.88, z), v(-5.72, 2.88, z), 0.065, metal);
    pipe(v(-5.72, 2.88, z), v(-5.72, 2.55, z), 0.065, metal);
  }
  // OHT carrier and sealed FOUP. Coordinates use the FOUP bottom as the origin.
  const oht = new T.Group(),
    foup = new T.Group(),
    door = new T.Group(),
    gripper = new T.Group();
  scene.add(oht, foup, gripper);
  foup.add(door);
  for (const z of [-1.82, -0.78]) {
    cast(0, 5.22, z, 13.2, 0.21, 0.16, metal);
    box(0, 5.09, z, 13.1, 0.055, 0.08, graphite);
    for (const x of [-5.6, -1.7, 2.2, 5.6])
      box(x, 5.68, z, 0.075, 0.8, 0.075, metal);
  }
  cast(0, 0, 0, 1.82, 0.62, 1.66, white, oht);
  cast(0, -0.27, 0, 1.55, 0.17, 1.5, graphite, oht);
  for (const x of [-0.65, 0.65]) {
    cast(x, 0.28, 0, 0.25, 0.24, 1.35, graphite, oht);
    for (const z of [-0.52, 0.52])
      cylinder(x, 0.36, z, 0.115, 0.06, metal, oht);
  }
  box(-0.65, -0.08, 0.843, 0.12, 0.055, 0.018, 0x2cbba0, oht);
  const logoMap = new T.TextureLoader().load(brandImageUrl, () => {
    if (width && height) draw();
  });
  logoMap.colorSpace = T.SRGBColorSpace;
  logoMap.anisotropy = 4;
  textures.push(logoMap);
  function brand(parent, x, y, z, w) {
    const badge = new T.Mesh(
      new T.PlaneGeometry(w, (w * 250) / 454),
      new T.MeshStandardMaterial({ map: logoMap, roughness: 0.4 }),
    );
    badge.position.set(x, y, z);
    parent.add(badge);
  }
  brand(oht, 0, 0, 0.838, 0.88);
  const straps = [];
  for (const x of [-0.58, 0.58])
    for (const z of [-1.76, -0.84]) {
      const strap = box(0, 0, 0, 0.035, 1, 0.022, graphite, new T.Group());
      scene.add(strap);
      straps.push({ mesh: strap, x, z });
    }
  cast(0, 0, 0, 1.42, 0.1, 1.17, metal, gripper);
  for (const x of [-0.3, 0.3])
    cast(x, -0.09, 0, 0.06, 0.2, 0.3, graphite, gripper);
  cast(0, 0.055, 0, 1.7, 0.11, 1.55, graphite, foup);
  cast(0, 1.14, 0, 1.7, 0.14, 1.55, 0xd7dde0, foup);
  cast(0, 1.26, 0, 0.55, 0.1, 0.49, graphite, foup);
  const shellMat = new T.MeshPhysicalMaterial({
    color: 0x8b6940,
    roughness: 0.2,
    metalness: 0.08,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: T.DoubleSide,
  });
  for (const [x, z, w, d] of [
    [-0.79, 0, 0.08, 1.47],
    [0.79, 0, 0.08, 1.47],
    [0, -0.73, 1.64, 0.08],
  ]) {
    const panel = new T.Mesh(castGeo, shellMat);
    panel.position.set(x, 0.59, z);
    panel.scale.set(w, 1.08, d);
    foup.add(panel);
  }
  for (let i = 0; i < 7; i++)
    for (const x of [-0.68, 0.68])
      box(x, 0.24 + i * 0.105, 0, 0.08, 0.02, 1.24, metal, foup);
  for (const x of [-0.84, 0.84])
    cast(x, 0.61, -0.05, 0.1, 0.67, 0.3, graphite, foup);
  cast(0, 0.59, 0.77, 1.58, 1.08, 0.12, graphite, door);
  cast(0, 0.59, 0.843, 1.3, 0.83, 0.03, 0xc6cfd0, door);
  for (const x of [-0.48, 0.48])
    cylinder(x, 0.57, 0.868, 0.055, 0.03, ink, door);
  // Load port nest, clamps and retractable door support.
  cast(-3, 0.57, -1.3, 2.15, 1.1, 1.85, white);
  box(-3, 1.16, -1.3, 2.28, 0.12, 1.98, graphite);
  box(-3, 0.6, -0.36, 1.98, 0.85, 0.04, 0xbdc8ca);
  plaque("FOUP / LOAD PORT", -3, 0.83, -0.322, 1.55);
  for (const x of [-3.78, -2.22]) cast(x, 1.27, -0.76, 0.12, 0.1, 0.27, metal);
  // Front enclosure is a deliberate cutaway to expose the internal transfer robot.
  for (const x of [-4.2, 2.47]) {
    cast(x, 2.03, 1.93, 0.085, 2.1, 0.085, metal);
    cast(x, 3.1, 0.55, 0.085, 0.085, 2.83, metal);
  }
  cast(-0.87, 3.1, 1.93, 6.76, 0.085, 0.085, metal);
  plaque("EFEM / CUTAWAY", -0.9, 3.1, 1.98, 1.48);
  // Metrology gantry and linear transfer bed.
  cast(1.13, 0.54, -0.22, 2.82, 1.07, 2.05, white);
  box(1.13, 1.12, -0.22, 2.92, 0.16, 2.18, graphite);
  plaque("METROLOGY  /  02", 0.5, 0.63, 0.852, 0.91);
  for (const x of [-0.04, 2.28]) {
    box(x, 2.12, -0.87, 0.24, 1.91, 0.33, white);
    box(x, 2.13, -0.68, 0.085, 1.68, 0.026, metal);
  }
  cast(1.12, 3.06, -0.84, 2.64, 0.32, 0.49, white);
  box(1.12, 3.04, -0.575, 2.28, 0.075, 0.035, graphite);
  // The camera carriage rides on the cross rail. A stepped objective and ring light
  // share its local origin with the sheet of light below the lens.
  const head = new T.Group();
  scene.add(head);
  cast(0, 2.94, -0.37, 0.64, 0.37, 0.86, metal, head);
  cast(0, 2.75, 0.01, 0.56, 0.31, 0.51, white, head);
  cast(0, 2.75, 0.276, 0.43, 0.18, 0.035, ink, head);
  for (const dx of [-0.15, -0.07, 0.01, 0.09])
    box(dx, 2.75, 0.298, 0.028, 0.095, 0.012, metal, head);
  cylinder(0, 2.55, 0.01, 0.207, 0.14, graphite, head);
  cylinder(0, 2.475, 0.01, 0.19, 0.04, metal, head);
  cylinder(0, 2.411, 0.01, 0.14, 0.105, ink, head);
  cylinder(0, 2.35, 0.01, 0.122, 0.023, 0x78d7ce, head);
  cylinder(0, 2.332, 0.01, 0.084, 0.018, 0x234a5b, head);
  for (const y of [2.96, 3.14])
    pipe(v(-0.08, y, -0.56), v(2.31, y, -0.56), 0.025, metal);
  // Clear side shields leave the front transfer path open.
  const shield = new T.MeshStandardMaterial({
    color: 0xa7d8df,
    metalness: 0.12,
    roughness: 0.19,
    transparent: true,
    opacity: 0.18,
    side: T.DoubleSide,
    depthWrite: false,
  });
  for (const x of [-0.12, 2.38]) {
    const pane = new T.Mesh(new T.BoxGeometry(0.034, 1.28, 0.96), shield);
    pane.position.set(x, 2.24, -0.43);
    scene.add(pane);
    for (const z of [-0.92, 0.06]) box(x, 2.24, z, 0.068, 1.31, 0.06, metal);
    for (const y of [1.595, 2.885])
      box(x, y, -0.43, 0.07, 0.052, 1.03, graphite);
  }
  // Black ceramic chuck, clamping points and the carrier's locating deck.
  cylinder(1.1, 1.221, 0.01, 0.54, 0.045, metal);
  cylinder(1.1, 1.251, 0.01, 0.49, 0.042, ink);
  cylinder(1.1, 1.278, 0.01, 0.405, 0.023, graphite);
  for (const dx of [-0.39, 0.39])
    for (const dz of [-0.3, 0.3])
      cylinder(1.1 + dx, 1.246, 0.01 + dz, 0.035, 0.029, metal);
  cast(3.98, 0.8, 0.03, 1.35, 1.6, 1.42, white);
  box(3.98, 1.64, 0.03, 1.46, 0.13, 1.5, graphite);
  plaque("PROCESS GATE", 3.98, 1.28, 0.757, 1.09);
  // Feet, modular access doors, fasteners, and rail bearings.
  for (const x of [-3.85, -2.15, 0.02, 2.22, 3.44, 4.52]) {
    for (const z of x < -2 ? [-1.74, -0.47] : [-0.74, 0.53])
      cylinder(x, 0.085, z, 0.115, 0.17, ink);
  }
  for (const x of [0.45, 1.78]) {
    box(x, 0.49, 0.82, 1.21, 0.79, 0.036, 0xc7cfd1);
    box(x + 0.39, 0.58, 0.848, 0.047, 0.23, 0.03, graphite);
    for (const dx of [-0.52, 0.52])
      for (const y of [0.2, 0.79])
        box(x + dx, y, 0.844, 0.033, 0.033, 0.012, graphite);
  }
  // Instrument HMI and tower light.
  box(2.71, 1.66, -0.94, 0.08, 1.15, 0.09, metal);
  box(2.71, 2.02, -0.94, 0.73, 0.52, 0.1, ink);
  box(2.71, 2.02, -0.879, 0.61, 0.4, 0.012, 0x41677c);
  for (let i = 0; i < 4; i++)
    box(
      2.65,
      2.12 - i * 0.066,
      -0.868,
      0.34 - i * 0.054,
      0.015,
      0.01,
      0x94d5d4,
    );
  cylinder(-0.18, 3.32, -0.84, 0.075, 0.3, graphite);
  const indicators = new T.Group();
  scene.add(indicators);
  const beacon = cylinder(
    -0.18,
    3.52,
    -0.84,
    0.082,
    0.15,
    0x35ba96,
    indicators,
  );
  cylinder(-0.18, 3.607, -0.84, 0.084, 0.026, ink);
  // Machine feet and local floor occlusion anchor the tooling in the room.
  const contactMap = texture(
    (g, w, h) => {
      const fade = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
      fade.addColorStop(0, "#11212b9c");
      fade.addColorStop(0.62, "#11212b52");
      fade.addColorStop(1, "#11212b00");
      g.fillStyle = fade;
      g.fillRect(0, 0, w, h);
    },
    128,
    128,
  );
  const shadow = new T.MeshBasicMaterial({
    map: contactMap,
    transparent: true,
    depthWrite: false,
  });
  for (const [x, z, w, d] of [
    [-1, 1.32, 2.15, 1.9],
    [-3, -1.29, 3.65, 3.15],
    [1.13, -0.2, 4.4, 3.4],
    [3.98, 0.03, 2.5, 2.35],
  ]) {
    const patch = new T.Mesh(new T.PlaneGeometry(w, d), shadow);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(x, 0.008, z);
    scene.add(patch);
  }
  // Horizontal SCARA arm. Both links meet at the inverse-kinematic elbow.
  const pivot = v(-1, 1.78, 1.32),
    arm = new T.Group();
  scene.add(arm);
  cylinder(pivot.x, 0.31, pivot.z, 0.63, 0.62, graphite);
  cylinder(pivot.x, 0.75, pivot.z, 0.47, 0.42, white);
  cylinder(pivot.x, 1.22, pivot.z, 0.26, 0.68, metal);
  cylinder(pivot.x, 1.63, pivot.z, 0.34, 0.26, white);
  for (const [y, r, h, col] of [
    [0.17, 0.65, 0.055, ink],
    [0.57, 0.641, 0.047, metal],
    [0.98, 0.34, 0.07, graphite],
    [1.51, 0.32, 0.05, graphite],
  ])
    cylinder(pivot.x, y, pivot.z, r, h, col);
  brand(scene, pivot.x, 0.78, pivot.z + 0.478, 0.57);
  function armLink(length, radius, color) {
    const link = new T.Group();
    cast(0, 0, 0, radius * 2, 0.17, length, color, link);
    for (const z of [-length / 2, length / 2])
      cylinder(0, 0, z, radius, 0.17, color, link);
    cast(0, 0.092, 0, radius * 1.14, 0.025, length * 0.72, graphite, link);
    arm.add(link);
    return link;
  }
  const reach = 1.57,
    linkA = armLink(reach, 0.166, white),
    linkB = armLink(reach, 0.135, metal);
  const elbow = new T.Group(),
    wrist = new T.Group(),
    fork = new T.Group();
  arm.add(elbow, wrist, fork);
  cylinder(0, 0.04, 0, 0.181, 0.26, graphite, elbow);
  cylinder(0, 0.177, 0, 0.145, 0.028, white, elbow);
  cylinder(0, 0.199, 0, 0.058, 0.019, metal, elbow);
  cylinder(0, 0, 0, 0.113, 0.18, ink, wrist);
  const quill = cylinder(0, 0, 0, 0.065, 1, metal, arm);
  cast(0, 0, 0.29, 0.45, 0.033, 0.1, graphite, fork);
  for (const dx of [-0.165, 0.165])
    cast(dx, 0, 0.065, 0.064, 0.029, 0.49, metal, fork);
  // Curved service hoses bend at the joints and terminate at threaded couplings.
  function hose(points, radius, color, parent = scene) {
    const path = new T.CatmullRomCurve3(points.map((p) => v(...p)));
    const mesh = new T.Mesh(
      new T.TubeGeometry(path, 40, radius, 10, false),
      material(color),
    );
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }
  hose(
    [
      [-1.23, 0.62, 1.5],
      [-1.48, 0.9, 1.6],
      [-1.43, 1.36, 1.6],
      [-1.12, 1.64, 1.46],
    ],
    0.043,
    ink,
  );
  for (const dx of [-0.05, 0.05]) {
    hose(
      [
        [2.2 + dx, 1.2, -0.95],
        [2.3 + dx, 2.85, -1.01],
        [1.9 + dx, 3.24, -0.98],
        [0.12 + dx, 3.23, -0.76],
      ],
      0.023,
      ink,
    );
  }
  // Radial machining marks, flange bolts and polished edges on the arm pedestal.
  const torusGeo = new T.TorusGeometry(1, 0.024, 12, 64);
  function ring(x, y, z, r, color, parent = scene) {
    const mesh = new T.Mesh(torusGeo, material(color));
    mesh.position.set(x, y, z);
    mesh.rotation.x = Math.PI / 2;
    mesh.scale.setScalar(r);
    parent.add(mesh);
    return mesh;
  }
  for (const [y, r] of [
    [0.1, 0.64],
    [0.26, 0.635],
    [0.52, 0.635],
    [0.68, 0.475],
    [0.93, 0.46],
    [1.56, 0.336],
  ])
    ring(pivot.x, y, pivot.z, r, metal);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    cylinder(
      pivot.x + 0.53 * Math.cos(angle),
      0.626,
      pivot.z + 0.53 * Math.sin(angle),
      0.028,
      0.022,
      metal,
    );
  }
  ring(0, 0.198, 0, 0.105, metal, elbow);
  // Concentric objective rings, a recessed optical element and tiny retaining screws.
  for (const [y, r] of [
    [2.61, 0.2],
    [2.575, 0.205],
    [2.525, 0.198],
    [2.485, 0.19],
    [2.44, 0.145],
    [2.37, 0.14],
  ])
    ring(0, y, 0.01, r, metal, head);
  const glassLens = new T.Mesh(
    new T.SphereGeometry(0.08, 40, 20),
    new T.MeshPhysicalMaterial({
      color: 0x164b64,
      metalness: 0.6,
      roughness: 0.08,
      clearcoat: 1,
      iridescence: 0.65,
      iridescenceIOR: 1.35,
    }),
  );
  glassLens.scale.set(1, 0.16, 1);
  glassLens.position.set(0, 2.319, 0.01);
  head.add(glassLens);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    cylinder(
      Math.cos(angle) * 0.17,
      2.622,
      0.01 + Math.sin(angle) * 0.17,
      0.012,
      0.01,
      metal,
      head,
    );
  }
  const lightMaterial = new T.MeshStandardMaterial({
    color: 0xe7f2ff,
    emissive: 0xd6e4ee,
    emissiveIntensity: 0.7,
  });
  const lamp = new T.Mesh(
    new T.TorusGeometry(0.111, 0.009, 12, 64),
    lightMaterial,
  );
  lamp.rotation.x = Math.PI / 2;
  lamp.position.set(0, 2.33, 0.01);
  head.add(lamp);
  const workLight = new T.PointLight(0xe7f2ff, 0.2, 1.5, 2);
  workLight.position.set(0, 2.22, 0.01);
  head.add(workLight);
  // Horizontal camera module with a copper heat sink and slotted rear casting.
  cast(0.29, 2.98, -0.3, 0.16, 0.28, 0.55, ink, head);
  for (let i = 0; i < 9; i++)
    box(0.38, 2.99, -0.53 + i * 0.055, 0.075, 0.24, 0.018, metal, head);
  for (const x of [-0.24, 0.24])
    for (const z of [-0.68, -0.08])
      cylinder(x, 3.132, z, 0.025, 0.025, graphite, head);
  // Work surface has concentric vacuum channels and radial registration marks.
  for (const radius of [0.31, 0.36, 0.435, 0.49])
    ring(1.1, 1.285, 0.01, radius, metal);
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    cylinder(
      1.1 + 0.47 * Math.cos(angle),
      1.296,
      0.01 + 0.47 * Math.sin(angle),
      0.016,
      0.012,
      ink,
    );
  }
  for (const x of [-0.02, 2.28]) {
    cast(x, 2.1, -0.87, 0.31, 1.85, 0.37, white);
    box(x, 2.16, -0.667, 0.13, 1.58, 0.022, graphite);
    for (let y = 1.53; y < 2.85; y += 0.22) {
      cylinder(x, y, -0.65, 0.018, 0.014, metal);
    }
  }
  // Enclosed base kickplate, lower vents, and stainless service hardware.
  for (const [x, w] of [
    [-3, 2.03],
    [1.13, 2.7],
    [3.98, 1.23],
  ]) {
    cast(x, 0.16, x < -2 ? -0.27 : 0.73, w, 0.13, 0.1, ink);
    box(x, 0.25, x < -2 ? -0.21 : 0.79, w * 0.97, 0.027, 0.04, metal);
    for (let i = 0; i < 10; i++)
      box(
        x - w * 0.38 + i * w * 0.083,
        0.32,
        x < -2 ? -0.151 : 0.849,
        w * 0.046,
        0.037,
        0.008,
        graphite,
      );
  }
  // Suspended supply plenums establish depth behind the inspection station.
  for (const x of [-3.9, 0.1, 4.1]) {
    cast(x, 3.58, -2.85, 3.35, 0.28, 0.96, white);
    for (let i = 0; i < 16; i++)
      box(x - 1.42 + i * 0.19, 3.427, -2.85, 0.06, 0.025, 0.83, graphite);
    for (const dx of [-1.3, 1.3])
      pipe(v(x + dx, 3.72, -3.1), v(x + dx, 3.95, -3.1), 0.025, metal);
    const lamp = new T.Mesh(
      new T.BoxGeometry(3.0, 0.032, 0.057),
      new T.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xd6eaff,
        emissiveIntensity: 2.8,
      }),
    );
    lamp.position.set(x, 3.44, -2.34);
    scene.add(lamp);
  }
  const chip = new T.Group();
  scene.add(chip);
  cylinder(0, 0, 0, 0.64, 0.016, 0x6f83a5, chip);
  const waferMap = texture(
    (g, w, h) => {
      g.fillStyle = "#1d2941";
      g.fillRect(0, 0, w, h);
      for (let y = 0; y < 12; y++)
        for (let x = 0; x < 12; x++) {
          const px = (x * w) / 12,
            py = (y * h) / 12;
          g.fillStyle = (x + y) % 3 === 0 ? "#647eaa" : "#374e77";
          g.fillRect(px + 2, py + 2, w / 12 - 4, h / 12 - 4);
          g.strokeStyle = "#a4acb9";
          g.lineWidth = 1;
          g.strokeRect(px + 6, py + 6, w / 12 - 12, h / 12 - 12);
          g.fillStyle = "#d8b77f";
          for (let k = 0; k < 4; k++) g.fillRect(px + 9 + k * 5, py + 9, 2, 8);
        }
    },
    768,
    768,
  );
  const face = new T.Mesh(
    new T.CircleGeometry(0.635, 96),
    new T.MeshPhysicalMaterial({
      map: waferMap,
      metalness: 0.85,
      roughness: 0.19,
      clearcoat: 0.85,
      iridescence: 0.6,
      iridescenceIOR: 1.4,
    }),
  );
  face.rotation.x = -Math.PI / 2;
  face.position.y = 0.009;
  chip.add(face);
  // A small edge notch and ROI identify the wafer and selected inspection site.
  box(0, 0.013, 0.631, 0.044, 0.005, 0.032, ink, chip);
  const roi = new T.LineSegments(
    new T.EdgesGeometry(new T.BoxGeometry(0.16, 0.002, 0.16)),
    new T.LineBasicMaterial({
      color: 0x83e0d1,
      transparent: true,
      opacity: 0.9,
    }),
  );
  roi.position.set(0, 0.018, 0);
  chip.add(roi);
  for (const { geometry, color, matrices } of batches.values()) {
    const mesh = new T.InstancedMesh(
      geometry,
      material(color),
      matrices.length,
    );
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  let shadowsDirty = true;
  let theta = 0.51,
    elevation = 0.42,
    zoom = 1,
    drag = null,
    viewAmount = 0,
    viewFrom = 0,
    viewDestination = 0,
    viewStarted = 0,
    phase = 1,
    runFrame = 0,
    started = 0,
    active = false;
  let duration = 2400,
    offset = 0;
  let kind = "read",
    first = true,
    committed = false,
    warning = false,
    width = 0,
    height = 0;
  const tag = canvas.parentElement.querySelector("[data-cell-tag]");
  const scope = canvas.parentElement.querySelector("[data-scope]");
  const ir = scope.querySelector("canvas");
  const irContext = ir.getContext("2d");
  let offsetUm = 0;
  let measurement = "",
    released = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  function cameraView() {
    if (!width || !height) return;
    camera.aspect = width / height;
    const target = v(-0.15, 2.35, -0.6).lerp(v(0.15, 1.95, 0.25), viewAmount);
    const span = T.MathUtils.lerp(
      Math.max(8.5, 15.2 / camera.aspect),
      Math.max(3.7, 6.9 / camera.aspect),
      viewAmount,
    );
    const distance =
      span / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)));
    camera.position
      .copy(target)
      .add(
        v(
          distance * Math.sin(theta) * Math.cos(elevation),
          distance * Math.sin(elevation),
          distance * Math.cos(theta) * Math.cos(elevation),
        ),
      );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    focus.uniforms.focusDistance.value = -v(1.1, 1.53, 0.01).applyMatrix4(
      camera.matrixWorldInverse,
    ).z;
    focus.uniforms.focusAmount.value = viewAmount;
    occlusion.ssaoMaterial.uniforms.cameraProjectionMatrix.value.copy(
      camera.projectionMatrix,
    );
    occlusion.ssaoMaterial.uniforms.cameraInverseProjectionMatrix.value.copy(
      camera.projectionMatrixInverse,
    );
  }
  function aim(link, a, b) {
    link.position.copy(a).lerp(b, 0.5);

    link.quaternion.setFromUnitVectors(
      v(0, 0, 1),
      b.clone().sub(a).normalize(),
    );
  }
  function draw() {
    if (canvas.parentElement.dataset.mode !== "cell") return;
    const ease = (t) => {
      t = Math.min(1, Math.max(0, t));
      return t * t * (3 - 2 * t);
    };
    const p = ease(phase);
    let ohtX = 3.8,
      foupY = 1.24,
      foupX = -3,
      gripY = 4.46,
      doorOpen = 1;
    if (kind === "transport") {
      ohtX = 5.6 - 8.6 * p;
      foupX = ohtX;
      foupY = 3.11;
      gripY = 4.46;
      doorOpen = 0;
    }
    if (kind === "dock") {
      const down = ease(phase / 0.5),
        up = ease((phase - 0.5) / 0.25),
        park = ease((phase - 0.75) / 0.25);
      foupY = 3.11 - 1.87 * down;
      ohtX = -3 + 6.8 * park;
      gripY = 4.46 - 1.87 * down + 1.87 * up;
      doorOpen = ease((phase - 0.73) / 0.27);
    }
    if (kind === "return") doorOpen = 1 - ease((phase - 0.86) / 0.14);
    if (kind === "collect") {
      ohtX = 3.8 - 6.8 * ease(phase / 0.3);
      gripY =
        4.46 -
        1.87 * ease((phase - 0.3) / 0.3) +
        1.87 * ease((phase - 0.6) / 0.4);
      foupY = 1.24 + 1.87 * ease((phase - 0.6) / 0.4);
      doorOpen = 0;
    }
    if (kind === "depart") {
      ohtX = -3 + 8.6 * p;
      foupX = ohtX;
      foupY = 3.11;
      gripY = 4.46;
      doorOpen = 0;
    }
    oht.position.set(ohtX, 4.9, -1.3);
    foup.position.set(foupX, foupY, -1.3);
    gripper.position.set(ohtX, gripY, -1.3);
    for (const { mesh, x, z } of straps) {
      mesh.position.set(ohtX + x, (4.58 + gripY) / 2, z);
      mesh.scale.y = Math.max(0.01, 4.58 - gripY);
    }
    door.position.set(
      0,
      -1.14 * ease((doorOpen - 0.25) / 0.75),
      0.18 * ease(doorOpen / 0.25),
    );
    let x = 1.1,
      z = 0.01,
      y = 1.311,
      wristX = -1.38,
      wristZ = 1.88,
      forkY = 1.25;
    const handling = kind === "extract" || kind === "return";
    if (["transport", "dock", "collect", "depart"].includes(kind)) {
      x = foupX;
      z = -1.3;
      y = foupY + 0.31;
    }
    if (handling) {
      // Reverse the same collision-clearing path to return to the original FOUP slot.
      const t = kind === "extract" ? phase : Math.max(0, 1 - phase / 0.86);
      const slide = ease(t / 0.24),
        swing = ease((t - 0.24) / 0.5),
        lower = ease((t - 0.74) / 0.1),
        retract = ease((t - 0.84) / 0.16);
      x = -3 + 4.1 * swing;
      z = -1.3 + 1.5 * slide - 0.19 * swing;
      y = 1.55 + 0.14 * Math.sin(Math.PI * swing) - 0.239 * lower;
      wristX = x * (1 - retract) - 1.38 * retract;
      wristZ = (z + 0.29) * (1 - retract) + 1.88 * retract;
      forkY = (y - 0.035) * (1 - retract) + 1.25 * retract;
    }
    chip.position.set(x, y, z);
    const lift = y - 1.311;
    const dx = wristX - pivot.x,
      dz = wristZ - pivot.z,
      dist = Math.hypot(dx, dz);
    const angle =
      Math.atan2(dz, dx) + Math.acos(Math.min(1, dist / (2 * reach)));
    const mid = v(
      pivot.x + reach * Math.cos(angle),
      pivot.y,
      pivot.z + reach * Math.sin(angle),
    );
    const tip = v(wristX, pivot.y - 0.13, wristZ);
    aim(linkA, pivot, mid);
    aim(linkB, mid.clone().add(v(0, -0.13, 0)), tip);
    elbow.position.copy(mid);
    wrist.position.copy(tip);
    fork.position.set(wristX, forkY, wristZ - 0.29);
    quill.position.set(wristX, (tip.y + fork.position.y) / 2, wristZ);
    quill.scale.y = tip.y - fork.position.y;
    const scanning = kind === "scan" || kind === "revision";
    roi.visible = ![
      "transport",
      "dock",
      "extract",
      "return",
      "collect",
      "depart",
    ].includes(kind);
    head.position.x = 1.1 + (scanning ? 0.31 * Math.sin(p * Math.PI * 2) : 0);
    camera.updateMatrixWorld();
    const loc = v(x, 1.75 + lift, z).project(camera);
    tag.style.left =
      Math.max(8, Math.min(width - 148, ((loc.x + 1) * width) / 2 + 12)) + "px";
    tag.style.top =
      Math.max(43, Math.min(height - 52, ((1 - loc.y) * height) / 2 - 35)) +
      "px";
    tag.textContent = ["transport", "dock", "collect", "depart"].includes(kind)
      ? "FOUP · LOT HBM"
      : measurement;
    tag.dataset.warn = String(warning);
    renderer.setViewport(0, 0, width, height);
    renderer.shadowMap.needsUpdate = shadowsDirty || (active && phase < 1);
    shadowsDirty = false;
    composer.render();
    scope.hidden =
      width < 550 ||
      !roi.visible ||
      canvas.parentElement.dataset.mode !== "cell";
    if (!scope.hidden) {
      const g = irContext,
        w = ir.width,
        h = ir.height;
      const bg = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
      bg.addColorStop(0, "#646b70");
      bg.addColorStop(1, "#171d24");
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      const delta = offsetUm * 5;
      for (const [shift, color] of [
        [0, "#e3ebef"],
        [delta, "#a8b4bc"],
      ]) {
        g.strokeStyle = color;
        g.lineWidth = 3;
        g.strokeRect(w / 2 - 32 + shift, h / 2 - 24, 64, 48);
        for (const sign of [-1, 1]) {
          g.beginPath();
          g.moveTo(w / 2 + sign * 55 + shift, h / 2 - 12);
          g.lineTo(w / 2 + sign * 55 + shift, h / 2 + 12);
          g.stroke();
        }
      }
      g.strokeStyle = warning ? "#ffbd79" : "#85dcca";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(w / 2, 30);
      g.lineTo(w / 2, h - 14);
      g.moveTo(20, h / 2);
      g.lineTo(w - 20, h / 2);
      g.stroke();
      g.fillStyle = "#d5e7eb";
      g.font = "11px monospace";
      g.fillText(measurement, 10, h - 8);
      if (scanning) {
        g.fillStyle = "#b3e7e533";
        g.fillRect(8 + p * (w - 16), 25, 2, h - 40);
      }
    }
  }

  function frame(t) {
    if (active) phase = Math.min(1, (t - started + offset) / duration);
    const progress = Math.min(1, Math.max(0, (t - viewStarted) / 800));
    const ease = progress * progress * (3 - 2 * progress);
    viewAmount = T.MathUtils.lerp(viewFrom, viewDestination, ease);
    cameraView();
    draw();
    if ((active && phase < 1) || progress < 1)
      runFrame = requestAnimationFrame(frame);
  }
  const resize = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    cameraView();
    composer.setSize(width, height);
    const pixelRatio = renderer.getPixelRatio();
    occlusion.setSize(
      Math.ceil((width * pixelRatio) / 2),
      Math.ceil((height * pixelRatio) / 2),
    );
    focus.uniforms.resolution.value.set(
      width * renderer.getPixelRatio(),
      height * renderer.getPixelRatio(),
    );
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
  const zoomButton = canvas.parentElement.querySelector("[data-cell-zoom]");
  zoomButton.onclick = () => {
    zoom = zoom === 1 ? 1.45 : 1;
    viewFrom = viewAmount;
    viewDestination = zoom > 1 ? 1 : 0;
    viewStarted = performance.now();
    cancelAnimationFrame(runFrame);
    if (reduced.matches) viewAmount = viewDestination;
    else runFrame = requestAnimationFrame(frame);
    zoomButton.textContent = zoom > 1 ? "전경으로" : "장비 확대";
    zoomButton.setAttribute("aria-pressed", String(zoom > 1));
    cameraView();
    draw();
  };
  return {
    update(event, sheet, isFirst, playing, sample = "D3", elapsed = 0) {
      cancelAnimationFrame(runFrame);
      kind = event.kind;
      duration = event.duration || 2400;
      offset = elapsed;
      shadowsDirty = true;
      first = isFirst;
      warning = !!sheet?.reasons?.length;
      beacon.material = material(warning ? orange : 0x35ba96);
      committed = kind === "commit" || event.release_state === "RELEASED";
      released = committed;
      const row = sheet?.rows?.[sample];
      offsetUm = row?.offset_um || 0;
      measurement = sheet
        ? sample + " · " + (row ? row.offset_um + " µm" : "미도착")
        : "IR 검사 · 측정 대기";
      active =
        playing &&
        !reduced.matches &&
        [
          "transport",
          "dock",
          "extract",
          "scan",
          "revision",
          "return",
          "collect",
          "depart",
        ].includes(kind);
      phase = active ? Math.min(1, elapsed / duration) : 1;
      started = performance.now();
      if (width && height) draw();
      if (active || Math.abs(viewAmount - viewDestination) > 0.001)
        runFrame = requestAnimationFrame(frame);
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
      occlusion.dispose();
      bloom.dispose();
      focus.dispose();
      output.dispose();
      composer.dispose();
      cache.forEach((m) => m.dispose());
      sun.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
