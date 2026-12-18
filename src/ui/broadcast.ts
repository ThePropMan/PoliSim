import type { Simulation } from '../sim/simulation';
import type { ActiveDilemma, DebateState, ElectionBroadcast } from '../sim/types';
import { resolveDilemma } from '../sim/events';
import { answerDebate } from '../sim/candidate';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/**
 * PoliSim 2.0 Dramatic Overlay Studio:
 * - Interactive Branching Dilemma Cards (with Fly-To camera button)
 * - Election Night Live Broadcast Studio (animated hemicycle, district flips, pundit desk)
 * - Live 3-Round Election Debate Stage (momentum meter, opponent scorecards, viral soundbites)
 */
export class BroadcastStudio {
  private root: HTMLDivElement;
  private openKind: 'none' | 'dilemma' | 'election' | 'debate' = 'none';
  private shownDilemmaId = '';
  private shownElectionDay = -1;
  private lastDebateKey = '';

  constructor(
    private cb: {
      pause: () => void;
      resume: () => void;
      flyTo: (x: number, z: number) => void;
      toast: (msg: string) => void;
      onSound: (kind: 'click' | 'gavel' | 'fanfare' | 'news' | 'debate') => void;
      onStateChange: () => void;
    },
  ) {
    this.root = document.createElement('div');
    this.root.className = 'studio-backdrop hidden';
    document.body.append(this.root);
  }

  get isOpen() { return this.openKind !== 'none'; }

  close() {
    if (this.openKind === 'none') return;
    this.openKind = 'none';
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
    this.cb.resume();
  }

  /** Poll simulation state for newly triggered Dilemmas, Debates, or Election Nights (Hybrid Smart Pause!). */
  sync(sim: Simulation, allowAutoBroadcast: boolean) {
    const s = sim.state;
    // 1. Live Debate takes top priority in Candidate Mode
    if (s.candidate?.debate?.active) {
      const key = `${s.candidate.debate.round}|${s.candidate.debate.playerScore}`;
      if (this.openKind !== 'debate' || this.lastDebateKey !== key) {
        this.lastDebateKey = key;
        this.showDebate(sim, s.candidate.debate);
      }
      return;
    }

    // 2. Election Night Broadcast Studio!
    if (allowAutoBroadcast && s.lastBroadcast && s.lastBroadcast.day !== this.shownElectionDay && s.day - s.lastBroadcast.day <= 1) {
      this.shownElectionDay = s.lastBroadcast.day;
      this.showElection(s.lastBroadcast);
      return;
    }

    // 3. Interactive Dilemma Card (smart-pauses in Candidate & Scenario modes, or Sandbox when enabled)
    if (allowAutoBroadcast && s.activeDilemma && s.activeDilemma.id !== this.shownDilemmaId && this.openKind === 'none') {
      this.shownDilemmaId = s.activeDilemma.id;
      this.showDilemma(sim, s.activeDilemma);
    }
  }

  showDilemma(sim: Simulation, d: ActiveDilemma) {
    this.openKind = 'dilemma';
    this.cb.pause();
    this.cb.onSound('news');
    this.root.classList.remove('hidden');
    const catLabel: Record<ActiveDilemma['category'], string> = {
      crisis: 'CRISIS DISPATCH', policy: 'POLICY DILEMMA', scandal: 'SCANDAL ALERT',
      urban: 'URBAN GROWTH', spicy: 'VIRAL FLASHPOINT', foreign: 'FOREIGN ENVOY',
    };
    this.root.innerHTML = `
      <div class="studio-card dilemma-card ${d.spicy ? 'spicy' : ''}">
        <div class="studio-top">
          <span class="pill-badge ${d.category}">${catLabel[d.category]}</span>
          <span class="muted">Year ${sim.year()} · Day ${(d.day % 30) + 1}</span>
          ${d.targetPos ? '<button class="mini-btn" id="studio-fly">📍 Inspect Site</button>' : ''}
        </div>
        <h2>${esc(d.title)}</h2>
        <p class="studio-body">${esc(d.body)}</p>
        <div class="dilemma-options">
          ${d.options.map(o => `
            <button class="dilemma-opt" data-opt="${esc(o.id)}">
              <div class="opt-head"><b>${esc(o.label)}</b>${o.cost ? `<span class="opt-cost">Cost ${o.cost}</span>` : ''}</div>
              <div class="opt-sum">${esc(o.summary)}</div>
              <div class="opt-tags">${o.tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>
            </button>
          `).join('')}
        </div>
      </div>`;

    this.root.querySelector('#studio-fly')?.addEventListener('click', () => {
      if (d.targetPos) this.cb.flyTo(d.targetPos.x, d.targetPos.z);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-opt]').forEach(btn => {
      btn.onclick = () => {
        const res = resolveDilemma(sim, btn.dataset.opt!);
        this.cb.onSound('gavel');
        if (res) this.cb.toast(res);
        this.close();
        this.cb.onStateChange();
      };
    });
  }

  showElection(b: ElectionBroadcast) {
    this.openKind = 'election';
    this.cb.pause();
    this.cb.onSound('fanfare');
    this.root.classList.remove('hidden');

    // Build 40-seat hemicycle SVG
    const seats: { color: string; name: string }[] = [];
    for (const r of b.results) {
      for (let i = 0; i < r.seats; i++) seats.push({ color: r.color, name: r.name });
    }
    const hemi = renderHemicycleSvg(seats);

    this.root.innerHTML = `
      <div class="studio-card broadcast-card">
        <div class="broadcast-banner" style="--win:${b.winnerColor}">
          <span class="live-dot">● LIVE ELECTION NIGHT</span>
          <span>YEAR ${b.year} · ${esc(b.regimeName.toUpperCase())}</span>
          <button class="mini-btn" id="studio-close">Continue ↵</button>
        </div>
        <div class="broadcast-hero">
          <div class="broadcast-winner">
            <div class="kicker">${b.flipped ? '⚡ POWER FLIPS HANDS!' : '🏛️ INCUMBENTS HOLD THE CAPITOL'}</div>
            <h2><span class="swatch" style="background:${b.winnerColor}"></span>${esc(b.winnerName)}</h2>
            <p class="lead">Led by <b>${esc(b.leaderName)}</b> · Turnout: <b>${b.turnout}</b> voters · Margin: <b>${(b.margin * 100).toFixed(1)}%</b></p>
            <div class="pundit-box"><span>🎙️ PUNDIT DESK:</span> ${esc(b.punditQuote)}</div>
          </div>
          <div class="broadcast-hemi">${hemi}</div>
        </div>
        <div class="broadcast-grid">
          <div class="b-col">
            <h4>Vote Share &amp; Seat Swings</h4>
            ${b.results.map(r => {
              const delta = r.seats - r.prevSeats;
              const dStr = delta > 0 ? `<span class="pos">+${delta}</span>` : delta < 0 ? `<span class="neg">${delta}</span>` : `<span class="muted">±0</span>`;
              return `
                <div class="b-row">
                  <span class="dot" style="background:${r.color}"></span>
                  <span class="nm">${esc(r.name)}</span>
                  <div class="b-bar"><div style="width:${Math.round(r.voteShare * 100)}%;background:${r.color}"></div></div>
                  <span class="pct">${Math.round(r.voteShare * 100)}%</span>
                  <span class="seats"><b>${r.seats}</b> (${dStr})</span>
                </div>`;
            }).join('')}
          </div>
          <div class="b-col">
            <h4>District Results <small>(click to fly camera)</small></h4>
            <div class="district-chips">
              ${b.districtWinners.slice(0, 12).map(d => `
                <button class="dist-chip" data-dx="${d.x}" data-dz="${d.z}" style="border-left:4px solid ${d.color}">
                  <b>${esc(d.name)}</b><span>${esc(d.factionName)}</span>
                </button>`).join('')}
            </div>
          </div>
        </div>
      </div>`;

    this.root.querySelector('#studio-close')?.addEventListener('click', () => {
      this.cb.onSound('click');
      this.close();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-dx]').forEach(btn => {
      btn.onclick = () => {
        this.cb.flyTo(Number(btn.dataset.dx), Number(btn.dataset.dz));
        this.close();
      };
    });
  }

  showDebate(sim: Simulation, deb: DebateState) {
    this.openKind = 'debate';
    this.cb.pause();
    this.root.classList.remove('hidden');
    const cand = sim.agent(sim.state.candidate?.agentId);
    const momPct = Math.round(50 + deb.momentum * 2);

    this.root.innerHTML = `
      <div class="studio-card debate-card">
        <div class="broadcast-banner" style="--win:#f59f00">
          <span class="live-dot">🎙️ LIVE ELECTION DEBATE</span>
          <span>ROUND ${deb.round} OF ${deb.totalRounds} · ${esc(deb.topic.toUpperCase())}</span>
        </div>
        <div class="debate-scores">
          <div class="podium you">
            <div class="p-role">YOU</div>
            <div class="p-name">${esc(cand?.name ?? 'Candidate')}</div>
            <div class="p-score">${deb.playerScore}</div>
          </div>
          ${deb.opponents.map(op => `
            <div class="podium" style="border-top:3px solid ${op.color}">
              <div class="p-role">${esc(op.factionName)}</div>
              <div class="p-name">${esc(op.name)}</div>
              <div class="p-score">${op.score}</div>
            </div>`).join('')}
        </div>
        <div class="momentum-wrap">
          <span>Crowd Momentum</span>
          <div class="momentum-bar"><div style="width:${Math.max(8, Math.min(96, momPct))}%"></div></div>
        </div>
        <div class="debate-quote">${esc(deb.lastQuote)}</div>
        <h3 class="debate-q">“${esc(deb.question)}”</h3>
        <div class="dilemma-options">
          ${deb.options.map(o => `
            <button class="dilemma-opt" data-deb="${esc(o.id)}">
              <div class="opt-head"><b>${esc(o.label)}</b><span class="tone-pill">${esc(o.tone)}</span></div>
              <div class="opt-sum"><i>${esc(o.quote)}</i></div>
            </button>`).join('')}
        </div>
      </div>`;

    this.root.querySelectorAll<HTMLButtonElement>('[data-deb]').forEach(btn => {
      btn.onclick = () => {
        const res = answerDebate(sim, btn.dataset.deb!);
        this.cb.onSound(res.finished ? 'fanfare' : 'debate');
        this.cb.toast(res.summary);
        if (res.finished) {
          this.close();
          this.cb.onStateChange();
        } else if (sim.state.candidate?.debate) {
          this.showDebate(sim, sim.state.candidate.debate);
        }
      };
    });
  }
}

export function renderHemicycleSvg(seats: { color: string; name: string }[]): string {
  const rows = [7, 10, 11, 12]; // 40 seats
  const slots: { x: number; y: number; ang: number }[] = [];
  rows.forEach((n, r) => {
    const rad = 42 + r * 17;
    for (let i = 0; i < n; i++) {
      const ang = Math.PI - (i / Math.max(1, n - 1)) * Math.PI;
      slots.push({ x: 115 + Math.cos(ang) * rad, y: 112 - Math.sin(ang) * rad, ang });
    }
  });
  slots.sort((a, b) => b.ang - a.ang);
  const dots = slots.map((pt, i) => {
    const s = seats[i];
    return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="5.2" fill="${s ? s.color : 'rgba(148,163,184,0.28)'}"><title>${s ? esc(s.name) : 'Vacant'}</title></circle>`;
  }).join('');
  return `<svg viewBox="0 0 230 124" class="hemi-svg">${dots}<text x="115" y="114" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" opacity="0.65">${seats.length} SEATS</text></svg>`;
}
