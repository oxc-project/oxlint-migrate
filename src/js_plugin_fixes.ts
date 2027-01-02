import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sharedConfigPlugins } from './jsPlugins.js';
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
  original?: ESLint.Plugin;
  filePath?: string;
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

// `@eslint/eslintrc` is installed in the project, possibly more than once, and has
// a CommonJS and an ES module build. Find the one which is loading the config now.
const findConfigArrayFactory = ():
  | { factory: ConfigArrayFactory; isESM: boolean }
  | undefined => {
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

  const file = files.find(
    (file) =>
      file &&
      /[\\/]@eslint[\\/]eslintrc[\\/](?:dist[\\/]eslintrc\.cjs|lib[\\/]config-array-factory\.js)$/.test(
        file
      )
  );
  if (!file) {
    return undefined;
  }

  // It is already loaded, so this only reads it from the module cache.
  const exports = createRequire(import.meta.url)(
    file.startsWith('file:') ? fileURLToPath(file) : file
  );
  const isESM = !file.endsWith('.cjs');
  return {
    factory: (isESM ? exports : exports.Legacy).ConfigArrayFactory.prototype,
    isESM,
  };
};

/**
 * `@rushstack/eslint-patch` makes ESLint look for plugins next to the config which
 * needs them, before it looks in the project. It only patches the CommonJS build.
 * The ES module build keeps looking in the project first, and there the config's own
 * plugins are the fallback, because pnpm does not make them reachable from the project.
 */
const loadPluginsNextToConfig = (
  factory: ConfigArrayFactory,
  isESM: boolean
): (() => void) => {
  const original = factory._loadPlugin;

  factory._loadPlugin = function (name, ctx) {
    const inProject = original.call(this, name, ctx);
    if (!ctx.filePath || (isESM && !isMissing(inProject))) {
      return inProject;
    }

    const nextToConfig = original.call(this, name, {
      ...ctx,
      pluginBasePath: dirname(ctx.filePath),
    });
    if (isMissing(nextToConfig)) {
      return inProject;
    }
    if (nextToConfig.original && nextToConfig.filePath !== inProject.filePath) {
      sharedConfigPlugins.set(
        nextToConfig.original,
        inProject.original?.rules ?? {}
      );
    }
    return nextToConfig;
  };

  return () => {
    factory._loadPlugin = original;
  };
};

/**
 * @link https://github.com/oxc-project/oxlint-migrate/issues/160
 */
const fixForNextEslintConfig = async (): Promise<() => void> => {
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
  const restoreFactories = new Map<ConfigArrayFactory, () => void>();

  mod._load = function (request: string, ...args: unknown[]) {
    if (request && request.includes('@rushstack/eslint-patch')) {
      const found = findConfigArrayFactory();
      if (found && !restoreFactories.has(found.factory)) {
        restoreFactories.set(
          found.factory,
          loadPluginsNextToConfig(found.factory, found.isESM)
        );
      }
      // Return a harmless mock to avoid side effects
      return {};
    }
    return originalLoad.apply(mod, [request, ...args]);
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

export const preFixForJsPlugins = (): Promise<() => void> => {
  return fixForNextEslintConfig();
};
