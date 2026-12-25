import { spawn, spawnSync } from "node:child_process";
import { availableParallelism } from "node:os";

export interface Processes {
  run(
    command: string,
    args: readonly string[],
    cwd?: string,
    input?: string,
  ): { readonly stdout: string; readonly stderr: string; readonly status: number | null };
  shells(
    lines: readonly { readonly line: string; readonly env: Readonly<Record<string, string>> }[],
    cwd: string,
  ): Promise<readonly { readonly stdout: string; readonly stderr: string; readonly status: number | null }[]>;
  progress(line: string): void;
  node(): string;
  parallelism(): number;
  environment(name: string): string | undefined;
}

const KEPT = 64 * 1024;
const activeGroups = new Set<number>();
let cleanupRegistered = false;

function ensureCleanup(): void {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      for (const pid of activeGroups) {
        try {
          process.kill(process.platform === "win32" ? pid : -pid, signal);
        } catch {
          void 0;
        }
      }
      activeGroups.clear();
      process.exitCode = signal === "SIGINT" ? 130 : 143;
      process.exit();
    });
  }
}

function shell(
  line: string,
  cwd: string,
  env: Readonly<Record<string, string>>,
): Promise<{ stdout: string; stderr: string; status: number | null }> {
  return new Promise((resolve) => {
    ensureCleanup();
    const detached = process.platform !== "win32";
    const child = spawn(line, { cwd, shell: true, detached, env: { ...process.env, ...env } });
    const pid = child.pid;
    if (pid !== undefined) activeGroups.add(pid);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout = (stdout + chunk.toString("utf8")).slice(-KEPT)));
    child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk.toString("utf8")).slice(-KEPT)));
    child.on("close", (status) => {
      if (pid !== undefined) activeGroups.delete(pid);
      resolve({ stdout, stderr, status });
    });
    child.on("error", (error) => {
      if (pid !== undefined) activeGroups.delete(pid);
      resolve({ stdout, stderr: stderr + error.message, status: null });
    });
  });
}

export const processes: Processes = {
  run(command, args, cwd, input) {
    const result = spawnSync(command, [...args], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      ...(cwd === undefined ? {} : { cwd }),
      ...(input === undefined ? {} : { input }),
    });
    return { stdout: result.stdout, stderr: result.stderr, status: result.status };
  },
  async shells(lines, cwd) {
    const results: { stdout: string; stderr: string; status: number | null }[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let at = next++; at < lines.length; at = next++) {
        const job = lines[at];
        if (job !== undefined) results[at] = await shell(job.line, cwd, job.env);
      }
    };
    await Promise.all(Array.from({ length: Math.min(availableParallelism(), lines.length) }, worker));
    return results;
  },
  progress(line) {
    if (process.env["VITEST"] === undefined) process.stderr.write(`[kit] ${line}\n`);
  },
  node: () => process.execPath,
  parallelism: () => availableParallelism(),
  environment: (name) => process.env[name],
};
