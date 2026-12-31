/**
 * MetricMint relay — minimalist Cloudflare Worker that receives compact
 * visit/click events from https://hisurei.github.io and forwards a formatted
 * report to Telegram (@MetricMint_Bot).
 *
 * Based on the minimalist approach of
 * https://github.com/jasonycw/cloudflare-telegram-bot-template
 *
 * Secrets (set with `wrangler secret put`, never stored in this repo):
 *   TELEGRAM_BOT_TOKEN  Telegram bot token
 *   TELEGRAM_CHAT_ID    destination chat id
 */

const ALLOWED_SITE_ORIGIN = "https://hisurei.github.io";
const MAX_BODY_BYTES = 4096;

/** Maximum accepted length of each client-supplied string field. */
const FIELD_LIMITS = {
  target: 160,
  href: 500,
  selector: 250,
  url: 700,
  referrer: 700,
  language: 40,
  screen: 40,
  device: 20,
};

const ALLOWED_FIELDS = new Set(["type", ...Object.keys(FIELD_LIMITS)]);

/** @param {string} origin */
function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (origin === ALLOWED_SITE_ORIGIN) return true;
  try {
    const parsed = new URL(origin);
    const localHost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && localHost;
  } catch {
    return false;
  }
}

/** @param {string} origin */
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/**
 * @param {unknown} body
 * @param {number} status
 * @param {Record<string, string>} headers
 */
function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

/** @param {string} value */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Strips control characters and trims a client or header value.
 * @param {unknown} value
 * @param {number} limit
 */
function cleanValue(value, limit) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, limit);
}

/**
 * @param {unknown} payload
 * @returns {{ ok: true, event: Record<string, string> } | { ok: false, error: string }}
 */
function validateEvent(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "body must be a JSON object" };
  }

  for (const key of Object.keys(payload)) {
    if (!ALLOWED_FIELDS.has(key)) {
      return { ok: false, error: `unexpected field: ${key}` };
    }
  }

  const source = /** @type {Record<string, unknown>} */ (payload);
  if (source.type !== "visit" && source.type !== "click") {
    return { ok: false, error: "type must be 'visit' or 'click'" };
  }

  /** @type {Record<string, string>} */
  const event = { type: source.type };
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = source[field];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      return { ok: false, error: `${field} must be a string` };
    }
    if (value.length > limit) {
      return { ok: false, error: `${field} is too long` };
    }
    event[field] = value;
  }

  return { ok: true, event };
}

/** @param {Date} date */
function formatUtc(date) {
  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/**
 * @param {Date} date
 * @param {string} timeZone
 */
function formatInTimeZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  /** @type {Record<string, string>} */
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

/**
 * Collects everything Cloudflare exposes about the request.
 * @param {Request} request
 */
function collectCloudflareData(request) {
  const cf = /** @type {Record<string, unknown>} */ (request.cf || {});
  /** @param {string} key */
  const text = (key) => {
    const value = cf[key];
    return typeof value === "string" || typeof value === "number" ? String(value) : "";
  };
  const headers = request.headers;
  return {
    ip: headers.get("CF-Connecting-IP") || "",
    country: headers.get("CF-IPCountry") || text("country"),
    city: text("city"),
    region: text("region"),
    regionCode: text("regionCode"),
    postalCode: text("postalCode"),
    timezone: text("timezone"),
    provider: text("asOrganization") || text("organization"),
    asn: text("asn"),
    colo: text("colo"),
    continent: text("continent"),
    userAgent: headers.get("User-Agent") || "",
    acceptLanguage: headers.get("Accept-Language") || "",
  };
}

/**
 * @param {Record<string, string>} event
 * @param {ReturnType<typeof collectCloudflareData>} cfData
 * @param {Date} now
 */
function buildMessage(event, cfData, now) {
  const type = event.type === "click" ? "click" : "visit";

  const target = cleanValue(event.target, FIELD_LIMITS.target);
  const href = cleanValue(event.href, FIELD_LIMITS.href);
  const selector = cleanValue(event.selector, FIELD_LIMITS.selector);
  const url = cleanValue(event.url, FIELD_LIMITS.url);
  const referrer = cleanValue(event.referrer, FIELD_LIMITS.referrer);
  const language = cleanValue(event.language, FIELD_LIMITS.language);
  const screen = cleanValue(event.screen, FIELD_LIMITS.screen);
  const device = cleanValue(event.device, FIELD_LIMITS.device);

  const ip = cleanValue(cfData.ip, 64);
  const country = cleanValue(cfData.country, 8);
  const city = cleanValue(cfData.city, 100);
  const region = cleanValue(cfData.region, 100);
  const postalCode = cleanValue(cfData.postalCode, 20);
  const timezone = cleanValue(cfData.timezone, 60);
  const provider = cleanValue(cfData.provider, 160);
  const asn = cleanValue(cfData.asn, 20);
  const colo = cleanValue(cfData.colo, 10);
  const userAgent = cleanValue(cfData.userAgent, 300);
  const acceptLanguage = cleanValue(cfData.acceptLanguage, 200);

  const geoParts = [country, city, region, postalCode].filter(Boolean);
  const geo = geoParts.length > 0 ? geoParts.map(escapeHtml).join(", ") : "—";

  const providerParts = [];
  if (provider) providerParts.push(provider);
  if (asn) providerParts.push(`AS${asn.replace(/^AS/i, "")}`);
  const providerLine = providerParts.length > 0 ? escapeHtml(providerParts.join(" · ")) : "—";

  const dash = "—";
  const lines = [];

  if (type === "visit") {
    lines.push("🟢 <b>Визит на сайт</b>");
    lines.push("");
  } else {
    lines.push("🖱 <b>Клик по элементу</b>");
    lines.push("");
    lines.push(`🎯 <b>Цель:</b> ${target ? escapeHtml(target) : dash}`);
    lines.push(`🔗 <b>Ссылка:</b> <code>${href ? escapeHtml(href) : dash}</code>`);
    lines.push(`🧩 <b>Селектор:</b> <code>${selector ? escapeHtml(selector) : dash}</code>`);
  }

  lines.push(`🌐 <b>Страница:</b> <code>${url ? escapeHtml(url) : dash}</code>`);
  lines.push(`↩️ <b>Источник:</b> ${referrer ? escapeHtml(referrer) : "Direct"}`);
  lines.push(`📱 <b>Устройство:</b> ${device ? escapeHtml(device) : dash} · ${screen ? escapeHtml(screen) : dash}`);
  lines.push(`🗣 <b>Язык:</b> ${language ? escapeHtml(language) : dash}`);
  lines.push("");
  lines.push(`🌍 <b>Гео:</b> ${geo}`);
  lines.push(`🏢 <b>Провайдер:</b> ${providerLine}`);
  lines.push(`🕰 <b>Часовой пояс:</b> ${timezone ? escapeHtml(timezone) : dash}`);
  lines.push(`🕒 <b>UTC:</b> ${formatUtc(now)}`);
  lines.push(`🕒 <b>МСК:</b> ${formatInTimeZone(now, "Europe/Moscow")} MSK`);
  lines.push(`📡 <b>IP:</b> <code>${ip ? escapeHtml(ip) : dash}</code>`);
  lines.push(`🖥 <b>User-Agent:</b> <code>${userAgent ? escapeHtml(userAgent) : dash}</code>`);
  lines.push(`🗺 <b>Accept-Language:</b> <code>${acceptLanguage ? escapeHtml(acceptLanguage) : dash}</code>`);
  lines.push(`📍 <b>Edge PoP:</b> ${colo ? escapeHtml(colo) : dash}`);

  let message = lines.join("\n");
  if (message.length > 4096) message = message.slice(0, 4090) + "…";
  return message;
}

/**
 * @param {string} message
 * @param {string} token
 */
function redact(message, token) {
  return token ? message.split(token).join("[redacted]") : message;
}

/**
 * Sends one HTML-formatted message to Telegram. Never logs the bot token.
 * @param {Record<string, unknown>} env
 * @param {string} message
 */
async function sendTelegramMessage(env, message) {
  const token = typeof env.TELEGRAM_BOT_TOKEN === "string" ? env.TELEGRAM_BOT_TOKEN.trim() : "";
  const chatId = typeof env.TELEGRAM_CHAT_ID === "string" ? env.TELEGRAM_CHAT_ID.trim() : "";
  if (!token || !chatId) {
    console.error("Telegram secrets are not configured");
    return false;
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });

    /** @type {any} */
    let data = null;
    try {
      data = await response.json();
    } catch {
      // Non-JSON response; handled below.
    }

    if (!response.ok || !data || data.ok !== true) {
      const description =
        data && typeof data.description === "string" ? data.description : `HTTP ${response.status}`;
      console.error("Telegram sendMessage failed:", redact(description, token));
      return false;
    }
    return true;
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    console.error("Telegram request failed:", redact(messageText, token));
    return false;
  }
}

export default {
  /**
   * @param {Request} request
   * @param {Record<string, unknown>} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const originAllowed = isAllowedOrigin(origin);

    if (url.pathname === "/" || url.pathname === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      return jsonResponse({ ok: true, service: "metricmint-relay" }, 200, {});
    }

    if (url.pathname !== "/event") {
      return new Response("Not found", { status: 404 });
    }

    if (request.method === "OPTIONS") {
      if (!originAllowed) return new Response("Forbidden", { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST, OPTIONS" } });
    }

    if (!originAllowed) {
      return new Response("Forbidden", { status: 403 });
    }
    const headers = corsHeaders(origin);

    const contentType = request.headers.get("Content-Type") || "";
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return jsonResponse({ ok: false, error: "Content-Type must be application/json" }, 415, headers);
    }

    const declaredLength = Number(request.headers.get("Content-Length") || "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: "payload too large" }, 413, headers);
    }

    let rawBody;
    try {
      rawBody = await request.text();
    } catch {
      return jsonResponse({ ok: false, error: "unreadable body" }, 400, headers);
    }
    if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: "payload too large" }, 413, headers);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ ok: false, error: "invalid JSON" }, 400, headers);
    }

    const validation = validateEvent(payload);
    if (!validation.ok) {
      return jsonResponse({ ok: false, error: validation.error }, 400, headers);
    }

    if (
      typeof env.TELEGRAM_BOT_TOKEN !== "string" ||
      env.TELEGRAM_BOT_TOKEN.length === 0 ||
      typeof env.TELEGRAM_CHAT_ID !== "string" ||
      env.TELEGRAM_CHAT_ID.length === 0
    ) {
      console.error("Telegram secrets are not configured");
      return jsonResponse({ ok: false, error: "server misconfigured" }, 500, headers);
    }

    const cfData = collectCloudflareData(request);
    const message = buildMessage(validation.event, cfData, new Date());
    const delivered = await sendTelegramMessage(env, message);
    if (!delivered) {
      return jsonResponse({ ok: false, error: "delivery failed" }, 502, headers);
    }

    return jsonResponse({ ok: true }, 200, headers);
  },
};
