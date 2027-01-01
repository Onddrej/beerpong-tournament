# Beerpong turnaj

Jednosúborová appka na vedenie beerpongového turnaja — od nastavenia formátu cez zápis výsledkov až po stupienok víťazov. Päť formátov, 1 až 8 stolov a odhad, dokedy to potrvá.

Na vedenie turnaja na jednom zariadení stačí súbor `index.html`: žiadny build, žiadny server, žiadne závislosti. Ostatné súbory pridávajú **online hostovanie**, pri ktorom sa hráči prihlásia cez QR kód a turnaj sledujú na mobile.

**Vyskúšaj online:** <https://onddrej.github.io/beerpong-tournament/>

## Rýchly štart

Najrýchlejšie je otvoriť [online verziu](https://onddrej.github.io/beerpong-tournament/) — beží na GitHub Pages a aktualizuje sa sama po každom pushi na `main`. Turnaj sa ukladá len v tvojom prehliadači (ak ho nehostuješ online), takže každý, kto odkaz otvorí, začína s vlastným prázdnym turnajom.

Alebo stiahni `index.html` a otvor ho dvojklikom. To je všetko.

Funguje aj offline a aj na mobile, takže sa dá obsluhovať priamo pri stole.

## Online hostovanie

Na karte *Nastavenie* zvoľ **Hostovať online** a klikni *Otvoriť lobby*. Netreba účet a formát nastavovať nemusíš: vyberieš ho v lobby cez *Formát a nastavenia*, keď budeš vedieť, koľko je tímov.

1. **Lobby.** Ukáže sa QR kód a šesťznakový kód turnaja, dá sa pustiť aj na TV. Hráči ho naskenujú a prihlásia tím (názov a dvaja hráči), alebo turnaj len sledujú, celý či jeden tím. Tímy môžeš pridávať a upravovať aj ty.
2. **Rozlosovanie** zamkne registráciu. Každý tím potom na mobile vidí, koľký je na rade, proti komu, pri ktorom stole a približne o koľko minút.
3. **Výsledky** pošle z mobilu ktorýkoľvek z dvoch tímov, aj so strelcami oboch strán. Platia, až keď ich potvrdíš. Ak tímy pošlú rôzne verzie, vyberieš tú správnu. Posielanie sa dá pri zakladaní vypnúť a zapisovať môžeš vždy aj sám.

Spoluhráč sa k tímu pridá cez tlačidlo *Zdieľať QR kód*. **Odkaz na správu** si ulož: otvoríš ním turnaj na inom zariadení. Kto ho má, môže turnaj meniť.

Keď hostiteľovi vypadne internet, zapisuje ďalej a zmeny sa odošlú po obnovení spojenia. Mená vidí každý, kto má odkaz na turnaj; po 30 dňoch sa turnaj zmaže.

## Jazyk

Appka je celá po **slovensky aj anglicky**. Prepína sa tlačidlom **SK / EN** v hlavičke; voľba sa pamätá aj po zavretí okna a platí všade — vrátane informačnej tabule, vyhlásenia výsledkov a exportov (TXT, CSV aj názvy stiahnutých súborov).

Preklad je vedený významovo, nie doslovne. Napríklad *rozlosovať* je v angličtine *draw* rovnako ako *remíza*, preto sa remíza prekladá ako **tie** — aby sa tie dva pojmy v appke nikdy nepomiešali. Slovenčina používa tri tvary množného čísla (1 tím / 3 tímy / 5 tímov), angličtina dva; každý jazyk má vlastné tvary.

## Ako to funguje

Turnaj má päť krokov, ktoré zodpovedajú kartám v hornej lište:

1. **Nastavenie** — vyberieš formát, počet stolov (1–8) a odhadneš si, ako dlho to potrvá.
2. **Tímy** — pridáš tímy a klikneš *Rozlosovať*.
3. **Skupiny / Kolá / Tabuľka** — podľa formátu; rozpis zápasov a živá tabuľka.
4. **Pavúk** — vyraďovačka, ak ju formát má.
5. **Výsledky** — stupienok víťazov, finálna tabuľka a exporty.

Počet tímov je ľubovoľný. Ak nevyjde na mocninu dvojky, najlepšie nasadení dostanú v prvom kole voľný žreb.

## Formáty turnaja

| Formát | Ako funguje | Sedí na |
|--------|-------------|---------|
| **Jedna skupina** | Všetci proti všetkým, vyhráva najlepšia tabuľka. Bez vyraďovačky. | do 8 tímov |
| **Skupiny + pavúk** | 2–4 skupiny každý s každým, potom postupujú všetci do pavúka. | 8–16 tímov |
| **Rovno pavúk** | Bez skupín, hneď vyraďovačka. Jedna prehra a koniec. | keď je málo času |
| **Dvojitá eliminácia** | Dva pavúky — kto prehrá hore, padá do spodného a hrá ďalej. Vo finále sa stretnú víťazi oboch a tam už prehra znamená koniec. | 6–12 tímov |
| **Švajčiarsky systém** | Pevný počet kôl, nikto nevypadáva, súper podľa bilancie. Bez opakovaných zápasov; pri nepárnom počte má v každom kole jeden tím voľno (počíta sa ako výhra). | 12+ tímov |

Formát sa dá meniť, kým nerozlosuješ. Potom sa zamkne, aby sa nerozbil rozohraný turnaj.

> **Pozn. k dvojitej eliminácii:** vo veľkom finále sa nehrá odveta. Aj tím, ktorý prešiel horným pavúkom bez prehry, teda vypadne prvou prehrou vo finále. Je to vedomé zjednodušenie — turnaj sa tým nenaťahuje.

V spodnom pavúku sa tímy, ktoré vypadli hore, nasadzujú krížom, aby nenarazili hneď na súpera, s ktorým práve hrali. V neskorších kolách sa odveta už vylúčiť nedá.

Pri **skupinách** sa do pavúka nasadzuje podľa umiestnenia v skupine. Tímy z rovnakej priečky sú rovnocenné, takže sa rozmiestnia tak, aby sa tímy z jednej skupiny stretli čo najneskôr.

Vo **švajčiarskom systéme** sa ďalšie kolo vylosuje samo po zapísaní posledného výsledku. Ak potom výsledok opravíš a v novom kole sa ešte nič neodohralo, appka ponúkne nové vylosovanie.

## Súpiska

Tímy pridávaš a premenúvaš, kým nerozlosuješ. Po rozlosovaní sa súpiska zamkne — nové tímy sa pridať nedajú a názvy tímov sa nedajú meniť, lebo by prestali sedieť s rozpisom a odohranými výsledkami. Mená hráčov opraviť môžeš aj potom. Ak treba súpisku naozaj zmeniť, rozlosuj turnaj nanovo.

## Stoly

Počet stolov (1–8) je nezávislý od počtu skupín. Zápasy, ktoré sa dajú hrať naraz, appka rozhodí na voľné stoly, takže žiaden stôl nestojí, kým iný má rad. Stôl dostane zápas až vtedy, keď sa uvoľní, a nechá si ho, kým nezapíšeš výsledok. V rozpise, v pavúku aj na tabuli je preto vždy to isté číslo.

## Odhad trvania

Na karte *Nastavenie* si **naklikáš počet tímov** (rýchle tlačidlá 4–24 alebo ručne), zadáš dĺžku zápasu a prestávku medzi kolami. Nemusíš mať pridaný ani jeden tím — odhad si vieš pozrieť dopredu a porovnať formáty.

Appka dopočíta počet zápasov, kôl a hlavne **koľko zápasov musí jeden stôl odohrať za sebou** — to je to, čo turnaj naozaj naťahuje. Odhad neráta rozohrávky ani zdržania.

## Zápis výsledkov

Klikneš na ktorýkoľvek zápas a otvorí sa panel. Pre každý tím zadáš **trafené poháre** — víťaz sa z nich určí automaticky. Podľa nastavení k tomu pribudnú vyfuknutia, strelci a Blowjob King.

**Remíza** je povolená v skupinách a švajčiarskych kolách (1 bod pre oboch). V pavúku nie — tam musí byť jasné, kto postupuje.

Výsledok sa dá kedykoľvek opraviť. Ak by oprava zmazala už zapísané výsledky ďalších kôl, appka sa najprv opýta. Ak zmeníš výsledok v skupine po vygenerovaní pavúka, upozorní ťa, že nasadenie už nesedí.

## Hráči a individuálne štatistiky

V nastaveniach si vyberáš, či zapisuješ **iba tímy**, alebo **tímy + mená** dvoch hráčov. Pri menách sa odomknú tri voliteľné veci:

| Voľba | Čo pribudne |
|-------|-------------|
| **Vyfuknutia** | Koľkokrát tím vyfúkol loptičku. Funguje aj bez mien hráčov. |
| **Strelci** | Pri zápase zapíšeš, koľko pohárov trafil ktorý hráč. Pribudne tabuľka najlepších strelcov a ich stupienok. |
| **Blowjob King** | K vyfuknutiam sa zapíše, kto ich urobil. Kto ich má najviac, je Blowjob King. |

Pravidlo vyfuknutia: keď sa loptička roztočí v poháriku a ešte sa nedotkla piva, súper ju smie vyfúknuť — pohár sa potom neráta.

Hráči nemôžu mať dokopy viac pohárov ani vyfuknutí, než tím v danom zápase naozaj mal; appka to nepustí ďalej. Nechať časť nepriradenú sa dá — tabuľka to vtedy poznámkou prizná.

## Tabuľky a poradie

Body sa prideľujú **3 za výhru, 1 za remízu, 0 za prehru**. Pri rovnosti rozhoduje v poradí: rozdiel pohárov → vzájomný zápas → počet trafených pohárov. Pri troch a viac rovnakých tímoch sa počíta minitabuľka z ich vzájomných zápasov; ak všetky medzi sebou nehrali, rozhodnú rovno poháre.

**Finálna tabuľka** sa pri formátoch s pavúkom radí podľa toho, ako ďaleko sa tím dostal — nie podľa bodov. Semifinalistov oddelí zápas o 3. miesto; pri dvojitej eliminácii rozhoduje, ako hlboko tím prežil v spodnom pavúku. Pri formátoch bez pavúka je finálne poradie priamo tabuľka.

## Informačná tabuľa (druhá obrazovka)

Karta *Tabuľa* otvorí samostatné okno určené pre druhý monitor alebo televízor otočený k ľuďom. Okno presunieš na druhú obrazovku a **F11** ho roztiahne na celú plochu. Obsah je biely na čiernom a písmo sa škáluje podľa veľkosti okna, takže sa dá čítať cez miestnosť.

Vybrať sa dá, čo tam má byť:

| Panel | Obsah |
|-------|-------|
| **Práve sa hrá** | Aktuálny zápas na každom stole. |
| **Nasledujúce zápasy** | Kto ide na rad, aby sa tímy stihli pripraviť. |
| **Priebežná tabuľka** | Poradie v skupinách, inak celková tabuľka zo všetkých zápasov. |
| **Pavúk** | Aktuálne kolo vyraďovačky, pri dvojitej eliminácii z oboch pavúkov. |
| **Najlepší strelci** | Top 3. Len ak ich zapisuješ. |
| **Blowjob King** | Top 3 vo vyfuknutiach. Len ak ich zapisuješ. |
| **Časomiera** | Aktuálny čas, ako dlho turnaj beží a či meškáte oproti odhadu. Zastaví sa s posledným výsledkom. |

Na karte *Tabuľa* je aj náhľad, takže vidíš, čo sa na druhej obrazovke objaví, ešte než ju otvoríš. Panely sa samy zmenšia tak, aby sa na obrazovku zmestili všetky tímy.

### Ako sa aktualizuje

Zápis výsledku sa na tabuľu prenesie **okamžite** — hlavné okno jej stav odovzdá priamo. Nezávisle od toho sa tabuľa v nastavenom intervale (predvolene 15 s) sama načíta z úložiska, čo je poistka pre prípad, že by priame spojenie vypadlo. Manuálne obnovovať teda netreba. Tabuľa prežije aj obnovenie hlavného okna (F5) a sama sa k nemu znova prihlási.

Tabuľa iba číta — nikdy nič nezapisuje, takže ju nemôžeš omylom rozbiť.

## Vyhlásenie výsledkov

Keď je známy víťaz, na karte *Výsledky* pribudne tlačidlo **Spustiť vyhlásenie výsledkov**. Otvorí celoobrazovkovú vyhlasovaciu obrazovku, ktorou sa prechádza šípkami. Ak chýba výsledok zápasu o 3. miesto, appka na to najprv upozorní:

- šípka **doprava**, medzerník alebo Enter — ďalej
- šípka **doľava** — späť
- **Esc** — zavrieť

Pri každej kategórii sa najprv ukáže prázdny stupienok a potom sa postupne odhalí tretie, druhé a prvé miesto. Pri víťazovi zaznejú fanfáry a spustia sa konfety. Zvuk sa dá vypnúť priamo na obrazovke.

Kategórie idú po sebe: celkové poradie, najlepší strelci a Blowjob King. Tie dve individuálne sa zobrazia len vtedy, ak si ich zapisoval a aspoň traja hráči majú nenulový zápis — inak sa kategória ticho preskočí.

## Ukladanie

Turnaj sa **ukladá sám po každej zmene** do `localStorage` prehliadača. V hlavičke vidíš čas posledného uloženia. Po zavretí okna aj po reštarte počítača tam všetko zostane.

O dáta prídeš len v anonymnom okne alebo pri vymazaní dát prehliadania. Na dlhšie turnaje preto použi zálohu:

| Export | Na čo |
|--------|-------|
| **TXT** | Čitateľný výpis — tímy, rozpis, tabuľky, pavúk. Na vytlačenie alebo do chatu. |
| **CSV** | Zápasy, tímové štatistiky a (pri zapnutých strelcoch) aj hráči — pre Excel, oddelené bodkočiarkou. |
| **JSON** | Plná záloha turnaja. Dá sa načítať späť tu aj na inom zariadení. |

Súbor, ktorý nie je platnou zálohou, appka odmietne a rozohraný turnaj nechá tak.

## Technické poznámky

- Vanilla HTML, CSS a JavaScript, žiadny framework. Celý lokálny turnaj je v `index.html`; `online.js` (hostiteľ), `play.js` (mobil hráča), `online-i18n.js`, `online.css` a `qr.js` pridávajú hostovanie. Bez nich alebo s prázdnym `online-config.js` sa hostovanie neponúka.
- Online dáta sú v Supabase. Tabuľky nie sú z internetu prístupné, dá sa volať len niekoľko funkcií `bp_*`, ktoré overia tajný kľúč hostiteľa alebo tímu (`supabase/migrations/`). Kľúč v `online-config.js` je verejný.
- Stav turnaja žije v jednom objekte a serializuje sa do `localStorage` pod kľúčom `beerpong-turnaj-v1`.
- Remízy, body a finálne poradie sa **dopočítavajú** zo zapísaných pohárov — neukladajú sa zvlášť. Formát uložených dát je preto spätne kompatibilný.
- Turnaje uložené pred pridaním formátov nemajú `config`; pri načítaní sa doplní na pôvodné správanie (skupiny + pavúk, 2 skupiny, 2 stoly), takže fungujú ďalej bez zásahu.
- Minimalistický čiernobiely dizajn, responzívny, s podporou `prefers-reduced-motion`.
- Testy (Node.js 20+), logika bez závislostí: `node --test tests/logic.test.js tests/online.test.js`.
- Databáza a prehliadač: `npm install` a `npm test` v `tests/db`, potom `python tests/e2e_online.py` (treba Playwright).
- Všetko naraz na vlastnom počítači, aj s databázou: `node tests/db/server.js` a otvor <http://localhost:8765>.
