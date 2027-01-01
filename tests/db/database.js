"use strict";
/* The migration in an in-memory Postgres, called the way Supabase calls it. */
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const MIGRATIONS = path.join(__dirname, "..", "..", "supabase", "migrations");

async function openDatabase(){
  const db = new PGlite();
  await db.exec("create role anon nologin; create role authenticated nologin; grant usage on schema public to anon;");
  for(const f of fs.readdirSync(MIGRATIONS).sort()){
    await db.exec(fs.readFileSync(path.join(MIGRATIONS, f), "utf8"));
  }
  const asAnon = (sql, params, headers = {}) => db.transaction(async tx => {
    await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify(headers)]);
    await tx.exec("set local role anon");
    return tx.query(sql, params);
  });
  /** rpc("bp_get", {p_code:"ABC234"}) — named arguments, like the REST endpoint. */
  async function rpc(fn, args = {}, headers){
    if(!/^bp_[a-z_]+$/.test(fn) || !Object.keys(args).every(k => /^p_[a-z_]+$/.test(k))) throw new Error("bad call");
    const keys = Object.keys(args);
    const json = ["p_state", "p_teams", "p_players", "p_result"];
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}${json.includes(k) ? "::jsonb" : ""}`).join(", ")}) as r`;
    const values = keys.map(k => json.includes(k) && args[k] != null ? JSON.stringify(args[k]) : args[k]);
    return (await asAnon(sql, values, headers)).rows[0].r;
  }
  return { db, rpc, asAnon };
}
module.exports = { openDatabase };
