import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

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

const spawnMigrate = (args: string[], cwd = projectRoot) =>
  spawnSync(
    process.execPath,
    ['--import', '@oxc-node/core/register', cliScript, ...args],
    { cwd, encoding: 'utf8' }
  );

const runMigrateWithStderr = (
  args: string[],
  options?: { cwd?: string }
): { stdout: string; stderr: string } => {
  const result = spawnMigrate(args, options?.cwd);
  if (result.status !== 0) {
    throw new Error(`CLI exited with code ${result.status}: ${result.stderr}`);
  }

  return { stdout: result.stdout, stderr: result.stderr };
};

describe('--report-file', () => {
  let cwd: string;
  const read = (name: string) => readFileSync(path.join(cwd, name), 'utf8');
  const input = `export default { rules: {
    'no-debugger': 'error', 'no-undef': 'warn', 'no-useless-assignment': 'warn',
    'no-octal': 'warn', 'no-octal-escape': 'error', 'no-new-symbol': 'error',
    'no-dupe-args': 'error', 'eqeqeq': 'off',
  } };`;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(projectRoot, '.tmp-oxlint-migrate-cli-'));
    writeFileSync(path.join(cwd, 'eslint.config.mjs'), input);
    return () => rmSync(cwd, { recursive: true, force: true });
  });

  it('reports all skips and warnings without changing CLI or config output', () => {
    writeFileSync(
      path.join(cwd, 'tsconfig.json'),
      '{"compilerOptions":{"baseUrl":"."}}'
    );
    const args = ['--type-aware'];
    const baseline = runMigrateWithStderr(args, { cwd });
    expect(readdirSync(cwd).sort()).toEqual([
      '.oxlintrc.json',
      'eslint.config.mjs',
      'tsconfig.json',
    ]);
    const config = read('.oxlintrc.json');

    const result = runMigrateWithStderr(
      [...args, '--report-file', 'report.json'],
      { cwd }
    );
    expect(result).toEqual(baseline);
    expect(result.stdout).toContain('and more');
    expect(read('.oxlintrc.json')).toBe(config);
    expect(read('.oxlintrc.json.bak')).toBe(config);
    const report = read('report.json');
    expect(JSON.parse(report)).toEqual({
      enabledRulesCount: 1,
      skippedRulesCount: 6,
      skippedRulesByCategory: {
        nursery: ['no-undef', 'no-useless-assignment'],
        'type-aware': [],
        'not-implemented': [],
        'js-plugins': [],
        unsupported: [
          'no-dupe-args',
          'no-new-symbol',
          'no-octal',
          'no-octal-escape',
        ],
      },
      warnings: [expect.stringContaining('baseUrl')],
    });

    runMigrateWithStderr(
      [...args, '--details', '--report-file', 'details.json'],
      { cwd }
    );
    expect(read('details.json')).toBe(report);
  });

  it('counts merged rules and respects migration flags', () => {
    writeFileSync(path.join(cwd, 'out.json'), '{"rules":{"eqeqeq":"error"}}');
    runMigrateWithStderr(
      [
        '--merge',
        '--with-nursery',
        '--output-file',
        'out.json',
        '--report-file',
        'report.json',
      ],
      { cwd }
    );
    expect(JSON.parse(read('report.json'))).toMatchObject({
      enabledRulesCount: 4,
      skippedRulesCount: 4,
      skippedRulesByCategory: { nursery: [] },
      warnings: [],
    });
  });

  it.each([
    'eslint.config.mjs',
    'out.json',
    './out.json.bak',
    'missing/report.json',
    '.',
    'existing.json',
  ])('rejects %s without changing existing files', (reportPath) => {
    writeFileSync(path.join(cwd, 'out.json'), 'original');
    writeFileSync(path.join(cwd, 'existing.json'), 'keep');
    const result = spawnMigrate(
      ['--output-file', 'out.json', '--report-file', reportPath],
      cwd
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--report-file');
    expect(read('eslint.config.mjs')).toBe(input);
    expect(read('out.json')).toBe('original');
    expect(read('existing.json')).toBe('keep');
    expect(existsSync(path.join(cwd, 'out.json.bak'))).toBe(false);
  });

  it('rejects an alias of a new output file', () => {
    symlinkSync(cwd, path.join(cwd, 'alias'), 'junction');
    const result = spawnMigrate(['--report-file', 'alias/.oxlintrc.json'], cwd);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--report-file');
    expect(existsSync(path.join(cwd, '.oxlintrc.json'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'does not follow a dangling report symlink',
    () => {
      symlinkSync('target.json', path.join(cwd, 'report.json'));
      const result = spawnMigrate(['--report-file', 'report.json'], cwd);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('--report-file');
      expect(readdirSync(cwd).sort()).toEqual([
        'eslint.config.mjs',
        'report.json',
      ]);
    }
  );

  it('rejects comment replacement before editing files', () => {
    const result = spawnMigrate(
      ['--report-file', 'report.json', '--replace-eslint-comments'],
      cwd
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--replace-eslint-comments');
    expect(readdirSync(cwd)).toEqual(['eslint.config.mjs']);
  });

  it('leaves no report if writing the config fails', () => {
    const result = spawnMigrate(
      ['--output-file', 'missing/out.json', '--report-file', 'report.json'],
      cwd
    );
    expect(result.status).toBe(1);
    expect(readdirSync(cwd)).toEqual(['eslint.config.mjs']);
  });
});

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
