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
  mod._load = function (request: string, ...args: unknown[]) {
    if (request && request.includes('@rushstack/eslint-patch')) {
      // Return a harmless mock to avoid side effects
      return {};
    }
    return originalLoad.apply(mod, [request, ...args]);
  };

  return () => {
    mod._load = originalLoad;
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
