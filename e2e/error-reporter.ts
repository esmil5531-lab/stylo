import { writeFileSync } from 'node:fs';
import { release, type as osType } from 'node:os';
import { join } from 'node:path';

import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/**
 * Writes e2e/e2e-errors.txt after every run: one block per failed journey with the step it was
 * on, the error, the server requests that failed and the browser errors (collected by the
 * `diagnostics` fixture in helpers.ts), plus the screenshot/trace paths. Send this one file when
 * a journey fails on your machine.
 */
const strip = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

export default class ErrorFileReporter implements Reporter {
  private failures: string[] = [];
  private passed = 0;
  private skipped = 0;
  private baseURL = '';

  onBegin(config: FullConfig) {
    this.baseURL = String(config.projects[0]?.use.baseURL ?? '');
  }

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === 'passed') this.passed += 1;
    else if (result.status === 'skipped') this.skipped += 1;
    if (result.status === 'passed' || result.status === 'skipped') return;
    const lines = [
      `✘ ${test.titlePath().slice(1).join(' › ')}`,
      `   file: ${test.location.file.split(/[\\/]/).slice(-2).join('/')}:${test.location.line} — ${result.status} after ${(result.duration / 1000).toFixed(1)} s (try ${result.retry + 1})`,
    ];
    const step = result.steps.filter((s) => s.category === 'test.step').find((s) => s.error);
    if (step) lines.push(`   step: ${step.title}`);
    for (const e of result.errors) {
      lines.push('   error:', ...strip(e.message ?? e.value ?? '').split('\n').slice(0, 25).map((l) => `     ${l}`));
      if (e.location) lines.push(`   at: ${e.location.file.split(/[\\/]/).slice(-2).join('/')}:${e.location.line}`);
    }
    for (const a of result.attachments) {
      if (a.name === 'diagnostics' && a.body) lines.push('   diagnostics:', ...a.body.toString().split('\n').map((l) => `     ${l}`));
      else if (a.path) lines.push(`   ${a.name}: ${a.path}`);
    }
    this.failures.push(lines.join('\n'));
  }

  onEnd(result: FullResult) {
    const head = [
      `Stylo browser journeys — ${new Date().toISOString()}`,
      `server: ${this.baseURL} · node ${process.version} · ${osType()} ${release()}` +
        (process.env.E2E_SLOW_MS ? ` · E2E_SLOW_MS=${process.env.E2E_SLOW_MS}` : ''),
      `result: ${result.status} — ${this.passed} passed, ${this.failures.length} failed, ${this.skipped} skipped`,
      '',
    ];
    const body = this.failures.length ? this.failures.join('\n\n') : 'All journeys passed.';
    writeFileSync(join(__dirname, 'e2e-errors.txt'), `${head.join('\n')}${body}\n`);
    if (this.failures.length) console.log(`\n[e2e] failure report: ${join(__dirname, 'e2e-errors.txt')}`);
  }
}
