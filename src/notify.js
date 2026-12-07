// Optional Telegram notifications for new BBS messages and program uploads.
// Enabled only when both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID secrets are set.

const TELEGRAM_MAX_TEXT = 4096;

function fitTelegram(text) {
  return text.length > TELEGRAM_MAX_TEXT ? text.slice(0, TELEGRAM_MAX_TEXT - 3) + "..." : text;
}

export function formatMessageNotice({ id, author, subject, body }, bbsName = "APPLE ][ CRT BBS") {
  return fitTelegram(`[${bbsName}] NEW MSG #${id}\nFROM: ${author}\nSUBJ: ${subject}\n\n${body}`);
}

export function formatProgramNotice({ id, name, author, about, source }, bbsName = "APPLE ][ CRT BBS") {
  return fitTelegram(`[${bbsName}] NEW FILE #${id}\nNAME: ${name}\nFROM: ${author}\nABOUT: ${about}\n\n${source}`);
}

export function createTelegramNotifier({ token, chatId, fetchImpl = fetch } = {}) {
  if (!token || !chatId) return null;
  return async function notify(text) {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Plain text (no parse_mode) so callers' characters never need escaping.
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    if (!res.ok) throw new Error(`Telegram sendMessage failed: HTTP ${res.status}`);
  };
}

// Wrap a store so every successfully saved message or program upload also
// triggers a notification. `defer` receives the notification promise
// (Workers: ctx.waitUntil), so the caller's BBS session never waits on, or
// fails because of, Telegram.
export function withPostNotifications(store, { notify, defer, bbsName }) {
  if (!notify) return store;
  const send = (text) =>
    defer(notify(text).catch((err) => console.error("apple2-crt-bbs: telegram notify failed:", err.message)));
  return {
    ...store,
    async postMessage(msg) {
      const res = await store.postMessage(msg);
      if (res.ok) {
        send(formatMessageNotice({ id: res.id, author: msg.author, subject: msg.subject, body: msg.body }, bbsName));
      }
      return res;
    },
    async postProgram(prog) {
      const res = await store.postProgram(prog);
      if (res.ok) {
        send(formatProgramNotice(
          { id: res.id, name: prog.name, author: prog.author, about: prog.about, source: prog.source },
          bbsName
        ));
      }
      return res;
    },
  };
}
