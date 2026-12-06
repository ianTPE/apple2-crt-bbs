import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createBbsSession, COLS, wrap40, isReservedHandle } from "../src/bbs.js";
import { createMemoryStore } from "../src/store.js";

function openSession(opts = {}) {
  const store = opts.store ?? createMemoryStore(opts.clock);
  let output = "";
  let closed = false;
  const session = createBbsSession({
    store,
    send: (chunk) => { output += chunk; },
    close: () => { closed = true; },
    ipHash: opts.ipHash ?? "ip1",
    sysopPassword: opts.sysopPassword ?? "SECRET1983",
  });
  return {
    session,
    store,
    get output() { return output; },
    get closed() { return closed; },
    clear() { output = ""; },
  };
}

// Apply backspace sequences ("\b \b") to compute actual visible column width of each UI line.
function visibleWidth(line) {
  let buf = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\b") buf = buf.slice(0, -1);
    else buf += line[i];
  }
  return buf.length;
}

test("schema.sql executes cleanly in SQLite with real newlines (no literal \\n)", () => {
  const sql = fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql, /\\n/, "schema.sql must use char(10), not literal \\n");

  const db = new DatabaseSync(":memory:");
  db.exec(sql);
  const msg = db.prepare("SELECT body FROM messages WHERE id = 1").get();
  assert.ok(msg.body.includes("\n"), "seed message must contain real LF");
  assert.ok(!msg.body.includes("\\n"), "seed message must not contain literal \\n");

  const prog = db.prepare("SELECT source FROM programs WHERE id = 1").get();
  const lines = prog.source.split("\n");
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^10 HGR/);
  assert.match(lines[4], /^50 END$/);
  db.close();
});

test("wrap40 keeps every wrapped line within 40 columns of printable ASCII", () => {
  const wrapped = wrap40("hello world this is a long line that should wrap cleanly onto multiple 40-column rows on an Apple IIe screen!");
  assert.ok(wrapped.length >= 3);
  for (const line of wrapped) {
    assert.ok(line.length <= COLS, `line too wide (${line.length}): ${line}`);
    assert.match(line, /^[ -~]*$/);
  }
});

test("every BBS UI line stays <= 40 columns even with max-length handle, names, and dates", async () => {
  const s = openSession();
  await s.session.start();
  await s.session.receive("ABCDEFGHIJKL\r"); // max 12-char handle
  await s.session.receive("b\r");
  await s.session.receive("w\r");
  await s.session.receive("12345678901234567890123456789012\r"); // max 32-char subject
  await s.session.receive("123456789012345678901234567890123456\r"); // max 36-char body input
  await s.session.receive(".\r");
  await s.session.receive("m\r2\r");
  await s.session.receive("q\rf\r1\r");
  await s.session.receive("q\rh\r");

  let inBasic = false;
  for (const line of s.output.split("\r\n")) {
    if (line === "--- BEGIN BASIC ---") { inBasic = true; continue; }
    if (line === "--- END BASIC ---") { inBasic = false; continue; }
    if (inBasic) continue;
    const w = visibleWidth(line);
    assert.ok(w <= COLS, `UI line exceeded 40 cols (${w}): ${JSON.stringify(line)}`);
  }
});

test("showProgramById outputs long BASIC lines unbroken so copy/paste stays intact", async () => {
  const store = createMemoryStore();
  const longLine = '10 PRINT "HELLO THERE MY FRIEND": PRINT "AND MORE TEXT HERE"';
  await store.postProgram({
    name: "LONGPROG10",
    author: "ABCDEFGHIJKL",
    about: "1234567890123456789012345",
    source: `${longLine}\n20 END`,
    ipHash: "seed",
  });
  const s = openSession({ store });
  await s.session.start();
  await s.session.receive("CALLER123456\r");
  s.clear();
  await s.session.receive("f\r2\r");

  const between = s.output.split("--- BEGIN BASIC ---\r\n")[1].split("\r\n--- END BASIC ---")[0];
  assert.equal(between, `${longLine}\r\n20 END`);
  // Header lines around the listing must still be <= 40 cols
  const before = s.output.split("--- BEGIN BASIC ---")[0];
  for (const line of before.split("\r\n")) {
    assert.ok(visibleWidth(line) <= COLS, `header exceeded 40 cols: ${line}`);
  }
});

test("reserved handles (SYSOP and variants) are blocked for regular callers", async () => {
  for (const bad of ["SYSOP", "sysop", "SYS0P", "5Y50P", "SYS-OP", "THE SYSOP", "ADMIN", "MODERATOR"]) {
    assert.equal(isReservedHandle(bad), true, `should reject ${bad}`);
  }
  assert.equal(isReservedHandle("WOZ"), false);
  assert.equal(isReservedHandle("APPLE2FAN"), false);

  const s = openSession();
  await s.session.start();
  await s.session.receive("SYSOP\r");
  assert.match(s.output, /THAT HANDLE IS RESERVED/);
  assert.equal(s.session.state, "handle");

  await s.session.receive("SYS0P\r");
  assert.equal(s.session.state, "handle");

  await s.session.receive("WOZ\r");
  assert.match(s.output, /WELCOME, WOZ!/);
  assert.equal(s.session.state, "main");
});

test("reading and posting messages, including backspace editing", async () => {
  const s = openSession();
  await s.session.start();
  await s.session.receive("\r"); // GUEST
  assert.match(s.output, /WELCOME, GUEST!/);

  s.clear();
  await s.session.receive("w\r");
  await s.session.receive("LODE RUNNX\bER\r");
  await s.session.receive("JUST BOOTED THE WOZ IMAGE!\r");
  await s.session.receive("CTRL+K SWITCHES TO KEYBOARD.\r");
  await s.session.receive(".\r");
  assert.match(s.output, /SAVED AS MSG #2!/);

  s.clear();
  await s.session.receive("m\r");
  assert.match(s.output, /2 LODE RUNNER/);
  await s.session.receive("2\r");
  assert.match(s.output, /SUBJ: LODE RUNNER/);
  assert.match(s.output, /JUST BOOTED THE WOZ IMAGE!/);
});

test("rate limiting enforces cooldown and hourly post cap", async () => {
  let now = 10000;
  const store = createMemoryStore({ nowSec: () => now });
  const s = openSession({ store });
  await s.session.start();
  await s.session.receive("IAN\r");

  await s.session.receive("w\rSUBJ 1\rLINE 1\r.\r");
  assert.match(s.output, /SAVED AS MSG #2!/);

  s.clear();
  await s.session.receive("w\rSUBJ 2\rLINE 2\r.\r");
  assert.match(s.output, /WAIT \d+ SEC/);

  for (let k = 2; k <= 5; k++) {
    now += 20;
    s.clear();
    await s.session.receive(`w\rSUBJ ${k}\rBODY ${k}\r.\r`);
    assert.match(s.output, /SAVED AS MSG #/);
  }

  now += 20;
  s.clear();
  await s.session.receive("w\rSUBJ 6\rBODY 6\r.\r");
  assert.match(s.output, /POST LIMIT REACHED/);
});

test("SysOp mode masks password, locks out after 3 failed attempts, and deletes messages", async () => {
  // 3 wrong attempts disconnect the caller
  const bad = openSession({ sysopPassword: "APPLE1983" });
  await bad.session.start();
  await bad.session.receive("IAN\r");
  await bad.session.receive("s\rWRONG1\r");
  assert.match(bad.output, /\*\*\*\*\*\*/);
  assert.match(bad.output, /ACCESS DENIED/);
  assert.equal(bad.closed, false);
  await bad.session.receive("s\rWRONG2\r");
  assert.equal(bad.closed, false);
  await bad.session.receive("s\rWRONG3\r");
  assert.match(bad.output, /TOO MANY FAILED ATTEMPTS/);
  assert.equal(bad.closed, true);

  // Valid password deletes message
  const ok = openSession({ sysopPassword: "APPLE1983" });
  await ok.session.start();
  await ok.session.receive("IAN\r");
  await ok.session.receive("s\rAPPLE1983\r");
  assert.match(ok.output, /SYSOP MODE/);
  await ok.session.receive("dm 1\r");
  assert.match(ok.output, /DELETED #1/);
  await ok.session.receive("q\rm\r");
  assert.match(ok.output, /NO MESSAGES YET/);
});
