import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Simulation } from '../sim/simulation';
import type { Building } from '../sim/types';
import { BUILDING_COLORS, ownershipColor, type BuildingColorMode } from '../ui/colors';
import { bilinearHeight } from './terrain';
import { createFacadeTextures, type FacadeTextures } from './atlas';

/**
 * Shape-Grammar Procedural Architectural Renderer:
 * - Renders 600+ street-facing, multi-tier buildings in <14 draw calls
 * - Real pitched gable roofs with eaves, classical columned porticos, ribbed copper domes,
 *   sawtooth industrial roofs, multi-acre hedgerow farms, and setback glass/stone skyscrapers
 * - Baked per-vertex Ambient Occlusion (ground-contact darkening) for crisp miniature depth
 * - Dynamic animated cranes, windmills, waving Capitol flag, and 3D Campaign Rally Stages
 */

type BucketKey = 'wall_classic' | 'wall_brutalist' | 'wall_glass' | 'wall_gilded' | 'trim' | 'gold' | 'foliage';

function colorizeGeo(geo: THREE.BufferGeometry, hex: string, bakeAO = true): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const c = new THREE.Color(hex);
  const pos = g.attributes.position;
  const count = pos.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const py = pos.getY(i);
    // Subtle baked ground-contact AO (0.76 at ground -> 1.0 above 1.8m)
    const ao = bakeAO ? Math.min(1.0, 0.76 + Math.max(0, py) * 0.14) : 1.0;
    cols[i * 3] = c.r * ao;
    cols[i * 3 + 1] = c.g * ao;
    cols[i * 3 + 2] = c.b * ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function makeBox(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const tileY = Math.max(0.5, h / 5.2);
  const tileX = Math.max(0.5, Math.max(w, d) / 5.2);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * tileX, uv.getY(i) * tileY);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

/** True architectural pitched gable roof with overhanging eaves. */
function makeGableRoof(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const hw = w * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, h);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d * 0.5);
  g.translate(x, y, z);
  return g;
}

function makeHippedRoof(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(Math.SQRT1_2, h, 4, 1);
  g.rotateY(Math.PI / 4);
  g.scale(w, 1, d);
  g.translate(x, y + h * 0.5, z);
  return g;
}

function makeCyl(rt: number, rb: number, h: number, segs: number, x: number, y: number, z: number, rz = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function makeDome(rx: number, ry: number, rz: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.5, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
  g.scale(rx, ry, rz);
  g.translate(x, y, z);
  return g;
}

export class BuildingsRenderer {
  group = new THREE.Group();
  private facades: FacadeTextures;
  private mats: Record<BucketKey, THREE.MeshStandardMaterial>;
  private mergedMeshes: Partial<Record<BucketKey, THREE.Mesh>> = {};
  private dynamicGroup = new THREE.Group();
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
        vertexColors: true, map: this.facades.classic.map, emissive: '#ffd285',
        emissiveMap: this.facades.classic.emissive, emissiveIntensity: 0, roughness: 0.78, metalness: 0.04,
      }),
      wall_brutalist: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.brutalist.map, emissive: '#ffd285',
        emissiveMap: this.facades.brutalist.emissive, emissiveIntensity: 0, roughness: 0.86, metalness: 0.06,
      }),
      wall_glass: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.glass.map, emissive: '#d6eeff',
        emissiveMap: this.facades.glass.emissive, emissiveIntensity: 0, roughness: 0.22, metalness: 0.35,
      }),
      wall_gilded: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.facades.gilded.map, emissive: '#ffe08f',
        emissiveMap: this.facades.gilded.emissive, emissiveIntensity: 0, roughness: 0.58, metalness: 0.16,
      }),
      trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.06 }),
      gold: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.78 }),
      foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
    };

    const bGeo = new THREE.SphereGeometry(0.24, 8, 6);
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
      return ['#d8dee4', '#9ec5e6', '#6eb893', '#e5a467', '#d96b6b'][Math.max(0, Math.min(4, t - 1))];
    }
    if (mode === 'landValue') {
      const lv = Math.max(0, Math.min(1, b.landValue ?? 0.4));
      const c = new THREE.Color('#9aa5b1').lerp(new THREE.Color('#4aa896'), Math.min(1, lv * 1.4)).lerp(new THREE.Color('#ebc34b'), Math.max(0, (lv - 0.6) * 2.5));
      return `#${c.getHexString()}`;
    }
    return BUILDING_COLORS[b.type] ?? '#f0ebe1';
  }

  private wallBucketFor(b: Building): BucketKey {
    const st = b.style ?? 'classic';
    if (st === 'glass') return 'wall_glass';
    if (st === 'brutalist') return 'wall_brutalist';
    if (st === 'gilded') return 'wall_gilded';
    return 'wall_classic';
  }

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
    const yaw = b.facing ?? 0;
    const wb = this.wallBucketFor(b);

    const push = (bucket: BucketKey, geo: THREE.BufferGeometry, color: string) => {
      const colored = colorizeGeo(geo, color, true);
      if (yaw) colored.rotateY(yaw);
      colored.translate(gx, gy, gz);
      buckets[bucket].push(colored);
    };

    // Under construction: timber/steel scaffolding + rotating crane
    if (!b.complete) {
      const ch = Math.max(0.9, Math.max(3.6, h) * b.progress);
      push('trim', makeBox(w * 0.92, ch, d * 0.92, 0, ch * 0.5, 0), baseColor);
      for (const sx of [-w * 0.48, w * 0.48]) {
        for (const sz of [-d * 0.48, d * 0.48]) {
          push('trim', makeBox(0.16, ch + 1.3, 0.16, sx, (ch + 1.3) * 0.5, sz), '#b08968');
        }
      }
      this.spawnCrane(gx + w * 0.35, gy, gz - d * 0.35, ch + 3.6);
      return;
    }

    const cond = b.condition ?? 1;
    const wallCol = cond < 0.7 ? `#${new THREE.Color(baseColor).lerp(new THREE.Color('#7c7469'), (0.7 - cond) * 0.85).getHexString()}` : baseColor;
    const roofCol = b.style === 'brutalist' ? '#6c737d' : b.style === 'eco' ? '#587d56' : b.style === 'gilded' ? '#8c6b43' : (b.id % 3 === 0 ? '#5c6670' : '#b85f46');

    // Tier 4 & 5 Architectural High-Rises & Skyscrapers (with stone podiums & setbacks!)
    const canSkyscraper =
      b.type === 'house' || b.type === 'tenement' || b.type === 'manor' ||
      b.type === 'bank' || b.type === 'market' || b.type === 'theater';

    if (canSkyscraper && tier >= 4) {
      const isGlass = b.style === 'glass' || tier === 5;
      const towerBucket: BucketKey = isGlass ? 'wall_glass' : wb;
      const towerCol = isGlass ? (b.type === 'bank' ? '#e3eff8' : '#e8f2fa') : wallCol;
      const podH = Math.min(4.0, h * 0.2);
      // Warm limestone street-level retail podium + entrance canopy
      push('trim', makeBox(w * 1.04, podH, d * 1.04, 0, podH * 0.5, 0), '#e8e2d5');
      push('trim', makeBox(w * 1.08, 0.32, d * 1.08, 0, podH + 0.16, 0), '#bdb4a4');
      push('trim', makeBox(w * 0.45, 0.22, 1.0, 0, 2.6, d * 0.54), '#495057');

      // Main tower shaft
      const midH = h * 0.56;
      push(towerBucket, makeBox(w * 0.86, midH, d * 0.86, 0, podH + midH * 0.5, 0), towerCol);
      // Upper crown setback
      const topH = h * 0.24;
      push(towerBucket, makeBox(w * 0.65, topH, d * 0.65, 0, podH + midH + topH * 0.5, 0), towerCol);
      const topY = podH + midH + topH;
      push('trim', makeBox(w * 0.69, 0.36, d * 0.69, 0, topY + 0.18, 0), isGlass ? '#748da3' : '#7a756d');

      if (tier >= 5) {
        push('trim', makeHippedRoof(w * 0.46, 2.8, d * 0.46, 0, topY + 0.36, 0), isGlass ? '#94b8d6' : '#8f98a1');
        push('trim', makeCyl(0.06, 0.12, 4.2, 6, 0, topY + 4.2, 0), '#cbd5e1');
        beacons.push(new THREE.Vector3(gx, gy + topY + 6.3, gz));
      } else {
        push('trim', makeBox(w * 0.32, 1.3, d * 0.32, w * 0.1, topY + 0.8, -d * 0.1), '#8c949c');
        beacons.push(new THREE.Vector3(gx, gy + topY + 1.6, gz));
      }
      return;
    }

    switch (b.type) {
      case 'shanty': {
        push('trim', makeBox(w * 0.86, h * 0.84, d * 0.82, 0, h * 0.42, 0, 0.08), '#9b836b');
        push('trim', makeBox(w * 0.96, 0.18, d * 0.92, 0, h * 0.88, 0, -0.05), '#6c757d');
        break;
      }
      case 'house': {
        if (tier >= 3) {
          // Tier 3 Mid-rise urban apartment block with wrought-iron balconies & cornice
          push(wb, makeBox(w * 1.06, h, d * 1.04, 0, h * 0.5, 0), wallCol);
          push('trim', makeBox(w * 1.12, 0.38, d * 1.1, 0, h + 0.19, 0), '#968d80');
          push('trim', makeBox(w * 0.4, 1.0, d * 0.4, w * 0.2, h + 0.7, -d * 0.2), '#7e766b');
          for (let fl = 1; fl <= 2; fl++) {
            push('trim', makeBox(w * 0.72, 0.2, 0.6, 0, h * (0.33 * fl), d * 0.54), '#ded7ca');
          }
        } else if (tier === 2) {
          // Tier 2 Townhouse with pitched gable roof, front stoop & chimney
          push(wb, makeBox(w * 1.05, h, d * 1.02, 0, h * 0.5, 0), wallCol);
          push('trim', makeGableRoof(w * 1.18, 1.85, d * 1.14, 0, h, 0), roofCol);
          push('trim', makeBox(0.42, 1.6, 0.42, w * 0.28, h + 1.1, -d * 0.2), '#8d5b4c');
          push('trim', makeBox(1.4, 0.28, 0.85, 0, 0.14, d * 0.56), '#d6cec0');
        } else {
          // Tier 1 Cottage with pitched gable roof, chimney, porch & front hedge
          push(wb, makeBox(w, h, d, 0, h * 0.5, 0), wallCol);
          push('trim', makeGableRoof(w * 1.16, 1.75, d * 1.14, 0, h, 0), roofCol);
          push('trim', makeBox(0.4, 1.35, 0.4, w * 0.26, h + 1.0, -d * 0.18), '#8c5a48');
          push('trim', makeBox(1.4, 0.24, 0.75, 0, 0.12, d * 0.54), '#d8d0c2');
          push('foliage', makeBox(w * 0.92, 0.42, 0.42, 0, 0.21, d * 0.66), '#5d8f4d');
        }
        break;
      }
      case 'tenement': {
        push(wb, makeBox(w, h, d, 0, h * 0.5, 0), wallCol);
        push('trim', makeBox(w * 1.04, 0.24, d * 1.04, 0, h * 0.35, 0), '#b4ab9c');
        push('trim', makeBox(w * 1.04, 0.24, d * 1.04, 0, h * 0.68, 0), '#b4ab9c');
        push('trim', makeBox(w * 1.08, 0.42, d * 1.08, 0, h + 0.21, 0), '#7d756b');
        push('trim', makeBox(1.3, 1.1, 1.3, w * 0.22, h + 0.75, -d * 0.2), '#756e65');
        push('trim', makeCyl(0.5, 0.5, 1.0, 8, -w * 0.22, h + 1.1, -d * 0.2), '#8d6e63');
        break;
      }
      case 'manor': {
        push('wall_gilded', makeBox(w * 0.68, h, d * 0.72, 0, h * 0.5, 0), '#f6f1e6');
        push('trim', makeHippedRoof(w * 0.76, 1.85, d * 0.8, 0, h, 0), '#6d5c4d');
        push('wall_gilded', makeBox(w * 0.3, h * 0.78, d * 0.62, -w * 0.38, h * 0.39, 0), '#f6f1e6');
        push('wall_gilded', makeBox(w * 0.3, h * 0.78, d * 0.62, w * 0.38, h * 0.39, 0), '#f6f1e6');
        push('trim', makeHippedRoof(w * 0.36, 1.1, d * 0.68, -w * 0.38, h * 0.78, 0), '#6d5c4d');
        push('trim', makeHippedRoof(w * 0.36, 1.1, d * 0.68, w * 0.38, h * 0.78, 0), '#6d5c4d');
        push('foliage', makeBox(w * 0.96, 0.45, 0.45, 0, 0.22, d * 0.48), '#4c7e3e');
        break;
      }
      case 'farm': {
        // Multi-acre polygonal crop field (15x15m) + hedgerows + red timber gable barn + silo!
        const fw = 15.5, fd = 15.5;
        push('trim', makeBox(fw, 0.14, fd, 0, 0.07, 0), '#c8b68e');
        const cropCols = ['#d9b650', '#96bd52', '#a8c658', '#cfa848'];
        for (let r = -2; r <= 2; r++) {
          push('foliage', makeBox(fw * 0.88, 0.18, 1.9, 0, 0.2, r * 2.55), cropCols[(r + 4 + b.id) % cropCols.length]);
        }
        // Timber/hedgerow border
        push('foliage', makeBox(fw, 0.55, 0.45, 0, 0.3, -fd * 0.49), '#4e7a3d');
        push('foliage', makeBox(0.45, 0.55, fd, -fw * 0.49, 0.3, 0), '#4e7a3d');
        // Red timber barn with real gable roof + silo
        push('trim', makeBox(3.4, 2.2, 2.6, -fw * 0.26, 1.15, -fd * 0.26), '#b84c3c');
        push('trim', makeGableRoof(3.8, 1.25, 2.9, -fw * 0.26, 2.25, -fd * 0.26), '#6b4436');
        push('trim', makeCyl(0.7, 0.7, 3.4, 10, -fw * 0.06, 1.7, -fd * 0.28), '#dcd5c7');
        push('trim', makeDome(1.4, 0.8, 1.4, -fw * 0.06, 3.4, -fd * 0.28), '#9aa4ad');
        break;
      }
      case 'mill': {
        push('trim', makeCyl(w * 0.26, w * 0.36, h * 0.9, 10, 0, h * 0.45, 0), '#ede6d8');
        push('trim', makeCyl(0.05, w * 0.34, 1.7, 10, 0, h * 0.9 + 0.85, 0), '#8c5a44');
        const hub = new THREE.Group();
        hub.position.set(gx, gy + h * 0.68, gz + d * 0.32);
        const b1 = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(5.2, 0.34, 0.14), '#7a543c', false), this.mats.trim);
        const b2 = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(0.34, 5.2, 0.14), '#7a543c', false), this.mats.trim);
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
        push('trim', makeGableRoof(w * 1.12, 1.45, d * 1.12, 0, h * 0.92, 0), b.type === 'smithy' ? '#58524c' : roofCol);
        if (b.type === 'bakery' || b.type === 'smithy') {
          push('trim', makeCyl(0.34, 0.44, h * 1.4, 8, w * 0.28, h * 0.78, -d * 0.22), '#7d4430');
        }
        if (b.type === 'tailor_shop' || b.type === 'tavern' || b.type === 'bakery') {
          const awning = b.type === 'tailor_shop' ? '#6c4f96' : b.type === 'tavern' ? '#b84b2a' : '#d49a3a';
          push('trim', makeBox(w * 0.74, 0.26, 0.95, 0, h * 0.38, d * 0.52), awning);
        }
        break;
      }
      case 'lumber_camp': {
        push('trim', makeBox(w * 0.52, 2.2, d * 0.46, -w * 0.18, 1.1, -d * 0.18), '#b88e64');
        push('trim', makeGableRoof(w * 0.6, 1.1, d * 0.54, -w * 0.18, 2.2, -d * 0.18), '#7a4d30');
        for (let i = 0; i < 3; i++) {
          push('trim', makeCyl(0.24, 0.24, 2.8, 7, w * 0.22, 0.36 + i * 0.34, d * 0.18, Math.PI / 2), '#8d5524');
        }
        break;
      }
      case 'mine': {
        push('trim', makeCyl(0.45, 2.4, 3.0, 8, -w * 0.16, 1.5, -d * 0.12), '#888e96');
        push('trim', makeBox(1.5, 1.5, 1.3, -w * 0.16, 0.8, d * 0.12), '#343a40');
        push('trim', makeBox(1.3, 4.2 + tier * 0.7, 1.3, w * 0.22, 2.1 + tier * 0.35, 0), '#6c584c');
        break;
      }
      case 'factory': {
        // Red-brick industrial hall with sawtooth clerestory roof + tapered brick stacks!
        push(wb, makeBox(w, h * 0.78, d, 0, h * 0.39, 0), '#c4836f');
        for (let i = -1; i <= 1; i++) {
          push('trim', makeGableRoof(w * 0.34, 1.35, d * 0.96, i * (w * 0.3), h * 0.78, 0), '#6b727d');
        }
        push('trim', makeCyl(0.32, 0.52, h * 1.65, 10, -w * 0.32, h * 0.88, -d * 0.32), '#8d5b4c');
        push('trim', makeCyl(0.26, 0.44, h * 1.45, 10, -w * 0.12, h * 0.78, -d * 0.32), '#8d5b4c');
        break;
      }
      case 'warehouse': {
        push(wb, makeBox(w * 0.74, h * 0.88, d, -w * 0.12, h * 0.44, 0), '#d6cbb8');
        push('trim', makeGableRoof(w * 0.8, 1.1, d * 1.04, -w * 0.12, h * 0.88, 0), '#7c766d');
        push('trim', makeCyl(0.82, 0.82, h * 1.08, 10, w * 0.28, h * 0.54, -d * 0.2), '#b8b2a6');
        push('trim', makeCyl(0.82, 0.82, h * 1.08, 10, w * 0.28, h * 0.54, d * 0.2), '#b8b2a6');
        break;
      }
      case 'market': {
        push('trim', makeBox(w, 0.24, d, 0, 0.12, 0), '#e8e0cc');
        if (tier >= 2) {
          push(wb, makeBox(w * 0.86, h * 0.84, d * 0.86, 0, h * 0.42 + 0.2, 0), wallCol);
          push('trim', makeDome(w * 0.66, 2.2, d * 0.66, 0, h * 0.84 + 0.2, 0), '#7ba7bd');
        } else {
          const stallColors = ['#c95344', '#4d9658', '#d98a2b', '#4d6ea8'];
          let si = 0;
          for (const sx of [-w * 0.24, w * 0.24]) {
            for (const sz of [-d * 0.24, d * 0.24]) {
              push('trim', makeBox(2.2, 1.1, 1.85, sx, 0.66, sz), '#c7b596');
              push('trim', makeGableRoof(2.5, 0.78, 2.1, sx, 1.22, sz), stallColors[si++ % 4]);
            }
          }
        }
        break;
      }
      case 'bank': {
        push('trim', makeBox(w * 1.06, 0.55, d * 1.06, 0, 0.28, 0), '#dcd8ce');
        push('wall_gilded', makeBox(w * 0.88, h * 0.84, d * 0.82, 0, h * 0.48, -d * 0.05), '#f2ece1');
        for (let i = -1.5; i <= 1.5; i += 1) {
          push('trim', makeCyl(0.22, 0.25, h * 0.82, 8, i * (w * 0.22), h * 0.46, d * 0.4), '#f8f6f0');
        }
        push('trim', makeGableRoof(w * 0.96, 1.3, d * 0.94, 0, h * 0.9, -d * 0.02), '#919aa3');
        break;
      }
      case 'theater': {
        push(wb, makeBox(w, h * 0.84, d, 0, h * 0.42, 0), '#f2e8dc');
        push('trim', makeDome(w * 0.64, 2.2, d * 0.64, 0, h * 0.84, 0), '#7d9e8c');
        push('trim', makeBox(w * 0.64, 0.4, 0.95, 0, h * 0.36, d * 0.52), '#b84a5e');
        break;
      }
      case 'clinic': {
        // Clean modern limestone medical pavilion with terracotta roof (no giant red + slab!)
        push(wb, makeBox(w, h * 0.88, d, 0, h * 0.44, 0), '#f5f6f8');
        push('trim', makeHippedRoof(w * 1.08, 1.15, d * 1.08, 0, h * 0.88, 0), '#7c8894');
        push('trim', makeBox(2.4, 0.24, 1.0, 0, 2.1, d * 0.54), '#495057');
        break;
      }
      case 'school': {
        push(wb, makeBox(w, h * 0.86, d, 0, h * 0.43, 0), '#ebd9c8');
        push('trim', makeGableRoof(w * 1.08, 1.3, d * 1.08, 0, h * 0.86, 0), '#64748b');
        push('trim', makeBox(1.3, 1.4, 1.3, 0, h + 0.9, 0), '#f5f2ea');
        push('trim', makeHippedRoof(1.5, 1.0, 1.5, 0, h + 1.6, 0), '#52606d');
        break;
      }
      case 'university': {
        // Limestone & brick quadrangle with slate hipped roof & clocktower
        push(wb, makeBox(w, h * 0.8, d, 0, h * 0.4, 0), '#ebe3d5');
        push('trim', makeHippedRoof(w * 1.06, 1.6, d * 1.06, 0, h * 0.8, 0), '#5a6675');
        push('trim', makeBox(2.0, 2.8, 2.0, 0, h * 0.8 + 1.4, 0), '#f2ece1');
        push('trim', makeHippedRoof(2.2, 1.6, 2.2, 0, h * 0.8 + 2.8, 0), '#6e9485');
        break;
      }
      case 'temple': {
        push('wall_gilded', makeBox(w * 0.76, h * 0.64, d * 0.82, 0, h * 0.32, 0.5), '#f5efe4');
        push('trim', makeGableRoof(w * 0.86, 1.45, d * 0.88, 0, h * 0.64, 0.5), '#8c7258');
        push('wall_gilded', makeBox(2.1, h * 1.08, 2.1, 0, h * 0.54, -d * 0.28), '#f5efe4');
        push('trim', makeHippedRoof(2.2, 3.2, 2.2, 0, h * 1.08, -d * 0.28), '#6b8e7e');
        break;
      }
      case 'townhall': {
        // Grand Capitol: stone steps, 4-column classical portico, copper-patina ribbed dome + waving flag!
        push('trim', makeBox(w * 1.12, 0.7, d * 1.16, 0, 0.35, 0.2), '#ded8cc');
        push('wall_gilded', makeBox(w * 0.94, h * 0.66, d * 0.84, 0, h * 0.38, -0.15), '#f5f0e4');
        // Classical front portico with 4 columns & pediment
        for (let i = -1.5; i <= 1.5; i += 1) {
          push('trim', makeCyl(0.22, 0.25, h * 0.6, 8, i * 1.25, h * 0.35, d * 0.42), '#faf7f0');
        }
        push('trim', makeGableRoof(w * 0.72, 1.2, 1.6, 0, h * 0.66, d * 0.38), '#e6dfd1');
        // Colonnaded drum + verdigris copper dome + gilded lantern!
        push('trim', makeCyl(w * 0.3, w * 0.32, h * 0.24, 14, 0, h * 0.78, -0.15), '#efe9dc');
        push('trim', makeDome(w * 0.56, h * 0.44, d * 0.56, 0, h * 0.88, -0.15), '#689c8a');
        push('gold', makeCyl(0.14, 0.18, 1.6, 8, 0, h * 1.14, -0.15), '#d4af37');
        push('gold', makeCyl(0.06, 0.08, 2.4, 6, 0, h * 1.28, -0.15), '#e9c46a');
        const ruling = this.sim.faction(this.sim.state.gov.rulingFactionId);
        this.spawnFlag(gx, gy + h * 1.38, gz - 0.15, ruling?.color ?? '#3b5bdb');
        break;
      }
      case 'guardhouse': {
        push(wb, makeBox(w * 0.86, h * 0.84, d * 0.86, 0, h * 0.42, 0), '#d4dae3');
        for (const sx of [-w * 0.38, w * 0.38]) {
          for (const sz of [-d * 0.38, d * 0.38]) {
            push('trim', makeBox(1.2, h * 1.05, 1.2, sx, h * 0.52, sz), '#7c8aa6');
          }
        }
        break;
      }
      case 'prison': {
        push('wall_brutalist', makeBox(w, h * 0.88, d, 0, h * 0.44, 0), '#b8bec7');
        push('trim', makeBox(1.4, h * 1.28, 1.4, -w * 0.38, h * 0.64, -d * 0.38), '#7a828a');
        push('trim', makeBox(1.4, h * 1.28, 1.4, w * 0.38, h * 0.64, d * 0.38), '#7a828a');
        break;
      }
      case 'yard': {
        push('trim', makeBox(w, 0.25, d, 0, 0.12, 0), '#dfd0b4');
        this.spawnCrane(gx - w * 0.22, gy, gz - d * 0.22, 6.2);
        break;
      }
      case 'plaza': {
        push('trim', makeBox(w * 1.2, 0.22, d * 1.2, 0, 0.11, 0), '#ebe5d8');
        push('trim', makeCyl(2.2, 2.4, 0.5, 18, 0, 0.45, 0), '#d5cfc2');
        push('wall_glass', makeCyl(1.9, 1.9, 0.18, 18, 0, 0.68, 0), '#6ab0d6');
        push('trim', makeCyl(0.32, 0.45, 1.5, 10, 0, 1.25, 0), '#e2ddd2');
        break;
      }
      case 'park': {
        push('foliage', makeBox(w * 1.15, 0.22, d * 1.15, 0, 0.11, 0), '#7eb55e');
        push('trim', makeBox(w * 0.95, 0.26, 1.2, 0, 0.15, 0), '#e5dccb');
        push('trim', makeBox(1.2, 0.26, d * 0.95, 0, 0.15, 0), '#e5dccb');
        for (const [tx, tz] of [[-2.8, -2.8], [2.8, -2.8], [-2.8, 2.8], [2.8, 2.8]]) {
          push('trim', makeCyl(0.18, 0.24, 1.5, 6, tx, 0.85, tz), '#7c5838');
          push('foliage', makeDome(2.2, 2.5, 2.2, tx, 1.5, tz), '#4c823d');
        }
        break;
      }
      case 'transit': {
        push('trim', makeBox(w, 0.28, d, 0, 0.14, 0), '#d8e0e8');
        push('wall_glass', makeBox(w * 0.86, h * 0.72, d * 0.76, 0, h * 0.36 + 0.28, 0), '#cce2f2');
        push('trim', makeDome(w * 0.92, 2.0, d * 0.84, 0, h * 0.72 + 0.28, 0), '#56697d');
        break;
      }
      case 'monument': {
        push('trim', makeBox(w * 0.78, 0.9, d * 0.78, 0, 0.45, 0), '#dcd6c8');
        push('trim', makeBox(w * 0.48, 1.3, d * 0.48, 0, 1.45, 0), '#cbc4b4');
        push('trim', makeBox(1.3, h * 0.82, 1.3, 0, h * 0.55, 0), '#ece7dc');
        push('gold', makeHippedRoof(1.45, 1.4, 1.45, 0, h * 0.96, 0), '#e6b830');
        break;
      }
      case 'statue': {
        const sc = b.statueScale ?? 1.5;
        push('trim', makeBox(w * 0.85, 1.5 * sc, d * 0.85, 0, 0.75 * sc, 0), '#e4ded0');
        push('trim', makeBox(w * 0.56, 1.2 * sc, d * 0.56, 0, 2.1 * sc, 0), '#d2cab8');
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
    const mast = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(0.42, height, 0.42), '#e69900', false), this.mats.trim);
    mast.position.y = height * 0.5;
    mast.castShadow = true;
    const jibPivot = new THREE.Group();
    jibPivot.position.y = height;
    const jib = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(6.2, 0.35, 0.35), '#e69900', false), this.mats.trim);
    jib.position.x = 1.4;
    const counter = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(1.0, 0.7, 0.7), '#6c757d', false), this.mats.trim);
    counter.position.x = -1.6;
    jibPivot.add(jib, counter);
    g.add(mast, jibPivot);
    this.dynamicGroup.add(g);
    this.cranes.push(jibPivot);
  }

  private spawnFlag(x: number, y: number, z: number, color: string) {
    const geo = new THREE.PlaneGeometry(2.6, 1.4, 6, 2);
    geo.translate(1.3, 0, 0);
    const mat = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.6 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    this.dynamicGroup.add(mesh);
    this.flags.push({ mesh, basePos: new Float32Array(geo.attributes.position.array) });
  }

  private spawnRallyStage(x: number, z: number, color: string) {
    const gy = bilinearHeight(this.sim.state.terrain, x, z);
    const g = new THREE.Group();
    g.position.set(x, gy, z);
    const deck = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(4.8, 0.55, 3.2), '#ded6c6', false), this.mats.trim);
    deck.position.y = 0.28;
    const podium = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(0.9, 1.1, 0.7), '#52606d', false), this.mats.trim);
    podium.position.set(0, 1.0, 0.8);
    const banner = new THREE.Mesh(colorizeGeo(new THREE.BoxGeometry(4.4, 1.4, 0.2), color, false), this.mats.trim);
    banner.position.set(0, 1.5, -1.2);
    g.add(deck, podium, banner);
    this.dynamicGroup.add(g);
  }

  private clearDynamic() {
    while (this.dynamicGroup.children.length) {
      const c = this.dynamicGroup.children[0];
      this.dynamicGroup.remove(c);
      c.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    }
    this.spinners = [];
    this.cranes = [];
    this.flags = [];
  }

  sync(colorMode: BuildingColorMode) {
    const s = this.sim.state;
    const rulingColor = this.sim.faction(s.gov.rulingFactionId)?.color ?? '0';
    const rally = s.candidate?.activeRally && s.candidate.activeRally.untilDay >= s.day ? s.candidate.activeRally : null;
    let hash = `${colorMode}|${s.buildings.length}|${s.urban?.upgradesCount ?? 0}|${s.urban?.era ?? 'p'}|${rulingColor}|${rally ? rally.x + ',' + rally.z : ''}`;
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
    if (rally) this.spawnRallyStage(rally.x, rally.z, rally.color);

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

    this.beaconCount = Math.min(128, beacons.length);
    for (let i = 0; i < this.beaconCount; i++) {
      this.tmpMat.makeTranslation(beacons[i].x, beacons[i].y, beacons[i].z);
      this.beaconMesh.setMatrixAt(i, this.tmpMat);
    }
    this.beaconMesh.count = this.beaconCount;
    this.beaconMesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, nightFactor: number, timeSec: number) {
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
