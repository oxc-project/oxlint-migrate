import { mergeOverrideProperties } from './plugins_rules.js';
import type { OxlintConfigOverride } from './types.js';
import { isEqualDeep } from './utilities.js';

const hasSameFiles = (a: OxlintConfigOverride, b: OxlintConfigOverride) =>
  isEqualDeep(a.files, b.files) && isEqualDeep(a.excludeFiles, b.excludeFiles);

/**
 * Returns two steps to add a migrated override to `overrides`, which starts with the overrides of the existing Oxlint config.
 * The values of an existing override with the same files win over the migrated ones.
 */
export const createOverrideMerger = (
  overrides: OxlintConfigOverride[],
  getRuleName: (rule: string) => string
) => {
  // only when override has no categories to avoid merging rules which requires a plugin
  const existing = overrides
    .filter(({ categories }) => categories === undefined)
    .map((override) => ({
      override,
      // copies, because migrated values are added to `override`
      rules: new Set(Object.keys(override.rules ?? {}).map(getRuleName)),
      env: { ...override.env },
      globals: { ...override.globals },
    }));
  const isExistingRule = (override: OxlintConfigOverride, rule: string) =>
    existing.some(
      (entry) => entry.override === override && entry.rules.has(rule)
    );

  return {
    /** Remove the rules that an existing override sets for the same files. */
    removeExistingRules: (migrated: OxlintConfigOverride): void => {
      const matches = existing.filter(({ override }) =>
        hasSameFiles(override, migrated)
      );
      for (const rule of Object.keys(migrated.rules ?? {})) {
        if (matches.some(({ rules }) => rules.has(getRuleName(rule)))) {
          delete migrated.rules![rule];
        }
      }
    },

    add: (migrated: OxlintConfigOverride): void => {
      const match = existing.find(({ override }) =>
        hasSameFiles(override, migrated)
      );
      if (match === undefined) {
        overrides.push(migrated);
        return;
      }

      // Another migrated override can already set one of the rules. This one comes later in ESLint, so it has to stay after it.
      const rules = Object.keys(migrated.rules ?? {});
      const isSetLater = overrides
        .slice(overrides.indexOf(match.override) + 1)
        .some((override) =>
          rules.some(
            (rule) =>
              override.rules !== undefined &&
              Object.hasOwn(override.rules, rule) &&
              !isExistingRule(override, rule)
          )
        );
      if (isSetLater) {
        overrides.push(migrated);
        return;
      }

      const { override, env, globals } = match;
      mergeOverrideProperties(override, migrated);
      if (override.env) Object.assign(override.env, env);
      if (override.globals) Object.assign(override.globals, globals);
    },
  };
};
