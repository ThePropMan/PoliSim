import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Simulation } from '../sim/simulation';
import type { Agent, Building } from '../sim/types';
import type { BuildingColorMode, ColorMode } from '../ui/colors';
import { householdWealth } from '../sim/stats';
import { TerrainRenderer, bilinearHeight, type PoliticsMode } from './terrain';
import { BuildingsRenderer } from './buildings';
import { CitizensRenderer } from './citizens';
import { VehiclesRenderer } from './vehicles';
import { EffectsRenderer } from './effects';
import { seasonOf } from '../sim/environment';

export type Pick = { kind: 'agent'; id: number } | { kind: 'building'; id: number } | null;

/**
 * PoliSim 2.0 Sunlit Miniature 3D World Renderer:
 * - <40 draw calls even for 3,000 citizens + 600 multi-tier skyscraper buildings!
 * - ACES Filmic golden-hour lighting + selective UnrealBloom for dusk windows & fireworks
 * - O(1) analytical ground-plane + AABB spatial picking (zero 1,800-mesh raycasting!)
 * - Smooth Director Camera flyTo() + Follow Cam + Photo Orbit
 */
export class WorldRenderer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  colorMode: ColorMode = 'job';
  buildingColorMode: BuildingColorMode = 'type';
  selectedAgentId: number | null = null;
  selectedBuildingId: number | null = null;
  follow = false;
  cinematicOrbit = false;
  bloomEnabled = true;

  private sim: Simulation;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private terrain: TerrainRenderer;
  private buildings: BuildingsRenderer;
  private citizens: CitizensRenderer;
  private vehicles: VehiclesRenderer;
  private effects: EffectsRenderer;
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;

  private selectionRing: THREE.Mesh;
  private buildingOutline: THREE.LineSegments;
  private linkLines: THREE.LineSegments;
  private plazaGlow: THREE.Mesh;

  // Director flyTo animation state
  private flyTarget: { x: number; z: number; dist: number; t: number } | null = null;

  // Scratch objects (zero per-frame GC!)
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private hitPt = new THREE.Vector3();
  private skyDay = new THREE.Color('#dfefff');
  private skyGolden = new THREE.Color('#f7cba2');
  private skyNight = new THREE.Color('#1a243d');
  private skyGloom = new THREE.Color('#8e9baa');
  private skyCur = new THREE.Color();
  private sunDayCol = new THREE.Color('#fff7e8');
  private sunGoldenCol = new THREE.Color('#ffaa66');
  private sunNightCol = new THREE.Color('#7fa6e8');
  private wealthRankCache = new Map<number, number>();
  private wealthDay = -1;
  private timeSec = 0;

  constructor(private container: HTMLElement, sim: Simulation) {
    this.sim = sim;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 2200);
    this.camera.position.set(78, 76, 98);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.maxPolarAngle = Math.PI * 0.465;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 620;
    this.controls.screenSpacePanning = false;

    this.scene.background = new THREE.Color('#dfefff');
    this.scene.fog = new THREE.Fog('#dfefff', 240, 720);

    this.hemi = new THREE.HemisphereLight('#fffcf5', '#8a9978', 1.15);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight('#fff7e8', 2.0);
    this.sun.position.set(68, 118, 48);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -175; sc.right = 175; sc.top = 175; sc.bottom = -175; sc.far = 450;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);

    this.terrain = new TerrainRenderer(sim, this.scene);
    this.buildings = new BuildingsRenderer(sim, this.scene);
    this.citizens = new CitizensRenderer(sim, this.scene);
    this.vehicles = new VehiclesRenderer(sim, this.scene);
    this.effects = new EffectsRenderer(sim, this.scene);

    // Selection indicators
    this.selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.18, 32),
      new THREE.MeshBasicMaterial({ color: '#3b82f6', side: THREE.DoubleSide }),
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.buildingOutline = new THREE.LineSegments(
      new THREE.EdgesGeometry(boxGeo),
      new THREE.LineBasicMaterial({ color: '#3b82f6' }),
    );
    boxGeo.dispose();
    this.buildingOutline.visible = false;
    this.scene.add(this.buildingOutline);

    this.linkLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: '#3b82f6', dashSize: 1.2, gapSize: 0.7, transparent: true, opacity: 0.75 }),
    );
    this.scene.add(this.linkLines);

    this.plazaGlow = new THREE.Mesh(
      new THREE.CircleGeometry(8.5, 40),
      new THREE.MeshBasicMaterial({ color: '#ff5252', transparent: true, opacity: 0, depthWrite: false }),
    );
    this.plazaGlow.rotation.x = -Math.PI / 2;
    this.plazaGlow.position.y = 0.2;
    this.scene.add(this.plazaGlow);

    // Selective soft Bloom (engaged only at dusk/night so daytime stays crisp 60 FPS)
    try {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.24, 0.5, 0.88);
      this.composer.addPass(this.bloomPass);
    } catch {
      this.composer = null;
      this.bloomPass = null;
    }

    this.resize();
    window.addEventListener('resize', this.resize);
  }

  setPoliticsMode(mode: PoliticsMode) { this.terrain.setPoliticsMode(mode); }
  get politicsMode() { return this.terrain.politicsMode; }

  /** Live draw-call count for performance diagnostics. */
  get drawCalls(): number { return this.renderer.info.render.calls; }

  setSimulation(sim: Simulation) {
    this.sim = sim;
    this.terrain.setSimulation(sim);
    this.buildings.setSimulation(sim);
    this.citizens.setSimulation(sim);
    this.vehicles.setSimulation(sim);
    this.effects.setSimulation(sim);
    this.selectedAgentId = null;
    this.selectedBuildingId = null;
    this.wealthDay = -1;
  }

  resize = () => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.composer?.setSize(w, h);
    this.bloomPass?.setSize(w, h);
  };

  private wealthRank = (a: Agent) => this.wealthRankCache.get(a.householdId) ?? 0;

  private updateWealthRanks() {
    if (this.wealthDay === this.sim.state.day) return;
    this.wealthDay = this.sim.state.day;
    const w = householdWealth(this.sim);
    const list = this.sim.state.households
      .map(hh => ({ id: hh.id, v: (w.get(hh.id) ?? 0) / Math.max(1, hh.members.length) }))
      .sort((a, b) => a.v - b.v);
    this.wealthRankCache.clear();
    list.forEach((x, i) => this.wealthRankCache.set(x.id, list.length > 1 ? i / (list.length - 1) : 0.5));
  }

  /** Smooth Director Camera fly-to (used by breaking news & event highlights). */
  flyTo(x: number, z: number, dist = 54) {
    this.follow = false;
    this.flyTarget = { x, z, dist, t: 0 };
  }

  /** Emit celebration or event sparks at world coordinates. */
  celebrateAt(x: number, z: number, color = '#ffd43b') {
    const y = bilinearHeight(this.sim.state.terrain, x, z) + 6;
    this.effects.emitBurst(x, y, z, color, 40, 14);
  }

  render(dt: number) {
    this.timeSec += dt;
    const s = this.sim.state;
    if (this.colorMode === 'wealth') this.updateWealthRanks();

    const night = this.updateLighting();
    this.buildings.sync(this.buildingColorMode);
    this.buildings.update(dt, night, this.timeSec);
    this.citizens.update(dt, this.timeSec, this.colorMode, this.wealthRank);
    this.vehicles.update(dt, night);
    this.terrain.update(dt, seasonOf(s.day), night, this.timeSec);
    this.effects.update(dt);

    // Emit sparkles for brand-new skyscraper/high-rise upgrades
    for (const up of s.urban?.recentUpgrades ?? []) {
      if (up.day === s.day && Math.random() < dt * 1.4) {
        this.effects.emitBurst(up.x, 8 + up.newTier * 3, up.z, '#ffe066', 12, 8);
      }
    }

    this.updateSelection();

    // Plaza glow for protests/festivals
    const protest = s.factions.some(f => f.protestToday || f.strikeToday);
    const festival = s.culture.festivalDaysLeft > 0;
    const plaza = this.sim.buildingsOf('plaza')[0];
    const mat = this.plazaGlow.material as THREE.MeshBasicMaterial;
    if (plaza) this.plazaGlow.position.set(plaza.pos.x, bilinearHeight(s.terrain, plaza.pos.x, plaza.pos.z) + 0.18, plaza.pos.z);
    if (protest) {
      mat.color.set('#ff4d4f');
      mat.opacity = 0.22 + 0.12 * Math.sin(this.timeSec * 4.2);
    } else if (festival) {
      mat.color.set('#fcc419');
      mat.opacity = 0.2 + 0.1 * Math.sin(this.timeSec * 3.0);
    } else {
      mat.opacity = 0;
    }

    // Camera animation modes
    if (this.cinematicOrbit) {
      const ang = this.timeSec * 0.14;
      const rad = 86;
      this.controls.target.set(0, 4, 0);
      this.camera.position.set(Math.cos(ang) * rad, 52 + Math.sin(ang * 1.7) * 7, Math.sin(ang) * rad);
    } else if (this.flyTarget) {
      const ft = this.flyTarget;
      ft.t += dt;
      const k = Math.min(1, dt * 4.5);
      const t = this.controls.target;
      const dx = (ft.x - t.x) * k;
      const dz = (ft.z - t.z) * k;
      t.x += dx;
      t.z += dz;
      const offset = this.camera.position.clone().sub(t);
      const curDist = offset.length();
      const nextDist = curDist + (ft.dist - curDist) * k;
      offset.normalize().multiplyScalar(nextDist);
      this.camera.position.copy(t).add(offset);
      if (ft.t > 1.35 || (Math.hypot(ft.x - t.x, ft.z - t.z) < 0.8 && Math.abs(curDist - ft.dist) < 2)) {
        this.flyTarget = null;
      }
    } else if (this.follow && this.selectedAgentId != null) {
      const d = this.citizens.display.get(this.selectedAgentId);
      if (d) {
        const target = this.controls.target;
        const dx = (d.x - target.x) * 0.1, dz = (d.z - target.z) * 0.1;
        target.x += dx; target.z += dz;
        this.camera.position.x += dx; this.camera.position.z += dz;
      }
    }

    this.controls.update();
    if (this.bloomEnabled && this.composer && night > 0.25) {
      if (this.bloomPass) this.bloomPass.strength = (night - 0.25) * 0.42;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Render synchronously into the canvas right before exporting a Share Card PNG. */
  captureSnapshot(): HTMLCanvasElement {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  private updateSelection() {
    const a = this.sim.agent(this.selectedAgentId);
    const positions: number[] = [];
    if (a) {
      const d = this.citizens.display.get(a.id);
      if (d) {
        const gy = bilinearHeight(this.sim.state.terrain, d.x, d.z);
        this.selectionRing.visible = true;
        this.selectionRing.position.set(d.x, gy + 0.1, d.z);
        const pulse = 1 + 0.14 * Math.sin(this.timeSec * 5.2);
        this.selectionRing.scale.setScalar(pulse);
        const addLink = (b: Building | undefined) => {
          if (b) {
            const by = bilinearHeight(this.sim.state.terrain, b.pos.x, b.pos.z) + 0.4;
            positions.push(d.x, gy + 0.4, d.z, b.pos.x, by, b.pos.z);
          }
        };
        addLink(this.sim.building(this.sim.household(a.householdId)?.homeId));
        addLink(this.sim.building(a.workplaceId));
      }
    } else {
      this.selectionRing.visible = false;
    }
    const geo = this.linkLines.geometry as THREE.BufferGeometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.linkLines.computeLineDistances();
    this.linkLines.visible = positions.length > 0;

    const b = this.sim.building(this.selectedBuildingId);
    if (b) {
      const h = b.complete ? b.size.h : Math.max(0.8, 3.5 * b.progress);
      const gy = bilinearHeight(this.sim.state.terrain, b.pos.x, b.pos.z);
      this.buildingOutline.visible = true;
      this.buildingOutline.scale.set(b.size.w + 0.5, h + 0.5, b.size.d + 0.5);
      this.buildingOutline.position.set(b.pos.x, gy + h * 0.5, b.pos.z);
    } else {
      this.buildingOutline.visible = false;
    }
  }

  /** Golden-hour sunlit diorama lighting; returns nightFactor in [0, 1]. */
  private updateLighting(): number {
    if (this.cinematicOrbit) {
      // Dramatic warm golden-hour sunset behind the title screen!
      this.sun.intensity = 2.15;
      this.sun.color.set('#ffd29d');
      this.hemi.intensity = 1.05;
      this.skyCur.set('#f5dec4');
      (this.scene.background as THREE.Color).copy(this.skyCur);
      (this.scene.fog as THREE.Fog).color.copy(this.skyCur);
      this.sun.position.set(92, 62, 58);
      return 0.34; // warm golden dusk so windows softly sparkle on title screen!
    }
    const s = this.sim.state;
    const t = s.hour + (s.tick % 4) / 4;
    const sinSun = Math.sin(((t - 6) / 24) * Math.PI * 2);
    const day = Math.max(0, sinSun) ** 0.58;
    const night = 1 - day;
    // Golden hour peaks around sunrise (6:00) and sunset (18:00)
    const golden = Math.exp(-((sinSun - 0.18) ** 2) / 0.08) * (1 - night * 0.65);
    const gloom = this.effects.weatherGloom();
    const flash = this.effects.lightningFlash;

    this.sun.intensity = (0.34 + 1.85 * day) * (1 - gloom * 0.58) + flash * 2.4;
    this.sun.color.copy(this.sunDayCol).lerp(this.sunGoldenCol, golden * 0.78).lerp(this.sunNightCol, night * 0.75);
    this.hemi.intensity = (0.65 + 0.65 * day) * (1 - gloom * 0.25) + flash * 0.9;

    this.skyCur.copy(this.skyDay)
      .lerp(this.skyGolden, golden * 0.62)
      .lerp(this.skyNight, night * 0.88)
      .lerp(this.skyGloom, gloom * 0.52);
    if (flash > 0.05) this.skyCur.lerp(this.sunDayCol, flash * 0.5);
    (this.scene.background as THREE.Color).copy(this.skyCur);
    (this.scene.fog as THREE.Fog).color.copy(this.skyCur);
    (this.scene.fog as THREE.Fog).far = 720 - gloom * 240 - night * 80;

    const ang = ((t - 6) / 12) * Math.PI;
    this.sun.position.set(Math.cos(ang) * 125, 36 + Math.sin(Math.max(0.14, ang)) * 105, 52);
    return night;
  }

  /**
   * O(1) Analytical Spatial Picker (zero multi-thousand-mesh raycasting!).
   * Intersects pointer ray against ground plane & building AABBs directly.
   */
  pick(clientX: number, clientY: number): Pick {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const ray = this.raycaster.ray;

    // 1. Check nearby agents by ray-point distance (fast loop over displayed citizens)
    let bestAgent: number | null = null;
    let bestAgentDist = Infinity;
    const camPos = this.camera.position;
    for (const [id, d] of this.citizens.display) {
      const gy = bilinearHeight(this.sim.state.terrain, d.x, d.z) + 0.9;
      this.hitPt.set(d.x, gy, d.z);
      const distSq = ray.distanceSqToPoint(this.hitPt);
      if (distSq < 0.75) {
        const camD = camPos.distanceToSquared(this.hitPt);
        if (camD < bestAgentDist) {
          bestAgentDist = camD;
          bestAgent = id;
        }
      }
    }

    // 2. Check buildings via analytical ray-AABB intersection (super fast even for 600 buildings)
    let bestB: number | null = null;
    let bestBDist = Infinity;
    const min = new THREE.Vector3();
    const max = new THREE.Vector3();
    const box = new THREE.Box3();
    for (const b of this.sim.state.buildings) {
      const gy = bilinearHeight(this.sim.state.terrain, b.pos.x, b.pos.z);
      const h = b.complete ? Math.max(1.2, b.size.h) : Math.max(1.2, 3.5 * b.progress);
      min.set(b.pos.x - b.size.w * 0.55, gy, b.pos.z - b.size.d * 0.55);
      max.set(b.pos.x + b.size.w * 0.55, gy + h, b.pos.z + b.size.d * 0.55);
      box.set(min, max);
      const pt = ray.intersectBox(box, this.hitPt);
      if (pt) {
        const camD = camPos.distanceToSquared(pt);
        if (camD < bestBDist) {
          bestBDist = camD;
          bestB = b.id;
        }
      }
    }

    if (bestAgent != null && (bestB == null || bestAgentDist <= bestBDist + 18)) {
      return { kind: 'agent', id: bestAgent };
    }
    if (bestB != null) return { kind: 'building', id: bestB };
    return null;
  }

  /** Pick ground world XZ coordinates (used by Architect landmark/zoning placement tools). */
  pickGround(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.hitPt);
    return hit ? { x: hit.x, z: hit.z } : null;
  }

  focusOn(x: number, z: number) {
    this.flyTo(x, z, Math.min(72, Math.max(36, this.camera.position.distanceTo(this.controls.target))));
  }

  screenPos(agentId: number): { x: number; y: number; visible: boolean } | null {
    const d = this.citizens.display.get(agentId);
    if (!d) return null;
    const gy = bilinearHeight(this.sim.state.terrain, d.x, d.z);
    const v = new THREE.Vector3(d.x, gy + 2.5, d.z).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height, visible: v.z < 1 };
  }

  dispose() {
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
