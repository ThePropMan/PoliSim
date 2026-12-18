import { clamp } from './rng';
import type { Simulation } from './simulation';
import type { EraMode, GameMode, ScenarioProgress, SpiceLevel, WorldConfig } from './types';
import { IDEOLOGY_PRESETS, cloneCulture, clonePolicy } from './presets';
import { initCandidate } from './candidate';
import { toggleAbsurdLaw } from './events';

/**
 * PoliSim 2.0 Curated Scenarios & Chaos Lab Modifiers
 */

export interface ScenarioDef {
  id: string;
  name: string;
  tagline: string;
  difficulty: 'Normal' | 'Hard' | 'Chaos';
  ideologyId: string;
  population: number;
  eraMode: EraMode;
  spice: SpiceLevel;
  mode: GameMode;
  deadlineYears: number;
  setup: (sim: Simulation) => void;
  evaluate: (sim: Simulation, prog: ScenarioProgress) => void;
}

export const CHAOS_MODS: { id: string; name: string; desc: string }[] = [
  { id: 'hyper_polar', name: 'Hyper-Polarization', desc: 'Doubles initial ideological spread; fierce multi-party warfare.' },
  { id: 'weekly_elections', name: 'Snap-Election Madness', desc: 'Elections happen every single year!' },
  { id: 'absurd_annual', name: 'Annual Absurd Law', desc: 'A random novelty law passes automatically every year.' },
  { id: 'battle_royale', name: 'Ideology Battle Royale', desc: 'Four city quadrants start with extreme opposite ideologies — watch who conquers the Capitol!' },
  { id: 'skyline_boom', name: 'Hyper-Skyline Boom', desc: 'Unlocks Metropolis glass towers & turbo-charges urban redevelopment from Day 1.' },
];

export const SCENARIOS: ScenarioDef[] = [
  {
    id: 'bread_riots_89',
    name: 'The Bread Riots of ’89',
    tagline: 'Inherit a bankrupt monarchy at 24% legitimacy and starving streets — survive 5 years without losing your crown.',
    difficulty: 'Hard',
    ideologyId: 'feudal',
    population: 380,
    eraMode: 'pastoral',
    spice: 'standard',
    mode: 'scenario',
    deadlineYears: 5,
    setup: sim => {
      const s = sim.state;
      s.gov.legitimacy = 0.28;
      s.gov.treasury = 90;
      s.store.food *= 0.45;
      for (const hh of s.households) hh.food *= 0.55;
      s.scenario = {
        id: 'bread_riots_89', name: 'The Bread Riots of ’89',
        description: 'Stabilize food security above 85% and raise legitimacy above 55% within 5 years without a revolution.',
        deadlineDay: 150, status: 'active',
        objectives: [
          { id: 'food', label: 'Restore Food Security ≥ 85%', done: false },
          { id: 'legit', label: 'Raise Legitimacy ≥ 55%', done: false },
          { id: 'no_rev', label: 'Survive with Zero Revolutions', done: true },
        ],
      };
    },
    evaluate: (sim, prog) => {
      const st = sim.state.stats.at(-1);
      if (!st) return;
      prog.objectives[0].done = st.foodSecurity >= 0.85;
      prog.objectives[0].progress = `${Math.round(st.foodSecurity * 100)}%`;
      prog.objectives[1].done = st.legitimacy >= 0.55;
      prog.objectives[1].progress = `${Math.round(st.legitimacy * 100)}%`;
      prog.objectives[2].done = sim.state.gov.revolutions === 0;
      if (sim.state.gov.revolutions > 0) { prog.objectives[2].failed = true; prog.status = 'lost'; }
      else if (prog.objectives.every(o => o.done)) { prog.status = 'won'; prog.medal = sim.state.day < 90 ? 'gold' : 'silver'; }
      else if (prog.deadlineDay && sim.state.day >= prog.deadlineDay) prog.status = 'lost';
    },
  },
  {
    id: 'zero_to_capitol',
    name: 'Zero to Capitol',
    tagline: 'Start as a grassroots outsider with 120 Crowns in a bustling democracy and win the Capitol within 8 years!',
    difficulty: 'Normal',
    ideologyId: 'liberal',
    population: 420,
    eraMode: 'modern',
    spice: 'standard',
    mode: 'candidate',
    deadlineYears: 8,
    setup: sim => {
      initCandidate(sim, {
        name: 'Alex Mercer', sex: 'M', origin: 'outsider',
        beliefs: { econ: -0.1, auth: -0.2, trad: -0.15 },
        traits: ['orator', 'populist'], partyMode: 'found', partyName: 'Civic Renewal Front', hat: 'beret',
      });
      sim.state.policy.electionYears = 3;
      sim.state.scenario = {
        id: 'zero_to_capitol', name: 'Zero to Capitol',
        description: 'Rise from an unknown outsider to win the Capitol and pass 2 flagship bills within 8 years.',
        deadlineDay: 240, status: 'active',
        objectives: [
          { id: 'office', label: 'Win Office as Head of State', done: false },
          { id: 'bills', label: 'Pass 2 Legislative Bills', done: false },
        ],
      };
    },
    evaluate: (sim, prog) => {
      const c = sim.state.candidate;
      if (!c) return;
      prog.objectives[0].done = c.inOffice || c.termsWon > 0;
      prog.objectives[1].done = c.billsPassed >= 2;
      prog.objectives[1].progress = `${c.billsPassed}/2`;
      if (prog.objectives.every(o => o.done)) { prog.status = 'won'; prog.medal = sim.state.day < 150 ? 'gold' : 'silver'; }
      else if (prog.deadlineDay && sim.state.day >= prog.deadlineDay) prog.status = 'lost';
    },
  },
  {
    id: 'skyline_rush',
    name: 'Glass Skyline Rush',
    tagline: 'Transform a mid-sized market town into a towering 18+ floor glass metropolis with ≥65% citizen wellbeing.',
    difficulty: 'Normal',
    ideologyId: 'socdem',
    population: 520,
    eraMode: 'modern',
    spice: 'standard',
    mode: 'scenario',
    deadlineYears: 12,
    setup: sim => {
      sim.state.policy.zoningFreedom = 0.85;
      sim.state.scenario = {
        id: 'skyline_rush', name: 'Glass Skyline Rush',
        description: 'Reach a 18+ floor skyscraper, complete 12 vertical building upgrades, and maintain ≥62% happiness.',
        deadlineDay: 360, status: 'active',
        objectives: [
          { id: 'tall', label: 'Reach 18+ Story Skyscraper', done: false },
          { id: 'upg', label: 'Complete 12 Vertical Upgrades', done: false },
          { id: 'happy', label: 'Keep Happiness ≥ 62%', done: false },
        ],
      };
    },
    evaluate: (sim, prog) => {
      const u = sim.state.urban;
      const st = sim.state.stats.at(-1);
      if (!u || !st) return;
      prog.objectives[0].done = u.skylineMaxFloors >= 18;
      prog.objectives[0].progress = `${u.skylineMaxFloors}/18 fl`;
      prog.objectives[1].done = u.upgradesCount >= 12;
      prog.objectives[1].progress = `${u.upgradesCount}/12`;
      prog.objectives[2].done = st.happiness >= 0.62;
      prog.objectives[2].progress = `${Math.round(st.happiness * 100)}%`;
      if (prog.objectives.every(o => o.done)) { prog.status = 'won'; prog.medal = 'gold'; }
      else if (prog.deadlineDay && sim.state.day >= prog.deadlineDay) prog.status = 'lost';
    },
  },
  {
    id: 'impossible_plan',
    name: 'The Five-Year Miracle',
    tagline: 'Keep central-plan shortages below 15% and avoid riots for 6 years in an industrializing planned city.',
    difficulty: 'Hard',
    ideologyId: 'statesoc',
    population: 550,
    eraMode: 'industrial',
    spice: 'standard',
    mode: 'scenario',
    deadlineYears: 6,
    setup: sim => {
      sim.state.policy.planningEfficiency = 0.55;
      sim.state.scenario = {
        id: 'impossible_plan', name: 'The Five-Year Miracle',
        description: 'Reach Year 6 with shortages under 18% and population intact (≥500).',
        deadlineDay: 180, status: 'active',
        objectives: [
          { id: 'short', label: 'Keep Average Shortage < 18%', done: false },
          { id: 'pop', label: 'Maintain Population ≥ 500', done: false },
          { id: 'time', label: 'Complete 6 Full Years', done: false },
        ],
      };
    },
    evaluate: (sim, prog) => {
      const st = sim.state.stats.at(-1);
      if (!st) return;
      prog.objectives[0].done = st.shortage < 0.18;
      prog.objectives[0].progress = `${Math.round(st.shortage * 100)}%`;
      prog.objectives[1].done = st.pop >= 500;
      prog.objectives[1].progress = `${st.pop}`;
      prog.objectives[2].done = sim.state.day >= 180;
      prog.objectives[2].progress = `Y${sim.year()}/6`;
      if (sim.state.day >= 180) prog.status = prog.objectives.every(o => o.done) ? 'won' : 'lost';
    },
  },
  {
    id: 'cult_of_personality',
    name: 'Cult of Personality',
    tagline: 'Enter a peaceful democracy, win power, build a Giant Golden Statue of yourself, and pass Mandatory Hats!',
    difficulty: 'Chaos',
    ideologyId: 'liberal',
    population: 380,
    eraMode: 'modern',
    spice: 'chaos',
    mode: 'candidate',
    deadlineYears: 10,
    setup: sim => {
      initCandidate(sim, {
        name: 'Emperor-Elect Rex', sex: 'M', origin: 'tycoon',
        beliefs: { econ: 0.25, auth: 0.55, trad: 0.2 },
        traits: ['orator', 'tycoon', 'iron_fist'], partyMode: 'found', partyName: 'The Golden Crown League', hat: 'crown',
      });
      sim.state.policy.electionYears = 3;
      sim.state.scenario = {
        id: 'cult_of_personality', name: 'Cult of Personality',
        description: 'Win office, erect a Golden Colossus Statue, and enact Mandatory Hats without getting couped!',
        deadlineDay: 300, status: 'active',
        objectives: [
          { id: 'office', label: 'Seize the Capitol', done: false },
          { id: 'statue', label: 'Build a Giant Ego Statue', done: false },
          { id: 'hats', label: 'Pass the Mandatory Hat Act', done: false },
        ],
      };
    },
    evaluate: (sim, prog) => {
      const c = sim.state.candidate;
      if (!c) return;
      prog.objectives[0].done = c.inOffice;
      prog.objectives[1].done = c.statuesBuilt >= 1 || sim.buildingsOf('statue').length >= 1;
      prog.objectives[2].done = (sim.state.policy.absurdLaws ?? []).includes('mandatory_hats');
      if (prog.objectives.every(o => o.done)) { prog.status = 'won'; prog.medal = 'gold'; }
      else if (prog.deadlineDay && sim.state.day >= prog.deadlineDay) prog.status = 'lost';
    },
  },
  {
    id: 'battle_royale',
    name: 'Ideology Battle Royale',
    tagline: 'Four neighborhoods seeded with four extreme opposite ideologies. Sit back (or jump in) and watch who rules!',
    difficulty: 'Chaos',
    ideologyId: 'liberal',
    population: 600,
    eraMode: 'modern',
    spice: 'chaos',
    mode: 'chaos',
    deadlineYears: 15,
    setup: sim => {
      applyChaosMods(sim, ['battle_royale', 'hyper_polar', 'absurd_annual']);
      sim.state.scenario = {
        id: 'battle_royale', name: 'Ideology Battle Royale',
        description: 'Four extreme corners fight for the soul of the city over 15 tumultuous years.',
        deadlineDay: 450, status: 'active',
        objectives: [
          { id: 'survive', label: 'City Survives 15 Years of Ideological Warfare', done: false },
        ],
      };
    },
    evaluate: (sim, prog) => {
      prog.objectives[0].progress = `Y${sim.year()}/15`;
      if (sim.state.day >= 450) {
        prog.objectives[0].done = sim.state.agents.length >= 250;
        prog.status = prog.objectives[0].done ? 'won' : 'lost';
      }
    },
  },
];

export function buildScenarioConfig(sc: ScenarioDef, seed = Math.floor(Math.random() * 1e9)): WorldConfig {
  const ideo = IDEOLOGY_PRESETS.find(p => p.id === sc.ideologyId) ?? IDEOLOGY_PRESETS[0];
  return {
    sizePreset: sc.population >= 1000 ? 'city' : 'town',
    ideologyPreset: ideo.id,
    population: sc.population,
    seed,
    policy: clonePolicy(ideo.policy),
    culture: cloneCulture(ideo.culture),
    mode: sc.mode,
    spice: sc.spice,
    eraMode: sc.eraMode,
    scenarioId: sc.id,
  };
}

export function applyChaosMods(sim: Simulation, mods: string[]) {
  const s = sim.state;
  if (mods.includes('hyper_polar')) {
    s.culture.beliefSpread = 0.82;
    for (const a of s.agents) {
      a.beliefs.econ = clamp(a.beliefs.econ * 1.45, -1, 1);
      a.beliefs.auth = clamp(a.beliefs.auth * 1.4, -1, 1);
      a.disposition = { ...a.beliefs };
    }
  }
  if (mods.includes('weekly_elections')) {
    s.policy.electionYears = 1;
  }
  if (mods.includes('skyline_boom') && s.urban) {
    s.urban.era = 'metropolis';
    s.urban.techLevel = 92;
    s.policy.zoningFreedom = 1.0;
  }
  if (mods.includes('battle_royale')) {
    // Seed 4 spatial quadrants with extreme opposite ideologies!
    for (const a of s.agents) {
      const home = sim.building(sim.household(a.householdId)?.homeId);
      const x = home?.pos.x ?? a.pos.x;
      const z = home?.pos.z ?? a.pos.z;
      if (x >= 0 && z >= 0) { a.disposition = { econ: 0.85, auth: -0.65, trad: -0.1 }; }       // Libertarian Capitalists
      else if (x < 0 && z >= 0) { a.disposition = { econ: -0.85, auth: 0.72, trad: 0.1 }; }    // State Socialists
      else if (x < 0 && z < 0) { a.disposition = { econ: -0.8, auth: -0.75, trad: -0.5 }; }    // Anarcho-Communists
      else { a.disposition = { econ: 0.35, auth: 0.78, trad: 0.82 }; }                         // Traditional Autocrats
      a.beliefs = { ...a.disposition };
    }
    sim.log('CHAOS LAB: Four extreme ideological quadrants clash across the city!', 'politics');
  }
}

export function runScenarioDay(sim: Simulation) {
  const s = sim.state;
  const mods = s.config.chaosMods ?? [];
  if (mods.includes('absurd_annual') && s.day > 0 && s.day % 30 === 0) {
    const ids = ['beard_tax', 'pigeon_tax', 'four_day_week', 'wealth_lottery', 'leader_day'];
    const pick = sim.rng.pick(ids);
    if (!(s.policy.absurdLaws ?? []).includes(pick)) toggleAbsurdLaw(sim, pick);
  }
  if (s.scenario && s.scenario.status === 'active') {
    const def = SCENARIOS.find(x => x.id === s.scenario!.id);
    def?.evaluate(sim, s.scenario);
  }
}
