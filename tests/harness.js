"use strict";
/* Loads the script from index.html into a sandbox with a minimal fake page,
   so the tournament logic can be tested without a browser or dependencies. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const source = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));

function fakeElement(){
  return {
    innerHTML: "", textContent: "", value: "", hidden: false, disabled: false,
    dataset: {}, style: { setProperty(){} }, files: [],
    classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    querySelectorAll(){ return []; }, querySelector(){ return null; },
    addEventListener(){}, setAttribute(){}, focus(){}, click(){}
  };
}

/** A fresh copy of the app. `app.run(code)` evaluates inside it. */
function loadApp(options = {}){
  const store = new Map(Object.entries(options.storage || {}));
  const elements = {};
  const dialogs = [];
  const sandbox = {
    console, setTimeout(){ return 0; }, clearTimeout(){}, setInterval(){ return 0; }, clearInterval(){},
    navigator: { language: "sk" },
    location: { hash: options.hash || "", href: "http://localhost/index.html", origin: "http://localhost", protocol: "http:" },
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => { store.set(k, String(v)); }
    },
    confirm(msg){ dialogs.push(msg); return sandbox.confirmAnswer; },
    alert(msg){ dialogs.push(msg); },
    confirmAnswer: true,
    addEventListener(){}, scrollTo(){},
    document: Object.assign(fakeElement(), {
      documentElement: fakeElement(), body: fakeElement(),
      getElementById: id => elements[id] || (elements[id] = fakeElement()),
      querySelector: () => fakeElement(),
      createElement: fakeElement
    })
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  const run = code => vm.runInContext(code, sandbox);
  /** Plain-data result, free of the sandbox's own prototypes. */
  const get = code => JSON.parse(JSON.stringify(run(code) ?? null));

  run(`
    function t_setup(n, config){
      state = emptyState();
      Object.assign(state.config, config);
      for(let i = 0; i < n; i++) state.teams.push({ id:"t" + i, name:"T" + String(i).padStart(2, "0"), group:null });
      drawGroups();
    }
    function t_record(m, a, b){ m.cupsA = a; m.cupsB = b; m.done = true; afterResultChange(m); }
    function t_random(m){
      const low = Math.floor(Math.random() * 10);
      if(Math.random() < .5) t_record(m, 10, low); else t_record(m, low, 10);
    }
    function t_playAll(){
      for(let i = 0; i < 3000; i++){ const q = matchQueue(); if(!q.length) return; t_random(q[0]); }
      throw new Error("tournament never ends");
    }
    function t_playTournament(){
      t_playAll();
      if(mode() === "groups-bracket"){ buildBracket(); t_playAll(); }
    }
    function t_pair(m){ return [m.a, m.b].sort().join("|"); }
  `);
  return { run, get, store, dialogs, elements, sandbox };
}

module.exports = { loadApp };
