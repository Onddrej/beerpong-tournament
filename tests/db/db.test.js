"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase } = require("./database.js");

const fails = (p, code) => assert.rejects(p, e => { assert.match(e.message, new RegExp(code)); return true; });
const empty = { teams: [], groupMatches: [], bracket: null };
const R = { cupsA: 10, cupsB: 7, blowsA: 0, blowsB: 1, scorersA: [6, 4], scorersB: null, blowersA: null, blowersB: null };
let D;
test.before(async () => { D = await openDatabase(); });

const create = (over = {}) => D.rpc("bp_create",
  Object.assign({ p_name: "Test", p_max: 4, p_allow: true, p_state: empty, p_teams: [] }, over));
const join = (t, name) => D.rpc("bp_join", { p_code: t.code, p_name: name, p_players: ["A", "B"] });
const push = (t, state, over = {}) => D.rpc("bp_host_push", Object.assign({ p_code: t.code, p_key: t.key,
  p_state_rev: t.state_rev, p_force: false, p_state: state, p_name: "Test", p_max: 4, p_allow: true, p_open: false }, over));
const playing = (a, b, done = false) => ({ teams: [], groupMatches: [{ id: "m1", a: a.team, b: b.team, done }], bracket: null });
const submit = (t, me, over = {}) => D.rpc("bp_submit", Object.assign(
  { p_code: t.code, p_team: me.team, p_token: me.token, p_match: "m1", p_result: R }, over));

test("the public key cannot touch tables or helpers", async () => {
  for(const sql of ["select * from beerpong.tournaments", "select * from beerpong.teams",
    "delete from beerpong.submissions", "select beerpong.cleanup()", "select beerpong.secret()"]){
    await fails(D.asAnon(sql), "permission denied");
  }
});

test("secrets are stored only as hashes and never returned to players", async () => {
  const t = await create();
  const a = await join(t, "Alfa");
  const raw = JSON.stringify((await D.db.query("select * from beerpong.tournaments t join beerpong.teams using (code)")).rows);
  assert.ok(!raw.includes(t.key) && !raw.includes(a.token));
  const seen = JSON.stringify(await D.rpc("bp_get", { p_code: t.code, p_team: a.team, p_token: a.token }));
  assert.ok(!/hash|token|"key"/.test(seen));
});

test("joining: code in any case, trimmed name, duplicates, blanks, full", async () => {
  const t = await create({ p_max: 2 });
  await D.rpc("bp_join", { p_code: t.code.toLowerCase(), p_name: "  Žabky\n ", p_players: ["x".repeat(50), null] });
  await fails(join(t, "žabky"), "name_taken");
  await fails(join(t, "   "), "bad_input");
  await join(t, "Druhí");
  await fails(join(t, "Tretí"), "full");
  const got = await D.rpc("bp_get", { p_code: t.code });
  assert.deepEqual(got.teams.map(x => x.name), ["Žabky", "Druhí"]);
  assert.deepEqual(got.teams[0].players, ["x".repeat(30), ""]);
});

test("locking closes registration and returns the final list", async () => {
  const t = await create();
  const a = await join(t, "Alfa");
  await fails(D.rpc("bp_host_lock", { p_code: t.code, p_key: "zle" }), "bad_key");
  const list = await D.rpc("bp_host_lock", { p_code: t.code, p_key: t.key });
  assert.deepEqual(list.map(x => x.name), ["Alfa"]);
  await fails(join(t, "Beta"), "closed");
  await fails(D.rpc("bp_edit_team", { p_code: t.code, p_team: a.team, p_token: a.token, p_name: "X", p_players: [] }), "closed");
});

test("a team edits only itself", async () => {
  const t = await create();
  const a = await join(t, "Alfa"), b = await join(t, "Beta");
  await fails(D.rpc("bp_edit_team", { p_code: t.code, p_team: b.team, p_token: a.token, p_name: "X", p_players: [] }), "bad_key");
  await fails(D.rpc("bp_edit_team", { p_code: t.code, p_team: a.team, p_token: a.token, p_name: "BETA", p_players: [] }), "name_taken");
  await D.rpc("bp_edit_team", { p_code: t.code, p_team: a.team, p_token: a.token, p_name: "Gama", p_players: ["1", "2"] });
  assert.equal((await D.rpc("bp_get", { p_code: t.code })).teams[0].name, "Gama");
});

test("every host function refuses a wrong key", async () => {
  const t = await create(), bad = { code: t.code, key: "x", state_rev: 1 };
  await fails(push(bad, empty), "bad_key");
  await fails(D.rpc("bp_host_get", { p_code: t.code, p_key: "x" }), "bad_key");
  await fails(D.rpc("bp_host_team", { p_code: t.code, p_key: "x", p_team: null, p_name: "X", p_players: [] }), "bad_key");
  await fails(D.rpc("bp_host_remove", { p_code: t.code, p_key: "x", p_team: "t1" }), "bad_key");
  await fails(D.rpc("bp_host_close", { p_code: t.code, p_key: "x" }), "bad_key");
});

test("results come only from a team in the match, while it is unrecorded", async () => {
  const t = await create();
  const a = await join(t, "A"), b = await join(t, "B"), c = await join(t, "C");
  let s = await push(t, playing(a, b));
  await submit(t, a);
  await submit(t, b, { p_result: { ...R, cupsB: 8 } });
  await fails(submit(t, c), "closed");
  await fails(submit(t, { team: a.team, token: b.token }), "bad_key");
  await fails(submit(t, a, { p_match: "nie" }), "closed");
  for(const bad of [{ ...R, cupsA: -1 }, { ...R, cupsA: 100 }, { ...R, cupsA: 1.5 }, { ...R, cupsA: "<b>" }, { ...R, scorersA: ["x", 1] }, {}]){
    await fails(submit(t, a, { p_result: bad }), "bad_input");
  }
  const host = await D.rpc("bp_host_get", { p_code: t.code, p_key: t.key });
  assert.equal(host.subs.length, 2);
  const see = me => D.rpc("bp_get", { p_code: t.code, p_team: me.team, p_token: me.token });
  assert.equal((await see(a)).subs.length, 2, "both sides see both versions");
  assert.equal((await see(c)).subs.length, 0);
  assert.equal((await D.rpc("bp_get", { p_code: t.code, p_team: a.team, p_token: "x" })).subs.length, 0);

  s = await push({ ...t, state_rev: s.state_rev }, playing(a, b, true));
  assert.equal((await D.rpc("bp_host_get", { p_code: t.code, p_key: t.key })).subs.length, 0);
  await fails(submit(t, a), "closed");
});

test("results can be switched off", async () => {
  const t = await create();
  const a = await join(t, "A"), b = await join(t, "B");
  await push(t, playing(a, b), { p_allow: false });
  await fails(submit(t, a), "closed");
});

test("bracket matches are found too", async () => {
  const t = await create();
  const a = await join(t, "A"), b = await join(t, "B");
  const m = id => ({ id, a: a.team, b: b.team, done: false });
  await push(t, { teams: [], groupMatches: [], bracket: { rounds: [[m("r")]], losers: [[m("l")]], third: m("t"), grandFinal: m("g") } });
  for(const id of ["r", "l", "t", "g"]) await submit(t, a, { p_match: id });
});

test("an outdated host is told instead of overwriting", async () => {
  const t = await create();
  const s = await push(t, { ...empty, n: 1 });
  await fails(push(t, { ...empty, n: 2 }), "conflict");
  await push(t, { ...empty, n: 3 }, { p_force: true });
  const h = await D.rpc("bp_host_get", { p_code: t.code, p_key: t.key, p_rev: s.rev, p_state_rev: s.state_rev });
  assert.equal(h.state.n, 3);
});

test("polling without a change is tiny; a team joining does not outdate the host", async () => {
  const t = await create();
  assert.deepEqual(await D.rpc("bp_get", { p_code: t.code, p_rev: t.rev }), { rev: t.rev });
  await join(t, "A");
  const h = await D.rpc("bp_host_get", { p_code: t.code, p_key: t.key, p_rev: t.rev, p_state_rev: t.state_rev });
  assert.equal(h.state, null);
  await push(t, empty);
});

test("size limits", async () => {
  await create({ p_state: { x: "a".repeat(600000) } });
  await fails(create({ p_state: { x: "a".repeat(1000001) } }), "bad_input");
  await fails(create({ p_state: [] }), "bad_input");
  await fails(create({ p_max: 65 }), "bad_input");
  await fails(create({ p_teams: Array(5).fill({ name: "x" }) }), "bad_input");
});

test("expired tournaments are gone and get deleted", async () => {
  const t = await create();
  await D.db.query("update beerpong.tournaments set expires_at = now() where code = $1", [t.code]);
  await fails(D.rpc("bp_get", { p_code: t.code }), "not_found");
  await fails(join(t, "A"), "not_found");
  await create();
  assert.equal((await D.db.query("select 1 from beerpong.tournaments where code = $1", [t.code])).rows.length, 0);
});

test("creating is limited per address", async () => {
  const from = ip => D.rpc("bp_create", { p_name: "T", p_max: 4, p_allow: true, p_state: empty, p_teams: [] }, { "cf-connecting-ip": ip });
  for(let i = 0; i < 10; i++) await from("1.1.1.1");
  await fails(from("1.1.1.1"), "rate");
  await from("2.2.2.2");
});

test("a result is dropped when the match gets another opponent", async () => {
  const t = await create();
  const [a, b, c] = [await join(t, "Alfa"), await join(t, "Beta"), await join(t, "Gama")];
  const s = await push(t, playing(a, b));
  await submit(t, a);
  await fails(submit(t, a, { p_result: { ...R, a: a.team, b: c.team } }), "closed");
  const same = await push({ ...t, state_rev: s.state_rev }, { ...playing(a, b), note: 1 });
  const subs = () => D.rpc("bp_host_get", { p_code: t.code, p_key: t.key }).then(x => x.subs);
  assert.deepEqual((await subs()).map(x => [x.a, x.b]), [[a.team, b.team]]);
  await push({ ...t, state_rev: same.state_rev }, playing(a, c));
  assert.deepEqual(await subs(), []);
});

test("a repeated sign-up returns the same team, even after the draw", async () => {
  const t = await create();
  const token = "0123456789abcdef".repeat(2);
  const args = { p_code: t.code, p_name: "Alfa", p_players: ["A", "B"], p_token: token };
  const first = await D.rpc("bp_join", args);
  assert.equal(first.token, token);
  await D.rpc("bp_host_lock", { p_code: t.code, p_key: t.key });
  assert.deepEqual(await D.rpc("bp_join", args), first);
  await fails(D.rpc("bp_join", { ...args, p_token: "f".repeat(32) }), "closed");
  await fails(D.rpc("bp_join", { ...args, p_token: "x" }), "bad_input");
  assert.equal((await D.rpc("bp_get", { p_code: t.code })).teams.length, 1);
});

test("names nobody can see are refused, emoji survive", async () => {
  const t = await create();
  for(const n of ["\u200B", "\u200D \uFE0F", "\u3164", "\u202E\u2066"]) await fails(join(t, n), "bad_input");
  await join(t, "👨‍👩‍👧 Rodina");
  await fails(join(t, "Ro\u200Bdina".replace("Ro", "👨‍👩‍👧 Ro")), "name_taken");
  assert.equal((await D.rpc("bp_get", { p_code: t.code })).teams[0].name, "👨‍👩‍👧 Rodina");
});

test("a closed tournament can only be read", async () => {
  const t = await create();
  const [a, b] = [await join(t, "Alfa"), await join(t, "Beta")];
  await push(t, playing(a, b), { p_open: true });
  await submit(t, a);
  await fails(D.rpc("bp_host_close", { p_code: t.code, p_key: "zle" }), "bad_key");
  await D.rpc("bp_host_close", { p_code: t.code, p_key: t.key });
  await fails(submit(t, a), "closed");
  await fails(join(t, "Gama"), "closed");
  const got = await D.rpc("bp_get", { p_code: t.code, p_team: a.team, p_token: a.token });
  assert.deepEqual([got.allow, got.open, got.subs], [false, false, []]);
});
