import type { Reporter } from './types.js';

/**
 * Check if a glob pattern contains extglob patterns.
 * Extglob patterns are: ?(pattern), *(pattern), +(pattern), @(pattern), !(pattern)
 *
 * @param pattern - The glob pattern to check
 * @returns true if the pattern contains extglob patterns
 */
function hasExtglobPattern(pattern: string): boolean {
  // Match extglob patterns: ?(, *(, +(, @(, !(
  return /[?*+@!]\([^)]*\)/.test(pattern);
}

/**
 * Process ESLint config files field, separating simple string patterns
 * from nested arrays (AND glob patterns which are unsupported in oxlint).
 * Also warns about extglob patterns which are not supported in oxlint overrides.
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
      reporter?.addWarning(
        `ESLint AND glob patterns (nested arrays in files) are not supported in oxlint: ${JSON.stringify(file)}`
      );
      continue;
    }

    // Validate and process the single pattern
    const pattern = uniquePatterns[0];
    if (typeof pattern === 'string') {
      if (!hasExtglobPattern(pattern)) {
        simpleFiles.push(pattern);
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
