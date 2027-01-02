import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { OxlintConfig } from '../src/types.js';

const getJsonConfigContent = (config: OxlintConfig): string => {
  return JSON.stringify(config, null, 2);
};

/**
 * Node.js treats `.js` and `.ts` files as CommonJS when the nearest `package.json`
 * has `"type": "commonjs"`. Without a `type` field it detects the module syntax,
 * so ES modules can be used there.
 */
const isInCommonJsPackage = (filePath: string): boolean => {
  let directory = path.dirname(path.resolve(filePath));
  try {
    directory = realpathSync(directory);
  } catch {
    // The directory does not exist, continue with the unresolved path.
  }

  while (true) {
    let content: string | undefined;
    try {
      content = readFileSync(path.join(directory, 'package.json'), 'utf-8');
    } catch {
      // No readable package.json here, continue with the parent directory.
    }

    if (content !== undefined) {
      try {
        return JSON.parse(content)?.type === 'commonjs';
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

export const isJsonConfigFile = (filePath: string): boolean =>
  filePath.endsWith('.json') || filePath.endsWith('.jsonc');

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
