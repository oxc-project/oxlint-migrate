import type { Reporter } from './types.js';
import {
  hasUnsupportedExtglobPattern,
  intersectFilePatterns,
  rewriteGlobPattern,
} from './glob.js';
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
      const intersection = intersectFilePatterns(
        file.map((pattern) =>
          typeof pattern === 'string' ? rewriteGlobPattern(pattern) : pattern
        )
      );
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
      const rewrittenPattern = rewriteGlobPattern(pattern);
      if (!hasUnsupportedExtglobPattern(rewrittenPattern)) {
        simpleFiles.push(rewrittenPattern);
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
