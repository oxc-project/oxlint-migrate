import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { defineConfig } from 'eslint/config';
import main from './index.js';
import type { ESLint, OxlintConfig, OxlintConfigOverride } from './types.js';
import { DefaultReporter } from './reporter.js';
import globals from 'globals';

describe('main', () => {
  test('basic', async () => {
    const result = await main([
      {
        rules: {
          'no-magic-numbers': 'error',
        },
      },
    ]);

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      plugins: [],
      rules: {
        'no-magic-numbers': 'error',
      },
    });
  });

  test('merge without an existing Oxlint config uses the default plugins', async () => {
    const result = await main(
      [
        {
          rules: {
            'no-unused-vars': 'error',
          },
        },
      ],
      undefined,
      { merge: true }
    );

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'warn',
      },
      env: {
        builtin: true,
      },
      plugins: ['oxc', 'typescript', 'unicorn'],
      rules: {
        'no-unused-vars': 'error',
      },
    });
  });

  const unusedVarsOptions = { argsIgnorePattern: '^_' };

  test.each([
    ['uses a later off', ['error', 'off'], 'off'],
    ['uses a later error', [0, 2], 'error'],
    [
      'keeps options with a severity-only array',
      [['warn', unusedVarsOptions], [2]],
      ['error', unusedVarsOptions],
    ],
    [
      'keeps options when a rule is turned back on',
      [['warn', unusedVarsOptions], 'off', 'error'],
      ['error', unusedVarsOptions],
    ],
    [
      'keeps options that come with off',
      [['off', unusedVarsOptions], 'error'],
      ['error', unusedVarsOptions],
    ],
  ] satisfies [string, ESLint.RuleConfig[], ESLint.RuleConfig][])(
    'merge root rules %s',
    async (_, values, expected) => {
      const result = await main(
        values.map((value) => ({ rules: { 'no-unused-vars': value } })),
        undefined,
        { merge: true }
      );

      expect(result.rules?.['no-unused-vars']).toEqual(expected);
    }
  );

  test.each([
    ['no-unused-vars', '@typescript-eslint/no-unused-vars', 'no-unused-vars'],
    [
      'dot-notation',
      '@typescript-eslint/dot-notation',
      'typescript/dot-notation',
    ],
    [
      '@typescript-eslint/dot-notation',
      'dot-notation',
      'typescript/dot-notation',
    ],
  ])(
    'merge root rules keeps %s on when %s is off',
    async (active, inactive, outputRule) => {
      const result = await main(
        [{ rules: { [inactive]: 'off' } }, { rules: { [active]: 'error' } }],
        undefined,
        { merge: true, typeAware: true }
      );

      expect(result.rules?.[outputRule]).toBe('error');
    }
  );

  test('merge root rules keeps the rules of a config that is listed twice', async () => {
    const shared: ESLint.Config = { rules: { 'no-debugger': 'error' } };
    const result = await main(
      [shared, { rules: { eqeqeq: 'error' } }, shared],
      undefined,
      { merge: true }
    );

    expect(result.rules).toEqual({ eqeqeq: 'error', 'no-debugger': 'error' });
  });

  test.each([
    ['import', 'import-x'],
    ['import-x', 'import'],
  ])(
    'merge root rules keeps a rule on when %s is off for earlier files and %s is on',
    async (inactive, active) => {
      const result = await main(
        [
          { files: ['**/*.ts'], rules: { [`${inactive}/no-cycle`]: 'off' } },
          { rules: { [`${active}/no-cycle`]: 'error' } },
        ],
        undefined,
        { merge: true }
      );

      expect(result.overrides).toBeUndefined();
      expect(result.rules?.['import/no-cycle']).toBe('error');
    }
  );

  test('merge root rules keeps the plugin of each rule', async () => {
    const result = await main(
      [
        {
          ignores: ['src/**'],
          plugins: { check: { meta: { name: 'eslint-plugin-mocha' } } },
          rules: { 'check/max-top-level-suites': 'error' },
        },
        {
          files: ['src/**/*.js'],
          plugins: { check: { meta: { name: 'eslint-plugin-regexp' } } },
          rules: { 'check/no-lazy-ends': 'error' },
        },
      ],
      undefined,
      { merge: true, jsPlugins: true }
    );

    expect(result.overrides?.[0].rules).toEqual({
      'mocha/max-top-level-suites': 'error',
    });
  });

  test('merge root rules preserves an existing Oxlint value', async () => {
    const result = await main(
      [
        { rules: { '@typescript-eslint/no-unused-vars': 'off' } },
        { rules: { 'no-unused-vars': 'error' } },
      ],
      { rules: { 'no-unused-vars': ['warn', unusedVarsOptions] } },
      { merge: true }
    );

    expect(result.rules?.['no-unused-vars']).toEqual([
      'warn',
      unusedVarsOptions,
    ]);
  });

  test('merge root rules removes a rule from earlier files', async () => {
    const scoped: ESLint.Config = {
      files: ['**/*.ts'],
      rules: { 'prefer-const': 'error' },
    };
    const result = await main(
      [scoped, { rules: { 'prefer-const': 'off' } }],
      undefined,
      { merge: true }
    );

    expect(result.overrides).toBeUndefined();
    expect(scoped.rules).toEqual({ 'prefer-const': 'error' });
  });

  test('merge root rules removes both names of an earlier files rule', async () => {
    const result = await main(
      [
        {
          files: ['**/*.ts'],
          rules: {
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': 'error',
          },
        },
        {
          rules: {
            '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
          },
        },
      ],
      undefined,
      { merge: true }
    );

    expect(result.overrides).toBeUndefined();
    expect(result.rules?.['no-unused-vars']).toEqual([
      'error',
      unusedVarsOptions,
    ]);
  });

  test.each([
    ['sets the severity', ['error']],
    ['turns the rule off and on', ['off', 'error']],
  ] satisfies [string, ESLint.RuleConfig[]][])(
    'merge root rules keeps the options of earlier files when a later config %s',
    async (_, values) => {
      const result = await main(
        [
          {
            files: ['**/*.js'],
            rules: { 'no-unused-vars': ['warn', unusedVarsOptions] },
          },
          ...values.map((value) => ({ rules: { 'no-unused-vars': value } })),
        ],
        undefined,
        { merge: true }
      );

      expect(result.overrides).toEqual([
        {
          files: ['**/*.js'],
          rules: { 'no-unused-vars': ['error', unusedVarsOptions] },
        },
      ]);
      expect(result.rules?.['no-unused-vars']).toBe('error');
    }
  );

  test.each([
    ['@typescript-eslint/no-unused-vars', 'no-unused-vars', 'no-unused-vars'],
    [
      'dot-notation',
      '@typescript-eslint/dot-notation',
      'typescript/dot-notation',
    ],
  ])(
    'merge root rules turns on %s of earlier files when a later config turns on %s',
    async (inactive, active, outputRule) => {
      const result = await main(
        [
          { files: ['**/*.ts'], rules: { [inactive]: 'off' } },
          { rules: { [active]: 'error' } },
        ],
        undefined,
        { merge: true, typeAware: true }
      );

      expect(result.overrides).toBeUndefined();
      expect(result.rules?.[outputRule]).toBe('error');
    }
  );

  test.each([
    ['is off', ['off']],
    ['goes on and off', ['error', 'off']],
  ] satisfies [string, ESLint.RuleConfig[]][])(
    'merge root rules keeps the core rule of earlier files when the TypeScript rule %s',
    async (_, values) => {
      const result = await main(
        [
          { files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } },
          ...values.map((value) => ({
            rules: { '@typescript-eslint/no-unused-vars': value },
          })),
        ],
        undefined,
        { merge: true }
      );

      expect(result.overrides).toEqual([
        { files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } },
      ]);
      expect(result.rules?.['no-unused-vars']).toBe('off');
    }
  );

  const ts = ['**/*.ts'];
  const testTs = ['**/*.test.ts'];
  const core = 'no-unused-vars';
  const tsRule = '@typescript-eslint/no-unused-vars';

  test.each([
    [
      'uses the stricter of both rules',
      [
        { files: ts, rules: { [core]: 'error' } },
        { rules: { [tsRule]: 'warn' } },
      ],
      'warn',
      [{ files: ts, rules: { [core]: 'error' } }],
    ],
    [
      'uses the TypeScript rule when both are equally strict',
      [
        { rules: { [core]: 'off' } },
        {
          files: ts,
          rules: { [core]: 'error', [tsRule]: ['error', unusedVarsOptions] },
        },
      ],
      undefined,
      [
        {
          files: ts,
          rules: { [core]: ['error', unusedVarsOptions] },
          plugins: ['typescript'],
        },
      ],
    ],
    [
      'uses the rule that is still on',
      [
        { rules: { [tsRule]: 'error' } },
        { files: ts, rules: { [tsRule]: 'off' } },
        { rules: { [core]: 'warn' } },
      ],
      'error',
      [{ files: ts, rules: { [core]: 'warn' } }],
    ],
    [
      'keeps the core rule on in the same config',
      [{ files: ts, rules: { [core]: 'error', [tsRule]: 'off' } }],
      undefined,
      [{ files: ts, rules: { [core]: 'error' } }],
    ],
    [
      'keeps the TypeScript rule on in a later config with the same files',
      [
        { files: ts, rules: { [tsRule]: 'error' } },
        { files: ts, rules: { [core]: 'off' } },
      ],
      undefined,
      [{ files: ts, rules: { [core]: 'error' }, plugins: ['typescript'] }],
    ],
    [
      'turns the rule off when other files turned off the core rule',
      [
        { rules: { [core]: 'error' } },
        { files: ts, rules: { [core]: 'off', [tsRule]: 'warn' } },
        { files: testTs, rules: { [tsRule]: 'off' } },
      ],
      'error',
      [
        { files: ts, rules: { [core]: 'warn' }, plugins: ['typescript'] },
        { files: testTs, rules: { [core]: 'off' }, plugins: ['typescript'] },
      ],
    ],
    [
      'keeps the core rule on when only the TypeScript rule is turned off',
      [
        { rules: { [core]: 'error' } },
        { files: ['**/*.js'], rules: { [core]: 'warn' } },
        { files: ts, rules: { [tsRule]: 'off' } },
      ],
      'error',
      [{ files: ['**/*.js'], rules: { [core]: 'warn' } }],
    ],
    [
      'keeps the options of the last files when a later root config sets the severity',
      [
        { rules: { [core]: ['error', unusedVarsOptions] } },
        { files: ts, rules: { [core]: ['error', { args: 'none' }] } },
        { files: testTs, rules: { [core]: ['error', unusedVarsOptions] } },
        { rules: { [core]: 'warn' } },
      ],
      ['warn', unusedVarsOptions],
      [
        { files: ts, rules: { [core]: ['warn', { args: 'none' }] } },
        { files: testTs, rules: { [core]: ['warn', unusedVarsOptions] } },
      ],
    ],
    [
      'uses the values of an earlier config that lists the same files and more',
      [
        {
          files: ['**/*.js', '**/*.ts'],
          rules: { [core]: 'off', [tsRule]: ['error', unusedVarsOptions] },
        },
        { files: ts, rules: { [core]: 'off', [tsRule]: 'warn' } },
      ],
      undefined,
      [
        {
          files: ['**/*.js', '**/*.ts'],
          rules: { [core]: ['error', unusedVarsOptions] },
          plugins: ['typescript'],
        },
        {
          files: ts,
          rules: { [core]: ['warn', unusedVarsOptions] },
          plugins: ['typescript'],
        },
      ],
    ],
    [
      'keeps the root options when only the severity changes',
      [
        { rules: { [core]: ['error', unusedVarsOptions] } },
        { files: ts, rules: { [core]: 'warn' } },
      ],
      ['error', unusedVarsOptions],
      [{ files: ts, rules: { [core]: ['warn', unusedVarsOptions] } }],
    ],
    [
      'drops the core rule and its options when a later root config turns it off',
      [
        { files: ts, rules: { [tsRule]: 'error' } },
        { files: testTs, rules: { [core]: ['error', unusedVarsOptions] } },
        { rules: { [core]: 'off' } },
      ],
      undefined,
      [{ files: ts, rules: { [core]: 'error' }, plugins: ['typescript'] }],
    ],
    [
      'keeps the core rule on when an earlier config with other files sets it',
      [
        { rules: { [core]: 'error', [tsRule]: 'warn' } },
        { files: ts, rules: { [core]: 'warn' } },
        { files: ['**/*.js'], rules: { [tsRule]: 'off' } },
      ],
      'error',
      [
        { files: ts, rules: { [core]: 'warn' } },
        { files: ['**/*.js'], rules: { [core]: 'error' } },
      ],
    ],
    [
      'ignores earlier files when a root config sets the other rule',
      [
        { rules: { [core]: 'error' } },
        { files: ts, rules: { [core]: 'off' } },
        { rules: { [tsRule]: 'warn' } },
      ],
      'error',
      [{ files: ts, rules: { [core]: 'warn' }, plugins: ['typescript'] }],
    ],
    [
      'uses the value of earlier files when the core rule goes on and off',
      [
        { rules: { [tsRule]: 'error' } },
        { files: ts, rules: { [core]: 'warn' } },
        { files: ['**/*.js', '**/*.ts'], rules: { [tsRule]: 'warn' } },
        { files: ts, rules: { [core]: 'off' } },
      ],
      'error',
      [{ files: ['**/*.js', '**/*.ts'], rules: { [core]: 'warn' } }],
    ],
  ] satisfies [string, ESLint.Config[], unknown, unknown[]][])(
    'merge rules of files %s',
    async (_, configs, rule, overrides) => {
      // Without the default category, all rules stay in the output.
      const result = await main(
        configs,
        { categories: { correctness: 'off' } },
        { merge: true }
      );

      expect(result.rules?.[core]).toEqual(rule);
      expect(result.overrides).toEqual(overrides);
    }
  );

  test.each([
    ['keeps the rule of earlier files', undefined, 'error'],
    ['turns off the rule of files in the same directory', 'legacy', 'off'],
  ])(
    'merge %s when a later config has a `basePath`',
    async (_, basePath, severity) => {
      const result = await main(
        [
          { basePath, files: ts, rules: { eqeqeq: 'error' } },
          { basePath: 'legacy', rules: { eqeqeq: 'off' } },
        ],
        undefined,
        { merge: true }
      );

      expect(result.overrides?.[0].rules?.eqeqeq ?? 'off').toBe(severity);
    }
  );

  test.each([
    ['a string', { files: '**/*.ts' as unknown as string[] }],
    ['a nested array', { files: [ts] }],
    ['empty `ignores`', { files: ts, ignores: [] }],
  ])(
    'merge keeps the options of the same files written with %s',
    async (_, sameFiles) => {
      const result = await main(
        [
          { ...sameFiles, rules: { eqeqeq: ['error', 'smart'] } },
          { files: ts, rules: { eqeqeq: 'warn' } },
        ],
        undefined,
        { merge: true }
      );

      expect(result.overrides?.at(-1)).toEqual({
        files: ts,
        rules: { eqeqeq: ['warn', 'smart'] },
      });
    }
  );

  test('merge rules of files keeps a type-aware rule on when its core rule is off', async () => {
    const result = await main(
      [
        {
          files: ts,
          rules: {
            'dot-notation': 'off',
            '@typescript-eslint/dot-notation': 'error',
          },
        },
      ],
      undefined,
      { merge: true, typeAware: true }
    );

    expect(result.overrides?.[0].rules).toEqual({
      'typescript/dot-notation': 'error',
    });
  });

  test('merge applies later configs with the same files when the Oxlint config has overrides', async () => {
    const files = ['**/*.ts'];
    const result = await main(
      [
        { files, rules: { 'no-unused-vars': 'error' } },
        {
          files,
          rules: {
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': 'error',
          },
        },
        { rules: { '@typescript-eslint/no-unused-vars': 'off' } },
      ],
      { overrides: [] },
      { merge: true }
    );

    expect(result.overrides).toBeUndefined();
    expect(result.rules?.['no-unused-vars']).toBe('off');
  });

  const noDefaults = { categories: { correctness: 'off' } } as const;
  const testJs = ['**/*.test.js'];

  test.each([
    [
      'keeps a rule of files that a later config ignores and a `!` pattern brings back',
      [
        { files: testJs, rules: { eqeqeq: 'error' } },
        { ignores: testJs, rules: { eqeqeq: 'off' } },
        { ignores: ['!**/*.test.js'] },
      ],
      undefined,
      [
        { files: testJs, rules: { eqeqeq: 'error' } },
        { files: ['**/*'], excludeFiles: testJs, rules: { eqeqeq: 'off' } },
      ],
    ],
    [
      'turns off a rule in all files except those that a `!` pattern brings back',
      [
        { rules: { eqeqeq: 'error' } },
        { ignores: testJs, rules: { eqeqeq: 'off' } },
        { ignores: ['!**/*.test.js'] },
      ],
      'error',
      [{ files: ['**/*'], excludeFiles: testJs, rules: { eqeqeq: 'off' } }],
    ],
    [
      'keeps a rule of files that a later config with the rule ignores',
      [
        { files: ['**/*.js'], rules: { eqeqeq: 'error' } },
        { ignores: testJs, rules: { eqeqeq: 'off' } },
      ],
      undefined,
      [
        { files: ['**/*.js'], rules: { eqeqeq: 'error' } },
        { files: ['**/*'], excludeFiles: testJs, rules: { eqeqeq: 'off' } },
      ],
    ],
    [
      'keeps the options of earlier files when a later config with `ignores` sets the severity',
      [
        { files: ['**/*.js'], rules: { eqeqeq: ['warn', 'smart'] } },
        { ignores: testJs, rules: { eqeqeq: 'error' } },
      ],
      undefined,
      [
        { files: ['**/*.js'], rules: { eqeqeq: ['warn', 'smart'] } },
        { files: ['**/*'], excludeFiles: testJs, rules: { eqeqeq: 'error' } },
        {
          files: ['**/*.js'],
          excludeFiles: testJs,
          rules: { eqeqeq: ['error', 'smart'] },
        },
      ],
    ],
    [
      'uses the options of the last files that contain a file',
      [
        { rules: { eqeqeq: ['warn', 'smart'] } },
        { files: ['**/*.js'], rules: { eqeqeq: ['warn', 'always'] } },
        { files: ['a.js'], rules: { eqeqeq: 'error' } },
      ],
      ['warn', 'smart'],
      [
        { files: ['**/*.js'], rules: { eqeqeq: ['warn', 'always'] } },
        { files: ['./a.js'], rules: { eqeqeq: ['error', 'always'] } },
      ],
    ],
  ] satisfies [string, ESLint.Config[], unknown, unknown][])(
    'merge %s',
    async (_, configs, rule, overrides) => {
      const result = await main(configs, { ...noDefaults }, { merge: true });

      expect(result.rules?.eqeqeq).toEqual(rule);
      expect(result.ignorePatterns ?? []).not.toContain('**/*.test.js');
      expect(result.overrides).toEqual(overrides);
    }
  );

  test.each([
    ['the same files and more', ['a.js'], ['a.js', 'b.js']],
    ['files that may overlap', ['**/*.test.js'], ['**/*.js']],
    ['all files', ['**/*.js'], ['**/*']],
  ])(
    'merge keeps a core error when a later TypeScript rule for %s is lowered',
    async (_, narrow, broad) => {
      const result = await main(
        [
          { files: narrow, rules: { [core]: 'error' } },
          { files: broad, rules: { [tsRule]: ['error', unusedVarsOptions] } },
          { rules: { [tsRule]: 'warn' } },
        ],
        { ...noDefaults },
        { merge: true }
      );

      const toOxlint = (files: string[]) =>
        files.map((file) => (file.includes('/') ? file : `./${file}`));
      expect(
        result.overrides?.map(({ files, rules }) => [files, rules?.[core]])
      ).toEqual([
        [toOxlint(narrow), 'error'],
        [toOxlint(broad), ['warn', unusedVarsOptions]],
        [toOxlint(narrow), 'error'],
      ]);
    }
  );

  test('merge keeps a core error when other files set the same error in between', async () => {
    const result = await main(
      [
        { files: ['a.js', 'b.js'], rules: { [core]: 'error' } },
        { files: ['b.js'], rules: { [core]: 'error' } },
        { files: ['a.js'], rules: { [tsRule]: 'warn' } },
      ],
      { ...noDefaults },
      { merge: true }
    );

    expect(result.overrides).toEqual([
      { files: ['./a.js', './b.js'], rules: { [core]: 'error' } },
    ]);
  });

  test.each([undefined, true])(
    'merge accepts a rule named `constructor` (typeAware: %s)',
    async (typeAware) => {
      const result = await main(
        [
          { rules: { constructor: 'off', eqeqeq: 'error' } },
          { files: ts, rules: { constructor: 'off' } },
        ],
        { ...noDefaults },
        { merge: true, typeAware }
      );

      expect(result.rules).toEqual({ eqeqeq: 'error' });
    }
  );

  const readonlyFoo = { globals: { foo: 'readonly' } } as const;
  const writableFoo = { globals: { foo: 'writable' } } as const;

  test.each([
    [
      'uses the options of each file when file lists overlap',
      [
        { files: ['b.js', 'c.js'], rules: { eqeqeq: ['error', 'smart'] } },
        { files: ['a.js', 'c.js'], rules: { eqeqeq: ['error', 'always'] } },
        { files: ['b.js', 'c.js'], rules: { eqeqeq: 'error' } },
      ],
      {
        overrides: [
          {
            files: ['./b.js', './c.js'],
            rules: { eqeqeq: ['error', 'smart'] },
          },
          {
            files: ['./a.js', './c.js'],
            rules: { eqeqeq: ['error', 'always'] },
          },
          {
            files: ['./b.js', './c.js'],
            rules: { eqeqeq: ['error', 'smart'] },
          },
          { files: ['./c.js'], rules: { eqeqeq: ['error', 'always'] } },
        ],
      },
    ],
    [
      'limits globals and rules to the files that local `ignores` leave',
      [
        {
          ignores: ['a.js', '**/*.test.js'],
          languageOptions: readonlyFoo,
          rules: { eqeqeq: 'error' },
        },
      ],
      {
        overrides: [
          {
            files: ['**/*'],
            excludeFiles: ['./a.js', '**/*.test.js'],
            globals: { foo: 'readonly' },
            rules: { eqeqeq: 'error' },
          },
        ],
      },
    ],
    [
      'brings back files with a `!` pattern in local `ignores`',
      [
        {
          ignores: ['**/*.test.js', '!**/keep.test.js', 'src/**'],
          rules: { eqeqeq: 'error' },
        },
      ],
      {
        overrides: [
          {
            files: ['**/*'],
            excludeFiles: ['**/*.test.js', 'src/**'],
            rules: { eqeqeq: 'error' },
          },
          {
            files: ['**/keep.test.js'],
            excludeFiles: ['src/**'],
            rules: { eqeqeq: 'error' },
          },
        ],
      },
    ],
    [
      'keeps global `ignores`',
      [{ name: 'ignores', ignores: ['dist/**'] }, { rules: { eqeqeq: 2 } }],
      { ignorePatterns: ['dist/**'], rules: { eqeqeq: 'error' } },
    ],
    [
      'limits a config to its `basePath`',
      [
        { rules: { eqeqeq: 'error' } },
        { basePath: 'legacy', rules: { eqeqeq: 'off' } },
        {
          basePath: './legacy/',
          files: ['*.js'],
          ignores: ['a.js'],
          rules: { eqeqeq: 'warn' },
        },
        { basePath: 'legacy', ignores: ['dist/**'] },
      ],
      {
        ignorePatterns: ['legacy/dist/**'],
        rules: { eqeqeq: 'error' },
        overrides: [
          { files: ['legacy/**/*'], rules: { eqeqeq: 'off' } },
          {
            files: ['legacy/*.js'],
            excludeFiles: ['legacy/a.js'],
            rules: { eqeqeq: 'warn' },
          },
        ],
      },
    ],
    [
      'resolves an absolute `basePath` and `..`',
      [
        { basePath: path.resolve('src'), rules: { eqeqeq: 'error' } },
        { basePath: 'src/../other', rules: { eqeqeq: 'warn' } },
        { basePath: 'app/[id]', rules: { eqeqeq: 'off' } },
        { basePath: 'a/@(b)', files: ['*.js'], rules: { eqeqeq: 'off' } },
        { basePath: path.resolve(), rules: { 'no-debugger': 'error' } },
        { basePath: '../outside', rules: { 'no-debugger': 'off' } },
      ],
      {
        rules: { 'no-debugger': 'error' },
        overrides: [
          { files: ['src/**/*'], rules: { eqeqeq: 'error' } },
          { files: ['other/**/*'], rules: { eqeqeq: 'warn' } },
          {
            files: ['app/\\[id\\]/**/*', 'a/@\\(b\\)/*.js'],
            rules: { eqeqeq: 'off' },
          },
        ],
      },
    ],
    [
      'limits a `basePath` above the project to the project',
      [
        {
          basePath: '..',
          files: [`${path.basename(process.cwd())}/src/*.js`, 'other/*.js'],
          ignores: ['**/*.test.js', 'other/**'],
          rules: { eqeqeq: 'error' },
        },
        { basePath: '..', files: ['other/*.js'], rules: { eqeqeq: 'off' } },
        { basePath: '..', rules: { 'no-debugger': 'error' } },
      ],
      {
        rules: { 'no-debugger': 'error' },
        overrides: [
          {
            files: ['src/*.js'],
            excludeFiles: ['**/*.test.js'],
            rules: { eqeqeq: 'error' },
          },
        ],
      },
    ],
    [
      'supports AND patterns and `!` ignores with `basePath`',
      [
        {
          basePath: 'src',
          files: [['**/*.js', 'nested/**/*.js']],
          rules: { eqeqeq: 'error' },
        },
        {
          basePath: 'src',
          ignores: ['**/*.js', '!nested/a.js'],
          rules: { 'no-debugger': 'error' },
        },
      ],
      {
        overrides: [
          { files: ['src/nested/**/*.js'], rules: { eqeqeq: 'error' } },
          {
            files: ['src/**/*'],
            excludeFiles: ['src/**/*.js'],
            rules: { 'no-debugger': 'error' },
          },
          { files: ['src/nested/a.js'], rules: { 'no-debugger': 'error' } },
        ],
      },
    ],
    [
      'keeps options when another pattern of the same config is unrelated',
      [
        {
          files: ['**/*.js', '**/*.ts'],
          ignores: ['a.js'],
          rules: { eqeqeq: ['warn', 'smart'] },
        },
        { files: ['**/a.js'], rules: { eqeqeq: 'error' } },
      ],
      {
        overrides: [
          {
            files: ['**/*.js', '**/*.ts'],
            excludeFiles: ['./a.js'],
            rules: { eqeqeq: ['warn', 'smart'] },
          },
          { files: ['**/a.js'], rules: { eqeqeq: 'error' } },
          {
            files: ['**/a.js'],
            excludeFiles: ['./a.js'],
            rules: { eqeqeq: ['error', 'smart'] },
          },
        ],
      },
    ],
    [
      'keeps a core rule in the files that two globs share',
      [
        { files: ['src/*/*.js'], rules: { [core]: 'error' } },
        { files: ['src/nested/**/*.js'], rules: { [tsRule]: 'off' } },
      ],
      {
        overrides: [
          { files: ['src/*/*.js'], rules: { [core]: 'error' } },
          {
            files: ['src/nested/**/*.js'],
            plugins: ['typescript'],
            rules: { [core]: 'off' },
          },
          { files: ['src/nested/*.js'], rules: { [core]: 'error' } },
        ],
      },
    ],
    [
      'turns a rule off in some files of a config that sets its other name',
      [
        {
          files: ['**/a*.js', 'src/**/*.js'],
          rules: { [core]: ['error', unusedVarsOptions] },
        },
        { files: ['test/*.js'], rules: { [tsRule]: 'off' } },
        { files: ['**/a*.js'], rules: { [core]: 'off' } },
      ],
      {
        overrides: expect.arrayContaining([
          { files: ['**/a*.js'], rules: { [core]: 'off' } },
        ]),
      },
    ],
    [
      'uses the globals of a later config for all files',
      [
        { files: ['**/*.js'], languageOptions: readonlyFoo },
        { languageOptions: readonlyFoo },
        { languageOptions: writableFoo },
      ],
      { globals: { foo: 'writable' } },
    ],
    [
      'keeps a rule when `**` inside a name does not cross directories',
      [
        { files: ['foo/bar.js'], rules: { eqeqeq: 'error' } },
        { files: ['foo**bar.js'], rules: { eqeqeq: 'off' } },
      ],
      {
        overrides: [
          { files: ['foo/bar.js'], rules: { eqeqeq: 'error' } },
          { files: ['./foo**bar.js'], rules: { eqeqeq: 'off' } },
        ],
      },
    ],
    [
      'accepts frozen rules',
      [
        {
          files: [['**/*.js', 'src/**', '!**/a.js']],
          rules: { eqeqeq: Object.freeze([2, 'smart']) as never },
        },
        {
          rules: {
            'max-params': Object.freeze([2, { maximum: 3 }]) as never,
          },
        },
      ],
      { rules: { 'max-params': ['error', { max: 3 }] } },
    ],
  ] satisfies [string, ESLint.Config[], OxlintConfig][])(
    'merge %s',
    async (_, configs, expected) => {
      const {
        ignorePatterns = [],
        globals,
        rules,
        overrides,
      } = await main(configs, { ...noDefaults }, { merge: true });

      expect({ ignorePatterns, globals, rules, overrides }).toEqual({
        ignorePatterns: [],
        ...expected,
      });
    }
  );

  describe('merge with an existing override for the same files', () => {
    const js = ['**/*.js'];
    const migrate = async (
      configs: ESLint.Config[],
      overrides: OxlintConfigOverride[]
    ) => {
      const run = (config: OxlintConfig) =>
        main(structuredClone(configs), structuredClone(config), {
          merge: true,
        });
      const result = await run({ ...noDefaults, overrides });
      // A second migration changes nothing.
      expect(await run(result)).toEqual(result);
      return result.overrides;
    };

    test('adds new rules and keeps existing values', async () => {
      const overrides = await migrate(
        [
          {
            files: js,
            languageOptions: { globals: { foo: 'readonly', bar: 'readonly' } },
            rules: { eqeqeq: 'error', 'no-debugger': 'warn' },
          },
          { files: js, rules: { 'no-debugger': 'error' } },
        ],
        [{ files: js, globals: { foo: 'off' }, rules: { eqeqeq: 'warn' } }]
      );

      expect(overrides).toEqual([
        {
          files: js,
          globals: { foo: 'off', bar: 'readonly' },
          rules: { eqeqeq: 'warn', 'no-debugger': 'error' },
        },
      ]);
    });

    test('keeps existing values that have another name in ESLint', async () => {
      const existing: OxlintConfigOverride = {
        files: ts,
        plugins: ['typescript'],
        rules: { [core]: 'warn', 'typescript/no-explicit-any': 'off' },
      };
      const overrides = await migrate(
        [
          {
            files: ts,
            rules: {
              [tsRule]: 'error',
              '@typescript-eslint/no-explicit-any': 'error',
            },
          },
        ],
        [structuredClone(existing)]
      );

      expect(overrides).toEqual([existing]);
    });

    test('keeps a later value when an override in between replaces the existing one', async () => {
      const existing: OxlintConfigOverride = {
        files: ['./a.js', './b.js'],
        rules: { 'no-debugger': 'error' },
      };
      const overrides = await migrate(
        [
          { files: js, rules: { 'no-debugger': 'off' } },
          { files: ['a.js'], rules: { 'no-debugger': 'error' } },
        ],
        [structuredClone(existing)]
      );

      expect(overrides).toEqual([
        existing,
        { files: js, rules: { 'no-debugger': 'off' } },
        { files: ['./a.js'], rules: { 'no-debugger': 'error' } },
      ]);
    });

    test('does not add values again when cleanup joined their files', async () => {
      const overrides = await migrate(
        [
          { files: ['a.js'], rules: { 'no-debugger': 'error' } },
          { files: ['b.js'], rules: { 'no-debugger': 'error' } },
          { files: js, rules: { eqeqeq: 'error' } },
        ],
        []
      );

      expect(overrides).toEqual([
        { files: ['./a.js', './b.js'], rules: { 'no-debugger': 'error' } },
        { files: js, rules: { eqeqeq: 'error' } },
      ]);
    });

    test('keeps the ESLint order of new globals', async () => {
      const existing: OxlintConfigOverride = {
        files: js,
        rules: { eqeqeq: 'warn' },
      };
      const overrides = await migrate(
        [
          { files: ['src/**/*.js'], languageOptions: readonlyFoo },
          { files: js, languageOptions: writableFoo },
        ],
        [structuredClone(existing)]
      );

      expect(overrides).toEqual([
        existing,
        { files: ['src/**/*.js'], ...readonlyFoo },
        { files: js, ...writableFoo },
      ]);
    });

    test('keeps the ESLint order of new rules and existing globals', async () => {
      const existing: OxlintConfigOverride = {
        files: js,
        env: { browser: false },
        globals: { foo: 'readonly' },
        rules: { eqeqeq: 'warn' },
      };
      const overrides = await migrate(
        [
          { files: ['src/**'], rules: { 'no-debugger': 'off' } },
          {
            files: js,
            languageOptions: { globals: { foo: 'writable', bar: 'readonly' } },
            rules: { 'no-debugger': 'error' },
          },
        ],
        [structuredClone(existing)]
      );

      expect(overrides).toEqual([
        existing,
        { files: ['src/**'], rules: { 'no-debugger': 'off' } },
        {
          files: js,
          globals: { bar: 'readonly' },
          rules: { 'no-debugger': 'error' },
        },
      ]);
    });
  });

  test('2 basic configs', async () => {
    const result = await main([
      {
        rules: {
          'no-magic-numbers': 'error',
        },
      },
      {
        rules: {
          'no-loss-of-precision': 'error',
        },
      },
    ]);

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      plugins: [],
      rules: {
        'no-magic-numbers': 'error',
        'no-loss-of-precision': 'error',
      },
    });
  });

  test('overlapping rules in configs', async () => {
    const result = await main([
      {
        rules: {
          'no-magic-numbers': 'warn',
        },
      },
      {
        rules: {
          'no-magic-numbers': 'off',
        },
      },
    ]);

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      plugins: [],
      rules: {},
    });
  });

  test('later base config disables a rule previously enabled in an override (issue #495)', async () => {
    // ESLint flat config: a later base config (no files) matches all files and
    // overrides earlier file-scoped configs. Oxlint overrides take precedence
    // over root, so the previously-set override rule must be removed even when
    // the rule was renamed during override cleanup (e.g. `@typescript-eslint/`
    // → `typescript/`).
    const result = await main([
      {
        files: ['**/*.ts'],
        rules: {
          '@typescript-eslint/array-type': 'error',
        },
      },
      {
        rules: {
          '@typescript-eslint/array-type': 'off',
        },
      },
    ]);

    expect(result.overrides).toBeUndefined();
    expect(result.rules).toStrictEqual({});
  });

  test('later base config disables an "extending" typescript-eslint rule previously enabled in an override (issue #495)', async () => {
    // Rules listed in `typescriptRulesExtendEslintRules` go through
    // `replaceTypescriptAliasRules` during override cleanup, which strips the
    // `@typescript-eslint/` prefix entirely (`@typescript-eslint/no-shadow` →
    // `no-shadow`). The lookup must match this stripped form too.
    const result = await main([
      {
        files: ['**/*.ts'],
        rules: {
          '@typescript-eslint/no-shadow': 'error',
        },
      },
      {
        rules: {
          '@typescript-eslint/no-shadow': 'off',
        },
      },
    ]);

    expect(result.overrides).toBeUndefined();
    expect(result.rules).toStrictEqual({});
  });

  test('later base config disables a non-typescript aliased rule previously enabled in an override (issue #495)', async () => {
    // `react-hooks/exhaustive-deps` is renamed to `react/exhaustive-deps` by
    // `replaceCanonicalPluginPrefixes`. Ensures the fix isn't specific to
    // the `@typescript-eslint/` prefix.
    const result = await main([
      {
        files: ['**/*.tsx'],
        rules: {
          'react-hooks/exhaustive-deps': 'error',
        },
      },
      {
        rules: {
          'react-hooks/exhaustive-deps': 'off',
        },
      },
    ]);

    expect(result.overrides).toBeUndefined();
    expect(result.rules).toStrictEqual({});
  });

  test('1 basic config, 1 file config', async () => {
    const result = await main([
      {
        rules: {
          'no-magic-numbers': 'error',
        },
      },
      {
        // ToDo: eslint-plugin-typescript will probably generate this when using their build method
        files: ['*.ts'],
        rules: {
          'no-loss-of-precision': 'error',
        },
      },
    ]);

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      overrides: [
        {
          files: ['./*.ts'],
          rules: {
            'no-loss-of-precision': 'error',
          },
        },
      ],
      plugins: [],
      rules: {
        'no-magic-numbers': 'error',
      },
    });
  });

  describe('rule option migration', () => {
    test('omits unlimited maxDepth when re-enabling import-x/no-cycle and preserves a finite override', async () => {
      const result = await main([
        {
          rules: {
            'import-x/no-cycle': [
              'off',
              {
                ignoreExternal: true,
                maxDepth: '∞',
                allowUnsafeDynamicCyclicDependency: true,
              },
            ],
          },
        },
        { rules: { 'import-x/no-cycle': 'warn' } },
        {
          files: ['limited.js'],
          rules: { 'import-x/no-cycle': ['error', { maxDepth: 2 }] },
        },
      ]);

      expect(result.rules?.['import/no-cycle']).toStrictEqual([
        'warn',
        { ignoreExternal: true, allowUnsafeDynamicCyclicDependency: true },
      ]);
      expect(result.overrides?.[0]?.rules?.['import/no-cycle']).toStrictEqual([
        'error',
        { maxDepth: 2 },
      ]);
    });

    test('converts limit options with ESLint precedence and preserves a numeric override', async () => {
      const result = await main([
        {
          rules: {
            '@typescript-eslint/max-params': ['error', { max: 7, maximum: 4 }],
            complexity: ['warn', { max: 7, maximum: 0 }],
          },
        },
        {
          files: ['limited.js'],
          rules: {
            'max-params': ['warn', 3],
            complexity: ['warn', { max: 1, maximum: undefined }],
          },
        },
      ]);

      expect(result.rules?.['max-params']).toStrictEqual(['error', { max: 4 }]);
      expect(result.rules?.complexity).toStrictEqual(['warn', { max: 7 }]);
      expect(result.overrides?.[0]?.rules?.complexity).toStrictEqual([
        'warn',
        { max: 1 },
      ]);
      expect(result.overrides?.[0]?.rules?.['max-params']).toStrictEqual([
        'warn',
        3,
      ]);
    });

    test('converts options and removes a root-matching override rule', async () => {
      const shared = ['error', { enforceForLogicalOperands: true }] satisfies [
        'error',
        object,
      ];
      const result = await main([
        {
          rules: { 'no-extra-boolean-cast': shared },
        },
        {
          files: ['src/*.ts'],
          rules: {
            'import-x/no-duplicates': [
              'warn',
              { 'prefer-inline': false, considerQueryString: true },
            ],
            'no-extra-boolean-cast': shared,
          },
        },
        {
          files: ['test/*.ts'],
          rules: {
            'no-extra-boolean-cast': [
              'off',
              { enforceForLogicalOperands: false },
            ],
          },
        },
      ]);

      expect(result.rules).toStrictEqual({
        'no-extra-boolean-cast': [
          'error',
          { enforceForInnerExpressions: true },
        ],
      });
      expect(result.overrides?.map(({ rules }) => rules)).toStrictEqual([
        {
          'import/no-duplicates': [
            'warn',
            { preferInline: false, considerQueryString: true },
          ],
        },
        {
          'no-extra-boolean-cast': [
            'off',
            { enforceForInnerExpressions: false },
          ],
        },
      ]);
      const entry = result.overrides?.[0]?.rules?.['import/no-duplicates'];
      expect(Object.keys((entry as unknown[])[1] as object)).toEqual([
        'preferInline',
        'considerQueryString',
      ]);
    });

    test('writes constructor values in the allow list for @typescript-eslint/no-empty-function', async () => {
      const result = await main({
        rules: {
          '@typescript-eslint/no-empty-function': [
            'error',
            {
              allow: [
                'private-constructors',
                'functions',
                'protected-constructors',
              ],
            },
          ],
        },
      });

      expect(result.rules?.['no-empty-function']).toStrictEqual([
        'error',
        {
          allow: ['privateConstructors', 'functions', 'protectedConstructors'],
        },
      ]);
    });

    test('converts a renamed ESLint plugin rule during merge and preserves existing Oxlint options', async () => {
      const seed = JSON.parse(
        '{"rules":{"import/no-duplicates":["warn",{"prefer-inline":false}]}}'
      );
      const result = await main(
        {
          plugins: {
            imp: { meta: { name: 'eslint-plugin-import-x' } },
            '@typescript-eslint': { meta: { name: '@acme/eslint-plugin' } },
          },
          rules: {
            'imp/no-cycle': ['error', { maxDepth: '∞' }],
            '@typescript-eslint/max-params': ['error', { maximum: 4 }],
          },
        },
        seed,
        { jsPlugins: true, merge: true }
      );

      expect(result.rules).toStrictEqual({
        'import/no-duplicates': ['warn', { 'prefer-inline': false }],
        'import/no-cycle': ['error', {}],
        'max-params': ['error', { max: 4 }],
      });
    });
  });

  test('globals', async () => {
    const result = await main([
      {
        languageOptions: {
          globals: {
            Foo: 'writable',
            Foo2: 'writeable',
            Bar: 'readable',
            Bar2: 'writeable',
            Baz: 'off',
            Bux: true,
            Bux2: false,
          },
        },
      },
    ]);

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      globals: {
        Foo: 'writable',
        Foo2: 'writable',
        Bar: 'readonly',
        Bar2: 'writable',
        Baz: 'off',
        Bux: 'writable',
        Bux2: 'readonly',
      },
      plugins: [],
    });
  });

  test('auto removes globals when env is detected', async () => {
    const result = await main([
      {
        languageOptions: {
          ecmaVersion: 2022,
          globals: globals.es2022,
        },
      },
    ]);

    // ToDo: just detect the oldest one and skip all others
    // we can not be sure that es2022 is supported, when no ecmaVersion is provided
    // the match in globals package could possible detect es2021 support.
    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
        es2024: true,
      },
      plugins: [],
    });
  });

  test('adds options.typeAware when type-aware rules are detected', async () => {
    const result = await main(
      [
        {
          rules: {
            '@typescript-eslint/no-floating-promises': 'error',
          },
        },
      ],
      undefined,
      { typeAware: true }
    );

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      options: {
        typeAware: true,
      },
      plugins: ['typescript'],
      rules: {
        'typescript/no-floating-promises': 'error',
      },
    });
  });

  test('does not add options.typeAware when type-aware flag is false', async () => {
    const result = await main(
      [
        {
          rules: {
            '@typescript-eslint/no-floating-promises': 'error',
          },
        },
      ],
      undefined,
      { typeAware: false }
    );

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      plugins: [],
    });
  });

  test('does not add options.typeAware when no type-aware rules are detected', async () => {
    const result = await main(
      [
        {
          rules: {
            'no-magic-numbers': 'error',
          },
        },
      ],
      undefined,
      { typeAware: true }
    );

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      plugins: [],
      rules: {
        'no-magic-numbers': 'error',
      },
    });
  });

  test('options key appears before plugins and rules in serialized JSON', async () => {
    const result = await main(
      [
        {
          rules: {
            '@typescript-eslint/no-floating-promises': 'error',
          },
        },
      ],
      undefined,
      { typeAware: true }
    );

    expect(JSON.stringify(result, null, 2)).toMatchInlineSnapshot(`
      "{
        "$schema": "./node_modules/oxlint/configuration_schema.json",
        "plugins": [
          "typescript"
        ],
        "categories": {
          "correctness": "off"
        },
        "options": {
          "typeAware": true
        },
        "env": {
          "builtin": true
        },
        "rules": {
          "typescript/no-floating-promises": "error"
        }
      }"
    `);
  });

  test('enables options.typeAware even if the type-aware rules are only in overrides', async () => {
    const result = await main(
      [
        {
          rules: {
            'no-magic-numbers': 'error',
          },
        },
        {
          files: ['*.ts'],
          rules: {
            '@typescript-eslint/no-floating-promises': 'error',
          },
        },
      ],
      undefined,
      { typeAware: true }
    );

    expect(result).toStrictEqual({
      $schema: './node_modules/oxlint/configuration_schema.json',
      categories: {
        correctness: 'off',
      },
      env: {
        builtin: true,
      },
      options: {
        typeAware: true,
      },
      rules: {
        'no-magic-numbers': 'error',
      },
      overrides: [
        {
          files: ['./*.ts'],
          plugins: ['typescript'],
          rules: {
            'typescript/no-floating-promises': 'error',
          },
        },
      ],
      plugins: [],
    });
  });

  test('override ignores become excludeFiles', async () => {
    const result = await main([
      {
        files: ['src/**/*.ts'],
        ignores: ['src/ui/**', 'src/legacy.ts'],
        rules: {
          'no-console': 'error',
        },
      },
    ]);

    expect(result.overrides).toStrictEqual([
      {
        files: ['src/**/*.ts'],
        excludeFiles: ['src/ui/**', 'src/legacy.ts'],
        rules: {
          'no-console': 'error',
        },
      },
    ]);
  });

  test('keeps same-files overrides with different ignores apart', async () => {
    const result = await main([
      {
        files: ['src/**/*.ts'],
        ignores: ['src/legacy.ts'],
        rules: {
          'no-console': 'error',
        },
      },
      {
        files: ['src/**/*.ts'],
        ignores: ['src/ui/**'],
        rules: {
          eqeqeq: 'error',
        },
      },
    ]);

    expect(result.overrides).toStrictEqual([
      {
        files: ['src/**/*.ts'],
        excludeFiles: ['src/legacy.ts'],
        rules: {
          'no-console': 'error',
        },
      },
      {
        files: ['src/**/*.ts'],
        excludeFiles: ['src/ui/**'],
        rules: {
          eqeqeq: 'error',
        },
      },
    ]);
  });

  test('still merges same-files overrides with the same ignores', async () => {
    const result = await main([
      {
        files: ['src/**/*.ts'],
        ignores: ['src/ui/**'],
        rules: {
          'no-console': 'error',
        },
      },
      {
        files: ['src/**/*.ts'],
        ignores: ['src/ui/**'],
        rules: {
          eqeqeq: 'error',
        },
      },
    ]);

    expect(result.overrides).toStrictEqual([
      {
        files: ['src/**/*.ts'],
        excludeFiles: ['src/ui/**'],
        rules: {
          'no-console': 'error',
          eqeqeq: 'error',
        },
      },
    ]);
  });

  test('skips override ignores with negated patterns and warns', async () => {
    const reporter = new DefaultReporter();
    const result = await main(
      [
        {
          files: ['src/**/*.ts'],
          ignores: ['src/ui/**', '!src/ui/keep.ts'],
          rules: {
            'no-console': 'error',
          },
        },
      ],
      undefined,
      { reporter }
    );

    expect(result.overrides).toStrictEqual([
      {
        files: ['src/**/*.ts'],
        rules: {
          'no-console': 'error',
        },
      },
    ]);
    expect(reporter.getWarnings()).toStrictEqual([
      'negated patterns in an override ignore list are not supported: ["src/ui/**","!src/ui/keep.ts"]',
    ]);
  });

  test('keeps extended rules for intersecting file globs', async () => {
    const result = await main(
      defineConfig([
        { rules: { 'no-undef': 'error' } },
        {
          files: ['**/*.{ts,tsx}'],
          extends: [{ files: ['**/*.ts'], rules: { 'no-undef': 'off' } }],
        },
      ]),
      undefined,
      { withNursery: true }
    );

    expect(result.overrides).toStrictEqual([
      {
        files: ['**/*.ts'],
        rules: { 'no-undef': 'off' },
      },
    ]);
  });
});
