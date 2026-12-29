import type {
  ESLint,
  Options,
  OxlintConfig,
  OxlintConfigOverride,
} from './types.js';
import {
  expandEmptyBraceAlternatives,
  hasUnsupportedExtglobPattern,
  rewriteGlobPattern,
} from './glob.js';

function rewriteIgnorePattern(pattern: string, options?: Options) {
  const isNegated = pattern.startsWith('!');
  const rewritten = rewriteGlobPattern(isNegated ? pattern.slice(1) : pattern);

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

  for (const ignores of eslintConfig.ignores) {
    const rewritten = rewriteIgnorePattern(ignores, options);
    if (rewritten === undefined) {
      continue;
    }

    for (const pattern of expandEmptyBraceAlternatives(rewritten)) {
      if (!targetConfig.ignorePatterns.includes(pattern)) {
        targetConfig.ignorePatterns.push(pattern);
      }
    }
  }
};
