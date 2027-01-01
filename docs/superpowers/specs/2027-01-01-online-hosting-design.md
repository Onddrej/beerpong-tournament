# Hostovanie turnaja online — návrh

Schválené 1. 1. 2027 (vzhľad podľa klikateľnej ukážky, riešenie GitHub Pages + Supabase).

## Zámer
Host vytvorí turnaj a ukáže QR kód. Hráči ho naskenujú, prihlásia tím alebo turnaj len sledujú a na mobile
vidia, kedy a s kým hrajú, svoje skóre a miesto v tabuľke.

## Ciele
- Hráčska časť je robená pre mobil, po slovensky aj anglicky, bez účtu a inštalácie.
- Lobby: tímy sa prihlasujú, kým host nerozlosuje. Rozlosovanie registráciu zamkne.
- Výsledok posiela prihlásený tím, platí po potvrdení hostom. Oba tímy môžu vyplniť strelcov a vyfuknutia
  oboch tímov. Ak sa verzie líšia, host vidí obe a vyberie. Host môže vždy zapísať sám a posielanie vypnúť.
- Ďalší zápas: poradie vo fronte, stôl a odhad minút, nie presný čas.
- Host spravuje turnaj cez tajný odkaz, aj z iného zariadenia.
- Host bez internetu zapisuje ďalej, zmeny sa odošlú po pripojení.

## Čo to nie je
Účty, notifikácie pri zamknutom mobile, tipovanie, história turnajov.

## Čo sa nesmie stať
- Dnešný režim bez internetu sa nesmie zmeniť.
- Hráč si otvorením odkazu nesmie prepísať vlastný uložený turnaj.
- Verejný kľúč nesmie dovoliť čítať alebo meniť tabuľky priamo, ani získať tajný kľúč hosta či tímu.

## Možnosti
- **GitHub Pages + Supabase (vybrané):** rovnaká adresa, zadarmo, turnaj počíta ďalej appka hosta.
  Cena: projekt sa pri nečinnosti uspí, majiteľ ho pred akciou zapne.
- **Vlastný server:** plná kontrola, ale údržba a poplatky.

## Ako to funguje
- Pravdou o turnaji je stav v appke hosta. Po každej zmene sa pošle celý na server s číslom verzie.
  Ak ho medzitým zmenilo iné zariadenie hosta, appka sa opýta, ktorá verzia platí.
- V lobby je pravdou zoznam tímov na serveri.
- Hráči aj host sa pýtajú na zmeny každé 4 s, na skrytej stránke nie. Bez zmeny príde len krátka odpoveď.
- Kód turnaja: 6 znakov bez zameniteľných (0/O, 1/I/L).
- Adresy: hráč `?t=KOD`, spoluhráč `?t=KOD#team=ID.KLUC`, host `#host=KOD.KLUC`. Kľúče sú za `#`, takže sa
  neposielajú serveru stránky, a z adresy sa po otvorení odstránia.

## Ochrana
- Tabuľky sú v schéme `beerpong`, ktorá nie je vystavená. RLS zapnuté bez pravidiel, práva odobraté.
- Prístup len cez funkcie `SECURITY DEFINER` s prázdnym `search_path`. V databáze je iba SHA-256 kľúčov.
- Server overuje dĺžky, rozsahy čísel a či tím v zápase naozaj hrá a zápas nie je zapísaný.
- Limity: 64 tímov, názov 40 a meno 30 znakov, stav 300 kB, 10 nových turnajov za hodinu z jednej adresy a 100 spolu.
- Turnaj po 30 dňoch nie je dostupný a zmaže sa.

## Necháva sa na realizátora
Interné názvy, presné znenie drobných hlásení, rozdelenie funkcií v súboroch.
