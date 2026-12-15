import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseFrontMatter } from '../scripts/import-v2.mjs';
import { importIssuePayload, unpublishIssuePayload, findExistingPageByIssue } from '../scripts/import-issue.mjs';

test('importIssuePayload converts issue without H1, strips CRLF metadata table, and sets github_issue', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-'));
  try {
    const result = importIssuePayload(
      {
        issue_number: 42,
        title: 'Live Production Exchange (LPX) Event Scheduling RFC',
        body: [
          '| Field | Value |',
          '| --- | --- |',
          '| Status | Draft for discussion |',
          '| Purpose | Standardise event scheduling across LPX |',
          '',
          '## Overview',
          '',
          'Details here.',
        ].join('\r\n'),
      },
      { contentDir: tmpDir }
    );

    assert.equal(path.basename(result.targetPath), 'event-scheduling.md');
    const written = fs.readFileSync(result.targetPath, 'utf8');
    const { frontMatter, body } = parseFrontMatter(written);

    assert.equal(frontMatter.title, 'Event Scheduling');
    assert.equal(frontMatter.full_title, 'Live Production Exchange (LPX) Event Scheduling RFC');
    assert.equal(frontMatter.doc_type, 'RFC');
    assert.equal(frontMatter.status, 'Draft for discussion');
    assert.equal(frontMatter.maturity, 'Draft');
    assert.equal(frontMatter.purpose, 'Standardise event scheduling across LPX');
    assert.equal(frontMatter.source_issue, 42);
    assert.equal(frontMatter.github_issue, undefined);
    assert.equal(body.trim(), '## Overview\n\nDetails here.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('importIssuePayload parses bracketed title tokens like [RFC] Media Transport Draft 01', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-'));
  try {
    const result = importIssuePayload(
      {
        issue_number: 51,
        title: '[RFC] Media Transport Draft 01',
        body: '## Problem Statement\n\nTransport details.\n',
      },
      { contentDir: tmpDir }
    );

    assert.equal(path.basename(result.targetPath), 'media-transport.md');
    assert.equal(result.meta.doc_type, 'RFC');
    assert.equal(result.meta.maturity, 'Draft');
    assert.equal(result.meta.draft_version, '01');
    assert.equal(result.meta.source_issue, 51);
    assert.equal(result.meta.github_issue, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('importIssuePayload updates existing file in-place when issue title is edited', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-'));
  try {
    const first = importIssuePayload(
      {
        issue_number: 77,
        title: 'Original Feed Discovery RFC',
        body: 'Initial body.\n',
      },
      { contentDir: tmpDir }
    );

    const second = importIssuePayload(
      {
        issue_number: 77,
        title: 'Renamed Discovery Architecture RFC',
        body: 'Updated body.\n',
      },
      { contentDir: tmpDir }
    );

    assert.equal(second.targetPath, first.targetPath);
    assert.equal(findExistingPageByIssue(tmpDir, 77), first.targetPath);

    const files = fs.readdirSync(tmpDir);
    assert.deepEqual(files, ['original-feed-discovery.md']);

    const { frontMatter, body } = parseFrontMatter(fs.readFileSync(first.targetPath, 'utf8'));
    assert.equal(frontMatter.title, 'Renamed Discovery Architecture');
    assert.equal(frontMatter.source_issue, 77);
    assert.equal(frontMatter.github_issue, undefined);
    assert.equal(body.trim(), 'Updated body.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('importIssuePayload respects front matter section and strips routing keys from output', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-'));
  try {
    const result = importIssuePayload(
      {
        issue_number: 88,
        title: 'Auth Tokens Proposal',
        body: '---\nsection: rfcs\nslug: auth-tokens\n---\n\nProposal body.\n',
      },
      { contentDir: tmpDir }
    );

    const expectedPath = path.join(tmpDir, 'rfcs', 'auth-tokens.md');
    const expectedIndex = path.join(tmpDir, 'rfcs', '_index.md');
    assert.equal(result.targetPath, expectedPath);
    assert.equal(fs.existsSync(expectedIndex), true);
    assert.equal(fs.existsSync(expectedPath), true);

    const { frontMatter } = parseFrontMatter(fs.readFileSync(expectedPath, 'utf8'));
    assert.equal(frontMatter.section, undefined);
    assert.equal(frontMatter.slug, undefined);
    assert.equal(frontMatter.source_issue, 88);
    assert.equal(frontMatter.github_issue, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('importIssuePayload validates issue_number and body', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-'));
  try {
    assert.throws(
      () => importIssuePayload({ issue_number: 0, title: 'Valid Title', body: 'Hello' }, { contentDir: tmpDir }),
      /issue_number/
    );
    assert.throws(
      () => importIssuePayload({ issue_number: 12, title: 'Valid Title', body: '   \n  ' }, { contentDir: tmpDir }),
      /body/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('import-issue CLI reads ISSUE_PAYLOAD env var and writes GITHUB_OUTPUT', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-cli-'));
  try {
    const contentDir = path.join(tmpDir, 'content');
    const outputFile = path.join(tmpDir, 'github_output.txt');
    const payload = JSON.stringify({
      issue_number: 99,
      title: 'CLI Dispatch Test RFC',
      body: '# CLI Dispatch Test\n\nBody text.\n',
    });

    execFileSync('node', ['scripts/import-issue.mjs', '--content-dir', contentDir], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ISSUE_PAYLOAD: payload,
        GITHUB_OUTPUT: outputFile,
      },
    });

    const outputText = fs.readFileSync(outputFile, 'utf8');
    assert.match(outputText, /^action=publish$/m);
    assert.match(outputText, /^file_path=.*cli-dispatch-test\.md$/m);
    assert.match(outputText, /^site_url=\/2\.0\/cli-dispatch-test\/$/m);
    assert.match(outputText, /^page_title=CLI Dispatch Test$/m);
    assert.match(outputText, /^issue_number=99$/m);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('importIssuePayload preserves explicit GitHub Issue table row on import and re-import', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-issue-gh-'));
  try {
    const first = importIssuePayload(
      {
        issue_number: 105,
        title: 'Subscriptions Spec RFC',
        body: '| Field | Value |\n| --- | --- |\n| GitHub Issue | #16 |\n\nInitial text.\n',
      },
      { contentDir: tmpDir }
    );

    assert.equal(first.meta.source_issue, 105);
    assert.equal(first.meta.github_issue, 16);

    const second = importIssuePayload(
      {
        issue_number: 105,
        title: 'Subscriptions Spec RFC',
        body: 'Updated text without table.\n',
      },
      { contentDir: tmpDir }
    );

    assert.equal(second.meta.source_issue, 105);
    assert.equal(second.meta.github_issue, 16);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('unpublishIssuePayload removes an existing published page by source_issue', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-unpublish-'));
  try {
    const imported = importIssuePayload(
      {
        issue_number: 120,
        title: 'Temporary Spec RFC',
        body: 'Body text.\n',
      },
      { contentDir: tmpDir }
    );
    assert.equal(fs.existsSync(imported.targetPath), true);

    const res = unpublishIssuePayload({ issue_number: 120, title: 'Temporary Spec RFC' }, { contentDir: tmpDir });
    assert.equal(res.removed, true);
    assert.equal(res.pageTitle, 'Temporary');
    assert.equal(fs.existsSync(imported.targetPath), false);
    assert.equal(fs.existsSync(tmpDir), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('unpublishIssuePayload removes empty subsection and _index.md when last page is unpublished', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-unpublish-sec-'));
  try {
    const imported = importIssuePayload(
      {
        issue_number: 121,
        title: 'Auth Tokens Proposal',
        body: '---\nsection: rfcs\nslug: auth-tokens\n---\n\nProposal body.\n',
      },
      { contentDir: tmpDir }
    );
    const sectionDir = path.join(tmpDir, 'rfcs');
    assert.equal(fs.existsSync(path.join(sectionDir, '_index.md')), true);
    assert.equal(fs.existsSync(imported.targetPath), true);

    const res = unpublishIssuePayload({ issue_number: 121 }, { contentDir: tmpDir });
    assert.equal(res.removed, true);
    assert.equal(fs.existsSync(sectionDir), false);
    assert.equal(fs.existsSync(tmpDir), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('unpublishIssuePayload is a no-op when no matching page exists', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-unpublish-noop-'));
  try {
    const res = unpublishIssuePayload({ issue_number: 999, title: 'Missing' }, { contentDir: tmpDir });
    assert.equal(res.removed, false);
    assert.equal(res.targetPath, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('import-issue CLI unpublishes when ISSUE_PAYLOAD has action=unlabeled and writes GITHUB_OUTPUT', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-unpublish-cli-'));
  try {
    const contentDir = path.join(tmpDir, 'content');
    const outputFile = path.join(tmpDir, 'github_output.txt');

    const imported = importIssuePayload(
      {
        issue_number: 130,
        title: 'CLI Unpublish RFC',
        body: 'Body text.\n',
      },
      { contentDir }
    );
    assert.equal(fs.existsSync(imported.targetPath), true);

    const payload = JSON.stringify({
      issue_number: 130,
      title: 'CLI Unpublish RFC',
      action: 'unlabeled',
    });

    execFileSync('node', ['scripts/import-issue.mjs', '--content-dir', contentDir], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ISSUE_PAYLOAD: payload,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(fs.existsSync(imported.targetPath), false);
    const outputText = fs.readFileSync(outputFile, 'utf8');
    assert.match(outputText, /^action=unpublish$/m);
    assert.match(outputText, /^issue_number=130$/m);
    assert.match(outputText, /^page_title=CLI Unpublish$/m);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
