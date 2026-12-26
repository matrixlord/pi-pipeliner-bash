import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";

const MAX_OUTPUT = 50_000_000;

const liveProcesses = new Set<ChildProcessWithoutNullStreams>();

// Not session_shutdown: pi also sends it on /new, /resume, /fork and /reload, and pipelines keep running then
process.on("exit", () => {
  for (const proc of liveProcesses) proc.kill();
});

export interface BashRun {
  output: string;
  exitCode: number;
  timedOut?: boolean;
}

export function runBash(command: string, timeoutSeconds: number, log?: (line: string) => void, onStart?: (proc: ChildProcess) => void): Promise<BashRun> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const keep = (stream: string, data: string) => {
      const kept = data.slice(0, MAX_OUTPUT - stdout.length - stderr.length);
      if (kept) log?.(`[${stream}] ${kept.trim()}`);
      return kept;
    };

    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = spawn(command, [], { cwd: process.cwd(), shell: true });
    } catch (err: any) {
      if (err.code === "E2BIG") throw err;
      log?.(`Bash process error: ${err.message}`);
      resolve({ output: err.message, exitCode: 1 });
      return;
    }
    liveProcesses.add(proc);
    onStart?.(proc);

    proc.stdout.setEncoding("utf8").on("data", (data: string) => {
      stdout += keep("stdout", data);
    });

    proc.stderr.setEncoding("utf8").on("data", (data: string) => {
      stderr += keep("stderr", data);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      log?.(`Bash process timed out after ${timeoutSeconds}s`);
      proc.kill();
      for (const pipe of [proc, ...proc.stdio] as any[]) pipe?.unref?.();
      resolve({ output: `${stdout}${stderr}`, exitCode: -1, timedOut: true });
    }, timeoutSeconds * 1000);

    proc.on("close", (code) => {
      liveProcesses.delete(proc);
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
