import type { Reporter } from './types.js';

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

// Match tokens in an extglob body which must retain their literal meaning when
// moved into a brace expansion: escaped characters, character classes, and
// existing brace groups. The remaining `|` and `,` tokens are separators and
// literal commas, respectively.
const extglobChoiceToken = /\\.|\[(?:\\.|[^\]])*]|\{(?:\\.|[^{}])*}|[|,]/g;

// Match syntax which can contain extglob-looking text without being an
// extglob itself. Replacing it with a sentinel prevents adjacent characters
// from being joined into a false positive.
const ignoredExtglobSyntax = /\\.|\[(?:\\.|[^\]])*]/g;

function intersectFilePatterns(patterns: unknown[]): string[] | undefined {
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
  // Oxlint matches bare file names at any depth, so anchor root-only patterns.
  const path = stem.includes('/') ? stem : `./${stem}`;
  return [`${path}.${suffix}`];
}

/**
 * Rewrite extglob operators which have an equivalent brace expansion in Oxlint.
 *
 * `?(...)` is an optional choice, represented by an empty first brace choice,
 * and `@(...)` is a required choice. The remaining extglob operators have no
 * equivalent brace expansion and are left in the pattern for the caller to
 * report as unsupported.
 */
function rewriteExtglobPattern(pattern: string): string {
  let rewritten = pattern;
  let previous: string;

  do {
    previous = rewritten;
    rewritten = rewritten.replace(
      rewritableExtglob,
      (match, operator?: string, choices?: string) => {
        if (!operator || choices === undefined) return match;

        const braceChoices = choices.replace(extglobChoiceToken, (choice) => {
          if (choice === '|') return ',';
          if (choice === ',') return '\\,';
          return choice;
        });
        return operator === '?' ? `{,${braceChoices}}` : `{${braceChoices}}`;
      }
    );
  } while (rewritten !== previous);

  return rewritten;
}

/**
 * Check if a glob pattern contains extglob patterns.
 * Extglob patterns are: ?(pattern), *(pattern), +(pattern), @(pattern), !(pattern)
 */
function hasUnsupportedExtglobPattern(pattern: string): boolean {
  // Match extglob patterns: ?(, *(, +(, @(, !(
  return /[?*+@!]\([^)]*\)/.test(pattern.replace(ignoredExtglobSyntax, '_'));
}

// ESLint treats patterns without a slash as root-only, whereas Oxlint matches
// bare file names at any depth. Prefix root-only patterns to preserve ESLint's
// matching behavior.
function anchorRootOnlyPattern(pattern: string): string {
  return pattern.includes('/') ? pattern : `./${pattern}`;
}
/**
 * Convert ESLint config files to Oxlint patterns, reducing AND patterns
 * when a glob only restricts the other pattern's extensions.
 * Rewrites optional and required extglobs to brace expansions, and warns about
 * unsupported extglob patterns.
 *
 * @param files - The files field from ESLint config (can be string, array of strings, or array with nested arrays)
 * @param reporter - Optional reporter to report unsupported AND patterns, extglob patterns, and non-string matchers
 * @returns Array of simple string patterns (valid files)
 */
export function processConfigFiles(
  files: unknown,
  reporter?: Reporter
): string[] {
  const filesArray = Array.isArray(files) ? files : [files];
  const simpleFiles: string[] = [];

  for (const file of filesArray) {
    // Extract the actual pattern(s) from nested arrays or single values
    const patterns = Array.isArray(file) ? file : [file];

    // Skip empty nested arrays
    if (patterns.length === 0) continue;

    // For nested arrays, deduplicate to check for true AND patterns
    // (multiple distinct patterns, not just duplicates)
    const uniquePatterns = Array.isArray(file)
      ? [...new Set<unknown>(patterns)]
      : patterns;

    // Check for AND patterns (multiple distinct patterns in a nested array)
    if (Array.isArray(file) && uniquePatterns.length > 1) {
      const intersection = intersectFilePatterns(file);
      if (intersection !== undefined) {
        if (intersection.length === 0) {
          continue;
        }
        uniquePatterns.length = 0;
        // intersection currently only returns one entry at max
        uniquePatterns.push(...intersection);
      } else {
        reporter?.addWarning(
          `ESLint AND glob patterns (nested arrays in files) are not supported in oxlint: ${JSON.stringify(file)}`
        );
        continue;
      }
    }

    if (uniquePatterns.length === 0) {
      continue;
    }

    // Validate and process the single pattern
    const pattern = uniquePatterns[0];
    if (typeof pattern === 'string') {
      const rewrittenPattern = rewriteExtglobPattern(pattern);
      if (!hasUnsupportedExtglobPattern(rewrittenPattern)) {
        simpleFiles.push(anchorRootOnlyPattern(rewrittenPattern));
      } else {
        reporter?.addWarning(
          `Extglob patterns are not supported: "${pattern}".`
        );
      }
    } else {
      reporter?.addWarning(
        'ESLint function matchers in files are not supported in oxlint'
      );
    }
  }

  return simpleFiles;
}
