import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

export type MethodCall = {
  node: ts.CallExpression;
  receiver: ts.Expression;
  name: ts.Identifier;
  args: readonly ts.Expression[];
};

/** Lists the calls of a chain from the first one on, or returns `undefined` for any other call. */
export function listCalls(
  node: ts.Node,
  symbols: ast.TypeScriptSymbolResolver,
  isFirst: (call: MethodCall) => boolean,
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

  if (isFirst(methodCall)) {
    return [methodCall];
  }

  const previous = listCalls(receiver, symbols, isFirst);
  return previous && [...previous, methodCall];
}
