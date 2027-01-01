"use strict";
/* Logic behind online hosting that needs neither a browser nor a server.
   Run: node --test tests/online.test.js */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadApp } = require("./harness.js");

const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");

/** The app with the phone page loaded on top of it. */
function loadPlayer(){
  const app = loadApp();
  vm.runInContext("window.BeerpongOnline = {};" + read("play.js"), app.sandbox);
  return app;
}

test("online texts exist in both languages with the same placeholders", () => {
  const sandbox = { window: {} };
  vm.runInNewContext(read("online-i18n.js"), sandbox);
  const { sk, en } = sandbox.window.BEERPONG_I18N;
  assert.deepEqual(Object.keys(sk).sort(), Object.keys(en).sort());
  const holes = s => (s.match(/\{\w+\}/g) || []).sort().join();
  Object.keys(sk).filter(k => k !== "pl").forEach(k => assert.equal(holes(sk[k]), holes(en[k]), k));
});

test("every text the online code asks for is defined", () => {
  const sandbox = { window: {} };
  vm.runInNewContext(read("online-i18n.js"), sandbox);
  const known = new Set([...Object.keys(sandbox.window.BEERPONG_I18N.sk), ...loadApp().get("Object.keys(I18N.sk)")]);
  const used = [...(read("online.js") + read("play.js")).matchAll(/"((?:pl|on|err|tab|app|board|csv|col|groups|bracket|match|modal)\.[\w.]+)"/g)].map(m => m[1]);
  assert.ok(used.length > 80);
  assert.deepEqual(used.filter(k => !known.has(k)), []);
});

test("no champion between the group stage and the bracket", () => {
  const app = loadApp();
  app.run(`t_setup(8, { mode: "groups-bracket" }); t_playAll();`);
  assert.equal(app.get("champion()"), null);
  app.run("buildBracket(); t_playAll();");
  assert.ok(app.get("champion()"));
});

test("start estimates: tables run side by side and no team plays twice at once", () => {
  const app = loadPlayer();
  app.run(`t_setup(8, { mode: "single-group", tables: 2, matchMinutes: 10 });
    assignTables(); nowPlaying().forEach(x => { x.match.since = 1000; });
    var starts = BeerpongPlay.estimateStarts(1000);`);
  const rows = app.get("upcoming(Infinity).map(m => [starts.get(m.id), m.a, m.b])");
  assert.equal(rows.length, 26);
  assert.equal(rows[0][0], 10);
  rows.forEach(([at, a, b], i) => rows.slice(i + 1).forEach(([at2, c, d]) => {
    if([c, d].includes(a) || [c, d].includes(b)) assert.ok(Math.abs(at - at2) >= 10, "one team in two matches at " + at);
  }));
  rows.forEach(([at]) => assert.ok(rows.filter(r => r[0] < at + 10 && r[0] + 10 > at).length <= 4));
});

test("a match that runs late still predicts a start in the future", () => {
  const app = loadPlayer();
  app.run(`t_setup(4, { mode: "single-group", tables: 1, matchMinutes: 10 });
    assignTables(); nowPlaying()[0].match.since = 0;
    var starts = BeerpongPlay.estimateStarts(60 * 60000);`);
  assert.ok(app.get("starts.get(upcoming(1)[0].id)") > 0);
});

test("resultProblem refuses what cannot be recorded", () => {
  const app = loadApp();
  app.run(`t_setup(4, { mode: "bracket-only", roster: "players", trackScorers: true }); var m = matchQueue()[0];
    var r = (a, b, s) => resultProblem(m, { cupsA: a, cupsB: b, blowsA: 0, blowsB: 0, scorersA: s, scorersB: [0, 0] });`);
  assert.equal(app.get("r(10, 7, [6, 4])"), null);
  assert.equal(app.get("r(10, 7, [1, 0])"), null, "unassigned cups are fine");
  assert.ok(app.get("r(10, 10, [0, 0])"), "no draw in a knockout");
  assert.ok(app.get("r(10, 7, [6, 5])"), "more than the team scored");
  assert.ok(app.get("r(null, 7, [0, 0])"));
});

test("a stored match with a made-up group is dropped", () => {
  const app = loadApp();
  app.run(`t_setup(4, { mode: "single-group" }); var bad = JSON.parse(JSON.stringify(state)); bad.groupMatches[0].group = '"><b>';`);
  assert.equal(app.get("JSON.stringify(normalizeState(bad) || {}).includes('<b>')"), false);
});
