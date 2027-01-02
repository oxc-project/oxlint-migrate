import { createRequire } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { pluginsToCheck } from './jsPlugins.js';
import type { ESLint } from './types.js';

type PossibleConfigs =
  | ESLint.Config
  | ESLint.Config[]
  | Promise<ESLint.Config>
  | Promise<ESLint.Config[]>;

// https://github.com/9romise/eslint-plugin-import-lite/blob/v0.6.0/src/rules/consistent-type-specifier-style/README.md
const importLiteTypeSpecifierModes: Record<string, string> = {
  'top-level': 'prefer-top-level',
  inline: 'prefer-inline',
  'prefer-top-level': 'prefer-top-level-if-only-type-imports',
};

const isImportLite = (plugin: ESLint.Plugin | undefined): boolean => {
  const rule = plugin?.rules?.['consistent-type-specifier-style'] as
    | { meta?: { schema?: { enum?: unknown }[] } }
    | undefined;
  const modes = rule?.meta?.schema?.[0]?.enum;
  return Array.isArray(modes) && modes.includes('top-level');
};

const fixImportLiteTypeSpecifierStyle = (
  config: ESLint.Config
): ESLint.Config => {
  const rule = 'import/consistent-type-specifier-style';
  const entry = config.rules?.[rule];
  if (!Array.isArray(entry) || typeof entry[1] !== 'string') {
    return config;
  }

  const [severity, mode, ...rest] = entry;
  const mapped = importLiteTypeSpecifierModes[mode];
  if (mapped === undefined) {
    return config;
  }

  return {
    ...config,
    rules: { ...config.rules, [rule]: [severity, mapped, ...rest] },
  };
};

/**
 * @link https://github.com/antfu/eslint-config?tab=readme-ov-file#plugins-renaming
 */
const fixForAntfuEslintConfig = (config: PossibleConfigs): PossibleConfigs => {
  if ('renamePlugins' in config && typeof config.renamePlugins === 'function') {
    return config
      .renamePlugins({
        ts: '@typescript-eslint',
        test: 'vitest',
        next: '@next/next',
        style: '@stylistic',
      })
      .then((configs: ESLint.Config[]) => {
        // A config without its own `import` plugin uses the registered one,
        // but only when there is no other to choose from.
        const importPlugins = new Set(
          configs.map((c) => c.plugins?.import).filter(Boolean)
        );
        const fallback =
          importPlugins.size === 1 ? [...importPlugins][0] : undefined;
        configs.forEach((c, i) => {
          if (isImportLite(c.plugins?.import ?? fallback)) {
            // `extends` can leave several configs sharing one `rules` object, so copy.
            configs[i] = fixImportLiteTypeSpecifierStyle(c);
          }
        });
        return configs;
      });
  }

  return config;
};

type LoadedPlugin = {
  id: string;
  error?: { messageTemplate?: string } | null;
};

// The private part of `@eslint/eslintrc` which loads the plugins for `FlatCompat`.
type ConfigArrayFactory = {
  _loadPlugin: (
    name: string,
    ctx: { filePath: string; pluginBasePath: string }
  ) => LoadedPlugin;
};

const isMissing = (plugin: LoadedPlugin): boolean =>
  plugin.error?.messageTemplate === 'plugin-missing';

const eslintrcESM =
  /[\\/]@eslint[\\/]eslintrc[\\/]lib[\\/]config-array-factory\.js$/;

// The ES module build of `@eslint/eslintrc` which the ESLint config most likely imports.
const importConfigArrayFactory = async (
  eslintConfigPath: string
): Promise<ConfigArrayFactory | undefined> => {
  try {
    const cjs = createRequire(eslintConfigPath).resolve('@eslint/eslintrc');
    const esm = join(dirname(cjs), '../lib/config-array-factory.js');
    return (await import(pathToFileURL(esm).href)).ConfigArrayFactory.prototype;
  } catch {
    // not installed, or not reachable from the ESLint config
    return undefined;
  }
};

// A dependency can bring its own `@eslint/eslintrc`. Find its ES module build when it is
// loading a shared config right now.
const findConfigArrayFactoryInStack = (): ConfigArrayFactory | undefined => {
  // oxlint-disable-next-line typescript/unbound-method -- only saved to restore it
  const { prepareStackTrace, stackTraceLimit } = Error;
  let files: (string | null | undefined)[];
  try {
    Error.stackTraceLimit = Infinity;
    Error.prepareStackTrace = (_, callSites) =>
      callSites.map((callSite) => callSite.getFileName());
    files = new Error().stack as unknown as typeof files;
  } finally {
    Error.prepareStackTrace = prepareStackTrace;
    Error.stackTraceLimit = stackTraceLimit;
  }

  const file = files.find((file) => file && eslintrcESM.test(file));
  if (!file) {
    return undefined;
  }
  try {
    // It is already loaded, so this only reads it from the module cache.
    return createRequire(import.meta.url)(
      file.startsWith('file:') ? fileURLToPath(file) : file
    ).ConfigArrayFactory.prototype;
  } catch {
    // `require` of ES modules can be disabled. There is no other way to get it before the
    // shared config needs its plugins, so they are only looked up in the project then.
    return undefined;
  }
};

/**
 * `@rushstack/eslint-patch` makes ESLint look for plugins next to the config which
 * needs them, before it looks in the project. It only patches the CommonJS build.
 * The ES module build keeps looking in the project first, and there the config's own
 * plugins are the fallback, because pnpm does not make them reachable from the project.
 */
const loadPluginsNextToConfig = (
  factory: ConfigArrayFactory,
  isESM: boolean,
  outputDir: string
): (() => void) => {
  const original = factory._loadPlugin;

  const loadPlugin: typeof original = function (
    this: ConfigArrayFactory,
    name,
    ctx
  ) {
    const loadFromProject = () => original.call(this, name, ctx);
    if (!ctx.filePath) {
      return loadFromProject();
    }

    // Only load the second copy when the first is missing, plugins can have side effects.
    const inProject = isESM ? loadFromProject() : undefined;
    if (inProject && !isMissing(inProject)) {
      return inProject;
    }
    const nextToConfig = original.call(this, name, {
      ...ctx,
      pluginBasePath: dirname(ctx.filePath),
    });
    return isMissing(nextToConfig)
      ? (inProject ?? loadFromProject())
      : nextToConfig;
  };

  factory._loadPlugin = function (name, ctx) {
    const plugin = loadPlugin.call(this, name, ctx);
    pluginsToCheck.set(plugin.id, outputDir);
    return plugin;
  };

  return () => {
    factory._loadPlugin = original;
  };
};

/**
 * @link https://github.com/oxc-project/oxlint-migrate/issues/160
 */
const fixForNextEslintConfig = async (
  eslintConfigPath: string,
  outputDir: string
): Promise<() => void> => {
  // this fix can only be done in `Node.js` environment.
  // `module` does only exist there.
  if ('Deno' in globalThis || 'Bun' in globalThis) {
    return () => {};
  }

  type ModuleType = typeof import('module') & {
    // `_load` is Node.js's internal module loading function. We access this private API here
    // to intercept and mock the loading of '@rushstack/eslint-patch', preventing side effects
    // during ESLint config processing. This is necessary because there is no public API for this.
    _load: (request: string, ...args: unknown[]) => any;
  };
  const Module = await import('module');
  const mod = (Module.default || Module) as ModuleType;
  const originalLoad = mod._load;

  // The factories which are known so far, and if they are from the ES module build.
  const factories = new Map<ConfigArrayFactory, boolean>();
  const restoreFactories = new Map<ConfigArrayFactory, () => void>();
  let isPatchRequested = false;
  let isSearching = false;

  const addFactory = (
    factory: ConfigArrayFactory | undefined,
    isESM: boolean
  ) => {
    if (factory) {
      factories.set(factory, isESM);
    }
    if (!isPatchRequested) {
      return;
    }
    for (const [known, isKnownESM] of factories) {
      if (!restoreFactories.has(known)) {
        restoreFactories.set(
          known,
          loadPluginsNextToConfig(known, isKnownESM, outputDir)
        );
      }
    }
  };
  const addFactoryInStack = () => {
    // The search calls `require` too
    if (!isSearching) {
      isSearching = true;
      addFactory(findConfigArrayFactoryInStack(), true);
      isSearching = false;
    }
  };
  addFactory(await importConfigArrayFactory(eslintConfigPath), true);

  mod._load = function (request: string, ...args: unknown[]) {
    if (request && request.includes('@rushstack/eslint-patch')) {
      isPatchRequested = true;
      addFactoryInStack();
      // Return a harmless mock to avoid side effects
      return {};
    }
    if (isPatchRequested && isAbsolute(request)) {
      // `@eslint/eslintrc` loads shared configs by their path, so it can be in the stack.
      addFactoryInStack();
    }
    const exports = originalLoad.apply(mod, [request, ...args]);
    if (request === '@eslint/eslintrc') {
      addFactory(exports?.Legacy?.ConfigArrayFactory?.prototype, false);
    }
    return exports;
  };

  return () => {
    mod._load = originalLoad;
    restoreFactories.forEach((restore) => restore());
  };
};

export default function fixForJsPlugins(
  configs: PossibleConfigs
): PossibleConfigs {
  return fixForAntfuEslintConfig(configs);
}

/**
 * @param eslintConfigPath path of the ESLint config which will be loaded
 * @param outputDir folder of the generated config, Oxlint loads `jsPlugins` from there
 */
export const preFixForJsPlugins = (
  eslintConfigPath: string,
  outputDir: string
): Promise<() => void> => {
  return fixForNextEslintConfig(eslintConfigPath, outputDir);
};
