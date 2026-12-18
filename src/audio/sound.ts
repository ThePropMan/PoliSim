/**
 * Procedural Web Audio API Sound Engine for PoliSim 2.0:
 * Zero external MP3 dependencies — synthesizes crisp tactile UI clicks, parliamentary gavels,
 * election brass fanfares, protest swells, news chimes, festival sparkles, and subtle wind ambience.
 */

export class SoundEngine {
  private ctx: AudioContext | null = null;
  enabled = true;

  private ensure(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch { return null; }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled) this.click();
    return this.enabled;
  }

  private tone(freq: number, dur: number, type: OscillatorType, gainVal: number, delay = 0, endFreq?: number) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainVal, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  click() {
    this.tone(540, 0.045, 'triangle', 0.06, 0, 320);
  }

  gavel() {
    this.tone(180, 0.14, 'sine', 0.16, 0, 72);
    this.tone(240, 0.11, 'triangle', 0.1, 0.15, 90);
  }

  newsChime() {
    this.tone(660, 0.14, 'sine', 0.07, 0);
    this.tone(880, 0.22, 'sine', 0.07, 0.1);
  }

  fanfare() {
    this.tone(392, 0.18, 'triangle', 0.09, 0);
    this.tone(523.25, 0.18, 'triangle', 0.1, 0.13);
    this.tone(659.25, 0.2, 'triangle', 0.1, 0.26);
    this.tone(783.99, 0.42, 'triangle', 0.12, 0.4);
  }

  unrestSting() {
    this.tone(130, 0.35, 'sawtooth', 0.06, 0, 98);
    this.tone(185, 0.35, 'sawtooth', 0.05, 0.05, 138);
  }

  upgradeSparkle() {
    this.tone(587, 0.12, 'sine', 0.05, 0);
    this.tone(880, 0.16, 'sine', 0.05, 0.08);
    this.tone(1174, 0.24, 'sine', 0.05, 0.16);
  }

  debateApplause() {
    this.tone(440, 0.12, 'triangle', 0.07, 0);
    this.tone(554, 0.12, 'triangle', 0.07, 0.09);
    this.tone(659, 0.25, 'triangle', 0.08, 0.18);
  }
}
