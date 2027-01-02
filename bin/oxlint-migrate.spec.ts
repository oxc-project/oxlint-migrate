import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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
  options?: { cwd?: string; allowFailure?: boolean }
): { stdout: string; stderr: string; status: number | null } => {
  const result = spawnSync(
    process.execPath,
    ['--import', '@oxc-node/core/register', cliScript, ...args],
    {
      cwd: options?.cwd ?? projectRoot,
      stdio: 'pipe',
    }
  );

  if (result.status !== 0 && !options?.allowFailure) {
    throw new Error(
      `CLI exited with code ${result.status}: ${result.stderr?.toString()}`
    );
  }

  return {
    stdout: result.stdout?.toString() ?? '',
    stderr: result.stderr?.toString() ?? '',
    status: result.status,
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

describe('output file', () => {
  let tempDir: string;

  const write = (fileName: string, content: string) =>
    writeFileSync(path.join(tempDir, fileName), content, 'utf8');
  const read = (fileName: string) =>
    readFileSync(path.join(tempDir, fileName), 'utf8');
  const migrate = (...args: string[]) =>
    runMigrateWithStderr(['eslint.config.mjs', ...args], {
      cwd: tempDir,
      allowFailure: true,
    });

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(projectRoot, '.tmp-oxlint-migrate-cli-'));
    write(
      'eslint.config.mjs',
      `export default { rules: { 'no-console': 'error' } };\n`
    );
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(['out.ts', 'out.js', 'out.yaml'])(
    'rejects --merge with %s and keeps existing files',
    (fileName) => {
      write(fileName, 'current');
      write(`${fileName}.bak`, 'older');

      const { stderr, status } = migrate('--output-file', fileName, '--merge');

      expect(status).toBe(1);
      expect(stderr).toContain(
        'output file must be a JSON config file when using --merge'
      );
      expect(read(fileName)).toBe('current');
      expect(read(`${fileName}.bak`)).toBe('older');
    }
  );

  it.each([
    'out.json',
    'out.jsonc',
    'lint-config',
    'rules.config',
    '.js',
    '.ts',
  ])('merges into %s', (fileName) => {
    const existing = JSON.stringify({ rules: { 'no-debugger': 'error' } });
    write(fileName, existing);

    const { status } = migrate('--output-file', fileName, '--merge');

    expect(status).toBe(0);
    expect(JSON.parse(read(fileName)).rules).toStrictEqual({
      'no-console': 'error',
      'no-debugger': 'error',
    });
    expect(read(`${fileName}.bak`)).toBe(existing);
  });

  it('only replaces comments with --replace-eslint-comments, --merge and a .ts output file', () => {
    write(
      'source.js',
      '// eslint-disable-next-line no-console\nconsole.log(1);\n'
    );

    const { status } = migrate(
      '--replace-eslint-comments',
      '--merge',
      '--output-file',
      'out.ts'
    );

    expect(status).toBe(0);
    expect(read('source.js')).toContain('oxlint-disable-next-line no-console');
    expect(existsSync(path.join(tempDir, 'out.ts'))).toBe(false);
  });

  it('keeps the existing file and the older backup for an unsupported extension', () => {
    write('out.yaml', 'current');
    write('out.yaml.bak', 'older');

    const { stderr, status } = migrate('--output-file', 'out.yaml');

    expect(status).toBe(1);
    expect(stderr).toContain('Unsupported config file extension');
    expect(read('out.yaml')).toBe('current');
    expect(read('out.yaml.bak')).toBe('older');
  });

  it('creates the target of a dangling symlink and keeps the link', () => {
    symlinkSync('target.json', path.join(tempDir, 'out.json'));

    expect(migrate('--output-file', 'out.json').status).toBe(0);

    expect(lstatSync(path.join(tempDir, 'out.json')).isSymbolicLink()).toBe(
      true
    );
    expect(JSON.parse(read('target.json')).rules).toStrictEqual({
      'no-console': 'error',
    });
  });

  it('updates an output file with a long name', () => {
    const fileName = `${'a'.repeat(245)}.json`;
    write(fileName, 'older');

    expect(migrate('--output-file', fileName).status).toBe(0);

    expect(JSON.parse(read(fileName)).rules).toStrictEqual({
      'no-console': 'error',
    });
    expect(read(`${fileName}.bak`)).toBe('older');
    expect(readdirSync(tempDir)).toHaveLength(3);
  });

  it('does not move an older backup when no output file exists', () => {
    write('out.yaml.bak', 'older');

    const { status } = migrate('--output-file', 'out.yaml');

    expect(status).toBe(1);
    expect(existsSync(path.join(tempDir, 'out.yaml'))).toBe(false);
    expect(read('out.yaml.bak')).toBe('older');
  });

  it('leaves no temporary file and keeps the existing file when the backup fails', () => {
    write('out.json', 'current');
    mkdirSync(path.join(tempDir, 'out.json.bak'));

    const { status } = migrate('--output-file', 'out.json');

    expect(status).toBe(1);
    expect(read('out.json')).toBe('current');
    expect(readdirSync(tempDir).sort()).toStrictEqual([
      'eslint.config.mjs',
      'out.json',
      'out.json.bak',
    ]);
  });

  it.each([
    ['commonjs', 'oxlint.config.js'],
    ['commonjs', 'oxlint.config.ts'],
    ['module', 'oxlint.config.js'],
    ['module', 'oxlint.config.ts'],
  ])('generates a config for a %s package in %s', (type, fileName) => {
    write('package.json', JSON.stringify({ type }));
    write('source.js', 'console.log(1);\n');

    expect(migrate('--output-file', fileName).status).toBe(0);

    const result = spawnSync(
      process.execPath,
      [
        path.join(projectRoot, 'node_modules/oxlint/bin/oxlint'),
        '-c',
        fileName,
        'source.js',
      ],
      { cwd: tempDir }
    );
    expect(result.stdout.toString()).toContain('eslint(no-console)');
    expect(result.status).toBe(1);
  });
});
