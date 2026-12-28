import { describe, expect, test } from 'vitest';
import { processConfigFiles } from './files.js';
import { DefaultReporter } from './reporter.js';

describe('processConfigFiles', () => {
  test('handles single string by wrapping it in an array', () => {
    const result = processConfigFiles('**/*.js');

    expect(result).toStrictEqual(['**/*.js']);
  });

  test('handles array of strings without modification', () => {
    const result = processConfigFiles(['**/*.js', '**/*.ts']);

    expect(result).toStrictEqual(['**/*.js', '**/*.ts']);
  });

  test('anchors root-only patterns', () => {
    expect(processConfigFiles(['*.ts', '*.@(ts|tsx)'])).toStrictEqual([
      './*.ts',
      './*.{ts,tsx}',
    ]);
  });

  test.each([
    [['src/**/*.{ts,tsx}', '**/*.ts'], 'src/**/*.ts'],
    [['**/*.{ts,tsx}', '**/*.{js,ts,jsx,tsx}'], '**/*.{ts,tsx}'],
    [['**/*.{js,ts}', 'test/**/spec.{cjs,ts,js}'], 'test/**/spec.{ts,js}'],
    [['**/*.ts', 'scripts/release.ts'], 'scripts/release.ts'],
    [['**/*.ts', 'index.ts'], './index.ts'],
    [['*.{ts,tsx}', '**/*.ts'], './*.ts'],
    [
      ['./src/{client,server}/**/*.{ts,ts,tsx}', '**/*.ts'],
      './src/{client,server}/**/*.{ts,ts}',
    ],
  ])('intersects %j as %s', (patterns, expected) => {
    const reporter = new DefaultReporter();

    expect(processConfigFiles([patterns], reporter)).toStrictEqual([expected]);
    expect(reporter.getWarnings()).toHaveLength(0);
  });

  test('drops an empty extension intersection without reporting it', () => {
    const reporter = new DefaultReporter();

    expect(
      processConfigFiles([['src/**/*.ts', '**/*.js'], '**/*.vue'], reporter)
    ).toStrictEqual(['**/*.vue']);
    expect(reporter.getWarnings()).toHaveLength(0);
  });

  test('reports nested arrays that cannot be reduced', () => {
    const reporter = new DefaultReporter();
    const patterns = [
      ['src/**/*.ts', 'test/**/*.ts'],
      ['src/**/*.ts', './**/*.ts'],
      ['**/*.js', 'src/**/*.j?s'],
      ['**/*.ts', './!src/**/*.ts'],
      ['**/*.ts', 'src/?.ts'],
      ['**/*.ts', '**/*.{ts,tsx}', 'src/**/*.ts'],
      ['**/*.ts', 'src/**/*.ts', '**/*.ts'],
    ];

    expect(processConfigFiles(patterns, reporter)).toStrictEqual([]);

    const reports = reporter.getWarnings();
    expect(reports).toHaveLength(patterns.length);
    for (const [index, pattern] of patterns.entries()) {
      expect(reports[index]).toContain(JSON.stringify(pattern));
    }
  });

  test('handles multiple nested arrays correctly', () => {
    const reporter = new DefaultReporter();

    const result = processConfigFiles(
      [
        ['src/**/*.ts', 'test/**/*.ts'],
        '**/*.js',
        ['**/*.mjs', 'src/**/*.?(c)js'],
        ['**/*.vue', '**/*.vue'],
        '**/*.jsx',
      ],
      reporter
    );

    expect(result).toStrictEqual(['**/*.js', '**/*.vue', '**/*.jsx']);

    const reports = reporter.getWarnings();
    expect(reports).toHaveLength(2);
    expect(reports[0]).toContain('AND glob patterns');
    expect(reports[0]).toContain('nested arrays');
    expect(reports[0]).toContain('src/**/*.ts');
    expect(reports[1]).toContain('src/**/*.?(c)js');
  });

  test('does not report when no nested arrays present', () => {
    const reporter = new DefaultReporter();

    const result = processConfigFiles(['**/*.js', '**/*.ts'], reporter);

    expect(result).toStrictEqual(['**/*.js', '**/*.ts']);

    expect(reporter.getWarnings()).toHaveLength(0);
  });

  test('skips function matchers and reports them', () => {
    const reporter = new DefaultReporter();

    const result = processConfigFiles([() => true, '**/*.js'], reporter);

    expect(result).toStrictEqual(['**/*.js']);

    const reports = reporter.getWarnings();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('function matchers');

    expect(processConfigFiles([() => true])).toStrictEqual([]);
  });

  describe('extglob patterns', () => {
    test.each([
      ['**/*.?([cm])[jt]s?(x)', '**/*.{,[cm]}[jt]s{,x}'],
      ['**/*.stories.@(ts|tsx)', '**/*.stories.{ts,tsx}'],
      [
        'src/@(client|server)/?(index|main).ts',
        'src/{client,server}/{,index,main}.ts',
      ],
      ['**/@([|]).ts', '**/{[|]}.ts'],
      ['**/@([)]|foo).ts', '**/{[)],foo}.ts'],
      ['**/@(foo\\|bar|baz).ts', '**/{foo\\|bar,baz}.ts'],
      ['**/@(foo,bar|baz).ts', '**/{foo\\,bar,baz}.ts'],
      ['**/@(foo{a,b}|baz).ts', '**/{foo{a,b},baz}.ts'],
      ['**/literal|pipe/@(js|ts)', '**/literal|pipe/{js,ts}'],
    ])('rewrites %s as %s', (pattern, expected) => {
      const reporter = new DefaultReporter();

      expect(processConfigFiles([pattern], reporter)).toStrictEqual([expected]);
      expect(reporter.getWarnings()).toHaveLength(0);
    });

    test.each([
      ['*(pattern)', '**/*.*(js|ts)'],
      ['+(pattern)', '**/*.+(js|ts)'],
      ['!(pattern)', '**/*.!(js|ts)'],
      ['incomplete character class', '**/@([foo).ts'],
    ])('warns about %s extglob pattern', (title, pattern) => {
      const reporter = new DefaultReporter();

      const result = processConfigFiles([pattern], reporter);

      expect(result).toStrictEqual([]);

      const reports = reporter.getWarnings();
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain('Extglob patterns');
      expect(reports[0]).toContain(pattern);
    });

    test('rewrites supported extglobs and warns about unsupported ones', () => {
      const reporter = new DefaultReporter();

      const result = processConfigFiles(
        ['**/*.?(js|ts)', 'src/+(a|b).ts', '*.@(jpg|png)'],
        reporter
      );

      expect(result).toStrictEqual(['**/*.{,js,ts}', './*.{jpg,png}']);

      const reports = reporter.getWarnings();
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain('src/+(a|b).ts');
    });

    test('does not warn about regular glob patterns', () => {
      const reporter = new DefaultReporter();

      const result = processConfigFiles(
        ['**/*.js', 'src/*.ts', '*.json'],
        reporter
      );

      expect(result).toStrictEqual(['**/*.js', 'src/*.ts', './*.json']);

      const extglobWarnings = reporter
        .getWarnings()
        .filter((w) => w.includes('Extglob'));
      expect(extglobWarnings).toHaveLength(0);
    });

    test('retains extglob-like text in character classes and escaped tokens', () => {
      const reporter = new DefaultReporter();
      const patterns = ['src/[@()]/index.ts', 'src/\\@().ts'];

      expect(processConfigFiles(patterns, reporter)).toStrictEqual(patterns);
      expect(reporter.getWarnings()).toHaveLength(0);
    });
  });
});
