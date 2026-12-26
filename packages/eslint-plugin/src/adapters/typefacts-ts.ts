import { quoteStringLiteral, type TsType, type TypeScriptNullable } from "@ts-safeql/engine";
import { PluginContextBuilder, typescript as TS } from "@ts-safeql/plugin-utils";
import { defaultTypeMapping, doesMatchPattern, normalizeIndent } from "@ts-safeql/shared";
import type { ParserServicesWithTypeInformation, TSESTree } from "@typescript-eslint/utils";
import type * as ts from "typescript";
import type { RuleOptionConnection, TypeOverride } from "../rules/RuleOptions";
import { buildNamedType, buildOpaqueType } from "./annotation-ts";

export type ParameterStrategy = Readonly<
  | { kind: "cast"; cast: string }
  | { kind: "literal"; value: string; cast: string }
  | { kind: "one-of"; values: readonly string[]; isList: boolean; cast: string }
>;

export type ParameterFacts = Readonly<{
  nullable: TypeScriptNullable;
  source?: string;
}>;

export type Parameter = ParameterFacts &
  Readonly<{
    strategy: ParameterStrategy | null;
    /** Set when the driver sends even a constant as a placeholder. */
    isBound?: boolean;
  }>;

type TypeOverrides = NonNullable<RuleOptionConnection["overrides"]>["types"];

export type SourceNodeRef = Readonly<{ file: string; start: number; end: number }>;

interface TsTypeFactsResolverParams {
  services: ParserServicesWithTypeInformation;
  overrides: TypeOverrides;
}

type TypeArgument = readonly [parameter: ts.Type, value: ts.Type];

interface AnnotationContext {
  anchor: ts.TypeNode;
  reserved: ReadonlySet<string>;
  types: Map<ts.Type, TsType | null>;
  typeArguments: ReadonlyMap<ts.Type, ts.Type>;
  depth: number;
}

interface ResolveParameterOptions {
  readonly isPresent: boolean;
}

export class TsTypeFactsResolver {
  readonly contexts: PluginContextBuilder;
  private readonly services: ParserServicesWithTypeInformation;
  private readonly checker: ts.TypeChecker;
  private readonly flags: typeof ts.TypeFlags;
  private readonly symbolFlags = TS.SymbolFlags;
  private readonly isStrict: boolean;
  private readonly nodes = new WeakMap<SourceNodeRef, TSESTree.Node>();
  private readonly castOverrides: [string, TypeOverride][];
  private readonly flagCasts: Map<ts.TypeFlags, string>;
  private readonly flagAnnotations: Map<ts.TypeFlags, string>;

  constructor({ services, overrides }: TsTypeFactsResolverParams) {
    const compilerOptions = services.program.getCompilerOptions();
    const F = TS.TypeFlags;

    this.services = services;
    this.contexts = new PluginContextBuilder(services);
    this.checker = services.program.getTypeChecker();
    this.flags = F;
    this.isStrict = compilerOptions.strictNullChecks ?? compilerOptions.strict ?? false;

    this.castOverrides = Object.entries({ ...defaultTypeMapping, ...overrides }).filter(
      ([name]) => name !== "enum[]",
    );

    this.flagCasts = new Map([
      ...[F.String, F.StringLiteral].map((flag) => [flag, "text"] as const),
      ...[F.Number, F.NumberLiteral].map((flag) => [flag, "int"] as const),
      ...[F.Boolean, F.BooleanLiteral].map((flag) => [flag, "boolean"] as const),
      ...[F.BigInt, F.BigIntLiteral].map((flag) => [flag, "bigint"] as const),
    ]);

    this.flagAnnotations = new Map(
      ANNOTATION_FLAG_NAMES.map((name) => [F[name], name.toLowerCase()]),
    );

    this.flagAnnotations.set(F.ESSymbol, "symbol");
    this.flagAnnotations.set(F.NonPrimitive, "object");
  }

  createRef(node: TSESTree.Node): SourceNodeRef {
    const [start, end] = node.range;

    const ref = {
      file: this.contexts.types.getTsNode(node).getSourceFile().fileName,
      start,
      end,
    };

    this.nodes.set(ref, node);
    return ref;
  }

  resolveParameter(
    ref: SourceNodeRef,
    { isPresent }: ResolveParameterOptions,
  ): Parameter | { readonly error: string } {
    const node = this.resolveTsNode(ref);

    return this.buildParameter(ref, () => {
      return isPresent ? this.resolvePresentStrategy(node) : this.resolveWrittenStrategy(node);
    });
  }

  resolveDriverParameter(ref: SourceNodeRef): Parameter | { readonly error: string } {
    const type = this.checker.getTypeAtLocation(this.resolveTsNode(ref));
    const members = type.isUnion() ? type.types : [type];
    const typed = members.filter((member) => !this.isUndefinedOrEmptyList(member));

    const parameter = this.buildParameter(ref, () => {
      return typed.length === members.length
        ? this.resolveStrategy(type)
        : this.resolveUnionStrategy(typed);
    });

    const cast = "error" in parameter ? this.findObjectCast(typed) : undefined;

    return cast === undefined
      ? { ...parameter, isBound: true }
      : { strategy: { kind: "cast", cast }, ...this.resolveFacts(ref) };
  }

  resolveFacts(ref: SourceNodeRef): ParameterFacts {
    const node = this.resolveTsNode(ref);
    const nullable = this.resolveNullability(this.checker.getTypeAtLocation(node));
    return { nullable, source: node.getText() };
  }

  resolveReplaceableFacts(ref: SourceNodeRef): ParameterFacts {
    const { nullable, source } = this.resolveFacts(ref);
    const type = this.checker.getTypeAtLocation(this.resolveTsNode(ref));
    const isKnown = nullable === "yes" && !this.canBeUndefined(type);
    return { nullable: isKnown ? "yes" : "unknown", source };
  }

  resolveAnnotation(ref: SourceNodeRef, reserved: ReadonlySet<string>): TsType | null {
    const node = this.resolveTsNode(ref);

    if (!TS.isTypeNode(node)) {
      return null;
    }

    const type = this.checker.getTypeFromTypeNode(node);

    return this.readAnnotation(type, {
      anchor: node,
      reserved,
      types: new Map(),
      typeArguments: new Map(),
      depth: 0,
    });
  }

  findTypeName(ref: SourceNodeRef): string | undefined {
    return this.checker.getTypeAtLocation(this.resolveTsNode(ref)).getSymbol()?.getName();
  }

  canCalleeTakeTypeArgument(ref: SourceNodeRef): boolean {
    const call = this.resolveTsNode(ref);

    const signatures = TS.isCallExpression(call)
      ? this.checker.getTypeAtLocation(call.expression).getCallSignatures()
      : [];

    return signatures.some((signature) => (signature.getTypeParameters()?.length ?? 0) > 0);
  }

  isAlwaysObject(node: TSESTree.Node): boolean {
    const type = this.checker.getTypeAtLocation(this.contexts.types.getTsNode(node));
    const members = type.isUnion() ? type.types : [type];
    const hasEveryMember = this.isStrict || node.type === "TaggedTemplateExpression";
    return hasEveryMember && members.every((member) => member.flags & this.flags.Object);
  }

  private buildParameter(
    ref: SourceNodeRef,
    resolveStrategy: () => ParameterStrategy | null,
  ): Parameter | { readonly error: string } {
    try {
      return { strategy: resolveStrategy(), ...this.resolveFacts(ref) };
    } catch (error) {
      if (error instanceof NoPgType) {
        return { error: error.message };
      }

      throw error;
    }
  }

  private resolveTsNode(ref: SourceNodeRef): ts.Node {
    const node = this.nodes.get(ref);

    if (node === undefined) {
      throw new Error(`${ref.file}:${ref.start} was not referenced here`);
    }

    return this.contexts.types.getTsNode(node);
  }

  private isReference(type: ts.Type): type is ts.TypeReference {
    return "objectFlags" in type && !!(Number(type.objectFlags) & TS.ObjectFlags.Reference);
  }

  private isArray(type: ts.Type): type is ts.TypeReference {
    return this.checker.isArrayType(type);
  }

  private isTuple(type: ts.Type): type is ts.TupleTypeReference {
    return this.checker.isTupleType(type);
  }

  private isUndefinedOrEmptyList(type: ts.Type): boolean {
    const { Undefined, Never } = this.flags;

    if (!this.isArray(type)) {
      return (type.flags & Undefined) !== 0;
    }

    const [element] = this.checker.getTypeArguments(type);
    return (element.flags & (Never | Undefined)) !== 0;
  }

  private findObjectCast(members: readonly ts.Type[]): string | undefined {
    const objects = members.filter((member) => !(member.flags & this.flags.Null));
    const casts = new Set(
      objects.map((member) => {
        return this.resolveStrategyOrNull(member)?.cast ?? this.findObjectMemberCast(member);
      }),
    );
    const [cast] = casts;
    return casts.size === 1 ? cast : undefined;
  }

  private findObjectMemberCast(type: ts.Type): string | undefined {
    if (this.isArray(type)) {
      const [elementType] = this.checker.getTypeArguments(type);
      const elements = elementType.isUnion() ? elementType.types : [elementType];
      const element = this.findObjectCast(elements);
      return element === undefined ? undefined : `${element}[]`;
    }

    if (BYTE_TYPES.has(type.getSymbol()?.getName() ?? "")) {
      return "bytea";
    }

    const { Object, NonPrimitive, Intersection } = this.flags;
    const isObject = (type.flags & (Object | NonPrimitive | Intersection)) !== 0;
    const isCallable = type.getCallSignatures().length > 0;
    const isPromise = type.getProperty("then") !== undefined;
    return isObject && !this.isTuple(type) && !isCallable && !isPromise ? "jsonb" : undefined;
  }

  private findOverrideCast(typeText: string): string | undefined {
    const [cast] =
      this.castOverrides.find(([, value]) => {
        return doesMatchPattern({
          pattern: typeof value === "string" ? value : value.parameter,
          text: typeText,
        });
      }) ?? [];

    return cast;
  }

  private resolveUnionStrategy(types: readonly ts.Type[]): ParameterStrategy | null {
    const nonNull = types.filter((type) => !(type.flags & this.flags.Null));

    if (nonNull.length === 0) {
      return null;
    }

    const strategies = nonNull
      .map((type) => this.resolveStrategy(type))
      .filter((strategy) => strategy !== null);

    if (strategies.length > 0) {
      return mergeStrategies(strategies, "Union types must result in the same PostgreSQL type");
    }

    const members = nonNull.map((type) => this.checker.typeToString(type)).join(", ");
    throw new NoPgType(`No PostgreSQL type could be inferred for the union members: ${members}`);
  }

  private resolveIntersectionStrategy(types: readonly ts.Type[]): ParameterStrategy {
    const strategies = types
      .map((type) => this.resolveStrategyOrNull(type))
      .filter((strategy) => strategy !== null);

    if (strategies.length === 1) {
      const [strategy] = strategies;
      return strategy;
    }

    if (strategies.length > 1) {
      return mergeStrategies(
        strategies,
        "Intersection types must result in the same PostgreSQL type",
      );
    }

    const members = types.map((type) => this.checker.typeToString(type)).join(" & ");
    throw new NoPgType(`No PostgreSQL type could be inferred for the intersection: ${members}`);
  }

  private resolveTupleStrategy(type: ts.TypeReference): ParameterStrategy {
    const elements = this.checker.getTypeArguments(type);

    if (elements.length === 0) {
      throw new NoPgType("Empty tuple types have no corresponding PostgreSQL type");
    }

    const strategies = elements
      .map((element) => this.resolveStrategy(element))
      .filter((strategy) => strategy !== null);

    if (strategies.length === 0) {
      throw new NoPgType("Unsupported tuple type (only null)");
    }

    const element = mergeStrategies(
      strategies,
      "Tuple types must result in the same PostgreSQL type",
    );

    return element.cast.endsWith("[]") ? element : buildListStrategy(element);
  }

  private resolveStrategyOrNull(type: ts.Type): ParameterStrategy | null {
    try {
      return this.resolveStrategy(type);
    } catch {
      return null;
    }
  }

  private resolvePresentStrategy(node: ts.Node): ParameterStrategy | null {
    const type = this.checker.getNonNullableType(this.checker.getTypeAtLocation(node));
    return type.flags & this.flags.Never ? null : this.resolveStrategy(type);
  }

  private resolveWrittenStrategy(node: ts.Node): ParameterStrategy | null {
    return TS.isConditionalExpression(node)
      ? this.resolveConditionalStrategy(node)
      : this.resolveStrategy(this.checker.getTypeAtLocation(node));
  }

  private resolveStrategy(type: ts.Type): ParameterStrategy | null {
    const F = this.flags;

    if (type.flags & F.Null) {
      return null;
    }

    const typeText = this.checker.typeToString(type);
    const singular = typeText.replace(/\[\]$/, "");

    const buildCastStrategy = (name: string) => {
      return { kind: "cast", cast: typeText === singular ? name : `${name}[]` } as const;
    };

    const known = PRIMITIVE_CASTS.get(singular) ?? this.findOverrideCast(singular);

    if (known !== undefined) {
      return buildCastStrategy(known);
    }

    if (type.isIntersection()) {
      return this.resolveIntersectionStrategy(type.types);
    }

    const enumerated = resolveEnumStrategy(type);

    if (enumerated !== null) {
      return enumerated;
    }

    if (this.isArray(type)) {
      const [elementType] = this.checker.getTypeArguments(type);
      const element = this.resolveStrategy(elementType);
      return element === null ? null : buildListStrategy(element);
    }

    if (this.isTuple(type)) {
      return this.resolveTupleStrategy(type);
    }

    if (type.isStringLiteral()) {
      return { kind: "literal", value: type.value, cast: "text" };
    }

    if (type.isNumberLiteral()) {
      return { kind: "literal", value: `${type.value}`, cast: "int" };
    }

    if (type.flags & (F.TemplateLiteral | F.StringMapping)) {
      return buildCastStrategy("text");
    }

    if (type.isUnion()) {
      const member = this.resolveUnionStrategy(type.types);

      if (member === null) {
        throw new NoPgType("Unsupported union type (only null)");
      }

      return member;
    }

    const flagged = this.flagCasts.get(type.flags);

    if (flagged !== undefined) {
      return buildCastStrategy(flagged);
    }

    throw new NoPgType(formatUnmappedTypeMessage(typeText));
  }

  private resolveConditionalStrategy(node: ts.ConditionalExpression): ParameterStrategy | null {
    const [whenTrue, whenFalse] = [node.whenTrue, node.whenFalse].map((branch) => {
      return this.resolveStrategy(this.checker.getTypeAtLocation(branch));
    });

    if (whenTrue && whenFalse && whenTrue.cast !== whenFalse.cast) {
      const casts = `true = ${whenTrue.cast}, false = ${whenFalse.cast}`;
      throw new NoPgType(`Conditional expression must have the same type (${casts})`);
    }

    const strategies = [whenTrue, whenFalse].filter((strategy) => strategy !== null);

    return strategies.length === 0
      ? null
      : mergeStrategies(strategies, "Conditional expression must have the same type");
  }

  private resolveNullability(type: ts.Type): TypeScriptNullable {
    const F = this.flags;

    const found = (type.isUnion() ? type.types : [type]).map((member) => {
      if (member.flags & F.InstantiableNonPrimitive) {
        const constraint = this.checker.getBaseConstraintOfType(member);
        return constraint === undefined ? "unknown" : this.resolveNullability(constraint);
      }

      if (!this.isStrict || member.flags & (F.Any | F.Unknown)) {
        return "unknown";
      }

      return member.flags & (F.Null | F.Undefined) ? "yes" : "no";
    });

    return (["unknown", "yes"] as const).find((each) => found.includes(each)) ?? "no";
  }

  private canBeUndefined(type: ts.Type): boolean {
    const bound = this.checker.getBaseConstraintOfType(type) ?? type;
    const members = bound.isUnion() ? bound.types : [bound];
    return members.some((member) => member.flags & this.flags.Undefined);
  }

  private readAnnotation(type: ts.Type, context: AnnotationContext): TsType {
    const { flags, checker } = this;
    const primitive = this.flagAnnotations.get(type.flags);

    if (primitive !== undefined && (!(type.flags & flags.Any) || type === checker.getAnyType())) {
      return buildNamedType(primitive);
    }

    if (type.isStringLiteral()) {
      return buildNamedType(quoteStringLiteral(type.value));
    }

    if (type.flags & flags.Boolean) {
      return buildNamedType("boolean");
    }

    if (type.isLiteral() || type.flags & flags.BooleanLiteral) {
      return buildNamedType(checker.typeToString(type));
    }

    const { types, depth } = context;
    const isTooLarge = depth >= MAX_READ_DEPTH || types.size >= MAX_READ_TYPES;
    const name = this.findReservedName(type, context);

    if (name !== undefined) {
      return buildNamedType(name);
    }

    const cached = types.get(type);

    if (cached !== undefined || isTooLarge) {
      return cached ?? buildOpaqueType(checker.typeToString(type, context.anchor));
    }

    types.set(type, null);
    const typeArguments = new Map([...context.typeArguments, ...this.listTypeArguments(type)]);
    const result = this.readComposite(type, { ...context, typeArguments, depth: depth + 1 });
    types.set(type, result);
    return result;
  }

  private listTypeArguments(type: ts.Type): TypeArgument[] {
    if (this.isReference(type)) {
      return buildTypeArguments(type.target.typeParameters, this.checker.getTypeArguments(type));
    }

    const alias = type.aliasSymbol?.declarations?.find(TS.isTypeAliasDeclaration);
    const own = buildTypeArguments(this.listTypeParameters(alias), type.aliasTypeArguments);
    return [...own, ...this.listWrittenTypeArguments(alias?.type)];
  }

  /** Reads the arguments written in an alias that only names another one: `type Row = Generic<X>`. */
  private listWrittenTypeArguments(node: ts.TypeNode | undefined): TypeArgument[] {
    if (node === undefined || !TS.isTypeReferenceNode(node)) {
      return [];
    }

    const symbol = this.checker.getSymbolAtLocation(node.typeName);
    const isImported = symbol !== undefined && (symbol.flags & this.symbolFlags.Alias) !== 0;
    const target = isImported ? this.checker.getAliasedSymbol(symbol) : symbol;
    const alias = target?.declarations?.find(TS.isTypeAliasDeclaration);
    const values = node.typeArguments?.map((value) => this.checker.getTypeFromTypeNode(value));
    const own = buildTypeArguments(this.listTypeParameters(alias), values);
    return [...own, ...this.listWrittenTypeArguments(alias?.type)];
  }

  private listTypeParameters(alias: ts.TypeAliasDeclaration | undefined): ts.Type[] {
    return (alias?.typeParameters ?? []).map((node) => this.checker.getTypeAtLocation(node));
  }

  private findReservedName(type: ts.Type, { anchor, reserved }: AnnotationContext) {
    const name = type.aliasSymbol?.name ?? type.getSymbol()?.name;

    if (name === undefined) {
      return undefined;
    }

    if (reserved.has(name) || reserved.has(`${name}[]`)) {
      return name;
    }

    if (![...reserved].some((text) => text.startsWith(`${name}<`))) {
      return undefined;
    }

    const text = this.checker.typeToString(type, anchor, TS.TypeFormatFlags.NoTruncation);
    return reserved.has(text) || reserved.has(`${text}[]`) ? text : undefined;
  }

  private canListFields(type: ts.Type): boolean {
    if (this.isTuple(type) || this.isArray(type) || this.isLibraryType(type)) {
      return false;
    }

    return (type.flags & this.flags.Object) !== 0;
  }

  private isLibraryType(type: ts.Type): boolean {
    const symbol = type.getSymbol();
    const named = this.symbolFlags.Class | this.symbolFlags.Interface;

    if (symbol === undefined || !(symbol.flags & named)) {
      return false;
    }

    return (symbol.declarations ?? []).some((declaration) => {
      const source = declaration.getSourceFile();

      return (
        this.services.program.isSourceFileDefaultLibrary(source) ||
        (source.fileName.includes("/node_modules/") && symbol.valueDeclaration !== undefined)
      );
    });
  }

  private readComposite(type: ts.Type, context: AnnotationContext): TsType {
    const { checker } = this;
    const read = (member: ts.Type) => this.readAnnotation(member, context);

    if (type.isUnion()) {
      return { kind: "union", value: type.types.map(read) };
    }

    if (this.isArray(type)) {
      const [element] = checker.getTypeArguments(type);
      return { kind: "array", value: read(element) };
    }

    if (this.isTuple(type)) {
      return this.readTuple(type, context);
    }

    if (this.isLibraryType(type)) {
      return buildNamedType(type.symbol.name);
    }

    const parts = type.isIntersection() ? type.types : [type];

    const hasFields = parts.every((part) => {
      return this.canListFields(part) && this.findReservedName(part, context) === undefined;
    });

    if (!hasFields) {
      return this.getOpaqueType(type, context);
    }

    if (
      type.getCallSignatures().length ||
      type.getConstructSignatures().length ||
      checker.getIndexInfosOfType(type).length
    ) {
      return this.getOpaqueType(type, context);
    }

    const fields = getPublicFields(type.getProperties());

    if (fields.length === 0 && checker.typeToString(type) === "never") {
      return buildNamedType("never");
    }

    return { kind: "object", value: fields.map((field) => this.readProperty(field, context)) };
  }

  private readTuple(type: ts.TupleTypeReference, context: AnnotationContext): TsType {
    const { value } = this.getOpaqueType(type, context);
    const { elementFlags, readonly } = type.target;
    const isPlain = !readonly && elementFlags.every((flag) => flag === TS.ElementFlags.Required);

    if (!isPlain || context.reserved.has(value)) {
      return buildNamedType(value);
    }

    const elements = this.checker.getTypeArguments(type).map((element) => {
      return this.readAnnotation(element, context);
    });

    return { ...buildNamedType(value), elements };
  }

  private getOpaqueType(type: ts.Type, context: AnnotationContext) {
    const text = this.checker.typeToString(type, context.anchor, TS.TypeFormatFlags.NoTruncation);

    if (type.flags & (this.flags.TemplateLiteral | this.flags.StringMapping)) {
      return buildNamedType(text);
    }

    const [alias] = type.aliasSymbol?.declarations ?? [];

    return alias && TS.isTypeAliasDeclaration(alias) && !alias.typeParameters
      ? buildNamedType(alias.type.getText())
      : buildOpaqueType(text);
  }

  private readProperty(property: ts.Symbol, context: AnnotationContext) {
    const optional = !!(property.flags & this.symbolFlags.Optional);
    const type = this.checker.getTypeOfSymbolAtLocation(property, context.anchor);

    if (optional && !this.services.program.getCompilerOptions().exactOptionalPropertyTypes) {
      const declaration = property.declarations?.at(0);

      const node =
        declaration &&
        (TS.isPropertySignature(declaration) ||
          TS.isPropertyDeclaration(declaration) ||
          TS.isParameter(declaration))
          ? declaration.type
          : undefined;

      const declared = node && this.checker.getTypeFromTypeNode(node);

      if (declared && declared.flags & this.flags.Never && type.flags & this.flags.Undefined) {
        return [property.name, buildNamedType("never"), optional] as const;
      }

      const explicit = declared !== undefined && this.hasExplicitUndefined(declared, context);

      if (type.isUnion() && !explicit) {
        const members = type.types.filter((part) => !(part.flags & this.flags.Undefined));
        const value = members.map((part) => this.readAnnotation(part, context));
        return [property.name, { kind: "union", value }, optional] as const;
      }
    }

    return [property.name, this.readAnnotation(type, context), optional] as const;
  }

  private hasExplicitUndefined(declared: ts.Type, { typeArguments }: AnnotationContext): boolean {
    const parts = new Set([declared]);

    for (const part of parts) {
      const argument = typeArguments.get(part);
      const nested = part.isUnion() ? part.types : argument === undefined ? [] : [argument];
      nested.forEach((type) => parts.add(type));
    }

    return [...parts].some((part) => part.flags & this.flags.Undefined);
  }
}

function buildTypeArguments(
  parameters: readonly ts.Type[] | undefined,
  values: readonly ts.Type[] | undefined,
): TypeArgument[] {
  return (parameters ?? []).flatMap((parameter, index) => {
    const value = values?.at(index);
    return value === undefined ? [] : [[parameter, value] as const];
  });
}

function getPublicFields(properties: ts.Symbol[]) {
  const fields = properties.filter((property) => {
    const declaration = property.valueDeclaration;

    if (!declaration || TS.isPropertySignature(declaration)) {
      return true;
    }

    const modifiers = TS.getCombinedModifierFlags(declaration);

    return (
      !(modifiers & (TS.ModifierFlags.Private | TS.ModifierFlags.Protected)) &&
      !(TS.isPropertyDeclaration(declaration) && TS.isPrivateIdentifier(declaration.name))
    );
  });

  return fields.length
    ? fields
    : properties.filter(
        (field) => field.valueDeclaration && TS.isParameter(field.valueDeclaration),
      );
}

const MAX_READ_DEPTH = 100;
const MAX_READ_TYPES = 2000;

class NoPgType extends Error {}

const BYTE_TYPES = new Set(["Buffer", "Uint8Array"]);

const PRIMITIVES = { number: "int", string: "text", boolean: "boolean", bigint: "bigint" };
const PRIMITIVE_CASTS = new Map(Object.entries({ ...PRIMITIVES, any: "text", unknown: "text" }));

const ANNOTATION_FLAG_NAMES = [
  "String",
  "Number",
  "Boolean",
  "Null",
  "Undefined",
  "Any",
  "BigInt",
  "Unknown",
  "Never",
  "Void",
] as const;

function mergeStrategies(
  strategies: readonly ParameterStrategy[],
  mismatchMessage: string,
): ParameterStrategy {
  const casts = [...new Set(strategies.map((strategy) => strategy.cast))];

  if (casts.length > 1) {
    throw new NoPgType(`${mismatchMessage} (found ${casts.join(", ")})`);
  }

  const [cast] = casts;
  const lists = strategies.map(listTextValues);
  const values = lists.filter((list) => list !== null).flat();

  return lists.includes(null)
    ? { kind: "cast", cast }
    : { kind: "one-of", values: [...new Set(values)], isList: cast.endsWith("[]"), cast };
}

function listTextValues(strategy: ParameterStrategy): readonly string[] | null {
  switch (strategy.kind) {
    case "one-of":
      return strategy.values;
    case "literal":
      return strategy.cast === "text" ? [strategy.value] : null;
    case "cast":
      return null;
  }
}

function buildListStrategy(element: ParameterStrategy): ParameterStrategy {
  const cast = `${element.cast}[]`;
  const values = listTextValues(element);
  return values === null ? { kind: "cast", cast } : { kind: "one-of", values, isList: true, cast };
}

function resolveEnumStrategy(type: ts.Type): ParameterStrategy | null {
  const symbol = type.getSymbol();

  if (symbol === undefined || !(symbol.flags & TS.SymbolFlags.Enum)) {
    return null;
  }

  if (symbol.flags & TS.SymbolFlags.ConstEnum) {
    return { kind: "cast", cast: "int" };
  }

  const declarations = (symbol.getDeclarations() ?? []).filter(TS.isEnumDeclaration);

  const initializers = declarations.flatMap((declaration) => {
    return declaration.members.map((m) => m.initializer);
  });

  const strings = initializers.flatMap((value) => {
    return value && TS.isStringLiteralLike(value) ? [value.text] : [];
  });

  if (strings.length > 0 && initializers.some((value) => !value || TS.isNumericLiteral(value))) {
    throw new NoPgType("Heterogeneous enums are not supported");
  }

  return strings.length > 0
    ? { kind: "one-of", values: strings, isList: false, cast: "text" }
    : { kind: "cast", cast: "int" };
}

function formatUnmappedTypeMessage(typeText: string): string {
  return normalizeIndent`
    The type "${typeText}" has no corresponding PostgreSQL type.
    Please add it manually using the "overrides.types" option:

    \`\`\`ts
    {
      "connections": {
        ...,
        "overrides": {
          "types": {
            "PG TYPE (e.g. 'date')": "${typeText}"
          }
        }
      }
    }
    \`\`\`

    Read docs - https://safeql.dev/api/#connections-overrides-types-optional
  `;
}
