import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  extractGithubIssue,
  resolveGithubIssue,
  extractLeadingMetadataTable,
  formatFrontMatter,
} from '../scripts/import-v2.mjs';

test('extractGithubIssue parses integer, #number, and GitHub issue URLs', () => {
  assert.equal(extractGithubIssue(16), 16);
  assert.equal(extractGithubIssue('16'), 16);
  assert.equal(extractGithubIssue('#16'), 16);
  assert.equal(extractGithubIssue('https://github.com/live-production-exchange/lpx-tasks/issues/16'), 16);
  assert.equal(extractGithubIssue('https://github.com/org/repo/issues/99#issuecomment-123'), 99);
  assert.equal(extractGithubIssue('0'), null);
  assert.equal(extractGithubIssue('-5'), null);
  assert.equal(extractGithubIssue('not-an-issue'), null);
  assert.equal(extractGithubIssue(null), null);
});

test('extractLeadingMetadataTable recognizes Issue and GitHub Issue rows', () => {
  const meta = {};
  const body = '| Field | Value |\n| --- | --- |\n| Status | Draft |\n| Issue | #27 |\n\nHello.\n';
  const stripped = extractLeadingMetadataTable(body, meta);
  assert.equal(meta.github_issue, 27);
  assert.equal(stripped, 'Hello.\n');
});

test('resolveGithubIssue respects precedence CLI > table > source front matter > existing destination', () => {
  assert.equal(
    resolveGithubIssue({ cliIssue: 10, tableIssue: 20, sourceFrontMatterIssue: 30, existingDestIssue: 40 }),
    10
  );
  assert.equal(
    resolveGithubIssue({ cliIssue: null, tableIssue: 20, sourceFrontMatterIssue: 30, existingDestIssue: 40 }),
    20
  );
  assert.equal(
    resolveGithubIssue({ cliIssue: null, tableIssue: null, sourceFrontMatterIssue: 30, existingDestIssue: 40 }),
    30
  );
  assert.equal(
    resolveGithubIssue({ cliIssue: null, tableIssue: null, sourceFrontMatterIssue: null, existingDestIssue: 40 }),
    40
  );
  assert.equal(resolveGithubIssue({}), null);
});

test('formatFrontMatter includes github_issue before weight', () => {
  const fm = formatFrontMatter({ title: 'Subscriptions', github_issue: 16, weight: 20 });
  assert.equal(fm, '---\ntitle: Subscriptions\ngithub_issue: 16\nweight: 20\n---\n');
});

test('import-v2 parses GitHub Issue table row in --dry-run', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-import-'));
  try {
    const srcFile = path.join(tmpDir, 'lpx_test_rfc_draft_00.md');
    fs.writeFileSync(
      srcFile,
      '# LPX Test RFC\n\n| Field | Value |\n| --- | --- |\n| Status | Draft |\n| GitHub Issue | https://github.com/live-production-exchange/lpx-tasks/issues/42 |\n\nBody.\n'
    );
    const out = execFileSync('node', ['scripts/import-v2.mjs', srcFile, '--dry-run'], { encoding: 'utf8' });
    assert.match(out, /github_issue=42/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('import-v2 accepts --github-issue CLI flag in --dry-run', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-import-'));
  try {
    const srcFile = path.join(tmpDir, 'lpx_test_rfc_draft_00.md');
    fs.writeFileSync(srcFile, '# LPX Test RFC\n\nBody.\n');
    const out = execFileSync('node', ['scripts/import-v2.mjs', srcFile, '--github-issue', '16', '--dry-run'], {
      encoding: 'utf8',
    });
    assert.match(out, /github_issue=16/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('import-v2 preserves existing destination github_issue on re-import when not overridden', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-import-'));
  try {
    const destDir = path.join(tmpDir, 'content', '2.0');
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(
      path.join(destDir, 'subscriptions.md'),
      '---\ntitle: Subscriptions\ngithub_issue: 16\n---\n\nExisting.\n'
    );

    const srcFile = path.join(tmpDir, 'lpx_subscriptions_rfc_draft_00.md');
    fs.writeFileSync(
      srcFile,
      '# LPX Subscriptions RFC\n\n| Field | Value |\n| --- | --- |\n| Status | Draft |\n\nBody.\n'
    );
    const out = execFileSync('node', [path.resolve('scripts/import-v2.mjs'), srcFile, '--dry-run'], {
      cwd: tmpDir,
      encoding: 'utf8',
    });
    assert.match(out, /github_issue=16/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
