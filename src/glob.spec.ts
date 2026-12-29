import { describe, expect, test } from 'vitest';
import {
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
