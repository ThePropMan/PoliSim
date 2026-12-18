import { ERA_OPTIONS, IDEOLOGY_PRESETS, SIZE_PRESETS, SPICE_OPTIONS, cloneCulture, clonePolicy } from '../sim/presets';
import { CANDIDATE_TRAITS } from '../sim/candidate';
import { buildScenarioConfig, CHAOS_MODS, SCENARIOS } from '../sim/scenarios';
import type { CandidateOrigin, EraMode, GameMode, SpiceLevel, WorldConfig } from '../sim/types';
import { CULTURE_FIELDS, POLICY_FIELDS, flattenCulture, renderFields, unflattenCulture } from './controls';
import { decodeShareUrl } from '../render/recorder';
import { ICONS } from './icons';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function showSetup(
  root: HTMLElement,
  opts: {
    onStart: (c: WorldConfig) => void;
    onPreview?: (c: WorldConfig) => void;
    onLoad: (json: string) => void;
    hasAutosave: boolean;
    onResume?: () => void;
  },
) {
  const shared = decodeShareUrl();
  let mode: GameMode = shared?.mode ?? 'candidate';
  let size = SIZE_PRESETS.find(s => s.id === shared?.sizePreset) ?? SIZE_PRESETS[2];
  let ideology = IDEOLOGY_PRESETS.find(p => p.id === shared?.ideologyPreset) ?? IDEOLOGY_PRESETS[0];
  let policy = clonePolicy(ideology.policy);
  let culture = flattenCulture(ideology.culture);
  let population = size.population;
  let seed = shared?.seed ?? Math.floor(Math.random() * 1e9);
  let eraMode: EraMode = shared?.eraMode ?? 'dynamic';
  let spice: SpiceLevel = shared?.spice ?? 'standard';
  let chaosMods = new Set<string>(['hyper_polar', 'absurd_annual']);
  let step: 1 | 2 = 1;

  // Candidate Creator defaults
  let candName = 'Elena Vance';
  let candOrigin: CandidateOrigin = 'grassroots';
  let candEcon = -0.15;
  let candAuth = -0.2;
  let candTrad = -0.1;
  let candPartyMode: 'found' | 'join' = 'found';
  let candPartyName = 'New Horizon Coalition';
  let candTraits = new Set<string>(['orator', 'dealmaker']);

  root.classList.remove('hidden');
  root.innerHTML = `
    <div class="studio-setup">
      <div class="setup-panel">
        <header class="setup-mast">
          <div class="setup-brand-row">
            <span class="setup-badge">POLISIM 2.0</span>
            <span class="muted">Architectural Society Engine · Up to 3,000 Citizens</span>
          </div>
          <h1>Poli<span>Sim</span></h1>
          <div class="setup-steps" id="step-nav">
            <button class="step-pill active" data-step="1">1. Mode &amp; Scale</button>
            <button class="step-pill" data-step="2">2. Candidate &amp; Charter</button>
          </div>
        </header>

        <div id="step-1" class="setup-body">
          <section class="setup-block">
            <div class="block-head"><h3>Select Experience</h3><span class="muted">Choose how you shape the city</span></div>
            <div class="mode-strip" id="mode-tabs">
              <button class="mode-card" data-mode="candidate">
                <span class="m-svg">${ICONS.candidate}</span>
                <div class="m-title">Candidate Career</div>
                <div class="m-desc">Campaign across districts, debate live, negotiate multi-clause bills &amp; win power.</div>
              </button>
              <button class="mode-card" data-mode="sandbox">
                <span class="m-svg">${ICONS.policy}</span>
                <div class="m-title">Architect Sandbox</div>
                <div class="m-desc">Full constitutional control, district zoning brushes &amp; stress experiments.</div>
              </button>
              <button class="mode-card" data-mode="scenario">
                <span class="m-svg">${ICONS.trends}</span>
                <div class="m-title">Scenarios</div>
                <div class="m-desc">Handcrafted political crises, skyline races &amp; medal objectives.</div>
              </button>
              <button class="mode-card" data-mode="chaos">
                <span class="m-svg">${ICONS.events}</span>
                <div class="m-title">Chaos Lab</div>
                <div class="m-desc">Ideology battle royales, hyper-polarization &amp; annual novelty decrees.</div>
              </button>
            </div>
          </section>

          <div id="scenario-panel" class="hidden">
            <section class="setup-block">
              <div class="block-head"><h3>Playable Scenarios</h3><span class="muted">Click any card to launch immediately</span></div>
              <div class="scenario-grid" id="scenario-cards"></div>
            </section>
          </div>

          <div id="scale-panel">
            <section class="setup-block">
              <div class="block-head"><h3>City Scale, Era &amp; Spice</h3><span class="muted">Dial realism vs. satirical tone</span></div>
              <div class="sizes" id="size-cards"></div>
              <div class="tweak-bar">
                <label class="tweak-group">
                  <span>Architectural Era</span>
                  <select id="era-select">
                    ${ERA_OPTIONS.map(e => `<option value="${e.id}">${esc(e.label)}</option>`).join('')}
                  </select>
                </label>
                <div class="tweak-group">
                  <span>Spice Level</span>
                  <div class="spice-pills" id="spice-pills">
                    ${SPICE_OPTIONS.map(sp => `<button data-spice="${sp.id}" title="${esc(sp.desc)}">${esc(sp.label)}</button>`).join('')}
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <div id="step-2" class="setup-body hidden">
          <div id="cand-panel" class="setup-block">
            <div class="block-head"><h3>Your Candidate</h3><span class="muted">Enter the city as a living politician</span></div>
            <div class="cand-creator-grid">
              <div class="cand-col">
                <label class="field-lbl">Candidate Name
                  <input id="c-name" type="text" value="${esc(candName)}" maxlength="28">
                </label>
                <label class="field-lbl">Background / Origin
                  <select id="c-origin">
                    <option value="grassroots">Grassroots Organizer</option>
                    <option value="tycoon">Wealthy Tycoon (+400 War Chest)</option>
                    <option value="officer">Decorated Officer (+Guard Pull)</option>
                    <option value="scholar">University Scholar (+Education)</option>
                    <option value="cleric">Charismatic Cleric</option>
                    <option value="outsider">Populist Outsider</option>
                  </select>
                </label>
                <div class="inline-row">
                  <select id="c-pmode">
                    <option value="found">Found New Movement</option>
                    <option value="join">Lead Closest Existing Party</option>
                  </select>
                  <input id="c-pname" type="text" value="${esc(candPartyName)}" placeholder="Party name">
                </div>
              </div>
              <div class="cand-col">
                <div class="slider-row"><label>Economic Stance</label><input id="c-econ" type="range" min="-1" max="1" step="0.05" value="${candEcon}"><span class="val" id="c-econ-v">${candEcon.toFixed(2)}</span></div>
                <div class="slider-row"><label>Authority Stance</label><input id="c-auth" type="range" min="-1" max="1" step="0.05" value="${candAuth}"><span class="val" id="c-auth-v">${candAuth.toFixed(2)}</span></div>
                <div class="slider-row"><label>Tradition Stance</label><input id="c-trad" type="range" min="-1" max="1" step="0.05" value="${candTrad}"><span class="val" id="c-trad-v">${candTrad.toFixed(2)}</span></div>
                <div class="trait-chips" id="c-traits"></div>
              </div>
            </div>
          </div>

          <div id="chaos-panel" class="setup-block hidden">
            <div class="block-head"><h3>Chaos Lab Modifiers</h3><span class="muted">Stack wild rules</span></div>
            <div class="chaos-grid" id="chaos-cards"></div>
          </div>

          <section class="setup-block">
            <div class="block-head"><h3>Founding Charter</h3><span class="muted">Starting constitution &amp; political economy</span></div>
            <div class="charters" id="ideology-cards"></div>
            <div class="brief" id="brief"></div>
          </section>

          <details class="advanced" id="advanced">
            <summary>Advanced Constitution, Culture &amp; World Seed</summary>
            <div class="grid-2">
              <div><h3>Institutions &amp; Fiscal Policy</h3><div id="policy-fields"></div></div>
              <div>
                <h3>Culture &amp; Starting Beliefs</h3><div id="culture-fields"></div>
                <h3>World Generation</h3>
                <div class="slider-row"><label>Population</label><input id="pop" type="range" min="40" max="3000" step="20"><span class="val" id="pop-val"></span></div>
                <div class="slider-row"><label>World seed</label><input id="seed" type="number" class="seed-input"></div>
              </div>
            </div>
          </details>
        </div>

        <footer class="setup-actions">
          <button class="primary launch-btn" id="next-step">Continue to Charter ${ICONS.arrow}</button>
          <button class="primary launch-btn hidden" id="start">Launch City ${ICONS.arrow}</button>
          ${opts.hasAutosave && opts.onResume ? '<button class="secondary-btn" id="resume">Resume Saved</button>' : ''}
          <button class="secondary-btn" id="load">Load JSON</button>
          <input type="file" id="file" accept=".json,application/json" class="hidden">
          <span class="launch-summary" id="summary"></span>
        </footer>
      </div>
    </div>
    <div class="window-caption">Live 3D valley preview · Drag to orbit</div>`;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const sizeCards = $('#size-cards'), ideoCards = $('#ideology-cards');
  const popInput = $<HTMLInputElement>('#pop'), popVal = $('#pop-val'), seedInput = $<HTMLInputElement>('#seed');
  const eraSel = $<HTMLSelectElement>('#era-select');
  eraSel.value = eraMode;

  const currentConfig = (): WorldConfig => ({
    sizePreset: size.id,
    ideologyPreset: ideology.id,
    population,
    seed,
    policy: clonePolicy(policy),
    culture: unflattenCulture(culture),
    mode,
    spice: mode === 'chaos' ? 'chaos' : spice,
    eraMode,
    chaosMods: mode === 'chaos' ? [...chaosMods] : [],
    candidateConfig: mode === 'candidate'
      ? {
        name: candName, sex: 'F', origin: candOrigin,
        beliefs: { econ: candEcon, auth: candAuth, trad: candTrad },
        traits: [...candTraits], partyMode: candPartyMode, partyName: candPartyName,
      }
      : undefined,
  });

  const setStep = (s: 1 | 2) => {
    step = s;
    root.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(b => b.classList.toggle('active', Number(b.dataset.step) === step));
    $('#step-1').classList.toggle('hidden', step !== 1);
    $('#step-2').classList.toggle('hidden', step !== 2);
    $('#next-step').classList.toggle('hidden', step === 2 || mode === 'scenario');
    $('#start').classList.toggle('hidden', step !== 2 && mode !== 'scenario');
  };

  const renderModes = () => {
    root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === mode));
    $('#scenario-panel').classList.toggle('hidden', mode !== 'scenario');
    $('#scale-panel').classList.toggle('hidden', mode === 'scenario');
    $('#cand-panel').classList.toggle('hidden', mode !== 'candidate');
    $('#chaos-panel').classList.toggle('hidden', mode !== 'chaos');
    if (mode === 'chaos') spice = 'chaos';
    setStep(step);
    syncSpice();
    syncWorld();
  };

  const renderScenarios = () => {
    const box = $('#scenario-cards');
    box.innerHTML = SCENARIOS.map(sc => `
      <div class="scenario-card" data-sc="${sc.id}">
        <div class="sc-top"><b>${esc(sc.name)}</b><span class="diff-pill ${sc.difficulty.toLowerCase()}">${sc.difficulty}</span></div>
        <p>${esc(sc.tagline)}</p>
        <div class="sc-meta">${sc.population} citizens · ${sc.eraMode} · ${sc.mode === 'candidate' ? 'Candidate Mode' : 'Governance'}</div>
      </div>`).join('');
    box.querySelectorAll<HTMLElement>('[data-sc]').forEach(el => {
      el.onclick = () => {
        const sc = SCENARIOS.find(x => x.id === el.dataset.sc)!;
        root.classList.add('hidden');
        opts.onStart(buildScenarioConfig(sc));
      };
    });
  };

  const renderTraits = () => {
    const box = $('#c-traits');
    box.innerHTML = CANDIDATE_TRAITS.map(t => `
      <button class="trait-chip ${candTraits.has(t.id) ? 'selected' : ''}" data-trait="${t.id}" title="${esc(t.desc)}">${esc(t.name)}</button>
    `).join('');
    box.querySelectorAll<HTMLButtonElement>('[data-trait]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.trait!;
        if (candTraits.has(id)) candTraits.delete(id);
        else if (candTraits.size < 3) candTraits.add(id);
        renderTraits();
      };
    });
  };

  const renderChaos = () => {
    const box = $('#chaos-cards');
    box.innerHTML = CHAOS_MODS.map(m => `
      <button class="chaos-chip ${chaosMods.has(m.id) ? 'selected' : ''}" data-cmod="${m.id}">
        <b>${esc(m.name)}</b><span>${esc(m.desc)}</span>
      </button>`).join('');
    box.querySelectorAll<HTMLButtonElement>('[data-cmod]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.cmod!;
        if (chaosMods.has(id)) chaosMods.delete(id); else chaosMods.add(id);
        renderChaos();
      };
    });
  };

  const syncSpice = () => {
    root.querySelectorAll<HTMLButtonElement>('[data-spice]').forEach(b => b.classList.toggle('selected', b.dataset.spice === spice));
  };

  const renderCards = () => {
    sizeCards.innerHTML = '';
    for (const s of SIZE_PRESETS) {
      const c = document.createElement('div');
      c.className = 'size-opt' + (s === size ? ' selected' : '');
      c.innerHTML = `<div class="num">${s.population}</div><div class="nm">${s.name}</div><div class="ds">${s.description}</div>`;
      c.onclick = () => { size = s; population = s.population; renderCards(); syncWorld(); };
      sizeCards.append(c);
    }
    ideoCards.innerHTML = '';
    for (const p of IDEOLOGY_PRESETS) {
      const c = document.createElement('div');
      c.className = 'charter' + (p === ideology ? ' selected' : '');
      c.innerHTML = `<div class="nm">${p.name}</div><div class="tg">${p.tag}</div><div class="ds">${p.description}</div>`;
      c.onclick = () => {
        ideology = p;
        policy = clonePolicy(p.policy);
        culture = flattenCulture(cloneCulture(p.culture));
        renderCards(); renderAdvanced(); syncWorld();
        opts.onPreview?.(currentConfig());
      };
      ideoCards.append(c);
    }
  };

  const renderAdvanced = () => {
    renderFields($('#policy-fields'), POLICY_FIELDS, policy, (k, v) => { (policy as unknown as Record<string, unknown>)[k as string] = v; syncWorld(); }, { includeSetupOnly: true });
    renderFields($('#culture-fields'), CULTURE_FIELDS, culture, (k, v) => { (culture as unknown as Record<string, unknown>)[k as string] = v; });
  };

  const syncWorld = () => {
    popInput.value = String(population); popVal.textContent = String(population); seedInput.value = String(seed);
    const modeTag = mode === 'candidate' ? `Candidate: ${candName}` : mode === 'chaos' ? 'Chaos Lab' : 'Architect Sandbox';
    $('#summary').textContent = `${modeTag} · ${population} pop · ${ideology.name} · ${eraMode}`;
    const p = policy;
    const gov = { none: 'No state', council: 'Open councils', democracy: `Elected (${p.electoralSystem.toUpperCase()})`, autocracy: 'One-party rule', monarchy: 'Hereditary crown' }[p.governance];
    const pc = (v: number) => `${Math.round(v * 100)}%`;
    $('#brief').innerHTML = `<div class="nm">${ideology.name}</div><div class="muted">${ideology.tag}</div>
      <div class="facts"><span>Gov <b>${gov}</b></span><span>Property <b>${p.ownership}</b></span><span>Alloc <b>${p.allocation}</b></span>
      <span>Tax <b>${pc(p.taxRate)}</b></span><span>Welfare <b>${pc(p.welfare)}</b></span><span>Liberty <b>${pc(p.civilLiberty)}</b></span></div>`;
  };

  root.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(b => {
    b.onclick = () => setStep(Number(b.dataset.step) as 1 | 2);
  });
  $('#next-step').onclick = () => setStep(2);
  root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => {
    b.onclick = () => { mode = b.dataset.mode as GameMode; renderModes(); };
  });
  root.querySelectorAll<HTMLButtonElement>('[data-spice]').forEach(b => {
    b.onclick = () => { spice = b.dataset.spice as SpiceLevel; syncSpice(); syncWorld(); };
  });
  eraSel.onchange = () => { eraMode = eraSel.value as EraMode; syncWorld(); opts.onPreview?.(currentConfig()); };
  popInput.oninput = () => { population = Number(popInput.value); popVal.textContent = String(population); syncWorld(); };
  seedInput.onchange = () => { seed = Number(seedInput.value) || 1; };

  $<HTMLInputElement>('#c-name').oninput = e => { candName = (e.target as HTMLInputElement).value; syncWorld(); };
  $<HTMLSelectElement>('#c-origin').onchange = e => { candOrigin = (e.target as HTMLSelectElement).value as CandidateOrigin; };
  $<HTMLSelectElement>('#c-pmode').onchange = e => { candPartyMode = (e.target as HTMLSelectElement).value as 'found' | 'join'; };
  $<HTMLInputElement>('#c-pname').oninput = e => { candPartyName = (e.target as HTMLInputElement).value; };
  $<HTMLInputElement>('#c-econ').oninput = e => { candEcon = Number((e.target as HTMLInputElement).value); $('#c-econ-v').textContent = candEcon.toFixed(2); };
  $<HTMLInputElement>('#c-auth').oninput = e => { candAuth = Number((e.target as HTMLInputElement).value); $('#c-auth-v').textContent = candAuth.toFixed(2); };
  $<HTMLInputElement>('#c-trad').oninput = e => { candTrad = Number((e.target as HTMLInputElement).value); $('#c-trad-v').textContent = candTrad.toFixed(2); };

  renderScenarios(); renderTraits(); renderChaos(); renderCards(); renderAdvanced(); renderModes();

  $('#start').onclick = () => {
    root.classList.add('hidden');
    opts.onStart(currentConfig());
  };
  const resume = root.querySelector('#resume') as HTMLButtonElement | null;
  if (resume) resume.onclick = () => { root.classList.add('hidden'); opts.onResume!(); };
  const file = $<HTMLInputElement>('#file');
  $('#load').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    const text = await f.text();
    root.classList.add('hidden');
    opts.onLoad(text);
  };
}
