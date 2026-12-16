/**
 * Client-side discussion widget for opt-in LPX RFC pages.
 * Uses textContent exclusively for user-supplied fields to prevent XSS.
 */

export function formatCommentTimestamp(rawTimestamp) {
  if (!rawTimestamp) return '';
  const isoCandidate = rawTimestamp.includes('T')
    ? rawTimestamp
    : `${rawTimestamp.replace(' ', 'T')}Z`;
  const parsed = new Date(isoCandidate);
  if (Number.isNaN(parsed.getTime())) {
    return String(rawTimestamp);
  }
  return parsed.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function renderCommentsList(container, comments, doc = document) {
  if (!container) return;
  container.textContent = '';

  if (!Array.isArray(comments) || comments.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'text-body-secondary mb-0';
    empty.textContent = 'No comments yet. Be the first to share feedback.';
    container.appendChild(empty);
    return;
  }

  for (const comment of comments) {
    const card = doc.createElement('article');
    card.className = 'card mb-3';

    const cardBody = doc.createElement('div');
    cardBody.className = 'card-body';

    const header = doc.createElement('div');
    header.className = 'd-flex flex-wrap justify-content-between align-items-center gap-2 mb-2';

    const authorWrap = doc.createElement('div');
    authorWrap.className = 'd-flex flex-wrap align-items-center gap-2';

    const authorName = doc.createElement('strong');
    authorName.textContent = comment.author_name || 'Anonymous';
    authorWrap.appendChild(authorName);

    if (comment.author_org && String(comment.author_org).trim() !== '') {
      const orgBadge = doc.createElement('span');
      orgBadge.className = 'badge text-bg-secondary';
      orgBadge.textContent = String(comment.author_org).trim();
      authorWrap.appendChild(orgBadge);
    }

    header.appendChild(authorWrap);

    if (comment.created_at) {
      const timestamp = doc.createElement('time');
      timestamp.className = 'text-body-secondary small';
      timestamp.setAttribute('datetime', String(comment.created_at));
      timestamp.textContent = formatCommentTimestamp(comment.created_at);
      header.appendChild(timestamp);
    }

    const body = doc.createElement('p');
    body.className = 'card-text mb-0';
    body.style.whiteSpace = 'pre-wrap';
    body.textContent = comment.body || '';

    cardBody.appendChild(header);
    cardBody.appendChild(body);
    card.appendChild(cardBody);
    container.appendChild(card);
  }
}

function showStatus(statusEl, variant, message, doc = document) {
  if (!statusEl) return;
  statusEl.textContent = '';
  if (!message) return;
  const alert = doc.createElement('div');
  alert.className = `alert alert-${variant} mb-0`;
  alert.setAttribute('role', 'alert');
  alert.textContent = message;
  statusEl.appendChild(alert);
}

function captureEvent(name, properties) {
  try {
    if (typeof window !== 'undefined' && window.posthog && typeof window.posthog.capture === 'function') {
      window.posthog.capture(name, properties);
    }
  } catch (_err) {
    // Analytics must never break the comment form.
  }
}

// Sends a structured log line to PostHog Logs via posthog.logger. Only lines
// emitted through this helper are exported; existing console output is not.
function logEvent(level, message, attributes) {
  try {
    const posthog = typeof window !== 'undefined' && window.posthog;
    const logger = posthog && posthog.logger;
    // Logs must respect the cookie banner choice like captured events do.
    if (posthog.has_opted_out_capturing?.()) {
      return;
    }
    if (logger && typeof logger[level] === 'function') {
      logger[level](message, attributes);
    }
  } catch (_err) {
    // Logging must never break the comment form.
  }
}

function resetTurnstile() {
  if (typeof window !== 'undefined' && window.turnstile && typeof window.turnstile.reset === 'function') {
    window.turnstile.reset();
  }
}

function readTurnstileToken(form) {
  const hiddenInput = form.querySelector('[name="cf-turnstile-response"]');
  if (hiddenInput && hiddenInput.value) {
    return hiddenInput.value;
  }
  if (typeof window !== 'undefined' && window.turnstile && typeof window.turnstile.getResponse === 'function') {
    return window.turnstile.getResponse() || '';
  }
  return '';
}

export async function loadApprovedComments(section, listEl, fetchImpl = fetch, doc = document) {
  const pageSlug = section?.dataset?.pageSlug;
  if (!pageSlug || !listEl) return;

  try {
    const response = await fetchImpl(`/api/comments?page=${encodeURIComponent(pageSlug)}`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Failed to load comments (${response.status})`);
    }
    const data = await response.json();
    renderCommentsList(listEl, data.comments || [], doc);
  } catch (_err) {
    listEl.textContent = '';
    const errMsg = doc.createElement('p');
    errMsg.className = 'text-body-secondary mb-0';
    errMsg.textContent = 'Comments are currently unavailable.';
    listEl.appendChild(errMsg);
  }
}

export function initRfcComments(doc = document, fetchImpl = fetch) {
  const section = doc.getElementById('rfc-comments-section');
  if (!section) return;

  const listEl = doc.getElementById('rfc-comments-list');
  const form = doc.getElementById('rfc-comment-form');
  const statusEl = doc.getElementById('rfc-comment-status');
  const submitBtn = doc.getElementById('rfc-comment-submit');

  loadApprovedComments(section, listEl, fetchImpl, doc);

  if (!form) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const pageSlug = section.dataset.pageSlug || '';
    const authorName = form.elements.author_name?.value?.trim() || '';
    const authorOrg = form.elements.author_org?.value?.trim() || '';
    const body = form.elements.body?.value?.trim() || '';
    const turnstileToken = readTurnstileToken(form);

    if (!authorName || !body) {
      showStatus(statusEl, 'warning', 'Please enter your name and comment.', doc);
      return;
    }

    if (!turnstileToken) {
      showStatus(statusEl, 'warning', 'Please complete the verification check before submitting.', doc);
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    showStatus(statusEl, 'info', 'Submitting your comment...', doc);

    try {
      const response = await fetchImpl('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          page_slug: pageSlug,
          author_name: authorName,
          author_org: authorOrg,
          body,
          turnstile_token: turnstileToken,
        }),
      });

      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        const message = payload.error || `Unable to submit comment (${response.status}).`;
        showStatus(statusEl, 'danger', message, doc);
        captureEvent('rfc_comment_submit_failed', {
          page_slug: pageSlug,
          reason: 'api_error',
          status: response.status,
        });
        logEvent('warn', 'rfc comment submission rejected', {
          page_slug: pageSlug,
          status: response.status,
        });
        resetTurnstile();
        return;
      }

      captureEvent('rfc_comment_submitted', { page_slug: pageSlug });
      logEvent('info', 'rfc comment submitted', { page_slug: pageSlug });
      form.reset();
      resetTurnstile();
      showStatus(
        statusEl,
        'success',
        'Thanks — your comment has been submitted for maintainer review.',
        doc
      );
    } catch (_err) {
      captureEvent('rfc_comment_submit_failed', {
        page_slug: pageSlug,
        reason: 'network_error',
      });
      logEvent('error', 'rfc comment submission network error', { page_slug: pageSlug });
      showStatus(
        statusEl,
        'danger',
        'Network error while submitting your comment. Please try again.',
        doc
      );
      resetTurnstile();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initRfcComments());
  } else {
    initRfcComments();
  }
}
