// The safety car: a silver sports coupé with a light bar, made in code. It
// faces +x like the race cars; the racer puts it on the track while it is out.
import { THREE, canvasTex } from './gfx.js?v=82a9994.12161149';

const L = 4.6, W = 1.95;
// its side, from the front bumper (x = +L/2) to the back
const BODY = [[2.3, 0.28], [2.32, 0.5], [2.15, 0.68], [1.2, 0.86], [0.55, 0.95], [-0.15, 1.3], [-0.95, 1.3], [-1.85, 1.0], [-2.28, 0.92], [-2.32, 0.55], [-2.25, 0.28]];
const GLASS = [[0.48, 0.97], [-0.12, 1.27], [-0.92, 1.27], [-1.7, 1.02]];

function side(pts, depth, bevel) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 8 });
  g.translate(0, 0, -depth / 2);
  return g;
}

export function safetyCarModel() {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: '#c9ced6', roughness: 0.28, metalness: 0.7, clearcoat: 1, clearcoatRoughness: 0.05 });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#0d1218', roughness: 0.05, metalness: 0.5, clearcoat: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: '#16181c', roughness: 0.7 });
  const body = new THREE.Mesh(side(BODY, W - 0.3, 0.15), paint);
  const cabin = new THREE.Mesh(side([...GLASS, [-1.6, 0.95], [0.4, 0.95]], W - 0.42, 0.06), glass);
  cabin.position.y = 0.02;
  group.add(body, cabin);
  // the side stripes: "SAFETY CAR"
  const label = canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = '#ffd23b'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b1b2f'; g.font = '900 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('SAFETY CAR', w / 2, h / 2 + 2);
  });
  const stripeMat = new THREE.MeshStandardMaterial({ map: label, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [-1, 1]) {
    const st = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.24), stripeMat);
    st.position.set(-0.1, 0.62, s * (W / 2 + 0.005));
    if (s < 0) st.rotation.y = Math.PI;
    group.add(st);
  }
  // wheels
  const tyre = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 24).rotateX(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(0.24, 0.24, 0.27, 12).rotateX(Math.PI / 2);
  const rim = new THREE.MeshStandardMaterial({ color: '#2a2d33', roughness: 0.35, metalness: 0.8 });
  const wheels = [];
  for (const x of [1.45, -1.45]) for (const z of [-1, 1]) {
    const w = new THREE.Group();
    w.add(new THREE.Mesh(tyre, dark), new THREE.Mesh(rimG, rim));
    w.position.set(x, 0.34, z * (W / 2 - 0.1));
    group.add(w); wheels.push(w);
  }
  // lights: white at the front, red at the back
  const head = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff4d6', emissiveIntensity: 1.2 });
  const tail = new THREE.MeshStandardMaterial({ color: '#ff2a2a', emissive: '#ff1a1a', emissiveIntensity: 1.2 });
  const headG = new THREE.BoxGeometry(0.08, 0.1, 0.36), tailG = new THREE.BoxGeometry(0.08, 0.1, 0.42);
  for (const z of [-0.62, 0.62]) {
    const h = new THREE.Mesh(headG, head); h.position.set(2.38, 0.62, z); group.add(h);
    const t = new THREE.Mesh(tailG, tail); t.position.set(-2.4, 0.8, z); group.add(t);
  }
  // the light bar on the roof: two halves that flash in turn
  const bar = new THREE.Group();
  bar.add(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 1.25), dark));
  const lamps = [], lampG = new THREE.BoxGeometry(0.28, 0.12, 0.5);
  for (const [z, col] of [[-0.32, '#ffb300'], [0.32, '#ffd23b']]) {
    const m = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.2, transparent: true, opacity: 0.9 });
    const lamp = new THREE.Mesh(lampG, m);
    lamp.position.set(0, 0.08, z);
    bar.add(lamp); lamps.push(m);
  }
  bar.position.set(-0.55, 1.42, 0);
  group.add(bar);
  // a glow over the light bar, seen from afar (additive sprite avoids dynamic PointLight shader recompilation)
  const glowTex = canvasTex(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,210,75,0.85)'); gr.addColorStop(0.4, 'rgba(255,179,0,0.35)'); gr.addColorStop(1, 'rgba(255,179,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85, toneMapped: false });
  const glow = new THREE.Sprite(glowMat);
  glow.position.set(-0.55, 1.7, 0);
  glow.scale.set(2.6, 2.6, 1);
  group.add(glow);
  body.castShadow = true; cabin.castShadow = true;
  for (const w of wheels) w.children[0].castShadow = true;
  group.visible = false;
  let t = 0;
  return {
    group,
    update(dt, v) {
      t += dt;
      const on = Math.floor(t * 5) % 2;
      lamps[0].emissiveIntensity = on ? 3 : 0.15;
      lamps[1].emissiveIntensity = on ? 0.15 : 3;
      glowMat.opacity = 0.65 + Math.sin(t * 31) * 0.22;
      for (const w of wheels) w.rotation.z -= (v / 0.34) * dt;
    },
  };
}
