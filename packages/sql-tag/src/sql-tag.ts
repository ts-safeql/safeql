export function sql(template: TemplateStringsArray, ...values: unknown[]) {
  return new SqlTag<unknown>(template, values);
}

export function createTypedSqlTag<$Value>(options?: Partial<SqlTagOptions<$Value>>) {
  return (template: TemplateStringsArray, ...values: $Value[]) => {
    return new SqlTag(template, values, options);
  };
}

interface SqlTagOptions<$Value> {
  transform: (value: $Value) => unknown;
}

class SqlTag<$Value> {
  readonly values: unknown[];
  readonly text: string;
  readonly query: string;

  constructor(
    template: TemplateStringsArray,
    rawValues: $Value[],
    options?: Partial<SqlTagOptions<$Value>>,
  ) {
    this.values = options?.transform !== undefined ? rawValues.map(options.transform) : rawValues;

    this.text = template.reduce(
      (acc, part, i) => acc + part + (i === rawValues.length ? "" : `$${i + 1}`),
      "",
    );

    this.query = this.text;
  }
}
