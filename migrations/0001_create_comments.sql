CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_slug TEXT NOT NULL,
  target_issue_number INTEGER NOT NULL,
  moderation_issue_number INTEGER UNIQUE,
  target_comment_id INTEGER,
  author_name TEXT NOT NULL,
  author_org TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  approved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_comments_page_status
  ON comments (page_slug, status, created_at);
