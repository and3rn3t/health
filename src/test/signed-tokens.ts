/** Tokens signed by a sign-in service that exists only in the tests. */

export const ISSUER = 'https://sign-in.test/';

/** The Worker settings that make it trust these tokens. */
export const SIGN_IN_ENV = {
  API_ISS: ISSUER,
  API_JWKS_URL: 'https://sign-in.test/jwks.json',
};

export interface TestSignIn {
  tokenFor: (sub: string) => Promise<string>;
  /** Answers the request for the public keys; use it in place of `fetch`. */
  fetchKeys: () => Promise<Response>;
}

export const base64url = (data: string | ArrayBuffer): string => {
  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

export async function createTestSignIn(): Promise<TestSignIn> {
  const keys = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);

  return {
    fetchKeys: async () => Response.json({ keys: [{ ...jwk, kid: 'test' }] }),
    tokenFor: async (sub) => {
      const head = base64url(JSON.stringify({ alg: 'RS256', kid: 'test' }));
      const exp = Math.floor(Date.now() / 1000) + 600;
      const claims = base64url(JSON.stringify({ sub, iss: ISSUER, exp }));
      const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        keys.privateKey,
        new TextEncoder().encode(`${head}.${claims}`)
      );
      return `${head}.${claims}.${base64url(signature)}`;
    },
  };
}
