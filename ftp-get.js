// Reads one text file from a public FTP server (Node has no FTP client). Used for Interactive Brokers' free short-stock list.
"use strict";
const net = require("net");
function ftpGet({ host, user, pass = "", file, timeout = 30_000, max = 8e6 }) {
  return new Promise((resolve, reject) => {
    const parts = []; let line = "", size = 0, data = null, over = false, sent = false, ended = false, complete = false; const c = net.connect(21, host); c.setEncoding("latin1");
    const end = (err) => { if (over) return; over = true; clearTimeout(timer); c.destroy(); if (data) data.destroy(); err ? reject(err) : resolve(Buffer.concat(parts).toString("latin1")); }, timer = setTimeout(() => end(new Error("FTP timed out")), timeout);
    const finish = () => { if (ended && complete) end(); }, say = (x) => c.write(x + "\r\n");
    c.on("error", end); c.on("close", () => end(new Error("FTP connection closed early")));
    c.on("data", (d) => { line += d; let i; while ((i = line.indexOf("\r\n")) >= 0) { const l = line.slice(0, i); line = line.slice(i + 2); const code = /^\d{3} /.test(l) ? +l.slice(0, 3) : 0;
      if (code === 220) say("USER " + user); else if (code === 331) say("PASS " + pass); else if (code === 230) say("TYPE I"); else if (code === 200) say("PASV");
      else if (code === 227) { const m = l.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/); if (!m || sent) return end(new Error("FTP refused the transfer")); sent = true; data = net.connect(+m[5] * 256 + +m[6], host); // always the same host, never the address it names
        data.on("data", (b) => { size += b.length; if (size > max) return end(new Error("FTP file too large")); parts.push(b); }); data.on("end", () => { ended = true; finish(); }); data.on("error", end); say("RETR " + file); }
      else if (code === 226) { complete = true; finish(); } else if (code >= 400) end(new Error("FTP " + l.slice(0, 80))); } });
  });
}
module.exports = { ftpGet };
