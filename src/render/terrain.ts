import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Simulation } from '../sim/simulation';
import { TERRAIN_HALF, terrainAt } from '../sim/terrain';
import { districtKeyOf, districtMap } from '../sim/districts';
import { landValueAt, pollutionAt } from '../sim/urban';
import type { Season } from '../sim/environment';

const TREES_MAX = 1500;
const ROCKS_MAX = 480;
const TRAIL_RES = 256;
const POL_RES = 96;

export type PoliticsMode = 'off' | 'econ' | 'auth' | 'trad' | 'wealth' | 'landValue' | 'pollution';

const POL_COLORS: Record<'econ' | 'auth' | 'trad', [string, string]> = {
  econ: ['#e06c60', '#5b8bd9'],
  auth: ['#5bb573', '#9d6cc9'],
  trad: ['#7974d6', '#e09d46'],
};

const SEASON_TINT: Record<Season, string> = {
  spring: '#f4f8eb', summer: '#edf3dd', autumn: '#f5ecda', winter: '#eef3f8',
};
const TREE_TINT: Record<Season, string> = {
  spring: '#5d8a47', summer: '#44763c', autumn: '#c47a32', winter: '#8f9aa3',
};

const WATER_VERT = /* glsl */ `
  varying vec2 vWorldXZ;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldXZ = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  varying vec2 vWorldXZ;
  void main() {
    float w1 = sin(vWorldXZ.x * 0.22 + uTime * 1.4 + vWorldXZ.y * 0.14);
    float w2 = cos(vWorldXZ.x * 0.13 - uTime * 1.1 + vWorldXZ.y * 0.27);
    float ripple = (w1 + w2) * 0.5;
    vec3 dayDeep = vec3(0.24, 0.55, 0.72);
    vec3 dayShallow = vec3(0.42, 0.74, 0.84);
    vec3 nightCol = vec3(0.11, 0.21, 0.34);
    vec3 col = mix(dayDeep, dayShallow, smoothstep(-0.6, 0.8, ripple));
    float spec = pow(max(0.0, ripple), 5.0) * 0.28 * (1.0 - uNight * 0.7);
    col = mix(col, nightCol, uNight * 0.68) + vec3(spec);
    gl_FragColor = vec4(col, 0.76);
  }
`;

/**
 * Reengineered Sunlit Miniature Terrain, Animated GLSL River, Dynamic Road Network,
 * Era-Evolving Bridges, Multi-Species Trees, Streetlamps & Spatial Overlays.
 */
export class TerrainRenderer {
  group = new THREE.Group();
  private ground!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private water!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private waterUniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
  private trees!: THREE.InstancedMesh;
  private trunks!: THREE.InstancedMesh;
  private rocks!: THREE.InstancedMesh;
  private vegSig = -1;
  private trailCanvas = document.createElement('canvas');
  private trailCtx!: CanvasRenderingContext2D;
  private trailTex!: THREE.CanvasTexture;
  private trailDecay = 0;
  private trailTick = 0;
  private polCanvas = document.createElement('canvas');
  private polCtx!: CanvasRenderingContext2D;
  private polTex!: THREE.CanvasTexture;
  private polMesh!: THREE.Mesh;
  private polDay = -1;
  politicsMode: PoliticsMode = 'off';
  private bridges = new THREE.Group();
  private roadsMesh: THREE.Mesh | null = null;
  private lampsMesh!: THREE.InstancedMesh;
  private lampCount = 0;
  private lastRoadSig = '';
  private lastBridgeEra = '';
  private seasonTint = new THREE.Color('#ffffff');
  private seasonTreeTint = new THREE.Color('#5d8a47');
  private tmpTargetCol = new THREE.Color();

  constructor(private sim: Simulation, scene: THREE.Scene) {
    this.buildGround();
    this.buildWater();
    this.buildVegetation();
    this.buildPolitics();
    this.buildBridges();
    this.buildLamps();
    this.buildRoads();
    this.buildTrails();
    scene.add(this.group);
  }

  setSimulation(sim: Simulation) {
    this.sim = sim;
    this.vegSig = -1;
    this.polDay = -1;
    this.lastRoadSig = '';
    this.lastBridgeEra = '';
    this.trailCtx.clearRect(0, 0, TRAIL_RES, TRAIL_RES);
    this.trailTex.needsUpdate = true;
    this.buildGround();
    this.buildVegetation();
    this.buildBridges();
    this.buildRoads();
  }

  private buildGround() {
    const t = this.sim.state.terrain;
    const ext = TERRAIN_HALF * 2;
    const seg = Math.min(180, t.size);
    const geo = new THREE.PlaneGeometry(ext, ext, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const meadow = new THREE.Color('#bfd49a');
    const richSoil = new THREE.Color('#a8c77b');
    const highland = new THREE.Color('#cfc9b4');
    const townBase = new THREE.Color('#d7d7c6');
    const riverbed = new THREE.Color('#8ea5b0');

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = bilinearHeight(t, x, z);
      pos.setY(i, h);
      const w = terrainAt(t, 'water', { x, z });
      if (w > 0) {
        c.copy(riverbed);
      } else {
        const soil = terrainAt(t, 'soil', { x, z });
        const dist = Math.hypot(x, z);
        const urbanBlend = Math.max(0, 1 - dist / 76);
        c.copy(meadow).lerp(richSoil, soil * 0.55);
        c.lerp(townBase, urbanBlend * 0.52);
        if (h > 0.8) c.lerp(highland, Math.min(0.85, (h - 0.8) / 4.5));
      }
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.0 });
    if (this.ground) { this.group.remove(this.ground); this.ground.geometry.dispose(); this.ground.material.dispose(); }
    this.ground = new THREE.Mesh(geo, mat);
    this.ground.receiveShadow = true;
    this.group.add(this.ground);
  }

  private buildWater() {
    const ext = TERRAIN_HALF * 2;
    const geo = new THREE.PlaneGeometry(ext, ext);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.water = new THREE.Mesh(geo, mat);
    this.water.position.y = -0.52;
    this.water.renderOrder = 1;
    this.group.add(this.water);
  }

  private scatter(cell: number, i: number, salt: number): [number, number] {
    const n = this.sim.state.terrain.size;
    const cx = (cell % n + 0.5) * this.sim.state.terrain.cellSize - TERRAIN_HALF;
    const cz = (Math.floor(cell / n) + 0.5) * this.sim.state.terrain.cellSize - TERRAIN_HALF;
    const h = (x: number) => { const s = Math.sin(x * 127.1 + cell * 311.7 + salt * 74.7) * 43758.5; return s - Math.floor(s); };
    return [cx + (h(i * 2 + 1) - 0.5) * 3.6, cz + (h(i * 2 + 2) - 0.5) * 3.6];
  }

  private buildVegetation() {
    const t = this.sim.state.terrain;
    if (this.trees) { this.group.remove(this.trees, this.trunks); this.trees.dispose(); this.trunks.dispose(); }
    if (this.rocks) { this.group.remove(this.rocks); this.rocks.dispose(); }

    const c1 = new THREE.ConeGeometry(1.25, 2.4, 7);
    c1.translate(0, 2.0, 0);
    const c2 = new THREE.ConeGeometry(0.92, 2.0, 7);
    c2.translate(0, 3.2, 0);
    const canopyGeo = mergeGeometries([c1, c2], false)!;
    c1.dispose(); c2.dispose();

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.3, 6);
    trunkGeo.translate(0, 0.65, 0);

    this.trees = new THREE.InstancedMesh(canopyGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }), TREES_MAX);
    this.trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#7a5838', roughness: 0.92 }), TREES_MAX);

    const rockGeo = new THREE.DodecahedronGeometry(0.85);
    this.rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: '#949ba3', roughness: 0.9 }), ROCKS_MAX);

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const col = new THREE.Color();
    let ti = 0, ri = 0;

    // Step across finer 4m cells cleanly
    const stride = t.size > 100 ? 3 : 1;
    for (let i = 0; i < t.forest.length && (ti < TREES_MAX || ri < ROCKS_MAX); i += stride) {
      const f = t.forest[i];
      if (f > 0.26 && ti < TREES_MAX) {
        const nTrees = Math.min(TREES_MAX - ti, Math.round(1 + f * 2.2));
        for (let k = 0; k < nTrees; k++) {
          const [x, z] = this.scatter(i, k, 1);
          if (terrainAt(t, 'water', { x, z }) > 0 || bilinearHeight(t, x, z) < -0.15) continue;
          if (Math.hypot(x, z) < 75) continue; // keep urban blocks clear of wild forest trees
          p.set(x, bilinearHeight(t, x, z), z);
          const sz = 0.72 + f * 0.62 + ((i * 31 + k * 17) % 10) / 28;
          sc.set(sz, sz * (0.9 + ((i + k) % 4) * 0.08), sz);
          m.compose(p, q, sc);
          this.trees.setMatrixAt(ti, m);
          this.trunks.setMatrixAt(ti, m);
          const v = 0.88 + ((i * 13 + k * 7) % 10) * 0.024;
          col.setRGB(v, Math.min(1, v * 1.04), v * 0.94);
          this.trees.setColorAt(ti, col);
          ti++;
        }
      }
      const o = t.ore[i];
      if (o > 0.38 && ri < ROCKS_MAX) {
        const [x, z] = this.scatter(i, 0, 9);
        if (terrainAt(t, 'water', { x, z }) > 0 || Math.hypot(x, z) < 70) continue;
        p.set(x, bilinearHeight(t, x, z) + 0.24, z);
        sc.setScalar(0.65 + o * 0.8);
        m.compose(p, q, sc);
        this.rocks.setMatrixAt(ri++, m);
      }
    }
    this.trees.count = ti;
    this.trunks.count = ti;
    this.trees.castShadow = true;
    this.trees.receiveShadow = true;
    this.rocks.count = ri;
    this.rocks.castShadow = true;
    if (this.trees.instanceColor) this.trees.instanceColor.needsUpdate = true;
    this.group.add(this.trees, this.trunks, this.rocks);
  }

  private buildLamps() {
    const geo = new THREE.SphereGeometry(0.24, 6, 5);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffe08a' });
    this.lampsMesh = new THREE.InstancedMesh(geo, mat, 220);
    this.lampsMesh.count = 0;
    this.group.add(this.lampsMesh);
  }

  /** Terrain-conforming continuous road & sidewalk ribbons + rounded intersection pads. */
  private buildRoads() {
    const roads = this.sim.state.urban?.roads ?? [];
    const era = this.sim.state.urban?.era ?? 'pastoral';
    const sig = `${roads.length}|${era}`;
    if (sig === this.lastRoadSig) return;
    this.lastRoadSig = sig;

    if (this.roadsMesh) {
      this.group.remove(this.roadsMesh);
      this.roadsMesh.geometry.dispose();
      (this.roadsMesh.material as THREE.Material).dispose();
      this.roadsMesh = null;
    }
    if (!roads.length) {
      this.lampsMesh.count = 0;
      return;
    }

    const posArr: number[] = [];
    const colArr: number[] = [];
    const lampPts: THREE.Vector3[] = [];
    const col = new THREE.Color();
    const sideCol = new THREE.Color('#dad5c7');
    const t = this.sim.state.terrain;

    const pushQuad = (
      x1: number, y1: number, z1: number,
      x2: number, y2: number, z2: number,
      x3: number, y3: number, z3: number,
      x4: number, y4: number, z4: number,
      c: THREE.Color,
    ) => {
      posArr.push(x1, y1, z1, x2, y2, z2, x3, y3, z3, x1, y1, z1, x3, y3, z3, x4, y4, z4);
      for (let k = 0; k < 6; k++) colArr.push(c.r, c.g, c.b);
    };

    for (let i = 0; i < roads.length; i++) {
      const r = roads[i];
      const dx = r.x2 - r.x1;
      const dz = r.z2 - r.z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const nx = -dz / len;
      const nz = dx / len;
      const halfW = r.tier === 4 ? 2.5 : r.tier === 3 ? 2.0 : r.tier === 2 ? 1.55 : 1.05;
      const sideW = r.tier >= 2 ? halfW + 0.85 : halfW;

      const hex = r.tier === 4 ? '#4d5561' : r.tier === 3 ? '#626975' : r.tier === 2 ? '#9c9487' : '#c2b499';
      col.set(hex);

      // Subdivide long segments so road ribbons hug terrain undulations smoothly
      const steps = Math.max(1, Math.ceil(len / 8));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        const ax = r.x1 + dx * t0, az = r.z1 + dz * t0;
        const bx = r.x1 + dx * t1, bz = r.z1 + dz * t1;
        const ay = Math.max(-0.2, bilinearHeight(t, ax, az)) + 0.08;
        const by = Math.max(-0.2, bilinearHeight(t, bx, bz)) + 0.08;

        // Sidewalk ribbon underneath
        if (r.tier >= 2) {
          pushQuad(
            ax - nx * sideW, ay - 0.01, az - nz * sideW,
            ax + nx * sideW, ay - 0.01, az + nz * sideW,
            bx + nx * sideW, by - 0.01, bz + nz * sideW,
            bx - nx * sideW, by - 0.01, bz - nz * sideW,
            sideCol,
          );
        }
        // Road carriageway
        pushQuad(
          ax - nx * halfW, ay + 0.02, az - nz * halfW,
          ax + nx * halfW, ay + 0.02, az + nz * halfW,
          bx + nx * halfW, by + 0.02, bz + nz * halfW,
          bx - nx * halfW, by + 0.02, bz - nz * halfW,
          col,
        );
      }

      if (r.tier >= 2 && i % 2 === 0 && lampPts.length < 220) {
        const mx = (r.x1 + r.x2) * 0.5, mz = (r.z1 + r.z2) * 0.5;
        const my = Math.max(0, bilinearHeight(t, mx, mz));
        lampPts.push(new THREE.Vector3(mx + nx * (halfW + 0.55), my + 2.1, mz + nz * (halfW + 0.55)));
      }
    }

    if (posArr.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
      geo.computeVertexNormals();
      this.roadsMesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          vertexColors: true, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        }),
      );
      this.roadsMesh.receiveShadow = true;
      this.group.add(this.roadsMesh);
    }

    const m = new THREE.Matrix4();
    this.lampCount = lampPts.length;
    for (let i = 0; i < this.lampCount; i++) {
      m.makeTranslation(lampPts[i].x, lampPts[i].y, lampPts[i].z);
      this.lampsMesh.setMatrixAt(i, m);
    }
    this.lampsMesh.count = this.lampCount;
    this.lampsMesh.instanceMatrix.needsUpdate = true;
  }

  /** Era-evolving bridges spanning cleanly across the 16-19m spline river. */
  private buildBridges() {
    const era = this.sim.state.urban?.era ?? 'pastoral';
    if (this.lastBridgeEra === era && this.bridges.children.length > 0) return;
    this.lastBridgeEra = era;

    while (this.bridges.children.length) {
      const c = this.bridges.children[0];
      this.bridges.remove(c);
    }
    const t = this.sim.state.terrain;
    const river = t.river ?? [];
    const deckColor = era === 'pastoral' ? '#a6825c' : era === 'industrial' ? '#8c8a85' : '#5e6673';
    const railColor = era === 'pastoral' ? '#7d5e3f' : era === 'industrial' ? '#6c757d' : '#b85042';

    for (const bp of t.bridges ?? []) {
      let ni = 0, nd = Infinity;
      for (let i = 0; i < river.length; i++) {
        const d = Math.hypot(river[i].x - bp.x, river[i].z - bp.z);
        if (d < nd) { nd = d; ni = i; }
      }
      const a = river[Math.max(0, ni - 1)], b = river[Math.min(river.length - 1, ni + 1)];
      const ang = Math.atan2(b.z - a.z, b.x - a.x);
      const g = new THREE.Group();
      const deckMat = new THREE.MeshStandardMaterial({ color: deckColor, roughness: 0.82 });
      const railMat = new THREE.MeshStandardMaterial({ color: railColor, roughness: 0.65, metalness: era === 'modern' || era === 'metropolis' ? 0.45 : 0.05 });

      const deck = new THREE.Mesh(new THREE.BoxGeometry(25, 0.55, 5.4), deckMat);
      deck.castShadow = deck.receiveShadow = true;
      g.add(deck);
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(25, 0.95, 0.36), railMat);
        rail.position.set(0, 0.6, side * 2.5);
        g.add(rail);
        if (era === 'modern' || era === 'metropolis') {
          const arch = new THREE.Mesh(new THREE.BoxGeometry(17, 0.35, 0.32), railMat);
          arch.position.set(0, 3.2, side * 2.5);
          g.add(arch);
          for (const px of [-8, 0, 8]) {
            const strut = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.7, 0.32), railMat);
            strut.position.set(px, 1.9, side * 2.5);
            g.add(strut);
          }
        }
      }
      for (const end of [-11, 0, 11]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.2, 5.0), railMat);
        post.position.set(end, -0.6, 0);
        g.add(post);
      }
      g.position.set(bp.x, 0.14, bp.z);
      g.rotation.y = -ang + Math.PI / 2;
      this.bridges.add(g);
    }
    if (!this.bridges.parent) this.group.add(this.bridges);
  }

  private paintPolitics() {
    const ctx = this.polCtx;
    ctx.clearRect(0, 0, POL_RES, POL_RES);
    const mode = this.politicsMode;
    if (mode === 'off') { this.polMesh.visible = false; this.polDay = this.sim.state.day; return; }
    const dm = districtMap(this.sim);
    const ws = [...dm.values()].map(d => d.wealth).sort((a, b) => a - b);
    const med = ws[Math.floor(ws.length / 2)] ?? 1;
    const k = POL_RES / (TERRAIN_HALF * 2);

    for (let py = 0; py < POL_RES; py++) {
      for (let pxx = 0; pxx < POL_RES; pxx++) {
        const wx = (pxx + 0.5) / k - TERRAIN_HALF, wz = (py + 0.5) / k - TERRAIN_HALF;
        if (mode === 'landValue') {
          const lv = landValueAt(this.sim.state.urban, { x: wx, z: wz });
          if (lv < 0.24) continue;
          ctx.fillStyle = lv > 0.65 ? '#f4c430' : '#2a9d8f';
          ctx.globalAlpha = Math.min(0.58, (lv - 0.2) * 0.72);
          ctx.fillRect(pxx, py, 1, 1);
          continue;
        }
        if (mode === 'pollution') {
          const pol = pollutionAt(this.sim.state.urban, { x: wx, z: wz });
          if (pol < 0.05) continue;
          ctx.fillStyle = '#9c4a2e';
          ctx.globalAlpha = Math.min(0.65, pol * 0.85);
          ctx.fillRect(pxx, py, 1, 1);
          continue;
        }
        const d = dm.get(districtKeyOf({ x: wx, z: wz }));
        if (!d || d.homes === 0) continue;
        let v: number, lo: string, hi: string;
        if (mode === 'wealth') {
          v = Math.max(-1, Math.min(1, (d.wealth / Math.max(1e-6, med) - 1) * 1.4));
          lo = '#d98a4a'; hi = '#4fa876';
        } else {
          v = Math.max(-1, Math.min(1, d.lean[mode]));
          [lo, hi] = POL_COLORS[mode];
        }
        const alpha = Math.min(0.58, 0.16 + Math.abs(v) * 0.52);
        ctx.fillStyle = v < 0 ? lo : hi;
        ctx.globalAlpha = alpha;
        ctx.fillRect(pxx, py, 1, 1);
      }
    }
    ctx.globalAlpha = 1;
    this.polTex.needsUpdate = true;
    this.polMesh.visible = true;
    this.polDay = this.sim.state.day;
  }

  private buildPolitics() {
    this.polCanvas.width = this.polCanvas.height = POL_RES;
    this.polCtx = this.polCanvas.getContext('2d')!;
    this.polTex = new THREE.CanvasTexture(this.polCanvas);
    this.polTex.minFilter = THREE.LinearFilter;
    this.polTex.magFilter = THREE.LinearFilter;
    const ext = TERRAIN_HALF * 2;
    const geo = new THREE.PlaneGeometry(ext, ext);
    geo.rotateX(-Math.PI / 2);
    this.polMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.polTex, transparent: true, opacity: 0.72, depthWrite: false }));
    this.polMesh.position.y = 0.24;
    this.polMesh.renderOrder = 3;
    this.polMesh.visible = false;
    this.group.add(this.polMesh);
  }

  setPoliticsMode(mode: PoliticsMode) {
    this.politicsMode = mode;
    this.polDay = -1;
    this.paintPolitics();
  }

  private buildTrails() {
    this.trailCanvas.width = this.trailCanvas.height = TRAIL_RES;
    this.trailCtx = this.trailCanvas.getContext('2d')!;
    this.trailTex = new THREE.CanvasTexture(this.trailCanvas);
    const ext = TERRAIN_HALF * 2;
    const geo = new THREE.PlaneGeometry(ext, ext);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: this.trailTex, transparent: true, opacity: 0.35, depthWrite: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.14;
    mesh.renderOrder = 2;
    this.group.add(mesh);
  }

  /** Throttled foot-traffic trail painter (runs at ~4 Hz instead of 60 Hz for smooth FPS). */
  private trackTrails(dt: number) {
    this.trailTick += dt;
    if (this.trailTick < 0.25) return;
    this.trailTick = 0;

    const ctx = this.trailCtx;
    const k = TRAIL_RES / (TERRAIN_HALF * 2);
    ctx.fillStyle = 'rgba(92,82,66,0.06)';
    const agents = this.sim.state.agents;
    // Sample stride for 3,000-pop cities so trail drawing stays <0.1ms
    const stride = agents.length > 800 ? 3 : 1;
    for (let i = 0; i < agents.length; i += stride) {
      const a = agents[i];
      if (a.activity === 'sleep' || a.activity === 'home' || a.activity === 'jailed') continue;
      ctx.fillRect((a.pos.x + TERRAIN_HALF) * k - 0.6, (a.pos.z + TERRAIN_HALF) * k - 0.6, 1.2, 1.2);
    }
    this.trailDecay += 0.25;
    if (this.trailDecay > 2.5) {
      this.trailDecay = 0;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,0.025)';
      ctx.fillRect(0, 0, TRAIL_RES, TRAIL_RES);
      ctx.globalCompositeOperation = 'source-over';
    }
    this.trailTex.needsUpdate = true;
  }

  update(dt: number, season: Season, nightFactor: number, timeSec: number) {
    this.waterUniforms.uTime.value = timeSec;
    this.waterUniforms.uNight.value = nightFactor;

    this.tmpTargetCol.set(SEASON_TINT[season]);
    this.seasonTint.lerp(this.tmpTargetCol, Math.min(1, dt * 1.5));
    this.ground.material.color.copy(this.seasonTint);

    this.tmpTargetCol.set(TREE_TINT[season]);
    this.seasonTreeTint.lerp(this.tmpTargetCol, Math.min(1, dt * 1.5));
    (this.trees.material as THREE.MeshStandardMaterial).color.copy(this.seasonTreeTint);

    // Streetlamps turn on at dusk!
    this.lampsMesh.visible = nightFactor > 0.22 && this.lampCount > 0;

    this.trackTrails(dt);
    this.buildRoads();
    this.buildBridges();
    if (this.politicsMode !== 'off' && this.sim.state.day !== this.polDay) this.paintPolitics();

    const t = this.sim.state.terrain;
    let sig = 0;
    for (let i = 0; i < t.forest.length; i += 4) sig += t.forest[i] + t.ore[i];
    const sigI = Math.round(sig * 2);
    if (sigI !== this.vegSig) { this.vegSig = sigI; this.buildVegetation(); }
  }
}

export function bilinearHeight(t: { size: number; cellSize: number; height: number[] }, x: number, z: number): number {
  const gx = (x + TERRAIN_HALF) / t.cellSize - 0.5;
  const gy = (z + TERRAIN_HALF) / t.cellSize - 0.5;
  const n = t.size;
  const x0 = Math.max(0, Math.min(n - 2, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(n - 2, Math.floor(gy)));
  const tx = Math.max(0, Math.min(1, gx - x0)), ty = Math.max(0, Math.min(1, gy - y0));
  const i = y0 * n + x0;
  const a = t.height[i] + (t.height[i + 1] - t.height[i]) * tx;
  const b = t.height[i + n] + (t.height[i + n + 1] - t.height[i + n]) * tx;
  return a + (b - a) * ty;
}
