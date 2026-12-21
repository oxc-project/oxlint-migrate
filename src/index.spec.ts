import { describe, expect, test } from 'vitest';
import main from './index.js';
import type { ESLint } from './types.js';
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
});
