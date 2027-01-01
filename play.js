"use strict";
/* The player's phone (?t=CODE). Reads the hosted tournament, computes standings
   and brackets with the same code as the host, and never saves the tournament
   into this browser: the visitor may have one of their own there. */
window.BeerpongPlay = (() => {
  const O = window.BeerpongOnline;
  const STORE = "beerpong-join-v1";
  const POLL_MS = 4000;

  let code = "", data = null, rev = 0;
  let me = null;               // {team, token} of a signed-up team
  let follow = null;           // team id a spectator follows, or "all"
  let route = "loading";
  let notice = "", fatal = "", staleSince = null, lastOk = null;
  let form = null;             // what is typed into the open form, kept when leaving it with Back
  let joining = null;          // token of a sign-up that may have arrived although its answer did not
  let previous = null;         // {me, follow} to return to if a team link turns out to be invalid
  let polling = false, sending = false;
  let root;

  /* ---------- this phone's memory ---------- */

  function remember(){
    const all = O.readStore(STORE);
    all[code] = { me, follow, joining, at: Date.now() };
    Object.keys(all).sort((x, y) => all[y].at - all[x].at).slice(10).forEach(k => { delete all[k]; });
    O.writeStore(STORE, all);
  }

  const esc_ = v => esc(v == null ? "" : v);
  const t = (key, vars) => esc(tr(key, vars));
  const focusTeam = () => me ? me.team : follow && follow !== "all" ? follow : null;
  const isMine = id => !!me && me.team === id;

  /* ---------- data ---------- */

  async function poll(){
    if(polling || !code || fatal === "not_found" || fatal === "code") return;
    polling = true;
    const asked = { code, team: me && me.team };
    try{
      const d = await O.call("bp_get", { p_code: code, p_rev: rev, p_team: me && me.team, p_token: me && me.token });
      if(asked.code !== code || asked.team !== (me && me.team)) return;
      staleSince = null;
      lastOk = Date.now();
      if(fatal){ fatal = ""; route = "loading"; }
      if(d.state) take(d);
    }catch(e){
      if(e.message === "not_found"){ fatal = e.message; route = "fatal"; }
      else if(!data){ fatal = e.message; route = "fatal"; }
      else staleSince = staleSince || lastOk;
    }finally{
      polling = false;
      refresh();
    }
  }

  function take(d){
    const next = normalizeState(d.state);
    if(!next){ fatal = "server"; route = "fatal"; return; }
    const before = data;
    if(!next.drawn){
      next.teams = d.teams.map(x => ({
        id: x.id, name: x.name, group: null,
        players: [0, 1].map(i => ({ id: null, name: x.players[i] || "" }))
      }));
    }
    state = next;
    data = d;
    rev = d.rev;

    if(me && !d.mine && previous){
      ({ me, follow } = previous);
      previous = null;
      notice = tr("pl.badTeamLink");
      remember();
      rev = 0;
      if(me){ setTimeout(poll, 0); return; }
      route = "loading";
    }
    if(me && d.mine && previous){ previous = null; remember(); }
    if(me && !d.mine){
      me = null;
      notice = tr(before ? "pl.removed" : "pl.badTeamLink");
      route = "entry";
      remember();
    }
    if(follow && follow !== "all" && !teamById(follow)){ follow = null; remember(); }

    const waiting = ["loading", "entry", "join", "lobby", "share"].includes(route);
    if(route === "loading") route = home();
    else if(next.drawn && waiting){ route = home(); if(route === "team") scrollTo(0, 0); }
    else if(!next.drawn && !waiting && route !== "pick") route = home();
    if(route === "result" && !stillOpen(form)){
      notice = tr("pl.resGone");
      route = "team";
    }
  }

  /** The match a result form was opened for still waits for a result, with the same teams. */
  function stillOpen(f){
    const m = f && f.match && findMatch(f.match);
    return !!m && !m.done && m.a === f.a && m.b === f.b;
  }

  /** Where this visitor belongs right now. */
  function home(){
    if(state.drawn) return focusTeam() ? "team" : follow === "all" ? "matches" : "entry";
    return me || follow ? "lobby" : "entry";
  }

  /* ---------- tournament questions ---------- */

  const matchesOf = id => allMatches().filter(m => (m.a === id || m.b === id) && !m.bye);

  /** The next match of a team that has both opponents, or null. */
  function nextMatch(id){
    const mine = matchQueue().filter(m => m.a === id || m.b === id);
    return mine.find(m => m.table) || mine[0] || null;
  }

  /** Could this team still get another match that is not drawn yet? */
  function mayPlayAgain(id){
    if(champion()) return false;
    if(matchesOf(id).some(m => !m.done)) return true;
    if(mode() === "swiss") return !swissComplete();
    if(mode() === "groups-bracket") return !state.bracket;
    return false;
  }

  /**
   * Minutes until each waiting match starts: tables free up when their running
   * match has lasted the usual time, and a team cannot be at two tables.
   */
  function estimateStarts(now){
    const length = cfg().matchMinutes, out = new Map(), teamFree = {};
    const tables = [];
    nowPlaying().forEach(({ match: m }) => {
      const gone = m.since ? Math.max(0, (now - m.since) / 60000) : length / 2;
      const left = Math.max(2, length - gone);
      tables.push(left);
      teamFree[m.a] = teamFree[m.b] = left;
    });
    while(tables.length < tableCount()) tables.push(0);
    upcoming(Infinity).forEach(m => {
      tables.sort((x, y) => x - y);
      const at = Math.max(tables[0], teamFree[m.a] || 0, teamFree[m.b] || 0);
      out.set(m.id, at);
      tables[0] = teamFree[m.a] = teamFree[m.b] = at + length;
    });
    return out;
  }
  const inMinutes = n => n < 3 ? t("pl.any") : t("pl.inMin", { n: n < 10 ? Math.round(n) : Math.round(n / 5) * 5 });

  const subFor = (matchId, team) => ((data && data.subs) || []).find(s => s.match === matchId && s.team === team);

  /* ---------- pieces ---------- */

  const go = (to, label, cls, small) =>
    `<button class="cta ${cls || ""}" data-go="${to}">${label}${small ? `<small>${small}</small>` : ""}</button>`;

  function matchRow_(m, text){
    const own = focusTeam();
    const mine = own && (m.a === own || m.b === own);
    const lose = id => m.done && loserOf(m) === id ? ' class="l"' : "";
    return `<div class="m ${mine ? "mine" : ""}"><span${lose(m.a)}>${esc_(teamName(m.a))}</span>
      <span class="s ${m.done ? "" : "w"}">${m.done ? Number(m.cupsA) + ":" + Number(m.cupsB) : text}</span>
      <span${lose(m.b)}>${esc_(teamName(m.b))}</span></div>`;
  }

  function teamTable(rows, title){
    return `<h2 class="h">${esc(title)}</h2><table class="tbl"><thead><tr><th>#</th><th>${t("col.team")}</th>
      <th>${t("pl.hPlayed")}</th><th>+/−</th><th>${t("pl.hPoints")}</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${r.id === focusTeam() ? "me" : ""}"><td>${i + 1}</td><td>${esc(r.name)}</td>
        <td>${r.played}</td><td>${r.diff > 0 ? "+" : r.diff < 0 ? "−" : ""}${Math.abs(r.diff)}</td><td>${r.points}</td></tr>`).join("")}
      </tbody></table>`;
  }

  /** Standings as [title, rows]; every format has at least one. */
  function tables(){
    if(mode() === "groups-bracket") return groupLetters().map(g => [tr("groups.group", { g }), standings(g)]);
    if(mode() === "single-group") return [[tr("tab.table"), standings(groupLetters()[0])]];
    if(mode() === "swiss") return [[tr("tab.table"), standings(null)]];
    return [[tr("tab.table"), rankedStats()]];
  }
  const tableOf = id => tables().find(([, rows]) => rows.some(r => r.id === id));

  function teamList(list, mark){
    return `<ul class="list">${list.map((x, i) => {
      const who = usesPlayers() ? teamPlayers(teamById(x.id)).map(p => p.name).filter(Boolean).map(esc).join(", ") : "";
      return `<li class="${x.id === mark ? "me" : ""}"><span class="num">${i + 1}</span>
        <span class="g"><b>${esc(x.name)}</b>${who ? `<span>${who}</span>` : ""}</span>
        ${isMine(x.id) ? `<span class="tag">${t("pl.yours")}</span>` : ""}</li>`;
    }).join("")}</ul>`;
  }

  /* ---------- screens ---------- */

  const screens = {
    loading: () => `<main class="narrow"><p class="lead sub" role="status">${t("pl.loading")}</p></main>`,

    fatal: () => `<main class="narrow"><h1 class="big">${t(fatal === "not_found" || fatal === "code" ? "pl.badTitle" : "app.title")}</h1>
      ${fatal === "code" ? "" : `<p class="sub">${esc(O.errorText(new Error(fatal)))}</p>`}
      ${fatal === "not_found" || fatal === "code" ? `<form data-form="code"><label class="f">${t("pl.codeLabel")}
          <input id="p-code" maxlength="6" autocapitalize="characters" autocomplete="off" spellcheck="false" required></label>
          <button class="cta solid">${t("pl.open")}</button></form>`
        : go("retry", t("pl.retry"), "solid")}</main>`,

    entry(){
      const full = state.teams.length >= data.max;
      const canJoin = data.open && !full;
      const info = modeInfo();
      return `<main class="narrow"><h1 class="big">${t(canJoin ? "pl.q" : "app.title")}</h1>
        <p class="sub">${t(canJoin ? "pl.openUntil" : data.open ? "pl.fullNote" : "pl.closed")}</p>
        ${data.open ? `<p class="h">${t("on.count", { n: state.teams.length })}</p>` : `<div class="facts"><div><b>${state.teams.length}</b><span>${t("pl.teams")}</span></div>
          <div><b>${tableCount()}</b><span>${esc(pluralWord(tableCount(), "table"))}</span></div>
          <div><b>${info.groups && info.bracket ? groupLetters().length : info.swiss ? swissRoundCount() || cfg().swissRounds : 1}</b><span>${esc(modeName())}</span></div></div>`}
        ${canJoin ? go("join", t("pl.join"), "solid", t(usesPlayers() ? "pl.joinHint" : "pl.joinHintTeam")) : ""}
        ${go("pick", t("pl.watch"), canJoin ? "" : "solid", t("pl.watchHint"))}</main>`;
    },

    join(){
      const editing = !!me;
      const field = (id, label, value, max) => `<label class="f">${label}
        <input id="${id}" value="${esc(value)}" maxlength="${max}" autocomplete="off" required></label>`;
      return `<main class="narrow"><h1 class="big">${t(editing ? "pl.editTeam" : "pl.join")}</h1>
        <form data-form="team" novalidate><p class="err" role="alert" id="p-err"></p>
        ${field("p-name", t("pl.teamName"), form.name, 40)}
        ${usesPlayers() ? [0, 1].map(i => field("p-player-" + i, t("pl.player", { n: i + 1 }), form.players[i], 30)).join("") : ""}
        <p class="sub">${t("pl.privacy")}</p>
        <button class="cta solid" style="margin-top:22px">${t(editing ? "pl.save" : "pl.submit")}</button>
        ${go(editing ? "lobby" : "entry", t("pl.back")).replace("<button", '<button type="button"')}</form></main>`;
    },

    lobby: () => `<main class="two"><div><h1 class="big lead">${t(me ? "pl.in" : "pl.soon")}</h1>
        <p class="sub" role="status">${t(me ? "pl.waitDraw" : "pl.soonBody")}</p>
        <div class="acts">${me
          ? (data.open ? go("join", t("pl.editTeam"), "small") : "") + go("share", t("pl.share"), "small")
          : data.open && state.teams.length < data.max ? go("join", t("pl.join"), "small") : ""}</div></div>
      <div><h2 class="h">${t("pl.list", { n: state.teams.length })}</h2>${teamList(state.teams, focusTeam())}</div></main>`,

    share: () => `<main class="narrow"><h1 class="big">${t("pl.share")}</h1><p class="sub">${t("pl.shareBody")}</p>
      ${qrSvg(O.joinUrl(code) + "#team=" + me.team + "." + me.token)}${go("home", t("pl.done"), "solid")}</main>`,

    pick: () => `<main class="narrow"><h1 class="big">${t("pl.who")}</h1>
      <button class="cta solid" style="margin-top:22px" data-follow="all">${t("pl.all")}</button>
      ${state.teams.length ? `<h2 class="h">${t("pl.orTeam")}</h2><ul class="list">${state.teams.map(x => `<li>
        <button class="row" data-follow="${x.id}"><span class="g"><b>${esc(x.name)}</b>${usesPlayers()
          ? `<span>${teamPlayers(x).map(p => p.name).filter(Boolean).map(esc).join(", ")}</span>` : ""}</span><span aria-hidden="true">›</span></button></li>`).join("")}</ul>` : ""}</main>`,

    team(){
      const id = focusTeam();
      if(!id) return screens.pick();
      const table = mode() === "bracket-only" || mode() === "double-elim" ? null : tableOf(id);
      const played = matchesOf(id).filter(m => m.done);
      return `<main class="two"><div>${statusCard(id)}
          ${played.length ? `<h2 class="h">${t(me ? "pl.yourMatches" : "pl.theirMatches")}</h2>${played.map(m => matchRow_(m)).join("")}` : ""}
          <p class="sub">${me ? `<button data-go="share">${t("pl.share")}</button>` : `<button data-go="pick">${t("pl.change")}</button>`}</p></div>
        <div>${champion() ? `<h2 class="h">${t("pl.finalRank")}</h2>${teamList(finalRanking(), id)}` : ""}
          ${table ? teamTable(table[1], table[0]) : ""}</div></main>`;
    },

    matches(){
      const now = nowPlaying(), next = upcoming(Infinity), starts = estimateStarts(Date.now());
      const done = playedMatches().reverse();
      return `<main class="two"><div><h2 class="h">${t(champion() && !now.length ? "pl.over" : "pl.now")}</h2>
          ${now.length ? now.map(x => matchRow_(x.match, t("pl.tableAt", { n: x.table }))).join("") : champion() ? "" : `<p class="sub">${t("pl.noneNow")}</p>`}
          ${next.length ? `<h2 class="h">${t("pl.next")}</h2>${next.map(m => matchRow_(m, inMinutes(starts.get(m.id)))).join("")}` : ""}</div>
        <div>${done.length ? `<h2 class="h">${t("pl.played")}</h2>${done.map(m => matchRow_(m)).join("")}` : ""}</div></main>`;
    },

    table: () => `${tableSwitch("table")}<main class="two">${champion() ? `<div><h2 class="h">${t("pl.finalRank")}</h2>${teamList(finalRanking(), focusTeam())}</div>` : ""}
      ${tables().map(([title, rows]) => `<div>${teamTable(rows, title)}</div>`).join("")}</main><p class="sub">${t("pl.legend")}</p>`,

    players(){
      const list = (title, head, rows, key) => `<div><h2 class="h">${t(title)}</h2>${rows.length ? `<table class="tbl"><thead><tr><th>#</th><th>${t("csv.player")}</th><th>${t(head)}</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr class="${r.teamId === focusTeam() ? "me" : ""}"><td>${i + 1}</td><td>${esc(r.name)}<small>${esc(r.teamName)}</small></td><td>${r[key]}</td></tr>`).join("")}</tbody></table>`
        : `<p class="sub">${t("pl.noRecord")}</p>`}</div>`;
      return `${tableSwitch("players")}<main class="two">
        ${tracksScorers() ? list("board.p.scorer", "on.cups", topScorers().filter(r => r.cups), "cups") : ""}
        ${tracksBlowKing() ? list("board.p.blower", "on.blows", topBlowers().filter(r => r.blows), "blows") : ""}</main>`;
    },

    bracket(){
      const br = state.bracket;
      if(!br) return `<main><p class="lead sub">${t("pl.noBracket")}</p></main>`;
      const own = focusTeam();
      const node = m => {
        const side = (id, cups, other) => `<p class="${m.done && winnerOf(m) === id ? "w" : ""}"><span class="${id ? "" : "tbd"}">${
          id ? esc_(teamName(id)) : t(m.bye || (other && neverPlayed(m)) ? "pl.bye" : "pl.tbd")}</span><b>${m.done ? Number(cups) : ""}</b></p>`;
        return `<div class="${own && (m.a === own || m.b === own) ? "mine" : ""}">${side(m.a, m.cupsA, m.b)}${side(m.b, m.cupsB, m.a)}</div>`;
      };
      const round = (title, list) => `<section><h2 class="h">${esc(title)}</h2><div class="ko">${list.map(node).join("")}</div></section>`;
      const shown = list => list.filter(m => !(m.stage === "losers" && neverPlayed(m) && !m.a && !m.b));
      return `<main>${br.double ? `<h2 class="h lead">${t("bracket.upper")}</h2>` : ""}
        <div class="ko-cols">${br.rounds.map((r, i) => round(roundTitle(i, br.rounds.length), r)).join("")}
          ${br.third && !neverPlayed(br.third) ? round(tr("bracket.third"), [br.third]) : ""}</div>
        ${br.losers ? `<h2 class="h lead">${t("bracket.lower")}</h2><div class="ko-cols">${br.losers.map((r, i) =>
          shown(r).length ? round(tr("match.round", { n: i + 1 }), shown(r)) : "").join("")}</div>` : ""}
        ${br.grandFinal ? `<div class="ko-cols">${round(tr("bracket.grand"), [br.grandFinal])}</div>` : ""}</main>`;
    },

    result(){
      const m = findMatch(form.match), r = form.r;
      const mine = m.a === me.team ? "A" : "B", opp = mine === "A" ? "B" : "A";
      const team = s => teamById(s === "A" ? m.a : m.b);
      const step = (key, value, what) => `<div class="st">
        <button type="button" data-by="-1" data-for="${key}" aria-label="${t("pl.less", { what })}">−</button>
        <input type="number" inputmode="numeric" min="0" max="99" id="r-${key}" data-key="${key}" value="${value}" aria-label="${esc(what)}">
        <button type="button" data-by="1" data-for="${key}" aria-label="${t("pl.more", { what })}">+</button></div>`;
      const cups = s => `<div><b>${esc(team(s).name)}</b>${step("cups" + s, r["cups" + s], tr("pl.resCups") + ", " + team(s).name)}</div>`;
      const people = (kind, s, title, small) => `<h2 class="h ${small ? "s" : ""}">${t(title)}</h2>${[0, 1].map(i => `<div class="pl">
        <span>${esc(playerName(team(s), i))}</span>${step(kind + s + "-" + i, r[kind + s][i], tr(title) + ", " + playerName(team(s), i))}</div>`).join("")}
        ${kind === "scorers" ? `<p class="sum" data-sum="${s}" role="status"></p>` : ""}`;
      const extras = (s, other) => [
        tracksScorers() ? people("scorers", s, other ? "pl.resScoredOpp" : "pl.resScored", other) : "",
        tracksBlowKing() ? people("blowers", s, other ? "pl.resBlewOpp" : "pl.resBlew", other) : "",
        tracksBlows() && !tracksBlowKing() ? `<h2 class="h s">${t("pl.resBlows", { team: team(s).name })}</h2>${step("blows" + s, r["blows" + s], tr("on.blows") + ", " + team(s).name)}` : ""
      ].join("");
      const named = tracksScorers() || tracksBlowKing();
      return `<main class="narrow"><h1 class="big">${t("pl.resTitle")}</h1><form data-form="result" novalidate>
        <h2 class="h">${t("pl.resCups")}</h2><div class="score">${cups(mine)}${cups(opp)}</div>
        ${extras(mine, false)}
        ${named ? `<details class="opp" ${form.oppOpen ? "open" : ""}><summary>${t("pl.resOpp", { team: team(opp).name })}</summary>${extras(opp, true)}</details>` : extras(opp, true)}
        <p class="sub">${t("pl.resNote")}${named ? " " + t("pl.resNotePlayers") : ""}</p>
        <p class="err" role="alert" id="p-err"></p>
        <button class="cta solid" id="p-send" style="margin-top:18px">${t("pl.send")}</button>
        ${go("team", t("pl.back")).replace("<button", '<button type="button"')}</form></main>`;
    }
  };

  function tableSwitch(on){
    if(!tracksScorers() && !tracksBlowKing()) return "";
    return `<div class="sw">${[["table", "pl.segTeams"], ["players", "pl.segPlayers"]].map(([to, label]) =>
      `<button data-go="${to}" aria-pressed="${to === on}">${t(label)}</button>`).join("")}</div>`;
  }

  /** The one thing a player opens the page for: what happens next. */
  function statusCard(id){
    const name = teamName(id), mine = isMine(id);
    const card = (live, lead, title, body) => `<section class="now ${live ? "live" : ""}" role="status"><p>${lead}</p><h1 class="big">${title}</h1>${body}</section>`;

    if(champion() && !nextMatch(id)){      // the third-place match may outlast the final
      const row = finalRanking().find(r => r.id === id);
      const s = row.s;
      const place = /^\d+\.$/.test(row.rankLabel) ? t("pl.place", { n: row.rank }) : esc(row.rankLabel);
      return card(true, t("pl.over"), place, `<p>${esc(name)}</p><div class="kv"><div><span>${t("pl.winLoss")}</span><b>${s.wins}:${s.losses}</b></div>
        <div><span>${t("pl.hits")}</span><b>${s.cupsFor}</b></div></div>`);
    }

    const m = nextMatch(id);
    if(!m){
      const more = mayPlayAgain(id);
      return card(false, esc(name), t(more ? "pl.noNext" : "pl.out"),
        `<p>${t(more ? "pl.noNextBody" : mine ? "pl.outBody" : "pl.outBodyOther")}</p>`);
    }
    const opp = teamName(m.a === id ? m.b : m.a);
    const own = mine && subFor(m.id, id);
    const other = mine && subFor(m.id, m.a === id ? m.b : m.a);

    if(own){
      const r = O.relevant(own.result);
      return card(false, t("pl.waitHost"), r.cupsA + " : " + r.cupsB, `<p>${t("pl.vs", { a: teamName(m.a), b: teamName(m.b) })}</p>
        ${O.whoRow(m, r)}<button class="cta" data-result="${m.id}">${t("pl.fixResult")}</button>`) + `<p class="sub">${t("pl.waitHostBody")}</p>`;
    }
    const hint = other ? `<p>${t("pl.oppSent", { score: Number(other.result.cupsA) + ":" + Number(other.result.cupsB) })}</p>` : "";
    const button = mine && data.allow ? `<button class="cta" data-result="${m.id}">${t("pl.record")}</button>` : "";
    if(m.table){
      return card(true, t("pl.playNow"), t(mine ? "pl.goTo" : "pl.playingAt", { n: m.table }),
        `<p>${t("pl.vs", { a: name, b: opp })}</p>${hint}${button}`);
    }
    const place = upcoming(Infinity).findIndex(x => x.id === m.id) + 1;
    return card(false, t("pl.nextOf", { team: name }), t(mine ? "pl.inQueue" : "pl.inQueueOther", { n: place }),
      `<p>${t("pl.against", { team: opp })}</p>${hint}<div class="kv"><div><span>${t("pl.where")}</span><b>${tableCount() === 1 ? t("pl.table", { n: 1 }) : t("pl.freeTable")}</b></div>
        <div><span>${t("pl.estimate")}</span><b>${inMinutes(estimateStarts(Date.now()).get(m.id))}</b></div></div>`)
      + `<p class="sub">${t("pl.estimateNote")}</p>`;
  }

  /* ---------- drawing ---------- */

  const TABS_ = ["team", "matches", "table", "players", "bracket"];

  function page(){
    const title = data ? data.name : tr("app.title");
    document.title = title;
    const nav = data && state.drawn && (TABS_.includes(route) || (route === "pick" && follow)) ? `<nav class="bar">${[
      ["team", me ? "pl.navTeam" : focusTeam() ? "pl.navFollow" : "pl.navTeams"], ["matches", "pl.navMatches"], ["table", "pl.navTable"],
      ...(modeInfo().bracket ? [["bracket", "pl.navBracket"]] : [])
    ].map(([to, label]) => `<button data-go="${to}" ${to === route || (to === "table" && route === "players") ? 'aria-current="page"' : ""}>${t(label)}</button>`).join("")}</nav>` : "";
    const time = staleSince ? new Date(staleSince).toTimeString().slice(0, 5) : "";
    return `<header class="top"><b>${esc(title)}</b><span><button class="lang" data-lang-next="${LANG === "sk" ? "en" : "sk"}" lang="${LANG === "sk" ? "en" : "sk"}">${LANG === "sk" ? "EN" : "SK"}</button>
      ${code && !fatal ? `<span class="code">${esc(code)}</span>` : ""}</span></header>${nav}
      ${staleSince ? `<p class="err" role="status">${t("pl.stale", { time })}</p>` : ""}
      ${notice ? `<p class="err" role="status">${esc(notice)}</p>` : ""}${screens[route]()}`;
  }

  let drawn = "", drawnRoute = "";
  function render(){
    const html = page();
    if(html === drawn) return;
    // keep an opponent section the visitor opened, and the scroll position
    const y = scrollY;
    drawn = html;
    root.innerHTML = html;
    if(route === drawnRoute) scrollTo(0, y);
    drawnRoute = route;
    if(route === "result") sums();
  }

  /** After new data. Open forms are left alone so nothing typed is lost. */
  function refresh(){
    const open = ["join", "result"].includes(route) || fatal === "code" || fatal === "not_found";
    if(open && route === drawnRoute) return;
    render();
  }

  /** Every screen is a step in the browser's history, so Back does not leave the page. */
  function show(next){
    keepForm();
    if(next !== route) history.pushState({ route: next }, "");
    go_(next);
  }

  function onBack(e){
    if(!data || fatal) return;
    keepForm();
    const to = e.state && e.state.route;
    const fits = to === "result" ? !!me && stillOpen(form) && !form.sent
      : to === "join" ? data.open && !!form && form.kind === joinKind()
      : to === "share" ? !!me
      : to === "pick" ? !me
      : state.drawn && TABS_.includes(to) && (to !== "team" || !!focusTeam());
    go_(fits ? to : home());
  }

  function go_(next){
    route = next;
    notice = "";
    render();
    scrollTo(0, 0);
  }

  /* ---------- actions ---------- */

  const joinKind = () => "join" + (me ? me.team : "");

  function openJoin(){
    const own = me && teamById(me.team);
    if(!form || form.kind !== joinKind()){
      form = { kind: joinKind(), name: own ? own.name : "", players: [0, 1].map(i => own ? teamPlayers(own)[i].name : "") };
    }
    show("join");
  }

  function openResult(id){
    const m = findMatch(id);
    if(!m || m.done || !me) return;
    const sent = subFor(id, me.team) || subFor(id, m.a === me.team ? m.b : m.a);
    const r = O.relevant(sent ? sent.result : { cupsA: 0, cupsB: 0, blowsA: 0, blowsB: 0 });
    if(!stillOpen(form) || form.match !== id || form.sent) form = { match: id, a: m.a, b: m.b, r, oppOpen: true };
    show("result");
  }

  /** Live "6 of 10 assigned", and no sending while it does not add up. */
  function sums(){
    let over = false;
    root.querySelectorAll("[data-sum]").forEach(p => {
      const s = p.dataset.sum, total = form.r["cups" + s], named = form.r["scorers" + s][0] + form.r["scorers" + s][1];
      const bad = named > total;
      over = over || bad;
      p.textContent = bad ? tr("pl.resOver", { named, total, over: named - total }) : tr("pl.resSum", { named, total });
      p.classList.toggle("bad", bad);
    });
    const send = document.getElementById("p-send");
    if(send) send.disabled = over || sending;
  }

  function readField(input){
    const n = Math.min(99, Math.max(0, Math.floor(Number(input.value)) || 0));
    const [key, i] = input.dataset.key.split("-");
    if(i === undefined) form.r[key] = n; else form.r[key][Number(i)] = n;
    // with named blow-outs the team total is simply their sum
    if(tracksBlowKing()) ["A", "B"].forEach(s => { form.r["blows" + s] = form.r["blowers" + s][0] + form.r["blowers" + s][1]; });
    return n;
  }

  const fail = text => { const p = document.getElementById("p-err"); if(p){ p.textContent = text; p.scrollIntoView({ block: "center" }); } };

  async function send(work, button){
    if(sending) return;
    sending = true;
    button.disabled = true;
    try{ await work(); }
    catch(e){
      if(e.message === "closed" && route === "result") fail(tr("pl.resGone"));
      else fail(O.errorText(e));
      if(e.message === "closed" || e.message === "bad_key") poll();
    }finally{
      sending = false;
      button.disabled = false;
      if(route === "result") sums();
    }
  }

  function submitTeam(button){
    const value = id => { const el = document.getElementById(id); return el ? el.value.trim() : ""; };
    const name = value("p-name"), players = [value("p-player-0"), value("p-player-1")];
    form = { kind: joinKind(), name, players };
    if(!name || (usesPlayers() && !players.every(Boolean))) return fail(tr("pl.fillAll"));
    send(async () => {
      if(me) await O.call("bp_edit_team", { p_code: code, p_team: me.team, p_token: me.token, p_name: name, p_players: players });
      else{
        const again = !!joining;
        joining = joining || [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, "0")).join("");
        remember();
        try{ me = await O.call("bp_join", { p_code: code, p_name: name, p_players: players, p_token: joining }); }
        catch(e){
          if(e.message !== "offline" && e.message !== "server"){ joining = null; remember(); }
          throw e;
        }
        follow = joining = null;
        remember();
        // the first attempt may have got through under another name
        if(again) await O.call("bp_edit_team", { p_code: code, p_team: me.team, p_token: me.token, p_name: name, p_players: players }).catch(() => {});
      }
      form = null;
      rev = 0;
      route = "loading";
      await settle();
    }, button);
  }

  function submitResult(button){
    const m = findMatch(form.match);
    if(!stillOpen(form)) return fail(tr("pl.resGone"));
    if(!form.r.cupsA && !form.r.cupsB) return fail(tr("pl.resEmpty"));
    const problem = resultProblem(m, form.r);
    if(problem) return fail(problem);
    send(async () => {
      await O.call("bp_submit", { p_code: code, p_team: me.team, p_token: me.token, p_match: m.id, p_result: Object.assign({ a: form.a, b: form.b }, form.r) });
      form.sent = true;
      rev = 0;
      route = "team";
      await settle();
      scrollTo(0, 0);
    }, button);
  }

  /** Fetch fresh data now, even if a regular request is under way. */
  async function settle(){
    while(polling) await new Promise(r => setTimeout(r, 60));
    await poll();
  }

  function open(next){
    code = next;
    const saved = O.readStore(STORE)[code] || {};
    me = saved.me || null;
    follow = saved.follow || null;
    joining = saved.joining || null;
    previous = form = null;
    data = null; rev = 0; fatal = ""; notice = ""; staleSince = null;
    route = "loading";
    const link = /^#team=([\w-]+)\.([0-9a-f]{32})$/.exec(location.hash || "");
    if(link && !(me && me.team === link[1] && me.token === link[2])){
      previous = { me, follow };
      me = { team: link[1], token: link[2] };
      follow = null;
    }
    history.replaceState(null, "", O.joinUrl(code));
    render();
    poll();
  }

  function onClick(e){
    const b = e.target.closest("button");
    if(!b) return;
    const d = b.dataset;
    if(d.langNext){ keepForm(); setLang(d.langNext); }
    else if(d.follow){ follow = d.follow; remember(); show(state.drawn ? (follow === "all" ? "matches" : "team") : "lobby"); }
    else if(d.result) openResult(d.result);
    else if(d.by){
      const input = document.getElementById("r-" + d.for);
      input.value = Math.min(99, Math.max(0, (Number(input.value) || 0) + Number(d.by)));
      readField(input);
      sums();
    }
    else if(d.go === "join") openJoin();
    else if(d.go === "home") show(home());
    else if(d.go === "retry"){ fatal = ""; route = data ? home() : "loading"; render(); poll(); }
    else if(d.go) show(d.go);
  }

  function keepForm(){
    if(route === "join" && document.getElementById("p-name")) form = { kind: joinKind(), name: document.getElementById("p-name").value,
      players: [0, 1].map(i => (document.getElementById("p-player-" + i) || {}).value || "") };
    const opp = root.querySelector(".opp");
    if(opp && form) form.oppOpen = opp.open;
  }

  function start(){
    root = document.getElementById("player-root");
    root.hidden = false;
    root.addEventListener("click", onClick);
    root.addEventListener("input", e => { if(e.target.dataset.key){ readField(e.target); sums(); } });
    root.addEventListener("focusin", e => { if(e.target.dataset.key) e.target.select(); });
    root.addEventListener("focusout", e => { if(e.target.dataset.key) e.target.value = readField(e.target); });
    root.addEventListener("submit", e => {
      e.preventDefault();
      const button = e.submitter || e.target.querySelector("button:not([type=button])");
      const kind = e.target.dataset.form;
      if(kind === "team") submitTeam(button);
      if(kind === "result") submitResult(button);
      if(kind === "code"){
        const next = document.getElementById("p-code").value.trim().toUpperCase();
        if(/^[A-Z0-9]{6}$/.test(next)) open(next);
      }
    });
    const given = O.joinCode();
    if(!O.configured()){ fatal = "server"; route = "fatal"; render(); return; }
    if(/^[A-Z0-9]{6}$/.test(given)) open(given);
    else{ fatal = "code"; route = "fatal"; render(); }

    setInterval(() => { if(!document.hidden) poll(); }, POLL_MS);
    setInterval(() => { if(!document.hidden && data) refresh(); }, 30000);      // estimates age without new data
    document.addEventListener("visibilitychange", () => { if(!document.hidden) poll(); });
    window.addEventListener("online", poll);
    window.addEventListener("popstate", onBack);
  }

  return { start, render, estimateStarts };
})();
