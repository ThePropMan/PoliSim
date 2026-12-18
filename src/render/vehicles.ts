import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Simulation } from '../sim/simulation';
import type { RoadSegment } from '../sim/types';
import { bilinearHeight } from './terrain';

/**
 * Ambient Era-Evolving Traffic Renderer (2 draw calls total!):
 * - Spawns stylized miniature vehicles gliding along urban.roads
 * - Pastoral: wooden carts; Industrial: delivery trucks; Modern/Metropolis: colorful cars & trams
 * - Emissive headlights switch on smoothly at dusk/night!
 */

const MAX_VEHICLES = 90;

interface VehicleSlot {
  segIdx: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  color: THREE.Color;
  lane: number;
}

const CAR_COLORS = ['#e05246', '#3b73d9', '#f2b705', '#2f9e64', '#f8f9fa', '#495057', '#e87924', '#5c7cfa'];
const CART_COLORS = ['#a47148', '#8d5b3a', '#b68d5c', '#7c5538'];

export class VehiclesRenderer {
  group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private lightsMesh: THREE.InstancedMesh;
  private slots: VehicleSlot[] = [];
  private tmpMat = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3();
  private yAxis = new THREE.Vector3(0, 1, 0);
  private lastRoadCount = -1;
  private lastEra = '';

  constructor(private sim: Simulation, scene: THREE.Scene) {
    const body = new THREE.BoxGeometry(0.9, 0.55, 1.9);
    body.translate(0, 0.42, 0);
    const cabin = new THREE.BoxGeometry(0.78, 0.42, 0.95);
    cabin.translate(0, 0.85, -0.08);
    const geo = mergeGeometries([body, cabin], false)!;
    body.dispose(); cabin.dispose();

    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45, metalness: 0.25 });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_VEHICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;

    const lGeo = new THREE.BoxGeometry(0.68, 0.16, 0.14);
    lGeo.translate(0, 0.42, 0.98);
    const lMat = new THREE.MeshBasicMaterial({ color: '#fff3bf' });
    this.lightsMesh = new THREE.InstancedMesh(lGeo, lMat, MAX_VEHICLES);
    this.lightsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.lightsMesh.frustumCulled = false;

    this.group.add(this.mesh, this.lightsMesh);
    scene.add(this.group);
  }

  setSimulation(sim: Simulation) {
    this.sim = sim;
    this.lastRoadCount = -1;
  }

  private reseed(roads: RoadSegment[], era: string) {
    this.slots = [];
    if (!roads.length) return;
    const isCart = era === 'pastoral';
    const target = Math.min(MAX_VEHICLES, Math.max(8, Math.round(roads.length * (isCart ? 0.22 : 0.42))));
    const pal = isCart ? CART_COLORS : CAR_COLORS;
    for (let i = 0; i < target; i++) {
      this.slots.push({
        segIdx: (i * 7) % roads.length,
        t: (i * 0.37) % 1,
        dir: i % 2 === 0 ? 1 : -1,
        speed: (isCart ? 2.8 : 6.2) + (i % 5) * 0.7,
        color: new THREE.Color(pal[i % pal.length]),
        lane: i % 2 === 0 ? 0.65 : -0.65,
      });
    }
    this.lastRoadCount = roads.length;
    this.lastEra = era;
  }

  update(dt: number, nightFactor: number) {
    const u = this.sim.state.urban;
    const roads = u?.roads ?? [];
    const era = u?.era ?? 'pastoral';
    if (roads.length !== this.lastRoadCount || era !== this.lastEra) this.reseed(roads, era);
    if (!this.slots.length || !roads.length) {
      this.mesh.count = 0;
      this.lightsMesh.count = 0;
      return;
    }

    const isCart = era === 'pastoral';
    const sx = isCart ? 0.9 : 1.0;
    const sy = isCart ? 0.78 : 1.0;
    const sz = isCart ? 0.85 : 1.05;
    const showLights = nightFactor > 0.3;

    let count = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const v = this.slots[i];
      const seg = roads[v.segIdx % roads.length];
      if (!seg) continue;
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz) || 1;
      v.t += (v.speed * dt / len) * v.dir;
      if (v.t > 1 || v.t < 0) {
        const endNode = v.t > 1 ? seg.n2 : seg.n1;
        const connected: { idx: number; dir: 1 | -1 }[] = [];
        if (endNode != null) {
          for (let j = 0; j < roads.length; j++) {
            if (j === v.segIdx) continue;
            if (roads[j].n1 === endNode) connected.push({ idx: j, dir: 1 });
            else if (roads[j].n2 === endNode) connected.push({ idx: j, dir: -1 });
          }
        }
        if (connected.length) {
          const pick = connected[(i + Math.floor(v.speed * 10)) % connected.length];
          v.segIdx = pick.idx;
          v.dir = pick.dir;
          v.t = v.dir > 0 ? 0 : 1;
        } else {
          v.dir = (v.dir === 1 ? -1 : 1);
          v.t = v.dir > 0 ? 0 : 1;
        }
      }
      const nseg = roads[v.segIdx];
      const ndx = nseg.x2 - nseg.x1;
      const ndz = nseg.z2 - nseg.z1;
      const nlen = Math.hypot(ndx, ndz) || 1;
      const perpX = -ndz / nlen;
      const perpZ = ndx / nlen;
      const wx = nseg.x1 + ndx * v.t + perpX * v.lane * v.dir;
      const wz = nseg.z1 + ndz * v.t + perpZ * v.lane * v.dir;
      const wy = bilinearHeight(this.sim.state.terrain, wx, wz) + 0.12;
      const yaw = Math.atan2(ndx * v.dir, ndz * v.dir);

      this.tmpPos.set(wx, wy, wz);
      this.tmpQuat.setFromAxisAngle(this.yAxis, yaw);
      this.tmpScale.set(sx, sy, sz);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.mesh.setMatrixAt(count, this.tmpMat);
      this.mesh.setColorAt(count, v.color);
      if (showLights) this.lightsMesh.setMatrixAt(count, this.tmpMat);
      count++;
    }

    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.lightsMesh.count = showLights ? count : 0;
    if (showLights) this.lightsMesh.instanceMatrix.needsUpdate = true;
  }
}
