import { describe, expect, test } from 'vitest';
import fixForJsPlugins from './js_plugin_fixes.js';
import type { ESLint } from './types.js';

describe('fixForJsPlugins', () => {
  test('should fix @antfu/eslint-config', () => {
    class TestConfig extends Promise<any> {
      static get [Symbol.species]() {
        return Promise;
      }
      public plugins: string[];
      constructor(plugins: string[]) {
        super(() => {});
        this.plugins = plugins;
      }
      renamePlugins(plugins: Record<string, string>) {
        this.plugins = this.plugins.map((plugin) => plugins[plugin] || plugin);
        return this;
      }
    }
    // Create an instance of TestConfig
    const config = new TestConfig(['ts', 'next', 'test']);

    void fixForJsPlugins(config);

    expect(config.plugins.length).toBe(3);
    expect(config.plugins).toStrictEqual([
      '@typescript-eslint',
      '@next/next',
      'vitest',
    ]);
  });
});

describe('import/consistent-type-specifier-style in @antfu/eslint-config', () => {
  const rule = 'import/consistent-type-specifier-style';
  const pluginWithModes = (modes: string[]) =>
    ({
      rules: {
        'consistent-type-specifier-style': {
          meta: { schema: [{ type: 'string', enum: modes }] },
        },
      },
    }) as unknown as ESLint.Plugin;
  const importLite = pluginWithModes([
    'top-level',
    'inline',
    'prefer-top-level',
  ]);
  const importPlugin = pluginWithModes(['prefer-top-level', 'prefer-inline']);

  const migrate = async (plugin: ESLint.Plugin, mode: string) => {
    const configs: ESLint.Config[] = [
      { plugins: { import: plugin } },
      { rules: { [rule]: ['error', mode] } },
    ];
    const composer = { renamePlugins: () => Promise.resolve(configs) };
    const result = (await fixForJsPlugins(
      composer as unknown as ESLint.Config
    )) as ESLint.Config[];
    return result[1].rules?.[rule];
  };

  test.each([
    ['top-level', 'prefer-top-level'],
    ['inline', 'prefer-inline'],
    ['prefer-top-level', 'prefer-top-level-if-only-type-imports'],
  ])('maps import-lite `%s` to `%s`', async (from, to) => {
    expect(await migrate(importLite, from)).toStrictEqual(['error', to]);
  });

  test('keeps eslint-plugin-import `prefer-top-level`', async () => {
    expect(await migrate(importPlugin, 'prefer-top-level')).toStrictEqual([
      'error',
      'prefer-top-level',
    ]);
  });

  const fix = async (configs: ESLint.Config[]) => {
    const composer = { renamePlugins: () => Promise.resolve(configs) };
    const result = (await fixForJsPlugins(
      composer as unknown as ESLint.Config
    )) as ESLint.Config[];
    return result.map((c) => c.rules?.[rule]);
  };

  test('maps only configs that use import-lite when both plugins are registered', async () => {
    expect(
      await fix([
        {
          files: ['**/*.md'],
          plugins: { import: importPlugin },
          rules: { [rule]: ['error', 'prefer-top-level'] },
        },
        {
          plugins: { import: importLite },
          rules: { [rule]: ['error', 'top-level'] },
        },
        { rules: { [rule]: ['error', 'inline'] } },
      ])
    ).toStrictEqual([
      ['error', 'prefer-top-level'],
      ['error', 'prefer-top-level'],
      ['error', 'inline'],
    ]);
  });

  test('maps a rules object shared by two configs once', async () => {
    const rules: ESLint.Config['rules'] = { [rule]: ['error', 'top-level'] };
    expect(
      await fix([{ plugins: { import: importLite }, rules }, { rules }])
    ).toStrictEqual([
      ['error', 'prefer-top-level'],
      ['error', 'prefer-top-level'],
    ]);
  });
});
