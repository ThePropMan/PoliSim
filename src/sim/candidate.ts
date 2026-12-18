import { clamp } from './rng';
import type { Simulation } from './simulation';
import type {
  CabinetMember, CampaignPromise, CandidateConfig, CandidateState, DebateState, Dossier, Faction, PendingBill, Policy,
} from './types';
import { applyPolicyChange } from './politics';
import { beliefDistance } from './society';
import { districtMap } from './districts';
import { factionColor } from './names';
import { pushSocialPost, toggleAbsurdLaw } from './events';

/**
 * PoliSim 2.0 Flagship Candidate / Politician Career Mode:
 * Live inside the society as a real mortal citizen-politician:
 * - Campaign trail (district rallies, clean/shady fundraising, tracked promises)
 * - Live 3-round Election Debates with crowd momentum & viral soundbites
 * - Parliamentary Bill drafting, coalition horse-trading & Blackmail Dossiers
 * - Cabinet appointments, Constitutional Subversion / Self-Coup dark path, Dynasty Heirs & Legacy Report Card
 */

export const CANDIDATE_TRAITS: { id: string; name: string; desc: string }[] = [
  { id: 'orator', name: 'Silver-Tongued Orator', desc: '+30% rally impact, debate edge & small election-day charisma bump.' },
  { id: 'dealmaker', name: 'Backroom Dealmaker', desc: 'Halves political capital needed to sway rival factions on legislation.' },
  { id: 'populist', name: 'Voice of the Street', desc: 'Rallies strongly mobilize working-class & aggrieved citizens.' },
  { id: 'teflon', name: 'Teflon Operator', desc: 'Reduces scandal buildup from shady deals & smears by 45%.' },
  { id: 'tycoon', name: 'Deep Pockets', desc: 'Starts with +350 campaign war chest and wealthy donor connections.' },
  { id: 'iron_fist', name: 'Iron-Fisted', desc: 'Boosts guard/security loyalty and improves odds of survival in autocracies.' },
];

export const PROMISE_TEMPLATES: { metric: CampaignPromise['metric']; label: string; target: number }[] = [
  { metric: 'tax_low', label: 'Cut taxes below 18%', target: 0.18 },
  { metric: 'tax_high', label: 'Tax top brackets above 38%', target: 0.38 },
  { metric: 'welfare_high', label: 'Expand welfare above 55%', target: 0.55 },
  { metric: 'housing_build', label: 'Expand housing & urban upgrades', target: 2 },
  { metric: 'crime_low', label: 'Keep daily crime near zero', target: 1 },
  { metric: 'liberty_high', label: 'Protect civil liberties above 75%', target: 0.75 },
  { metric: 'order_high', label: 'Strengthen policing above 65%', target: 0.65 },
  { metric: 'statue', label: 'Erect a Grand Civic Monument / Statue', target: 1 },
];

/** Initialize a brand-new player candidate citizen & campaign state. */
export function initCandidate(sim: Simulation, cfg: CandidateConfig): CandidateState {
  const s = sim.state;
  const hh = sim.addHousehold();
  const home = s.buildings.find(b => b.complete && (b.type === 'house' || b.type === 'manor' || b.type === 'tenement'));
  if (home) sim.moveIn(hh, home);
  hh.money = cfg.origin === 'tycoon' ? 420 : cfg.origin === 'officer' ? 140 : cfg.origin === 'scholar' ? 120 : 65;
  hh.food = 8;

  const parts = cfg.name.trim().split(/\s+/);
  const a = sim.createAgent({ age: 31, sex: cfg.sex, householdId: hh.id, surname: parts.slice(1).join(' ') || 'Vance' });
  a.name = cfg.name.trim() || a.name;
  a.disposition = { ...cfg.beliefs };
  a.beliefs = { ...cfg.beliefs };
  a.personality = {
    O: cfg.origin === 'scholar' ? 0.82 : 0.62,
    C: cfg.origin === 'officer' ? 0.82 : 0.68,
    E: cfg.traits.includes('orator') ? 0.92 : 0.76,
    A: cfg.traits.includes('populist') ? 0.68 : 0.5,
    N: 0.3,
  };
  a.skill = 0.78;
  a.education = cfg.origin === 'scholar' ? 0.9 : 0.7;
  a.job = cfg.origin === 'tycoon' ? 'banker' : cfg.origin === 'officer' ? 'guard' : cfg.origin === 'scholar' ? 'scholar' : cfg.origin === 'cleric' ? 'priest' : 'official';
  a.hat = cfg.hat || (cfg.origin === 'tycoon' ? 'tophat' : cfg.origin === 'officer' ? 'helmet' : 'beret');
  a.goal = 'office';
  a.isPlayerCandidate = true;

  let faction: Faction | undefined;
  if (cfg.partyMode === 'join' && s.factions.length) {
    faction = [...s.factions].sort((x, y) => beliefDistance(x.platform, cfg.beliefs) - beliefDistance(y.platform, cfg.beliefs))[0];
    a.factionId = faction.id;
    a.commitment = 0.85;
    faction.leaderId = a.id;
  } else {
    const id = sim.nextId();
    const nm = cfg.partyName?.trim() || `${a.name.split(' ')[0]}'s Civic Movement`;
    faction = {
      id,
      name: nm,
      color: factionColor(s.factions.length + 3),
      platform: { ...cfg.beliefs },
      founding: { ...cfg.beliefs },
      founderId: a.id,
      leaderId: a.id,
      foundedDay: s.day,
      lastPurge: -999,
      underground: s.policy.civilLiberty < 0.35,
      members: 1,
      strength: 1.5,
      anger: 0.1,
      protestDays: 0,
      strikeToday: false,
      protestToday: false,
      lastAction: s.day,
      treasury: 80,
      seats: 0,
    };
    s.factions.push(faction);
    a.factionId = id;
    a.commitment = 0.95;
    // Recruit an initial core of ideologically aligned supporters
    let recruited = 0;
    for (const other of s.agents) {
      if (other.id === a.id || other.age < 18 || other.factionId != null) continue;
      if (beliefDistance(other.beliefs, cfg.beliefs) < 0.52 && recruited < Math.max(8, Math.round(s.agents.length * 0.06))) {
        other.factionId = id;
        other.commitment = 0.55;
        recruited++;
      }
    }
  }

  const cand: CandidateState = {
    agentId: a.id,
    factionId: faction?.id ?? null,
    origin: cfg.origin,
    traits: [...cfg.traits],
    warChest: (cfg.origin === 'tycoon' ? 400 : 120) + (cfg.traits.includes('tycoon') ? 350 : 0),
    politicalCapital: 55,
    credibility: 0.65,
    nameRecognition: cfg.origin === 'outsider' ? 0.18 : 0.32,
    scandalHeat: 0,
    inOffice: s.gov.leaderId === a.id,
    termsWon: 0,
    yearsInPower: 0,
    peakApproval: 0.5,
    billsPassed: 0,
    statuesBuilt: 0,
    promises: [],
    dossiers: [],
    cabinet: [],
    pendingBill: null,
    debate: null,
    protegeId: null,
    lastRallyDay: -99,
    lastSmearDay: -99,
    retired: false,
    legacyScore: 0,
  };
  s.mode = 'candidate';
  s.candidate = cand;
  sim.remember(a, `Launched political career leading ${faction?.name ?? 'an independent movement'}.`, 'politics');
  sim.log(`CANDIDATE: ${a.name} enters public life as leader of ${faction?.name ?? 'an independent movement'}!`, 'politics', a.id);
  pushSocialPost(sim, `Big news: ${a.name} just threw their hat in the ring! Let's see if they can actually fix this city.`, 'pos', 'campaign', a);
  sim.syncSoA();
  return cand;
}

/** Mid-sandbox "Jump In": take control of ANY existing living citizen as your Candidate! */
export function possessCitizen(sim: Simulation, agentId: number): CandidateState | null {
  const a = sim.agent(agentId);
  if (!a || a.age < 18) return null;
  const s = sim.state;
  for (const ag of s.agents) ag.isPlayerCandidate = false;
  a.isPlayerCandidate = true;
  a.goal = 'office';
  let fac = sim.faction(a.factionId);
  if (!fac) {
    const id = sim.nextId();
    fac = {
      id,
      name: `${a.name.split(' ')[1] ?? a.name} Reform Party`,
      color: factionColor(s.factions.length + 5),
      platform: { ...a.beliefs },
      founding: { ...a.beliefs },
      founderId: a.id,
      leaderId: a.id,
      foundedDay: s.day,
      lastPurge: -999,
      underground: false,
      members: 1,
      strength: 1,
      anger: a.grievance,
      protestDays: 0,
      strikeToday: false,
      protestToday: false,
      lastAction: s.day,
      treasury: 60,
      seats: 0,
    };
    s.factions.push(fac);
    a.factionId = id;
    a.commitment = 0.9;
  } else {
    fac.leaderId = a.id;
  }
  const hh = sim.household(a.householdId);
  const cand: CandidateState = {
    agentId: a.id,
    factionId: fac.id,
    origin: a.classIdentity === 'elite' ? 'tycoon' : 'grassroots',
    traits: ['orator', 'dealmaker'],
    warChest: Math.max(100, Math.round((hh?.money ?? 100) * 0.6)),
    politicalCapital: 60,
    credibility: 0.68,
    nameRecognition: s.gov.leaderId === a.id ? 0.85 : 0.35,
    scandalHeat: 0,
    inOffice: s.gov.leaderId === a.id,
    termsWon: s.gov.leaderId === a.id ? 1 : 0,
    yearsInPower: 0,
    peakApproval: s.gov.legitimacy,
    billsPassed: 0,
    statuesBuilt: 0,
    promises: [],
    dossiers: [],
    cabinet: [],
    pendingBill: null,
    debate: null,
    protegeId: null,
    lastRallyDay: -99,
    lastSmearDay: -99,
    retired: false,
    legacyScore: 0,
  };
  s.mode = 'candidate';
  s.candidate = cand;
  sim.log(`CANDIDATE MODE: You are now playing as ${a.name} (${fac.name})!`, 'politics', a.id);
  sim.syncSoA();
  return cand;
}

// ---------------------------------------------------------------- Campaign Actions

export function holdDistrictRally(sim: Simulation, districtKey?: number): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return 'No active candidate.';
  const agent = sim.agent(c.agentId);
  const fac = sim.faction(c.factionId);
  if (!agent || !fac) return 'Candidate unavailable.';
  if (c.politicalCapital < 12) return 'Need at least 12 Political Capital to hold a rally.';
  if (c.warChest < 25) return 'Need at least 25 campaign funds for banners & speakers.';

  c.politicalCapital -= 12;
  c.warChest -= 25;
  c.lastRallyDay = s.day;

  const dm = districtMap(sim);
  const targetD = districtKey != null ? dm.get(districtKey) : [...dm.values()][0];
  const plaza = sim.buildingsOf('plaza')[0];
  const pos = targetD?.centroid ?? plaza?.pos ?? { x: 0, z: 0 };
  agent.target = { x: pos.x, z: pos.z };

  const oratorMult = c.traits.includes('orator') ? 1.32 : 1.0;
  const popMult = c.traits.includes('populist') ? 1.25 : 1.0;
  c.nameRecognition = clamp(c.nameRecognition + 0.08 * oratorMult);
  fac.treasury += 10;

  // Sway nearby citizens toward the candidate's platform & recruit volunteers!
  let swayed = 0;
  for (const a of s.agents) {
    if (a.age < 18 || a.id === agent.id) continue;
    const dist = Math.hypot(a.pos.x - pos.x, a.pos.z - pos.z);
    if (dist > 65 && !sim.rng.chance(0.18)) continue;
    const fit = beliefDistance(a.beliefs, fac.platform);
    const weight = (a.classIdentity === 'working' ? popMult : 1) * oratorMult;
    if (fit < 0.72 && sim.rng.chance(0.24 * weight)) {
      a.beliefs.econ = clamp(a.beliefs.econ + (fac.platform.econ - a.beliefs.econ) * 0.08, -1, 1);
      a.beliefs.auth = clamp(a.beliefs.auth + (fac.platform.auth - a.beliefs.auth) * 0.06, -1, 1);
      a.votedFor = fac.id;
      if (a.factionId == null && sim.rng.chance(0.14 * weight)) {
        a.factionId = fac.id;
        a.commitment = 0.48;
      }
      swayed++;
    }
  }

  const locName = targetD?.name ?? 'Central Plaza';
  c.activeRally = { x: pos.x, z: pos.z, untilDay: s.day + 4, color: fac.color, districtName: locName };
  sim.log(`RALLY: ${agent.name} packed ${locName} — ${swayed} voters rallied behind ${fac.name}!`, 'politics', agent.id, { kind: 'rally', color: fac.color, pos });
  pushSocialPost(sim, `Just watched ${agent.name} speak in ${locName}. Crowd went electric!! #${fac.name.replace(/\s+/g, '')}`, 'pos', 'rally');
  return `Packed rally in ${locName}: swayed ${swayed} voters & erected a 4-day rally stage!`;
}

export function openDistrictOffice(sim: Simulation, districtKey: number): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return 'No active candidate.';
  c.districtOffices ??= [];
  if (c.districtOffices.includes(districtKey)) return 'You already operate a campaign office in this district.';
  if (c.politicalCapital < 10 || c.warChest < 65) return 'Need 10 Political Capital & 65 War Chest.';
  c.politicalCapital -= 10;
  c.warChest -= 65;
  c.districtOffices.push(districtKey);
  c.nameRecognition = clamp(c.nameRecognition + 0.06);
  const d = districtMap(sim).get(districtKey);
  sim.log(`CAMPAIGN HQ: Opened a local field office in ${d?.name ?? 'District #' + districtKey}.`, 'politics');
  return `Opened permanent field office in ${d?.name ?? 'District #' + districtKey}!`;
}

export function fundraise(sim: Simulation, kind: 'grassroots' | 'backroom' | 'guild' | 'union'): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return 'No active candidate.';
  if (c.politicalCapital < 10) return 'Need 10 Political Capital.';
  c.politicalCapital -= 10;
  c.donors ??= [];

  if (kind === 'grassroots') {
    const members = s.agents.filter(a => a.factionId === c.factionId && a.age >= 18);
    let raised = 0;
    for (const m of members.slice(0, 25)) {
      const hh = sim.household(m.householdId);
      if (hh && hh.money > 15) { const gift = Math.min(4, hh.money * 0.05); hh.money -= gift; raised += gift; }
    }
    raised = Math.max(30, Math.round(raised + c.nameRecognition * 45));
    c.warChest += raised;
    c.credibility = clamp(c.credibility + 0.03);
    sim.log(`FUNDRAISER: Grassroots supporters pitched in ${raised} for ${sim.agent(c.agentId)?.name}.`, 'politics');
    return `Raised ${raised} from grassroots supporters (+3% credibility).`;
  }

  if (kind === 'guild') {
    const elites = s.households.filter(h => h.money > 140).sort((a, b) => b.money - a.money).slice(0, 5);
    let raised = 0;
    for (const hh of elites) { const gift = Math.min(35, hh.money * 0.08); hh.money -= gift; raised += gift; }
    raised = Math.max(85, Math.round(raised));
    c.warChest += raised;
    c.donors.push({
      id: `don-${sim.nextId()}`, bloc: 'guild', label: 'Merchants & Property Guild', amount: raised,
      expectation: 'Keep taxes below 20% or unlock CBD upzoning', metric: 'tax_low', expiresDay: s.day + 90,
    });
    sim.log(`DONOR PACT: Business Guild contributed ${raised} to ${sim.agent(c.agentId)?.name} (expects low taxes).`, 'politics');
    return `Raised ${raised} from Business Guilds (expects taxes < 20%).`;
  }

  if (kind === 'union') {
    const workers = s.households.filter(h => h.money > 25).slice(0, 18);
    let raised = 0;
    for (const hh of workers) { const gift = Math.min(5, hh.money * 0.06); hh.money -= gift; raised += gift; }
    raised = Math.max(70, Math.round(raised));
    c.warChest += raised;
    c.donors.push({
      id: `don-${sim.nextId()}`, bloc: 'union', label: 'Civic Labor Federation', amount: raised,
      expectation: 'Expand welfare above 55%', metric: 'welfare_high', expiresDay: s.day + 90,
    });
    sim.log(`DONOR PACT: Labor Federation contributed ${raised} to ${sim.agent(c.agentId)?.name} (expects welfare > 55%).`, 'politics');
    return `Raised ${raised} from Labor Unions (expects welfare > 55%).`;
  }

  // Shady backroom deal: big cash fast, risks scandal heat!
  const raised = 180 + Math.round(sim.rng.range(20, 90));
  c.warChest += raised;
  const teflon = c.traits.includes('teflon') ? 0.55 : 1.0;
  c.scandalHeat = clamp(c.scandalHeat + 0.14 * teflon);
  c.credibility = clamp(c.credibility - 0.04 * teflon);
  if (s.policy.pressFreedom > 0.55 && sim.rng.chance(0.32 * teflon)) {
    s.gov.scandal = clamp(s.gov.scandal + 0.12);
    pushSocialPost(sim, `Spotted ${sim.agent(c.agentId)?.name} slipping out the back door of the Merchants' Guild with a heavy briefcase...`, 'angry', 'scandal');
  }
  return `Pocketed ${raised} from backroom donors (+${Math.round(14 * teflon)}% scandal risk).`;
}

export function makeCampaignPromise(sim: Simulation, metric: CampaignPromise['metric']): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return 'No active candidate.';
  if (c.promises.some(p => p.metric === metric && p.status === 'active')) return 'You already made that promise!';
  const tmpl = PROMISE_TEMPLATES.find(t => t.metric === metric);
  if (!tmpl) return 'Unknown promise.';
  c.promises.push({
    id: `${metric}-${s.day}`,
    label: tmpl.label,
    metric,
    target: tmpl.target,
    madeDay: s.day,
    deadlineDay: s.day + 90,
    status: 'active',
  });
  c.nameRecognition = clamp(c.nameRecognition + 0.05);
  c.credibility = clamp(c.credibility + 0.02);
  sim.log(`PROMISE: ${sim.agent(c.agentId)?.name} publicly vowed: "${tmpl.label}"!`, 'politics', c.agentId);
  pushSocialPost(sim, `${sim.agent(c.agentId)?.name} just promised: "${tmpl.label}". Holding them to it!`, 'pos', 'promise');
  return `Publicly pledged: "${tmpl.label}" (deadline: 3 years).`;
}

// ---------------------------------------------------------------- Blackmail Dossiers & Smears

const SECRETS = [
  'Skimmed municipal timber contracts through a cousin\'s shell workshop',
  'Secretly owns three overpriced tenements while campaigning on rent freezes',
  'Met with foreign Mercantile League envoys off the books at midnight',
  'Paid off a tabloid editor to spike an embarrassing tavern brawl story',
  'Dodged inheritance taxes by registering a manor as a "pigeon sanctuary"',
];

export function digDossier(sim: Simulation, targetFactionId: number): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return 'No active candidate.';
  const fac = sim.faction(targetFactionId);
  if (!fac || fac.id === c.factionId) return 'Select a rival faction.';
  if (c.politicalCapital < 15 || c.warChest < 45) return 'Need 15 Political Capital & 45 funds.';
  c.politicalCapital -= 15;
  c.warChest -= 45;

  const leader = sim.agent(fac.leaderId) ?? sim.agent(fac.founderId);
  const teflon = c.traits.includes('teflon') ? 0.55 : 1.0;

  if (sim.rng.chance(0.72)) {
    const d: Dossier = {
      id: `dos-${sim.nextId()}`,
      targetAgentId: leader?.id ?? -1,
      targetName: leader?.name ?? fac.name,
      factionId: fac.id,
      factionName: fac.name,
      secret: sim.rng.pick(SECRETS),
      severity: clamp(sim.rng.range(0.45, 0.92)),
      discoveredDay: s.day,
      used: false,
    };
    c.dossiers.push(d);
    return `DOSSIER ACQUIRED on ${d.targetName} (${fac.name}): "${d.secret}".`;
  }
  c.scandalHeat = clamp(c.scandalHeat + 0.14 * teflon);
  pushSocialPost(sim, `Caught operatives snooping around ${fac.name} headquarters! Dirty tricks in full swing.`, 'angry', 'scandal');
  return 'Investigation came up empty — and word leaked that you were digging dirt (+scandal heat).';
}

export function leakDossier(sim: Simulation, dossierId: string): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return 'No candidate.';
  const d = c.dossiers.find(x => x.id === dossierId && !x.used);
  if (!d) return 'Dossier unavailable.';
  d.used = true;
  const fac = sim.faction(d.factionId);
  if (fac) {
    fac.treasury = Math.max(0, fac.treasury * 0.6);
    fac.strength = Math.max(0.5, fac.strength * 0.78);
    if (fac.id === s.gov.rulingFactionId) s.gov.scandal = clamp(s.gov.scandal + 0.25);
  }
  sim.log(`BOMBSHELL LEAK: Tabloids expose ${d.targetName} (${d.factionName}) — "${d.secret}"!`, 'politics');
  pushSocialPost(sim, `EXPOSED!! ${d.targetName} (${d.factionName}): "${d.secret}" 😱🔥`, 'angry', 'bombshell');
  return `Bombshell dropped on ${d.factionName}! Their support & war chest took a direct hit.`;
}

// ---------------------------------------------------------------- Live Election Debate Mini-Event

export function startDebate(sim: Simulation): DebateState | null {
  const s = sim.state;
  const c = s.candidate;
  if (!c || c.debate?.active) return c?.debate ?? null;
  const rivals = s.factions.filter(f => f.id !== c.factionId).sort((a, b) => b.strength - a.strength).slice(0, 2);
  const opponents = rivals.map(f => ({
    agentId: f.leaderId,
    name: sim.agent(f.leaderId)?.name ?? f.name,
    factionName: f.name,
    color: f.color,
    score: 50,
  }));
  const q = buildDebateRound(sim, 1);
  c.debate = {
    active: true,
    round: 1,
    totalRounds: 3,
    topic: q.topic,
    question: q.question,
    opponents,
    playerScore: 50,
    momentum: 0,
    lastQuote: 'The moderator taps the podium. Every tavern and square is listening live.',
    soundbites: [],
    options: q.options,
  };
  return c.debate;
}

function buildDebateRound(sim: Simulation, round: number): { topic: string; question: string; options: DebateState['options'] } {
  const s = sim.state;
  const st = s.stats.at(-1);
  if (round === 1) {
    const bread = s.market.prices.food.toFixed(1);
    return {
      topic: 'Cost of Living & Economy',
      question: s.policy.allocation === 'planned'
        ? `Ration queues average ${s.plan.queueHours.toFixed(1)} hours today. How will you fix shortages without abandoning workers?`
        : `Bread is ${bread} ${s.gov.currencyName ?? 'Crowns'} and unemployment sits at ${Math.round((st?.unemployment ?? 0) * 100)}%. What is your Day-One plan?`,
      options: [
        { id: 'ideo', tone: 'ideologue', label: 'Double down on core ideological principles', quote: '"Half-measures created this mess. Our principles will finish the job!"' },
        { id: 'mod', tone: 'moderate', label: 'Pitch pragmatic bipartisan stability', quote: '"Families don\'t eat ideology — they want steady prices and sensible reforms."' },
        { id: 'pop', tone: 'populist', label: 'Rally the working street against elites', quote: '"While the top floors toast champagne, ordinary workers pay the bill. No more!"' },
        { id: 'joke', tone: 'joke', label: 'Drop a sharp viral zinger at your rivals', quote: '"My opponent\'s economic plan has more holes than the plaza pigeons\' favorite roof!"' },
      ],
    };
  }
  if (round === 2) {
    return {
      topic: 'Skyline, Housing & Districts',
      question: `With ${s.urban?.skylineMaxFloors ?? 2}-story buildings reshaping ${s.gov.cityName ?? 'the city'}, should we build tall skyscrapers or protect historic neighborhoods?`,
      options: [
        { id: 'yimby', tone: 'moderate', label: 'Build up! Density lowers rents for everyone', quote: '"A growing city must reach the sky — let builders build homes!"' },
        { id: 'heritage', tone: 'ideologue', label: 'Defend neighborhood character & local residents', quote: '"Communities are not spreadsheets for tower speculators to bulldoze."' },
        { id: 'attack', tone: 'attack', label: 'Blame rival landlords & speculators directly', quote: '"Ask my opponent how many tenements their donors own before they lecture us!"' },
      ],
    };
  }
  return {
    topic: 'Trust, Liberty & Leadership',
    question: `Legitimacy stands at ${Math.round(s.gov.legitimacy * 100)}%. Why should citizens trust YOU with the Capitol?`,
    options: [
      { id: 'vision', tone: 'ideologue', label: 'Cast a bold generational vision', quote: '"History remembers builders of new orders, not caretakers of decline."' },
      { id: 'unity', tone: 'moderate', label: 'Promise clean courts, free press & unity', quote: '"I will govern for every district — even the ones that didn\'t vote for me."' },
      { id: 'fire', tone: 'populist', label: 'Promise to shake the entire establishment', quote: '"Hand me the keys and watch how fast the old boys\' club packs its bags!"' },
    ],
  };
}

export function answerDebate(sim: Simulation, optionId: string): { finished: boolean; summary: string } {
  const s = sim.state;
  const c = s.candidate;
  if (!c || !c.debate || !c.debate.active) return { finished: true, summary: 'No active debate.' };
  const deb = c.debate;
  const opt = deb.options.find(o => o.id === optionId) ?? deb.options[0];
  const orator = c.traits.includes('orator') ? 7 : 0;
  const pop = c.traits.includes('populist') && opt.tone === 'populist' ? 6 : 0;
  const roll = sim.rng.range(-4, 12) + orator + pop;
  const delta = Math.round(roll);

  deb.playerScore = clamp(deb.playerScore + delta, 10, 100);
  deb.momentum = clamp(deb.momentum + delta * 0.5, -25, 25);
  deb.lastQuote = opt.quote;
  deb.soundbites.push(opt.quote);
  for (const op of deb.opponents) op.score = clamp(op.score + Math.round(sim.rng.range(-3, 9)), 10, 100);

  pushSocialPost(sim, `LIVE DEBATE SOUNDBITE from ${sim.agent(c.agentId)?.name}: ${opt.quote} (${delta >= 5 ? '🔥 CROWD ROARS!' : 'mixed reaction'})`, delta >= 5 ? 'pos' : 'funny', 'debate');

  if (deb.round >= deb.totalRounds) {
    deb.active = false;
    const won = deb.opponents.every(op => deb.playerScore >= op.score);
    c.nameRecognition = clamp(c.nameRecognition + (won ? 0.14 : 0.05));
    c.credibility = clamp(c.credibility + (won ? 0.06 : -0.02));
    const fac = sim.faction(c.factionId);
    if (fac && won) fac.treasury += 40;
    const summary = won
      ? `DEBATE VICTORY! (${deb.playerScore} pts) — Polls surge across the city!`
      : `Debate concluded (${deb.playerScore} pts) — tight battle going into Election Day.`;
    sim.log(`DEBATE: ${sim.agent(c.agentId)?.name} — ${summary}`, 'politics', c.agentId);
    return { finished: true, summary };
  }

  deb.round++;
  const next = buildDebateRound(sim, deb.round);
  deb.topic = next.topic;
  deb.question = next.question;
  deb.options = next.options;
  return { finished: false, summary: `Round ${deb.round - 1}: ${delta >= 5 ? 'Huge applause!' : 'Solid exchange.'}` };
}

// ---------------------------------------------------------------- Legislative Bills & Parliamentary Floor

function clauseAlign(sim: Simulation, f: Faction, key: keyof Policy | 'absurd_law' | 'landmark', value: number | string): number {
  const s = sim.state;
  if (key === 'taxRate' || key === 'welfare' || key === 'wageFloor') {
    const cur = Number(s.policy[key] ?? 0);
    return (Number(value) - cur) * -f.platform.econ;
  }
  if (key === 'enforcement' || key === 'militaryPower') {
    const cur = Number(s.policy[key] ?? 0);
    return (Number(value) - cur) * f.platform.auth;
  }
  if (key === 'civilLiberty' || key === 'pressFreedom') {
    const cur = Number(s.policy[key] ?? 0);
    return (Number(value) - cur) * -f.platform.auth;
  }
  if (key === 'zoningFreedom') return (Number(value) - 0.5) * (f.platform.econ * 0.4 - f.platform.trad * 0.4);
  if (key === 'greenRegulation') return (Number(value) - (s.policy.greenRegulation ?? 0.2)) * (-f.platform.econ * 0.35 - f.platform.trad * 0.25);
  if (key === 'absurd_law') return s.spice === 'chaos' ? 0.15 : -0.05;
  if (key === 'landmark') return 0.08;
  return 0;
}

export function draftBill(
  sim: Simulation,
  title: string,
  key: keyof Policy | 'absurd_law',
  value: number | string,
  extraClauses?: { title: string; key: keyof Policy | 'absurd_law' | 'landmark'; value: number | string }[],
): PendingBill | null {
  const s = sim.state;
  const c = s.candidate;
  if (!c) return null;
  if (!c.inOffice && s.policy.governance !== 'democracy' && s.policy.governance !== 'council') return null;

  const clauses = [{ title, key: key as keyof Policy | 'absurd_law' | 'landmark', value }, ...(extraClauses ?? [])];
  const isDecree = s.policy.governance === 'autocracy' || s.policy.governance === 'monarchy';
  const supportByFaction: PendingBill['supportByFaction'] = [];
  let yesSeats = 0;
  let noSeats = 0;
  const totalSeats = Math.max(1, s.factions.reduce((t, f) => t + Math.max(1, f.seats || Math.round(f.members / 5)), 0));

  for (const f of s.factions) {
    const seats = Math.max(1, f.seats || Math.round(f.members / 5));
    let vote: 'yes' | 'no' | 'undecided' = 'undecided';
    let reason = 'Weighing constituency impact';
    if (f.id === c.factionId) {
      vote = 'yes';
      reason = 'Your party whip';
    } else if (isDecree) {
      vote = f.id === s.gov.rulingFactionId ? 'yes' : 'no';
      reason = f.id === s.gov.rulingFactionId ? 'Loyal to ruler' : 'Excluded opposition';
    } else {
      let align = 0;
      for (const cl of clauses) align += clauseAlign(sim, f, cl.key, cl.value);
      if (align > 0.04) { vote = 'yes'; reason = clauses.length > 1 ? 'Package satisfies coalition' : 'Aligns with party platform'; }
      else if (align < -0.06) { vote = 'no'; reason = 'Clashes with party ideology'; }
      else { vote = 'undecided'; reason = 'Open to coalition deal'; }
    }
    if (vote === 'yes') yesSeats += seats;
    else if (vote === 'no') noSeats += seats;
    supportByFaction.push({ factionId: f.id, name: f.name, color: f.color, seats, vote, reason });
  }

  const fullTitle = clauses.length > 1 ? `${title} (+${clauses.length - 1} rider${clauses.length > 2 ? 's' : ''})` : title;
  const bill: PendingBill = {
    id: `bill-${sim.nextId()}`,
    title: fullTitle,
    key,
    value,
    clauses,
    yesSeats,
    noSeats,
    neededSeats: Math.floor(totalSeats / 2) + 1,
    supportByFaction,
    dealsMade: 0,
  };
  c.pendingBill = bill;
  return bill;
}

export function swayFactionOnBill(sim: Simulation, factionId: number, useDossierId?: string): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c || !c.pendingBill) return 'No active bill.';
  const row = c.pendingBill.supportByFaction.find(r => r.factionId === factionId);
  if (!row || row.vote === 'yes') return 'Already voting YES.';

  if (useDossierId) {
    const d = c.dossiers.find(x => x.id === useDossierId && !x.used && x.factionId === factionId);
    if (!d) return 'No matching unused dossier.';
    d.used = true;
    row.vote = 'yes';
    row.reason = 'Whipped via quiet leverage';
  } else {
    const pcCost = c.traits.includes('dealmaker') ? 8 : 16;
    const cashCost = row.vote === 'no' ? 60 : 30;
    if (c.politicalCapital < pcCost || c.warChest < cashCost) return `Need ${pcCost} Political Capital & ${cashCost} funds to negotiate.`;
    c.politicalCapital -= pcCost;
    c.warChest -= cashCost;
    row.vote = 'yes';
    row.reason = 'Won over via coalition deal';
  }

  c.pendingBill.dealsMade++;
  c.pendingBill.yesSeats = c.pendingBill.supportByFaction.filter(r => r.vote === 'yes').reduce((t, r) => t + r.seats, 0);
  c.pendingBill.noSeats = c.pendingBill.supportByFaction.filter(r => r.vote === 'no').reduce((t, r) => t + r.seats, 0);
  return `${row.name} (${row.seats} seats) flipped to YES!`;
}

export function callBillVote(sim: Simulation): { passed: boolean; message: string } {
  const s = sim.state;
  const c = s.candidate;
  if (!c || !c.pendingBill) return { passed: false, message: 'No active bill.' };
  const bill = c.pendingBill;
  const isDecree = (s.policy.governance === 'autocracy' || s.policy.governance === 'monarchy') && c.inOffice;
  const passed = isDecree || bill.yesSeats >= bill.neededSeats;

  c.pendingBill = null;
  if (passed) {
    c.billsPassed++;
    const clauses = bill.clauses ?? [{ title: bill.title, key: bill.key, value: bill.value }];
    for (const cl of clauses) {
      if (cl.key === 'absurd_law') {
        toggleAbsurdLaw(sim, String(cl.value));
      } else if (cl.key !== 'landmark') {
        const next = { ...s.policy, [cl.key]: cl.value } as Policy;
        if (typeof cl.value === 'string') applyPolicyChange(sim, next);
        else s.policy = next;
      }
    }
    const msg = isDecree
      ? `DECREE SIGNED: "${bill.title}" enacted by executive order!`
      : `BILL PASSED (${bill.yesSeats}–${bill.noSeats}): "${bill.title}" is now law!`;
    sim.log(msg, 'politics', c.agentId);
    pushSocialPost(sim, `Parliament just passed "${bill.title}"! ${bill.yesSeats} to ${bill.noSeats}. #CapitolWatch`, 'pos', 'bill');
    return { passed: true, message: msg };
  }
  c.credibility = clamp(c.credibility - 0.03);
  const msg = `BILL DEFEATED (${bill.yesSeats}–${bill.noSeats}): "${bill.title}" fell short of ${bill.neededSeats} seats.`;
  sim.log(msg, 'politics', c.agentId);
  return { passed: false, message: msg };
}

// ---------------------------------------------------------------- Cabinet, Subversion & Legacy

export function appointCabinet(sim: Simulation, role: CabinetMember['role'], agentId: number): string {
  const s = sim.state;
  const c = s.candidate;
  const a = sim.agent(agentId);
  if (!c || !a) return 'Cannot appoint.';
  const fac = sim.faction(c.factionId);
  const loy = clamp(1 - (fac ? beliefDistance(a.beliefs, fac.platform) : 0.4) * 0.6 + (a.factionId === c.factionId ? 0.25 : 0));
  const comp = clamp(a.skill * 0.6 + a.education * 0.4);
  c.cabinet = c.cabinet.filter(m => m.role !== role);
  c.cabinet.push({ role, agentId: a.id, name: a.name, competence: comp, loyalty: loy });
  sim.log(`CABINET: ${a.name} appointed as ${role.replace('_', ' ')} (competence ${Math.round(comp * 100)}%, loyalty ${Math.round(loy * 100)}%).`, 'politics', a.id);
  return `${a.name} appointed as ${role.replace('_', ' ')}.`;
}

export function attemptSubversion(sim: Simulation, kind: 'pack_courts' | 'muzzle_press' | 'abolish_terms' | 'self_coup'): string {
  const s = sim.state;
  const c = s.candidate;
  if (!c || !c.inOffice) return 'You must hold office to subvert the constitution.';
  if (c.politicalCapital < 25) return 'Need 25 Political Capital.';
  c.politicalCapital -= 25;

  if (kind === 'pack_courts') {
    s.policy.judiciary = clamp(s.policy.judiciary - 0.3, 0.05, 1);
    s.gov.pentUp = clamp(s.gov.pentUp + 0.14);
    sim.log('CONSTITUTIONAL CRISIS: The judiciary has been packed with loyalists!', 'unrest');
    return 'Courts packed (-30% Judiciary Independence, +unrest risk).';
  }
  if (kind === 'muzzle_press') {
    s.policy.pressFreedom = clamp(s.policy.pressFreedom - 0.32, 0.05, 1);
    s.gov.pentUp = clamp(s.gov.pentUp + 0.16);
    sim.log('CENSORSHIP: Independent broadsheets shut down by decree!', 'unrest');
    return 'Press muzzled (-32% Press Freedom, underground pamphlets surging).';
  }
  if (kind === 'abolish_terms') {
    s.policy.termLimits = 0;
    s.gov.legitimacy = clamp(s.gov.legitimacy - 0.1);
    sim.log('CONSTITUTIONAL AMENDMENT: Term limits abolished!', 'politics');
    return 'Term limits abolished (-10% legitimacy).';
  }
  // Self-coup!
  if (s.gov.securityLoyalty > 0.55 || c.traits.includes('iron_fist')) {
    applyPolicyChange(sim, { ...s.policy, governance: 'autocracy', civilLiberty: 0.25, pressFreedom: 0.18 });
    s.gov.leaderId = c.agentId;
    s.gov.rulingFactionId = c.factionId;
    s.gov.martialLaw = 10;
    sim.log(`SELF-COUP: ${sim.agent(c.agentId)?.name} dissolved parliament and declared emergency autocratic rule!`, 'unrest', c.agentId, { kind: 'coup', color: sim.faction(c.factionId)?.color });
    return 'SELF-COUP SUCCEEDED! Parliament dissolved — watch Guard Loyalty & revolution risk!';
  }
  s.gov.legitimacy = clamp(s.gov.legitimacy - 0.28);
  c.inOffice = false;
  sim.log('FAILED SELF-COUP: Guards refused illegal orders! You have been forced out of office.', 'unrest', c.agentId);
  return 'COUP BACKFIRED! Guards refused to march and you were ousted!';
}

export function computeLegacyReport(sim: Simulation): { score: number; verdict: string } {
  const c = sim.state.candidate;
  if (!c) return { score: 0, verdict: 'Observer' };
  const kept = c.promises.filter(p => p.status === 'kept').length;
  const broken = c.promises.filter(p => p.status === 'broken').length;
  const score = Math.round(
    c.termsWon * 180 + c.yearsInPower * 28 + c.billsPassed * 45 + kept * 65 - broken * 40 +
    c.peakApproval * 150 + c.statuesBuilt * 30 - c.scandalHeat * 100,
  );
  const verdict = score >= 700
    ? 'Immortal Statesperson — Textbooks will debate your era for centuries.'
    : score >= 420
      ? 'Formidable Leader — Left a lasting mark on the city\'s skyline and laws.'
      : score >= 180
        ? 'Scrapper Politician — Survived the arena with a few scars and headlines.'
        : 'Footnote in the Chronicle — Remembered mostly for ambitious speeches.';
  c.legacyScore = score;
  c.legacyVerdict = verdict;
  return { score, verdict };
}

/** Daily Candidate Mode upkeep: regenerate capital, evaluate promises, trigger pre-election debate, check succession. */
export function runCandidateDay(sim: Simulation) {
  const s = sim.state;
  const c = s.candidate;
  if (!c || c.retired) return;

  let ag = sim.agent(c.agentId);
  // Dynasty succession if player candidate passes away!
  if (!ag) {
    const heir = (c.protegeId != null ? sim.agent(c.protegeId) : undefined)
      ?? s.agents.find(a => a.factionId === c.factionId && a.age >= 18)
      ?? s.agents.find(a => a.age >= 18);
    if (heir) {
      c.agentId = heir.id;
      heir.isPlayerCandidate = true;
      c.nameRecognition = Math.max(0.25, c.nameRecognition * 0.65);
      sim.log(`DYNASTY SUCCESSION: Your protégé ${heir.name} inherits your political movement!`, 'politics', heir.id);
      ag = heir;
    } else {
      c.retired = true;
      computeLegacyReport(sim);
      return;
    }
  }

  // Track office status & approval peak
  const wasInOffice = c.inOffice;
  c.inOffice = s.gov.leaderId === c.agentId || (c.factionId != null && s.gov.rulingFactionId === c.factionId);
  if (c.inOffice && !wasInOffice) {
    c.termsWon++;
    sim.log(`VICTORY: ${ag.name} takes the helm of ${s.gov.cityName ?? 'the Capitol'}!`, 'politics', ag.id);
  }
  if (c.inOffice) {
    c.yearsInPower += 1 / 30;
    c.peakApproval = Math.max(c.peakApproval, s.gov.legitimacy);
    if (c.traits.includes('iron_fist')) s.gov.securityLoyalty = clamp(s.gov.securityLoyalty + 0.002);
  }

  // Weekly Political Capital regen + scandal decay
  if (s.day % 3 === 0) {
    c.politicalCapital = clamp(c.politicalCapital + (c.inOffice ? 8 : 6), 0, 100);
    c.scandalHeat = Math.max(0, c.scandalHeat - 0.008);
  }

  // Cabinet bonuses while in office
  if (c.inOffice && c.cabinet.length) {
    for (const m of c.cabinet) {
      if (m.role === 'treasurer' && m.competence > 0.6) s.policy.corruption = Math.max(0, s.policy.corruption - 0.0005);
      if (m.role === 'police_chief' && m.loyalty > 0.6) s.gov.securityLoyalty = clamp(s.gov.securityLoyalty + 0.0015);
      if (m.role === 'press_secretary' && m.competence > 0.6) s.gov.legitimacy = clamp(s.gov.legitimacy + 0.0008);
    }
  }

  // Evaluate tracked campaign promises!
  for (const pr of c.promises) {
    if (pr.status !== 'active') continue;
    let met = false;
    if (pr.metric === 'tax_low' && s.policy.taxRate <= pr.target) met = true;
    else if (pr.metric === 'tax_high' && s.policy.taxRate >= pr.target) met = true;
    else if (pr.metric === 'welfare_high' && s.policy.welfare >= pr.target) met = true;
    else if (pr.metric === 'housing_build' && (s.urban?.upgradesCount ?? 0) >= pr.target) met = true;
    else if (pr.metric === 'crime_low' && s.counters.crimes <= pr.target && s.day - pr.madeDay >= 15) met = true;
    else if (pr.metric === 'liberty_high' && s.policy.civilLiberty >= pr.target) met = true;
    else if (pr.metric === 'order_high' && s.policy.enforcement >= pr.target) met = true;
    else if (pr.metric === 'statue' && c.statuesBuilt >= pr.target) met = true;

    if (met && c.inOffice) {
      pr.status = 'kept';
      c.credibility = clamp(c.credibility + 0.1);
      sim.log(`PROMISE KEPT: "${pr.label}" fulfilled! Credibility rises.`, 'politics', c.agentId);
    } else if (s.day >= pr.deadlineDay) {
      pr.status = 'broken';
      c.credibility = clamp(c.credibility - 0.14);
      sim.log(`BROKEN PROMISE: Voters remember "${pr.label}" went unfulfilled.`, 'politics', c.agentId);
      pushSocialPost(sim, `Still waiting on "${pr.label}"... Classic politician talk.`, 'angry', 'promise');
    }
  }

  // Evaluate donor quid-pro-quo contracts
  for (const don of c.donors ?? []) {
    if (don.fulfilled != null) continue;
    const met =
      (don.metric === 'tax_low' && s.policy.taxRate <= 0.2) ||
      (don.metric === 'welfare_high' && s.policy.welfare >= 0.55) ||
      (don.metric === 'zoning_high' && (s.policy.zoningFreedom ?? 0.6) >= 0.75);
    if (met && c.inOffice) {
      don.fulfilled = true;
      c.politicalCapital = clamp(c.politicalCapital + 8, 0, 100);
    } else if (s.day >= don.expiresDay) {
      don.fulfilled = false;
      c.credibility = clamp(c.credibility - 0.08);
      sim.log(`DONOR BACKLASH: ${don.label} withdrew backing after unmet expectations!`, 'politics');
    }
  }

  // Active AI Rivals: rival parties campaign in districts & attack high scandal heat
  if (s.day % 18 === 0 && s.factions.length >= 2) {
    const rivals = s.factions.filter(f => f.id !== c.factionId).sort((a, b) => b.strength - a.strength);
    const rival = rivals[0];
    if (rival) {
      const rLeader = sim.agent(rival.leaderId);
      if (c.scandalHeat > 0.35 && sim.rng.chance(0.5)) {
        c.credibility = clamp(c.credibility - 0.03);
        pushSocialPost(sim, `${rLeader?.name ?? rival.name} just blasted ${ag.name} over backroom scandals!`, 'angry', 'campaign');
      } else if (rival.treasury > 20) {
        rival.treasury -= 15;
        rival.strength += 0.25;
        pushSocialPost(sim, `${rival.name} held a spirited counter-rally ahead of next election.`, 'pos', 'rally');
      }
    }
  }

  // Auto-trigger Live Election Debate ~12 days before Election Day in Democracy!
  if (s.policy.governance === 'democracy' && !c.debate) {
    const daysToElect = s.policy.electionYears * 30 - (s.day - s.gov.lastElection);
    if (daysToElect === 12 && s.factions.length >= 2) {
      startDebate(sim);
    }
  }

  computeLegacyReport(sim);
}
