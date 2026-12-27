import type { Reporter } from './types.js';

// Splits a glob at its last dot into a path and its extensions.
// The path is plain text, `*` and brace lists. The extensions are one name or a brace list.
//
// `**/*.ts`                  -> `**/*` and `ts`
// `**/*.d.ts`                -> `**/*.d` and `ts`
// `src/{app,lib}/*.{ts,tsx}` -> `src/{app,lib}/*` and `{ts,tsx}`
//
// Not matched: `src/**` (no extension), `**/*.[jt]s`, `**/*.?(c)ts`, `!**/*.ts`
const extensionGlob =
  /^((?:[\w@.*/-]|\{[\w-]+(?:,[\w-]+)+\})+)\.([\w-]+|\{[\w-]+(?:,[\w-]+)+\})$/;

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
  // the pattern combined can not match any file, so no rules are applied
  // skip the entry, instead of reporting later an AND glob warning
  if (shared.length === 0) return [];

  const suffix = shared.length === 1 ? shared[0] : `{${shared.join(',')}}`;
  // Oxlint matches bare file names at any depth, so anchor root-only patterns.
  const path = stem.includes('/') ? stem : `./${stem}`;
  return [`${path}.${suffix}`];
}

/**
 * Convert ESLint config files to Oxlint patterns, reducing AND patterns
 * when a glob only restricts the other pattern's extensions.
 *
 * @param files - The files field from ESLint config (can be string, array of strings, or array with nested arrays)
 * @param reporter - Optional reporter to report unsupported AND patterns and non-string matchers
 * @returns Array of simple string patterns (valid files)
 */
export function processConfigFiles(
  files: unknown,
  reporter?: Reporter
): string[] {
  // Normalize files to an array
  const filesArray = Array.isArray(files) ? files : [files];

  // Separate nested arrays (AND patterns) from simple strings
  const simpleFiles: string[] = [];

  for (const file of filesArray) {
    if (Array.isArray(file)) {
      const filesSet = new Set<unknown>(file);
      if (filesSet.size === 0) {
        // skip empty nested arrays
        continue;
      }

      if (filesSet.size > 1) {
        const intersection = intersectFilePatterns(file);
        if (intersection !== undefined) {
          simpleFiles.push(...intersection);
          continue;
        }

        reporter?.addWarning(
          `ESLint AND glob patterns (nested arrays in files) are not supported in oxlint: ${JSON.stringify(file)}`
        );
        continue;
      }

      if (typeof file[0] === 'string') {
        simpleFiles.push(file[0]);
      } else {
        reporter?.addWarning(
          'ESLint function matchers in files are not supported in oxlint'
        );
      }
    } else if (typeof file === 'string') {
      simpleFiles.push(file);
    } else {
      reporter?.addWarning(
        'ESLint function matchers in files are not supported in oxlint'
      );
    }
  }

  return simpleFiles;
}
