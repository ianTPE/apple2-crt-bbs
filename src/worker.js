import { createBbsSession } from "./bbs.js";
import { createD1Store } from "./store.js";
import { createTelegramNotifier, withMessageNotifications } from "./notify.js";

let ephemeralSalt;
let warnedNoSalt = false;

function isAllowedOrigin(origin, allowedCsv) {
  if (!origin) return true; // non-browser CLI/test WebSocket clients send no Origin
  const allowed = String(allowedCsv ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!allowed.length) return true;
  return allowed.some((entry) => {
    if (entry === "*") return true;
    if (entry === "http://localhost" || entry === "http://127.0.0.1") {
      return origin === entry || origin.startsWith(entry + ":");
    }
    return origin === entry;
  });
}

async function hashIp(ip, salt) {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(
        `${env.BBS_NAME || "APPLE ][ CRT BBS"} — CONNECT VIA WEBSOCKET /ws\n`,
        { headers: { "content-type": "text/plain; charset=utf-8" } }
      );
    }

    if (url.pathname !== "/ws") {
      return new Response("NOT FOUND\n", { status: 404 });
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("EXPECTED WEBSOCKET UPGRADE\n", { status: 426 });
    }

    const origin = request.headers.get("Origin") ?? "";
    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) {
      return new Response("FORBIDDEN ORIGIN\n", { status: 403 });
    }

    if (!env.DB) {
      return new Response("D1 DATABASE BINDING (DB) NOT CONFIGURED\n", { status: 500 });
    }

    let salt = env.IP_SALT;
    if (!salt) {
      if (!warnedNoSalt) {
        warnedNoSalt = true;
        console.warn("apple2-crt-bbs: IP_SALT secret is not set; using ephemeral per-isolate salt. Run `npx wrangler secret put IP_SALT` in production.");
      }
      ephemeralSalt ??= crypto.randomUUID();
      salt = ephemeralSalt;
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const ip = request.headers.get("CF-Connecting-IP") || "0.0.0.0";
    const ipHash = await hashIp(ip, salt);
    const bbsName = env.BBS_NAME || "APPLE ][ CRT BBS";
    const store = withMessageNotifications(createD1Store(env.DB), {
      notify: createTelegramNotifier({ token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID }),
      defer: (promise) => ctx.waitUntil(promise),
      bbsName,
    });
    const session = createBbsSession({
      store,
      send: (text) => {
        try { server.send(text); } catch {}
      },
      close: () => {
        try { server.close(1000, "HANG UP"); } catch {}
      },
      ipHash,
      bbsName,
      sysopPassword: env.SYSOP_PASSWORD || "",
    });

    server.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        session.receive(event.data).catch(() => {
          try { server.send("\r\nSYSTEM ERROR.\r\n"); } catch {}
        });
      }
    });

    // Echo the client's close frame so its close handshake completes
    // (otherwise the caller's socket hangs until it times out).
    server.addEventListener("close", () => {
      try { server.close(1000, "BYE"); } catch {}
    });

    session.start().catch(() => {
      try { server.send("BBS INIT ERROR.\r\n"); server.close(1011, "INIT ERROR"); } catch {}
    });

    return new Response(null, { status: 101, webSocket: client });
  },
};
