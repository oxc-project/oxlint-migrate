import { existsSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { OxlintConfig } from '../src/types.js';

const getJsonConfigContent = (config: OxlintConfig): string => {
  return JSON.stringify(config, null, 2);
};

const MAX_SYMLINKS = 40;

/**
 * Returns the real path at which the config file ends up. Writing to a
 * dangling symlink creates its target, so those links are followed.
 *
 * `..` in a link has to be resolved after the symlinks before it. `path.resolve`
 * and `realpathSync` remove it too early, `realpathSync.native` does not.
 */
const getRealPath = (filePath: string): string => {
  let target = path.resolve(filePath);
  try {
    for (let i = 0; i < MAX_SYMLINKS && !existsSync(target); i++) {
      const directory = realpathSync.native(path.dirname(target));
      const link = readlinkSync(path.join(directory, path.basename(target)));
      target = path.isAbsolute(link) ? link : `${directory}${path.sep}${link}`;
    }
  } catch {
    // Not a symlink, or the directory does not exist.
  }

  try {
    return path.join(
      realpathSync.native(path.dirname(target)),
      path.basename(target)
    );
  } catch {
    return target;
  }
};

const createUnsupportedExtensionError = (filePath: string): Error =>
  new Error(
    `Unsupported config file extension: ${filePath}, use .js, .ts, .json, or .jsonc instead`
  );

/**
 * Node.js treats `.js` and `.ts` files as CommonJS when the nearest `package.json`
 * has `"type": "commonjs"`. Without a `type` field it detects the module syntax,
 * so ES modules can be used there.
 */
const isInCommonJsPackage = (realPath: string): boolean => {
  let directory = path.dirname(realPath);

  while (true) {
    let content: string | undefined;
    try {
      content = readFileSync(path.join(directory, 'package.json'), 'utf-8');
    } catch {
      // No readable package.json here, continue with the parent directory.
    }

    if (content !== undefined) {
      try {
        // Node.js ignores a byte order mark, `JSON.parse` rejects it.
        return JSON.parse(content.replace(/^\uFEFF/, ''))?.type === 'commonjs';
      } catch {
        return false;
      }
    }

    const parent = path.dirname(directory);
    if (parent === directory) {
      return false;
    }
    directory = parent;
  }
};

/**
 * Node.js resolves symlinks before it decides on the module format.
 */
const isCommonJsFile = (filePath: string): boolean => {
  const realPath = getRealPath(filePath);

  switch (path.extname(realPath)) {
    case '.js':
    case '.ts':
    case '':
      return isInCommonJsPackage(realPath);
    case '.cjs':
    case '.cts':
      return true;
    case '.mjs':
    case '.mts':
      return false;
    default:
      throw createUnsupportedExtensionError(realPath);
  }
};

const getJsConfigContent = (filePath: string, config: OxlintConfig): string => {
  delete config.$schema;

  // `"__proto__": value` in an object literal sets the prototype, only a computed
  // key creates a property. `JSON.stringify` puts every key at the start of a line
  // and escapes line breaks in strings, so this can not match inside of a string.
  const configLiteral = JSON.stringify(config, null, 2)
    .replace(/^(\s*)"__proto__":/gm, '$1["__proto__"]:')
    // Oxlint supports and documents `linkAttribute` and `formAttribute`, but its
    // types only know the internal names. Those can not be used instead, because
    // JS plugins read the original names from the settings.
    .replace(
      /^( *)\{\n(?=(?:\1 {2}.*\n)*?\1 {2}"(?:link|form)Attribute":)/gm,
      '$1// @ts-ignore -- missing in the types of Oxlint\n$&'
    );

  if (isCommonJsFile(filePath)) {
    return `const { defineConfig } = require('oxlint');

module.exports = defineConfig(${configLiteral});`;
  }

  return `import { defineConfig } from 'oxlint';

export default defineConfig(${configLiteral});`;
};

const MODULE_EXTENSIONS = ['.js', '.ts'];

// Oxlint loads the first four as modules, which are not generated for these
// extensions. YAML and TOML names are rejected on purpose: Oxlint supports neither
// format and would only accept them because it reads the content as JSON.
const UNSUPPORTED_EXTENSIONS = [
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.yaml',
  '.yml',
  '.toml',
];

/**
 * Oxlint reads every config file that is not a JS or TS module as JSON,
 * whatever its name is.
 */
export const isJsonConfigFile = (filePath: string): boolean => {
  const extension = path.extname(filePath);
  return (
    !MODULE_EXTENSIONS.includes(extension) &&
    !UNSUPPORTED_EXTENSIONS.includes(extension)
  );
};

export const getConfigContent = (
  filePath: string,
  config: OxlintConfig
): string => {
  if (MODULE_EXTENSIONS.includes(path.extname(filePath))) {
    return getJsConfigContent(filePath, config);
  }
  if (isJsonConfigFile(filePath)) {
    return getJsonConfigContent(config);
  }
  throw createUnsupportedExtensionError(filePath);
};
