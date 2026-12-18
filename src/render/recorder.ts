import type { Simulation } from '../sim/simulation';
import type { WorldConfig } from '../sim/types';

/**
 * PoliSim 2.0 Virality & Export Kit:
 * 1. Built-in WebM Skyline & History Timelapse Recorder (MediaRecorder from Three.js canvas)
 * 2. One-Click Shareable PNG Regime Card (3D snapshot + Political Compass + headline + seed)
 * 3. URL Hash Seed Sharing (#seed=...&preset=...&size=...&era=...&spice=...)
 */

export class TimelapseRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  recording = false;
  startedAt = 0;

  start(canvas: HTMLCanvasElement, onStop?: (blob: Blob) => void): boolean {
    if (this.recording) return false;
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return false;
    try {
      const stream = canvas.captureStream(30);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';
      this.chunks = [];
      this.recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_500_000 }) : new MediaRecorder(stream);
      this.recorder.ondataavailable = e => { if (e.data && e.data.size > 0) this.chunks.push(e.data); };
      this.recorder.onstop = () => {
        this.recording = false;
        const blob = new Blob(this.chunks, { type: 'video/webm' });
        if (onStop) onStop(blob);
        else downloadBlob(blob, `polisim-timelapse-${Date.now()}.webm`);
      };
      this.recorder.start(500);
      this.recording = true;
      this.startedAt = performance.now();
      return true;
    } catch {
      this.recording = false;
      return false;
    }
  }

  stop() {
    if (!this.recording || !this.recorder) return;
    try { this.recorder.stop(); } catch { this.recording = false; }
  }

  elapsedSec(): number {
    return this.recording ? (performance.now() - this.startedAt) / 1000 : 0;
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Generate a viral 1200×675 PNG Regime Card combining live 3D town snapshot + compass + telemetry! */
export function exportShareCard(canvas3d: HTMLCanvasElement, sim: Simulation) {
  const s = sim.state;
  const st = s.stats.at(-1);
  const out = document.createElement('canvas');
  out.width = 1200;
  out.height = 675;
  const ctx = out.getContext('2d')!;

  // Background 3D viewport capture (aspect-fit cover)
  const sw = canvas3d.width || 1200, sh = canvas3d.height || 675;
  const scale = Math.max(1200 / sw, 675 / sh);
  const dw = sw * scale, dh = sh * scale;
  ctx.drawImage(canvas3d, (1200 - dw) / 2, (675 - dh) / 2, dw, dh);

  // Sleek cinematic vignette gradient at bottom & top
  const topG = ctx.createLinearGradient(0, 0, 0, 140);
  topG.addColorStop(0, 'rgba(14,18,28,0.82)');
  topG.addColorStop(1, 'rgba(14,18,28,0)');
  ctx.fillStyle = topG;
  ctx.fillRect(0, 0, 1200, 140);

  const botG = ctx.createLinearGradient(0, 420, 0, 675);
  botG.addColorStop(0, 'rgba(14,18,28,0)');
  botG.addColorStop(0.45, 'rgba(14,18,28,0.82)');
  botG.addColorStop(1, 'rgba(10,13,22,0.96)');
  ctx.fillStyle = botG;
  ctx.fillRect(0, 420, 1200, 255);

  // Header brand + city title
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px Georgia, serif';
  ctx.fillText(`PoliSim — ${s.gov.cityName ?? 'Veridia'}`, 36, 54);
  ctx.fillStyle = '#f5b841';
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillText(`${s.gov.regimeName}  ·  Year ${sim.year()}  ·  ${s.urban?.era.toUpperCase() ?? 'PASTORAL'}  ·  Seed #${s.config.seed}`, 36, 86);

  // Mini Political Compass Scatterplot (top-right card)
  const cx = 1045, cy = 128, r = 82;
  ctx.fillStyle = 'rgba(16, 22, 34, 0.85)';
  ctx.beginPath(); ctx.roundRect(cx - r - 18, cy - r - 18, (r + 18) * 2, (r + 18) * 2, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
  ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();

  const stride = Math.max(1, Math.floor(s.agents.length / 400));
  for (let i = 0; i < s.agents.length; i += stride) {
    const a = s.agents[i];
    if (a.age < 18) continue;
    const f = sim.faction(a.factionId);
    ctx.fillStyle = f?.color ?? 'rgba(220,230,245,0.65)';
    ctx.beginPath();
    ctx.arc(cx + a.beliefs.econ * r, cy - a.beliefs.auth * r, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AUTH', cx, cy - r - 4);
  ctx.fillText('LIB', cx, cy + r + 11);
  ctx.textAlign = 'left';

  // Bottom Headline + KPI Strip
  const latest = s.socialFeed?.at(-1)?.text ?? s.events.at(-1)?.text ?? 'A living political society.';
  ctx.fillStyle = '#fde68a';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillText('LATEST FROM THE WIRE', 36, 520);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 600 22px Georgia, serif';
  ctx.fillText(`"${latest.slice(0, 92)}${latest.length > 92 ? '…' : ''}"`, 36, 552);

  const pills = [
    ['CITIZENS', String(s.agents.length)],
    ['WELLBEING', `${Math.round((st?.happiness ?? 0.6) * 100)}%`],
    ['LEGITIMACY', `${Math.round(s.gov.legitimacy * 100)}%`],
    ['SKYLINE', `${s.urban?.skylineMaxFloors ?? 2} FLOORS`],
    ['REVOLUTIONS', String(s.gov.revolutions)],
    ['ELECTIONS', String(s.gov.elections)],
  ];
  pills.forEach(([k, v], idx) => {
    const px = 36 + idx * 188;
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath(); ctx.roundRect(px, 582, 174, 62, 8); ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText(k, px + 14, 603);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.fillText(v, px + 14, 631);
  });

  out.toBlob(blob => {
    if (blob) downloadBlob(blob, `polisim-${(s.gov.cityName ?? 'city').toLowerCase().replace(/\s+/g, '-')}-y${sim.year()}.png`);
  }, 'image/png');
}

export function encodeShareUrl(cfg: WorldConfig): string {
  const params = new URLSearchParams({
    seed: String(cfg.seed),
    preset: cfg.ideologyPreset,
    size: cfg.sizePreset,
    era: cfg.eraMode ?? 'dynamic',
    spice: cfg.spice ?? 'standard',
    mode: cfg.mode ?? 'sandbox',
  });
  return `${window.location.origin}${window.location.pathname}#${params.toString()}`;
}

export function decodeShareUrl(): Partial<WorldConfig> | null {
  if (typeof window === 'undefined' || !window.location.hash || window.location.hash.length < 4) return null;
  try {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const seed = Number(params.get('seed'));
    const preset = params.get('preset');
    if (!preset && !seed) return null;
    return {
      seed: Number.isFinite(seed) && seed > 0 ? seed : undefined,
      ideologyPreset: preset ?? undefined,
      sizePreset: params.get('size') ?? undefined,
      eraMode: (params.get('era') as WorldConfig['eraMode']) ?? undefined,
      spice: (params.get('spice') as WorldConfig['spice']) ?? undefined,
      mode: (params.get('mode') as WorldConfig['mode']) ?? undefined,
    };
  } catch {
    return null;
  }
}
