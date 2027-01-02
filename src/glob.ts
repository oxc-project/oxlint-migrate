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
export function anchorRootOnlyPattern(pattern: string): string {
  return pattern.includes('/') ? pattern : `./${pattern}`;
}

/** Rewrite a glob for Oxlint while retaining ESLint root-only semantics. */
export function rewriteGlobPattern(pattern: string): string {
  return anchorRootOnlyPattern(rewriteExtglobPattern(pattern));
}

const expandBraces = (pattern: string): string[] => {
  const choices = /\{([^{}]*)\}|\[(\w+)\]/.exec(pattern);
  if (!choices) return [pattern];
  const [match, braces, characters] = choices;
  const before = pattern.slice(0, choices.index);
  const after = pattern.slice(choices.index + match.length);
  // `[jt]` is the same as `{j,t}`.
  return (
    characters === undefined ? braces.split(',') : characters.split('')
  ).flatMap((choice) => expandBraces(before + choice + after));
};

const toRegExp = (pattern: string): RegExp => {
  // `**` only crosses directories when it is a whole path segment.
  const source = pattern.replace(
    /(?<![^/])\*\*\/|(?<![^/])\*\*$|\*+|\?|[.+^$|]/g,
    (token, offset: number) => {
      if (token === '?') return '[^/]';
      if (!token.startsWith('*')) return `\\${token}`;
      if (token === '**/') return '(?:.*/)?';
      const isSegment =
        token === '**' &&
        offset + 2 === pattern.length &&
        (offset === 0 || pattern[offset - 1] === '/');
      return isSegment ? '.*' : '[^/]*';
    }
  );
  return new RegExp(`^${source}$`, 's');
};

// Paths that `pattern` matches. `\0` stands for any character, so only a wildcard can match it.
// Different lengths make sure that `?` does not cover `*`.
const getSamplePaths = (pattern: string): string[] =>
  ['', '\0/', '\0\0/\0\0/'].flatMap((directories) =>
    ['', '\0\0'].map((characters) =>
      pattern
        .replace(/(?<![^/])\*\*\//g, () => directories)
        .replace(/(?<![^/])\*\*$/, () => `${directories}${characters || '\0'}`)
        .replace(/\*+/g, () => characters)
        .replaceAll('?', '\0')
    )
  );

/** Whether the pattern only uses `*`, `**`, `?`, `{a,b}` and `[ab]`. */
const isSimplePattern = (pattern: string) =>
  !/[\\!()]|\{[^{},]*\}/.test(pattern) &&
  expandBraces(pattern).every((item) => !/[{}[\]]/.test(item));

export const isLiteralPath = (pattern: string) =>
  isSimplePattern(pattern) && !/[*?{}[\]]/.test(pattern);

const normalizePattern = (pattern: string): string[] =>
  expandBraces(pattern).map((item) => item.replace(/^\.\//, ''));

const coversCache = new Map<string, boolean>();
const coversPattern = (patterns: string[], other: string): boolean => {
  const key = JSON.stringify([patterns, other]);
  let result = coversCache.get(key);
  if (result === undefined) {
    const matchers = patterns
      .filter(isSimplePattern)
      .flatMap(normalizePattern)
      .map(toRegExp);
    result = normalizePattern(other).every((pattern) => {
      const paths = getSamplePaths(pattern);
      return matchers.some((matcher) =>
        paths.every((path) => matcher.test(path))
      );
    });
    coversCache.set(key, result);
  }
  return result;
};

/**
 * Whether `patterns` match every file that `others` match, such as `**\/*.ts` and `**\/*.test.ts`.
 * Compares patterns with other syntax than `*`, `**`, `?`, `{a,b}` and `[ab]` as text.
 */
export function coversPatterns(patterns: string[], others: string[]): boolean {
  return (
    patterns.includes('**/*') ||
    others.every(
      (other) =>
        patterns.includes(other) ||
        (isSimplePattern(other) && coversPattern(patterns, other))
    )
  );
}

const removeCoveredPatterns = (patterns: string[]): string[] =>
  patterns.filter(
    (pattern, index) =>
      !patterns.some(
        (other, position) =>
          position !== index &&
          coversPatterns([other], [pattern]) &&
          (position < index || !coversPatterns([pattern], [other]))
      )
  );

/** Patterns for the files that two patterns share. If it is not complete, they can share more. */
type SharedPatterns = { patterns: string[]; isComplete: boolean };

const getSharedNames = (first: string, second: string): SharedPatterns => {
  if (coversPattern([first], second)) {
    return { patterns: [second], isComplete: true };
  }
  if (coversPattern([second], first)) {
    return { patterns: [first], isComplete: true };
  }
  const none = { patterns: [], isComplete: true };
  if (isLiteralPath(first) || isLiteralPath(second)) return none;

  const [start, otherStart] = [first, second].map((name) =>
    name.replace(/[*?].*$/s, '')
  );
  const [end, otherEnd] = [first, second].map((name) =>
    name.replace(/^.*[*?]/s, '')
  );
  const longStart = start.length > otherStart.length ? start : otherStart;
  const longEnd = end.length > otherEnd.length ? end : otherEnd;
  if (
    !longStart.startsWith(start) ||
    !longStart.startsWith(otherStart) ||
    !longEnd.endsWith(end) ||
    !longEnd.endsWith(otherEnd)
  ) {
    return none;
  }
  const isSingleStar = (name: string) => /^[^*?]*\*+[^*?]*$/.test(name);
  if (!isSingleStar(first) || !isSingleStar(second)) {
    return { patterns: [], isComplete: false };
  }
  // `a*` and `*.test.js` share `a*.test.js`. The start and the end can also overlap: `ab*` and `*bc` share `abc`.
  const patterns = [`${longStart}*${longEnd}`];
  for (let length = 1; length <= longEnd.length; length++) {
    const name = longStart + longEnd.slice(length);
    if (
      longStart.endsWith(longEnd.slice(0, length)) &&
      coversPattern([first], name) &&
      coversPattern([second], name)
    ) {
      patterns.push(name);
    }
  }
  return { patterns, isComplete: true };
};

const getSharedPaths = (first: string[], second: string[]): SharedPatterns => {
  if (first.length === 0 || second.length === 0) {
    const isSame = first.length === second.length;
    return { patterns: isSame ? [''] : [], isComplete: true };
  }
  const results: SharedPatterns[] = [];
  const add = (segments: SharedPatterns, rest: SharedPatterns) => {
    if (rest.patterns.length === 0 && rest.isComplete) return;
    results.push({
      patterns: segments.patterns.flatMap((segment) =>
        rest.patterns.map((path) => (path ? `${segment}/${path}` : segment))
      ),
      isComplete: segments.isComplete && rest.isComplete,
    });
  };
  const [segment, ...rest] = first;
  const [otherSegment, ...otherRest] = second;
  const asShared = (name: string) => ({ patterns: [name], isComplete: true });
  if (segment === '**' && otherSegment === '**') {
    add(asShared('**'), getSharedPaths(rest, second));
    add(asShared('**'), getSharedPaths(first, otherRest));
  } else if (segment === '**') {
    results.push(getSharedPaths(rest, second));
    add(asShared(otherSegment), getSharedPaths(first, otherRest));
  } else if (otherSegment === '**') {
    results.push(getSharedPaths(first, otherRest));
    add(asShared(segment), getSharedPaths(rest, second));
  } else {
    const shared = getSharedNames(segment, otherSegment);
    if (shared.patterns.length > 0 || !shared.isComplete) {
      add(shared, getSharedPaths(rest, otherRest));
    }
  }
  return {
    patterns: results.flatMap(({ patterns }) => patterns),
    isComplete: results.every(({ isComplete }) => isComplete),
  };
};

const sharedCache = new Map<string, SharedPatterns>();

/** Patterns for the files that both patterns match. */
export function getSharedPatterns(
  first: string,
  second: string
): SharedPatterns {
  if (coversPatterns([first], [second])) {
    return { patterns: [second], isComplete: true };
  }
  if (coversPatterns([second], [first])) {
    return { patterns: [first], isComplete: true };
  }
  if (!isSimplePattern(first) || !isSimplePattern(second)) {
    return { patterns: [], isComplete: false };
  }
  const key = JSON.stringify([first, second]);
  const cached = sharedCache.get(key);
  if (cached) return cached;

  const toSegments = (pattern: string) =>
    normalizePattern(pattern).map((item) =>
      item.replace(/(?<![^/])\*\*$/, '**/*').split('/')
    );
  const results = toSegments(first).flatMap((segments) =>
    toSegments(second).map((others) => getSharedPaths(segments, others))
  );
  const patterns = [...new Set(results.flatMap((item) => item.patterns))].map(
    anchorRootOnlyPattern
  );
  const result = {
    patterns: removeCoveredPatterns(patterns),
    isComplete: results.every(({ isComplete }) => isComplete),
  };
  sharedCache.set(key, result);
  return result;
}

/** Remove patterns that others cover, and join those that only differ in their extension. */
export function simplifyPatterns(patterns: string[]): string[] {
  const extensions = new Map<string, string[]>();
  for (const pattern of removeCoveredPatterns(patterns)) {
    const extension = /(?<=\.)\w+$/.exec(pattern)?.[0] ?? '';
    const stem = pattern.slice(0, pattern.length - extension.length);
    extensions.set(stem, [...(extensions.get(stem) ?? []), extension]);
  }
  return [...extensions].map(([stem, items]) =>
    items.length > 1 ? `${stem}{${items.join(',')}}` : stem + items[0]
  );
}
