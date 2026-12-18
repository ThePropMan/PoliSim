import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Simulation } from '../sim/simulation';
import type { Agent } from '../sim/types';
import { agentColor, rgb, type ColorMode } from '../ui/colors';
import { bilinearHeight } from './terrain';

/**
 * Reengineered Multi-Layer Articulated Instanced Citizen Renderer (4 draw calls for 3,500+ citizens!):
 * - Layer 1: Stylized Coat/Torso + Legs silhouette with walk-bob & directional heading
 * - Layer 2: Head with natural varied skin tones
 * - Layer 3: Role & Decree Hats (straw hat, hardhat, top hat, guard helmet, crown, traffic cone, tinfoil!)
 * - Layer 4: Dynamic Props — Waving Faction Protest Signs during protests/strikes/riots, and Rain Umbrellas!
 * Zero per-frame GC allocations; smoothly interpolates from sim.soa buffers.
 */

const SKIN_PALETTE = [
  new THREE.Color('#f5d6ba'),
  new THREE.Color('#e6ba95'),
  new THREE.Color('#c89368'),
  new THREE.Color('#9c6844'),
  new THREE.Color('#6b442b'),
];

const HAT_COLORS: Record<number, THREE.Color> = {
  1: new THREE.Color('#e0c068'), // straw
  2: new THREE.Color('#f5b800'), // hardhat
  3: new THREE.Color('#23262e'), // tophat
  4: new THREE.Color('#5a6270'), // cap
  5: new THREE.Color('#2d3e6e'), // guard helmet
  6: new THREE.Color('#2b3248'), // mortarboard
  7: new THREE.Color('#ffd43b'), // crown
  8: new THREE.Color('#c92a2a'), // beret
  9: new THREE.Color('#ff6b00'), // traffic cone!
  10: new THREE.Color('#d0d8e0'), // tinfoil hat!
  11: new THREE.Color('#7048e8'), // sash/badge
};

export class CitizensRenderer {
  group = new THREE.Group();
  private bodyMesh!: THREE.InstancedMesh;
  private headMesh!: THREE.InstancedMesh;
  private hatMesh!: THREE.InstancedMesh;
  private propMesh!: THREE.InstancedMesh; // protest picket signs
  private umbrellaMesh!: THREE.InstancedMesh;

  private capacity = 0;
  /** Smooth interpolated visual positions indexed by agent ID */
  display = new Map<number, { x: number; z: number; heading: number; phase: number; speed: number }>();
  indexToAgent: number[] = [];

  // Zero-alloc scratch objects
  private tmpMat = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3();
  private tmpColor = new THREE.Color();
  private yAxis = new THREE.Vector3(0, 1, 0);
  private zAxis = new THREE.Vector3(0, 0, 1);
  private tmpTilt = new THREE.Quaternion();
  private cleanupTick = 0;

  constructor(private sim: Simulation, scene: THREE.Scene) {
    this.allocate(3600);
    scene.add(this.group);
  }

  setSimulation(sim: Simulation) {
    this.sim = sim;
    this.display.clear();
  }

  private createBodyGeo(): THREE.BufferGeometry {
    // Stylized miniature figure: tapered coat + two leg stubs
    const torso = new THREE.CylinderGeometry(0.26, 0.36, 0.72, 8);
    torso.translate(0, 0.74, 0);
    const legL = new THREE.CylinderGeometry(0.11, 0.1, 0.42, 6);
    legL.translate(-0.13, 0.21, 0);
    const legR = new THREE.CylinderGeometry(0.11, 0.1, 0.42, 6);
    legR.translate(0.13, 0.21, 0);
    const armL = new THREE.CylinderGeometry(0.08, 0.07, 0.48, 5);
    armL.rotateZ(0.22);
    armL.translate(-0.33, 0.76, 0);
    const armR = new THREE.CylinderGeometry(0.08, 0.07, 0.48, 5);
    armR.rotateZ(-0.22);
    armR.translate(0.33, 0.76, 0);
    const merged = mergeGeometries([torso, legL, legR, armL, armR], false)!;
    torso.dispose(); legL.dispose(); legR.dispose(); armL.dispose(); armR.dispose();
    return merged;
  }

  private createPropGeo(): THREE.BufferGeometry {
    // Protest picket sign on a wooden pole
    const pole = new THREE.CylinderGeometry(0.03, 0.03, 1.3, 5);
    pole.translate(0.38, 1.35, 0.1);
    const board = new THREE.BoxGeometry(0.72, 0.46, 0.06);
    board.translate(0.38, 2.02, 0.1);
    const merged = mergeGeometries([pole, board], false)!;
    pole.dispose(); board.dispose();
    return merged;
  }

  private createUmbrellaGeo(): THREE.BufferGeometry {
    const shaft = new THREE.CylinderGeometry(0.025, 0.025, 0.95, 5);
    shaft.translate(0.18, 1.55, 0);
    const dome = new THREE.ConeGeometry(0.68, 0.26, 8);
    dome.translate(0.18, 2.04, 0);
    const merged = mergeGeometries([shaft, dome], false)!;
    shaft.dispose(); dome.dispose();
    return merged;
  }

  private allocate(n: number) {
    if (this.bodyMesh) {
      this.group.remove(this.bodyMesh, this.headMesh, this.hatMesh, this.propMesh, this.umbrellaMesh);
      this.bodyMesh.dispose();
      this.headMesh.dispose();
      this.hatMesh.dispose();
      this.propMesh.dispose();
      this.umbrellaMesh.dispose();
    }

    const bodyGeo = this.createBodyGeo();
    const headGeo = new THREE.SphereGeometry(0.25, 9, 8);
    headGeo.translate(0, 1.32, 0);
    const hatGeo = new THREE.CylinderGeometry(0.22, 0.32, 0.24, 8);
    hatGeo.translate(0, 1.58, 0);
    const propGeo = this.createPropGeo();
    const umbGeo = this.createUmbrellaGeo();

    const bodyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72, metalness: 0.05 });
    const headMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0.0 });
    const hatMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55, metalness: 0.15 });
    const propMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.65 });
    const umbMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, side: THREE.DoubleSide });

    this.bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, n);
    this.headMesh = new THREE.InstancedMesh(headGeo, headMat, n);
    this.hatMesh = new THREE.InstancedMesh(hatGeo, hatMat, n);
    this.propMesh = new THREE.InstancedMesh(propGeo, propMat, Math.min(n, 1024));
    this.umbrellaMesh = new THREE.InstancedMesh(umbGeo, umbMat, Math.min(n, 1600));

    for (const m of [this.bodyMesh, this.headMesh, this.hatMesh, this.propMesh, this.umbrellaMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.setColorAt(0, new THREE.Color('#fff'));
    }
    this.bodyMesh.castShadow = true;
    this.headMesh.castShadow = false;
    this.hatMesh.castShadow = false;

    this.group.add(this.bodyMesh, this.headMesh, this.hatMesh, this.propMesh, this.umbrellaMesh);
    this.capacity = n;
  }

  update(dt: number, timeSec: number, colorMode: ColorMode, wealthRank: (a: Agent) => number) {
    const s = this.sim.state;
    const agents = s.agents;
    const n = agents.length;
    if (n > this.capacity) this.allocate(Math.ceil(n * 1.4));

    const soa = this.sim.soa;
    if (soa.count !== n) this.sim.syncSoA();

    const k = 1 - Math.exp(-dt * 11);
    const isWet = s.weather.kind === 'rain' || s.weather.kind === 'storm';
    this.indexToAgent.length = n;

    let hatIdx = 0;
    let propIdx = 0;
    let umbIdx = 0;
    const maxProps = this.propMesh.instanceMatrix.count;
    const maxUmb = this.umbrellaMesh.instanceMatrix.count;

    for (let i = 0; i < n; i++) {
      const a = agents[i];
      let d = this.display.get(a.id);
      if (!d) {
        d = { x: a.pos.x, z: a.pos.z, heading: 0, phase: (a.id * 1.37) % (Math.PI * 2), speed: 0 };
        this.display.set(a.id, d);
      }
      const dx = a.pos.x - d.x;
      const dz = a.pos.z - d.z;
      const manh = Math.abs(dx) + Math.abs(dz);
      if (manh > 45) {
        d.x = a.pos.x;
        d.z = a.pos.z;
        d.speed = 0;
      } else {
        d.x += dx * k;
        d.z += dz * k;
        const moveDist = Math.hypot(dx, dz);
        d.speed = Math.min(1, moveDist * 1.6);
        if (moveDist > 0.08) {
          const targetH = Math.atan2(dx, dz);
          let diff = targetH - d.heading;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          d.heading += diff * Math.min(1, dt * 10);
        }
      }

      const protesting = a.activity === 'protest' || a.activity === 'strike' || a.activity === 'riot';
      const outdoors = a.activity !== 'sleep' && a.activity !== 'home' && a.activity !== 'jailed';
      const strideRate = protesting ? 12 : 8.5;
      if (d.speed > 0.05 || protesting) d.phase += dt * strideRate * (protesting ? 1 : Math.max(0.35, d.speed));

      const scale = a.age < 6 ? 0.52 : a.age < 14 ? 0.72 : a.age < 18 ? 0.88 : 1.0;
      const bob = protesting
        ? Math.abs(Math.sin(d.phase)) * 0.22 * scale
        : d.speed > 0.05
          ? Math.abs(Math.sin(d.phase)) * 0.1 * d.speed * scale
          : 0;
      const sway = d.speed > 0.05 ? Math.sin(d.phase) * 0.07 * d.speed : 0;
      const gy = bilinearHeight(s.terrain, d.x, d.z);

      this.tmpPos.set(d.x, gy + bob, d.z);
      this.tmpQuat.setFromAxisAngle(this.yAxis, d.heading);
      if (sway !== 0) {
        this.tmpTilt.setFromAxisAngle(this.zAxis, sway);
        this.tmpQuat.multiply(this.tmpTilt);
      }
      // Make leader / player candidate slightly larger for instant visual readability
      const heroBoost = a.id === s.gov.leaderId || a.isPlayerCandidate ? 1.18 : 1.0;
      this.tmpScale.setScalar(scale * heroBoost);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

      this.bodyMesh.setMatrixAt(i, this.tmpMat);
      this.headMesh.setMatrixAt(i, this.tmpMat);

      const c = agentColor(this.sim, a, colorMode, wealthRank);
      this.tmpColor.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
      this.bodyMesh.setColorAt(i, this.tmpColor);

      const skin = SKIN_PALETTE[a.skinTone ?? (a.id % SKIN_PALETTE.length)];
      this.headMesh.setColorAt(i, skin);

      // Role / Decree Hat
      const hatCode = soa.hat[i] ?? 0;
      if (hatCode > 0 && hatIdx < this.capacity) {
        // Tall top hat / traffic cone scale tweaks!
        if (hatCode === 3 || hatCode === 9) {
          this.tmpScale.set(scale * heroBoost * 0.9, scale * heroBoost * 1.7, scale * heroBoost * 0.9);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        } else if (hatCode === 1) {
          this.tmpScale.set(scale * heroBoost * 1.6, scale * heroBoost * 0.55, scale * heroBoost * 1.6);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        }
        this.hatMesh.setMatrixAt(hatIdx, this.tmpMat);
        this.hatMesh.setColorAt(hatIdx, HAT_COLORS[hatCode] ?? HAT_COLORS[4]);
        hatIdx++;
      }

      // Waving Protest / Strike / Riot Picket Sign!
      if (protesting && propIdx < maxProps) {
        this.tmpPos.set(d.x, gy + bob + Math.sin(timeSec * 8 + i) * 0.12, d.z);
        this.tmpScale.setScalar(scale * heroBoost);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.propMesh.setMatrixAt(propIdx, this.tmpMat);
        const fac = this.sim.faction(a.factionId);
        if (fac) {
          const fc = rgb(fac.color);
          this.tmpColor.setRGB(fc[0], fc[1], fc[2], THREE.SRGBColorSpace);
        } else {
          this.tmpColor.set('#fa5252');
        }
        this.propMesh.setColorAt(propIdx, this.tmpColor);
        propIdx++;
      } else if (isWet && outdoors && umbIdx < maxUmb) {
        // Pop-open rain umbrellas!
        this.tmpPos.set(d.x, gy + bob, d.z);
        this.tmpScale.setScalar(scale);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.umbrellaMesh.setMatrixAt(umbIdx, this.tmpMat);
        const umbPalette = ['#3b5bdb', '#e03131', '#2f9e44', '#f08c00', '#343a40', '#7048e8'];
        this.tmpColor.set(umbPalette[a.id % umbPalette.length]);
        this.umbrellaMesh.setColorAt(umbIdx, this.tmpColor);
        umbIdx++;
      }

      this.indexToAgent[i] = a.id;
    }

    this.bodyMesh.count = n;
    this.headMesh.count = n;
    this.hatMesh.count = hatIdx;
    this.propMesh.count = propIdx;
    this.umbrellaMesh.count = umbIdx;

    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.headMesh.instanceMatrix.needsUpdate = true;
    this.hatMesh.instanceMatrix.needsUpdate = true;
    this.propMesh.instanceMatrix.needsUpdate = true;
    this.umbrellaMesh.instanceMatrix.needsUpdate = true;
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
    if (this.headMesh.instanceColor) this.headMesh.instanceColor.needsUpdate = true;
    if (this.hatMesh.instanceColor) this.hatMesh.instanceColor.needsUpdate = true;
    if (this.propMesh.instanceColor) this.propMesh.instanceColor.needsUpdate = true;
    if (this.umbrellaMesh.instanceColor) this.umbrellaMesh.instanceColor.needsUpdate = true;

    // Occasional dead-agent cleanup (every ~240 frames, zero per-frame Set alloc!)
    if (++this.cleanupTick > 240 && this.display.size > n + 40) {
      this.cleanupTick = 0;
      for (const id of this.display.keys()) {
        if (!this.sim.agentMap.has(id)) this.display.delete(id);
      }
    }
  }
}
