import type { ParserServicesWithTypeInformation, TSESTree } from "@typescript-eslint/utils";
import type * as ts from "typescript";
import { TypeScriptSymbolResolver, UNRESOLVED } from "./ast";
import type {
  ExpressionContext,
  IsImportedFromOptions,
  PluginProjectFacts,
  PluginTypeFacts,
  ResolveQueryContext,
  RowDescription,
  StaticValue,
  TargetContext,
  Unresolved,
  UnstableTypeScriptAccess,
} from "./index";
import { TS, TSEstree } from "./ts";

type TypedServices = {
  program: ParserServicesWithTypeInformation["program"];
  esTreeNodeToTSNodeMap: ParserServicesWithTypeInformation["esTreeNodeToTSNodeMap"];
  tsNodeToESTreeNodeMap: ParserServicesWithTypeInformation["tsNodeToESTreeNodeMap"];
};

type NodeMaps = {
  esTreeNodeToTSNodeMap: TypedServices["esTreeNodeToTSNodeMap"];
  tsNodeToESTreeNodeMap: TypedServices["tsNodeToESTreeNodeMap"];
};

const EXPRESSION_TYPES: Record<TSESTree.Expression["type"], true> = {
  ArrayExpression: true,
  ArrayPattern: true,
  ArrowFunctionExpression: true,
  AssignmentExpression: true,
  AwaitExpression: true,
  BinaryExpression: true,
  CallExpression: true,
  ChainExpression: true,
  ClassExpression: true,
  ConditionalExpression: true,
  FunctionExpression: true,
  Identifier: true,
  ImportExpression: true,
  JSXElement: true,
  JSXFragment: true,
  Literal: true,
  LogicalExpression: true,
  MemberExpression: true,
  MetaProperty: true,
  NewExpression: true,
  ObjectExpression: true,
  ObjectPattern: true,
  SequenceExpression: true,
  Super: true,
  TaggedTemplateExpression: true,
  TemplateLiteral: true,
  ThisExpression: true,
  TSAsExpression: true,
  TSInstantiationExpression: true,
  TSNonNullExpression: true,
  TSSatisfiesExpression: true,
  TSTypeAssertion: true,
  UnaryExpression: true,
  UpdateExpression: true,
  YieldExpression: true,
};

/** Builds the contexts a host passes to a plugin's `onTarget`, `onExpression` and `resolveQuery`. */
export class PluginContextBuilder {
  readonly types: PluginTypeFactsReader;
  private readonly project: PluginProjectFactsReader;
  private readonly checker: ts.TypeChecker;

  constructor(services: TypedServices) {
    this.checker = services.program.getTypeChecker();
    this.project = new PluginProjectFactsReader(services.program);
    this.types = new PluginTypeFactsReader(services);
  }

  buildTargetContext(node: TSESTree.Node): TargetContext {
    return { types: this.types, unstable_typescript: this.buildUnstableTypeScriptAccess(node) };
  }

  buildExpressionContext(node: TSESTree.Expression, precedingSQL: string): ExpressionContext {
    return {
      precedingSQL,
      types: this.types,
      typeText: this.types.getTypeText(node),
      unstable_typescript: this.buildUnstableTypeScriptAccess(node),
    };
  }

  buildResolveQueryContext(node: TSESTree.CallExpression): ResolveQueryContext {
    return {
      node,
      precedingSQL: "",
      types: this.types,
      project: this.project,
      unstable_typescript: this.buildUnstableTypeScriptAccess(node),
    };
  }

  buildUnstableTypeScriptAccess(node: TSESTree.Node): UnstableTypeScriptAccess {
    return {
      checker: this.checker,
      tsNode: this.types.getTsNode(node),
      findExpression: (tsNode) => this.types.findExpression(tsNode),
    };
  }
}

/** Answers a plugin's project questions from the files of a TypeScript 5 or 6 program, and with nothing when there is none. */
export class PluginProjectFactsReader implements PluginProjectFacts {
  private static readonly programs = new WeakMap<ts.Program, Map<string, readonly string[]>>();

  constructor(private readonly program: ts.Program | null) {}

  listImportedNames(moduleName: string): readonly string[] {
    if (this.program === null) {
      return [];
    }

    const modules = PluginProjectFactsReader.programs.get(this.program) ?? new Map();
    const names = modules.get(moduleName) ?? this.findImportedNames(this.program, moduleName);

    modules.set(moduleName, names);
    PluginProjectFactsReader.programs.set(this.program, modules);

    return names;
  }

  private findImportedNames(program: ts.Program, moduleName: string): readonly string[] {
    const names = program
      .getSourceFiles()
      .filter((file) => !file.isDeclarationFile && !program.isSourceFileFromExternalLibrary(file))
      .flatMap((file) => file.statements.filter(TS.isImportDeclaration))
      .filter(({ moduleSpecifier: specifier }) => {
        return TS.isStringLiteral(specifier) && specifier.text === moduleName;
      })
      .flatMap((declaration) => listImportNames(declaration));

    return [...new Set(names)];
  }
}

/** Answers a plugin's type questions with the TypeScript 5 or 6 checker. */
export class PluginTypeFactsReader implements PluginTypeFacts {
  private readonly checker: ts.TypeChecker;
  private readonly nodes: ProgramNodeLocator;
  private readonly symbols: TypeScriptSymbolResolver;

  constructor(services: TypedServices) {
    this.checker = services.program.getTypeChecker();
    this.nodes = new ProgramNodeLocator(services);
    this.symbols = new TypeScriptSymbolResolver(this.checker);
  }

  /** Returns the TypeScript node of an ESTree node, also when a plugin found it in another file. */
  getTsNode(node: TSESTree.Node): ts.Node {
    return this.nodes.getTsNode(node);
  }

  findExpression(node: ts.Node): TSESTree.Expression | null {
    const found = TS.isExpression(node) ? this.nodes.findEsTreeNode(node) : null;
    return found !== null && isExpression(found) ? found : null;
  }

  getTypeText(node: TSESTree.Node): string {
    return this.checker.typeToString(this.getType(node));
  }

  getApparentTypeText(node: TSESTree.Node): string {
    return this.checker.typeToString(this.checker.getApparentType(this.getType(node)));
  }

  listPropertyNames(node: TSESTree.Node): readonly string[] {
    const type = this.getType(node);
    const members = type.isUnion() ? type.types : [type];
    const properties = members.flatMap((member) => this.checker.getPropertiesOfType(member));

    return [...new Set(properties.map((property) => property.name))];
  }

  listBaseTypeNames(node: TSESTree.Node): readonly string[] {
    return this.collectBaseTypeNames(this.checker.getApparentType(this.getType(node)), new Set());
  }

  getArrayElementTypeText(node: TSESTree.Node): string | null {
    const type = this.getType(node);

    if (!this.isArray(type)) {
      return null;
    }

    const [element] = this.checker.getTypeArguments(type);
    return element === undefined ? null : this.getBoundTypeText(element);
  }

  listTupleElementTypeTexts(node: TSESTree.Node): readonly string[] | null {
    const type = this.getType(node);

    if (!this.isTuple(type)) {
      return null;
    }

    return this.checker.getTypeArguments(type).map((element) => this.getBoundTypeText(element));
  }

  describeRow(node: TSESTree.Node): RowDescription | null {
    const type = this.getType(node);
    const isList = this.isArray(type) || this.isTuple(type);
    const [row] = isList ? this.checker.getTypeArguments(type) : [type];

    if (row === undefined) {
      return { isList, keys: [], canBeText: false };
    }

    const keys = this.listKeys(row);
    return keys && { isList, keys, canBeText: canBeText(row) };
  }

  isImportedFrom({ node, moduleName, exportName }: IsImportedFromOptions): boolean {
    const name = this.symbols.findExportName(this.findSymbol(node), moduleName);
    return name !== undefined && (exportName === undefined || name === exportName);
  }

  resolveInitializer(node: TSESTree.Identifier): TSESTree.Expression | null {
    const identifier = this.nodes.getTsNode(node);

    if (!TS.isIdentifier(identifier)) {
      return null;
    }

    const initializer = this.symbols.findInitializer(identifier);

    if (initializer === undefined) {
      return null;
    }

    return this.findExpression(initializer);
  }

  listDeclarations(node: TSESTree.Identifier): readonly TSESTree.Node[] {
    const symbol = this.symbols.resolveAliasedSymbol(this.findSymbol(node));

    return (symbol?.declarations ?? [])
      .map((declaration) => this.nodes.findEsTreeNode(declaration))
      .filter((declaration) => declaration !== null);
  }

  isReassignable(node: TSESTree.Identifier): boolean {
    return this.listDeclarations(node).some((declaration) => {
      const owner = findVariableDeclaration(declaration);
      return owner !== undefined && owner.kind !== "const";
    });
  }

  listTypeNamesFrom(node: TSESTree.Node, moduleName: string): readonly string[] {
    const type = this.getType(node);
    const seen = new Set<ts.Type>();

    return [type, this.checker.getApparentType(type)]
      .flatMap((candidate) => this.listTypeParts(candidate, seen))
      .flatMap((candidate) => [candidate.symbol, candidate.aliasSymbol])
      .filter((symbol): symbol is ts.Symbol => {
        return symbol !== undefined && this.symbols.isSymbolImportedFrom(symbol, moduleName);
      })
      .map((symbol) => symbol.getName());
  }

  getStaticValue(node: TSESTree.Node): StaticValue | Unresolved {
    const value = this.symbols.getStaticValue(this.nodes.getTsNode(node));
    return value === UNRESOLVED ? { unresolved: true } : value;
  }

  private listKeys(type: ts.Type): readonly string[] | null {
    if (isPlainValue(type)) {
      return [];
    }

    if (type.isUnionOrIntersection()) {
      const keys = type.types.map((member) => this.listKeys(member));
      return keys.includes(null) ? null : [...new Set(keys.flatMap((names) => names ?? []))];
    }

    const isRow =
      type.flags & TS.TypeFlags.Object && !this.checker.getIndexInfosOfType(type).length;

    if (!isRow) {
      return null;
    }

    return this.checker
      .getPropertiesOfType(type)
      .filter((property) => !isHiddenFromKeys(property))
      .map((property) => property.name);
  }

  private getBoundTypeText(type: ts.Type): string {
    if (!(type.flags & TS.TypeFlags.TypeParameter)) {
      return this.checker.typeToString(type);
    }

    const constraint = this.checker.getBaseConstraintOfType(type);
    return constraint === undefined ? "unknown" : this.checker.typeToString(constraint);
  }

  private getType(node: TSESTree.Node): ts.Type {
    return this.checker.getTypeAtLocation(this.nodes.getTsNode(node));
  }

  private isArray(type: ts.Type): type is ts.TypeReference {
    return this.checker.isArrayType(type);
  }

  private isTuple(type: ts.Type): type is ts.TypeReference {
    return this.checker.isTupleType(type);
  }

  private findSymbol(node: TSESTree.Node): ts.Symbol | undefined {
    return this.symbols.getSymbol(this.nodes.getTsNode(node));
  }

  private listTypeParts(type: ts.Type, seen: Set<ts.Type>): ts.Type[] {
    if (seen.has(type)) {
      return [];
    }

    seen.add(type);
    const parts = type.isUnionOrIntersection() ? type.types : this.listBaseTypes(type);

    return [type, ...parts.flatMap((part) => this.listTypeParts(part, seen))];
  }

  private listBaseTypes(type: ts.Type): ts.Type[] {
    const declared = isTypeReference(type) ? type.target : type;
    return declared.isClassOrInterface() ? (this.checker.getBaseTypes(declared) ?? []) : [];
  }

  private collectBaseTypeNames(type: ts.Type, seen: Set<ts.Type>): string[] {
    if (seen.has(type)) {
      return [];
    }

    seen.add(type);

    return this.listBaseTypes(type).flatMap((base) => {
      return [
        base.symbol?.name ?? this.checker.typeToString(base),
        ...this.collectBaseTypeNames(base, seen),
      ];
    });
  }
}

function isExpression(node: TSESTree.Node): node is TSESTree.Expression {
  return node.type in EXPRESSION_TYPES;
}

function isHiddenFromKeys({ escapedName, declarations = [] }: ts.Symbol): boolean {
  const isPrivateOrSymbol = /^__[#@]/.test(String(escapedName));

  return (
    isPrivateOrSymbol ||
    declarations.some((node) => {
      return TS.isMethodDeclaration(node) || TS.isMethodSignature(node) || TS.isAccessor(node);
    })
  );
}

function canBeText(type: ts.Type): boolean {
  return type.isUnionOrIntersection()
    ? type.types.some(canBeText)
    : Boolean(type.flags & TS.TypeFlags.StringLike);
}

function isPlainValue(type: ts.Type): boolean {
  if (type.isIntersection()) {
    return type.types.some(isPlainValue);
  }

  const { StringLike, NumberLike, BigIntLike, BooleanLike, Null, Undefined } = TS.TypeFlags;
  const plain = StringLike | NumberLike | BigIntLike | BooleanLike | Null | Undefined;

  return Boolean(type.flags & plain) || type.symbol?.name === "Date";
}

function findVariableDeclaration(
  node: TSESTree.Node | undefined,
): TSESTree.VariableDeclaration | undefined {
  if (!node) {
    return undefined;
  }

  return node.type === "VariableDeclaration" ? node : findVariableDeclaration(node.parent);
}

function isTypeReference(type: ts.Type): type is ts.TypeReference {
  return "target" in type;
}

function listImportNames(declaration: ts.ImportDeclaration): readonly string[] {
  const { importClause: clause } = declaration;
  const bindings = clause?.isTypeOnly ? undefined : clause?.namedBindings;

  if (bindings === undefined) {
    return [];
  }

  if (TS.isNamespaceImport(bindings)) {
    return listMemberNames(declaration.getSourceFile(), bindings.name.text);
  }

  return bindings.elements
    .filter((element) => !element.isTypeOnly)
    .map((element) => (element.propertyName ?? element.name).text);
}

function listMemberNames(node: ts.Node, objectName: string): readonly string[] {
  const names: string[] = [];

  node.forEachChild((child) => {
    names.push(...listMemberNames(child, objectName));
  });

  if (TS.isPropertyAccessExpression(node) && TS.isIdentifier(node.expression)) {
    return node.expression.text === objectName ? [...names, node.name.text] : names;
  }

  return names;
}

class ProgramNodeLocator {
  private readonly services: TypedServices;
  private readonly otherFiles = new Map<ts.SourceFile, NodeMaps | null>();

  constructor(services: TypedServices) {
    this.services = services;
  }

  getTsNode(node: TSESTree.Node): ts.Node {
    const owner = [this.services, ...this.otherFiles.values()].find((maps) => {
      return maps?.esTreeNodeToTSNodeMap.has(node);
    });

    return (owner ?? this.services).esTreeNodeToTSNodeMap.get(node);
  }

  findEsTreeNode(node: ts.Node): TSESTree.Node | null {
    const maps = this.services.tsNodeToESTreeNodeMap.has(node)
      ? this.services
      : this.loadNodeMaps(node.getSourceFile());

    return maps?.tsNodeToESTreeNodeMap.has(node) ? maps.tsNodeToESTreeNodeMap.get(node) : null;
  }

  private loadNodeMaps(sourceFile: ts.SourceFile): NodeMaps | null {
    const known = this.otherFiles.get(sourceFile);

    if (known !== undefined) {
      return known;
    }

    const maps = findNodeMaps(this.services.program, sourceFile);
    this.otherFiles.set(sourceFile, maps);
    return maps;
  }
}

/** Returns `null` for a file with a syntax error, which has no ESTree nodes. */
function findNodeMaps(program: ts.Program, sourceFile: ts.SourceFile): NodeMaps | null {
  try {
    const parsed = TSEstree.parseAndGenerateServices(sourceFile, {
      programs: [program],
      filePath: sourceFile.fileName,
      preserveNodeMaps: true,
      range: true,
      loc: true,
    });

    TSEstree.simpleTraverse(parsed.ast, { enter: () => undefined }, true);
    return parsed.services;
  } catch (error) {
    if (error instanceof TSEstree.TSError) {
      return null;
    }

    throw error;
  }
}
