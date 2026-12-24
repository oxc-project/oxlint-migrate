import { describe, expect, test } from 'vitest';
import main from './index.js';
import type { ESLint } from './types.js';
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

    expect(result.rules).toEqual({ 'mocha/max-top-level-suites': 'error' });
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

  test('merge root rules keeps the options of earlier files', async () => {
    const result = await main(
      [
        {
          files: ['**/*.js'],
          rules: { 'no-unused-vars': ['warn', unusedVarsOptions] },
        },
        { rules: { 'no-unused-vars': 'error' } },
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
  });

  test('merge root rules keeps the core rule of earlier files when the TypeScript rule is off', async () => {
    const result = await main(
      [
        { files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } },
        { rules: { '@typescript-eslint/no-unused-vars': 'off' } },
      ],
      undefined,
      { merge: true }
    );

    expect(result.overrides).toEqual([
      { files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } },
    ]);
    expect(result.rules?.['no-unused-vars']).toBe('off');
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
          files: ['*.ts'],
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
          files: ['*.ts'],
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
});
