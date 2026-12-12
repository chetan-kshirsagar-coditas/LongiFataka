// Display names for the agent roles. Role keys stay the same everywhere else (events, CSS classes, costs).
export const AGENT_NAMES: Record<string, string> = {
  supervisor: 'Agarbatti',
  manager: 'Rocket',
  tester: 'Tikli',
  builder: 'Anar',
  reviewer: 'Sutli Bomb',
};

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** "Agarbatti (Supervisor)"; unknown roles fall back to the capitalised role. */
export const agentLabel = (role: string): string => {
  const name = AGENT_NAMES[role];
  return name ? `${name} (${cap(role)})` : cap(role);
};

/** Avatar letter: first letter of the agent's name. */
export const agentInitial = (role: string): string => (AGENT_NAMES[role] ?? role)[0].toUpperCase();
