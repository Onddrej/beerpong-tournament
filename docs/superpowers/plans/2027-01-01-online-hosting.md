# Hostovanie online — plán

**Goal:** Turnaj sa dá hostovať online: prihlásenie cez QR, sledovanie na mobile, výsledky od tímov s potvrdením.
**Architecture:** `index.html` ostáva samostatnou appkou a volá nepovinné háčiky `window.BeerpongOnline`.
Nové súbory pridajú sieť, lobby a hráčsku stránku. Server je sada SQL funkcií v Supabase.
**Tech Stack:** HTML/CSS/JS bez frameworku, Postgres (Supabase), testy Node 22, PGlite, Playwright.
**Spec:** `docs/superpowers/specs/2027-01-01-online-hosting-design.md`

## Global Constraints
- Samotný `index.html` bez ostatných súborov musí fungovať ako doteraz.
- Všetky texty SK aj EN. Všetko od iných ľudí ide do HTML cez `esc()`.
- Bez knižníc tretích strán v stránke.

## Súbory
| Súbor | Zodpovednosť |
|---|---|
| `supabase/migrations/20270101000000_online_hosting.sql` | tabuľky, funkcie, práva |
| `online-config.js` | adresa a verejný kľúč; prázdne = hostovanie vypnuté |
| `online-i18n.js`, `online.css`, `qr.js` | texty, štýly, `qrSvg(text)` |
| `online.js` | volanie servera, lobby a potvrdzovanie hosta |
| `play.js` | hráčska stránka |
| `tests/db/` | test SQL funkcií a miestny server (PGlite) |
| `tests/online.test.js`, `tests/e2e_online.py` | logika a celý priebeh v prehliadači |

## SQL funkcie (schéma public, prefix `bp_`)
`bp_create(p_name, p_max, p_allow, p_state, p_teams)`, `bp_get(p_code, p_rev, p_team, p_token)`,
`bp_join(p_code, p_name, p_players)`, `bp_edit_team(p_code, p_team, p_token, p_name, p_players)`,
`bp_submit(p_code, p_team, p_token, p_match, p_result)`, `bp_host_get(p_code, p_key, p_rev, p_state_rev)`,
`bp_host_push(p_code, p_key, p_state_rev, p_force, p_state, p_name, p_max, p_allow, p_open)`,
`bp_host_lock(p_code, p_key)`, `bp_host_team(p_code, p_key, p_team, p_name, p_players)`,
`bp_host_remove(p_code, p_key, p_team)`. Chyby: `not_found bad_key closed full name_taken bad_input conflict rate`.

## Úlohy
- [ ] **1. Databáza.** Testy: priamy prístup `anon` zamietnutý; cudzí kľúč zamietnutý; plný a zamknutý turnaj
  neprijme tím; rovnaký názov bez ohľadu na veľkosť písmen; výsledok len od tímu v zápase; potvrdený zápas maže
  návrhy; stará verzia hosta vráti `conflict`; limit vytvárania; expirovaný turnaj `not_found`.
- [ ] **2. QR kód.** Test: vytvorené kódy prečíta nezávislý dekodér.
- [ ] **3. Host.** Háčiky v `index.html`, lobby, odkaz na správu, potvrdzovanie, tabuľa s QR kódom.
- [ ] **4. Hráč.** Vstup, prihláška, lobby, môj tím, zápasy, tabuľky, pavúk, zápis, koniec.
- [ ] **5. Celý priebeh** v prehliadači: 2 hráči, host, divák, rozdielne výsledky, výpadok siete. README.
- [ ] **6. Nasadenie** až po súhlase používateľa: Supabase projekt, kľúč do `online-config.js`, merge do `main`.

## Review Focus
1. Host bez siete zapíše výsledok → po pripojení sa odošle, nič sa nestratí.
2. Hráč má v prehliadači vlastný turnaj → ostane nedotknutý.
3. Tím s HTML v názve → zobrazí sa ako text.
4. Host zmaže tím, ktorý má hráč otvorený → hráč dostane hlásenie, nie chybu.
5. Tím sa prihlási presne počas losovania → buď je v turnaji, alebo dostane „registrácia je zatvorená“.
