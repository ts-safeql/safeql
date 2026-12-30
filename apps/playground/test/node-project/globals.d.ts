declare function sql<T = unknown>(text: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
