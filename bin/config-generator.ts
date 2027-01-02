import { existsSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { OxlintConfig } from '../src/types.js';

const getJsonConfigContent = (config: OxlintConfig): string => {
  return JSON.stringify(config, null, 2);
};

const MAX_SYMLINKS = 40;

/**
 * Returns the real directory in which the config file ends up. Writing to a
 * dangling symlink creates its target, so those links are followed.
 */
const getRealDirectory = (filePath: string): string => {
  let target = path.resolve(filePath);
  try {
    for (let i = 0; i < MAX_SYMLINKS && !existsSync(target); i++) {
      const directory = realpathSync(path.dirname(target));
      target = path.resolve(
        directory,
        readlinkSync(path.join(directory, path.basename(target)))
      );
    }
  } catch {
    // Not a symlink, or the directory does not exist.
  }

  const directory = path.dirname(target);
  try {
    return realpathSync(directory);
  } catch {
    return directory;
  }
};

/**
 * Node.js treats `.js` and `.ts` files as CommonJS when the nearest `package.json`
 * has `"type": "commonjs"`. Without a `type` field it detects the module syntax,
 * so ES modules can be used there.
 */
const isInCommonJsPackage = (filePath: string): boolean => {
  let directory = getRealDirectory(filePath);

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

const getJsConfigContent = (filePath: string, config: OxlintConfig): string => {
  delete config.$schema;

  // `"__proto__": value` in an object literal sets the prototype, only a computed
  // key creates a property. `JSON.stringify` puts every key at the start of a line
  // and escapes line breaks in strings, so this can not match inside of a string.
  const configLiteral = JSON.stringify(config, null, 2).replace(
    /^(\s*)"__proto__":/gm,
    '$1["__proto__"]:'
  );

  if (isInCommonJsPackage(filePath)) {
    return `const { defineConfig } = require('oxlint');

module.exports = defineConfig(${configLiteral});`;
  }

  return `import { defineConfig } from 'oxlint';

export default defineConfig(${configLiteral});`;
};

/**
 * Oxlint reads config files without an extension as JSON.
 */
export const isJsonConfigFile = (filePath: string): boolean =>
  ['.json', '.jsonc', ''].includes(path.extname(filePath));

export const getConfigContent = (
  filePath: string,
  config: OxlintConfig
): string => {
  if (filePath.endsWith('.js') || filePath.endsWith('.ts')) {
    return getJsConfigContent(filePath, config);
  }
  if (isJsonConfigFile(filePath)) {
    return getJsonConfigContent(config);
  }
  throw new Error(
    `Unsupported config file extension: ${filePath}, only .js, .ts, .json, and .jsonc are supported`
  );
};
