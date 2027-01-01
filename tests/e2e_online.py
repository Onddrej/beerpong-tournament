"""A hosted tournament from the lobby to the champion, in real browser windows:
the host, two teams, a teammate and a spectator.

    python tests/e2e_online.py [folder for screenshots] [tournament | cases | formats | fixes | hosts | large]

Needs Playwright for Python and `npm install` in tests/db. BEERPONG_LIVE=1 runs it
against the real database, which allows 10 new tournaments an hour (formats makes 5)."""
import json, re, subprocess, sys, pathlib
from playwright.sync_api import sync_playwright, expect

HERE = pathlib.Path(__file__).parent
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
ONLY = sys.argv[2] if len(sys.argv) > 2 else None
PARTS = ["tournament", "cases", "formats", "fixes", "hosts", "large"]
PORT = 8791 + (PARTS.index(ONLY) if ONLY else 0)
URL = f"http://localhost:{PORT}/"
EVIL = '<img src=x onerror="window.pwned=1">'
errors = []
expect.set_options(timeout=12000)


def step(text):
    print("-", text, flush=True)


def watch(page, who):
    page.set_default_timeout(10000)
    page.on("pageerror", lambda e: errors.append(f"{who}: {e}"))
    page.on("dialog", lambda d: d.accept())
    return page


def shot(page, name):
    page.evaluate("document.fonts && document.fonts.ready")
    over = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    if over > 0:
        errors.append(f"{name}: page is {over}px wider than the screen")
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def stored(page):
    return page.evaluate("JSON.parse(localStorage.getItem('beerpong-online-v1'))")


def join(page, code, name, players):
    page.goto(URL + "?t=" + code)
    page.click("[data-go=join]")
    page.fill("#p-name", name)
    for i, p in enumerate(players):
        page.fill(f"#p-player-{i}", p)
    page.click("#player-root form button:not([type=button])")


def run(pw):
    browser = pw.chromium.launch()
    phone = dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    new = lambda who, **kw: watch(browser.new_context(locale="sk-SK", **kw).new_page(), who)
    host_ctx = browser.new_context(viewport={"width": 1240, "height": 900}, locale="sk-SK")
    host = watch(host_ctx.new_page(), "host")

    step("host opens a lobby")
    host.goto(URL)
    host.click("[data-where=online]")
    host.fill("#on-name", "Silvester")
    assert not host.locator("#mode-grid").is_visible()
    shot(host, "host-setup")
    host.evaluate("() => { cfg().trackScorers = cfg().trackBlowKing = true; save(); render(); }")
    host.click("#btn-setup-next")
    expect(host.locator(".on-lobby .code")).to_be_visible()
    code, key = stored(host)["code"], stored(host)["key"]

    step("teams sign up; a taken name is refused; a name with HTML is only text")
    a, b = new("team A", **phone), new("team B", **phone)
    a.goto(URL + "?t=" + code)
    expect(a.locator("[data-go=join]")).to_be_visible()
    shot(a, "entry")
    # the visitor's own local tournament must survive
    a.evaluate("localStorage.setItem('beerpong-turnaj-v1', '{\"mine\":1}')")
    join(a, code, "Modrí", ["Kubo", "Mišo"])
    expect(a.locator("#player-root h1")).to_have_text("Ste v hre")
    join(b, code, "Modrí", ["Eva", "Iva"])
    expect(b.locator("#p-err")).to_contain_text("už je prihlásený")
    shot(b, "join-taken")
    b.fill("#p-name", EVIL[:40])
    b.click("#player-root form button:not([type=button])")
    expect(b.locator("#player-root h1")).to_have_text("Ste v hre")
    shot(a, "lobby")

    step("host sees them, adds two teams by hand, renames one, removes one")
    expect(host.locator("#team-list li")).to_have_count(2)
    for name in ["Zelení", "Žltí", "Navyše"]:
        before = host.locator("#team-list li").count()
        host.fill("#team-name", name)
        host.press("#team-name", "Enter")
        expect(host.locator("#team-list li")).to_have_count(before + 1)
    res = host.evaluate("""async () => {
        for(const t of state.teams.slice(2)){ t.players.forEach((p, i) => { p.name = t.name + i; }); Online.teamEdited(t); }
        await new Promise(r => setTimeout(r, 1500));
        const extra = state.teams.find(t => t.name === 'Navyše');
        await Online.removeTeam(extra.id);
        await new Promise(r => setTimeout(r, 1000));
        return state.teams.map(t => [t.name, t.players.map(p => p.name)]);
    }""")
    assert len(res) == 4 and res[3] == ["Žltí", ["Žltí0", "Žltí1"]], res
    shot(host, "host-lobby")
    with host_ctx.expect_page() as tv_info:
        host.click("[data-on=tv]")
    tv = watch(tv_info.value, "tv")
    expect(tv.locator(".ol.tv .qr")).to_be_visible()
    shot(tv, "tv-lobby")

    step("teammate opens the team link, a spectator follows")
    a.click("[data-go=share]")
    shot(a, "share")
    joined = a.evaluate("JSON.parse(localStorage.getItem('beerpong-join-v1'))")[code]["me"]
    a.click("[data-go=home]")
    mate, fan = new("teammate", **phone), new("spectator", **phone)
    mate.goto(f"{URL}?t={code}#team={joined['team']}.{joined['token']}")
    expect(mate.locator("#player-root h1")).to_have_text("Ste v hre")
    assert "#" not in mate.url, mate.url
    fan.goto(URL + "?t=" + code)
    fan.click("[data-go=pick]")
    shot(fan, "pick")
    fan.click("[data-follow=all]")

    step("draw")
    # the format is picked only now, for the teams that came
    host.click("#btn-format")
    assert host.evaluate("cfg().estimateTeams") == 4
    host.click("#btn-setup-next")
    expect(host.locator(".on-lobby")).to_be_visible()
    host.click("#btn-draw")
    for p in (a, b, mate):
        expect(p.locator(".now")).to_be_visible()
    expect(fan.locator(".bar")).to_be_visible()
    assert host.evaluate("state.drawn") is True
    late = new("late", **phone)
    late.goto(URL + "?t=" + code)
    expect(late.locator("[data-go=pick]")).to_be_visible()
    assert late.locator("[data-go=join]").count() == 0
    shot(a, "team-next")

    step("both teams send different versions of one match, the host picks")
    # redraw until the two teams with phones play each other right away
    host.evaluate("""() => { const [x, y] = [%r, %r];
        for(let i = 0; i < 500; i++){ if(nowPlaying().some(({match: m}) => m.a + m.b === x + y || m.a + m.b === y + x)) return; startTournament(); }
        throw new Error("never met"); }""" % tuple(p.evaluate(
            "Object.values(JSON.parse(localStorage.getItem('beerpong-join-v1')))[0].me.team") for p in (a, b)))
    # the phones may still show the previous draw, where Modrí play somebody else
    for p in (a, b):
        p.wait_for_function("id => !!findMatch(id)", arg=host.evaluate("matchQueue()[0].id"))
    for p in (a, b):
        expect(p.locator(".now.live")).to_contain_text("Modrí proti" if p is a else "proti Modrí")
    for p, mine, theirs in ((a, 10, 7), (b, 8, 10)):
        p.click("[data-result]")
        fields = p.locator(".score input")
        fields.nth(0).fill(str(mine)); fields.nth(1).fill(str(theirs))
        if p is a:
            p.locator("[data-key='scorersA-0'],[data-key='scorersB-0']").first.fill("99")
            expect(p.locator("#p-send")).to_be_disabled()
            shot(p, "result-over")
            p.locator("[data-key='scorersA-0'],[data-key='scorersB-0']").first.fill("0")
        shot(p, "result")
        p.click("#p-send")
        expect(p.locator(".now h1")).to_contain_text(":")
    shot(a, "sent")
    expect(host.locator(".pend").first).to_be_visible()
    shot(host, "host-pending")
    n = host.evaluate("playedMatches().length")
    expect(host.locator(".pend b").first).to_have_text("Tímy poslali rôzne výsledky")
    host.locator("[data-ok]", has_text="Modrí").click()
    assert host.evaluate("playedMatches().length") == n + 1
    assert host.evaluate("(() => { const m = playedMatches()[0]; return teamName(winnerOf(m)) + Math.max(m.cupsA, m.cupsB) + Math.min(m.cupsA, m.cupsB); })()") == "Modrí107"
    expect(host.locator(".pend")).to_have_count(0)

    step("the network drops: the host keeps recording, phones say so, all catches up")
    host_ctx.route("**/rest/**", lambda route: route.abort())
    a.context.set_offline(True)
    expect(a.locator(".err")).to_contain_text("Bez spojenia", timeout=15000)
    shot(a, "offline")
    host.evaluate("""() => { const m = matchQueue()[0];
        recordResult(m, {cupsA:10,cupsB:3,blowsA:0,blowsB:0,scorersA:[0,0],scorersB:[0,0],blowersA:[0,0],blowersB:[0,0]}); save(); render(); }""")
    expect(host.locator("#online-flag")).to_contain_text("Bez spojenia", timeout=15000)
    host.reload()   # what was not sent yet must survive a reload
    host_ctx.unroute("**/rest/**")
    a.context.set_offline(False)
    done = host.evaluate("playedMatches().length")
    assert done >= n + 2, done
    fan.click("[data-go=matches]")
    expect(fan.locator(".m .s:not(.w)")).to_have_count(done, timeout=15000)
    shot(fan, "matches")

    step("a second device takes over with the admin link")
    other = new("second host", viewport={"width": 1240, "height": 900})
    other.goto(f"{URL}#host={code}.{key}")
    expect(other.locator("#online-flag")).to_contain_text(code)
    assert other.evaluate("playedMatches().length") == done
    assert key not in other.url
    other.close()

    step("play to the end")
    host.evaluate("""async () => {
        const all = () => { for(let i = 0; i < 99; i++){ const m = matchQueue()[0]; if(!m) return;
          recordResult(m, {cupsA:10,cupsB:i % 9,blowsA:1,blowsB:0,scorersA:[6,4],scorersB:[0,0],blowersA:[1,0],blowersB:[0,0]}); } };
        all(); if(mode() === 'groups-bracket'){ buildBracket(); all(); } save(); render(); }""")
    assert host.evaluate("!!champion()")
    for tab in ("table", "bracket", "players"):
        if tab == "players":
            a.click("[data-go=table]")
        if a.locator(f"[data-go={tab}]").count():
            a.locator(f"[data-go={tab}]").first.click()
            a.wait_for_timeout(4500 if tab == "table" else 200)
            shot(a, tab)
    a.click("[data-go=team]")
    expect(a.locator(".now")).to_contain_text("Turnaj sa skončil")
    shot(a, "end")
    wide = new("desktop", viewport={"width": 1240, "height": 900})
    wide.goto(f"{URL}?t={code}#team={joined['team']}.{joined['token']}")
    expect(wide.locator(".now")).to_be_visible()
    shot(wide, "end-desktop")

    assert a.evaluate("localStorage.getItem('beerpong-turnaj-v1')") == '{"mine":1}', "a phone overwrote a local tournament"
    for p in (a, b, host, fan, tv):
        assert not p.evaluate("window.pwned"), "HTML in a team name was executed"
    browser.close()


def cast(pw):
    browser = pw.chromium.launch()
    phone = dict(viewport={"width": 320, "height": 640}, is_mobile=True, has_touch=True)
    new = lambda who, **kw: watch(browser.new_context(locale="sk-SK", **kw).new_page(), who)
    host = new("host", viewport={"width": 390, "height": 844})

    def lobby(teams, **config):
        host.goto(URL)
        host.evaluate("""cfg => { state = emptyState(); Object.assign(state.config, cfg); save(); render(); }""", config)
        if host.locator("[data-where=online]").count():
            host.click("[data-where=online]")
        host.evaluate("cfg => { Object.assign(state.config, cfg); save(); render(); }", config)
        host.evaluate("""n => { for(let i = 0; i < n; i++) state.teams.push({id: "x" + i, name: "Tím " + (i + 1), group: null,
            players: [{id: "x" + i + "a", name: "P" + i}, {id: "x" + i + "b", name: "Q" + i}]}); save(); render(); }""", teams)
        host.click("#btn-setup-next")
        expect(host.locator(".on-lobby .code")).to_be_visible()
        return stored(host)

    return browser, phone, new, host, lobby


def cases(pw):
    """What goes wrong at a real party."""
    browser, phone, new, host, lobby = cast(pw)

    step("host deletes a team that has the page open")
    rec = lobby(3)
    code = rec["code"]
    p = new("deleted team", **phone)
    join(p, code, "Duchovia", ["Ja", "Ty"])
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")
    expect(host.locator("#team-list li")).to_have_count(4)
    host.evaluate("Online.removeTeam(state.teams[3].id)")
    expect(p.locator(".err")).to_contain_text("odstránil")
    expect(p.locator("[data-go=join]")).to_be_visible()

    step("a team joins while the host is typing into the list")
    field = host.locator("#team-list input").first
    field.focus()
    field.press("End")
    field.press_sequentially(" X")
    join(p, code, "Duchovia", ["Ja", "Ty"])
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")
    host.wait_for_timeout(4500)
    assert field.input_value() == "Tím 1 X", field.input_value()
    field.blur()
    expect(host.locator("#team-list li")).to_have_count(4)
    expect(host.locator("#team-list input").first).to_have_value("Tím 1 X")

    step("the team edits itself")
    p.click("[data-go=join]")
    p.fill("#p-name", "Duchovia 2")
    p.click("#player-root form button:not([type=button])")
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")
    expect(p.locator(".list")).to_contain_text("Duchovia 2")

    step("draw, then the host removes a team: registration opens again")
    host.click("#btn-draw")
    expect(p.locator(".now")).to_be_visible()
    host.evaluate("Online.removeTeam(state.teams[0].id)")
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")
    expect(host.locator("#team-list li")).to_have_count(3)
    late = new("late team", **phone)
    join(late, code, "Meškáme", ["A", "B"])
    expect(late.locator("#player-root h1")).to_have_text("Ste v hre")
    expect(host.locator("#team-list li")).to_have_count(4)

    step("two devices host at once: the older one takes the newer version")
    host.click("#btn-draw")
    expect(p.locator(".now")).to_be_visible()
    other = new("second host", viewport={"width": 1240, "height": 900})
    other.goto(f"{URL}#host={code}.{rec['key']}")
    expect(other.locator("#online-flag")).to_contain_text(code)
    write = """n => { const m = matchQueue()[0]; recordResult(m, {cupsA:10,cupsB:n,blowsA:0,blowsB:0,
        scorersA:[0,0],scorersB:[0,0],blowersA:[0,0],blowersB:[0,0]}); save(); render(); }"""
    host.route("**/rest/**", lambda route: route.abort())
    other.evaluate(write, 1)
    other.wait_for_timeout(800)
    host.evaluate(write, 2)
    host.unroute("**/rest/**")
    host.wait_for_function("playedMatches().length === 1 && playedMatches()[0].cupsB === 1")
    host.wait_for_timeout(600)
    assert other.evaluate("playedMatches()[0].cupsB") == 1

    step("a new tournament here leaves the old one readable and closed")
    host.evaluate("document.getElementById('btn-reset').click()")
    assert "code" not in stored(host)
    p.wait_for_timeout(4500)
    assert p.locator(".now").count() == 1

    browser.close()


RECORD = """([id, x, y]) => { const m = id ? findMatch(id) : matchQueue()[0];
    const ok = recordResult(m, {cupsA:x,cupsB:y,blowsA:0,blowsB:0,scorersA:[0,0],scorersB:[0,0],blowersA:[0,0],blowersB:[0,0]});
    save(); render(); return ok; }"""
FINAL = "(() => { const m = state.bracket.rounds[1][0]; return [m.id, m.a, m.b]; })()"


def fixes(pw):
    """Everything the independent check found, one step each."""
    browser, phone, new, host, lobby = cast(pw)
    me = lambda p, code: p.evaluate("c => JSON.parse(localStorage.getItem('beerpong-join-v1'))[c].me", code)

    step("a sign-up whose answer is lost can be repeated; no second team, no lock-out")
    rec = lobby(0, mode="bracket-only", roster="teams", tables=2)
    code = rec["code"]
    teams = {}
    lost = new("lost reply", **phone)
    seen = []
    def swallow(route):
        seen.append(1)
        if len(seen) == 1:
            route.fetch(); route.abort()
        else:
            route.continue_()
    lost.route("**/rpc/bp_join", swallow)
    join(lost, code, "Stratení", [])
    expect(lost.locator("#p-err")).not_to_be_empty()
    lost.reload()
    lost.click("[data-go=join]")
    lost.fill("#p-name", "Nájdení")
    lost.click("#player-root form button:not([type=button])")
    expect(lost.locator("#player-root h1")).to_have_text("Ste v hre")
    expect(host.locator("#team-list li")).to_have_count(1)
    expect(host.locator("#team-list input").first).to_have_value("Nájdení")
    teams[me(lost, code)["team"]] = lost

    step("Back stays in the app and keeps what was typed; the first load heals itself")
    p = new("back", **phone)
    p.route("**/rest/**", lambda route: route.abort())
    p.goto(URL + "?t=" + code)
    expect(p.locator("[data-go=retry]")).to_be_visible()
    p.unroute("**/rest/**")
    expect(p.locator("[data-go=join]")).to_be_visible(timeout=9000)
    p.click("[data-go=join]")
    p.fill("#p-name", "Rozpísaní")
    p.go_back()
    expect(p.locator("[data-go=join]")).to_be_visible()
    p.go_forward()
    assert p.input_value("#p-name") == "Rozpísaní"
    p.click("#player-root form button:not([type=button])")
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")
    teams[me(p, code)["team"]] = p
    p.go_back()
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")

    step("a broken team link does not sign the phone out; an invisible name is refused")
    mine = me(p, code)
    p.goto("about:blank")
    p.goto(f"{URL}?t={code}#team=tdeadbeef.{'0' * 32}")
    expect(p.locator("#player-root h1")).to_have_text("Ste v hre")
    expect(p.locator(".err").first).to_be_visible()
    assert me(p, code) == mine
    q = new("third", **phone)
    join(q, code, "\u200b", [])
    expect(q.locator("#p-err")).not_to_be_empty()
    q.fill("#p-name", "Tretí")
    q.click("#player-root form button:not([type=button])")
    expect(q.locator("#player-root h1")).to_have_text("Ste v hre")
    teams[me(q, code)["team"]] = q
    r = new("fourth", **phone)
    join(r, code, "Štvrtí", [])
    expect(r.locator("#player-root h1")).to_have_text("Ste v hre")
    teams[me(r, code)["team"]] = r

    step("a result is not offered for other opponents than it was sent for")
    expect(host.locator("#team-list li")).to_have_count(4)
    host.click("#btn-draw")
    expect(r.locator(".now")).to_be_visible()
    semis = host.evaluate("state.bracket.rounds[0].map(m => [m.id, m.a, m.b])")
    for s in semis:
        host.evaluate(RECORD, [s[0], 10, 2])
    final = host.evaluate(FINAL)
    winner = teams[final[1]]
    winner.wait_for_function("([id, a, b]) => { const m = findMatch(id); return m && m.a === a && m.b === b; }", arg=final)
    expect(winner.locator(".now")).to_contain_text(host.evaluate("teamName(%r)" % final[2]))
    winner.click("[data-result]")
    winner.click("#p-send")
    expect(winner.locator("#p-err")).to_contain_text("Zapíš")          # an untouched form
    fields = winner.locator(".score input")
    fields.nth(0).fill("10"); fields.nth(1).fill("5")
    winner.go_back()
    expect(winner.locator(".now")).to_be_visible()
    winner.click("[data-result]")
    assert winner.locator(".score input").nth(0).input_value() == "10"
    winner.click("#p-send")
    expect(host.locator(".pend")).to_have_count(1)
    winner.click("[data-result]")                                      # correcting it while the opponent changes
    host.evaluate(RECORD, [semis[1][0], 3, 10])
    assert host.evaluate(FINAL)[2] != final[2]
    expect(host.locator(".pend")).to_have_count(0)
    expect(winner.locator(".err").first).to_contain_text("medzitým")
    expect(winner.locator("[data-result]")).to_be_visible()
    assert "5" not in winner.inner_text(".now h1")
    host.wait_for_timeout(4500)
    assert host.locator(".pend").count() == 0

    step("third place is still played and sent after the final")
    assert host.evaluate(RECORD, [final[0], 10, 5])
    third = host.evaluate("[state.bracket.third.id, state.bracket.third.a, state.bracket.third.b]")
    t3 = teams[third[1]]
    expect(winner.locator(".now")).to_contain_text("Turnaj sa skončil")
    t3.click("[data-go=matches]")
    expect(t3.locator("main h2").first).not_to_contain_text("skončil")
    t3.click("[data-go=team]")
    t3.click("[data-result]")
    t3.locator(".score input").nth(0).fill("10")
    t3.click("#p-send")
    host.click("[data-ok]")
    expect(t3.locator(".now")).to_contain_text("Turnaj sa skončil")

    step("its own backup keeps the hosting, another one ends it and the phones know")
    backup = host.evaluate("JSON.stringify({state})")
    load = lambda data: host.set_input_files("#import-file", {"name": "z.json", "mimeType": "application/json", "buffer": data.encode()})
    host.evaluate("""id => { const m = findMatch(id); m.done = false; m.cupsA = m.cupsB = null; save(); render(); }""", third[0])
    expect(t3.locator("[data-result]")).to_be_visible()
    load(backup)
    expect(t3.locator("[data-result]")).to_have_count(0)
    assert stored(host)["code"] == code
    other = json.loads(backup)
    for i, x in enumerate(other["state"]["teams"]):
        x["name"] = "Iný %d" % i
    other = json.loads(json.dumps(other).replace(third[1], "zzz"))
    host.evaluate("""id => { const m = findMatch(id); m.done = false; m.cupsA = m.cupsB = null; save(); render(); }""", third[0])
    expect(t3.locator("[data-result]")).to_be_visible()
    host.route("**/rest/**", lambda route: route.abort())              # offline at that very moment
    load(json.dumps(other))
    host.wait_for_function("!JSON.parse(localStorage.getItem('beerpong-online-v1')).code")
    host.wait_for_timeout(500)
    host.unroute("**/rest/**")
    expect(t3.locator("[data-result]")).to_have_count(0)
    assert host.evaluate("localStorage.getItem('beerpong-online-closing-v1')") == "{}"

    step("a fresh device can load a backup; limits and formulas")
    fresh = new("fresh", viewport={"width": 390, "height": 844})
    fresh.goto(URL)
    expect(fresh.locator("#btn-setup-import")).to_be_visible()
    shot(fresh, "fresh-setup")
    with fresh.expect_file_chooser() as chosen:
        fresh.click("#btn-setup-import")
    chosen.value.set_files({"name": "z.json", "mimeType": "application/json", "buffer": backup.encode()})
    fresh.wait_for_function("state.drawn && state.teams.length === 4")
    assert fresh.locator("#btn-setup-import").is_hidden()
    assert fresh.evaluate("[csvCell('=1+1'), csvCell('@x'), csvCell(-3), csvCell('+2'), csvCell('Modrí')]") == ["'=1+1", "'@x", "-3", "+2", "Modrí"]
    assert fresh.evaluate("resultProblem(allMatches()[0], {cupsA:5000,cupsB:1,scorersA:[0,0],scorersB:[0,0],blowersA:[0,0],blowersB:[0,0]})")

    browser.close()


def hosts(pw):
    browser, phone, new, host, lobby = cast(pw)
    step("two hosts: an open dialog survives, results recorded at once are merged")
    rec = lobby(6, mode="single-group", roster="teams", tables=3)
    host.click("#btn-draw")
    host.wait_for_function("state.drawn")
    host.wait_for_timeout(1200)
    two = new("second host", viewport={"width": 1240, "height": 900})
    two.goto(f"{URL}#host={rec['code']}.{rec['key']}")
    expect(two.locator("#online-flag")).to_contain_text(rec["code"])
    asked = []
    for h in (host, two):
        h.on("dialog", lambda d: asked.append(d.message))
    ids = host.evaluate("matchQueue().slice(0, 3).map(m => m.id)")
    two.evaluate("id => openModal(id)", ids[0])
    box = two.locator("#overlay input[type=number]").first
    box.fill("7")
    host.evaluate(RECORD, [ids[1], 10, 4])
    two.wait_for_function("playedMatches().length === 1", timeout=9000)
    assert two.locator("#overlay.on").count() == 1 and box.input_value() == "7"
    host.evaluate(RECORD, [ids[0], 10, 1])
    expect(two.locator("#overlay.on")).to_have_count(0)                # the same match was recorded elsewhere
    host.route("**/rest/**", lambda route: route.abort())
    two.evaluate(RECORD, [ids[2], 10, 2])
    two.wait_for_timeout(900)
    later = host.evaluate("matchQueue().find(m => m.id !== %r).id" % ids[2])
    host.evaluate(RECORD, [later, 3, 10])
    host.unroute("**/rest/**")
    for h in (host, two):
        h.wait_for_function("playedMatches().length === 4", timeout=12000)
    assert host.evaluate("findMatch(%r).cupsB" % ids[2]) == 2 and two.evaluate("findMatch(%r).cupsA" % later) == 3
    assert not asked, asked
    browser.close()


def large(pw):
    """The largest tournament the lobby accepts, all in one group."""
    browser, phone, new, host, lobby = cast(pw)
    step("64 teams in one group reach the phones, before and after 2016 matches")
    code = lobby(64, mode="single-group", roster="players", trackScorers=True, trackBlowKing=True)["code"]
    fan = new("fan", **phone)
    fan.goto(URL + "?t=" + code)
    host.click("#btn-draw")
    fan.wait_for_function("state.drawn", timeout=20000)
    host.evaluate("""() => { state.groupMatches.forEach(m => Object.assign(m, {cupsA:10,cupsB:5,done:true,table:1,
        blowsA:0,blowsB:0,scorersA:[5,5],scorersB:[3,2],blowersA:[0,0],blowersB:[0,0]})); save(); render(); }""")
    fan.wait_for_function("playedMatches().length === 2016", timeout=30000)
    expect(host.locator("#online-flag")).to_contain_text(code)

    step("what the server refuses is called too big, not a lost connection")
    host.evaluate("() => { state.teams[0].name = 'x'.repeat(1000001); save(); }")
    expect(host.locator("#online-flag")).to_contain_text("priveľký", timeout=20000)
    browser.close()


def formats(pw):
    browser, phone, new, host, lobby = cast(pw)
    step("every format, every screen, both languages, a 320px phone, teams without players")
    for mode in ("single-group", "groups-bracket", "bracket-only", "double-elim", "swiss"):
        named = mode in ("double-elim", "single-group")
        code = lobby(7, mode=mode, roster="players" if named else "teams", trackScorers=named, trackBlowKing=named)["code"]
        fan = new("fan " + mode, **phone)
        fan.goto(URL + "?t=" + code)
        fan.click("[data-go=pick]")
        fan.locator("[data-follow]").nth(3).click()
        host.click("#btn-draw")
        expect(fan.locator(".now")).to_be_visible()
        for phase in ("start", "middle", "end"):
            host.evaluate("""phase => { const n = phase === 'start' ? 0 : phase === 'middle' ? 4 : 400;
                for(let i = 0; i < n; i++){ const m = matchQueue()[0];
                  if(!m){ if(mode() === 'groups-bracket' && !state.bracket && phase === 'end'){ buildBracket(); continue; } break; }
                  recordResult(m, {cupsA:10,cupsB:i % 9,blowsA:1,blowsB:0,scorersA:[6,4],scorersB:[0,0],blowersA:[1,0],blowersB:[0,0]}); }
                save(); render(); }""", phase)
            want = host.evaluate("playedMatches().length")
            fan.wait_for_function("n => playedMatches().length === n", arg=want)
            for lang in ("en", "sk"):
                if fan.locator(f"[data-lang-next={lang}]").count():
                    fan.click(f"[data-lang-next={lang}]")
                for to in ("team", "matches", "table", "players", "bracket"):
                    button = fan.locator(f"[data-go={to}]").first
                    if not button.count():
                        continue
                    button.click()
                    text = fan.inner_text("#player-root")
                    bad = re.search(r"undefined|NaN|\{\w+\}|\b(?:pl|on|err)\.\w+", text)
                    if bad:
                        errors.append(f"{mode}/{phase}/{lang}/{to}: '{bad.group()}' on the page")
                    shot(fan, f"fmt-{mode}-{phase}-{to}-{lang}") if lang == "sk" else None
        assert host.evaluate("!!champion()"), mode
        host.evaluate("document.getElementById('btn-reset').click()")
        fan.context.close()
    browser.close()


server = subprocess.Popen(["node", str(HERE / "db" / "server.js"), str(PORT)], stdout=subprocess.PIPE, text=True)
try:
    assert "http" in server.stdout.readline()
    with sync_playwright() as pw:
        for name, part in zip(PARTS, (run, cases, formats, fixes, hosts, large)):
            if ONLY in (None, name):
                part(pw)
finally:
    server.kill()
if errors:
    sys.exit("FAILED\n" + "\n".join(errors))
print("PASS")
