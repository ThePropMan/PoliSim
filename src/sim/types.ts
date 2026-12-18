export interface Vec2 { x: number; z: number }

/** Simulated days per year. Defined here (not simulation.ts) so leaf modules like
 *  environment.ts can use it without a circular import. */
export const DAYS_PER_YEAR = 30;

export type Good = 'food' | 'raw' | 'goods' | 'tools' | 'luxury';
export const GOODS: readonly Good[] = ['food', 'raw', 'goods', 'tools', 'luxury'];

export type Job =
  | 'child' | 'student' | 'retired' | 'unemployed'
  | 'farmer' | 'miner' | 'lumberjack'
  | 'crafter' | 'factory_worker' | 'smith' | 'baker' | 'tailor'
  | 'builder' | 'merchant' | 'banker' | 'clerk' | 'tavern_keeper'
  | 'healer' | 'teacher' | 'scholar' | 'guard' | 'official' | 'priest' | 'artist';

export type BuildingType =
  | 'shanty' | 'house' | 'tenement' | 'manor'
  | 'farm' | 'mill' | 'bakery' | 'lumber_camp' | 'mine'
  | 'workshop' | 'smithy' | 'tailor_shop' | 'factory' | 'warehouse'
  | 'market' | 'bank' | 'tavern' | 'theater'
  | 'clinic' | 'school' | 'university' | 'temple'
  | 'townhall' | 'guardhouse' | 'prison' | 'yard' | 'plaza' | 'monument'
  | 'park' | 'transit' | 'statue';

export type Activity =
  | 'sleep' | 'commute' | 'work' | 'leisure' | 'school' | 'worship' | 'culture'
  | 'queue' | 'protest' | 'jailed' | 'strike' | 'home' | 'riot';

export type Ownership = 'private' | 'collective' | 'state';
export type Allocation = 'market' | 'planned' | 'commons';
export type Governance = 'none' | 'council' | 'democracy' | 'autocracy' | 'monarchy';
export type ElectoralSystem = 'fptp' | 'pr' | 'runoff';

export type GameMode = 'sandbox' | 'candidate' | 'scenario' | 'chaos';
export type SpiceLevel = 'serious' | 'standard' | 'chaos';
export type EraId = 'pastoral' | 'industrial' | 'modern' | 'metropolis';
export type EraMode = 'dynamic' | EraId;
export type HatOverride = 'none' | 'tophat' | 'beret' | 'cone' | 'tinfoil' | 'crown';
export type BuildingStyle = 'classic' | 'brutalist' | 'glass' | 'gilded' | 'eco' | 'slum';

export type LifeGoal =
  | 'business' | 'homeowner' | 'elite' | 'office' | 'union'
  | 'family' | 'artist' | 'quiet' | 'wealth' | 'crank';

export type PlanningStrategy =
  | 'balanced'
  | 'five_year_industrial'
  | 'agrarian_sufficiency'
  | 'consumer_plenty'
  | 'militarist_mobilization'
  | 'technocratic_science';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'drought' | 'snow';

export type SocialClass = 'underclass' | 'working' | 'middle' | 'elite';
export type Subculture = 'mainstream' | 'traditionalist' | 'bohemian' | 'labor_militant' | 'entrepreneur' | 'nationalist' | 'communitarian';

/** Each axis in [-1, 1]. econ: -1 collectivist/left .. +1 free-market/right.
 *  auth: -1 libertarian .. +1 authoritarian. trad: -1 progressive .. +1 traditional. */
export interface Beliefs { econ: number; auth: number; trad: number }

/** Big Five, each in [0, 1]. */
export interface Personality { O: number; C: number; E: number; A: number; N: number }

/** Satisfaction levels in [0, 1], 1 = fully satisfied. */
export interface Needs {
  food: number; rest: number; social: number; comfort: number;
  safety: number; health: number; freedom: number;
  purpose: number; culture: number;
}

export interface Memory { day: number; text: string; tag?: string }

export interface Agent {
  id: number;
  name: string;
  sex: 'M' | 'F';
  age: number;
  personality: Personality;
  /** Innate temperament + upbringing anchor — prevents everyone from drifting into identical clones. */
  disposition: Beliefs;
  beliefs: Beliefs;
  needs: Needs;
  happiness: number;
  approval: number;
  grievance: number;
  fear: number;
  skill: number;
  education: number;
  religiosity: number;
  classIdentity: SocialClass;
  subculture: Subculture;
  job: Job;
  workplaceId: number | null;
  householdId: number;
  partnerId: number | null;
  parents: number[];
  children: number[];
  friends: number[];
  rivals?: number[];
  factionId: number | null;
  commitment: number;
  /** Party identification: the faction this voter backed last election — losers keep a floor. */
  votedFor?: number;
  voteReason?: string;
  activity: Activity;
  pos: Vec2;
  target: Vec2;
  targetBuildingId: number | null;
  jailedUntil: number;
  hungerDays: number;
  unemployedDays: number;
  income: number;
  memory: Memory[];
  /** Recent-arrival marker (immigrants): until this day natives may react defensively. */
  newcomerUntil?: number;
  /** Infected with the current epidemic until this day. */
  sickUntil?: number;
  /** Recently recovered: immune until this day. */
  immuneUntil?: number;
  causeOfDeath?: string;
  /** Deep citizen mind & visual individuality */
  goal?: LifeGoal;
  goalProgress?: number;
  protestThreshold?: number;
  legendTag?: string;
  skinTone?: number;
  hairColor?: number;
  hat?: string;
  crazeId?: string;
  crazeUntil?: number;
  promiseTrust?: number;
  isPlayerCandidate?: boolean;
  thoughtChain?: string[];
}

export interface Household {
  id: number;
  members: number[];
  money: number;
  debt: number;
  food: number;
  goods: number;
  luxury: number;
  homeId: number | null;
  income: number;
  arrears: number;
  lastRentPaid?: number;
  lastFoodPaid?: number;
  lastTaxPaid?: number;
}

export interface Building {
  id: number;
  type: BuildingType;
  pos: Vec2;
  size: { w: number; d: number; h: number };
  /** Yaw angle in radians facing the adjacent street */
  facing?: number;
  /** Parcel assembly span (1 = single lot, 2 = merged double-lot, 3 = mega-block) */
  lotSpan?: number;
  /** Functional land-use zone */
  districtZone?: 'civic' | 'cbd' | 'waterfront' | 'residential' | 'industrial' | 'rural';
  /** True when a private firm went bankrupt and is temporarily boarded up */
  vacant?: boolean;
  capacity: number;
  ownerKind: Ownership;
  ownerHouseholdId: number | null;
  cash: number;
  debt: number;
  stock: number;
  inputStock: number;
  tools: number;
  workers: number[];
  residents: number[];
  complete: boolean;
  progress: number;
  /** Structural condition 0..1; storms and time wear it down, builders repair it. */
  condition: number;
  wage: number;
  output: number;
  quota: number;
  /** Urban morphology & vertical redevelopment (PoliSim 2.0) */
  tier?: number;
  floors?: number;
  landValue?: number;
  redevPressure?: number;
  upgrading?: boolean;
  style?: BuildingStyle;
  builtDay?: number;
  statueScale?: number;
  customName?: string;
}

export interface Faction {
  id: number;
  name: string;
  color: string;
  platform: Beliefs;
  /** Platform at founding — used to measure how far the party has drifted from its roots. */
  founding: Beliefs;
  founderId: number;
  /** Current party leader (may differ from founder after elections/death). */
  leaderId: number;
  foundedDay: number;
  lastPurge: number;
  underground: boolean;
  members: number;
  strength: number;
  anger: number;
  protestDays: number;
  strikeToday: boolean;
  protestToday: boolean;
  lastAction: number;
  /** Party funds: member dues + wealthy patron donations; spent campaigning in elections. */
  treasury: number;
  /** Seats won in the last parliamentary election. */
  seats: number;
}

export interface Policy {
  ownership: Ownership;
  allocation: Allocation;
  governance: Governance;
  planningStrategy: PlanningStrategy;
  taxRate: number;
  welfare: number;
  publicServices: number;
  enforcement: number;
  civilLiberty: number;
  wageFloor: number;
  inheritance: number;
  corruption: number;
  planningEfficiency: number;
  ownerConcentration: number;
  birthSupport: number;
  electionYears: number;
  /** Constitutional order */
  electoralSystem: ElectoralSystem;
  /** Share of adults enfranchised (property franchise etc. — poorest excluded first). */
  suffrage: number;
  /** Max consecutive terms a leader may serve; 0 = unlimited. */
  termLimits: number;
  /** Independent courts: block unconstitutional seizures, soften purges. */
  judiciary: number;
  /** Free press spreads scandal; censorship suppresses it but dissent goes underground. */
  pressFreedom: number;
  /** Praetorianism: how autonomous/powerful the armed guards are as a political actor. */
  militaryPower: number;
  interestRate: number;
  moneyPrinting: number;
  culturalSubsidy: number;
  religiousFreedom: number;
  /** Urban, trade & novelty policy levers (PoliSim 2.0) */
  zoningFreedom?: number;
  tariffs?: number;
  greenRegulation?: number;
  absurdLaws?: string[];
  mandatoryHat?: HatOverride;
}

export interface Culture {
  collectivism: number;
  trust: number;
  religiosity: number;
  workEthic: number;
  artisticSpirit: number;
  socialMobility: number;
  classConsciousness: number;
  cohesion: number;
  festivalDaysLeft: number;
  beliefCenter: Beliefs;
  beliefSpread: number;
  /** Adaptive material expectations: people judge comfort against what they've grown used to. */
  comfortNorm: number;
}

export interface Government {
  regimeName: string;
  position: Beliefs;
  leaderId: number | null;
  rulingFactionId: number | null;
  /** Factions sharing power in a coalition government (includes ruling party). */
  coalition: number[];
  /** Seat allocation from the last election: factionId -> seats. */
  parliament: { factionId: number; seats: number }[];
  /** No majority could form a government — interim regime, policy frozen. */
  caretaker: boolean;
  treasury: number;
  stateDebt: number;
  legitimacy: number;
  since: number;
  lastElection: number;
  revolutions: number;
  elections: number;
  lastRiot: number;
  /** Consecutive terms the current leader has held office. */
  termsServed: number;
  /** Days of martial law remaining (protests banned, production dampened). */
  martialLaw: number;
  /** Accumulated corruption scandal pressure; erupts when press is free. */
  scandal: number;
  /** Hidden dissent pressure built up under censorship; erupts in bigger explosions. */
  pentUp: number;
  /** Loyalty of the guards/security apparatus to the regime (0..1). Defection topples autocracies. */
  securityLoyalty: number;
  /** Day of the last autocratic thaw/tightening decision. */
  lastCourse: number;
  /** Day of the last party merger (mergers are rate-limited). */
  lastMerge: number;
  /** Constitutional settlement (founding policy + the beliefs that chose it); reset by revolutions. */
  baseline?: { policy: Policy; beliefs: Beliefs };
  /** Day of the last successful revolution or coup (new regimes get a consolidation window). */
  lastRegimeChange?: number;
  /** Day of the last government concession to street pressure (rate-limited). */
  lastConcession?: number;
  /** Smoothed per-capita *income* inequality — what people actually feel day to day. */
  incomeGini?: number;
  /** Custom user-editable city/currency/paper names */
  cityName?: string;
  currencyName?: string;
  newspaperName?: string;
}

export interface Market {
  prices: Record<Good, number>;
  demand: Record<Good, number>;
  supply: Record<Good, number>;
  produced: Record<Good, number>;
  consumed: Record<Good, number>;
  spoiled: Record<Good, number>;
  foodPrice: number;
  goodsPrice: number;
  foodDemand: number;
  foodSupply: number;
  goodsDemand: number;
  goodsSupply: number;
  avgWage: number;
  priceIndex: number;
  inflationRate: number;
  moneySupply: number;
  totalPrivateDebt: number;
  defaultCount: number;
  /** Speculative asset bubble heat (0..1) */
  bubbleHeat?: number;
  tradeBalance?: number;
}

export interface PlanState {
  strategy: PlanningStrategy;
  quotas: Record<Good, number>;
  fulfilled: Record<Good, number>;
  shortageSeverity: Record<Good, number>;
  queueHours: number;
  blackMarketShare: number;
  planCycleDay: number;
  fiveYearProgress: number;
  rationLevel: number;
}

export interface StatSample {
  day: number;
  pop: number;
  happiness: number;
  /** Wealth Gini (incl. property). */
  gini: number;
  /** Smoothed per-capita income Gini — the felt-inequality measure behaviour responds to. */
  incomeGini: number;
  legitimacy: number;
  foodSecurity: number;
  unemployment: number;
  treasury: number;
  avgWealth: number;
  crime: number;
  factionStrength: number;
  births: number;
  deaths: number;
  econ: number;
  auth: number;
  trad: number;
  beliefSpread: number;
  inflation: number;
  priceIndex: number;
  totalDebt: number;
  shortage: number;
  cohesion: number;
  avgLandValue?: number;
  maxFloors?: number;
  techLevel?: number;
}

export type EventKind = 'info' | 'birth' | 'death' | 'politics' | 'unrest' | 'economy' | 'crime' | 'culture';

export type SceneKind =
  | 'riot' | 'crackdown' | 'strike' | 'rally' | 'uprising' | 'revolution' | 'coup' | 'martial'
  | 'purge' | 'election' | 'merger' | 'split' | 'coronation' | 'reform'
  | 'storm' | 'drought' | 'festival' | 'famine' | 'plague';

/** Optional cinematic payload attached to dramatic events (rendered by the HUD, ignored headless). */
export interface Scene {
  kind: SceneKind;
  color?: string;
  color2?: string;
  n?: number;
  bars?: { color: string; value: number; label: string }[];
  pos?: Vec2;
}

export interface SimEvent {
  day: number;
  hour: number;
  text: string;
  kind: EventKind;
  agentId?: number;
  scene?: Scene;
  pos?: Vec2;
}

/** Coarse heightfield + resource overlay, generated from the world seed.
 *  All arrays are `size*size`, row-major; `cellSize` is world units per cell. */
export interface TerrainMap {
  size: number;
  cellSize: number;
  height: number[];
  soil: number[];
  ore: number[];
  forest: number[];
  water: number[];
  river?: Vec2[];
  bridges?: Vec2[];
}

export interface Current {
  id: string;
  label: string;
  econ: number;
  auth: number;
  trad: number;
  grievance: number;
  daysLeft: number;
  spicy?: boolean;
}

/** Dynamic road segment connecting urban parcels & districts. */
export interface RoadSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  tier: 1 | 2 | 3 | 4;
  kind?: 'boulevard' | 'arterial' | 'street' | 'lane' | 'quay';
  n1?: number;
  n2?: number;
}

export interface StreetNode {
  id: number;
  x: number;
  z: number;
  neighbors: number[];
}

export interface ParcelSlot {
  x: number;
  z: number;
  facing: number;
  zone: 'civic' | 'cbd' | 'waterfront' | 'residential' | 'industrial' | 'rural';
  used: boolean;
}

export type DistrictZoneRule = 'auto' | 'low' | 'mixed' | 'high' | 'park';

export interface UrbanState {
  era: EraId;
  eraMode: EraMode;
  techLevel: number;
  avgLandValue: number;
  skylineMaxFloors: number;
  upgradesCount: number;
  /** Coarse 24x24 land-value & pollution fields over the built world */
  gridSize: number;
  landValueGrid: number[];
  pollutionGrid: number[];
  roads: RoadSegment[];
  streetNodes?: StreetNode[];
  freeParcels?: ParcelSlot[];
  districtZoning: Record<number, DistrictZoneRule>;
  /** Set of building IDs demolished/redeveloped recently (triggers VFX) */
  recentUpgrades: { buildingId: number; day: number; newTier: number; x: number; z: number }[];
}

export interface TradePartner {
  id: string;
  name: string;
  relation: number;
  demandGood: Good;
  supplyGood: Good;
  priceMult: number;
  embargo: boolean;
}

export interface MediaOutlet {
  id: string;
  name: string;
  kind: 'broadsheet' | 'state' | 'tabloid' | 'samizdat' | 'social';
  slant: Beliefs;
  reach: number;
  credibility: number;
}

export interface DilemmaOption {
  id: string;
  label: string;
  summary: string;
  tags: string[];
  cost?: number;
}

export interface ActiveDilemma {
  id: string;
  defId: string;
  title: string;
  category: 'crisis' | 'policy' | 'scandal' | 'urban' | 'spicy' | 'foreign';
  body: string;
  day: number;
  options: DilemmaOption[];
  targetPos?: Vec2;
  spicy?: boolean;
  meta?: Record<string, string | number>;
}

export interface SocialPost {
  id: number;
  day: number;
  hour: number;
  authorId: number;
  handle: string;
  authorName: string;
  role: string;
  text: string;
  likes: number;
  tag: string;
  factionColor?: string;
  sentiment: 'pos' | 'neg' | 'funny' | 'angry';
}

export interface ElectionBroadcast {
  day: number;
  year: number;
  regimeName: string;
  turnout: number;
  winnerId: number | null;
  winnerName: string;
  winnerColor: string;
  leaderName: string;
  margin: number;
  flipped: boolean;
  coalition: number[];
  results: {
    factionId: number;
    name: string;
    color: string;
    votes: number;
    voteShare: number;
    seats: number;
    prevSeats: number;
  }[];
  districtWinners: { name: string; color: string; factionName: string; x: number; z: number }[];
  punditQuote: string;
}

export type CandidateOrigin = 'grassroots' | 'tycoon' | 'officer' | 'scholar' | 'cleric' | 'outsider';

export interface CandidateConfig {
  name: string;
  sex: 'M' | 'F';
  origin: CandidateOrigin;
  beliefs: Beliefs;
  traits: string[];
  partyMode: 'join' | 'found';
  partyName?: string;
  hat?: string;
}

export interface CampaignPromise {
  id: string;
  label: string;
  metric: 'tax_low' | 'tax_high' | 'welfare_high' | 'housing_build' | 'crime_low' | 'liberty_high' | 'order_high' | 'statue';
  target: number;
  madeDay: number;
  deadlineDay: number;
  status: 'active' | 'kept' | 'broken';
}

export interface BillClause {
  title: string;
  key: keyof Policy | 'absurd_law' | 'landmark';
  value: number | string;
}

export interface PendingBill {
  id: string;
  title: string;
  key: keyof Policy | 'absurd_law';
  value: number | string;
  clauses?: BillClause[];
  yesSeats: number;
  noSeats: number;
  neededSeats: number;
  supportByFaction: {
    factionId: number;
    name: string;
    color: string;
    seats: number;
    vote: 'yes' | 'no' | 'undecided';
    reason: string;
  }[];
  dealsMade: number;
}

export interface DonorContract {
  id: string;
  bloc: 'guild' | 'union' | 'grassroots' | 'backroom';
  label: string;
  amount: number;
  expectation: string;
  metric: 'tax_low' | 'welfare_high' | 'zoning_high' | 'none';
  expiresDay: number;
  fulfilled?: boolean;
}

export interface DebateState {
  active: boolean;
  round: number;
  totalRounds: number;
  topic: string;
  question: string;
  opponents: { agentId: number; name: string; factionName: string; color: string; score: number }[];
  playerScore: number;
  momentum: number;
  lastQuote: string;
  soundbites: string[];
  options: { id: string; label: string; tone: 'ideologue' | 'moderate' | 'populist' | 'attack' | 'joke'; quote: string }[];
}

export interface Dossier {
  id: string;
  targetAgentId: number;
  targetName: string;
  factionId: number;
  factionName: string;
  secret: string;
  severity: number;
  discoveredDay: number;
  used: boolean;
}

export interface CabinetMember {
  role: 'treasurer' | 'police_chief' | 'chief_planner' | 'press_secretary';
  agentId: number;
  name: string;
  competence: number;
  loyalty: number;
}

export interface CandidateState {
  agentId: number;
  factionId: number | null;
  origin: CandidateOrigin;
  traits: string[];
  warChest: number;
  politicalCapital: number;
  credibility: number;
  nameRecognition: number;
  scandalHeat: number;
  inOffice: boolean;
  termsWon: number;
  yearsInPower: number;
  peakApproval: number;
  billsPassed: number;
  statuesBuilt: number;
  promises: CampaignPromise[];
  dossiers: Dossier[];
  cabinet: CabinetMember[];
  donors?: DonorContract[];
  districtOffices?: number[];
  activeRally?: { x: number; z: number; untilDay: number; color: string; districtName: string } | null;
  pendingBill: PendingBill | null;
  debate: DebateState | null;
  protegeId: number | null;
  lastRallyDay: number;
  lastSmearDay: number;
  retired: boolean;
  legacyScore: number;
  legacyVerdict?: string;
}

export interface ScenarioObjective {
  id: string;
  label: string;
  done: boolean;
  failed?: boolean;
  progress?: string;
}

export interface ScenarioProgress {
  id: string;
  name: string;
  description: string;
  objectives: ScenarioObjective[];
  status: 'active' | 'won' | 'lost';
  medal?: 'bronze' | 'silver' | 'gold';
  deadlineDay?: number;
}

export interface WorldConfig {
  sizePreset: string;
  ideologyPreset: string;
  population: number;
  seed: number;
  policy: Policy;
  culture: Culture;
  mode?: GameMode;
  spice?: SpiceLevel;
  eraMode?: EraMode;
  scenarioId?: string;
  chaosMods?: string[];
  cityName?: string;
  currencyName?: string;
  candidateConfig?: CandidateConfig;
}

export interface WorldState {
  version: number;
  config: WorldConfig;
  tick: number;
  day: number;
  hour: number;
  agents: Agent[];
  households: Household[];
  buildings: Building[];
  factions: Faction[];
  gov: Government;
  policy: Policy;
  culture: Culture;
  market: Market;
  plan: PlanState;
  store: Record<Good, number>;
  harvest: number;
  terrain: TerrainMap;
  weather: { kind: WeatherKind; daysLeft: number };
  epidemic?: { active: boolean; name: string; startDay: number; cases: number; peak: number; deaths: number; virulence: number };
  currents?: Current[];
  currentCooldowns?: Record<string, number>;
  stats: StatSample[];
  events: SimEvent[];
  counters: { births: number; deaths: number; crimes: number; divorces: number; defaults: number };
  nextId: number;
  rngState: number;
  graveyard: number;
  /** PoliSim 2.0 subsystems */
  mode?: GameMode;
  spice?: SpiceLevel;
  sandboxCheats?: boolean;
  urban?: UrbanState;
  tradePartners?: TradePartner[];
  media?: MediaOutlet[];
  activeDilemma?: ActiveDilemma | null;
  dilemmaCooldowns?: Record<string, number>;
  dilemmaHistory?: { day: number; title: string; choice: string }[];
  socialFeed?: SocialPost[];
  lastBroadcast?: ElectionBroadcast | null;
  candidate?: CandidateState | null;
  scenario?: ScenarioProgress | null;
  /** Active viral craze (Tulip mania, sports rivalry, conspiracy panic, etc.) */
  craze?: { id: string; name: string; kind: 'mania' | 'conspiracy' | 'sports' | 'cult'; cases: number; daysLeft: number } | null;
  /** Active causal explanation factors for KPI tooltips */
  causalNotes?: {
    inflation: string[];
    happiness: string[];
    legitimacy: string[];
    housing: string[];
  };
}
