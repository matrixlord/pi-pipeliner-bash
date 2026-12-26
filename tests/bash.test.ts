import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import extension, { executor as bashExecutor } from "../index.ts";
import { runBash } from "../run.ts";

const PIPELINER = path.resolve(import.meta.dirname, "..", "..", "pipeliner");
const { registerExecutor } = await import(path.join(PIPELINER, "executor", "registry.ts"));
const { registerBuiltinExecutors } = await import(path.join(PIPELINER, "executor", "builtin", "index.ts"));
const { executePipeline } = await import(path.join(PIPELINER, "executor", "executor.ts"));
const { parsePipeline, validatePipeline } = await import(path.join(PIPELINER, "pipeline", "parser.ts"));
const { generateReport } = await import(path.join(PIPELINER, "reporter", "report.ts"));
const { initDebugLogger, resetDebugLogger, getLogPath } = await import(path.join(PIPELINER, "debug-logger.ts"));

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string): void {
  if (condition) { console.log(`  PASS: ${message}`); passed++;
  } else { console.error(`  FAIL: ${message}`); failed++; }
}

registerBuiltinExecutors();
registerExecutor(bashExecutor, "global");

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pipeliner-bash-")));
process.on("exit", () => {
  process.chdir(os.tmpdir());
  fs.rmSync(root, { recursive: true, force: true });
});
const scripts = path.join(root, ".pi", "scripts");
fs.mkdirSync(scripts, { recursive: true });
fs.writeFileSync(path.join(root, ".git"), "");
process.chdir(root);
fs.writeFileSync(path.join(scripts, "args.sh"), "#!/bin/bash\necho \"$1|$2\"\n", { mode: 0o755 });

const base = path.join(root, ".pi", "pipelines", "p.json");
const sh = (fields: any = {}) => ({ id: "sh", type: "bash", command: "echo", ...fields });
const parse = (steps: any[]) => parsePipeline(JSON.stringify(steps));
const inLoop = (child: any) => [{ id: "l", type: "loop", max: 1, outputEscapeCondition: { sh: "ok" }, children: [child] }];
const validate = (steps: any[]) => validatePipeline(parse(steps).pipeline, base);
const run = async (steps: any[], isDebug = false) => {
  const { pipeline } = parse(steps);
  const validation = validatePipeline(pipeline, base);
  if (!validation.success) throw new Error(validation.errors.join("; "));
  return executePipeline(pipeline, "", base, { isDebug, ui: { notify() {}, setStatus() {}, setWorkingMessage() {} } });
};

const isRunning = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const stops = async (pid: number) => {
  for (let i = 0; i < 100 && isRunning(pid); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  return !isRunning(pid);
};

console.log("extension");
{
  assert(typeof extension === "function", "default export is a function, as pi requires");
}

console.log("\nvalidate");
{
  assert(parse([sh()]).success, "minimal step accepted");
  assert(parse([sh({ args: ["a"], timeout: 45, input: "{s:output}", inputEscapeCondition: "SKIP" })]).success, "step with every optional field accepted");
  assert(parse([sh({ command: undefined })]).error === 'Bash step "sh": missing or invalid command', "missing command rejected");
  assert(parse([sh({ command: 5 })]).error === 'Bash step "sh": missing or invalid command', "non-string command rejected");
  for (const args of [[5], ["a", null], "a", 5, { a: "b" }]) {
    assert(parse([sh({ args })]).error === 'Bash step "sh": args must be an array of strings', `args ${JSON.stringify(args)} rejected`);
    assert(parse(inLoop(sh({ args }))).error === 'Bash step "sh" in loop "l": args must be an array of strings', `args ${JSON.stringify(args)} rejected in a loop`);
  }
  assert([undefined, null, false, "", []].every((args) => parse([sh({ args })]).success), "missing or empty args accepted");
  for (const timeout of ["60", 0, -1, 1.5]) {
    assert(parse([sh({ timeout })]).error === 'Bash step "sh": timeout must be a positive integer', `timeout ${JSON.stringify(timeout)} rejected`);
  }
  assert(parse(inLoop(sh({ command: "" }))).error === 'Bash step "sh" in loop "l": missing or invalid command', "loop child error names the loop");
  assert(!parse(inLoop(sh({ inputEscapeCondition: "  " }))).success, "blank inputEscapeCondition rejected in a loop");
  assert(parse([{ ...inLoop(sh())[0], summary: { type: "bash" } }]).error?.includes('summary.type "bash" has no executor that supports summaries') === true, "rejected as a loop summary type");
}

console.log("\nresolve");
{
  const { pipeline } = parse([sh({ command: "args.sh" })]);
  assert(validatePipeline(pipeline, base).success && pipeline[0].command === path.join(scripts, "args.sh"), "script found in the project's .pi/scripts");
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, ".pi", "scripts"), { recursive: true });
  fs.writeFileSync(path.join(home, ".pi", "scripts", "home.sh"), "");
  const realHome = process.env.HOME;
  process.env.HOME = home;
  const inHome = parse([sh({ command: "home.sh" })]).pipeline;
  assert(validatePipeline(inHome, base).success && inHome[0].command === path.join(home, ".pi", "scripts", "home.sh"), "script found in the home folder's .pi/scripts");
  process.env.HOME = realHome;
  assert(validate([sh({ command: path.join(scripts, "args.sh"), args: [] })]).success, "absolute path and empty args accepted");
  assert(validate([sh({ command: "nope.sh" })]).errors[0] === `Bash step "sh": script file not found: ${path.join(scripts, "nope.sh")}`, "missing script reported");
  for (const ext of ["py", "js", "ts"]) {
    assert(validate([sh({ command: `nope.${ext}` })]).errors[0] === `Bash step "sh": script file not found: ${path.join(scripts, `nope.${ext}`)}`, `missing .${ext} script reported`);
  }
  assert(validate([sh({ command: "dir/nope" })]).errors[0] === `Bash step "sh": script file not found: ${path.join(scripts, "dir/nope")}`, "command with a slash is a script path");
  assert(validate([sh({ command: "{ echo a/b; }" })]).success, "command starting with { is not a script path");
  for (const command of ["bash", "cat package.json", "args.sh x"]) assert(validate([sh({ command })]).success, `command "${command}" is not a script path`);
  assert(validate([sh({ command: "bash nope.sh" })]).errors[0] === `Bash step "sh": script file not found: ${path.join(scripts, "bash nope.sh")}`, "command ending in .sh is a script path");
  assert(validate(inLoop(sh({ command: "nope.sh" }))).errors[0].startsWith('Bash step "sh" in loop "l": script file not found'), "loop child error names the loop");
  assert(validate([sh({ command: "  " })]).errors[0] === 'Bash step "sh": command cannot be empty', "blank command reported");
  assert(validate([sh({ args: ["{ghost:output}"] })]).errors[0] === 'Unknown variable reference {ghost:output} in step "sh"', "unknown variable in args reported");
  assert(validate([sh({ args: ["ok", "{ghost:output}"] })]).errors.length === 1, "every arg checked");
  assert(validate([sh({ input: "{ghost:output}" })]).errors[0] === 'Unknown variable reference {ghost:output} in step "sh"', "unknown variable in input reported");
}

console.log("\nexecute");
{
  const result = await run([
    { ...sh({ args: ["hello"] }), id: "say" },
    sh({ command: "args.sh", args: ["{say:output}", "x"] }),
    { ...sh({ args: ["got", "{say:output}"] }), id: "after" },
  ]);
  const step: any = result.steps[1];
  assert(!result.failed && step.output === "hello|x" && step.exitCode === 0, "script runs with resolved args");
  assert((result.steps[2] as any).output === "got hello", "later steps read the output");
  assert(step.timestamp >= result.startTime && generateReport(result).includes([
    "Bash Step: sh",
    `  Timestamp: ${new Date(step.timestamp).toISOString()}`,
    `  Command: ${path.join(scripts, "args.sh")}`,
    "  Args: {say:output} x",
    "  Exit code: 0",
    "  Output length: 7 characters",
    "",
  ].join("\n")), "report shows timestamp, command, args, exit code and output length");

  const shell: any = await run([sh({ command: "echo one && echo two | tr a-z A-Z" })]);
  assert(shell.steps[0].output === "one\nTWO", "command runs through a shell");

  const paths: any = await run([sh({ args: ["sub/file.txt", "plain"] })]);
  assert(paths.steps[0].output === `${path.join(root, "sub", "file.txt")} plain`, "path args become absolute");
  const ends: any = await run([sh({ args: ["src/", "src/.", "src//", "./", "/tmp/", "/", "/.", "{project:path}/src/"] })]);
  assert(ends.steps[0].output === `${root}/src/ ${root}/src/. ${root}/src/ ${root}/ /tmp/ / /. ${root}/src/`, "path args keep a / or /. at the end");
  fs.mkdirSync("from");
  fs.writeFileSync(path.join("from", "a.txt"), "");
  fs.mkdirSync("to");
  await run([sh({ command: "cp -R", args: ["from/.", "to/"] })]);
  assert(fs.existsSync(path.join("to", "a.txt")), "a folder ending in /. copies its contents");
  const missing: any = await run([sh({ command: "cp", args: ["from/a.txt", "missing/"] })]);
  assert(missing.steps[0].exitCode !== 0 && !fs.existsSync("missing"), "a missing target folder ending in / is an error");
  const mixed: any = await run([sh({ args: ["x.py", ".ts", "{a/b}", "/usr/../bin"] })]);
  assert(mixed.steps[0].output === `${path.join(root, "x.py")} .ts {a/b} /bin`, "script names become absolute, a bare extension and {…} stay as they are");
  const names: any = await run([sh({ args: ["a.sh", "b.js", "c.ts", "data.json", "a/{b}"] })]);
  assert(names.steps[0].output === `${path.join(root, "a.sh")} ${path.join(root, "b.js")} ${path.join(root, "c.ts")} data.json ${path.join(root, "a", "{b}")}`, "script names and paths become absolute, other file names stay as they are");
  const lines: any = await run([sh({ args: ["'one", "two\nthree.py", "'"] })]);
  assert(lines.steps[0].output === "one two\nthree.py", "multi-line arg ending like a script name stays as it is");

  const fromVariable: any = await run([{ ...sh({ command: "echo x.sh " }), id: "name" }, sh({ args: ["{name:output}"] })]);
  assert(fromVariable.steps[1].output === path.join(root, "x.sh"), "script name from a variable becomes absolute");

  const variable: any = await run([sh({ command: "echo {project:path}" })]);
  assert(variable.steps[0].output === root, "variables in the command are resolved; it runs in the project folder");

  for (const args of [[], "", false]) {
    const empty: any = await run([sh({ args })]);
    assert(empty.steps[0].exitCode === 0 && empty.steps[0].output === "" && !generateReport(empty).includes("Args:"), `args ${JSON.stringify(args)} runs without args`);
  }

  const failing: any = await run([sh({ command: "echo out; echo err >&2; exit 3" })]);
  assert(!failing.failed && failing.steps[0].output === "out\nerr" && failing.steps[0].exitCode === 3, "stdout and stderr captured; a non-zero exit code does not fail the pipeline");

  const order: any = await run([sh({ command: "echo '  e1' >&2; sleep 0.2; echo '  o'; sleep 0.2; echo e2 >&2" })]);
  assert(order.steps[0].output === "o\n  e1\ne2", "all of stdout, then all of stderr, trimmed at both ends");

  const late: any = await run([sh({ command: "(sleep 0.3; echo late) & echo now" })]);
  assert(late.steps[0].output === "now\nlate", "output written by a background command after the shell exits is kept");

  process.env.PIPELINER_BASH_TEST = "inherited";
  const env: any = await run([sh({ command: "echo $PIPELINER_BASH_TEST" })]);
  assert(env.steps[0].output === "inherited", "command inherits the environment");

  const signaled: any = await run([sh({ command: "kill -9 $$" })]);
  assert(signaled.steps[0].exitCode === 0, "shell ended by a signal has exit code 0");

  const signaledProgram: any = await run([sh({ command: "sh -c 'kill -9 $$' && echo ok" })]);
  assert(signaledProgram.steps[0].exitCode === 137 && signaledProgram.steps[0].output !== "ok", "program ended by a signal has the exit code of the shell, 128 plus the signal number");

  const loop: any = await run([{ id: "l", type: "loop", max: 2, outputEscapeCondition: { sh: "ok" }, children: [sh({ args: ["ok"] })] }]);
  assert(!loop.failed && loop.steps[0].iterations === 1, "output ends a loop");
}

console.log("\ntimeout");
{
  const result: any = await run([sh({ command: "echo $$; exec sleep 30", timeout: 1 })]);
  const step = result.steps[0];
  const pid = Number(step.output);
  assert(step.timedOut === true && step.exitCode === -1 && step.output === `${pid}\n`, "timed out step keeps the output so far");
  assert(pid > 0 && await stops(pid), "command killed after the timeout");
  const report = generateReport(result);
  assert(report.includes("Bash Step (TIMED OUT): sh") && report.includes("  Status: Process was killed for exceeding timeout") && report.includes(`  Timestamp: ${new Date(step.timestamp).toISOString()}`), "timeout shown in the report");

  const survivor: any = await run([sh({ command: "sleep 20 & echo $!; wait", timeout: 1 })]);
  const child = Number(survivor.steps[0].output);
  const childRunning = child > 0 && isRunning(child);
  if (childRunning) process.kill(child);
  assert(survivor.steps[0].timedOut === true && childRunning, "step ends at the timeout even if a child process keeps running");

  await run([sh({ command: "(sleep 1.5; echo late; touch wrote) & wait", timeout: 1 })]);
  for (let i = 0; i < 100 && !fs.existsSync("wrote"); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert(fs.existsSync("wrote"), "child process can still print after the timeout");

  const script = `
    import { runBash } from ${JSON.stringify(new URL("../run.ts", import.meta.url).href)};
    await runBash("trap '' TERM; sleep 20 & echo $! > child.pid; wait", 1);
    console.log((await runBash("echo next", 60)).output);
  `;
  const ended = spawnSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 10_000, encoding: "utf8" });
  const left = Number(fs.readFileSync("child.pid", "utf8"));
  const leftRunning = isRunning(left);
  if (leftRunning) process.kill(left, "SIGKILL");
  assert(ended.status === 0 && ended.stdout === "next\n" && leftRunning, "pi can exit after a timeout while a child process keeps running");

  const cleaned: any = await run([
    sh({ command: "trap 'touch cleaned; exit' TERM; echo err >&2; echo out; sleep 2 & wait", timeout: 1 }),
    { ...sh({ args: ["next"] }), id: "after" },
  ]);
  assert(cleaned.steps[0].output === "out\nerr\n", "timed out step keeps stdout, then stderr");
  assert(!cleaned.failed && cleaned.steps[1].output === "next", "pipeline continues after a timeout");
  for (let i = 0; i < 100 && !fs.existsSync(path.join(root, "cleaned")); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert(fs.existsSync(path.join(root, "cleaned")), "command can clean up when it is killed");

  const realSetTimeout = globalThis.setTimeout;
  const delays: any[] = [];
  (globalThis as any).setTimeout = (fn: any, ms: any, ...rest: any[]) => { delays.push(ms); return realSetTimeout(fn, ms, ...rest); };
  await run([sh()]);
  await run([sh({ timeout: 45 })]);
  const largest: any = await run([sh({ command: "sleep 0.5; echo done", timeout: 2147483 })]);
  const larger: any = await run([sh({ command: "sleep 0.5; echo done", timeout: 2147484 })]);
  globalThis.setTimeout = realSetTimeout;
  assert(delays.includes(120_000) && delays.includes(45_000), "timeout is in seconds and defaults to 120");
  assert([largest, larger].every((r) => r.steps[0].output === "done" && !r.steps[0].timedOut), "very large timeout does not stop the step at once");
  assert(delays.filter((ms) => ms === 2_147_483_000).length === 2, "timeout above the maximum counts as the maximum");
  assert(!process.getActiveResourcesInfo().includes("Timeout"), "no timer left once the command ends");
}

console.log("\ninput escape condition");
{
  const result: any = await run([sh({ input: "{user:prompt}NOTHING", inputEscapeCondition: "NOTHING" })]);
  assert(result.steps[0].escaped === true && result.steps[0].output === "", "step skipped");
  const fields: any = await run([sh({ args: ["a"], input: 'q"{new:line}NOTHING', inputEscapeCondition: "\nNOTHING" })]);
  assert(fields.steps[0].command === "echo" && fields.steps[0].args[0] === "a" && fields.steps[0].exitCode === 0, "skipped result has the command, args and exit code 0");
  assert(generateReport(fields).includes('  Input: "q\\"\\nNOTHING" (10 chars)'), "skipped input shown escaped, with its length");
  const report = generateReport(result);
  assert(report.includes("Bash Step (SKIPPED): sh") && report.includes('NOTHING" ('), "skip and its input shown in the report");
  const runs: any = await run([sh({ args: ["ran"], input: "go", inputEscapeCondition: "NOTHING" })]);
  assert(runs.steps[0].output === "ran", "step runs when the condition is not in the input");
  const prior: any = await run([{ ...sh({ args: ["NOTHING"] }), id: "say" }, sh({ input: "{say:output}", inputEscapeCondition: "NOTHING" })]);
  assert(prior.steps[1].escaped === true, "step skipped on an earlier step's output");
}

console.log("\ndebug log");
{
  resetDebugLogger();
  initDebugLogger(base);
  await run([sh({ args: ["logged"] })], true);
  await run([sh({ command: "echo err >&2" })], true);
  await run([{ ...sh({ input: "NOTHING", inputEscapeCondition: "NOTHING" }), id: "skip" }], true);
  fs.writeFileSync("AGENTS.md", "RULES");
  const agents: any = await run([{ ...sh({ input: "{agents_md:prompt}", inputEscapeCondition: "RULES" }), id: "agents" }], true);
  fs.rmSync("AGENTS.md");
  await run([{ ...sh({ input: "GO", inputEscapeCondition: "SKIP" }), id: "go" }], true);
  await run([sh({ command: "echo early; exec sleep 30", timeout: 1 })], true);
  const log = fs.readFileSync(getLogPath(), "utf8");
  assert(log.includes('Bash step "sh": echo logged') && log.includes("[stdout] logged") && log.includes("exited with code: 0"), "command, output and exit code logged");
  assert(log.includes("[stderr] err") && log.includes("output (3 chars):\nerr"), "stderr and the complete output logged");
  assert(log.includes('Bash step "skip" input: "NOTHING" (7 chars)') && log.includes('Bash step "skip" SKIPPED') && log.includes('Bash step "go" input: "GO" (2 chars)'), "resolved input and skip logged");
  assert(agents.steps[0].escaped === true && log.includes('Bash step "agents" input: "RULES" (5 chars)'), "step skipped on AGENTS.md content, which is logged as the input");
  assert(log.includes("[stdout] early") && log.indexOf("[stdout] early") < log.indexOf("timed out after 1s"), "output logged while the command runs");
  assert(log.includes("timed out after 1s"), "timeout logged");
  resetDebugLogger();
}

console.log("\ncharacter split between two chunks");
{
  const lines: string[] = [];
  const split = (fd: number) => `printf '\\342\\202' >&${fd}; sleep 0.2; printf '\\254' >&${fd}`;
  const result = await runBash(`${split(1)}; ${split(2)}`, 5, (line) => lines.push(line));
  assert(result.output === "€€", "kept whole in the output");
  assert(lines.includes("[stdout] €") && lines.includes("[stderr] €") && !lines.join("").includes("\uFFFD"), "kept whole in the log");
}

console.log("\noutput limit");
{
  const LIMIT = 50_000_000;
  const endless: any = await run([sh({ command: "yes", timeout: 3 }), { ...sh({ args: ["next"] }), id: "after" }]);
  assert(endless.steps[0].timedOut === true && endless.steps[0].output.length === LIMIT, "endless output cut at the limit, step ends at its timeout");
  assert(!endless.failed && endless.steps[1].output === "next", "pipeline continues after endless output");

  const logged: string[] = [];
  const long = await runBash("echo first >&2; sleep 0.2; head -c 60000000 /dev/zero | tr '\\0' a; echo last >&2; exit 3", 30, (line) => {
    if (line.startsWith("[std")) logged.push(line.replace(/^\[std(out|err)\] /, ""));
  });
  assert(long.exitCode === 3 && !long.timedOut, "command that prints more than the limit runs to its end");
  assert(long.output.length === LIMIT - 1 && long.output.endsWith("afirst"), "stdout and stderr share the limit");
  assert(logged.join("").length === LIMIT - 1 && !logged.includes(""), "only the kept output logged");

  const below = await runBash("head -c 49999999 /dev/zero | tr '\\0' a; printf b", 30);
  assert(below.output.length === LIMIT && below.output.endsWith("ab"), "output up to the limit kept whole");
}

console.log("\nshell cannot start");
{
  const lines: string[] = [];
  const gone = path.join(root, "gone");
  fs.mkdirSync(gone);
  process.chdir(gone);
  process.cwd();
  fs.rmdirSync(gone);
  const result = await runBash("echo hi", 5, (line) => lines.push(line));
  process.chdir(root);
  assert(result.exitCode === 1 && result.output.includes("ENOENT") && lines[0].startsWith("Bash process error: "), "start error returned as output with exit code 1, and logged");
  assert(!process.getActiveResourcesInfo().includes("Timeout"), "no timer left when the shell cannot start");

  const nul: any = await run([sh({ args: ["a\0b"] }), { ...sh({ args: ["next"] }), id: "after" }]).catch((error) => ({ steps: [], error }));
  assert(!nul.failed && nul.steps[0]?.exitCode === 1 && nul.steps[0].output.includes("null bytes"), "arg with a NUL character: error message in the output, exit code 1");
  assert(nul.steps[1]?.output === "next", "pipeline continues after an arg with a NUL character");
  const nulLines: string[] = [];
  await runBash("echo a\0b", 5, (line) => nulLines.push(line)).catch(() => {});
  assert(nulLines.length === 1 && nulLines[0].startsWith("Bash process error: ") && nulLines[0].includes("null bytes"), "NUL character error logged");

  const long: any = await run([sh({ args: ["a".repeat(5_000_000)] })]).catch((error) => error);
  assert(long.message === "spawn E2BIG", "very long command stops the pipeline");
}

console.log("\npi quits");
{
  const script = `
    import { ChildProcess } from "node:child_process";
    import * as fs from "node:fs";
    import { runBash } from ${JSON.stringify(new URL("../run.ts", import.meta.url).href)};
    const { kill } = ChildProcess.prototype;
    let killed = 0;
    ChildProcess.prototype.kill = function (signal) { killed++; return kill.call(this, signal); };
    process.on("exit", () => fs.writeFileSync("killed", String(killed)));
    runBash("sleep 20 > /dev/null 2>&1 & echo $! > server.pid; echo $$ > first.pid; exec sleep 20", 60);
    runBash("echo $$ > second.pid; exec sleep 20", 60);
    await runBash("echo done", 60);
    const written = (name) => fs.existsSync(name) && fs.readFileSync(name, "utf8").endsWith("\\n");
    while (!["server.pid", "first.pid", "second.pid"].every(written)) await new Promise((resolve) => setTimeout(resolve, 20));
    process.exit(0);
  `;
  const quit = spawnSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 10_000 });
  const pidIn = (name: string) => Number(fs.readFileSync(path.join(root, name), "utf8"));
  const pids = [pidIn("first.pid"), pidIn("second.pid")];
  const stopped = await Promise.all(pids.map(stops));
  const serverRunning = isRunning(pidIn("server.pid"));
  for (const pid of [...pids, pidIn("server.pid")]) if (isRunning(pid)) process.kill(pid);
  assert(quit.status === 0 && stopped.every(Boolean), "every running command stopped");
  assert(fs.readFileSync(path.join(root, "killed"), "utf8") === "2", "finished commands are not kept");
  assert(serverRunning, "program started in the background keeps running");
}

console.log("\npipeline is stopped");
{
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 500);
  const start = Date.now();
  const step = parse([sh({ command: "sleep 20 & echo $! > child.pid; sleep 20; echo late" })]).pipeline;
  const result: any = await executePipeline(step, "", base, { signal: stop.signal });
  assert(result.stopped === true && Date.now() - start < 5000, "step ends at once");
  assert(await stops(Number(fs.readFileSync(path.join(root, "child.pid"), "utf8"))), "programs that the command started end too");
  assert(generateReport(result).includes("(STOPPED)"), "report says stopped");
}

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
