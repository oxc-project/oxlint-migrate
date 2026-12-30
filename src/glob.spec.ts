import { describe, expect, test } from 'vitest';
import {
  expandEmptyBraceAlternatives,
  hasUnsupportedExtglobPattern,
  intersectFilePatterns,
  rewriteGlobPattern,
} from './glob.js';

describe('intersectFilePatterns', () => {
  test.each([
    [['src/**/*.{ts,tsx}', '**/*.ts'], ['src/**/*.ts']],
    [['**/*.{ts,tsx}', '**/*.{js,ts,jsx,tsx}'], ['**/*.{ts,tsx}']],
    [['**/*.{js,ts}', 'test/**/spec.{cjs,ts,js}'], ['test/**/spec.{ts,js}']],
    [['**/*.ts', 'index.ts'], ['./index.ts']],
    [['*.{ts,tsx}', '**/*.ts'], ['./*.ts']],
    [['src/**/*.ts', '**/*.js'], []],
  ])('intersects %j as %j', (patterns, expected) => {
    expect(intersectFilePatterns(patterns)).toStrictEqual(expected);
  });

  test.each([
    [['src/**/*.ts', 'test/**/*.ts']],
    [['src/**/*.ts', './**/*.ts']],
    [['**/*.ts', 'src/**/*.ts', '**/*.ts']],
  ])('does not reduce unsupported conjunctions: %j', (patterns) => {
    expect(intersectFilePatterns(patterns)).toBeUndefined();
  });
});

describe('rewriteGlobPattern', () => {
  test.each([
    ['**/*.?([cm])[jt]s?(x)', '**/*.{,[cm]}[jt]s{,x}'],
    ['**/*.stories.@(ts|tsx)', '**/*.stories.{ts,tsx}'],
    ['**/@([)]|foo).ts', '**/{[)],foo}.ts'],
    ['**/@(foo\\|bar|baz).ts', '**/{foo\\|bar,baz}.ts'],
    ['**/@(foo,bar|baz).ts', '**/{foo\\,bar,baz}.ts'],
    ['**/@(foo{a,b}|baz).ts', '**/{foo{a,b},baz}.ts'],
    ['**/@(foo|@(bar|@(baz|qux))).ts', '**/{foo,{bar,{baz,qux}}}.ts'],
    ['**/@(foo{a,{b,c}}|baz).ts', '**/{foo{a,{b,c}},baz}.ts'],
    ['**/@(foo\\{|bar,baz).ts', '**/{foo\\{,bar\\,baz}.ts'],
    ['**/@([{|,}]|bar,baz).ts', '**/{[{|,}],bar\\,baz}.ts'],
    ['src/file{}.ts', 'src/file\\{\\}.ts'],
    ['src/@(file{}|other).ts', 'src/{file\\{\\},other}.ts'],
    ['src/file@().ts', 'src/file{,}.ts'],
    ['src/file?().ts', 'src/file{,}.ts'],
    ['src/?@()(foo).ts', 'src/?{,}(foo).ts'],
    ['src/+@()(foo).ts', 'src/+{,}(foo).ts'],
    ['src/@(@()).ts', 'src/{,}.ts'],
    ['**/@(?(s)).ts', '**/{,s}.ts'],
    ['**/@(@(?(s))).ts', '**/{,s}.ts'],
    ['src/@(a,b).ts', 'src/a,b.ts'],
    ['src/@(a\\|b).ts', 'src/a\\|b.ts'],
    ['src/@([|]).ts', 'src/[|].ts'],
    ['src/[{}]/file\\{\\}.ts', 'src/[{}]/file\\{\\}.ts'],
    ['*.ts', './*.ts'],
    ['*.@(ts|tsx)', './*.{ts,tsx}'],
  ])('rewrites %s as %s', (pattern, expected) => {
    expect(rewriteGlobPattern(pattern)).toBe(expected);
  });
});

describe('expandEmptyBraceAlternatives', () => {
  test('expands an empty alternative into complete patterns', () => {
    expect(
      expandEmptyBraceAlternatives('**/auto-import{,s}.d.ts')
    ).toStrictEqual(['**/auto-import.d.ts', '**/auto-imports.d.ts']);
  });

  test('expands multiple empty alternatives into every combination', () => {
    expect(expandEmptyBraceAlternatives('file{,s}{,.d}.ts')).toStrictEqual([
      'file.ts',
      'file.d.ts',
      'files.ts',
      'files.d.ts',
    ]);
  });

  test('escapes literal empty braces without removing them', () => {
    expect(expandEmptyBraceAlternatives('src/file{}{,s}.ts')).toStrictEqual([
      'src/file\\{\\}.ts',
      'src/file\\{\\}s.ts',
    ]);
    expect(expandEmptyBraceAlternatives('src/file{,}.ts')).toStrictEqual([
      'src/file.ts',
    ]);
  });

  test('preserves non-empty brace groups, escaped braces, and character classes', () => {
    const patterns = ['src/{a,b}/file\\{,s\\}.ts', 'src/[{},]/file.ts'];

    for (const pattern of patterns) {
      expect(expandEmptyBraceAlternatives(pattern)).toStrictEqual([pattern]);
    }
  });
});

describe('hasUnsupportedExtglobPattern', () => {
  test.each([
    '**/*.*(js|ts)',
    '**/*.+(js|ts)',
    '**/*.!(js|ts)',
    '**/@([foo).ts',
  ])('detects %s', (pattern) => {
    expect(hasUnsupportedExtglobPattern(pattern)).toBe(true);
  });

  test.each(['src/[@()]/index.ts', 'src/\\@().ts'])(
    'ignores literal syntax in %s',
    (pattern) => {
      expect(hasUnsupportedExtglobPattern(pattern)).toBe(false);
    }
  );
});
