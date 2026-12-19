import { spawnSync } from "node:child_process";

export interface GitHead {
  of(root: string): { readonly commit: string; readonly tree: string; readonly clean: boolean } | { readonly failure: string };
}

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };

function git(root: string, args: readonly string[]): { readonly text: string; readonly failure?: string } {
  const result = spawnSync("git", ["-C", root, ...args], { env: ENV, maxBuffer: 1024 ** 3, encoding: "utf8" });
  return result.status === 0
    ? { text: result.stdout.trim() }
    : { text: "", failure: `git ${args[0]}: ${`${result.stderr ?? ""}${result.error?.message ?? ""}`.trim() || `exit ${String(result.status)}`}` };
}

export const gitHead: GitHead = {
  of(root) {
    const commit = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    const tree = git(root, ["rev-parse", "--verify", "HEAD^{tree}"]);
    const status = git(root, ["status", "--porcelain"]);
    const failure = commit.failure ?? tree.failure ?? status.failure;
    return failure !== undefined ? { failure } : { commit: commit.text, tree: tree.text, clean: status.text === "" };
  },
};
