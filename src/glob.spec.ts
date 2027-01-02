import { describe, expect, test } from 'vitest';
import {
  coversPatterns,
  getPatternsInDirectory,
  getSharedPatterns,
  hasUnsupportedExtglobPattern,
  intersectFilePatterns,
  rewriteGlobPattern,
  simplifyPatterns,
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
    [['**/*.[jt]s'], ['**/*.js'], true],
    [['**/*.{,[cm]}js'], ['**/*.mjs', '**/*.js'], true],
    [['**/*.[!j]s'], ['**/*.ts'], false],
    [['a.js'], ['abjs'], false],
    [['foo**bar.js'], ['foo/bar.js'], false],
    [['foo**'], ['foo/a.js'], false],
    [['src/**/?'], ['src/**'], false],
    [['src/**/??'], ['src/**'], false],
    [['src/**/?*'], ['src/**'], true],
  ])('%j covers %j: %s', (patterns, others, expected) => {
    expect(coversPatterns(patterns, others)).toBe(expected);
  });
});

describe('getSharedPatterns', () => {
  test.each([
    ['**/*.js', 'a.js', ['a.js']],
    ['src/**', '**/*.js', ['src/**/*.js']],
    ['**/*.test.js', 'src/**/*.js', ['src/**/*.test.js']],
    ['src/*/*.js', 'src/nested/**/*.js', ['src/nested/*.js']],
    ['a/**/*.js', '**/b/*.js', ['a/**/b/*.js']],
    ['**/test-*.js', '**/*.spec.js', ['**/test-*.spec.js']],
    ['ab*', '*bc', ['./ab*bc', './abc']],
    ['**/*.{js,ts}', 'src/*.{ts,tsx}', ['src/*.ts']],
    ['src/**/*.ts', '**/*.js', []],
    ['a.js', 'b.js', []],
    ['*.js', 'src/**', []],
  ])('%s and %s: %j', (first, second, patterns) => {
    const expected = { patterns, isComplete: true };
    expect(getSharedPatterns(first, second)).toEqual(expected);
    expect(getSharedPatterns(second, first)).toEqual(expected);
  });

  test.each([
    ['a?*.js', '*b.js'],
    ['[a-c].js', 'a.js'],
  ])('%s and %s can share unknown files', (first, second) => {
    expect(getSharedPatterns(first, second).isComplete).toBe(false);
  });
});

test('simplifyPatterns', () => {
  expect(
    simplifyPatterns([
      '**/*.test.ts',
      'src/**/*.test.ts',
      'a.js',
      '**/*.test.tsx',
      'a.js',
      'bin/cli',
    ])
  ).toEqual(['**/*.test.{ts,tsx}', 'a.js', 'bin/cli']);
});

describe('getPatternsInDirectory', () => {
  test.each([
    ['project/src/*.js', 'project', ['src/*.js']],
    ['**/*.js', 'project', ['**/*.js']],
    ['**/project/*.js', 'project', ['*.js', '**/project/*.js']],
    ['*/a/**', 'b/a', ['**']],
    ['{project,other}/a.js', 'project', ['a.js']],
    ['project/[a-c].js', 'project', ['[a-c].js']],
    ['*.js', 'project', []],
    ['other/**', 'project', []],
  ])('%s in %s: %j', (pattern, directory, expected) => {
    expect(getPatternsInDirectory(pattern, directory)).toEqual(expected);
  });
});

describe('patterns with many possibilities', () => {
  const repeat = (part: string, end: string) => part.repeat(30) + end;

  test('finds no shared files', () => {
    const shared = getSharedPatterns(
      repeat('**/a/', 'x.js'),
      repeat('**/b/', 'y.js')
    );
    expect(shared).toEqual({ patterns: [], isComplete: true });
  }, 1000);

  test('stops when there are too many', () => {
    for (const [first, second] of [
      [repeat('**/a/', '**/*.js'), repeat('**/b/', '**/*.js')],
      [repeat('{a,b}', '*.js'), 'a*.js'],
    ]) {
      const shared = getSharedPatterns(first, second);
      expect(shared).toEqual({ patterns: [], isComplete: false });
    }
  }, 1000);

  test('compares many wildcards', () => {
    expect(coversPatterns([repeat('*a', '')], [repeat('a', 'b')])).toBe(false);
    expect(coversPatterns([repeat('**/a/', 'x.js')], ['**/a/x.js'])).toBe(
      false
    );
  }, 1000);
});
