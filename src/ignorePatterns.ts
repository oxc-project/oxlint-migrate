import type {
  ESLint,
  Options,
  OxlintConfig,
  OxlintConfigOverride,
} from './types.js';
import {
  anchorRootOnlyPattern,
  expandEmptyBraceAlternatives,
  hasUnsupportedExtglobPattern,
  rewriteGlobPattern,
} from './glob.js';

function rewriteIgnorePattern(
  pattern: string,
  options?: Options,
  rootOnlyPrefix: './' | '/' = './'
) {
  const isNegated = pattern.startsWith('!');
  const rewritten = rewriteGlobPattern(
    isNegated ? pattern.slice(1) : pattern,
    rootOnlyPrefix
  );

  if (hasUnsupportedExtglobPattern(rewritten)) {
    options?.reporter?.addWarning(
      `Extglob patterns are not supported: "${pattern}".`
    );
    return undefined;
  }

  return isNegated ? `!${rewritten}` : rewritten;
}

/**
 * Convert the `ignores` of an ESLint config that has `files` into the
 * `excludeFiles` of the matching oxlint override.
 *
 * Negated patterns (`!pattern`) re-include files in ESLint. `excludeFiles`
 * has no equivalent, so the whole list is skipped rather than excluding more
 * files than the ESLint config does.
 */
export const transformOverrideIgnores = (
  eslintConfig: ESLint.Config,
  targetConfig: OxlintConfigOverride,
  options?: Options
): void => {
  const { ignores } = eslintConfig;

  if (ignores === undefined || ignores.length === 0) {
    return;
  }

  if (ignores.some((pattern) => pattern.startsWith('!'))) {
    options?.reporter?.addWarning(
      `negated patterns in an override ignore list are not supported: ${JSON.stringify(ignores)}`
    );
    return;
  }

  targetConfig.excludeFiles = [
    ...new Set(
      ignores.flatMap((pattern) => {
        const rewritten = rewriteIgnorePattern(pattern, options);
        return rewritten === undefined ? [] : [rewritten];
      })
    ),
  ];
};

export const transformIgnorePatterns = (
  eslintConfig: ESLint.Config,
  targetConfig: OxlintConfig,
  options?: Options
): void => {
  if (eslintConfig.ignores === undefined) {
    return;
  }

  if (targetConfig.ignorePatterns === undefined) {
    targetConfig.ignorePatterns = [];
  }

  const patterns = eslintConfig.ignores.flatMap((ignore) => {
    const rewritten = rewriteIgnorePattern(ignore, options, '/');
    if (rewritten === undefined) {
      return [];
    }

    const isNegated = ignore.startsWith('!');
    const glob = isNegated ? rewritten.slice(1) : rewritten;
    return expandEmptyBraceAlternatives(glob).map((pattern) => {
      const anchored = anchorRootOnlyPattern(pattern, '/');
      const escaped = /^[!#]/.test(anchored) ? `\\${anchored}` : anchored;
      return isNegated ? `!${escaped}` : escaped;
    });
  });

  const combinedPatterns = [...targetConfig.ignorePatterns, ...patterns];
  targetConfig.ignorePatterns = [
    ...new Set(combinedPatterns.reverse()),
  ].reverse();
};
