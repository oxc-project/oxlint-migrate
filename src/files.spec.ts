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

  test('does not create extglobs by removing empty required groups', () => {
    const reporter = new DefaultReporter();

    expect(
      processConfigFiles(['src/?@()(foo).ts', 'src/+@()(foo).ts'], reporter)
    ).toStrictEqual(['src/?{,}(foo).ts', 'src/+{,}(foo).ts']);
    expect(reporter.getWarnings()).toStrictEqual([]);
  });

  test('drops an empty extension intersection without reporting it', () => {
    const reporter = new DefaultReporter();

    expect(
      processConfigFiles([['src/**/*.ts', '**/*.js'], '**/*.vue'], reporter)
    ).toStrictEqual(['**/*.vue']);
    expect(reporter.getWarnings()).toHaveLength(0);
  });

  test('rewrites AND operands before intersecting their extensions', () => {
    const reporter = new DefaultReporter();

    expect(
      processConfigFiles(
        [
          ['**/*.{ts,tsx}', '**/*.stories.@(ts|tsx)'],
          ['src/**/*.@(js|ts)', '**/*.@(ts|tsx)'],
          ['**/*.@(js|jsx)', 'src/**/*.@(ts|tsx)'],
        ],
        reporter
      )
    ).toStrictEqual(['**/*.stories.{ts,tsx}', 'src/**/*.ts']);
    expect(reporter.getWarnings()).toHaveLength(0);
  });

  test('reports unsupported rewritten AND patterns using the original operands', () => {
    const reporter = new DefaultReporter();
    const patterns = [
      ['**/*.@(ts|tsx)', 'src/**/*.+(ts|tsx)'],
      ['**/*.@(ts|tsx)', () => true],
    ];

    expect(processConfigFiles(patterns, reporter)).toStrictEqual([]);
    expect(reporter.getWarnings()).toHaveLength(2);
    for (const [index, pattern] of patterns.entries()) {
      expect(reporter.getWarnings()[index]).toContain(JSON.stringify(pattern));
    }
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
  });
});
