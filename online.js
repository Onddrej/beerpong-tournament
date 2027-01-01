"use strict";
/* Online hosting: talking to the server and everything the host sees.
   index.html calls the hooks in window.BeerpongOnline; this file uses its
   globals (state, tr, esc, render...) only after the page has booted.

   The host's own copy of the tournament stays the source of truth. Every change
   is saved locally first and then sent as a whole, so hosting survives a lost
   connection. Only the list of teams before the draw belongs to the server. */
(() => {
  const STORE = "beerpong-online-v1";
  const CLOSING = "beerpong-online-closing-v1";   // abandoned tournaments the server has not been told about
  const POLL_MS = 4000;
  const MAX_TEAMS = 64;                       // what the database accepts, not a choice to make
  const KNOWN_ERRORS = ["not_found", "bad_key", "closed", "full", "name_taken", "bad_input", "conflict", "rate"];
  const api = window.BEERPONG_API || {};

  const params = new URLSearchParams(location.search || "");
  const playerPage = params.has("t");

  /* ---------- server ---------- */

  /** Call a database function. Throws an Error whose message is a code from err.*. */
  async function call(fn, args){
    let res;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 12000);
    try{
      res = await fetch(api.url + "/rest/v1/rpc/" + fn, {
        method: "POST", signal: stop.signal, cache: "no-store",
        headers: { "Content-Type": "application/json", apikey: api.key },
        body: JSON.stringify(args)
      });
      const text = await res.text();
      const body = text ? JSON.parse(text) : null;
      if(res.ok) return body;
      throw new Error(KNOWN_ERRORS.find(c => body && body.message === c) || "server");
    }catch(e){
      throw KNOWN_ERRORS.includes(e.message) || e.message === "server" ? e : new Error(res ? "server" : "offline");
    }finally{
      clearTimeout(timer);
    }
  }
  const errorText = e => tr("err." + (KNOWN_ERRORS.concat("offline", "server").includes(e.message) ? e.message : "server"));

  function readStore(key){
    try{ return JSON.parse(localStorage.getItem(key)) || {}; }catch(e){ return {}; }
  }
  function writeStore(key, value){
    try{ localStorage.setItem(key, JSON.stringify(value)); }catch(e){ /* works until the page is closed */ }
  }

  const pageUrl = () => location.href.split(/[?#]/)[0];
  const joinUrl = code => pageUrl() + "?t=" + code;

  /* ---------- host: this browser's record of the hosted tournament ---------- */

  // {want, name, allow, code, key, stateRev, dirty}
  let rec = readStore(STORE);
  let rev = 0, subs = [];
  let paused = false, connected = true;
  let trouble = "";                           // why retrying will not help: an on.* text
  let refused = null;                         // the version the server would not take
  let pushing = false, pushTimer = null, lastPushed = null;
  let polling = false, epoch = 0;             // epoch: answers requested before a local change are ignored

  const store = () => writeStore(STORE, rec);
  const configured = () => !!(api.url && api.key) && /^https?:$/.test(location.protocol);
  const active = () => !playerPage && !!rec.code && configured();
  const wanted = () => configured() && !!(rec.code || (rec.want && !state.drawn));
  const hostArgs = more => Object.assign({ p_code: rec.code, p_key: rec.key }, more);

  /** What is sent: the tournament without this device's own view of it. */
  function snapshot(){
    const s = JSON.parse(JSON.stringify(state));
    delete s.activeTab;
    delete s.board;
    if(!s.drawn) s.teams = [];                // the lobby list lives on the server
    return s;
  }
  const fingerprint = () => JSON.stringify([snapshot(), rec.name, rec.allow]);

  /** Called after every save. */
  function changed(){
    if(!active() || paused || fingerprint() === lastPushed) return;
    rec.dirty = true;
    store();
    schedulePush(250);
  }
  /** Keep hosting after the whole tournament was replaced by its own backup. */
  function resync(){
    paused = false;
    rev = 0;
    changed();
  }
  function schedulePush(ms){
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => push(false), ms);
  }

  async function push(force){
    if(!active() || pushing || !rec.dirty) return;
    const code = rec.code, sent = fingerprint();
    if(sent === refused && !force) return;
    pushing = true;
    renderFlag();
    let retry = 0;
    try{
      const r = await call("bp_host_push", hostArgs({
        p_state_rev: rec.stateRev, p_force: force, p_state: snapshot(),
        p_name: rec.name, p_max: MAX_TEAMS, p_allow: rec.allow, p_open: !state.drawn
      }));
      if(rec.code !== code) return;
      connected = true;
      trouble = ""; refused = null;
      epoch++;
      rec.stateRev = r.state_rev;
      lastPushed = sent;
      rec.dirty = fingerprint() !== sent;
      store();
      if(rec.dirty) retry = 250;
    }catch(e){
      if(rec.code !== code) return;
      if(e.message === "conflict"){
        if(await merge(code)){ retry = rec.dirty ? 250 : 0; }
        else if(rec.code !== code) return;
        else if(confirm(tr("on.conflict"))){
          rec.dirty = false; rec.stateRev = 0; rev = 0;
          store();
          poll();
        }else{ retry = 1; force = true; }
      }else if(e.message === "offline" || e.message === "server"){
        connected = false;
        retry = POLL_MS;
      }else{
        trouble = e.message === "bad_input" ? "on.tooBig" : "on.gone";     // the local copy stays
        refused = sent;
      }
    }finally{
      pushing = false;
      renderFlag();
      if(retry === 1) push(true);
      else if(retry) schedulePush(retry);
    }
  }

  /**
   * Another device saved first. When this one has only recorded results since
   * the version both know, put them on top of the other version: no question
   * asked, nothing lost. False when it is not that simple.
   */
  async function merge(code){
    const isDone = m => m.done && !m.bye;
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const every = s => [].concat(s.groupMatches || [], ...(s.bracket
      ? [].concat(s.bracket.rounds, s.bracket.losers || [], [[s.bracket.third, s.bracket.grandFinal]]) : [])).filter(Boolean);
    if(!lastPushed) return false;
    const [base, name, allow] = JSON.parse(lastPushed), now = JSON.parse(JSON.stringify(state));
    if(!base.drawn || !now.drawn || name !== rec.name || allow !== rec.allow || !same(base.config, now.config)
      || !same(base.teams, now.teams) || !base.bracket !== !now.bracket) return false;
    const before = new Map(every(base).map(m => [m.id, m])), after = new Map(every(now).map(m => [m.id, m]));
    const result = m => [m.a, m.b, relevant(m)];
    if([...before.values()].some(m => isDone(m) && !(after.has(m.id) && after.get(m.id).done
      && same(result(m), result(after.get(m.id)))))) return false;      // a correction, not just a new result
    const mine = every(now).filter(m => isDone(m) && !(before.has(m.id) && before.get(m.id).done));

    let d;
    try{ d = await call("bp_host_get", hostArgs({ p_rev: 0, p_state_rev: 0 })); }catch(e){ return false; }
    if(rec.code !== code || !d.state || !normalizeState(d.state)) return false;
    if(!same(snapshot(), Object.assign(now, { activeTab: undefined, board: undefined }))) return false;
    Object.assign(rec, { name: d.name, allow: d.allow });
    adopt(d);
    epoch++;
    rev = 0;
    const lost = [];
    mine.forEach(x => {
      const m = findMatch(x.id);
      if(m && m.a === x.a && m.b === x.b){
        if(m.done && same(result(m), result(x))) return;
        if(!m.done && !resultProblem(m, relevant(x)) && recordResult(m, relevant(x))) return;
      }
      lost.push(teamName(x.a) + " " + x.cupsA + ":" + x.cupsB + " " + teamName(x.b));
    });
    save();
    render();
    if(lost.length) alert(tr("on.mergeLost", { list: lost.join("\n") }));
    return true;
  }

  const toLocalTeam = t => ({
    id: t.id, name: t.name, group: null,
    players: [0, 1].map(i => ({ id: t.id + "-p" + i, name: t.players[i] || "" }))
  });

  /** Take over the lobby list. False while the host is typing into it. */
  function setTeams(list){
    const next = list.map(toLocalTeam);
    if(JSON.stringify(next) === JSON.stringify(state.teams)) return true;
    const focus = document.activeElement;
    if(focus && focus.closest && focus.closest("#team-list")) return false;
    state.teams = next;
    cfg().estimateTeams = next.length;        // the format is being chosen for these teams
    save();
    render();
    return true;
  }

  const resultOf = m => m && [m.a, m.b, !!m.done, m.cupsA, m.cupsB, m.blowsA, m.blowsB,
    m.scorersA, m.scorersB, m.blowersA, m.blowersB];

  function adopt(data){
    const next = normalizeState(data.state);
    if(!next) return;
    const open = openMatchId, shown = JSON.stringify(resultOf(findMatch(open)));
    next.activeTab = activeTab;
    if(state.board) next.board = state.board;
    if(!next.drawn) next.teams = data.teams.map(toLocalTeam);
    state = next;
    rec.stateRev = data.state_rev;
    rec.dirty = false;
    lastPushed = null;
    // a dialog being filled in stays, unless its match is no longer the same
    if(!open || !findMatch(open) || JSON.stringify(resultOf(findMatch(open))) !== shown) closeModal();
    lastPushed = fingerprint();
    store();
    save();
    render();
  }

  async function poll(){
    if(!active() || polling) return;
    polling = true;
    const asked = epoch, code = rec.code;
    try{
      const d = await call("bp_host_get", hostArgs({ p_rev: rev, p_state_rev: rec.stateRev }));
      if(asked !== epoch || code !== rec.code) return;
      connected = true;
      if(trouble === "on.gone"){ trouble = ""; refused = null; }
      if(d.subs){
        let complete = true;
        subs = d.subs;
        if(d.state){
          if(rec.dirty) complete = false;     // our own save is on its way, or will report the conflict
          else{ Object.assign(rec, { name: d.name, allow: d.allow }); adopt(d); }
        }
        if(!state.drawn) complete = setTeams(d.teams) && complete;
        // a crash between closing registration and the draw must not leave it closed
        if(!rec.dirty && d.open === !!state.drawn){ rec.dirty = true; store(); schedulePush(0); }
        if(complete) rev = d.rev;
        renderPending();
      }
      if(rec.dirty && !pushing) schedulePush(0);
    }catch(e){
      if(code !== rec.code) return;
      if(e.message === "not_found" || e.message === "bad_key") trouble = "on.gone";
      else connected = false;
    }finally{
      polling = false;
      renderFlag();
    }
  }

  async function create(){
    const btn = document.getElementById("btn-setup-next");
    btn.disabled = true;
    try{
      const teams = state.teams.map(t => ({ name: t.name, players: teamPlayers(t).map(p => p.name) }));
      const name = (rec.name || "").trim() || tr("on.defaultName");
      const allow = rec.allow !== false;
      const r = await call("bp_create", { p_name: name, p_max: MAX_TEAMS, p_allow: allow, p_state: snapshot(), p_teams: teams });
      rec = { want: true, name, allow, code: r.code, key: r.key, stateRev: r.state_rev, dirty: false };
      rev = 0; subs = []; connected = true;
      lastPushed = fingerprint();
      store();
      state.teams = r.teams.map(toLocalTeam);
      if(state.teams.length) cfg().estimateTeams = state.teams.length;
      save();
      render();
      setTab("teams");
    }catch(e){ alert(errorText(e)); }
    finally{ btn.disabled = false; }
  }

  /** Stop hosting here. Players keep the last state; nobody new can join. */
  function detach(){
    paused = false;
    if(!rec.code) return;
    const closing = readStore(CLOSING);
    closing[rec.code] = rec.key;
    writeStore(CLOSING, closing);
    closeOld();
    trouble = ""; refused = null;
    rec = { want: true, name: rec.name, allow: rec.allow };
    rev = 0; subs = []; lastPushed = null;
    clearTimeout(pushTimer);
    store();
  }

  /** Tell the server about tournaments given up here; repeated until it hears. */
  async function closeOld(){
    for(const [code, key] of Object.entries(readStore(CLOSING))){
      try{ await call("bp_host_close", { p_code: code, p_key: key }); }
      catch(e){ if(e.message === "offline" || e.message === "server" || e.message === "rate") continue; }
      const left = readStore(CLOSING);
      delete left[code];
      writeStore(CLOSING, left);
    }
  }

  /** Run a change of the lobby on the server, then show what it really holds. */
  async function lobbyChange(fn, args){
    epoch++;
    try{ await call(fn, hostArgs(args)); }
    catch(e){ alert(errorText(e)); }
    epoch++;
    rev = 0;
    poll();
  }
  const names = team => teamPlayers(team).map(p => p.name);
  const addTeam = team => lobbyChange("bp_host_team", { p_team: null, p_name: team.name, p_players: names(team) });
  function teamEdited(team){
    if(active() && team) lobbyChange("bp_host_team", { p_team: team.id, p_name: team.name, p_players: names(team) });
  }
  async function dropTeam(id){
    try{
      await call("bp_host_remove", hostArgs({ p_team: id }));
      epoch++;
      rev = 0;
      cfg().estimateTeams = state.teams.length - 1;
      removeTeam(id);
    }catch(e){ alert(errorText(e)); }
  }

  /** Close registration, take the final list, draw. */
  async function draw(){
    if(!confirm(tr("on.drawConfirm", { n: plural(state.teams.length, "team"), mode: modeName() }))) return;
    const btn = document.getElementById("btn-draw");
    btn.disabled = true;
    try{
      const list = await call("bp_host_lock", hostArgs());
      epoch++;
      state.teams = list.map(toLocalTeam);
      renderTeams();                          // re-evaluates whether a draw is possible
      if(btn.disabled){
        rec.dirty = true;                     // opens registration again
        store();
        push(false);
        alert(tr("on.drawFew"));
        return;
      }
      startTournament();
    }catch(e){
      alert(errorText(e));
      renderTeamStatus();
    }
  }

  /** Opened through the admin link: #host=CODE.KEY */
  async function openHostLink(){
    const m = /^#host=([A-Za-z0-9]{6})\.([0-9a-f]{32})$/.exec(location.hash || "");
    if(!m) return;
    history.replaceState(null, "", pageUrl());
    const code = m[1].toUpperCase(), key = m[2];
    if(rec.code === code && rec.key === key) return;
    if((state.teams.length || state.drawn) && !confirm(tr("on.takeOver"))) return;
    try{
      const closing = readStore(CLOSING);
      if(closing[code]){ delete closing[code]; writeStore(CLOSING, closing); }
      const d = await call("bp_host_get", { p_code: code, p_key: key, p_rev: 0, p_state_rev: 0 });
      rec = { want: true, name: d.name, allow: d.allow, code, key, stateRev: 0, dirty: false };
      rev = d.rev; subs = d.subs;
      activeTab = d.state.drawn && !d.state.bracket ? "groups" : d.state.bracket ? "bracket" : "teams";
      adopt(d);
    }catch(e){ alert(errorText(e)); }
  }

  /* ---------- host: screens ---------- */

  function renderHost(){
    renderSetupCard();
    renderLobby();
    renderPending();
    renderFlag();
  }

  function renderFlag(){
    const el = document.getElementById("online-flag");
    if(!el) return;
    el.hidden = !active();
    el.classList.toggle("off", !connected || !!trouble);
    el.textContent = trouble ? tr(trouble) : connected ? tr("on.live", { code: rec.code }) : tr("on.waiting");
  }

  function renderSetupCard(){
    const box = document.getElementById("online-setup");
    if(!configured()){ box.innerHTML = ""; return; }
    if(box.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
    if(active()){
      box.innerHTML = `
        <h3 class="setup-h">${tr("on.where")}</h3>
        <div class="ol on-hosting"><b>${esc(tr("on.hosting", { code: rec.code }))}</b>
          <button class="cta small" data-on="lobby">${tr("on.toLobby")}</button></div>`;
      box.querySelector("[data-on=lobby]").onclick = () => setTab("teams");
      return;
    }
    const locked = setupLocked();
    const card = (on, key) => `
      <button class="mode-card" data-where="${key}" aria-pressed="${on}" ${locked ? "disabled" : ""}>
        <span class="mc-tag">${tr("on." + key + "Tag")}</span>
        <span class="mc-name">${tr("on." + key)}</span>
        <span class="mc-how">${tr("on." + key + "How")}</span>
      </button>`;
    box.innerHTML = `
      <h3 class="setup-h">${tr("on.where")}</h3>
      <div class="mode-grid">${card(wanted(), "online")}${card(!wanted(), "local")}</div>
      ${rec.want && !locked ? `
        <div class="opt-grid">
          <div class="opt"><label for="on-name">${tr("on.name")}</label>
            <input class="on-text" id="on-name" maxlength="40" placeholder="${esc(tr("on.defaultName"))}" value="${esc(rec.name || "")}"></div>
          <div class="opt"><label>${tr("on.signup")}</label>
            <div class="seg">${["players", "teams"].map(v =>
              `<button data-signup="${v}" aria-pressed="${usesPlayers() === (v === "players")}">${tr(v === "players" ? "opt.rosterPlayers" : "opt.rosterTeams")}</button>`).join("")}</div>
            <p class="opt-hint">${tr("on.signupHint")}</p></div>
          <div class="opt"><label>${tr("on.allow")}</label>
            <div class="seg">${[true, false].map(v =>
              `<button data-allow="${v}" aria-pressed="${v === (rec.allow !== false)}">${tr(v ? "csv.yes" : "csv.no")}</button>`).join("")}</div>
            <p class="opt-hint">${tr("on.allowHint")}</p></div>
        </div>
        <p class="note">${tr("on.formatLater")}</p>` : ""}`;
    if(locked) return;
    box.querySelectorAll("[data-where]").forEach(b => {
      b.onclick = () => {
        rec.want = b.dataset.where === "online";
        if(rec.want && !state.teams.length) cfg().roster = "players";   // people sign up with names
        store();
        save();
        render();
      };
    });
    const name = document.getElementById("on-name");
    if(name) name.oninput = () => { rec.name = name.value; store(); };
    box.querySelectorAll("[data-signup],[data-allow]").forEach(b => {
      b.onclick = () => {
        if(b.dataset.signup){ cfg().roster = b.dataset.signup; save(); }
        else rec.allow = b.dataset.allow === "true";
        store();
        renderSetupCard();
      };
    });
  }

  function copy(text, btn){
    const label = btn.textContent;
    const done = () => {
      btn.textContent = tr("on.copied");
      setTimeout(() => { btn.textContent = label; }, 1600);
    };
    if(navigator.clipboard && window.isSecureContext){
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    }else fallbackCopy(text, done);
  }

  function renderLobby(){
    const box = document.getElementById("online-lobby");
    if(!active() || state.drawn){
      box.innerHTML = active() ? `<div class="ol on-hosting">${adminMarkup()}</div>` : "";
    }else{
      box.innerHTML = `
        <div class="ol on-lobby">
          <div>
            <h3 class="big">${tr("on.scan")}</h3>
            ${qrSvg(joinUrl(rec.code))}
          </div>
          <div>
            <p class="sub">${esc(tr("on.orCode", { url: pageUrl().replace(/^https?:\/\//, "") + "?t" }))}</p>
            <p class="code huge">${esc(rec.code)}</p>
            <div class="acts">
              <button class="cta small" data-on="tv">${tr("on.toTv")}</button>
              <button class="cta small" data-on="link">${tr("on.copyLink")}</button>
            </div>
            ${adminMarkup()}
            <p class="h" role="status">${tr("on.count", { n: state.teams.length })}</p>
          </div>
        </div>`;
      box.querySelector("[data-on=tv]").onclick = () => { openBoard(); renderBoardTab(); };
      box.querySelector("[data-on=link]").onclick = e => copy(joinUrl(rec.code), e.currentTarget);
    }
    const admin = box.querySelector("[data-on=admin]");
    if(admin) admin.onclick = e => copy(pageUrl() + "#host=" + rec.code + "." + rec.key, e.currentTarget);
  }
  const adminMarkup = () => `
    <div class="warn"><b>${tr("on.adminHead")}</b><br>${tr("on.adminBody")}
      <div class="acts"><button class="cta small" data-on="admin">${tr("on.adminCopy")}</button></div></div>`;

  /** Results sent by teams, grouped by match, still waiting for the host. */
  function pending(){
    const by = new Map();
    subs.forEach(s => {
      const m = findMatch(s.match);
      if(!m || m.done || !isPlayable(m) || (s.team !== m.a && s.team !== m.b)) return;
      if(s.a && (s.a !== m.a || s.b !== m.b)) return;          // sent for a match against somebody else
      if(!by.has(m.id)) by.set(m.id, { m, list: [] });
      by.get(m.id).list.push(s);
    });
    return [...by.values()];
  }

  /** The parts of a result this tournament records, in a fixed shape. */
  function relevant(r){
    const two = x => [0, 1].map(i => Array.isArray(x) && Number.isFinite(x[i]) ? x[i] : 0);
    return {
      cupsA: r.cupsA, cupsB: r.cupsB,
      blowsA: tracksBlows() ? r.blowsA : 0, blowsB: tracksBlows() ? r.blowsB : 0,
      scorersA: tracksScorers() ? two(r.scorersA) : [0, 0], scorersB: tracksScorers() ? two(r.scorersB) : [0, 0],
      blowersA: tracksBlowKing() ? two(r.blowersA) : [0, 0], blowersB: tracksBlowKing() ? two(r.blowersB) : [0, 0]
    };
  }

  const scoreRow = (m, r) => `
    <div class="m"><span class="${r.cupsA < r.cupsB ? "l" : ""}">${esc(teamName(m.a))}</span>
      <span class="s">${Number(r.cupsA)}:${Number(r.cupsB)}</span>
      <span class="${r.cupsB < r.cupsA ? "l" : ""}">${esc(teamName(m.b))}</span></div>`;

  /** "Kubo 6, Mišo 4" for both sides, when players are tracked. */
  function whoRow(m, r){
    const side = (id, scorers, blowers, blows) => {
      const team = teamById(id);
      const list = slots => slots.some(Boolean)
        ? slots.map((n, i) => n ? esc(playerName(team, i)) + " " + Number(n) : "").filter(Boolean).join(", ")
        : tr("on.nobody");
      return [
        tracksScorers() ? `<b>${tr("on.cups")}</b> ${list(scorers)}` : "",
        tracksBlowKing() ? `<b>${tr("on.blows")}</b> ${blows ? list(blowers) : "0"}`
          : tracksBlows() ? `<b>${tr("on.blows")}</b> ${Number(blows)}` : ""
      ].filter(Boolean).join("<br>");
    };
    const a = side(m.a, r.scorersA, r.blowersA, r.blowsA), b = side(m.b, r.scorersB, r.blowersB, r.blowsB);
    return a || b ? `<div class="who"><span>${a}</span><span>${b}</span></div>` : "";
  }

  function renderPending(){
    const box = document.getElementById("online-pending");
    const list = active() ? pending() : [];
    document.title = (list.length ? "(" + list.length + ") " : "") + tr("app.title");
    if(!list.length){ box.innerHTML = ""; return; }

    const html = `<section class="ol on-pending" aria-live="polite">
      <div class="conf"><span>${tr("on.pending")}</span><span>${list.length}</span></div>
      ${list.map(({ m, list: sent }) => {
        const r = sent.map(s => relevant(s.result));
        const fix = `<button class="cta small" data-fix="${m.id}">${tr("on.fix")}</button>`;
        const where = esc(matchLabel(m)) + (matchTable(m) ? " · " + esc(tr("pl.tableAt", { n: matchTable(m) })) : "");
        if(r.length === 1 || JSON.stringify(r[0]) === JSON.stringify(r[1])){
          return `<div class="pend"><p>${where}<br>${r.length === 1
              ? esc(tr("on.sentBy", { team: teamName(sent[0].team) })) : tr("on.sentBoth")}</p>
            ${scoreRow(m, r[0])}${whoRow(m, r[0])}
            <div class="acts"><button class="cta solid small" data-ok="${m.id}" data-team="${esc(sent[0].team)}">${tr("on.confirm")}</button>${fix}</div></div>`;
        }
        const sameScore = r[0].cupsA === r[1].cupsA && r[0].cupsB === r[1].cupsB;
        return `<div class="pend"><p>${where}</p><b>${tr(sameScore ? "on.diffPlayers" : "on.diffScore")}</b>
          ${sent.map((s, i) => `<p class="by">${esc(tr("on.sentBy", { team: teamName(s.team) }))}</p>${scoreRow(m, r[i])}${whoRow(m, r[i])}`).join("")}
          <div class="acts">${sent.map(s => `<button class="cta small" data-ok="${m.id}" data-team="${esc(s.team)}">${
            esc(tr("on.useVersion", { team: teamName(s.team) }))}</button>`).join("")}${fix}</div></div>`;
      }).join("")}
    </section>`;
    if(box.dataset.html === html && box.innerHTML) return;      // do not pull buttons from under a finger
    box.dataset.html = html;
    box.innerHTML = html;

    const sentFor = (match, team) => subs.find(s => s.match === match && (!team || s.team === team));
    box.querySelectorAll("[data-ok]").forEach(b => {
      b.onclick = () => accept(b.dataset.ok, sentFor(b.dataset.ok, b.dataset.team));
    });
    box.querySelectorAll("[data-fix]").forEach(b => {
      b.onclick = () => openModal(b.dataset.fix, relevant(sentFor(b.dataset.fix).result));
    });
  }

  function accept(id, sub){
    const m = findMatch(id);
    if(!m || m.done || !sub) return;
    const r = relevant(sub.result);
    const problem = resultProblem(m, r);
    if(problem){
      openModal(id, r);
      const msg = document.getElementById("m-msg");
      msg.classList.remove("hint");
      msg.textContent = problem;
      return;
    }
    if(!recordResult(m, r)) return;
    save();
    render();
  }

  /** The TV before the draw: a QR code as large as it gets. Null when not hosting. */
  function boardLobby(){
    const r = readStore(STORE);
    if(!r.code || !configured()) return null;
    return `<main class="ol tv">${qrSvg(joinUrl(r.code))}<div>
      <h1 class="big">${tr("on.tvTitle")}</h1>
      <p>${esc(r.name)}, ${tr("on.tvCode")}</p><span class="code">${esc(r.code)}</span>
      <p>${tr("on.count", { n: state.teams.length })}</p>
      <ul>${state.teams.slice(-16).map(t => `<li>${esc(t.name)}</li>`).join("")}</ul></div></main>`;
  }

  async function start(){
    if(!configured()) return;
    if(active() && !rec.dirty) lastPushed = fingerprint();
    await openHostLink();
    renderHost();
    poll();
    closeOld();
    setInterval(() => { poll(); closeOld(); }, POLL_MS);               // also in the background: it feeds the TV
    window.addEventListener("online", poll);
    window.addEventListener("hashchange", async () => { await openHostLink(); renderHost(); poll(); });
  }

  window.BeerpongOnline = {
    isPlayerPage: () => playerPage,
    startPlayer: () => window.BeerpongPlay.start(),
    renderPlayer: () => window.BeerpongPlay.render(),
    active, wanted, start, create, detach, resync, draw, changed, addTeam, teamEdited, removeTeam: dropTeam, boardLobby,
    render: renderHost,
    pause(){ paused = true; }, resume(){ paused = false; },
    // shared with play.js
    call, errorText, configured, readStore, writeStore, joinUrl, pageUrl, scoreRow, whoRow, relevant,
    joinCode: () => (params.get("t") || "").trim().toUpperCase()
  };
})();
