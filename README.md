# Ekstraktor faktur PDF

Wrzucasz faktury PDF, dostajesz tabelę z numerem, NIP-ami, datami i kwotami. Eksport do JSON i CSV. Wszystko liczy się w przeglądarce: pliki nie są nigdzie wysyłane.

**Demo:** https://szkrobol.github.io/ekstraktor-faktur/ · **Licencja:** MIT · **Stan:** działa (v1.0)

## Co to jest

Narzędzie dla księgowości i dla siebie: zamiast przepisywać dane z faktur, wrzucasz PDF-y i dostajesz gotową tabelę. Rozpoznawanie opiera się na regułach (pdf.js + heurystyki), nie na modelu w chmurze, więc dane klientów nie opuszczają komputera.

- wiele plików naraz: przeciągnij i upuść, kolejka z postępem,
- pola: sprzedawca, NIP sprzedawcy, nabywca, NIP nabywcy, numer faktury, data wystawienia, data sprzedaży, termin płatności, netto, VAT, brutto, waluta, pozycje faktury, stawki VAT,
- edycja każdego pola w tabeli z natychmiastową walidacją,
- oznaczenie „pewne” / „do sprawdzenia” / „błąd” i podgląd strony PDF obok danych,
- walidacja NIP sumą kontrolną, kontrola netto + VAT = brutto, kontrola sumy pozycji,
- wykrywanie duplikatów po numerze faktury i NIP-ie sprzedawcy, także względem zaimportowanej listy,
- eksport JSON oraz CSV (BOM + średnik + przecinek dziesiętny, gotowe dla Excela w polskiej lokalizacji),
- tryb OCR dla skanów (tesseract.js, eksperymentalny).

## Demo

https://szkrobol.github.io/ekstraktor-faktur/

Na stronie jest przycisk **„Wczytaj przykładowe faktury”**, który pobiera trzy wygenerowane faktury z `tests/faktury/` (to jedyne żądanie sieciowe poza plikami aplikacji i wykonuje je tylko ten przycisk).

## Jak to działa

1. **Tekst z PDF-a.** pdf.js (z `vendor/`, wersja przypięta) czyta warstwę tekstową. `getTextContent({ disableCombineTextItems: true })` daje osobne fragmenty tekstu, a `buildText()` w `assets/core.js` składa je w wiersze i komórki na podstawie współrzędnych X/Y (kolumny rozdziela tabulatorem).
2. **Heurystyki.** Parser szuka etykiet („Sprzedawca”, „Nabywca”, „Data wystawienia”, „Razem do zapłaty”, „Wartość brutto”), tabeli stawek VAT i wierszy pozycji. Wartość bierze z tej samej komórki, z komórki obok albo z komórki pod etykietą.
3. **Walidacja.** Suma kontrolna NIP, `netto + VAT = brutto` (tolerancja 2 grosze), suma pozycji kontra netto, termin płatności nie wcześniejszy niż data wystawienia, duplikaty po numerze + NIP.
4. **Eksport.** JSON z pełnymi danymi i pewnością pól, CSV zgodny z Excelem PL.

## Uruchomienie lokalne

Projekt jest statyczny, bez build-stepu. Potrzebny jest dowolny serwer plików (nie otwieraj `index.html` z dysku, bo pdf.js potrzebuje `fetch`):

```bash
git clone https://github.com/Szkrobol/ekstraktor-faktur.git
cd ekstraktor-faktur
python3 -m http.server 8000
# otwórz http://localhost:8000
```

## Testy

```bash
node tests/run.js          # testy logiki + rozpoznawanie 5 faktur PDF
python3 tests/generate_faktury.py   # regeneracja faktur testowych (opcjonalnie)
```

`tests/run.js` nie wymaga `npm install`: używa Node i pdf.js z `vendor/`. Sprawdza:

- NIP (suma kontrolna, normalizacja, formatowanie),
- parsowanie kwot (`1 234,56`, `1.234,56`, `1,234.56`, `4 125,00 zł`) i dat (`01.12.2026`, `1 grudnia 2026`, `31.02.2026` jako błędna),
- rozpoznanie 5 faktur testowych: **40/40 pól kluczowych (100%)**, próg z briefu to 90%,
- ostrzeżenia: błędny NIP, suma pozycji ≠ netto, netto + VAT ≠ brutto,
- duplikaty w liście i względem listy porównawczej,
- eksport CSV (BOM, średnik, przecinek dziesiętny, CRLF) i JSON.

Stan na ostatnim commicie: **49 asercji, 0 błędów**.

Test w przeglądarce: `tests/e2e.html` (na GitHub Pages: `/tests/e2e.html`) uruchamia ten sam potok pdf.js → `buildText` → parser i pokazuje wynik dla każdej faktury.

Faktury testowe generuje `tests/generate_faktury.py` — bez zewnętrznych bibliotek do PDF: własny zapis PDF, osadzony font Liberation Sans (Type0/Identity-H + ToUnicode), więc polskie znaki są odczytywane poprawnie. Skrypt tworzy też skan (`skan-01-ocr.pdf`, obraz JPEG w PDF) do sprawdzenia trybu OCR.

## Wdrożenie

GitHub Pages z gałęzi `main`, katalog główny. Push do `main` publikuje zmiany po chwili.

Alternatywy bez zmian w kodzie (wystarczy wgrać katalog): Netlify, Vercel, Cloudflare Pages. Wymagania: serwer statyczny, brak nagłówków specjalnych.

## Struktura

```
.
├── index.html                 # aplikacja
├── assets/
│   ├── theme.css              # wspólny motyw (ciemny, responsywny)
│   ├── app.css                # style aplikacji
│   ├── core.js                # cała logika: parser, walidacja, eksport (bez DOM)
│   ├── app.js                 # interfejs, pdf.js, OCR, podgląd
│   └── favicon.svg
├── vendor/
│   ├── pdfjs/                 # pdf.js 3.11.174 (legacy UMD) + standard_fonts
│   └── tesseract/             # tesseract.js 5.1.1 + rdzenie + pol.traineddata
├── tests/
│   ├── run.js                 # testy logiki (node tests/run.js)
│   ├── e2e.html               # test end-to-end w przeglądarce
│   ├── generate_faktury.py    # generator faktur testowych
│   └── faktury/               # 5 faktur PDF + skan + expected.json
├── BRIEF.md                   # zakres, kryteria akceptacji, decyzje
├── README.md
└── LICENSE
```

## Ograniczenia i prywatność

- Narzędzie **przyspiesza** przepisywanie danych, nie zastępuje księgowego. Pola oznaczone „do sprawdzenia” trzeba przejrzeć.
- Różnorodność layoutów: reguły pokrywają typowe polskie faktury (sprzedawca/nabywca w dwóch kolumnach, tabela stawek VAT, „Razem do zapłaty”). Nietypowe układy mogą wymagać ręcznej poprawy — dlatego każde pole jest edytowalne.
- Poza zakresem: księgowanie, KSeF, integracje z systemami FK, paragony, faktury zagraniczne, rozpoznawanie podpisów i pieczątek.
- OCR jest eksperymentalny: działa offline, ale jakość zależy od skanu (rozdzielczość, kontrast, pochylenie).
- **Zero wysyłki danych.** Aplikacja nie ma backendu, konta ani analityki. Nie wykonuje żadnych żądań do domen zewnętrznych: wszystkie biblioteki są w `vendor/`, fonty systemowe, brak CDN. Po wczytaniu strony można wyłączyć internet i narzędzie nadal działa (poza przyciskiem przykładowych faktur, który czyta pliki z tego samego serwera).

## Zasady projektu

1. **Zero zależności od Base44.** Żadnych encji, backend functions, workflowów ani hostingu Base44.
2. **Zero sekretów w repo.** `.env` lokalnie, GitHub Secrets w CI; `.gitignore` blokuje `.env`.
3. **Bez frameworka i bez build-stepu.** Statyczny HTML/CSS/JS; biblioteki tylko z `vendor/`, wersje przypięte.
4. **Dane w repo albo w pamięci przeglądarki.** Nic, co ginie po wygaśnięciu jakiejkolwiek subskrypcji.
5. **Test przed commitem.** `node tests/run.js` musi przechodzić.
6. **Commit po polsku:** `projekt: co zmieniono`.

## Licencja

MIT — szczegóły w [LICENSE](LICENSE). Biblioteki w `vendor/` mają własne licencje (pdf.js: Apache-2.0, tesseract.js: Apache-2.0, dane językowe tessdata: Apache-2.0, fonty Liberation: SIL OFL 1.1, Foxit: BSD-like — pliki licencji w `vendor/pdfjs/standard_fonts/`).
