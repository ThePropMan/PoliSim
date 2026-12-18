import type { Simulation } from '../sim/simulation';
import {
  appointCabinet, attemptSubversion, callBillVote, digDossier, draftBill, fundraise,
  holdDistrictRally, leakDossier, makeCampaignPromise, openDistrictOffice, PROMISE_TEMPLATES, startDebate, swayFactionOnBill,
} from '../sim/candidate';
import { districtMap } from '../sim/districts';
import { placeLandmark } from '../sim/urban';
import type { CabinetMember, CampaignPromise, Policy } from '../sim/types';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

const BILL_PRESETS: { id: string; title: string; key: keyof Policy | 'absurd_law'; value: number | string; desc: string }[] = [
  { id: 'tax_cut', title: 'Middle-Class Tax Cut (15%)', key: 'taxRate', value: 0.15, desc: 'Lower tax rate to 15%.' },
  { id: 'tax_hike', title: 'Progressive Revenue Act (42%)', key: 'taxRate', value: 0.42, desc: 'Raise tax rate to 42%.' },
  { id: 'welfare_up', title: 'Universal Welfare Expansion (68%)', key: 'welfare', value: 0.68, desc: 'Boost welfare & pensions.' },
  { id: 'upzone', title: 'Skyline Upzoning Act (95%)', key: 'zoningFreedom', value: 0.95, desc: 'Unlock tall high-rise towers.' },
  { id: 'nimby_cap', title: 'Heritage Height Cap (20%)', key: 'zoningFreedom', value: 0.2, desc: 'Preserve low-rise neighborhoods.' },
  { id: 'green_act', title: 'Clean Valley Green Act (75%)', key: 'greenRegulation', value: 0.75, desc: 'Slash industrial smog.' },
  { id: 'police_up', title: 'Law & Order Surge (75%)', key: 'enforcement', value: 0.75, desc: 'Expand guards & enforcement.' },
  { id: 'liberty_up', title: 'Charter of Civil Liberties (92%)', key: 'civilLiberty', value: 0.92, desc: 'Guarantee speech & assembly.' },
  { id: 'hats', title: 'Mandatory Hat Act', key: 'absurd_law', value: 'mandatory_hats', desc: 'Everyone wears regulation hats.' },
  { id: 'fourday', title: 'Four-Day Weekend Act', key: 'absurd_law', value: 'four_day_week', desc: 'Happier rested citizens.' },
  { id: 'lottery', title: 'Grand Civic Lottery Act', key: 'absurd_law', value: 'wealth_lottery', desc: 'Annual instant tycoon draw.' },
];

export function renderCandidateDrawer(container: HTMLElement, sim: Simulation): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) {
    return `
      <div class="empty-callout">
        <h3>Observer / Sandbox Mode</h3>
        <p>You are observing in Sandbox Mode. Click any adult citizen in the 3D world and select <b>Play as This Citizen</b> to enter Candidate Career Mode.</p>
      </div>`;
  }
  const ag = sim.agent(c.agentId);
  const fac = sim.faction(c.factionId);
  const districts = [...districtMap(sim).values()];
  const rivals = s.factions.filter(f => f.id !== c.factionId);
  const partyMembers = s.agents.filter(a => a.age >= 18 && a.id !== c.agentId && a.factionId === c.factionId).slice(0, 8);
  const fallbackPool = partyMembers.length ? partyMembers : s.agents.filter(a => a.age >= 18 && a.id !== c.agentId).slice(0, 8);
  const unusedDossiers = c.dossiers.filter(d => !d.used);
  const activeDonors = (c.donors ?? []).filter(d => d.fulfilled == null);

  const html = `
    <div class="cand-banner" style="border-left:4px solid ${fac?.color ?? '#3b82f6'}">
      <div class="cand-top">
        <div>
          <div class="cand-name">${esc(ag?.name ?? 'Candidate')}</div>
          <div class="muted">${esc(fac?.name ?? 'Independent')} · ${c.inOffice ? '<span class="status-tag ok">In Office</span>' : '<span class="status-tag">Opposition</span>'}</div>
        </div>
        <div class="legacy-pill" title="${esc(c.legacyVerdict ?? '')}">Legacy <b>${c.legacyScore}</b></div>
      </div>
      <div class="cand-stats">
        <div><span>Pol. Cap</span><b>${Math.round(c.politicalCapital)}</b></div>
        <div><span>War Chest</span><b>${Math.round(c.warChest)}</b></div>
        <div><span>Recog.</span><b>${Math.round(c.nameRecognition * 100)}%</b></div>
        <div><span>Credib.</span><b>${Math.round(c.credibility * 100)}%</b></div>
        <div><span>Scandal</span><b class="${c.scandalHeat > 0.4 ? 'bad-txt' : ''}">${Math.round(c.scandalHeat * 100)}%</b></div>
      </div>
    </div>

    <h3>District Campaigning</h3>
    <div class="cand-actions">
      <div class="inline-row">
        <select id="cand-dist">
          ${districts.map(d => `<option value="${d.key}">${esc(d.name)} (${d.adults} voters)${(c.districtOffices ?? []).includes(d.key) ? ' · HQ' : ''}</option>`).join('') || '<option value="">Central Plaza</option>'}
        </select>
        <button class="primary" data-cand="rally">Hold Rally</button>
        <button data-cand="office" title="Open permanent field office (10 PC · 65$)">Open HQ</button>
      </div>
      <div class="btn-grid-2">
        <button data-cand="fund-clean">Grassroots Donors</button>
        <button data-cand="fund-guild">Business Guild</button>
        <button data-cand="fund-union">Labor Union</button>
        <button data-cand="fund-shady">Backroom Cash</button>
        <button data-cand="debate">Call Live Debate</button>
        <button data-cand="ego-statue">Build Monument</button>
      </div>
      ${activeDonors.length ? `<div class="donor-notes">${activeDonors.map(d => `<div class="donor-pill">${esc(d.label)}: <span>${esc(d.expectation)}</span></div>`).join('')}</div>` : ''}
    </div>

    <h3>Legislative Floor ${c.inOffice ? '(Governing)' : '(Opposition)'}</h3>
    ${c.pendingBill ? `
      <div class="bill-box">
        <div class="bill-head">
          <b>${esc(c.pendingBill.title)}</b>
          <span>YES <b>${c.pendingBill.yesSeats}</b> / ${c.pendingBill.neededSeats}</span>
        </div>
        ${c.pendingBill.clauses && c.pendingBill.clauses.length > 1 ? `
          <div class="bill-clauses">${c.pendingBill.clauses.map(cl => `<span>• ${esc(cl.title)}</span>`).join('')}</div>` : ''}
        <div class="bill-rows">
          ${c.pendingBill.supportByFaction.map(r => {
            const dos = unusedDossiers.find(d => d.factionId === r.factionId);
            return `
              <div class="bill-row">
                <span class="dot" style="background:${r.color}"></span>
                <span class="nm">${esc(r.name)} (${r.seats})</span>
                <span class="vote-pill ${r.vote}">${r.vote.toUpperCase()}</span>
                ${r.vote !== 'yes' ? `<button class="mini-btn" data-sway="${r.factionId}">Deal</button>` : ''}
                ${r.vote !== 'yes' && dos ? `<button class="mini-btn warn" data-sway-dos="${r.factionId}|${dos.id}">Leverage</button>` : ''}
              </div>`;
          }).join('')}
        </div>
        <button class="primary full-btn" data-cand="call-vote">Call Floor Vote</button>
      </div>
    ` : `
      <div class="bill-builder">
        <div class="inline-row">
          <select id="bill-select">
            ${BILL_PRESETS.map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('')}
          </select>
        </div>
        <div class="inline-row">
          <select id="bill-rider">
            <option value="">+ Optional Coalition Rider (None)</option>
            ${BILL_PRESETS.map(b => `<option value="${b.id}">Rider: ${esc(b.title)}</option>`).join('')}
          </select>
          <button class="primary" data-cand="draft-bill">Draft Bill</button>
        </div>
      </div>
    `}

    <h3>Campaign Promises (${c.promises.filter(p => p.status === 'kept').length} kept)</h3>
    <div class="inline-row">
      <select id="promise-select">
        ${PROMISE_TEMPLATES.map(p => `<option value="${p.metric}">${esc(p.label)}</option>`).join('')}
      </select>
      <button data-cand="promise">Pledge</button>
    </div>
    <div class="promise-list">
      ${c.promises.slice(-4).map(p => `<div class="promise-item ${p.status}"><span>${esc(p.label)}</span><b>${p.status.toUpperCase()}</b></div>`).join('') || '<div class="muted">No active promises yet.</div>'}
    </div>

    <h3>Opposition Research &amp; Dossiers</h3>
    ${rivals.length ? `
      <div class="inline-row">
        <select id="rival-select">
          ${rivals.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}
        </select>
        <button data-cand="dig">Investigate (15 PC)</button>
      </div>` : '<div class="muted">No rival parties to investigate yet.</div>'}
    ${unusedDossiers.map(d => `
      <div class="dossier-card">
        <div><b>${esc(d.targetName)}</b> (${esc(d.factionName)})</div>
        <div class="muted">“${esc(d.secret)}”</div>
        <button class="mini-btn warn" data-leak="${d.id}">Leak to Press</button>
      </div>`).join('')}

    ${c.inOffice ? `
      <h3>Cabinet Appointments</h3>
      <div class="inline-row">
        <select id="cab-role">
          <option value="treasurer">Treasurer</option>
          <option value="police_chief">Police Chief</option>
          <option value="chief_planner">Chief Planner</option>
          <option value="press_secretary">Press Secretary</option>
        </select>
        <select id="cab-agent">
          ${fallbackPool.map(a => `<option value="${a.id}">${esc(a.name)} (${Math.round(a.skill * 100)}%)</option>`).join('')}
        </select>
        <button data-cand="appoint">Assign</button>
      </div>
      <div class="cab-list">
        ${c.cabinet.map(m => `<div class="cab-chip"><b>${esc(m.role.replace('_', ' '))}:</b> ${esc(m.name)} (${Math.round(m.competence * 100)}% skill · ${Math.round(m.loyalty * 100)}% loyal)</div>`).join('')}
      </div>

      <h3>Executive &amp; Constitutional Actions</h3>
      <div class="btn-grid-2">
        <button class="danger-btn" data-subvert="pack_courts">Pack Courts (25 PC)</button>
        <button class="danger-btn" data-subvert="muzzle_press">Censor Press (25 PC)</button>
        <button class="danger-btn" data-subvert="abolish_terms">End Term Limits</button>
        <button class="danger-btn" data-subvert="self_coup">Emergency Self-Coup</button>
      </div>
    ` : ''}

    <div class="legacy-box">
      <b>Historical Assessment:</b> ${esc(c.legacyVerdict ?? 'Building your reputation…')}
      <div class="muted">Terms: ${c.termsWon} · Bills: ${c.billsPassed} · Years: ${c.yearsInPower.toFixed(1)} · Monuments: ${c.statuesBuilt}</div>
    </div>
  `;

  container.innerHTML = html;
  return html;
}

export function handleCandidateClick(
  container: HTMLElement,
  target: HTMLElement,
  sim: Simulation,
  toast: (msg: string) => void,
  onSound: (k: 'click' | 'gavel' | 'fanfare' | 'news') => void,
): boolean {
  const candAct = target.dataset.cand;
  if (candAct) {
    if (candAct === 'rally') {
      const sel = container.querySelector<HTMLSelectElement>('#cand-dist');
      const dk = sel && sel.value ? Number(sel.value) : undefined;
      toast(holdDistrictRally(sim, dk));
      onSound('fanfare');
    } else if (candAct === 'office') {
      const sel = container.querySelector<HTMLSelectElement>('#cand-dist');
      const dk = sel && sel.value ? Number(sel.value) : 0;
      toast(openDistrictOffice(sim, dk));
      onSound('click');
    } else if (candAct === 'fund-clean') {
      toast(fundraise(sim, 'grassroots')); onSound('click');
    } else if (candAct === 'fund-guild') {
      toast(fundraise(sim, 'guild')); onSound('click');
    } else if (candAct === 'fund-union') {
      toast(fundraise(sim, 'union')); onSound('click');
    } else if (candAct === 'fund-shady') {
      toast(fundraise(sim, 'backroom')); onSound('news');
    } else if (candAct === 'debate') {
      const d = startDebate(sim);
      toast(d ? 'Live Election Debate starting now.' : 'Cannot start debate right now.');
      onSound('news');
    } else if (candAct === 'ego-statue') {
      const b = placeLandmark(sim, 'statue', undefined, { statueScale: 1.9 });
      toast(b ? `Unveiled "${b.customName}"!` : 'Not enough treasury funds for a monument.');
      onSound('fanfare');
    } else if (candAct === 'draft-bill') {
      const sel = container.querySelector<HTMLSelectElement>('#bill-select');
      const rSel = container.querySelector<HTMLSelectElement>('#bill-rider');
      const bp = BILL_PRESETS.find(x => x.id === sel?.value) ?? BILL_PRESETS[0];
      const rider = rSel?.value ? BILL_PRESETS.find(x => x.id === rSel.value && x.id !== bp.id) : undefined;
      draftBill(sim, bp.title, bp.key, bp.value, rider ? [{ title: rider.title, key: rider.key, value: rider.value }] : undefined);
      toast(`Drafted "${bp.title}"${rider ? ` + ${rider.title}` : ''} for parliamentary floor.`);
      onSound('click');
    } else if (candAct === 'call-vote') {
      const res = callBillVote(sim);
      toast(res.message);
      onSound('gavel');
    } else if (candAct === 'promise') {
      const sel = container.querySelector<HTMLSelectElement>('#promise-select');
      toast(makeCampaignPromise(sim, (sel?.value as CampaignPromise['metric']) ?? 'tax_low'));
      onSound('click');
    } else if (candAct === 'dig') {
      const sel = container.querySelector<HTMLSelectElement>('#rival-select');
      if (sel?.value) toast(digDossier(sim, Number(sel.value)));
      onSound('news');
    } else if (candAct === 'appoint') {
      const rSel = container.querySelector<HTMLSelectElement>('#cab-role');
      const aSel = container.querySelector<HTMLSelectElement>('#cab-agent');
      if (rSel && aSel) toast(appointCabinet(sim, rSel.value as CabinetMember['role'], Number(aSel.value)));
      onSound('click');
    }
    return true;
  }

  if (target.dataset.sway) {
    toast(swayFactionOnBill(sim, Number(target.dataset.sway)));
    onSound('click');
    return true;
  }
  if (target.dataset.swayDos) {
    const [fid, did] = target.dataset.swayDos.split('|');
    toast(swayFactionOnBill(sim, Number(fid), did));
    onSound('news');
    return true;
  }
  if (target.dataset.leak) {
    toast(leakDossier(sim, target.dataset.leak));
    onSound('news');
    return true;
  }
  if (target.dataset.subvert) {
    toast(attemptSubversion(sim, target.dataset.subvert as 'pack_courts' | 'muzzle_press' | 'abolish_terms' | 'self_coup'));
    onSound('gavel');
    return true;
  }
  return false;
}
