import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Simulation } from '../sim/simulation';
import type { Building } from '../sim/types';
import { BUILDING_COLORS, ownershipColor, type BuildingColorMode } from '../ui/colors';
import { bilinearHeight } from './terrain';
import { createFacadeTextures, type FacadeTextures } from './atlas';

/**
 * Reengineered Batched/Instanced 3D Building Renderer:
 * - Renders 600+ multi-tier, multi-era detailed buildings in <15 draw calls total!
 * - Supports 5 vertical tiers (cottage -> rowhouse -> mid-rise -> high-rise -> glass skyscraper)
 * - Lit golden windows at dusk/night, rooftop spires, windmills, construction cranes,
 *   waving regime flags on Town Hall, and Giant Golden Ego Statues!
 */

type BucketKey = 'wall_classic' | 'wall_brutalist' | 'wall_glass' | 'wall_gilded' | 'trim' | 'gold' | 'foliage';

function colorizeGeo(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const c = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function makeBox(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  // Scale UVs proportionally to building height so window rows match real floors!
  const uv = g.attributes.uv;
  const tileY = Math.max(0.5, h / 5.2);
  const tileX = Math.max(0.5, Math.max(w, d) / 5.2);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * tileX, uv.getY(i) * tileY);
  }
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

function makePyr(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(Math.SQRT1_2, h, 4, 1);
  g.rotateY(Math.PI / 4);
  g.scale(w, 1, d);
  g.translate(x, y, z);
  return g;
}

function makeCyl(rt: number, rb: number, h: number, segs: number, x: number, y: number, z: number, rz = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function makeDome(rx: number, ry: number, rz: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  g.scale(rx, ry, rz);
  g.translate(x, y, z);
  return g;
}

export class BuildingsRenderer {
  group = new THREE.Group();
  private facades: FacadeTextures;
  private mats: Record<BucketKey, THREE.MeshStandardMaterial>;
  private mergedMeshes: Partial<Record<BucketKey, THREE.Mesh>> = {};
  private dynamicGroup = new THREE.Group(); // windmills, cranes, waving flags
  private spinners: THREE.Object3D[] = [];
  private flags: { mesh: THREE.Mesh; basePos: Float32Array }[] = [];
  private cranes: THREE.Object3D[] = [];
  private lastSig = '';
  private beaconMesh: THREE.InstancedMesh;
  private beaconCount = 0;
  private tmpMat = new THREE.Matrix4();

  constructor(private sim: Simulation, scene: THREE.Scene) {
    this.facades = createFacadeTextures();
    this.mats = {
      wall_classic: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.classic.map, emissive: '#ffcf7d',
        emissiveMap: this.facades.classic.emissive, emissiveIntensity: 0, roughness: 0.78, metalness: 0.05,
      }),
      wall_brutalist: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.brutalist.map, emissive: '#ffcf7d',
        emissiveMap: this.facades.brutalist.emissive, emissiveIntensity: 0, roughness: 0.88, metalness: 0.08,
      }),
      wall_glass: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.glass.map, emissive: '#d6eeff',
        emissiveMap: this.facades.glass.emissive, emissiveIntensity: 0, roughness: 0.24, metalness: 0.42,
      }),
      wall_gilded: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.gilded.map, emissive: '#ffe08f',
        emissiveMap: this.facades.gilded.emissive, emissiveIntensity: 0, roughness: 0.55, metalness: 0.22,
      }),
      trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.08 }),
      gold: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.78 }),
      foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
    };

    // Blinking red aviation beacons atop Tier 4-5 skyscrapers
    const bGeo = new THREE.SphereGeometry(0.28, 8, 6);
    const bMat = new THREE.MeshBasicMaterial({ color: '#ff3b3b' });
    this.beaconMesh = new THREE.InstancedMesh(bGeo, bMat, 128);
    this.beaconMesh.count = 0;
    this.group.add(this.dynamicGroup, this.beaconMesh);
    scene.add(this.group);
  }

  setSimulation(sim: Simulation) {
    this.sim = sim;
    this.lastSig = '';
  }

  private resolveColor(b: Building, mode: BuildingColorMode): string {
    if (mode === 'ownership' && b.type !== 'plaza' && b.type !== 'monument' && b.type !== 'park') {
      return ownershipColor(this.sim, b);
    }
    if (mode === 'tier') {
      const t = b.tier ?? 1;
      return ['#c8d3dc', '#8ecae6', '#52b788', '#f4a261', '#e63946'][Math.max(0, Math.min(4, t - 1))];
    }
    if (mode === 'landValue') {
      const lv = Math.max(0, Math.min(1, b.landValue ?? 0.4));
      const c = new THREE.Color('#8d99ae').lerp(new THREE.Color('#2a9d8f'), Math.min(1, lv * 1.4)).lerp(new THREE.Color('#f4c430'), Math.max(0, (lv - 0.6) * 2.5));
      return `#${c.getHexString()}`;
    }
    return BUILDING_COLORS[b.type] ?? '#e6e0d4';
  }

  private wallBucketFor(b: Building): BucketKey {
    const st = b.style ?? 'classic';
    if (st === 'glass') return 'wall_glass';
    if (st === 'brutalist') return 'wall_brutalist';
    if (st === 'gilded') return 'wall_gilded';
    return 'wall_classic';
  }

  /** Build geometry parts for a single building (with full 5-tier skyline modeling!). */
  private emitBuilding(
    b: Building,
    baseColor: string,
    buckets: Record<BucketKey, THREE.BufferGeometry[]>,
    beacons: THREE.Vector3[],
  ) {
    const gx = b.pos.x;
    const gz = b.pos.z;
    const gy = bilinearHeight(this.sim.state.terrain, gx, gz);
    const { w, d, h } = b.size;
    const tier = b.tier ?? 1;
    const wb = this.wallBucketFor(b);
    const push = (bucket: BucketKey, geo: THREE.BufferGeometry, color: string) => {
      geo.translate(gx, gy, gz);
      buckets[bucket].push(colorizeGeo(geo, color));
    };

    // Under construction: scaffolding frame + animated rotating tower crane!
    if (!b.complete) {
      const ch = Math.max(0.8, Math.max(3.5, h) * b.progress);
      push('trim', makeBox(w * 0.94, ch, d * 0.94, 0, ch * 0.5, 0), baseColor);
      for (const sx of [-w * 0.48, w * 0.48]) {
        for (const sz of [-d * 0.48, d * 0.48]) {
          push('trim', makeBox(0.18, ch + 1.4, 0.18, sx, (ch + 1.4) * 0.5, sz), '#b08968');
        }
      }
      this.spawnCrane(gx + w * 0.35, gy, gz - d * 0.35, ch + 3.8);
      return;
    }

    // Condition weathering tint
    const cond = b.condition ?? 1;
    const wallCol = cond < 0.7 ? `#${new THREE.Color(baseColor).lerp(new THREE.Color('#6f685f'), (0.7 - cond) * 0.9).getHexString()}` : baseColor;
    const roofCol = b.style === 'brutalist' ? '#7b828a' : b.style === 'eco' ? '#5e8c52' : b.style === 'gilded' ? '#b88b4a' : '#c06d53';

    // Tier 4 & 5 High-Rise / Skyscraper Architecture for upgradable urban buildings!
    const canSkyscraper =
      b.type === 'house' || b.type === 'tenement' || b.type === 'manor' ||
      b.type === 'bank' || b.type === 'market' || b.type === 'theater';

    if (canSkyscraper && tier >= 4) {
      const isGlass = b.style === 'glass' || tier === 5;
      const towerBucket: BucketKey = isGlass ? 'wall_glass' : wb;
      const towerCol = isGlass ? (b.type === 'bank' ? '#c8e4f8' : '#d6eaf8') : wallCol;
      // Podium base (street-level retail/lobby)
      const podH = Math.min(4.2, h * 0.22);
      push('trim', makeBox(w * 1.04, podH, d * 1.04, 0, podH * 0.5, 0), '#dcd6cc');
      push('trim', makeBox(w * 1.08, 0.35, d * 1.08, 0, podH + 0.17, 0), '#a89f91');
      // Main tower shaft with architectural setback
      const midH = h * 0.58;
      push(towerBucket, makeBox(w * 0.86, midH, d * 0.86, 0, podH + midH * 0.5, 0), towerCol);
      // Upper crown setback
      const topH = h * 0.24;
      push(towerBucket, makeBox(w * 0.64, topH, d * 0.64, 0, podH + midH + topH * 0.5, 0), towerCol);
      // Rooftop mechanical penthouse / terrace rim
      const topY = podH + midH + topH;
      push('trim', makeBox(w * 0.68, 0.35, d * 0.68, 0, topY + 0.17, 0), isGlass ? '#5c7388' : '#7a756d');
      if (tier >= 5) {
        // Gleaming spire + blinking aviation beacon!
        push('gold', makePyr(w * 0.42, 3.2, d * 0.42, 0, topY + 1.6, 0), isGlass ? '#9fc5e8' : '#d4af37');
        push('trim', makeCyl(0.08, 0.14, 4.5, 6, 0, topY + 4.4, 0), '#cbd5e1');
        beacons.push(new THREE.Vector3(gx, gy + topY + 6.7, gz));
      } else {
        // Tier 4 water tower / rooftop lounge
        push('trim', makeBox(w * 0.3, 1.4, d * 0.3, w * 0.1, topY + 0.85, -d * 0.1), '#7f8994');
        beacons.push(new THREE.Vector3(gx, gy + topY + 1.7, gz));
      }
      return;
    }

    // Specialized models by building type
    switch (b.type) {
      case 'shanty': {
        push('trim', makeBox(w * 0.85, h * 0.85, d * 0.82, 0, h * 0.42, 0, 0.08), '#9b836b');
        push('trim', makeBox(w * 0.96, 0.18, d * 0.92, 0, h * 0.9, 0, -0.06), '#6c757d');
        push('trim', makeBox(0.9, 0.9, 0.9, w * 0.38, 0.45, d * 0.32), '#7f5539');
        break;
      }
      case 'house': {
        if (tier >= 3) {
          // Tier 3 Mid-rise urban apartment block with balconies
          push(wb, makeBox(w * 1.12, h, d * 1.12, 0, h * 0.5, 0), wallCol);
          push('trim', makeBox(w * 1.18, 0.35, d * 1.18, 0, h + 0.18, 0), '#8f867b');
          push('trim', makeBox(w * 0.45, 1.1, d * 0.45, w * 0.18, h + 0.8, -d * 0.18), '#7a7268');
          for (let fl = 1; fl <= 2; fl++) {
            push('trim', makeBox(w * 0.72, 0.22, 0.55, 0, h * (0.33 * fl), d * 0.6), '#e2dbd0');
          }
        } else if (tier === 2) {
          // Tier 2 Townhouse / Rowhouse with gable roof & dormer
          push(wb, makeBox(w * 1.06, h, d * 1.02, 0, h * 0.5, 0), wallCol);
          push('trim', makePyr(w * 1.14, 1.9, d * 1.1, 0, h + 0.95, 0), roofCol);
          push('trim', makeBox(0.45, 1.5, 0.45, w * 0.28, h + 1.1, -d * 0.2), '#7d5b4b');
          push('trim', makeBox(1.2, 0.25, 0.8, 0, 0.14, d * 0.56), '#c9bfa9');
        } else {
          // Tier 1 Cozy cottage with terracotta roof, porch & garden hedge
          push(wb, makeBox(w, h, d, 0, h * 0.5, 0), wallCol);
          push('trim', makePyr(w * 1.16, 1.85, d * 1.16, 0, h + 0.92, 0), roofCol);
          push('trim', makeBox(0.42, 1.3, 0.42, w * 0.26, h + 1.15, -d * 0.18), '#8d6e63');
          push('foliage', makeBox(w * 0.9, 0.45, 0.45, 0, 0.24, d * 0.62), '#5c8d4c');
        }
        break;
      }
      case 'tenement': {
        push(wb, makeBox(w, h, d, 0, h * 0.5, 0), wallCol);
        push('trim', makeBox(w * 1.05, 0.26, d * 1.05, 0, h * 0.35, 0), '#a89f91');
        push('trim', makeBox(w * 1.05, 0.26, d * 1.05, 0, h * 0.68, 0), '#a89f91');
        push('trim', makeBox(w * 1.07, 0.42, d * 1.07, 0, h + 0.21, 0), '#827a70');
        // Rooftop water tank + stairwell penthouse
        push('trim', makeBox(1.4, 1.2, 1.4, w * 0.24, h + 0.8, -d * 0.2), '#756e65');
        push('trim', makeCyl(0.55, 0.55, 1.1, 8, -w * 0.22, h + 1.2, -d * 0.2), '#8d6e63');
        break;
      }
      case 'manor': {
        push('wall_gilded', makeBox(w * 0.66, h, d * 0.72, 0, h * 0.5, 0), wallCol);
        push('trim', makePyr(w * 0.74, 1.9, d * 0.8, 0, h + 0.95, 0), '#8f5d42');
        push('wall_gilded', makeBox(w * 0.3, h * 0.75, d * 0.62, -w * 0.37, h * 0.375, 0), wallCol);
        push('wall_gilded', makeBox(w * 0.3, h * 0.75, d * 0.62, w * 0.37, h * 0.375, 0), wallCol);
        push('trim', makePyr(w * 0.36, 1.1, d * 0.68, -w * 0.37, h * 0.75 + 0.55, 0), '#8f5d42');
        push('trim', makePyr(w * 0.36, 1.1, d * 0.68, w * 0.37, h * 0.75 + 0.55, 0), '#8f5d42');
        push('foliage', makeBox(w * 0.95, 0.45, 0.45, 0, 0.24, d * 0.46), '#4b7e3e');
        break;
      }
      case 'farm': {
        push('trim', makeBox(w, 0.22, d, 0, 0.11, 0), '#c9b38c');
        for (let r = -3; r <= 2; r++) {
          push('foliage', makeBox(w * 0.86, 0.24, 0.52, 0, 0.3, r * 1.08), r % 2 === 0 ? '#8eb84e' : '#a8c658');
        }
        push('trim', makeBox(2.2, 1.8, 2.0, -w * 0.28, 1.0, -d * 0.28), '#c15442');
        push('trim', makePyr(2.45, 0.95, 2.25, -w * 0.28, 2.35, -d * 0.28), '#7a3b2e');
        push('trim', makeCyl(0.6, 0.6, 2.6, 8, -w * 0.08, 1.35, -d * 0.3), '#d4c8b4');
        break;
      }
      case 'mill': {
        push('trim', makeCyl(w * 0.26, w * 0.36, h * 0.9, 10, 0, h * 0.45, 0), wallCol);
        push('trim', makeCyl(0.05, w * 0.34, 1.7, 10, 0, h * 0.9 + 0.85, 0), '#8c5a44');
        const hub = new THREE.Group();
        hub.position.set(gx, gy + h * 0.68, gz + d * 0.32);
        const sailMat = this.mats.trim;
        const b1 = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(5.2, 0.36, 0.14), '#7a543c'), sailMat);
        const b2 = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(0.36, 5.2, 0.14), '#7a543c'), sailMat);
        hub.add(b1, b2);
        this.dynamicGroup.add(hub);
        this.spinners.push(hub);
        break;
      }
      case 'bakery':
      case 'tavern':
      case 'tailor_shop':
      case 'workshop':
      case 'smithy': {
        push(wb, makeBox(w, h * 0.92, d, 0, h * 0.46, 0), wallCol);
        push('trim', makePyr(w * 1.1, 1.4, d * 1.1, 0, h * 0.92 + 0.7, 0), b.type === 'smithy' ? '#5c534c' : roofCol);
        if (b.type === 'bakery' || b.type === 'smithy') {
          push('trim', makeCyl(0.35, 0.46, h * 1.45, 8, w * 0.28, h * 0.8, -d * 0.22), '#7d4430');
        }
        if (b.type === 'tailor_shop' || b.type === 'tavern') {
          push('trim', makeBox(w * 0.72, 0.32, 0.9, 0, h * 0.36, d * 0.52), b.type === 'tailor_shop' ? '#9c36b5' : '#d9480f');
        }
        break;
      }
      case 'lumber_camp': {
        push('trim', makeBox(w, 0.2, d, 0, 0.1, 0), '#dfd4bc');
        push('trim', makeBox(w * 0.5, 2.3, d * 0.46, -w * 0.18, 1.2, -d * 0.18), '#b88e64');
        push('trim', makePyr(w * 0.58, 1.1, d * 0.54, -w * 0.18, 2.85, -d * 0.18), '#7a4d30');
        for (let i = 0; i < 3; i++) {
          push('trim', makeCyl(0.24, 0.24, 2.6, 7, w * 0.22, 0.36 + i * 0.34, d * 0.18, Math.PI / 2), '#8d5524');
        }
        break;
      }
      case 'mine': {
        push('trim', makeBox(w, 0.22, d, 0, 0.11, 0), '#c8c6bf');
        push('trim', makeCyl(0.4, 2.2, 3.2, 7, -w * 0.16, 1.6, -d * 0.12), '#7e848c');
        push('trim', makeBox(1.5, 1.5, 1.3, -w * 0.16, 0.8, d * 0.12), '#343a40');
        push('trim', makeBox(1.4, 4.4 + tier * 0.8, 1.4, w * 0.22, 2.2 + tier * 0.4, 0), '#6c584c');
        break;
      }
      case 'factory': {
        push(wb, makeBox(w, h * 0.86, d, 0, h * 0.43, 0), wallCol);
        for (let i = -1; i <= 1; i++) {
          push('trim', makePyr(w * 0.34, 1.3, d * 0.96, i * (w * 0.3), h * 0.86 + 0.65, 0), '#6d7782');
        }
        push('trim', makeCyl(0.36, 0.5, h * 1.75, 8, -w * 0.3, h * 0.92, -d * 0.32), '#495057');
        push('trim', makeCyl(0.3, 0.44, h * 1.55, 8, -w * 0.1, h * 0.82, -d * 0.32), '#495057');
        break;
      }
      case 'warehouse': {
        push(wb, makeBox(w * 0.72, h * 0.88, d, -w * 0.12, h * 0.44, 0), wallCol);
        push('trim', makeCyl(0.85, 0.85, h * 1.15, 10, w * 0.28, h * 0.58, -d * 0.2), '#b8b2a6');
        push('trim', makeCyl(0.85, 0.85, h * 1.15, 10, w * 0.28, h * 0.58, d * 0.2), '#b8b2a6');
        break;
      }
      case 'market': {
        push('trim', makeBox(w, 0.24, d, 0, 0.12, 0), '#e8e0cc');
        if (tier >= 2) {
          // Grand covered arcade / emporium
          push(wb, makeBox(w * 0.86, h * 0.85, d * 0.86, 0, h * 0.42 + 0.2, 0), wallCol);
          push('trim', makeDome(w * 0.65, 2.4, d * 0.65, 0, h * 0.85 + 0.2, 0), '#8ecae6');
        } else {
          const stallColors = ['#d9483b', '#2f9e44', '#f08c00', '#364fc7'];
          let si = 0;
          for (const sx of [-w * 0.25, w * 0.25]) {
            for (const sz of [-d * 0.25, d * 0.25]) {
              push('trim', makeBox(2.2, 1.15, 1.85, sx, 0.7, sz), '#c7b596');
              push('trim', makePyr(2.55, 0.82, 2.15, sx, 1.6, sz), stallColors[si++ % 4]);
            }
          }
        }
        break;
      }
      case 'bank': {
        push('trim', makeBox(w * 1.05, 0.55, d * 1.05, 0, 0.28, 0), '#d8dfd8');
        push('wall_gilded', makeBox(w * 0.88, h * 0.86, d * 0.82, 0, h * 0.48, -d * 0.05), wallCol);
        for (let i = -1.5; i <= 1.5; i += 1) {
          push('trim', makeCyl(0.22, 0.24, h * 0.82, 8, i * (w * 0.22), h * 0.46, d * 0.4), '#f4f5f7');
        }
        push('trim', makePyr(w * 0.98, 1.4, d * 0.98, 0, h * 0.92 + 0.7, 0), '#9aa4ad');
        break;
      }
      case 'theater': {
        push(wb, makeBox(w, h * 0.84, d, 0, h * 0.42, 0), wallCol);
        push('gold', makeDome(w * 0.68, 2.6, d * 0.68, 0, h * 0.84, 0), '#d4a373');
        push('trim', makeBox(w * 0.62, 0.42, 0.95, 0, h * 0.36, d * 0.52), '#d6336c');
        break;
      }
      case 'clinic': {
        push(wb, makeBox(w, h * 0.92, d, 0, h * 0.46, 0), '#f7f8fa');
        push('trim', makeBox(2.4, 0.28, 0.75, 0, h * 0.94, 0), '#e03131');
        push('trim', makeBox(0.75, 0.28, 2.4, 0, h * 0.94, 0), '#e03131');
        break;
      }
      case 'school': {
        push(wb, makeBox(w, h * 0.88, d, 0, h * 0.44, 0), wallCol);
        push('trim', makePyr(w * 1.08, 1.25, d * 1.08, 0, h * 0.88 + 0.62, 0), '#4c6ef5');
        push('trim', makeBox(1.4, 1.5, 1.4, 0, h + 1.1, 0), '#f3efe6');
        push('gold', makePyr(1.7, 0.9, 1.7, 0, h + 2.1, 0), '#3b5bdb');
        break;
      }
      case 'university': {
        push(wb, makeBox(w, h * 0.84, d, 0, h * 0.42, 0), wallCol);
        push('trim', makeDome(3.8, 3.2, 3.8, 0, h * 0.84, 0), '#4263eb');
        push('gold', makeCyl(0.14, 0.16, 1.8, 8, 0, h + 2.1, 0), '#e9c46a');
        break;
      }
      case 'temple': {
        push('wall_gilded', makeBox(w * 0.76, h * 0.64, d * 0.82, 0, h * 0.32, 0.5), wallCol);
        push('trim', makePyr(w * 0.84, 1.5, d * 0.88, 0, h * 0.64 + 0.75, 0.5), '#c9a96e');
        push('wall_gilded', makeBox(2.2, h * 1.1, 2.2, 0, h * 0.55, -d * 0.28), wallCol);
        push('gold', makeCyl(0.06, 1.2, 3.6, 8, 0, h * 1.1 + 1.8, -d * 0.28), '#d4af37');
        break;
      }
      case 'townhall': {
        push('trim', makeBox(w * 1.08, 0.65, d * 1.08, 0, 0.32, 0), '#ded8e8');
        push('wall_gilded', makeBox(w * 0.92, h * 0.68, d * 0.88, 0, h * 0.38, 0), wallCol);
        push('trim', makeDome(w * 0.48, h * 0.42, d * 0.48, 0, h * 0.72, 0), '#5f3dc4');
        push('gold', makeCyl(0.08, 0.12, 3.2, 6, 0, h * 0.95 + 1.4, 0), '#e9c46a');
        // Animated waving regime flag atop Capitol!
        const ruling = this.sim.faction(this.sim.state.gov.rulingFactionId);
        this.spawnFlag(gx, gy + h * 0.95 + 2.4, gz, ruling?.color ?? '#3b5bdb');
        break;
      }
      case 'guardhouse': {
        push(wb, makeBox(w * 0.86, h * 0.84, d * 0.86, 0, h * 0.42, 0), wallCol);
        for (const sx of [-w * 0.38, w * 0.38]) {
          for (const sz of [-d * 0.38, d * 0.38]) {
            push('trim', makeBox(1.3, h * 1.1, 1.3, sx, h * 0.55, sz), '#8694c8');
          }
        }
        break;
      }
      case 'prison': {
        push('wall_brutalist', makeBox(w, h * 0.88, d, 0, h * 0.44, 0), wallCol);
        push('trim', makeBox(1.5, h * 1.32, 1.5, -w * 0.38, h * 0.66, -d * 0.38), '#7a828a');
        push('trim', makeBox(1.5, h * 1.32, 1.5, w * 0.38, h * 0.66, d * 0.38), '#7a828a');
        break;
      }
      case 'yard': {
        push('trim', makeBox(w, 0.25, d, 0, 0.12, 0), '#e5cfa9');
        this.spawnCrane(gx - w * 0.22, gy, gz - d * 0.22, 6.2);
        break;
      }
      case 'plaza': {
        push('trim', makeBox(w, 0.22, d, 0, 0.11, 0), '#ece6d8');
        push('trim', makeCyl(1.9, 2.1, 0.55, 16, 0, 0.45, 0), '#d5cfc2');
        push('wall_glass', makeCyl(1.6, 1.6, 0.2, 16, 0, 0.68, 0), '#74c0fc');
        push('trim', makeCyl(0.32, 0.45, 1.5, 10, 0, 1.25, 0), '#e2ddd2');
        break;
      }
      case 'park': {
        push('foliage', makeBox(w, 0.24, d, 0, 0.12, 0), '#7eb55e');
        push('trim', makeBox(w * 0.85, 0.28, 1.2, 0, 0.16, 0), '#e5dccb');
        push('trim', makeBox(1.2, 0.28, d * 0.85, 0, 0.16, 0), '#e5dccb');
        for (const [tx, tz] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) {
          push('trim', makeCyl(0.18, 0.24, 1.5, 6, tx, 0.85, tz), '#7c5838');
          push('foliage', makeDome(2.1, 2.4, 2.1, tx, 1.5, tz), '#4c823d');
        }
        break;
      }
      case 'transit': {
        push('trim', makeBox(w, 0.3, d, 0, 0.15, 0), '#d3dce6');
        push('wall_glass', makeBox(w * 0.85, h * 0.72, d * 0.75, 0, h * 0.36 + 0.3, 0), '#a8cde8');
        push('trim', makeDome(w * 0.9, 2.0, d * 0.82, 0, h * 0.72 + 0.3, 0), '#52657a');
        break;
      }
      case 'monument': {
        push('trim', makeBox(w * 0.78, 0.9, d * 0.78, 0, 0.45, 0), '#dcd6c8');
        push('trim', makeBox(w * 0.48, 1.3, d * 0.48, 0, 1.45, 0), '#cbc4b4');
        push('trim', makeBox(1.3, h * 0.82, 1.3, 0, h * 0.55, 0), '#ece7dc');
        push('gold', makePyr(1.45, 1.4, 1.45, 0, h * 0.96 + 0.7, 0), '#f5b800');
        break;
      }
      case 'statue': {
        // Giant Golden Ego Colossus of the Leader!
        const sc = b.statueScale ?? 1.5;
        push('trim', makeBox(w * 0.85, 1.5 * sc, d * 0.85, 0, 0.75 * sc, 0), '#e4ded0');
        push('trim', makeBox(w * 0.56, 1.2 * sc, d * 0.56, 0, 2.1 * sc, 0), '#d2cab8');
        // Golden hero torso, head & raised arm
        const py = 2.7 * sc;
        push('gold', makeCyl(0.55 * sc, 0.8 * sc, 3.0 * sc, 10, 0, py + 1.5 * sc, 0), '#f5be18');
        push('gold', makeDome(1.35 * sc, 1.35 * sc, 1.35 * sc, 0, py + 3.25 * sc, 0), '#ffd43b');
        push('gold', makeCyl(0.2 * sc, 0.24 * sc, 2.4 * sc, 8, 0.95 * sc, py + 3.1 * sc, 0, -0.45), '#f5be18');
        if (sc >= 1.6) beacons.push(new THREE.Vector3(gx, gy + py + 4.5 * sc, gz));
        break;
      }
      default: {
        push(wb, makeBox(w, h, d, 0, h * 0.5, 0), wallCol);
      }
    }
  }

  private spawnCrane(x: number, y: number, z: number, height: number) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const mast = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(0.42, height, 0.42), '#f59f00'), this.mats.trim);
    mast.position.y = height * 0.5;
    mast.castShadow = true;
    const jibPivot = new THREE.Group();
    jibPivot.position.y = height;
    const jib = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(6.2, 0.35, 0.35), '#f59f00'), this.mats.trim);
    jib.position.x = 1.4;
    const counter = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(1.0, 0.7, 0.7), '#6c757d'), this.mats.trim);
    counter.position.x = -1.6;
    jibPivot.add(jib, counter);
    g.add(mast, jibPivot);
    this.dynamicGroup.add(g);
    this.cranes.push(jibPivot);
  }

  private spawnFlag(x: number, y: number, z: number, color: string) {
    const geo = new THREE.PlaneGeometry(2.6, 1.5, 6, 2);
    geo.translate(1.3, 0, 0);
    const mat = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.6 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    this.dynamicGroup.add(mesh);
    this.flags.push({ mesh, basePos: new Float32Array(geo.attributes.position.array) });
  }

  private clearDynamic() {
    while (this.dynamicGroup.children.length) {
      const c = this.dynamicGroup.children[0];
      this.dynamicGroup.remove(c);
      c.traverse(o => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
    }
    this.spinners = [];
    this.cranes = [];
    this.flags = [];
  }

  /** Rebuild merged building geometry buckets whenever buildings, tiers, styles, or lens changes. */
  sync(colorMode: BuildingColorMode) {
    const s = this.sim.state;
    const rulingColor = this.sim.faction(s.gov.rulingFactionId)?.color ?? '0';
    let hash = `${colorMode}|${s.buildings.length}|${s.urban?.upgradesCount ?? 0}|${s.urban?.era ?? 'p'}|${rulingColor}`;
    for (let i = 0; i < s.buildings.length; i++) {
      const b = s.buildings[i];
      if (!b.complete) hash += `|${b.id}:${Math.round(b.progress * 8)}`;
      else hash += `|${b.id}:${b.tier ?? 1}:${b.style ?? 'c'}:${Math.round((b.condition ?? 1) * 4)}`;
    }
    if (hash === this.lastSig) return;
    this.lastSig = hash;

    this.clearDynamic();
    const buckets: Record<BucketKey, THREE.BufferGeometry[]> = {
      wall_classic: [], wall_brutalist: [], wall_glass: [], wall_gilded: [], trim: [], gold: [], foliage: [],
    };
    const beacons: THREE.Vector3[] = [];

    for (const b of s.buildings) {
      this.emitBuilding(b, this.resolveColor(b, colorMode), buckets, beacons);
    }

    const keys: BucketKey[] = ['wall_classic', 'wall_brutalist', 'wall_glass', 'wall_gilded', 'trim', 'gold', 'foliage'];
    for (const k of keys) {
      const old = this.mergedMeshes[k];
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        delete this.mergedMeshes[k];
      }
      const list = buckets[k];
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, this.mats[k]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.mergedMeshes[k] = mesh;
    }

    // Update rooftop aviation beacons
    this.beaconCount = Math.min(128, beacons.length);
    for (let i = 0; i < this.beaconCount; i++) {
      this.tmpMat.makeTranslation(beacons[i].x, beacons[i].y, beacons[i].z);
      this.beaconMesh.setMatrixAt(i, this.tmpMat);
    }
    this.beaconMesh.count = this.beaconCount;
    this.beaconMesh.instanceMatrix.needsUpdate = true;
  }

  /** Per-frame animation: night window glow, windmill sails, construction cranes, waving flags & skyscraper beacons. */
  update(dt: number, nightFactor: number, timeSec: number) {
    // Emissive windows glow warmly at dusk/night!
    const glow = Math.max(0, (nightFactor - 0.18) * 1.45);
    this.mats.wall_classic.emissiveIntensity = glow * 1.15;
    this.mats.wall_brutalist.emissiveIntensity = glow * 0.95;
    this.mats.wall_glass.emissiveIntensity = glow * 1.35;
    this.mats.wall_gilded.emissiveIntensity = glow * 1.25;

    for (const sp of this.spinners) sp.rotation.z += dt * 1.3;
    for (let i = 0; i < this.cranes.length; i++) {
      this.cranes[i].rotation.y = Math.sin(timeSec * 0.45 + i * 1.9) * 1.1;
    }
    for (const f of this.flags) {
      const pos = f.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const base = f.basePos;
      for (let i = 0; i < pos.count; i++) {
        const bx = base[i * 3];
        pos.setZ(i, Math.sin(timeSec * 4.5 + bx * 1.8) * 0.14 * (bx / 2.6));
      }
      pos.needsUpdate = true;
    }
    if (this.beaconCount > 0) {
      const blink = Math.sin(timeSec * 3.8) > 0.25 ? 1 : 0.15;
      (this.beaconMesh.material as THREE.MeshBasicMaterial).color.setRGB(blink, 0.08 * blink, 0.08 * blink);
    }
  }
}
