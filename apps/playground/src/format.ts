export interface FormattedCode {
  readonly text: string;
  readonly cursor: number;
}

export async function formatCode(code: string, cursor: number): Promise<FormattedCode> {
  const [{ formatWithCursor }, typescript, estree] = await Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/typescript"),
    import("prettier/plugins/estree"),
  ]);

  try {
    const { formatted, cursorOffset } = await formatWithCursor(code, {
      parser: "typescript",
      plugins: [typescript, estree],
      cursorOffset: cursor,
    });

    return { text: formatted, cursor: cursorOffset };
  } catch {
    return { text: code, cursor };
  }
}
