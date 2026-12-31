export type CliPlan =
  | { readonly kind: "help"; readonly text: string }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "run";
      readonly module: string;
      readonly export: string;
      readonly args: readonly string[];
    };

const COMMANDS: Readonly<
  Record<
    string,
    {
      readonly module: string;
      readonly export: string;
      readonly localDefaults?: "check" | "config";
      readonly prepend?: readonly string[];
    }
  >
> = {
  check: {
    module: "src/substrate/compositions/check-run.ts",
    export: "runCheck",
    localDefaults: "check",
  },
  status: {
    module: "src/substrate/compositions/check-run.ts",
    export: "runCheck",
    localDefaults: "check",
    prepend: ["--summary"],
  },
  init: {
    module: "src/substrate/compositions/init-run.ts",
    export: "initRun",
  },
  verify: {
    module: "src/substrate/compositions/verify-run.ts",
    export: "runVerify",
    localDefaults: "config",
  },
  mutate: {
    module: "src/substrate/compositions/mutate-run.ts",
    export: "mutateRun",
    localDefaults: "config",
  },
  refs: {
    module: "src/substrate/compositions/refs-run.ts",
    export: "runRefs",
    localDefaults: "config",
  },
  generate: {
    module: "src/substrate/compositions/generate-run.ts",
    export: "runGenerate",
    localDefaults: "config",
  },
  proof: {
    module: "src/substrate/compositions/proof-run.ts",
    export: "runProof",
  },
  consumers: {
    module: "src/substrate/compositions/consumers-run.ts",
    export: "runConsumers",
  },
};

const HELP_TEXT = [
  "Usage: kit <command> [options]",
  "",
  "Commands:",
  "  init                 Scaffold kit/config.md, spec/terms.md, and kit/debt/legacy/",
  "  check [flags]        Run structural checks (--tighten, --report, --summary, --fresh)",
  "  status [flags]       Print readable summary of findings by rule and top files",
  "  verify [flags]       Run configured checks and tests with coverage reuse",
  "  mutate <file>...     Run verdict-indexed branch mutation testing on target files",
  "  refs <path>          List spec claims and proofs naming a module (--hook for read hooks)",
  "  generate             Render generated claim-table modules and stripped JS twins",
  "  proof [flags]        Run Vitest proof runner directly",
  "  consumers <dir>...   Check downstream app checkouts against this Kit",
  "  help                 Show this help message",
  "",
  "When run in a directory containing kit/config.md, --root, --config, and --baseline default automatically.",
  "",
].join("\n");

function hasFlag(args: readonly string[], name: string): boolean {
  return args.some((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
}

export function cliDispatch(args: readonly string[], hasLocalConfig: boolean): CliPlan {
  const [command, ...rest] = args;
  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    return { kind: "help", text: HELP_TEXT };
  }
  const entry = COMMANDS[command];
  if (entry === undefined) {
    return {
      kind: "error",
      message: `Unknown kit command "${command}". Run \`kit help\` for available commands.\n`,
    };
  }
  const injected: string[] = [];
  if (hasLocalConfig && entry.localDefaults !== undefined) {
    if (!hasFlag(rest, "root")) injected.push("--root", ".");
    if (!hasFlag(rest, "config")) injected.push("--config", "kit/config.md");
    if (entry.localDefaults === "check" && !hasFlag(rest, "baseline"))
      injected.push("--baseline", "kit/debt/legacy");
  }
  return {
    kind: "run",
    module: entry.module,
    export: entry.export,
    args: [...(entry.prepend ?? []), ...injected, ...rest],
  };
}
