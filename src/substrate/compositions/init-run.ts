import type { CommandRequest, CommandResponse } from "../../core/primitives/command.js";
import { normalizedPath } from "../../core/readings/config-values.js";
import { initScaffold } from "../../core/readings/init-scaffold.js";
import { textFiles } from "../adapters/text-files.js";

export async function initRun({ args, cwd }: CommandRequest): Promise<CommandResponse> {
  let givenRoot: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--root") givenRoot = args[++i];
    else if (arg !== undefined && arg.startsWith("--root=")) givenRoot = arg.slice("--root=".length);
  }
  const root =
    givenRoot === undefined
      ? normalizedPath(cwd)
      : normalizedPath(givenRoot.startsWith("/") ? givenRoot : `${cwd}/${givenRoot}`);

  let appName = root.split("/").filter((part) => part !== "").at(-1) ?? "app";
  const pkgPath = `${root}/package.json`;
  if (textFiles.exists(pkgPath)) {
    try {
      const parsed: unknown = JSON.parse(textFiles.read(pkgPath));
      if (typeof parsed === "object" && parsed !== null && "name" in parsed) {
        const candidate = Reflect.get(parsed, "name");
        if (typeof candidate === "string" && candidate.trim() !== "") appName = candidate.trim();
      }
    } catch {
      void 0;
    }
  }

  const candidatePaths = ["kit/config.md", "spec/terms.md", "kit/debt/legacy/.scopes"];
  const existing = candidatePaths.filter((rel) => textFiles.exists(`${root}/${rel}`));
  const toWrite = initScaffold(appName, existing);
  for (const file of toWrite) {
    const full = `${root}/${file.path}`;
    const dir = full.slice(0, full.lastIndexOf("/"));
    textFiles.directory(dir);
    textFiles.write(full, file.text);
  }

  const lines = [
    toWrite.length === 0
      ? "Kit init: already initialized (no files overwritten)."
      : `Kit init: created ${toWrite.map((file) => file.path).join(", ")}`,
    "Next: run `npx kit check --tighten` to record existing legacy debt, then `npx kit status`.",
  ];
  return { stdout: `${lines.join("\n")}\n`, stderr: "", exitCode: 0 };
}
