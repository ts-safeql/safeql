import type { TSESTree } from "@typescript-eslint/utils";
import { ast } from "@ts-safeql/plugin-utils";

export class IdentifierIndex {
  private static readonly indexes = new WeakMap<TSESTree.Node, IdentifierIndex>();
  private readonly identifiers: ReadonlyMap<string, readonly TSESTree.Identifier[]>;

  private constructor(file: TSESTree.Node) {
    const identifiers = ast.estree.listDescendants(file).filter((node) => {
      return node.type === "Identifier";
    });

    this.identifiers = Map.groupBy(identifiers, ({ name }) => name);
  }

  static get(node: TSESTree.Node): IdentifierIndex {
    const file = ast.estree.getRoot(node);
    const index = IdentifierIndex.indexes.get(file) ?? new IdentifierIndex(file);

    IdentifierIndex.indexes.set(file, index);
    return index;
  }

  listWithin(block: TSESTree.Node, name: string): TSESTree.Identifier[] {
    const [start, end] = block.range;

    return (this.identifiers.get(name) ?? []).filter(({ range }) => {
      return range[0] >= start && range[1] <= end;
    });
  }
}
