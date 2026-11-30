const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeValue(val, depth = 0) {
  if (depth > 12 || val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeValue(item, depth + 1));
  }
  const clean = {};
  for (const [key, v] of Object.entries(val)) {
    if (FORBIDDEN_KEYS.has(key) || key.startsWith("$") || key.includes(".")) {
      continue;
    }
    clean[key] = sanitizeValue(v, depth + 1);
  }
  return clean;
}

export function sanitizeInput(req, res, next) {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeValue(req.body);
  }
  if (req.query && typeof req.query === "object") {
    const cleanedQuery = sanitizeValue(req.query);
    for (const key of Object.keys(req.query)) {
      delete req.query[key];
    }
    Object.assign(req.query, cleanedQuery);
  }
  if (req.params && typeof req.params === "object") {
    for (const [k, v] of Object.entries(req.params)) {
      if (typeof v === "string" && (v.includes("$") || v.includes("\0"))) {
        return res.status(400).json({ success: false, message: "Tham số không hợp lệ" });
      }
    }
  }
  next();
}

export function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  if (process.env.NODE_ENV === "production" || req.secure) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 100,
  message = "Quá nhiều yêu cầu, vui lòng thử lại sau",
  keyPrefix = "rl",
} = {}) {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of hits.entries()) {
      if (entry.resetAt <= now) hits.delete(k);
    }
  }, Math.min(windowMs, 5 * 60 * 1000));
  if (typeof cleanup.unref === "function") cleanup.unref();

  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(remaining));

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      return res.status(429).json({ success: false, message });
    }
    next();
  };
}

export const apiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  keyPrefix: "api",
  message: "Bạn gửi quá nhiều yêu cầu, vui lòng đợi một lát",
});

export const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyPrefix: "auth",
  message: "Quá nhiều yêu cầu xác thực, vui lòng thử lại sau 15 phút",
});

export const holdLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  keyPrefix: "hold",
  message: "Bạn thao tác giữ ghế quá nhanh, vui lòng thử lại sau ít phút",
});

export const supportLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyPrefix: "support",
  message: "Bạn đã gửi quá nhiều yêu cầu hỗ trợ, vui lòng thử lại sau",
});
