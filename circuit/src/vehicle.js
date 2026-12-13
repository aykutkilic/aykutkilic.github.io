// The car, as physics: one set of figures (mass, tyres, engine, wings) and the
// equations that move it. The race (sim.js) asks this for every car's motion;
// the racing line's speed profile (line.js) asks it what the car can do, so the
// computer drivers, the driving aids and the line painted on the road all agree
// with what the car really does.
//
// The model (SI units throughout):
//  * a rigid body on the ground plane with three freedoms: forward speed,
//    sideways speed, yaw rate (a "single-track" model: the two wheels of an
//    axle act as one, with the weight they shift between them accounted for)
//  * tyres: side force from the slip angle by a Magic-Formula curve (it peaks at
//    ~8° and falls off beyond: past the peak the car slides); grip grows with
//    load, but less than in proportion (load sensitivity); driving or braking
//    force shares the same grip (the friction ellipse), so braking hard leaves
//    little for turning, a locked wheel doesn't steer and a spinning one lets go
//  * loads: weight, the wings' downforce (with the square of the speed), weight
//    transfer under braking, acceleration and cornering, the push of the ground
//    through dips and over crests; none at all in the air
//  * the engine: a torque curve over the revs, eight gears, a clutch for the
//    launch, a rev limiter, engine braking, a short cut on each shift; the
//    electric boost adds power, not speed
//  * drag with the square of the speed, rolling resistance by surface (deep in
//    gravel), gravity along and across a slope
// Below walking pace tyres don't behave like that formula (the slip angle is
// undefined at rest), so there the car rolls where its wheels point.

export const G = 9.81;
export const CAR = {
  mass: 800,            // kg, with the driver
  inertia: 1150,        // kg·m², about the vertical axis
  wheelbase: 3.55,      // m
  front: 1.92,          // m from the centre of mass to the front axle (46 % of the weight in front)
  cgHeight: 0.30,       // m
  track: 1.6,           // m between the wheels of an axle
  wheelR: 0.33,         // m
  rho: 1.225,           // kg/m³, air
  cdA: 1.45,            // m², drag area
  clA: 5.0,             // m², downforce area (its own weight again at ~180 km/h)
  aeroFront: 0.42,      // share of the downforce on the front axle (a little rearward: steady at speed)
  rearGrip: 1.05,       // the rear tyres are wider: a little more grip, so the front lets go first
  mu: 1.75,             // a slick on dry asphalt at its rated load
  loadSens: 0.08,       // grip lost per doubling of a wheel's load
  tyreB: 14, tyreC: 1.45, // the side-force curve's stiffness and shape
  muSlide: 0.88,        // of the peak, once a wheel is locked or spinning
  brakeForce: 46000,    // N at full pedal (more than the tyres hold below ~250 km/h: it can lock)
  brakeFront: 0.58,     // share of the braking on the front axle
  rollFront: 0.55,      // share of the cornering weight transfer the front axle carries
  power: 620e3,         // W at the crank (the engine; the battery's boost comes on top)
  drive: 0.94,          // of it reaches the wheels
  gears: [13.6, 11.62, 9.93, 8.49, 7.25, 6.2, 5.3, 4.52], // engine turns per wheel turn, final drive included
  idle: 4500, launch: 8200, shiftUp: 11900, limit: 12600,
  shiftTime: 0.04,      // s without drive on a shift
  steerLock: 0.40,      // rad at the front wheels, at parking speed
};
CAR.rear = CAR.wheelbase - CAR.front;
CAR.wheelLoad = (CAR.mass * G) / 4;
// the slip angle at which a tyre gives its most
export const PEAK_SLIP = Math.tan(Math.PI / (2 * CAR.tyreC)) / CAR.tyreB;

// ---- the engine ----------------------------------------------------------------------------------

// torque over the revs, as a share of its peak (a turbo V6: a broad middle, falling off toward the limiter)
const CURVE = [[3000, 0.55], [5000, 0.72], [7000, 0.90], [8500, 0.98], [9500, 1.0], [10500, 0.985], [11500, 0.93], [12200, 0.86], [12600, 0.70]];
function curveAt(rpm) {
  if (rpm <= CURVE[0][0]) return CURVE[0][1];
  for (let i = 1; i < CURVE.length; i++) if (rpm <= CURVE[i][0]) { const [r0, t0] = CURVE[i - 1], [r1, t1] = CURVE[i]; return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0); }
  return 0;
}
// the peak torque that makes CAR.power at the curve's best point
const PEAK_TORQUE = (() => { let best = 0; for (let r = 6000; r <= CAR.limit; r += 100) best = Math.max(best, curveAt(r) * r * (Math.PI / 30)); return CAR.power / best; })();
export const engineTorque = (rpm, thr) => {
  const drive = rpm >= CAR.limit ? 0 : PEAK_TORQUE * curveAt(rpm) * thr;
  // off the throttle the engine holds the car back (pumping and friction, more the faster it turns)
  return drive - (1 - thr) * 85 * (rpm / 12000);
};
const rpmOf = (v, gear) => (Math.abs(v) / CAR.wheelR) * CAR.gears[gear - 1] * (30 / Math.PI);

// The gearbox picks the gear (as the cars' own do on a launch, and the game's players are six):
// up at the shift lights, down under braking so the engine is always in its power band.
// Returns the force at the rear wheels (N); keeps car.rpm, car.gear.
export function powertrain(car, thr, v, dt, extraPower = 0, powerK = 1) {
  if (!car.gear) car.gear = 1;
  let rpm = rpmOf(v, car.gear);
  // (a car set down already at speed, or shoved along faster than its gear allows: the gear for that speed)
  while (rpm > CAR.limit && car.gear < CAR.gears.length) { car.gear++; rpm = rpmOf(v, car.gear); }
  if (car.shiftT > 0) car.shiftT -= dt;
  else if (rpm > CAR.shiftUp && car.gear < CAR.gears.length) { car.gear++; car.shiftT = CAR.shiftTime; rpm = rpmOf(v, car.gear); }
  else if (car.gear > 1 && rpmOf(v, car.gear - 1) < (thr > 0.5 ? CAR.shiftUp - 2600 : CAR.shiftUp - 900)) { car.gear--; car.shiftT = CAR.shiftTime * 0.5; rpm = rpmOf(v, car.gear); }
  // the clutch slips below the launch revs in first (and keeps the engine from stalling)
  const floor = car.gear === 1 ? CAR.idle + (CAR.launch - CAR.idle) * thr : CAR.idle;
  const slipping = rpm < floor;
  if (slipping) rpm = floor;
  car.rpm = (car.rpm || rpm) + (rpm - (car.rpm || rpm)) * Math.min(1, dt * 30);
  let f = (engineTorque(rpm, thr) * CAR.gears[car.gear - 1] * CAR.drive * powerK) / CAR.wheelR;
  if (slipping && thr < 0.02) f = 0;                 // (clutch in: no engine braking at a crawl)
  if (car.shiftT > 0) f = Math.min(f, 0);
  // the battery's motor: power, so less push the faster the car goes
  if (extraPower > 0 && thr > 0.2) f += (extraPower * CAR.drive) / Math.max(Math.abs(v), 15);
  return f;
}
// the most the engine can push at speed v, in its best gear (for the speed profile)
export function driveForceAt(v, extraPower = 0, powerK = 1) {
  let best = 0;
  for (let g = 1; g <= CAR.gears.length; g++) {
    const rpm = Math.max(rpmOf(v, g), g === 1 ? CAR.launch : 0);
    if (rpm > CAR.limit || rpm < 5000) continue;
    best = Math.max(best, (engineTorque(rpm, 1) * CAR.gears[g - 1] * CAR.drive * powerK) / CAR.wheelR);
  }
  return best + (extraPower * CAR.drive) / Math.max(v, 15);
}

// ---- air and tyres -------------------------------------------------------------------------------

export const dragForce = (v, dragK = 1) => 0.5 * CAR.rho * CAR.cdA * dragK * v * v;
export const downForce = (v, downK = 1) => 0.5 * CAR.rho * CAR.clA * downK * v * v;

// an axle's grip (N): its two wheels' loads (fz in all, dF moved from one to the other by cornering),
// each wheel a little less grippy per newton the harder it is pressed
function axleGrip(mu, fz, dF) {
  if (fz <= 0) return 0;
  const half = fz / 2, d = Math.min(Math.abs(dF), half);
  const one = (w) => w * mu * Math.min(1.12, Math.max(0.55, 1 - CAR.loadSens * (w / CAR.wheelLoad - 1)));
  return one(half + d) + one(half - d);
}
// the side-force curve: 0 at no slip, 1 at the peak, ~0.8 sliding
const curve = (slip) => Math.sin(CAR.tyreC * Math.atan(CAR.tyreB * slip));

// the grip the whole car has at speed v, in m/s² (for the speed profile and the steering's reach)
export function gripAccel(v, mu = 1, downK = 1, gn = G) {
  const fz = CAR.mass * gn + downForce(v, downK);
  // (the front axle sets the limit: the car's balance makes it let go first)
  return (axleGrip(CAR.mu * mu, fz * 0.45, 0) / 0.45) * 0.93 / CAR.mass;
}
// the front wheels' reach at speed v: the angle of the tightest corner the tyres can hold at that
// speed (the car's length over the corner's radius: at the limit both axles slip alike), and a little
// more to get the front tyres to their peak. `over` > 1 lets a driver turn past it (and scrub the fronts).
export function steerReach(v, mu = 1, downK = 1, over = 1) {
  const vv = Math.max(v, 4);
  return Math.min(CAR.steerLock, ((CAR.wheelbase * gripAccel(vv, mu, downK)) / (vv * vv) + PEAK_SLIP * 0.4) * over);
}

// ---- the motion ----------------------------------------------------------------------------------

const SUB = 1 / 240; // s: the tyres are stiff; four small steps a frame keep them steady
const SLOW = 3;      // m/s: below this the car rolls where its wheels point

// One frame of a car on the ground plane.
//   car: x, y, yaw, v (forward), vl (sideways, + is the side the normal (-sin yaw, cos yaw) points to), yr (yaw rate)
//   ctl: { delta (rad at the front wheels), thr 0..1, brk 0..1, reverse }
//   env: { mu, muL, muR (surface × tyre × weather; left/right for a car half off the road), crr, crrL, crrR,
//          gn (m/s² the ground pushes back with; 0 in the air), slopeX, slopeY (gravity along / across, m/s²),
//          dragK, downK, powerK, extraPower, tc, abs, esc }
// Leaves on the car: ax, ay (m/s², what the driver feels), slipF, slipR (rad), wheelspin, locked (0..1), use (0..1 of the grip)
export function drive(car, ctl, env, dt) {
  const n = Math.max(1, Math.round(dt / SUB)), h = dt / n;
  const M = CAR.mass, a = CAR.front, b = CAR.rear, L = CAR.wheelbase;
  let { v: vx, vl: vy } = car, r = car.yr || 0;
  let axF = car.axF || 0, ayF = car.ayF || 0, useSum = 0, spin = 0, lock = 0, sF = 0, sR = 0;
  for (let k = 0; k < n; k++) {
    const speed = Math.hypot(vx, vy);
    const air = env.gn <= 0;
    // ---- loads on the axles
    const down = downForce(vx, env.downK) * (vx > 0 ? 1 : 0.3), W = M * env.gn;
    const shift = air ? 0 : (M * axF * CAR.cgHeight) / L;
    const fzF = air ? 0 : Math.max(0, (W * b) / L + down * CAR.aeroFront - shift);
    const fzR = air ? 0 : Math.max(0, (W * a) / L + down * (1 - CAR.aeroFront) + shift);
    const roll = (M * ayF * CAR.cgHeight) / CAR.track;
    const capF = axleGrip(CAR.mu * env.mu, fzF, roll * CAR.rollFront), capR = axleGrip(CAR.mu * env.mu * CAR.rearGrip, fzR, roll * (1 - CAR.rollFront));
    // ---- what the driver asks of the wheels
    const dir = vx >= 0 ? 1 : -1;
    let fd = air ? 0 : powertrain(car, ctl.reverse ? 0 : ctl.thr, vx, h, env.extraPower, env.powerK);
    if (air) powertrain(car, ctl.thr, vx, h, 0, 0);
    let fb = ctl.brk * CAR.brakeForce;
    // ---- resistances and gravity (in the car's own axes)
    const drag = dragForce(speed, env.dragK), rr = air ? 0 : env.crr * W;
    let fx = -env.slopeX * M, fy = env.slopeY * M, mz = 0;
    if (speed > 0.05) { fx -= ((drag + rr) * vx) / speed; fy -= ((drag + rr) * vy) / speed; }
    if (!air && speed > 2) mz += ((env.crrL - env.crrR) * W * 0.5 * (CAR.track / 2) * vx) / speed; // a wheel in the gravel pulls the car round

    if (speed < SLOW && Math.abs(r) < 1.2 && !air) {
      // ---- at a crawl: the wheels roll where they point, held by friction
      const grip = capF + capR;
      let f = fd - dir * fb + fx;
      if (ctl.reverse) f = fx - 0.45 * grip * (vx > -6 ? 1 : 0);
      const hold = fb + rr + (ctl.thr < 0.02 && !ctl.reverse ? 400 : 0);
      if (Math.abs(vx) < 0.15 && Math.abs(fd + fx) <= hold && !ctl.reverse) vx = 0; // (it stands still: brakes or the ground hold it)
      else {
        f = Math.max(-grip, Math.min(grip, f));
        const was = vx;
        vx += (f / M) * h;
        if (was * vx < 0 && fb > Math.abs(fd + fx)) vx = 0;  // (braking stops it; it doesn't push it backwards)
      }
      r = (vx * Math.tan(ctl.delta)) / L;
      vy *= Math.max(0, 1 - h * 18);
      // sideways on a slope too steep for the tyres to hold
      if (Math.abs(env.slopeY) * M > grip) vy += (env.slopeY - Math.sign(env.slopeY) * (grip / M)) * h;
      axF += (f / M - axF) * Math.min(1, h / 0.05); ayF += (vx * r - ayF) * Math.min(1, h / 0.05);
      sF = sR = 0;
    } else if (air) {
      // ---- in the air: only the wind and gravity; it keeps turning as it left
      vx += (fx / M + r * vy) * h; vy += (fy / M - r * vx) * h; r *= 1 - 0.25 * h;
      axF = ayF = 0; sF = sR = 0;
    } else {
      // ---- driving: the tyres
      const cd = Math.cos(ctl.delta), sd = Math.sin(ctl.delta);
      // each axle's own motion over the ground (the front in its steered direction)
      const fvy = vy + a * r, rvy = vy - b * r;
      const fLong = vx * cd + fvy * sd, fLat = -vx * sd + fvy * cd;
      const slipF = Math.atan2(fLat, Math.abs(fLong) + 0.6), slipR = Math.atan2(rvy, Math.abs(vx) + 0.6);
      // side forces the slip angles ask for (never more than stops the sideways motion within this step)
      let latF = -capF * curve(slipF), latR = -capR * curve(slipR);
      const stopF = (M * (b / L) * Math.abs(fLat)) / h, stopR = (M * (a / L) * Math.abs(rvy)) / h;
      latF = Math.max(-stopF, Math.min(stopF, latF)); latR = Math.max(-stopR, Math.min(stopR, latR));
      // brakes: split front / rear; ABS holds each axle just short of locking, leaving room to steer
      let bF = fb * CAR.brakeFront, bR = fb * (1 - CAR.brakeFront);
      const room = (cap, lat, keep) => cap * Math.sqrt(Math.max(0.04, 1 - Math.min(keep, Math.abs(lat) / (cap || 1)) ** 2));
      // (the rear axle keeps what it needs to hold the car's line: braking in a corner must not spin it)
      if (env.abs) { bF = Math.min(bF, 0.97 * room(capF, latF, 0.75)); bR = Math.min(bR, 0.97 * room(capR, latR, 0.98)); }
      // traction control: no more drive than the rear tyres hold on top of their cornering
      if (env.tc && fd > 0) fd = Math.min(fd, 0.96 * room(capR, latR, 0.9) + bR);
      // (and off the throttle, no more engine braking than they hold either: it would turn the car in)
      else if (env.tc && fd < 0) fd = Math.max(fd, -0.6 * room(capR, latR, 0.98));
      // stability control: brakes one side to hold the car when the rear steps out
      let escM = 0;
      if (env.esc && vx > 8 && Math.abs(slipR) > PEAK_SLIP * 1.15) {
        const over = Math.min(1, (Math.abs(slipR) - PEAK_SLIP * 1.15) / PEAK_SLIP);
        escM = -Math.sign(r) * over * 0.35 * (fzF + fzR) * CAR.track * 0.5 * Math.min(1, Math.abs(r) * 4);
        fd = Math.min(fd, fd * (1 - over));
      }
      // the friction ellipse, an axle at a time
      const longF = -Math.sign(fLong || dir) * bF, longR = fd - dir * bR;
      const axle = (long, lat, cap, vLong, vLat) => {
        if (cap <= 0) return [0, 0, 0];
        if (Math.abs(long) <= cap) {
          const left = Math.sqrt(1 - (long / cap) ** 2);
          return [long, Math.max(-cap * left, Math.min(cap * left, lat)), Math.hypot(long, lat) / cap];
        }
        const slide = cap * CAR.muSlide;
        if (long * vLong < 0) {
          // locked: the tyre just scrapes, against the way it is moving (so it can't steer)
          const sp = Math.hypot(vLong, vLat) || 1;
          return [(-slide * vLong) / sp, (-slide * vLat) / sp, 2];
        }
        // spinning: it pushes, and holds very little sideways
        return [Math.sign(long) * slide, Math.max(-cap * 0.3, Math.min(cap * 0.3, lat)), 3];
      };
      const [fxF, fyF, uF] = axle(longF, latF, capF, fLong, fLat);
      const [fxR, fyR, uR] = axle(longR, latR, capR, vx, rvy);
      if (uF === 2) lock++;
      if (uR === 3) spin++; else if (uR === 2) lock++;
      useSum += Math.min(1, Math.max(uF, uR));
      // front forces back into the car's axes
      const fFx = fxF * cd - fyF * sd, fFy = fxF * sd + fyF * cd;
      fx += fFx + fxR; fy += fFy + fyR; mz += a * fFy - b * fyR + escM;
      if (escM) fx -= (Math.abs(escM) / (CAR.track * 0.5)) * dir;
      const ax = fx / M, ay = fy / M;
      vx += (ax + r * vy) * h; vy += (ay - r * vx) * h; r += (mz / CAR.inertia) * h;
      axF += (ax - axF) * Math.min(1, h / 0.05); ayF += (ay - ayF) * Math.min(1, h / 0.05);
      sF = slipF; sR = slipR;
    }
    // ---- where that takes it
    car.yaw += r * h;
    const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
    car.x += (c * vx - s * vy) * h; car.y += (s * vx + c * vy) * h;
  }
  car.v = Math.max(-40, Math.min(125, vx)); car.vl = Math.max(-60, Math.min(60, vy)); car.yr = Math.max(-12, Math.min(12, r));
  car.axF = axF; car.ayF = ayF; car.ax = axF; car.ay = ayF;
  car.slipF = sF; car.slipR = sR; car.use = useSum / n; car.wheelspin = spin / n; car.locked = lock / n;
}

// ---- hitting things ------------------------------------------------------------------------------
// The car is three circles in a row (nose, middle, tail): a hit off its centre turns it. A contact
// is an impulse along the normal (with a little bounce: barriers and bodywork give) and one along
// the surface (friction: scraping a wall slows and turns the car). Impulses only ever take energy out.

export const BODY = [[1.75, 0.95], [0, 0.95], [-1.75, 0.95]]; // [m ahead of the centre, radius]
export function bodyCircles(car) {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
  return BODY.map(([o, r]) => [car.x + c * o, car.y + s * o, r]);
}
const worldVel = (car) => { const c = Math.cos(car.yaw), s = Math.sin(car.yaw); return [c * car.v - s * (car.vl || 0), s * car.v + c * (car.vl || 0)]; };
function setWorldVel(car, wx, wy) { const c = Math.cos(car.yaw), s = Math.sin(car.yaw); car.v = c * wx + s * wy; car.vl = -s * wx + c * wy; }

// The two impulses of a contact, solved together (friction at a point off the centre of mass turns
// the body, which changes how fast that point moves along the normal: one after the other would
// leave the bodies still closing). kn, kt, knt: how much a unit impulse along the normal / the
// surface changes the contact's speed along each. Sticks if friction can hold it, else slides.
function contactImpulse(vn, vt, kn, kt, knt, bounce, friction) {
  const want = -(1 + bounce) * vn, det = kn * kt - knt * knt;
  let j = det > 1e-12 ? (want * kt + vt * knt) / det : want / kn;
  let jt = det > 1e-12 ? (-vt * kn - want * knt) / det : 0;
  if (j <= 0 || Math.abs(jt) > friction * j) {
    const sgn = vt > 0 ? -1 : 1;
    j = want / Math.max(kn * 0.4, kn + sgn * friction * knt);
    jt = sgn * friction * j;
  }
  return [j, jt];
}

// the car against something that doesn't move: contact at (px, py), normal (nx, ny) pointing at the car.
// Returns the speed it hit with (m/s into the wall), 0 if it was moving away.
export function hitWall(car, px, py, nx, ny, bounce = 0.15, friction = 0.35) {
  let [wx, wy] = worldVel(car);
  const rx = px - car.x, ry = py - car.y, w = car.yr || 0;
  const vpx = wx - w * ry, vpy = wy + w * rx;
  const vn = vpx * nx + vpy * ny;
  if (vn >= 0) return 0;
  const tx = -ny, ty = nx, vt = vpx * tx + vpy * ty;
  const rn = rx * ny - ry * nx, rt = rx * ty - ry * tx, m = 1 / CAR.mass, i = 1 / CAR.inertia;
  const [j, jt] = contactImpulse(vn, vt, m + rn * rn * i, m + rt * rt * i, rn * rt * i, bounce, friction);
  wx += (j * nx + jt * tx) * m; wy += (j * ny + jt * ty) * m;
  car.yr = w + (rn * j + rt * jt) * i;
  setWorldVel(car, wx, wy);
  return -vn;
}

// two cars touching at (px, py), normal (nx, ny) from A to B. Each car that is `mine` takes its half
// of the exchange (a friend's car takes its own on its own screen). Returns the closing speed.
export function hitCars(A, B, px, py, nx, ny, mineA = true, mineB = true, bounce = 0.2, friction = 0.3) {
  let [ax, ay] = worldVel(A), [bx, by] = worldVel(B);
  const rax = px - A.x, ray = py - A.y, rbx = px - B.x, rby = py - B.y, wa = A.yr || 0, wb = B.yr || 0;
  const rvx = bx - wb * rby - (ax - wa * ray), rvy = by + wb * rbx - (ay + wa * rax);
  const vn = rvx * nx + rvy * ny;
  if (vn >= 0) return 0;
  const tx = -ny, ty = nx, vt = rvx * tx + rvy * ty, m = 1 / CAR.mass, i = 1 / CAR.inertia;
  const ran = rax * ny - ray * nx, rbn = rbx * ny - rby * nx, rat = rax * ty - ray * tx, rbt = rbx * ty - rby * tx;
  const [j, jt] = contactImpulse(vn, vt, 2 * m + (ran * ran + rbn * rbn) * i, 2 * m + (rat * rat + rbt * rbt) * i, (ran * rat + rbn * rbt) * i, bounce, friction);
  const ix = j * nx + jt * tx, iy = j * ny + jt * ty;
  if (mineA) { ax -= ix * m; ay -= iy * m; A.yr = wa - (ran * j + rat * jt) * i; setWorldVel(A, ax, ay); }
  if (mineB) { bx += ix * m; by += iy * m; B.yr = wb + (rbn * j + rbt * jt) * i; setWorldVel(B, bx, by); }
  return -vn;
}
// a car's energy of motion (J), for the tests
export const energy = (car) => 0.5 * CAR.mass * (car.v * car.v + (car.vl || 0) ** 2) + 0.5 * CAR.inertia * (car.yr || 0) ** 2;
