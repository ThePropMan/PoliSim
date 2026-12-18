/// <reference lib="webworker" />
import { Simulation } from '../sim/simulation';
import type { WorldConfig, WorldState } from '../sim/types';

export type WorkerRequest =
  | { type: 'init'; config: WorldConfig }
  | { type: 'load'; state: WorldState }
  | { type: 'step'; ticks: number; macro: boolean }
  | { type: 'fastDays'; days: number }
  | { type: 'sync' };

export type WorkerResponse =
  | { type: 'ready'; state: WorldState; day: number; tick: number; ms: number }
  | { type: 'stepped'; state: WorldState; day: number; tick: number; ms: number };

let sim: Simulation | null = null;

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  const t0 = performance.now();
  if (msg.type === 'init') {
    sim = Simulation.create(msg.config);
    self.postMessage({ type: 'ready', state: sim.state, day: sim.state.day, tick: sim.state.tick, ms: performance.now() - t0 } satisfies WorkerResponse);
  } else if (msg.type === 'load') {
    sim = new Simulation(msg.state);
    self.postMessage({ type: 'ready', state: sim.state, day: sim.state.day, tick: sim.state.tick, ms: performance.now() - t0 } satisfies WorkerResponse);
  } else if (msg.type === 'step' && sim) {
    if (msg.macro) {
      sim.tickMacro(msg.ticks);
    } else {
      for (let i = 0; i < msg.ticks; i++) sim.tick();
    }
    self.postMessage({ type: 'stepped', state: sim.state, day: sim.state.day, tick: sim.state.tick, ms: performance.now() - t0 } satisfies WorkerResponse);
  } else if (msg.type === 'fastDays' && sim) {
    sim.runDaysFast(msg.days);
    self.postMessage({ type: 'stepped', state: sim.state, day: sim.state.day, tick: sim.state.tick, ms: performance.now() - t0 } satisfies WorkerResponse);
  } else if (msg.type === 'sync' && sim) {
    self.postMessage({ type: 'stepped', state: sim.state, day: sim.state.day, tick: sim.state.tick, ms: performance.now() - t0 } satisfies WorkerResponse);
  }
};
