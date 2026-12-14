import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerHandler } from '../worker/index.js';

function createMockAssets(targets = { '/2.0/subscriptions/': 16 }) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/comment-targets.json') {
        return new Response(JSON.stringify(targets), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('static-asset-ok', { status: 200 });
    },
  };
}

function createEnv(overrides = {}) {
  return {
    DB: { mockDb: true },
    ASSETS: createMockAssets(),
    TURNSTILE_SECRET_KEY: 'turnstile-secret',
    GITHUB_APP_ID: '12345',
    GITHUB_APP_PRIVATE_KEY: 'pem',
    GITHUB_INSTALLATION_ID: '67890',
    GITHUB_WEBHOOK_SECRET: 'webhook-secret',
    ...overrides,
  };
}

test('GET /api/comments?page=<slug> returns approved comments with Cache-Control: no-store', async () => {
  const expectedComments = [
    {
      id: 1,
      author_name: 'Alice',
      author_org: 'BBC',
      body: 'Looks good!',
      created_at: '2026-12-14 12:00:00',
      approved_at: '2026-12-14 12:05:00',
    },
  ];
  let capturedSlug;
  const handler = createWorkerHandler({
    listApprovedComments: async (_db, slug) => {
      capturedSlug = slug;
      return expectedComments;
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/comments?page=/2.0/subscriptions/'),
    createEnv()
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(capturedSlug, '/2.0/subscriptions/');
  const data = await res.json();
  assert.deepEqual(data, { comments: expectedComments });
});

test('POST /api/comments ignores client target_issue_number and rejects unknown page_slug with 404 (Review Focus #1)', async () => {
  let insertCalled = false;
  const handler = createWorkerHandler({
    verifyTurnstileToken: async () => true,
    insertPendingComment: async () => {
      insertCalled = true;
      return 1;
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_slug: '/2.0/unconfigured-page/',
        target_issue_number: 999,
        author_name: 'Mallory',
        body: 'Trying to spoof issue number',
        turnstile_token: 'valid-token',
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 404);
  assert.equal(insertCalled, false);
});

test('POST /api/comments resolves target_issue_number from allowlist and ignores client-supplied value', async () => {
  let insertedRecord;
  let moderationPayload;
  let updatedModeration;

  const handler = createWorkerHandler({
    verifyTurnstileToken: async () => true,
    insertPendingComment: async (_db, record) => {
      insertedRecord = record;
      return 42;
    },
    getInstallationToken: async () => 'ghs_test_token',
    createModerationIssue: async (_env, _token, payload) => {
      moderationPayload = payload;
      return { number: 101, html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/101' };
    },
    setModerationIssueNumber: async (_db, id, issueNumber) => {
      updatedModeration = { id, issueNumber };
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/comments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.1',
      },
      body: JSON.stringify({
        page_slug: '/2.0/subscriptions/',
        target_issue_number: 999,
        author_name: 'Alice',
        author_org: 'EBU',
        body: 'Great RFC.',
        turnstile_token: 'valid-token',
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true, status: 'pending' });
  assert.equal(insertedRecord.target_issue_number, 16);
  assert.match(moderationPayload.title, /^\[Pending Comment\] \/2\.0\/subscriptions\/: Alice$/);
  assert.deepEqual(moderationPayload.labels, ['pending-comment']);
  assert.deepEqual(updatedModeration, { id: 42, issueNumber: 101 });
});

test('POST /api/comments rejects failed Turnstile verification with 403', async () => {
  const handler = createWorkerHandler({
    verifyTurnstileToken: async () => false,
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_slug: '/2.0/subscriptions/',
        author_name: 'Bot',
        body: 'Spam',
        turnstile_token: 'bad-token',
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 403);
});

test('POST /api/comments cleans up D1 row and returns 502 if GitHub issue creation fails (Review Focus #3)', async () => {
  let deletedId = null;
  const handler = createWorkerHandler({
    verifyTurnstileToken: async () => true,
    insertPendingComment: async () => 77,
    getInstallationToken: async () => 'ghs_test_token',
    createModerationIssue: async () => {
      throw new Error('GitHub API 500');
    },
    deleteCommentById: async (_db, id) => {
      deletedId = id;
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_slug: '/2.0/subscriptions/',
        author_name: 'Alice',
        body: 'Valid comment',
        turnstile_token: 'valid-token',
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 502);
  assert.equal(deletedId, 77);
});

test('POST /api/github-webhook rejects invalid X-Hub-Signature-256 with 401 (Review Focus #4)', async () => {
  const handler = createWorkerHandler({
    verifyGitHubWebhookSignature: async () => false,
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/github-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'issues',
        'X-Hub-Signature-256': 'sha256=deadbeef',
      },
      body: JSON.stringify({ action: 'labeled' }),
    }),
    createEnv()
  );

  assert.equal(res.status, 401);
});

test('POST /api/github-webhook approves pending comment on labeled=approved, deletes moderation issue, and treats duplicate deliveries as 200 no-op (Review Focus #2)', async () => {
  let status = 'pending';
  const postedComments = [];
  const closedIssues = [];
  const deletedIssueNodeIds = [];
  let approvedCallCount = 0;

  const handler = createWorkerHandler({
    verifyGitHubWebhookSignature: async () => true,
    getCommentByModerationIssue: async (_db, issueNum) => {
      assert.equal(issueNum, 101);
      return {
        id: 42,
        page_slug: '/2.0/subscriptions/',
        target_issue_number: 16,
        moderation_issue_number: 101,
        author_name: 'Alice',
        author_org: 'EBU',
        body: 'Great RFC.',
        status,
      };
    },
    getInstallationToken: async () => 'ghs_test_token',
    postIssueComment: async (_env, _token, issueNumber, body) => {
      postedComments.push({ issueNumber, body });
      return { id: 555, html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/16#issuecomment-555' };
    },
    markCommentApproved: async (_db, id, targetCommentId) => {
      approvedCallCount += 1;
      assert.equal(id, 42);
      assert.equal(targetCommentId, 555);
      status = 'approved';
      return true;
    },
    deleteIssue: async (_env, _token, nodeId) => {
      deletedIssueNodeIds.push(nodeId);
    },
    closeIssue: async (_env, _token, issueNumber) => {
      closedIssues.push(issueNumber);
    },
  });

  const webhookReq = () =>
    new Request('https://liveproductionexchange.org/api/github-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'issues',
        'X-Hub-Signature-256': 'sha256=valid',
      },
      body: JSON.stringify({
        action: 'labeled',
        label: { name: 'approved' },
        issue: { number: 101, node_id: 'I_kwDO101' },
        repository: { full_name: 'live-production-exchange/lpx-tasks' },
      }),
    });

  const firstRes = await handler.fetch(webhookReq(), createEnv());
  assert.equal(firstRes.status, 200);
  assert.equal(approvedCallCount, 1);
  assert.equal(postedComments.length, 1);
  assert.equal(postedComments[0].issueNumber, 16);
  assert.match(postedComments[0].body, /Alice/);
  assert.match(postedComments[0].body, /EBU/);
  assert.match(postedComments[0].body, /Great RFC\./);
  assert.deepEqual(deletedIssueNodeIds, ['I_kwDO101']);
  assert.deepEqual(closedIssues, []);

  // Duplicate delivery should be a 200 OK no-op without double-posting
  const secondRes = await handler.fetch(webhookReq(), createEnv());
  assert.equal(secondRes.status, 200);
  assert.equal(approvedCallCount, 1);
  assert.equal(postedComments.length, 1);
});

test('POST /api/github-webhook approves and deletes moderation issue when maintainer comments "approved"', async () => {
  const postedComments = [];
  const deletedIssueNodeIds = [];
  let approvedId = null;

  const handler = createWorkerHandler({
    verifyGitHubWebhookSignature: async () => true,
    getCommentByModerationIssue: async (_db, issueNum) => {
      assert.equal(issueNum, 102);
      return {
        id: 43,
        page_slug: '/2.0/subscriptions/',
        target_issue_number: 16,
        moderation_issue_number: 102,
        author_name: 'Bob',
        author_org: null,
        body: 'Looks solid.',
        status: 'pending',
      };
    },
    getInstallationToken: async () => 'ghs_test_token',
    postIssueComment: async (_env, _token, issueNumber, body) => {
      postedComments.push({ issueNumber, body });
      return { id: 556, html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/16#issuecomment-556' };
    },
    markCommentApproved: async (_db, id) => {
      approvedId = id;
      return true;
    },
    deleteIssue: async (_env, _token, nodeId) => {
      deletedIssueNodeIds.push(nodeId);
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/github-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'issue_comment',
        'X-Hub-Signature-256': 'sha256=valid',
      },
      body: JSON.stringify({
        action: 'created',
        issue: { number: 102, node_id: 'I_kwDO102' },
        comment: { body: '  Approved!  ' },
        sender: { type: 'User' },
        repository: { full_name: 'live-production-exchange/lpx-tasks' },
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 200);
  assert.equal(approvedId, 43);
  assert.equal(postedComments.length, 1);
  assert.equal(postedComments[0].issueNumber, 16);
  assert.deepEqual(deletedIssueNodeIds, ['I_kwDO102']);
});

test('POST /api/github-webhook ignores non-approval comments and Bot comments', async () => {
  let getCalled = false;
  const handler = createWorkerHandler({
    verifyGitHubWebhookSignature: async () => true,
    getCommentByModerationIssue: async () => {
      getCalled = true;
      return null;
    },
  });

  for (const [bodyText, senderType] of [
    ['not approved', 'User'],
    ['approved', 'Bot'],
  ]) {
    const res = await handler.fetch(
      new Request('https://liveproductionexchange.org/api/github-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'issue_comment',
          'X-Hub-Signature-256': 'sha256=valid',
        },
        body: JSON.stringify({
          action: 'created',
          issue: { number: 103, node_id: 'I_kwDO103' },
          comment: { body: bodyText },
          sender: { type: senderType },
          repository: { full_name: 'live-production-exchange/lpx-tasks' },
        }),
      }),
      createEnv()
    );
    assert.equal(res.status, 200);
  }
  assert.equal(getCalled, false);
});

test('POST /api/github-webhook falls back to closing moderation issue if deleteIssue fails', async () => {
  const postedComments = [];
  const closedIssues = [];

  const handler = createWorkerHandler({
    verifyGitHubWebhookSignature: async () => true,
    getCommentByModerationIssue: async () => ({
      id: 44,
      page_slug: '/2.0/subscriptions/',
      target_issue_number: 16,
      moderation_issue_number: 104,
      author_name: 'Carol',
      author_org: null,
      body: 'Fallback check.',
      status: 'pending',
    }),
    getInstallationToken: async () => 'ghs_test_token',
    postIssueComment: async (_env, _token, issueNumber, body) => {
      postedComments.push({ issueNumber, body });
      return { id: 557 };
    },
    markCommentApproved: async () => true,
    deleteIssue: async () => {
      throw new Error('Forbidden');
    },
    closeIssue: async (_env, _token, issueNumber) => {
      closedIssues.push(issueNumber);
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/github-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'issues',
        'X-Hub-Signature-256': 'sha256=valid',
      },
      body: JSON.stringify({
        action: 'labeled',
        label: { name: 'approved' },
        issue: { number: 104, node_id: 'I_kwDO104' },
        repository: { full_name: 'live-production-exchange/lpx-tasks' },
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 200);
  assert.equal(postedComments.length, 2);
  assert.equal(postedComments[1].issueNumber, 104);
  assert.deepEqual(closedIssues, [104]);
});

test('POST /api/github-webhook on issues.closed marks pending comment rejected', async () => {
  let rejectedId = null;
  const handler = createWorkerHandler({
    verifyGitHubWebhookSignature: async () => true,
    getCommentByModerationIssue: async () => ({
      id: 42,
      status: 'pending',
    }),
    markCommentRejected: async (_db, id) => {
      rejectedId = id;
      return true;
    },
  });

  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/api/github-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'issues',
        'X-Hub-Signature-256': 'sha256=valid',
      },
      body: JSON.stringify({
        action: 'closed',
        issue: { number: 101 },
        repository: { full_name: 'live-production-exchange/lpx-tasks' },
      }),
    }),
    createEnv()
  );

  assert.equal(res.status, 200);
  assert.equal(rejectedId, 42);
});

test('non-/api/* requests fall back to env.ASSETS.fetch(request)', async () => {
  const handler = createWorkerHandler();
  const res = await handler.fetch(
    new Request('https://liveproductionexchange.org/2.0/subscriptions/'),
    createEnv()
  );

  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'static-asset-ok');
});
