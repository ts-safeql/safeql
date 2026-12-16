import type {
  ParserServices,
  ParserServicesWithTypeInformation,
  TSESTree,
} from "@typescript-eslint/utils";
import type * as ts from "typescript";
import { TypeScriptSymbolResolver, UNRESOLVED } from "./ast";
import type {
  ExpressionContext,
  IsImportedFromOptions,
  PluginTypeFacts,
  ResolveQueryContext,
  StaticValue,
  TargetContext,
  Unresolved,
  UnstableTypeScriptAccess,
  V5NodeContext,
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

/** Builds the contexts a host passes to a plugin's `onTarget`, `onExpression` and `resolveQuery`. */
export class PluginContextBuilder {
  readonly types: PluginTypeFactsReader;
  private readonly services: TypedServices;
  private readonly checker: ts.TypeChecker;

  constructor(services: TypedServices) {
    this.services = services;
    this.checker = services.program.getTypeChecker();
    this.types = new PluginTypeFactsReader(services);
  }

  buildTargetContext(node: TSESTree.Node): TargetContext {
    return {
      types: this.types,
      unstable_typescript: this.buildUnstableTypeScriptAccess(node),
      ...this.buildV5Context(node),
    };
  }

  buildExpressionContext(node: TSESTree.Expression, precedingSQL: string): ExpressionContext {
    return {
      precedingSQL,
      types: this.types,
      typeText: this.types.getTypeText(node),
      unstable_typescript: this.buildUnstableTypeScriptAccess(node),
      ...this.buildV5Context(node),
    };
  }

  buildResolveQueryContext(node: TSESTree.CallExpression): ResolveQueryContext {
    return {
      node,
      precedingSQL: "",
      types: this.types,
      unstable_typescript: this.buildUnstableTypeScriptAccess(node),
      ...this.buildV5Context(node),
    };
  }

  buildUnstableTypeScriptAccess(node: TSESTree.Node): UnstableTypeScriptAccess {
    return { checker: this.checker, tsNode: this.services.esTreeNodeToTSNodeMap.get(node) };
  }

  private buildV5Context(node: TSESTree.Node): V5NodeContext {
    const tsNode = this.services.esTreeNodeToTSNodeMap.get(node);
    const tsType = this.checker.getTypeAtLocation(tsNode);
    const tsTypeText = this.checker.typeToString(tsType);
    const parser = this.services as ParserServices;
    return { checker: this.checker, parser, tsNode, tsType, tsTypeText };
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

  getTypeText(node: TSESTree.Node): string {
    return this.checker.typeToString(this.getType(node));
  }

  getApparentTypeText(node: TSESTree.Node): string {
    return this.checker.typeToString(this.checker.getApparentType(this.getType(node)));
  }

  listPropertyNames(node: TSESTree.Node): readonly string[] {
    return this.checker.getPropertiesOfType(this.getType(node)).map((p) => p.name);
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
    return element === undefined ? null : this.checker.typeToString(element);
  }

  listTupleElementTypeTexts(node: TSESTree.Node): readonly string[] | null {
    const type = this.getType(node);

    if (!this.isTuple(type)) {
      return null;
    }

    return this.checker.getTypeArguments(type).map((element) => this.checker.typeToString(element));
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

    return this.nodes.findEsTreeNode<TSESTree.Expression>(initializer);
  }

  listDeclarations(node: TSESTree.Identifier): readonly TSESTree.Node[] {
    const symbol = this.symbols.resolveAliasedSymbol(this.findSymbol(node));

    return (symbol?.declarations ?? [])
      .map((declaration) => this.nodes.findEsTreeNode(declaration))
      .filter((declaration) => declaration !== null);
  }

  listTypeNamesFrom(node: TSESTree.Node, moduleName: string): readonly string[] {
    const type = this.getType(node);

    return [type, this.checker.getApparentType(type)]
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

  private getType(node: TSESTree.Node): ts.Type {
    return this.checker.getTypeAtLocation(this.nodes.getTsNode(node));
  }

  private isArray(type: ts.Type): type is ts.TypeReference {
    return this.checker.isArrayType(type);
  }

  private isTuple(type: ts.Type): type is ts.TypeReference {
    return this.checker.isTupleType(type);
  }

  private findSymbol(node: TSESTree.Identifier): ts.Symbol | undefined {
    return this.symbols.getSymbol(this.nodes.getTsNode(node));
  }

  private collectBaseTypeNames(type: ts.Type, seen: Set<ts.Type>): string[] {
    if (seen.has(type)) {
      return [];
    }

    seen.add(type);
    const declared = isTypeReference(type) ? type.target : type;

    const bases = declared.isClassOrInterface() ? (this.checker.getBaseTypes(declared) ?? []) : [];

    return bases.flatMap((base) => {
      return [
        base.symbol?.name ?? this.checker.typeToString(base),
        ...this.collectBaseTypeNames(base, seen),
      ];
    });
  }
}

function isTypeReference(type: ts.Type): type is ts.TypeReference {
  return "target" in type;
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

  findEsTreeNode<T extends TSESTree.Node>(node: ts.Node): T | null {
    const maps = this.services.tsNodeToESTreeNodeMap.has(node)
      ? this.services
      : this.loadNodeMaps(node.getSourceFile());

    return maps?.tsNodeToESTreeNodeMap.has(node) ? maps.tsNodeToESTreeNodeMap.get<T>(node) : null;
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
