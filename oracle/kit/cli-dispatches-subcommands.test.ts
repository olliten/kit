import { expect, test } from "vitest";
import { cliDispatch } from "../../src/core/readings/cli-dispatch.js";
import { sourceLoader } from "../../src/substrate/adapters/source-loader.mjs";

const LAUNCHER_URL = new URL("../../scripts/launcher.mjs", import.meta.url).href;

test("sourceLoader.dispatch executes help and unknown commands cleanly in-process", async () => {
  expect(await sourceLoader.dispatch(LAUNCHER_URL, ["help"])).toBe(0);
  expect(await sourceLoader.dispatch(LAUNCHER_URL, ["nonexistent-subcommand"])).toBe(2);
}, 30_000);

test("cliDispatch routes every subcommand, auto-defaults local kit/config.md paths, and rejects unknown commands", () => {
  expect(cliDispatch([], false).kind).toBe("help");
  expect(cliDispatch(["help"], true).kind).toBe("help");
  expect(cliDispatch(["--help"], false).kind).toBe("help");
  expect(cliDispatch(["unknown"], false)).toEqual({
    kind: "error",
    message: 'Unknown kit command "unknown". Run `kit help` for available commands.\n',
  });

  expect(cliDispatch(["check"], true)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/check-run.ts",
    export: "runCheck",
    args: ["--root", ".", "--config", "kit/config.md", "--baseline", "kit/debt/legacy"],
  });
  expect(cliDispatch(["status"], true)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/check-run.ts",
    export: "runCheck",
    args: ["--summary", "--root", ".", "--config", "kit/config.md", "--baseline", "kit/debt/legacy"],
  });
  expect(cliDispatch(["check", "--root", "other", "--config", "c.md", "--baseline", "b"], true)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/check-run.ts",
    export: "runCheck",
    args: ["--root", "other", "--config", "c.md", "--baseline", "b"],
  });
  expect(cliDispatch(["verify", "--plan"], true)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/verify-run.ts",
    export: "runVerify",
    args: ["--root", ".", "--config", "kit/config.md", "--plan"],
  });
  expect(cliDispatch(["mutate", "src/foo.ts", "--dry-run"], true)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/mutate-run.ts",
    export: "mutateRun",
    args: ["--root", ".", "--config", "kit/config.md", "src/foo.ts", "--dry-run"],
  });
  expect(cliDispatch(["init"], true)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/init-run.ts",
    export: "initRun",
    args: [],
  });
  expect(cliDispatch(["check"], false)).toEqual({
    kind: "run",
    module: "src/substrate/compositions/check-run.ts",
    export: "runCheck",
    args: [],
  });
});
