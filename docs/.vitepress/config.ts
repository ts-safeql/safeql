import { copyFile } from "node:fs/promises";
import path from "node:path";
import { defineConfig } from "vitepress";
import { tabsMarkdownPlugin } from "vitepress-plugin-tabs";

export default defineConfig({
  title: "SafeQL",
  description: "Write SQL queries with confidence!",
  appearance: "dark",

  head: [
    ["link", { rel: "preconnect", href: "https://fonts.googleapis.com" }],
    ["link", { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" }],
    [
      "link",
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;600&display=swap",
      },
    ],
  ],
  async buildEnd({ srcDir, outDir }) {
    const guide = "guide/migrating-to-v6.md";
    await copyFile(path.join(srcDir, guide), path.join(outDir, guide));
  },
  markdown: {
    theme: {
      dark: "material-theme-ocean",
      light: "min-light",
    },
    config(md) {
      md.use(tabsMarkdownPlugin);
    },
  },
  themeConfig: {
    nav: [
      { text: "Guide", link: "/guide/getting-started" },
      { text: "Blog", link: "/blog" },
    ],
    search: {
      provider: "local",
    },
    editLink: {
      pattern: "https://github.com/ts-safeql/safeql/tree/main/docs/:path",
    },
    logo: "/safeql-logo.svg",
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Introduction", link: "/guide/introduction" },
          { text: "Getting Started", link: "/guide/getting-started" },
          { text: "Configuration", link: "/guide/configuration" },
          { text: "Running in CI", link: "/guide/ci" },
        ],
      },
      {
        text: "Upgrading",
        items: [{ text: "Migrate from v5 to v6", link: "/guide/migrating-to-v6" }],
      },
      {
        text: "Compatibility",
        items: [
          { text: "Prisma", link: "/compatibility/prisma" },
          { text: "Postgres.js", link: "/compatibility/postgres.js.html" },
          { text: "@vercel/postgres", link: "/compatibility/vercel" },
          { text: "slonik", link: "/compatibility/slonik" },
          { text: "Kysely", link: "/compatibility/kysely" },
          { text: "TypeORM", link: "/compatibility/typeorm" },
          { text: "node-postgres (pg)", link: "/compatibility/node-postgres" },
          { text: "Sequelize", link: "/compatibility/sequelize" },
        ],
      },
      {
        text: "Advanced",
        items: [
          { text: "Plugin API", link: "/guide/plugins" },
          { text: "Playground API", link: "/guide/playground-api" },
          { text: "Incremental adoption", link: "/advanced/incremental-adoption" },
        ],
      },
      {
        text: "Official Plugins",
        items: [
          { text: "AWS Auth", link: "/plugins/auth-aws" },
          { text: "PGlite", link: "/plugins/pglite" },
        ],
      },
      {
        text: "@ts-safeql/sql-tag",
        items: [
          { text: "Introduction", link: "/libraries/sql-tag/introduction" },
          { text: "Installation", link: "/libraries/sql-tag/installation" },
          { text: "Usage", link: "/libraries/sql-tag/usage" },
        ],
      },
      {
        text: "API",
        items: [
          { text: "useConfigFile", link: "/api/index.md#useconfigfile" },
          {
            text: "connections",
            link: "/api/index.md#connections",
            items: [
              { text: "databaseUrl", link: "/api/index.md#connections-databaseurl" },
              { text: "plugins", link: "/api/index.md#connections-plugins" },
              { text: "migrationsDir", link: "/api/index.md#connections-migrationsdir" },
              { text: "watchMode", link: "/api/index.md#connections-watchmode-optional" },
              { text: "connectionUrl", link: "/api/index.md#connections-connectionurl-optional" },
              { text: "databaseName", link: "/api/index.md#connections-databasename-optional" },
              { text: "targets", link: "/api/index.md#connections-targets" },
              { text: "targets.tag", link: "/api/index.md#connections-targets-tag" },
              { text: "targets.wrapper", link: "/api/index.md#connections-targets-wrapper" },
              {
                text: "targets.maxDepth",
                link: "/api/index.md#connections-targets-maxdepth-optional",
              },
              {
                text: "targets.transform",
                link: "/api/index.md#connections-targets-transform-optional",
              },
              {
                text: "targets.fieldTransform",
                link: "/api/index.md#connections-targets-fieldtransform-optional",
              },
              {
                text: "targets.skipTypeAnnotations",
                link: "/api/index.md#connections-targets-skiptypeannotations-optional",
              },
              { text: "keepAlive", link: "/api/index.md#connections-keepalive-optional" },
              {
                text: "enforceType",
                link: "/api/index.md#connections-enforcetype-optional",
              },
              {
                text: "inferLiterals",
                link: "/api/index.md#connections-inferliterals-optional",
              },
              {
                text: "overrides.types",
                link: "/api/index.md#connections-overrides-types-optional",
              },
              {
                text: "overrides.columns",
                link: "/api/index.md#connections-overrides-columns-optional",
              },
            ],
          },
        ],
      },
    ],
    socialLinks: [
      {
        icon: "github",
        link: "https://github.com/ts-safeql/safeql",
      },
      {
        icon: "x",
        link: "https://x.com/CoEliya",
      },
    ],
  },
});
