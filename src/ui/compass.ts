import type { Simulation } from '../sim/simulation';

/**
 * Interactive All-Citizen Political Compass Scatterplot:
 * Plots every living adult citizen on the Economic (-1..+1) × Authority (-1..+1) plane,
 * colored by party/subculture, overlaid with party platforms, Government star, and Player Candidate.
 * Clicking any dot selects & focuses that citizen in the 3D world!
 */
export class PoliticalCompass {
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private pts: { id: number; x: number; y: number }[] = [];

  constructor(private onPickAgent: (id: number) => void) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'compass-canvas';
    this.canvas.width = 340;
    this.canvas.height = 300;
    this.ctx = this.canvas.getContext('2d')!;
    this.canvas.addEventListener('click', ev => {
      const rect = this.canvas.getBoundingClientRect();
      const mx = ((ev.clientX - rect.left) / rect.width) * this.canvas.width;
      const my = ((ev.clientY - rect.top) / rect.height) * this.canvas.height;
      let bestId: number | null = null;
      let bestD = 144; // 12px radius squared
      for (const p of this.pts) {
        const d2 = (p.x - mx) ** 2 + (p.y - my) ** 2;
        if (d2 < bestD) { bestD = d2; bestId = p.id; }
      }
      if (bestId != null) this.onPickAgent(bestId);
    });
  }

  draw(sim: Simulation) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const pad = 26;
    const rw = w - pad * 2;
    const rh = h - pad * 2;
    const cx = pad + rw / 2;
    const cy = pad + rh / 2;

    ctx.clearRect(0, 0, w, h);

    // Subtle 4-quadrant tint
    const qAlpha = 0.13;
    ctx.fillStyle = `rgba(224, 92, 82, ${qAlpha})`; ctx.fillRect(pad, pad, rw / 2, rh / 2); // Auth-Left
    ctx.fillStyle = `rgba(76, 110, 245, ${qAlpha})`; ctx.fillRect(cx, pad, rw / 2, rh / 2); // Auth-Right
    ctx.fillStyle = `rgba(64, 192, 87, ${qAlpha})`; ctx.fillRect(pad, cy, rw / 2, rh / 2); // Lib-Left
    ctx.fillStyle = `rgba(245, 159, 0, ${qAlpha})`; ctx.fillRect(cx, cy, rw / 2, rh / 2); // Lib-Right

    // Grid & axes
    ctx.strokeStyle = 'rgba(130, 140, 160, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, pad, rw, rh);
    ctx.beginPath();
    ctx.moveTo(pad, cy); ctx.lineTo(pad + rw, cy);
    ctx.moveTo(cx, pad); ctx.lineTo(cx, pad + rh);
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = 'rgba(120, 128, 145, 0.9)';
    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('AUTHORITARIAN', cx, 14);
    ctx.fillText('LIBERTARIAN', cx, h - 8);
    ctx.textAlign = 'left';
    ctx.fillText('LEFT', pad + 4, cy - 4);
    ctx.textAlign = 'right';
    ctx.fillText('RIGHT', pad + rw - 4, cy - 4);

    // Plot every adult citizen!
    const s = sim.state;
    this.pts = [];
    for (const a of s.agents) {
      if (a.age < 18) continue;
      const px = cx + a.beliefs.econ * (rw * 0.48);
      const py = cy - a.beliefs.auth * (rh * 0.48);
      const f = sim.faction(a.factionId);
      ctx.fillStyle = f ? f.color : 'rgba(148, 163, 184, 0.55)';
      ctx.beginPath();
      ctx.arc(px, py, a.isPlayerCandidate ? 5 : 2.3, 0, Math.PI * 2);
      ctx.fill();
      if (a.isPlayerCandidate) {
        ctx.strokeStyle = '#ffd43b';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      this.pts.push({ id: a.id, x: px, y: py });
    }

    // Plot party platform diamonds
    for (const f of s.factions) {
      const fx = cx + f.platform.econ * (rw * 0.48);
      const fy = cy - f.platform.auth * (rh * 0.48);
      ctx.fillStyle = f.color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(fx, fy - 6); ctx.lineTo(fx + 6, fy); ctx.lineTo(fx, fy + 6); ctx.lineTo(fx - 6, fy); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }

    // Plot Government marker (white/gold star ring)
    const gx = cx + s.gov.position.econ * (rw * 0.48);
    const gy = cy - s.gov.position.auth * (rh * 0.48);
    ctx.fillStyle = '#111827';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(gx, gy, 5.5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }
}
