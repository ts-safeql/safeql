import { ast } from "./ast";
import {
  isArrayType,
  type CatalogSnapshotAccessor,
  type CatalogType,
  type FunctionRow,
  type OperatorRow,
} from "./catalog";
import { isType, type ArgType } from "./scope";
import type { FuncCall, Node } from "@pgsql/types";
import type { Oid } from "./types";

type OverloadRow = FunctionRow | OperatorRow;

export interface Overload {
  readonly row: OverloadRow;
  readonly args: readonly Oid[];
}

interface OperatorCall {
  readonly names: readonly Node[] | undefined;
  readonly name: string;
  readonly types: readonly ArgType[];
}

interface ListCandidatesOptions {
  readonly overloads: readonly Overload[];
  readonly types: readonly ArgType[];
  readonly exactTypes: readonly ArgType[];
}

interface PseudoType {
  readonly family: "same" | "compatible";
  readonly holds: "element" | "array" | "range" | "multirange";
  readonly accepts: "any" | "array" | "scalar" | "enum" | "range" | "multirange";
}

interface PolymorphicBinding {
  readonly overload: Overload;
  readonly types: readonly ArgType[];
  readonly family: PseudoType["family"];
}

interface BoundType {
  readonly holds: PseudoType["holds"];
  readonly type: ArgType;
}

export class OverloadResolver {
  private readonly found = new Map<string, readonly Overload[]>();

  constructor(private readonly catalog: CatalogSnapshotAccessor) {}

  listOperators(call: OperatorCall): readonly Overload[] {
    const { names, name, types } = call;
    const key = toCallKey(["operator", ...ast.listNames(names), name], types);
    return this.findOrResolve(key, () => this.resolveOperators(call));
  }

  listFunctions(call: FuncCall, types: readonly ArgType[]): readonly Overload[] {
    const { funcname, func_variadic: takesArray = false } = call;
    const key = toCallKey(["function", takesArray, ...ast.listNames(funcname)], types);
    return this.findOrResolve(key, () => this.resolveFunctions(call, types));
  }

  private findOrResolve(key: string, resolve: () => readonly Overload[]): readonly Overload[] {
    const overloads = this.found.get(key) ?? resolve();
    this.found.set(key, overloads);
    return overloads;
  }

  private resolveOperators({ names, name, types }: OperatorCall): readonly Overload[] {
    const known = types.find(isType);
    const binary = types.length === 2;

    const overloads = this.listVisibleRows(names, this.catalog.findOperatorRows(name))
      .filter((row) => (row.leftType === 0) === !binary)
      .map((row) => ({ row, args: binary ? [row.leftType, row.rightType] : [row.rightType] }));

    const exactTypes = types.map((type) => {
      return binary && type === "unknown-literal" ? (known ?? type) : type;
    });

    return this.listCandidates({ overloads, types, exactTypes });
  }

  private resolveFunctions(call: FuncCall, types: readonly ArgType[]): readonly Overload[] {
    const overloads = this.listFunctionOverloads(call, types.length);
    return this.listCandidates({ overloads, types, exactTypes: types });
  }

  hasExactFunction(call: FuncCall, type: CatalogType): boolean {
    return this.listFunctionOverloads(call, 1).some(({ args }) => args.includes(type.oid));
  }

  private listFunctionOverloads(
    { funcname, func_variadic: takesArray }: FuncCall,
    count: number,
  ): readonly Overload[] {
    const rows = this.catalog
      .findFunctionRows(ast.listNames(funcname).at(-1) ?? "")
      .toSorted((a, b) => Number(a.variadicType !== 0) - Number(b.variadicType !== 0));

    return this.listVisibleRows(funcname, rows).flatMap((row) => {
      const declared = takesArray ? { ...row, variadicType: 0 } : row;
      const args = buildArgumentTypes(declared, count);
      return args.length === count ? [{ row, args }] : [];
    });
  }

  resolveResultType(candidates: readonly Overload[], types: readonly ArgType[]): ArgType {
    const [first = null, ...rest] = candidates.map((overload) => {
      return this.resolveOverloadResult(overload, types);
    });

    return rest.every((type) => type === first) ? first : null;
  }

  resolveFirstArgument(candidates: readonly Overload[], types: readonly ArgType[]): ArgType {
    const [first = null] = types;
    const given = first === "unknown-literal" ? types.find(isType) : first;
    const actual = given && this.catalog.findBaseType(given);

    const [only = null, ...others] = new Set(
      candidates.map(({ args: [arg] }) => this.catalog.findResultType(arg) ?? actual),
    );

    if (others.length === 0) {
      return only;
    }

    return isType(first) ? this.catalog.findBaseType(first) : null;
  }

  findCommonType(types: readonly ArgType[]): ArgType {
    const typed = types.filter((type) => type !== "unknown-literal");
    const known = typed.filter(isType);
    const [first = null] = known;

    if (known.length < typed.length) {
      return null;
    }

    if (types.every((type) => type === first)) {
      return first;
    }

    const bases = known.map((type) => this.catalog.findBaseType(type));
    return bases.find((type) => bases.every((other) => this.canReach(other, type.oid))) ?? null;
  }

  private listVisibleRows<Row extends OverloadRow>(
    names: readonly Node[] | undefined,
    rows: readonly Row[],
  ): readonly Row[] {
    const [schema] = ast.listNames(names).slice(0, -1);

    if (schema !== undefined) {
      return rows.filter((row) => row.schema === schema);
    }

    const visible = rows.filter((row) => this.catalog.isOnSearchPath(row));
    return visible.sort((a, b) => this.catalog.getPathRank(a) - this.catalog.getPathRank(b));
  }

  private listCandidates({
    overloads,
    types,
    exactTypes,
  }: ListCandidatesOptions): readonly Overload[] {
    const reachable = listDistinctCalls(overloads).filter((each) => this.canTake(each, types));
    const exact = exactTypes.every(isType) ? exactTypes : [];

    const [called] = [exact, exact.map((type) => this.catalog.findBaseType(type))].flatMap(
      (signature) => {
        return reachable.filter(({ args }) => {
          return signature.length > 0 && args.every((arg, i) => arg === signature[i].oid);
        });
      },
    );

    if (called !== undefined) {
      return [called];
    }

    return types.includes(null) ? reachable : this.listBestMatches(reachable, types);
  }

  private listBestMatches(
    reachable: readonly Overload[],
    types: readonly ArgType[],
  ): readonly Overload[] {
    const bases = types.map((type) => (isType(type) ? this.catalog.findBaseType(type) : null));

    const countExact = ({ args }: Overload) => {
      return bases.filter((base, index) => base?.oid === args[index]).length;
    };

    const countPreferred = ({ args }: Overload) => {
      return bases.filter((base, index) => {
        const arg = this.catalog.snapshot.types.get(args[index]);
        const preferred = arg?.preferred === true && arg.category === base?.category;
        return base !== null && (base.oid === arg?.oid || preferred);
      }).length;
    };

    const matched = filterHighest(filterHighest(reachable, countExact), countPreferred);
    const fitting = this.filterByLiterals(matched, types);
    return fitting.length > 1 ? this.filterByKnownType(fitting, types) : fitting;
  }

  private filterByLiterals(
    overloads: readonly Overload[],
    types: readonly ArgType[],
  ): readonly Overload[] {
    const matches = types.flatMap((type, index) => {
      return type === "unknown-literal" ? [this.listLiteralMatches(overloads, index)] : [];
    });

    const fitting = overloads.filter((overload) => {
      return matches.every((match) => match.includes(overload));
    });

    return fitting.length > 0 ? fitting : overloads;
  }

  private filterByKnownType(
    overloads: readonly Overload[],
    types: readonly ArgType[],
  ): readonly Overload[] {
    const bases = types.filter(isType).map((type) => this.catalog.findBaseType(type));
    const [known, ...others] = new Set(bases);

    if (known === undefined || others.length > 0) {
      return overloads;
    }

    const assumed = types.map(() => known);
    const fitting = overloads.filter((overload) => this.canTake(overload, assumed));
    return fitting.length === 1 ? fitting : overloads;
  }

  private listLiteralMatches(overloads: readonly Overload[], index: number): readonly Overload[] {
    const listed = overloads.map((overload) => {
      return { overload, arg: this.catalog.snapshot.types.get(overload.args[index]) };
    });

    const categories = new Set(listed.map(({ arg }) => arg?.category));
    const [only] = categories;
    const category = categories.has("S") ? "S" : only;

    if (category !== "S" && categories.size > 1) {
      return [];
    }

    const fitting = listed.filter(({ arg }) => arg?.category === category);
    const preferred = fitting.filter(({ arg }) => arg?.preferred);
    return (preferred.length > 0 ? preferred : fitting).map(({ overload }) => overload);
  }

  private canTake(overload: Overload, types: readonly ArgType[]): boolean {
    return (
      overload.args.every((arg, index) => this.canReach(types[index] ?? null, arg)) &&
      FAMILIES.every((family) => this.canShareElement({ overload, types, family }))
    );
  }

  private canShareElement(binding: PolymorphicBinding): boolean {
    const elements = this.listElements(binding);

    return (
      !elements.some(isType) || elements.includes(null) || this.findSharedElement(binding) !== null
    );
  }

  private canReach(given: ArgType, target: Oid): boolean {
    const source = isType(given) ? this.catalog.findBaseType(given) : null;
    const type = this.catalog.snapshot.types.get(target);

    if (source === null || type === undefined || source.oid === target) {
      return true;
    }

    switch (type.kind) {
      case "pseudo":
        return canPseudoTake(PSEUDO_TYPES[type.name], source);
      case "domain":
        return this.canReach(source, type.domainBase);
      case "composite":
        return source.name === "record" || this.canCastImplicitly(source, type);
      case "base":
      case "enum":
      case "range":
      case "multirange":
        return this.canCastImplicitly(source, type);
    }
  }

  private canCastImplicitly(source: CatalogType, target: CatalogType): boolean {
    const element = this.catalog.findElementType(source);

    const implicit = this.catalog.findCastRows(source.oid).some((cast) => {
      return (
        cast.sourceType === source.oid && cast.targetType === target.oid && cast.context === "i"
      );
    });

    const arrays = isArrayType(source) && isArrayType(target);
    return implicit || (arrays && this.canReach(element, target.element));
  }

  private resolveOverloadResult(overload: Overload, types: readonly ArgType[]): ArgType {
    const result = this.findPseudoType(overload.row.resultType);

    if (result === undefined) {
      return this.catalog.findResultType(overload.row.resultType);
    }

    const binding = { overload, types, family: result.family };
    const element = this.findSharedElement(binding);

    switch (result.holds) {
      case "element":
        return element;
      case "array":
        return isType(element) ? this.catalog.findArrayType(element.oid) : null;
      case "range":
      case "multirange":
        return this.findBoundType(binding, result.holds);
    }
  }

  private findBoundType(binding: PolymorphicBinding, kind: PseudoType["holds"]): ArgType {
    const bound = this.listBoundTypes(binding).filter(({ holds }) => holds === kind);
    return bound.map(({ type }) => type).find(isType) ?? null;
  }

  private findSharedElement(binding: PolymorphicBinding): ArgType {
    const elements = this.listElements(binding);
    const [first = null, ...rest] = elements.filter((type) => type !== "unknown-literal");

    switch (binding.family) {
      case "same":
        return rest.every((type) => type === first) ? first : null;
      case "compatible":
        return this.findCommonType(elements);
    }
  }

  private listElements(binding: PolymorphicBinding): readonly ArgType[] {
    return this.listBoundTypes(binding).map(({ holds, type }) => {
      return holds === "element" || !isType(type) ? type : this.catalog.findElementType(type);
    });
  }

  private listBoundTypes({ overload, types, family }: PolymorphicBinding): readonly BoundType[] {
    return overload.args.flatMap((arg, index) => {
      const pseudo = this.findPseudoType(arg);
      const type = types[index] ?? null;

      if (pseudo?.family !== family) {
        return [];
      }

      const bound = pseudo.holds !== "element" && isType(type);
      return [{ holds: pseudo.holds, type: bound ? this.catalog.findBaseType(type) : type }];
    });
  }

  private findPseudoType(oid: Oid): PseudoType | undefined {
    return PSEUDO_TYPES[this.catalog.snapshot.types.get(oid)?.name ?? ""];
  }
}

const RESOLVERS = new WeakMap<CatalogSnapshotAccessor, OverloadResolver>();

export function toOverloadResolver(catalog: CatalogSnapshotAccessor): OverloadResolver {
  const known = RESOLVERS.get(catalog) ?? new OverloadResolver(catalog);
  RESOLVERS.set(catalog, known);
  return known;
}

const FAMILIES = ["same", "compatible"] as const;

const PSEUDO_TYPES: Readonly<Record<string, PseudoType | undefined>> = {
  anyelement: { family: "same", holds: "element", accepts: "any" },
  anycompatible: { family: "compatible", holds: "element", accepts: "any" },
  anyenum: { family: "same", holds: "element", accepts: "enum" },
  anynonarray: { family: "same", holds: "element", accepts: "scalar" },
  anycompatiblenonarray: { family: "compatible", holds: "element", accepts: "scalar" },
  anyarray: { family: "same", holds: "array", accepts: "array" },
  anycompatiblearray: { family: "compatible", holds: "array", accepts: "array" },
  anyrange: { family: "same", holds: "range", accepts: "range" },
  anycompatiblerange: { family: "compatible", holds: "range", accepts: "range" },
  anymultirange: { family: "same", holds: "multirange", accepts: "multirange" },
  anycompatiblemultirange: { family: "compatible", holds: "multirange", accepts: "multirange" },
};

function canPseudoTake(pseudo: PseudoType | undefined, type: CatalogType): boolean {
  switch (pseudo?.accepts) {
    case "array":
      return isArrayType(type);
    case "scalar":
      return !isArrayType(type);
    case "enum":
    case "range":
    case "multirange":
      return type.kind === pseudo?.accepts;
    case "any":
    case undefined:
      return true;
  }
}

function buildArgumentTypes(row: FunctionRow, count: number): readonly Oid[] {
  const { argTypes, variadicType, defaultCount } = row;

  if (variadicType === 0 || count < argTypes.length) {
    return count >= argTypes.length - defaultCount ? argTypes.slice(0, count) : argTypes;
  }

  const fixed = argTypes.slice(0, -1);
  const extra = count - fixed.length;
  return [...fixed, ...Array.from({ length: extra }, () => variadicType)];
}

function listDistinctCalls(overloads: readonly Overload[]): readonly Overload[] {
  const calls = new Map(overloads.toReversed().map((each) => [each.args.join(), each]));
  return overloads.filter((each) => calls.get(each.args.join()) === each);
}

function filterHighest(
  overloads: readonly Overload[],
  count: (overload: Overload) => number,
): readonly Overload[] {
  const counts = overloads.map(count);
  const highest = Math.max(...counts);
  return overloads.filter((_, index) => counts[index] === highest);
}

function toCallKey(name: readonly unknown[], types: readonly ArgType[]): string {
  return JSON.stringify([name, types.map((type) => (isType(type) ? type.oid : type))]);
}
