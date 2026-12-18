import { Simulation } from '../sim/simulation';
import type { WorkerRequest, WorkerResponse } from './sim.worker';

/**
 * Adaptive Simulation Runner:
 * - At interactive speeds (1x..16x), runs crisp fixed-step ticks with a strict frame budget (<10ms)
 *   so 3D animation, picking, and HUD stay locked at 60 FPS.
 * - At high speeds (64x..1000x), uses macro-tick stepping and optional Web Worker offload so
 *   even a 3,000-citizen Metropolis fast-forwards decades without freezing the browser UI.
 */
export class SimBridge {
  private worker: Worker | null = null;
  private busy = false;
  lastStepMs = 0;

  constructor(private onWorkerSync?: (sim: Simulation) => void) {
    try {
      if (typeof Worker !== 'undefined') {
        this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
        };
      }
    } catch {
      this.worker = null;
    }
  }

  get isWorkerBusy() { return this.busy; }

  /** Offload a multi-day jump (e.g., 1000x Century Mode burst) to the Web Worker when available. */
  async runBurstAsync(sim: Simulation, days: number): Promise<boolean> {
    if (!this.worker || this.busy || days < 2) return false;
    this.busy = true;
    return new Promise<boolean>(resolve => {
      const w = this.worker!;
      const handle = (ev: MessageEvent<WorkerResponse>) => {
        const res = ev.data;
        if (res.type === 'ready') {
          w.postMessage({ type: 'fastDays', days } satisfies WorkerRequest);
          return;
        }
        if (res.type === 'stepped') {
          w.removeEventListener('message', handle);
          this.busy = false;
          this.lastStepMs = res.ms;
          // Apply stepped world state back onto active Simulation instance
          const prevEventCount = sim.state.events.length;
          const prevDay = sim.state.day;
          sim.state = res.state;
          sim.rng.state = res.state.rngState;
          sim.reindex();
          sim.computeFreeCells();
          // Replay newly added events to listeners (HUD/Audio/Dilemmas)
          const newEvents = sim.state.events.filter(e => e.day > prevDay || sim.state.events.length > prevEventCount);
          for (const e of newEvents.slice(-8)) for (const l of sim.listeners) l(e);
          this.onWorkerSync?.(sim);
          resolve(true);
        }
      };
      w.addEventListener('message', handle);
      w.postMessage({ type: 'load', state: sim.state } satisfies WorkerRequest);
    });
  }

  /**
   * Frame-budgeted simulation advance for the requestAnimationFrame loop.
   * Returns true if any ticks ran.
   */
  advance(sim: Simulation, speedMul: number, dt: number, shouldStop: () => boolean): boolean {
    if (speedMul <= 0 || this.busy) return false;
    const t0 = performance.now();
    // Strict budget keeps rendering at 60 FPS even on 3,000-citizen metropolises
    const budgetMs = speedMul >= 64 ? 11 : 9;
    const budgetEnd = t0 + budgetMs;
    const targetTicks = speedMul * dt * 60;
    let ran = false;

    if (speedMul >= 256) {
      // Hyper-speed / Century Mode: step full days with macro movement
      const targetDays = Math.max(1, Math.round(targetTicks / 96));
      for (let d = 0; d < targetDays; d++) {
        sim.runDayFast();
        ran = true;
        if (shouldStop() || performance.now() > budgetEnd) break;
      }
    } else if (speedMul >= 32) {
      // Fast-forward: step hourly macro ticks (skips redundant 4x sub-hour walks)
      const hours = Math.max(1, Math.round(targetTicks / 4));
      for (let h = 0; h < hours; h++) {
        sim.tickMacro(4);
        ran = true;
        if (shouldStop() || performance.now() > budgetEnd) break;
      }
    } else {
      // Interactive speeds (1x..16x): full 4-tick/hour fidelity
      const steps = Math.max(0, Math.floor(targetTicks));
      for (let i = 0; i < steps; i++) {
        sim.tick();
        ran = true;
        if (shouldStop() || performance.now() > budgetEnd) break;
      }
    }

    if (ran) {
      sim.syncSoA();
      this.lastStepMs = performance.now() - t0;
    }
    return ran;
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
  }
}
