// Genovus Data Center Hall (from vision v0.3; staff Data Center Hall tab). three.js r184, everything procedural:
// no third-party models or textures, so no licence questions. Real-world proportions in metres: 19" 42U racks
// (0.6 x 1.2 x 2.0 m), 600 mm raised-floor tiles with perforated cold-aisle tiles, glass cold-aisle containment,
// ladder trays + fibre raceway overhead, linear LED fixtures as area lights, cooling units on the end wall, and an
// EXPANSION BAY of empty rack frames that lights up when a scope triggers growth.
// STUDIO EDGE: the two real machines (Lenovo laptop = console node, RTX 5070 desktop "Sovi" = compute node) on a staff
// bench at the entrance, cabled to the core network rack. Their lamps, GPU glow and uplink pulse follow the same heartbeat
// snapshot as the Console's Machines panel (setNodes); nothing on the bench animates without a real signal behind it.
// createHall(el, { racks, onPick }) -> { dispose, setExpansion(bool), setNodes(snapshot) }
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

const U = 0.04445;                  // one rack unit
const RACK = { w: 0.6, d: 1.2, h: 2.0 };
const C = { amber: 0xffa31a, orange: 0xff5a20, green: 0x3dd691, blue: 0x6aa8ff, white: 0xdfe9ff, red: 0xff5d5d };

// ---------- procedural textures ----------
function tex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const noise = (g, w, h, a = 0.04) => { const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const n = (Math.random() - 0.5) * 255 * a; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0); };

const floorTile = (perf) => tex(512, 512, (g, w, h) => {
  g.fillStyle = '#5b6068'; g.fillRect(0, 0, w, h); noise(g, w, h, 0.05);
  if (perf) { g.fillStyle = '#16181c'; for (let y = 34; y < h - 20; y += 22) for (let x = 34; x < w - 20; x += 22) { g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); } }
  g.strokeStyle = '#202328'; g.lineWidth = 10; g.strokeRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 2; g.strokeRect(9, 9, w - 18, h - 18);
});
const perfDoor = () => { const t = tex(96, 96, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000';
  for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) { const x = q * 24 + (r % 2 ? 12 : 0) + 6, y = r * 24 + 12; g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.lineTo(x + 9.5 * Math.cos(a), y + 9.5 * Math.sin(a)); } g.fill(); } }, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(RACK.w / 0.024, RACK.h / 0.024); return t; };

// server front panels: [colour map, emissive map, led list in uv (0..1)]
const FRONT = {};
function front(kind) {
  if (FRONT[kind]) return FRONT[kind];
  const hu = { gpu4u: 4, gpu2u: 2, ws4u: 4, jbod2u: 2, switch1u: 1, patch1u: 1, blank1u: 1 }[kind];
  const W = 1024, H = Math.round(W * hu * U / 0.482), leds = [];
  const ears = (g) => { g.fillStyle = '#2a2e35'; g.fillRect(0, 0, 34, H); g.fillRect(W - 34, 0, 34, H); g.fillStyle = '#0c0d10'; for (const x of [17, W - 17]) for (const y of [H * 0.25, H * 0.75]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); } };
  const color = tex(W, H, (g) => {
    g.fillStyle = '#17191e'; g.fillRect(0, 0, W, H);
    if (kind === 'gpu4u') {           // honeycomb intake across the face, status column, pull handles
      g.fillStyle = '#0a0b0d'; g.fillRect(60, 10, W - 210, H - 20);
      g.fillStyle = '#2b3038'; for (let y = 16; y < H - 14; y += 9) for (let x = 66 + ((y / 9) % 2) * 5; x < W - 154; x += 10) { g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; g.lineTo(x + 4.2 * Math.cos(a), y + 4.2 * Math.sin(a)); } g.fill(); }
      g.fillStyle = '#23272e'; g.fillRect(W - 146, 10, 108, H - 20);
      g.fillStyle = '#8d939c'; g.fillRect(W - 128, H * 0.2, 8, H * 0.6); g.fillRect(44, H * 0.2, 8, H * 0.6);
      for (let i = 0; i < 8; i++) leds.push([(W - 100) / W, (18 + i * (H - 36) / 8) / H, 'gpu']);
      leds.push([(W - 70) / W, 0.2, 'status'], [(W - 70) / W, 0.3, 'power']);
    } else if (kind === 'gpu2u') {    // 8 x 2.5" drive bays left, perforated intake right
      for (let i = 0; i < 8; i++) { const x = 50 + i * 48; g.fillStyle = '#0d0e11'; g.fillRect(x, 8, 44, H - 16); g.fillStyle = '#353a43'; g.fillRect(x + 3, 10, 38, H - 30); g.fillStyle = '#5c626c'; g.fillRect(x + 10, H - 18, 24, 6); leds.push([(x + 22) / W, (H - 10) / H, 'drive']); }
      g.fillStyle = '#0a0b0d'; g.fillRect(450, 8, W - 520, H - 16);
      g.fillStyle = '#272b32'; for (let y = 14; y < H - 10; y += 8) for (let x = 456; x < W - 76; x += 8) g.fillRect(x, y, 5, 5);
      leds.push([(W - 56) / W, 0.3, 'gpu'], [(W - 56) / W, 0.6, 'status']);
    } else if (kind === 'ws4u') {     // mesh front, two large intake fans
      g.fillStyle = '#0b0c0f'; g.fillRect(50, 8, W - 100, H - 16);
      for (const cx of [W * 0.32, W * 0.68]) { const r = H * 0.38; g.strokeStyle = '#2f343c'; g.lineWidth = 6; g.beginPath(); g.arc(cx, H / 2, r, 0, 7); g.stroke();
        g.lineWidth = 2; for (let k = 0; k < 7; k++) { const a = k * 0.9; g.beginPath(); g.moveTo(cx, H / 2); g.quadraticCurveTo(cx + r * 0.6 * Math.cos(a + 0.6), H / 2 + r * 0.6 * Math.sin(a + 0.6), cx + r * 0.95 * Math.cos(a), H / 2 + r * 0.95 * Math.sin(a)); g.stroke(); } }
      leds.push([0.9, 0.2, 'gpu'], [0.9, 0.3, 'power']);
    } else if (kind === 'jbod2u') {   // 24 vertical 2.5" trays (the Model Vault)
      const tw = (W - 100) / 24;
      for (let i = 0; i < 24; i++) { const x = 50 + i * tw; g.fillStyle = '#0c0d10'; g.fillRect(x, 6, tw - 3, H - 12); g.fillStyle = '#3a4049'; g.fillRect(x + 3, 10, tw - 9, H - 34); g.fillStyle = '#c47a1c'; g.fillRect(x + 4, H - 20, tw - 11, 5); leds.push([(x + tw / 2) / W, (H - 10) / H, 'drive']); }
    } else if (kind === 'switch1u') { // 48 ports + 4 uplinks
      for (let i = 0; i < 24; i++) for (let r = 0; r < 2; r++) { const x = 120 + i * 30 + Math.floor(i / 6) * 10, y = 7 + r * (H / 2 - 4); g.fillStyle = '#050506'; g.fillRect(x, y, 24, H / 2 - 12); leds.push([(x + 12) / W, (y + (r ? H / 2 - 8 : -2)) / H, 'port']); }
      g.fillStyle = '#050506'; for (let i = 0; i < 4; i++) g.fillRect(W - 210 + i * 40, 10, 32, H - 20);
    } else if (kind === 'patch1u') {
      g.fillStyle = '#0d0e11'; g.fillRect(40, 6, W - 80, H - 12);
      for (let i = 0; i < 24; i++) { g.fillStyle = '#e4c43a'; g.fillRect(70 + i * 36, 14, 22, H - 28); }
    } else { g.fillStyle = '#1c1f25'; g.fillRect(36, 3, W - 72, H - 6); }
    ears(g); noise(g, W, H, 0.03);
  });
  const emissive = tex(W, H, (g) => { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); if (kind === 'gpu4u' || kind === 'gpu2u') { g.fillStyle = '#3dd691'; g.fillRect(W - 66, H * 0.8, 6, 4); } });
  return (FRONT[kind] = { hu, color, emissive, leds });
}

// ---------- scene ----------
export function createHall(el, opts = {}) {
  RectAreaLightUniformsLib.init();
  const W = () => el.clientWidth, H = () => el.clientHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio || 1)); renderer.setSize(W(), H());
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  el.appendChild(renderer.domElement);
  const css = new CSS2DRenderer(); css.setSize(W(), H()); css.domElement.className = 'hall-labels'; el.appendChild(css.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050608); scene.fog = new THREE.Fog(0x050608, 9, 26);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.22;

  const camera = new THREE.PerspectiveCamera(48, W() / H(), 0.05, 80);
  const controls = new OrbitControls(camera, css.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.62; controls.minDistance = 0.6; controls.maxDistance = 14;
  let autoplay = true; controls.addEventListener('start', () => (autoplay = false));

  const M = {
    rack: new THREE.MeshStandardMaterial({ color: 0x0f1114, metalness: 0.55, roughness: 0.48 }),
    rackInner: new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9 }),
    chassis: new THREE.MeshStandardMaterial({ color: 0x1a1d22, metalness: 0.6, roughness: 0.42 }),
    door: new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.7, roughness: 0.35, alphaMap: perfDoor(), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    chrome: new THREE.MeshStandardMaterial({ color: 0x3a3f47, metalness: 0.9, roughness: 0.3 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xbfd6ff, metalness: 0, roughness: 0.06, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide }),
    alu: new THREE.MeshStandardMaterial({ color: 0x8a919b, metalness: 0.9, roughness: 0.35 }),
    tray: new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.8, roughness: 0.4 }),
    fibre: new THREE.MeshStandardMaterial({ color: 0xb08412, metalness: 0.15, roughness: 0.6 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.7 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.8, metalness: 0.1 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.9 }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xeaf2ff, toneMapped: false }),
  };

  // floor: 600 mm tiles, perforated column down the cold aisle
  const LEN = 7.2, ROOM_L = 15;
  const fl = floorTile(false); fl.wrapS = fl.wrapT = THREE.RepeatWrapping; fl.repeat.set(9 / 0.6, ROOM_L / 0.6);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(9, ROOM_L), new THREE.MeshStandardMaterial({ map: fl, roughness: 0.32, metalness: 0.15 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const perfMat = new THREE.MeshStandardMaterial({ map: floorTile(true), roughness: 0.4, metalness: 0.2 });
  const perfG = new THREE.PlaneGeometry(0.6, 0.6);
  for (let z = -LEN / 2 + 0.3; z < LEN / 2; z += 0.6) { const t = new THREE.Mesh(perfG, perfMat); t.rotation.x = -Math.PI / 2; t.position.set(0, 0.002, z); scene.add(t); }

  // room shell
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(9, ROOM_L), M.ceiling); ceil.rotation.x = Math.PI / 2; ceil.position.y = 3.6; scene.add(ceil);
  for (const x of [-4.5, 4.5]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_L, 3.6), M.wall); w.position.set(x, 1.8, 0); w.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2; scene.add(w); }
  const endWall = new THREE.Mesh(new THREE.PlaneGeometry(9, 3.6), M.wall); endWall.position.set(0, 1.8, -ROOM_L / 2); scene.add(endWall);

  // LEDs: one instanced mesh for every status light in the room
  const ledList = [];
  const dummy = new THREE.Object3D();
  const LED_COL = { drive: C.blue, gpu: C.amber, status: C.green, power: C.white, port: C.green };

  // servers are instanced per kind: one draw for every chassis body + one for every front panel of that kind
  const INST = {};   // kind -> [{rack, y}]
  function addBlanks(rack, yU, n) { for (let i = 0; i < n; i++) (INST.blank1u ??= []).push({ rack, y: yU + i }); }
  function addServer(rack, kind, yU) {
    const f = front(kind), h = f.hu * U - 0.002;
    (INST[kind] ??= []).push({ rack, y: yU });
    for (const [u, v, kindLed] of f.leds) ledList.push({ rack, local: new THREE.Vector3(-0.241 + u * 0.482, 0.1 + yU * U + h - v * h, RACK.d / 2 - 0.049), type: kindLed });
    return f.hu;
  }
  function buildServers() {
    const m = new THREE.Matrix4(), local = new THREE.Matrix4();
    for (const [kind, list] of Object.entries(INST)) {
      const f = front(kind), h = f.hu * U - 0.002, blank = kind === 'blank1u';
      const face = new THREE.MeshStandardMaterial({ map: f.color, emissiveMap: f.emissive, emissive: 0xffffff, emissiveIntensity: 1.2, metalness: 0.5, roughness: 0.5 });
      const faces = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.482, h), face, list.length);
      const bodies = blank ? null : new THREE.InstancedMesh(new THREE.BoxGeometry(0.482, h, 0.9), M.chassis, list.length);
      list.forEach(({ rack, y }, i) => {
        const cy = 0.1 + y * U + h / 2;
        local.makeTranslation(0, cy, RACK.d / 2 - 0.05); faces.setMatrixAt(i, m.multiplyMatrices(rack.matrixWorld, local));
        if (bodies) { local.makeTranslation(0, cy, RACK.d / 2 - 0.05 - 0.4505); bodies.setMatrixAt(i, m.multiplyMatrices(rack.matrixWorld, local)); }
      });
      scene.add(faces); if (bodies) scene.add(bodies);
    }
  }

  const placards = [];
  const ROLE_COL = { gpu: 0xffa31a, vault: 0x6aa8ff, archive: 0x8fb4e8, network: 0x3dd691, qc: 0xb18cff, review: 0xff7a45, rnd: 0xff5a20, expansion: 0xffa31a, legacy: 0x6b7280 };
  const hitGeo = new THREE.BoxGeometry(RACK.w, RACK.h, RACK.d), hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const roofGeo = new THREE.PlaneGeometry(RACK.w - 0.04, RACK.d - 0.04);
  function makeRack({ id, label, fill, door = true, expansion = false, role = 'gpu', gpu = null }, x, z, faceX) {
    const g = new THREE.Group();
    const hit = new THREE.Mesh(hitGeo, hitMat); hit.position.y = RACK.h / 2; hit.userData.rackId = id; g.add(hit); hits.push(hit);
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(RACK.w + 0.02, RACK.h + 0.02, RACK.d + 0.02)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false }));
    outline.position.y = RACK.h / 2; g.add(outline);
    const roofTile = new THREE.Mesh(roofGeo, new THREE.MeshBasicMaterial({ color: ROLE_COL[role] ?? 0x888888, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
    roofTile.rotation.x = -Math.PI / 2; roofTile.position.y = RACK.h + 0.025; g.add(roofTile);
    // frame: posts, roof, plinth, side panels, dark interior
    const post = new THREE.BoxGeometry(0.045, RACK.h, 0.045);
    for (const px of [-RACK.w / 2 + 0.022, RACK.w / 2 - 0.022]) for (const pz of [-RACK.d / 2 + 0.022, RACK.d / 2 - 0.022]) { const p = new THREE.Mesh(post, M.rack); p.position.set(px, RACK.h / 2, pz); g.add(p); }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(RACK.w, 0.04, RACK.d), M.rack); roof.position.y = RACK.h; g.add(roof);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(RACK.w, 0.08, RACK.d), M.rack); plinth.position.y = 0.04; g.add(plinth);
    if (!expansion) {
      for (const sx of [-1, 1]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.012, RACK.h - 0.1, RACK.d - 0.06), M.rack); s.position.set(sx * (RACK.w / 2 - 0.006), RACK.h / 2, 0); g.add(s); }
      const back = new THREE.Mesh(new THREE.PlaneGeometry(RACK.w - 0.03, RACK.h - 0.1), M.rackInner); back.position.set(0, RACK.h / 2, -RACK.d / 2 + 0.03); g.add(back);
      let u = 0; for (const kind of fill) u += addServer(g, kind, u);
      addBlanks(g, u, 42 - u);
    }
    if (door) {
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(RACK.w - 0.02, RACK.h - 0.12), M.door); dm.position.set(0, RACK.h / 2, RACK.d / 2 + 0.012); g.add(dm);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.16, 0.022), M.chrome); handle.position.set(RACK.w / 2 - 0.06, 1.05, RACK.d / 2 + 0.024); g.add(handle);
      const lock = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 12), M.chrome); lock.rotation.x = Math.PI / 2; lock.position.set(RACK.w / 2 - 0.06, 1.2, RACK.d / 2 + 0.03); g.add(lock);
    }
    if (expansion) {
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(RACK.w - 0.02, 0.001, RACK.d - 0.02)), new THREE.LineBasicMaterial({ color: C.amber, transparent: true, opacity: 0.9, toneMapped: false }));
      line.position.y = 0.09; line.userData.pulse = true; g.add(line);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(RACK.w - 0.08, 0.012, 0.012), new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, toneMapped: false }));
      bar.position.set(0, RACK.h - 0.03, RACK.d / 2 - 0.01); bar.userData.pulse = true; g.add(bar);
    }
    // top cable exits into the ladder tray
    if (!expansion) for (const cx of [-0.15, 0, 0.15]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.4, 10), M.cable); c.position.set(cx, RACK.h + 0.2, -RACK.d / 2 + 0.2); c.userData.overhead = true; g.add(c); }
    g.position.set(x, 0, z); g.rotation.y = faceX > 0 ? Math.PI / 2 : -Math.PI / 2; scene.add(g);
    // rack ID placard above the door, like the real thing
    const tag = document.createElement('div'); tag.className = 'rack-tag' + (expansion ? ' exp' : ''); tag.innerHTML = `<b>${id}</b><span>${label}</span>`;
    const o = new CSS2DObject(tag); o.position.set(0, RACK.h + 0.07, RACK.d / 2); g.add(o); placards.push(o);
    g.userData = { id, label, expansion, role, gpu, outline, roofTile, tag: o, baseColor: ROLE_COL[role] ?? 0x888888 };
    rackById[id] = g;
    return g;
  }

  // Row A (fronts face +x into the cold aisle) and Row B (face -x). 12 racks each, 0.6 m pitch.
  const n4 = (k, n) => Array(n).fill(k);
  const GPU4 = [...n4('switch1u', 1), ...n4('gpu4u', 8)], GPU2 = [...n4('switch1u', 1), ...n4('gpu2u', 16)], WS = [...n4('switch1u', 1), ...n4('ws4u', 9)];
  const NET = [...n4('patch1u', 4), ...n4('switch1u', 8), ...n4('patch1u', 4)], JB = n4('jbod2u', 18);
  const rowA = [
    { id: 'A01', label: 'H200 · on call', role: 'gpu', gpu: 'H200', fill: GPU4 }, { id: 'A02', label: 'H200 · on call', role: 'gpu', gpu: 'H200', fill: GPU4 },
    { id: 'A03', label: 'RTX PRO 6000 · workhorse', role: 'gpu', gpu: 'RTX PRO 6000', fill: GPU2 }, { id: 'A04', label: 'RTX PRO 6000 · workhorse', role: 'gpu', gpu: 'RTX PRO 6000', fill: GPU2 },
    { id: 'A05', label: 'RTX PRO 6000 · workhorse', role: 'gpu', gpu: 'RTX PRO 6000', fill: GPU2 }, { id: 'A06', label: 'RTX PRO 6000 · workhorse', role: 'gpu', gpu: 'RTX PRO 6000', fill: GPU2 },
    { id: 'A07', label: 'RTX 4090 · keys & finishing', role: 'gpu', gpu: 'RTX 4090', fill: WS }, { id: 'A08', label: 'RTX 4090 · keys & finishing', role: 'gpu', gpu: 'RTX 4090', fill: WS },
    { id: 'A09', label: 'Core network · bridge', role: 'network', fill: NET },
    { id: 'A10', label: 'Model Vault · tldgdm1tet', role: 'vault', fill: JB }, { id: 'A11', label: 'Model Vault · tldgdm1tet', role: 'vault', fill: JB }, { id: 'A12', label: 'Model Vault · tldgdm1tet', role: 'vault', fill: JB },
  ];
  const rowB = [
    { id: 'B01', label: 'RTX PRO 6000 · fleet', role: 'gpu', gpu: 'RTX PRO 6000', fill: GPU2 }, { id: 'B02', label: 'RTX PRO 6000 · fleet', role: 'gpu', gpu: 'RTX PRO 6000', fill: GPU2 },
    { id: 'B03', label: 'H100 · legacy (other region)', role: 'legacy', gpu: 'H100', fill: GPU4 }, { id: 'B04', label: 'Continuity gate · QC', role: 'qc', gpu: 'RTX 4090', fill: WS },
    { id: 'B05', label: 'Archive · finals', role: 'archive', fill: JB }, { id: 'B06', label: 'Archive · finals', role: 'archive', fill: JB },
    { id: 'B07', label: 'Review bay · render', role: 'review', gpu: 'RTX 4090', fill: WS }, { id: 'B08', label: 'Edge & security', role: 'network', fill: [...n4('patch1u', 4), ...n4('switch1u', 6)] },
    { id: 'B09', label: 'Digital Actor · R&D', role: 'rnd', gpu: 'RTX PRO 6000', fill: [...n4('switch1u', 1), ...n4('gpu2u', 8)] },
  ];
  const racks = [], hits = [], rackById = {};
  rowA.forEach((r, i) => racks.push(makeRack(r, -1.5, -LEN / 2 + 0.3 + i * 0.6, +1)));
  rowB.forEach((r, i) => racks.push(makeRack(r, 1.5, -LEN / 2 + 0.3 + i * 0.6, -1)));
  for (let i = rowB.length; i < 12; i++) racks.push(makeRack({ id: `B${String(i + 1).padStart(2, '0')}`, label: 'EXPANSION BAY', role: 'expansion', fill: [], door: false, expansion: true }, 1.5, -LEN / 2 + 0.3 + i * 0.6, -1));

  // ---------- STUDIO EDGE bench: the two studio machines, at the entrance left of the cold aisle
  // console texture for both screens: the house dark panel with orange bars, so the bench reads as "running the Console"
  const consoleTex = tex(512, 320, (g, w, h) => {
    g.fillStyle = '#0b0c10'; g.fillRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#ff5a20'); gr.addColorStop(1, '#ffa31a');
    g.fillStyle = gr; g.fillRect(0, 0, w, 10);
    g.fillStyle = '#16181d'; for (const [x, y, bw, bh] of [[16, 26, 140, 280], [168, 26, 328, 130], [168, 168, 160, 138], [336, 168, 160, 138]]) g.fillRect(x, y, bw, bh);
    g.fillStyle = gr; for (let i = 0; i < 6; i++) g.fillRect(28, 44 + i * 40, 60 + ((i * 37) % 60), 8);
    g.fillStyle = '#3dd691'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(184, 186 + i * 24, 5, 0, 7); g.fill(); }
    g.strokeStyle = '#ffa31a'; g.lineWidth = 3; g.beginPath(); for (let x = 0; x < 300; x += 12) g.lineTo(184 + x, 120 - 50 * Math.abs(Math.sin(x / 40))); g.stroke();
  });
  const NODE_STATE = { operational: C.green, building: C.amber, late: 0xf3c476, stale: 0x6b7280, planned: 0x3a3f47 };
  const BENCH = { x: -2.05, z: 5.15 };
  const bench = new THREE.Group(); bench.position.set(BENCH.x, 0, BENCH.z); scene.add(bench);
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.8), new THREE.MeshStandardMaterial({ color: 0x1b1e24, metalness: 0.35, roughness: 0.55 })); top.position.y = 0.76; bench.add(top);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.012, 0.012), new THREE.MeshBasicMaterial({ color: C.orange, toneMapped: false })); edge.position.set(0, 0.785, 0.4); bench.add(edge);
  // task light: a linear fixture over the bench (the room's lights hang over the aisles, so the bench needs its own)
  const benchLamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.03, 0.08), M.lamp); benchLamp.position.set(0, 2.3, 0.1); benchLamp.userData.overhead = true; bench.add(benchLamp);
  const benchLight = new THREE.RectAreaLight(0xe6efff, 6, 1.4, 0.5); benchLight.position.set(0, 2.25, 0.25); benchLight.rotation.x = -Math.PI / 2; bench.add(benchLight);
  for (const lx of [-0.9, 0.9]) for (const lz of [-0.35, 0.35]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.74, 0.04), M.rack); leg.position.set(lx, 0.37, lz); bench.add(leg); }
  const screenMat = () => new THREE.MeshBasicMaterial({ map: consoleTex, toneMapped: false, color: 0x777777 });
  const nodeUnits = {};
  function makeNode(id, label, build, x) {
    const g = new THREE.Group(); g.position.set(x, 0.78, 0); bench.add(g);
    const parts = build(g);
    // status lamp on the bench's front edge, the same states as the Console's Lamp (operational / building / stale / planned)
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.016, 0.01), new THREE.MeshBasicMaterial({ color: NODE_STATE.planned, toneMapped: false }));
    lamp.position.set(0, -0.02, 0.41); g.add(lamp);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.75, 0.8), hitMat); hit.position.y = 0.33; hit.userData.rackId = id; g.add(hit); hits.push(hit);
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.82, 0.77, 0.82)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false }));
    outline.position.y = 0.33; g.add(outline);
    const roofTile = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78), new THREE.MeshBasicMaterial({ color: 0xe8ecf2, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
    roofTile.rotation.x = -Math.PI / 2; roofTile.position.y = 0.002; g.add(roofTile);   // a pad on the bench top, under the machine
    const tag = document.createElement('div'); tag.className = 'rack-tag node'; tag.innerHTML = `<b>${id}</b><span>${label}</span>`;
    const o = new CSS2DObject(tag); o.position.set(0, 0.86, 0.1); g.add(o); placards.push(o);
    g.userData = { id, label, expansion: false, role: 'node', gpu: null, outline, roofTile, tag: o, baseColor: 0x9aa3ae };
    rackById[id] = g; racks.push(g);
    nodeUnits[id] = { g, lamp, ...parts, state: 'planned', gpuUtil: 0, online: false };
  }
  // N01 laptop: open clamshell, screen toward the aisle
  makeNode('N01', 'Laptop · Lenovo · console', (g) => {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.022, 0.25), M.chassis); base.position.set(0, 0.011, 0.05); g.add(base);
    const lid = new THREE.Group(); lid.position.set(0, 0.022, -0.075); lid.rotation.x = -0.32; g.add(lid);
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.01), M.chassis); shell.position.y = 0.12; lid.add(shell);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.205), screenMat()); screen.position.set(0, 0.12, 0.0055); lid.add(screen);
    const keys = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.1), new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.8 })); keys.rotation.x = -Math.PI / 2; keys.position.set(0, 0.0225, 0.02); g.add(keys);
    return { screens: [screen], glow: null };
  }, -0.5);
  // N02 desktop: mid tower with a glass side panel (GPU glow follows real GPU load) + a monitor on the Console
  makeNode('N02', 'Desktop · Sovi · RTX 5070', (g) => {
    const tower = new THREE.Group(); tower.position.set(0.18, 0, -0.05); tower.rotation.y = -0.35; g.add(tower);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.47, 0.46), M.chassis); body.position.y = 0.235; tower.add(body);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), new THREE.MeshPhysicalMaterial({ color: 0x9fb0c8, roughness: 0.05, transparent: true, opacity: 0.18, depthWrite: false }));
    glass.rotation.y = -Math.PI / 2; glass.position.set(-0.1115, 0.24, 0); tower.add(glass);
    const glowMat = new THREE.MeshBasicMaterial({ color: C.amber, transparent: true, opacity: 0.1, toneMapped: false });
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.3), new THREE.MeshStandardMaterial({ color: 0x23262d, metalness: 0.6, roughness: 0.4 })); card.position.set(-0.03, 0.2, 0.02); tower.add(card);
    const cardGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.012), glowMat); cardGlow.rotation.y = -Math.PI / 2; cardGlow.position.set(-0.056, 0.25, 0.02); tower.add(cardGlow);
    for (const fz of [-0.12, 0.0, 0.12]) { const fan = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.045, 24), glowMat); fan.rotation.y = -Math.PI / 2; fan.position.set(-0.056, 0.17, fz + 0.02); tower.add(fan); }
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.36, 0.004), new THREE.MeshBasicMaterial({ color: C.orange, toneMapped: false })); front.position.set(0.0, 0.25, 0.231); front.rotation.y = Math.PI / 2; tower.add(front);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.04), M.chrome); stand.position.set(-0.17, 0.08, -0.2); g.add(stand);
    const mon = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.02), M.chassis); mon.position.set(-0.17, 0.3, -0.2); g.add(mon);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.47, 0.27), screenMat()); screen.position.set(-0.17, 0.3, -0.189); g.add(screen);
    return { screens: [screen], glow: glowMat };
  }, 0.45);
  // uplink: bench -> overhead tray -> core network rack A09; a pulse rides it while a machine's heartbeat is current
  const a09 = rackById.A09.position;
  const upCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(BENCH.x, 0.78, BENCH.z - 0.38), new THREE.Vector3(BENCH.x, 2.5, BENCH.z - 0.5), new THREE.Vector3(-1.5, 2.55, 3.0), new THREE.Vector3(a09.x, 2.5, a09.z + 0.3), new THREE.Vector3(a09.x, 2.05, a09.z)]);
  const uplink = new THREE.Mesh(new THREE.TubeGeometry(upCurve, 64, 0.012, 6), M.fibre); uplink.userData.overhead = true; scene.add(uplink);
  const pulses = [0, 1].map(() => { const p = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshBasicMaterial({ color: C.green, toneMapped: false })); p.visible = false; scene.add(p); return p; });
  function setNodes(snap) {
    const byId = Object.fromEntries((snap?.nodes ?? []).map((n) => [n.id, n]));
    for (const [id, nid] of [['N01', 'node:lenovo-genesisarch'], ['N02', 'node:desktop-sovi']]) {
      const u = nodeUnits[id], n = byId[nid];
      u.online = !!n?.online; u.state = !n ? 'planned' : n.health === 'late' ? 'late' : n.online ? (n.status?.busyTask ? 'building' : 'operational') : 'stale';
      u.gpuUtil = n?.online ? (n.status?.gpuUtilPct ?? 0) / 100 : 0;
      u.lamp.material.color.set(NODE_STATE[u.state]);
      for (const s of u.screens) s.material.color.set(u.online ? 0xffffff : n ? 0x2a2a2a : 0x111111);
      if (u.glow) u.glow.color.set(u.state === 'building' ? C.amber : C.orange);
      u.g.userData.node = n ?? null;
      u.g.userData.tag.element.classList.toggle('off', !u.online);
    }
  }
  setNodes(opts.nodes ?? null);

  // cold-aisle containment: glass roof between the rows, sliding glass doors at both ends
  const roofGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.8, LEN), M.glass); roofGlass.rotation.x = Math.PI / 2; roofGlass.position.set(0, 2.06, 0); scene.add(roofGlass);
  for (const zEnd of [-LEN / 2, LEN / 2]) for (const side of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 2.0), M.glass); d.position.set(side * 0.45, 1.03, zEnd); scene.add(d);
    const fr = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.88, 2.0, 0.02)), new THREE.LineBasicMaterial({ color: 0x9aa3ae })); fr.position.copy(d.position); scene.add(fr);
  }
  for (const zEnd of [-LEN / 2, LEN / 2]) { const header = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.06), M.alu); header.position.set(0, 2.06, zEnd); scene.add(header); }

  // overhead: ladder trays above each row, yellow fibre raceway over the aisle, drop cables
  const rungG = new THREE.BoxGeometry(0.4, 0.015, 0.025), railG = new THREE.BoxGeometry(0.02, 0.06, ROOM_L - 3);
  for (const x of [-1.5, 1.5]) {
    for (const s of [-0.2, 0.2]) { const r = new THREE.Mesh(railG, M.tray); r.position.set(x + s, 2.55, 0); scene.add(r); }
    const rungs = new THREE.InstancedMesh(rungG, M.tray, Math.floor((ROOM_L - 3) / 0.3));
    for (let i = 0; i < rungs.count; i++) { dummy.position.set(x, 2.53, -(ROOM_L - 3) / 2 + i * 0.3); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); rungs.setMatrixAt(i, dummy.matrix); }
    rungs.userData.overhead = true; scene.add(rungs);
    for (const b of [-0.1, 0.05]) { const bundle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, ROOM_L - 3, 10), M.cable); bundle.rotation.x = Math.PI / 2; bundle.position.set(x + b, 2.6, 0); scene.add(bundle); }
  }
  for (const [w, h, x, y] of [[0.3, 0.012, 0, 2.8], [0.012, 0.1, -0.144, 2.85], [0.012, 0.1, 0.144, 2.85]]) { const r = new THREE.Mesh(new THREE.BoxGeometry(w, h, LEN), M.fibre); r.position.set(x, y, 0); scene.add(r); }
  for (const [x, c] of [[-0.06, 0xe0e4ea], [0.0, 0x6aa8ff], [0.06, 0xe0e4ea]]) { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, LEN, 8), new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 })); f.rotation.x = Math.PI / 2; f.position.set(x, 2.83, 0); scene.add(f); }
  for (const x of [-0.55, 0.55]) { const drop = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.6), M.fibre); drop.position.set(x, 2.8, -1.2); scene.add(drop); }
  for (let z = -6; z <= 6; z += 1.5) for (const x of [-0.9, 0.9, -2.6, 2.6]) { const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.0, 6), M.alu); rod.position.set(x, 3.1, z); scene.add(rod); }

  // linear LED fixtures as real area lights (cool white over the cold aisle, dimmer over hot aisles)
  const lights = [];
  for (let z = -5.4; z <= 5.4; z += 1.8) for (const [x, k] of [[0, 9], [-2.9, 3.2], [2.9, 3.2]]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 1.2), M.lamp); lamp.position.set(x, 3.3, z); scene.add(lamp);
  }
  for (const [x, k, w] of [[0, 7, 0.5], [-2.9, 2.2, 0.3], [2.9, 2.2, 0.3]]) { const ra = new THREE.RectAreaLight(0xe6efff, k, w, ROOM_L - 2); ra.position.set(x, 3.25, 0); ra.lookAt(x, 0, 0); scene.add(ra); lights.push(ra); }
  // a soft cold-aisle fill so rack fronts read like a lit facility, not a void
  for (const sx of [-1, 1]) { const fillRA = new THREE.RectAreaLight(0xdfe8f5, 1.6, LEN, 1.6); fillRA.position.set(sx * 0.2, 1.1, 0); fillRA.rotation.y = sx * Math.PI / 2; scene.add(fillRA); lights.push(fillRA); }
  const fill = new THREE.HemisphereLight(0x9fb6d8, 0x050608, 0.25); scene.add(fill);
  const warm = new THREE.PointLight(C.amber, 3, 2.2, 2); warm.position.set(1.5, 0.35, LEN / 2 - 0.9); scene.add(warm);   // expansion-bay glow

  // cooling units on the end wall (CRAH): louvred faces + control display
  const louvre = tex(256, 512, (g, w, h) => { g.fillStyle = '#c8ccd2'; g.fillRect(0, 0, w, h); for (let y = 30; y < h - 120; y += 12) { g.fillStyle = '#7b818a'; g.fillRect(14, y, w - 28, 6); } g.fillStyle = '#0d1016'; g.fillRect(70, h - 100, 116, 60); g.fillStyle = '#3dd691'; g.font = 'bold 22px monospace'; g.fillText('18.4°C', 88, h - 62); noise(g, w, h, 0.03); });
  for (const x of [-3.0, -1.0, 1.0, 3.0]) { const unit = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.2, 0.9), [M.alu, M.alu, M.alu, M.alu, new THREE.MeshStandardMaterial({ map: louvre, metalness: 0.3, roughness: 0.5 }), M.alu]); unit.position.set(x, 1.1, -ROOM_L / 2 + 0.5); scene.add(unit); }

  // build the instanced servers and the LED field now that every rack is placed
  scene.updateMatrixWorld(true);
  buildServers();
  const ledMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.006, 0.004), new THREE.MeshBasicMaterial({ toneMapped: false }), ledList.length);
  const tmpC = new THREE.Color();
  ledList.forEach((l, i) => {
    const p = l.local.clone().applyMatrix4(l.rack.matrixWorld);
    dummy.position.copy(p); dummy.quaternion.copy(l.rack.quaternion); dummy.updateMatrix(); ledMesh.setMatrixAt(i, dummy.matrix);
    l.phase = Math.random() * 10; l.rate = { drive: 9 + Math.random() * 14, gpu: 0.8 + Math.random() * 0.6, status: 0, power: 0, port: 4 + Math.random() * 10 }[l.type];
    l.base = new THREE.Color(LED_COL[l.type]); ledMesh.setColorAt(i, l.base);
  });
  scene.add(ledMesh);

  // post: bloom so LEDs and fixtures glow like a real camera sees them
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W(), H(), { samples: 4, type: THREE.HalfFloatType }));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(W(), H()), 0.55, 0.35, 0.82); composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // camera: a slow walk down the cold aisle at eye height, then a turn toward the expansion bay
  const path = new THREE.CatmullRomCurve3([new THREE.Vector3(0.15, 1.62, 6.6), new THREE.Vector3(0.0, 1.6, 3.2), new THREE.Vector3(-0.2, 1.55, 0.4), new THREE.Vector3(0.1, 1.5, -2.2)]);
  const look = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.4, 1.25, 0), new THREE.Vector3(-0.3, 1.2, -3), new THREE.Vector3(0.4, 1.1, -5), new THREE.Vector3(0.5, 1.0, -7)]);
  const start = performance.now(), DUR = 38;
  camera.position.copy(path.getPoint(0)); controls.target.copy(look.getPoint(0));
  if (opts.view === 'expansion') { autoplay = false; camera.position.set(-0.55, 1.55, 5.6); controls.target.set(1.3, 1.0, 2.6); }
  if (opts.view === 'wide') { autoplay = false; camera.position.set(0.1, 1.65, 6.4); controls.target.set(-0.2, 1.2, -1); }
  if (opts.view === 'rack') { autoplay = false; camera.position.set(-0.25, 1.3, -0.9); controls.target.set(-1.0, 1.15, -1.5); }

  const _v = new THREE.Vector3();
  // everything above the racks fades out in map view so the floor plan reads from above
  const overhead = scene.children.filter((o) => !o.isLight && !(o.userData && o.userData.id) && !o.isInstancedMesh && (o.position.y > 2.0));
  scene.traverse((o) => { if (o.userData.overhead) overhead.push(o); });
  const zoneTag = (text, x, y, z, cls = '') => { const e = document.createElement('div'); e.className = 'zone-tag ' + cls; e.textContent = text; const o = new CSS2DObject(e); o.position.set(x, y, z); o.visible = false; scene.add(o); return o; };
  const zones = [zoneTag('ROW A · GPU, network, Model Vault', -1.5, 0.05, LEN / 2 + 0.75), zoneTag('COLD AISLE · contained', 0, 0.05, LEN / 2 + 0.75),
    zoneTag('ROW B · fleet, QC, archive, review, R&D', 1.5, 0.05, -LEN / 2 - 0.75), zoneTag('HOT AISLE', -3.4, 0.05, -1.5), zoneTag('HOT AISLE', 3.4, 0.05, 1.5),
    zoneTag('COOLING · 4 × CRAH · 18.4 °C supply', 0, 0.05, -ROOM_L / 2 + 1.3), zoneTag('EXPANSION BAY · B10–B12', 2.35, 0.05, LEN / 2 - 0.9, 'exp'),
    zoneTag('STUDIO EDGE · laptop + desktop', BENCH.x, 0.05, BENCH.z + 0.85)];
  let mode = 'walk', tween = null, selectedId = null, lit = new Set(), litColor = 0xffa31a;
  const MAP_POS = new THREE.Vector3(8.4, 13.5, 9.6), MAP_TGT = new THREE.Vector3(1.8, 0, -0.6);   // room sits left of the details drawer
  function setMode(m) {
    if (m === mode) return; mode = m; autoplay = false;
    const to = m === 'map' ? { p: MAP_POS.clone(), t: MAP_TGT.clone() } : { p: new THREE.Vector3(0.15, 1.62, 6.4), t: new THREE.Vector3(-0.2, 1.2, -1) };
    tween = { p0: camera.position.clone(), t0: controls.target.clone(), ...to, s: performance.now(), d: 1400 };
    controls.maxPolarAngle = m === 'map' ? Math.PI * 0.42 : Math.PI * 0.62; controls.maxDistance = m === 'map' ? 24 : 14;
    overhead.forEach((o) => (o.visible = m !== 'map')); zones.forEach((z) => (z.visible = m === 'map'));
    scene.fog.near = m === 'map' ? 30 : 9; scene.fog.far = m === 'map' ? 60 : 26;
    restyle();
  }
  function restyle() {
    for (const r of racks) {
      const u = r.userData, isLit = lit.has(u.id), isSel = selectedId === u.id;
      u.outline.material.opacity = isSel ? 1 : isLit ? 0.85 : 0;
      u.outline.material.color.set(isSel ? 0xffffff : litColor);
      const pad = u.role === 'node' ? 0.3 : 1;   // the bench pads sit at desk height under bloom: keep them a tint, not a light box
      u.roofTile.material.opacity = pad * (mode === 'map' ? (lit.size ? (isLit || isSel ? 0.95 : 0.12) : 0.7) : 0);
      u.roofTile.material.color.set(isSel ? 0xffffff : u.baseColor);
      u.tag.element.classList.toggle('lit', isLit || isSel);
    }
  }
  function focusRack(id) {
    const r = rackById[id]; if (!r) return; autoplay = false;
    const p = r.getWorldPosition(new THREE.Vector3()); const face = p.x < 0 ? 1 : -1;
    // studio machines sit on the bench facing the entrance: frame them from the front, a little above desk height
    const to = r.userData.role === 'node' ? (mode === 'map' ? { p: new THREE.Vector3(p.x + 1.6, 4.2, p.z + 3.4), t: new THREE.Vector3(p.x, 0.9, p.z) } : { p: new THREE.Vector3(p.x + 0.55, 1.6, p.z + 2.2), t: new THREE.Vector3(p.x - 0.1, 0.95, p.z - 0.1) })
      : mode === 'map' ? { p: new THREE.Vector3(p.x + face * 3.2, 7.5, p.z + 4.2), t: new THREE.Vector3(p.x, 0.8, p.z) }
      : { p: new THREE.Vector3(p.x + face * 1.55, 1.45, p.z + 0.9), t: new THREE.Vector3(p.x, 1.1, p.z) };
    tween = { p0: camera.position.clone(), t0: controls.target.clone(), ...to, s: performance.now(), d: 1100 };
  }
  // click a rack: pick on pointer up when the pointer barely moved (so orbit drags don't select)
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  css.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  css.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const rc = el.getBoundingClientRect(); ndc.set(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
    ray.setFromCamera(ndc, camera); const hit = ray.intersectObjects(hits, false)[0];
    selectedId = hit ? hit.object.userData.rackId : null; restyle();
    opts.onPick?.(selectedId ? rackMeta(selectedId) : null);
  });
  const rackMeta = (id) => { const u = rackById[id].userData; return { id: u.id, label: u.label, role: u.role, gpu: u.gpu, expansion: u.expansion, node: u.node ?? null }; };
  let raf = 0, expansionOn = opts.expansion ?? true;
  const pulse = racks.filter((r) => r.userData.expansion).flatMap((r) => r.children.filter((c) => c.userData.pulse));
  function frame(now) {
    const t = (now - start) / 1000;
    if (tween) { const k = Math.min(1, (now - tween.s) / tween.d), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      camera.position.lerpVectors(tween.p0, tween.p, e); controls.target.lerpVectors(tween.t0, tween.t, e); if (k >= 1) tween = null; }
    if (autoplay) { const u = (t % DUR) / DUR, e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; camera.position.copy(path.getPoint(e)); controls.target.copy(look.getPoint(e)); }
    controls.update();
    ledList.forEach((l, i) => {
      let k = 1;
      if (l.type === 'drive' || l.type === 'port') k = Math.sin(t * l.rate + l.phase) > 0.35 ? 1.6 : 0.25;
      else if (l.type === 'gpu') k = 0.55 + 0.6 * (0.5 + 0.5 * Math.sin(t * l.rate + l.phase));
      const busy = l.rack.userData.busy ?? 0.35; tmpC.copy(l.base).multiplyScalar(k * (1.2 + 2.2 * busy)); ledMesh.setColorAt(i, tmpC);
    });
    ledMesh.instanceColor.needsUpdate = true;
    const glow = expansionOn ? 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.6)) : 0.08;
    for (const u of Object.values(nodeUnits)) if (u.glow) u.glow.opacity = u.online ? 0.18 + 0.75 * u.gpuUtil * (0.85 + 0.15 * Math.sin(t * 6)) : 0.04;
    pulses.forEach((p, i) => { const u = nodeUnits[i ? 'N02' : 'N01']; p.visible = u.online && mode !== 'map'; if (!p.visible) return;
      const k = ((t / 3.2) + i * 0.5) % 1; p.position.copy(upCurve.getPoint(k)); p.material.color.set(u.state === 'building' ? C.amber : C.green); });
    pulse.forEach((p) => (p.material.opacity = glow)); warm.intensity = expansionOn ? 0.6 + 1.2 * glow : 0;
    for (const o of placards) { const lt = o.element.classList.contains('lit'); const d = o.getWorldPosition(_v).distanceTo(camera.position);
      o.element.style.opacity = mode === 'map' ? (lt ? 1 : 0) : lt ? 1 : d < 3.2 ? 1 : d < 5 ? (5 - d) / 1.8 : 0; }
    composer.render(); css.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  const onResize = () => { camera.aspect = W() / H(); camera.updateProjectionMatrix(); renderer.setSize(W(), H()); composer.setSize(W(), H()); css.setSize(W(), H()); };
  addEventListener('resize', onResize);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null; ro?.observe(el);
  return {
    setExpansion: (v) => (expansionOn = v),
    setNodes,
    setMode, focusRack, getMode: () => mode,
    racks: () => racks.map((r) => rackMeta(r.userData.id)),
    highlight: (ids, color = 0xffa31a) => { lit = new Set(ids || []); litColor = color; restyle(); },
    select: (id) => { selectedId = id; restyle(); if (id) focusRack(id); },
    setBusy: (fn) => { for (const r of racks) r.userData.busy = fn(rackMeta(r.userData.id)); },
    dispose: () => { cancelAnimationFrame(raf); removeEventListener('resize', onResize); ro?.disconnect(); controls.dispose(); composer.dispose?.(); renderer.dispose(); renderer.forceContextLoss?.(); el.innerHTML = ''; },
    stats: { racks: racks.length, leds: ledList.length },
    renderer, scene, composer, bloom, lights,
  };
}
