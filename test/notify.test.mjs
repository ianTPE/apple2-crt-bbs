import test from "node:test";
import assert from "node:assert/strict";
import { createBbsSession } from "../src/bbs.js";
import { createMemoryStore } from "../src/store.js";
import { createTelegramNotifier, formatMessageNotice, withPostNotifications } from "../src/notify.js";

function sessionWith(store) {
  let output = "";
  const session = createBbsSession({
    store,
    send: (chunk) => { output += chunk; },
    close: () => {},
    ipHash: "ip1",
    sysopPassword: "SECRET1983",
  });
  return { session, get output() { return output; } };
}

test("notifier is disabled unless both bot token and chat id are set", () => {
  assert.equal(createTelegramNotifier({}), null);
  assert.equal(createTelegramNotifier({ token: "T" }), null);
  assert.equal(createTelegramNotifier({ chatId: "1" }), null);
  const store = createMemoryStore();
  assert.equal(withPostNotifications(store, { notify: null, defer: () => {} }), store);
});

test("notifier POSTs plain-text sendMessage to the bot's chat", async () => {
  const calls = [];
  const notify = createTelegramNotifier({
    token: "123:ABC",
    chatId: "42",
    fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; },
  });
  await notify("HELLO");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.telegram.org/bot123:ABC/sendMessage");
  assert.equal(calls[0].init.method, "POST");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.chat_id, "42");
  assert.equal(body.text, "HELLO");
  assert.equal(body.parse_mode, undefined);
});

test("notifier rejects on a non-OK Telegram response", async () => {
  const notify = createTelegramNotifier({
    token: "T", chatId: "1", fetchImpl: async () => ({ ok: false, status: 401 }),
  });
  await assert.rejects(notify("X"), /HTTP 401/);
});

test("posting a BBS message sends one notification with id, author, subject and body", async () => {
  const sent = [];
  const deferred = [];
  const store = withPostNotifications(createMemoryStore(), {
    notify: async (text) => { sent.push(text); },
    defer: (p) => deferred.push(p),
    bbsName: "TEST BBS",
  });
  const s = sessionWith(store);
  await s.session.start();
  await s.session.receive("WOZ\r");
  await s.session.receive("w\rHELLO WORLD\rFIRST LINE\rSECOND LINE\r.\r");
  await Promise.all(deferred);

  assert.match(s.output, /SAVED AS MSG #2!/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0], "[TEST BBS] NEW MSG #2\nFROM: WOZ\nSUBJ: HELLO WORLD\n\nFIRST LINE\nSECOND LINE");
});

test("uploading a BASIC program sends one notification with id, name, author, about and source", async () => {
  const sent = [];
  const deferred = [];
  const store = withPostNotifications(createMemoryStore(), {
    notify: async (text) => { sent.push(text); },
    defer: (p) => deferred.push(p),
    bbsName: "TEST BBS",
  });
  const s = sessionWith(store);
  await s.session.start();
  await s.session.receive("WOZ\r");
  await s.session.receive("f\ru\rHELLO\rPRINTS HELLO\r10 PRINT \"HELLO\"\r20 GOTO 10\r.\r");
  await Promise.all(deferred);

  assert.match(s.output, /SAVED FILE #2!/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0], '[TEST BBS] NEW FILE #2\nNAME: HELLO\nFROM: WOZ\nABOUT: PRINTS HELLO\n\n10 PRINT "HELLO"\n20 GOTO 10');
});

test("rate-limited posts do not notify, and a failing notifier never breaks posting", async () => {
  const deferred = [];
  let attempts = 0;
  const store = withPostNotifications(createMemoryStore({ nowSec: () => 10000 }), {
    notify: async () => { attempts++; throw new Error("telegram down"); },
    defer: (p) => deferred.push(p),
  });
  const s = sessionWith(store);
  await s.session.start();
  await s.session.receive("IAN\r");
  await s.session.receive("w\rSUBJ 1\rLINE 1\r.\r");
  await s.session.receive("w\rSUBJ 2\rLINE 2\r.\r"); // within cooldown -> rejected
  const originalError = console.error;
  console.error = () => {};
  try {
    await Promise.all(deferred); // must not reject even though notify threw
  } finally {
    console.error = originalError;
  }

  assert.match(s.output, /SAVED AS MSG #2!/);
  assert.match(s.output, /WAIT \d+ SEC/);
  assert.equal(attempts, 1);
});

test("very long notices are truncated to Telegram's 4096-char limit", () => {
  const text = formatMessageNotice({ id: 9, author: "A", subject: "S", body: "X".repeat(5000) });
  assert.equal(text.length, 4096);
  assert.ok(text.endsWith("..."));
});
