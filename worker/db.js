/**
 * List approved comments for a page slug, ordered oldest-first.
 */
export async function listApprovedComments(db, pageSlug) {
  const result = await db
    .prepare(
      `SELECT id, author_name, author_org, body, created_at, approved_at
       FROM comments
       WHERE page_slug = ? AND status = 'approved'
       ORDER BY created_at ASC`
    )
    .bind(pageSlug)
    .all();

  return result?.results ?? [];
}

/**
 * Insert a new comment in 'pending' status and return its generated row id.
 */
export async function insertPendingComment(
  db,
  { page_slug, target_issue_number, author_name, author_org, body }
) {
  const result = await db
    .prepare(
      `INSERT INTO comments (page_slug, target_issue_number, author_name, author_org, body, status)
       VALUES (?, ?, ?, ?, ?, 'pending')`
    )
    .bind(page_slug, target_issue_number, author_name, author_org ?? null, body)
    .run();

  return result.meta.last_row_id;
}

/**
 * Associate a GitHub moderation issue number with a pending comment row.
 */
export async function setModerationIssueNumber(db, id, moderationIssueNumber) {
  await db
    .prepare('UPDATE comments SET moderation_issue_number = ? WHERE id = ?')
    .bind(moderationIssueNumber, id)
    .run();
}

/**
 * Delete a comment row by id (used to clean up if moderation issue creation fails).
 */
export async function deleteCommentById(db, id) {
  await db.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
}

/**
 * Fetch a comment row by its GitHub moderation issue number, or null if not found.
 */
export async function getCommentByModerationIssue(db, moderationIssueNumber) {
  const row = await db
    .prepare(
      `SELECT id, page_slug, target_issue_number, moderation_issue_number,
              target_comment_id, author_name, author_org, body, status,
              created_at, approved_at
       FROM comments
       WHERE moderation_issue_number = ?`
    )
    .bind(moderationIssueNumber)
    .first();

  return row ?? null;
}

/**
 * Atomically mark a pending comment as approved. Returns true if updated, false otherwise.
 */
export async function markCommentApproved(db, id, targetCommentId) {
  const result = await db
    .prepare(
      `UPDATE comments
       SET status = 'approved', target_comment_id = ?, approved_at = datetime('now')
       WHERE id = ? AND status = 'pending'`
    )
    .bind(targetCommentId, id)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Atomically mark a pending comment as rejected. Returns true if updated, false otherwise.
 */
export async function markCommentRejected(db, id) {
  const result = await db
    .prepare(
      `UPDATE comments
       SET status = 'rejected'
       WHERE id = ? AND status = 'pending'`
    )
    .bind(id)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}
