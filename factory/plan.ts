// Cleans the manager's plan before any agent works on it. Every task costs a tester run, a builder run and a review,
// so tasks that deliver no code are pure waste: the tester already writes tests for every task, and the factory
// already runs the whole suite. A weak model likes to add "Create test file" and "Run all tests" as tasks of their own.
import type { Task } from '../shared/types.ts';

const RUN_TESTS = /^(?:run|execute|verify|validate|ensure|check|confirm|make sure)\b.*\b(?:tests?|test suites?|suite|builds?|lint(?:ing)?|passes|pass)\b/i;
const WRITE_TESTS = /^(?:create|write|add|implement|set ?up|develop)\b.*\b(?:tests?|test files?|test suites?|unit tests?|specs?)\b/i;

export const isMetaTask = (t: Task): boolean => RUN_TESTS.test(t.title.trim()) || WRITE_TESTS.test(t.title.trim());

// Drops tasks that only write or run tests. Never leaves the plan empty: if every task looks like that, the plan stays as it was.
export function dropMetaTasks(tasks: Task[]): { tasks: Task[]; dropped: Task[] } {
  const keep = tasks.filter((t) => !isMetaTask(t));
  if (!keep.length) return { tasks, dropped: [] };
  return { tasks: keep, dropped: tasks.filter((t) => isMetaTask(t)) };
}
