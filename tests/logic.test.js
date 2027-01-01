"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadApp } = require("./harness.js");

const KEY = "beerpong-turnaj-v1";
const each = (from, to, fn) => { for(let n = from; n <= to; n++) fn(n); };

/* ---------- whole tournaments ---------- */

test("every format finishes, and progress counts exactly the matches played", () => {
  const app = loadApp();
  for(const mode of ["single-group", "groups-bracket", "bracket-only", "double-elim", "swiss"]){
    each(mode === "groups-bracket" ? 4 : 3, 20, n => {
      const r = app.get(`t_setup(${n}, {mode:"${mode}"}); t_playTournament();
        ({ champ: champion(), done: playedMatches().length, total: matchesToPlay().length,
           est: estimateTournament(cfg(), ${n}).matches, group: groupProgress(), finished: tournamentFinished() })`);
      const where = mode + " n=" + n;
      assert.ok(r.champ, where);
      assert.equal(r.finished, true, where);
      assert.equal(r.done, r.total, where);
      assert.equal(r.done, r.est, where);
      assert.equal(r.group.done, r.group.total, where);
    });
  }
});

/* ---------- standings ---------- */

const cycle = order => `
  state = emptyState(); state.config.mode = "single-group";
  state.teams = ${JSON.stringify(order)}.map(n => ({ id:n, name:n, group:"A" }));
  [["A","B",10,7],["B","C",6,3],["C","A",5,2]].forEach(([a,b,x,y]) =>
    state.groupMatches.push(newMatch({ group:"A", a, b, cupsA:x, cupsB:y, done:true })));
  standings("A").map(r => r.id).join("")`;

test("a three-way cycle is settled by cups scored, whatever the entry order", () => {
  const app = loadApp();
  for(const o of ["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"]){
    assert.equal(app.run(cycle(o.split(""))), "BAC", o);
  }
});

test("two level teams are still separated by their own match", () => {
  const app = loadApp();
  // A and B finish on 3 points and +0; B scored more cups but lost to A.
  assert.equal(app.run(`
    state = emptyState(); state.config.mode = "single-group";
    state.teams = ["B","A","C","D"].map(n => ({ id:n, name:n, group:"A" }));
    [["A","B",5,4],["C","A",3,2],["B","D",9,8]].forEach(([a,b,x,y]) =>
      state.groupMatches.push(newMatch({ group:"A", a, b, cupsA:x, cupsB:y, done:true })));
    standings("A").map(r => r.id).filter(x => x === "A" || x === "B").join("")`), "AB");
});

/* ---------- Swiss ---------- */

test("the Swiss final table shows the same points as the standings", () => {
  const app = loadApp();
  const r = app.get(`t_setup(7, {mode:"swiss", swissRounds:5}); t_playAll();
    ({ table: standings(null).map(r => [r.id, r.points]), final: finalRanking().map(r => [r.id, r.s.points]) })`);
  assert.deepEqual(r.final, r.table);
});

test("Swiss never repeats a pairing and never gives a second bye", () => {
  const app = loadApp();
  each(3, 13, n => {
    for(const rounds of [3, 4, 5, 6, 7]) for(let i = 0; i < 12; i++){
      const pairs = app.get(`t_setup(${n}, {mode:"swiss", swissRounds:${rounds}}); t_playAll(); state.groupMatches.map(t_pair)`);
      assert.equal(new Set(pairs).size, pairs.length, `n=${n} rounds=${rounds}`);
    }
  });
});

const swissRoundOne = `t_setup(8, {mode:"swiss", swissRounds:3});
  state.groupMatches.slice().forEach((m, i) => t_record(m, 10, i));
  var second = () => state.groupMatches.filter(m => m.round === 1).map(t_pair).sort().join();
  var before = second();
  var fixed = state.groupMatches[0];`;

test("correcting a Swiss result re-pairs the next round if nothing was played in it", () => {
  const app = loadApp();
  assert.equal(app.run(swissRoundOne + `
    applyResult(fixed, m => { m.cupsA = 0; m.cupsB = 10; m.done = true; });
    second() !== before && state.groupMatches.length === 8`), true);
  assert.equal(app.dialogs.length, 1);
});

test("declining the re-draw keeps the Swiss pairings but saves the correction", () => {
  const app = loadApp();
  app.sandbox.confirmAnswer = false;
  assert.deepEqual(app.get(swissRoundOne + `
    var ok = applyResult(fixed, m => { m.cupsA = 0; m.cupsB = 10; m.done = true; });
    [ok, second() === before, state.groupMatches[0].cupsB]`), [true, true, 10]);
});

test("a Swiss round with results in it is never re-paired", () => {
  const app = loadApp();
  assert.equal(app.run(swissRoundOne + `
    t_record(state.groupMatches.find(m => m.round === 1), 10, 1);
    applyResult(fixed, m => { m.cupsA = 0; m.cupsB = 10; m.done = true; });
    second() === before`), true);
  assert.equal(app.dialogs.length, 0);
});

/* ---------- brackets ---------- */

test("double elimination keeps rematches out of the early losers rounds", () => {
  const app = loadApp();
  each(5, 24, n => {
    // 8 slots: none in round 2; 16 slots: rounds 2-3; 32 slots: rounds 2-4
    const clean = Math.ceil(Math.log2(n));
    for(let i = 0; i < 15; i++){
      const repeats = app.get(`t_setup(${n}, {mode:"double-elim"}); t_playAll();
        var seen = new Set(), bad = [];
        state.bracket.rounds.flat().filter(m => m.done).forEach(m => seen.add(t_pair(m)));
        state.bracket.losers.slice(0, ${clean - 1}).flat().filter(m => m.done).forEach(m => {
          if(seen.has(t_pair(m))) bad.push(t_pair(m)); seen.add(t_pair(m)); });
        bad`);
      assert.deepEqual(repeats, [], "n=" + n);
    }
  });
});

test("a losers-bracket bye, once shown, is never taken back", () => {
  const app = loadApp();
  each(5, 20, n => {
    for(let i = 0; i < 10; i++) assert.equal(app.run(`t_setup(${n}, {mode:"double-elim"});
      var given = new Set(), revoked = false;
      while(matchQueue().length){
        const q = matchQueue();
        t_random(q[Math.floor(Math.random() * q.length)]);
        state.bracket.losers.flat().forEach(m => { if(m.bye) given.add(m.id); else if(given.has(m.id)) revoked = true; });
      }
      revoked`), false, "n=" + n);
  });
});

test("a double elimination saved by the old version keeps its pairings", () => {
  const app = loadApp();
  assert.equal(app.run(`t_setup(8, {mode:"double-elim"});
    var br = state.bracket; delete br.crossDrops;
    br.rounds[0].forEach(m => t_record(m, 10, 1));
    t_record(br.rounds[1][0], 10, 1);
    br.losers[1][0].b === loserOf(br.rounds[1][0])`), true);
});

test("teams from one group never open the bracket against each other", () => {
  const app = loadApp();
  for(const g of [2, 3, 4]) each(2 * g, 32, n => {
    const r = app.get(`t_setup(${n}, {mode:"groups-bracket", groupCount:${g}}); t_playAll(); buildBracket();
      ({ clash: state.bracket.rounds[0].filter(m => !m.bye && teamById(m.a).group === teamById(m.b).group).length,
         seeds: state.bracket.seeds, order: groupOrder() })`);
    assert.equal(r.clash, 0, `groups=${g} n=${n}`);
    // group winners stay the top seeds
    assert.deepEqual(r.seeds.slice(0, g).sort(), r.order.slice(0, g).sort());
    assert.equal(new Set(r.seeds).size, n);
  });
});

test("three teams get no third-place match", () => {
  const app = loadApp();
  assert.equal(app.run(`t_setup(3, {mode:"bracket-only"}); state.bracket.third`), null);
});

test("third place is open until its match is recorded", () => {
  const app = loadApp();
  const r = app.get(`t_setup(8, {mode:"bracket-only"});
    while(!state.bracket.rounds[2][0].a || !state.bracket.rounds[2][0].b) t_random(matchQueue()[0]);
    var firstInQueue = matchQueue()[0].round;
    t_random(state.bracket.rounds[2][0]);
    var open = { finished: tournamentFinished(), ranks: finalRanking().slice(0, 4).map(r => r.rankLabel) };
    t_random(state.bracket.third);
    ({ firstInQueue, open, finished: tournamentFinished(), ranks: finalRanking().slice(0, 4).map(r => r.rankLabel) })`);
  assert.equal(r.firstInQueue, "third");
  assert.deepEqual(r.open, { finished:false, ranks:["1.", "2.", "3.–4.", "3.–4."] });
  assert.equal(r.finished, true);
  assert.deepEqual(r.ranks, ["1.", "2.", "3.", "4."]);
});

const bracketWithFinal = `t_setup(4, {mode:"bracket-only"}); state.bracket.rounds.flat().forEach(m => t_record(m, 10, 1));
  var semi = state.bracket.rounds[0][0]; var flip = m => { m.cupsA = 1; m.cupsB = 10; };`;

test("a correction that wipes later results asks first", () => {
  const app = loadApp();
  app.sandbox.confirmAnswer = false;
  assert.deepEqual(app.get(bracketWithFinal + `
    [applyResult(semi, flip), state.bracket.rounds[0][0].cupsA, state.bracket.rounds[1][0].done]`), [false, 10, true]);
  assert.equal(app.dialogs.length, 1);
  app.sandbox.confirmAnswer = true;
  assert.deepEqual(app.get(bracketWithFinal + `[applyResult(semi, flip), state.bracket.rounds[1][0].done]`), [true, false]);
});

test("a correction that keeps the winner does not ask", () => {
  const app = loadApp();
  app.run(bracketWithFinal + `applyResult(semi, m => { m.cupsB = 5; })`);
  assert.equal(app.dialogs.length, 0);
});

test("changing a group result marks the bracket seeding as outdated", () => {
  const app = loadApp();
  assert.deepEqual(app.get(`t_setup(8, {mode:"groups-bracket"}); t_playAll(); buildBracket();
    var fresh = bracketOutdated();
    state.groupMatches.forEach(m => { const x = m.cupsA; m.cupsA = m.cupsB; m.cupsB = x; });
    [fresh, bracketOutdated()]`), [false, true]);
});

/* ---------- tables ---------- */

test("a running match keeps its table until it is recorded", () => {
  const app = loadApp();
  for(const mode of ["single-group", "groups-bracket", "bracket-only", "double-elim", "swiss"]) for(const tables of [1, 2, 3, 8]){
    app.run(`t_setup(11, {mode:"${mode}", tables:${tables}});
      for(let i = 0; i < 300; i++){
        const live = nowPlaying();
        if(!live.length) break;
        const teams = live.flatMap(x => [x.match.a, x.match.b]);
        if(new Set(teams).size !== teams.length) throw new Error("team at two tables");
        if(new Set(live.map(x => x.table)).size !== live.length) throw new Error("table used twice");
        if(live.some(x => x.table < 1 || x.table > ${tables} || matchTable(x.match) !== x.table)) throw new Error("table mismatch");
        const pick = live[Math.floor(Math.random() * live.length)];
        t_random(pick.match);
        const after = nowPlaying();
        live.filter(x => x !== pick && !x.match.done).forEach(x => {
          const now = after.find(y => y.match.id === x.match.id);
          if(!now || now.table !== x.table) throw new Error("match moved in ${mode}");
        });
      }`);
  }
});

test("no table stands idle in a bracket with byes", () => {
  const app = loadApp();
  assert.deepEqual(app.get(`t_setup(6, {mode:"bracket-only", tables:2}); nowPlaying().map(x => x.table)`), [1, 2]);
});

test("clearing a result puts the match back on its table", () => {
  const app = loadApp();
  assert.equal(app.run(`t_setup(8, {mode:"single-group", tables:2});
    var x = nowPlaying()[1]; t_record(x.match, 10, 1);
    applyResult(x.match, clearResult);
    nowPlaying().find(y => y.match.id === x.match.id).table === x.table`), true);
});

/* ---------- saved data ---------- */

test("normalizeState rejects files that are not a tournament", () => {
  const app = loadApp();
  for(const bad of [null, 5, {}, { teams:[null] }, { teams:[{ id:"x", name:"X" }], groupMatches:null },
    { teams:[], groupMatches:[{}] }, { teams:[], bracket:{} }, { teams:[{ id:'"><img>', name:"X" }] },
    { teams:[], groupMatches:[{ id:"m", round:0, a:null, b:null, done:true, cupsA:"<b>", cupsB:1 }] }]){
    assert.equal(app.run(`normalizeState(${JSON.stringify(bad)})`), null, JSON.stringify(bad));
  }
});

test("every kind of saved tournament survives a round trip", () => {
  const app = loadApp();
  for(const mode of ["single-group", "groups-bracket", "bracket-only", "double-elim", "swiss"]){
    assert.equal(app.run(`t_setup(7, {mode:"${mode}"}); t_playTournament();
      var json = JSON.stringify(state); JSON.stringify(normalizeState(JSON.parse(json))) === json`), true, mode);
  }
});

test("a tournament from the first version (no config) still loads", () => {
  const app = loadApp();
  const r = app.get(`t_setup(8, {mode:"groups-bracket"}); t_playAll(); buildBracket();
    var old = JSON.parse(JSON.stringify(state)); delete old.config; delete old.startedAt; delete old.bracket.double; delete old.bracket.order;
    old.bracket.seeds = groupOrder();
    state = normalizeState(old); ({ mode: cfg().mode, outdated: bracketOutdated(), total: matchesToPlay().length })`);
  assert.deepEqual(r, { mode:"groups-bracket", outdated:false, total:20 });
});

test("a saved tournament is restored when the page is opened again", () => {
  for(const mode of ["single-group", "groups-bracket", "bracket-only", "double-elim", "swiss"]){
    const first = loadApp();
    first.run(`t_setup(8, {mode:"${mode}"}); t_record(nowPlaying()[0].match, 10, 3); save();`);
    const reopened = loadApp({ storage: Object.fromEntries(first.store) });
    const played = "[state.config, state.teams, state.groupMatches, state.bracket]";
    assert.deepEqual(reopened.get(played), first.get(played), mode);
  }
});

test("an absurd saved estimate is brought back into range", () => {
  const app = loadApp({ storage: { [KEY]: JSON.stringify({ teams:[], groupMatches:[], config:{ mode:"single-group", estimateTeams:1e6, matchMinutes:1e9 } }) } });
  assert.deepEqual(app.get(`[cfg().estimateTeams, cfg().matchMinutes]`), [64, 90]);
});

/* ---------- clock, exports, wording ---------- */

test("the clock stops with the last result", () => {
  const app = loadApp();
  assert.deepEqual(app.get(`t_setup(4, {mode:"bracket-only"});
    while(matchQueue().length) applyResult(matchQueue()[0], m => { m.cupsA = 10; m.cupsB = 1; m.done = true; });
    state.startedAt = Date.now() - 600 * 60000; state.finishedAt = state.startedAt + 90 * 60000;
    [elapsedMinutes()]`), [90]);
  assert.equal(app.run(`applyResult(state.bracket.rounds[1][0], clearResult); state.finishedAt`), null);
});

test("the statistics export is ranked like the final table", () => {
  const app = loadApp();
  for(let i = 0; i < 30; i++) assert.equal(app.run(`t_setup(8, {mode:"groups-bracket"}); t_playTournament(); rankedStats()[0].id === champion()`), true);
});

test("the board table has real numbers in formats without groups", () => {
  const app = loadApp();
  for(const mode of ["bracket-only", "double-elim"]){
    assert.equal(app.run(`t_setup(8, {mode:"${mode}"}); t_record(nowPlaying()[0].match, 10, 2);
      boardPanel("standings").includes("10:2")`), true, mode);
  }
});

test("the board names the knockout round it shows", () => {
  const app = loadApp();
  const r = app.get(`t_setup(8, {mode:"bracket-only"}); boardCfg().panels.bracket = true; var a = boardPanel("bracket");
    t_playAll(); [a.includes("Štvrťfinále"), a.includes("Finále"), boardPanel("bracket").includes("Finále")]`);
  assert.deepEqual(r, [true, false, true]);
});

test("blow-outs are not mentioned anywhere when they are not recorded", () => {
  const app = loadApp();
  const text = app.run(`t_setup(8, {mode:"groups-bracket", trackBlows:false}); t_playTournament(); render();
    ["bracket-body", "results-body", "groups-body"].map(id => document.getElementById(id).innerHTML).join("") + buildPlainText()`);
  assert.doesNotMatch(text, /vyfuk/i);
});

test("both languages define the same keys", () => {
  const app = loadApp();
  const r = app.get(`[Object.keys(I18N.sk).sort(), Object.keys(I18N.en).sort()]`);
  assert.deepEqual(r[0], r[1]);
});

test("the ceremony is fully English in English", () => {
  const app = loadApp();
  const metas = app.get(`t_setup(4, {mode:"bracket-only"}); t_playAll(); LANG = "en"; ceremonyCategories()[0].rows.map(r => r.meta)`);
  metas.forEach(m => assert.match(m, /^\d+W \d+T \d+L · \d+ pts$/));
});
