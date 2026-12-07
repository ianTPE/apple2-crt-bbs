#!/usr/bin/env node
// Minimal terminal client for Apple ][ CRT BBS: sends each keystroke over the WebSocket.
// Requires Node.js 22+ (built-in WebSocket).
//
// Usage:
//   node tools/bbs-client.mjs                          # production BBS
//   node tools/bbs-client.mjs ws://127.0.0.1:8787/ws   # local `npm run dev`
//
// Press Ctrl+] to quit.
const url = process.argv[2] || "wss://apple2-crt-bbs.ertiach.workers.dev/ws";

if (!process.stdin.isTTY) {
  console.error("bbs-client: run this in an interactive terminal.");
  process.exit(1);
}

const ws = new WebSocket(url);
ws.onopen = () => {
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on("data", (buf) => {
    const s = buf.toString("utf8");
    if (s.includes("\x1d")) {
      try { ws.close(); } catch {}
      process.stdout.write("\r\n[QUIT]\r\n");
      process.exit(0);
    }
    ws.send(s);
  });
};
ws.onmessage = (e) => process.stdout.write(String(e.data));
ws.onclose = () => { process.stdout.write("\r\n[DISCONNECTED]\r\n"); process.exit(0); };
ws.onerror = (e) => { console.error("bbs-client: WebSocket error:", e.message || e); process.exit(1); };
