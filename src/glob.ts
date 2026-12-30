// Match a simple glob path with literal brace choices and a literal extension or extension list.
const extensionGlob =
  /^((?:[\w@.*/-]|\{[\w-]+(?:,[\w-]+)+\})+)\.([\w-]+|\{[\w-]+(?:,[\w-]+)+\})$/;

// Match escaped characters and complete character classes so they are
// preserved, a literal empty brace pair, or a non-nested optional (`?()`)
// or required (`@()`) extglob.
// Its body also accepts escaped characters and complete character classes,
// which may contain parentheses. It deliberately excludes `*()`, `+()`, and
// `!()` extglobs, which cannot be brace-expanded.
const rewritableExtglob =
  /\\.|\[(?:\\.|[^\]])*]|\{\}|([?@])\(((?:\\.|\[(?:\\.|[^\]])*]|[^()[\\])*)\)/g;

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
        if (!operator || choices === undefined) {
          return match === '{}' ? '\\{\\}' : match;
        }
        let braceDepth = 0;
        let hasAlternatives = false;
        const braceChoices = choices.replace(extglobChoiceToken, (choice) => {
          if (choice === '{') braceDepth++;
          else if (choice === '}' && braceDepth > 0) braceDepth--;
          else if (braceDepth === 0) {
            if (choice === '|') {
              hasAlternatives = true;
              return ',';
            }
            if (choice === ',') return '\\,';
          }
          return choice;
        });
        // Keep an empty group so adjacent characters cannot form an extglob.
        if (operator === '@' && !hasAlternatives) return choices || '{,}';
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
export function anchorRootOnlyPattern(
  pattern: string,
  rootOnlyPrefix: './' | '/' = './'
): string {
  return pattern.includes('/') ? pattern : `${rootOnlyPrefix}${pattern}`;
}

/** Rewrite a glob for Oxlint while retaining ESLint root-only semantics. */
export function rewriteGlobPattern(
  pattern: string,
  rootOnlyPrefix: './' | '/' = './'
): string {
  return anchorRootOnlyPattern(rewriteExtglobPattern(pattern), rootOnlyPrefix);
}

/** Expand empty brace alternatives into separate complete glob patterns. */
export function expandEmptyBraceAlternatives(pattern: string): string[] {
  const braces: {
    start: number;
    choiceStart: number;
    choices: string[];
  }[] = [];

  for (let index = 0; index < pattern.length; index++) {
    const character = pattern[index];

    if (character === '\\') {
      index++;
    } else if (character === '[') {
      while (++index < pattern.length) {
        if (pattern[index] === '\\') {
          index++;
        } else if (pattern[index] === ']') {
          break;
        }
      }
    } else if (character === '{') {
      braces.push({
        start: index,
        choiceStart: index + 1,
        choices: [],
      });
    } else if (character === '}' && braces.length > 0) {
      const brace = braces.pop()!;
      brace.choices.push(pattern.slice(brace.choiceStart, index));

      if (brace.choices.length === 1 && brace.choices[0] === '') {
        return expandEmptyBraceAlternatives(
          `${pattern.slice(0, brace.start)}\\{\\}${pattern.slice(index + 1)}`
        );
      }

      if (brace.choices.length > 1 && brace.choices.includes('')) {
        const expanded = brace.choices.map(
          (choice) =>
            pattern.slice(0, brace.start) + choice + pattern.slice(index + 1)
        );
        return [...new Set(expanded.flatMap(expandEmptyBraceAlternatives))];
      }
    } else if (character === ',' && braces.length > 0) {
      const brace = braces[braces.length - 1];
      brace.choices.push(pattern.slice(brace.choiceStart, index));
      brace.choiceStart = index + 1;
    }
  }

  return [pattern];
}
