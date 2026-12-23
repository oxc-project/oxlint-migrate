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

  test('separates nested arrays from simple strings and reports them', () => {
    const reporter = new DefaultReporter();

    const result = processConfigFiles(
      [
        ['**/*.ts', '**/*.tsx'], // AND pattern - unsupported
        '**/*.js', // Simple pattern - supported
      ],
      reporter
    );

    expect(result).toStrictEqual(['**/*.js']);

    const reports = reporter.getWarnings();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('AND glob patterns');
    expect(reports[0]).toContain('nested arrays');
    expect(reports[0]).toContain('**/*.ts');
  });

  test('returns empty array when all files are nested arrays', () => {
    const reporter = new DefaultReporter();

    const result = processConfigFiles(
      [
        ['**/*.ts', '**/*.tsx'],
        ['**/*.js', '**/*.jsx'],
      ],
      reporter
    );

    expect(result).toStrictEqual([]);

    const reports = reporter.getWarnings();
    expect(reports).toHaveLength(2);
    expect(reports[0]).toContain('AND glob patterns');
    expect(reports[1]).toContain('AND glob patterns');
  });

  test('handles multiple nested arrays correctly', () => {
    const reporter = new DefaultReporter();

    const result = processConfigFiles(
      [
        ['**/*.ts', '**/*.tsx'],
        '**/*.js',
        ['**/*.mjs', '**/*.cjs'],
        ['**/*.vue', '**/*.vue'],
        '**/*.jsx',
      ],
      reporter
    );

    expect(result).toStrictEqual(['**/*.js', '**/*.vue', '**/*.jsx']);

    const reports = reporter.getWarnings();
    expect(reports).toHaveLength(2);
    expect(reports[0]).toContain('**/*.ts');
    expect(reports[1]).toContain('**/*.mjs');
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
      ['?(pattern)', '**/*.?(js|ts)'],
      ['*(pattern)', '**/*.*(js|ts)'],
      ['+(pattern)', '**/*.+(js|ts)'],
      ['@(pattern)', '**/*.@(js|ts)'],
      ['!(pattern)', '**/*.!(js|ts)'],
    ])('warns about %s extglob pattern', (title, pattern) => {
      console.log(`Testing extglob pattern: ${title}: {pattern: ${pattern}}`);
      const reporter = new DefaultReporter();

      const result = processConfigFiles([pattern], reporter);

      expect(result).toStrictEqual([]);

      const reports = reporter.getWarnings();
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain('Extglob patterns');
      expect(reports[0]).toContain(pattern);
    });

    test('warns about multiple extglob patterns', () => {
      const reporter = new DefaultReporter();

      const result = processConfigFiles(
        ['**/*.?(js|ts)', 'src/+(a|b).ts', '*.@(jpg|png)'],
        reporter
      );

      expect(result).toStrictEqual([]);

      const reports = reporter.getWarnings();
      expect(reports).toHaveLength(3);
      expect(reports[0]).toContain('**/*.?(js|ts)');
      expect(reports[1]).toContain('src/+(a|b).ts');
      expect(reports[2]).toContain('*.@(jpg|png)');
    });

    test('does not warn about regular glob patterns', () => {
      const reporter = new DefaultReporter();

      const result = processConfigFiles(
        ['**/*.js', 'src/*.ts', '*.json'],
        reporter
      );

      expect(result).toStrictEqual(['**/*.js', 'src/*.ts', '*.json']);

      const extglobWarnings = reporter
        .getWarnings()
        .filter((w) => w.includes('Extglob'));
      expect(extglobWarnings).toHaveLength(0);
    });
  });
});
