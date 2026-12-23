/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * e3-api-server: HTTP server exposing e3-core operations
 *
 * Provides a REST API with BEAST2 serialization for remote access to e3 repositories.
 * Stateless design - clients poll /status endpoint to track execution progress.
 */

export {
  createServer, type ServerConfig, type Server, type DataflowRunnerFactory, type DataflowRunnerLease, type DataflowRunnerContext,
} from './server.js';
export { ApiTypes } from './types.js';

// How `ServerConfig.budget` settings resolve, for an embedder that checks them
// before it starts a server
export { resolveBudget, type BudgetSettings } from '@elaraai/e3-core';

// `ServerConfig.calls`, and how the CLI's flags resolve to it
export { resolveCallLimits, type CallLimits, type CallLimitSettings } from './call-limits.js';

// Export handlers for Lambda reuse
export * from './handlers/index.js';

// The route factories, which another host mounts with seams of its own
export * from './routes/index.js';

// Export auth middleware
export { createAuthMiddleware, type AuthConfig, type Identity } from './middleware/auth.js';

// The answer to a request auth refuses, as the middleware gives it: what
// another host's auth answers with
export { sendUnauthorized, type UnauthorizedReason } from './unauthorized.js';

// A key pair and the tokens it signs, as the built-in OIDC provider issues
// them: what a host or a test signs its callers' tokens with
export { generateKeyPair, signJwt, type KeyPair, type JwtPayload } from './auth/keys.js';

// The gate every request to one repository passes
export { createRepositoryGate, createSingleRepositoryGate, type RepositoryGateOptions } from './middleware/repository.js';

// Export BEAST2 helpers for custom integrations
export { sendSuccess, sendError, sendSuccessWithStatus, decodeBeast2, decodeBody } from './beast2.js';

// Conditional answers: the tag a status is answered by, the headers an answer
// carries it in, and the 304 that answers a poll which holds it
export { conditionalHeaders, etagOf, etagMatches, sendNotModified, workspaceStatusTag } from './conditional.js';

// Errors, answered as every route answers them: what a host's own routes
// answer with, so they answer as upstream's do
export {
  errorToVariant, errorToHttpStatus, sendJsonError, sendUpgradePending, sendRouteError, isRequestRefusal, e3ErrorHandler,
} from './errors.js';
