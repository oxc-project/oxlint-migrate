import * as rules from './generated/rules.js';
import type {
  ESLint,
  Options,
  OxlintConfig,
  OxlintConfigOrOverride,
  OxlintConfigOverride,
  OxlintCategory,
  OxlintConfigRuleSeverity,
} from './types.js';
import {
  eslintRulesToTypescriptEquivalents,
  normalizeRuleToCanonical,
  rulesPrefixesForPlugins,
  typescriptRulesExtendEslintRules,
} from './constants.js';
import {
  enableJsPluginRule,
  isIgnoredPluginRule,
  resolveJsPluginRuleName,
} from './jsPlugins.js';
import { processConfigFiles } from './files.js';
import { coversPatterns } from './glob.js';
import { buildUnsupportedRuleExplanations, isEqualDeep } from './utilities.js';

const allRules = Object.values(rules).flat();
const unsupportedRuleExplanations = buildUnsupportedRuleExplanations();
const OXFMT_SORTING_DOCS_URL =
  'https://oxc.rs/docs/guide/usage/formatter/sorting.html';
const oxfmtImportSortingRules = new Set([
  'sort-imports',
  'perfectionist/sort-imports',
]);

/**
 * checks if value is validSet, or if validSet is an array, check if value is first value of it
 */
const isValueInSet = (value: unknown, validSet: unknown[]) =>
  validSet.includes(value) ||
  (Array.isArray(value) && validSet.includes(value[0]));

/**
 * check if the value is "error", "warn", 1, 2, ["error", ...], ["warn", ...], [1, ...], or [2, ...]
 */
const isActiveValue = (value: unknown) =>
  isValueInSet(value, ['error', 'warn', 1, 2]);

export const isOffValue = (value: unknown) => isValueInSet(value, ['off', 0]);

const isWarnValue = (value: unknown) => isValueInSet(value, ['warn', 1]);

const isErrorValue = (value: unknown) => isValueInSet(value, ['error', 2]);

const isOxfmtImportSortingRule = (rule: string): boolean =>
  oxfmtImportSortingRules.has(rule);

const addOxfmtImportSortingWarning = (options?: Options): void => {
  options?.reporter?.addWarning(
    "ESLint import-sorting rules like `sort-imports` were not migrated because they conflict with Oxfmt's import sorting.\n" +
      "Use Oxfmt's `sortImports` formatter option instead. It is based on `eslint-plugin-perfectionist/sort-imports`, is disabled by default, and will need to be enabled.\n" +
      OXFMT_SORTING_DOCS_URL
  );
};

const normalizeSeverityValue = (
  value: ESLint.RuleConfig | undefined
): OxlintConfigRuleSeverity | undefined => {
  if (value === undefined) {
    return value;
  }

  if (isWarnValue(value)) {
    if (Array.isArray(value)) {
      value[0] = 'warn';
      return value;
    }

    return 'warn';
  } else if (isErrorValue(value)) {
    if (Array.isArray(value)) {
      value[0] = 'error';
      return value;
    }

    return 'error';
  }

  if (isOffValue(value)) {
    if (Array.isArray(value)) {
      value[0] = 'off';
      return value;
    }

    return 'off';
  }

  return undefined;
};

// Collect every rule-name form the rule may be stored under after override
// cleanup. `cleanUpOxlintConfig` rewrites override rule names via
// `replaceTypescriptAliasRules` (strips `@typescript-eslint/` for rules that
// extend a core ESLint rule) and `replaceCanonicalPluginPrefixes` (e.g.
// `@typescript-eslint/foo` to `typescript/foo`), so a later config disabling
// the rule under its original ESLint name must match either form.
const equivalentRuleNames = (rule: string): string[] => {
  const names = new Set<string>([rule, normalizeRuleToCanonical(rule)]);
  const tsPrefix = '@typescript-eslint/';
  if (rule.startsWith(tsPrefix)) {
    const eslintRule = rule.slice(tsPrefix.length);
    if (typescriptRulesExtendEslintRules.includes(eslintRule)) {
      names.add(eslintRule);
    }
  }
  return [...names];
};

// ESLint flat config: later configs override earlier ones for matching files.
// A base config (no files) matches ALL files and comes after earlier overrides,
// so it should "win" over any override that set this rule previously.
// In oxlint, overrides take precedence over root, so we must remove the rule
// from overrides to avoid the override incorrectly winning.
const removePreviousOverrideRule = (
  rule: string,
  eslintConfig: ESLint.Config,
  overrides?: OxlintConfigOverride[]
): void => {
  if (eslintConfig.files === undefined && overrides) {
    const names = equivalentRuleNames(rule);
    for (const override of overrides) {
      if (!override.rules) {
        continue;
      }
      for (const name of names) {
        if (name in override.rules) {
          delete override.rules[name];
        }
      }
    }
  }
};

/**
 * Merges a new rule configuration with an existing one, preserving options when
 * the new config only specifies a severity level.
 *
 * ESLint flat config behavior: When a rule is redefined with only a severity
 * (e.g., 'error'), the existing options should be preserved. Only when new
 * options are explicitly provided should they override the existing ones.
 *
 * Special case: When severity is 'off', options are not preserved since the
 * rule is disabled and options don't matter.
 *
 * @param existingConfig - The current rule configuration
 * @param newConfig - The new rule configuration to merge
 * @returns The merged rule configuration
 */
const mergeRuleConfig = (
  existingConfig: OxlintConfigRuleSeverity | undefined,
  newConfig: OxlintConfigRuleSeverity | undefined
): OxlintConfigRuleSeverity | undefined => {
  if (newConfig === undefined) {
    return existingConfig;
  }

  if (existingConfig === undefined) {
    return newConfig;
  }

  // If the new config turns the rule off, don't preserve options
  if (isOffValue(newConfig)) {
    return newConfig;
  }

  // If the new config is just a severity string/number and the existing config has options,
  // preserve the existing options and update the severity
  const newIsSimple = !Array.isArray(newConfig);
  const existingIsArray = Array.isArray(existingConfig);

  if (newIsSimple && existingIsArray && existingConfig.length > 1) {
    // New config is just a severity, existing has options
    // Return array with new severity but keep existing options
    return [newConfig, ...existingConfig.slice(1)];
  }

  // If new config is an array with only severity (length 1) and existing has options
  if (
    Array.isArray(newConfig) &&
    newConfig.length === 1 &&
    existingIsArray &&
    existingConfig.length > 1
  ) {
    // New config has severity only, existing has options
    // Return array with new severity but keep existing options
    return [newConfig[0], ...existingConfig.slice(1)];
  }

  // Otherwise, new config completely replaces the old one
  // This handles cases where:
  // - New config has explicit options (array with length > 1)
  // - Both are simple severity values
  // - Existing config is simple (no options to preserve)
  return newConfig;
};

const hasOptions = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 1;

const hasNegatedPattern = (patterns: string[]): boolean =>
  patterns.some((pattern) => pattern.startsWith('!'));

/** Whether `config` is known to apply to all files of `other`. */
const coversFilesOf = (
  config: ESLint.Config,
  other: ESLint.Config
): boolean => {
  const { files, ignores, basePath } = config;
  if (basePath && basePath !== other.basePath) return false;
  if (files === undefined) return true;
  if (other.files === undefined) return false;
  const otherIgnores = other.ignores ?? [];
  return (
    coversPatterns(
      processConfigFiles(files),
      processConfigFiles(other.files)
    ) &&
    (!ignores?.length ||
      isEqualDeep(ignores, otherIgnores) ||
      (!hasNegatedPattern([...ignores, ...otherIgnores]) &&
        coversPatterns(otherIgnores, ignores)))
  );
};

/** `config`, limited to the files that `other` also applies to if `ignores` can express that. */
const getSharedFiles = (
  config: ESLint.Config,
  other: ESLint.Config
): ESLint.Config => {
  const ignores = [
    ...new Set([...(config.ignores ?? []), ...(other.ignores ?? [])]),
  ];
  if (hasNegatedPattern(ignores)) return config;
  const shared = [
    { ...config, ignores },
    { ...config, files: other.files, basePath: other.basePath, ignores },
  ];
  return (
    shared.find(
      (item) => coversFilesOf(config, item) && coversFilesOf(other, item)
    ) ?? config
  );
};

/**
 * In a config that sets more than `ignores`, they only limit that config.
 * Turn its rules into an override, so that the `ignores` don't end up in `ignorePatterns`.
 */
const splitLocalIgnores = (config: ESLint.Config): ESLint.Config[] => {
  const { files, ignores, rules, name, basePath, plugins } = config;
  if (
    files ||
    !rules ||
    !ignores?.length ||
    // `excludeFiles` can't express these
    hasNegatedPattern(ignores)
  ) {
    return [config];
  }
  return [
    { ...config, ignores: undefined, rules: undefined },
    { name, basePath, plugins, files: ['**/*'], ignores, rules },
  ];
};

const getStrictness = (value: unknown): number =>
  isErrorValue(value) ? 2 : isWarnValue(value) ? 1 : 0;

const isSameRuleConfig = (a: unknown, b: unknown): boolean => {
  const strictness = getStrictness(a);
  if (strictness !== getStrictness(b)) return false;
  const getOptions = (value: unknown) =>
    Array.isArray(value) ? value.slice(1) : [];
  // Options don't matter when the rule is off.
  return strictness === 0 || isEqualDeep(getOptions(a), getOptions(b));
};

// `Object.hasOwn`, because a rule can be called `constructor`.
const toTypeAwareRule = (rule: string): string =>
  Object.hasOwn(eslintRulesToTypescriptEquivalents, rule)
    ? eslintRulesToTypescriptEquivalents[rule]
    : rule;

/** The name that `cleanUpOxlintConfig` writes the rule under. */
export const getOxlintRuleName = (rule: string, options?: Options): string => {
  const name = options?.typeAware ? toTypeAwareRule(rule) : rule;
  const eslintRule = name.replace(/^@typescript-eslint\//, '');
  return typescriptRulesExtendEslintRules.includes(eslintRule)
    ? eslintRule
    : normalizeRuleToCanonical(name);
};

/**
 * Give each rule the value that ESLint ends up with for the files of its config,
 * because `--merge` keeps the first value it finds for a built-in rule.
 */
export const resolveRuleOrder = (
  configs: ESLint.Config[],
  options: Options
): ESLint.Config[] => {
  configs = configs.flatMap(splitLocalIgnores);
  // The same object can be listed twice, so give each entry its own.
  configs = configs.map((config) => ({ ...config }));
  const ruleConfigs = configs.filter(
    (config) => config.rules && !config.name?.startsWith('oxlint/')
  );

  // Several ESLint rules can become one Oxlint rule.
  const eslintRules = new Map<string, Set<string>>();
  for (const { rules } of ruleConfigs) {
    for (const rule of Object.keys(rules!)) {
      const name = getOxlintRuleName(rule, options);
      eslintRules.set(name, (eslintRules.get(name) ?? new Set()).add(rule));
    }
  }

  const resolveRule = (rule: string, applied: ESLint.Config[]) => {
    let result: OxlintConfigRuleSeverity | undefined;
    // ESLint keeps the options until a config sets new ones, even if the rule is off in between.
    let withOptions: OxlintConfigRuleSeverity | undefined;
    for (const { rules } of applied) {
      const value = normalizeSeverityValue(rules![rule]);
      if (value === undefined) continue;
      result = mergeRuleConfig(withOptions, value);
      if (hasOptions(value)) withOptions = value;
    }
    return result;
  };
  const resolveStrictest = (names: string[], applied: ESLint.Config[]) =>
    names
      .map((name) => ({ name, value: resolveRule(name, applied) }))
      .reduce((a, b) =>
        getStrictness(b.value) > getStrictness(a.value) ? b : a
      );

  /**
   * The override of `config` wins over those of earlier configs, also where ESLint has another value:
   * an earlier config can set the other name of the rule, or options that a severity keeps.
   * Returns the earlier configs to repeat after it.
   */
  const getConfigsToRepeat = (
    config: ESLint.Config,
    names: string[],
    value: unknown,
    isLowered: boolean
  ): ESLint.Config[] => {
    const index = ruleConfigs.indexOf(config);
    const earlier = ruleConfigs
      .slice(0, index)
      .filter(
        (other) =>
          other.files &&
          !coversFilesOf(other, config) &&
          names.some((name) => Object.hasOwn(other.rules!, name))
      )
      .map((other) => getSharedFiles(other, config));
    const isForAllFiles = processConfigFiles(config.files).includes('**/*');
    const repeated: ESLint.Config[] = [];
    for (const [i, other] of earlier.entries()) {
      const following = earlier.slice(i + 1);
      // The last config with the same files has the final value.
      if (
        following.some(
          (next) => coversFilesOf(next, other) && coversFilesOf(other, next)
        )
      ) {
        continue;
      }
      const isNarrower = coversFilesOf(config, other);
      const final = resolveStrictest(
        names,
        ruleConfigs.filter(
          (applied, position) =>
            (position <= index || !applied.files) &&
            coversFilesOf(applied, other)
        )
      );
      // When it is unknown whether the files overlap, only keep a later root config from lowering the earlier value.
      const isReplaced = isNarrower
        ? !isSameRuleConfig(final.value, value)
        : (isLowered || isForAllFiles) &&
          !Object.hasOwn(config.rules!, final.name) &&
          getStrictness(final.value) > getStrictness(value);
      // Repeating a config would undo those after it, so repeat them too, if their value is known.
      const isSafe = following.every(
        (next) => coversFilesOf(next, other) || coversFilesOf(config, next)
      );
      if ((isReplaced && isSafe) || (isNarrower && repeated.length > 0)) {
        const { files, ignores, basePath } = other;
        const repeat: ESLint.Config = {
          files,
          ignores,
          basePath,
          plugins: { ...config.plugins, ...other.plugins },
          rules: { [final.name]: final.value as ESLint.RuleConfig },
        };
        // Broader files go first.
        const position = repeated.findIndex((next) =>
          coversFilesOf(repeat, next)
        );
        repeated.splice(
          position === -1 ? repeated.length : position,
          0,
          repeat
        );
      }
    }
    return repeated;
  };

  return configs.flatMap((config) => {
    const index = ruleConfigs.indexOf(config);
    if (index === -1) return [config];
    const earlier = ruleConfigs.slice(0, index);
    const applied = ruleConfigs.filter((other) => coversFilesOf(other, config));
    const laterRoot = ruleConfigs
      .slice(index + 1)
      .filter((other) => !other.files && applied.includes(other));

    // A later root config replaces the value, but keeps the options if it sets none.
    const ownRules = Object.keys(config.rules!).filter(
      (rule) =>
        !laterRoot.some(({ rules }) => Object.hasOwn(rules!, rule)) ||
        (hasOptions(config.rules![rule]) &&
          !laterRoot.some(({ rules }) => hasOptions(rules![rule])) &&
          isActiveValue(resolveRule(rule, applied)))
    );

    const rules: ESLint.RulesRecord = {};
    const repeated: ESLint.Config[] = [];
    for (const oxlintRule of new Set(
      ownRules.map((rule) => getOxlintRuleName(rule, options))
    )) {
      // `@typescript-eslint/` sorts first, so that rule wins when both are equally strict.
      const names = [...eslintRules.get(oxlintRule)!].sort();
      const own = names.filter((name) => ownRules.includes(name));
      let result = resolveStrictest(own, applied);
      const strictest = resolveStrictest([...own, ...names], applied);
      if (strictest.name !== result.name) {
        const isOff = isOffValue(result.value);
        // Turning off a rule that was never on leaves the other rule on.
        // Earlier configs for the same files already have the final value.
        if (
          isOff &&
          !earlier.some(
            (other) =>
              !(
                other.files &&
                applied.includes(other) &&
                coversFilesOf(config, other)
              ) && own.some((name) => isActiveValue(other.rules![name]))
          )
        ) {
          continue;
        }
        // Use the stricter value, unless an earlier config with other `files` may have changed that rule for some of these files.
        const setters = ruleConfigs.filter(
          (other) =>
            Object.hasOwn(other.rules!, strictest.name) &&
            (applied.includes(other) ||
              ((config.files || config.basePath) && earlier.includes(other)))
        );
        const others = setters.slice(
          setters.findLastIndex((other) => applied.includes(other)) + 1
        );
        if (
          others.every(({ rules }) =>
            isOff
              ? isActiveValue(rules![strictest.name])
              : getStrictness(rules![strictest.name]) >=
                getStrictness(strictest.value)
          )
        ) {
          result = strictest;
        }
      }
      rules[result.name] = result.value as ESLint.RuleConfig;
      if (config.files) {
        const before = resolveStrictest(
          own,
          applied.filter((other) => !laterRoot.includes(other))
        );
        repeated.push(
          ...getConfigsToRepeat(
            config,
            names,
            result.value,
            getStrictness(before.value) > getStrictness(result.value)
          )
        );
      }
    }
    return [{ ...config, rules }, ...repeated];
  });
};

export const transformRuleEntry = (
  eslintConfig: ESLint.Config,
  targetConfig: OxlintConfigOrOverride,
  baseConfig?: OxlintConfig,
  options?: Options,
  overrides?: OxlintConfigOverride[],
  globalPlugins?: Record<string, ESLint.Plugin> | null
): void => {
  if (eslintConfig.rules === undefined) {
    return;
  }

  if (targetConfig.rules === undefined) {
    targetConfig.rules = {};
  }

  // Merge global plugins with local config plugins, with local taking priority.
  // This allows alias resolution when a plugin is registered in one config
  // object but its rules are used in a separate config object.
  const effectivePlugins: Record<string, ESLint.Plugin> | null | undefined =
    globalPlugins
      ? { ...globalPlugins, ...eslintConfig.plugins }
      : eslintConfig.plugins;

  for (const [originalRule, config] of Object.entries(eslintConfig.rules)) {
    // When --type-aware is enabled, remap ESLint rules to their @typescript-eslint
    // equivalents that oxlint supports as type-aware rules.
    const rule = options?.typeAware
      ? toTypeAwareRule(originalRule)
      : originalRule;

    const normalizedConfig = normalizeSeverityValue(config)!;
    // Look the options up by the name the rule is written under.
    convertRuleOptions(
      isIgnoredPluginRule(rule)
        ? rule
        : resolveJsPluginRuleName(rule, effectivePlugins),
      normalizedConfig
    );

    if (isOxfmtImportSortingRule(rule)) {
      if (isActiveValue(normalizedConfig)) {
        addOxfmtImportSortingWarning(options);
      }
      continue;
    }

    // removing rules from previous "overrides"
    // only works on non-merge because `overrides` is already prefilled from previous result.
    if (!options?.merge) {
      removePreviousOverrideRule(rule, eslintConfig, overrides);
      // Also try the resolved name in case the rule was stored under a
      // renamed prefix by a previous enableJsPluginRule call.
      if (options?.jsPlugins) {
        const resolved = resolveJsPluginRuleName(rule, effectivePlugins);
        if (resolved !== rule) {
          removePreviousOverrideRule(resolved, eslintConfig, overrides);
        }
      }
    }

    // Normalize to canonical Oxlint name for lookups against the generated
    // rules list (e.g. "@next/next/foo" → "nextjs/foo").
    const canonicalRule = normalizeRuleToCanonical(rule);

    if (allRules.includes(canonicalRule)) {
      if (!options?.withNursery && rules.nurseryRules.includes(canonicalRule)) {
        if (!isOffValue(normalizedConfig)) {
          options?.reporter?.markSkipped(rule, 'nursery');
        }
        continue;
      }

      if (!options?.typeAware && rules.typeAwareRules.includes(canonicalRule)) {
        if (!isOffValue(normalizedConfig)) {
          options?.reporter?.markSkipped(rule, 'type-aware');
        }
        continue;
      }

      if (options?.merge) {
        // when merge, only override if not exists
        // for non merge override it because eslint/typescript rules
        if (!(rule in targetConfig.rules)) {
          targetConfig.rules[rule] = normalizedConfig;
        }
      } else {
        // Merge the new config with the existing one to preserve options
        // For file overrides, also check the base config for existing rules
        const existingConfig =
          rule in targetConfig.rules
            ? targetConfig.rules[rule]
            : baseConfig?.rules?.[rule];
        targetConfig.rules[rule] = mergeRuleConfig(
          existingConfig,
          normalizedConfig
        )!; // TODO: check for undefined
      }
    } else {
      // For unsupported rules, when jsPlugins is enabled, always try to map
      // them to a JS plugin rule, regardless of severity (including 'off').
      if (options?.jsPlugins) {
        // If the rule is disabled, in base config, avoid enabling the jsPlugin to prevent noise.
        if (isOffValue(normalizedConfig)) {
          // Use the resolved (potentially renamed) rule name for consistency
          // with enabled rules that go through enableJsPluginRule.
          const resolvedRule = resolveJsPluginRuleName(rule, effectivePlugins);
          if (eslintConfig.files === undefined) {
            // base config: drop disabled rule entirely
            delete targetConfig.rules[resolvedRule];
          } else {
            // override: keep the disabled rule and add the jsPlugin
            // so oxlint can resolve the rule name
            if (!isIgnoredPluginRule(rule)) {
              enableJsPluginRule(
                targetConfig,
                resolvedRule,
                normalizedConfig,
                effectivePlugins
              );
            }
          }
          // also remove any previously queued unsupported report for base
          if (eslintConfig.files === undefined) {
            options?.reporter?.removeSkipped(rule, 'js-plugins');
            options?.reporter?.removeSkipped(rule, 'not-implemented');
            options?.reporter?.removeSkipped(rule, 'unsupported');
          }
          continue;
        }

        if (
          !enableJsPluginRule(
            targetConfig,
            rule,
            normalizedConfig,
            effectivePlugins
          )
        ) {
          const category = unsupportedRuleExplanations[rule]
            ? 'unsupported'
            : 'not-implemented';
          options?.reporter?.markSkipped(rule, category);
        }
        continue;
      }

      // Non-jsPlugins path or failed jsPlugin mapping: handle disabled rules
      if (!isActiveValue(normalizedConfig)) {
        // if rule is disabled, remove it.
        if (isOffValue(normalizedConfig)) {
          delete targetConfig.rules[rule];
        }
        // only remove the reporter diagnostics when it is in a base config.
        if (eslintConfig.files === undefined) {
          options?.reporter?.removeSkipped(rule, 'not-implemented');
          options?.reporter?.removeSkipped(rule, 'unsupported');
        }
        continue;
      }

      if (!options?.jsPlugins && !isIgnoredPluginRule(rule)) {
        options?.reporter?.markSkipped(rule, 'js-plugins');
        continue;
      }

      // Active unsupported rule: mark as skipped
      const category = unsupportedRuleExplanations[rule]
        ? 'unsupported'
        : 'not-implemented';
      options?.reporter?.markSkipped(rule, category);
    }
  }
};

export const detectNeededRulesPlugins = (
  targetConfig: OxlintConfigOrOverride
): void => {
  if (targetConfig.rules === undefined) {
    return;
  }

  if (targetConfig.plugins === undefined || targetConfig.plugins === null) {
    targetConfig.plugins = [];
  }

  for (const rule of Object.keys(targetConfig.rules)) {
    // eslint rule has no / prefix and is supported by oxlint out of the box
    if (!rule.includes('/')) {
      continue;
    }

    for (const [prefix, plugin] of Object.entries(rulesPrefixesForPlugins)) {
      if (
        rule.startsWith(`${prefix}/`) &&
        !targetConfig.plugins.includes(plugin)
      ) {
        targetConfig.plugins.push(plugin);
      }
    }
  }

  // only in overrides cleanup plugins, in root we want to disable the default ones
  if ('files' in targetConfig && targetConfig.plugins.length === 0) {
    delete targetConfig.plugins;
  }
};

export const cleanUpUselessOverridesPlugins = (config: OxlintConfig): void => {
  if (config.overrides === undefined) {
    return;
  }

  if (config.plugins !== undefined && config.plugins !== null) {
    for (const override of config.overrides) {
      if (override.plugins === undefined || override.plugins === null) {
        continue;
      }

      override.plugins = override.plugins.filter(
        (overridePlugin) => !config.plugins!.includes(overridePlugin)
      );

      if (override.plugins.length === 0) {
        delete override.plugins;
      }
    }
  }
};

export const cleanUpUselessOverridesRules = (config: OxlintConfig): void => {
  if (config.overrides === undefined) {
    return;
  }

  for (let i = 0; i < config.overrides.length; i++) {
    const current = config.overrides[i];

    // Merge consecutive overrides with the same files and excludeFiles into prev
    // and splice out current.
    // Non-consecutive same-files overrides must NOT be merged — intervening
    // overrides with overlapping file patterns would change precedence.
    if (i > 0) {
      const previous = config.overrides[i - 1];
      if (
        isEqualDeep(previous.files, current.files) &&
        isEqualDeep(previous.excludeFiles, current.excludeFiles)
      ) {
        mergeOverrideProperties(previous, current);
        config.overrides.splice(i, 1);
        i -= 2; // re-process prev (merge may have changed root-matching)
        continue;
      }
    }

    // Remove rules matching root config
    removeRootMatchingRules(config, i);
  }
};

/** Merge all properties from `source` into `target` (same-files overrides). */
export const mergeOverrideProperties = (
  target: OxlintConfigOverride,
  source: OxlintConfigOverride
): void => {
  // Rules: last-wins per key
  if (source.rules) {
    target.rules = { ...target.rules, ...source.rules };
  }

  // Array properties: union
  if (source.plugins) {
    target.plugins = [
      ...new Set([...(target.plugins ?? []), ...source.plugins]),
    ];
  }
  if (source.jsPlugins) {
    target.jsPlugins = [
      ...new Set([...(target.jsPlugins ?? []), ...source.jsPlugins]),
    ];
  }

  // Object properties: last-wins per key
  if (source.env) {
    target.env = { ...target.env, ...source.env };
  }
  if (source.globals) {
    target.globals = { ...target.globals, ...source.globals };
  }
  if (source.categories) {
    target.categories = { ...target.categories, ...source.categories };
  }
};

/**
 * Remove rules from `config.overrides[overrideIndex]` that match root config,
 * unless a previous override also has the rule (meaning it overrides root with
 * a different value — same-as-root rules are removed earlier in the loop).
 */
const removeRootMatchingRules = (
  config: OxlintConfig,
  overrideIndex: number
): void => {
  const override = config.overrides![overrideIndex];

  if (!override.rules || !config.rules) {
    return;
  }

  for (const [rule, settings] of Object.entries(override.rules)) {
    if (config.rules[rule] === settings) {
      const previousOverrideHasRule = config
        .overrides!.slice(0, overrideIndex)
        .some((prev) => prev.rules?.[rule] !== undefined);
      if (!previousOverrideHasRule) {
        delete override.rules[rule];
      }
    }
  }

  if (Object.keys(override.rules).length === 0) {
    delete override.rules;
  }
};

export const cleanUpRulesWhichAreCoveredByCategory = (
  config: OxlintConfigOrOverride
): void => {
  if (config.rules === undefined || config.categories === undefined) {
    return;
  }

  const enabledCategories: OxlintCategory[] = Object.entries(config.categories)
    .filter(([, severity]) => severity === 'warn' || severity === 'error')
    .map(([category]) => category as OxlintCategory);

  for (const [rule, settings] of Object.entries(config.rules)) {
    for (const category of enabledCategories) {
      // check if the rule is inside the enabled category
      if (
        `${category}Rules` in rules &&
        (rules[`${category}Rules`] as string[]).includes(rule)
      ) {
        // check if the severity is the same. only check when no custom config is passed
        if (
          settings === config.categories[category] ||
          (Array.isArray(settings) &&
            settings.length === 1 &&
            settings[0] === config.categories[category])
        ) {
          delete config.rules[rule];
        }
      }
    }
  }
};

const getEnabledCategories = (config: OxlintConfig): OxlintCategory[] => {
  if (config.categories === undefined) {
    return ['correctness'];
  }
  const categories: OxlintCategory[] = Object.entries(config.categories)
    .filter(([, severity]) => severity === 'warn' || severity === 'error')
    .map(([category]) => category as OxlintCategory);

  // special case: when correctness is not defined, we consider it enabled
  if (Object.keys(config.categories).includes('correctness')) {
    return categories;
  }

  return [...categories, 'correctness'];
};

const isRuleInEnabledCategory = (
  rule: string,
  enabledCategories: OxlintCategory[]
): boolean => {
  for (const category of enabledCategories) {
    if (
      `${category}Rules` in rules &&
      rules[`${category}Rules`].includes(rule)
    ) {
      return true;
    }
  }
  return false;
};

export const cleanUpDisabledRootRules = (config: OxlintConfig): void => {
  if (config.rules === undefined) {
    return;
  }

  const enabledCategories = getEnabledCategories(config);

  for (const [rule, settings] of Object.entries(config.rules)) {
    if (
      isOffValue(settings) &&
      !isRuleInEnabledCategory(rule, enabledCategories)
    ) {
      delete config.rules[rule];
    }
  }
};

export const replaceTypescriptAliasRules = (
  config: OxlintConfigOrOverride
): void => {
  if (config.rules === undefined) {
    return;
  }
  for (const rule of Object.keys(config.rules)) {
    const prefix = '@typescript-eslint/';
    if (!rule.startsWith(prefix)) {
      continue;
    }

    const eslintRule = rule.slice(prefix.length);

    if (!typescriptRulesExtendEslintRules.includes(eslintRule)) {
      continue;
    }

    config.rules[eslintRule] = config.rules[rule];

    // delete ts rule
    delete config.rules[rule];
  }

  // cleanup
  if (Object.keys(config.rules).length === 0) {
    delete config.rules;
  }
};

/**
 * Renames rules from an ESLint plugin prefix to the canonical Oxlint plugin prefix.
 */
const replaceRulePrefix = (
  config: OxlintConfigOrOverride,
  oldPrefix: string,
  newPrefix: string
): void => {
  if (config.rules === undefined) {
    return;
  }

  for (const rule of Object.keys(config.rules)) {
    if (!rule.startsWith(`${oldPrefix}/`)) {
      continue;
    }

    const canonicalRule = `${newPrefix}/${rule.slice(oldPrefix.length + 1)}`;

    config.rules[canonicalRule] = config.rules[rule];
    delete config.rules[rule];
  }
};

/**
 * Renames all ESLint plugin prefixes to their canonical Oxlint equivalents,
 * driven by the `rulesPrefixesForPlugins` mapping in constants.ts.
 *
 * This should run AFTER `replaceTypescriptAliasRules` so that rules which
 * extend core ESLint rules have already been stripped of their prefix.
 */
export const replaceCanonicalPluginPrefixes = (
  config: OxlintConfigOrOverride
): void => {
  for (const [prefix, plugin] of Object.entries(rulesPrefixesForPlugins)) {
    if (prefix !== plugin) {
      replaceRulePrefix(config, prefix, plugin);
    }
  }
};

type RuleOptions = Record<string, unknown>;
const renameOption = (from: string, to: string) => (options: RuleOptions) =>
  Object.fromEntries(
    Object.entries(options).map(([key, value]) => [
      key === from ? to : key,
      value,
    ])
  );
// ESLint uses `maximum || max`.
const renameMaximum = ({ maximum, ...rest }: RuleOptions) =>
  maximum ? { ...rest, max: maximum } : rest;
const constructorKinds = new Map([
  ['private-constructors', 'privateConstructors'],
  ['protected-constructors', 'protectedConstructors'],
]);
const convertConstructors = (options: RuleOptions) => {
  const { allow } = options;
  if (!Array.isArray(allow)) return options;
  const converted = allow.map((kind) => constructorKinds.get(kind) ?? kind);
  return { ...options, allow: converted };
};

const optionConverters: Record<string, (options: RuleOptions) => RuleOptions> =
  {
    'import/no-cycle': (options: RuleOptions) => {
      // Oxlint has no depth limit when maxDepth is omitted.
      const depth = options.maxDepth;
      if (depth !== Infinity && depth !== '∞') return options;
      const { maxDepth: _, ...rest } = options;
      return rest;
    },
    'import/no-duplicates': renameOption('prefer-inline', 'preferInline'),
    complexity: renameMaximum,
    'max-params': renameMaximum,
    'typescript/max-params': renameMaximum,
    'no-extra-boolean-cast': renameOption(
      'enforceForLogicalOperands',
      'enforceForInnerExpressions'
    ),
    'typescript/no-empty-function': convertConstructors,
  };

const convertRuleOptions = (rule: string, entry: OxlintConfigRuleSeverity) => {
  const convert = optionConverters[normalizeRuleToCanonical(rule)];
  if (!convert || !Array.isArray(entry)) return;
  const options = entry[1];
  if (!options || typeof options !== 'object') return;
  entry[1] = convert(options as RuleOptions);
};
