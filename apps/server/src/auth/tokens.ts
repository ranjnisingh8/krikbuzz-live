import { jwtVerify, SignJWT } from 'jose';

export interface Tokens {
  issue(userId: string): Promise<string>;
  /** Returns the user ID, or undefined if the token is invalid or expired. */
  verify(token: string): Promise<string | undefined>;
}

export function createTokens(secret: string, lifetime = '24h'): Tokens {
  const key = new TextEncoder().encode(secret);
  return {
    issue: (userId) =>
      new SignJWT()
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userId)
        .setIssuedAt()
        .setExpirationTime(lifetime)
        .sign(key),
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: ['HS256'],
          requiredClaims: ['sub', 'exp'],
        });
        return payload.sub;
      } catch {
        return undefined;
      }
    },
  };
}
