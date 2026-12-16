// The host's clock, on a guest's screen (pure: Node tests it, test/net.test.mjs).
//
// Every car a room's screens tell each other about is stamped with when it was there, on the host's clock
// (in ms, as the host's performance.now()). A guest learns how far its own clock is from the host's by asking
// the time now and then (ping → pong): the host's answer was true half the round trip before it came back.
// Of the last few answers the one that came back quickest is the one believed (the others waited somewhere
// on the way). A host's own offset is 0.
export class ClockSync {
  constructor(keep = 12) { this.keep = keep; this.samples = []; this.off = 0; this.rtt = Infinity; this.ok = false; }
  // sentAt: this screen's clock when it asked; hostAt: the host's clock when it answered; now: this screen's clock
  sample(sentAt, hostAt, now) {
    const rtt = now - sentAt;
    if (!Number.isFinite(rtt) || !Number.isFinite(hostAt) || rtt < 0 || rtt > 5000) return false;
    this.samples.push({ rtt, off: hostAt + rtt / 2 - now });
    if (this.samples.length > this.keep) this.samples.shift();
    let best = this.samples[0];
    for (const s of this.samples) if (s.rtt < best.rtt) best = s;
    this.off = best.off; this.rtt = best.rtt; this.ok = true;
    return true;
  }
  // (after this screen was stopped – a phone asleep – its clock may have stopped with it: start again)
  reset() { this.samples.length = 0; this.ok = false; this.rtt = Infinity; }
  toHost(local) { return local + this.off; }
  // a stamp from the host's clock on this screen's: never later than now (a stamp from the future is a clock
  // not yet worked out), and a stamp that is missing or nonsense is taken as now
  toLocal(hostT, now) {
    if (!Number.isFinite(hostT)) return now;
    const t = hostT - this.off;
    return t > now ? now : t;
  }
}
