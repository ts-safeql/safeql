import { createRequire } from "module";
import path from "path";
import { Config, Options, RuleOptions, UserConfigFile, zConfig } from "./RuleOptions";
import { InvalidConfigError } from "@ts-safeql/shared";

export function getConfigFromFileWithContext(params: {
  context: { options: RuleOptions };
  projectDir: string;
}): Config {
  const options = params.context.options[0];
  if (!isConfigFileRuleOptions(options)) {
    return options;
  }

  try {
    return loadConfigFile(path.join(params.projectDir, "safeql.config.ts"));
  } catch (error) {
    throw new Error(`safeql: ${error}`, { cause: error });
  }
}

type TsxApi = { require: (id: string, fromFile: string) => { default?: unknown } };

function loadConfigFile(configFilePath: string): Config {
  const tsx: TsxApi = createRequire(import.meta.url)("tsx/cjs/api");
  const rawConfig = tsx.require(configFilePath, configFilePath).default;

  if (rawConfig === undefined) {
    throw new InvalidConfigError(`safeql.config.ts must export a default value`);
  }

  const config = zConfig.safeParse(rawConfig);

  if (!config.success) {
    throw new InvalidConfigError(`safeql.config.ts is invalid: ${config.error.message}`);
  }

  return config.data;
}

function isConfigFileRuleOptions(options: Options): options is UserConfigFile {
  return "useConfigFile" in options;
}

export function defineConfig(config: Config) {
  return config;
}
