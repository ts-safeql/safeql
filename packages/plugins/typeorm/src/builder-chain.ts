import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

export type MethodCall = {
  node: ts.CallExpression;
  receiver: ts.Expression;
  name: ts.Identifier;
  args: readonly ts.Expression[];
};

/** Lists the calls of a chain from `createQueryBuilder` on, or returns `undefined` for any other call. */
export function listBuilderCalls(
  node: ts.Node,
  symbols: ast.TypeScriptSymbolResolver,
): MethodCall[] | undefined {
  const call = symbols.unwrap(node);

  if (
    !typescript.isCallExpression(call) ||
    !typescript.isPropertyAccessExpression(call.expression) ||
    !typescript.isIdentifier(call.expression.name)
  ) {
    return undefined;
  }

  const { name, expression: receiver } = call.expression;

  if (!symbols.isSymbolImportedFrom(symbols.getSymbol(name), "typeorm")) {
    return undefined;
  }

  const methodCall = { node: call, receiver, name, args: call.arguments };

  if (name.text === "createQueryBuilder") {
    return [methodCall];
  }

  const previous = listBuilderCalls(receiver, symbols);
  return previous && [...previous, methodCall];
}
