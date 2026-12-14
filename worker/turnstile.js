const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Verify a Cloudflare Turnstile response token against the siteverify API.
 *
 * @param {string} token
 * @param {string} secretKey
 * @param {string | undefined} remoteIp
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<boolean>}
 */
export async function verifyTurnstileToken(token, secretKey, remoteIp, fetchImpl = fetch) {
  if (typeof token !== 'string' || !token.trim() || typeof secretKey !== 'string' || !secretKey) {
    return false;
  }

  const form = new URLSearchParams({
    secret: secretKey,
    response: token.trim(),
  });
  if (typeof remoteIp === 'string' && remoteIp.trim()) {
    form.set('remoteip', remoteIp.trim());
  }

  const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  if (!response.ok) {
    return false;
  }

  const data = await response.json();
  return data?.success === true;
}
