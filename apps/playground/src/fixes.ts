export interface Fix {
  readonly range: readonly [from: number, to: number];
  readonly text: string;
}

export function selectFixes(problems: readonly { readonly fix?: Fix }[]): Fix[] {
  const fixes = problems.flatMap(({ fix }) => fix ?? []);
  const selected: Fix[] = [];

  for (const fix of fixes.toSorted((a, b) => a.range[0] - b.range[0])) {
    const previous = selected.at(-1);

    if (!previous || previous.range[1] < fix.range[0]) {
      selected.push(fix);
    }
  }

  return selected;
}

export function applyFixes(code: string, fixes: readonly Fix[]): string {
  return fixes.reduceRight((text, { range: [from, to], text: fixed }) => {
    return text.slice(0, from) + fixed + text.slice(to);
  }, code);
}
