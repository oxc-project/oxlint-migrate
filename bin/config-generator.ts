import type { OxlintConfig } from '../src/types.js';

const getJsonConfigContent = (config: OxlintConfig): string => {
  return JSON.stringify(config, null, 2);
};

const getJsConfigContent = (config: OxlintConfig): string => {
  delete config.$schema;
  return `import { defineConfig } from 'oxlint';

export default defineConfig(${JSON.stringify(config, null, 2)});`;
};

export const getConfigContent = (
  path: string,
  config: OxlintConfig
): string => {
  if (path.endsWith('.js') || path.endsWith('.ts')) {
    return getJsConfigContent(config);
  }
  if (path.endsWith('.json')) {
    return getJsonConfigContent(config);
  }
  throw new Error(
    `Unsupported config file extension: ${path}, only .js, .ts, and .json are supported`
  );
};
