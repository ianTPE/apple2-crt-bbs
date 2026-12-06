// 40-column 1983-style Apple II BBS session state machine.
// Pure 7-bit printable ASCII output, with UI lines strictly <= 40 columns (\r\n).

export const COLS = 40;
const RULE = "=".repeat(COLS);
const DASH = "-".repeat(COLS);
const MAX_MSG_LINES = 12;
const MAX_PROG_LINES = 30;
const MAX_SYSOP_TRIES = 3;

export function sanitizeAscii(text, { upper = true, maxLen = 200 } = {}) {
  let out = "";
  for (const ch of String(text ?? "")) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) out += ch;
  }
  if (upper) out = out.toUpperCase();
  return out.slice(0, maxLen);
}

export function wrap40(text) {
  const lines = [];
  for (const raw of String(text ?? "").split(/\r\n|\r|\n/)) {
    const clean = sanitizeAscii(raw, { upper: true, maxLen: 2000 });
    if (clean.length <= COLS) {
      lines.push(clean);
      continue;
    }
    let rest = clean;
    while (rest.length > COLS) {
      let cut = rest.lastIndexOf(" ", COLS);
      if (cut <= 0) cut = COLS;
      lines.push(rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).trimStart();
    }
    if (rest.length) lines.push(rest);
  }
  return lines;
}

export function isReservedHandle(raw) {
  const norm = sanitizeAscii(raw, { upper: true, maxLen: 32 })
    .replace(/0/g, "O")
    .replace(/1/g, "I")
    .replace(/3/g, "E")
    .replace(/4/g, "A")
    .replace(/[5$]/g, "S")
    .replace(/7/g, "T")
    .replace(/[^A-Z]/g, "");
  return (
    norm.includes("SYSOP") ||
    norm === "ADMIN" ||
    norm === "ADMINISTRATOR" ||
    norm === "MOD" ||
    norm === "MODERATOR" ||
    norm === "OPERATOR"
  );
}

function center40(text) {
  const s = sanitizeAscii(text, { upper: true, maxLen: COLS });
  const pad = Math.max(0, Math.floor((COLS - s.length) / 2));
  return " ".repeat(pad) + s;
}

function timingSafeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const BULLETINS = [
  "1983 APPLE ][ CRT BBS BULLETINS",
  DASH,
  "1. PASTE MULTI-LINE BASIC LISTINGS",
  "   STRAIGHT INTO THE ] PROMPT.",
  "2. DRAG .DSK, .PO, OR .WOZ IMAGES",
  "   ONTO THE DISK II DRIVE AND HIT",
  "   RESET TO BOOT THEM.",
  "3. TRY CALL -151 FOR THE MONITOR",
  "   (TYPE 3D0G TO RETURN TO BASIC).",
  "4. SHARE YOUR NOTES WITH (W) OR",
  "   POST SHORT BASIC CODE IN (F)!",
];

export function createBbsSession({
  store,
  send,
  close,
  ipHash = "local",
  bbsName = "APPLE ][ CRT BBS",
  sysopPassword = "",
}) {
  let state = "handle";
  let handle = "GUEST";
  let lineBuf = "";
  let draft = null;
  let cachedMessages = [];
  let currentMsgIdx = 0;
  let sysopFailures = 0;
  let busy = false;
  const pendingInput = [];

  const out = (text) => {
    if (state !== "closed") send(text);
  };
  const println = (line = "") => out(line + "\r\n");
  const printLines = (lines) => {
    for (const l of lines) println(l);
  };

  function maxInputForState() {
    switch (state) {
      case "handle": return 12;
      case "write_subj": return 32;
      case "write_body": return 36;           // "12> " (4) + 36 = 40 cols
      case "prog_upload_name": return 10;
      case "prog_upload_about": return 25;
      case "prog_upload_body": return 120;    // BASIC lines may exceed 40 cols
      case "sysop_pass": return 24;           // "SYSOP PASSWORD: " (16) + 24 = 40
      case "sysop_cmd": return 20;
      default: return 16;
    }
  }

  function promptHandle() {
    state = "handle";
    lineBuf = "";
    println("ENTER HANDLE (MAX 12, BLANK=GUEST):");
    out("HANDLE> ");
  }

  function promptMain() {
    state = "main";
    lineBuf = "";
    println();
    println(DASH);
    println("MAIN MENU: (B)ULLETINS  (M)ESSAGES");
    println("  (W)RITE  (F)ILES/BASIC  (H)ANG UP");
    println(DASH);
    out(`CMD [${handle}]> `);
  }

  async function showMessageList() {
    cachedMessages = await store.listMessages(20);
    state = "msg_list";
    lineBuf = "";
    println();
    println("MESSAGE BOARD (NEWEST FIRST)");
    println(DASH);
    if (!cachedMessages.length) {
      println("NO MESSAGES YET. PRESS W TO POST.");
    } else {
      for (const m of cachedMessages) {
        const idStr = String(m.id).padStart(3, " ");
        const subj = sanitizeAscii(m.subject, { maxLen: 24 });
        const by = sanitizeAscii(m.author, { maxLen: 10 });
        println(`${idStr} ${subj.padEnd(24, " ")} ${by}`);
      }
    }
    println(DASH);
    out("MSG # TO READ, (W)RITE, (Q)UIT: ");
  }

  async function showMessageByIndex(idx) {
    if (idx < 0 || idx >= cachedMessages.length) {
      println("NO MORE MESSAGES.");
      await showMessageList();
      return;
    }
    currentMsgIdx = idx;
    const msg = await store.getMessage(cachedMessages[idx].id);
    if (!msg) {
      println("MESSAGE NOT FOUND.");
      await showMessageList();
      return;
    }
    state = "msg_read";
    lineBuf = "";
    println();
    println(DASH);
    println(`MSG #${msg.id}  BY: ${sanitizeAscii(msg.author, { maxLen: 12 })}`);
    println(`SUBJ: ${sanitizeAscii(msg.subject, { maxLen: 34 })}`);
    println(`DATE: ${sanitizeAscii(msg.created_at, { maxLen: 20 })} UTC`);
    println(DASH);
    printLines(wrap40(msg.body));
    println(DASH);
    out("(N)EXT (P)REV (L)IST (W)RITE (Q)UIT: ");
  }

  function startWriteMessage() {
    draft = { subject: "", lines: [] };
    state = "write_subj";
    lineBuf = "";
    println();
    println("POST A MESSAGE (BLANK TO CANCEL)");
    println("SUBJECT (MAX 32):");
    out("> ");
  }

  async function showProgramList() {
    const progs = await store.listPrograms(20);
    state = "prog_list";
    lineBuf = "";
    println();
    println("BASIC PROGRAMS LIBRARY");
    println(DASH);
    if (!progs.length) {
      println("NO PROGRAMS YET. PRESS U TO SHARE.");
    } else {
      for (const p of progs) {
        const idStr = String(p.id).padStart(2, " ");
        const name = sanitizeAscii(p.name, { maxLen: 10 }).padEnd(10, " ");
        const about = sanitizeAscii(p.about, { maxLen: 25 });
        println(`${idStr} ${name} ${about}`);
      }
    }
    println(DASH);
    out("FILE # TO VIEW, (U)PLOAD, (Q)UIT: ");
  }

  async function showProgramById(id) {
    const p = await store.getProgram(id);
    if (!p) {
      println("PROGRAM NOT FOUND.");
      await showProgramList();
      return;
    }
    println();
    println(DASH);
    const name = sanitizeAscii(p.name, { maxLen: 10 });
    const author = sanitizeAscii(p.author, { maxLen: 12 });
    println(`FILE #${p.id}: ${name} BY ${author}`.slice(0, COLS));
    println(`DATE: ${sanitizeAscii(p.created_at, { maxLen: 20 })} UTC`);
    println(sanitizeAscii(p.about, { maxLen: COLS }));
    println("--- BEGIN BASIC ---");
    // Emit each BASIC source line unbroken so copy/paste back into ] keeps line numbers intact.
    for (const ln of String(p.source).split(/\r\n|\r|\n/)) {
      const clean = sanitizeAscii(ln, { upper: true, maxLen: 200 });
      if (clean) println(clean);
    }
    println("--- END BASIC ---");
    println("TIP: SELECT & COPY, THEN PASTE AT ]");
    await showProgramList();
  }

  function startUploadProgram() {
    draft = { name: "", about: "", lines: [] };
    state = "prog_upload_name";
    lineBuf = "";
    println();
    println("SHARE A BASIC PROGRAM (BLANK=CANCEL)");
    out("PROGRAM NAME (MAX 10): ");
  }

  async function handleLine(rawLine) {
    const line = sanitizeAscii(rawLine, { upper: true, maxLen: 120 }).trim();

    if (state === "handle") {
      const candidate = sanitizeAscii(line.replace(/[^A-Z0-9 _.-]/g, ""), { maxLen: 12 }).trim();
      if (candidate && isReservedHandle(candidate)) {
        println("THAT HANDLE IS RESERVED.");
        out("HANDLE> ");
        return;
      }
      handle = candidate || "GUEST";
      const info = await store.recordCaller(handle);
      println();
      println(`WELCOME, ${handle}!`);
      println(`YOU ARE CALLER #${info.callerCount}.`);
      promptMain();
      return;
    }

    if (state === "main") {
      const cmd = line[0] ?? "";
      if (cmd === "B") {
        println();
        printLines(BULLETINS);
        promptMain();
      } else if (cmd === "M") {
        await showMessageList();
      } else if (cmd === "W") {
        startWriteMessage();
      } else if (cmd === "F") {
        await showProgramList();
      } else if (cmd === "S") {
        if (!sysopPassword) {
          println("SYSOP MODE NOT CONFIGURED.");
          promptMain();
          return;
        }
        state = "sysop_pass";
        lineBuf = "";
        out("SYSOP PASSWORD: ");
      } else if (cmd === "H" || cmd === "G" || cmd === "Q") {
        println();
        println(`GOODBYE ${handle}! CALL AGAIN SOON.`);
        state = "closed";
        close();
      } else {
        println("UNKNOWN COMMAND. TRY B, M, W, F, OR H.");
        out(`CMD [${handle}]> `);
      }
      return;
    }

    if (state === "msg_list") {
      if (!line || line === "Q") { promptMain(); return; }
      if (line === "W") { startWriteMessage(); return; }
      const id = Number(line);
      const idx = cachedMessages.findIndex((m) => m.id === id);
      if (idx >= 0) {
        await showMessageByIndex(idx);
      } else {
        println("INVALID MSG #.");
        out("MSG # TO READ, (W)RITE, (Q)UIT: ");
      }
      return;
    }

    if (state === "msg_read") {
      const cmd = line[0] ?? "N";
      if (cmd === "N") await showMessageByIndex(currentMsgIdx + 1);
      else if (cmd === "P") await showMessageByIndex(currentMsgIdx - 1);
      else if (cmd === "L") await showMessageList();
      else if (cmd === "W") startWriteMessage();
      else if (cmd === "Q") promptMain();
      else out("(N)EXT (P)REV (L)IST (W)RITE (Q)UIT: ");
      return;
    }

    if (state === "write_subj") {
      if (!line) {
        println("CANCELLED.");
        promptMain();
        return;
      }
      draft.subject = line.slice(0, 32);
      state = "write_body";
      println("ENTER MESSAGE (MAX 12 LINES).");
      println("TYPE A SINGLE . TO SAVE, /A TO ABORT.");
      out(" 1> ");
      return;
    }

    if (state === "write_body") {
      if (line === "/A") {
        println("ABORTED.");
        draft = null;
        promptMain();
        return;
      }
      if (line === "." || draft.lines.length >= MAX_MSG_LINES) {
        if (line !== "." && draft.lines.length < MAX_MSG_LINES) draft.lines.push(line);
        const body = draft.lines.join("\n").trim();
        if (!body) {
          println("EMPTY MESSAGE DISCARDED.");
          draft = null;
          promptMain();
          return;
        }
        const res = await store.postMessage({
          author: handle,
          subject: draft.subject,
          body,
          ipHash,
        });
        draft = null;
        if (res.ok) println(`SAVED AS MSG #${res.id}!`);
        else println(`ERROR: ${res.reason}`);
        promptMain();
        return;
      }
      draft.lines.push(sanitizeAscii(rawLine, { upper: true, maxLen: COLS }));
      if (draft.lines.length >= MAX_MSG_LINES) {
        const res = await store.postMessage({
          author: handle,
          subject: draft.subject,
          body: draft.lines.join("\n"),
          ipHash,
        });
        draft = null;
        if (res.ok) println(`MAX LINES REACHED. SAVED MSG #${res.id}!`);
        else println(`ERROR: ${res.reason}`);
        promptMain();
        return;
      }
      out(`${String(draft.lines.length + 1).padStart(2, " ")}> `);
      return;
    }

    if (state === "prog_list") {
      if (!line || line === "Q") { promptMain(); return; }
      if (line === "U") { startUploadProgram(); return; }
      const id = Number(line);
      if (Number.isInteger(id) && id > 0) await showProgramById(id);
      else out("FILE # TO VIEW, (U)PLOAD, (Q)UIT: ");
      return;
    }

    if (state === "prog_upload_name") {
      const name = line.replace(/[^A-Z0-9._-]/g, "").slice(0, 10);
      if (!name) { println("CANCELLED."); promptMain(); return; }
      draft.name = name;
      state = "prog_upload_about";
      println("SHORT DESCRIPTION (MAX 25):");
      out("> ");
      return;
    }

    if (state === "prog_upload_about") {
      draft.about = (line || "BASIC PROGRAM").slice(0, 25);
      state = "prog_upload_body";
      println("ENTER BASIC LINES (MAX 30).");
      println("SINGLE . TO SAVE, /A TO ABORT.");
      out(" 1: ");
      return;
    }

    if (state === "prog_upload_body") {
      if (line === "/A") { println("ABORTED."); draft = null; promptMain(); return; }
      if (line === ".") {
        const source = draft.lines.join("\n").trim();
        if (!source) { println("EMPTY PROGRAM DISCARDED."); draft = null; promptMain(); return; }
        const res = await store.postProgram({
          name: draft.name,
          author: handle,
          about: draft.about,
          source,
          ipHash,
        });
        draft = null;
        if (res.ok) println(`SAVED FILE #${res.id}!`);
        else println(`ERROR: ${res.reason}`);
        promptMain();
        return;
      }
      draft.lines.push(sanitizeAscii(rawLine, { upper: true, maxLen: 120 }));
      if (draft.lines.length >= MAX_PROG_LINES) {
        const res = await store.postProgram({
          name: draft.name,
          author: handle,
          about: draft.about,
          source: draft.lines.join("\n"),
          ipHash,
        });
        draft = null;
        if (res.ok) println(`MAX LINES REACHED. SAVED FILE #${res.id}!`);
        else println(`ERROR: ${res.reason}`);
        promptMain();
        return;
      }
      out(`${String(draft.lines.length + 1).padStart(2, " ")}: `);
      return;
    }

    if (state === "sysop_pass") {
      if (!timingSafeEqual(rawLine.trim(), sysopPassword)) {
        sysopFailures += 1;
        if (sysopFailures >= MAX_SYSOP_TRIES) {
          println("TOO MANY FAILED ATTEMPTS. GOODBYE.");
          state = "closed";
          close();
          return;
        }
        println("ACCESS DENIED.");
        promptMain();
        return;
      }
      sysopFailures = 0;
      state = "sysop_cmd";
      println("SYSOP MODE: DM <ID>, DP <ID>, Q");
      out("SYSOP> ");
      return;
    }

    if (state === "sysop_cmd") {
      if (!line || line === "Q") { promptMain(); return; }
      const m = /^(DM|DP)\s+(\d+)$/.exec(line);
      if (!m) {
        println("USE: DM <MSG#>, DP <FILE#>, OR Q");
        out("SYSOP> ");
        return;
      }
      const id = Number(m[2]);
      const ok = m[1] === "DM" ? await store.deleteMessage(id) : await store.deleteProgram(id);
      println(ok ? `DELETED #${id}.` : `#${id} NOT FOUND.`);
      out("SYSOP> ");
    }
  }

  async function processChunk(chunk) {
    const masked = () => state === "sysop_pass";
    for (let i = 0; i < chunk.length; i++) {
      if (state === "closed") return;
      const ch = chunk[i];
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && chunk[i + 1] === "\n") i++;
        out("\r\n");
        const submitted = lineBuf;
        lineBuf = "";
        await handleLine(submitted);
      } else if (ch === "\b" || ch === "\x7f") {
        if (lineBuf.length > 0) {
          lineBuf = lineBuf.slice(0, -1);
          out("\b \b");
        }
      } else if (ch === "\x03") {
        out("^C\r\n");
        lineBuf = "";
        draft = null;
        if (state !== "handle") promptMain();
        else out("HANDLE> ");
      } else {
        const code = ch.charCodeAt(0);
        if (code >= 0x20 && code <= 0x7e && lineBuf.length < maxInputForState()) {
          lineBuf += ch;
          out(masked() ? "*" : ch.toUpperCase());
        }
      }
    }
  }

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (pendingInput.length && state !== "closed") {
        await processChunk(pendingInput.shift());
      }
    } finally {
      busy = false;
    }
  }

  return {
    async start() {
      const stats = await store.getStats();
      println(RULE);
      println(center40(bbsName));
      println(center40("40-COL GREEN SCREEN - 1200 BAUD"));
      println(RULE);
      println(`CALLERS: ${stats.caller_count}  LAST: ${sanitizeAscii(stats.last_caller, { maxLen: 12 })}`);
      println();
      promptHandle();
    },

    receive(data) {
      if (state === "closed") return Promise.resolve();
      pendingInput.push(String(data ?? ""));
      return drain();
    },

    get state() { return state; },
  };
}
