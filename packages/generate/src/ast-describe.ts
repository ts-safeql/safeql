import { fmap, normalizeIndent, toCase, IdentiferCase } from "@ts-safeql/shared";
import * as LibPgQueryAST from "@ts-safeql/sql-ast";
import {
  isColumnStarRef,
  isColumnTableColumnRef,
  isColumnTableStarRef,
  isColumnUnknownRef,
  isSingleCell,
  isTuple,
} from "./ast-decribe.utils";
import { ResolvedColumn, SourcesResolver, getSources } from "./ast-get-sources";
import { PgColRow, PgEnumsMaps, PgFnRow, PgTypesMap, PgViewsBySchemaAndName } from "./generate";
import { escapeStringLiteral } from "./utils/escape-string-literal";
import { getNonNullableColumns, getOutputColumnKey } from "./utils/get-nonnullable-columns";
import {
  FlattenedRelationWithJoins,
  flattenRelationsWithJoinsMap,
  getRelationsWithJoins,
  isRelationNullableDueToJoin,
} from "./utils/get-relations-with-joins";

type ASTDescriptionOptions = {
  parsed: LibPgQueryAST.ParseResult;
  typesMap: Map<string, { override: boolean; value: string }>;
  typeExprMap: Map<string, Map<string, Map<string, string>>>;
  overridenColumnTypesMap: Map<string, Map<string, string>>;
  pgColsBySchemaAndTableName: Map<string, Map<string, PgColRow[]>>;
  pgViewsBySchemaAndName: PgViewsBySchemaAndName;
  pgTypes: PgTypesMap;
  pgEnums: PgEnumsMaps;
  pgFns: Map<string, PgFnRow[]>;
  pgAggregateNames: Set<string>;
  fieldTransform: IdentiferCase | undefined;
  prevSources?: SourcesResolver["sources"];
  cteSelects?: Map<string, LibPgQueryAST.SelectStmt>;
};

type ASTDescriptionContext = ASTDescriptionOptions & {
  select: LibPgQueryAST.SelectStmt;
  resolver: SourcesResolver;
  resolved: WeakMap<LibPgQueryAST.Node, string>;
  nonNullableColumns: Set<string>;
  relations: FlattenedRelationWithJoins[];
  toTypeScriptType: (
    params: { oid: number; baseOid: number | null } | { name: string },
  ) => ASTDescribedColumnType;
};

export type ASTDescribedColumn = { name: string; type: ASTDescribedColumnType };

const booleanAExprOperators = new Set([
  "=",
  "<>",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
  "~~",
  "!~~",
  "~~*",
  "!~~*",
  "~",
  "!~",
  "~*",
  "!~*",
]);

export type ASTDescribedColumnType =
  | { kind: "union"; value: ASTDescribedColumnType[] }
  | { kind: "array"; value: ASTDescribedColumnType }
  | { kind: "object"; value: [string, ASTDescribedColumnType][] }
  | { kind: "type"; value: string; type: string; base?: string }
  | { kind: "literal"; value: string; base: ASTDescribedColumnType };

export function getASTDescription(params: ASTDescriptionOptions): {
  map: Map<number, ASTDescribedColumn | undefined>;
  meta: {
    relations: FlattenedRelationWithJoins[];
    nonNullableColumns: Set<string>;
  };
} {
  const select = params.parsed.stmts[0]?.stmt?.SelectStmt;

  if (select === undefined) {
    return {
      map: new Map(),
      meta: {
        relations: [],
        nonNullableColumns: new Set(),
      },
    };
  }

  const nonNullableColumns = getNonNullableColumns(params.parsed, {
    aggregateNames: params.pgAggregateNames,
  });
  const relations = flattenRelationsWithJoinsMap(getRelationsWithJoins(params.parsed));

  function getTypeByOid(oid: number) {
    const pgType = params.pgTypes.get(oid);

    if (pgType === undefined) {
      return { isArray: false, override: false, value: "unknown" };
    }

    const isArray = pgType.typeCategory === "A" && pgType.typelem !== 0;
    const typeName = isArray ? params.pgTypes.get(pgType.typelem)?.name : pgType.name;

    const resolvedTypeName =
      typeName === undefined
        ? { override: false, value: "unknown" }
        : (params.typesMap.get(typeName) ?? { override: false, value: "unknown" });

    return {
      isArray,
      override: resolvedTypeName.override,
      value: resolvedTypeName.value,
    };
  }

  const cteSelects = new Map(params.cteSelects);

  for (const cte of select.withClause?.ctes ?? []) {
    if (cte.CommonTableExpr?.ctequery?.SelectStmt && cte.CommonTableExpr?.ctename) {
      cteSelects.set(cte.CommonTableExpr.ctename, cte.CommonTableExpr.ctequery.SelectStmt);
    }
  }

  const context: ASTDescriptionContext = {
    ...params,
    cteSelects,
    nonNullableColumns,
    relations,
    resolver: getSources({
      relations: relations,
      select: select,
      prevSources: params.prevSources,
      nonNullableColumns: nonNullableColumns,
      pgColsBySchemaAndTableName: params.pgColsBySchemaAndTableName,
      pgViewsBySchemaAndName: params.pgViewsBySchemaAndName,
      pgAggregateNames: params.pgAggregateNames,
    }),
    select: select,
    resolved: new WeakMap(),
    toTypeScriptType: (
      p: { oid: number; baseOid: number | null } | { name: string },
    ): ASTDescribedColumnType => {
      if ("name" in p) {
        return {
          kind: "type",
          value: params.typesMap.get(p.name)?.value ?? "unknown",
          type: p.name,
        };
      }

      const pgType = params.pgTypes.get(p.oid);
      const typeByOid = getTypeByOid(p.oid);

      if (typeByOid.override) {
        const baseType: ASTDescribedColumnType = {
          kind: "type",
          value: typeByOid.value,
          type: pgType?.name ?? "unknown",
        };
        return typeByOid.isArray ? { kind: "array", value: baseType } : baseType;
      }

      const typeByBaseOid = fmap(p.baseOid, getTypeByOid);

      if (typeByBaseOid?.override === true) {
        const baseType: ASTDescribedColumnType = {
          kind: "type",
          value: typeByBaseOid.value,
          type: params.pgTypes.get(p.baseOid!)?.name ?? "unknown",
        };
        return typeByBaseOid.isArray ? { kind: "array", value: baseType } : baseType;
      }

      const getEnumByOid = (oid: number): ASTDescribedColumnType | undefined => {
        const pgEnum = params.pgEnums.get(oid);

        if (pgEnum === undefined) {
          return undefined;
        }

        return {
          kind: "union",
          value: pgEnum.values.map((value) => ({
            kind: "type",
            value: `'${escapeStringLiteral(value)}'`,
            type: pgEnum.name,
          })),
        };
      };

      const valueAsEnum = (() => {
        const enumType = getEnumByOid(p.oid);

        if (enumType !== undefined) {
          return enumType;
        }

        if (pgType?.typeCategory === "A" && pgType.typelem !== 0) {
          const arrayEnumValue = getEnumByOid(pgType.typelem);

          if (arrayEnumValue !== undefined) {
            return {
              kind: "array",
              value: arrayEnumValue,
            } satisfies ASTDescribedColumnType;
          }
        }

        return undefined;
      })();

      if (valueAsEnum !== undefined) {
        return valueAsEnum;
      }

      const { isArray, value } = typeByBaseOid ?? typeByOid;

      const type: ASTDescribedColumnType = {
        kind: "type",
        value: value,
        type: pgType?.name ?? "unknown",
      };

      if (p.baseOid !== null) {
        type.base = params.pgTypes.get(p.baseOid)?.name;
      }

      return isArray ? { kind: "array", value: type } : type;
    },
  };

  function getTargetLists(stmt: LibPgQueryAST.SelectStmt): LibPgQueryAST.Node[][] {
    return [
      ...(stmt.targetList === undefined ? [] : [stmt.targetList]),
      ...(stmt.larg === undefined ? [] : getTargetLists(stmt.larg)),
      ...(stmt.rarg === undefined ? [] : getTargetLists(stmt.rarg)),
    ];
  }

  const targetLists = getTargetLists(select);

  const resolvedColumnsList: (ASTDescribedColumn | undefined)[][] = [];

  for (const [targetListIdx, targetList] of targetLists.entries()) {
    resolvedColumnsList[targetListIdx] = targetList
      .map((target) => {
        const described = getDescribedNode({
          alias: undefined,
          node: target,
          context,
        });

        if (described.length === 0) {
          return [undefined];
        }

        return described;
      })
      .flat();
  }

  const columnsLength = resolvedColumnsList.reduce((acc, x) => Math.max(acc, x.length), 0);
  const final: Map<number, ASTDescribedColumn | undefined> = new Map();

  for (let i = 0; i < columnsLength; i++) {
    const result = mergeColumns(resolvedColumnsList.map((x) => x[i]));
    final.set(i, result);
  }

  return {
    map: final,
    meta: {
      relations,
      nonNullableColumns,
    },
  };
}

function mergeColumns(columns: (ASTDescribedColumn | undefined)[]): ASTDescribedColumn | undefined {
  const definedColumns = columns.filter((x) => x !== undefined);

  if (definedColumns.length !== columns.length || definedColumns.length === 0) {
    return undefined;
  }

  const name = definedColumns[0].name;
  const type = mergeDescribedColumnTypes(definedColumns.map((x) => x.type));

  return { name, type };
}

function getDescribedNode(params: {
  alias: string | undefined;
  node: LibPgQueryAST.Node;
  context: ASTDescriptionContext;
}): ASTDescribedColumn[] {
  const { alias, node, context } = params;

  if (node.ResTarget !== undefined) {
    return getDescribedResTarget({ alias: alias, node: node.ResTarget, context });
  }

  if (node.A_Const !== undefined) {
    return getDescribedAConst({ alias: alias, node: node.A_Const, context });
  }

  if (node.ColumnRef !== undefined) {
    return getDescribedColumnRef({ alias: alias, node: node.ColumnRef, context });
  }

  if (node.FuncCall !== undefined) {
    return getDescribedFuncCall({ alias: alias, node: node.FuncCall, context });
  }

  if (node.TypeCast !== undefined) {
    return getDescribedTypeCast({ alias: alias, node: node.TypeCast, context });
  }

  if (node.A_ArrayExpr !== undefined) {
    return getDescribedArrayExpr({ alias: alias, node: node.A_ArrayExpr, context });
  }

  if (node.CoalesceExpr !== undefined) {
    return getDescribedNullSkippingExpr({
      name: getOutputColumnKey(alias, node),
      describedArgs: node.CoalesceExpr.args.map((arg) =>
        getDescribedNode({ alias: undefined, node: arg, context }).at(0),
      ),
      context,
    });
  }

  if (node.MinMaxExpr !== undefined) {
    return getDescribedMinMaxExpr({ alias: alias, node: node.MinMaxExpr, context });
  }

  if (node.SubLink !== undefined) {
    return getDescribedSubLink({ alias: alias, node: node.SubLink, context });
  }

  if (node.BoolExpr !== undefined) {
    return getDescribedBoolExpr({ alias: alias, node: node.BoolExpr, context });
  }

  if (node.CaseExpr !== undefined) {
    return getDescribedCaseExpr({ alias: alias, node: node.CaseExpr, context });
  }

  if (node.NullTest !== undefined) {
    return getDescribedNullTest({ alias: alias, node: node.NullTest, context });
  }

  if (node.A_Expr !== undefined) {
    return getDescribedAExpr({ alias: alias, node: node.A_Expr, context });
  }

  if (node.SelectStmt !== undefined) {
    return getDescribedSelectStmt({ alias: alias, node: node.SelectStmt, context });
  }

  return [];
}

function getDescribedAExpr({
  alias,
  node,
  context,
}: GetDescribedParamsOf<LibPgQueryAST.AExpr>): ASTDescribedColumn[] {
  const name = alias ?? "?column?";

  if (node.lexpr === undefined && node.rexpr !== undefined) {
    const prefixOperator = concatStringNodes(node.name);
    if (prefixOperator === "|/" || prefixOperator === "||/") {
      const operandType = getDescribedNode({ alias, node: node.rexpr, context }).at(0)?.type;
      const operandIsNullable =
        operandType !== undefined &&
        ((operandType.kind === "type" && operandType.value === "null") ||
          (operandType.kind === "union" &&
            operandType.value.some((member) => member.kind === "type" && member.value === "null")));

      return [
        {
          name,
          type: resolveType({
            context,
            nullable: !context.nonNullableColumns.has(name) && operandIsNullable,
            type: context.toTypeScriptType({ name: "float8" }),
          }),
        },
      ];
    }

    const described = getDescribedNode({ alias, node: node.rexpr, context }).at(0);
    const type = fmap(described, (x) => getBaseType(x.type));

    if (type === null) return [];

    return [{ name, type }];
  }

  if (node.lexpr === undefined || node.rexpr === undefined) {
    return [];
  }

  const getResolvedNullableValueOrNull = (node: LibPgQueryAST.Node) => {
    const column = getDescribedNode({ alias: undefined, node, context }).at(0);

    if (column === undefined) return null;

    const getFromType = (
      type: ASTDescribedColumnType,
    ): { value: string; array: boolean; nullable: boolean } | null => {
      switch (true) {
        case type.kind === "type":
          return { value: type.base ?? type.type, array: false, nullable: false };

        case type.kind === "literal" && type.base.kind === "type":
          return { value: type.base.type, array: false, nullable: false };

        case type.kind === "union" && type.value.every((x) => x.kind === "literal"): {
          const resolved = getFromType(type.value[0].base);

          if (resolved === null) return null;

          return { value: resolved.value, nullable: false, array: false };
        }

        case type.kind === "union" && isTuple(type.value): {
          let nullable = false;
          let value: string | undefined = undefined;

          for (const valueType of type.value) {
            if (valueType.kind !== "type") return null;
            if (valueType.value === "null") nullable = true;
            if (valueType.value !== "null") value = valueType.type;
          }

          if (value === undefined) return null;

          return { value, nullable, array: false };
        }

        case type.kind === "object":
          return { value: "jsonb", array: false, nullable: false };

        default:
          return null;
      }
    };

    if (column.type.kind === "array") {
      const resolved = getFromType(column.type.value);

      if (!resolved) return null;

      return { value: resolved.value, nullable: resolved.nullable, array: true };
    }

    return getFromType(column.type);
  };

  const lnode = getResolvedNullableValueOrNull(node.lexpr);
  const rnode = getResolvedNullableValueOrNull(node.rexpr);
  const operator = concatStringNodes(node.name);

  if (lnode === null || rnode === null) {
    if (isBooleanAExprOperator(operator)) {
      return [
        {
          name,
          type: resolveType({
            context,
            nullable: !context.nonNullableColumns.has(name),
            type: context.toTypeScriptType({ name: "bool" }),
          }),
        },
      ];
    }

    return [];
  }

  const downcast = () => {
    const left = lnode.array ? `_${lnode.value}` : lnode.value;
    const right = rnode.array ? `_${rnode.value}` : rnode.value;

    const overrides: Record<string, [string, string, string]> = {
      "int4 ^ int4": ["float8", "^", "float8"],
    };

    if (overrides[`${left} ${operator} ${right}`]) {
      return overrides[`${left} ${operator} ${right}`];
    }

    const adjust = (value: string) => (value === "varchar" ? "text" : value);

    return [adjust(left), operator, adjust(right)];
  };

  const getNullable = () => {
    if (context.nonNullableColumns.has(name)) {
      return false;
    }

    if (lnode.nullable || rnode.nullable) {
      return true;
    }

    const operatorForcesNullable =
      ["->>", "#>>"].includes(operator) && hasColumnReference(node.lexpr);

    return operatorForcesNullable;
  };

  const getType = (): ASTDescribedColumnType | undefined => {
    const nullable = getNullable();

    if (operator === "->>" || operator === "#>>") {
      return resolveType({ context, nullable, type: context.toTypeScriptType({ name: "text" }) });
    }

    const [dleft, doperator, dright] = downcast();

    const type =
      context.typeExprMap.get(dleft)?.get(doperator)?.get(dright) ??
      context.typeExprMap.get("anycompatiblearray")?.get(operator)?.get("anycompatiblearray") ??
      context.typeExprMap.get("anyarray")?.get(operator)?.get("anyarray") ??
      context.typeExprMap.get(lnode.value)?.get(operator)?.values().next().value;

    if (type === undefined) {
      return;
    }

    if (type === "anycompatiblearray") {
      return {
        kind: "array",
        value: resolveType({
          context,
          nullable,
          type: context.toTypeScriptType({ name: lnode.value }),
        }),
      };
    }

    return resolveType({
      context,
      nullable,
      type: context.toTypeScriptType({ name: type }),
    });
  };

  const type = getType();

  if (type === undefined) {
    return [];
  }

  return [{ name, type }];
}

function getDescribedNullTest({
  alias,
  context,
}: GetDescribedParamsOf<LibPgQueryAST.NullTest>): ASTDescribedColumn[] {
  return [
    {
      name: alias ?? "?column?",
      type: resolveType({
        context: context,
        nullable: false,
        type: context.toTypeScriptType({ name: "bool" }),
      }),
    },
  ];
}

function getDescribedCaseExpr({
  alias,
  node,
  context,
}: GetDescribedParamsOf<LibPgQueryAST.CaseExpr>): ASTDescribedColumn[] {
  const results: ASTDescribedColumn[][] = [];

  for (const arg of node.args) {
    if (arg.CaseWhen?.result !== undefined) {
      results.push(getDescribedNode({ alias: undefined, node: arg.CaseWhen.result, context }));
    }
  }

  results.push(
    node.defresult !== undefined
      ? getDescribedNode({ alias: undefined, node: node.defresult, context })
      : [{ name: "?column?", type: context.toTypeScriptType({ name: "null" }) }],
  );

  const types = results.flat().map((x) => x.type);
  const literalsOnly = types.some((x) => x.kind !== "literal" && x.value !== "null");
  const value = mergeDescribedColumnTypes(literalsOnly ? types.map(getBaseType) : types);

  return [
    {
      name: alias ?? "case",
      type: value,
    },
  ];
}

function getBaseType(type: ASTDescribedColumnType): ASTDescribedColumnType {
  switch (type.kind) {
    case "object":
    case "union":
    case "array":
    case "type":
      return type;
    case "literal":
      return type.base;
  }
}

function getDescribedBoolExpr({
  alias,
  context,
}: GetDescribedParamsOf<LibPgQueryAST.BoolExpr>): ASTDescribedColumn[] {
  return [
    {
      name: alias ?? "?column?",
      type: resolveType({
        context: context,
        nullable: false,
        type: context.toTypeScriptType({ name: "bool" }),
      }),
    },
  ];
}

function getDescribedSubLink({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.SubLink>): ASTDescribedColumn[] {
  const getSubLinkType = (): ASTDescribedColumnType => {
    if (node.subLinkType === LibPgQueryAST.SubLinkType.EXISTS_SUBLINK) {
      return context.toTypeScriptType({ name: "bool" });
    }

    if (node.subLinkType === LibPgQueryAST.SubLinkType.EXPR_SUBLINK) {
      const described = node.subselect?.SelectStmt
        ? getDescribedNode({
            alias: undefined,
            node: { SelectStmt: node.subselect.SelectStmt },
            context,
          })
        : [];

      return described.length > 0
        ? described[0].type
        : context.toTypeScriptType({ name: "unknown" });
    }

    return context.toTypeScriptType({ name: "unknown" });
  };

  const name = getOutputColumnKey(alias, { SubLink: node });
  const subLinkType = getSubLinkType();
  const nullable =
    node.subLinkType === LibPgQueryAST.SubLinkType.EXPR_SUBLINK &&
    !context.nonNullableColumns.has(name);

  return [
    {
      name,
      type: resolveType({
        context: context,
        nullable,
        type: nullable ? subLinkType : asNonNullableType(subLinkType),
      }),
    },
  ];
}

function getDescribedSelectStmt({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.SelectStmt>): ASTDescribedColumn[] {
  const subParsed: LibPgQueryAST.ParseResult = {
    version: 0,
    stmts: [{ stmt: { SelectStmt: node }, stmtLocation: 0, stmtLen: 0 }],
  };

  const subDescription = getASTDescription({
    parsed: subParsed,
    typesMap: context.typesMap,
    typeExprMap: context.typeExprMap,
    overridenColumnTypesMap: context.overridenColumnTypesMap,
    pgColsBySchemaAndTableName: context.pgColsBySchemaAndTableName,
    pgViewsBySchemaAndName: context.pgViewsBySchemaAndName,
    pgTypes: context.pgTypes,
    pgEnums: context.pgEnums,
    pgFns: context.pgFns,
    pgAggregateNames: context.pgAggregateNames,
    fieldTransform: context.fieldTransform,
    prevSources: context.resolver.sources,
    cteSelects: context.cteSelects,
  });

  const firstColumn = subDescription.map.get(0);
  if (firstColumn) {
    return [
      {
        name: alias ?? firstColumn.name,
        type: firstColumn.type,
      },
    ];
  }

  return [];
}

function getDescribedNullSkippingExpr({
  name,
  describedArgs,
  context,
}: {
  name: string;
  describedArgs: (ASTDescribedColumn | undefined)[];
  context: ASTDescriptionContext;
}): ASTDescribedColumn[] {
  const unknownColumn: ASTDescribedColumn = {
    name: name,
    type: context.toTypeScriptType({ name: "unknown" }),
  };

  if (describedArgs.length === 0) {
    return [unknownColumn];
  }

  const firstDescribed = describedArgs[0];
  const firstNonNullDescribed = describedArgs.find(
    (arg) => arg !== undefined && !(arg.type.kind === "type" && arg.type.value === "null"),
  );
  const baseDescribed = firstNonNullDescribed ?? firstDescribed;
  const anyNonNullable = describedArgs.some(
    (arg) =>
      arg !== undefined &&
      !(arg.type.kind === "type" && arg.type.value === "null") &&
      !isDescribedColumnNullable(arg.type),
  );
  const type =
    baseDescribed === undefined
      ? undefined
      : anyNonNullable
        ? asNonNullableType(baseDescribed.type)
        : baseDescribed.type;

  if (type === undefined) {
    return [];
  }

  return [
    {
      name: name,
      type: type,
    },
  ];
}

function getDescribedMinMaxExpr({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.MinMaxExpr>): ASTDescribedColumn[] {
  const describedArgs = node.args.map((arg) =>
    getDescribedNode({ alias: undefined, node: arg, context }).at(0),
  );
  const [firstArgType, ...otherArgTypes] = describedArgs
    .map((described) =>
      described === undefined ||
      (described.type.kind === "union" &&
        described.type.value.some((member) => member.kind !== "type"))
        ? undefined
        : getScalarType(described.type),
    )
    .filter((type) => type?.value !== "null");

  const argsShareType =
    firstArgType !== undefined &&
    otherArgTypes.every(
      (type) => type?.value === firstArgType.value && type.type === firstArgType.type,
    );

  if (!argsShareType) {
    return [];
  }

  return getDescribedNullSkippingExpr({
    name: getOutputColumnKey(alias, { MinMaxExpr: node }),
    describedArgs,
    context,
  }).map((column) => ({ ...column, type: getBaseType(column.type) }));
}

function getDescribedArrayExpr({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.AArrayExpr>): ASTDescribedColumn[] {
  const elements = node.elements ?? [];
  const types =
    elements.length === 0
      ? context.toTypeScriptType({ name: "unknown" })
      : mergeDescribedColumnTypes(
          elements
            .flatMap((node) => getDescribedNode({ alias: undefined, node, context }))
            .map((x) => x.type),
        );

  return [
    {
      name: alias ?? "?column?",
      type: {
        kind: "array",
        value: types,
      },
    },
  ];
}

function mergeDescribedColumnTypes(types: ASTDescribedColumnType[]): ASTDescribedColumnType {
  const result: ASTDescribedColumnType[] = [];
  const seenSymbols = new Set<string>();

  function processType(type: ASTDescribedColumnType): void {
    switch (type.kind) {
      case "union":
        type.value.forEach((subtype) => processType(subtype));
        break;

      case "type":
      case "literal":
        if (!seenSymbols.has(type.value)) {
          seenSymbols.add(type.value);
          result.push(type);
        }
        break;

      case "object":
      case "array":
        result.push(type);
        break;
    }
  }

  for (const t of types) {
    processType(t);
  }

  if (!seenSymbols.has("boolean") && seenSymbols.has("true") && seenSymbols.has("false")) {
    seenSymbols.add("boolean");
    result.push({ kind: "type", value: "boolean", type: "bool" });
  }

  if (seenSymbols.has("boolean") && (seenSymbols.has("true") || seenSymbols.has("false"))) {
    const filtered = result.filter(
      (t) => !(t.kind === "literal" && (t.value === "true" || t.value === "false")),
    );

    return isSingleCell(filtered) ? filtered[0] : { kind: "union", value: filtered };
  }

  return isSingleCell(result) ? result[0] : { kind: "union", value: result };
}

function getDescribedTypeCast({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.TypeCast>): ASTDescribedColumn[] {
  let typeName = node.typeName?.names.at(-1)?.String?.sval;

  if (typeName === "int") {
    typeName = "int4";
  }

  if (typeName === undefined || node.arg === undefined) {
    return [];
  }

  const isArrayCast = (node.typeName?.arrayBounds?.length ?? 0) > 0;
  const baseType = context.toTypeScriptType({ name: typeName });
  const type: ASTDescribedColumnType = isArrayCast ? { kind: "array", value: baseType } : baseType;
  const innerDescribed = getDescribedNode({ alias, node: node.arg, context }).at(0);
  const nullable =
    fmap(
      innerDescribed,
      (x) =>
        (x.type.kind === "type" && x.type.value === "null") || isDescribedColumnNullable(x.type),
    ) ?? true;

  switch (true) {
    case node.arg.FuncCall !== undefined: {
      return [
        {
          name: alias ?? node.arg.FuncCall?.funcname.at(-1)?.String?.sval ?? "?column?",
          type: resolveType({ context, nullable, type }),
        },
      ];
    }

    case node.arg.ColumnRef !== undefined: {
      return [
        {
          name: alias ?? concatStringNodes(node.arg.ColumnRef.fields),
          type: resolveType({ context, nullable, type }),
        },
      ];
    }

    default: {
      return [
        {
          name: alias ?? typeName ?? "?column?",
          type: resolveType({ context, nullable, type }),
        },
      ];
    }
  }
}

function getDescribedResTarget(
  params: GetDescribedParamsOf<LibPgQueryAST.ResTarget>,
): ASTDescribedColumn[] {
  const { node, context } = params;

  if (node.val === undefined) {
    return [];
  }

  return getDescribedNode({
    alias: node.name,
    context: context,
    node: node.val,
  });
}

function getDescribedFuncCall(
  params: GetDescribedParamsOf<LibPgQueryAST.FuncCall>,
): ASTDescribedColumn[] {
  const functionName = params.node.funcname.at(-1)?.String?.sval;

  if (functionName === undefined || !isPgCatalogBuiltinCall(params.node, params.context)) {
    return getDescribedFuncCallByPgFn(params);
  }

  switch (true) {
    case functionName === "json_build_object":
    case functionName === "jsonb_build_object":
      return getDescribedJsonBuildObjectFunCall(params);
    case functionName === "json_agg":
    case functionName === "jsonb_agg":
      return getDescribedJsonAggFunCall(params);
    case functionName === "array_agg":
      return getDescribedArrayAggFunCall(params);
    case functionName === "unnest":
      return getDescribedUnnestFunCall(params);
    default:
      return getDescribedFuncCallByPgFn(params);
  }
}

function isPgCatalogBuiltinCall(
  node: LibPgQueryAST.FuncCall,
  context: ASTDescriptionContext,
): boolean {
  const functionNames = (node.funcname ?? []).flatMap((part) =>
    part.String?.sval === undefined ? [] : [part.String.sval],
  );
  const functionName = functionNames.at(-1);

  if (functionName === undefined) {
    return false;
  }

  const schemaName = functionNames.length > 1 ? functionNames.at(-2) : undefined;
  if (schemaName !== undefined) {
    return schemaName === "pg_catalog";
  }

  const visibleFunctions = (context.pgFns.get(functionName) ?? []).filter((fn) => fn.isVisible);
  const visibleUserOverloadMayMatch = visibleFunctions.some(
    (fn) =>
      fn.schemaName !== "pg_catalog" && functionAcceptsArgumentCount(fn, node.args?.length ?? 0),
  );

  return (
    visibleFunctions.some((fn) => fn.schemaName === "pg_catalog") && !visibleUserOverloadMayMatch
  );
}

function getDescribedUnnestFunCall({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.FuncCall>): ASTDescribedColumn[] {
  const functionName = node.funcname.at(-1)?.String?.sval ?? "";
  const name = alias ?? functionName;

  const firstArg = node.args?.at(0);
  if (firstArg === undefined) {
    return [{ name, type: context.toTypeScriptType({ name: "unknown" }) }];
  }

  const described = getDescribedNode({ alias: undefined, node: firstArg, context }).at(0);
  if (described === undefined) {
    return [{ name, type: context.toTypeScriptType({ name: "unknown" }) }];
  }

  function unwrap(type: ASTDescribedColumnType): ASTDescribedColumnType {
    if (type.kind === "array") {
      return unwrap(type.value);
    }

    if (type.kind === "union") {
      const hasArray = type.value.some((t) => t.kind === "array");

      const unwrapped = type.value
        .filter((t) => !hasArray || !(t.kind === "type" && t.value === "null"))
        .map(unwrap);

      return mergeDescribedColumnTypes(unwrapped);
    }

    if (type.kind === "type") {
      const pgArrayType = [...context.pgTypes.values()].find(
        (pgType) => pgType.name === type.type && pgType.typeCategory === "A",
      );

      if (pgArrayType !== undefined) {
        return {
          ...type,
          type: context.pgTypes.get(pgArrayType.typelem)?.name ?? type.type,
        };
      }
    }

    return type;
  }

  return [{ name, type: unwrap(described.type) }];
}

function unwrapNullableUnionType(
  type: ASTDescribedColumnType,
): Extract<ASTDescribedColumnType, { kind: "type" }> | undefined {
  if (type.kind !== "union") {
    return undefined;
  }

  const nonNull = type.value.filter(
    (member): member is Extract<ASTDescribedColumnType, { kind: "type" }> =>
      member.kind === "type" && member.value !== "null",
  );

  if (nonNull.length !== 1) {
    return undefined;
  }

  return nonNull[0];
}

function getScalarType(
  type: ASTDescribedColumnType,
): Extract<ASTDescribedColumnType, { kind: "type" }> | undefined {
  return type.kind === "union"
    ? unwrapNullableUnionType(type)
    : type.kind === "type"
      ? type
      : type.kind === "literal" && type.base.kind === "type"
        ? type.base
        : undefined;
}

function getDescribedFuncCallByPgFn({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.FuncCall>): ASTDescribedColumn[] {
  const functionName = node.funcname.at(-1)?.String?.sval;
  const name = alias ?? functionName ?? "?column?";

  if (functionName === undefined) {
    return [{ name, type: context.toTypeScriptType({ name: "unknown" }) }];
  }

  const functionNames = (node.funcname ?? []).flatMap((part) =>
    part.String?.sval === undefined ? [] : [part.String.sval],
  );
  const schemaName = functionNames.length > 1 ? functionNames.at(-2) : undefined;
  const args = (node.args ?? [])
    .map((arg, position) => {
      const namedArg = arg.NamedArgExpr;
      const argNode = namedArg?.arg ?? arg;
      const argPosition = namedArg?.argnumber ?? position;
      const described = getDescribedNode({ alias: undefined, node: argNode, context }).at(0);

      return { position: argPosition, type: described?.type, node: argNode };
    })
    .sort((left, right) => left.position - right.position);
  const argTypeOids = args.map((arg) =>
    arg.type === undefined ? undefined : getPgTypeOidFromDescribedType(arg.type, context),
  );

  const hasNamedArgs = (node.args ?? []).some((arg) => arg.NamedArgExpr !== undefined);
  const runtimeFuncVariadic = (node as LibPgQueryAST.FuncCall & { func_variadic?: boolean })
    .func_variadic;
  const canResolveSignature = !hasNamedArgs && !node.funcVariadic && runtimeFuncVariadic !== true;
  const matchingFunctions = (context.pgFns.get(functionName) ?? []).filter((fn) =>
    schemaName === undefined ? fn.isVisible : fn.schemaName === schemaName,
  );
  const arityMatches = matchingFunctions.filter((fn) =>
    functionAcceptsArgumentCount(fn, args.length),
  );
  const signatureCandidates = canResolveSignature ? arityMatches : [];
  const exactMatches = signatureCandidates
    .filter((fn) => functionSignatureMatches(fn, argTypeOids, context))
    .sort(
      (left, right) =>
        functionSignatureScore(right, args.length, context) -
        functionSignatureScore(left, args.length, context),
    );
  const pgFn = exactMatches[0];
  const sameScoreMatches = exactMatches.filter(
    (fn) =>
      functionSignatureScore(fn, args.length, context) ===
      functionSignatureScore(pgFn, args.length, context),
  );
  const unambiguousFunction =
    sameScoreMatches.length === 1 ||
    sameScoreMatches.every((fn) => sameReturnShape(fn) === sameReturnShape(pgFn));
  const namedScalarCandidates = arityMatches.filter((fn) => {
    const returnType = context.pgTypes.get(fn.returnTypeOid);
    return fn.returnTypeIsConcrete && returnType?.typeCategory !== "A";
  });
  const unambiguousNamedScalarFunction =
    namedScalarCandidates.length > 0 &&
    namedScalarCandidates.length === arityMatches.length &&
    namedScalarCandidates.every(
      (fn) => sameReturnShape(fn) === sameReturnShape(namedScalarCandidates[0]),
    )
      ? namedScalarCandidates[0]
      : undefined;
  const resolvedFunction =
    pgFn !== undefined && unambiguousFunction
      ? pgFn
      : hasNamedArgs
        ? unambiguousNamedScalarFunction
        : undefined;

  const inferredType =
    resolvedFunction !== undefined
      ? getFunctionReturnType(
          resolvedFunction,
          args.flatMap((arg) => (arg.type === undefined ? [] : [arg.type])),
          argTypeOids,
          context,
          args.map((arg) => arg.node),
        )
      : context.toTypeScriptType({ name: "unknown" });

  return [
    {
      name,
      type: resolveType({
        context,
        nullable: !context.nonNullableColumns.has(name),
        type: inferredType,
      }),
    },
  ];
}

function getPgTypeOidFromDescribedType(
  type: ASTDescribedColumnType,
  context: ASTDescriptionContext,
): number | undefined {
  if (type.kind === "literal") {
    if (type.base.kind === "type" && ["float8", "text"].includes(type.base.type)) {
      return undefined;
    }

    return getPgTypeOidFromDescribedType(type.base, context);
  }

  if (type.kind === "union") {
    const alternatives = type.value
      .filter((alternative) => !(alternative.kind === "type" && alternative.value === "null"))
      .map((alternative) => getPgTypeOidFromDescribedType(alternative, context));
    const uniqueAlternatives = new Set(alternatives);

    return uniqueAlternatives.size === 1 ? alternatives[0] : undefined;
  }

  if (type.kind === "array") {
    const elementOid = getArrayElementOid(type.value, context);

    if (elementOid === undefined) {
      return undefined;
    }

    const arrayTypeOid = context.pgTypes.get(elementOid)?.arrayTypeOid;

    return arrayTypeOid === undefined || arrayTypeOid === 0 ? undefined : arrayTypeOid;
  }

  if (type.kind !== "type" || type.value === "unknown" || type.type === "unknown") {
    return undefined;
  }

  const matchingTypes = [...context.pgTypes.values()].filter((pgType) => pgType.name === type.type);
  if (matchingTypes.length === 1) {
    return matchingTypes[0].oid;
  }

  const builtinType = matchingTypes.find((pgType) => pgType.schemaName === "pg_catalog");

  return builtinType?.oid;
}

function getArrayElementOid(
  type: ASTDescribedColumnType,
  context: ASTDescriptionContext,
): number | undefined {
  if (type.kind === "literal") {
    return getArrayElementOid(type.base, context);
  }

  if (type.kind === "array") {
    return getArrayElementOid(type.value, context);
  }

  if (type.kind === "union") {
    const alternatives = type.value
      .filter((alternative) => !(alternative.kind === "type" && alternative.value === "null"))
      .map((alternative) => getArrayElementOid(alternative, context));
    const uniqueAlternatives = new Set(alternatives);

    return uniqueAlternatives.size === 1 ? alternatives[0] : undefined;
  }

  return getPgTypeOidFromDescribedType(type, context);
}

function functionSignatureMatches(
  fn: PgFnRow,
  argTypeOids: Array<number | undefined>,
  context: ASTDescriptionContext,
): boolean {
  if (!functionAcceptsArgumentCount(fn, argTypeOids.length)) {
    return false;
  }

  const bindings = new Map<string, number[]>();
  const argumentsMatch = argTypeOids.every((actualTypeOid, index) => {
    if (actualTypeOid === undefined) {
      return false;
    }

    const hasVariadic = fn.variadicTypeOid !== 0;
    const fixedArgCount = hasVariadic ? fn.argumentTypeOids.length - 1 : fn.argumentTypeOids.length;
    const declaredTypeOid = index < fixedArgCount ? fn.argumentTypeOids[index] : fn.variadicTypeOid;

    if (declaredTypeOid === undefined || declaredTypeOid === 0) {
      return false;
    }

    if (actualTypeOid === declaredTypeOid) {
      return true;
    }

    const declaredType = context.pgTypes.get(declaredTypeOid);
    const actualType = context.pgTypes.get(actualTypeOid);

    if (declaredType?.typeKind !== "p" || actualType === undefined) {
      return false;
    }

    if (["anyarray", "anycompatiblearray"].includes(declaredType.name)) {
      if (actualType.typeCategory !== "A" || actualType.typelem === 0) {
        return false;
      }
      addPolymorphicBinding(
        bindings,
        declaredType.name.startsWith("anycompatible"),
        actualType.typelem,
      );
      return true;
    }

    if (["anynonarray", "anycompatiblenonarray"].includes(declaredType.name)) {
      if (actualType.typeCategory === "A") {
        return false;
      }
      addPolymorphicBinding(bindings, declaredType.name.startsWith("anycompatible"), actualTypeOid);
      return true;
    }

    if (["anyenum", "anycompatibleenum"].includes(declaredType.name)) {
      if (actualType.typeKind !== "e") {
        return false;
      }
      addPolymorphicBinding(bindings, declaredType.name.startsWith("anycompatible"), actualTypeOid);
      return true;
    }

    if ((declaredType.name as string) === "any") {
      return true;
    }

    if (["anyelement", "anycompatible"].includes(declaredType.name)) {
      addPolymorphicBinding(bindings, declaredType.name.startsWith("anycompatible"), actualTypeOid);
      return true;
    }

    return false;
  });

  return argumentsMatch && [...bindings.values()].every((oids) => new Set(oids).size === 1);
}

function addPolymorphicBinding(
  bindings: Map<string, number[]>,
  isCompatible: boolean,
  typeOid: number,
): void {
  const group = isCompatible ? "anycompatible" : "anyelement";
  const oids = bindings.get(group) ?? [];
  oids.push(typeOid);
  bindings.set(group, oids);
}

function functionAcceptsArgumentCount(fn: PgFnRow, argumentCount: number): boolean {
  const hasVariadic = fn.variadicTypeOid !== 0;
  const fixedArgCount = hasVariadic ? fn.argumentTypeOids.length - 1 : fn.argumentTypeOids.length;
  const minimumArgumentCount = Math.max(0, fixedArgCount - fn.defaultArgumentCount);

  return (
    argumentCount >= minimumArgumentCount &&
    (hasVariadic || argumentCount <= fn.argumentTypeOids.length)
  );
}

function functionSignatureScore(
  fn: PgFnRow | undefined,
  argumentCount: number,
  context: ASTDescriptionContext,
): number {
  if (fn === undefined) {
    return -1;
  }

  const hasVariadic = fn.variadicTypeOid !== 0;
  const fixedArgCount = hasVariadic ? fn.argumentTypeOids.length - 1 : fn.argumentTypeOids.length;

  return Array.from({ length: argumentCount }).reduce<number>((score, _, index) => {
    const oid = index < fixedArgCount ? fn.argumentTypeOids[index] : fn.variadicTypeOid;
    return score + (context.pgTypes.get(oid)?.typeKind === "p" ? 0 : 1);
  }, 0);
}

function sameReturnShape(fn: PgFnRow): string {
  return fn.returnTypeIsConcrete ? `oid:${fn.returnTypeOid}` : fn.returnType;
}

function getFunctionReturnType(
  fn: PgFnRow,
  argTypes: ASTDescribedColumnType[],
  argTypeOids: Array<number | undefined>,
  context: ASTDescriptionContext,
  argNodes: LibPgQueryAST.Node[],
): ASTDescribedColumnType {
  if (fn.returnTypeIsConcrete) {
    const returnPgType = context.pgTypes.get(fn.returnTypeOid);

    if (returnPgType?.typeCategory === "A" && returnPgType.typelem !== 0) {
      return {
        kind: "array",
        value: {
          kind: "union",
          value: [
            context.toTypeScriptType({ name: "unknown" }),
            { kind: "type", value: "null", type: "null" },
          ],
        },
      };
    }

    return context.toTypeScriptType({ oid: fn.returnTypeOid, baseOid: null });
  }

  if (["anyarray", "anycompatiblearray"].includes(fn.returnType)) {
    if (fn.schemaName === "pg_catalog" && fn.name === "array_fill") {
      const dimensions = getArrayConstructorLength(argNodes[1]);
      const elementType = argTypes[0];

      if (dimensions === undefined || elementType === undefined) {
        return {
          kind: "array",
          value: context.toTypeScriptType({ name: "unknown" }),
        };
      }

      return Array.from({ length: dimensions }).reduce<ASTDescribedColumnType>(
        (type) => ({ kind: "array", value: type }),
        elementType,
      );
    }

    const arrayArgumentIndex = fn.argumentTypeOids.findIndex((oid) =>
      ["anyarray", "anycompatiblearray"].includes(context.pgTypes.get(oid)?.name ?? ""),
    );
    const arrayArg = arrayArgumentIndex === -1 ? undefined : argTypes[arrayArgumentIndex];

    if (arrayArg === undefined) {
      return {
        kind: "array",
        value: context.toTypeScriptType({ name: "unknown" }),
      };
    }

    const arrayType = getArrayAlternative(arrayArg);
    if (arrayType === undefined) {
      return {
        kind: "array",
        value: context.toTypeScriptType({ name: "unknown" }),
      };
    }

    const isPgCatalogFunction = fn.schemaName === "pg_catalog";
    if (isPgCatalogFunction && (fn.name === "array_append" || fn.name === "array_prepend")) {
      const elementArg = argTypes.find((arg) => getArrayAlternative(arg) === undefined);

      return elementArg === undefined
        ? arrayType
        : {
            kind: "array",
            value: mergeDescribedColumnTypes([arrayType.value, elementArg]),
          };
    }

    if (isPgCatalogFunction && fn.name === "array_cat") {
      const arrayTypes = argTypes.flatMap((arg) => {
        const array = getArrayAlternative(arg);
        return array === undefined ? [] : [array.value];
      });

      return arrayTypes.length < 2
        ? arrayType
        : { kind: "array", value: mergeDescribedColumnTypes(arrayTypes) };
    }

    return widenPolymorphicLiterals(arrayType);
  }

  if (["anyelement", "anycompatible", "anynonarray", "anyenum"].includes(fn.returnType)) {
    const polymorphicArguments = fn.argumentTypeOids.flatMap((oid, index) => {
      const pgType = context.pgTypes.get(oid);

      return pgType?.typeKind === "p" && pgType.name === fn.returnType
        ? [{ index, typeOid: argTypeOids[index] }]
        : [];
    });
    const polymorphicTypeOids = polymorphicArguments.map((arg) => arg.typeOid);

    if (
      polymorphicArguments.length > 1 &&
      (polymorphicTypeOids.some((oid) => oid === undefined) ||
        new Set(polymorphicTypeOids).size > 1)
    ) {
      return context.toTypeScriptType({ name: "unknown" });
    }

    const polymorphicArgument = polymorphicArguments[0];
    const inferredArg =
      polymorphicArgument === undefined ? undefined : argTypes[polymorphicArgument.index];

    return inferredArg === undefined
      ? context.toTypeScriptType({ name: "unknown" })
      : widenPolymorphicLiterals(inferredArg);
  }

  return context.toTypeScriptType({ name: "unknown" });
}

function getArrayConstructorLength(node: LibPgQueryAST.Node | undefined): number | undefined {
  if (node?.A_ArrayExpr !== undefined) {
    const length = node.A_ArrayExpr.elements?.length;
    return length === undefined || length === 0 ? undefined : length;
  }

  if (node?.TypeCast?.arg !== undefined) {
    return getArrayConstructorLength(node.TypeCast.arg);
  }

  return undefined;
}

function widenPolymorphicLiterals(type: ASTDescribedColumnType): ASTDescribedColumnType {
  if (type.kind === "literal") {
    return widenPolymorphicLiterals(type.base);
  }

  if (type.kind === "array") {
    return { kind: "array", value: widenPolymorphicLiterals(type.value) };
  }

  if (type.kind === "union") {
    return mergeDescribedColumnTypes(type.value.map(widenPolymorphicLiterals));
  }

  return type;
}

function getArrayAlternative(
  type: ASTDescribedColumnType,
): Extract<ASTDescribedColumnType, { kind: "array" }> | undefined {
  if (type.kind === "array") {
    return type;
  }

  if (type.kind === "union") {
    return type.value.find((alternative) => alternative.kind === "array");
  }

  return undefined;
}

function getDescribedArrayAggFunCall({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.FuncCall>): ASTDescribedColumn[] {
  const name = alias ?? concatStringNodes(node.funcname);

  const firstArg = fmap(node.args?.at(0), (node) => {
    return {
      node: node,
      described: getDescribedNode({ alias: undefined, node, context }),
    };
  });

  if (firstArg === null) {
    return [
      {
        name: name,
        type: context.toTypeScriptType({ name: "unknown" }),
      },
    ];
  }

  if (firstArg.described.length === 0) {
    const type = resolveType({
      context,
      nullable: !context.nonNullableColumns.has(name),
      type: {
        kind: "array",
        value: context.toTypeScriptType({ name: "unknown" }),
      },
    });

    return [{ name, type }];
  }

  const isSourceRef =
    context.resolver.sources.get(concatStringNodes(firstArg.node.ColumnRef?.fields)) !== undefined;

  const type = resolveType({
    context,
    nullable: !context.nonNullableColumns.has(name),
    type: {
      kind: "array",
      value:
        isSourceRef || firstArg.described.length > 1
          ? {
              kind: "object",
              value: firstArg.described.map((x) => [x.name, x.type]),
            }
          : normalizeLiteralUnion(firstArg.described[0].type),
    },
  });

  return [{ name, type }];
}

function getDescribedJsonAggFunCall({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.FuncCall>): ASTDescribedColumn[] {
  const name = alias ?? concatStringNodes(node.funcname);

  if (node.args === undefined || !isSingleCell(node.args)) {
    return [];
  }

  const argNode = node.args[0];

  const cellType = getDescribedNode({ alias: undefined, node: argNode, context });

  if (cellType.length === 0) {
    return [];
  }

  const isSourceRef =
    context.resolver.sources.get(concatStringNodes(argNode.ColumnRef?.fields)) !== undefined;

  const type = resolveType({
    context,
    nullable: !context.nonNullableColumns.has(name),
    type: {
      kind: "array",
      value:
        isSourceRef || cellType.length > 1
          ? {
              kind: "object",
              value: cellType.map((x) => [x.name, x.type]),
            }
          : cellType[0].type,
    },
  });

  return [{ name, type }];
}

function getDescribedJsonBuildObjectFunCall({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.FuncCall>): ASTDescribedColumn[] {
  const functionName = node.funcname.at(-1)?.String?.sval ?? "";
  const name = alias ?? functionName;

  const unknownDescribedColumn: ASTDescribedColumn = {
    name: name,
    type: context.toTypeScriptType({ name: "unknown" }),
  };

  if (node.args === undefined) {
    return [unknownDescribedColumn];
  }

  const describedColumn: ASTDescribedColumnType = { kind: "object", value: [] };

  for (const [idx, arg] of node.args.entries()) {
    if (idx % 2 === 1) {
      continue;
    }

    const valueNode = node.args.at(idx + 1);

    if (valueNode === undefined) {
      throw new Error(normalizeIndent`
          argument list must have even number of elements
          Hint: The arguments of ${functionName}() must consist of alternating keys and values.
        `);
    }

    const alias = arg.A_Const?.sval?.sval;
    const type = fmap(node.args[idx + 1], (node) => {
      return getDescribedNode({ alias, node, context }).at(0)?.type ?? null;
    });

    if (alias === undefined || type === null) {
      return [unknownDescribedColumn];
    }

    const transformedKey = toCase(alias, context.fieldTransform);
    describedColumn.value.push([transformedKey, resolveType({ context, nullable: false, type })]);
  }

  return [
    {
      name: name,
      type: describedColumn,
    },
  ];
}

function findRangeSubselectByAlias(params: {
  fromClause: LibPgQueryAST.Node[] | undefined;
  alias: string;
}): LibPgQueryAST.RangeSubselect | undefined {
  for (const node of params.fromClause ?? []) {
    const found = findRangeSubselectByAliasInFromNode(node, params.alias);

    if (found !== undefined) {
      return found;
    }
  }

  return undefined;
}

function findRangeSubselectByAliasInFromNode(
  node: LibPgQueryAST.Node | undefined,
  alias: string,
): LibPgQueryAST.RangeSubselect | undefined {
  if (node === undefined) {
    return undefined;
  }

  if (node.RangeSubselect?.alias?.aliasname === alias) {
    return node.RangeSubselect;
  }

  if (node.JoinExpr !== undefined) {
    return (
      findRangeSubselectByAliasInFromNode(node.JoinExpr.larg, alias) ??
      findRangeSubselectByAliasInFromNode(node.JoinExpr.rarg, alias)
    );
  }

  return undefined;
}

function getColumnRefOrigins({
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.ColumnRef>): LibPgQueryAST.Node[] | undefined {
  if (isColumnTableStarRef(node.fields)) {
    const source = node.fields[0].String.sval;
    return (
      findCteTargetList(context.select, source) ?? findSubselectTargetList(context.select, source)
    );
  }

  if (isColumnTableColumnRef(node.fields)) {
    const source = node.fields[0].String.sval;
    const column = node.fields[1].String.sval;
    const isTargetColumn = (x: LibPgQueryAST.Node) => resTargetMatchesColumn(x.ResTarget, column);
    const origin =
      findCteTargetList(context.select, source)?.find(isTargetColumn) ??
      findSubselectTargetList(context.select, source)?.find(isTargetColumn);

    if (!origin) return undefined;

    return [origin];
  }
}

function findCteTargetList(
  select: LibPgQueryAST.SelectStmt,
  cteName: string,
): LibPgQueryAST.Node[] | undefined {
  return select.withClause?.ctes.find((cte) => cte.CommonTableExpr?.ctename === cteName)
    ?.CommonTableExpr?.ctequery?.SelectStmt?.targetList;
}

function findSubselectTargetList(
  select: LibPgQueryAST.SelectStmt,
  alias: string,
): LibPgQueryAST.Node[] | undefined {
  return findRangeSubselectByAlias({ fromClause: select.fromClause, alias })?.subquery?.SelectStmt
    ?.targetList;
}

function resTargetMatchesColumn(
  target: LibPgQueryAST.ResTarget | undefined,
  column: string,
): boolean {
  if (target === undefined) {
    return false;
  }

  const outputName = getAliasOrColumnRefName(target);
  return outputName !== undefined && outputName === column;
}

function getAliasOrColumnRefName(target: LibPgQueryAST.ResTarget): string | undefined {
  const name = getOutputColumnKey(target.name, target.val);
  return name === "?column?" ? undefined : name;
}

function getContextForColumnRef(
  context: ASTDescriptionContext,
  node: LibPgQueryAST.ColumnRef,
): ASTDescriptionContext {
  if (isColumnTableColumnRef(node.fields) || isColumnTableStarRef(node.fields)) {
    const sourceName = node.fields[0].String.sval;
    const source = context.resolver.sources.get(sourceName);

    if (source?.kind === "cte") {
      const select = context.select.withClause?.ctes.find(
        (cte) => cte.CommonTableExpr?.ctename === sourceName,
      )?.CommonTableExpr?.ctequery?.SelectStmt;

      return {
        ...context,
        resolver: source.sources,
        select: select ?? context.select,
      };
    }

    if (source?.kind === "subselect") {
      const select = findRangeSubselectByAlias({
        fromClause: context.select.fromClause,
        alias: sourceName,
      })?.subquery?.SelectStmt;

      return {
        ...context,
        resolver: source.sources,
        select: select ?? context.select,
      };
    }
  }

  return context;
}

function isNullableSubselectColumnRef(
  context: ASTDescriptionContext,
  node: LibPgQueryAST.ColumnRef,
): boolean {
  if (!isColumnTableColumnRef(node.fields) && !isColumnTableStarRef(node.fields)) {
    return false;
  }

  const sourceName = node.fields[0].String.sval;

  return (
    context.resolver.sources.get(sourceName)?.kind === "subselect" &&
    isRelationNullableDueToJoin(context.relations, sourceName)
  );
}

function getDescribedColumnRef({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.ColumnRef>): ASTDescribedColumn[] {
  const definitionNodes = getColumnRefOrigins({ alias, context, node });

  if (definitionNodes) {
    const defContext = getContextForColumnRef(context, node);
    const columns = definitionNodes.flatMap((definitionNode) =>
      getDescribedNode({ alias, node: definitionNode, context: defContext }),
    );

    if (isNullableSubselectColumnRef(context, node)) {
      return columns.map((col) => ({
        ...col,
        type: resolveType({ context, nullable: true, type: col.type }),
      }));
    }

    return columns;
  }

  const fromSchema = getDescribedColumnRefFromSchema({ alias, context, node });

  if (fromSchema.length > 0) {
    return fromSchema;
  }

  return getDescribedColumnRefFromSelectSources({ alias, context, node });
}

function getDescribedColumnRefFromSchema({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.ColumnRef>): ASTDescribedColumn[] {
  if (isColumnStarRef(node.fields)) {
    return getDescribedColumnByResolvedColumns({
      alias: alias,
      context: context,
      resolved: context.resolver.getAllResolvedColumns().map((x) => x.column),
    });
  }

  if (isColumnTableStarRef(node.fields)) {
    return getDescribedColumnByResolvedColumns({
      alias: alias,
      context: context,
      resolved: context.resolver.getResolvedColumnsInTable(node.fields[0].String.sval),
    });
  }

  if (isColumnUnknownRef(node.fields)) {
    const resolved = context.resolver.getColumnsByTargetField({
      kind: "unknown",
      field: node.fields[0].String.sval,
    });

    return getDescribedColumnByResolvedColumns({
      alias: alias,
      context: context,
      resolved: resolved ?? [],
    });
  }

  if (isColumnTableColumnRef(node.fields)) {
    const resolved = context.resolver.getNestedResolvedTargetField({
      kind: "column",
      table: node.fields[0].String.sval,
      column: node.fields[1].String.sval,
    });

    return getDescribedColumnByResolvedColumns({
      alias: alias,
      context: context,
      resolved: fmap(resolved, (x) => [x]) ?? [],
    });
  }

  return [];
}

function getDescribedColumnRefFromSelectSources({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.ColumnRef>): ASTDescribedColumn[] {
  if (!isColumnUnknownRef(node.fields)) {
    return [];
  }

  const columnName = node.fields[0].String.sval;

  const getSelectsFromNode = (node: LibPgQueryAST.Node | undefined): LibPgQueryAST.SelectStmt[] => {
    if (node?.RangeSubselect?.subquery?.SelectStmt !== undefined) {
      return [node.RangeSubselect.subquery.SelectStmt];
    }

    if (node?.RangeVar !== undefined) {
      const select = context.cteSelects?.get(node.RangeVar.relname);
      return select ? [select] : [];
    }

    if (node?.JoinExpr !== undefined) {
      return [...getSelectsFromNode(node.JoinExpr.larg), ...getSelectsFromNode(node.JoinExpr.rarg)];
    }

    return [];
  };

  const selects = (context.select.fromClause ?? []).flatMap((node) => getSelectsFromNode(node));

  return selects.flatMap((select) =>
    getDescribedColumnsFromSelect({ context, select })
      .filter((column) => column.name === columnName)
      .map((column) => ({
        name: alias ?? column.name,
        type: column.type,
      })),
  );
}

function getDescribedColumnsFromSelect(params: {
  context: ASTDescriptionContext;
  select: LibPgQueryAST.SelectStmt;
}): ASTDescribedColumn[] {
  const subParsed: LibPgQueryAST.ParseResult = {
    version: 0,
    stmts: [{ stmt: { SelectStmt: params.select }, stmtLocation: 0, stmtLen: 0 }],
  };

  const subDescription = getASTDescription({
    parsed: subParsed,
    typesMap: params.context.typesMap,
    typeExprMap: params.context.typeExprMap,
    overridenColumnTypesMap: params.context.overridenColumnTypesMap,
    pgColsBySchemaAndTableName: params.context.pgColsBySchemaAndTableName,
    pgViewsBySchemaAndName: params.context.pgViewsBySchemaAndName,
    pgTypes: params.context.pgTypes,
    pgEnums: params.context.pgEnums,
    pgFns: params.context.pgFns,
    pgAggregateNames: params.context.pgAggregateNames,
    fieldTransform: params.context.fieldTransform,
    prevSources: params.context.resolver.sources,
    cteSelects: params.context.cteSelects,
  });

  return Array.from(subDescription.map.values()).filter(
    (column): column is ASTDescribedColumn => column !== undefined,
  );
}

function getDescribedColumnByResolvedColumns(params: {
  alias: string | undefined;
  resolved: ResolvedColumn[];
  context: ASTDescriptionContext;
}) {
  return params.resolved.map(({ column, isNotNull }) => {
    const getType = (): ASTDescribedColumnType => {
      const overridenType = params.context.overridenColumnTypesMap
        .get(column.tableName)
        ?.get(column.colName);

      if (overridenType !== undefined) {
        return {
          kind: "type",
          value: overridenType,
          type: params.context.pgTypes.get(column.colTypeOid)?.name ?? "unknown",
        };
      }

      return params.context.toTypeScriptType({
        oid: column.colTypeOid,
        baseOid: column.colBaseTypeOid,
      });
    };

    return {
      name: params.alias ?? column.colName,
      type: resolveType({
        context: params.context,
        nullable: !isNotNull,
        type: getType(),
      }),
    };
  });
}

function getDescribedAConst({
  alias,
  context,
  node,
}: GetDescribedParamsOf<LibPgQueryAST.AConst>): ASTDescribedColumn[] {
  const type = ((): ASTDescribedColumnType => {
    switch (true) {
      case node.boolval !== undefined:
        return {
          kind: "literal",
          value: node.boolval.boolval ? "true" : "false",
          base: context.toTypeScriptType({ name: "bool" }),
        };
      case node.bsval !== undefined:
        return context.toTypeScriptType({ name: "bytea" });
      case node.fval !== undefined:
        return {
          kind: "literal",
          value: node.fval.toString(),
          base: context.toTypeScriptType({ name: "float8" }),
        };
      case node.isnull !== undefined:
        return context.toTypeScriptType({ name: "null" });
      case node.ival !== undefined:
        return {
          kind: "literal",
          value: (node.ival.ival ?? 0).toString(),
          base: context.toTypeScriptType({ name: "int4" }),
        };
      case node.sval !== undefined:
        return {
          kind: "literal",
          value: `'${escapeStringLiteral(node.sval.sval)}'`,
          base: context.toTypeScriptType({ name: "text" }),
        };
      default:
        return context.toTypeScriptType({ name: "unknown" });
    }
  })();

  return [
    {
      name: alias ?? "?column?",
      type: resolveType({ context, nullable: node.isnull === true, type }),
    },
  ];
}

function asNonNullableType(type: ASTDescribedColumnType): ASTDescribedColumnType {
  switch (type.kind) {
    case "object":
    case "array":
    case "literal":
      return type;
    case "union": {
      const filtered = type.value.filter(
        (described) => described.kind !== "type" || described.value !== "null",
      );

      if (filtered.length === 0) {
        return { kind: "type", value: "unknown", type: "unknown" };
      }

      if (filtered.length === 1) {
        return filtered[0];
      }

      return normalizeLiteralUnion({ kind: "union", value: filtered });
    }
    case "type":
      return type.value === "null" ? { kind: "type", value: "unknown", type: "unknown" } : type;
  }
}

function isDescribedColumnNullable(type: ASTDescribedColumnType): boolean {
  return type.kind === "union" && type.value.some((x) => x.kind === "type" && x.value === "null");
}

function resolveType(params: {
  type: ASTDescribedColumnType;
  nullable: boolean;
  context: ASTDescriptionContext;
}): ASTDescribedColumnType {
  if (params.nullable && params.type.value !== "null") {
    return {
      kind: "union",
      value: [params.type, params.context.toTypeScriptType({ name: "null" })],
    };
  }

  return params.type;
}

function concatStringNodes(nodes: LibPgQueryAST.Node[] | undefined): string {
  return (
    nodes
      ?.map((x) => x.String?.sval)
      .filter(Boolean)
      .join(".") ?? ""
  );
}

function isBooleanAExprOperator(operator: string): boolean {
  return booleanAExprOperators.has(operator);
}

function hasColumnReference(node: LibPgQueryAST.Node | undefined): boolean {
  if (node === undefined) {
    return false;
  }

  if (node.ColumnRef !== undefined) {
    return true;
  }

  if (node.A_Const !== undefined) {
    return false;
  }

  if (node.TypeCast !== undefined) {
    return hasColumnReference(node.TypeCast.arg);
  }

  if (node.A_Expr !== undefined) {
    return hasColumnReference(node.A_Expr.lexpr) || hasColumnReference(node.A_Expr.rexpr);
  }

  if (node.BoolExpr !== undefined) {
    return (node.BoolExpr.args ?? []).some(hasColumnReference);
  }

  if (node.FuncCall !== undefined) {
    return (node.FuncCall.args ?? []).some(hasColumnReference);
  }

  if (node.CoalesceExpr !== undefined) {
    return node.CoalesceExpr.args.some(hasColumnReference);
  }

  if (node.MinMaxExpr !== undefined) {
    return node.MinMaxExpr.args.some(hasColumnReference);
  }

  if (node.CaseExpr !== undefined) {
    if (node.CaseExpr.arg && hasColumnReference(node.CaseExpr.arg)) {
      return true;
    }

    if (node.CaseExpr.defresult && hasColumnReference(node.CaseExpr.defresult)) {
      return true;
    }

    return node.CaseExpr.args.some((caseWhen) => {
      if (caseWhen.CaseWhen === undefined) {
        return false;
      }

      return (
        hasColumnReference(caseWhen.CaseWhen.expr) || hasColumnReference(caseWhen.CaseWhen.result)
      );
    });
  }

  if (node.A_ArrayExpr !== undefined) {
    return (node.A_ArrayExpr.elements ?? []).some(hasColumnReference);
  }

  if (node.SubLink !== undefined) {
    return true;
  }

  return false;
}

type GetDescribedParamsOf<T> = {
  alias: string | undefined;
  node: T;
  context: ASTDescriptionContext;
};

function normalizeLiteralUnion(type: ASTDescribedColumnType): ASTDescribedColumnType {
  if (type.kind !== "union") {
    return type;
  }

  const hasLiteral = type.value.some((value) => value.kind === "literal");

  if (!hasLiteral) {
    return type;
  }

  return mergeDescribedColumnTypes(type.value.map(getBaseType));
}
