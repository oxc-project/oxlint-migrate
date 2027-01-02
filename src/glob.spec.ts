import { describe, expect, test } from 'vitest';
import {
  coversPatterns,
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
    ['*.ts', './*.ts'],
    ['*.@(ts|tsx)', './*.{ts,tsx}'],
  ])('rewrites %s as %s', (pattern, expected) => {
    expect(rewriteGlobPattern(pattern)).toBe(expected);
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

describe('coversPatterns', () => {
  test.each([
    [['**/*.ts'], ['**/*.test.ts'], true],
    [['**/*.js'], ['./a.js', 'src/**/*.js'], true],
    [['**/*.{js,ts}'], ['**/*.ts'], true],
    [['**/*.js', '**/*.ts'], ['**/*.{js,ts}'], true],
    [['src/**'], ['src/a/*.js'], true],
    [['**/*'], ['src/**'], true],
    [['**/*.[jt]s'], ['**/*.[jt]s'], true],
    [['**/*.test.ts'], ['**/*.ts'], false],
    [['src/*.js'], ['src/**/*.js'], false],
    [['src/**/*.js'], ['**/*.js'], false],
    [['./*.js'], ['src/a.js'], false],
    [['a?.js'], ['a*.js'], false],
    [['**/*.js'], ['**/*.js', '**/*.ts'], false],
    [['**/*.[jt]s'], ['**/*.js'], false],
    [['a.js'], ['abjs'], false],
  ])('%j covers %j: %s', (patterns, others, expected) => {
    expect(coversPatterns(patterns, others)).toBe(expected);
  });
});
