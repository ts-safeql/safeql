import {
  DeduplicateJoinsPlugin,
  DummyDriver,
  HandleEmptyInListsPlugin,
  Kysely,
  type KyselyPlugin,
  ParseJSONResultsPlugin,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryCompiler,
  WithSchemaPlugin,
  sql,
} from "kysely";
import { ast } from "@ts-safeql/plugin-utils";

interface CompiledFragment {
  sql: string;
  parameters: readonly unknown[];
}

interface BuilderMethodCall {
  receiver: unknown;
  name: string;
  args: unknown[];
}

class UnnumberedQueryCompiler extends PostgresQueryCompiler {
  protected override getCurrentParameterPlaceholder(): string {
    return "$N";
  }
}

class KyselyRuntimeAccessor {
  createCompilerDatabase(plugins: KyselyPlugin[]): unknown {
    return this.createDatabase(new PostgresQueryCompiler(), plugins);
  }

  compileFragment(fragment: unknown, plugins: KyselyPlugin[]): CompiledFragment | undefined {
    const database = this.createDatabase(new UnnumberedQueryCompiler(), plugins);

    const compiled = this.applyMethod({ receiver: fragment, name: "compile", args: [database] });
    return this.isCompiledFragment(compiled) ? compiled : undefined;
  }

  getMember(receiver: unknown, name: string): unknown {
    const builder = this.findBuilder(receiver, name);

    if (builder === undefined) {
      return ast.UNRESOLVED;
    }

    return this.runGuarded(() => Reflect.get(builder, name));
  }

  applyMethod({ receiver, name, args }: BuilderMethodCall): unknown {
    const builder = this.findBuilder(receiver, name);

    if (builder === undefined) {
      return ast.UNRESOLVED;
    }

    return this.runGuarded(() => {
      const method: unknown = Reflect.get(builder, name);
      return this.isCallable(method) ? Reflect.apply(method, builder, args) : ast.UNRESOLVED;
    });
  }

  applySqlTag(strings: string[], values: unknown[]): unknown {
    const template = Object.assign([...strings], { raw: [...strings] });
    return this.runGuarded(() => sql(template, ...values));
  }

  applySqlHelper(name: string, args: unknown[]): unknown {
    if (!sqlHelperNames.has(name)) {
      return ast.UNRESOLVED;
    }

    return this.runGuarded(() => {
      const helper: unknown = Reflect.get(sql, name);
      return this.isCallable(helper) ? Reflect.apply(helper, sql, args) : ast.UNRESOLVED;
    });
  }

  createPlugin(name: string, args: unknown[]): unknown {
    const PluginClass = builderPluginClasses.get(name);

    if (PluginClass === undefined) {
      return ast.UNRESOLVED;
    }

    return this.runGuarded(() => Reflect.construct(PluginClass, args));
  }

  getCompiledSql(compiled: unknown): string | undefined {
    return this.isCompiledFragment(compiled) ? compiled.sql : undefined;
  }

  private isCompiledFragment(value: unknown): value is CompiledFragment {
    return (
      typeof value === "object" &&
      value !== null &&
      "sql" in value &&
      typeof value.sql === "string" &&
      "parameters" in value &&
      Array.isArray(value.parameters)
    );
  }

  private createDatabase(compiler: QueryCompiler, plugins: KyselyPlugin[]): unknown {
    return new Kysely<Record<string, never>>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (db) => new PostgresIntrospector(db),
        createQueryCompiler: () => compiler,
      },
      plugins,
    });
  }

  private runGuarded(run: () => unknown): unknown {
    try {
      const value = run();
      return typeof value === "object" && value !== null ? value : ast.UNRESOLVED;
    } catch {
      return ast.UNRESOLVED;
    }
  }

  private isCallable(value: unknown): value is (...args: unknown[]) => unknown {
    return typeof value === "function" && !codeEvaluatingConstructors.has(value);
  }

  private findBuilder(receiver: unknown, name: string) {
    if (
      typeof receiver !== "object" ||
      receiver === null ||
      forbiddenMemberNames.has(name) ||
      Object.hasOwn(receiver, name)
    ) {
      return undefined;
    }

    const owner = this.findPrototypeDeclaring(receiver, name);
    return owner !== undefined && !intrinsicPrototypes.has(owner) ? receiver : undefined;
  }

  private findPrototypeDeclaring(receiver: object, name: string): object | undefined {
    let prototype: object | null = Object.getPrototypeOf(receiver);

    while (prototype !== null) {
      if (Object.hasOwn(prototype, name)) {
        return prototype;
      }

      prototype = Object.getPrototypeOf(prototype);
    }

    return undefined;
  }
}

export const kyselyRuntime = new KyselyRuntimeAccessor();

const sqlHelperNames: ReadonlySet<string> = new Set(Object.keys(sql));

const forbiddenMemberNames = new Set([
  "constructor",
  "prototype",
  "__proto__",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "call",
  "apply",
  "bind",
  "toString",
  "toLocaleString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
]);

const codeEvaluatingConstructors: ReadonlySet<unknown> = new Set([
  Function,
  Object.getPrototypeOf(async () => {}).constructor,
  Object.getPrototypeOf(function* () {}).constructor,
  Object.getPrototypeOf(async function* () {}).constructor,
]);

const intrinsicPrototypes: ReadonlySet<object> = new Set([
  Object.prototype,
  Function.prototype,
  Array.prototype,
  Promise.prototype,
]);

const builderPluginClasses = new Map<string, abstract new (...args: never[]) => unknown>([
  ["ParseJSONResultsPlugin", ParseJSONResultsPlugin],
  ["DeduplicateJoinsPlugin", DeduplicateJoinsPlugin],
  ["WithSchemaPlugin", WithSchemaPlugin],
  ["HandleEmptyInListsPlugin", HandleEmptyInListsPlugin],
]);
