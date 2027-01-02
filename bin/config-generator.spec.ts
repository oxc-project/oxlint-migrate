import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

  it.each([
    '.oxlintrc.json',
    '.oxlintrc.jsonc',
    'lint-config',
    '.oxlintrc',
    'rules.config',
    '.js',
    '.ts',
  ])('generates formatted JSON for %s', (path) => {
    const config = createConfig();

    expect(getConfigContent(path, config)).toBe(`{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "rules": {
    "no-console": "warn"
  }
}`);
  });

  it('throws for an unsupported config file extension', () => {
    expect(() => getConfigContent('.oxlintrc.yaml', createConfig())).toThrow(
      'Unsupported config file extension: .oxlintrc.yaml, use .js, .ts, .json, or .jsonc instead'
    );
  });

  describe('module format', () => {
    let tempDir: string;

    beforeEach(() => {
      tempDir = mkdtempSync(
        path.join(process.cwd(), '.tmp-oxlint-migrate-generator-')
      );
    });

    afterEach(() => {
      rmSync(tempDir, { recursive: true, force: true });
    });

    const writePackageJson = (directory: string, content: string) =>
      writeFileSync(path.join(directory, 'package.json'), content, 'utf8');

    it.each(['oxlint.config.js', 'oxlint.config.ts'])(
      'generates a CommonJS module for %s in a CommonJS package',
      (fileName) => {
        writePackageJson(tempDir, '{"type":"commonjs"}');
        const nestedDir = path.join(tempDir, 'nested');
        mkdirSync(nestedDir);

        expect(getConfigContent(path.join(nestedDir, fileName), createConfig()))
          .toBe(`const { defineConfig } = require('oxlint');

module.exports = defineConfig({
  "rules": {
    "no-console": "warn"
  }
});`);
      }
    );

    it('reads a package.json with a byte order mark', () => {
      writePackageJson(tempDir, '\uFEFF{"type":"commonjs"}');

      expect(
        getConfigContent(path.join(tempDir, 'oxlint.config.js'), createConfig())
      ).toContain('module.exports = defineConfig(');
    });

    it('uses the package of the target for a dangling symlink', () => {
      writePackageJson(tempDir, '{"type":"module"}');
      const nestedDir = path.join(tempDir, 'nested');
      mkdirSync(nestedDir);
      writePackageJson(nestedDir, '{"type":"commonjs"}');
      const link = path.join(tempDir, 'oxlint.config.js');
      symlinkSync(path.join('nested', 'target.js'), link);

      expect(getConfigContent(link, createConfig())).toContain(
        'module.exports = defineConfig('
      );
    });

    it.each([
      ['commonjs', 'target.mjs', 'export default defineConfig('],
      ['commonjs', 'target.mts', 'export default defineConfig('],
      ['module', 'target.cjs', 'module.exports = defineConfig('],
      ['module', 'target.cts', 'module.exports = defineConfig('],
    ])(
      'uses the format of the symlink target in a %s package for %s',
      (type, target, expected) => {
        writePackageJson(tempDir, JSON.stringify({ type }));
        const link = path.join(tempDir, 'oxlint.config.js');
        symlinkSync(target, link);

        expect(getConfigContent(link, createConfig())).toContain(expected);
      }
    );

    it('resolves `..` in a dangling symlink after the symlinked directory', () => {
      writePackageJson(tempDir, '{"type":"module"}');
      const innerDir = path.join(tempDir, 'commonjs', 'inner');
      mkdirSync(innerDir, { recursive: true });
      writePackageJson(path.dirname(innerDir), '{"type":"commonjs"}');
      symlinkSync(path.join('commonjs', 'inner'), path.join(tempDir, 'point'));
      const link = path.join(tempDir, 'linked.js');
      symlinkSync('point/../new.js', link);

      expect(getConfigContent(link, createConfig())).toContain(
        'module.exports = defineConfig('
      );
    });

    it.each([
      ['commonjs', 'module.exports = defineConfig('],
      ['module', 'export default defineConfig('],
    ])(
      'supports a dangling symlink to an extensionless file in a %s package',
      (type, expected) => {
        writePackageJson(tempDir, JSON.stringify({ type }));
        const link = path.join(tempDir, 'linked.js');
        symlinkSync('config-target', link);

        expect(getConfigContent(link, createConfig())).toContain(expected);
      }
    );

    it('generates a TypeScript config with component settings that passes the type check', () => {
      writePackageJson(tempDir, '{"type":"module"}');
      const filePath = path.join(tempDir, 'oxlint.config.ts');
      const settings: Record<string, unknown> = {
        react: {
          linkComponents: [
            'Hyperlink',
            { name: 'MyLink', linkAttribute: 'to' },
            { linkAttribute: ['to', 'href'], name: 'Link' },
          ],
          formComponents: [{ name: 'Form', formAttribute: 'endpoint' }],
        },
      };
      const config = { settings } as OxlintConfig;
      writeFileSync(filePath, getConfigContent(filePath, config), 'utf8');

      const { stdout, status } = spawnSync(
        process.execPath,
        [
          path.join(process.cwd(), 'node_modules/typescript/bin/tsc'),
          '--ignoreConfig',
          '--noEmit',
          '--strict',
          '--skipLibCheck',
          '--module',
          'nodenext',
          filePath,
        ],
        { cwd: tempDir }
      );

      expect(stdout.toString()).toBe('');
      expect(status).toBe(0);
    }, 30_000);

    it('throws when a module config links to a file that is no module', () => {
      const link = path.join(tempDir, 'oxlint.config.js');
      symlinkSync('target.json', link);

      expect(() => getConfigContent(link, createConfig())).toThrow(
        'Unsupported config file extension'
      );
    });

    it.each(['{}', '{"type":"module"}', '{ invalid'])(
      'generates an ES module when the nearest package.json is %s',
      (content) => {
        writePackageJson(tempDir, '{"type":"commonjs"}');
        const nestedDir = path.join(tempDir, 'nested');
        mkdirSync(nestedDir);
        writePackageJson(nestedDir, content);

        expect(
          getConfigContent(
            path.join(nestedDir, 'oxlint.config.ts'),
            createConfig()
          )
        ).toContain('export default defineConfig(');
      }
    );

    it.each(['commonjs', 'module'])(
      'keeps nested `__proto__` keys in a %s package',
      async (type) => {
        writePackageJson(tempDir, JSON.stringify({ type }));
        const settings = JSON.parse(
          '{"custom":{"__proto__":{"a":1},"text":"\\n\\"__proto__\\": 1"}}'
        );
        const filePath = path.join(tempDir, 'oxlint.config.js');
        writeFileSync(
          filePath,
          getConfigContent(filePath, { settings } as OxlintConfig),
          'utf8'
        );

        const { default: loaded } = await import(
          /* @vite-ignore */ pathToFileURL(filePath).href
        );

        expect(Object.hasOwn(loaded.settings.custom, '__proto__')).toBe(true);
        expect(JSON.stringify(loaded.settings)).toBe(JSON.stringify(settings));
      }
    );
  });
});
