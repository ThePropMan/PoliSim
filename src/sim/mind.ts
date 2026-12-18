import { clamp, lerp } from './rng';
import type { Simulation } from './simulation';
import type { Agent, Building, BuildingType } from './types';
import { districtAt } from './districts';
import { pollutionAt, resolveBuildingStyle } from './urban';
import { beliefDistance } from './society';

/**
 * PoliSim 2.0 Deep Citizen Utility-AI Brain, Social Networks, External Trade & Media Ecosystem:
 * - Personal Life Goals & Aspirations (homeownership, entrepreneurship, public office, art, union, family)
 * - Utility-maximizing career switches, entrepreneurship & residential mobility ("The Big Sort")
 * - Granovetter protest-threshold cascades & rivalries
 * - Local Legends (memorable recurring town characters)
 * - External Trade Partners, Media Ecosystem & Credit Bubble dynamics
 *
 * Strictly ideologically symmetric and money-conserving.
 */

export function initTradeAndMedia(sim: Simulation) {
  const s = sim.state;
  const city = s.gov.cityName ?? 'Veridia';
  if (!s.tradePartners) {
    s.tradePartners = [
      { id: 'mercantile', name: 'The Mercantile League', relation: 0.65, demandGood: 'raw', supplyGood: 'luxury', priceMult: 1.0, embargo: false },
      { id: 'northern', name: 'The Northern Union', relation: 0.55, demandGood: 'goods', supplyGood: 'tools', priceMult: 1.0, embargo: false },
      { id: 'crown', name: 'The Old Empire', relation: 0.5, demandGood: 'food', supplyGood: 'raw', priceMult: 1.0, embargo: false },
    ];
  }
  if (!s.media) {
    s.media = [
      { id: 'broadsheet', name: s.gov.newspaperName ?? `The ${city} Chronicle`, kind: 'broadsheet', slant: { econ: 0.1, auth: -0.1, trad: 0 }, reach: 0.45, credibility: 0.78 },
      { id: 'state_gazette', name: 'The Civic Herald', kind: 'state', slant: { ...s.gov.position }, reach: 0.35, credibility: 0.55 },
      { id: 'tabloid', name: 'The Cobblestone Whisper', kind: 'tabloid', slant: { econ: -0.15, auth: -0.25, trad: -0.2 }, reach: 0.3, credibility: 0.42 },
      { id: 'samizdat', name: 'Midnight Pamphlets', kind: 'samizdat', slant: { econ: -s.gov.position.econ * 0.7, auth: -0.5, trad: 0 }, reach: 0.12, credibility: 0.6 },
    ];
  }
}

/** Crown 3-4 memorable Local Legends on day 1 (when spice !== 'serious'). */
export function seedLocalLegends(sim: Simulation) {
  const s = sim.state;
  if (s.spice === 'serious') return;
  const adults = s.agents.filter(a => a.age >= 22 && !a.legendTag);
  if (adults.length < 12) return;

  const crank = adults.find(a => a.personality.E > 0.6) ?? adults[0];
  if (crank) {
    crank.legendTag = 'The Town Crank';
    crank.goal = 'crank';
    crank.hat = 'tinfoil';
    sim.remember(crank, 'Swore to oppose every government on principle.', 'legend');
  }

  const tycoon = [...adults].filter(a => a !== crank).sort((a, b) => (sim.household(b.householdId)?.money ?? 0) - (sim.household(a.householdId)?.money ?? 0))[0];
  if (tycoon) {
    tycoon.legendTag = 'Local Magnate';
    tycoon.goal = 'elite';
    tycoon.hat = 'tophat';
  }

  const firebrand = adults.find(a => a !== crank && a !== tycoon && Math.abs(a.beliefs.econ) + Math.abs(a.beliefs.auth) > 0.75);
  if (firebrand) {
    firebrand.legendTag = 'Firebrand Orator';
    firebrand.goal = 'office';
    firebrand.hat = 'beret';
  }

  const sage = adults.find(a => a !== crank && a !== tycoon && a !== firebrand && a.age >= 45);
  if (sage) {
    sage.legendTag = 'Tavern Philosopher';
    sage.goal = 'artist';
  }
}

export function runMindDay(sim: Simulation) {
  const s = sim.state;
  if (!s.tradePartners || !s.media) initTradeAndMedia(sim);
  if (s.day === 1) seedLocalLegends(sim);

  // Run lightweight daily updates + periodic deeper life decisions (staggered by id % 7 for O(N/7) speed!)
  const bucket = s.day % 7;
  const agents = s.agents;
  const pop = Math.max(1, agents.length);

  // Measure active protest turnout for Granovetter cascade thresholds
  const protestingNow = agents.reduce((t, a) => t + (a.activity === 'protest' || a.activity === 'strike' || a.activity === 'riot' ? 1 : 0), 0);
  const crowdShare = protestingNow / pop;

  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (a.age < 18 || a.jailedUntil > s.day) continue;

    // 1. Granovetter Collective-Action Cascade (if street turnout exceeds personal threshold + grievance)
    if (crowdShare > 0.025 && a.grievance > 0.32 && a.fear < 0.65) {
      const thresh = a.protestThreshold ?? 0.5;
      if (crowdShare * 3.2 + a.grievance * 0.45 > thresh && a.activity !== 'protest') {
        a.commitment = clamp(a.commitment + 0.04);
      }
    }

    // Town Crank always finds something mildly annoying about whoever is in charge!
    if (a.goal === 'crank' && s.spice !== 'serious') {
      a.grievance = Math.max(a.grievance, 0.42);
      a.approval = Math.min(a.approval, 0.32);
    }

    // Staggered weekly deep life-decision pass (1/7th of population per day = fast even at 3,000 pop!)
    if (a.id % 7 !== bucket) continue;

    evaluateGoalProgress(sim, a);
    evaluateCareerAndBusiness(sim, a);
    evaluateResidentialMobility(sim, a);
    evaluateRivalsAndRumors(sim, a);
    a.thoughtChain = buildThoughtChain(sim, a);
  }

  // Update Media Ecosystem, External Trade & Credit Bubble Heat
  if (s.day % 3 === 0) runTradeAndMedia(sim);
}

function buildThoughtChain(sim: Simulation, a: Agent): string[] {
  const s = sim.state;
  const hh = sim.household(a.householdId);
  const home = sim.building(hh?.homeId);
  const d = districtAt(sim, a.pos);
  const chain: string[] = [];

  if (a.needs.food < 0.55) chain.push(`Struggling to afford food (${s.market.prices.food.toFixed(1)}/unit)`);
  else if (!home) chain.push('Homeless — looking for affordable shelter');
  else if ((home.landValue ?? 0.4) > 0.72 && (hh?.money ?? 0) < 40) chain.push(`Feeling rent pressure in ${d?.name ?? 'downtown'}`);
  else if ((hh?.money ?? 0) > 180) chain.push(`Building savings (${Math.round(hh?.money ?? 0)} cash)`);
  else chain.push(`Living in ${d?.name ?? 'town'} (${a.job.replace('_', ' ')})`);

  if (a.goal) {
    const pct = Math.round((a.goalProgress ?? 0) * 100);
    chain.push(`Pursuing goal "${a.goal}" (${pct}% complete)`);
  }

  const fac = sim.faction(a.votedFor ?? a.factionId);
  if (a.grievance > 0.55) chain.push(`Angry at leadership (grievance ${Math.round(a.grievance * 100)}%)`);
  else if (fac) chain.push(`Leaning toward ${fac.name}`);
  else chain.push(a.approval > 0.55 ? 'Content with current direction' : 'Undecided swing voter');

  return chain;
}

/** Track & reward/frustrate personal life goals. */
function evaluateGoalProgress(sim: Simulation, a: Agent) {
  const s = sim.state;
  const hh = sim.household(a.householdId);
  if (!hh || !a.goal) return;
  const home = sim.building(hh.homeId);

  let prog = a.goalProgress ?? 0;
  let achieved = false;
  switch (a.goal) {
    case 'homeowner':
      if (home && home.ownerHouseholdId === hh.id) { prog = 1; achieved = true; }
      else prog = clamp(hh.money / 180, 0, 0.95);
      break;
    case 'business': {
      const ownsBiz = s.buildings.some(b => b.ownerHouseholdId === hh.id && b.type !== 'house' && b.type !== 'manor');
      if (ownsBiz) { prog = 1; achieved = true; }
      else prog = clamp(hh.money / 160, 0, 0.9);
      break;
    }
    case 'family':
      prog = clamp((a.partnerId != null ? 0.45 : 0) + a.children.length * 0.28, 0, 1);
      achieved = a.children.length >= 2;
      break;
    case 'elite':
      prog = a.classIdentity === 'elite' ? 1 : clamp(hh.money / 450, 0, 0.9);
      achieved = a.classIdentity === 'elite';
      break;
    case 'office':
      if (s.gov.leaderId === a.id || s.factions.some(f => f.leaderId === a.id)) { prog = 1; achieved = true; }
      else prog = clamp(a.commitment * 0.8 + (a.factionId != null ? 0.2 : 0), 0, 0.9);
      break;
    case 'union':
      prog = clamp(a.commitment + (a.factionId != null ? 0.25 : 0), 0, 1);
      achieved = prog >= 0.9 && a.factionId != null;
      break;
    case 'artist':
      prog = clamp((a.job === 'artist' || a.job === 'scholar' ? 0.55 : 0.15) + a.skill * 0.45, 0, 1);
      achieved = prog >= 0.92;
      break;
    case 'wealth':
      prog = clamp(hh.money / 300, 0, 1);
      achieved = hh.money >= 300;
      break;
    case 'quiet':
      prog = clamp(a.needs.safety * 0.5 + a.needs.comfort * 0.5, 0, 1);
      achieved = prog > 0.82 && home != null;
      break;
    case 'crank':
      prog = clamp(a.grievance, 0, 1);
      break;
  }

  const prev = a.goalProgress ?? 0;
  a.goalProgress = prog;
  if (achieved && prev < 0.99) {
    a.happiness = clamp(a.happiness + 0.08);
    a.needs.purpose = clamp(a.needs.purpose + 0.12);
    sim.remember(a, `Achieved life ambition (${a.goal})!`, 'goal');
  } else if (prog < 0.25 && a.age > 34) {
    // Frustrated ambitions softly nudge purpose down
    a.needs.purpose = clamp(a.needs.purpose - 0.015);
  }
}

/** Career switching (utility maximization over wage + commute) & private entrepreneurship. */
function evaluateCareerAndBusiness(sim: Simulation, a: Agent) {
  const s = sim.state;
  const p = s.policy;
  if (p.allocation !== 'market' || a.isPlayerCandidate) return;
  const hh = sim.household(a.householdId);
  if (!hh) return;

  // 1. Utility-driven job upgrade if underpaid or unemployed
  if (a.workplaceId != null && sim.rng.chance(0.18)) {
    const cur = sim.building(a.workplaceId);
    const home = sim.building(hh.homeId);
    if (cur) {
      const curDist = home ? Math.hypot(cur.pos.x - home.pos.x, cur.pos.z - home.pos.z) : 20;
      const curUtil = cur.wage - curDist * 0.02;
      // Sample up to 6 open workplaces
      for (let k = 0; k < 6; k++) {
        const cand = sim.rng.pick(s.buildings);
        if (!cand || !cand.complete || cand === cur || cand.workers.length >= cand.capacity || cand.wage <= cur.wage * 1.18) continue;
        if (cand.type === 'house' || cand.type === 'tenement' || cand.type === 'manor' || cand.type === 'shanty' || cand.type === 'plaza' || cand.type === 'park' || cand.type === 'monument' || cand.type === 'statue') continue;
        const cDist = home ? Math.hypot(cand.pos.x - home.pos.x, cand.pos.z - home.pos.z) : 20;
        if (cand.wage - cDist * 0.02 > curUtil + 0.6) {
          cur.workers = cur.workers.filter(id => id !== a.id);
          cand.workers.push(a.id);
          a.workplaceId = cand.id;
          sim.remember(a, `Switched jobs for better pay at a ${cand.type.replace('_', ' ')}.`, 'career');
          break;
        }
      }
    }
  }

  // 2. Entrepreneurship: ambitious citizens spot shortages & open new businesses (strict money conservation!)
  if (
    p.ownership === 'private' &&
    (a.goal === 'business' || a.goal === 'wealth' || a.personality.O > 0.7) &&
    hh.money > 220 &&
    s.buildings.length < Math.max(80, Math.round(s.agents.length * 0.48)) &&
    sim.rng.chance(0.015)
  ) {
    // Pick a profitable shortage sector
    let bType: BuildingType = 'bakery';
    if (s.market.prices.goods > 4.2) bType = 'workshop';
    else if (s.market.prices.luxury > 8.5) bType = 'tailor_shop';
    else if (s.market.prices.food > 2.8) bType = 'bakery';
    else bType = 'tavern';

    const cost = 115;
    hh.money -= cost;
    const builders = s.agents.filter(x => x.job === 'builder');
    if (builders.length) {
      const bHh = sim.household(sim.rng.pick(builders).householdId);
      if (bHh) { bHh.money += cost; bHh.income += cost; } else s.gov.treasury += cost;
    } else {
      s.gov.treasury += cost;
    }
    const pos = sim.takeFreeCell(bType);
    if (pos) {
      const nb = sim.addBuilding(bType, pos, true);
      nb.ownerKind = 'private';
      nb.ownerHouseholdId = hh.id;
      nb.tier = 1;
      nb.floors = 1;
      nb.style = resolveBuildingStyle(sim, nb);
      sim.remember(a, `Founded a new ${bType.replace('_', ' ')}!`, 'career');
      sim.log(`ENTERPRISE: ${a.name} opened a new ${bType.replace('_', ' ')}.`, 'economy', a.id, undefined);
    }
  }
}

/** Residential mobility ("The Big Sort"): households relocate toward cleaner, safer, ideologically matching homes. */
function evaluateResidentialMobility(sim: Simulation, a: Agent) {
  const s = sim.state;
  const hh = sim.household(a.householdId);
  if (!hh || hh.members[0] !== a.id || hh.homeId == null || !sim.rng.chance(0.06)) return;
  const curHome = sim.building(hh.homeId);
  if (!curHome || curHome.ownerHouseholdId === hh.id) return; // homeowners rarely uproot randomly

  const curDist = districtAt(sim, curHome.pos);
  const curPol = pollutionAt(s.urban, curHome.pos);
  const curFit = curDist ? -beliefDistance(a.beliefs, curDist.lean) * 0.35 : 0;
  const curScore = (curHome.landValue ?? 0.4) * 0.4 - curPol * 0.6 + curFit;

  const homes = s.buildings.filter(b => b.complete && (b.type === 'house' || b.type === 'tenement' || b.type === 'manor'));
  if (homes.length < 4) return;
  let best: Building | null = null;
  let bestScore = curScore + 0.16;

  for (let k = 0; k < 6; k++) {
    const cand = sim.rng.pick(homes);
    if (!cand || cand === curHome) continue;
    const occ = cand.residents.reduce((t, id) => t + (sim.household(id)?.members.length ?? 0), 0);
    if (occ + hh.members.length > cand.capacity) continue;
    if (cand.type === 'manor' && hh.money < 160) continue;
    const d = districtAt(sim, cand.pos);
    const pol = pollutionAt(s.urban, cand.pos);
    const fit = d ? -beliefDistance(a.beliefs, d.lean) * 0.35 : 0;
    const score = (cand.landValue ?? 0.4) * 0.4 - pol * 0.6 + fit;
    if (score > bestScore) { bestScore = score; best = cand; }
  }

  if (best) {
    sim.moveIn(hh, best);
    const dn = districtAt(sim, best.pos)?.name ?? 'a new neighborhood';
    sim.remember(a, `Moved family to ${dn}.`, 'move');
  }
}

/** Form ideological rivalries and propagate local rumors. */
function evaluateRivalsAndRumors(sim: Simulation, a: Agent) {
  a.rivals ??= [];
  if (a.rivals.length < 2 && sim.rng.chance(0.05)) {
    const near = sim.agentsNear(a.pos, 18);
    for (const other of near) {
      if (other.id === a.id || other.age < 18 || a.friends.includes(other.id) || a.rivals.includes(other.id)) continue;
      if (beliefDistance(a.beliefs, other.beliefs) > 1.05) {
        a.rivals.push(other.id);
        other.rivals ??= [];
        if (!other.rivals.includes(a.id) && other.rivals.length < 3) other.rivals.push(a.id);
        break;
      }
    }
  }
  // Clean dead rivals
  if (a.rivals.length) a.rivals = a.rivals.filter(id => sim.agentMap.has(id));
}

/** Update Media Ecosystem, External Trade Partners & Credit Bubble Heat. */
function runTradeAndMedia(sim: Simulation) {
  const s = sim.state;
  const p = s.policy;
  const media = s.media ?? [];
  const press = p.pressFreedom;

  // Media reach responds dynamically to press freedom, tech era & government ideology
  const tech = s.urban?.techLevel ?? 20;
  for (const m of media) {
    if (m.kind === 'state') {
      m.slant = { ...s.gov.position };
      m.reach = clamp(0.75 - press * 0.45, 0.12, 0.85);
      m.credibility = clamp(0.25 + s.gov.legitimacy * 0.55 - s.gov.scandal * 0.3, 0.1, 0.9);
    } else if (m.kind === 'broadsheet') {
      m.reach = clamp(0.15 + press * 0.55 + tech * 0.002, 0.08, 0.85);
    } else if (m.kind === 'tabloid') {
      m.reach = clamp(0.12 + press * 0.45 + s.gov.scandal * 0.3, 0.08, 0.78);
    } else if (m.kind === 'samizdat') {
      m.slant = { econ: clamp(-s.gov.position.econ * 0.7, -1, 1), auth: -0.55, trad: -s.gov.position.trad * 0.3 };
      m.reach = clamp((1 - press) * 0.55 + s.gov.pentUp * 0.35, 0.05, 0.75);
    }
  }

  // External trade shifts: tariffs raise treasury slightly in markets & nudge import goods prices
  const partners = s.tradePartners ?? [];
  const tariff = p.tariffs ?? 0.1;
  let balance = 0;
  for (const tp of partners) {
    if (tp.embargo) continue;
    // Slight organic world price cycle
    tp.priceMult = clamp(tp.priceMult + sim.rng.normal(0, 0.02), 0.72, 1.38);
    // High tariffs slightly cool trade relations; open trade warms them
    tp.relation = clamp(tp.relation + (0.18 - tariff) * 0.004, 0.1, 1.0);
    balance += (tp.relation - 0.45) * (1 - tariff * 0.8) * 12;
  }
  s.market.tradeBalance = lerp(s.market.tradeBalance ?? 0, balance, 0.12);

  // Credit bubble dynamics in low-interest booming markets (symmetric failure mode of loose credit!)
  if (p.allocation === 'market') {
    const loose = Math.max(0, 0.05 - p.interestRate) * 14;
    const growth = s.urban ? Math.max(0, s.urban.avgLandValue - 0.45) * 0.4 : 0;
    const prevHeat = s.market.bubbleHeat ?? 0;
    let heat = clamp(prevHeat + (loose + growth - 0.12) * 0.04, 0, 1);
    if (heat > 0.88 && sim.rng.chance(0.08)) {
      // Speculative correction!
      heat = 0.25;
      s.market.prices.luxury = Math.max(3, s.market.prices.luxury * 0.78);
      for (const b of s.buildings) if (b.type === 'bank') b.debt += 15;
      sim.log('MARKET CORRECTION: A speculative real-estate & luxury bubble pops, cooling credit across town.', 'economy');
    }
    s.market.bubbleHeat = heat;
  } else {
    s.market.bubbleHeat = 0;
  }
}
