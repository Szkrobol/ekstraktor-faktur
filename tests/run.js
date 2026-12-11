#!/usr/bin/env node
/**
 * Testy logiki ekstraktora. Bez zależności zewnętrznych: Node + pdf.js z vendor/.
 *
 *   node tests/run.js
 *
 * Sprawdza:
 *  1. walidację NIP (suma kontrolna),
 *  2. parsowanie kwot i dat,
 *  3. rozpoznawanie 5 faktur testowych z tests/faktury/ (minimum 90% pól kluczowych),
 *  4. ostrzeżenia: błędny NIP, niezgodna suma pozycji, niezgodne netto+VAT+brutto,
 *  5. duplikaty i eksport CSV/JSON.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const Core = require(path.join(ROOT, 'assets', 'core.js'));
const pdfjs = require(path.join(ROOT, 'vendor', 'pdfjs', 'pdf.min.js'));

pdfjs.GlobalWorkerOptions.workerSrc = path.join(ROOT, 'vendor', 'pdfjs', 'pdf.worker.min.js');

const FAKTURY_DIR = path.join(__dirname, 'faktury');

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed++;
  } else {
    failed++;
    failures.push(name + (detail ? ' -> ' + detail : ''));
    console.log('  FAIL ' + name + (detail ? ' -> ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, actual === expected, 'jest ' + JSON.stringify(actual) + ', oczekiwano ' + JSON.stringify(expected));
}

function section(title) {
  console.log('\n' + title);
}

/* ------------------------------------------------------------------ */
/* 1. NIP                                                             */
/* ------------------------------------------------------------------ */
section('NIP');

eq('poprawny NIP 526-104-08-28', Core.isValidNIP('5261040828'), true);
eq('poprawny NIP bez separatorów', Core.isValidNIP('5213013578'), true);
eq('NIP z prefiksem PL', Core.isValidNIP('PL 6751008927'), true);
eq('NIP z błędną sumą kontrolną', Core.isValidNIP('5261040829'), false);
eq('NIP za krótki', Core.isValidNIP('52610408'), false);
eq('NIP z samych jedynek', Core.isValidNIP('1111111111'), false);
eq('normalizacja NIP', Core.normalizeNIP('526-104-08-28'), '5261040828');
eq('formatowanie NIP', Core.formatNIP('5261040828'), '526-104-08-28');

/* ------------------------------------------------------------------ */
/* 2. Kwoty i daty                                                    */
/* ------------------------------------------------------------------ */
section('Kwoty');

eq('1 234,56', Core.parseAmount('1 234,56'), 1234.56);
eq('1.234,56', Core.parseAmount('1.234,56'), 1234.56);
eq('1,234.56 (angielski)', Core.parseAmount('1,234.56'), 1234.56);
eq('1234.56', Core.parseAmount('1234.56'), 1234.56);
eq('1234,56 PLN', Core.parseAmount('1234,56 PLN'), 1234.56);
eq('4 125,00 zł', Core.parseAmount('4 125,00 zł'), 4125);
eq('-12,30', Core.parseAmount('-12,30'), -12.3);
eq('0,32', Core.parseAmount('0,32'), 0.32);
eq('pusty tekst', Core.parseAmount('brak'), null);
eq('2 000,00', Core.parseAmount('2 000,00'), 2000);
eq('1.795,80', Core.parseAmount('1.795,80'), 1795.8);

section('Daty');

eq('01.12.2026', Core.parseDate('01.12.2026'), '2026-12-01');
eq('1-12-2026', Core.parseDate('1-12-2026'), '2026-12-01');
eq('2026-11-20', Core.parseDate('2026-11-20'), '2026-11-20');
eq('1 grudnia 2026', Core.parseDate('1 grudnia 2026'), '2026-12-01');
eq('31.02.2026 (nie ma takiej daty)', Core.parseDate('31.02.2026'), null);
eq('śmieci', Core.parseDate('brak daty'), null);

/* ------------------------------------------------------------------ */
/* 3. Rozpoznawanie faktur testowych                                  */
/* ------------------------------------------------------------------ */
async function extractText(file) {
  const data = new Uint8Array(fs.readFileSync(file));
  const doc = await pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    standardFontDataUrl: path.join(ROOT, 'vendor', 'pdfjs', 'standard_fonts') + '/'
  }).promise;
  const parts = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent({ disableCombineTextItems: true });
    parts.push(tc.items);
  }
  await doc.destroy();
  return parts;
}

function sameAmount(a, b) {
  if (a == null || b == null) return a === b;
  return Math.abs(Number(a) - Number(b)) < 0.005;
}

async function main() {
  section('Faktury testowe (rozpoznawanie z PDF)');

  const expectedPath = path.join(FAKTURY_DIR, 'expected.json');
  check('istnieje tests/faktury/expected.json', fs.existsSync(expectedPath));
  const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));

  let keyTotal = 0;
  let keyOk = 0;
  const perInvoice = [];

  for (const file of Object.keys(expected)) {
    const exp = expected[file];
    const pages = await extractText(path.join(FAKTURY_DIR, file));
    const items = pages.flat();
    const text = Core.buildText(items);
    const inv = Core.parseInvoiceText(text);

    if (exp._ocr) {
      // Skan bez warstwy tekstowej: pdf.js nie ma czego czytać, to zadanie dla OCR.
      check('skan bez warstwy tekstowej nie daje danych', inv.status === 'error',
        'status=' + inv.status);
      continue;
    }

    const fields = ['number', 'issueDate', 'sellerNIP', 'buyerNIP', 'net', 'vat', 'gross', 'currency'];
    let okHere = 0;
    fields.forEach((f) => {
      keyTotal++;
      let good;
      if (f === 'net' || f === 'vat' || f === 'gross') good = sameAmount(inv[f], exp[f]);
      else good = inv[f] === exp[f];
      if (good) { okHere++; keyOk++; }
      else {
        failures.push(file + ' / ' + f + ': jest ' + JSON.stringify(inv[f]) + ', oczekiwano ' + JSON.stringify(exp[f]));
        console.log('  FAIL ' + file + ' / ' + f + ' -> jest ' + JSON.stringify(inv[f]) +
          ', oczekiwano ' + JSON.stringify(exp[f]));
      }
    });

    // Nazwy podmiotów i termin płatności nie wchodzą do progu 90%, ale raportujemy.
    const soft = [];
    if (exp.sellerName && inv.sellerName !== exp.sellerName) soft.push('sprzedawca: ' + JSON.stringify(inv.sellerName));
    if (exp.buyerName && inv.buyerName !== exp.buyerName) soft.push('nabywca: ' + JSON.stringify(inv.buyerName));
    if (exp.dueDate && inv.dueDate !== exp.dueDate) soft.push('termin: ' + JSON.stringify(inv.dueDate));

    perInvoice.push({ file, okHere, total: fields.length, soft, status: inv.status, warnings: inv.warnings.map((w) => w.code) });

    if (exp._expectWarning) {
      check(file + ': ostrzeżenie ' + exp._expectWarning,
        inv.warnings.some((w) => w.code === exp._expectWarning),
        'ostrzeżenia: ' + inv.warnings.map((w) => w.code).join(', '));
    }
    if (file === 'faktura-04-bledy-nip.pdf') {
      check(file + ': NIP sprzedawcy oznaczony jako błędny',
        !Core.isValidNIP(inv.sellerNIP) && inv.status === 'error', 'status=' + inv.status);
    }
    if (file === 'faktura-05-niezgodna-suma.pdf') {
      check(file + ': suma pozycji niezgodna z netto daje ostrzeżenie',
        inv.warnings.some((w) => w.code === 'suma_pozycji'));
    }
  }

  const pct = keyTotal ? (keyOk / keyTotal) * 100 : 0;
  console.log('\n  Pola kluczowe: ' + keyOk + '/' + keyTotal + ' (' + pct.toFixed(1) + '%)');
  perInvoice.forEach((p) => {
    console.log('  ' + p.file + ': ' + p.okHere + '/' + p.total + ' · status ' + p.status +
      (p.soft.length ? ' · do dopracowania: ' + p.soft.join(', ') : ''));
  });
  check('min. 90% pól kluczowych rozpoznanych', pct >= 90, pct.toFixed(1) + '%');

  /* ------------------------------------------------------------------ */
  /* 4. Kontrole spójności na tekście                                   */
  /* ------------------------------------------------------------------ */
  section('Kontrole spójności');

  const mismatch = Core.parseInvoiceText(
    'FAKTURA VAT nr FV/1/2026\nData wystawienia: 01.12.2026\nNIP: 526-104-08-28\n' +
    'Razem netto 100,00\nKwota VAT 23,00\nRazem brutto 200,00\nRazem do zapłaty 200,00 PLN'
  );
  check('netto+VAT != brutto daje ostrzeżenie',
    mismatch.warnings.some((w) => w.code === 'suma_nie_zgadza_sie'));

  const badNip = Core.parseInvoiceText(
    'FAKTURA nr FV/2/2026\nSprzedawca\nFirma Testowa Sp. z o.o.\nNIP: 526-104-08-29\n' +
    'Nabywca\nKlient SA\nNIP: 521-301-35-78\nRazem netto 10,00\nVAT 2,30\nRazem brutto 12,30'
  );
  check('błędny NIP sprzedawcy daje ostrzeżenie',
    badNip.warnings.some((w) => w.code === 'nip_sprzedawcy_bledny'));
  eq('błędny NIP ustawia status error', badNip.status, 'error');

  const clean = Core.parseInvoiceText(
    'FAKTURA VAT nr FV/3/2026\nSprzedawca\nFirma Dobra Sp. z o.o.\nNIP: 526-104-08-28\n' +
    'Nabywca\nKlient SA\nNIP: 521-301-35-78\nData wystawienia: 02.12.2026\n' +
    'Razem netto 100,00\nKwota VAT 23,00\nRazem brutto 123,00\nRazem do zapłaty 123,00 PLN'
  );
  eq('poprawna faktura ma status ok', clean.status, 'ok');
  eq('status bez duplikatu', Core.statusLabel(clean), 'pewne');

  /* ------------------------------------------------------------------ */
  /* 5. Duplikaty i eksport                                             */
  /* ------------------------------------------------------------------ */
  section('Duplikaty i eksport');

  const a = Object.assign({}, clean, { id: 'a', file: 'a.pdf' });
  const b = Object.assign({}, clean, { id: 'b', file: 'b.pdf' });
  const list = Core.markDuplicates([a, b], []);
  eq('drugi taki sam numer oznaczony jako duplikat', list[1].duplicate && list[1].duplicate.type, 'w-liscie');
  eq('pierwszy bez duplikatu', list[0].duplicate, null);
  eq('duplikat zmienia status na review', list[1].status, 'review');

  const ref = Core.parseReferenceList(Core.toCSV([a]));
  const list2 = Core.markDuplicates([Object.assign({}, clean, { id: 'c' })], ref);
  eq('pozycja z listy porównawczej oznaczona', list2[0].duplicate && list2[0].duplicate.type, 'na-liscie');

  const json = JSON.parse(Core.toJSON([a]));
  eq('JSON ma liczbę faktur', json.liczbaFaktur, 1);
  eq('JSON ma numer faktury', json.faktury[0].numer, 'FV/3/2026');

  const csv = Core.toCSV([a]);
  check('CSV zaczyna się od BOM', csv.charCodeAt(0) === 0xFEFF);
  check('CSV używa średnika', csv.split('\r\n')[0].indexOf(';') > 0);
  check('CSV ma przecinek dziesiętny', csv.indexOf('123,00') > 0);
  check('CSV ma CRLF', csv.indexOf('\r\n') > 0);

  const s = Core.summarize([a, b]);
  eq('podsumowanie liczy faktury', s.count, 2);
  eq('podsumowanie pomija duplikat w sumie', s.totals.PLN, 123);

  /* ------------------------------------------------------------------ */
  section('Wynik');
  console.log('  zdane: ' + passed + ', niezdane: ' + failed);
  if (failed) {
    console.log('\nNiepowodzenia:');
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('  OK - wszystkie testy przeszły');
}

main().catch((e) => {
  console.error('Błąd testu:', e);
  process.exit(1);
});
