import type {
  ESLint,
  Options,
  OxlintConfigOrOverride,
  Reporter,
} from './types.js';

/**
 * Convert the `ignores` of an ESLint config that has `files` into the
 * `excludeFiles` of the matching oxlint override.
 *
 * Negated patterns (`!pattern`) re-include files in ESLint. `excludeFiles`
 * has no equivalent, so the whole list is skipped rather than excluding more
 * files than the ESLint config does.
 */
export const transformOverrideIgnores = (
  ignores: ESLint.Config['ignores'],
  reporter?: Reporter
): string[] | undefined => {
  if (ignores === undefined || ignores.length === 0) {
    return undefined;
  }

  if (ignores.some((pattern) => pattern.startsWith('!'))) {
    reporter?.addWarning(
      `negated patterns in an override ignore list are not supported: ${JSON.stringify(ignores)}`
    );
    return undefined;
  }

  return [...new Set(ignores)];
};

export const transformIgnorePatterns = (
  eslintConfig: ESLint.Config,
  targetConfig: OxlintConfigOrOverride,
  _options?: Options
) => {
  if (eslintConfig.ignores === undefined) {
    return;
  }

  // overrides get their ignores as `excludeFiles` when they are created
  if ('files' in targetConfig) {
    return;
  }

  if (targetConfig.ignorePatterns === undefined) {
    targetConfig.ignorePatterns = [];
  }

  for (const ignores of eslintConfig.ignores) {
    if (!targetConfig.ignorePatterns.includes(ignores)) {
      targetConfig.ignorePatterns.push(ignores);
    }
  }
};
