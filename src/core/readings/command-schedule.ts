export interface Waiting {
  readonly weight: number;
  readonly group?: number;
  readonly needs: readonly string[];
}

export interface Room {
  readonly capacity: number;
  readonly used: number;
  readonly running: ReadonlyMap<number, number>;
  readonly groups: ReadonlyMap<number, number>;
  readonly passed: ReadonlySet<string>;
  readonly failed: ReadonlySet<string>;
}

export const CHUNK = 64;

export function heaviestFirst(tests: readonly string[], seconds: ReadonlyMap<string, number>): string[] {
  const weight = (test: string): number => seconds.get(test) ?? Infinity;
  return tests.map((test, at) => ({ test, at })).sort((a, b) => weight(b.test) - weight(a.test) || a.at - b.at).map(({ test }) => test);
}

export function chunksOf<T>(items: readonly T[], size: number = CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let from = 0; from < items.length; from += size) chunks.push(items.slice(from, from + size));
  return chunks;
}

export const chunkWeight = (capacity: number): number => (capacity <= 1 ? capacity : capacity / 2);

export function schedule<T extends Waiting>(waiting: readonly T[], room: Room): { readonly start: readonly T[]; readonly blocked: readonly T[] } {
  let used = room.used;
  const running = new Map(room.running);
  const start: T[] = [];
  const blocked: T[] = [];
  for (const command of waiting) {
    if (command.needs.some((need) => room.failed.has(need))) {
      blocked.push(command);
      continue;
    }
    if (!command.needs.every((need) => room.passed.has(need))) continue;
    if (used + command.weight > room.capacity) continue;
    const group = command.group;
    const limit = group === undefined ? undefined : room.groups.get(group);
    const busy = group === undefined ? 0 : (running.get(group) ?? 0);
    if (limit !== undefined && busy >= limit) continue;
    used += command.weight;
    if (group !== undefined) running.set(group, busy + 1);
    start.push(command);
  }
  return { start, blocked };
}
