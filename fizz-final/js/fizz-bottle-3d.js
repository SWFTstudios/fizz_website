/**
 * Fizz Bottle 3D viewer (bottle-3d.html).
 *
 *  - Loads models/fizz-bottle.glb (converted from the product FBX in Blender, see scripts/blender/)
 *  - Drag to rotate, scroll / pinch to zoom, double-click to reset the view
 *  - Three live colorways (Stone, Onyx, Pacific)
 *  - The real mechanism, as in the bottle page's "Push to fizz" sequence:
 *      push button  -> CO₂ releases and the water carbonates
 *      lid          -> twists off with the canister housing attached
 *      housing      -> untwists from the lid to reveal the CO₂ canister (links to the canister page)
 *  - Water with a level that stays flat as the bottle tilts, a sip and a refill
 *  - Environments: studio, or real outdoor HDRIs (Poly Haven, CC0) projected onto the ground
 *
 * Node / material names come from scripts/blender/fbx_to_web.py:
 *   nodes:     Body (base), Shell, Liquid, Lid, Button, Housing, Canister
 *   materials: Color_Matte, Color_Gloss, Spout, Accent, Clear, Liquid, Canister, Canister_Label, Brass
 */
// three.js r170, self-hosted (no CDN, no import map needed)
import * as THREE from './vendor/three/three.module.min.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { RGBELoader } from './vendor/three/RGBELoader.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';

// Fetch "<url>.gz" and gunzip it in the browser (static hosting doesn't compress .glb/.hdr),
// handing back a blob: URL. Falls back to the plain file where DecompressionStream is missing.
async function gzUrl(url) {
  if (typeof DecompressionStream === 'undefined') return url;
  try {
    const res = await fetch(url + '.gz');
    if (!res.ok) return url;
    const buf = new Uint8Array(await res.arrayBuffer());
    let out = buf;
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      // not already decoded by the server
      const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
      out = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return URL.createObjectURL(new Blob([out]));
  } catch (e) {
    return url;
  }
}

// Colors sampled from the lifestyle photography
const COLORWAYS = {
  stone: { label: 'Stone', matte: '#d2cdc3', gloss: '#dad6cd', spout: '#e2ded6' },
  onyx: { label: 'Onyx', matte: '#141619', gloss: '#1a1c20', spout: '#202328' },
  pacific: { label: 'Pacific', matte: '#2a33b6', gloss: '#2f3ac4', spout: '#3843cc' },
};

// Poly Haven HDRIs (CC0). sun = direction of the brightest point, used for the shadow light.
const ENVIRONMENTS = {
  studio: { label: 'Studio' },
  beach: { label: 'Beach', file: 'env/beach-1k.hdr', sun: [-0.929, 0.144, -0.342], intensity: 2.2, exposure: 0.9 },
  park: { label: 'Park', file: 'env/park-1k.hdr', sun: [0.627, 0.046, 0.778], intensity: 2.6, exposure: 0.85 },
  city: { label: 'City', file: 'env/city-1k.hdr', sun: [0.71, 0.479, 0.516], intensity: 2.6, exposure: 0.85 },
  sunset: { label: 'Golden hour', file: 'env/sunset-1k.hdr', sun: [0.807, 0.058, 0.587], intensity: 1.8, exposure: 0.95, warm: true },
};

const CAPTIONS = {
  lidOff: 'Twist the lid off. The CO₂ housing comes out with it. Click any part to examine it.',
  housingOff: 'Untwist the housing from the lid to reach the CO₂ canister.',
  housingOn: 'Twist the housing back on.',
  lidOn: 'Twist the lid back onto the bottle.',
  push: 'Push the button. CO₂ carbonates the water in seconds.',
  needLid: 'Put the lid back on to fizz.',
};

const root = document.querySelector('[data-fizz-3d]');
if (root) init(root);

function init(root) {
  const stage = root.querySelector('[data-fizz-3d-stage]');
  const status = root.querySelector('[data-fizz-3d-status]');
  const caption = root.querySelector('[data-fizz-3d-caption]');
  const card = root.querySelector('[data-fizz-3d-card]');
  const colorLabel = root.querySelector('[data-fizz-3d-color]');
  const swatches = Array.from(root.querySelectorAll('[data-fizz-3d-swatch]'));
  const envButtons = Array.from(root.querySelectorAll('[data-fizz-3d-env]'));
  const hotspots = Array.from(root.querySelectorAll('[data-fizz-3d-hotspot]'));
  const levelMeter = root.querySelector('[data-fizz-3d-level]');
  const cartLink = root.querySelector('[data-fizz-3d-buy]');
  const btn = (name) => root.querySelector('[data-fizz-3d-action="' + name + '"]');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const params = new URLSearchParams(location.search);
  let colorKey = COLORWAYS[(params.get('color') || '').toLowerCase()] ? params.get('color').toLowerCase() : 'stone';
  let envKey = ENVIRONMENTS[(params.get('env') || '').toLowerCase()] ? params.get('env').toLowerCase() : 'studio';

  /* ---------- renderer / scene ---------- */
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (err) {
    root.classList.add('is-fallback');
    setStatus('3D is not supported on this device.');
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.localClippingEnabled = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of the Fizz Bottle. Drag to rotate, scroll or pinch to zoom, click a part to use it.');
  renderer.domElement.setAttribute('role', 'img');

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studioEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  // Studio backdrop painted into the scene (same look as the stage CSS) so the water has something to refract
  const studioBg = (() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const g = c.getContext('2d');
    const lin = g.createLinearGradient(0, 0, 0, 512);
    lin.addColorStop(0, '#12222a');
    lin.addColorStop(1, '#070e12');
    g.fillStyle = lin;
    g.fillRect(0, 0, 512, 512);
    const rad = g.createRadialGradient(256, 300, 0, 256, 300, 300);
    rad.addColorStop(0, 'rgba(95,216,255,0.16)');
    rad.addColorStop(0.45, 'rgba(23,96,122,0.10)');
    rad.addColorStop(1, 'rgba(7,14,18,0)');
    g.fillStyle = rad;
    g.fillRect(0, 0, 512, 512);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  scene.background = studioBg;
  scene.environment = studioEnv;
  scene.environmentIntensity = 0.65;

  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(0.6, 1.2, 0.9);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.1;
  key.shadow.camera.far = 4;
  key.shadow.camera.left = key.shadow.camera.bottom = -0.35;
  key.shadow.camera.right = key.shadow.camera.top = 0.35;
  key.shadow.bias = -0.0004;
  key.shadow.radius = 4;
  scene.add(key);
  scene.add(key.target);
  const rim = new THREE.DirectionalLight(0xc4e3fd, 1.2);
  rim.position.set(-0.8, 0.6, -0.9);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 40);
  const HOME = new THREE.Vector3(0.36, 0.26, 0.62);
  const BASE_TARGET_Y = 0.145;
  camera.position.copy(HOME);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, BASE_TARGET_Y, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 0.28;
  controls.maxDistance = 1.4;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = Math.PI / 2 - 0.02; // stay above the ground
  controls.autoRotate = !reduceMotion;
  controls.autoRotateSpeed = 1.2;
  controls.update();
  controls.addEventListener('start', () => setSpin(false));
  renderer.domElement.addEventListener('dblclick', resetView);

  // Ground: soft blob in the studio, real shadows outdoors
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.34),
    new THREE.MeshBasicMaterial({ map: radialTexture(), transparent: true, depthWrite: false, opacity: 0.8 })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.0005;
  scene.add(blob);
  const shadowGround = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.ShadowMaterial({ opacity: 0.45 }));
  shadowGround.rotation.x = -Math.PI / 2;
  shadowGround.position.y = 0.0008;
  shadowGround.receiveShadow = true;
  shadowGround.visible = false;
  scene.add(shadowGround);

  // The bottle sits in a pivot so the sip can tilt it from mid-height
  const pivot = new THREE.Group();
  pivot.position.set(0, 0.15, 0);
  scene.add(pivot);
  const bottle = new THREE.Group();
  bottle.position.set(0, -0.15, 0);
  pivot.add(bottle);
  const lidRig = new THREE.Group(); // lid + button + housing + canister, turns about the bottle axis
  const housingRig = new THREE.Group(); // housing, untwists from the lid about the canister axis
  bottle.add(lidRig);

  /* ---------- materials ---------- */
  const mats = {
    matte: new THREE.MeshPhysicalMaterial({ roughness: 0.5, metalness: 0, specularIntensity: 0.55, sheen: 0.3, sheenRoughness: 0.8 }),
    gloss: new THREE.MeshPhysicalMaterial({ roughness: 0.22, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.15 }),
    spout: new THREE.MeshPhysicalMaterial({ roughness: 0.32, metalness: 0, clearcoat: 0.3 }),
    accent: new THREE.MeshStandardMaterial({ color: '#c9ccce', roughness: 0.55 }),
    canister: new THREE.MeshPhysicalMaterial({ color: '#2b2d31', roughness: 0.32, metalness: 0.7, clearcoat: 0.4 }),
    label: new THREE.MeshPhysicalMaterial({ color: '#3a3d42', roughness: 0.45, metalness: 0.4 }),
    brass: new THREE.MeshStandardMaterial({ color: '#c9a35b', roughness: 0.28, metalness: 1 }),
    clear: new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      roughness: 0.02,
      metalness: 0,
      transparent: true,
      opacity: 0.07,
      specularIntensity: 1,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  };
  const levelPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.2);
  // Water: real refraction (transmission, IOR 1.333) with a faint blue-green body colour, like the photos
  const waterProps = {
    color: '#ffffff',
    roughness: 0.02,
    metalness: 0,
    transmission: 1,
    ior: 1.333,
    thickness: 0.11,
    attenuationColor: '#b9e2ea',
    attenuationDistance: 0.22,
    specularIntensity: 1,
    envMapIntensity: 1.8,
  };
  // depthWrite off so bubbles inside the water are not hidden behind its front face
  const liquidMat = new THREE.MeshPhysicalMaterial({ ...waterProps, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: [levelPlane] });

  // Water surface: a rippling disc with a bright meniscus ring where it meets the wall
  const surfGeo = new THREE.CircleGeometry(1, 72, 0, Math.PI * 2);
  {
    // add rings of vertices so the surface can ripple
    const rings = 10, segs = 72, verts = [], idx = [];
    verts.push(0, 0, 0);
    for (let r = 1; r <= rings; r++) for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      verts.push(Math.cos(a) * (r / rings), 0, Math.sin(a) * (r / rings));
    }
    for (let k = 0; k < segs; k++) idx.push(0, 1 + ((k + 1) % segs), 1 + k);
    for (let r = 1; r < rings; r++) for (let k = 0; k < segs; k++) {
      const a = 1 + (r - 1) * segs + k, b = 1 + (r - 1) * segs + ((k + 1) % segs);
      const c = a + segs, d = b + segs;
      idx.push(a, b, d, a, d, c);
    }
    surfGeo.setIndex(idx);
    surfGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    surfGeo.deleteAttribute('uv');
    surfGeo.computeVertexNormals();
  }
  const surfBase = surfGeo.attributes.position.array.slice();
  const surface = new THREE.Mesh(surfGeo, new THREE.MeshPhysicalMaterial({ ...waterProps, thickness: 0.012, side: THREE.DoubleSide, depthWrite: false }));
  surface.visible = false;
  const meniscus = new THREE.Mesh(
    new THREE.RingGeometry(0.955, 1.0, 72, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  meniscus.position.y = 0.0006;
  meniscus.renderOrder = 3;
  surface.add(meniscus);
  let liqCenter = new THREE.Vector2();
  let liqProfile = null; // inner wall radius per 2 mm of height

  /* ---------- CO2 canister: brushed aluminium with the black FIZZ wrap, like the lifestyle photos ---------- */
  function dressCanister(node) {
    if (!node) return;
    const meshes = [];
    node.traverse((o) => o.isMesh && o.material && (o.material === mats.canister || o.material === mats.label) && meshes.push(o));
    if (!meshes.length) return;
    // shared cylindrical mapping over the whole canister height
    const box = new THREE.Box3();
    meshes.forEach((m) => {
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox);
    });
    const c = box.getCenter(new THREE.Vector3());
    const h = box.max.y - box.min.y || 1;
    const v3 = new THREE.Vector3();
    meshes.forEach((m) => {
      const pos = m.geometry.attributes.position;
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        v3.fromBufferAttribute(pos, i);
        uv[i * 2] = 0.5 - Math.atan2(v3.z - c.z, v3.x - c.x) / (Math.PI * 2);
        uv[i * 2 + 1] = (v3.y - box.min.y) / h;
      }
      m.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    });
    const W = 2048, H = 1024;
    const col = document.createElement('canvas');
    col.width = W;
    col.height = H;
    const g = col.getContext('2d');
    const rm = document.createElement('canvas'); // roughness (G) and metalness (B)
    rm.width = W;
    rm.height = H;
    const r = rm.getContext('2d');
    // v = 0 is the valve/neck end. The black wrap covers the body from the base (v 0.97) to the shoulder (v 0.3).
    // canvas y runs top-down, so the base is near the top of the canvas
    const top = H * (1 - 0.97), bot = H * (1 - 0.3);
    g.fillStyle = '#b8bcc1'; // aluminium
    g.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 2) {
      g.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.05).toFixed(3) + ')';
      g.fillRect(0, y, W, 1);
    }
    g.fillStyle = '#161718';
    g.fillRect(0, top, W, bot - top);
    r.fillStyle = 'rgb(0,90,255)';
    r.fillRect(0, 0, W, H);
    r.fillStyle = 'rgb(0,120,40)';
    r.fillRect(0, top, W, bot - top);
    const texC = new THREE.CanvasTexture(col);
    texC.colorSpace = THREE.SRGBColorSpace;
    texC.anisotropy = 8;
    const texR = new THREE.CanvasTexture(rm);
    const drawPanel = (cx, logo) => {
      // reads from the base toward the valve, like the real can
      const lh = (bot - top) * 0.8;
      g.save();
      g.translate(cx, top + (bot - top) * 0.1);
      g.rotate(Math.PI / 2);
      if (logo) {
        const lhh = (lh * logo.height) / logo.width;
        g.drawImage(logo, 0, -lhh * 0.5 - 60, lh, lhh);
      }
      g.fillStyle = '#e9e9e9';
      g.font = '500 44px system-ui, -apple-system, Segoe UI, sans-serif';
      const lhh2 = logo ? (lh * logo.height) / logo.width : 340;
      g.fillText('C A N I S T E R', 0, lhh2 * 0.5 + 2);
      g.font = '600 56px system-ui, -apple-system, Segoe UI, sans-serif';
      g.fillText('CO₂', lh * 0.66, lhh2 * 0.5 + 8);
      g.font = '500 24px system-ui, -apple-system, Segoe UI, sans-serif';
      g.fillText('CAPACITY  1.3 oz / 37g', lh * 0.5, -lhh2 * 0.5 - 90);
      g.restore();
    };
    const logo = new Image();
    logo.onload = () => {
      drawPanel(W * 0.25, logo);
      drawPanel(W * 0.75, logo);
      texC.needsUpdate = true;
    };
    logo.src = 'images/6a95cc626fc041500f5d0fd4_Fizz_Logo-p-500.webp';
    const mat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: texC,
      roughnessMap: texR,
      metalnessMap: texR,
      roughness: 1,
      metalness: 1,
      clearcoat: 0.25,
      clearcoatRoughness: 0.3,
    });
    meshes.forEach((m) => {
      m.material = mat;
      m.castShadow = true;
    });
  }

  /* ---------- liquid ---------- */
  let liqMin = 0.005;
  let liqMax = 0.2;
  let fill = 0.85;
  let fillTarget = fill;

  /* ---------- bubbles ---------- */
  // Bubbles in water reflect like tiny mirrors (total internal reflection): silvery rims, bright highlight
  const bubbleMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.08,
    metalness: 1,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    clippingPlanes: [levelPlane],
    envMapIntensity: 1.6,
    emissive: '#dff3ff',
    emissiveIntensity: 0.12,
  });
  const MAX_BUBBLES = reduceMotion ? 90 : 240;
  const bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), bubbleMat, MAX_BUBBLES);
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.renderOrder = 2;
  bubbles.frustumCulled = false;
  bubbles.count = 0;
  bottle.add(bubbles);
  let cling = null; // bubbles stuck to the inside walls, like the photos
  let insidePoints = [];
  const B = [];
  let fizz = 0.06;
  let fizzTarget = 0.06;

  // CO2 jet: when the button is pressed, gas blasts out of the bottom of the housing and churns the water
  const JET_MAX = reduceMotion ? 260 : 1400;
  const jet = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), bubbleMat, JET_MAX);
  jet.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  jet.renderOrder = 2;
  jet.frustumCulled = false;
  jet.count = 0;
  bottle.add(jet);
  const J = []; // live jet bubbles
  let jetRate = 0; // bubbles per second being injected
  let jetY = 0.08; // bottom of the housing, bottle space (set on load)
  let jetAcc = 0;
  let ySurfPrev = 0.2;
  let jetX0 = -0.013, jetZ0 = 0;

  // Slosh: the surface is a damped spring (slopes sx, sz) kicked by the jet, the lid and the bottle turning
  const slosh = { sx: 0, sz: 0, vx: 0, vz: 0, boil: 0, ring: 0 };
  let lastAz = null, lastAzVel = 0, lastPol = null, lastPolVel = 0, lastLid = 0;
  const sloshEq = { x: 0, z: 0 };
  // Shake: hold and drag back and forth fast
  const jig = { x: 0, y: 0, vx: 0, vy: 0 };
  const shake = { e: 0, ix: 0, iy: 0, lx: null, ly: null, lt: 0, vx: 0, vy: 0 };
  function kick(ax, az) {
    slosh.vx += ax;
    slosh.vz += az;
  }

  /* ---------- sip droplets ---------- */
  const MAX_DROPS = 70;
  const drops = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    new THREE.MeshPhysicalMaterial({ color: '#d7efff', roughness: 0, transparent: true, opacity: 0.7, depthWrite: false }),
    MAX_DROPS
  );
  drops.frustumCulled = false;
  drops.count = 0;
  drops.renderOrder = 3;
  scene.add(drops);
  const D = [];

  const dummy = new THREE.Object3D();
  const tmpV = new THREE.Vector3();
  const spoutLocal = new THREE.Vector3(0.03, 0.288, 0);

  /* ---------- parts / anchors ---------- */
  const parts = {}; // name -> Object3D
  const anchors = {}; // hotspot name -> { obj, local: Vector3, normal?: Vector3 }
  let canisterAxis = new THREE.Vector3(-0.013, 0, 0);
  const state = { lid: 0, housing: 0, button: 0 };
  let busy = false;
  let buttonBaseY = 0;
  const lidFrame = { min: 0 }; // camera distance to hold while the lid lifts
  let frameActive = false;

  /* ---------- load ---------- */
  setStatus('Loading 3D bottle…');
  const modelUrl = root.getAttribute('data-model') || 'models/fizz-bottle.glb';
  gzUrl(modelUrl).then((url) => new GLTFLoader().load(
    url,
    (gltf) => {
      const model = gltf.scene;
      model.updateMatrixWorld(true);
      model.traverse((o) => {
        if (!o.isMesh) return;
        const name = (o.material && o.material.name) || '';
        const m = {
          Color_Matte: mats.matte,
          Color_Gloss: mats.gloss,
          Spout: mats.spout,
          Accent: mats.accent,
          Canister: mats.canister,
          Canister_Label: mats.label,
          Brass: mats.brass,
        }[name];
        if (m) {
          o.material = m;
          o.castShadow = true;
        } else if (name === 'Clear') {
          o.material = mats.clear;
          o.renderOrder = 4;
        } else if (name === 'Liquid') {
          o.material = liquidMat;
          o.renderOrder = 1;
          prepareLiquid(o);
        }
      });
      bottle.add(model);
      ['Body', 'Shell', 'Liquid', 'Lid', 'Button', 'Housing', 'Canister'].forEach((n) => (parts[n] = model.getObjectByName(n)));
      dressCanister(parts.Canister);

      // Canister axis: the housing and canister turn about it
      const cb = new THREE.Box3().setFromObject(parts.Canister);
      const cc = cb.getCenter(new THREE.Vector3());
      canisterAxis = new THREE.Vector3(cc.x, 0, cc.z);
      housingRig.position.copy(canisterAxis);
      lidRig.add(housingRig);
      // Re-parent, keeping world transforms: Lid + Button + Canister in lidRig, Housing in housingRig
      ['Lid', 'Button', 'Canister'].forEach((n) => parts[n] && lidRig.attach(parts[n]));
      parts.Housing && housingRig.attach(parts.Housing);
      if (parts.Housing) {
        const hb = new THREE.Box3().setFromObject(parts.Housing);
        const bw = bottle.getWorldPosition(new THREE.Vector3());
        jetY = hb.min.y - bw.y + 0.004;
        jetX0 = canisterAxis.x;
        jetZ0 = canisterAxis.z;
      }
      buttonBaseY = parts.Button ? parts.Button.position.y : 0;

      // Hotspot anchors (local to the part they follow)
      const bb = new THREE.Box3().setFromObject(parts.Button);
      anchors.button = { obj: lidRig, local: new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.max.y + 0.002, (bb.min.z + bb.max.z) / 2) };
      anchors.lid = { obj: lidRig, local: new THREE.Vector3(0.0, 0.252, 0.05), normal: new THREE.Vector3(0, 0, 1) };
      anchors.housing = { obj: housingRig, local: new THREE.Vector3(0, 0.13, 0.02), normal: new THREE.Vector3(0, 0, 1) };
      anchors.canister = { obj: lidRig, local: new THREE.Vector3(cc.x, cc.y - 0.02, cc.z + 0.017), normal: new THREE.Vector3(0, 0, 1) };

      applyColor(colorKey, true);
      setEnv(envKey);
      root.classList.remove('is-fallback');
      root.classList.add('is-ready');
      setStatus('');
      resize();
      syncButtons();
    },
    (e) => {
      if (e.total) setStatus('Loading 3D bottle… ' + Math.round((e.loaded / e.total) * 100) + '%');
    },
    () => {
      root.classList.add('is-fallback');
      setStatus('The 3D bottle could not load. Please refresh to try again.');
    }
  ));

  function prepareLiquid(mesh) {
    // gltf.scene is not in our graph yet, so matrixWorld is bottle space
    const geo = mesh.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    liqMin = bb.min.y;
    liqMax = bb.max.y + 0.03; // the modelled water stops below the shoulder; allow filling to it

    // Inner wall radius by height, for the surface disc
    {
      const pa = geo.attributes.position, v = new THREE.Vector3();
      liqCenter.set((bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2);
      const bins = Math.ceil((liqMax - liqMin) / 0.002) + 2;
      liqProfile = new Float32Array(bins);
      for (let i = 0; i < pa.count; i++) {
        v.fromBufferAttribute(pa, i).applyMatrix4(mesh.matrixWorld);
        const bi = Math.max(0, Math.min(bins - 1, Math.round((v.y - liqMin) / 0.002)));
        const r = Math.hypot(v.x - liqCenter.x, v.z - liqCenter.y);
        if (r > liqProfile[bi]) liqProfile[bi] = r;
      }
      // fill gaps (bins with no vertices) and carry the top radius up to the shoulder
      let last = 0;
      for (let i = 0; i < bins; i++) {
        if (liqProfile[i] < 0.005) liqProfile[i] = last;
        else last = liqProfile[i];
      }
      bottle.add(surface);
    }

    // Random points inside the water, for rising bubbles
    const ray = new THREE.Raycaster();
    const testMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    testMesh.matrixAutoUpdate = false;
    testMesh.matrix.copy(mesh.matrixWorld);
    testMesh.matrixWorld.copy(mesh.matrixWorld);
    const size = bb.getSize(new THREE.Vector3());
    const dir = new THREE.Vector3(1, 0.0001, 0.0002).normalize();
    for (let i = 0; i < 1400 && insidePoints.length < 420; i++) {
      const p = new THREE.Vector3(bb.min.x + Math.random() * size.x, bb.min.y + 0.004 + Math.random() * (size.y - 0.01), bb.min.z + Math.random() * size.z);
      ray.set(p, dir);
      if (ray.intersectObject(testMesh, false).length % 2 === 1) insidePoints.push(p);
    }
    for (let i = 0; i < MAX_BUBBLES; i++) B.push(spawnBubble({}, true));

    // Bubbles clinging to the walls and the housing: sample the water's surface, area-weighted
    const pos = geo.attributes.position;
    const idx = geo.index;
    const tri = [];
    let total = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    const triCount = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);
      n.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b));
      const area = n.length() / 2;
      n.normalize();
      if (Math.abs(n.y) > 0.5 || area === 0) continue;
      total += area;
      tri.push({ a: a.clone(), b: b.clone(), c: c.clone(), n: n.clone(), cum: total });
    }
    const COUNT = reduceMotion ? 350 : 1000;
    cling = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), bubbleMat, COUNT);
    cling.renderOrder = 2;
    cling.frustumCulled = false;
    for (let k = 0; k < COUNT; k++) {
      const r = Math.random() * total;
      let lo = 0, hi = tri.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tri[mid].cum < r) lo = mid + 1;
        else hi = mid;
      }
      const T = tri[lo];
      let u = Math.random(), v = Math.random();
      if (u + v > 1) (u = 1 - u), (v = 1 - v);
      const p = T.a.clone().multiplyScalar(1 - u - v).addScaledVector(T.b, u).addScaledVector(T.c, v);
      const rad = 0.00035 + Math.pow(Math.random(), 2.5) * 0.0016;
      // Normals may face either way; push toward the water's interior (toward the bottle axis or away from the housing)
      p.addScaledVector(T.n, -rad * 0.8);
      dummy.position.copy(p);
      dummy.scale.setScalar(rad);
      dummy.updateMatrix();
      cling.setMatrixAt(k, dummy.matrix);
    }
    bottle.add(cling);
  }

  function spawnBubble(b, anywhere) {
    const p = insidePoints[(Math.random() * insidePoints.length) | 0] || new THREE.Vector3(0.02, 0.05, 0);
    b.x = p.x;
    b.z = p.z;
    b.y = anywhere ? p.y : liqMin + 0.004 + Math.random() * 0.03;
    b.r = 0.0004 + Math.random() * Math.random() * 0.0011;
    b.v = 0.01 + Math.random() * 0.022;
    b.ph = Math.random() * Math.PI * 2;
    return b;
  }

  /* ---------- colorways ---------- */
  let colorAnim = null;
  function applyColor(k, instant) {
    if (!COLORWAYS[k]) return;
    colorKey = k;
    const c = COLORWAYS[k];
    const targets = [
      [mats.matte.color, new THREE.Color(c.matte)],
      [mats.gloss.color, new THREE.Color(c.gloss)],
      [mats.spout.color, new THREE.Color(c.spout)],
    ];
    if (instant || reduceMotion) targets.forEach(([from, to]) => from.copy(to));
    else colorAnim = { t: 0, from: targets.map(([from]) => from.clone()), targets };
    swatches.forEach((s) => {
      const on = s.getAttribute('data-fizz-3d-swatch') === k;
      s.classList.toggle('is-active', on);
      s.setAttribute('aria-checked', String(on));
      s.tabIndex = on ? 0 : -1;
    });
    if (colorLabel) colorLabel.textContent = c.label;
    if (cartLink) cartLink.href = 'bottle.html?color=' + k;
    root.setAttribute('data-colorway', k);
    updateUrl();
  }
  radioKeys(swatches, (s) => applyColor(s.getAttribute('data-fizz-3d-swatch')));

  /* ---------- environments ---------- */
  const rgbe = new RGBELoader();
  const envCache = {};
  let envToken = 0;
  function setEnv(k) {
    if (!ENVIRONMENTS[k]) return;
    envKey = k;
    const env = ENVIRONMENTS[k];
    envButtons.forEach((b) => {
      const on = b.getAttribute('data-fizz-3d-env') === k;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    root.setAttribute('data-env', k);
    updateUrl();
    const token = ++envToken;
    if (!env.file) {
      applyEnv(null, env);
      return;
    }
    if (envCache[k]) {
      applyEnv(envCache[k], env);
      return;
    }
    root.classList.add('is-env-loading');
    gzUrl(env.file).then((url) => rgbe.load(
      url,
      (tex) => {
        tex.mapping = THREE.EquirectangularReflectionMapping;
        envCache[k] = tex;
        if (token === envToken) applyEnv(tex, env);
        root.classList.remove('is-env-loading');
      },
      undefined,
      () => {
        root.classList.remove('is-env-loading');
        setStatus('That environment could not load.');
      }
    ));
  }
  function applyEnv(tex, env) {
    if (!tex) {
      scene.background = studioBg;
      scene.environment = studioEnv;
      scene.environmentIntensity = 0.65;
      renderer.toneMappingExposure = 0.95;
      key.color.set('#ffffff');
      key.intensity = 1.6;
      key.position.set(0.6, 1.2, 0.9);
      rim.visible = true;
      scene.backgroundBlurriness = 0;
      blob.visible = true;
      blob.material.opacity = 0.8;
      shadowGround.visible = false;
      root.classList.remove('is-outdoor');
      return;
    }
    scene.background = null;
    scene.environment = tex;
    scene.environmentIntensity = 1;
    renderer.toneMappingExposure = env.exposure;
    // Undistorted HDRI behind the bottle, softened like a shallow depth of field.
    // (Ground projection warped buildings and stretched the 1k pixels.)
    scene.background = tex;
    scene.backgroundBlurriness = env.blur != null ? env.blur : 0.08;
    scene.backgroundIntensity = 1;
    // Shadow light from the HDRI's sun, raised a little so shadows stay readable
    const s = new THREE.Vector3().fromArray(env.sun);
    const el = Math.max(Math.asin(Math.min(1, s.y)), 0.45);
    const az = Math.atan2(s.z, s.x);
    key.position.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).multiplyScalar(1.5);
    key.color.set(env.warm ? '#ffd2a0' : '#fff4e6');
    key.intensity = env.intensity;
    rim.visible = false;
    blob.visible = true;
    blob.material.opacity = 0.55;
    shadowGround.visible = true;
    root.classList.add('is-outdoor');
  }
  radioKeys(envButtons, (b) => setEnv(b.getAttribute('data-fizz-3d-env')));

  /* ---------- tweens ---------- */
  const tweens = [];
  function tween(obj, prop, to, ms) {
    return new Promise((resolve) => {
      for (let i = tweens.length - 1; i >= 0; i--) if (tweens[i].obj === obj && tweens[i].prop === prop) tweens.splice(i, 1);
      if (reduceMotion || ms <= 0) {
        obj[prop] = to;
        resolve();
        return;
      }
      tweens.push({ obj, prop, from: obj[prop], to, ms, t: 0, resolve });
    });
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion ? 0 : ms));

  /* ---------- mechanism ---------- */
  async function setLid(open) {
    if (!open && focus) await unfocus();
    if (!open && state.housing > 0) await setHousing(false);
    showCaption(open ? 'lidOff' : 'lidOn');
    if (open) {
      lidFrame.min = 1.15;
      frameActive = true;
    }
    await tween(state, 'lid', open ? 1 : 0, 1700);
    await wait(400);
    frameActive = false;
    syncButtons();
  }
  async function setHousing(open) {
    if (!open && (focus === 'Housing' || focus === 'Canister')) await unfocus();
    if (open && state.lid < 1) await setLid(true);
    showCaption(open ? 'housingOff' : 'housingOn');
    await tween(state, 'housing', open ? 1 : 0, 1500);
    card && card.classList.toggle('is-open', open);
    syncButtons();
  }
  async function pushButton() {
    if (state.lid > 0.01) {
      showCaption('needLid');
      return;
    }
    showCaption('push');
    await tween(state, 'button', 1, 140);
    fizzBurst();
    await wait(260);
    await tween(state, 'button', 0, 220);
  }
  function fizzBurst() {
    if (fill < 0.05) fillTarget = 0.85;
    fizzTarget = 1;
    jetRate = reduceMotion ? 300 : 2200;
    slosh.boil = 1;
    slosh.ring = 1;
    const a = Math.random() * Math.PI * 2;
    kick(Math.cos(a) * 0.9, Math.sin(a) * 0.9);
    clearTimeout(fizzBurst.t);
    fizzBurst.t = setTimeout(() => (fizzTarget = 0.06), 4200);
  }
  async function howItWorks() {
    if (busy) return;
    busy = true;
    setSpin(false);
    await setLid(true);
    await setHousing(true);
    await wait(1800);
    await setHousing(false);
    await setLid(false);
    await wait(300);
    await pushButton();
    busy = false;
  }
  function run(fn) {
    return () => {
      if (busy) return;
      busy = true;
      setSpin(false);
      Promise.resolve(fn()).finally(() => (busy = false));
    };
  }

  const actions = {
    fizz: run(pushButton),
    lid: run(() => setLid(state.lid < 0.5)),
    housing: run(() => setHousing(state.housing < 0.5)),
    how: howItWorks,
    sip: run(startSip),
    refill: () => {
      fillTarget = 0.85;
    },
    spin: () => setSpin(!controls.autoRotate),
  };
  root.querySelectorAll('[data-fizz-3d-action]').forEach((b) => {
    const fn = actions[b.getAttribute('data-fizz-3d-action')];
    fn && b.addEventListener('click', fn);
  });
  hotspots.forEach((h) => {
    const map = { button: actions.fizz, lid: actions.lid, housing: actions.housing };
    const fn = map[h.getAttribute('data-fizz-3d-hotspot')];
    fn && h.addEventListener('click', fn);
  });

  function syncButtons() {
    const lidBtn = btn('lid');
    const housingBtn = btn('housing');
    if (lidBtn) {
      lidBtn.textContent = state.lid > 0.5 ? 'Put the lid on' : 'Twist off the lid';
      lidBtn.setAttribute('aria-pressed', String(state.lid > 0.5));
    }
    if (housingBtn) {
      housingBtn.textContent = state.housing > 0.5 ? 'Close the housing' : 'Reveal the CO₂ canister';
      housingBtn.setAttribute('aria-pressed', String(state.housing > 0.5));
    }
    root.classList.toggle('is-lid-off', state.lid > 0.5);
    root.classList.toggle('is-housing-off', state.housing > 0.5);
  }

  // Click a part of the model
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let downAt = null;
  const focusKey = (hit) => (hit === 'Button' ? 'Lid' : hit);
  renderer.domElement.addEventListener(
    'pointerdown',
    (e) => {
      downAt = { x: e.clientX, y: e.clientY };
      if (!focus || focus === 'Body') return;
      const hit = pick(e);
      if (focusKey(hit) !== focus) return;
      // start dragging the focused part; stop the orbit for this gesture
      const box = partBox(focus);
      camera.getWorldDirection(tmpV);
      dragPlane.setFromNormalAndCoplanarPoint(tmpV.clone().negate(), box.getCenter(new THREE.Vector3()));
      rayAt(e);
      if (!raycaster.ray.intersectPlane(dragPlane, dragLast)) return;
      dragging = { id: e.pointerId };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(e.pointerId);
      renderer.domElement.style.cursor = 'grabbing';
    },
    true
  );
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (dragging) {
      dragging = null;
      controls.enabled = true;
      renderer.domElement.style.cursor = '';
      return;
    }
    if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return;
    const hit = pick(e);
    if (!hit) return;
    // Once the pieces are apart, clicking one focuses it so you can orbit and drag it
    if (state.lid > 0.5 && !busy) {
      const k = focusKey(hit);
      if (k !== focus) focusOn(k);
      return;
    }
    if (hit === 'Button') actions.fizz();
    else if (hit === 'Lid') actions.lid();
    else if (hit === 'Housing' || hit === 'Canister') actions.housing();
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (dragging) {
      rayAt(e);
      if (!raycaster.ray.intersectPlane(dragPlane, dragHit)) return;
      const par = movableParent(focus);
      if (par) {
        par.updateWorldMatrix(true, false);
        const a = par.worldToLocal(dragLast.clone());
        const b = par.worldToLocal(dragHit.clone());
        offsets[focus].add(b.sub(a)).clampLength(0, 0.3);
      }
      dragLast.copy(dragHit);
      return;
    }
    if (e.buttons) {
      // measure how hard the bottle is being shaken
      const now = performance.now() / 1000;
      if (shake.lx !== null && now > shake.lt) {
        const dtp = Math.max(0.008, now - shake.lt);
        const vx = (e.clientX - shake.lx) / dtp, vy = (e.clientY - shake.ly) / dtp;
        const ax = (vx - shake.vx) / dtp, ay = (vy - shake.vy) / dtp;
        shake.vx = vx;
        shake.vy = vy;
        shake.ix += THREE.MathUtils.clamp(ax, -60000, 60000) * 0.0000012;
        shake.iy += THREE.MathUtils.clamp(ay, -60000, 60000) * 0.0000012;
        // reversals at speed build up shake energy
        shake.e = Math.min(3, shake.e + Math.hypot(ax, ay) * dtp * 0.00009);
      }
      shake.lx = e.clientX;
      shake.ly = e.clientY;
      shake.lt = now;
      return;
    }
    shake.lx = null;
    shake.vx = shake.vy = 0;
    const hit = pick(e);
    const k = focusKey(hit);
    renderer.domElement.style.cursor = !hit || hit === 'Shell' ? '' : focus && k === focus && focus !== 'Body' ? 'grab' : hit === 'Body' && state.lid < 0.5 ? '' : 'pointer';
  });
  function pick(e) {
    if (!parts.Lid) return null;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const targets = [parts.Button, parts.Lid, parts.Housing, parts.Canister, parts.Body].filter(Boolean);
    const hits = raycaster.intersectObjects(targets, true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && !['Button', 'Lid', 'Housing', 'Canister', 'Body'].includes(o.name)) o = o.parent;
    return o ? o.name : null;
  }

  /* ---------- focus: examine a separated part ---------- */
  const focusUi = root.querySelector('[data-fizz-3d-focus]');
  const focusName = root.querySelector('[data-fizz-3d-focus-name]');
  const PART_LABEL = { Lid: 'Lid and push button', Housing: 'CO₂ housing', Canister: 'CO₂ canister', Body: 'Bottle' };
  let focus = null; // 'Lid' | 'Housing' | 'Canister' | 'Body'
  let camAnim = null;
  let savedView = null;
  const offsets = { Lid: new THREE.Vector3(), Housing: new THREE.Vector3(), Canister: new THREE.Vector3() };
  let canisterBase = null;
  const focusObjects = (n) =>
    n === 'Lid' ? [parts.Lid, parts.Button] : n === 'Body' ? [parts.Body, parts.Shell] : [parts[n]];
  function partBox(n) {
    const box = new THREE.Box3();
    focusObjects(n).forEach((o) => o && box.expandByObject(o));
    return box;
  }
  function animateCamera(toPos, toTarget, ms) {
    camAnim = { fp: camera.position.clone(), ft: controls.target.clone(), tp: toPos, tt: toTarget, t: 0, ms };
  }
  function focusOn(n) {
    if (!parts[n === 'Body' ? 'Body' : n === 'Lid' ? 'Lid' : n]) return;
    setSpin(false);
    if (!focus) savedView = { p: camera.position.clone(), t: controls.target.clone() };
    focus = n;
    const box = partBox(n);
    const c = box.getCenter(new THREE.Vector3());
    // pull the canister clear of the lid so the handle doesn't hide it
    if (n === 'Canister' && offsets.Canister.lengthSq() < 1e-4) {
      tween(offsets.Canister, 'y', -0.14, 750);
      c.y -= 0.14;
    }
    const rad = box.getSize(new THREE.Vector3()).length() / 2;
    const dist = Math.max(0.1, (rad / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.15);
    const dir = tmpV.subVectors(camera.position, controls.target).normalize().clone();
    controls.minDistance = 0.06;
    animateCamera(c.clone().addScaledVector(dir, dist), c, 750);
    root.classList.add('is-focus');
    if (focusName) focusName.textContent = PART_LABEL[n] || n;
    if (focusUi) focusUi.hidden = false;
  }
  async function unfocus() {
    if (!focus) return;
    focus = null;
    root.classList.remove('is-focus');
    if (focusUi) focusUi.hidden = true;
    controls.minDistance = 0.28;
    Object.values(offsets).forEach((o) => {
      tween(o, 'x', 0, 600);
      tween(o, 'y', 0, 600);
      tween(o, 'z', 0, 600);
    });
    if (savedView) animateCamera(savedView.p, savedView.t, 750);
    savedView = null;
    await wait(650);
  }
  root.querySelectorAll('[data-fizz-3d-unfocus]').forEach((b) => b.addEventListener('click', unfocus));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && focus) unfocus();
  });

  // Drag the focused part around (in the view plane)
  const dragPlane = new THREE.Plane();
  const dragHit = new THREE.Vector3();
  const dragLast = new THREE.Vector3();
  let dragging = null;
  function rayAt(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }
  function movableParent(n) {
    return n === 'Lid' ? lidRig.parent : n === 'Housing' ? housingRig.parent : n === 'Canister' ? parts.Canister.parent : null;
  }

  let captionTimer = 0;
  function showCaption(k) {
    if (!caption) return;
    caption.textContent = CAPTIONS[k] || '';
    caption.classList.add('is-on');
    clearTimeout(captionTimer);
    captionTimer = setTimeout(() => caption.classList.remove('is-on'), 3200);
  }

  /* ---------- sip ---------- */
  let sip = null;
  async function startSip() {
    if (sip || fill < 0.08) return;
    if (state.lid > 0) await setLid(false);
    sip = { t: 0, drink: Math.min(0.22, fill - 0.04), startFill: fill };
    fizzTarget = 0.35;
    setTimeout(() => (fizzTarget = 0.06), 2600);
    await new Promise((r) => (sip.done = r));
  }

  function setSpin(on) {
    controls.autoRotate = on && !reduceMotion;
    const b = btn('spin');
    if (b) b.setAttribute('aria-pressed', String(controls.autoRotate));
  }
  setSpin(controls.autoRotate);

  function resetView() {
    if (focus) {
      unfocus();
      return;
    }
    camera.position.copy(HOME);
    controls.target.set(0, BASE_TARGET_Y, 0);
    controls.update();
  }

  function updateUrl() {
    const url = new URL(location.href);
    url.searchParams.set('color', colorKey);
    if (envKey === 'studio') url.searchParams.delete('env');
    else url.searchParams.set('env', envKey);
    history.replaceState(null, '', url);
  }

  /* ---------- loop ---------- */
  const clock = new THREE.Clock();
  let visible = true;
  new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    if (visible) clock.getDelta();
  }).observe(stage);

  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const seg = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));

  // Adaptive quality: if the first seconds run slow, drop to a lite path
  // (1x pixels, no transmission water, cheaper shadows) so low-power phones stay smooth.
  const perf = { n: 0, sum: 0, lite: false };
  function goLite() {
    perf.lite = true;
    root.classList.add('is-lite');
    renderer.setPixelRatio(1);
    renderer.shadowMap.type = THREE.BasicShadowMap;
    renderer.shadowMap.needsUpdate = true;
    [liquidMat, surface.material].forEach((m) => {
      m.transmission = 0;
      m.transparent = true;
      m.opacity = 0.42;
      m.needsUpdate = true;
    });
    resize();
  }
  const bgDir = new THREE.Vector3();
  const bgAxis = new THREE.Vector3();
  const bgQ = new THREE.Quaternion();
  let BG_TILT = 0.9;
  function frame() {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) return;
    const rawDt = clock.getDelta();
    if (!perf.lite && root.classList.contains('is-ready') && perf.n < 180) {
      perf.n++;
      if (perf.n > 60) perf.sum += rawDt;
      if (perf.n === 180 && perf.sum / 120 > 1 / 28) goLite();
    }
    const dt = Math.min(rawDt, 0.05);
    const t = clock.elapsedTime;

    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i];
      tw.t = Math.min(1, tw.t + (dt * 1000) / tw.ms);
      tw.obj[tw.prop] = tw.from + (tw.to - tw.from) * ease(tw.t);
      if (tw.t >= 1) {
        tweens.splice(i, 1);
        tw.resolve();
      }
    }

    if (colorAnim) {
      colorAnim.t = Math.min(1, colorAnim.t + dt / 0.45);
      const k = ease(colorAnim.t);
      colorAnim.targets.forEach(([col, to], i) => col.copy(colorAnim.from[i]).lerp(to, k));
      if (colorAnim.t >= 1) colorAnim = null;
    }

    // Lid: unscrew (1.5 turns, rising a thread pitch), then lift clear of the bottle with the housing
    const lt = state.lid;
    const unscrew = seg(lt, 0, 0.45);
    const lift = seg(lt, 0.4, 1);
    lidRig.rotation.y = -unscrew * Math.PI * 3;
    lidRig.position.y = unscrew * 0.01 + lift * 0.21;
    // Housing: unscrew from the lid, then slide down and aside to reveal the canister
    const ht = state.housing;
    const hUnscrew = seg(ht, 0, 0.4);
    const hSlide = seg(ht, 0.35, 1);
    housingRig.rotation.y = hUnscrew * Math.PI * 2;
    housingRig.position.set(canisterAxis.x + hSlide * 0.13, -hUnscrew * 0.008 - hSlide * 0.05, canisterAxis.z);
    if (parts.Button) parts.Button.position.y = buttonBaseY - state.button * 0.0025;
    // Parts dragged apart in focus mode
    lidRig.position.add(offsets.Lid);
    housingRig.position.add(offsets.Housing);
    if (parts.Canister) {
      if (!canisterBase) canisterBase = parts.Canister.position.clone();
      parts.Canister.position.copy(canisterBase).add(offsets.Canister);
    }
    // Keep the raised parts framed
    const wantY = BASE_TARGET_Y + lt * 0.12 + ht * 0.01;
    if (frameActive && !focus && !camAnim) {
      // Dolly out so the lifted lid stays in frame
      tmpV.subVectors(camera.position, controls.target);
      const want = Math.max(lidFrame.min, tmpV.length());
      tmpV.setLength(tmpV.length() + (want - tmpV.length()) * Math.min(1, dt * 4));
      camera.position.copy(controls.target).add(tmpV);
    }
    if (camAnim) {
      camAnim.t = Math.min(1, camAnim.t + (dt * 1000) / camAnim.ms);
      const k = ease(camAnim.t);
      camera.position.lerpVectors(camAnim.fp, camAnim.tp, k);
      controls.target.lerpVectors(camAnim.ft, camAnim.tt, k);
      if (camAnim.t >= 1) camAnim = null;
    } else if (!focus) controls.target.y += (wantY - controls.target.y) * Math.min(1, dt * 3);

    // Sip
    let tilt = 0;
    if (sip) {
      sip.t += dt;
      const T_UP = 0.9, T_HOLD = 1.5, T_DOWN = 0.9;
      if (sip.t < T_UP) tilt = ease(sip.t / T_UP);
      else if (sip.t < T_UP + T_HOLD) {
        tilt = 1;
        fill = fillTarget = sip.startFill - sip.drink * ((sip.t - T_UP) / T_HOLD);
        emitDrops(dt);
      } else if (sip.t < T_UP + T_HOLD + T_DOWN) tilt = 1 - ease((sip.t - T_UP - T_HOLD) / T_DOWN);
      else {
        sip.done && sip.done();
        sip = null;
      }
    }
    pivot.rotation.z = -tilt * 1.75;
    pivot.position.set(tilt * 0.04, 0.15 + tilt * 0.02, 0);
    pivot.scale.setScalar(1 - tilt * 0.24);

    if (!sip) fill += (fillTarget - fill) * Math.min(1, dt * 1.6);
    if (levelMeter) levelMeter.style.setProperty('--level', fill.toFixed(3));

    // ---- Slosh physics: damped spring on the surface slopes ----
    {
      // Turning the bottle (orbiting) acts like rotating it in the hand: the water lags behind and sloshes
      const az = controls.getAzimuthalAngle();
      const pol = controls.getPolarAngle();
      sloshEq.x = 0;
      sloshEq.z = 0;
      if (lastAz !== null && dt > 0) {
        let dA = az - lastAz;
        if (dA > Math.PI) dA -= Math.PI * 2;
        if (dA < -Math.PI) dA += Math.PI * 2;
        const vel = dA / dt;
        const acc = THREE.MathUtils.clamp((vel - lastAzVel) / dt, -60, 60);
        lastAzVel = vel;
        const pv = (pol - lastPol) / dt;
        const pacc = THREE.MathUtils.clamp((pv - lastPolVel) / dt, -60, 60);
        lastPolVel = pv;
        // right and forward (horizontal) vectors of the view
        const rx = Math.cos(az), rz = -Math.sin(az);
        const fx = -Math.sin(az), fz = -Math.cos(az);
        slosh.vx += (rx * acc * 0.016 + fx * pacc * 0.012);
        slosh.vz += (rz * acc * 0.016 + fz * pacc * 0.012);
        // while it keeps turning the surface leans against the motion
        const lean = THREE.MathUtils.clamp(vel, -4, 4) * 0.05;
        sloshEq.x = rx * lean;
        sloshEq.z = rz * lean;
        slosh.ring = Math.max(slosh.ring, Math.min(0.8, Math.abs(vel) * 0.12 + Math.abs(pv) * 0.15));
      }
      lastAz = az;
      lastPol = pol;
      // Shaking: screen-space jolts push the water; energy churns up bubbles and jiggles the bottle
      if (shake.ix || shake.iy) {
        const rx = Math.cos(az), rz = -Math.sin(az);
        const fx = -Math.sin(az), fz = -Math.cos(az);
        jig.vx += shake.ix * 0.25;
        jig.vy -= shake.iy * 0.25;
        slosh.vx += -rx * shake.ix * 2.2 + fx * shake.iy * 1.2;
        slosh.vz += -rz * shake.ix * 2.2 + fz * shake.iy * 1.2;
        slosh.ring = Math.min(1.5, slosh.ring + (Math.abs(shake.ix) + Math.abs(shake.iy)) * 3);
        shake.ix = shake.iy = 0;
      }
      if (shake.e > 0.05) {
        slosh.boil = Math.max(slosh.boil, Math.min(1.2, shake.e * 0.6));
        fizzTarget = Math.max(fizzTarget, Math.min(1, shake.e * 0.5));
        clearTimeout(fizzBurst.t);
        fizzBurst.t = setTimeout(() => (fizzTarget = 0.06), 2500);
        // shaken-loose bubbles appear all through the water
        if (state.lid < 0.01 && insidePoints.length) {
          let nNew = Math.min(JET_MAX - J.length, Math.round(shake.e * 900 * dt));
          while (nNew-- > 0) {
            const q = insidePoints[(Math.random() * insidePoints.length) | 0];
            J.push({ x: q.x, y: Math.min(q.y, ySurfPrev - 0.004), z: q.z, vx: (Math.random() - 0.5) * 0.3, vy: (Math.random() - 0.3) * 0.2, vz: (Math.random() - 0.5) * 0.3, r: 0.0004 + Math.pow(Math.random(), 2) * 0.0016, foam: 0, ph: Math.random() * 6.28 });
          }
        }
      }
      shake.e = Math.max(0, shake.e - dt * 1.4);
      // the bottle itself wobbles a little with the shake (spring back to rest)
      jig.vx += (-260 * jig.x - 14 * jig.vx) * dt;
      jig.vy += (-260 * jig.y - 14 * jig.vy) * dt;
      jig.x += jig.vx * dt;
      jig.y += jig.vy * dt;
      bottle.position.set(Math.cos(az) * jig.x, -0.15 + jig.y, -Math.sin(az) * jig.x);
      // Lid twisting and lifting jolts the water
      const dl = state.lid - lastLid;
      lastLid = state.lid;
      if (Math.abs(dl) > 0) kick(dl * 1.6, dl * 0.9);
      const k = 150, c = 1.5; // ~2 Hz slosh, settles in about 3 s
      slosh.vx += (-k * (slosh.sx - sloshEq.x) - c * slosh.vx) * dt;
      slosh.vz += (-k * (slosh.sz - sloshEq.z) - c * slosh.vz) * dt;
      slosh.sx = THREE.MathUtils.clamp(slosh.sx + slosh.vx * dt, -0.5, 0.5);
      slosh.sz = THREE.MathUtils.clamp(slosh.sz + slosh.vz * dt, -0.5, 0.5);
      // While gas is pouring in the surface keeps getting shoved around
      if (jetRate > 50) kick((Math.random() - 0.5) * 6 * dt * (jetRate / 1400), (Math.random() - 0.5) * 6 * dt * (jetRate / 1400));
      slosh.boil = Math.max(fizz > 0.3 ? fizz * 0.8 : 0, slosh.boil - dt * 0.35);
      slosh.ring = Math.max(0, slosh.ring - dt * 0.6);
    }

    // Water surface: plane through the fill point, tilted by the slosh
    const ySurf = liqMin + (liqMax - liqMin) * fill;
    ySurfPrev = ySurf;
    bottle.updateWorldMatrix(true, false);
    tmpV.set(liqCenter.x, ySurf, liqCenter.y).applyMatrix4(bottle.matrixWorld);
    {
      const nx = Math.sin(t * 7) * 0.03 * tilt + slosh.sx;
      const nz = slosh.sz;
      levelPlane.normal.set(nx, -1, nz);
      levelPlane.constant = tmpV.y - nx * tmpV.x - nz * tmpV.z;
      levelPlane.normalize();
    }
    const surfAt = (x, z) => ySurf + slosh.sx * (x - liqCenter.x) + slosh.sz * (z - liqCenter.y);

    // Surface disc: only while upright (during a sip the clip plane alone reads fine)
    if (liqProfile) {
      const show = tilt < 0.01 && fill > 0.02;
      surface.visible = show;
      if (show) {
        const bi = Math.max(0, Math.min(liqProfile.length - 1, Math.round((ySurf - liqMin) / 0.002)));
        const r = liqProfile[bi] * 0.992;
        surface.position.set(liqCenter.x, ySurf, liqCenter.y);
        surface.scale.set(r, 1, r);
        const speed = Math.hypot(slosh.vx, slosh.vz);
        const amp = 0.0004 + Math.min(0.0015, speed * 0.002) + slosh.ring * 0.0012; // metres
        const boil = slosh.boil * 0.0035;
        const jx = (jetX0 - liqCenter.x) / r, jz = (jetZ0 - liqCenter.y) / r;
        const arr = surfGeo.attributes.position.array;
        for (let i = 0; i < arr.length; i += 3) {
          const x = surfBase[i], z = surfBase[i + 2];
          const d = Math.hypot(x, z);
          const dj = Math.hypot(x - jx, z - jz);
          let y = slosh.sx * x * r + slosh.sz * z * r;
          y += amp * (Math.sin(d * 22 - t * 5) * 0.6 + Math.sin(x * 15 + t * 3.1) * 0.25 + Math.sin(z * 17 - t * 2.3) * 0.25) * (1 - d * d * 0.6);
          if (boil > 0) {
            // churning dome over the CO2 column plus choppy noise
            y += boil * (Math.exp(-dj * dj * 6) * (0.8 + 0.4 * Math.sin(t * 23)) + 0.35 * Math.sin(x * 41 + t * 17) * Math.sin(z * 37 - t * 13));
          }
          arr[i + 1] = y;
        }
        surfGeo.attributes.position.needsUpdate = true;
        surfGeo.computeVertexNormals();
        meniscus.position.y = 0.0006;
        meniscus.rotation.set(-Math.atan(slosh.sz * r), 0, Math.atan(slosh.sx * r));
      }
    }

    // Rising bubbles: a slow trickle (carbonated water at rest)
    fizz += (fizzTarget - fizz) * Math.min(1, dt * 2.5);
    bubbles.count = B.length ? Math.round(MAX_BUBBLES * Math.min(1, 0.08 + fizz * 0.6)) : 0;
    for (let i = 0; i < bubbles.count; i++) {
      const b = B[i];
      b.y += b.v * (0.6 + fizz * 1.5) * dt;
      b.ph += dt * 6;
      const wob = 0.0008 * Math.sin(b.ph);
      if (b.y > surfAt(b.x, b.z) - 0.001 || b.y > liqMax) spawnBubble(b, false);
      const grow = Math.min(1, (b.y - liqMin) / 0.02);
      dummy.position.set(b.x + wob, b.y, b.z + wob * 0.6);
      dummy.scale.setScalar(b.r * (0.4 + 0.6 * grow));
      dummy.updateMatrix();
      bubbles.setMatrixAt(i, dummy.matrix);
    }
    bubbles.instanceMatrix.needsUpdate = true;

    // CO2 jet: inject, then buoyancy + drag + turbulence, kept inside the wall, foaming at the surface
    if (liqProfile) {
      const lidOn = state.lid < 0.01;
      if (jetRate > 0 && lidOn && fill > 0.05) {
        jetAcc += jetRate * dt;
        while (jetAcc >= 1 && J.length < JET_MAX) {
          jetAcc -= 1;
          const a = Math.random() * Math.PI * 2;
          const sp = 0.15 + Math.random() * 0.4;
          J.push({
            x: jetX0 + Math.cos(a) * 0.012, y: Math.min(jetY, ySurf - 0.01) - Math.random() * 0.006, z: jetZ0 + Math.sin(a) * 0.012,
            vx: Math.cos(a) * sp, vy: -0.25 + Math.random() * 0.35, vz: Math.sin(a) * sp,
            r: 0.0005 + Math.pow(Math.random(), 2) * 0.0022, foam: 0, ph: Math.random() * 6.28,
          });
        }
        if (jetAcc > 1) jetAcc = 0;
      }
      // the valve closes after ~0.9 s, then the gas tapers off
      jetRate = Math.max(0, jetRate - dt * (jetRate > 1200 ? 1000 : 600));
      let n = 0;
      for (let i = 0; i < J.length; i++) {
        const b = J[i];
        if (b.foam > 0) {
          b.foam -= dt;
          b.y = surfAt(b.x, b.z) - b.r * 0.6;
          b.x += b.vx * dt;
          b.z += b.vz * dt;
          b.vx *= 0.9;
          b.vz *= 0.9;
        } else {
          b.ph += dt * 9;
          // buoyancy, drag and swirl
          b.vy += (0.7 + b.r * 160) * dt;
          const drag = Math.min(1, dt * 3.2);
          b.vx -= b.vx * drag;
          b.vy -= b.vy * drag * 0.6;
          b.vz -= b.vz * drag;
          // churning: big eddies plus jitter, strongest while gas is pouring in
          const churn = 0.4 + fizz + jetRate / 1500;
          b.vx += (Math.sin(b.ph + b.y * 140) * 0.9 + (Math.random() - 0.5) * 1.6) * dt * churn;
          b.vz += (Math.cos(b.ph * 1.3 + b.x * 160) * 0.9 + (Math.random() - 0.5) * 1.6) * dt * churn;
          b.vy += (Math.random() - 0.5) * 0.8 * dt * churn;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          if (b.y < liqMin + 0.004) {
            b.y = liqMin + 0.004;
            b.vy = Math.abs(b.vy) * 0.3;
          }
          // stay out of the housing column while the lid is on
          if (lidOn && b.y > jetY) {
            const cx = b.x - jetX0, cz = b.z - jetZ0;
            const dc = Math.hypot(cx, cz);
            const rc = 0.02 + b.r;
            if (dc < rc && dc > 0) {
              b.x = jetX0 + (cx / dc) * rc;
              b.z = jetZ0 + (cz / dc) * rc;
            }
          }
          if (b.y >= surfAt(b.x, b.z) - b.r) {
            b.foam = 0.25 + Math.random() * 0.9;
            b.vx += (Math.random() - 0.5) * 0.03;
            b.vz += (Math.random() - 0.5) * 0.03;
            slosh.vx += (Math.random() - 0.5) * 0.02;
            slosh.vz += (Math.random() - 0.5) * 0.02;
          }
        }
        // keep inside the wall (rising bubbles and surface foam)
        const bi = Math.max(0, Math.min(liqProfile.length - 1, Math.round((b.y - liqMin) / 0.002)));
        const rmax = liqProfile[bi] - b.r - 0.0015;
        const dx = b.x - liqCenter.x, dz = b.z - liqCenter.y;
        const d = Math.hypot(dx, dz);
        if (d > rmax && d > 0) {
          b.x = liqCenter.x + (dx / d) * rmax;
          b.z = liqCenter.y + (dz / d) * rmax;
          const vr = (b.vx * dx + b.vz * dz) / d;
          if (vr > 0) {
            b.vx -= (dx / d) * vr * 1.5;
            b.vz -= (dz / d) * vr * 1.5;
          }
        }
        if (b.foam < 0 || (!lidOn && b.foam === 0 && Math.random() < dt * 0.5)) continue; // popped
        J[n++] = b;
        const wob = 0.0006 * Math.sin(b.ph * 2.1);
        const sq = b.foam > 0 ? Math.max(0.2, Math.min(1, b.foam * 3)) : 1;
        dummy.position.set(b.x + wob, b.y, b.z - wob);
        dummy.scale.set(b.r * sq, b.r * sq * (b.foam > 0 ? 0.55 : 1.15), b.r * sq);
        dummy.updateMatrix();
        jet.setMatrixAt(n - 1, dummy.matrix);
      }
      J.length = n;
      jet.count = n;
      jet.instanceMatrix.needsUpdate = true;
    }

    updateDrops(dt);
    controls.update();
    if (scene.background && scene.background.isTexture && scene.background !== studioBg) {
      // Telephoto backdrop: keep the scene's horizon in frame as the camera looks down,
      // the way a product shot on location keeps the street behind the bottle.
      camera.getWorldDirection(bgDir);
      const pitch = Math.asin(Math.max(-1, Math.min(1, bgDir.y)));
      scene.backgroundRotation.set(0, 0, 0);
      bgQ.setFromAxisAngle(bgAxis.set(-bgDir.z, 0, bgDir.x).normalize(), pitch * BG_TILT);
      scene.backgroundRotation.setFromQuaternion(bgQ);
    }
    renderer.render(scene, camera);
    placeHotspots();
  }

  const hp = new THREE.Vector3();
  const hn = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  function placeHotspots() {
    if (!hotspots.length) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    camera.getWorldDirection(camDir);
    hotspots.forEach((el) => {
      const a = anchors[el.getAttribute('data-fizz-3d-hotspot')];
      if (!a) return;
      a.obj.updateWorldMatrix(true, false);
      hp.copy(a.local).applyMatrix4(a.obj.matrixWorld);
      let facing = 1;
      if (a.normal) {
        hn.copy(a.normal).transformDirection(a.obj.matrixWorld);
        facing = -hn.dot(tmpV.subVectors(hp, camera.position).normalize());
      }
      hp.project(camera);
      const hide = facing < -0.1 || hp.z > 1 || sip || focus;
      el.style.transform = 'translate(' + ((hp.x * 0.5 + 0.5) * w).toFixed(1) + 'px,' + ((-hp.y * 0.5 + 0.5) * h).toFixed(1) + 'px)';
      el.classList.toggle('is-hidden', !!hide);
    });
  }

  function emitDrops(dt) {
    const n = Math.max(1, Math.round(dt * 70));
    for (let k = 0; k < n; k++) {
      let d = D.find((x) => x.life <= 0);
      if (!d) {
        if (D.length >= MAX_DROPS) return;
        d = { p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0 };
        D.push(d);
      }
      d.p.copy(spoutLocal).applyMatrix4(bottle.matrixWorld);
      d.v.set(0.12 + Math.random() * 0.05, -0.02 + Math.random() * 0.03, 0.18 + Math.random() * 0.06);
      d.life = 0.6;
      d.r = 0.0012 + Math.random() * 0.0016;
    }
  }

  function updateDrops(dt) {
    let n = 0;
    for (const d of D) {
      if (d.life <= 0) continue;
      d.life -= dt;
      d.v.y -= 9.8 * 0.12 * dt;
      d.p.addScaledVector(d.v, dt);
      dummy.position.copy(d.p);
      dummy.scale.setScalar(d.r * Math.max(0, d.life / 0.6));
      dummy.updateMatrix();
      drops.setMatrixAt(n++, dummy.matrix);
    }
    drops.count = n;
    drops.instanceMatrix.needsUpdate = true;
  }

  /* ---------- sizing ---------- */
  function resize() {
    const w = stage.clientWidth || 1;
    const h = stage.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w / h < 0.8 ? 40 : 32;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  applyColor(colorKey, true);
  // read-only hook for debugging in the console
  window.__fizz3d = { get jetY() { return jetY; }, get jetX0() { return jetX0; }, get liqMin() { return liqMin; }, get liqMax() { return liqMax; }, J, slosh, state, get jetRate() { return jetRate; }, get fill() { return fill; }, scene, set bgTilt(v) { BG_TILT = v; } };
  frame();

  function setStatus(msg) {
    if (status) status.textContent = msg;
  }
}

/** Radio-group behaviour: click to select, arrow keys to move. */
function radioKeys(list, select) {
  list.forEach((el, i) => {
    el.addEventListener('click', () => select(el));
    el.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = list[(i + step + list.length) % list.length];
      next.focus();
      select(next);
    });
  });
}

function radialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.35, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
