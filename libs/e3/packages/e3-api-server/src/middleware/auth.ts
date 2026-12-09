/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import * as fs from 'node:fs/promises';
import * as crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { KeyPair } from '../auth/keys.js';
import type { Identity } from '../identity.js';

// What the middleware sets on a request's context: declared apart from auth,
// which needs Node, so the routes that read it run anywhere.
export type { Identity } from '../identity.js';

/**
 * JWT authentication configuration.
 *
 * Supports three modes:
 * 1. publicKeyPath - Load key from PEM file
 * 2. jwksUrl - Fetch keys from JWKS endpoint (for Cognito/external providers)
 * 3. _internalKeys - Use provided KeyPair directly (for built-in OIDC provider)
 */
export interface AuthConfig {
  /** Path to public key file (PEM format) for RS256 signature verification */
  publicKeyPath?: string;
  /** URL to JWKS endpoint for fetching public keys */
  jwksUrl?: string;
  /** Expected issuer claim (iss) */
  issuer: string;
  /** Expected audience claim (aud) */
  audience: string;
  /** Internal: direct KeyPair for built-in OIDC provider (avoids self-fetch) */
  _internalKeys?: KeyPair;
}

/**
 * JWT payload claims.
 */
interface JwtPayload {
  /** Subject - typically user ID */
  sub?: string;
  /** User email */
  email?: string;
  /** User roles */
  roles?: string[];
  /** Issuer */
  iss?: string;
  /** Audience */
  aud?: string;
  /** Expiration time (Unix timestamp) */
  exp?: number;
  /** Not before time (Unix timestamp) */
  nbf?: number;
  /** Issued at time (Unix timestamp) */
  iat?: number;
  /** Token type, as the built-in provider names it (`access` or `refresh`) */
  token_type?: string;
}

/**
 * JWKS key entry.
 */
interface JwksKey {
  kid: string;
  kty: string;
  alg: string;
  use?: string;
  n: string;
  e: string;
}

/**
 * JWKS response structure.
 */
interface JwksResponse {
  keys: JwksKey[];
}

/**
 * Cached JWKS keys.
 */
interface JwksCache {
  keys: Map<string, crypto.KeyObject>;
  fetchedAt: number;
}

// Cache JWKS for 5 minutes
const JWKS_CACHE_TTL = 5 * 60 * 1000;

// A token naming a key the cache does not hold fetches the key set again at
// most once in this long; meanwhile such a token is refused from the cache
const JWKS_REFETCH_INTERVAL = 30 * 1000;

/**
 * Fetch a JWKS endpoint's RS256 keys.
 *
 * @param jwksUrl - The endpoint
 * @returns The keys by their `kid`, and when they were fetched
 * @throws Error when the endpoint does not answer 200
 */
async function fetchJwks(jwksUrl: string): Promise<JwksCache> {
  const response = await fetch(jwksUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch JWKS: ${response.status}`);
  }
  const jwks = await response.json() as JwksResponse;

  // Parse keys
  const keys = new Map<string, crypto.KeyObject>();
  for (const key of jwks.keys) {
    if (key.kty === 'RSA' && key.alg === 'RS256') {
      const publicKey = crypto.createPublicKey({
        key: {
          kty: key.kty,
          n: key.n,
          e: key.e,
        },
        format: 'jwk',
      });
      keys.set(key.kid, publicKey);
    }
  }

  return { keys, fetchedAt: Date.now() };
}

/**
 * The key a token names in a key set: the one of its `kid`, or the first when
 * it names none.
 */
function keyFor(keys: Map<string, crypto.KeyObject>, kid: string | undefined): crypto.KeyObject | undefined {
  return kid ? keys.get(kid) : keys.values().next().value;
}

/**
 * The answer to a request the middleware refuses: 401, naming nothing of why
 * beyond the `WWW-Authenticate` challenge (RFC 6750).
 *
 * @param challenge - The challenge: `Bearer` when the request carries no
 *   token, `Bearer error="invalid_token"` when its token is refused
 */
function unauthorized(challenge: string): Response {
  return new Response('Unauthorized', { status: 401, headers: { 'WWW-Authenticate': challenge } });
}

/**
 * Create JWT authentication middleware.
 *
 * The middleware:
 * 1. Extracts Bearer token from Authorization header
 * 2. Verifies RS256 signature using the configured public key
 * 3. Validates exp (required), nbf, iss, and aud claims, and refuses a refresh
 *    token (`token_type: 'refresh'`)
 * 4. Sets identity on Hono context (accessible via c.get('identity'))
 *
 * Every request it refuses is answered `401` with the body `Unauthorized` and
 * a `WWW-Authenticate` challenge: `Bearer` when it carries no token, `Bearer
 * error="invalid_token"` when its token is refused.
 *
 * @param config - Authentication configuration
 * @returns Hono middleware handler
 *
 * @remarks
 * With `jwksUrl`, the key set is cached for five minutes. A token naming a key
 * the cache does not hold fetches the set again at most once every 30
 * seconds; between those fetches such a token is refused from the cache.
 */
export async function createAuthMiddleware(config: AuthConfig): Promise<MiddlewareHandler> {
  // Determine key source
  let getPublicKey: (kid?: string) => Promise<crypto.KeyObject>;

  if (config._internalKeys) {
    // Use provided KeyPair directly (built-in OIDC provider)
    const keys = config._internalKeys;
    getPublicKey = () => Promise.resolve(keys.publicKey);
  } else if (config.publicKeyPath) {
    // Load public key from file at startup
    const publicKeyPem = await fs.readFile(config.publicKeyPath, 'utf8');
    const publicKey = crypto.createPublicKey(publicKeyPem);
    getPublicKey = () => Promise.resolve(publicKey);
  } else if (config.jwksUrl) {
    // Fetch keys from JWKS endpoint
    const jwksUrl = config.jwksUrl;
    let cache: JwksCache | null = null;
    // When the key set was last asked for, whether or not the fetch succeeded,
    // and the fetch in flight, which every request that needs it shares
    let lastFetchAt = -Infinity;
    let inflight: Promise<JwksCache> | null = null;

    getPublicKey = async (kid?: string) => {
      // Check cache
      const held = cache === null ? undefined : keyFor(cache.keys, kid);
      if (held !== undefined && cache !== null && Date.now() - cache.fetchedAt < JWKS_CACHE_TTL) {
        return held;
      }

      if (inflight === null) {
        // A key the cache does not hold is fetched for at most once every
        // JWKS_REFETCH_INTERVAL: between fetches the cache answers
        if (held === undefined && Date.now() - lastFetchAt < JWKS_REFETCH_INTERVAL) {
          throw new Error(`Key not found: ${kid ?? 'no keys available'}`);
        }
        lastFetchAt = Date.now();
        inflight = fetchJwks(jwksUrl).finally(() => {
          inflight = null;
        });
      }
      cache = await inflight;

      const key = keyFor(cache.keys, kid);
      if (key === undefined) {
        throw new Error(`Key not found: ${kid ?? 'no keys available'}`);
      }
      return key;
    };
  } else {
    throw new Error('AuthConfig must specify publicKeyPath, jwksUrl, or _internalKeys');
  }

  return async (c, next) => {
    const authHeader = c.req.header('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return unauthorized('Bearer');
    }

    const token = authHeader.slice(7);
    let identity: Identity;
    try {
      // Extract kid from token header
      const headerB64 = token.split('.')[0];
      const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString()) as { kid?: string };

      const publicKey = await getPublicKey(header.kid);
      const payload = verifyJwt(token, publicKey, config.issuer, config.audience);

      identity = {
        sub: payload.sub ?? 'unknown',
        email: payload.email,
        roles: payload.roles ?? [],
      };
    } catch {
      // Why a token is refused is not told to whoever sent it
      return unauthorized('Bearer error="invalid_token"');
    }

    // Set identity on context for handlers
    c.set('identity', identity);
    await next();
  };
}

/**
 * Verify JWT token and return payload.
 *
 * @param token - Raw JWT string
 * @param publicKey - RSA public key for signature verification
 * @param expectedIssuer - Expected iss claim
 * @param expectedAudience - Expected aud claim
 * @returns Decoded JWT payload
 * @throws Error if verification fails: a token without a numeric `exp`, or
 *   one whose `token_type` is `refresh`, among them. The message is for the
 *   server alone; the middleware answers none of it.
 */
function verifyJwt(
  token: string,
  publicKey: crypto.KeyObject,
  expectedIssuer: string,
  expectedAudience: string
): JwtPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT: expected 3 parts');
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  // Decode header and verify algorithm
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString()) as { alg?: string };
  if (header.alg !== 'RS256') {
    throw new Error(`Unsupported algorithm: ${header.alg}`);
  }

  // Verify signature
  const verify = crypto.createVerify('RSA-SHA256');
  verify.update(`${headerB64}.${payloadB64}`);
  const signature = Buffer.from(signatureB64, 'base64url');
  if (!verify.verify(publicKey, signature)) {
    throw new Error('Invalid signature');
  }

  // Decode payload
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString()) as JwtPayload;

  // Verify time-based claims: a token without an expiry is refused
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('Token has no expiry');
  }
  if (payload.exp < now) {
    throw new Error('Token expired');
  }
  if (payload.nbf !== undefined && payload.nbf > now) {
    throw new Error('Token not yet valid');
  }

  // A refresh token is exchanged for an access token at the token endpoint,
  // never presented as one
  if (payload.token_type === 'refresh') {
    throw new Error('Refresh token presented as an access token');
  }

  // Verify issuer
  if (payload.iss !== expectedIssuer) {
    throw new Error(`Invalid issuer: expected ${expectedIssuer}, got ${payload.iss}`);
  }

  // Verify audience
  if (payload.aud !== expectedAudience) {
    throw new Error(`Invalid audience: expected ${expectedAudience}, got ${payload.aud}`);
  }

  return payload;
}
