import { readFileSync } from "node:fs";

export interface TerminalInput {
  read(): string;
}

export const terminalInput: TerminalInput = { read: () => readFileSync(0, "utf8") };
