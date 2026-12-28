import { describe, expect, it } from "vitest";
import {
  render,
  type CatalogSnapshot,
  type Column,
  type Nullability,
  type RenderOptions,
  type Rendered,
  type SqlType,
} from "../src/index";
import { OID, OPTIONS, RENDER_OPTIONS, SNAPSHOT } from "../src/core/testing/catalog-fixture";

const NON_NULL: Nullability = { kind: "nonnull", proof: { kind: "literal" } };

const TEXT: SqlType = { kind: "scalar", oid: OID.text, name: "text", domain: null };
const EMAIL: SqlType = { ...TEXT, domain: { oid: OID.email, name: "email" } };

interface BuildColumnOptions {
  readonly name: string;
  readonly type: SqlType;
  readonly nullability?: Nullability;
}

interface RenderColumnsOptions {
  readonly columns: Column[];
  readonly options?: Partial<RenderOptions>;
  readonly snapshot?: CatalogSnapshot;
}

describe("render", () => {
  it("should prefer a column override over a domain override over a base type override", () => {
    // ARRANGE
    const fromMember = {
      ...buildColumn({ name: "email", type: EMAIL }),
      origin: { table: OID.member, column: 5 },
    };

    const overrides = {
      types: { email: "Email", text: { parameter: "string", return: "Text" } },
      columns: { "member.email": "MemberEmail" },
    };

    const options = { overrides };

    // ACT
    const columnOverride = getFirstColumnType(renderColumns({ columns: [fromMember], options }));

    const domainOverride = getFirstColumnType(
      renderColumns({ columns: [buildColumn({ name: "email", type: EMAIL })], options }),
    );

    const baseOverride = getFirstColumnType(
      renderColumns({ columns: [buildColumn({ name: "name", type: TEXT })], options }),
    );

    // ASSERT
    expect(columnOverride).toMatchObject({ value: "MemberEmail" });
    expect(domainOverride).toMatchObject({ value: "Email" });
    expect(baseOverride).toMatchObject({ value: "Text" });
  });

  it("should apply fieldTransform to field names and list unknown types", () => {
    // ARRANGE
    const unknown: SqlType = { kind: "unknown", oid: 99_999 };

    // ACT
    const rendered = renderColumns({
      columns: [
        buildColumn({ name: "first_name", type: TEXT }),
        buildColumn({ name: "odd_value", type: unknown }),
      ],
      options: { fieldTransform: "camel" },
    });

    const fields = rendered.output?.value.map(([name, type]) => [name, type]);

    // ASSERT
    expect(fields).toEqual([
      ["firstName", { kind: "type", value: "string", type: "text" }],
      ["oddValue", { kind: "type", value: "unknown", type: "unknown" }],
    ]);

    expect(rendered.unknownColumns).toEqual(["odd_value"]);
  });
});

function buildColumn({ name, type, nullability = NON_NULL }: BuildColumnOptions): Column {
  return { name, type, nullability, origin: null };
}

function renderColumns({ columns, options = {}, snapshot = SNAPSHOT }: RenderColumnsOptions) {
  const analysis = {
    kind: "select" as const,
    columns,
    params: [],
    calls: [],
    diagnostics: [],
    unreadViews: [],
  };
  const { arrayElements } = OPTIONS;
  return render({ analysis, snapshot, arrayElements, options: { ...RENDER_OPTIONS, ...options } });
}

function getFirstColumnType({ output }: Rendered) {
  const [first] = output?.value ?? [];
  const [, type] = first ?? [];
  return type;
}
