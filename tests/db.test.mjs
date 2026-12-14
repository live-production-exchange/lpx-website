import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listApprovedComments,
  insertPendingComment,
  setModerationIssueNumber,
  deleteCommentById,
  getCommentByModerationIssue,
  markCommentApproved,
  markCommentRejected,
} from '../worker/db.js';

/**
 * Creates a lightweight in-memory D1 mock supporting prepare().bind().all()/first()/run()
 * and recording executed SQL queries + bound parameters for assertions.
 */
function createMockD1() {
  let nextId = 1;
  const rows = [];
  const queries = [];

  function prepare(sql) {
    return {
      bind(...params) {
        return {
          async all() {
            queries.push({ method: 'all', sql, params });
            if (/SELECT\s+[\s\S]*?FROM\s+comments/i.test(sql) && /status\s*=\s*'approved'/i.test(sql)) {
              const [pageSlug] = params;
              const results = rows
                .filter((r) => r.page_slug === pageSlug && r.status === 'approved')
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
                .map(({ id, author_name, author_org, body, created_at, approved_at }) => ({
                  id,
                  author_name,
                  author_org,
                  body,
                  created_at,
                  approved_at,
                }));
              return { results, success: true, meta: {} };
            }
            return { results: [], success: true, meta: {} };
          },
          async first() {
            queries.push({ method: 'first', sql, params });
            if (/SELECT\s+[\s\S]*?FROM\s+comments/i.test(sql) && /moderation_issue_number\s*=\s*\?/i.test(sql)) {
              const [modIssue] = params;
              const match = rows.find((r) => r.moderation_issue_number === modIssue);
              return match ? { ...match } : null;
            }
            return null;
          },
          async run() {
            queries.push({ method: 'run', sql, params });
            if (/INSERT\s+INTO\s+comments/i.test(sql)) {
              const [page_slug, target_issue_number, author_name, author_org, body] = params;
              const id = nextId++;
              rows.push({
                id,
                page_slug,
                target_issue_number,
                moderation_issue_number: null,
                target_comment_id: null,
                author_name,
                author_org: author_org ?? null,
                body,
                status: 'pending',
                created_at: `2026-12-14 15:00:0${id}`,
                approved_at: null,
              });
              return { success: true, meta: { last_row_id: id, changes: 1 } };
            }
            if (/UPDATE\s+comments\s+SET\s+moderation_issue_number\s*=\s*\?/i.test(sql)) {
              const [modIssue, id] = params;
              const row = rows.find((r) => r.id === id);
              if (!row) return { success: true, meta: { changes: 0 } };
              row.moderation_issue_number = modIssue;
              return { success: true, meta: { changes: 1 } };
            }
            if (/DELETE\s+FROM\s+comments\s+WHERE\s+id\s*=\s*\?/i.test(sql)) {
              const [id] = params;
              const idx = rows.findIndex((r) => r.id === id);
              if (idx === -1) return { success: true, meta: { changes: 0 } };
              rows.splice(idx, 1);
              return { success: true, meta: { changes: 1 } };
            }
            if (/UPDATE\s+comments\s+SET\s+status\s*=\s*'approved'/i.test(sql)) {
              const [targetCommentId, id] = params;
              const row = rows.find((r) => r.id === id && r.status === 'pending');
              if (!row) return { success: true, meta: { changes: 0 } };
              row.status = 'approved';
              row.target_comment_id = targetCommentId;
              row.approved_at = '2026-12-14 16:00:00';
              return { success: true, meta: { changes: 1 } };
            }
            if (/UPDATE\s+comments\s+SET\s+status\s*=\s*'rejected'/i.test(sql)) {
              const [id] = params;
              const row = rows.find((r) => r.id === id && r.status === 'pending');
              if (!row) return { success: true, meta: { changes: 0 } };
              row.status = 'rejected';
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          },
        };
      },
    };
  }

  return { prepare, rows, queries };
}

test('insertPendingComment inserts pending row and returns new id', async () => {
  const db = createMockD1();
  const id = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'Alice',
    author_org: 'BBC',
    body: 'Looks good.',
  });

  assert.equal(id, 1);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].status, 'pending');
  assert.equal(db.rows[0].author_org, 'BBC');
});

test('setModerationIssueNumber and getCommentByModerationIssue link and fetch row', async () => {
  const db = createMockD1();
  const id = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'Bob',
    author_org: null,
    body: 'Question about TTL.',
  });

  await setModerationIssueNumber(db, id, 105);
  const found = await getCommentByModerationIssue(db, 105);
  assert.ok(found);
  assert.equal(found.id, id);
  assert.equal(found.moderation_issue_number, 105);

  const missing = await getCommentByModerationIssue(db, 999);
  assert.equal(missing, null);
});

test('listApprovedComments queries status = approved ordered by created_at ASC', async () => {
  const db = createMockD1();
  const id1 = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'First',
    author_org: 'Org A',
    body: 'First comment',
  });
  const id2 = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'Second',
    author_org: '',
    body: 'Still pending',
  });
  const id3 = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'Third',
    author_org: 'Org C',
    body: 'Third comment',
  });

  await markCommentApproved(db, id1, 5001);
  await markCommentApproved(db, id3, 5003);

  const approved = await listApprovedComments(db, '/2.0/subscriptions/');
  assert.equal(approved.length, 2);
  assert.deepEqual(
    approved.map((c) => c.author_name),
    ['First', 'Third']
  );

  const selectQuery = db.queries.find((q) => q.method === 'all');
  assert.match(selectQuery.sql, /status\s*=\s*'approved'/i);
  assert.match(selectQuery.sql, /ORDER BY\s+created_at\s+ASC/i);
  assert.equal(id2, 2);
});

test('markCommentApproved uses WHERE id = ? AND status = pending and returns false when changes === 0', async () => {
  const db = createMockD1();
  const id = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'Alice',
    author_org: null,
    body: 'Approve me',
  });

  const firstAttempt = await markCommentApproved(db, id, 777);
  assert.equal(firstAttempt, true);
  assert.equal(db.rows[0].status, 'approved');
  assert.equal(db.rows[0].target_comment_id, 777);

  const duplicateAttempt = await markCommentApproved(db, id, 778);
  assert.equal(duplicateAttempt, false);

  const updateQuery = db.queries.find(
    (q) => q.method === 'run' && /status\s*=\s*'approved'/i.test(q.sql)
  );
  assert.match(updateQuery.sql, /WHERE\s+id\s*=\s*\?\s+AND\s+status\s*=\s*'pending'/i);
});

test('markCommentRejected updates only pending rows and deleteCommentById removes rows', async () => {
  const db = createMockD1();
  const id1 = await insertPendingComment(db, {
    page_slug: '/2.0/subscriptions/',
    target_issue_number: 16,
    author_name: 'Spammer',
    author_org: null,
    body: 'Spam',
  });

  assert.equal(await markCommentRejected(db, id1), true);
  assert.equal(db.rows[0].status, 'rejected');
  assert.equal(await markCommentRejected(db, id1), false);

  await deleteCommentById(db, id1);
  assert.equal(db.rows.length, 0);
});
