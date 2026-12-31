import {
  closeSync,
  fstatSync,
  openSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import type { DefaultReporter } from '../src/reporter.js';

export function writeMigrationReport(
  reportPath: string,
  oxlintFilePath: string,
  reporter: DefaultReporter,
  enabledRulesCount: number
): void {
  const skippedRulesByCategory = reporter.getSkippedRulesByCategory();
  let skippedRulesCount = 0;
  for (const rules of Object.values(skippedRulesByCategory)) {
    rules.sort();
    skippedRulesCount += rules.length;
  }
  const report = {
    enabledRulesCount,
    skippedRulesCount,
    skippedRulesByCategory,
    warnings: reporter.getWarnings().sort(),
  };

  const descriptor = openSync(reportPath, 'wx', 0o600);
  try {
    // Even a new file can alias a future output through a symlinked directory.
    const file = fstatSync(descriptor, { bigint: true });
    for (const target of [oxlintFilePath, `${oxlintFilePath}.bak`]) {
      const other = statSync(target, { bigint: true, throwIfNoEntry: false });
      if (other?.dev === file.dev && other.ino === file.ino) {
        throw new Error(`path conflicts with ${target}`);
      }
    }
    writeFileSync(descriptor, `${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    unlinkSync(reportPath);
    throw error;
  } finally {
    closeSync(descriptor);
  }
}
