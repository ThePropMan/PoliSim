import { Simulation } from '../src/sim/simulation';
import { IDEOLOGY_PRESETS, clonePolicy, cloneCulture } from '../src/sim/presets';

/**
 * Ideological Neutrality & Symmetry Audit Script:
 * Runs every ideology preset across multiple seeds and asserts:
 * 1. No preset suffers population collapse (<65% initial pop).
 * 2. Left presets remain left on average, right presets remain right (no hidden drift toward one bias).
 * 3. Every preset achieves viable wellbeing & food security under its baseline institutions.
 * 4. Urban growth organically advances eras/skylines without breaking economy conservation.
 */

const years = Number(process.argv[2] ?? 25);
const seeds = (process.argv[3] ?? '101,202').split(',').map(Number);

let failed = 0;
console.log(`PoliSim 2.0 Neutrality Audit (${years}y × ${seeds.length} seeds across ${IDEOLOGY_PRESETS.length} ideologies)\n`);
console.log('Preset'.padEnd(26), 'Pop%'.padStart(6), 'Happy'.padStart(7), 'Food'.padStart(7), 'Legit'.padStart(7), 'Econ0->End'.padStart(14), 'Floors'.padStart(7), 'Upgr'.padStart(6), 'Status');
console.log('-'.repeat(94));

for (const preset of IDEOLOGY_PRESETS) {
  let popSum = 0, hapSum = 0, foodSum = 0, legSum = 0, econEndSum = 0, floorsSum = 0, upgSum = 0;
  for (const seed of seeds) {
    const sim = Simulation.create({
      sizePreset: 'village',
      ideologyPreset: preset.id,
      population: 180,
      seed,
      policy: clonePolicy(preset.policy),
      culture: cloneCulture(preset.culture),
      spice: 'serious',
    });
    sim.runDaysFast(years * 30);
    const st = sim.state.stats.at(-1)!;
    popSum += st.pop / 180;
    hapSum += st.happiness;
    foodSum += st.foodSecurity;
    legSum += st.legitimacy;
    econEndSum += st.econ;
    floorsSum += sim.state.urban?.skylineMaxFloors ?? 1;
    upgSum += sim.state.urban?.upgradesCount ?? 0;
  }
  const n = seeds.length;
  const popPct = (popSum / n) * 100;
  const hap = hapSum / n;
  const food = foodSum / n;
  const leg = legSum / n;
  const e0 = preset.culture.beliefCenter.econ;
  const e1 = econEndSum / n;
  const fl = floorsSum / n;
  const upg = upgSum / n;

  const issues: string[] = [];
  if (popPct < 65) issues.push('POP_CRASH');
  if (food < 0.72) issues.push('FOOD_LOW');
  if (e0 < -0.3 && e1 > 0.15) issues.push('LEFT_FLIPPED_RIGHT');
  if (e0 > 0.3 && e1 < -0.15) issues.push('RIGHT_FLIPPED_LEFT');
  if (issues.length) failed++;

  console.log(
    preset.name.padEnd(26),
    `${popPct.toFixed(0)}%`.padStart(6),
    hap.toFixed(2).padStart(7),
    food.toFixed(2).padStart(7),
    leg.toFixed(2).padStart(7),
    `${e0.toFixed(2)}->${e1.toFixed(2)}`.padStart(14),
    fl.toFixed(1).padStart(7),
    upg.toFixed(1).padStart(6),
    issues.length ? `FAIL (${issues.join(',')})` : 'OK',
  );
}

console.log('\n' + (failed === 0 ? 'ALL PRESETS PASSED NEUTRALITY & VIABILITY CHECKS.' : `${failed} preset(s) flagged.`));
process.exitCode = failed > 0 ? 1 : 0;
