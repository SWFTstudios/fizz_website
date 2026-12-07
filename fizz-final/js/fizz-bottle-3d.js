/**
 * Fizz Bottle 3D viewer (bottle-3d.html).
 *
 *  - Loads models/fizz-bottle.glb (converted from the product FBX in Blender, see scripts/blender/)
 *  - Drag to rotate, scroll / pinch to zoom, double-click to reset the view
 *  - Swaps between the three live colorways (Stone, Onyx, Pacific)
 *  - Water inside the clear vessel, carbonation bubbles ("Fizz it"),
 *    a sip animation ("Take a sip") and a refill
 *
 * The model's materials are named in Blender so this file can restyle them:
 *   Color_Matte, Color_Gloss (lid, handle, canister column, base), Spout,
 *   Accent (lever lock), Clear (Tritan vessel), Liquid (water volume)
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const COLORWAYS = {
  stone: { label: 'Stone', matte: '#e9ebec', gloss: '#f4f5f6', spout: '#ffffff', variant: '51846210421021' },
  onyx: { label: 'Onyx', matte: '#14181d', gloss: '#1a1f25', spout: '#20262d', variant: '51846210388253' },
  pacific: { label: 'Pacific', matte: '#1a3cc0', gloss: '#1f44cc', spout: '#2a4fd6', variant: '51846210519325' },
};

const root = document.querySelector('[data-fizz-3d]');
if (root) init(root);

function init(root) {
  const stage = root.querySelector('[data-fizz-3d-stage]');
  const status = root.querySelector('[data-fizz-3d-status]');
  const colorLabel = root.querySelector('[data-fizz-3d-color]');
  const swatches = Array.from(root.querySelectorAll('[data-fizz-3d-swatch]'));
  const btnFizz = root.querySelector('[data-fizz-3d-action="fizz"]');
  const btnSip = root.querySelector('[data-fizz-3d-action="sip"]');
  const btnRefill = root.querySelector('[data-fizz-3d-action="refill"]');
  const btnSpin = root.querySelector('[data-fizz-3d-action="spin"]');
  const levelMeter = root.querySelector('[data-fizz-3d-level]');
  const cartLink = root.querySelector('[data-fizz-3d-buy]');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const params = new URLSearchParams(location.search);
  let colorKey = COLORWAYS[(params.get('color') || '').toLowerCase()] ? params.get('color').toLowerCase() : 'stone';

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
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model of the Fizz Bottle. Drag to rotate, scroll or pinch to zoom.');
  renderer.domElement.setAttribute('role', 'img');

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.65;

  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(0.6, 1.2, 0.9);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xc4e3fd, 1.2);
  rim.position.set(-0.8, 0.6, -0.9);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 20);
  const HOME = new THREE.Vector3(0.36, 0.26, 0.62);
  camera.position.copy(HOME);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.145, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 0.32;
  controls.maxDistance = 1.25;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = Math.PI - 0.35;
  controls.autoRotate = !reduceMotion;
  controls.autoRotateSpeed = 1.2;
  controls.update();

  let idleTimer = 0;
  controls.addEventListener('start', () => {
    controls.autoRotate = false;
    clearTimeout(idleTimer);
    setSpin(false);
  });
  renderer.domElement.addEventListener('dblclick', resetView);

  // Soft contact shadow under the bottle
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.34),
    new THREE.MeshBasicMaterial({ map: radialTexture(), transparent: true, depthWrite: false, opacity: 0.8 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0005;
  scene.add(shadow);

  // The bottle sits in a pivot so the sip can tilt it from mid-height
  const pivot = new THREE.Group();
  pivot.position.set(0, 0.15, 0);
  scene.add(pivot);
  const bottle = new THREE.Group();
  bottle.position.set(0, -0.15, 0);
  pivot.add(bottle);

  /* ---------- materials ---------- */
  const mats = {
    matte: new THREE.MeshPhysicalMaterial({ roughness: 0.55, metalness: 0, specularIntensity: 0.6 }),
    gloss: new THREE.MeshPhysicalMaterial({ roughness: 0.16, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.08 }),
    spout: new THREE.MeshPhysicalMaterial({ roughness: 0.3, metalness: 0, clearcoat: 0.4 }),
    accent: new THREE.MeshStandardMaterial({ color: '#cfd5d9', roughness: 0.6 }),
    clear: new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.09,
      specularIntensity: 1,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.6,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  };
  const levelPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.2);
  const liquidMat = new THREE.MeshPhysicalMaterial({
    color: '#bfe6ff',
    roughness: 0.02,
    metalness: 0,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
    clippingPlanes: [levelPlane],
    envMapIntensity: 1.2,
  });

  /* ---------- liquid state ---------- */
  // Liquid bounds (bottle space), filled in after load
  let liqMin = 0.005;
  let liqMax = 0.2;
  let fill = 0.85; // 0..1 of the vessel's usable height
  let fillTarget = fill;

  /* ---------- bubbles ---------- */
  const MAX_BUBBLES = reduceMotion ? 90 : 260;
  const bubbleGeo = new THREE.SphereGeometry(1, 10, 8);
  const bubbleMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    clippingPlanes: [levelPlane],
    emissive: '#dff4ff',
    emissiveIntensity: 0.25,
  });
  const bubbles = new THREE.InstancedMesh(bubbleGeo, bubbleMat, MAX_BUBBLES);
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.renderOrder = 2;
  bubbles.frustumCulled = false;
  bubbles.count = 0;
  bottle.add(bubbles);
  let insidePoints = []; // random points inside the water volume, bottle space
  const B = []; // bubble state
  let fizz = 0.12; // carbonation intensity 0..1 (idle trickle)
  let fizzTarget = 0.12;

  /* ---------- droplets for the sip ---------- */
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

  /* ---------- load ---------- */
  setStatus('Loading 3D bottle…');
  const loader = new GLTFLoader();
  loader.load(
    root.getAttribute('data-model') || 'models/fizz-bottle.glb',
    (gltf) => {
      const model = gltf.scene;
      model.traverse((o) => {
        if (!o.isMesh) return;
        const name = (o.material && o.material.name) || '';
        if (name === 'Color_Matte') o.material = mats.matte;
        else if (name === 'Color_Gloss') o.material = mats.gloss;
        else if (name === 'Spout') o.material = mats.spout;
        else if (name === 'Accent') o.material = mats.accent;
        else if (name === 'Clear') {
          o.material = mats.clear;
          o.renderOrder = 4;
        } else if (name === 'Liquid') {
          o.material = liquidMat;
          o.renderOrder = 1;
          prepareLiquid(o);
        }
      });
      bottle.add(model);
      applyColor(colorKey, true);
      root.classList.add('is-ready');
      setStatus('');
      resize();
      if (!reduceMotion) setTimeout(() => setFizz(0.9, 3200), 600);
    },
    (e) => {
      if (e.total) setStatus('Loading 3D bottle… ' + Math.round((e.loaded / e.total) * 100) + '%');
    },
    () => {
      root.classList.add('is-fallback');
      setStatus('The 3D bottle could not load. Please refresh to try again.');
    }
  );

  function prepareLiquid(mesh) {
    // gltf.scene is not in our graph yet, so matrixWorld is the model-space transform (bottle space)
    mesh.updateWorldMatrix(true, false);
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    liqMin = bb.min.y;
    liqMax = bb.max.y + 0.03; // the modelled water stops below the shoulder; allow filling to it

    // Sample random points inside the water so bubbles start in the water, not in the canister
    const ray = new THREE.Raycaster();
    const testMesh = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    testMesh.matrixAutoUpdate = false;
    testMesh.matrix.copy(mesh.matrixWorld);
    testMesh.matrixWorld.copy(mesh.matrixWorld);
    const size = new THREE.Vector3();
    bb.getSize(size);
    const dir = new THREE.Vector3(1, 0.0001, 0.0002).normalize();
    for (let i = 0; i < 1400 && insidePoints.length < 420; i++) {
      const p = new THREE.Vector3(
        bb.min.x + Math.random() * size.x,
        bb.min.y + 0.004 + Math.random() * (size.y - 0.01),
        bb.min.z + Math.random() * size.z
      );
      ray.set(p, dir);
      const hits = ray.intersectObject(testMesh, false);
      if (hits.length % 2 === 1) insidePoints.push(p);
    }
    for (let i = 0; i < MAX_BUBBLES; i++) B.push(spawnBubble({}, true));
  }

  function spawnBubble(b, anywhere) {
    const p = insidePoints[(Math.random() * insidePoints.length) | 0] || new THREE.Vector3(0.02, 0.05, 0);
    b.x = p.x;
    b.z = p.z;
    b.y = anywhere ? p.y : liqMin + 0.004 + Math.random() * 0.03;
    b.r = 0.0005 + Math.random() * Math.random() * 0.0016;
    b.v = 0.012 + Math.random() * 0.03;
    b.ph = Math.random() * Math.PI * 2;
    b.alive = Math.random();
    return b;
  }

  /* ---------- colorways ---------- */
  let colorAnim = null;
  function applyColor(key, instant) {
    if (!COLORWAYS[key]) return;
    colorKey = key;
    const c = COLORWAYS[key];
    const targets = [
      [mats.matte.color, new THREE.Color(c.matte)],
      [mats.gloss.color, new THREE.Color(c.gloss)],
      [mats.spout.color, new THREE.Color(c.spout)],
    ];
    if (instant || reduceMotion) targets.forEach(([from, to]) => from.copy(to));
    else colorAnim = { t: 0, from: targets.map(([from]) => from.clone()), targets };
    swatches.forEach((s) => {
      const on = s.getAttribute('data-fizz-3d-swatch') === key;
      s.classList.toggle('is-active', on);
      s.setAttribute('aria-checked', String(on));
      s.tabIndex = on ? 0 : -1;
    });
    if (colorLabel) colorLabel.textContent = c.label;
    if (cartLink) cartLink.href = 'bottle.html?color=' + key;
    root.setAttribute('data-colorway', key);
    const url = new URL(location.href);
    url.searchParams.set('color', key);
    history.replaceState(null, '', url);
  }
  swatches.forEach((s, i) => {
    s.addEventListener('click', () => applyColor(s.getAttribute('data-fizz-3d-swatch')));
    s.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = swatches[(i + step + swatches.length) % swatches.length];
      next.focus();
      applyColor(next.getAttribute('data-fizz-3d-swatch'));
    });
  });

  /* ---------- actions ---------- */
  let fizzTimer = 0;
  function setFizz(amount, ms) {
    fizzTarget = amount;
    clearTimeout(fizzTimer);
    fizzTimer = setTimeout(() => (fizzTarget = 0.12), ms);
  }

  let sip = null; // { t, phase }
  function startSip() {
    if (sip || fill < 0.08) return;
    controls.autoRotate = false;
    setSpin(false);
    sip = { t: 0, drink: Math.min(0.22, fill - 0.04), startFill: fill };
    setFizz(0.6, 2600);
  }

  function refill() {
    fillTarget = 0.85;
    setFizz(0.35, 2000);
  }

  function setSpin(on) {
    controls.autoRotate = on && !reduceMotion;
    if (btnSpin) btnSpin.setAttribute('aria-pressed', String(controls.autoRotate));
  }

  function resetView() {
    camera.position.copy(HOME);
    controls.target.set(0, 0.145, 0);
    controls.update();
  }

  btnFizz && btnFizz.addEventListener('click', () => {
    if (fill < 0.05) refill();
    setFizz(1, 3800);
  });
  btnSip && btnSip.addEventListener('click', startSip);
  btnRefill && btnRefill.addEventListener('click', refill);
  btnSpin && btnSpin.addEventListener('click', () => setSpin(!controls.autoRotate));
  if (btnSpin) btnSpin.setAttribute('aria-pressed', String(controls.autoRotate));

  /* ---------- loop ---------- */
  const clock = new THREE.Clock();
  let visible = true;
  new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    if (visible) clock.getDelta();
  }).observe(stage);

  function frame() {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    // Color crossfade
    if (colorAnim) {
      colorAnim.t = Math.min(1, colorAnim.t + dt / 0.45);
      const k = easeInOut(colorAnim.t);
      colorAnim.targets.forEach(([col, to], i) => col.copy(colorAnim.from[i]).lerp(to, k));
      if (colorAnim.t >= 1) colorAnim = null;
    }

    // Sip: tilt toward the viewer-side, drink, return
    let tilt = 0;
    if (sip) {
      sip.t += dt;
      const T_UP = 0.9, T_HOLD = 1.5, T_DOWN = 0.9;
      if (sip.t < T_UP) tilt = easeInOut(sip.t / T_UP);
      else if (sip.t < T_UP + T_HOLD) {
        tilt = 1;
        const k = (sip.t - T_UP) / T_HOLD;
        fill = fillTarget = sip.startFill - sip.drink * k;
        emitDrops(dt);
      } else if (sip.t < T_UP + T_HOLD + T_DOWN) tilt = 1 - easeInOut((sip.t - T_UP - T_HOLD) / T_DOWN);
      else sip = null;
    }
    pivot.rotation.z = -tilt * 1.75; // ~100°, spout (+x) goes down
    pivot.position.set(tilt * 0.04, 0.15 + tilt * 0.02, 0);
    pivot.scale.setScalar(1 - tilt * 0.24); // ease back so the tilted bottle stays in frame

    // Fill level eases toward its target (refill)
    if (!sip) fill += (fillTarget - fill) * Math.min(1, dt * 1.6);
    if (levelMeter) levelMeter.style.setProperty('--level', fill.toFixed(3));

    // Water surface: a world-horizontal plane through the fill point on the bottle's axis,
    // so the water stays level while the bottle tilts.
    const ySurf = liqMin + (liqMax - liqMin) * fill;
    bottle.updateWorldMatrix(true, false);
    tmpV.set(0, ySurf, 0).applyMatrix4(bottle.matrixWorld);
    levelPlane.constant = tmpV.y;
    // Small slosh while the bottle is moving
    levelPlane.normal.set(Math.sin(t * 7) * 0.03 * tilt, -1, 0).normalize();

    // Bubbles
    fizz += (fizzTarget - fizz) * Math.min(1, dt * 2.5);
    const active = Math.round(MAX_BUBBLES * Math.min(1, 0.08 + fizz));
    bubbles.count = B.length ? active : 0;
    for (let i = 0; i < bubbles.count; i++) {
      const b = B[i];
      b.y += b.v * (0.6 + fizz * 1.8) * dt;
      b.ph += dt * 6;
      const wob = 0.0012 * Math.sin(b.ph);
      if (b.y > ySurf - 0.001 || b.y > liqMax) spawnBubble(b, false);
      const grow = Math.min(1, (b.y - liqMin) / 0.02);
      dummy.position.set(b.x + wob, b.y, b.z + wob * 0.6);
      dummy.scale.setScalar(b.r * (0.4 + 0.6 * grow) * (0.7 + fizz * 0.5));
      dummy.updateMatrix();
      bubbles.setMatrixAt(i, dummy.matrix);
    }
    bubbles.instanceMatrix.needsUpdate = true;

    updateDrops(dt);
    controls.update();
    renderer.render(scene, camera);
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
    // Keep the whole bottle in frame on narrow screens
    camera.fov = w / h < 0.8 ? 40 : 32;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  applyColor(colorKey, true);
  frame();

  function setStatus(msg) {
    if (status) status.textContent = msg;
  }
}

function easeInOut(x) {
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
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
