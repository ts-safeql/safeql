export function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
