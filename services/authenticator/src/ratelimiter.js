import { rateLimit } from 'express-rate-limit';

// One shared limiter across all credential endpoints (sign in/up, password
// reset, OTP), counting per client IP. The gateway forwards the client IP
// in X-Forwarded-For (`xfwd`), trusted here via `trust proxy`.
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});
