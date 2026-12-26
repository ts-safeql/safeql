import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, it } from "vitest";
import { PluginManager } from "../src/index";

let projectDir: string;

beforeAll(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "safeql-plugin-resolve-"));
});

afterAll(() => fs.rmSync(projectDir, { recursive: true, force: true }));

describe("PluginManager plugin factory lookup", () => {
  it.each([
    {
      shape: "definePlugin default export",
      exports: (f: string) => `{ default: { factory: ${f} } }`,
    },
    {
      shape: "CJS double-wrapped default export",
      exports: (f: string) => `{ default: { default: { factory: ${f} } } }`,
    },
    { shape: "factory on the module itself", exports: (f: string) => `{ factory: ${f} }` },
  ])("should find the factory on a $shape", ({ shape, exports }) => {
    // ARRANGE
    const name = shape.replace(/\W+/g, "-");
    const pluginPath = writePlugin(`${name}.cjs`, exports(buildPluginFactory(name, "")));

    // ACT
    const [plugin] = new PluginManager().resolvePluginsSync([{ package: pluginPath }], projectDir);

    // ASSERT
    assert.equal(plugin?.name, name);
  });
});

describe("PluginManager hook selection", () => {
  let descriptors: { package: string }[];

  beforeAll(() => {
    const first = writePlugin(
      "first.cjs",
      `{ factory: ${buildPluginFactory(
        "first",
        `migrate: async () => {}, createConnection: { cacheKey: "first", handler: async () => {} }, buildDatabase: { cacheKey() { throw new Error("first") }, handler: async () => {} }`,
      )} }`,
    );

    const second = writePlugin(
      "second.cjs",
      `{ factory: ${buildPluginFactory(
        "second",
        `migrate: async () => {}, createConnection: { cacheKey: "second", handler: async () => {} }, buildDatabase: { cacheKey: () => "second", handler: async () => {} }`,
      )} }`,
    );

    const withoutHooks = writePlugin(
      "without-hooks.cjs",
      `{ factory: ${buildPluginFactory("none", "")} }`,
    );

    descriptors = [{ package: first }, { package: second }, { package: withoutHooks }];
  });

  it("should pick the last plugin declaring migrate", () => {
    // ARRANGE
    const manager = new PluginManager();

    // ACT
    const migrate = manager.resolveMigrate(descriptors, projectDir);

    // ASSERT
    assert.equal(migrate?.pluginName, "second");
  });

  it("should pick the last plugin declaring createConnection", () => {
    // ARRANGE
    const manager = new PluginManager();

    // ACT
    const connection = manager.resolveConnection(descriptors, projectDir);

    // ASSERT
    assert.equal(connection?.pluginName, "second");
  });

  it("should pick the last plugin declaring buildDatabase, without asking the others", () => {
    // ARRANGE
    const manager = new PluginManager();

    // ACT
    const build = manager.resolveDatabaseBuild(descriptors, projectDir);

    // ASSERT
    assert.equal(build?.cacheKey, "second");
  });
});

describe("PluginManager loading", () => {
  it("should report a plugin that is not installed as not loadable", () => {
    // ARRANGE
    const descriptors = [{ package: "@ts-safeql/plugin-that-does-not-exist" }];

    // ACT
    const resolve = () => new PluginManager().resolvePluginsSync(descriptors, projectDir);

    // ASSERT
    assert.throws(resolve, /could not be loaded\. Is it installed\?/);
  });

  it("should reject a module without a definePlugin() export", () => {
    // ARRANGE
    const descriptors = [{ package: writePlugin("no-factory.cjs", `{ name: "not-a-plugin" }`) }];

    // ACT
    const resolve = () => new PluginManager().resolvePluginsSync(descriptors, projectDir);

    // ASSERT
    assert.throws(resolve, /must default-export a definePlugin\(\) result/);
  });

  it("should reject a factory that returns no name", () => {
    // ARRANGE
    const descriptors = [
      { package: writePlugin("nameless.cjs", `{ factory: () => ({ cacheKey: "x" }) }`) },
    ];

    // ACT
    const resolve = () => new PluginManager().resolvePluginsSync(descriptors, projectDir);

    // ASSERT
    assert.throws(resolve, /must return an object with at least a "name" property/);
  });

  it("should load each project's own plugin from the same relative path", () => {
    // ARRANGE
    const [first, second] = ["first-app", "second-app"].map(writeProjectPlugin);
    const manager = new PluginManager();
    const descriptors = [{ package: "./plugin.cjs" }];

    // ACT
    const [firstPlugin] = manager.resolvePluginsSync(descriptors, first);
    const [secondPlugin] = manager.resolvePluginsSync(descriptors, second);

    // ASSERT
    assert.deepEqual([firstPlugin?.name, secondPlugin?.name], ["first-app", "second-app"]);
  });
});

function writeProjectPlugin(name: string): string {
  const dir = path.join(projectDir, name);
  const file = path.join(dir, "plugin.cjs");
  fs.mkdirSync(dir);
  fs.writeFileSync(file, `module.exports = { factory: ${buildPluginFactory(name, "")} };`);

  return dir;
}

function writePlugin(fileName: string, moduleExports: string): string {
  fs.writeFileSync(path.join(projectDir, fileName), `module.exports = ${moduleExports};`);

  return `./${fileName}`;
}

function buildPluginFactory(name: string, hooks: string) {
  return `(config) => ({ name: ${JSON.stringify(name)}, ${hooks} })`;
}
