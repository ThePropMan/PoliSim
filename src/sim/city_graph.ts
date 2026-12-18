import type { Simulation } from './simulation';
import type { BuildingType, ParcelSlot, RoadSegment, StreetNode, Vec2 } from './types';
import { distToPolyline, isWater, siteQuality, terrainAt } from './terrain';

/**
 * PoliSim Ground-Up Spatial City Engine:
 * - Planar street & avenue hierarchy (Grand Capitol Boulevard, arterials, local streets, quays, bridges)
 * - Functional land-use districts (Civic Heart, CBD, Waterfront, Residential Rings, Industrial Belt, Rural Hinterland)
 * - Street-facing oriented parcels (facing angle toward the road) + outward street expansion
 * - Connected StreetNode graph for real sidewalk & vehicle routing (zero segment teleporting)
 */

const BLOCK_STEP = 26; // 26m block-center spacing: 4-5m streets + 21m interior blocks!

export function generatePlanarCity(
  sim: Simulation,
  civic: BuildingType[],
  innerTypes: BuildingType[],
  outerTypes: BuildingType[],
  reserveHouses: number,
) {
  const s = sim.state;
  const rng = sim.rng;
  const t = s.terrain;
  const river = t.river ?? [];

  // Choose an industrial sector angle away from the central plaza
  const indAngle = rng.range(0, Math.PI * 2);
  const indDirX = Math.cos(indAngle);
  const indDirZ = Math.sin(indAngle);

  // Determine how many blocks radius we need based on total urban buildings
  const urbanTotal = civic.length + innerTypes.length + reserveHouses;
  const parcelsPerBlock = 6; // 6 well-spaced street-facing parcels per 26x26m block
  const blocksNeeded = Math.max(9, Math.ceil((urbanTotal + 8) / parcelsPerBlock));
  const halfBlocks = Math.min(5, Math.max(2, Math.ceil(Math.sqrt(blocksNeeded) / 2)));

  // 1. Build Planar Street Nodes & Segments
  const nodes: StreetNode[] = [];
  const nodeMap = new Map<string, number>();
  const roads: RoadSegment[] = [];
  const roadKeys = new Set<string>();

  const getNode = (x: number, z: number): number => {
    const rx = Math.round(x * 2) / 2;
    const rz = Math.round(z * 2) / 2;
    const k = `${rx},${rz}`;
    const existing = nodeMap.get(k);
    if (existing != null) return existing;
    const id = nodes.length;
    nodes.push({ id, x: rx, z: rz, neighbors: [] });
    nodeMap.set(k, id);
    return id;
  };

  const addRoad = (x1: number, z1: number, x2: number, z2: number, tier: 1 | 2 | 3 | 4, kind: RoadSegment['kind']) => {
    const ax = Math.round(x1 * 2) / 2, az = Math.round(z1 * 2) / 2;
    const bx = Math.round(x2 * 2) / 2, bz = Math.round(z2 * 2) / 2;
    if (Math.hypot(bx - ax, bz - az) < 1) return;
    const mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
    // Do not draw streets through water (bridges handle crossings explicitly)
    if (isWater(t, { x: mx, z: mz }) && kind !== 'quay') return;
    const k = ax < bx || (ax === bx && az < bz) ? `${ax},${az}|${bx},${bz}` : `${bx},${bz}|${ax},${az}`;
    if (roadKeys.has(k)) return;
    roadKeys.add(k);
    const n1 = getNode(ax, az);
    const n2 = getNode(bx, bz);
    if (!nodes[n1].neighbors.includes(n2)) nodes[n1].neighbors.push(n2);
    if (!nodes[n2].neighbors.includes(n1)) nodes[n2].neighbors.push(n1);
    roads.push({ x1: ax, z1: az, x2: bx, z2: bz, tier, kind, n1, n2 });
  };

  // Grid intersections sit at (ix * BLOCK_STEP, iz * BLOCK_STEP)
  // Central block (-13..+13, -13..+13) is the Grand Capitol Plaza & Town Hall!
  for (let iz = -halfBlocks; iz <= halfBlocks; iz++) {
    for (let ix = -halfBlocks; ix <= halfBlocks; ix++) {
      const x = ix * BLOCK_STEP;
      const z = iz * BLOCK_STEP;
      // Organic slight curvature on outer intersections while keeping downtown crisp
      const distB = Math.hypot(ix, iz);
      if (distB > halfBlocks + 0.6) continue;

      if (ix < halfBlocks && Math.hypot(ix + 0.5, iz) <= halfBlocks + 0.5) {
        const isBlvd = iz === 0;
        const isArt = Math.abs(iz) === 1 || Math.abs(ix) <= 1;
        addRoad(x, z, (ix + 1) * BLOCK_STEP, z, isBlvd ? 4 : isArt ? 3 : 2, isBlvd ? 'boulevard' : isArt ? 'arterial' : 'street');
      }
      if (iz < halfBlocks && Math.hypot(ix, iz + 0.5) <= halfBlocks + 0.5) {
        const isBlvd = ix === 0;
        const isArt = Math.abs(ix) === 1 || Math.abs(iz) <= 1;
        addRoad(x, z, x, (iz + 1) * BLOCK_STEP, isBlvd ? 4 : isArt ? 3 : 2, isBlvd ? 'boulevard' : isArt ? 'arterial' : 'street');
      }
    }
  }

  // Connect river bridges cleanly to nearest street nodes on both banks
  for (const br of t.bridges ?? []) {
    // Find river tangent to orient bridge approach
    let ni = 0, nd = Infinity;
    for (let i = 0; i < river.length; i++) {
      const d = Math.hypot(river[i].x - br.x, river[i].z - br.z);
      if (d < nd) { nd = d; ni = i; }
    }
    const a = river[Math.max(0, ni - 1)], b = river[Math.min(river.length - 1, ni + 1)];
    const tx = b.x - a.x, tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len, nz = tx / len; // normal across river
    const bankA = { x: br.x + nx * 13, z: br.z + nz * 13 };
    const bankB = { x: br.x - nx * 13, z: br.z - nz * 13 };
    // Bridge span itself
    const idA = getNode(bankA.x, bankA.z);
    const idB = getNode(bankB.x, bankB.z);
    nodes[idA].neighbors.push(idB);
    nodes[idB].neighbors.push(idA);
    roads.push({ x1: bankA.x, z1: bankA.z, x2: bankB.x, z2: bankB.z, tier: 3, kind: 'arterial', n1: idA, n2: idB });

    // Connect both bridgeheads to the nearest existing street node
    for (const bank of [bankA, bankB]) {
      let best: StreetNode | null = null;
      let bestD = Infinity;
      for (const ndNode of nodes) {
        if (ndNode.x === Math.round(bank.x * 2) / 2 && ndNode.z === Math.round(bank.z * 2) / 2) continue;
        const d = Math.hypot(ndNode.x - bank.x, ndNode.z - bank.z);
        if (d < bestD) { bestD = d; best = ndNode; }
      }
      if (best && bestD < 52) addRoad(bank.x, bank.z, best.x, best.z, 2, 'arterial');
    }
  }

  // 2. Generate Street-Facing Parcels inside each urban block
  const parcels: ParcelSlot[] = [];
  for (let bz = -halfBlocks; bz < halfBlocks; bz++) {
    for (let bx = -halfBlocks; bx < halfBlocks; bx++) {
      const cx = (bx + 0.5) * BLOCK_STEP;
      const cz = (bz + 0.5) * BLOCK_STEP;
      const dist = Math.hypot(cx, cz);
      if (dist > halfBlocks * BLOCK_STEP * 0.92) continue;
      // Reserve central-most plaza block (bx=0, bz=0 or -1) for Town Hall & Plaza
      if (bx === 0 && bz === 0) continue;

      const nearRiver = river.length > 1 && distToPolyline({ x: cx, z: cz }, river) < 28;
      const dotInd = (cx * indDirX + cz * indDirZ) / Math.max(1, dist);
      let zone: ParcelSlot['zone'] = 'residential';
      if (dist < 38) zone = 'cbd';
      else if (nearRiver && dist > 30) zone = 'waterfront';
      else if (dist > 40 && dotInd > 0.45) zone = 'industrial';

      // 4 to 6 street-facing lots per block (facing outward to the 4 bounding streets!)
      const offsets: { dx: number; dz: number; facing: number }[] = [
        { dx: -6.2, dz: -7.4, facing: Math.PI },
        { dx: 6.2, dz: -7.4, facing: Math.PI },
        { dx: -6.2, dz: 7.4, facing: 0 },
        { dx: 6.2, dz: 7.4, facing: 0 },
        { dx: -7.6, dz: 0, facing: -Math.PI / 2 },
        { dx: 7.6, dz: 0, facing: Math.PI / 2 },
      ];
      for (const o of offsets) {
        const px = cx + o.dx, pz = cz + o.dz;
        if (isWater(t, { x: px, z: pz })) continue;
        if (river.length > 1 && distToPolyline({ x: px, z: pz }, river) < 11.5) continue;
        parcels.push({ x: px, z: pz, facing: o.facing, zone, used: false });
      }
    }
  }

  // 3. Place Civic Core around the Grand Capitol Plaza (0, 0)
  const takeParcel = (prefZones: ParcelSlot['zone'][], preferNear = true): ParcelSlot | null => {
    let best: ParcelSlot | null = null;
    let bestScore = -Infinity;
    for (const p of parcels) {
      if (p.used) continue;
      const zIdx = prefZones.indexOf(p.zone);
      const zoneScore = zIdx >= 0 ? (prefZones.length - zIdx) * 40 : 0;
      const dist = Math.hypot(p.x, p.z);
      const distScore = preferNear ? -dist * 0.6 : dist * 0.25;
      const score = zoneScore + distScore + rng.next() * 3;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    if (best) best.used = true;
    return best;
  };

  // Grand Plaza & Capitol Town Hall at the heart of the city
  const plaza = sim.addBuilding('plaza', { x: 13, z: 13 }, true);
  plaza.facing = 0;
  plaza.districtZone = 'civic';

  const th = sim.addBuilding('townhall', { x: 13, z: 22.5 }, true);
  th.facing = Math.PI;
  th.districtZone = 'civic';

  for (const ct of civic) {
    if (ct === 'plaza' || ct === 'townhall') continue;
    const isWf = ct === 'warehouse' || ct === 'yard';
    const isCbd = ct === 'market' || ct === 'bank' || ct === 'theater' || ct === 'tavern' || ct === 'bakery' || ct === 'tailor_shop';
    const isInd = ct === 'smithy';
    const p = isWf
      ? takeParcel(['waterfront', 'industrial', 'cbd'], true)
      : isInd
        ? takeParcel(['industrial', 'waterfront', 'residential'], true)
        : isCbd
          ? takeParcel(['cbd', 'waterfront', 'civic'], true)
          : takeParcel(['cbd', 'residential'], true);
    if (!p) continue;
    const b = sim.addBuilding(ct, { x: p.x, z: p.z }, true);
    b.facing = p.facing;
    b.districtZone = isWf ? 'waterfront' : isInd ? 'industrial' : isCbd ? 'cbd' : 'civic';
  }

  // 4. Place Functional Urban Buildings (Industrial, Commercial, Residential) into matching zones!
  for (const it of innerTypes) {
    let p: ParcelSlot | null = null;
    let zoneTag: ParcelSlot['zone'] = 'residential';
    if (it === 'factory' || it === 'workshop' || it === 'smithy') {
      p = takeParcel(['industrial', 'waterfront', 'residential'], false);
      zoneTag = 'industrial';
    } else if (it === 'bakery' || it === 'tailor_shop') {
      p = takeParcel(['cbd', 'residential'], true);
      zoneTag = 'cbd';
    } else if (it === 'tenement') {
      p = takeParcel(['cbd', 'waterfront', 'residential'], true);
      zoneTag = 'residential';
    } else if (it === 'manor') {
      p = takeParcel(['residential', 'waterfront'], false);
      zoneTag = 'residential';
    } else {
      p = takeParcel(['residential', 'cbd', 'waterfront'], true);
      zoneTag = 'residential';
    }
    if (!p) {
      // Expand outward if parcel pool ran tight
      const fallback = sim.takeFreeCell(it);
      const b = sim.addBuilding(it, fallback, true);
      b.facing = Math.atan2(-fallback.x, -fallback.z);
      b.districtZone = zoneTag;
      continue;
    }
    const b = sim.addBuilding(it, { x: p.x, z: p.z }, true);
    b.facing = p.facing;
    b.districtZone = zoneTag;
  }

  // 5. Place Rural Hinterland (Farms spaced out as multi-acre fields, Mines on ore, Lumber in woods)
  const urbanRadius = halfBlocks * BLOCK_STEP + 24;
  const ruralMin = urbanRadius;
  const ruralMax = 215;

  const pickRuralSpot = (type: BuildingType): Vec2 => {
    let best: Vec2 | null = null;
    let bestQ = -Infinity;
    for (let k = 0; k < 140; k++) {
      const ang = rng.range(0, Math.PI * 2);
      const rad = rng.range(ruralMin, ruralMax);
      const cand = { x: Math.round(Math.cos(ang) * rad), z: Math.round(Math.sin(ang) * rad) };
      if (isWater(t, cand)) continue;
      if (river.length > 1 && distToPolyline(cand, river) < 13) continue;
      // Keep generous spacing so farms look like real multi-acre fields, not cramped stamps!
      const minGap = type === 'farm' ? 24 : 15;
      if (s.buildings.some(b => Math.hypot(b.pos.x - cand.x, b.pos.z - cand.z) < minGap)) continue;
      const q = siteQuality(t, type, cand) + (type === 'farm' ? terrainAt(t, 'soil', cand) * 0.4 : 0);
      if (q > bestQ) { bestQ = q; best = cand; }
    }
    return best ?? { x: ruralMin + 15, z: rng.range(-40, 40) };
  };

  for (const ot of outerTypes) {
    const pos = pickRuralSpot(ot);
    const b = sim.addBuilding(ot, pos, true);
    b.facing = rng.range(0, Math.PI * 2);
    b.districtZone = 'rural';
    // Connect rural site with a subtle country lane to the nearest street node
    let nearest: StreetNode | null = null;
    let nd = Infinity;
    for (const node of nodes) {
      const d = Math.hypot(node.x - pos.x, node.z - pos.z);
      if (d < nd) { nd = d; nearest = node; }
    }
    if (nearest && nd < 85 && !isWater(t, { x: (nearest.x + pos.x) * 0.5, z: (nearest.z + pos.z) * 0.5 })) {
      addRoad(nearest.x, nearest.z, pos.x, pos.z, 1, 'lane');
    }
  }

  s.urban = {
    era: 'pastoral',
    eraMode: s.config.eraMode ?? 'dynamic',
    techLevel: 12,
    avgLandValue: 0.45,
    skylineMaxFloors: 2,
    upgradesCount: 0,
    gridSize: 24,
    landValueGrid: new Array(24 * 24).fill(0.35),
    pollutionGrid: new Array(24 * 24).fill(0),
    roads,
    streetNodes: nodes,
    freeParcels: parcels.filter(p => !p.used),
    districtZoning: {},
    recentUpgrades: [],
  };
}

/** Claim a free street-facing parcel when the city grows, or extend a new block outward. */
export function claimUrbanParcel(sim: Simulation, type: BuildingType): { pos: Vec2; facing: number } | null {
  const u = sim.state.urban;
  if (!u || !u.freeParcels) return null;
  const wantInd = type === 'factory' || type === 'workshop' || type === 'smithy';
  const idx = u.freeParcels.findIndex(p => !p.used && (wantInd ? p.zone === 'industrial' || p.zone === 'waterfront' : p.zone !== 'industrial'));
  const pick = idx >= 0 ? u.freeParcels[idx] : u.freeParcels.find(p => !p.used);
  if (pick) {
    pick.used = true;
    return { pos: { x: pick.x, z: pick.z }, facing: pick.facing };
  }
  return null;
}

/** Fast O(N) nearest street-node lookup for graph routing. */
export function nearestStreetNode(nodes: StreetNode[], pos: Vec2): StreetNode | null {
  if (!nodes.length) return null;
  let best = nodes[0];
  let bd = (best.x - pos.x) ** 2 + (best.z - pos.z) ** 2;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

/** Greedy next-hop along street graph toward destination (keeps citizens/vehicles on roads & bridges!). */
export function nextStreetTarget(nodes: StreetNode[], from: Vec2, dest: Vec2): Vec2 {
  if (nodes.length < 4) return dest;
  const distDirect = Math.hypot(dest.x - from.x, dest.z - from.z);
  if (distDirect < 22) return dest;
  const cur = nearestStreetNode(nodes, from);
  if (!cur || !cur.neighbors.length) return dest;

  // Pick neighbor node that reduces distance to dest most (avoiding backtracking)
  let bestNode = cur;
  let bestDist = Math.hypot(dest.x - cur.x, dest.z - cur.z);
  for (const nid of cur.neighbors) {
    const nb = nodes[nid];
    if (!nb) continue;
    const d = Math.hypot(dest.x - nb.x, dest.z - nb.z);
    if (d < bestDist) {
      bestDist = d;
      bestNode = nb;
    }
  }
  if (bestNode === cur) return dest;
  return { x: bestNode.x, z: bestNode.z };
}
