// The Enterprise Brain scene: a translucent Genovus egg holding one constellation per department, Helix as the core,
// production stars placed between the departments that work them, and synapses that carry a pulse ONLY when the
// ledger records a handoff (live) or when history is replayed (labelled by the caller). Plain three.js + bloom.
// mountBrain(root, { labels, onOpen, onSelect, onReplay, reduced }) -> { update(view), pulse(from,to), replay(list, filter),
//   select(id), dispose }. `view` = { depts:[{id,color,state,agents}], links:[{a,b,n,recent}], projects:[{id,color,weights}], size }
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const AMBER = new THREE.Color('#F58C36');
const CORE = new THREE.Vector3(0, -0.12, 0);
const rand = (seed) => { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const hash = (str) => [...str].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261);

// Soft star points with per-point size, alpha and twinkle; additive, so overlapping stars glow.
const starMaterial = () => new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
  vertexShader: `attribute float size; attribute float alpha; attribute float phase; attribute vec3 color;
    varying vec3 vC; varying float vA; uniform float uTime; uniform float uPx;
    void main(){ vC=color; float tw=0.75+0.25*sin(uTime*1.7+phase*6.283); vA=alpha*tw;
      vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=size*uPx*(3.2/-mv.z); gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `varying vec3 vC; varying float vA; void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d);
      float a=smoothstep(0.5,0.0,r); a=a*a; gl_FragColor=vec4(vC*(0.6+1.4*a), a*vA); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
});

function eggGeometry(segments = 96) {
  const pts = [];
  for (let i = 0; i <= 64; i++) {
    const t = (i / 64) * Math.PI;
    const y = -Math.cos(t) * 1.95;
    const r = Math.sin(t) * 1.42 * (1 + 0.13 * Math.cos(t)); // wider at the base, a softer crown: the Genovus egg
    pts.push(new THREE.Vector2(Math.max(r, 0.0001), y));
  }
  return { geo: new THREE.LatheGeometry(pts, segments), profile: pts };
}

const eggMaterial = (side, strength) => new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uColor: { value: AMBER.clone() }, uStrength: { value: strength } },
  vertexShader: `varying vec3 vN; varying vec3 vV; varying float vY; void main(){ vec4 wp=modelMatrix*vec4(position,1.0);
    vN=normalize(mat3(modelMatrix)*normal); vV=normalize(cameraPosition-wp.xyz); vY=position.y; gl_Position=projectionMatrix*viewMatrix*wp; }`,
  fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uStrength; varying vec3 vN; varying vec3 vV; varying float vY;
    void main(){ float f=pow(1.0-abs(dot(normalize(vN),vV)),3.0);
      float scan=smoothstep(0.16,0.0,abs(vY-(mod(uTime*0.32,4.6)-2.3)));       // a slow intelligence scan travels up the shell
      float a=(0.03+f*0.5+scan*0.05)*uStrength; vec3 c=mix(vec3(1.0,0.86,0.72),uColor,0.55+0.45*f)+scan*0.12;
      gl_FragColor=vec4(c*(0.55+f*1.1),a); }`,
  transparent: true, depthWrite: false, side, blending: THREE.AdditiveBlending,
});

export function mountBrain(root, opts = {}) {
  const reduced = !!opts.reduced;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  root.appendChild(renderer.domElement);
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab';
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 0.25, 7.8);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.78, 0.45, 0.22);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // Deep field behind the egg (ambient, not data).
  const field = (() => {
    const n = 900, r = rand(7), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n), phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const th = r() * Math.PI * 2, ph = Math.acos(2 * r() - 1), d = 9 + r() * 14;
      pos.set([d * Math.sin(ph) * Math.cos(th), d * Math.cos(ph) * 0.6, -Math.abs(d * Math.sin(ph) * Math.sin(th)) - 3], i * 3);
      col.set([0.55, 0.62, 0.72], i * 3); size[i] = 0.6 + r() * 1.2; alpha[i] = 0.12 + r() * 0.25; phase[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    const p = new THREE.Points(g, starMaterial()); scene.add(p); return p;
  })();

  const world = new THREE.Group(); scene.add(world);
  const eggGroup = new THREE.Group(); world.add(eggGroup);
  const { geo: eggGeo, profile } = eggGeometry();
  const eggBack = new THREE.Mesh(eggGeo, eggMaterial(THREE.BackSide, 0.3));
  const eggFront = new THREE.Mesh(eggGeo, eggMaterial(THREE.FrontSide, 0.72));
  eggGroup.add(eggBack, eggFront);
  // Latitude rings: the egg's engineered structure.
  const ringMat = new THREE.LineBasicMaterial({ color: '#F5A35E', transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false });
  for (let i = 8; i < 64; i += 8) {
    const { x: r, y } = profile[i]; const pts = [];
    for (let k = 0; k <= 96; k++) { const a = (k / 96) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)); }
    eggGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat));
  }

  // Helix core: a bright heart with a slow corona.
  const coreGroup = new THREE.Group(); coreGroup.position.copy(CORE); world.add(coreGroup);
  const coreStars = (() => {
    const n = 260, r = rand(42), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n), phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(Math.pow(r(), 2.2) * 0.32);
      pos.set([v.x, v.y, v.z], i * 3); const c = new THREE.Color('#FFE2BF').lerp(AMBER, r() * 0.7);
      col.set([c.r, c.g, c.b], i * 3); size[i] = i < 1 ? 26 : 2 + r() * 4; alpha[i] = i < 1 ? 1 : 0.5 + r() * 0.5; phase[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    const p = new THREE.Points(g, starMaterial()); coreGroup.add(p); return p;
  })();

  const linkGroup = new THREE.Group(); world.add(linkGroup);
  const nodes = new Map();      // id -> { kind, pos: Vector3, points, base: Float32Array(alpha), color, state }
  let view = { depts: [], links: [], projects: [], size: 14 };
  let selected = null;

  function deptPositions(ids) {
    // Fibonacci shell inside the egg, stretched to its height; stable for the same department list.
    const n = ids.length, out = new Map();
    ids.forEach((id, i) => {
      const y = 1 - ((i + 0.5) / n) * 2, r = Math.sqrt(1 - y * y), th = i * 2.399963;
      out.set(id, new THREE.Vector3(Math.cos(th) * r * 1.25, y * 1.62 - 0.12, Math.sin(th) * r * 1.25));
    });
    return out;
  }

  function makeCluster(id, center, color, state, agents) {
    const r = rand(hash(id)), n = 340, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n), phase = new Float32Array(n);
    const c = new THREE.Color(color), dim = state === 'dormant' ? 0.3 : state === 'recent' ? 0.72 : 1;
    const nAgents = Math.max(state === 'dormant' ? 0 : 1, Math.min(agents, 12));
    for (let i = 0; i < n; i++) {
      const g = () => (r() + r() + r() - 1.5) * 0.3; // soft gaussian
      const isAgent = i < nAgents;
      const v = isAgent ? new THREE.Vector3(g() * 0.7, g() * 0.7, g() * 0.7) : new THREE.Vector3(g(), g(), g());
      pos.set([center.x + v.x, center.y + v.y, center.z + v.z], i * 3);
      const cc = c.clone().lerp(new THREE.Color('#ffffff'), isAgent ? 0.55 : r() * 0.25);
      col.set([cc.r, cc.g, cc.b], i * 3);
      size[i] = isAgent ? 13 + r() * 4 : 2 + r() * 4.5; alpha[i] = (isAgent ? 1 : 0.35 + r() * 0.65) * dim; phase[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    const p = new THREE.Points(g, starMaterial()); world.add(p);
    return { kind: 'dept', pos: center, points: p, base: alpha.slice(), color: c, state };
  }

  function makeProject(id, center, color, open) {
    const r = rand(hash(id)), n = 26, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n), phase = new Float32Array(n);
    const c = new THREE.Color(color || '#ffffff');
    for (let i = 0; i < n; i++) {
      const v = i === 0 ? new THREE.Vector3() : new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.14);
      pos.set([center.x + v.x, center.y + v.y, center.z + v.z], i * 3);
      const cc = i === 0 ? new THREE.Color('#ffffff').lerp(c, 0.25) : c; col.set([cc.r, cc.g, cc.b], i * 3);
      size[i] = i === 0 ? (open ? 15 : 11) : 1.2 + r() * 2; alpha[i] = i === 0 ? 1 : 0.55; phase[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    const p = new THREE.Points(g, starMaterial()); world.add(p);
    return { kind: 'project', pos: center, points: p, base: alpha.slice(), color: c, state: open ? 'active' : 'recent' };
  }

  const curves = new Map();   // 'a|b' -> curve (also 'core|id')
  const curveFor = (a, b) => {
    const k = `${a}|${b}`; if (curves.has(k)) return curves.get(k);
    const A = a === 'core' ? CORE : nodes.get(a)?.pos, B = b === 'core' ? CORE : nodes.get(b)?.pos; if (!A || !B) return null;
    const mid = A.clone().add(B).multiplyScalar(0.5); const ctrl = mid.clone().lerp(CORE, 0.55).add(new THREE.Vector3(0, 0.12, 0));
    const c = new THREE.QuadraticBezierCurve3(A.clone(), ctrl, B.clone()); curves.set(k, c); return c;
  };

  function clearDynamic() {
    for (const n of nodes.values()) { world.remove(n.points); n.points.geometry.dispose(); n.points.material.dispose(); }
    nodes.clear(); curves.clear();
    for (const l of [...linkGroup.children]) { linkGroup.remove(l); l.geometry.dispose(); l.material.dispose(); }
  }

  function update(v) {
    const sig = JSON.stringify([v.depts.map((d) => [d.id, d.state, d.agents]), v.links.map((l) => [l.a, l.b, l.n, l.recent]), v.projects.map((p) => [p.id, p.open, p.weights]), v.size]);
    if (sig === view.sig) return; view = { ...v, sig };
    clearDynamic();
    const P = deptPositions(v.depts.map((d) => d.id));
    for (const d of v.depts) nodes.set(d.id, makeCluster(d.id, P.get(d.id), d.color, d.state, d.agents));
    for (const p of v.projects) {
      const tot = p.weights.reduce((a, [, w]) => a + w, 0) || 1;
      const c = p.weights.reduce((acc, [id, w]) => acc.add((P.get(id) ?? CORE).clone().multiplyScalar(w / tot)), new THREE.Vector3());
      // productions orbit Helix on an inner ring, turned toward the departments that work them
      const rr = rand(hash(p.id)); const dir = c.clone().sub(CORE); dir.y *= 0.5; if (dir.lengthSq() < 1e-4) dir.set(rr() - 0.5, 0, rr() - 0.5);
      dir.normalize(); c.copy(CORE).add(dir.multiplyScalar(0.62 + rr() * 0.16)).add(new THREE.Vector3(0, (rr() - 0.5) * 0.5, 0));
      nodes.set(p.id, makeProject(p.id, c, p.color, p.open));
    }
    // Spokes: Helix to every department (orchestration), faint; synapses: recorded handoffs, brighter with volume.
    for (const d of v.depts) {
      const c = curveFor('core', d.id); const g = new THREE.BufferGeometry().setFromPoints(c.getPoints(40));
      linkGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: d.color, transparent: true, opacity: d.state === 'dormant' ? 0.04 : 0.1, blending: THREE.AdditiveBlending, depthWrite: false })));
    }
    const max = Math.max(1, ...v.links.map((l) => l.n));
    for (const l of v.links) {
      const c = curveFor(l.a, l.b); if (!c) continue;
      const g = new THREE.BufferGeometry().setFromPoints(c.getPoints(60));
      const col = nodes.get(l.a).color.clone().lerp(nodes.get(l.b).color, 0.5);
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.1 + 0.5 * Math.log(l.n + 1) / Math.log(max + 1) + (l.recent ? 0.2 : 0), blending: THREE.AdditiveBlending, depthWrite: false }));
      line.userData = { a: l.a, b: l.b, base: line.material.opacity }; linkGroup.add(line);
    }
    eggTarget = 0.86 + Math.min(0.5, Math.max(0, v.size - 10) * 0.018); // the egg grows as the world gets bigger
    applySelection();
  }

  // Pulses: comet heads with trails along a synapse. Only spawned by pulse()/replay().
  const MAXP = 48, TRAIL = 7;
  const pulseGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(MAXP * TRAIL * 3), pCol = new Float32Array(MAXP * TRAIL * 3), pSize = new Float32Array(MAXP * TRAIL), pAlpha = new Float32Array(MAXP * TRAIL), pPhase = new Float32Array(MAXP * TRAIL);
  pulseGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pulseGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pulseGeo.setAttribute('size', new THREE.BufferAttribute(pSize, 1)); pulseGeo.setAttribute('alpha', new THREE.BufferAttribute(pAlpha, 1)); pulseGeo.setAttribute('phase', new THREE.BufferAttribute(pPhase, 1));
  const pulsePts = new THREE.Points(pulseGeo, starMaterial()); pulsePts.frustumCulled = false; world.add(pulsePts);
  const pulses = [];
  const flashes = new Map(); // node id -> time of arrival (brief glow)

  function pulse(from, to, delay = 0) {
    const c = curveFor(from, to) ?? (curveFor(to, from) ? { rev: curveFor(to, from) } : null);
    if (!c) return;
    const curve = c.rev ?? c; const rev = !!c.rev;
    const a = nodes.get(from)?.color ?? AMBER, b = nodes.get(to)?.color ?? AMBER;
    if (pulses.length >= MAXP) pulses.shift();
    pulses.push({ curve, rev, a, b, t0: clock + delay, dur: 1.7, to });
  }

  let replayTimer = [];
  function replay(list, onStep, onEnd) {
    for (const t of replayTimer) clearTimeout(t); replayTimer = [];
    if (!list.length) { onEnd?.(); return; }
    const t0 = Date.parse(list[0].at), t1 = Date.parse(list[list.length - 1].at), span = Math.max(1, t1 - t0), len = Math.min(26000, 1400 * list.length + 2000);
    list.forEach((h, i) => replayTimer.push(setTimeout(() => { pulse(h.from, h.to); onStep?.(h, i); }, ((Date.parse(h.at) - t0) / span) * (len - 2000))));
    replayTimer.push(setTimeout(() => onEnd?.(), len + 600));
  }

  function applySelection() {
    for (const [id, n] of nodes) {
      const a = n.points.geometry.getAttribute('alpha'); const s = n.points.geometry.getAttribute('size');
      const k = !selected ? 1 : id === selected ? 1.35 : 0.35;
      for (let i = 0; i < a.count; i++) a.array[i] = Math.min(1, n.base[i] * k);
      a.needsUpdate = true; s.needsUpdate = true;
    }
    for (const l of linkGroup.children) if (l.userData.a) l.material.opacity = !selected ? l.userData.base : (l.userData.a === selected || l.userData.b === selected) ? Math.min(0.95, l.userData.base + 0.35) : l.userData.base * 0.3;
  }
  const select = (id) => { selected = id; applySelection(); };

  // Camera: drag to turn the world, wheel/pinch to zoom; idle drift unless reduced motion.
  let yaw = 0.35, pitch = 0.08, vy = 0, dragging = false, lx = 0, ly = 0, zoom = 7.8, lastMove = 0, downAt = 0, downX = 0, downY = 0, lastTap = 0;
  const el = renderer.domElement;
  const onDown = (e) => { dragging = true; lx = downX = e.clientX; ly = downY = e.clientY; downAt = performance.now(); el.setPointerCapture(e.pointerId); el.style.cursor = 'grabbing'; };
  const onMove = (e) => { if (!dragging) return; const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY; yaw += dx * 0.006; pitch = Math.max(-0.7, Math.min(0.7, pitch + dy * 0.004)); vy = dx * 0.0006; lastMove = performance.now(); };
  const onUp = (e) => {
    dragging = false; el.style.cursor = 'grab';
    const moved = Math.hypot(e.clientX - downX, e.clientY - downY) > 8;
    if (moved || performance.now() - downAt > 400) return;
    const hit = pick(e.clientX, e.clientY); const now = performance.now();
    if (now - lastTap < 320) { lastTap = 0; if (hit) opts.onOpen?.(hit); return; }   // double-tap / double-click opens the drawer
    lastTap = now; opts.onSelect?.(hit);
  };
  const onWheel = (e) => { e.preventDefault(); zoom = Math.max(4.6, Math.min(10, zoom + e.deltaY * 0.004)); };
  el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp); el.addEventListener('wheel', onWheel, { passive: false });

  const v3 = new THREE.Vector3();
  const screenOf = (p) => { v3.copy(p).applyMatrix4(world.matrixWorld).project(camera); const r = el.getBoundingClientRect(); return { x: (v3.x * 0.5 + 0.5) * r.width, y: (-v3.y * 0.5 + 0.5) * r.height, z: v3.z, r }; };
  function pick(cx, cy) {
    let best = null, bd = 64;
    for (const [id, n] of nodes) { const s = screenOf(n.pos); const d = Math.hypot(s.x + s.r.left - cx, s.y + s.r.top - cy) - (n.kind === 'dept' ? 18 : 0); if (d < bd) { bd = d; best = id; } }
    const c = screenOf(CORE); if (Math.hypot(c.x + c.r.left - cx, c.y + c.r.top - cy) < Math.min(bd, 40)) best = 'helix';
    return best;
  }

  function size() { const r = root.getBoundingClientRect(); const w = Math.max(1, r.width), h = Math.max(1, r.height); renderer.setSize(w, h, false); composer.setSize(w, h); bloom.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); for (const m of mats()) m.uniforms.uPx && (m.uniforms.uPx.value = renderer.getPixelRatio() * Math.min(1.4, h / 560)); }
  const mats = () => [field.material, coreStars.material, pulsePts.material, ...[...nodes.values()].map((n) => n.points.material)];
  const ro = new ResizeObserver(size); ro.observe(root); size();

  let clock = 0, last = performance.now(), raf = 0, eggTarget = 0.9, eggScale = 0.6, visible = true;
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(root);
  const col = new THREE.Color();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!visible || document.hidden) { last = now; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
    if (!dragging && !reduced && now - lastMove > 2500) yaw += dt * 0.07; else if (!dragging) { yaw += vy; vy *= 0.94; }
    world.rotation.set(pitch, yaw, 0);
    eggScale += (eggTarget - eggScale) * Math.min(1, dt * 1.6); eggGroup.scale.setScalar(eggScale * 1.12);
    camera.position.lerp(new THREE.Vector3(0, 0.25, zoom), 0.1); camera.lookAt(0, -0.05, 0);
    for (const m of mats()) m.uniforms.uTime.value = clock;
    eggFront.material.uniforms.uTime.value = clock; eggBack.material.uniforms.uTime.value = clock;
    coreGroup.scale.setScalar(1 + Math.sin(clock * 1.6) * 0.06);
    coreGroup.rotation.y += dt * 0.4;
    // active departments breathe; a department that just received a pulse flashes
    for (const [id, n] of nodes) {
      const f = flashes.get(id); const flash = f != null ? Math.max(0, 1 - (clock - f) / 0.9) : 0;
      const breathe = n.state === 'active' ? 1 + Math.sin(clock * 2.2 + n.pos.x * 3) * 0.05 : 1;
      n.points.scale.setScalar(1); n.points.material.uniforms.uPx.value = renderer.getPixelRatio() * Math.min(1.4, el.clientHeight / 560) * breathe * (1 + flash * 0.6);
    }
    // pulses
    pAlpha.fill(0);
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i]; const t = (clock - p.t0) / p.dur;
      if (t < 0) continue;
      if (t > 1) { flashes.set(p.to, clock); pulses.splice(i, 1); continue; }
      for (let k = 0; k < TRAIL; k++) {
        const tt = Math.max(0, t - k * 0.035); const u = p.rev ? 1 - tt : tt; const pt = p.curve.getPoint(u);
        const j = (i * TRAIL + k); pPos.set([pt.x, pt.y, pt.z], j * 3); col.copy(p.a).lerp(p.b, tt).lerp(new THREE.Color('#ffffff'), k === 0 ? 0.6 : 0);
        pCol.set([col.r, col.g, col.b], j * 3); pSize[j] = k === 0 ? 16 : 10 - k; pAlpha[j] = (1 - k / TRAIL) * (t < 0.1 ? t * 10 : 1);
      }
    }
    for (const a of ['position', 'color', 'size', 'alpha']) pulseGeo.getAttribute(a).needsUpdate = true;
    // labels follow their stars
    world.updateMatrixWorld();
    if (opts.labels) {
      // place every label, then let production labels give way to departments, Helix and each other (no pile-ups)
      const placed = [];
      for (const lab of opts.labels.children) {
        const id = lab.dataset.node; const p = id === 'helix' ? CORE : nodes.get(id)?.pos; if (!p) { lab.style.opacity = '0'; continue; }
        const s = screenOf(p); const star = lab.classList.contains('star');
        lab.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
        lab.style.zIndex = id === 'helix' ? '3000' : String(Math.round((1 - s.z) * 1000) + (star ? 0 : 1000));
        placed.push({ lab, x: s.x, y: s.y + (star ? 10 : id === 'helix' ? 44 : 26), star, on: lab.classList.contains('on'), behind: s.z > 1 });
      }
      const keep = [];
      for (const q of [...placed.filter((x) => !x.star), ...placed.filter((x) => x.star && x.on), ...placed.filter((x) => x.star && !x.on)]) {
        const clash = q.star && !q.on && keep.some((k) => Math.abs(k.x - q.x) < (k.star ? 90 : 105) && Math.abs(k.y - q.y) < (k.star ? 18 : 34));
        q.lab.style.opacity = q.behind || clash ? '0' : '';
        q.lab.style.pointerEvents = q.behind || clash ? 'none' : '';
        if (!clash && !q.behind) keep.push(q);
      }
      if (placed.length && root.getBoundingClientRect().width > 1) opts.labels.dataset.live = '1';   // reveal only once laid out
    }
    composer.render();
  }
  raf = requestAnimationFrame(frame);

  return {
    update, pulse, replay, select,
    stopReplay: () => { for (const t of replayTimer) clearTimeout(t); replayTimer = []; },
    dispose() {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); for (const t of replayTimer) clearTimeout(t);
      el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp); el.removeEventListener('wheel', onWheel);
      clearDynamic(); scene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
      composer.dispose?.(); renderer.dispose(); el.remove();
    },
  };
}
