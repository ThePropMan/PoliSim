import { clamp } from './rng';
import type { Simulation } from './simulation';
import type { ActiveDilemma, Agent, DilemmaOption, HatOverride, SocialPost } from './types';
import { placeLandmark } from './urban';
import { startCurrent } from './society';

/**
 * PoliSim 2.0 Rethought Narrative Events Engine:
 * - Interactive Branching Dilemma Cards triggered by real simulation conditions
 * - Absurd / Novelty Laws (gated by Spice Slider: serious / standard / chaos)
 * - Viral Crazes & Conspiracy Contagions
 * - "Poligram / Town Wire" live citizen social feed grounded in real town events
 */

export interface AbsurdLawDef {
  id: string;
  name: string;
  icon: string;
  desc: string;
  effectSummary: string;
}

export const ABSURD_LAWS: AbsurdLawDef[] = [
  { id: 'beard_tax', name: 'Beard Tax', icon: '🧔', desc: 'Tax facial hair on sight. Traditionalists fume; underground barber speakeasies boom.', effectSummary: '+Treasury trickle, +Traditionalist grievance, +Barbershop banter' },
  { id: 'mandatory_hats', name: 'Mandatory Hat Act', icon: '🎩', desc: 'Every citizen MUST wear the state-approved hat in public!', effectSummary: 'Changes every 3D citizen hat, +Tailor demand, +Authoritarian optics' },
  { id: 'pigeon_tax', name: 'Pigeon-Feeding Fine', icon: '🐦', desc: 'Strict municipal fines for feeding plaza pigeons.', effectSummary: '+Treasury, +Health/Sanitation, risks absurd Pigeon Rights Protest' },
  { id: 'sacred_pigeons', name: 'Sacred Civic Pigeons', icon: '🕊️', desc: 'Declare plaza pigeons protected civic mascots.', effectSummary: '+Culture & Bohemian mood, -Sanitation slightly' },
  { id: 'four_day_week', name: 'Four-Day Weekend', icon: '🌴', desc: 'Legally mandate a shorter workweek for all citizens.', effectSummary: '+Happiness & Rest, -10% industrial output' },
  { id: 'prohibition', name: 'Tavern Prohibition', icon: '🚫', desc: 'Outlaw taverns and spirits. Surely nobody will open speakeasies...', effectSummary: '+Devout approval, +Underground crime & bootlegging' },
  { id: 'wealth_lottery', name: 'Grand Civic Lottery', icon: '🎰', desc: 'Once a year, a small pool crowns one random poor citizen an instant tycoon!', effectSummary: 'Annual viral billionaire winner, +Working-class hope' },
  { id: 'leader_day', name: 'Leader Appreciation Day', icon: '🎺', desc: 'Annual mandatory holiday celebrating whoever sits in the Capitol.', effectSummary: '+Leader approval short-term, +Cynic sarcasm on Poligram' },
];

export function hasAbsurdLaw(sim: Simulation, id: string): boolean {
  return (sim.state.policy.absurdLaws ?? []).includes(id);
}

export function toggleAbsurdLaw(sim: Simulation, id: string, hat?: HatOverride): boolean {
  const p = sim.state.policy;
  p.absurdLaws ??= [];
  const idx = p.absurdLaws.indexOf(id);
  const def = ABSURD_LAWS.find(l => l.id === id);
  if (idx >= 0) {
    p.absurdLaws.splice(idx, 1);
    if (id === 'mandatory_hats') p.mandatoryHat = 'none';
    sim.log(`LAW REPEALED: "${def?.name ?? id}" has been struck from the books.`, 'politics');
    return false;
  } else {
    p.absurdLaws.push(id);
    if (id === 'mandatory_hats') p.mandatoryHat = hat ?? 'tophat';
    sim.log(`DECREE PASSED: "${def?.name ?? id}" is now the law of ${sim.state.gov.cityName ?? 'the city'}!`, 'politics');
    pushSocialPost(sim, `Can't believe they actually passed the ${def?.name ?? id}. What a city. #${id}`, 'funny', id);
    return true;
  }
}

// ---------------------------------------------------------------- Dilemmas

interface DilemmaDef {
  id: string;
  title: string;
  category: ActiveDilemma['category'];
  spicy?: boolean;
  cooldown: number;
  weight: number;
  cond: (sim: Simulation) => boolean;
  build: (sim: Simulation) => { body: string; options: DilemmaOption[]; targetPos?: { x: number; z: number } };
  resolve: (sim: Simulation, optionId: string) => string;
}

const DILEMMA_DEFS: DilemmaDef[] = [
  {
    id: 'housing_upzone',
    title: 'The Great Skyline Battle',
    category: 'urban',
    cooldown: 90,
    weight: 1.8,
    cond: sim => sim.state.agents.length > 160 && (sim.state.urban?.avgLandValue ?? 0) > 0.35,
    build: sim => {
      const plaza = sim.buildingsOf('plaza')[0];
      return {
        body: `Developers and housing advocates are clashing outside ${sim.state.gov.cityName ?? 'Town Hall'}. Rents are tightening in the core while longtime cottage owners vow to fight tall shadows over their gardens.`,
        targetPos: plaza?.pos,
        options: [
          { id: 'yimby', label: 'Abolish Height Caps (YIMBY Upzone)', summary: 'Unleashes rapid high-rise & skyscraper redevelopment; angers traditional low-rise owners.', tags: ['+Skyline', '+Supply', '-NIMBY'] },
          { id: 'nimby', label: 'Preserve Historic Low-Rise Character', summary: 'Caps central heights to protect charm; rents climb faster as population grows.', tags: ['+Homeowners', '+Tradition', '-Supply'] },
          { id: 'public_blocks', label: 'Fund Municipal Apartment Blocks', summary: 'Treasury builds public housing units without displacing tenants.', tags: ['-Treasury', '+Working Class', '+Housing'], cost: 110 },
        ],
      };
    },
    resolve: (sim, opt) => {
      const s = sim.state;
      if (opt === 'yimby') {
        s.policy.zoningFreedom = clamp((s.policy.zoningFreedom ?? 0.6) + 0.28, 0, 1);
        for (const a of s.agents) if (a.classIdentity === 'working') a.approval = clamp(a.approval + 0.04);
        return 'Height caps lifted! Cranes are already moving into the downtown core.';
      }
      if (opt === 'nimby') {
        s.policy.zoningFreedom = clamp((s.policy.zoningFreedom ?? 0.6) - 0.32, 0, 1);
        for (const a of s.agents) if (a.classIdentity === 'elite' || a.classIdentity === 'middle') a.approval = clamp(a.approval + 0.05);
        return 'Strict heritage height caps enacted. Historic cottages are safe — for now.';
      }
      const pay = Math.min(s.gov.treasury * 0.35, 110);
      s.gov.treasury -= pay;
      const builders = s.agents.filter(a => a.age >= 18).slice(0, 8);
      if (builders.length) for (const b of builders) { const hh = sim.household(b.householdId); if (hh) hh.money += pay / builders.length; }
      else s.gov.treasury += pay;
      const pos = sim.takeFreeCell('tenement');
      if (pos) sim.addBuilding('tenement', pos, true);
      return 'A new municipal apartment block opened its doors to working families.';
    },
  },
  {
    id: 'factory_safety',
    title: 'Boiler Blast on the Factory Floor',
    category: 'crisis',
    cooldown: 110,
    weight: 1.5,
    cond: sim => sim.buildingsOf('factory').length + sim.buildingsOf('workshop').length + sim.buildingsOf('mine').length > 0,
    build: sim => {
      const f = sim.buildingsOf('factory')[0] ?? sim.buildingsOf('workshop')[0] ?? sim.buildingsOf('mine')[0];
      return {
        body: `An overheated boiler blew out the roof of a local ${f?.type ?? 'workshop'}. Workers are demanding safety inspections while owners warn that new rules will squeeze payrolls.`,
        targetPos: f?.pos,
        options: [
          { id: 'inspect', label: 'Enforce Strict Safety & Wage Standards', summary: 'Boosts worker approval & safety; slightly trims short-term output.', tags: ['+Workers', '+Wage Floor', '-Owners'] },
          { id: 'dereg', label: 'Call It an Accident & Keep Production Rolling', summary: 'Protects firm cash & output; fuels union anger and grievance.', tags: ['+Output', '+Owners', '+Unrest'] },
          { id: 'compensate', label: 'Compensate Families from Treasury', summary: 'Cools tempers across both sides at a modest fiscal cost.', tags: ['-Treasury', '+Legitimacy', '+Cohesion'], cost: 70 },
        ],
      };
    },
    resolve: (sim, opt) => {
      const s = sim.state;
      if (opt === 'inspect') {
        s.policy.wageFloor = clamp(s.policy.wageFloor + 0.06, 0, 1);
        for (const a of s.agents) if (a.classIdentity === 'working') { a.approval = clamp(a.approval + 0.06); a.grievance = Math.max(0, a.grievance - 0.05); }
        return 'Safety inspectors dispatched to every floor. Labor cheers the swift action.';
      }
      if (opt === 'dereg') {
        for (const a of s.agents) if (a.classIdentity === 'working') a.grievance = clamp(a.grievance + 0.09);
        startCurrent(sim, 'strike_wave', 0.9);
        return 'No penalties issued. Angry whispers of a solidarity walkout ripple through the workshops.';
      }
      const pay = Math.min(s.gov.treasury * 0.25, 70);
      s.gov.treasury -= pay;
      const poor = s.households.slice(0, 6);
      if (poor.length) for (const hh of poor) hh.money += pay / poor.length; else s.gov.treasury += pay;
      s.gov.legitimacy = clamp(s.gov.legitimacy + 0.05);
      return 'Emergency relief reached the injured workers, calming the streets.';
    },
  },
  {
    id: 'whistleblower',
    title: 'The Leaked Ledger',
    category: 'scandal',
    cooldown: 100,
    weight: 1.4,
    cond: sim => sim.state.policy.governance !== 'none' && sim.state.day > 20,
    build: () => ({
      body: 'An anonymous clerk handed the press a bundle of suspicious procurement invoices signed inside the Capitol. Reporters are holding the presses for your response.',
      options: [
        { id: 'audit', label: 'Launch a Transparent Public Audit', summary: 'Cuts corruption & restores long-term legitimacy, but takes an immediate scandal hit.', tags: ['-Corruption', '+Judiciary', '-Short Legit'] },
        { id: 'bury', label: 'Lean on Editors to Bury the Story', summary: 'Protects short-term approval, but pushes dissent underground & hurts press freedom.', tags: ['-Press Freedom', '+Pent-Up Dissent'] },
        { id: 'scapegoat', label: 'Blame a Junior Clerk & Move On', summary: 'Deflects half the heat; cynics on the Town Wire aren\'t fooled.', tags: ['+Spin', '+Cynicism'] },
      ],
    }),
    resolve: (sim, opt) => {
      const s = sim.state;
      if (opt === 'audit') {
        s.policy.corruption = clamp(s.policy.corruption - 0.08, 0, 1);
        s.gov.scandal = Math.max(0, s.gov.scandal - 0.25);
        s.gov.legitimacy = clamp(s.gov.legitimacy + 0.04);
        return 'Independent auditors cleaned house. Public trust climbs after a tense week.';
      }
      if (opt === 'bury') {
        s.policy.pressFreedom = clamp(s.policy.pressFreedom - 0.1, 0.05, 1);
        s.gov.pentUp = clamp(s.gov.pentUp + 0.12);
        return 'The front page went blank — and underground pamphlets multiplied overnight.';
      }
      s.gov.scandal = clamp(s.gov.scandal + 0.08);
      return 'A hapless clerk took the fall. Half the town buys it; the other half makes memes.';
    },
  },
  {
    id: 'foreign_tariffs',
    title: 'Mercantile League Trade Ultimatum',
    category: 'foreign',
    cooldown: 120,
    weight: 1.3,
    cond: sim => (sim.state.tradePartners?.length ?? 0) > 0 && sim.state.day > 30,
    build: () => ({
      body: 'Envoys from the Mercantile League are demanding lower port duties in exchange for cheaper imported tools and luxury goods. Local artisans warn cheap imports will undercut their workshops.',
      options: [
        { id: 'free_trade', label: 'Sign Open-Trade Pact (Cut Tariffs)', summary: 'Lowers consumer prices & warms trade relations; domestic crafters face competition.', tags: ['-Tariffs', '+Consumers', '+Trade'] },
        { id: 'protect', label: 'Raise Protective Tariffs', summary: 'Shields local workshops & raises customs revenue; consumer prices tick up.', tags: ['+Tariffs', '+Artisans', '-Trade'] },
        { id: 'compromise', label: 'Negotiate Quota Compromise', summary: 'Balanced middle ground keeping relations steady.', tags: ['Balanced'] },
      ],
    }),
    resolve: (sim, opt) => {
      const s = sim.state;
      if (opt === 'free_trade') {
        s.policy.tariffs = clamp((s.policy.tariffs ?? 0.1) - 0.12, 0, 0.6);
        s.market.prices.goods = Math.max(1.8, s.market.prices.goods * 0.9);
        for (const tp of s.tradePartners ?? []) tp.relation = clamp(tp.relation + 0.14);
        return 'Tariffs slashed! Barges full of affordable goods dock along the riverfront.';
      }
      if (opt === 'protect') {
        s.policy.tariffs = clamp((s.policy.tariffs ?? 0.1) + 0.16, 0, 0.6);
        s.market.prices.goods *= 1.09;
        for (const tp of s.tradePartners ?? []) tp.relation = clamp(tp.relation - 0.12);
        return 'Protective tariffs raised. Local guild masters cheer while shoppers grumble.';
      }
      return 'Envoys signed a modest trade protocol. Both sides claim victory.';
    },
  },
  {
    id: 'green_smog',
    title: 'Smog Over the River Valley',
    category: 'urban',
    cooldown: 110,
    weight: 1.3,
    cond: sim => sim.buildingsOf('factory').length >= 2,
    build: () => ({
      body: 'Thick coal smoke from the industrial belt is drifting over residential districts. Healers report rising coughs while factory managers warn green rules will slow growth.',
      options: [
        { id: 'clean_air', label: 'Pass Clean Air Act & Plant a Civic Park', summary: 'Cuts pollution & improves health/land value; modest industrial compliance cost.', tags: ['+Health', '+Park', '+Green Reg'] },
        { id: 'smoke_means_jobs', label: '"Smoke Means Jobs!" — Reject Regulation', summary: 'Keeps factory output at peak speed; lowers health and sparks Green protests.', tags: ['+Output', '-Health', '+Green Unrest'] },
      ],
    }),
    resolve: (sim, opt) => {
      const s = sim.state;
      if (opt === 'clean_air') {
        s.policy.greenRegulation = clamp((s.policy.greenRegulation ?? 0.2) + 0.25, 0, 1);
        placeLandmark(sim, 'park', undefined, { free: true });
        return 'Scrubbers installed and a leafy new Civic Park opened downtown!';
      }
      s.policy.greenRegulation = clamp((s.policy.greenRegulation ?? 0.2) - 0.15, 0, 1);
      for (const a of s.agents) if (a.personality.O > 0.65) a.grievance = clamp(a.grievance + 0.06);
      return 'Smokestacks roar at full blast while angry students paint "BREATHE!" on banners.';
    },
  },
  // ---------------- SPICY / GOOFY VIRAL DILEMMAS (Standard & Chaos) ----------------
  {
    id: 'great_pigeon_menace',
    title: 'The Great Pigeon Menace',
    category: 'spicy',
    spicy: true,
    cooldown: 150,
    weight: 1.6,
    cond: sim => sim.state.spice !== 'serious' && sim.state.day > 12,
    build: sim => {
      const plaza = sim.buildingsOf('plaza')[0];
      return {
        body: 'Thousands of fearless, well-fed pigeons have occupied the Central Plaza. Citizens cannot eat a pastry outdoors without being dive-bombed.',
        targetPos: plaza?.pos,
        options: [
          { id: 'tax', label: 'Enact the Pigeon-Feeding Fine', summary: 'Clears the plaza & adds fine revenue, but risks an absurd Pigeon Rights march.', tags: ['+Treasury', 'Novelty Law'] },
          { id: 'sacred', label: 'Declare Pigeons Sacred Civic Mascots', summary: 'Bohemians and tourists adore it; street cleaners despair.', tags: ['+Culture', 'Novelty Law'] },
          { id: 'falconers', label: 'Hire Municipal Falconers', summary: 'Dramatic hawks patrol the skyline. Costs a bit, looks awesome.', tags: ['-Treasury', '+Prestige'], cost: 45 },
          { id: 'market', label: 'Do Nothing — Let the Market Decide', summary: 'Street vendors suspiciously begin selling "Mystery Meat Pies" at 50% off.', tags: ['+Food', '+Chaos'] },
        ],
      };
    },
    resolve: (sim, opt) => {
      if (opt === 'tax') { toggleAbsurdLaw(sim, 'pigeon_tax'); return 'Pigeon-Feeding Fines enacted! Angry retirees already painted "FREE THE BIRDS" signs.'; }
      if (opt === 'sacred') { toggleAbsurdLaw(sim, 'sacred_pigeons'); sim.state.culture.cohesion = clamp(sim.state.culture.cohesion + 0.05); return 'Pigeons are now officially protected dignitaries of the plaza.'; }
      if (opt === 'falconers') { sim.state.gov.legitimacy = clamp(sim.state.gov.legitimacy + 0.04); return 'Twelve hooded falcons now circle the Town Hall. Citizens applaud the spectacle.'; }
      sim.state.store.food += 35;
      pushSocialPost(sim, 'Wait why are the plaza meat pies suddenly half price AND where did all the pigeons go??', 'funny', 'pigeons');
      return 'The pigeon population mysteriously vanished overnight. Bakery pie sales doubled.';
    },
  },
  {
    id: 'mandatory_hat_frenzy',
    title: 'The Fashion Guild\'s Bold Proposal',
    category: 'spicy',
    spicy: true,
    cooldown: 180,
    weight: 1.4,
    cond: sim => sim.state.spice !== 'serious' && !hasAbsurdLaw(sim, 'mandatory_hats'),
    build: () => ({
      body: 'The Tailors\' Syndicate is lobbying for a "Civic Headwear Renaissance" — making a signature hat legally mandatory for every citizen on the street!',
      options: [
        { id: 'tophat', label: 'Mandatory Top Hats for All!', summary: 'Every 3D citizen wears a classy top hat. Tailors rejoice!', tags: ['3D Hats!', '+Tailors'] },
        { id: 'cone', label: 'Mandatory Traffic Cones (Peak Chaos)', summary: 'Every citizen in the city wears an orange traffic cone on their head.', tags: ['3D Cones!', '+Viral'] },
        { id: 'tinfoil', label: 'Mandatory Tin-Foil Hats', summary: 'Protects citizens from "mind waves" and makes the city look hilarious.', tags: ['3D Tinfoil!', '+Conspiracy'] },
        { id: 'reject', label: 'Reject — Freedom of Hair!', summary: 'Libertarians cheer your restraint.', tags: ['+Liberty'] },
      ],
    }),
    resolve: (sim, opt) => {
      if (opt === 'reject') { sim.state.gov.legitimacy = clamp(sim.state.gov.legitimacy + 0.03); return 'Citizens keep their bare heads and their dignity.'; }
      toggleAbsurdLaw(sim, 'mandatory_hats', opt as HatOverride);
      sim.syncSoA();
      return `The Mandatory Hat Act passed! Every citizen is now sporting a regulation ${opt}!`;
    },
  },
  {
    id: 'ego_statue_pitch',
    title: 'Architect\'s Monumental Pitch',
    category: 'spicy',
    spicy: true,
    cooldown: 160,
    weight: 1.3,
    cond: sim => sim.state.spice !== 'serious' && sim.state.gov.leaderId != null,
    build: sim => {
      const leader = sim.agent(sim.state.gov.leaderId);
      return {
        body: `An ambitious sculptor proposes erecting a towering solid-gold statue of ${leader?.name ?? 'the Leader'} right in the city center — visible from every district!`,
        options: [
          { id: 'colossus', label: 'Build the 40-Meter Golden Colossus!', summary: 'A gleaming golden statue rises in 3D! Loyalists swoon; cynics roast you endlessly.', tags: ['3D Golden Statue!', '+Ego', '+Grievance'] },
          { id: 'park', label: 'Build a Public Park Instead', summary: 'Modest, popular, and raises neighborhood land value.', tags: ['+Park', '+Happiness'] },
          { id: 'decline', label: 'Decline — Keep the Funds', summary: 'Fiscally prudent; zero drama.', tags: ['+Frugality'] },
        ],
      };
    },
    resolve: (sim, opt) => {
      if (opt === 'colossus') {
        placeLandmark(sim, 'statue', undefined, { statueScale: 2.1, free: true });
        for (const a of sim.state.agents) if (a.beliefs.auth < -0.2) a.grievance = clamp(a.grievance + 0.06);
        pushSocialPost(sim, 'My apartment has zero sunlight now because of the giant golden nose casting a shadow over 4th Street.', 'funny', 'statue');
        return 'The Golden Colossus now gleams over the entire valley!';
      }
      if (opt === 'park') {
        placeLandmark(sim, 'park', undefined, { free: true });
        return 'A serene public park opened where the statue would have stood.';
      }
      return 'The sculptor packed up his sketches and stormed out.';
    },
  },
  {
    id: 'tulip_craze',
    title: 'Sourdough & Golden Tulip Mania!',
    category: 'spicy',
    spicy: true,
    cooldown: 140,
    weight: 1.3,
    cond: sim => sim.state.spice !== 'serious' && !sim.state.craze,
    build: () => ({
      body: 'A bizarre speculative craze has gripped the taverns: citizens are trading entire weekly wages for rare "Artisanal Blue Tulips" and heirloom sourdough starters!',
      options: [
        { id: 'ride', label: 'Let the Craze Run Wild!', summary: 'Luxury prices surge and citizens go wild with mania for weeks.', tags: ['+Craze', '+Luxury Boom'] },
        { id: 'tax_craze', label: 'Tax Tulip Trades at 30%', summary: 'Cools the mania and pads the treasury.', tags: ['+Treasury', '-Mania'] },
        { id: 'ban_craze', label: 'Outlaw Speculative Bulbs', summary: 'Stops the bubble immediately; libertarians call it nanny-state overreach.', tags: ['-Bubble', '-Liberty'] },
      ],
    }),
    resolve: (sim, opt) => {
      if (opt === 'ride') {
        startCraze(sim, 'tulip_mania', 'Blue Tulip Mania', 'mania');
        return 'Tulip Mania explodes across every district! Everyone is a "bulb investor" now.';
      }
      if (opt === 'tax_craze') {
        sim.state.gov.treasury += 40;
        return 'A stiff Flower Speculation Tax cooled the frenzy before anyone mortgaged their cottage.';
      }
      sim.state.policy.civilLiberty = clamp(sim.state.policy.civilLiberty - 0.03, 0.05, 1);
      return 'Guards confiscated 400 suspicious flowerpots in the plaza.';
    },
  },
  {
    id: 'sports_derby',
    title: 'Championship Derby Night',
    category: 'spicy',
    spicy: true,
    cooldown: 120,
    weight: 1.3,
    cond: sim => sim.state.spice !== 'serious' && sim.state.agents.length > 100,
    build: () => ({
      body: 'Tonight is the fierce civic derby between the Riverfront Greens and the Hilltop Golds. Fans are already chanting in the taverns!',
      options: [
        { id: 'festival', label: 'Sponsor a City-Wide Watch Festival', summary: 'Fireworks and cheering boost happiness & cohesion across town!', tags: ['+Festival', '+Fireworks'] },
        { id: 'guards', label: 'Deploy Extra Guards Around the Plaza', summary: 'Prevents post-match brawls; kills the party vibe slightly.', tags: ['+Safety', '-Vibe'] },
        { id: 'bet', label: 'Publicly Back the Underdogs!', summary: 'Huge charisma & fun buzz — unless they lose 0–5.', tags: ['+Viral', '50/50 Gamble'] },
      ],
    }),
    resolve: (sim, opt) => {
      if (opt === 'festival') {
        sim.state.culture.festivalDaysLeft = Math.max(sim.state.culture.festivalDaysLeft, 2);
        return 'Fireworks light up the valley as the whole city celebrates Derby Night!';
      }
      if (opt === 'guards') {
        return 'A peaceful 1–1 draw under watchful guard eyes. Zero overturned carts.';
      }
      if (sim.rng.chance(0.5)) {
        sim.state.gov.legitimacy = clamp(sim.state.gov.legitimacy + 0.06);
        pushSocialPost(sim, 'THE UNDERDOGS SCORED IN THE 90TH MINUTE!! GREATEST NIGHT IN CITY HISTORY!!', 'pos', 'derby');
        return 'MIRACLE WIN! The crowd lifts you onto their shoulders!';
      }
      sim.state.gov.legitimacy = clamp(sim.state.gov.legitimacy - 0.04);
      pushSocialPost(sim, 'Lost 0-5 after our leadership jinxed them on the front page. Resign immediately.', 'funny', 'derby');
      return 'Crushing 0–5 defeat. Half the town blames the "Capitol Curse."';
    },
  },
];

export function triggerDilemma(sim: Simulation, defId?: string): ActiveDilemma | null {
  const s = sim.state;
  s.dilemmaCooldowns ??= {};
  const spice = s.spice ?? 'standard';
  const pool = defId
    ? DILEMMA_DEFS.filter(d => d.id === defId)
    : DILEMMA_DEFS.filter(d => {
      if (spice === 'serious' && d.spicy) return false;
      if ((s.dilemmaCooldowns![d.id] ?? -9999) > s.day) return false;
      return d.cond(sim);
    });
  if (!pool.length) return null;
  const total = pool.reduce((t, d) => t + (d.spicy && spice === 'chaos' ? d.weight * 2.4 : d.weight), 0);
  let r = sim.rng.next() * total;
  let picked = pool[0];
  for (const d of pool) {
    r -= (d.spicy && spice === 'chaos' ? d.weight * 2.4 : d.weight);
    if (r <= 0) { picked = d; break; }
  }
  const built = picked.build(sim);
  const active: ActiveDilemma = {
    id: `${picked.id}-${s.day}`,
    defId: picked.id,
    title: picked.title,
    category: picked.category,
    body: built.body,
    day: s.day,
    options: built.options,
    targetPos: built.targetPos,
    spicy: picked.spicy,
  };
  s.activeDilemma = active;
  s.dilemmaCooldowns[picked.id] = s.day + (spice === 'chaos' ? Math.round(picked.cooldown * 0.55) : picked.cooldown);
  return active;
}

export function resolveDilemma(sim: Simulation, optionId: string): string | null {
  const s = sim.state;
  const active = s.activeDilemma;
  if (!active) return null;
  const def = DILEMMA_DEFS.find(d => d.id === active.defId);
  const opt = active.options.find(o => o.id === optionId) ?? active.options[0];
  const outcome = def ? def.resolve(sim, opt.id) : 'Decision enacted.';
  s.dilemmaHistory ??= [];
  s.dilemmaHistory.push({ day: s.day, title: active.title, choice: opt.label });
  if (s.dilemmaHistory.length > 40) s.dilemmaHistory.shift();
  s.activeDilemma = null;
  sim.log(`DECISION (${active.title}): ${outcome}`, 'politics', undefined, undefined);
  return outcome;
}

// ---------------------------------------------------------------- Viral Crazes

export function startCraze(sim: Simulation, id: string, name: string, kind: 'mania' | 'conspiracy' | 'sports' | 'cult') {
  const s = sim.state;
  s.craze = { id, name, kind, cases: 0, daysLeft: sim.rng.int(16, 30) };
  const seeds = s.agents.filter(a => a.age >= 18).slice(0, Math.max(4, Math.round(s.agents.length * 0.05)));
  for (const a of seeds) {
    a.crazeId = id;
    a.crazeUntil = s.day + s.craze.daysLeft;
    s.craze.cases++;
  }
  sim.log(`VIRAL CRAZE: "${name}" is sweeping through the taverns and streets!`, 'culture');
  pushSocialPost(sim, `Everybody in my block is obsessed with ${name}. Have we lost our minds?!`, 'funny', id);
}

function runCrazeDay(sim: Simulation) {
  const s = sim.state;
  const spice = s.spice ?? 'standard';
  if (s.craze) {
    s.craze.daysLeft--;
    // Spread along social graph!
    let activeCount = 0;
    for (const a of s.agents) {
      if ((a.crazeUntil ?? 0) > s.day) {
        activeCount++;
        if (sim.rng.chance(0.08) && a.friends.length) {
          const fr = sim.agent(sim.rng.pick(a.friends));
          if (fr && (fr.crazeUntil ?? 0) <= s.day) {
            fr.crazeId = s.craze.id;
            fr.crazeUntil = s.day + s.craze.daysLeft;
          }
        }
      }
    }
    s.craze.cases = activeCount;
    if (s.craze.daysLeft <= 0) {
      sim.log(`The "${s.craze.name}" craze has finally faded into folklore.`, 'culture');
      s.craze = null;
    }
    return;
  }

  // Spontaneous craze chance based on Spice Slider
  const chance = spice === 'chaos' ? 0.025 : spice === 'standard' ? 0.006 : 0;
  if (chance > 0 && sim.rng.chance(chance)) {
    const crazes: [string, string, 'mania' | 'conspiracy' | 'sports' | 'cult'][] = [
      ['birds_fake', 'Birds Aren\'t Real Panic', 'conspiracy'],
      ['tulip_mania', 'Blue Tulip Speculation', 'mania'],
      ['scarf_derby', 'Green vs. Gold Scarf Fever', 'sports'],
      ['comet_watchers', 'Great Comet Watchers', 'cult'],
    ];
    const [id, name, kind] = sim.rng.pick(crazes);
    startCraze(sim, id, name, kind);
  }
}

// ---------------------------------------------------------------- Absurd Law Daily Effects

function runAbsurdLawsDay(sim: Simulation) {
  const s = sim.state;
  const laws = s.policy.absurdLaws ?? [];
  if (!laws.length) return;
  if (laws.includes('beard_tax') && s.policy.allocation === 'market') {
    const bearded = s.agents.filter(a => a.sex === 'M' && a.age >= 20 && a.id % 3 === 0);
    for (const a of bearded) {
      const hh = sim.household(a.householdId);
      if (hh && hh.money >= 0.4) { hh.money -= 0.4; s.gov.treasury += 0.4; }
      if (a.beliefs.trad > 0.2) a.grievance = clamp(a.grievance + 0.004);
    }
  }
  if (laws.includes('four_day_week')) {
    for (const a of s.agents) {
      a.needs.rest = clamp(a.needs.rest + 0.03);
      a.happiness = clamp(a.happiness + 0.008);
    }
  }
  if (laws.includes('wealth_lottery') && s.day > 0 && s.day % 30 === 0 && s.policy.allocation === 'market') {
    const poor = [...s.households].sort((a, b) => a.money - b.money).slice(0, Math.max(5, Math.floor(s.households.length * 0.25)));
    const winnerHh = poor.length ? sim.rng.pick(poor) : null;
    const prize = Math.min(s.gov.treasury * 0.15, 220);
    if (winnerHh && prize > 20) {
      s.gov.treasury -= prize;
      winnerHh.money += prize;
      const wAgent = sim.agent(winnerHh.members[0]);
      if (wAgent) {
        sim.remember(wAgent, `Won ${Math.round(prize)} in the Grand Civic Lottery!`, 'lottery');
        sim.log(`LOTTERY JACKPOT: ${wAgent.name} won ${Math.round(prize)} ${s.gov.currencyName ?? 'Crowns'} in the Grand Civic Lottery!`, 'culture', wAgent.id);
        pushSocialPost(sim, `I JUST WON THE GRAND LOTTERY!! BUYING A MANOR AND RETIRING TOMORROW!! 🎉`, 'pos', 'lottery', wAgent);
      }
    }
  }
  if (laws.includes('leader_day') && s.day > 0 && s.day % 30 === 15) {
    s.culture.festivalDaysLeft = Math.max(s.culture.festivalDaysLeft, 1);
    const leader = sim.agent(s.gov.leaderId);
    sim.log(`HOLIDAY: Citizens celebrate "${leader ? `${leader.name} Appreciation Day` : 'Civic Pride Day'}" with parades!`, 'culture');
  }
}

// ---------------------------------------------------------------- Poligram / Town Wire Feed

export function pushSocialPost(
  sim: Simulation,
  text: string,
  sentiment: SocialPost['sentiment'],
  tag: string,
  specificAuthor?: Agent,
) {
  const s = sim.state;
  s.socialFeed ??= [];
  const adults = s.agents.filter(a => a.age >= 18);
  const author = specificAuthor ?? (adults.length ? sim.rng.pick(adults) : undefined);
  if (!author) return;
  const fac = sim.faction(author.factionId);
  const handle = '@' + author.name.toLowerCase().replace(/[^a-z]/g, '_').slice(0, 14) + (author.id % 99);
  const post: SocialPost = {
    id: sim.nextId(),
    day: s.day,
    hour: s.hour,
    authorId: author.id,
    handle,
    authorName: author.name,
    role: author.legendTag ?? author.job.replace('_', ' '),
    text,
    likes: sim.rng.int(3, Math.max(12, Math.round(s.agents.length * 0.16))),
    tag,
    factionColor: fac?.color,
    sentiment,
  };
  s.socialFeed.push(post);
  if (s.socialFeed.length > 60) s.socialFeed.splice(0, s.socialFeed.length - 60);
}

function generateAmbientSocialPost(sim: Simulation) {
  const s = sim.state;
  const spice = s.spice ?? 'standard';
  const adults = s.agents.filter(a => a.age >= 18);
  if (!adults.length) return;
  const a = sim.rng.pick(adults);
  const curr = s.gov.currencyName ?? 'Crowns';
  const city = s.gov.cityName ?? 'town';
  const leader = sim.agent(s.gov.leaderId);
  const st = s.stats.at(-1);

  if (a.goal === 'crank' && spice !== 'serious') {
    const lines = [
      `Whatever ${leader?.name ?? 'the council'} just did, I am officially AGAINST it.`,
      `Back in my day bread was 1 ${curr} and the skyline didn't block the clouds!`,
      `Mark my words: the ${s.gov.regimeName} won't last past autumn.`,
    ];
    pushSocialPost(sim, sim.rng.pick(lines), 'funny', 'crank', a);
    return;
  }

  if (s.market.prices.food > 3.2 && s.policy.allocation === 'market') {
    pushSocialPost(sim, `Bread is ${s.market.prices.food.toFixed(1)} ${curr} today! How is a ${a.job.replace('_', ' ')} supposed to eat?!`, 'angry', 'inflation', a);
  } else if (s.plan.queueHours > 1.8 && s.policy.allocation === 'planned') {
    pushSocialPost(sim, `Stood in the ration queue for ${s.plan.queueHours.toFixed(1)} hours today. Got two turnips and a pamphlet.`, spice === 'serious' ? 'neg' : 'funny', 'queues', a);
  } else if ((s.urban?.recentUpgrades.length ?? 0) > 0) {
    const top = s.urban!.skylineMaxFloors;
    pushSocialPost(sim, `Look at that new ${top}-story tower going up downtown! ${city} is unrecognizable.`, 'pos', 'skyline', a);
  } else if (s.factions.some(f => f.protestToday || f.strikeToday)) {
    pushSocialPost(sim, `The plaza is PACKED with picket signs right now. You can hear the chants from across the river!`, 'angry', 'protest', a);
  } else if (s.weather.kind === 'storm') {
    pushSocialPost(sim, `Lightning nearly rattled the roof off our street. Staying indoors tonight.`, 'neg', 'weather', a);
  } else if (s.culture.festivalDaysLeft > 0) {
    pushSocialPost(sim, `Fireworks over ${city} Plaza! Best festival we've had in years ✨`, 'pos', 'festival', a);
  } else if ((st?.incomeGini ?? 0) > 0.5 && a.classIdentity === 'working') {
    pushSocialPost(sim, `Elite manors gleaming on the hill while rents eat half my paycheck. Something's gotta give.`, 'angry', 'inequality', a);
  } else if (s.policy.taxRate > 0.48 && a.classIdentity === 'elite') {
    pushSocialPost(sim, `${Math.round(s.policy.taxRate * 100)}% tax rate?! My workshops are practically working for the treasury.`, 'neg', 'taxes', a);
  } else if (a.happiness > 0.75) {
    pushSocialPost(sim, `Honestly? Life in ${city} feels pretty good lately. Great coffee at the tavern.`, 'pos', 'life', a);
  } else {
    const msg = spice === 'serious'
      ? `Discussing the state of the ${s.gov.regimeName} with neighbors after shift.`
      : `Overheard two merchants arguing about ${s.policy.allocation === 'planned' ? 'quotas' : 'interest rates'} until the bartender kicked them out.`;
    pushSocialPost(sim, msg, 'funny', 'wire', a);
  }
}

export function runEventsDay(sim: Simulation) {
  const s = sim.state;
  runAbsurdLawsDay(sim);
  runCrazeDay(sim);

  // Generate 1-2 fresh Poligram / Town Wire citizen posts every ~2 days
  if (s.day % 2 === 0 || (s.socialFeed?.length ?? 0) < 4) {
    generateAmbientSocialPost(sim);
  }

  // Trigger interactive dilemmas periodically when none is open
  // (Auto-resolve after 20 days if left unanswered in headless/unattended runs)
  if (s.activeDilemma) {
    if (s.day - s.activeDilemma.day >= 18) {
      resolveDilemma(sim, s.activeDilemma.options[0].id);
    }
    return;
  }

  const spice = s.spice ?? 'standard';
  const rate = spice === 'chaos' ? 0.065 : spice === 'standard' ? 0.032 : 0.022;
  if (s.day > 6 && sim.rng.chance(rate)) {
    triggerDilemma(sim);
  }
}
