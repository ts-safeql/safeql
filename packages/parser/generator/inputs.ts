export const POSTGRES_TAG = "REL_19_0";

export const BISON_IMAGE =
  "alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc";

export const BISON_PACKAGE = "bison=3.8.2-r1";

export interface Input {
  readonly path: string;
  readonly sha256: string;
}

export const GRAMMAR: Input = {
  path: "src/backend/parser/gram.y",
  sha256: "ee8ab3f804c51e03723d7132a64d327caefed3e77137204ffb75b73166dc9137",
};

export const KEYWORD_LIST: Input = {
  path: "src/include/parser/kwlist.h",
  sha256: "4abba0753b2f71243c0102902ff5c0cde8f8420b679f701806529a8957dceb80",
};

export const HEADERS: readonly Input[] = [
  {
    path: "src/include/nodes/nodes.h",
    sha256: "ff1a86fcdbbf34c0b026d30d1e18bedb29abbd7b770de9d2af738ea8020812fd",
  },
  {
    path: "src/include/nodes/pg_list.h",
    sha256: "74189f60718da6ba58e407fdac62409adca8785e9ff6a70c82cff46cf22297e5",
  },
  {
    path: "src/include/nodes/value.h",
    sha256: "40a1b6a1f96528dfab748d2d19a7bdb6a23a01d91668a3b18d320f68aac2bfce",
  },
  {
    path: "src/include/nodes/primnodes.h",
    sha256: "fa648d06b2502db245a623dfc0ad3b77f76058c1a57e5af657f9098c9c20ed4a",
  },
  {
    path: "src/include/nodes/parsenodes.h",
    sha256: "eb99853185584a297e5ab06c19317bf3a8d98bf718627e59558eedd6ad6aaadd",
  },
  {
    path: "src/include/nodes/lockoptions.h",
    sha256: "3cfd2f4f76f716cfd57de8c4b40a90f7061bc4215df5df93618201fd5ad43535",
  },
  {
    path: "src/include/catalog/pg_class.h",
    sha256: "0e51eab53b66b6ae8b02853961f2361ce4180d742dcfc16ae1c8c03981c82e8e",
  },
  {
    path: "src/include/catalog/pg_attribute.h",
    sha256: "676ecefb17aee1b3ea8e085ee9eea55030d2cc173e352bda28d03600d0a03b9b",
  },
  {
    path: "src/include/catalog/pg_trigger.h",
    sha256: "9c863cc1d9034efc2b15c5ca24090c22c9071994fc89562917902ac2270f1214",
  },
  {
    path: "src/include/catalog/pg_am.h",
    sha256: "88789381e28ac73e1f3e77e13da6975ecea28d89d6e1641aae48c4f316690aa7",
  },
  {
    path: "src/include/catalog/index.h",
    sha256: "e2220a16b774f415cb3e43cd748c02248ba622a841612078a77fabe57261898d",
  },
  {
    path: "src/include/commands/trigger.h",
    sha256: "99bc93c30facd9d8de120448146ba1beb44b98874204450f0c049cc325273e65",
  },
  {
    path: "src/include/utils/datetime.h",
    sha256: "a2c8d7ac90e74f9cbc95ae06cd3f4b1bd53f8a56aa13c82276dd139f177caf17",
  },
  {
    path: "src/include/utils/timestamp.h",
    sha256: "b18f6ccfef24d62dc308a6e765cba1f839672557934d590e35ddea7aefbca22c",
  },
  {
    path: "src/include/utils/xml.h",
    sha256: "5c0310ac1930c00e5d5927b0b5a4b67f51661ec5175c6a06680f1e08ed30e0ae",
  },
  {
    path: "src/include/utils/elog.h",
    sha256: "e004d47f2de5d078796c95c01f4aaaed056e3983e91087ed2595284b5491cb2f",
  },
  {
    path: "src/include/storage/lockdefs.h",
    sha256: "7db1a4531f5da94667f2ca498136e6796d89a8ba56115fd90bef198e09a2af68",
  },
  {
    path: "src/include/parser/parser.h",
    sha256: "5d134294de5289e59a26b6c6d40b848e6b169002c24b191dc94664cecaef3fc0",
  },
  {
    path: "src/include/pg_config_manual.h",
    sha256: "e7d51b0a07dd33e884e05820f88e412c374a1580f3ec14b73b906773c463f1eb",
  },
];

export const SYSTEM_CONSTANTS: ReadonlyMap<string, number> = new Map([
  ["LONG_MAX", 2147483647],
  ["PG_INT32_MAX", 2147483647],
  ["PG_INT16_MAX", 32767],
  ["TEXTOID", 25],
  ["InvalidOid", 0],
  ["InvalidRelFileNumber", 0],
  ["InvalidSubTransactionId", 0],
]);

export interface TreeShapeEdit {
  readonly path: string;
  readonly find: string;
  readonly replace: string;
}

export const LIBPG_QUERY_TREE_SHAPE: readonly TreeShapeEdit[] = [
  {
    path: "src/include/nodes/nodes.h",
    find: "\tLIMIT_OPTION_COUNT,",
    replace: "\tLIMIT_OPTION_DEFAULT,\n\tLIMIT_OPTION_COUNT,",
  },
];
