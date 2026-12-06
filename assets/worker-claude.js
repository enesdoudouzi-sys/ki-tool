/**
 * Cloudflare Worker — Anthropic Claude Proxy für ki-tool
 * Env var: ANTHROPIC_API_KEY
 *
 * Deploy: Cloudflare Dashboard → Workers → Code ersetzen
 */

const ANTHROPIC_API = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-haiku-5-5";
const ALLOWED_ORIGIN = "https://enesdoudouzi-sys.github.io";
const MAX_BODY_BYTES = 32_000;
const MAX_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 12_000;
const MAX_SYSTEM_CHARS = 4_000;

export default {
  async fetch(request, env) {
    // CORS is not authentication, but reject cross-origin browser callers too.
    const origin = request.headers.get("Origin");
    if (origin && origin !== ALLOWED_ORIGIN) {
      return jsonError("Origin nicht erlaubt", 403);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(ALLOWED_ORIGIN) });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      return jsonError("Anfrage zu groß", 413);
    }

    let raw;
    try {
      raw = await request.text();
    } catch {
      return jsonError("Ungültige Anfrage", 400);
    }
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return jsonError("Anfrage zu groß", 413);
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonError("Ungültige Anfrage", 400);
    }

    const messages = body?.messages;
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
      return jsonError("Ungültige Anzahl Nachrichten", 400);
    }

    let system;
    let chatMessages = messages;
    if (messages[0]?.role === "system") {
      system = messages[0].content;
      if (typeof system !== "string" || system.length > MAX_SYSTEM_CHARS) {
        return jsonError("Ungültiger System-Prompt", 400);
      }
      chatMessages = messages.slice(1);
    }

    if (
      chatMessages.length === 0 ||
      chatMessages.some((message) =>
        !message ||
        !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" ||
        message.content.length > MAX_MESSAGE_CHARS
      ) ||
      !chatMessages.some((message) => message.role === "user")
    ) {
      return jsonError("Ungültige Nachrichten", 400);
    }

    const anthropicBody = {
      model: MODEL,
      max_tokens: 1024,
      messages: chatMessages,
      ...(system ? { system } : {}),
    };

    let resp;
    try {
      resp = await fetch(ANTHROPIC_API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(anthropicBody),
      });
    } catch (e) {
      return jsonError("Verbindung zur KI fehlgeschlagen", 502);
    }

    const data = await resp.json();

    if (!resp.ok) {
      const msg = data?.error?.message || `HTTP ${resp.status}`;
      return jsonError(msg, resp.status >= 500 ? 502 : 400);
    }

    const text = data?.content?.[0]?.text ?? "";
    return new Response(JSON.stringify({ text }), {
      headers: { "Content-Type": "application/json", ...corsHeaders(ALLOWED_ORIGIN) },
    });
  },
};

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function jsonError(message, status = 500) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(ALLOWED_ORIGIN) },
  });
}
