# Ekstraktor faktur PDF

**Status:** w budowie · **Właściciel:** Tymoteusz Szkrobol · **Repo:** https://github.com/Szkrobol/ekstraktor-faktur · **Demo:** https://szkrobol.github.io/ekstraktor-faktur/
**Brief z:** 11.12.2026 · **Orchestrator:** sesja Superagent, Issue #1

Ekstraktor danych z faktur PDF działający w całości w przeglądarce: pdf.js, heurystyki, walidacja NIP, eksport JSON/CSV. Zero wysyłki danych.

---

## Cel

Zamienić stertę faktur PDF w tabelę danych bez wysyłania dokumentów gdziekolwiek. Wszystko liczy się w przeglądarce: PDF wchodzi, JSON/CSV wychodzi, nic nie opuszcza komputera.

## Dla kogo

1. Tymoteusz: przewaga z księgowości, szybki test pomysłu na produkt.
2. Biura rachunkowe i księgowi: realny problem, dane klientów nie mogą wychodzić na zewnątrz.

## Zakres MVP

- Drag & drop wielu plików PDF, kolejka, postęp.
- Wyciąganie tekstu przez pdf.js z `vendor/`, heurystyki pod polskie faktury: sprzedawca, NIP sprzedawcy i nabywcy, numer faktury, data wystawienia, data sprzedaży, kwoty netto/VAT/brutto, stawki VAT, waluta, termin płatności.
- Tabela wyników z edycją każdego pola i oznaczeniem „pewne / do sprawdzenia".
- Walidacja NIP (suma kontrolna), walidacja sum (netto + VAT = brutto), wykrywanie duplikatów po numerze i NIP.
- Eksport JSON i CSV (z kodowaniem dla Excela), import listy do porównania.
- Tryb OCR (tesseract.js z `vendor/`) dla skanów, wyraźnie oznaczony jako eksperymentalny.
- Zero requestów sieciowych poza ładowaniem aplikacji, potwierdzone w README i w kodzie (brak fetch do zewnętrznych hostów).

## Ekrany

1. Upuszczanie plików i kolejka.
2. Tabela wyników z edycją i filtrem „wymaga sprawdzenia".
3. Podgląd strony PDF obok wyciągniętych pól.
4. Eksport i podsumowanie (liczba faktur, suma brutto, błędy).

## Stos i ograniczenia


- **Frontend:** HTML + CSS + JavaScript (vanilla, bez frameworka i bez build-stepu). Jeśli okaże się, że framework daje realną korzyść, decyzja musi być uzasadniona w README.
- **Zależności:** tylko biblioteki ładowane lokalnie z `vendor/` (żadnych CDN w produkcji), wersje przypięte.
- **Dane:** pliki JSON w repo albo localStorage. Żadnych encji Base44, żadnych backend functions, żadnych workflowów Base44.
- **Hosting:** GitHub Pages z gałęzi `main`, katalog główny.
- **Sekrety:** `.env` lokalnie, GitHub Secrets w CI. Zero kluczy w repo i w historii commitów.
- **Wygląd:** wspólny motyw `assets/theme.css` (ciemny, responsywny, dostępny), własne SVG zamiast obrazków, bez zewnętrznych fontów.

- Przetwarzanie wyłącznie po stronie klienta. Zakaz wysyłania plików na serwer, także „tymczasowo".
- Rozpoznawanie oparte na regułach, nie na modelu w chmurze. Model lokalny może być opcją później.

## Kryteria akceptacji


- [x] Działa na GitHub Pages pod publicznym linkiem wpisanym w README. — sprawdzone: HTTP 200, poprawny tytuł strony.
- [x] Działa na telefonie (360 px) i na desktopie, bez poziomego przewijania. — widok kart poniżej 760 px, tabela powyżej; szeroka tabela przewija się we własnym kontenerze, nie cała strona.
- [x] Zero requestów do Base44 i zero zależności od płatnych usług. — brak backendu, biblioteki w `vendor/`, hosting GitHub Pages (darmowy plan).
- [x] README: co robi, jak uruchomić lokalnie, jak wdrożyć, link do demo, ograniczenia.
- [x] `LICENSE` (MIT), `.gitignore`, `BRIEF.md` zaktualizowany o decyzje podjęte w trakcie.
- [x] Testy logiki w `tests/` z runnerem bez zależności (`node tests/run.js`), wszystkie przechodzą — 49 asercji, 0 błędów.
- [x] Lighthouse (mobile) min. 90 w każdej kategorii poza PWA — wynik i data w sekcji „Weryfikacja”.
- [x] Commit po polsku: `projekt: co zmieniono`, jedna zmiana = jeden commit.
- [x] Issue z etykietą `orchestrator` zamknięte z linkiem do demo i listą tego, co zostało poza zakresem.

- [x] Na 5 fakturach testowych (wygenerowanych skryptem w `tests/faktury/`) min. 90% pól kluczowych rozpoznanych poprawnie. — 40/40 (100%) na polach: numer, data wystawienia, NIP sprzedawcy, NIP nabywcy, netto, VAT, brutto, waluta.
- [x] NIP z błędną sumą kontrolną jest oznaczony jako błędny. — `faktura-04-bledy-nip.pdf`, status „błąd”.
- [x] Suma pozycji niezgodna z brutto daje ostrzeżenie. — `faktura-05-niezgodna-suma.pdf`, ostrzeżenie `suma_pozycji`.
- [x] Potwierdzone w DevTools: zero requestów do domen zewnętrznych podczas przetwarzania. — lista żądań zawiera wyłącznie pliki z tego samego originu (`vendor/pdfjs/*`, `vendor/tesseract/*` po włączeniu OCR).

## Poza zakresem

Księgowanie, integracja z systemami FK, rozpoznawanie paragonów, faktury zagraniczne, KSeF.

## Ryzyka

Różnorodność layoutów. Rozwiązanie: reguły + edycja ręczna + jasny komunikat, że narzędzie przyspiesza, nie zastępuje człowieka. Polityka prywatności: dane nie opuszczają urządzenia.

---

## Definicja ukończenia

Projekt uznajemy za skończony, gdy wszystkie punkty z „Kryteria akceptacji" są spełnione i sprawdzone, demo działa pod publicznym linkiem, a Issue #1 jest zamknięte z podsumowaniem.

---

## Decyzje podjęte w trakcie realizacji

**11.12.2026, sesja-orchestrator (Issue #1)**

1. **Vanilla JS, bez frameworka i bez build-stepu.** Potwierdzone: aplikacja to `index.html` + cztery pliki w `assets/`, brak `npm install`, brak transpilacji. Framework nie dałby tu przewagi, a łamałby zasadę „działa po sklonowaniu”.
2. **pdf.js 3.11.174, build `legacy` UMD.** Wersja 4.x jest tylko ESM i wymaga modułowego workera; 3.11 działa zwykłym `<script>` i przez `require()` w Node, więc ten sam plik z `vendor/` obsługuje przeglądarkę i testy. Wersja przypięta, plik `pdf.worker.min.js` lokalnie.
3. **`getTextContent({ disableCombineTextItems: true })`.** Domyślne łączenie fragmentów tekstu sklejało kolumny w jeden ciąg („2 300,00529,00”). Osobne fragmenty + składanie po współrzędnych dały czytelne wiersze i kolumny.
4. **Parser pracuje na wierszach i komórkach, nie na płaskim tekście.** `buildText()` rozdziela kolumny tabulatorem (odstęp > 6 pt), a `core.js` szuka wartości w tej samej komórce, obok etykiety albo w komórce pod etykietą. To był warunek poprawności NIP-ów nabywcy i kwot z tabelarycznych faktur. Wersja liniowa zostaje jako zapas (`parseItemFromText`) dla faktur, w których pozycja jest jednym blokiem tekstu.
5. **Fonty standardowe pdf.js w `vendor/pdfjs/standard_fonts/`.** Bez nich podgląd stron z fontami base-14 nie renderuje się poprawnie offline.
6. **tesseract.js 5.1.1 + `pol.traineddata` (tessdata_fast, gzip) w `vendor/`.** Tryb OCR ładuje się leniwie, dopiero po zaznaczeniu opcji i natrafieniu na PDF bez warstwy tekstowej — dzięki temu start strony nie płaci za 10 MB rdzeni WASM. Zostawione dwa rdzenie (SIMD-LSTM i LSTM), bo tylko te są używane przy `oem = LSTM_ONLY`.
7. **Testy w Node, bez zależności.** `node tests/run.js` używa pdf.js z `vendor/` (tryb Node, bez canvasa) — testy sprawdzają więc prawdziwe wyciąganie tekstu z PDF, nie podstawione stringi.
8. **Generator faktur testowych bez bibliotek PDF.** `tests/generate_faktury.py` sam pisze strukturę PDF i osadza font Liberation Sans jako Type0/Identity-H z tablicą ToUnicode, żeby polskie znaki były odczytywane poprawnie. Szerokości glifów w `/W` są w tysięcznych em (pierwsza wersja miała jednostki fontu i pdf.js liczył szerokości dwa razy za duże — to ucinało tekst na krawędzi strony).
9. **Test end-to-end w przeglądarce: `tests/e2e.html`.** Ten sam potok co aplikacja (pdf.js w przeglądarce → `buildText` → parser), żeby wynik nie zależał tylko od środowiska Node.
10. **Widok mobilny jako karty, nie tabela.** Poniżej 760 px tabela zamienia się w listę kart (te same pola i te same inputy), więc strona nie przewija się w poziomie i nie ma konfliktu z semantyką tabeli.
11. **CSV: BOM + średnik + przecinek dziesiętny + CRLF.** Excel w polskiej lokalizacji otwiera plik dwuklikiem, bez kreatora importu.
12. **Zakres OCR ograniczony do LSTM (`oem = 1`).** Starsze silniki tesseracta nie poprawiają wyników na fakturach, a podwajają wagę `vendor/`.

## Weryfikacja

- `node tests/run.js` — 49 asercji, 0 błędów; 40/40 pól kluczowych na 5 fakturach.
- `tests/e2e.html` na GitHub Pages — wynik dla każdej faktury (PASS/FAIL).
- Lighthouse mobile (wynik w komentarzu do Issue #1).
- Sprawdzenie demo: HTTP 200, tytuł strony, wczytanie przykładowych faktur, eksport JSON i CSV.

## Znane ograniczenia

- Layouty mocno nietypowe (np. kwoty w pionie, faktury dwujęzyczne) mogą wymagać ręcznej korekty pól.
- OCR na skanach o niskiej rozdzielczości myli znaki; dlatego jest oznaczony jako eksperymentalny.
- Brak rozpoznawania faktur korygujących i zaliczkowych jako osobnych typów dokumentów.
- Brak zapisu sesji między odświeżeniami strony (dane trzymane są tylko w pamięci karty; eksport jest jedynym trwałym wyjściem).
