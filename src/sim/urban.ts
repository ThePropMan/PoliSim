import { clamp } from './rng';
import type { Simulation } from './simulation';
import type {
  Building, BuildingStyle, BuildingType, DistrictZoneRule, EraId, EraMode, RoadSegment, UrbanState, Vec2,
} from './types';
import { districtKeyOf } from './districts';
import { isWater } from './terrain';

const GRID_N = 24;
const GRID_HALF = 180;
const GRID_CELL = (GRID_HALF * 2) / GRID_N;

const ERA_ORDER: EraId[] = ['pastoral', 'industrial', 'modern', 'metropolis'];
const ERA_LABELS: Record<EraId, string> = {
  pastoral: 'Pastoral Era',
  industrial: 'Industrial Era',
  modern: 'Modern Era',
  metropolis: 'Glass Metropolis Era',
};

export function eraLabel(era: EraId): string {
  return ERA_LABELS[era] ?? era;
}

export function eraIndex(era: EraId): number {
  return ERA_ORDER.indexOf(era);
}

/** Determine maximum allowable building tier (1..5) for the current era & zoning. */
export function maxTierForEra(era: EraId): number {
  switch (era) {
    case 'pastoral': return 2;
    case 'industrial': return 3;
    case 'modern': return 4;
    case 'metropolis': return 5;
  }
}

export function createInitialUrban(eraMode: EraMode = 'dynamic', population = 400): UrbanState {
  const startEra: EraId = eraMode === 'dynamic'
    ? (population >= 2000 ? 'modern' : population >= 900 ? 'industrial' : 'pastoral')
    : eraMode;
  const startTech = startEra === 'metropolis' ? 86 : startEra === 'modern' ? 60 : startEra === 'industrial' ? 32 : 12;
  return {
    era: startEra,
    eraMode,
    techLevel: startTech,
    avgLandValue: 0.45,
    skylineMaxFloors: startEra === 'metropolis' ? 16 : startEra === 'modern' ? 8 : startEra === 'industrial' ? 5 : 2,
    upgradesCount: 0,
    gridSize: GRID_N,
    landValueGrid: new Array(GRID_N * GRID_N).fill(0.35),
    pollutionGrid: new Array(GRID_N * GRID_N).fill(0),
    roads: [],
    districtZoning: {},
    recentUpgrades: [],
  };
}

/** Pick architectural style based on regime, era, and building class. */
export function resolveBuildingStyle(sim: Simulation, b: Building): BuildingStyle {
  if (b.type === 'shanty') return 'slum';
  const s = sim.state;
  const p = s.policy;
  const era = s.urban?.era ?? 'pastoral';
  const tier = b.tier ?? 1;
  if (p.allocation === 'planned' || (p.ownership === 'state' && tier >= 3)) return 'brutalist';
  if ((p.greenRegulation ?? 0) > 0.65 || p.allocation === 'commons') return 'eco';
  if (p.governance === 'monarchy' || b.type === 'manor' || b.type === 'statue' || b.type === 'temple') {
    return tier >= 3 || b.type === 'manor' || b.type === 'statue' ? 'gilded' : 'classic';
  }
  if ((era === 'metropolis' || era === 'modern') && tier >= 4) return 'glass';
  return 'classic';
}

/** Height & floor specifications for a building at a given vertical tier (1..5). */
export function tierMetrics(type: BuildingType, tier: number): { h: number; floors: number; cap: number } {
  const t = clamp(Math.round(tier), 1, 5);
  if (type === 'shanty') return { h: 2.1, floors: 1, cap: 4 };
  if (type === 'house') {
    const table = [
      { h: 3.1, floors: 1, cap: 5 },
      { h: 5.8, floors: 3, cap: 9 },
      { h: 9.8, floors: 5, cap: 16 },
      { h: 16.5, floors: 10, cap: 28 },
      { h: 25.5, floors: 18, cap: 44 },
    ];
    return table[t - 1];
  }
  if (type === 'tenement') {
    const table = [
      { h: 6.4, floors: 3, cap: 12 },
      { h: 8.6, floors: 5, cap: 18 },
      { h: 13.0, floors: 8, cap: 26 },
      { h: 19.5, floors: 13, cap: 38 },
      { h: 28.0, floors: 20, cap: 54 },
    ];
    return table[t - 1];
  }
  if (type === 'manor') {
    const table = [
      { h: 4.8, floors: 2, cap: 7 },
      { h: 6.8, floors: 3, cap: 10 },
      { h: 10.5, floors: 5, cap: 14 },
      { h: 16.0, floors: 9, cap: 20 },
      { h: 23.0, floors: 15, cap: 28 },
    ];
    return table[t - 1];
  }
  if (type === 'bank' || type === 'market' || type === 'theater') {
    const table = [
      { h: 4.2, floors: 2, cap: 6 },
      { h: 7.2, floors: 4, cap: 9 },
      { h: 12.0, floors: 7, cap: 14 },
      { h: 20.0, floors: 14, cap: 20 },
      { h: 31.0, floors: 24, cap: 28 },
    ];
    return table[t - 1];
  }
  if (type === 'factory' || type === 'workshop' || type === 'warehouse') {
    const table = [
      { h: 4.5, floors: 2, cap: 8 },
      { h: 6.8, floors: 3, cap: 12 },
      { h: 10.2, floors: 5, cap: 18 },
      { h: 14.5, floors: 8, cap: 24 },
      { h: 20.0, floors: 12, cap: 32 },
    ];
    return table[t - 1];
  }
  if (type === 'townhall' || type === 'university' || type === 'clinic' || type === 'school' || type === 'temple') {
    const base = type === 'townhall' ? 8.2 : type === 'temple' ? 7.6 : 5.2;
    return { h: base + (t - 1) * 3.8, floors: 2 + (t - 1) * 3, cap: 6 + (t - 1) * 4 };
  }
  return { h: 4.0 + (t - 1) * 2.0, floors: t, cap: 6 + (t - 1) * 2 };
}

const UPGRADEABLE_TYPES = new Set<BuildingType>([
  'house', 'tenement', 'manor', 'bank', 'market', 'theater', 'workshop', 'factory', 'warehouse',
  'townhall', 'clinic', 'school', 'university', 'tavern', 'bakery', 'tailor_shop',
]);

export function gridIndexOf(pos: Vec2): number {
  const gx = clamp(Math.floor((pos.x + GRID_HALF) / GRID_CELL), 0, GRID_N - 1);
  const gz = clamp(Math.floor((pos.z + GRID_HALF) / GRID_CELL), 0, GRID_N - 1);
  return gz * GRID_N + gx;
}

export function landValueAt(urban: UrbanState | undefined, pos: Vec2): number {
  if (!urban || !urban.landValueGrid.length) return 0.4;
  return urban.landValueGrid[gridIndexOf(pos)] ?? 0.4;
}

export function pollutionAt(urban: UrbanState | undefined, pos: Vec2): number {
  if (!urban || !urban.pollutionGrid.length) return 0;
  return urban.pollutionGrid[gridIndexOf(pos)] ?? 0;
}

/** Seed initial realistic urban morphology (tiers, styles, roads, parks/transit for bigger cities). */
export function initUrbanWorld(sim: Simulation) {
  const s = sim.state;
  const eraMode = s.config.eraMode ?? 'dynamic';
  s.urban = createInitialUrban(eraMode, s.config.population);
  const era = s.urban.era;
  const maxT = maxTierForEra(era);

  // Add a civic park and transit hub for larger or modern settlements
  if (s.config.population >= 300 || era === 'modern' || era === 'metropolis') {
    const pCell = sim.takeFreeCell('park');
    if (pCell) sim.addBuilding('park', pCell, true);
  }
  if (s.config.population >= 600 || era === 'modern' || era === 'metropolis') {
    const tCell = sim.takeFreeCell('transit');
    if (tCell) sim.addBuilding('transit', tCell, true);
  }

  recomputeUrbanFields(sim);

  // Assign initial vertical tiers based on centrality, land value & starting era
  let maxFloors = 2;
  for (const b of s.buildings) {
    const dist = Math.hypot(b.pos.x, b.pos.z);
    const lv = landValueAt(s.urban, b.pos);
    b.landValue = lv;
    b.builtDay = 0;
    let tier = 1;
    if (UPGRADEABLE_TYPES.has(b.type)) {
      if (era === 'metropolis') {
        tier = dist < 28 ? Math.min(5, b.type === 'bank' || b.type === 'tenement' ? 5 : 4) : dist < 55 ? 3 : dist < 85 ? 2 : 1;
      } else if (era === 'modern') {
        tier = dist < 26 ? 4 : dist < 50 ? 3 : dist < 80 ? 2 : 1;
      } else if (era === 'industrial') {
        tier = dist < 28 ? 3 : dist < 55 ? 2 : 1;
      } else {
        tier = dist < 24 && (b.type === 'tenement' || b.type === 'townhall' || b.type === 'bank') ? 2 : 1;
      }
      // Subtle organic jitter so skylines have natural peaks rather than flat plateaus
      if (tier >= 2 && sim.rng.chance(0.28)) tier = Math.max(1, tier - 1);
      if (lv > 0.72 && tier < maxT && sim.rng.chance(0.35)) tier++;
    }
    b.tier = tier;
    if (UPGRADEABLE_TYPES.has(b.type) && tier > 1) {
      const m = tierMetrics(b.type, tier);
      b.size.h = m.h;
      b.floors = m.floors;
      if (b.type === 'house' || b.type === 'tenement' || b.type === 'manor') {
        b.capacity = Math.max(b.capacity, m.cap);
      }
    } else {
      b.floors = Math.max(1, Math.round(b.size.h / 2.6));
    }
    b.style = resolveBuildingStyle(sim, b);
    if ((b.floors ?? 1) > maxFloors) maxFloors = b.floors ?? 1;
  }
  s.urban.skylineMaxFloors = maxFloors;
  rebuildRoads(sim);
}

/** Recompute the 24×24 land-value and pollution spatial fields from current buildings & terrain. */
export function recomputeUrbanFields(sim: Simulation) {
  const s = sim.state;
  if (!s.urban) s.urban = createInitialUrban(s.config.eraMode ?? 'dynamic', s.agents.length);
  const u = s.urban;
  const lv = u.landValueGrid;
  const pol = u.pollutionGrid;
  lv.fill(0.18);
  pol.fill(0);

  const greenCut = 1 - (s.policy.greenRegulation ?? 0.2) * 0.55;
  const crimeDrag = Math.min(0.28, (s.counters.crimes / Math.max(20, s.agents.length)) * 8);

  // Accumulate building influences
  const anchors: { x: number; z: number; lv: number; pol: number; rad: number }[] = [];
  for (const b of s.buildings) {
    if (!b.complete) continue;
    const t = b.tier ?? 1;
    if (b.type === 'plaza' || b.type === 'townhall' || b.type === 'market' || b.type === 'bank' || b.type === 'transit') {
      anchors.push({ x: b.pos.x, z: b.pos.z, lv: 0.26 + t * 0.06, pol: 0, rad: 46 + t * 6 });
    } else if (b.type === 'park' || b.type === 'theater' || b.type === 'university' || b.type === 'monument' || b.type === 'statue' || b.type === 'clinic') {
      anchors.push({ x: b.pos.x, z: b.pos.z, lv: 0.22 + t * 0.04, pol: -0.08, rad: 38 });
    } else if (b.type === 'factory' || b.type === 'mine' || b.type === 'smithy') {
      anchors.push({ x: b.pos.x, z: b.pos.z, lv: -0.14, pol: (0.28 + t * 0.08) * greenCut, rad: 36 });
    } else if (b.type === 'prison' || b.type === 'shanty') {
      anchors.push({ x: b.pos.x, z: b.pos.z, lv: -0.16, pol: 0.04, rad: 28 });
    } else if (b.type === 'manor') {
      anchors.push({ x: b.pos.x, z: b.pos.z, lv: 0.14, pol: 0, rad: 26 });
    }
  }

  let lvSum = 0;
  let lvCount = 0;
  for (let gz = 0; gz < GRID_N; gz++) {
    const wz = (gz + 0.5) * GRID_CELL - GRID_HALF;
    for (let gx = 0; gx < GRID_N; gx++) {
      const wx = (gx + 0.5) * GRID_CELL - GRID_HALF;
      const idx = gz * GRID_N + gx;
      const dist = Math.hypot(wx, wz);
      let v = 0.22 + Math.max(0, 1 - dist / 145) * 0.34 - crimeDrag;
      let p = 0;
      for (let k = 0; k < anchors.length; k++) {
        const a = anchors[k];
        const d = Math.hypot(wx - a.x, wz - a.z);
        if (d < a.rad) {
          const f = 1 - d / a.rad;
          v += a.lv * f;
          p += a.pol * f;
        }
      }
      // Riverfront bonus
      if (s.terrain.river && s.terrain.river.length > 1) {
        for (let r = 0; r < s.terrain.river.length; r += 4) {
          const rp = s.terrain.river[r];
          const d = Math.hypot(wx - rp.x, wz - rp.z);
          if (d > 6 && d < 26) { v += 0.12 * (1 - (d - 6) / 20); break; }
        }
      }
      p = clamp(p, 0, 1);
      v = clamp(v - p * 0.32, 0.05, 1.0);
      lv[idx] = v;
      pol[idx] = p;
      if (dist < 110) { lvSum += v; lvCount++; }
    }
  }
  u.avgLandValue = lvCount ? lvSum / lvCount : 0.4;
  for (const b of s.buildings) b.landValue = lv[gridIndexOf(b.pos)];
}

/** Build a clean, realistic urban road graph connecting blocks, civic hub, and river bridges. */
export function rebuildRoads(sim: Simulation) {
  const s = sim.state;
  if (!s.urban) return;
  const u = s.urban;
  const roads: RoadSegment[] = [];
  const seen = new Set<string>();
  const eraIdx = eraIndex(u.era);

  const addSeg = (x1: number, z1: number, x2: number, z2: number, tier: 1 | 2 | 3 | 4) => {
    const ax = Math.round(x1 * 2) / 2, az = Math.round(z1 * 2) / 2;
    const bx = Math.round(x2 * 2) / 2, bz = Math.round(z2 * 2) / 2;
    if (ax === bx && az === bz) return;
    const k = ax < bx || (ax === bx && az < bz) ? `${ax},${az}|${bx},${bz}` : `${bx},${bz}|${ax},${az}`;
    if (seen.has(k)) return;
    seen.add(k);
    roads.push({ x1: ax, z1: az, x2: bx, z2: bz, tier });
  };

  // Determine road tier from era + local land value
  const tierFor = (x: number, z: number, arterial = false): 1 | 2 | 3 | 4 => {
    const lv = landValueAt(u, { x, z });
    const base = eraIdx === 0 ? 1 : eraIdx === 1 ? 2 : eraIdx === 2 ? 3 : 4;
    if (arterial) return clamp(base, 2, 4) as 1 | 2 | 3 | 4;
    if (lv > 0.72) return clamp(base, 2, 4) as 1 | 2 | 3 | 4;
    if (lv > 0.45) return clamp(Math.min(base, 3), 1, 3) as 1 | 2 | 3 | 4;
    return clamp(Math.min(base, 2), 1, 2) as 1 | 2 | 3 | 4;
  };

  // Connect nearby buildings that sit on orthogonal grid neighbors (creating clean urban blocks)
  const bMap = new Map<string, Building>();
  for (const b of s.buildings) {
    if (b.type === 'farm' || b.type === 'lumber_camp' || b.type === 'mine') continue;
    bMap.set(`${Math.round(b.pos.x / 9.5)},${Math.round(b.pos.z / 9.5)}`, b);
  }
  for (const [key, b] of bMap) {
    const [gx, gz] = key.split(',').map(Number);
    // Offset streets cleanly between building lots (+4.75 half-cell)
    const sx = b.pos.x + 4.75, sz = b.pos.z + 4.75;
    if (bMap.has(`${gx + 1},${gz}`)) {
      const arterial = Math.abs(gz) <= 1;
      addSeg(b.pos.x - 4.75, sz, b.pos.x + 4.75, sz, tierFor(b.pos.x, sz, arterial));
    }
    if (bMap.has(`${gx},${gz + 1}`)) {
      const arterial = Math.abs(gx) <= 1;
      addSeg(sx, b.pos.z - 4.75, sx, b.pos.z + 4.75, tierFor(sx, b.pos.z, arterial));
    }
  }

  // Main cardinal avenues through the civic center out to bridges/edges
  const maxR = Math.min(130, Math.max(48, Math.sqrt(s.buildings.length) * 9));
  const step = 19;
  for (let d = -maxR; d < maxR; d += step) {
    const next = Math.min(maxR, d + step);
    const mx = (d + next) * 0.5;
    if (!isWater(s.terrain, { x: mx, z: 4.75 })) addSeg(d, 4.75, next, 4.75, tierFor(mx, 4.75, true));
    if (!isWater(s.terrain, { x: 4.75, z: mx })) addSeg(4.75, d, 4.75, next, tierFor(4.75, mx, true));
  }

  // Connect river bridges to the plaza
  for (const br of s.terrain.bridges ?? []) {
    addSeg(4.75, 4.75, br.x, br.z, tierFor(br.x, br.z, true));
  }

  u.roads = roads;
}

/** Daily urban tick: advance tech/era, refresh land values, trigger vertical upgrades & slums. */
export function runUrbanDay(sim: Simulation) {
  const s = sim.state;
  if (!s.urban) initUrbanWorld(sim);
  const u = s.urban!;

  // 1. Tech & Era Progression
  const pop = Math.max(1, s.agents.length);
  const avgEdu = s.agents.reduce((t, a) => t + a.education, 0) / pop;
  const scholars = s.agents.filter(a => a.job === 'scholar' || a.job === 'teacher').length;
  const factories = sim.buildingsOf('factory').length + sim.buildingsOf('workshop').length;
  const uniBonus = sim.buildingsOf('university').length * 0.04;
  const techGain = 0.035 + avgEdu * 0.06 + Math.min(0.08, (scholars / pop) * 0.8) + Math.min(0.05, factories * 0.008) + uniBonus;
  u.techLevel = clamp(u.techLevel + techGain, 0, 100);

  if (u.eraMode === 'dynamic') {
    let nextEra: EraId = u.era;
    if (u.era === 'pastoral' && (u.techLevel >= 26 || (s.day >= 60 && pop >= 350))) nextEra = 'industrial';
    else if (u.era === 'industrial' && (u.techLevel >= 52 || (s.day >= 180 && pop >= 500))) nextEra = 'modern';
    else if (u.era === 'modern' && (u.techLevel >= 76 || (s.day >= 360 && pop >= 750))) nextEra = 'metropolis';
    if (nextEra !== u.era) {
      u.era = nextEra;
      sim.log(`A new chapter begins: the city enters the ${ERA_LABELS[nextEra]}! Taller architecture & new transit unlock.`, 'culture');
      rebuildRoads(sim);
    }
  } else {
    u.era = u.eraMode;
  }

  // Expire recent upgrade markers
  u.recentUpgrades = u.recentUpgrades.filter(r => s.day - r.day <= 10);

  // 2. Refresh land value & road network periodically (every 5 days)
  if (s.day % 5 === 0) {
    recomputeUrbanFields(sim);
    if (s.day % 15 === 0) rebuildRoads(sim);
  }

  // 3. Vertical Redevelopment / Densification Engine (runs every 3 days)
  if (s.day % 3 === 0) {
    evaluateVerticalUpgrades(sim);
    evaluateInformalSettlements(sim);
  }

  // Track tallest skyline building
  let maxF = 1;
  for (const b of s.buildings) if (b.complete && (b.floors ?? 1) > maxF) maxF = b.floors ?? 1;
  u.skylineMaxFloors = maxF;
}

function evaluateVerticalUpgrades(sim: Simulation) {
  const s = sim.state;
  const u = s.urban!;
  const p = s.policy;
  const maxEraTier = maxTierForEra(u.era);
  const zoning = p.zoningFreedom ?? 0.6;

  // Compute housing pressure & overall economic prosperity
  const homes = s.buildings.filter(b => b.complete && (b.type === 'house' || b.type === 'tenement' || b.type === 'manor' || b.type === 'shanty'));
  const totalCap = homes.reduce((t, b) => t + b.capacity, 0);
  const housingLoad = s.agents.length / Math.max(1, totalCap);
  const boom = (s.market.avgWage > 4.2 ? 0.15 : 0) + (s.agents.length > 350 ? 0.12 : 0);

  let upgradedThisPass = 0;
  const maxPerPass = s.agents.length > 1000 ? 3 : 1;

  // Score candidate buildings for upward redevelopment
  const candidates: { b: Building; score: number; nextTier: number }[] = [];
  for (const b of s.buildings) {
    if (!b.complete || !UPGRADEABLE_TYPES.has(b.type)) continue;
    const curTier = b.tier ?? 1;
    const dKey = districtKeyOf(b.pos);
    const zoneRule: DistrictZoneRule = u.districtZoning[dKey] ?? 'auto';
    if (zoneRule === 'park') continue;
    const zoneCap = zoneRule === 'low' ? 2 : zoneRule === 'mixed' ? 3 : zoneRule === 'high' ? 5 : Math.max(2, Math.round(2 + zoning * 3));
    const capTier = Math.min(maxEraTier, zoneCap);
    if (curTier >= capTier) continue;

    const lv = b.landValue ?? landValueAt(u, b.pos);
    const dist = Math.hypot(b.pos.x, b.pos.z);
    const coreBonus = Math.max(0, 1 - dist / 68) * 0.42;
    const isHome = b.type === 'house' || b.type === 'tenement' || b.type === 'manor';
    const occ = isHome
      ? b.residents.reduce((t, id) => t + (sim.household(id)?.members.length ?? 0), 0) / Math.max(1, b.capacity)
      : b.workers.length / Math.max(1, b.capacity);

    // Threshold rises sharply per tier AND distance so skyscrapers cluster in dense downtown cores
    // while outer neighborhoods remain charming cottages & low-rises!
    const distPenalty = Math.max(0, (dist - 34) / 75) * 0.35;
    const threshold = 0.44 + (curTier - 1) * 0.22 + distPenalty;
    const pressure = lv * 0.56 + coreBonus + (isHome ? housingLoad * 0.28 : boom) + occ * 0.14 + (zoneRule === 'high' ? 0.24 : 0);
    b.redevPressure = clamp(pressure / Math.max(0.2, threshold + 0.25), 0, 1);

    if (pressure > threshold && sim.rng.chance(0.42)) {
      candidates.push({ b, score: pressure - threshold + sim.rng.next() * 0.08, nextTier: curTier + 1 });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  for (const c of candidates) {
    if (upgradedThisPass >= maxPerPass) break;
    const { b, nextTier } = c;
    // Upgrade funding preserves strict money conservation!
    const cost = 45 * nextTier;
    const builders = s.agents.filter(a => a.job === 'builder' && a.jailedUntil <= s.day);
    const recipient = builders.length ? sim.rng.pick(builders) : null;
    const recHh = recipient ? sim.household(recipient.householdId) : null;

    if (p.allocation === 'commons') {
      const rawNeed = 8 * nextTier;
      if (s.store.raw < rawNeed) continue;
      s.store.raw -= rawNeed;
    } else if (p.ownership === 'private' && p.allocation === 'market') {
      const owner = sim.household(b.ownerHouseholdId);
      const funder = owner && owner.money > cost * 1.35
        ? owner
        : s.households.filter(h => h.money > cost * 1.8).sort((a, x) => x.money - a.money)[0];
      if (!funder) continue;
      funder.money -= cost;
      if (recHh) { recHh.money += cost; recHh.income += cost; }
      else s.gov.treasury += cost;
      if (b.ownerHouseholdId == null) b.ownerHouseholdId = funder.id;
    } else {
      if (s.gov.treasury < cost * 1.4) continue;
      s.gov.treasury -= cost;
      if (recHh) { recHh.money += cost; recHh.income += cost; }
      else s.gov.treasury += cost; // no money leak
    }

    // Apply vertical upgrade!
    const m = tierMetrics(b.type, nextTier);
    b.tier = nextTier;
    b.floors = m.floors;
    b.size.h = m.h;
    b.capacity = Math.max(b.capacity, m.cap);
    b.condition = 1.0;
    b.style = resolveBuildingStyle(sim, b);
    u.upgradesCount++;
    u.recentUpgrades.push({ buildingId: b.id, day: s.day, newTier: nextTier, x: b.pos.x, z: b.pos.z });

    // Gentrification & NIMBY/YIMBY micro-reaction
    if (nextTier >= 3 && (b.type === 'house' || b.type === 'tenement') && p.ownership === 'private') {
      for (const hid of b.residents) {
        const hh = sim.household(hid);
        if (hh && hh.money < 45) {
          for (const aid of hh.members) {
            const ag = sim.agent(aid);
            if (ag && ag.age >= 18) {
              ag.grievance = clamp(ag.grievance + 0.05);
              sim.remember(ag, `My block was redeveloped into a ${m.floors}-story tower.`);
            }
          }
        }
      }
    }

    if (nextTier >= 4) {
      const label = nextTier === 5 ? `${m.floors}-story skyscraper` : `${m.floors}-story high-rise`;
      sim.log(`SKYLINE: A ${b.type.replace('_', ' ')} was redeveloped into a gleaming ${label}!`, 'economy', undefined, undefined);
    }
    upgradedThisPass++;
  }
}

/** When homelessness spikes, informal shanties appear on low-value outskirts (and clear when housing recovers). */
function evaluateInformalSettlements(sim: Simulation) {
  const s = sim.state;
  const homeless = s.households.filter(h => h.homeId == null);
  const shanties = s.buildings.filter(b => b.type === 'shanty');
  if (homeless.length >= 4 && shanties.length < Math.min(8, Math.ceil(s.agents.length / 80))) {
    const pos = sim.takeFreeCell('shanty');
    if (pos) {
      const sh = sim.addBuilding('shanty', pos, true);
      sh.tier = 1;
      sh.floors = 1;
      sh.style = 'slum';
      sh.ownerKind = 'collective';
      sh.ownerHouseholdId = null;
      sim.moveIn(homeless[0], sh);
      if (shanties.length === 0) {
        sim.log('HOUSING CRISIS: Displaced families erected an informal shantytown on the city outskirts.', 'unrest');
      }
    }
  } else if (homeless.length === 0 && shanties.length > 0 && s.day % 15 === 0) {
    // Rehouse shanty families into formal housing when spare capacity exists
    const formal = s.buildings.find(b =>
      b.complete && (b.type === 'house' || b.type === 'tenement') &&
      b.residents.reduce((t, id) => t + (sim.household(id)?.members.length ?? 0), 0) + 4 <= b.capacity,
    );
    if (formal) {
      const sh = shanties[0];
      for (const hid of [...sh.residents]) {
        const hh = sim.household(hid);
        if (hh) sim.moveIn(hh, formal);
      }
      if (sh.residents.length === 0) {
        const idx = s.buildings.indexOf(sh);
        if (idx >= 0) s.buildings.splice(idx, 1);
        sim.buildingMap.delete(sh.id);
        sim.invalidateBuildings();
      }
    }
  }
}

/** Architect / Sandbox / Candidate tool: place a civic landmark, park, transit hub, or Giant Ego Statue! */
export function placeLandmark(
  sim: Simulation,
  type: 'park' | 'monument' | 'statue' | 'transit',
  pos?: Vec2,
  opts?: { customName?: string; statueScale?: number; free?: boolean },
): Building | null {
  const s = sim.state;
  const spot = pos && !isWater(s.terrain, pos) ? pos : sim.takeFreeCell(type);
  if (!spot) return null;
  const cost = type === 'statue' ? 120 * (opts?.statueScale ?? 1) : type === 'transit' ? 140 : 75;
  if (!opts?.free && s.policy.allocation !== 'commons') {
    if (s.gov.treasury < cost) return null;
    s.gov.treasury -= cost;
    // Pay builders/public works so money stays conserved
    const workers = s.agents.filter(a => a.age >= 18).slice(0, 10);
    if (workers.length) {
      const share = cost / workers.length;
      for (const w of workers) {
        const hh = sim.household(w.householdId);
        if (hh) { hh.money += share; hh.income += share; }
      }
    } else s.gov.treasury += cost;
  }
  const b = sim.addBuilding(type, spot, true);
  b.tier = type === 'statue' ? Math.round(opts?.statueScale ?? 2) : 2;
  b.floors = type === 'statue' ? Math.round(3 * (opts?.statueScale ?? 1.5)) : 1;
  b.statueScale = opts?.statueScale ?? 1.5;
  b.customName = opts?.customName;
  b.style = resolveBuildingStyle(sim, b);
  if (type === 'statue') {
    b.size.h = 6.5 * (b.statueScale ?? 1.5);
    const leader = sim.agent(s.gov.leaderId);
    const nm = opts?.customName || (leader ? `Colossus of ${leader.name}` : 'Monument to the Regime');
    b.customName = nm;
    sim.log(`MONUMENT: "${nm}" (${Math.round(b.size.h * 2)}m tall) has been unveiled in the city!`, 'culture', leader?.id);
    if (s.candidate) s.candidate.statuesBuilt++;
  } else {
    sim.log(`URBAN WORKS: A new ${type.replace('_', ' ')} opened, boosting nearby land values.`, 'economy');
  }
  recomputeUrbanFields(sim);
  rebuildRoads(sim);
  return b;
}

/** Set zoning rule for a district (NIMBY low-rise vs YIMBY high-rise vs Park preserve). */
export function setDistrictZoning(sim: Simulation, districtKey: number, rule: DistrictZoneRule) {
  if (!sim.state.urban) return;
  sim.state.urban.districtZoning[districtKey] = rule;
  sim.log(`ZONING: District #${districtKey} rezoned to "${rule.toUpperCase()}".`, 'politics');
}
