export function failedTests(output: string): string[] {
  const names = new Set<string>();
  for (const line of output.split("\n")) {
    const match = /^(?:not ok \d+ - |FAILED |FAIL |--- FAIL: |test )(.+?)(?:\.\.\. FAILED| \(|$)/.exec(line.trim());
    if (match) names.add(match[1].trim());
  }
  return [...names].sort();
}
export function newFailures(baseline: { code: number; output: string }, current: { code: number; output: string }): string[] {
  if (current.code === 0) return [];
  if (baseline.code === 0) return ["test command became failing"];
  const previous = failedTests(baseline.output);
  const now = failedTests(current.output);
  if (!previous.length || !now.length) return ["test failures could not be compared"];
  return now.filter(name => !previous.includes(name));
}
