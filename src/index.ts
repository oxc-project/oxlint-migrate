import type {
  ESLint,
  Options,
  OxlintConfig,
  OxlintConfigOverride,
} from './types.js';
import {
  detectEnvironmentByGlobals,
  transformEnvAndGlobals,
  warnAboutLargeRootGlobals,
} from './env_globals.js';
import { cleanUpOxlintConfig } from './cleanup.js';
import {
  transformIgnorePatterns,
  transformOverrideIgnores,
} from './ignorePatterns.js';
import {
  detectNeededRulesPlugins,
  resolveRuleOrder,
  transformRuleEntry,
} from './plugins_rules.js';
import { typeAwareRules } from './generated/rules.js';
import { detectSameOverride } from './overrides.js';
import fixForJsPlugins from './js_plugin_fixes.js';
import { processConfigFiles } from './files.js';
import { transformSettings, warnSettingsInOverride } from './settings.js';

// Ensure all keys are added.
const KEY_ORDER: (keyof OxlintConfig)[] = [
  '$schema',
  'plugins',
  'jsPlugins',
  'categories',
  'options',
  'env',
  'globals',
  'settings',
  'ignorePatterns',
  'rules',
  'overrides',
];

const buildConfig = (
  configs: ESLint.Config[],
  oxlintConfig?: OxlintConfig,
  options?: Options
): OxlintConfig => {
  if (options?.merge) configs = resolveRuleOrder(configs, options);
  if (oxlintConfig === undefined) {
    // when upgrading and no configuration is found, we use the default configuration from oxlint
    if (options?.merge) {
      oxlintConfig = {
        // use Oxlint's default plugins and check later
        plugins: ['oxc', 'typescript', 'unicorn'],
        categories: {
          correctness: 'warn',
        },
      };
    } else {
      // when no merge we start from 0 rules
      oxlintConfig = {
        $schema: './node_modules/oxlint/configuration_schema.json',
        // disable all plugins and check later
        plugins: [],
        categories: {
          // ToDo: for merge set the default category manuel when it is not found
          // ToDo: later we can remove it again
          // default category
          correctness: 'off',
        },
      };
    }
  }

  // when merge check if $schema is not defined,
  // the default config has already defined it
  if (oxlintConfig.$schema === undefined && options?.merge) {
    oxlintConfig.$schema = './node_modules/oxlint/configuration_schema.json';
  }

  // when upgrading check for env default
  // the default config has already defined it
  if (oxlintConfig.env?.builtin === undefined) {
    if (oxlintConfig.env === undefined) {
      oxlintConfig.env = {};
    }
    oxlintConfig.env.builtin = true;
  }

  // when merge use the existing overrides, or else create an empty one
  // copy them, so that `detectSameOverride` finds only those and not the ones added below
  const overrides: OxlintConfigOverride[] = options?.merge
    ? [...(oxlintConfig.overrides ?? [])]
    : [];

  // Build a global plugin registry from all configs so that alias resolution
  // works even when a plugin is declared in one config object and its rules
  // are used in a separate config object (cross-config aliased plugins).
  const globalPlugins: Record<string, ESLint.Plugin> = {};
  for (const config of configs) {
    if (config.plugins) {
      Object.assign(globalPlugins, config.plugins);
    }
  }

  for (const config of configs) {
    // we are ignoring oxlint eslint plugin
    if (config.name?.startsWith('oxlint/')) {
      continue;
    }

    // target the base config or create an override config
    let targetConfig: OxlintConfig | OxlintConfigOverride;

    if (config.files === undefined) {
      targetConfig = oxlintConfig;
    } else {
      const validFiles = processConfigFiles(config.files, options?.reporter);

      // If no valid files remain after filtering nested arrays, skip this config
      if (validFiles.length === 0) {
        continue;
      }

      targetConfig = {
        files: validFiles,
      };
      // `detectSameOverride` compares `excludeFiles`, so set it first
      transformOverrideIgnores(config, targetConfig, options);
      const [push, result] = detectSameOverride(oxlintConfig, targetConfig);

      if (push) {
        overrides.push(result);
      }
    }

    transformRuleEntry(
      config,
      targetConfig,
      config.files !== undefined ? oxlintConfig : undefined,
      options,
      config.files === undefined ? overrides : undefined,
      globalPlugins
    );
    transformEnvAndGlobals(config, targetConfig, options);

    // Transform ignore patterns and settings only for base config (oxlint doesn't support settings in overrides)
    if (config.files === undefined) {
      transformIgnorePatterns(config, oxlintConfig);
      transformSettings(config, oxlintConfig, options);
    } else {
      // Warn if settings are found in override configs
      warnSettingsInOverride(config, options);
    }

    // clean up overrides
    if ('files' in targetConfig) {
      detectNeededRulesPlugins(targetConfig);
      detectEnvironmentByGlobals(targetConfig);
      cleanUpOxlintConfig(targetConfig);
    }
  }

  oxlintConfig.overrides = overrides;

  detectNeededRulesPlugins(oxlintConfig);
  detectEnvironmentByGlobals(oxlintConfig);
  cleanUpOxlintConfig(oxlintConfig);
  warnAboutLargeRootGlobals(configs, oxlintConfig, options);

  // If the --type-aware flag is used and the output config contains any
  // type-aware rules, set the `typeAware` option to true.
  if (options?.typeAware) {
    const allOutputRules = [
      ...Object.keys(oxlintConfig.rules ?? {}),
      ...(oxlintConfig.overrides ?? []).flatMap((o) =>
        Object.keys(o.rules ?? {})
      ),
    ];
    if (allOutputRules.some((rule) => typeAwareRules.includes(rule))) {
      oxlintConfig.options = { ...oxlintConfig.options, typeAware: true };
    }
  }

  // Reorder keys so that we have a consistently-generated config.
  return Object.fromEntries(
    KEY_ORDER.filter((key) => key in oxlintConfig).map((key) => [
      key,
      oxlintConfig[key],
    ])
  ) as OxlintConfig;
};

const main = async (
  configs:
    | ESLint.Config
    | ESLint.Config[]
    | Promise<ESLint.Config>
    | Promise<ESLint.Config[]>,
  oxlintConfig?: OxlintConfig,
  options?: Options
): Promise<OxlintConfig> => {
  const resolved = await Promise.resolve(fixForJsPlugins(configs));
  const resolvedConfigs = Array.isArray(resolved) ? resolved : [resolved];

  return buildConfig(resolvedConfigs, oxlintConfig, options);
};

export default main;
