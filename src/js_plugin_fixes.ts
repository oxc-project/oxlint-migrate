import { dirname } from 'node:path';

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

// Package names ESLint uses for plugins: `eslint-plugin-foo`, `@foo/eslint-plugin(-bar)`
const eslintPluginPackage = /^(?:@[^/]+\/)?eslint-plugin(?:-|$)/;

const isModuleNotFound = (error: unknown): boolean =>
  (error as { code?: unknown } | undefined)?.code === 'MODULE_NOT_FOUND';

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
    _load: (
      request: string,
      parent?: { filename?: string | null },
      ...args: unknown[]
    ) => any;
    // `require.resolve` ends up here. `@rushstack/eslint-patch` makes ESLint look for plugins
    // next to the config which needs them, so the mock has to provide that too.
    _resolveFilename: (request: string, ...args: unknown[]) => string;
  };
  const Module = await import('module');
  const mod = (Module.default || Module) as ModuleType;
  const originalLoad = mod._load;
  const originalResolveFilename = mod._resolveFilename;
  const patchedConfigs = new Set<string>();

  mod._load = function (request, parent, ...args) {
    if (request && request.includes('@rushstack/eslint-patch')) {
      if (parent?.filename) {
        patchedConfigs.add(parent.filename);
      }
      // Return a harmless mock to avoid side effects
      return {};
    }
    return originalLoad.apply(mod, [request, parent, ...args]);
  };

  const resolveFilename: ModuleType['_resolveFilename'] = function (
    request,
    ...args
  ) {
    try {
      return originalResolveFilename.apply(mod, [request, ...args]);
    } catch (error) {
      if (isModuleNotFound(error) && eslintPluginPackage.test(request)) {
        for (const config of patchedConfigs) {
          try {
            return originalResolveFilename.apply(mod, [
              request,
              null,
              false,
              { paths: [dirname(config)] },
            ]);
          } catch {
            // try the next config
          }
        }
      }
      throw error;
    }
  };
  mod._resolveFilename = resolveFilename;

  return () => {
    mod._load = originalLoad;
    patchedConfigs.clear();
    // `eslint-config-next` wraps this function too, do not remove its wrapper.
    if (mod._resolveFilename === resolveFilename) {
      mod._resolveFilename = originalResolveFilename;
    }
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
