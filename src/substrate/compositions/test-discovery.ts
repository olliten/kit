import { filesystem } from "../adapters/filesystem.js";

const SKIP = /^(?:node_modules|\..*)$/;
const TEST = /\.test\.[mc]?[jt]sx?$/;

export function testDiscovery(root: string, under: readonly string[]): string[] {
  const tests: string[] = [];
  const walk = (directory: string): void => {
    let listed;
    try {
      listed = filesystem.entries(`${root}/${directory}`, []);
    } catch {
      return;
    }
    for (const entry of listed) {
      const path = directory === "." ? entry.name : `${directory}/${entry.name}`;
      if (entry.directory && !SKIP.test(entry.name)) walk(path);
      else if (entry.file && TEST.test(entry.name)) tests.push(path);
    }
  };
  for (const directory of new Set(under)) walk(directory);
  return [...new Set(tests)].sort();
}
