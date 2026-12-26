export function reportLines(result: any): string[] {
  if (result.escaped !== undefined) {
    return [
      `Bash Step (SKIPPED): ${result.stepId}`,
      ...result.inputResolutions.map((ir: any) => `  Input: ${JSON.stringify(ir.resolved)} (${ir.resolved.length} chars)`),
    ];
  }
  const lines = [
    `Bash Step${result.stopped ? " (STOPPED)" : result.timedOut ? " (TIMED OUT)" : ""}: ${result.stepId}`,
    `  Timestamp: ${new Date(result.timestamp).toISOString()}`,
    `  Command: ${result.command}`,
  ];
  if (result.args?.length > 0) lines.push(`  Args: ${result.args.join(" ")}`);
  lines.push(`  Exit code: ${result.exitCode}`);
  if (result.timedOut) lines.push("  Status: Process was killed for exceeding timeout");
  lines.push(`  Output length: ${(result.output || "").length} characters`);
  return lines;
}
