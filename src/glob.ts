// Match a simple glob path with literal brace choices and a literal extension or extension list.
const extensionGlob =
  /^((?:[\w@.*/-]|\{[\w-]+(?:,[\w-]+)+\})+)\.([\w-]+|\{[\w-]+(?:,[\w-]+)+\})$/;

// Match escaped characters and complete character classes so they are
// preserved, or a non-nested optional (`?()`) or required (`@()`) extglob.
// Its body also accepts escaped characters and complete character classes,
// which may contain parentheses. It deliberately excludes `*()`, `+()`, and
// `!()` extglobs, which cannot be brace-expanded.
const rewritableExtglob =
  /\\.|\[(?:\\.|[^\]])*]|([?@])\(((?:\\.|\[(?:\\.|[^\]])*]|[^()[\\])*)\)/g;

// Tokenize escaped characters and character classes as units so their contents
// cannot affect brace depth or be mistaken for separators.
const extglobChoiceToken = /\\.|\[(?:\\.|[^\]])*]|[{}|,]/g;

// Match syntax which can contain extglob-looking text without being an
// extglob itself. Replacing it with a sentinel prevents adjacent characters
// from being joined into a false positive.
const ignoredExtglobSyntax = /\\.|\[(?:\\.|[^\]])*]/g;

export function intersectFilePatterns(
  patterns: unknown[]
): string[] | undefined {
  if (patterns.length !== 2) return undefined;
  const [first, second] = patterns;
  if (typeof first !== 'string' || typeof second !== 'string') return undefined;

  const left = extensionGlob.exec(first);
  const right = extensionGlob.exec(second);
  if (!left || !right) return undefined;
  const [filter, scoped] = left[1] === '**/*' ? [left, right] : [right, left];
  if (filter[1] !== '**/*') return undefined;
  const stem = scoped[1];

  const extensions = (suffix: string) => suffix.replace(/[{}]/g, '').split(',');
  const allowed = new Set(extensions(filter[2]));
  const shared = extensions(scoped[2]).filter((ext) => allowed.has(ext));
  // This is a valid, but impossible, conjunction rather than an unsupported
  // pattern. Return an empty result so callers can omit it without warning.
  if (shared.length === 0) return [];

  const suffix = shared.length === 1 ? shared[0] : `{${shared.join(',')}}`;
  return [anchorRootOnlyPattern(`${stem}.${suffix}`)];
}

/** Rewrite `?()` and `@()` extglobs as equivalent Oxlint brace expansions. */
function rewriteExtglobPattern(pattern: string): string {
  let rewritten = pattern;
  let previous: string;

  do {
    previous = rewritten;
    rewritten = rewritten.replace(
      rewritableExtglob,
      (match, operator?: string, choices?: string) => {
        if (!operator || choices === undefined) return match;

        let braceDepth = 0;
        const braceChoices = choices.replace(extglobChoiceToken, (choice) => {
          if (choice === '{') braceDepth++;
          else if (choice === '}' && braceDepth > 0) braceDepth--;
          else if (braceDepth === 0) {
            if (choice === '|') return ',';
            if (choice === ',') return '\\,';
          }
          return choice;
        });
        return operator === '?' ? `{,${braceChoices}}` : `{${braceChoices}}`;
      }
    );
  } while (rewritten !== previous);

  return rewritten;
}

/** Check whether a pattern still contains an extglob Oxlint cannot represent. */
export function hasUnsupportedExtglobPattern(pattern: string): boolean {
  return /[?*+@!]\([^)]*\)/.test(pattern.replace(ignoredExtglobSyntax, '_'));
}

// ESLint treats patterns without a slash as root-only, whereas Oxlint matches
// bare file names at any depth. Prefix root-only patterns to preserve ESLint's
// matching behavior.
function anchorRootOnlyPattern(pattern: string): string {
  return pattern.includes('/') ? pattern : `./${pattern}`;
}

/** Rewrite a glob for Oxlint while retaining ESLint root-only semantics. */
export function rewriteGlobPattern(pattern: string): string {
  return anchorRootOnlyPattern(rewriteExtglobPattern(pattern));
}

const expandBraces = (pattern: string): string[] => {
  const braces = /\{([^{}]*)\}/.exec(pattern);
  if (!braces) return [pattern];
  const before = pattern.slice(0, braces.index);
  const after = pattern.slice(braces.index + braces[0].length);
  return braces[1]
    .split(',')
    .flatMap((choice) => expandBraces(before + choice + after));
};

const toRegExp = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern.replace(
      /(?<![^/])\*\*\/|(?<![^/])\*\*$|\*+|\?|[.+^$()|{}]/g,
      (token) => {
        if (token === '**/') return '(?:.*/)?';
        if (token === '?') return '[^/]';
        if (!token.startsWith('*')) return `\\${token}`;
        return token === '**' ? '.*' : '[^/]*';
      }
    )}$`,
    's'
  );

// Paths that `pattern` matches. `\0` stands for any character, so only a wildcard can match it.
const getSamplePaths = (pattern: string): string[] =>
  ['', '\0/', '\0/\0/'].flatMap((directories) =>
    ['', '\0\0'].map((characters) =>
      pattern
        .replace(/(?<![^/])\*\*\//g, () => directories)
        .replace(/(?<![^/])\*\*$/, () => `${directories}\0`)
        .replace(/\*+/g, () => characters)
        .replaceAll('?', '\0')
    )
  );

/**
 * Whether `patterns` match every file that `others` match, such as `**\/*.ts` and `**\/*.test.ts`.
 * Compares patterns with other syntax than `*`, `**`, `?` and `{a,b}` as text.
 */
export function coversPatterns(patterns: string[], others: string[]): boolean {
  const isSimple = (pattern: string) => !/[\\[\]!()]/.test(pattern);
  const normalize = (items: string[]) =>
    items
      .filter(isSimple)
      .flatMap(expandBraces)
      .map((pattern) => pattern.replace(/^\.\//, ''));
  const matchers = normalize(patterns).map(toRegExp);
  return others.every(
    (other) =>
      patterns.includes(other) ||
      (isSimple(other) &&
        normalize([other]).every((pattern) => {
          const paths = getSamplePaths(pattern);
          return matchers.some((matcher) =>
            paths.every((path) => matcher.test(path))
          );
        }))
  );
}
