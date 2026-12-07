/**
 * Fizz Bottle 3D embed: swaps the PNG bottle cutouts for the real 3D model.
 *
 * Mark an <img> with data-fizz-3d-embed. The image stays as the poster and the fallback;
 * once the model is ready a transparent canvas is laid exactly over it and the image is hidden.
 * The colorway follows the image's src (bottle-white = Stone, bottle-black = Onyx,
 * bottle-blue = Pacific), so scripts that swap the src (homepage story swatches, PDP gallery
 * slides) keep working without changes. data-colorway on the img overrides that.
 *
 * Lightweight by design: one shared WebGL renderer however many images are marked (its canvas
 * moves to whichever one is in view), the model is fetched gzipped only when an image nears the
 * viewport, there is no transmission or shadow pass, and it renders only while visible.
 * Motion: a slow turntable that leans toward the pointer; none with prefers-reduced-motion.
 */
import * as THREE from './vendor/three/three.module.min.js';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';

const COLORWAYS = {
  stone: { matte: '#d2cdc3', gloss: '#dad6cd', spout: '#e2ded6' },
  onyx: { matte: '#141619', gloss: '#1a1c20', spout: '#202328' },
  pacific: { matte: '#2a33b6', gloss: '#2f3ac4', spout: '#3843cc' },
};
const MODEL = 'models/fizz-bottle.glb';

const imgs = Array.prototype.slice.call(document.querySelectorAll('img[data-fizz-3d-embed]'));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) {
    return false;
  }
}

async function gzUrl(url) {
  if (typeof DecompressionStream === 'undefined') return url;
  try {
    const res = await fetch(url + '.gz');
    if (!res.ok) return url;
    const buf = new Uint8Array(await res.arrayBuffer());
    let out = buf;
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
      out = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return URL.createObjectURL(new Blob([out]));
  } catch (e) {
    return url;
  }
}

function colorFor(img) {
  const forced = img.getAttribute('data-colorway');
  if (forced && COLORWAYS[forced]) return forced;
  const src = img.currentSrc || img.src || '';
  if (/bottle-black/.test(src)) return 'onyx';
  if (/bottle-blue/.test(src)) return 'pacific';
  return 'stone';
}

if (imgs.length && webglOK()) init();

function init() {
  let renderer = null;
  let scene;
  let camera;
  let spin;
  let tilt;
  let mats;
  let ready = false;
  let loading = false;
  let active = null; // the img the canvas is laid over
  const visible = new Map(); // img -> intersection ratio
  const pointer = { x: 0, y: 0 };
  const clock = new THREE.Clock();

  function setup() {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    const cv = renderer.domElement;
    cv.className = 'fizz-3d-embed-canvas';
    cv.setAttribute('aria-hidden', 'true');
    Object.assign(cv.style, { position: 'absolute', pointerEvents: 'none', opacity: '0', transition: 'opacity .5s ease' });

    scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.75;
    const key = new THREE.DirectionalLight('#ffffff', 1.5);
    key.position.set(0.6, 1.2, 0.9);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#cfe9ff', 1.1);
    rim.position.set(-0.8, 0.6, -0.9);
    scene.add(rim);

    camera = new THREE.PerspectiveCamera(24, 1, 0.01, 20);
    tilt = new THREE.Group();
    spin = new THREE.Group();
    tilt.add(spin);
    scene.add(tilt);

    mats = {
      matte: new THREE.MeshPhysicalMaterial({ roughness: 0.5, specularIntensity: 0.55, sheen: 0.3, sheenRoughness: 0.8 }),
      gloss: new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.15 }),
      spout: new THREE.MeshPhysicalMaterial({ roughness: 0.32, clearcoat: 0.3 }),
      accent: new THREE.MeshStandardMaterial({ color: '#c9ccce', roughness: 0.55 }),
      dark: new THREE.MeshStandardMaterial({ color: '#2b2d31', roughness: 0.35, metalness: 0.6 }),
      brass: new THREE.MeshStandardMaterial({ color: '#c9a35b', roughness: 0.28, metalness: 1 }),
      clear: new THREE.MeshPhysicalMaterial({
        color: '#ffffff', roughness: 0.03, transparent: true, opacity: 0.12, clearcoat: 1, clearcoatRoughness: 0.03,
        envMapIntensity: 2.4, depthWrite: false, side: THREE.DoubleSide,
      }),
      water: new THREE.MeshPhysicalMaterial({
        color: '#cfeef3', roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false, envMapIntensity: 1.6,
      }),
    };
  }

  function applyColor(k) {
    const c = COLORWAYS[k] || COLORWAYS.stone;
    mats.matte.color.set(c.matte);
    mats.gloss.color.set(c.gloss);
    mats.spout.color.set(c.spout);
  }

  function load() {
    if (loading) return;
    loading = true;
    setup();
    gzUrl(MODEL).then((url) =>
      new GLTFLoader().load(
        url,
        (gltf) => {
          const model = gltf.scene;
          model.traverse((o) => {
            if (!o.isMesh) return;
            const name = o.material && o.material.name;
            const m = {
              Color_Matte: mats.matte, Color_Gloss: mats.gloss, Spout: mats.spout, Accent: mats.accent,
              Canister: mats.dark, Canister_Label: mats.dark, Brass: mats.brass, Clear: mats.clear, Liquid: mats.water,
            }[name];
            if (m) o.material = m;
            if (name === 'Clear') o.renderOrder = 3;
            if (name === 'Liquid') o.renderOrder = 2;
          });
          // Centre on the bottle axis, base at y = 0
          const box = new THREE.Box3().setFromObject(model);
          const c = box.getCenter(new THREE.Vector3());
          model.position.set(-c.x, -box.min.y, -c.z);
          spin.add(model);
          const h = box.max.y - box.min.y;
          const w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
          // Frame like the product cutouts: upright, slightly from above, filling ~88% of the height
          const fov = THREE.MathUtils.degToRad(camera.fov);
          const dist = (Math.max(h, w * 1.2) * 0.62) / Math.tan(fov / 2);
          camera.position.set(0, h * 0.62, dist);
          camera.lookAt(0, h * 0.5, 0);
          spin.rotation.y = -0.5;
          ready = true;
          pick();
          tick();
        },
        undefined,
        () => {} // keep the images
      )
    );
  }

  function place() {
    if (!active || !renderer) return;
    const cv = renderer.domElement;
    const parent = active.parentElement;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    if (cv.parentElement !== parent) parent.appendChild(cv);
    const w = active.offsetWidth;
    const h = active.offsetHeight;
    if (!w || !h) return;
    Object.assign(cv.style, { left: active.offsetLeft + 'px', top: active.offsetTop + 'px', width: w + 'px', height: h + 'px' });
    const cs = getComputedStyle(active);
    cv.style.filter = cs.filter !== 'none' ? cs.filter : 'drop-shadow(0 30px 40px rgba(0,0,0,.35))';
    cv.style.zIndex = cs.zIndex === 'auto' ? '1' : cs.zIndex;
    cv.style.transform = cs.transform !== 'none' ? cs.transform : '';
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // The canvas goes to the most visible marked image
  function pick() {
    if (!ready) return;
    let best = null;
    let r = 0;
    visible.forEach((ratio, img) => {
      if (ratio > r) { r = ratio; best = img; }
    });
    if (best === active) return;
    if (active) active.style.visibility = '';
    active = best;
    const cv = renderer.domElement;
    if (!active) {
      cv.style.opacity = '0';
      return;
    }
    applyColor(colorFor(active));
    place();
    renderer.render(scene, camera);
    cv.style.opacity = '1';
    const shown = active;
    setTimeout(() => { if (shown === active) shown.style.visibility = 'hidden'; }, 450); // cross-fade, no blank frame
  }

  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) visible.set(e.target, e.intersectionRatio);
        else visible.delete(e.target);
      });
      if (visible.size) load();
      pick();
    },
    { rootMargin: '200px 0px', threshold: [0, 0.25, 0.5, 0.75, 1] }
  );
  imgs.forEach((img) => io.observe(img));

  // Colour follows src swaps (story swatches, gallery), and layout changes move the canvas
  const mo = new MutationObserver((list) => {
    list.forEach((m) => {
      if (m.target === active) applyColor(colorFor(active));
    });
  });
  imgs.forEach((img) => mo.observe(img, { attributes: true, attributeFilter: ['src', 'srcset', 'data-colorway'] }));
  const ro = new ResizeObserver(() => place());
  imgs.forEach((img) => ro.observe(img));
  window.addEventListener('resize', place);
  window.addEventListener('pointermove', (e) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
  }, { passive: true });

  let lastPlace = 0;
  function tick() {
    requestAnimationFrame(tick);
    const dt = Math.min(clock.getDelta(), 0.05);
    if (!active || document.hidden) return;
    const t = clock.elapsedTime;
    // Follow CSS moves of the image (story chapters animate transforms on the wrapper)
    if (t - lastPlace > 0.25) {
      lastPlace = t;
      place();
    }
    if (!reduceMotion) {
      spin.rotation.y += dt * 0.35;
      tilt.rotation.x += (pointer.y * 0.08 - tilt.rotation.x) * Math.min(1, dt * 3);
      tilt.rotation.z += (-pointer.x * 0.05 - tilt.rotation.z) * Math.min(1, dt * 3);
    }
    renderer.render(scene, camera);
  }
}
