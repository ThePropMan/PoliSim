import type { Activity, Agent } from './types';

/**
 * Compact Structure-of-Arrays (SoA) mirror of hot per-tick citizen movement & visual state.
 * Enables cache-friendly movement loops and zero-copy Transferable snapshots to the renderer.
 */

export const ACTIVITY_TO_CODE: Record<Activity, number> = {
  sleep: 0,
  commute: 1,
  work: 2,
  leisure: 3,
  school: 4,
  worship: 5,
  culture: 6,
  queue: 7,
  protest: 8,
  jailed: 9,
  strike: 10,
  home: 11,
  riot: 12,
};

export const HAT_TO_CODE: Record<string, number> = {
  none: 0,
  straw: 1,
  hardhat: 2,
  tophat: 3,
  cap: 4,
  helmet: 5,
  mortar: 6,
  crown: 7,
  beret: 8,
  cone: 9,
  tinfoil: 10,
  sash: 11,
};

export interface RenderAgentSnapshot {
  count: number;
  ids: Int32Array;
  x: Float32Array;
  z: Float32Array;
  heading: Float32Array;
  scale: Float32Array;
  activity: Uint8Array;
  speed: Float32Array;
  skin: Uint8Array;
  hat: Uint8Array;
  flags: Uint8Array; // bit0: protesting/sign, bit1: umbrella eligible, bit2: candidate/leader, bit3: sick, bit4: crazed
}

export class AgentSoA {
  capacity = 0;
  count = 0;
  ids = new Int32Array(0);
  x = new Float32Array(0);
  z = new Float32Array(0);
  tx = new Float32Array(0);
  tz = new Float32Array(0);
  heading = new Float32Array(0);
  speed = new Float32Array(0);
  scale = new Float32Array(0);
  activity = new Uint8Array(0);
  skin = new Uint8Array(0);
  hat = new Uint8Array(0);
  flags = new Uint8Array(0);

  ensure(n: number) {
    if (n <= this.capacity) return;
    const next = Math.max(256, Math.ceil(n * 1.4));
    this.ids = new Int32Array(next);
    this.x = new Float32Array(next);
    this.z = new Float32Array(next);
    this.tx = new Float32Array(next);
    this.tz = new Float32Array(next);
    this.heading = new Float32Array(next);
    this.speed = new Float32Array(next);
    this.scale = new Float32Array(next);
    this.activity = new Uint8Array(next);
    this.skin = new Uint8Array(next);
    this.hat = new Uint8Array(next);
    this.flags = new Uint8Array(next);
    this.capacity = next;
  }

  /** Pull positions & visual attributes from Agent objects into dense TypedArrays. */
  syncFromAgents(agents: Agent[], day: number, leaderId: number | null, mandatoryHat?: string) {
    const n = agents.length;
    this.ensure(n);
    this.count = n;
    for (let i = 0; i < n; i++) {
      const a = agents[i];
      const prevX = this.ids[i] === a.id ? this.x[i] : a.pos.x;
      const prevZ = this.ids[i] === a.id ? this.z[i] : a.pos.z;
      this.ids[i] = a.id;
      this.x[i] = a.pos.x;
      this.z[i] = a.pos.z;
      this.tx[i] = a.target.x;
      this.tz[i] = a.target.z;
      const dx = a.pos.x - prevX;
      const dz = a.pos.z - prevZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.02) {
        this.heading[i] = Math.atan2(dx, dz);
        this.speed[i] = Math.min(1, dist * 0.45);
      } else {
        const tdx = a.target.x - a.pos.x;
        const tdz = a.target.z - a.pos.z;
        if (tdx * tdx + tdz * tdz > 0.04) this.heading[i] = Math.atan2(tdx, tdz);
        this.speed[i] *= 0.65;
      }
      this.scale[i] = a.age < 6 ? 0.52 : a.age < 14 ? 0.72 : a.age < 18 ? 0.88 : 1.0;
      this.activity[i] = ACTIVITY_TO_CODE[a.activity] ?? 0;
      this.skin[i] = a.skinTone ?? (a.id % 5);

      // Hat selection: mandatory decree > leader/candidate > role hat
      let hatKey = 'none';
      if (mandatoryHat && mandatoryHat !== 'none') hatKey = mandatoryHat;
      else if (a.id === leaderId) hatKey = 'crown';
      else if (a.isPlayerCandidate) hatKey = a.hat || 'tophat';
      else if (a.hat) hatKey = a.hat;
      else if (a.job === 'farmer') hatKey = 'straw';
      else if (a.job === 'miner' || a.job === 'builder' || a.job === 'factory_worker') hatKey = 'hardhat';
      else if (a.job === 'banker' || a.classIdentity === 'elite') hatKey = 'tophat';
      else if (a.job === 'guard') hatKey = 'helmet';
      else if (a.job === 'scholar' || a.job === 'teacher') hatKey = 'mortar';
      else if (a.job === 'artist' || a.subculture === 'bohemian') hatKey = 'beret';
      else if (a.job === 'crafter' || a.job === 'merchant') hatKey = 'cap';
      this.hat[i] = HAT_TO_CODE[hatKey] ?? 0;

      let fl = 0;
      if (a.activity === 'protest' || a.activity === 'strike' || a.activity === 'riot') fl |= 1;
      if (a.activity !== 'sleep' && a.activity !== 'home' && a.activity !== 'jailed') fl |= 2;
      if (a.id === leaderId || a.isPlayerCandidate) fl |= 4;
      if ((a.sickUntil ?? 0) > day) fl |= 8;
      if ((a.crazeUntil ?? 0) > day) fl |= 16;
      this.flags[i] = fl;
    }
  }

  /** Fast SoA step for high-speed or regular tick movement, writing back to agents. */
  stepMovement(agents: Agent[], maxStep: number, wadeFn: (x: number, z: number) => number, teleport = false) {
    const n = agents.length;
    for (let i = 0; i < n; i++) {
      const a = agents[i];
      const dx = a.target.x - a.pos.x;
      const dz = a.target.z - a.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 0.0004) continue;
      if (teleport) {
        a.pos.x = a.target.x;
        a.pos.z = a.target.z;
      } else {
        const d = Math.sqrt(d2);
        const step = Math.min(d, maxStep * wadeFn(a.pos.x, a.pos.z));
        a.pos.x += (dx / d) * step;
        a.pos.z += (dz / d) * step;
      }
    }
  }

  /** Clone compact snapshot arrays suitable for postMessage transferables. */
  packSnapshot(): RenderAgentSnapshot {
    const n = this.count;
    return {
      count: n,
      ids: this.ids.slice(0, n),
      x: this.x.slice(0, n),
      z: this.z.slice(0, n),
      heading: this.heading.slice(0, n),
      scale: this.scale.slice(0, n),
      activity: this.activity.slice(0, n),
      speed: this.speed.slice(0, n),
      skin: this.skin.slice(0, n),
      hat: this.hat.slice(0, n),
      flags: this.flags.slice(0, n),
    };
  }
}
