import { spawn } from "node:child_process";

export interface BashRun {
  output: string;
  exitCode: number;
  timedOut?: boolean;
}

export function runBash(command: string, timeoutSeconds: number, log?: (line: string) => void): Promise<BashRun> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const proc = spawn(command, [], { cwd: process.cwd(), shell: true });

    proc.stdout.setEncoding("utf8").on("data", (data: string) => {
      log?.(`[stdout] ${data.trim()}`);
      stdout += data;
    });

    proc.stderr.setEncoding("utf8").on("data", (data: string) => {
      log?.(`[stderr] ${data.trim()}`);
      stderr += data;
    });

    const timer = setTimeout(() => {
      timedOut = true;
      log?.(`Bash process timed out after ${timeoutSeconds}s`);
      proc.kill();
      resolve({ output: `${stdout}${stderr}`, exitCode: -1, timedOut: true });
    }, timeoutSeconds * 1000);

    proc.on("close", (code) => {
      if (timedOut) return;
      clearTimeout(timer);
      log?.(`Bash process exited with code: ${code ?? 0}`);
      resolve({ output: `${stdout}${stderr}`.trim(), exitCode: code ?? 0 });
    });

    proc.on("error", (err) => {
      clearTimeout(timer);
      log?.(`Bash process error: ${err.message}`);
      resolve({ output: err.message, exitCode: 1 });
    });
  });
}
