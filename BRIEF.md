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


- [ ] Działa na GitHub Pages pod publicznym linkiem wpisanym w README.
- [ ] Działa na telefonie (360 px) i na desktopie, bez poziomego przewijania.
- [ ] Zero requestów do Base44 i zero zależności od płatnych usług.
- [ ] README: co robi, jak uruchomić lokalnie, jak wdrożyć, link do demo, ograniczenia.
- [ ] `LICENSE` (MIT), `.gitignore`, `BRIEF.md` zaktualizowany o decyzje podjęte w trakcie.
- [ ] Testy logiki w `tests/` z runnerem bez zależności (`node tests/run.js` albo `python tests/run.py`), wszystkie przechodzą.
- [ ] Lighthouse (mobile) min. 90 w każdej kategorii poza PWA, jeśli PWA nie dotyczy.
- [ ] Commit po polsku: `projekt: co zmieniono`, jedna zmiana = jeden commit.
- [ ] Issue z etykietą `orchestrator` zamknięte z linkiem do demo i listą tego, co zostało poza zakresem.

- [ ] Na 5 fakturach testowych (wygenerowanych skryptem w `tests/faktury/`) min. 90% pól kluczowych rozpoznanych poprawnie.
- [ ] NIP z błędną sumą kontrolną jest oznaczony jako błędny.
- [ ] Suma pozycji niezgodna z brutto daje ostrzeżenie.
- [ ] Potwierdzone w DevTools: zero requestów do domen zewnętrznych podczas przetwarzania.

## Poza zakresem

Księgowanie, integracja z systemami FK, rozpoznawanie paragonów, faktury zagraniczne, KSeF.

## Ryzyka

Różnorodność layoutów. Rozwiązanie: reguły + edycja ręczna + jasny komunikat, że narzędzie przyspiesza, nie zastępuje człowieka. Polityka prywatności: dane nie opuszczają urządzenia.

---

## Definicja ukończenia

Projekt uznajemy za skończony, gdy wszystkie punkty z „Kryteria akceptacji" są spełnione i sprawdzone, demo działa pod publicznym linkiem, a Issue #1 jest zamknięte z podsumowaniem.
