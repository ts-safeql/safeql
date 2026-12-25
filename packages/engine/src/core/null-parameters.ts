import type { Node, ParamRef, ParseResult } from "@pgsql/types";
import { ast } from "./ast";
import type { CatalogSnapshotAccessor } from "./catalog";
import { countCharacters, isConstrained, type Diagnostic } from "./diagnostics";
import type { ParameterTypeFacts } from "./types";
import { listNullRefusals, type NullRefusal } from "./writes";

interface NullParameterCheckerOptions {
  readonly catalog: CatalogSnapshotAccessor;
  readonly sql: string;
  readonly tree: ParseResult;
  readonly params: readonly ParameterTypeFacts[];
}

export class NullParameterChecker {
  private readonly catalog: CatalogSnapshotAccessor;
  private readonly sql: string;
  private readonly tree: ParseResult;
  private readonly params: readonly ParameterTypeFacts[];

  constructor({ catalog, sql, tree, params }: NullParameterCheckerOptions) {
    this.catalog = catalog;
    this.sql = sql;
    this.tree = tree;
    this.params = params;
  }

  listDiagnostics(): Diagnostic[] {
    const [kind, body] = ast.getFirstStatement(this.tree);

    const refusals = listNullRefusals({ catalog: this.catalog, kind, body }).filter((refusal) => {
      const nullable = this.findFacts(refusal.param)?.nullable;
      return nullable === "yes" && !this.isGuarded(refusal) && this.hasNotNullConstraint(refusal);
    });

    return refusals.flatMap((refusal) => {
      const { location } = refusal.param;

      if (location === undefined) {
        return [];
      }

      const message = this.formatMessage(refusal);
      const position = countCharacters(this.sql, location) + 1;

      const hint =
        "PostgreSQL prepares this statement but refuses it when this value is null (23502).";

      return [{ code: "postgres-error", message, position, hint }];
    });
  }

  private isGuarded({ param, filter, guards }: NullRefusal): boolean {
    const isTestedElsewhere = guards.some((guard) => this.isSameValue(param, guard));
    return isTestedElsewhere || !this.canPassWhenNull(param, filter);
  }

  private canPassWhenNull(param: ParamRef, condition: Node | undefined): boolean {
    const { boolop, args = [] } = ast.unwrap(condition, "BoolExpr") ?? {};

    switch (boolop) {
      case "AND_EXPR":
        return args.every((arg) => this.canPassWhenNull(param, arg));
      case "OR_EXPR":
        return args.some((arg) => this.canPassWhenNull(param, arg));
      default:
        return this.isUsedIn(param, condition)
          ? this.canTestPassWhenNull(param, condition)
          : !this.isNeverTrue(condition);
    }
  }

  private isNeverTrue(condition: Node | undefined): boolean {
    const constant = ast.unwrap(condition, "A_Const");
    const isFalse = constant?.boolval !== undefined && constant.boolval.boolval !== true;
    return isFalse || ast.isNullConstant(condition);
  }

  private canTestPassWhenNull(param: ParamRef, condition: Node | undefined): boolean {
    const test = ast.unwrap(condition, "NullTest");

    if (test !== undefined) {
      return test.nulltesttype === "IS_NULL" && this.isValueOf(param, test.arg);
    }

    const compared = ast.unwrap(condition, "A_Expr");
    const sides = [compared?.lexpr, compared?.rexpr];

    return (
      compared?.kind === "AEXPR_DISTINCT" &&
      sides.some((side) => this.isValueOf(param, side)) &&
      sides.some((side) => ast.unwrap(side, "ColumnRef") !== undefined)
    );
  }

  private isValueOf(param: ParamRef, node: Node | undefined): boolean {
    const value = ast.unwrap(ast.unwrap(node, "TypeCast")?.arg ?? node, "ParamRef");
    return value !== undefined && this.isSameValue(param, value);
  }

  private isUsedIn(param: ParamRef, node: Node | undefined): boolean {
    return ast.collectNodes(node, "ParamRef").some((found) => this.isSameValue(param, found));
  }

  private isSameValue(param: ParamRef, other: ParamRef): boolean {
    const source = this.findFacts(param)?.source;
    const isSameSource = source !== undefined && this.findFacts(other)?.source === source;
    return other.number === param.number || isSameSource;
  }

  private findFacts({ number }: ParamRef): ParameterTypeFacts | undefined {
    return this.params.find((param) => param.index === number);
  }

  private hasNotNullConstraint({ column }: NullRefusal): boolean {
    const domains = this.catalog.listDomainChain(column.typeOid);
    return isConstrained(column.notNull) || domains.some((domain) => domain.domainNotNull);
  }

  private formatMessage({ relation, column }: NullRefusal): string {
    const domains = this.catalog.listDomainChain(column.typeOid);
    const [type] = domains;

    if (type !== undefined && domains.some((domain) => domain.domainNotNull)) {
      return `domain ${this.catalog.toTypeName(type)} does not allow null values`;
    }

    return `null value in column "${column.name}" of relation "${relation.name}" violates not-null constraint`;
  }
}
