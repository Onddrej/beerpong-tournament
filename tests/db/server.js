"use strict";
/* The whole thing on one machine: the site plus the database behind the same
   kind of REST endpoint Supabase has. node server.js [port]
   With BEERPONG_LIVE=1 the page talks to the real database in online-config.js. */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { openDatabase } = require("./database.js");

const ROOT = path.join(__dirname, "..", "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const port = Number(process.argv[2]) || 8765;

openDatabase().then(({ rpc }) => {
  http.createServer((req, res) => {
    const send = (status, type, body) => { res.writeHead(status, { "Content-Type": type + "; charset=utf-8", "Cache-Control": "no-store" }); res.end(body); };
    const url = new URL(req.url, "http://localhost");
    const fn = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if(fn && req.method === "POST"){
      let body = "";
      req.on("data", c => { body += c; });
      req.on("end", () => Promise.resolve().then(() => rpc(fn[1], JSON.parse(body)))
        .then(r => r == null ? send(204, "application/json", "") : send(200, "application/json", JSON.stringify(r)))
        .catch(e => send(400, "application/json", JSON.stringify({ message: e.message, code: "P0001" }))));
      return;
    }
    if(url.pathname === "/online-config.js" && !process.env.BEERPONG_LIVE){
      return send(200, "text/javascript", 'window.BEERPONG_API = { url: location.origin, key: "local" };');
    }
    const file = path.join(ROOT, url.pathname === "/" ? "index.html" : path.normalize(url.pathname));
    if(!file.startsWith(ROOT) || !TYPES[path.extname(file)] || !fs.existsSync(file)) return send(404, "text/plain", "404");
    send(200, TYPES[path.extname(file)], fs.readFileSync(file));
  }).listen(port, "127.0.0.1", () => console.log("http://localhost:" + port));
});
