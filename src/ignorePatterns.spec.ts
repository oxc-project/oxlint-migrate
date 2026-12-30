import { describe, expect, test } from 'vitest';
import main from './index.js';
import { DefaultReporter } from './reporter.js';

describe('ignore patterns', () => {
  test('rewrites override ignore patterns', async () => {
    const result = await main([
      {
        files: ['src/**/*.ts'],
        ignores: [
          'src/ui/**',
          'legacy.ts',
          'src/*.@(js|ts)',
          '**/auto-import?(s).d.ts',
        ],
        rules: {
          'no-console': 'error',
        },
      },
    ]);

    expect(result.overrides).toStrictEqual([
      {
        files: ['src/**/*.ts'],
        excludeFiles: [
          'src/ui/**',
          './legacy.ts',
          'src/*.{js,ts}',
          '**/auto-import{,s}.d.ts',
        ],
        rules: {
          'no-console': 'error',
        },
      },
    ]);
  });

  test('rewrites and deduplicates global ignore patterns', async () => {
    const result = await main([
      {
        ignores: [
          'next-env.d.ts',
          'coverage',
          '**/*.@(js|ts)',
          '**/*.{js,ts}',
          '**/auto-import?(s).d.ts',
        ],
      },
    ]);

    expect(result.ignorePatterns).toStrictEqual([
      '/next-env.d.ts',
      '/coverage',
      '**/*.{js,ts}',
      '**/auto-import.d.ts',
      '**/auto-imports.d.ts',
    ]);
  });

  test('keeps the last global ignore occurrence after negations', async () => {
    const result = await main([
      { ignores: ['src/*.@(ts|tsx)'] },
      { ignores: ['!src/*.ts'] },
      { ignores: ['src/*.{ts,tsx}'] },
    ]);

    expect(result.ignorePatterns).toStrictEqual([
      '!src/*.ts',
      'src/*.{ts,tsx}',
    ]);
  });

  test('anchors expanded root branches and preserves negation', async () => {
    const result = await main([
      {
        ignores: ['{,src/}foo.ts', '!{,src/}foo.ts', '?(*.cache/).secret'],
      },
    ]);

    expect(result.ignorePatterns).toStrictEqual([
      '/foo.ts',
      'src/foo.ts',
      '!/foo.ts',
      '!src/foo.ts',
      '/.secret',
      '*.cache/.secret',
    ]);
  });

  test('preserves literal leading exclamation marks and hashes after expansion', async () => {
    const result = await main([
      {
        ignores: [
          '{,src/}!important.ts',
          '!{,src/}!important.ts',
          '{,src/}!important/file.ts',
          '!{,src/}!important/file.ts',
          '{,src/}#notes/file.ts',
          '!{,src/}#notes/file.ts',
        ],
      },
    ]);

    expect(result.ignorePatterns).toStrictEqual([
      '/!important.ts',
      'src/!important.ts',
      '!/!important.ts',
      '!src/!important.ts',
      '\\!important/file.ts',
      'src/!important/file.ts',
      '!\\!important/file.ts',
      '!src/!important/file.ts',
      '\\#notes/file.ts',
      'src/#notes/file.ts',
      '!\\#notes/file.ts',
      '!src/#notes/file.ts',
    ]);
  });

  test('preserves literal empty braces in global and override ignores', async () => {
    const result = await main([
      { ignores: ['src/file{}.ts', 'src/file{}?(s).ts'] },
      {
        files: ['src/**/*.ts'],
        ignores: ['src/file{}.ts'],
        rules: { 'no-console': 'error' },
      },
    ]);

    expect(result.ignorePatterns).toStrictEqual([
      'src/file\\{\\}.ts',
      'src/file\\{\\}s.ts',
    ]);
    expect(result.overrides?.[0].excludeFiles).toStrictEqual([
      'src/file\\{\\}.ts',
    ]);
  });

  test('preserves empty branches of nested required extglobs', async () => {
    const result = await main([
      { ignores: ['**/@(?(s)).ts', '**/@(file{}).ts'] },
      {
        files: ['**/*.ts'],
        ignores: ['**/@(?(s)).ts'],
        rules: { 'no-console': 'error' },
      },
    ]);

    expect(result.ignorePatterns).toStrictEqual([
      '**/.ts',
      '**/s.ts',
      '**/file\\{\\}.ts',
    ]);
    expect(result.overrides?.[0].excludeFiles).toStrictEqual(['**/{,s}.ts']);
  });

  test('expands empty required groups without creating unsupported extglobs', async () => {
    const reporter = new DefaultReporter();
    const result = await main(
      [{ ignores: ['src/?@()(foo).ts', 'src/+@()(foo).ts'] }],
      undefined,
      { reporter }
    );

    expect(result.ignorePatterns).toStrictEqual([
      'src/?(foo).ts',
      'src/+(foo).ts',
    ]);
    expect(reporter.getWarnings()).toStrictEqual([]);
  });

  test('emits no empty alternatives for a global empty required group', async () => {
    const result = await main([{ ignores: ['src/file@().ts'] }]);

    expect(result.ignorePatterns).toStrictEqual(['src/file.ts']);
  });

  test('skips and reports unsupported ignore extglobs', async () => {
    const reporter = new DefaultReporter();
    const result = await main(
      [
        {
          ignores: ['**/*.+(js|ts)', '**/*.?(js|ts)'],
        },
        {
          files: ['src/**/*.ts'],
          ignores: ['**/*.+(js|ts)', '**/*.?(js|ts)'],
          rules: {
            'no-console': 'error',
          },
        },
      ],
      undefined,
      { reporter }
    );

    expect(result.ignorePatterns).toStrictEqual([
      '**/*.',
      '**/*.js',
      '**/*.ts',
    ]);
    expect(result.overrides).toStrictEqual([
      {
        files: ['src/**/*.ts'],
        excludeFiles: ['**/*.{,js,ts}'],
        rules: {
          'no-console': 'error',
        },
      },
    ]);
    expect(reporter.getWarnings()).toStrictEqual([
      'Extglob patterns are not supported: "**/*.+(js|ts)".',
    ]);
  });
});
