import { coversPatterns } from './glob.js';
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
      rules: new Map(
        Object.entries(override.rules ?? {}).map(([rule, value]) => [
          getRuleName(rule),
          value,
        ])
      ),
      env: new Set(Object.keys(override.env ?? {})),
      globals: new Set(Object.keys(override.globals ?? {})),
    }));
  /** Whether an override after `override` gives the files of `migrated` another value. */
  const isReplacedLater = (
    override: OxlintConfigOverride,
    migrated: OxlintConfigOverride,
    name: string,
    value: unknown
  ) =>
    overrides.slice(overrides.indexOf(override) + 1).some((later) => {
      const rule = Object.entries(later.rules ?? {}).find(
        ([key]) => getRuleName(key) === name
      );
      if (!rule || isEqualDeep(rule[1], value)) return false;
      const before = existing.find((entry) => entry.override === later);
      return (
        // A migrated value comes from an earlier ESLint config.
        !before?.rules.has(name) ||
        (coversPatterns(later.files, migrated.files) &&
          (!later.excludeFiles?.length ||
            isEqualDeep(later.excludeFiles, migrated.excludeFiles)))
      );
    });

  return {
    /**
     * Remove the rules that an existing override sets for the same files.
     * An earlier migration can have joined the files of several overrides, so also look for the same value for more files.
     */
    removeExistingRules: (migrated: OxlintConfigOverride): void => {
      for (const [rule, value] of Object.entries(migrated.rules ?? {})) {
        const name = getRuleName(rule);
        const isExisting = existing.some(
          ({ override, rules }) =>
            rules.has(name) &&
            (hasSameFiles(override, migrated) ||
              (isEqualDeep(override.excludeFiles, migrated.excludeFiles) &&
                isEqualDeep(rules.get(name), value) &&
                migrated.files.every((file) => override.files.includes(file)) &&
                !isReplacedLater(override, migrated, name, value)))
        );
        if (isExisting) delete migrated.rules![rule];
      }
    },

    add: (migrated: OxlintConfigOverride): void => {
      const matches = existing.filter(({ override }) =>
        hasSameFiles(override, migrated)
      );
      for (const key of ['env', 'globals'] as const) {
        const values = migrated[key];
        if (!values) continue;
        for (const name of Object.keys(values)) {
          if (matches.some((entry) => entry[key].has(name))) {
            delete values[name];
          }
        }
        if (Object.keys(values).length === 0) delete migrated[key];
      }

      const match = matches.at(0);
      if (match === undefined) {
        overrides.push(migrated);
        return;
      }

      // Another migrated override can already set the same rules, environments or globals.
      // This one comes later in ESLint, so it has to stay after it.
      const rules = Object.keys(migrated.rules ?? {});
      const isSetLater = overrides
        .slice(overrides.indexOf(match.override) + 1)
        .some((override) => {
          const before = existing.find((entry) => entry.override === override);
          const isNew = (key: 'rules' | 'env' | 'globals', name: string) =>
            Object.hasOwn(override[key] ?? {}, name) &&
            !before?.[key].has(name);
          // An environment can also set globals, so treat both as one.
          return (
            rules.some((rule) => isNew('rules', rule)) ||
            ((migrated.env || migrated.globals) &&
              (['env', 'globals'] as const).some((key) =>
                Object.keys(override[key] ?? {}).some((name) =>
                  isNew(key, name)
                )
              ))
          );
        });
      if (isSetLater) {
        overrides.push(migrated);
        return;
      }

      mergeOverrideProperties(match.override, migrated);
    },
  };
};
