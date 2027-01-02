import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const runMigrate = (args: string[]) => {
  execFileSync(
    process.execPath,
    ['--import', '@oxc-node/core/register', './bin/oxlint-migrate.ts', ...args],
    {
      cwd: process.cwd(),
      stdio: 'pipe',
    }
  );
};

const projectRoot = process.cwd();
const cliScript = path.join(projectRoot, 'bin', 'oxlint-migrate.ts');

const runMigrateWithStderr = (
  args: string[],
  options?: {
    cwd?: string;
    nodeArgs?: string[];
    env?: Record<string, string>;
  }
): { stdout: string; stderr: string } => {
  const result = spawnSync(
    process.execPath,
    [
      ...(options?.nodeArgs ?? []),
      '--import',
      '@oxc-node/core/register',
      cliScript,
      ...args,
    ],
    {
      cwd: options?.cwd ?? projectRoot,
      env: { ...process.env, ...options?.env },
      stdio: 'pipe',
    }
  );

  if (result.status !== 0) {
    throw new Error(
      `CLI exited with code ${result.status}: ${result.stderr?.toString()}`
    );
  }

  return {
    stdout: result.stdout?.toString() ?? '',
    stderr: result.stderr?.toString() ?? '',
  };
};

describe('oxlint-migrate CLI defaults', () => {
  it('enables --js-plugins by default but not --type-aware', () => {
    const cwd = process.cwd();
    const tempDir = mkdtempSync(path.join(cwd, '.tmp-oxlint-migrate-cli-'));
    const configPath = path.join(tempDir, 'eslint.config.mjs');
    const outputPath = path.join(tempDir, 'out.json');

    try {
      writeFileSync(
        configPath,
        `export default {
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    'regexp/no-lazy-ends': ['error', { ignorePartial: false }],
  },
};
`,
        'utf8'
      );

      runMigrate([
        path.relative(cwd, configPath),
        '--output-file',
        path.relative(cwd, outputPath),
      ]);

      const output = JSON.parse(readFileSync(outputPath, 'utf8'));
      expect(
        output.rules['@typescript-eslint/no-floating-promises']
      ).toBeUndefined();
      expect(output.rules['regexp/no-lazy-ends']).toStrictEqual([
        'error',
        { ignorePartial: false },
      ]);
      expect(output.jsPlugins).toContain('eslint-plugin-regexp');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('can disable default behavior with --js-plugins=false', () => {
    const cwd = process.cwd();
    const tempDir = mkdtempSync(path.join(cwd, '.tmp-oxlint-migrate-cli-'));
    const configPath = path.join(tempDir, 'eslint.config.mjs');
    const outputPath = path.join(tempDir, 'out.json');

    try {
      writeFileSync(
        configPath,
        `export default {
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    'regexp/no-lazy-ends': ['error', { ignorePartial: false }],
  },
};
`,
        'utf8'
      );

      runMigrate([
        path.relative(cwd, configPath),
        '--output-file',
        path.relative(cwd, outputPath),
        '--js-plugins=false',
      ]);

      const output = JSON.parse(readFileSync(outputPath, 'utf8'));
      expect(output.rules).toBeUndefined();
      expect(output.jsPlugins).toBeUndefined();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('can enable type-aware rules with --type-aware', () => {
    const cwd = process.cwd();
    const tempDir = mkdtempSync(path.join(cwd, '.tmp-oxlint-migrate-cli-'));
    const configPath = path.join(tempDir, 'eslint.config.mjs');
    const outputPath = path.join(tempDir, 'out.json');

    try {
      writeFileSync(
        configPath,
        `export default {
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    'regexp/no-lazy-ends': ['error', { ignorePartial: false }],
  },
};
`,
        'utf8'
      );

      runMigrate([
        path.relative(cwd, configPath),
        '--output-file',
        path.relative(cwd, outputPath),
        '--type-aware',
      ]);

      const output = JSON.parse(readFileSync(outputPath, 'utf8'));
      expect(output.rules['typescript/no-floating-promises']).toStrictEqual(
        'error'
      );
      // JS Plugins should still be included by default
      expect(output.rules['regexp/no-lazy-ends']).toStrictEqual([
        'error',
        { ignorePartial: false },
      ]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('--type-aware baseUrl warning', () => {
  const eslintConfigContent = `export default {
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
  },
};
`;

  it('prints a warning when --type-aware is used and tsconfig.json has baseUrl', () => {
    const tempDir = mkdtempSync(
      path.join(projectRoot, '.tmp-oxlint-migrate-cli-')
    );
    const tsconfigPath = path.join(tempDir, 'tsconfig.json');

    try {
      writeFileSync(
        path.join(tempDir, 'eslint.config.mjs'),
        eslintConfigContent,
        'utf8'
      );
      writeFileSync(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: {
            baseUrl: '.',
            strict: true,
          },
        }),
        'utf8'
      );

      const { stderr } = runMigrateWithStderr(
        ['eslint.config.mjs', '--output-file', 'out.json', '--type-aware'],
        { cwd: tempDir }
      );

      expect(stderr).toContain('baseUrl');
      expect(stderr).toContain('tsgo');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('does not print a warning when --type-aware is not used', () => {
    const tempDir = mkdtempSync(
      path.join(projectRoot, '.tmp-oxlint-migrate-cli-')
    );
    const tsconfigPath = path.join(tempDir, 'tsconfig.json');

    try {
      writeFileSync(
        path.join(tempDir, 'eslint.config.mjs'),
        eslintConfigContent,
        'utf8'
      );
      writeFileSync(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: {
            baseUrl: '.',
            strict: true,
          },
        }),
        'utf8'
      );

      const { stderr } = runMigrateWithStderr(
        ['eslint.config.mjs', '--output-file', 'out.json'],
        { cwd: tempDir }
      );

      expect(stderr).not.toContain('baseUrl');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('does not print a warning when tsconfig.json has no baseUrl', () => {
    const tempDir = mkdtempSync(
      path.join(projectRoot, '.tmp-oxlint-migrate-cli-')
    );
    const tsconfigPath = path.join(tempDir, 'tsconfig.json');

    try {
      writeFileSync(
        path.join(tempDir, 'eslint.config.mjs'),
        eslintConfigContent,
        'utf8'
      );
      writeFileSync(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: {
            strict: true,
          },
        }),
        'utf8'
      );

      const { stderr } = runMigrateWithStderr(
        ['eslint.config.mjs', '--output-file', 'out.json', '--type-aware'],
        { cwd: tempDir }
      );

      expect(stderr).not.toContain('baseUrl');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('does not print a warning when tsconfig.json does not exist', () => {
    const tempDir = mkdtempSync(
      path.join(projectRoot, '.tmp-oxlint-migrate-cli-')
    );
    try {
      writeFileSync(
        path.join(tempDir, 'eslint.config.mjs'),
        eslintConfigContent,
        'utf8'
      );

      const { stderr } = runMigrateWithStderr(
        ['eslint.config.mjs', '--output-file', 'out.json', '--type-aware'],
        { cwd: tempDir }
      );

      expect(stderr).not.toContain('baseUrl');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('oxlint-migrate CLI with @rushstack/eslint-patch', () => {
  const patch = `require('@rushstack/eslint-patch/modern-module-resolution');`;
  const esmConfig = (
    value: string
  ) => `import { FlatCompat } from '@eslint/eslintrc';
const compat = new FlatCompat({ baseDirectory: import.meta.dirname });
export default ${value};
`;
  const cjsConfig = (
    value: string
  ) => `const { FlatCompat } = require('@eslint/eslintrc');
const compat = new FlatCompat({ baseDirectory: __dirname });
module.exports = ${value};
`;
  // a plugin whose `recommended` config sets the severity of `no-debugger`
  const plugin = (severity: string, rule = 'bar') => `module.exports = {
  rules: { '${rule}': { create: () => ({}) } },
  configs: { recommended: { rules: { 'no-debugger': '${severity}' } } },
};
`;
  const shared = 'node_modules/eslint-config-foo';
  const nested = `${shared}/node_modules/eslint-plugin-foo/index.js`;
  const inProject = 'node_modules/eslint-plugin-foo/index.js';

  const migrate = (
    files: Record<string, string>,
    {
      args = [],
      nodeArgs = [],
      env,
    }: {
      args?: string[];
      nodeArgs?: string[];
      env?: Record<string, string>;
    } = {}
  ) => {
    const tempDir = mkdtempSync(path.join(projectRoot, '.tmp-eslint-patch-'));
    try {
      const packages = Object.fromEntries(
        Object.keys(files)
          .filter((name) => name.endsWith('/eslint-plugin-foo/index.js'))
          .map((name) => [
            name.replace('index.js', 'package.json'),
            '{ "name": "eslint-plugin-foo" }',
          ])
      );
      for (const [name, content] of Object.entries({ ...packages, ...files })) {
        const file = path.join(tempDir, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content, 'utf8');
      }
      const { stdout, stderr } = runMigrateWithStderr(args, {
        cwd: tempDir,
        nodeArgs,
        env,
      });
      const config = JSON.parse(
        readFileSync(path.join(tempDir, args[1] ?? '.oxlintrc.json'), 'utf8')
      );
      return { config, output: stdout + stderr };
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  };

  const sharedConfig = `${patch}
module.exports = {
  plugins: ['foo'],
  rules: { 'foo/bar': 'error', 'no-debugger': 'error' },
};
`;

  // `eslint-config-next@15` loads `@rushstack/eslint-patch`, so its plugins are found
  // next to it. With pnpm 10 or later, they are not reachable from the project itself.
  it.each([
    ['eslint.config.mjs', esmConfig(`compat.extends('foo')`)],
    ['eslint.config.cjs', cjsConfig(`compat.extends('foo')`)],
    [
      'eslint.config.mjs',
      esmConfig(
        `new Promise((resolve) => setImmediate(resolve)).then(() => compat.extends('foo'))`
      ),
    ],
  ])(
    'loads plugins which only the shared config can reach, but not into jsPlugins (%s)',
    (name, eslintConfig) => {
      const { config, output } = migrate({
        [name]: eslintConfig,
        [`${shared}/index.js`]: sharedConfig,
        [nested]: plugin('warn'),
      });

      expect(config.rules).toEqual({ 'no-debugger': 'error' });
      expect(config.jsPlugins).toBeUndefined();
      expect(output).toContain('install the plugins in your project');
      expect(output).toContain('foo/bar');
    }
  );

  it('does not add the plugin to jsPlugins when an override disables its rule', () => {
    const { config } = migrate({
      'eslint.config.cjs': `${cjsConfig(`compat.extends('foo')`)}
module.exports.push({
  files: ['*.ts'],
  rules: { 'foo/bar': 'off', 'no-eval': 'error' },
});
`,
      [`${shared}/index.js`]: sharedConfig,
      [nested]: plugin('warn'),
    });

    expect(config.overrides).toEqual([
      { files: ['./*.ts'], rules: { 'no-eval': 'error' } },
    ]);
  });

  it('writes only the rules into jsPlugins which the plugin in the project has', () => {
    const { config } = migrate({
      'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
      [`${shared}/index.js`]: `${patch}
module.exports = {
  plugins: ['foo'],
  rules: { 'foo/bar': 'error', 'foo/new': 'error' },
};
`,
      [nested]: `module.exports = { rules: { bar: { create() {} }, new: { create() {} } } };`,
      [inProject]: plugin('warn'),
    });

    expect(config.jsPlugins).toEqual(['eslint-plugin-foo']);
    expect(config.rules).toEqual({ 'foo/bar': 'error' });
  });

  // Same as ESLint: the patch only affects the CommonJS build of `@eslint/eslintrc`.
  it.each([
    ['eslint.config.cjs', cjsConfig(`compat.extends('foo')`), 'error'],
    ['eslint.config.mjs', esmConfig(`compat.extends('foo')`), 'warn'],
  ])(
    'prefers the same copy of a plugin as ESLint (%s)',
    (name, eslintConfig, severity) => {
      const { config } = migrate({
        [name]: eslintConfig,
        [`${shared}/index.js`]: `${patch}
module.exports = { extends: ['plugin:foo/recommended'] };
`,
        [nested]: plugin('error'),
        [inProject]: plugin('warn'),
      });

      expect(config.rules).toEqual({ 'no-debugger': severity });
    }
  );

  it.each([
    ['eslint.config.cjs', cjsConfig(`compat.extends('a', 'b')`)],
    ['eslint.config.mjs', esmConfig(`compat.extends('a', 'b')`)],
  ])('loads the plugin of the config which needs it (%s)', (name, config) => {
    const result = migrate({
      [name]: config,
      'node_modules/eslint-config-a/index.js': `${patch}
module.exports = { plugins: ['foo'] };
`,
      'node_modules/eslint-config-a/node_modules/eslint-plugin-foo/index.js': `module.exports = {};`,
      'node_modules/eslint-config-b/index.js': `${patch}
module.exports = { extends: ['plugin:foo/recommended'] };
`,
      'node_modules/eslint-config-b/node_modules/eslint-plugin-foo/index.js':
        plugin('error'),
    });

    expect(result.config.rules).toEqual({ 'no-debugger': 'error' });
  });

  it('does not change how other modules are resolved', () => {
    const { config } = migrate({
      'eslint.config.cjs': `${cjsConfig(`compat.extends('foo')`)}
let found = true;
try {
  require.resolve('eslint-plugin-foo');
} catch {
  found = false;
}
module.exports.push({ rules: { 'no-eval': found ? 'off' : 'error' } });
`,
      [`${shared}/index.js`]: sharedConfig,
      [nested]: plugin('warn'),
    });

    expect(config.rules).toEqual({
      'no-debugger': 'error',
      'no-eval': 'error',
    });
  });

  it('works when `require` of ES modules is disabled', () => {
    const { config } = migrate(
      {
        'eslint.config.mjs': esmConfig(`compat.extends('foo')`),
        [`${shared}/index.js`]: sharedConfig,
        [nested]: plugin('warn'),
      },
      { nodeArgs: ['--no-experimental-require-module'] }
    );

    expect(config.rules).toEqual({ 'no-debugger': 'error' });
  });

  it('does not run the copy of a plugin which ESLint does not load', () => {
    const { config } = migrate({
      'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
      [`${shared}/index.js`]: `${patch}
module.exports = {
  plugins: ['foo'],
  extends: ['plugin:foo/recommended'],
  rules: { 'foo/bar': 'error' },
};
`,
      [nested]: plugin('error').replace(
        `'error'`,
        `global.loaded ? 'off' : 'error'`
      ),
      [inProject]: `global.loaded = true; ${plugin('warn')}`,
    });

    expect(config.rules).toEqual({
      'foo/bar': 'error',
      'no-debugger': 'error',
    });
  });

  it('looks for the plugins of Oxlint next to the generated config', () => {
    const { config } = migrate(
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [`${shared}/index.js`]: sharedConfig,
        [nested]: plugin('warn'),
        [inProject]: plugin('warn', 'other'),
        'config/node_modules/eslint-plugin-foo/index.js': plugin('warn'),
      },
      { args: ['--output-file', 'config/out.json'] }
    );

    expect(config.jsPlugins).toEqual(['eslint-plugin-foo']);
    expect(config.rules).toEqual({
      'foo/bar': 'error',
      'no-debugger': 'error',
    });
  });

  it('looks for the plugins of Oxlint in the project, not in `resolvePluginsRelativeTo`', () => {
    const { config } = migrate({
      'eslint.config.cjs': cjsConfig(`compat.extends('foo')`).replace(
        'baseDirectory: __dirname',
        `baseDirectory: __dirname, resolvePluginsRelativeTo: __dirname + '/vendor'`
      ),
      [`${shared}/index.js`]: sharedConfig,
      [nested]: plugin('warn'),
      [inProject]: plugin('warn'),
      'vendor/node_modules/eslint-plugin-foo/index.js': plugin('warn', 'other'),
    });

    expect(config.jsPlugins).toEqual(['eslint-plugin-foo']);
    expect(config.rules).toEqual({
      'foo/bar': 'error',
      'no-debugger': 'error',
    });
  });

  it('checks the rules of the `import` export, which Oxlint loads', () => {
    const { config } = migrate({
      'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
      [`${shared}/index.js`]: `${patch}
module.exports = {
  plugins: ['foo'],
  rules: { 'foo/imported': 'error', 'foo/required': 'error' },
};
`,
      [nested]: `module.exports = { rules: { imported: {}, required: {} } };`,
      'node_modules/eslint-plugin-foo/package.json': JSON.stringify({
        name: 'eslint-plugin-foo',
        exports: { import: './index.mjs', require: './index.cjs' },
      }),
      'node_modules/eslint-plugin-foo/index.mjs': `export default { rules: { imported: { create() {} } } };`,
      'node_modules/eslint-plugin-foo/index.cjs': `module.exports = { rules: { required: { create() {} } } };`,
    });

    expect(config.rules).toEqual({ 'foo/imported': 'error' });
  });

  it.each([
    [
      'from the project, in the ES module build',
      {
        'eslint.config.mjs': esmConfig(`compat.extends('foo')`),
        'node_modules/eslint-plugin-foo/package.json': JSON.stringify({
          name: 'eslint-plugin-foo',
          exports: { import: './index.mjs', require: './index.js' },
        }),
        'node_modules/eslint-plugin-foo/index.mjs': `export default { rules: {} };`,
        [inProject]: plugin('warn'),
      },
    ],
    [
      'from `resolvePluginsRelativeTo`',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`).replace(
          'baseDirectory: __dirname',
          `baseDirectory: __dirname, resolvePluginsRelativeTo: __dirname + '/vendor'`
        ),
        'vendor/node_modules/eslint-plugin-foo/index.js': plugin('warn'),
      },
    ],
    [
      'and were replaced by `fixupConfigRules`',
      {
        // does the same as `fixupConfigRules` of `@eslint/compat`
        'eslint.config.cjs': cjsConfig(`compat.extends('foo').map((config) => ({
  ...config,
  plugins: config.plugins && { foo: { ...config.plugins.foo } },
}))`),
        [nested]: plugin('warn'),
      },
    ],
    [
      'and have another name in Oxlint',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [nested]: plugin('warn'),
        [inProject]: `module.exports = { meta: { name: 'foo-new' }, rules: { bar: { create() {} } } };`,
      },
    ],
    [
      'and are an npm alias in the project',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [nested]: plugin('warn'),
        [inProject]: plugin('warn'),
        'node_modules/eslint-plugin-foo/package.json': `{ "name": "eslint-plugin-real-name" }`,
      },
    ],
    [
      'and have rules which are only a function',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [nested]: plugin('warn'),
        [inProject]: `module.exports = { rules: { bar: () => ({}) } };`,
      },
    ],
    [
      'and export other rules for `node-addons`',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [nested]: plugin('warn'),
        'node_modules/eslint-plugin-foo/package.json': JSON.stringify({
          name: 'eslint-plugin-foo',
          exports: { 'node-addons': './index.js', import: './import.js' },
        }),
        [inProject]: plugin('warn'),
        'node_modules/eslint-plugin-foo/import.js': plugin('warn', 'other'),
      },
    ],
    [
      'and only have an export for `node-addons`',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [nested]: plugin('warn'),
        'node_modules/eslint-plugin-foo/package.json': JSON.stringify({
          name: 'eslint-plugin-foo',
          exports: { 'node-addons': './index.js' },
        }),
        [inProject]: plugin('warn'),
      },
    ],
    [
      'and were renamed',
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo').map((config) => ({
  ...config,
  plugins: config.plugins && { renamed: config.plugins.foo },
  rules: { 'renamed/bar': 'error', 'no-debugger': 'error' },
}))`),
        [nested]: `module.exports = {
  meta: { name: 'eslint-plugin-foo' },
  rules: { bar: { create() {} } },
};`,
      },
    ],
  ] as [string, Record<string, string>][])(
    'checks the rules of plugins which were loaded %s',
    (_, files) => {
      const { config } = migrate({
        [`${shared}/index.js`]: sharedConfig,
        ...files,
      });

      expect(config.jsPlugins).toBeUndefined();
      expect(config.rules).toEqual({ 'no-debugger': 'error' });
    }
  );

  it('runs the plugins in the project when it checks their rules', () => {
    const { config } = migrate(
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        'marker.txt': '',
        'config/.keep': '',
        [`${shared}/index.js`]: sharedConfig,
        [nested]: plugin('warn'),
        [inProject]: `require('node:fs').readFileSync('marker.txt');\n${plugin('warn')}`,
      },
      { args: ['--output-file', 'config/out.json'] }
    );

    expect(config.jsPlugins).toEqual(['eslint-plugin-foo']);
  });

  it.each([
    [
      'eslint.config.cjs',
      `require('eslint-config-foo');\n${cjsConfig(`compat.extends('foo')`)}`,
    ],
    [
      'eslint.config.mjs',
      `import 'eslint-config-foo';\n${esmConfig(`compat.extends('foo')`)}`,
    ],
  ])(
    'works when the patch was loaded before FlatCompat (%s)',
    (name, config) => {
      const result = migrate({
        [name]: config,
        [`${shared}/index.js`]: `require('./init.js');
module.exports = { extends: ['plugin:foo/recommended'] };
`,
        [`${shared}/init.js`]: patch,
        [nested]: plugin('error'),
      });

      expect(result.config.rules).toEqual({ 'no-debugger': 'error' });
    }
  );

  it('works when FlatCompat is loaded by its path', () => {
    const { config } = migrate({
      'eslint.config.cjs': cjsConfig(`compat.extends('foo')`).replace(
        `require('@eslint/eslintrc')`,
        `require(require.resolve('@eslint/eslintrc'))`
      ),
      [`${shared}/index.js`]: sharedConfig,
      [nested]: plugin('warn'),
    });

    expect(config.rules).toEqual({ 'no-debugger': 'error' });
  });

  it('ignores custom conditions when it checks the rules, like Oxlint', () => {
    const { config } = migrate(
      {
        'eslint.config.cjs': cjsConfig(`compat.extends('foo')`),
        [`${shared}/index.js`]: sharedConfig,
        [nested]: plugin('warn'),
        'node_modules/eslint-plugin-foo/package.json': JSON.stringify({
          name: 'eslint-plugin-foo',
          exports: { development: './dev.js', import: './index.js' },
        }),
        'node_modules/eslint-plugin-foo/dev.js': plugin('warn', 'other'),
        [inProject]: plugin('warn'),
      },
      { env: { NODE_OPTIONS: '--conditions=development' } }
    );

    expect(config.jsPlugins).toEqual(['eslint-plugin-foo']);
  });

  it('works when a package with its own `@eslint/eslintrc` loads the patch first', () => {
    const wrapper = 'node_modules/wrapper';
    const eslintrc = path.join(
      projectRoot,
      'node_modules/@eslint/eslintrc/lib/index.js'
    );
    const { config } = migrate({
      'eslint.config.mjs': `export { default } from 'wrapper';`,
      [`${wrapper}/package.json`]: `{ "type": "module", "exports": "./index.js" }`,
      [`${wrapper}/index.js`]: `import { createRequire } from 'node:module';
import { FlatCompat } from ${JSON.stringify(pathToFileURL(eslintrc).href)};
createRequire(import.meta.url)('@rushstack/eslint-patch/modern-module-resolution');
const compat = new FlatCompat({ baseDirectory: process.cwd() });
export default compat.extends('foo');
`,
      // the project itself can't reach `@eslint/eslintrc`
      'node_modules/@eslint/eslintrc/package.json': `{ "exports": {} }`,
      [`${shared}/index.js`]: `module.exports = { extends: ['plugin:foo/recommended'] };`,
      [nested]: plugin('error'),
    });

    expect(config.rules).toEqual({ 'no-debugger': 'error' });
  });
});
