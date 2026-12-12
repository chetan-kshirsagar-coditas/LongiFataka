// Types shared by the factory, the board server and the web UI.

export interface Task { id: string; title: string; criteria: string[]; parent?: string; consults?: number }

export interface Commands { install?: string; build?: string; test: string; lint?: string; e2e?: string }

export interface StuckTask { id: string; title: string; reason: string }

export interface TestCounts { pass: number; total: number }

export interface RunState {
  id: string;
  team: string;
  repo: string;
  backend: string;
  started: string;
  ended?: string;
  tasks: Task[];
  done: string[];
  stuck: StuckTask[];
  station: string;
  taskIndex: number;
  tests: TestCounts;
  costUsd: number;
  tokens: number;
  calls: number;
  finished: boolean;
  stuckOn: string;
  result?: string;
  commands?: Commands;
  repoMap?: string;
  interfaces?: string;
  baseBranch?: string;
  baseSha?: string;
  prUrl?: string;
  deploy?: string;
  testFiles?: Record<string, string[]>;
  replans?: Array<{ from: string; to: string[]; reason: string }>;
}

export interface FactoryConfig {
  team: string;
  backend: 'claude-cli' | 'opencode';
  retries: number;
  timeoutMs: number;
  statusEveryMs: number;
  'claude-cli': Record<string, string>;
  opencode: { chain: string[] };
  maxTurns?: Partial<Record<Role, number>>;
  gateTimeoutMs?: number;                     // per gate command; default 15 min   // per-role agent-loop turn cap
  contextTokens?: Record<string, number>;     // per backend: the model's context window, used to size prompts
}

export type Role = 'manager' | 'tester' | 'builder' | 'reviewer' | 'supervisor';

export type EventType = 'agent' | 'gate' | 'retry' | 'stuck' | 'guard' | 'error';

export interface RunEvent {
  t: string;
  type: EventType;
  role?: Role;
  model?: string;
  tokens?: number;
  costUsd?: number;
  ms?: number;
  turns?: number;
  promptTokens?: number;
  resumed?: boolean;
  hitTurnCap?: boolean;
  preview?: string;
  summary?: string;
  name?: string;
  ok?: boolean;
  out?: string;
  gate?: string;
  task?: string;
  attempt?: number;
  msg?: string;
}

// ---- board

export type Column = 'backlog' | 'planning' | 'building' | 'review' | 'done' | 'attention';

export type MergeMode = 'auto' | 'pr';

export interface Project {
  id: number;
  name: string;
  repo: string; // local working copy
  remote?: string; // GitHub origin URL, if connected
  merge: MergeMode; // auto = merge the PR when gates pass; pr = open it and stop
  deployCommand?: string; // optional command run after merge
}

export type SprintStatus = 'planned' | 'active' | 'completed';

export interface Sprint {
  id: number;
  name: string;
  goal: string;
  status: SprintStatus;
  created: string;
  started?: string;
  ended?: string;
}

export interface SprintCard extends Sprint {
  total: number;
  merged: number;
  running: number;
  attention: number;
  costUsd: number;
  blockedBy?: number; // ticket id that paused the sprint
}

export interface Ticket {
  id: number;
  projectId?: number;
  sprintId?: number;
  order: number;
  title: string;
  body: string;
  repo: string;
  created: string;
  runId?: string;
  interrupted?: boolean;
}

export interface Card {
  id: number;
  sprintId?: number;
  order: number;
  title: string;
  repo: string;
  runId?: string;
  project?: string;
  prUrl?: string;
  deploy?: string;
  column: Column;
  station?: string;
  running: boolean;
  tests?: TestCounts;
  costUsd: number;
  done: number;
  total: number;
  stuck: StuckTask[];
  stuckOn: string;
  result: string;
  created?: string;   // when the ticket was filed
  started?: string;   // when the factory started its run
  ended?: string;     // when the run finished
  tokens?: number;
  calls?: number;
  branch?: string;    // factory/<runId>
}

export interface BoardResponse {
  autopilot: boolean;
  backend: string;
  busy: boolean;
  projects: Project[];
  sprints: SprintCard[];
  tickets: Card[];
}

export interface TicketDetail {
  ticket: Ticket;
  card: Card;
  state: RunState | null;
  status: string;
  events: RunEvent[];
  log: string;
}

// One message the factory sent to Factory Floor, with the server's answer (status 0 = never got one).
export interface FloorRecord {
  t: string;
  run?: string;
  type: string;
  ok: boolean;
  status: number;
  reply?: string;
  error?: string;
  event: Record<string, any>;
}
export interface FloorResponse { enabled: boolean; endpoint: string; messages: FloorRecord[] }
