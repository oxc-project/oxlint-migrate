import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { rulesPrefixesForPlugins } from './constants.js';
import type {
  ESLint,
  OxlintConfigOrOverride,
  OxlintConfigRuleSeverity,
} from './types.js';

const ignorePlugins = new Set<string>([
  ...Object.keys(rulesPrefixesForPlugins),
  ...Object.values(rulesPrefixesForPlugins),
  'local', // ToDo: handle local plugin rules
]);

const tryResolvePackage = (packageName: string): boolean => {
  try {
    import.meta.resolve(packageName);
    return true;
  } catch {
    return false;
  }
};

// Cache resolved plugin names to avoid repeated module resolution.
const pluginNameCache = new Map<string, string>();

/**
 * Resolves the npm package name for an ESLint plugin given its scope name.
 *
 * For scoped plugin names (starting with `@`), the mapping is unambiguous:
 *   - `@scope`     -> `@scope/eslint-plugin`
 *   - `@scope/sub` -> `@scope/eslint-plugin-sub`
 *
 * For non-scoped names, the npm package could follow either convention:
 *   - `eslint-plugin-{name}` (e.g. `eslint-plugin-mocha`)
 *   - `@{name}/eslint-plugin` (e.g. `@e18e/eslint-plugin`)
 *
 * We try to resolve both candidates against the installed packages and
 * use the one that is actually present, falling back to the standard
 * `eslint-plugin-{name}` convention when neither can be resolved.
 */
const resolveEslintPluginName = (pluginName: string): string => {
  const cached = pluginNameCache.get(pluginName);
  if (cached !== undefined) {
    return cached;
  }

  let result: string;

  if (pluginName.startsWith('@')) {
    // Scoped plugin. If it contains a sub-id (e.g. @scope/id), map to @scope/eslint-plugin-id
    const [scope, maybeSub] = pluginName.split('/');
    if (maybeSub) {
      result = `${scope}/eslint-plugin-${maybeSub}`;
    } else {
      // Plain scoped plugin (e.g. @stylistic)
      result = `${scope}/eslint-plugin`;
    }
  } else {
    // For non-scoped plugins, try to resolve the actual installed package.
    const standardName = `eslint-plugin-${pluginName}`;
    const scopedName = `@${pluginName}/eslint-plugin`;

    if (tryResolvePackage(standardName)) {
      result = standardName;
    } else if (tryResolvePackage(scopedName)) {
      result = scopedName;
    } else {
      // Neither resolves; fall back to standard convention.
      result = standardName;
    }
  }

  pluginNameCache.set(pluginName, result);
  return result;
};

const extractPluginId = (ruleId: string): string | undefined => {
  // ESLint rule ids are either "core" (no slash) or "<plugin>/<rule>".
  // For scoped plugin ids, the plugin id can itself contain a slash, e.g.
  //   @stylistic/ts/member-delimiter-style -> pluginId = @stylistic/ts
  //   @eslint-community/eslint-comments/disable-enable-pair -> pluginId = @eslint-community/eslint-comments
  const firstSlash = ruleId.indexOf('/');
  if (firstSlash === -1) {
    return;
  }

  if (ruleId.startsWith('@')) {
    // Find the second slash which separates pluginId and rule name
    const secondSlash = ruleId.indexOf('/', firstSlash + 1);
    if (secondSlash !== -1) {
      return ruleId.substring(0, secondSlash);
    }
  }

  // Unscoped plugin: pluginId is before the first slash
  return ruleId.substring(0, firstSlash);
};

export const isIgnoredPluginRule = (ruleId: string): boolean => {
  const pluginName = extractPluginId(ruleId);
  // Return true because the rule comes from core ESLint, and so
  // should not be considered a plugin rule.
  if (pluginName === undefined) {
    return true;
  }
  return ignorePlugins.has(pluginName);
};

/**
 * Derives the npm package name for a plugin from its `meta.name` field.
 *
 * If `meta.name` already looks like a full npm package name (contains
 * "eslint-plugin"), it is returned as-is.  Otherwise it is fed through
 * {@link resolveEslintPluginName} for the usual heuristic resolution.
 */
const resolveFromMetaName = (metaName: string): string => {
  if (metaName.includes('eslint-plugin')) {
    return metaName;
  }
  return resolveEslintPluginName(metaName);
};

// Prefer the plugin's own meta.name when available; fall back to heuristic.
const resolvePackageName = (
  pluginName: string,
  plugins?: Record<string, ESLint.Plugin> | null
): string => {
  const metaName = plugins?.[pluginName]?.meta?.name;
  return metaName
    ? resolveFromMetaName(metaName)
    : resolveEslintPluginName(pluginName);
};

let oxlintDir: string | undefined;

/**
 * Checks for all rules of JS plugins if Oxlint can load them from this folder, which is
 * the one of the generated config. This is needed when `@rushstack/eslint-patch` is used:
 * ESLint then finds plugins where Oxlint finds no copy or another copy of them.
 */
export const checkJsPluginsFrom = (dir: string | undefined): void => {
  oxlintDir = dir;
};

const outputMarker = 'oxlint-migrate:';

// Runs an ES module script which calls `print` once, and returns what it printed.
const runScript = (
  script: string,
  cwd: string,
  nodeArgs: string[] = [],
  env = process.env
): string | undefined => {
  const { stdout } = spawnSync(
    process.execPath,
    [
      ...nodeArgs,
      '--input-type=module',
      '--eval',
      `import { writeSync } from 'node:fs';
      const print = (text) => writeSync(1, '\\n${outputMarker}' + text + '\\n');
      ${script}
      process.exit();`,
    ],
    { cwd, env, encoding: 'utf8', timeout: 60_000 }
  );
  return stdout
    ?.split('\n')
    .find((line) => line.startsWith(outputMarker))
    ?.slice(outputMarker.length);
};

// The `name` in the `package.json`, which is different for npm aliases.
const readPackageName = (
  packageName: string,
  dir: string
): string | undefined => {
  const packageDir = createRequire(join(dir, 'noop.js'))
    .resolve.paths(packageName)
    ?.map((path) => join(path, packageName))
    .find((path) => existsSync(path));
  if (packageDir === undefined) {
    // Yarn PnP has no `node_modules`
    return packageName;
  }
  try {
    return JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
      .name;
  } catch {
    return undefined;
  }
};

const oxlintRulesCache = new Map<string, Set<string>>();

/**
 * Returns the full names of the rules which Oxlint registers for a package in `jsPlugins`.
 *
 * Oxlint uses the default export of `import`, and prefers the plugin's `meta.name` to the
 * name of the package. Only a new process can import from another folder, and it keeps
 * side effects of the plugin away from the migration.
 */
const getRulesForOxlint = (packageName: string, dir: string): Set<string> => {
  const key = `${dir}\0${packageName}`;
  const cached = oxlintRulesCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  // Prints nothing only when Node.js itself fails.
  const resolve = `
    let url = '';
    try { url = import.meta.resolve(${JSON.stringify(packageName)}); } catch {}
    print(url);`;
  // Oxlint does not use custom conditions, and not the `node-addons` condition.
  const env = {
    ...process.env,
    NODE_OPTIONS: process.env.NODE_OPTIONS?.replace(
      /(^|\s)(?:--conditions|-C)(?:=|\s+)\S+/g,
      ''
    ),
  };
  const url =
    // The flag breaks a `NODE_OPTIONS` which preloads a native addon.
    runScript(resolve, dir, ['--no-addons'], env) ??
    runScript(resolve, dir, [], env);
  const output =
    url &&
    runScript(
      // Oxlint can't run rules which are only a function
      `const { meta, rules } = (await import(${JSON.stringify(url)})).default;
      print(JSON.stringify({
        name: meta?.name,
        rules: Object.keys(rules).filter(
          (name) => typeof (rules[name]?.create ?? rules[name]?.createOnce) === 'function'
        ),
      }));`,
      process.cwd()
    );
  const plugin: { name?: string; rules: string[] } = output
    ? JSON.parse(output)
    : { rules: [] };
  const name = plugin.name ?? readPackageName(packageName, dir);
  const prefix =
    name &&
    deriveRulePrefix(
      name.replace(/(^|\/)oxlint-plugin(?=-|$)/, '$1eslint-plugin')
    );
  const rules = new Set(
    prefix ? plugin.rules.map((rule) => `${prefix}/${rule}`) : []
  );
  oxlintRulesCache.set(key, rules);
  return rules;
};

/**
 * Returns true if Oxlint would reject the rule, because it can't load it from `jsPlugins`.
 */
export const isMissingInOxlint = (
  rule: string,
  plugins?: Record<string, ESLint.Plugin> | null
): boolean => {
  const pluginName = extractPluginId(rule);
  if (
    oxlintDir === undefined ||
    pluginName === undefined ||
    ignorePlugins.has(pluginName)
  ) {
    return false;
  }
  const packageName = resolvePackageName(pluginName, plugins);
  return !getRulesForOxlint(packageName, oxlintDir).has(
    resolveJsPluginRuleName(rule, plugins)
  );
};

/**
 * Derives the rule-ID prefix that an npm package exposes.
 *
 * Examples:
 *   `eslint-plugin-react-dom`        -> `react-dom`
 *   `eslint-plugin-mocha`            -> `mocha`
 *   `@stylistic/eslint-plugin`       -> `@stylistic`
 *   `@stylistic/eslint-plugin-ts`    -> `@stylistic/ts`
 */
const deriveRulePrefix = (packageName: string): string => {
  if (packageName.startsWith('@')) {
    const slashIdx = packageName.indexOf('/');
    const scope = packageName.substring(0, slashIdx);
    const rest = packageName.substring(slashIdx + 1);
    if (rest === 'eslint-plugin') {
      return scope;
    }
    if (rest.startsWith('eslint-plugin-')) {
      return `${scope}/${rest.substring('eslint-plugin-'.length)}`;
    }
    return packageName;
  }
  if (packageName.startsWith('eslint-plugin-')) {
    return packageName.substring('eslint-plugin-'.length);
  }
  return packageName;
};

/**
 * Resolves the canonical rule name for a jsPlugin rule.
 *
 * When a plugin is registered under an alias (e.g. `@eslint-react/dom`) but
 * its `meta.name` reveals a different canonical package (`eslint-plugin-react-dom`),
 * the rule must be rewritten so that oxlint can match it to the loaded plugin.
 *
 * For example:
 *   `@eslint-react/dom/no-find-dom-node` -> `react-dom/no-find-dom-node`
 */
export const resolveJsPluginRuleName = (
  rule: string,
  plugins?: Record<string, ESLint.Plugin> | null
): string => {
  const pluginName = extractPluginId(rule);
  if (pluginName === undefined) {
    return rule;
  }

  const metaName = plugins?.[pluginName]?.meta?.name;
  if (!metaName || !metaName.includes('eslint-plugin')) {
    return rule;
  }

  const canonicalPrefix = deriveRulePrefix(metaName);
  if (canonicalPrefix === pluginName) {
    return rule;
  }

  // Replace the alias prefix with the canonical prefix
  const ruleSuffix = rule.substring(pluginName.length + 1); // +1 for the '/'
  return `${canonicalPrefix}/${ruleSuffix}`;
};

// Enables the given rule in the target configuration, ensuring that the
// corresponding ESLint plugin is included in the `jsPlugins` array.
//
// This will add the jsPlugin if it is not already present.
export const enableJsPluginRule = (
  targetConfig: OxlintConfigOrOverride,
  rule: string,
  ruleEntry: OxlintConfigRuleSeverity | undefined,
  plugins?: Record<string, ESLint.Plugin> | null
): boolean => {
  const pluginName = extractPluginId(rule);

  if (pluginName === undefined) {
    return false;
  }

  if (ignorePlugins.has(pluginName)) {
    return false;
  }

  if (targetConfig.jsPlugins === undefined || targetConfig.jsPlugins === null) {
    targetConfig.jsPlugins = [];
  }

  const eslintPluginName = resolvePackageName(pluginName, plugins);

  if (!targetConfig.jsPlugins.includes(eslintPluginName)) {
    targetConfig.jsPlugins.push(eslintPluginName);
  }

  // Rewrite the rule name if the plugin is registered under an alias.
  const resolvedRule = resolveJsPluginRuleName(rule, plugins);

  targetConfig.rules = targetConfig.rules ?? {};
  targetConfig.rules[resolvedRule] = ruleEntry!; // TODO: handle undefined ruleEntry if needed
  return true;
};

/**
 * Returns true if any rule name matches the given jsPlugin package.
 *
 * Handles aliased plugins where the ESLint registration name differs from the
 * canonical prefix derived from the npm package name:
 *  - `@e18e/eslint-plugin` → prefix `@e18e`, but rules may use `e18e/`
 *  - `@eslint/eslint-plugin-markdown` → prefix `@eslint/markdown`, but rules
 *    may use `markdown/`
 */
const hasRulesForPlugin = (
  ruleNames: string[],
  pluginPackage: string
): boolean => {
  const prefix = deriveRulePrefix(pluginPackage);
  if (ruleNames.some((rule) => rule.startsWith(`${prefix}/`))) {
    return true;
  }
  // When the derived prefix is scoped, the plugin may have been registered
  // without the scope in the ESLint config:
  //   `@scope`      → also check `scope/`
  //   `@scope/name` → also check `name/`
  if (prefix.startsWith('@')) {
    const slashIdx = prefix.indexOf('/');
    const unscoped =
      slashIdx === -1 ? prefix.substring(1) : prefix.substring(slashIdx + 1);
    return ruleNames.some((rule) => rule.startsWith(`${unscoped}/`));
  }
  return false;
};

/**
 * Removes jsPlugin entries that have no corresponding rules left in the config.
 *
 * This can happen when an earlier ESLint config enables a plugin rule (adding the
 * jsPlugin) but a later config (e.g. eslint-config-prettier) turns all of that
 * plugin's rules off (deleting them from the rules object).
 */
export const cleanUpUnusedJsPlugins = (
  config: OxlintConfigOrOverride
): void => {
  if (
    config.jsPlugins === undefined ||
    config.jsPlugins === null ||
    config.jsPlugins.length === 0
  ) {
    return;
  }

  const ruleNames = Object.keys(config.rules ?? {});

  config.jsPlugins = config.jsPlugins.filter((entry) => {
    const packageName = typeof entry === 'string' ? entry : entry.specifier;
    return hasRulesForPlugin(ruleNames, packageName);
  });

  if (config.jsPlugins.length === 0) {
    delete config.jsPlugins;
  }
};
