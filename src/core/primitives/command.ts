export interface CommandRequest {
  readonly engineRoot: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

export interface CommandResponse {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}
