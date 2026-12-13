// A cartoon racing car: short, chunky, big wheels, a helmet sticking out.
// Built facing +x, 5 m long. carModel() returns { group, wheels, flap, ... }
// that updateCar() moves every frame.
import { THREE, box, cyl, sphere, torus, group, mat, outline, canvasTex, drawLogo } from './gfx.js';

const TYRE = '#22252b';

function numberTex(n, color) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(w / 2, h / 2, w * 0.46, 0, Math.PI * 2); g.fill();
    g.lineWidth = 8; g.strokeStyle = color; g.stroke();
    g.fillStyle = '#1b1b2f'; g.font = '900 72px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(n), w / 2, h / 2 + 4);
  });
}

function decal(tex, w, h) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  m.userData.noOutline = true;
  return m;
}

export function carModel({ color = '#ff3b3b', number = 1, sponsor = null, helmet = '#ffd23b' } = {}) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const C = color, W = '#ffffff';
  // tub and nose
  const tub = box(3.2, 0.8, 1.3, C, -0.1, 0.35, 0);
  const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.55, 2.0, 8).rotateZ(-Math.PI / 2).translate(2.4, 0.65, 0), mat(C));
  const pods = box(1.8, 0.6, 2.0, C, -0.4, 0.3, 0);
  const cover = box(1.8, 0.9, 0.7, C, -1.1, 0.9, 0);
  const fin = box(1.4, 0.7, 0.08, W, -1.4, 1.6, 0);
  body.add(tub, nose, pods, cover, fin);
  // front wing
  body.add(box(0.7, 0.12, 2.6, W, 3.0, 0.22, 0), box(0.8, 0.45, 0.08, C, 3.0, 0.15, 1.3), box(0.8, 0.45, 0.08, C, 3.0, 0.15, -1.3));
  // rear wing and the DRS flap
  body.add(box(0.12, 1.0, 0.12, '#333', -2.2, 0.8, 0), box(0.7, 0.9, 0.08, C, -2.3, 1.0, 1.05), box(0.7, 0.9, 0.08, C, -2.3, 1.0, -1.05));
  body.add(box(0.6, 0.12, 2.1, C, -2.3, 1.55, 0));
  const flap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 2.0).translate(-0.25, 0, 0), mat(W));
  flap.position.set(-2.05, 1.85, 0);
  body.add(flap);
  // cockpit, halo and the driver
  const helm = sphere(0.42, helmet, 0.2, 1.15, 0, 12);
  const visor = box(0.18, 0.18, 0.6, '#1b1b2f', 0.45, 1.08, 0);
  const halo = torus(0.5, 0.07, '#333333', 0.3, 1.45, 0, Math.PI);
  halo.rotation.x = Math.PI / 2; halo.rotation.z = Math.PI / 2;
  body.add(helm, visor, halo);
  for (const m of [tub, nose, pods, cover]) outline(m, 0.05);
  // number on the nose sides and the sponsor on the pods
  const nt = numberTex(number, C);
  for (const s of [-1, 1]) {
    const d = decal(nt, 0.55, 0.55); d.position.set(2.0, 0.75, s * 0.47); d.rotation.y = s > 0 ? 0 : Math.PI; body.add(d);
  }
  if (sponsor) {
    const st = canvasTex(128, 128, (c) => drawLogo(c, sponsor, 64, 64, 50));
    for (const s of [-1, 1]) { const d = decal(st, 0.7, 0.7); d.position.set(-0.4, 0.42, s * 1.02); d.rotation.y = s > 0 ? 0 : Math.PI; body.add(d); }
    const top = decal(st, 0.7, 0.7); top.rotation.x = -Math.PI / 2; top.position.set(-0.3, 0.92, 0); body.add(top);
  }
  // wheels: big and round
  const wheels = [];
  const wg = new THREE.CylinderGeometry(0.62, 0.62, 0.62, 16).rotateX(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.28, 0.28, 0.66, 10).rotateX(Math.PI / 2);
  for (const [x, z, front] of [[1.95, 1.25, 1], [1.95, -1.25, 1], [-1.75, 1.3, 0], [-1.75, -1.3, 0]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.62, z);
    const w = new THREE.Mesh(wg, mat(TYRE));
    outline(w, 0.05);
    const h = new THREE.Mesh(hub, mat('#ffd23b'));
    w.add(h);
    pivot.add(w);
    g.add(pivot);
    wheels.push({ pivot, w, hub: h, front: !!front });
  }
  // a soft round shadow
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(2.6, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.28, depthWrite: false }));
  shadow.scale.set(1.3, 1, 0.75);
  shadow.position.y = 0.06;
  shadow.renderOrder = -1;
  g.add(shadow);
  // a glow for boost / overtake
  const glow = new THREE.Mesh(new THREE.ConeGeometry(0.35, 2.2, 8).rotateZ(Math.PI / 2).translate(-3.3, 0.8, 0), new THREE.MeshBasicMaterial({ color: '#4fd8ff', transparent: true, opacity: 0.8 }));
  glow.visible = false;
  body.add(glow);
  return { group: g, body, wheels, flap, glow, shadow, helm, spinA: 0 };
}

// set the tyre colour band on the hubs (the compound)
export function setTyreColor(m, color) { for (const w of m.wheels) w.hub.material = mat(color); }

// move the model to a car's state: world position from the plot, yaw, roll
export function updateCar(m, car, dt, interp = null) {
  const s = interp || car;
  m.group.position.set(s.x, s.h || 0, s.y);
  m.group.rotation.y = -s.yaw;
  m.body.rotation.x = -(car.roll || 0) * 0.6;
  m.body.position.y = car.respawn > 0 ? Math.sin(car.respawn * 10) * 0.2 : 0;
  const v = car.v || 0;
  m.spinA += (v / 0.62) * dt;
  for (const w of m.wheels) {
    w.w.rotation.z = -m.spinA;
    w.pivot.rotation.y = w.front ? -(car.steer || 0) * 0.45 : 0;
  }
  m.flap.rotation.z = car.drs ? 0.9 : 0;
  m.glow.visible = !!(car.boosting || (car.ot && car.ot.active));
  m.glow.material.color.set(car.ot && car.ot.active ? '#ff5fd8' : '#4fd8ff');
  m.glow.scale.x = 0.8 + Math.random() * 0.5;
  // blinking while being put back on the road
  m.group.visible = !(car.ghost > 0 && Math.floor(car.ghost * 8) % 2 === 0 && car.respawn <= 0) && !(car.respawn > 0.6);
}
