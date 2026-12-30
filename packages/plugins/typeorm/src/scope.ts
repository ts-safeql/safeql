import { ast, typescript } from "@ts-safeql/plugin-utils";
import type * as ts from "typescript";

/** What the names in a function stand for. */
export type Scope = {
  /** The query builder that TypeORM gives to a condition function, and the parameter that holds it. */
  builder?: { parameter: ts.Symbol; value: unknown };
  /** The argument for each parameter, or `undefined` when it is left out. */
  args: ReadonlyMap<ts.Symbol, Scoped | undefined>;
  /** The functions and constants that led here, to stop at one that uses itself. */
  path: readonly ts.Declaration[];
};

export type Scoped = { node: ts.Node; scope: Scope };

export const EMPTY_SCOPE: Scope = { args: new Map(), path: [] };

/** Finds what the names in a scope stand for. */
export class ScopeResolver {
  constructor(private readonly symbols: ast.TypeScriptSymbolResolver) {}

  /** Follows a parameter or a constant to its value. Returns `undefined` when that is `undefined`. */
  resolve({ node, scope }: Scoped): Scoped | undefined {
    const expression = this.symbols.unwrap(node);

    if (!typescript.isIdentifier(expression)) {
      return { node: expression, scope };
    }

    const symbol = this.symbols.getSymbol(expression);

    if (expression.text === "undefined" || (symbol && scope.args.has(symbol))) {
      const argument = this.findArgument(expression, scope);
      return argument && this.resolve(argument);
    }

    const declaration = this.findDeclaration(expression);
    const value = declaration && findConstantValue(declaration);

    return value && !scope.path.includes(declaration)
      ? this.resolve({ node: value, scope: { ...scope, path: [...scope.path, declaration] } })
      : { node: expression, scope };
  }

  /** Returns the value when it is written in the code, or `UNRESOLVED`. */
  getValue(from: Scoped): ast.StaticValue | typeof ast.UNRESOLVED | undefined {
    const resolved = this.resolve(from);
    return resolved && this.symbols.getStaticValue(resolved.node);
  }

  findArgument(node: ts.Node, scope: Scope): Scoped | undefined {
    const symbol = typescript.isIdentifier(node) ? this.symbols.getSymbol(node) : undefined;
    return symbol && scope.args.get(symbol);
  }

  findDeclaration(node: ts.Node): ts.Declaration | undefined {
    const name = typescript.isPropertyAccessExpression(node) ? node.name : node;
    return this.symbols.resolveAliasedSymbol(this.symbols.getSymbol(name))?.valueDeclaration;
  }

  /** Returns the scope of the function's body in the call. An argument after a spread isn't known. */
  enter(called: ScopedFunction, call: Scoped & { node: ts.CallExpression }): Scope {
    const args = new Map(called.scope.args);
    const path = [...call.scope.path, called.declaration];
    const spread = call.node.arguments.findIndex(typescript.isSpreadElement);
    const known = called.declaration.parameters.slice(0, spread === -1 ? undefined : spread);

    known.forEach((parameter, index) => {
      const symbol = this.symbols.getSymbol(parameter.name);
      const node = call.node.arguments.at(index);
      const argument = node && { node, scope: call.scope };
      const isLeftOut = argument === undefined || this.resolve(argument) === undefined;
      const { initializer } = parameter;
      const byDefault = initializer && {
        node: initializer,
        scope: { ...called.scope, args: new Map(args), path },
      };

      if (symbol && !parameter.dotDotDotToken) {
        args.set(symbol, isLeftOut ? byDefault : argument);
      }
    });

    return { ...called.scope, args, path };
  }
}

export type ScopedFunction = { declaration: ts.FunctionLikeDeclaration; scope: Scope };

export function isConst(node: ts.VariableDeclarationList | ts.VariableDeclaration): boolean {
  return (typescript.getCombinedNodeFlags(node) & typescript.NodeFlags.Const) !== 0;
}

/** Returns the value of a `const`, of a `readonly` field of a class, or of a property of an object. */
export function findConstantValue(declaration: ts.Declaration): ts.Expression | undefined {
  if (typescript.isShorthandPropertyAssignment(declaration)) {
    return declaration.name;
  }

  const isKnown =
    typescript.isPropertyAssignment(declaration) ||
    (typescript.isPropertyDeclaration(declaration) && isReadonly(declaration)) ||
    (typescript.isVariableDeclaration(declaration) && isConst(declaration));

  return isKnown ? declaration.initializer : undefined;
}

function isReadonly(node: ts.PropertyDeclaration): boolean {
  return (typescript.getCombinedModifierFlags(node) & typescript.ModifierFlags.Readonly) !== 0;
}
