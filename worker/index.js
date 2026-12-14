import * as db from './db.js';
import * as turnstile from './turnstile.js';
import * as github from './github.js';

const TARGET_REPO = 'live-production-exchange/lpx-tasks';
const MAX_AUTHOR_NAME_LENGTH = 100;
const MAX_AUTHOR_ORG_LENGTH = 100;
const MAX_BODY_LENGTH = 4000;

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function formatModerationIssueBody({ pageSlug, pageUrl, targetIssueNumber, authorName, authorOrg, commentId, body }) {
  const quotedBody = body
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

  return [
    '### Pending Website Comment',
    '',
    `- **Target RFC Issue:** #${targetIssueNumber}`,
    `- **Page:** [${pageSlug}](${pageUrl})`,
    `- **Author:** ${authorName}`,
    `- **Organisation:** ${authorOrg || 'N/A'}`,
    `- **Comment ID:** ${commentId}`,
    '',
    '#### Comment',
    '',
    quotedBody,
    '',
    '---',
    `Add the \`approved\` label or comment \`approved\` to publish to \`#${targetIssueNumber}\` and the website, or close this issue to reject.`,
  ].join('\n');
}

function isApprovalComment(body) {
  if (typeof body !== 'string') return false;
  return /^\/?approve(?:d)?[!.]?$/i.test(body.trim());
}

function formatPublishedGitHubComment(comment) {
  const attribution = comment.author_org
    ? `**${comment.author_name}** (${comment.author_org})`
    : `**${comment.author_name}**`;

  return [
    `Comment from ${attribution} via [the LPX website](https://liveproductionexchange.org${comment.page_slug}):`,
    '',
    comment.body,
  ].join('\n');
}

export function createWorkerHandler(deps = {}) {
  const {
    listApprovedComments = db.listApprovedComments,
    insertPendingComment = db.insertPendingComment,
    setModerationIssueNumber = db.setModerationIssueNumber,
    deleteCommentById = db.deleteCommentById,
    getCommentByModerationIssue = db.getCommentByModerationIssue,
    markCommentApproved = db.markCommentApproved,
    markCommentRejected = db.markCommentRejected,
    verifyTurnstileToken = turnstile.verifyTurnstileToken,
    verifyGitHubWebhookSignature = github.verifyGitHubWebhookSignature,
    getInstallationToken = github.getInstallationToken,
    createModerationIssue = github.createModerationIssue,
    postIssueComment = github.postIssueComment,
    closeIssue = github.closeIssue,
    deleteIssue = github.deleteIssue,
    fetchImpl = fetch,
  } = deps;

  async function handleGetComments(request, env, url) {
    const pageSlug = url.searchParams.get('page')?.trim();
    if (!pageSlug) {
      return jsonResponse({ error: 'Missing required query parameter: page' }, 400);
    }

    const comments = await listApprovedComments(env.DB, pageSlug);
    return jsonResponse({ comments }, 200, { 'Cache-Control': 'no-store' });
  }

  async function handlePostComment(request, env, url) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const pageSlug = typeof payload.page_slug === 'string' ? payload.page_slug.trim() : '';
    const authorName = typeof payload.author_name === 'string' ? payload.author_name.trim() : '';
    const authorOrg = typeof payload.author_org === 'string' ? payload.author_org.trim() : '';
    const body = typeof payload.body === 'string' ? payload.body.trim() : '';
    const turnstileToken = typeof payload.turnstile_token === 'string' ? payload.turnstile_token.trim() : '';

    if (!pageSlug) {
      return jsonResponse({ error: 'page_slug is required' }, 400);
    }
    if (!authorName || authorName.length > MAX_AUTHOR_NAME_LENGTH) {
      return jsonResponse({ error: `author_name is required and must be at most ${MAX_AUTHOR_NAME_LENGTH} characters` }, 400);
    }
    if (authorOrg.length > MAX_AUTHOR_ORG_LENGTH) {
      return jsonResponse({ error: `author_org must be at most ${MAX_AUTHOR_ORG_LENGTH} characters` }, 400);
    }
    if (!body || body.length > MAX_BODY_LENGTH) {
      return jsonResponse({ error: `body is required and must be at most ${MAX_BODY_LENGTH} characters` }, 400);
    }

    const targetsUrl = new URL('/comment-targets.json', url.origin);
    const targetsRes = await env.ASSETS.fetch(new Request(targetsUrl.toString(), { method: 'GET' }));
    if (!targetsRes.ok) {
      return jsonResponse({ error: 'Unable to load comment targets allowlist' }, 500);
    }

    const targets = await targetsRes.json();
    const targetIssueNumber = Object.prototype.hasOwnProperty.call(targets, pageSlug)
      ? targets[pageSlug]
      : undefined;

    if (!Number.isInteger(targetIssueNumber) || targetIssueNumber <= 0) {
      return jsonResponse({ error: 'Comments are not enabled for this page' }, 404);
    }

    const remoteIp = request.headers.get('CF-Connecting-IP') || '';
    const turnstileValid = await verifyTurnstileToken(
      turnstileToken,
      env.TURNSTILE_SECRET_KEY,
      remoteIp,
      fetchImpl
    );
    if (!turnstileValid) {
      return jsonResponse({ error: 'Turnstile verification failed' }, 403);
    }

    const commentId = await insertPendingComment(env.DB, {
      page_slug: pageSlug,
      target_issue_number: targetIssueNumber,
      author_name: authorName,
      author_org: authorOrg || null,
      body,
    });

    try {
      const ghToken = await getInstallationToken(env, fetchImpl);
      const pageUrl = new URL(pageSlug, url.origin).toString();
      const issue = await createModerationIssue(
        env,
        ghToken,
        {
          title: `[Pending Comment] ${pageSlug}: ${authorName}`,
          body: formatModerationIssueBody({
            pageSlug,
            pageUrl,
            targetIssueNumber,
            authorName,
            authorOrg,
            commentId,
            body,
          }),
          labels: ['pending-comment'],
        },
        fetchImpl
      );
      await setModerationIssueNumber(env.DB, commentId, issue.number);
    } catch {
      await deleteCommentById(env.DB, commentId);
      return jsonResponse({ error: 'Failed to create GitHub moderation issue' }, 502);
    }

    return jsonResponse({ ok: true, status: 'pending' }, 201);
  }

  async function handleGitHubWebhook(request, env) {
    const rawBody = await request.text();
    const signatureHeader = request.headers.get('X-Hub-Signature-256');
    const isValidSignature = await verifyGitHubWebhookSignature(
      rawBody,
      signatureHeader,
      env.GITHUB_WEBHOOK_SECRET
    );

    if (!isValidSignature) {
      return jsonResponse({ error: 'Invalid webhook signature' }, 401);
    }

    const event = request.headers.get('X-GitHub-Event');
    if (event !== 'issues' && event !== 'issue_comment') {
      return jsonResponse({ ok: true, ignored: true }, 200);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: 'Invalid JSON payload' }, 400);
    }

    if (payload.repository?.full_name && payload.repository.full_name !== TARGET_REPO) {
      return jsonResponse({ ok: true, ignored: true }, 200);
    }

    const moderationIssueNumber = payload.issue?.number;
    if (!Number.isInteger(moderationIssueNumber)) {
      return jsonResponse({ ok: true, ignored: true }, 200);
    }

    const isLabelApproval =
      event === 'issues' && payload.action === 'labeled' && payload.label?.name === 'approved';
    const isCommentApproval =
      event === 'issue_comment' &&
      payload.action === 'created' &&
      payload.sender?.type !== 'Bot' &&
      isApprovalComment(payload.comment?.body || '');

    if (isLabelApproval || isCommentApproval) {
      const comment = await getCommentByModerationIssue(env.DB, moderationIssueNumber);
      if (!comment || comment.status !== 'pending') {
        return jsonResponse({ ok: true, noop: true }, 200);
      }

      const ghToken = await getInstallationToken(env, fetchImpl);
      const postedComment = await postIssueComment(
        env,
        ghToken,
        comment.target_issue_number,
        formatPublishedGitHubComment(comment),
        fetchImpl
      );

      const updated = await markCommentApproved(env.DB, comment.id, postedComment.id);
      if (updated) {
        let deleted = false;
        if (payload.issue?.node_id) {
          try {
            await deleteIssue(env, ghToken, payload.issue.node_id, fetchImpl);
            deleted = true;
          } catch {
            deleted = false;
          }
        }
        if (!deleted) {
          await postIssueComment(
            env,
            ghToken,
            moderationIssueNumber,
            `Approved and posted to #${comment.target_issue_number}.`,
            fetchImpl
          );
          await closeIssue(env, ghToken, moderationIssueNumber, fetchImpl);
        }
      }

      return jsonResponse({ ok: true, status: 'approved' }, 200);
    }

    if (event === 'issues' && payload.action === 'closed') {
      const comment = await getCommentByModerationIssue(env.DB, moderationIssueNumber);
      if (comment && comment.status === 'pending') {
        await markCommentRejected(env.DB, comment.id);
      }
      return jsonResponse({ ok: true }, 200);
    }

    return jsonResponse({ ok: true, ignored: true }, 200);
  }

  return {
    async fetch(request, env) {
      const url = new URL(request.url);

      if (url.pathname === '/api/comments') {
        if (request.method === 'GET') {
          return handleGetComments(request, env, url);
        }
        if (request.method === 'POST') {
          return handlePostComment(request, env, url);
        }
        return jsonResponse({ error: 'Method not allowed' }, 405);
      }

      if (url.pathname === '/api/github-webhook') {
        if (request.method === 'POST') {
          return handleGitHubWebhook(request, env);
        }
        return jsonResponse({ error: 'Method not allowed' }, 405);
      }

      if (url.pathname.startsWith('/api/')) {
        return jsonResponse({ error: 'Not found' }, 404);
      }

      return env.ASSETS.fetch(request);
    },
  };
}

const defaultHandler = createWorkerHandler();

export default {
  fetch(request, env, ctx) {
    return defaultHandler.fetch(request, env, ctx);
  },
};
