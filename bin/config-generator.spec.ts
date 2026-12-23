import { describe, expect, it } from 'vitest';
import { getConfigContent } from './config-generator.js';
import type { OxlintConfig } from '../src/types.js';

const createConfig = (): OxlintConfig => ({
  $schema: './node_modules/oxlint/configuration_schema.json',
  rules: {
    'no-console': 'warn',
  },
});

describe('getConfigContent', () => {
  it.each(['oxlint.config.js', 'oxlint.config.ts'])(
    'generates a defineConfig module for %s',
    (path) => {
      const config = createConfig();

      expect(getConfigContent(path, config))
        .toBe(`import { defineConfig } from 'oxlint';

export default defineConfig({
  "rules": {
    "no-console": "warn"
  }
});`);
      expect(config).not.toHaveProperty('$schema');
    }
  );

  it('generates formatted JSON for a JSON config file', () => {
    const config = createConfig();

    expect(getConfigContent('.oxlintrc.json', config)).toBe(`{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "rules": {
    "no-console": "warn"
  }
}`);
  });

  it('throws for an unsupported config file extension', () => {
    expect(() => getConfigContent('.oxlintrc.yaml', createConfig())).toThrow(
      'Unsupported config file extension: .oxlintrc.yaml, only .js, .ts, and .json are supported'
    );
  });
});
