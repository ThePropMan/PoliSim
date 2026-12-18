import * as THREE from 'three';
import type { Simulation } from '../sim/simulation';
import type { WeatherKind } from '../sim/types';

const PARTICLES = 1000;
const SPARKS = 180;
const AREA = 320;
const TOP = 95;

/**
 * Upgraded Atmospheric & Event VFX Renderer:
 * - Diagonal rain & swirling winter snow
 * - Storm lightning flashes
 * - Festival fireworks bursts & skyscraper-completion sparkles over the town
 * - Riot smoke & ember columns during unrest
 */
export class EffectsRenderer {
  private precip: THREE.Points;
  private precipVel = 60;
  private posAttr: THREE.BufferAttribute;

  private sparkPoints: THREE.Points;
  private sparkPos: Float32Array;
  private sparkCol: Float32Array;
  private sparkVel: Float32Array;
  private sparkLife: Float32Array;
  private sparkPosAttr: THREE.BufferAttribute;
  private sparkColAttr: THREE.BufferAttribute;
  private burstTimer = 0;
  lightningFlash = 0;

  constructor(private sim: Simulation, scene: THREE.Scene) {
    // Precipitation field
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(PARTICLES * 3);
    for (let i = 0; i < PARTICLES; i++) {
      positions[i * 3] = (Math.random() - 0.5) * AREA;
      positions[i * 3 + 1] = Math.random() * TOP;
      positions[i * 3 + 2] = (Math.random() - 0.5) * AREA;
    }
    this.posAttr = new THREE.BufferAttribute(positions, 3);
    geo.setAttribute('position', this.posAttr);
    this.precip = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#93a7bb', size: 0.36, transparent: true, opacity: 0.65 }));
    this.precip.frustumCulled = false;
    this.precip.visible = false;
    scene.add(this.precip);

    // Fireworks / Riot Ember / Upgrade Spark particle pool
    this.sparkPos = new Float32Array(SPARKS * 3);
    this.sparkCol = new Float32Array(SPARKS * 3);
    this.sparkVel = new Float32Array(SPARKS * 3);
    this.sparkLife = new Float32Array(SPARKS);
    for (let i = 0; i < SPARKS; i++) {
      this.sparkPos[i * 3 + 1] = -999;
      this.sparkLife[i] = 0;
    }
    const sGeo = new THREE.BufferGeometry();
    this.sparkPosAttr = new THREE.BufferAttribute(this.sparkPos, 3);
    this.sparkColAttr = new THREE.BufferAttribute(this.sparkCol, 3);
    sGeo.setAttribute('position', this.sparkPosAttr);
    sGeo.setAttribute('color', this.sparkColAttr);
    this.sparkPoints = new THREE.Points(sGeo, new THREE.PointsMaterial({
      size: 0.9, vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false,
    }));
    this.sparkPoints.frustumCulled = false;
    scene.add(this.sparkPoints);
  }

  setSimulation(sim: Simulation) {
    this.sim = sim;
    this.sparkLife.fill(0);
  }

  /** Trigger a radial firework / confetti / ember burst in world space. */
  emitBurst(x: number, y: number, z: number, hexColor: string, count = 36, speed = 14) {
    const c = new THREE.Color(hexColor);
    let spawned = 0;
    for (let i = 0; i < SPARKS && spawned < count; i++) {
      if (this.sparkLife[i] > 0) continue;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.8;
      const spd = speed * (0.45 + Math.random() * 0.75);
      this.sparkPos[i * 3] = x;
      this.sparkPos[i * 3 + 1] = y;
      this.sparkPos[i * 3 + 2] = z;
      this.sparkVel[i * 3] = Math.sin(phi) * Math.cos(theta) * spd;
      this.sparkVel[i * 3 + 1] = Math.cos(phi) * spd * 0.9 + 4;
      this.sparkVel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * spd;
      this.sparkCol[i * 3] = c.r;
      this.sparkCol[i * 3 + 1] = c.g;
      this.sparkCol[i * 3 + 2] = c.b;
      this.sparkLife[i] = 1.0 + Math.random() * 0.7;
      spawned++;
    }
  }

  update(dt: number) {
    const s = this.sim.state;
    const w: WeatherKind = s.weather.kind;
    const isRain = w === 'rain' || w === 'storm';
    const isSnow = w === 'snow';
    this.precip.visible = isRain || isSnow;

    // Storm lightning flash decay & trigger
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.8);
    if (w === 'storm' && Math.random() < dt * 0.22) this.lightningFlash = 1.0;

    if (this.precip.visible) {
      const mat = this.precip.material as THREE.PointsMaterial;
      if (isSnow) { mat.color.set('#f4f9ff'); mat.size = 0.56; mat.opacity = 0.82; this.precipVel = 9; }
      else { mat.color.set(w === 'storm' ? '#7b93ad' : '#96adc7'); mat.size = 0.34; mat.opacity = w === 'storm' ? 0.85 : 0.6; this.precipVel = w === 'storm' ? 92 : 62; }
      const arr = this.posAttr.array as Float32Array;
      const drift = isSnow ? Math.sin(performance.now() / 850) * 2.2 : w === 'storm' ? 24 : 5;
      for (let i = 0; i < PARTICLES; i++) {
        arr[i * 3 + 1] -= this.precipVel * dt;
        arr[i * 3] += drift * dt;
        if (arr[i * 3 + 1] < 0) {
          arr[i * 3 + 1] = TOP;
          arr[i * 3] = (Math.random() - 0.5) * AREA;
          arr[i * 3 + 2] = (Math.random() - 0.5) * AREA;
        }
      }
      this.posAttr.needsUpdate = true;
    }

    // Periodic ambient spectacle: fireworks during festivals, embers during protests/riots!
    this.burstTimer += dt;
    const plaza = this.sim.buildingsOf('plaza')[0];
    const px = plaza?.pos.x ?? 0;
    const pz = plaza?.pos.z ?? 0;
    const festival = s.culture.festivalDaysLeft > 0;
    const protest = s.factions.some(f => f.protestToday || f.strikeToday) || s.day - s.gov.lastRiot <= 2;

    if (festival && this.burstTimer > 0.9) {
      this.burstTimer = 0;
      const fwCols = ['#ffd43b', '#ff6b6b', '#4dabf7', '#51cf66', '#cc5de8'];
      this.emitBurst(px + (Math.random() - 0.5) * 18, 18 + Math.random() * 14, pz + (Math.random() - 0.5) * 18, fwCols[Math.floor(Math.random() * fwCols.length)], 32, 13);
    } else if (protest && this.burstTimer > 0.75) {
      this.burstTimer = 0;
      this.emitBurst(px + (Math.random() - 0.5) * 10, 2.2, pz + (Math.random() - 0.5) * 10, '#ff7b29', 14, 6);
    }

    // Integrate sparks
    let anyAlive = false;
    for (let i = 0; i < SPARKS; i++) {
      if (this.sparkLife[i] <= 0) continue;
      anyAlive = true;
      this.sparkLife[i] -= dt;
      if (this.sparkLife[i] <= 0) {
        this.sparkPos[i * 3 + 1] = -999;
        continue;
      }
      this.sparkVel[i * 3 + 1] -= 11 * dt;
      this.sparkPos[i * 3] += this.sparkVel[i * 3] * dt;
      this.sparkPos[i * 3 + 1] = Math.max(0.1, this.sparkPos[i * 3 + 1] + this.sparkVel[i * 3 + 1] * dt);
      this.sparkPos[i * 3 + 2] += this.sparkVel[i * 3 + 2] * dt;
    }
    this.sparkPoints.visible = anyAlive;
    if (anyAlive) {
      this.sparkPosAttr.needsUpdate = true;
      this.sparkColAttr.needsUpdate = true;
    }
  }

  weatherGloom(): number {
    const w = this.sim.state.weather.kind;
    return { clear: 0, cloudy: 0.25, rain: 0.44, storm: 0.68, drought: 0.08, snow: 0.3 }[w];
  }
}
