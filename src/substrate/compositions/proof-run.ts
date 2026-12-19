import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import { proofRunner } from "../adapters/proof-runner.js";

export async function runProof({ args, cwd }: Pick<CommandRequest, "args" | "cwd">): Promise<CommandResponse> {
  return { stdout: "", stderr: "", exitCode: await proofRunner.run(args, cwd) };
}
