import { quoteStringLiteral, type TsType } from "@ts-safeql/engine";
import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import { isDeepStrictEqual } from "node:util";
import type { TsTypeFactsResolver } from "./typefacts-ts";

interface AnnotationResolverOptions {
  facts: TsTypeFactsResolver | null;
  sourceCode: Readonly<TSESLint.SourceCode>;
  reserved: ReadonlySet<string>;
}

type NamedType = Extract<TsType, { kind: "type" }>;

type Entry = Extract<TsType, { kind: "object" }>["value"][number];

export class AnnotationResolver {
  constructor(private readonly options: AnnotationResolverOptions) {}

  resolve(node: TSESTree.TypeNode): TsType {
    const { sourceCode, reserved, facts } = this.options;
    const text = sourceCode.getText(node);

    if (reserved.has(text) || reserved.has(`${text}[]`)) {
      return buildNamedType(text);
    }

    switch (node.type) {
      case "TSLiteralType":
        if (node.literal.type === "Literal" && typeof node.literal.value === "string") {
          return buildNamedType(quoteStringLiteral(node.literal.value));
        }

        return node.literal.type === "TemplateLiteral"
          ? buildOpaqueType(text)
          : buildNamedType(text);
      case "TSUnionType":
        return { kind: "union", value: node.types.map((part) => this.resolve(part)) };
      case "TSTypeLiteral":
        if (facts && node.members.some((member) => member.type === "TSMethodSignature")) {
          return facts.resolveAnnotation(facts.createRef(node), reserved) ?? buildOpaqueType(text);
        }

        return this.readObject(node.members) ?? buildOpaqueType(text);
      case "TSIntersectionType": {
        const type = facts
          ? facts.resolveAnnotation(facts.createRef(node), reserved)
          : this.joinObjects(node.types);

        return type ?? buildOpaqueType(text);
      }
      case "TSIndexedAccessType":
        return facts?.resolveAnnotation(facts.createRef(node), reserved) ?? buildOpaqueType(text);
      case "TSTupleType": {
        const type = facts?.resolveAnnotation(facts.createRef(node), reserved);
        return type?.kind === "type" && type.elements ? type : buildNamedType(text);
      }
      case "TSTypeReference":
        return this.readReference(node) ?? buildOpaqueType(text);
      case "TSArrayType":
        return { kind: "array", value: this.resolve(node.elementType) };
      default:
        return node.type.endsWith("Keyword") ? buildNamedType(text) : buildOpaqueType(text);
    }
  }

  private joinObjects(nodes: TSESTree.TypeNode[]): TsType | null {
    const literals = nodes.filter((node) => node.type === "TSTypeLiteral");

    return literals.length === nodes.length
      ? this.readObject(literals.flatMap((literal) => literal.members))
      : null;
  }

  private readObject(members: TSESTree.TypeElement[]): TsType | null {
    const fields = new Map<string, Entry>();

    for (const member of members) {
      if (member.type !== "TSPropertySignature" || !member.typeAnnotation || member.computed) {
        return null;
      }

      const key = member.key;

      const name =
        key.type === "Identifier" ? key.name : key.type === "Literal" ? String(key.value) : null;

      if (name === null) {
        return null;
      }

      const type = this.resolve(member.typeAnnotation.typeAnnotation);
      const field: Entry = [name, type, member.optional];
      const known = fields.get(name) ?? field;

      if (!isDeepStrictEqual(known, field)) {
        return null;
      }

      fields.set(name, field);
    }

    return { kind: "object", value: [...fields.values()] };
  }

  private readReference(node: TSESTree.TSTypeReference): TsType | null {
    const { sourceCode, facts, reserved } = this.options;
    const name = sourceCode.getText(node.typeName);
    const args = node.typeArguments?.params;

    if (name === "Array" && args?.length === 1) {
      const [element] = args;
      return { kind: "array", value: this.resolve(element), syntax: "type-reference" };
    }

    if (!facts) {
      if (args) {
        return null;
      }

      throw new UnresolvedTypeReference(node);
    }

    const type = facts.resolveAnnotation(facts.createRef(node), reserved);
    return type?.kind === "type" && type.opaque ? null : type;
  }
}

export class UnresolvedTypeReference extends Error {
  constructor(readonly node: TSESTree.TSTypeReference) {
    super(`Cannot resolve the type reference without type information`);
  }
}

export function buildNamedType(value: string): NamedType {
  return { kind: "type", value, type: value };
}

export function buildOpaqueType(value: string): NamedType {
  return { kind: "type", value, type: value, opaque: true };
}
