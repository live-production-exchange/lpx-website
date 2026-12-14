import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyGitHubWebhookSignature,
  createGitHubAppJwt,
  getInstallationToken,
  createModerationIssue,
  postIssueComment,
  closeIssue,
  deleteIssue,
} from '../worker/github.js';

async function signHmacSha256(body, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  const hex = Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
  return `sha256=${hex}`;
}

function arrayBufferToPem(buffer, label) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`;
}

function base64UrlToUint8Array(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

test('verifyGitHubWebhookSignature returns true for valid sha256 signature', async () => {
  const rawBody = JSON.stringify({ action: 'labeled', label: { name: 'approved' } });
  const secret = 'whsec_test_secret_123';
  const sig = await signHmacSha256(rawBody, secret);

  assert.equal(await verifyGitHubWebhookSignature(rawBody, sig, secret), true);
});

test('verifyGitHubWebhookSignature rejects missing, malformed, or tampered signatures (Review Focus #4)', async () => {
  const rawBody = JSON.stringify({ action: 'labeled' });
  const secret = 'whsec_test_secret_123';
  const validSig = await signHmacSha256(rawBody, secret);

  assert.equal(await verifyGitHubWebhookSignature(rawBody, '', secret), false);
  assert.equal(await verifyGitHubWebhookSignature(rawBody, null, secret), false);
  assert.equal(await verifyGitHubWebhookSignature(rawBody, undefined, secret), false);
  assert.equal(await verifyGitHubWebhookSignature(rawBody, 'sha1=deadbeef', secret), false);
  assert.equal(await verifyGitHubWebhookSignature(rawBody, 'sha256=notvalidhex', secret), false);
  assert.equal(await verifyGitHubWebhookSignature(rawBody, validSig, 'wrong-secret'), false);

  // Tamper one hex character in the valid signature
  const lastChar = validSig.slice(-1);
  const flipped = lastChar === '0' ? '1' : '0';
  const tamperedSig = validSig.slice(0, -1) + flipped;
  assert.equal(await verifyGitHubWebhookSignature(rawBody, tamperedSig, secret), false);
  assert.equal(await verifyGitHubWebhookSignature(`${rawBody} `, validSig, secret), false);
});

test('createGitHubAppJwt produces a valid 3-part RS256 JWT verifiable with public key', async () => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );

  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const pem = arrayBufferToPem(pkcs8, 'PRIVATE KEY');

  const jwt = await createGitHubAppJwt('123456', pem);
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);

  const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[1])));

  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  assert.equal(payload.iss, '123456');
  assert.ok(typeof payload.iat === 'number');
  assert.ok(typeof payload.exp === 'number');
  assert.ok(payload.exp > payload.iat);
  assert.ok(payload.exp - payload.iat <= 600);

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToUint8Array(parts[2]);
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    keyPair.publicKey,
    signature,
    signingInput
  );
  assert.equal(verified, true);
});

test('getInstallationToken exchanges JWT for installation access token', async () => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const pem = arrayBufferToPem(pkcs8, 'PRIVATE KEY');

  let capturedUrl;
  let capturedInit;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(JSON.stringify({ token: 'ghs_test_token_abc' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const env = {
    GITHUB_APP_ID: '999',
    GITHUB_APP_PRIVATE_KEY: pem,
    GITHUB_INSTALLATION_ID: '555666',
  };

  const token = await getInstallationToken(env, mockFetch);
  assert.equal(token, 'ghs_test_token_abc');
  assert.equal(capturedUrl, 'https://api.github.com/app/installations/555666/access_tokens');
  assert.equal(capturedInit.method, 'POST');
  assert.match(capturedInit.headers.Authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
  assert.equal(capturedInit.headers.Accept, 'application/vnd.github+json');
  assert.equal(capturedInit.headers['User-Agent'], 'lpx-bot-worker');
});

test('createModerationIssue, postIssueComment, and closeIssue call live-production-exchange/lpx-tasks', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/issues')) {
      return new Response(JSON.stringify({ number: 77, html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/77' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/comments')) {
      return new Response(JSON.stringify({ id: 888, html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/16#issuecomment-888' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ state: 'closed' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const env = {};
  const issue = await createModerationIssue(
    env,
    'ghs_tok',
    {
      title: '[Pending Comment] /2.0/subscriptions/: Alice',
      body: 'Comment body',
      labels: ['pending-comment'],
    },
    mockFetch
  );
  assert.deepEqual(issue, {
    number: 77,
    html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/77',
  });
  assert.equal(calls[0].url, 'https://api.github.com/repos/live-production-exchange/lpx-tasks/issues');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].body.labels, ['pending-comment']);

  const comment = await postIssueComment(env, 'ghs_tok', 16, 'Hello RFC', mockFetch);
  assert.deepEqual(comment, {
    id: 888,
    html_url: 'https://github.com/live-production-exchange/lpx-tasks/issues/16#issuecomment-888',
  });
  assert.equal(calls[1].url, 'https://api.github.com/repos/live-production-exchange/lpx-tasks/issues/16/comments');
  assert.equal(calls[1].init.method, 'POST');
  assert.deepEqual(calls[1].body, { body: 'Hello RFC' });

  await closeIssue(env, 'ghs_tok', 77, mockFetch);
  assert.equal(calls[2].url, 'https://api.github.com/repos/live-production-exchange/lpx-tasks/issues/77');
  assert.equal(calls[2].init.method, 'PATCH');
  assert.deepEqual(calls[2].body, { state: 'closed' });
});

test('deleteIssue calls GitHub GraphQL deleteIssue mutation and throws on GraphQL errors', async () => {
  const calls = [];
  const okFetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ data: { deleteIssue: { clientMutationId: null } } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  await deleteIssue({}, 'ghs_tok', 'I_kwDO123', okFetch);
  assert.equal(calls[0].url, 'https://api.github.com/graphql');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].body.variables, { issueId: 'I_kwDO123' });
  assert.match(calls[0].body.query, /deleteIssue/);

  const errFetch = async () =>
    new Response(JSON.stringify({ errors: [{ message: 'Resource not accessible by integration' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  await assert.rejects(
    () => deleteIssue({}, 'ghs_tok', 'I_kwDO123', errFetch),
    /Resource not accessible by integration/
  );
});
