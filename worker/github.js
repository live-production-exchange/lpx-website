const DEFAULT_GITHUB_REPO = 'live-production-exchange/lpx-tasks';
const GITHUB_API_BASE = 'https://api.github.com';
const USER_AGENT = 'lpx-bot-worker';
const textEncoder = new TextEncoder();

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeJsonBase64Url(obj) {
  return toBase64Url(textEncoder.encode(JSON.stringify(obj)));
}

function decodePkcs8Pem(privateKeyPem) {
  const normalized = privateKeyPem.replace(/\\n/g, '\n');
  const body = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');

  if (!body) {
    throw new Error('Invalid PKCS#8 private key PEM');
  }

  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function getTargetRepo(env) {
  return env?.GITHUB_REPO || DEFAULT_GITHUB_REPO;
}

async function githubRequest(url, { method, token, body }, fetchImpl) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const init = { method, headers };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const response = await fetchImpl(url, init);
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`GitHub API ${method} ${url} failed (${response.status}): ${errorText}`);
  }

  return response.json();
}

/**
 * Verify a GitHub webhook X-Hub-Signature-256 header using constant-time HMAC-SHA256 comparison.
 *
 * @param {string | ArrayBuffer | Uint8Array} rawBody
 * @param {string | null | undefined} signatureHeader
 * @param {string | null | undefined} secret
 * @returns {Promise<boolean>}
 */
export async function verifyGitHubWebhookSignature(rawBody, signatureHeader, secret) {
  if (
    rawBody === null ||
    rawBody === undefined ||
    typeof secret !== 'string' ||
    !secret ||
    typeof signatureHeader !== 'string' ||
    !signatureHeader.startsWith('sha256=')
  ) {
    return false;
  }

  const hex = signatureHeader.slice('sha256='.length);
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    return false;
  }

  const providedBytes = hexToBytes(hex);
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const payloadBytes = typeof rawBody === 'string' ? textEncoder.encode(rawBody) : rawBody;
  const expectedBuffer = await crypto.subtle.sign('HMAC', key, payloadBytes);
  const expectedBytes = new Uint8Array(expectedBuffer);

  if (providedBytes.length !== expectedBytes.length) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < expectedBytes.length; i += 1) {
    diff |= providedBytes[i] ^ expectedBytes[i];
  }
  return diff === 0;
}

/**
 * Create a short-lived RS256 JWT for authenticating as a GitHub App.
 *
 * @param {string | number} appId
 * @param {string} privateKeyPem PKCS#8 PEM-encoded RSA private key
 * @returns {Promise<string>}
 */
export async function createGitHubAppJwt(appId, privateKeyPem) {
  if (!appId || typeof privateKeyPem !== 'string' || !privateKeyPem.trim()) {
    throw new Error('appId and privateKeyPem are required to create a GitHub App JWT');
  }

  const keyBytes = decodePkcs8Pem(privateKeyPem);
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const now = Math.floor(Date.now() / 1000);
  const encodedHeader = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT' });
  const encodedPayload = encodeJsonBase64Url({
    iat: now - 60,
    exp: now + 9 * 60,
    iss: String(appId),
  });
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signingKey,
    textEncoder.encode(signingInput)
  );
  const encodedSignature = toBase64Url(new Uint8Array(signatureBuffer));
  return `${signingInput}.${encodedSignature}`;
}

/**
 * Exchange a GitHub App JWT for an installation access token.
 *
 * @param {object} env
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<string>}
 */
export async function getInstallationToken(env, fetchImpl = fetch) {
  if (!env?.GITHUB_INSTALLATION_ID) {
    throw new Error('GITHUB_INSTALLATION_ID is required');
  }

  const jwt = await createGitHubAppJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
  const url = `${GITHUB_API_BASE}/app/installations/${env.GITHUB_INSTALLATION_ID}/access_tokens`;
  const data = await githubRequest(url, { method: 'POST', token: jwt }, fetchImpl);

  if (!data?.token) {
    throw new Error('GitHub installation token response did not include a token');
  }
  return data.token;
}

function buildModerationIssuePayload(payload) {
  if (payload?.title) {
    return {
      title: payload.title,
      body: payload.body ?? '',
      labels: payload.labels ?? ['pending-comment'],
    };
  }

  const orgLine = payload.author_org ? `**Organisation:** ${payload.author_org}\n` : '';
  const quotedBody = String(payload.body ?? '')
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

  return {
    title: `[Pending Comment] ${payload.page_slug}: ${payload.author_name}`,
    body: [
      `**Target RFC Issue:** #${payload.target_issue_number}`,
      `**Page:** \`${payload.page_slug}\``,
      `**Author:** ${payload.author_name}`,
      orgLine.trimEnd(),
      payload.comment_id !== undefined ? `**Comment ID:** ${payload.comment_id}` : '',
      '',
      quotedBody,
      '',
      `Add the \`approved\` label or comment \`approved\` to publish to #${payload.target_issue_number} and the website, or close this issue to reject.`,
    ]
      .filter((line, index, arr) => !(line === '' && arr[index - 1] === ''))
      .join('\n'),
    labels: ['pending-comment'],
  };
}

/**
 * Create a pending-comment moderation issue in live-production-exchange/lpx-tasks.
 *
 * @param {object} env
 * @param {string} token
 * @param {object} payload
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ number: number, html_url: string }>}
 */
export async function createModerationIssue(env, token, payload, fetchImpl = fetch) {
  const repo = getTargetRepo(env);
  const url = `${GITHUB_API_BASE}/repos/${repo}/issues`;
  const issuePayload = buildModerationIssuePayload(payload);
  const data = await githubRequest(
    url,
    { method: 'POST', token, body: issuePayload },
    fetchImpl
  );
  return { number: data.number, html_url: data.html_url };
}

/**
 * Post a comment to an issue in live-production-exchange/lpx-tasks.
 *
 * @param {object} env
 * @param {string} token
 * @param {number} issueNumber
 * @param {string} body
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ id: number, html_url: string }>}
 */
export async function postIssueComment(env, token, issueNumber, body, fetchImpl = fetch) {
  const repo = getTargetRepo(env);
  const url = `${GITHUB_API_BASE}/repos/${repo}/issues/${issueNumber}/comments`;
  const data = await githubRequest(url, { method: 'POST', token, body: { body } }, fetchImpl);
  return { id: data.id, html_url: data.html_url };
}

/**
 * Close an issue in live-production-exchange/lpx-tasks.
 *
 * @param {object} env
 * @param {string} token
 * @param {number} issueNumber
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<void>}
 */
export async function closeIssue(env, token, issueNumber, fetchImpl = fetch) {
  const repo = getTargetRepo(env);
  const url = `${GITHUB_API_BASE}/repos/${repo}/issues/${issueNumber}`;
  await githubRequest(url, { method: 'PATCH', token, body: { state: 'closed' } }, fetchImpl);
}

/**
 * Permanently delete an issue via GitHub GraphQL API.
 *
 * @param {object} env
 * @param {string} token
 * @param {string} issueNodeId
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<void>}
 */
export async function deleteIssue(env, token, issueNodeId, fetchImpl = fetch) {
  if (!issueNodeId) {
    throw new Error('issueNodeId is required to delete an issue');
  }
  const url = `${GITHUB_API_BASE}/graphql`;
  const data = await githubRequest(
    url,
    {
      method: 'POST',
      token,
      body: {
        query: 'mutation($issueId: ID!) { deleteIssue(input: { issueId: $issueId }) { clientMutationId } }',
        variables: { issueId: issueNodeId },
      },
    },
    fetchImpl
  );
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    throw new Error(`GitHub GraphQL deleteIssue failed: ${data.errors.map((e) => e.message).join('; ')}`);
  }
}
