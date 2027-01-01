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
const CURVE_R = new Float64Array([3000, 5000, 7000, 8500, 9500, 10500, 11500, 12200, 12600]);
const CURVE_T = new Float64Array([0.55, 0.72, 0.90, 0.98, 1.0, 0.985, 0.93, 0.86, 0.70]);
const CURVE_M = new Float64Array(8);
for (let i = 0; i < 8; i++) CURVE_M[i] = (CURVE_T[i + 1] - CURVE_T[i]) / (CURVE_R[i + 1] - CURVE_R[i]);
function curveAt(rpm) {
  if (rpm <= 3000) return 0.55;
  if (rpm > 12600) return 0;
  for (let i = 1; i < 9; i++) if (rpm <= CURVE_R[i]) return CURVE_T[i - 1] + CURVE_M[i - 1] * (rpm - CURVE_R[i - 1]);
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
const INV_WHEEL_LOAD = 1 / CAR.wheelLoad;
function axleGrip(mu, fz, dF, split = 0) {
  if (fz <= 0) return 0;
  const half = fz * 0.5, ad = dF < 0 ? -dF : dF, d = ad < half ? ad : half;
  const w1 = half + d, w2 = half - d;
  let s1 = 1 - CAR.loadSens * (w1 * INV_WHEEL_LOAD - 1);
  if (s1 > 1.12) s1 = 1.12; else if (s1 < 0.55) s1 = 0.55;
  let s2 = 1 - CAR.loadSens * (w2 * INV_WHEEL_LOAD - 1);
  if (s2 > 1.12) s2 = 1.12; else if (s2 < 0.55) s2 = 0.55;
  // Positive lateral acceleration loads the wheels on the negative side.
  const bias = dF > 0 ? -split : split;
  return (w1 * s1 * (1 + bias) + w2 * s2 * (1 - bias)) * mu;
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

// Medium help: ask for a turn rate within the available grip. Aim the
// tyres relative to their actual direction of travel at the front axle.
// As the tail moves out, that direction changes even at constant lock.
// Feed back rate error so a release or reversal also unwinds the turn.
export function assistedLock(car, mu, downK) {
  const v = car.v, input = car.steer;
  if (v < 8) return input * steerReach(Math.abs(v), mu, downK);
  const grip = gripAccel(v, mu, downK, Math.max(2, car.gn));
  const rate = Math.min(grip / v, v * Math.tan(CAR.steerLock) / CAR.wheelbase);
  const travel = Math.atan2(car.vl + CAR.front * car.yr, v);
  const target = input * rate * (0.96 - 0.25 * car.brk);
  const error = (target - car.yr) / rate;
  const slip = PEAK_SLIP * (input * 0.76 + 0.53 * error);
  const limit = PEAK_SLIP * 0.94;
  const lock = travel + Math.max(-limit, Math.min(limit, slip));
  return Math.max(-CAR.steerLock, Math.min(CAR.steerLock, lock));
}

// ---- the motion ----------------------------------------------------------------------------------

const SUB = 1 / 240; // s: the tyres are stiff; four small steps a frame keep them steady
const SLOW = 3;      // m/s: below this the car rolls where its wheels point

function axleRoom(cap, lat, keep) {
  const al = lat < 0 ? -lat : lat;
  const r = cap ? al / cap : al;
  const rk = r < keep ? r : keep;
  const rem = 1 - rk * rk;
  return cap * Math.sqrt(rem > 0.04 ? rem : 0.04);
}
let _axFx = 0, _axFy = 0, _axU = 0;
function solveAxle(long, lat, cap, vLong, vLat) {
  if (cap <= 0) { _axFx = 0; _axFy = 0; _axU = 0; return; }
  const al = long < 0 ? -long : long;
  if (al <= cap) {
    const lr = long / cap, left = Math.sqrt(1 - lr * lr), maxLat = cap * left;
    _axFx = long;
    _axFy = lat < -maxLat ? -maxLat : lat > maxLat ? maxLat : lat;
    _axU = Math.sqrt(long * long + lat * lat) / cap;
    return;
  }
  const slide = cap * CAR.muSlide;
  if (long * vLong < 0) {
    // locked: the tyre just scrapes, against the way it is moving (so it can't steer)
    const sp = Math.sqrt(vLong * vLong + vLat * vLat) || 1;
    _axFx = (-slide * vLong) / sp;
    _axFy = (-slide * vLat) / sp;
    _axU = 2;
    return;
  }
  // spinning: it pushes, and holds very little sideways
  const lim = cap * 0.3;
  _axFx = (long > 0 ? 1 : long < 0 ? -1 : 0) * slide;
  _axFy = lat < -lim ? -lim : lat > lim ? lim : lat;
  _axU = 3;
}

// One frame of a car on the ground plane.
//   car: x, y, yaw, v (forward), vl (sideways, + is the side the normal (-sin yaw, cos yaw) points to), yr (yaw rate)
//   ctl: { delta (rad at the front wheels), thr 0..1, brk 0..1, reverse }
//   env: { mu, muL, muR (surface × tyre × weather; left/right for a car half off the road), crr, crrL, crrR,
//          gn (m/s² the ground pushes back with; 0 in the air), slopeX, slopeY (gravity along / across, m/s²),
//          dragK, downK, powerK, extraPower, tc, abs, esc }
// Leaves on the car: ax, ay (m/s², what the driver feels), slipF, slipR (rad), wheelspin, locked (0..1), use (0..1 of the grip)
export function drive(car, ctl, env, dt) {
  const n = Math.max(1, Math.round(dt / SUB)), h = dt / n;
  const M = CAR.mass, invM = 1 / M, invI = 1 / CAR.inertia;
  const a = CAR.front, b = CAR.rear, L = CAR.wheelbase, invL = 1 / L;
  const air = env.gn <= 0, W = M * env.gn;
  const fb = ctl.brk * CAR.brakeForce;
  const bF0 = fb * CAR.brakeFront, bR0 = fb * (1 - CAR.brakeFront);
  const muF = CAR.mu * env.mu, muR = muF * CAR.rearGrip;
  const split = env.muL === env.muR ? 0 : (env.muL - env.muR) / Math.max(.1, env.muL + env.muR);
  const slopeFx = -env.slopeX * M, slopeFy = env.slopeY * M;
  const rr = air ? 0 : env.crr * W;
  const gravelK = !air ? (env.crrL - env.crrR) * W * 0.5 * (CAR.track * 0.5) : 0;
  const downCoef = 0.5 * CAR.rho * CAR.clA * env.downK;
  const dragCoef = 0.5 * CAR.rho * CAR.cdA * env.dragK;
  const wF = W * b * invL, wR = W * a * invL;
  const shiftK = (M * CAR.cgHeight) * invL;
  const rollK = (M * CAR.cgHeight) / CAR.track;
  const rollF = CAR.rollFront, rollR = 1 - CAR.rollFront;
  const aeroF = CAR.aeroFront, aeroR = 1 - CAR.aeroFront;
  const stopFK = (M * (b * invL)) / h, stopRK = (M * (a * invL)) / h;
  const filt = h / 0.05 < 1 ? h / 0.05 : 1;
  const delta = ctl.delta, cd = Math.cos(delta), sd = Math.sin(delta);
  const thrDrive = ctl.reverse ? 0 : ctl.thr;
  let vx = car.v, vy = car.vl, r = car.yr || 0;
  let axF = car.axF || 0, ayF = car.ayF || 0, useSum = 0, spin = 0, lock = 0, sF = 0, sR = 0;
  for (let k = 0; k < n; k++) {
    const speed = Math.sqrt(vx * vx + vy * vy);
    // ---- loads on the axles
    let fzF = 0, fzR = 0, capF = 0, capR = 0;
    if (!air) {
      const down = downCoef * vx * vx * (vx > 0 ? 1 : 0.3);
      const shift = shiftK * axF;
      fzF = wF + down * aeroF - shift; if (fzF < 0) fzF = 0;
      fzR = wR + down * aeroR + shift; if (fzR < 0) fzR = 0;
      const roll = rollK * ayF;
      capF = axleGrip(muF, fzF, roll * rollF, split);
      capR = axleGrip(muR, fzR, roll * rollR, split);
    }
    // ---- what the driver asks of the wheels
    const dir = vx >= 0 ? 1 : -1;
    let fd = air ? 0 : powertrain(car, thrDrive, vx, h, env.extraPower, env.powerK);
    if (air) powertrain(car, ctl.thr, vx, h, 0, 0);
    // ---- resistances and gravity (in the car's own axes)
    const drag = dragCoef * speed * speed;
    let fx = slopeFx, fy = slopeFy, mz = 0;
    if (speed > 0.05) { const dOverS = (drag + rr) / speed; fx -= dOverS * vx; fy -= dOverS * vy; }
    if (gravelK && speed > 2) mz += (gravelK * vx) / speed; // a wheel in the gravel pulls the car round

    if (speed < SLOW && r > -1.2 && r < 1.2 && !air) {
      // ---- at a crawl: the wheels roll where they point, held by friction
      const grip = capF + capR;
      let f = fd - dir * fb + fx;
      if (ctl.reverse) f = fx - 0.45 * grip * (vx > -6 ? 1 : 0);
      const hold = fb + rr + (ctl.thr < 0.02 && !ctl.reverse ? 400 : 0);
      if (Math.abs(vx) < 0.15 && Math.abs(fd + fx) <= hold && !ctl.reverse) vx = 0; // (it stands still: brakes or the ground hold it)
      else {
        if (f < -grip) f = -grip; else if (f > grip) f = grip;
        const was = vx;
        vx += f * invM * h;
        if (was * vx < 0 && fb > Math.abs(fd + fx)) vx = 0;  // (braking stops it; it doesn't push it backwards)
      }
      r = (vx * (sd / cd)) * invL;
      const damp = 1 - h * 18;
      vy *= damp > 0 ? damp : 0;
      // sideways on a slope too steep for the tyres to hold
      if (Math.abs(slopeFy) > grip) vy += (env.slopeY - Math.sign(env.slopeY) * (grip * invM)) * h;
      axF += (f * invM - axF) * filt; ayF += (vx * r - ayF) * filt;
      sF = sR = 0;
    } else if (air) {
      // ---- in the air: only the wind and gravity; it keeps turning as it left
      vx += (fx * invM + r * vy) * h; vy += (fy * invM - r * vx) * h; r *= 1 - 0.25 * h;
      axF = ayF = 0; sF = sR = 0;
    } else {
      // ---- driving: the tyres
      // each axle's own motion over the ground (the front in its steered direction)
      const fvy = vy + a * r, rvy = vy - b * r;
      const fLong = vx * cd + fvy * sd, fLat = -vx * sd + fvy * cd;
      const slipF = Math.atan2(fLat, (fLong < 0 ? -fLong : fLong) + 0.6);
      const slipR = Math.atan2(rvy, (vx < 0 ? -vx : vx) + 0.6);
      // side forces the slip angles ask for (never more than stops the sideways motion within this step)
      let latF = -capF * curve(slipF), latR = -capR * curve(slipR);
      const stopF = stopFK * (fLat < 0 ? -fLat : fLat), stopR = stopRK * (rvy < 0 ? -rvy : rvy);
      if (latF < -stopF) latF = -stopF; else if (latF > stopF) latF = stopF;
      if (latR < -stopR) latR = -stopR; else if (latR > stopR) latR = stopR;
      // brakes: split front / rear; ABS holds each axle just short of locking, leaving room to steer
      let bF = bF0, bR = bR0;
      // (the rear axle keeps what it needs to hold the car's line: braking in a corner must not spin it)
      if (env.abs) {
        const rf = 0.97 * axleRoom(capF, latF, 0.75); if (rf < bF) bF = rf;
        // Engine drag already uses some of the rear contact patch. Ignoring
        // it here could lock the rear even with ABS during trail braking.
        const rearRoom = 0.97 * axleRoom(capR, latR, 0.98);
        bR = Math.min(bR, Math.max(0, rearRoom + Math.min(0, fd * dir)));
      }
      // traction control: no more drive than the rear tyres hold on top of their cornering
      if (env.tc && fd > 0) { const lim = 0.96 * axleRoom(capR, latR, 0.9) + bR; if (lim < fd) fd = lim; }
      // (and off the throttle, no more engine braking than they hold either: it would turn the car in)
      else if (env.tc && fd < 0) { const lim = -0.6 * axleRoom(capR, latR, 0.98); if (lim > fd) fd = lim; }
      // stability control: brakes one side to hold the car when the rear steps out
      let escM = 0;
      const aSlipR = slipR < 0 ? -slipR : slipR;
      if (env.esc && vx > 8 && aSlipR > PEAK_SLIP * 1.15) {
        const over = Math.min(1, (aSlipR - PEAK_SLIP * 1.15) / PEAK_SLIP);
        escM = -Math.sign(r) * over * 0.35 * (fzF + fzR) * CAR.track * 0.5 * Math.min(1, Math.abs(r) * 4);
        const nf = fd * (1 - over); if (nf < fd) fd = nf;
      }
      // the friction ellipse, an axle at a time
      const longF = -Math.sign(fLong || dir) * bF, longR = fd - dir * bR;
      solveAxle(longF, latF, capF, fLong, fLat);
      const fxF = _axFx, fyF = _axFy, uF = _axU;
      solveAxle(longR, latR, capR, vx, rvy);
      const fxR = _axFx, fyR = _axFy, uR = _axU;
      if (uF === 2) lock++;
      if (uR === 3) spin++; else if (uR === 2) lock++;
      const um = uF > uR ? uF : uR;
      useSum += um < 1 ? um : 1;
      // front forces back into the car's axes
      const fFx = fxF * cd - fyF * sd, fFy = fxF * sd + fyF * cd;
      fx += fFx + fxR; fy += fFy + fyR; mz += a * fFy - b * fyR + escM;
      // Split-grip braking: the side on asphalt can brake harder than
      // the wheels on grass. ABS limits the imbalance, ESC counters it.
      if (fb && env.muL !== env.muR && !air) {
        const bias = split;
        const braking = Math.max(0, -dir * (fxF + fxR));
        const load = Math.min(1, fb / Math.max(1, capF + capR));
        mz += dir * bias * braking * load * CAR.track * .5 * (env.esc ? .12 : env.abs ? .45 : .8);
      }
      if (escM) fx -= (Math.abs(escM) / (CAR.track * 0.5)) * dir;
      const ax = fx * invM, ay = fy * invM;
      if (Math.abs(r) > 1.5) {
        // In a spin rotate the velocity vector exactly into the new body
        // frame. A yaw change alone must never accelerate a sliding car.
        r += mz * invI * h;
        const cos = Math.cos(r * h), sin = Math.sin(r * h);
        const x = vx + ax * h, y = vy + ay * h;
        vx = x * cos + y * sin; vy = y * cos - x * sin;
      } else {
        vx += (ax + r * vy) * h; vy += (ay - r * vx) * h; r += mz * invI * h;
      }
      axF += (ax - axF) * filt; ayF += (ay - ayF) * filt;
      sF = slipF; sR = slipR;
    }
    // ---- where that takes it
    car.yaw += r * h;
    const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
    car.x += (c * vx - s * vy) * h; car.y += (s * vx + c * vy) * h;
  }
  car.v = vx < -40 ? -40 : vx > 125 ? 125 : vx;
  car.vl = vy < -60 ? -60 : vy > 60 ? 60 : vy;
  car.yr = r < -12 ? -12 : r > 12 ? 12 : r;
  car.axF = axF; car.ayF = ayF; car.ax = axF; car.ay = ayF;
  car.slipF = sF; car.slipR = sR; car.use = useSum / n; car.wheelspin = spin / n; car.locked = lock / n;
}

// ---- hitting things ------------------------------------------------------------------------------
// Hard impacts dissipate more energy in deforming bodywork. At scraping
// speeds keep some spring, without a perpetual bounce at walking pace.
function restitution(speed, spring) {
  return spring * Math.min(1, speed / 3) / (1 + speed / 18);
}

let _ciJ = 0, _ciJt = 0;
function solveImpulse(vn, vt, kn, kt, knt, bounce, friction, impact) {
  const e = restitution(-vn, bounce);
  const want = -(1 + e) * vn, det = kn * kt - knt * knt;
  let j = det > 1e-12 ? (want * kt + vt * knt) / det : want / kn;
  let jt = det > 1e-12 ? (-vt * kn - want * knt) / det : 0;
  if (j <= 0 || Math.abs(jt) > friction * j) {
    // A normal impulse at an offset also changes tangential speed.
    // Limit the impulse that would stick the two surfaces together,
    // including that rotation, even for zero initial tangential speed.
    const sgn = jt < 0 ? -1 : 1;
    const d = kn + sgn * friction * knt;
    j = want / d;
    jt = sgn * friction * j;
  }
  _ciJ = j; _ciJt = jt;
  // Normal work lost to deformation (J). Frictional heat on a long
  // scrape shouldn't count as a head-on impact.
  if (impact) impact.crush = -0.5 * j * vn * (1 - e);
}

// the car against something that doesn't move: contact at (px, py), normal (nx, ny) pointing at the car.
// Returns the speed it hit with (m/s into the wall), 0 if it was moving away.
export function hitWall(car, px, py, nx, ny, bounce = 0.18, friction = 0.22, impact = null) {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw), vl = car.vl || 0;
  let wx = c * car.v - s * vl, wy = s * car.v + c * vl;
  const rx = px - car.x, ry = py - car.y, w = car.yr || 0;
  const vpx = wx - w * ry, vpy = wy + w * rx;
  const vn = vpx * nx + vpy * ny;
  if (vn >= 0) return 0;
  const tx = -ny, ty = nx, vt = vpx * tx + vpy * ty;
  const rn = rx * ny - ry * nx, rt = rx * ty - ry * tx, m = 1 / CAR.mass, i = 1 / CAR.inertia;
  solveImpulse(vn, vt, m + rn * rn * i, m + rt * rt * i, rn * rt * i, bounce, friction, impact);
  const j = _ciJ, jt = _ciJt;
  wx += (j * nx + jt * tx) * m; wy += (j * ny + jt * ty) * m;
  car.yr = w + (rn * j + rt * jt) * i;
  car.v = c * wx + s * wy; car.vl = -s * wx + c * wy;
  return -vn;
}

// two cars touching at (px, py), normal (nx, ny) from A to B. Each car that is `mine` takes its half
// of the exchange (a friend's car takes its own on its own screen). Returns the closing speed.
export function hitCars(A, B, px, py, nx, ny, mineA = true, mineB = true, bounce = 0.24, friction = 0.16, impact = null) {
  const ca = Math.cos(A.yaw), sa = Math.sin(A.yaw), vla = A.vl || 0;
  const cb = Math.cos(B.yaw), sb = Math.sin(B.yaw), vlb = B.vl || 0;
  let ax = ca * A.v - sa * vla, ay = sa * A.v + ca * vla;
  let bx = cb * B.v - sb * vlb, by = sb * B.v + cb * vlb;
  // The other screen applies its own half of the separation. Include
  // that offset here so both owners compute the same moment arms.
  const half = (impact?.depth || 0) * .5;
  const rax = px - A.x + (mineA ? 0 : nx * half), ray = py - A.y + (mineA ? 0 : ny * half);
  const rbx = px + (impact?.slideX || 0) - B.x - (mineB ? 0 : nx * half);
  const rby = py + (impact?.slideY || 0) - B.y - (mineB ? 0 : ny * half);
  const wa = A.yr || 0, wb = B.yr || 0;
  const rvx = bx - wb * rby - (ax - wa * ray), rvy = by + wb * rbx - (ay + wa * rax);
  const vn = rvx * nx + rvy * ny;
  if (vn >= 0) return 0;
  const tx = -ny, ty = nx, vt = rvx * tx + rvy * ty, m = 1 / CAR.mass, i = 1 / CAR.inertia;
  const ran = rax * ny - ray * nx, rbn = rbx * ny - rby * nx, rat = rax * ty - ray * tx, rbt = rbx * ty - rby * tx;
  solveImpulse(vn, vt, 2 * m + (ran * ran + rbn * rbn) * i, 2 * m + (rat * rat + rbt * rbt) * i, (ran * rat + rbn * rbt) * i, bounce, friction, impact);
  const j = _ciJ, jt = _ciJt;
  const ix = j * nx + jt * tx, iy = j * ny + jt * ty;
  if (mineA) { ax -= ix * m; ay -= iy * m; A.yr = wa - (ran * j + rat * jt) * i; A.v = ca * ax + sa * ay; A.vl = -sa * ax + ca * ay; }
  if (mineB) { bx += ix * m; by += iy * m; B.yr = wb + (rbn * j + rbt * jt) * i; B.v = cb * bx + sb * by; B.vl = -sb * bx + cb * by; }
  return -vn;
}
// a car's energy of motion (J), for the tests
export const energy = (car) => 0.5 * CAR.mass * (car.v * car.v + (car.vl || 0) ** 2) + 0.5 * CAR.inertia * (car.yr || 0) ** 2;
