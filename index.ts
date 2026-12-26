import * as fs from "node:fs";
import * as path from "node:path";
import { runBash } from "./run.ts";
import { reportLines } from "./report.ts";

const DEFAULT_TIMEOUT = 120;
const MAX_TIMEOUT = 2_147_483;
const SCRIPT_COMMAND = /\.(sh|py|js|ts)$/;
const SCRIPT_ARG = /^.+\.(sh|py|js|ts)$/;

const label = (step: any, loopId?: string) =>
  loopId ? `Bash step "${step.id}" in loop "${loopId}"` : `Bash step "${step.id}"`;

const isPath = (value: string, scriptFile: RegExp) => scriptFile.test(value) || (value.includes("/") && !value.startsWith("{"));

const absolutePath = (value: string) => path.resolve(value).replace(/\/$/, "") + (value.match(/\/\.?$/)?.[0] ?? "");

export const executor = {
  type: "bash",

  validate(step: any, ctx: any) {
    const p = label(step, ctx.loopId);
    if (!step.command || typeof step.command !== "string") return `${p}: missing or invalid command`;
    if (step.args && (!Array.isArray(step.args) || step.args.some((arg: unknown) => typeof arg !== "string"))) {
      return `${p}: args must be an array of strings`;
    }
    if ("timeout" in step && (!Number.isInteger(step.timeout) || step.timeout <= 0)) {
      return `${p}: timeout must be a positive integer`;
    }
    return null;
  },

  resolve(step: any, ctx: any) {
    const p = label(step, ctx.loopId);
    for (const arg of step.args || []) ctx.helpers.validateVariableRefs(arg, step.id, ctx.errors, ctx.allScopedPaths);
    if (step.input) ctx.helpers.validateVariableRefs(step.input, step.id, ctx.errors, ctx.allScopedPaths);
    if (!step.command.trim()) {
      ctx.errors.push(`${p}: command cannot be empty`);
      return;
    }
    if (!isPath(step.command, SCRIPT_COMMAND)) return;
    const script = ctx.helpers.resolveScriptPath(step.command, ctx.basePath);
    if (fs.existsSync(script)) {
      step.command = script;
    } else {
      ctx.errors.push(`${p}: script file not found: ${script}`);
    }
  },

  async execute(step: any, ctx: any) {
    const { helpers, variables, isDebug } = ctx;
    const { command, args } = step;

    if (isDebug && step.input && step.inputEscapeCondition) {
      const input = helpers.resolveInput(step.input, variables);
      helpers.debugLog(`Bash step "${step.id}" input: ${JSON.stringify(input)} (${input.length} chars)`);
    }
    const skipped = helpers.checkInputEscape(step, variables);
    if (skipped) {
      if (isDebug) helpers.debugLog(`Bash step "${step.id}" SKIPPED: inputEscapeCondition "${step.inputEscapeCondition}" matched`);
      return { ...skipped, command, args, exitCode: 0 };
    }

    const resolvedArgs = (args || [])
      .map((arg: string) => helpers.resolveVariables(arg, variables))
      .map((arg: string) => (isPath(arg, SCRIPT_ARG) ? absolutePath(arg) : arg));
    const fullCommand = [helpers.resolveVariables(command, variables), ...resolvedArgs].join(" ");
    if (isDebug) helpers.debugLog(`Bash step "${step.id}": ${fullCommand}`);

    const run = await runBash(fullCommand, Math.min(step.timeout ?? DEFAULT_TIMEOUT, MAX_TIMEOUT), isDebug ? helpers.debugLog : undefined, (proc) => helpers.killOnStop?.(proc, ctx.signal));
    if (isDebug) helpers.debugLog(`  output (${run.output.length} chars):\n${run.output}`);

    return { stepId: step.id, command, args, ...run, timestamp: Date.now() };
  },

  report: reportLines,
};

export default function () {}
