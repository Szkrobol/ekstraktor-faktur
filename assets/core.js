/*!
 * core.js - czysta logika ekstraktora faktur (bez DOM, bez sieci).
 * Działa w przeglądarce (window.FakturyCore) i w Node (module.exports).
 * Licencja: MIT
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FakturyCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 1. Normalizacja tekstu i budowa wierszy
   * ------------------------------------------------------------------ */

  var CHAR_FIXES = [
    [/\u00a0/g, ' '],
    [/\u2007/g, ' '],
    [/\u202f/g, ' '],
    [/\u2013|\u2014|\u2212/g, '-'],
    [/\u2019|\u2018/g, "'"],
    [/\u201c|\u201d/g, '"'],
    [/\u00b7/g, ' ']
  ];

  function normalizeText(raw) {
    if (!raw) return '';
    var s = String(raw).replace(/\r\n?/g, '\n');
    for (var i = 0; i < CHAR_FIXES.length; i++) s = s.replace(CHAR_FIXES[i][0], CHAR_FIXES[i][1]);
    s = s.replace(/[ \t]{2,}/g, ' ');
    return s;
  }

  function toLines(raw) {
    return normalizeText(raw)
      .split('\n')
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return l.length > 0; });
  }

  /**
   * Tekst -> wiersze komórek. Komórki rozdziela tabulator (tak buduje je
   * buildText z pdf.js). Zwykły tekst daje wiersze jednokomórkowe.
   */
  function toRows(raw) {
    return normalizeText(raw)
      .split('\n')
      .map(function (line) {
        return line.split('\t')
          .map(function (c) { return c.trim(); })
          .filter(function (c) { return c.length > 0; });
      })
      .filter(function (cells) { return cells.length > 0; });
  }

  function fold(s) {
    return normalizeText(s)
      .toLowerCase()
      .replace(/ą/g, 'a').replace(/ć/g, 'c').replace(/ę/g, 'e')
      .replace(/ł/g, 'l').replace(/ń/g, 'n').replace(/ó/g, 'o')
      .replace(/ś/g, 's').replace(/ź/g, 'z').replace(/ż/g, 'z');
  }

  /* ------------------------------------------------------------------ *
   * 2. NIP
   * ------------------------------------------------------------------ */

  var NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];

  function normalizeNIP(value) {
    if (value == null) return '';
    var digits = String(value).replace(/\D/g, '');
    if (digits.length === 12 && digits.slice(0, 2) === '00') digits = digits.slice(2);
    return digits;
  }

  /** Suma kontrolna NIP. true tylko dla poprawnych 10 cyfr. */
  function isValidNIP(value) {
    var nip = normalizeNIP(value);
    if (nip.length !== 10) return false;
    if (/^(\d)\1{9}$/.test(nip)) return false;
    var sum = 0;
    for (var i = 0; i < 9; i++) sum += Number(nip[i]) * NIP_WEIGHTS[i];
    var check = sum % 11;
    if (check === 10) return false;
    return check === Number(nip[9]);
  }

  function formatNIP(value) {
    var nip = normalizeNIP(value);
    if (nip.length !== 10) return value == null ? '' : String(value);
    return nip.slice(0, 3) + '-' + nip.slice(3, 6) + '-' + nip.slice(6, 8) + '-' + nip.slice(8);
  }

  /* ------------------------------------------------------------------ *
   * 3. Liczby i daty
   * ------------------------------------------------------------------ */

  function parseAmount(value) {
    if (typeof value === 'number') return isFinite(value) ? value : null;
    if (value == null) return null;
    var s = String(value)
      .replace(/\u00a0|\u2007|\u202f/g, ' ')
      .replace(/[^\d.,\- ]/g, '')
      .trim();
    if (!s) return null;

    var negative = /^-/.test(s);
    s = s.replace(/-/g, '');
    var hasComma = s.indexOf(',') >= 0;
    var hasDot = s.indexOf('.') >= 0;

    if (hasComma && hasDot) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (hasComma) {
      var partsC = s.split(',');
      s = partsC.length > 2 ? partsC.join('') : partsC[0] + '.' + partsC[1];
    } else if (hasDot) {
      var partsD = s.split('.');
      if (partsD.length > 2) s = partsD.join('');
      else if (partsD[1].length === 3 && partsD[0].length <= 3) s = partsD.join('');
    }

    s = s.replace(/ /g, '');
    if (!/^\d*(\.\d+)?$/.test(s) || s === '' || s === '.') return null;
    var n = parseFloat(s);
    if (!isFinite(n)) return null;
    return negative ? -n : n;
  }

  var MONTHS = {
    stycznia: 1, luty: 2, lutego: 2, marzec: 3, marca: 3, kwiecien: 4, kwietnia: 4,
    maj: 5, maja: 5, czerwiec: 6, czerwca: 6, lipiec: 7, lipca: 7, sierpien: 8,
    sierpnia: 8, wrzesien: 9, wrzesnia: 9, pazdziernik: 10, pazdziernika: 10,
    listopad: 11, listopada: 11, grudzien: 12, grudnia: 12
  };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function validYmd(y, m, d) {
    if (!(y >= 1990 && y <= 2100) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return false;
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function ymd(y, m, d) {
    return validYmd(y, m, d) ? y + '-' + pad2(m) + '-' + pad2(d) : null;
  }

  function parseDate(value) {
    if (!value) return null;
    var s = normalizeText(String(value)).toLowerCase();

    var m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return ymd(+m[1], +m[2], +m[3]);

    m = s.match(/(\d{1,2})[.\-\/](\d{1,2})[.\-\/](\d{2,4})/);
    if (m) {
      var y = +m[3];
      if (y < 100) y += y < 70 ? 2000 : 1900;
      return ymd(y, +m[2], +m[1]);
    }

    m = s.match(/(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})/);
    if (m) {
      var mon = MONTHS[fold(m[2])];
      if (mon) return ymd(+m[3], mon, +m[1]);
    }
    return null;
  }

  var DATE_RE = /\b\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4}\b|\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\s+[a-ząćęłńóśźż]+\s+\d{4}\b/i;

  /* ------------------------------------------------------------------ *
   * 4. Słowniki etykiet
   * ------------------------------------------------------------------ */

  var LABELS = {
    seller: [
      'sprzedawca \\(wystawca\\)', 'dane sprzedawcy', 'podmiot wystawiajacy',
      'sprzedawca', 'wystawca', 'wystawil', 'faktura wystawiona przez'
    ],
    buyer: [
      'nabywca \\(odbiorca\\)', 'dane nabywcy', 'odbiorca faktury',
      'nabywca', 'odbiorca', 'kupujacy', 'zamawiajacy'
    ],
    number: [
      'faktura vat nr', 'faktura vat numer', 'faktura nr', 'faktura numer',
      'nr faktury vat', 'nr faktury', 'numer faktury', 'faktura'
    ],
    issueDate: [
      'data wystawienia faktury', 'data wystawienia', 'data wyst', 'data faktury', 'wystawiono'
    ],
    saleDate: [
      'data sprzedazy \\(dostawy\\)', 'data sprzedazy/dostawy', 'data sprzedazy',
      'data dostawy', 'data wykonania uslugi', 'data transakcji'
    ],
    dueDate: [
      'termin platnosci faktury', 'termin platnosci', 'termin zaplaty',
      'platne do', 'zaplata do', 'do zaplaty do', 'data platnosci'
    ],
    gross: [
      'razem do zaplaty', 'kwota do zaplaty', 'do zaplaty', 'razem brutto',
      'suma brutto', 'wartosc brutto', 'brutto razem', 'total brutto',
      'naleznosc ogolem', 'razem z vat'
    ],
    net: [
      'razem wartosc netto', 'razem netto', 'suma netto', 'wartosc netto',
      'netto razem', 'total netto'
    ],
    vat: [
      'kwota podatku vat', 'kwota vat', 'podatek vat', 'razem vat', 'vat razem',
      'suma vat', 'total vat', 'wartosc vat', 'podatek'
    ]
  };

  var ALL_DATE_LABELS = LABELS.issueDate.concat(LABELS.saleDate, LABELS.dueDate);

  function labelRegex(label) {
    return new RegExp('(?:^|[^a-z0-9])' + label + '\\b');
  }

  function labelInRow(row, labelList) {
    for (var c = 0; c < row.length; c++) {
      var f = fold(row[c]);
      for (var j = 0; j < labelList.length; j++) {
        if (labelRegex(labelList[j]).test(f)) return { cell: c, label: labelList[j] };
      }
    }
    return null;
  }

  function findLabelRow(rows, labelList) {
    for (var r = 0; r < rows.length; r++) {
      var hit = labelInRow(rows[r], labelList);
      if (hit) return { row: r, cell: hit.cell, label: hit.label };
    }
    return null;
  }

  /** Reszta komórki po etykiecie (fold nie zmienia długości, więc cięcie jest bezpieczne). */
  function stripLabel(cellText, labelList) {
    if (!cellText) return '';
    var f = fold(cellText);
    for (var j = 0; j < labelList.length; j++) {
      var m = f.match(new RegExp('(?:^|[^a-z0-9])' + labelList[j] + '\\b\\s*[:.\\-]?\\s*'));
      if (m) return cellText.slice(m.index + m[0].length).trim();
    }
    return '';
  }

  var HEADER_CELL_RE = /^(lp\.?|l\.p\.?|nazwa|towar|usluga|indeks|ilosc|jm|j\.m\.|cena|stawka|vat|netto|brutto|wartosc|rabat|poz\.?)$/i;

  function isHeaderRow(row) {
    var hits = 0;
    for (var i = 0; i < row.length; i++) {
      if (HEADER_CELL_RE.test(row[i].trim())) hits++;
    }
    return hits >= 2;
  }

  /* ------------------------------------------------------------------ *
   * 5. Matchery wartości
   * ------------------------------------------------------------------ */

  function amountMatcher(s) {
    if (!s) return null;
    var t = String(s).replace(/PLN|EUR|USD|GBP|CZK|CHF|zł|zl|€|\$|£/gi, '').trim();
    if (/[A-Za-z]/.test(t)) return null;
    if (/%/.test(t)) return null;
    if (!/\d/.test(t)) return null;
    var v = parseAmount(t);
    if (v === null) return null;
    if (Math.abs(v) > 1e9) return null;
    return v;
  }

  function dateMatcher(s) {
    if (!s) return null;
    return parseDate(s);
  }

  function numberMatcher(s) {
    if (!s) return null;
    var t = String(s).trim().replace(/^[:\-.\s]+/, '');
    if (!/\d/.test(t)) return null;
    t = t.split(/\s{2,}|z dnia|\bdata\b/i)[0].trim();
    if (/[\/\-.]$/.test(t)) return null;
    t = t.replace(/[.,;]$/, '').trim();
    if (t.length < 3 || t.length > 40) return null;
    return t;
  }

  function textMatcher(s) {
    if (!s) return null;
    var t = String(s).trim();
    return /[a-z]{2,}/i.test(t) ? t : null;
  }

  /**
   * Szuka wartości powiązanej z etykietą:
   *  1) reszta tej samej komórki ("Termin płatności: 15.12.2026"),
   *  2) kolejne komórki tego samego wiersza ("Wartość brutto | 7 872,00"),
   *  3) komórka pod etykietą (układ tabelaryczny z nagłówkami).
   */
  function findValue(rows, labelList, matcher, opts) {
    var o = opts || {};
    var maxBelow = o.maxBelow == null ? 3 : o.maxBelow;
    var blockLabels = o.blockLabels || [];
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var hit = labelInRow(row, labelList);
      if (!hit) continue;
      if (isHeaderRow(row) && !o.allowHeader) continue;

      var rest = stripLabel(row[hit.cell], labelList);
      var v = matcher(rest);
      if (v) return { value: v, raw: rest, row: r, how: 'cell' };

      for (var c = hit.cell + 1; c < row.length; c++) {
        v = matcher(row[c]);
        if (v) return { value: v, raw: row[c], row: r, how: 'row' };
      }

      for (var k = 1; k <= maxBelow; k++) {
        var below = rows[r + k];
        if (!below) break;
        if (blockLabels.length && labelInRow(below, blockLabels)) break;
        if (labelInRow(below, labelList)) break;
        var idx = Math.min(hit.cell, below.length - 1);
        v = matcher(below[idx]);
        if (v) return { value: v, raw: below[idx], row: r + k, how: 'below' };
        if (below.length === 1) {
          v = matcher(below[0]);
          if (v) return { value: v, raw: below[0], row: r + k, how: 'below' };
        }
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * 6. Podmioty
   * ------------------------------------------------------------------ */

  var NIP_SOURCE = '(?:\\d{3}[- ]?\\d{2}[- ]?\\d{2}[- ]?\\d{3}|\\d{3}[- ]?\\d{3}[- ]?\\d{2}[- ]?\\d{2}|\\d{10})';

  function findAllNIPs(rows) {
    var found = [];
    var re = new RegExp('(?:^|[^\\d])(' + NIP_SOURCE + ')(?![\\d])', 'g');
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < rows[r].length; c++) {
        var text = rows[r][c];
        var m;
        re.lastIndex = 0;
        while ((m = re.exec(text)) !== null) {
          var nip = normalizeNIP(m[1]);
          if (nip.length !== 10) continue;
          if (found.some(function (f) { return f.nip === nip && f.row === r && f.cell === c; })) continue;
          found.push({ nip: nip, valid: isValidNIP(nip), row: r, cell: c });
        }
      }
    }
    return found;
  }

  var ADDRESS_RE = /^(ul\.|al\.|os\.|pl\.|plac|rynek|ulica|aleja|osiedle)\b/i;
  var POSTAL_RE = /^\d{2}-\d{3}\b/;

  function looksLikeCompany(line) {
    if (!line) return false;
    var t = line.trim();
    if (t.length < 4 || t.length > 80) return false;
    if (ADDRESS_RE.test(t) || POSTAL_RE.test(t)) return false;
    if (/^(faktura|invoice|data|nip|regon|konto|bank|tel|e-?mail|www|strona|do zaplaty)/i.test(t)) return false;
    if (/nip/i.test(t)) return false;
    if (DATE_RE.test(t) && t.length < 24) return false;
    if (/^[\d\s.,%\/\-]+$/.test(t)) return false;
    return /[a-z]{2,}/i.test(fold(t));
  }

  function entityFromRows(rows, labelList, stopLabels, nips) {
    var result = { name: null, nip: null };
    var hit = findLabelRow(rows, labelList);
    if (!hit) return result;

    var col = hit.cell;
    var rest = stripLabel(rows[hit.row][col], labelList);
    if (rest && /[a-z]{2,}/i.test(rest)) result.name = rest;

    // Nazwa w tym samym wierszu, w kolejnej komórce (ale nie etykieta drugiej strony).
    var otherLabels = LABELS.seller.concat(LABELS.buyer);
    if (!result.name) {
      for (var c = col + 1; c < rows[hit.row].length; c++) {
        var cand0 = rows[hit.row][c];
        if (labelInRow([cand0], otherLabels)) continue;
        if (looksLikeCompany(cand0)) { result.name = cand0; break; }
      }
    }

    for (var k = 1; k <= 7 && hit.row + k < rows.length; k++) {
      var below = rows[hit.row + k];
      if (stopLabels && labelInRow(below, stopLabels)) break;
      if (!result.name) {
        var idx = Math.min(col, below.length - 1);
        if (looksLikeCompany(below[idx])) result.name = below[idx];
        else if (below.length === 1 && looksLikeCompany(below[0])) result.name = below[0];
      }
    }

    // NIP w tej samej kolumnie, poniżej etykiety.
    var inColumn = nips.filter(function (n) {
      return n.row > hit.row && n.cell === col;
    });
    if (inColumn.length) result.nip = inColumn[0].nip;
    else {
      var below2 = nips.filter(function (n) { return n.row > hit.row; });
      if (below2.length) result.nip = below2[0].nip;
    }
    return result;
  }

  /* ------------------------------------------------------------------ *
   * 7. Pozycje i stawki VAT
   * ------------------------------------------------------------------ */

  var RATE_CELL_RE = /^(\d{1,2})\s*%$/;
  var TOTAL_NAME_RE = /^(razem|suma|ogolem|ogółem|do zaplaty|do zapłaty|stawka|podsumowanie|lp)\b/i;

  function cellAmount(cell) {
    if (RATE_CELL_RE.test(cell)) return null;
    return amountMatcher(cell);
  }

  var UNIT_WORD = '(?:szt\\.?|usl\\.?|usł\\.?|godz\\.?|kg|kpl\\.?|opak\\.?|m2|mb|m|l|km|doba|h)';

  /**
   * Pozycja z jednego ciągu tekstu - dla faktur, w których cała linia pozycji
   * jest jednym blokiem tekstowym (bez kolumn): "Nazwa 2 szt. 389,00 778,00".
   */
  function parseItemFromText(text) {
    var t = String(text || '').trim();
    if (t.length < 8 || t.length > 200) return null;
    var re = new RegExp(
      '^(\\d{1,2}[.)]\\s*)?(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*' + UNIT_WORD + '?\\s+' +
      '([\\d ]+[.,]\\d{2})\\s+(?:(\\d{1,2})\\s*%\\s+)?([\\d ]+[.,]\\d{2})$'
    );
    var m = t.match(re);
    if (!m) return null;
    var name = m[2].trim();
    if (name.length < 3 || TOTAL_NAME_RE.test(name)) return null;
    if (/^(nazwa|towar|usluga|indeks|lp)\b/i.test(name)) return null;
    var qty = parseAmount(m[3]);
    var price = parseAmount(m[4]);
    var net = parseAmount(m[6]);
    if (qty === null || price === null || net === null) return null;
    if (!(qty > 0) || !(net > 0) || price < 0) return null;
    if (Math.abs(qty * price - net) > Math.max(0.02, Math.abs(net) * 0.01)) return null;
    var unitMatch = t.slice(m[0].indexOf(m[3]) + m[3].length).match(new RegExp('^\\s*(' + UNIT_WORD + ')'));
    return {
      name: name,
      qty: qty,
      unit: unitMatch ? unitMatch[1] : '',
      unitPrice: price,
      net: net
    };
  }

  function parseItemsFromRows(rows) {
    var items = [];
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (!row.length) continue;
      if (row.length < 3) {
        var single = parseItemFromText(row.join(' '));
        if (single) items.push(single);
        continue;
      }
      if (isHeaderRow(row)) continue;

      var nameIdx = -1;
      for (var c = 0; c < row.length; c++) {
        if (/[a-z]{2,}/i.test(fold(row[c])) && !HEADER_CELL_RE.test(row[c].trim()) &&
            !RATE_CELL_RE.test(row[c])) { nameIdx = c; break; }
      }
      if (nameIdx < 0) continue;

      var name = row[nameIdx].replace(/^\d{1,2}[.)]?\s+/, '').trim();
      if (name.length < 3) continue;
      if (TOTAL_NAME_RE.test(name)) continue;
      if (/^(nazwa|towar|usluga|indeks)\b/i.test(name)) continue;

      var numerics = [];
      var unit = '';
      for (var i = nameIdx + 1; i < row.length; i++) {
        var cell = row[i];
        if (RATE_CELL_RE.test(cell)) continue;
        // Komórka "2 szt." łączy ilość z jednostką.
        var qm = cell.match(new RegExp('^(\\d+(?:[.,]\\d+)?)\\s*(' + UNIT_WORD + ')$'));
        if (qm) {
          numerics.push(parseAmount(qm[1]));
          if (!unit) unit = qm[2];
          continue;
        }
        var amount = cellAmount(cell);
        if (amount !== null) { numerics.push(amount); continue; }
        if (!unit && /^(szt|usl|usł|godz|kg|m2|m|kpl|opak|l|mb|km|h|doba|ryczałt|ryczalt)\.?$/i.test(cell)) unit = cell;
      }
      if (numerics.length < 2) continue;

      var qty, price, net;
      if (numerics.length >= 3) {
        qty = numerics[0];
        price = numerics[numerics.length - 2];
        net = numerics[numerics.length - 1];
      } else {
        qty = 1;
        price = numerics[0];
        net = numerics[1];
      }
      if (!(net > 0) || !(qty > 0) || !(price >= 0)) continue;
      var expected = qty * price;
      if (Math.abs(expected - net) > Math.max(0.02, Math.abs(net) * 0.01)) continue;

      items.push({ name: name, qty: qty, unit: unit, unitPrice: price, net: net });
    }
    return items;
  }

  function parseVatRatesFromRows(rows) {
    var byRate = {};
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (!row.length) continue;
      var first = row[0].trim();
      var m = first.match(RATE_CELL_RE);
      if (!m) continue;
      var rate = Number(m[1]);
      if (rate > 100) continue;
      var amounts = [];
      for (var c = 1; c < row.length; c++) {
        var a = cellAmount(row[c]);
        if (a !== null) amounts.push(a);
      }
      if (amounts.length < 2) continue;
      var net = amounts[amounts.length - 3] != null && amounts.length >= 3 ? amounts[amounts.length - 3] : amounts[0];
      var vat = amounts[amounts.length - 2];
      var prev = byRate[rate];
      if (!prev || (prev.amounts || 0) < amounts.length) {
        byRate[rate] = { rate: rate, net: net, vat: vat, amounts: amounts.length };
      }
    }
    return Object.keys(byRate).map(function (k) {
      return { rate: byRate[k].rate, net: byRate[k].net, vat: byRate[k].vat };
    }).sort(function (a, b) { return b.rate - a.rate; });
  }

  /* ------------------------------------------------------------------ *
   * 8. Waluta
   * ------------------------------------------------------------------ */

  var CURRENCIES = [
    { code: 'PLN', re: /\bpln\b|z[lł]\b/gi },
    { code: 'EUR', re: /\beur\b|€/gi },
    { code: 'USD', re: /\busd\b|\$/gi },
    { code: 'GBP', re: /\bgbp\b|£/gi },
    { code: 'CZK', re: /\bczk\b|kč/gi },
    { code: 'CHF', re: /\bchf\b/gi }
  ];

  function detectCurrency(text) {
    var best = null;
    var bestN = 0;
    for (var i = 0; i < CURRENCIES.length; i++) {
      var m = String(text).match(CURRENCIES[i].re);
      if (m && m.length > bestN) { bestN = m.length; best = CURRENCIES[i].code; }
    }
    return best || 'PLN';
  }

  /* ------------------------------------------------------------------ *
   * 9. Główny parser
   * ------------------------------------------------------------------ */

  var KEY_FIELDS = ['number', 'issueDate', 'sellerNIP', 'buyerNIP', 'net', 'vat', 'gross', 'currency'];

  function round2(n) { return n == null ? null : Math.round(n * 100) / 100; }

  function fmtMoney(n) {
    if (n == null || !isFinite(n)) return '-';
    return n.toFixed(2).replace('.', ',');
  }

  function emptyInvoice() {
    return {
      file: '',
      number: null,
      issueDate: null,
      saleDate: null,
      dueDate: null,
      sellerName: null,
      sellerNIP: null,
      buyerName: null,
      buyerNIP: null,
      net: null,
      vat: null,
      gross: null,
      currency: 'PLN',
      vatRates: [],
      items: [],
      source: 'tekst',
      confidence: {},
      warnings: [],
      status: 'review'
    };
  }

  function pushWarning(inv, code, message, field) {
    inv.warnings.push({ code: code, message: message, field: field || null });
  }

  function parseInvoiceText(rawText) {
    var inv = emptyInvoice();
    var rows = toRows(rawText);
    var fullText = rows.map(function (r) { return r.join(' '); }).join('\n');

    if (!rows.length) {
      pushWarning(inv, 'brak_tekstu', 'Nie udało się odczytać tekstu z dokumentu.', null);
      inv.status = 'error';
      return inv;
    }

    var conf = {};

    /* --- numer faktury --- */
    var numHit = findValue(rows, LABELS.number, numberMatcher, { maxBelow: 2, allowHeader: true });
    if (numHit) {
      inv.number = numHit.value;
      conf.number = numHit.how === 'below' ? 'low' : 'high';
    } else {
      var loose = fullText.match(/\b((?:FV|FA|F|INV)[\/\-][A-Z0-9\/\-]{3,24})\b/);
      if (loose) { inv.number = loose[1]; conf.number = 'low'; }
      else { pushWarning(inv, 'brak_numeru', 'Nie znaleziono numeru faktury.', 'number'); conf.number = 'missing'; }
    }

    /* --- daty --- */
    var issue = findValue(rows, LABELS.issueDate, dateMatcher, { blockLabels: ALL_DATE_LABELS });
    if (issue) { inv.issueDate = issue.value; conf.issueDate = 'high'; }
    else {
      var firstDate = fullText.match(DATE_RE);
      if (firstDate) {
        inv.issueDate = parseDate(firstDate[0]);
        conf.issueDate = inv.issueDate ? 'low' : 'missing';
        if (inv.issueDate) pushWarning(inv, 'data_bez_etykiety', 'Data wystawienia odczytana bez etykiety, sprawdź.', 'issueDate');
      }
      if (!inv.issueDate) { pushWarning(inv, 'brak_daty', 'Nie znaleziono daty wystawienia.', 'issueDate'); conf.issueDate = 'missing'; }
    }

    var sale = findValue(rows, LABELS.saleDate, dateMatcher, { blockLabels: ALL_DATE_LABELS });
    if (sale) { inv.saleDate = sale.value; conf.saleDate = 'high'; }

    var due = findValue(rows, LABELS.dueDate, dateMatcher, { blockLabels: ALL_DATE_LABELS });
    if (due) { inv.dueDate = due.value; conf.dueDate = 'high'; }

    /* --- podmioty --- */
    var nips = findAllNIPs(rows);
    var seller = entityFromRows(rows, LABELS.seller, LABELS.buyer, nips);
    var buyer = entityFromRows(rows, LABELS.buyer, [].concat(LABELS.gross, LABELS.net, LABELS.vat), nips);

    if (!seller.nip && buyer.nip) {
      var other = nips.filter(function (n) { return n.nip !== buyer.nip; });
      if (other.length) seller.nip = other[0].nip;
    }
    if (!buyer.nip && seller.nip) {
      var other2 = nips.filter(function (n) { return n.nip !== seller.nip; });
      if (other2.length) buyer.nip = other2[0].nip;
    }
    if (!seller.nip && !buyer.nip && nips.length) {
      seller.nip = nips[0].nip;
      if (nips.length > 1) buyer.nip = nips[1].nip;
    }
    if (!buyer.nip && nips.length > 1) {
      var left = nips.filter(function (n) { return n.nip !== seller.nip; });
      if (left.length) buyer.nip = left[0].nip;
    }

    if (!seller.name) {
      for (var s = 0; s < Math.min(rows.length, 8); s++) {
        for (var c = 0; c < rows[s].length; c++) {
          if (looksLikeCompany(rows[s][c]) && normalizeNIP(rows[s][c]).length !== 10) { seller.name = rows[s][c]; break; }
        }
        if (seller.name) break;
      }
    }

    inv.sellerName = seller.name;
    inv.sellerNIP = seller.nip;
    inv.buyerName = buyer.name;
    inv.buyerNIP = buyer.nip;

    conf.sellerName = seller.name ? 'high' : 'missing';
    conf.sellerNIP = seller.nip ? (isValidNIP(seller.nip) ? 'high' : 'low') : 'missing';
    conf.buyerName = buyer.name ? 'high' : 'missing';
    conf.buyerNIP = buyer.nip ? (isValidNIP(buyer.nip) ? 'high' : 'low') : 'missing';

    if (!seller.nip) pushWarning(inv, 'brak_nip_sprzedawcy', 'Brak NIP sprzedawcy.', 'sellerNIP');
    if (!buyer.nip) pushWarning(inv, 'brak_nip_nabywcy', 'Brak NIP nabywcy.', 'buyerNIP');

    /* --- kwoty --- */
    var grossHit = findValue(rows, LABELS.gross, amountMatcher, { maxBelow: 2 });
    var netHit = findValue(rows, LABELS.net, amountMatcher, { maxBelow: 2 });
    var vatHit = findValue(rows, LABELS.vat, amountMatcher, { maxBelow: 2 });

    inv.vatRates = parseVatRatesFromRows(rows);

    var tableNet = null, tableVat = null;
    if (inv.vatRates.length) {
      var sumNet = 0, sumVat = 0, complete = true;
      inv.vatRates.forEach(function (r) {
        if (r.net == null || r.vat == null) complete = false;
        else { sumNet += r.net; sumVat += r.vat; }
      });
      if (complete) { tableNet = round2(sumNet); tableVat = round2(sumVat); }
    }

    // Wiersz "Razem | netto | VAT | brutto" jako zapas.
    var totalsRow = null;
    for (var r2 = 0; r2 < rows.length; r2++) {
      var row = rows[r2];
      if (!row.length) continue;
      if (!/^(razem|suma|ogolem|ogółem)\b/i.test(row[0].trim())) continue;
      var nums = [];
      for (var c2 = 1; c2 < row.length; c2++) {
        var a2 = cellAmount(row[c2]);
        if (a2 !== null) nums.push(a2);
      }
      if (nums.length >= 3) { totalsRow = { net: nums[nums.length - 3], vat: nums[nums.length - 2], gross: nums[nums.length - 1] }; break; }
      if (nums.length === 2) { totalsRow = { net: nums[0], vat: nums[1], gross: round2(nums[0] + nums[1]) }; break; }
    }

    inv.net = netHit ? round2(netHit.value) : (tableNet != null ? tableNet : (totalsRow ? totalsRow.net : null));
    inv.vat = vatHit ? round2(vatHit.value) : (tableVat != null ? tableVat : (totalsRow ? totalsRow.vat : null));
    inv.gross = grossHit ? round2(grossHit.value) : (totalsRow ? totalsRow.gross : null);

    conf.net = inv.net != null ? (netHit || tableNet != null ? 'high' : 'low') : 'missing';
    conf.vat = inv.vat != null ? (vatHit || tableVat != null ? 'high' : 'low') : 'missing';
    conf.gross = inv.gross != null ? (grossHit ? 'high' : 'low') : 'missing';

    if (inv.gross == null && inv.net != null && inv.vat != null) inv.gross = round2(inv.net + inv.vat);
    if (inv.net == null && inv.gross != null && inv.vat != null) inv.net = round2(inv.gross - inv.vat);
    if (inv.vat == null && inv.gross != null && inv.net != null) inv.vat = round2(inv.gross - inv.net);

    if (inv.gross == null) pushWarning(inv, 'brak_brutto', 'Nie znaleziono kwoty brutto.', 'gross');
    if (inv.net == null) pushWarning(inv, 'brak_netto', 'Nie znaleziono kwoty netto.', 'net');
    if (inv.vat == null) pushWarning(inv, 'brak_vat', 'Nie znaleziono kwoty VAT.', 'vat');

    /* --- waluta --- */
    inv.currency = detectCurrency(fullText);
    conf.currency = 'high';

    /* --- pozycje --- */
    inv.items = parseItemsFromRows(rows);
    if (inv.items.length && inv.net != null) {
      var itemsSum = round2(inv.items.reduce(function (a, it) { return a + it.net; }, 0));
      if (Math.abs(itemsSum - inv.net) > Math.max(0.05, Math.abs(inv.net) * 0.005)) {
        pushWarning(inv, 'suma_pozycji',
          'Suma pozycji (' + fmtMoney(itemsSum) + ') nie zgadza się z netto (' + fmtMoney(inv.net) + ').', 'net');
      }
    }

    /* --- kontrole spójności --- */
    if (inv.net != null && inv.vat != null && inv.gross != null) {
      if (Math.abs(inv.net + inv.vat - inv.gross) > 0.02) {
        pushWarning(inv, 'suma_nie_zgadza_sie',
          'Netto + VAT = ' + fmtMoney(round2(inv.net + inv.vat)) + ', a brutto to ' + fmtMoney(inv.gross) + '.', 'gross');
      }
    }
    if (inv.issueDate && inv.dueDate && inv.dueDate < inv.issueDate) {
      pushWarning(inv, 'termin_przed_data', 'Termin płatności jest wcześniejszy niż data wystawienia.', 'dueDate');
    }
    if (inv.sellerNIP && !isValidNIP(inv.sellerNIP)) {
      pushWarning(inv, 'nip_sprzedawcy_bledny',
        'NIP sprzedawcy ' + formatNIP(inv.sellerNIP) + ' ma błędną sumę kontrolną.', 'sellerNIP');
    }
    if (inv.buyerNIP && !isValidNIP(inv.buyerNIP)) {
      pushWarning(inv, 'nip_nabywcy_bledny',
        'NIP nabywcy ' + formatNIP(inv.buyerNIP) + ' ma błędną sumę kontrolną.', 'buyerNIP');
    }
    if (inv.currency !== 'PLN' && inv.gross != null) {
      pushWarning(inv, 'waluta_obca', 'Faktura w walucie ' + inv.currency + ', sprawdź kwoty i kurs.', 'currency');
    }

    inv.confidence = conf;
    inv.status = computeStatus(inv);
    return inv;
  }

  function computeStatus(inv) {
    var errorCodes = ['brak_tekstu', 'suma_nie_zgadza_sie', 'nip_sprzedawcy_bledny', 'nip_nabywcy_bledny'];
    var hasError = inv.warnings.some(function (w) { return errorCodes.indexOf(w.code) >= 0; });
    if (hasError) return 'error';
    var missingKey = KEY_FIELDS.some(function (f) {
      return inv[f] == null || inv[f] === '' || inv.confidence[f] === 'missing';
    });
    var lowConf = Object.keys(inv.confidence).some(function (k) { return inv.confidence[k] === 'low'; });
    var otherWarn = inv.warnings.some(function (w) { return errorCodes.indexOf(w.code) < 0; });
    if (missingKey || lowConf || otherWarn) return 'review';
    return 'ok';
  }

  /** Po ręcznej edycji: przelicza status i ostrzeżenia od nowa. */
  function revalidate(inv) {
    var copy = JSON.parse(JSON.stringify(inv));
    var warnings = [];
    (copy.warnings || []).forEach(function (w) {
      if (w.code === 'brak_tekstu') { warnings.push(w); return; }
      if (w.field && copy[w.field] != null && copy[w.field] !== '') return;
      warnings.push(w);
    });
    copy.warnings = warnings;

    if (copy.sellerNIP && !isValidNIP(copy.sellerNIP) && !hasCode(warnings, 'nip_sprzedawcy_bledny')) {
      pushWarning(copy, 'nip_sprzedawcy_bledny', 'NIP sprzedawcy ' + formatNIP(copy.sellerNIP) + ' ma błędną sumę kontrolną.', 'sellerNIP');
    }
    if (copy.buyerNIP && !isValidNIP(copy.buyerNIP) && !hasCode(warnings, 'nip_nabywcy_bledny')) {
      pushWarning(copy, 'nip_nabywcy_bledny', 'NIP nabywcy ' + formatNIP(copy.buyerNIP) + ' ma błędną sumę kontrolną.', 'buyerNIP');
    }
    if (copy.net != null && copy.vat != null && copy.gross != null) {
      var diff = Math.abs(copy.net + copy.vat - copy.gross);
      copy.warnings = copy.warnings.filter(function (w) { return w.code !== 'suma_nie_zgadza_sie'; });
      if (diff > 0.02) {
        pushWarning(copy, 'suma_nie_zgadza_sie',
          'Netto + VAT = ' + fmtMoney(round2(copy.net + copy.vat)) + ', a brutto to ' + fmtMoney(copy.gross) + '.', 'gross');
      }
    }
    if (copy.issueDate && copy.dueDate && copy.dueDate < copy.issueDate && !hasCode(copy.warnings, 'termin_przed_data')) {
      pushWarning(copy, 'termin_przed_data', 'Termin płatności jest wcześniejszy niż data wystawienia.', 'dueDate');
    }
    KEY_FIELDS.forEach(function (f) {
      if (copy[f] != null && copy[f] !== '' && copy.confidence[f] === 'missing') copy.confidence[f] = 'high';
    });
    copy.status = computeStatus(copy);
    return copy;
  }

  function hasCode(warnings, code) {
    return warnings.some(function (w) { return w.code === code; });
  }

  /* ------------------------------------------------------------------ *
   * 10. Warstwa tekstowa pdf.js -> wiersze z komórkami
   * ------------------------------------------------------------------ */

  /**
   * Skleja elementy pdf.js (str + transform + width) w wiersze.
   * Elementy w jednym wierszu łączy spacjami, a kolumny (duży odstęp)
   * rozdziela tabulatorem - dzięki temu parser widzi układ tabeli.
   */
  function buildText(items, options) {
    var opts = options || {};
    var yTol = opts.yTolerance || 2.5;
    var spaceGap = opts.spaceGap || 0.6;
    var columnGap = opts.columnGap || 6;

    var rows = [];
    for (var i = 0; i < (items || []).length; i++) {
      var it = items[i];
      if (!it || typeof it.str !== 'string' || !it.str.length) continue;
      var tr = it.transform || [1, 0, 0, 1, 0, 0];
      var x = tr[4];
      var y = tr[5];
      var h = Math.abs(tr[3]) || Math.abs(tr[0]) || 10;
      var w = typeof it.width === 'number' ? it.width : 0;

      var row = null;
      for (var r = 0; r < rows.length; r++) {
        if (Math.abs(rows[r].y - y) <= yTol) { row = rows[r]; break; }
      }
      if (!row) { row = { y: y, h: h, parts: [] }; rows.push(row); }
      row.parts.push({ x: x, str: it.str, w: w });
      if (h > row.h) row.h = h;
    }

    rows.sort(function (a, b) { return b.y - a.y; });

    var out = [];
    rows.forEach(function (row) {
      row.parts.sort(function (a, b) { return a.x - b.x; });
      var line = '';
      var prevEnd = null;
      var pendingGap = 0;
      row.parts.forEach(function (part) {
        // pdf.js wstawia czasem "spacje" o szerokości całej przerwy między kolumnami.
        // Taka sztuczna spacja nie jest treścią, tylko informacją o odstępie.
        if (!part.str.trim()) {
          pendingGap = Math.max(pendingGap, part.w || 0);
          return;
        }
        if (prevEnd !== null) {
          var gap = Math.max(part.x - prevEnd, pendingGap);
          if (gap > columnGap) line += '\t';
          else if (gap > spaceGap) line += ' ';
        }
        line += part.str;
        prevEnd = part.x + (part.w || 0);
        pendingGap = 0;
      });
      var trimmed = line.replace(/[ \t]+$/g, '');
      if (trimmed.trim().length) out.push(trimmed);
    });

    return out.join('\n');
  }

  function parseInvoiceFromItems(items) {
    return parseInvoiceText(buildText(items));
  }

  /* ------------------------------------------------------------------ *
   * 11. Duplikaty
   * ------------------------------------------------------------------ */

  function invoiceKey(inv) {
    var num = (inv.number || '').toString().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!num) return null;
    return num + '|' + normalizeNIP(inv.sellerNIP);
  }

  function markDuplicates(invoices, referenceList) {
    var seen = {};
    var ref = {};
    (referenceList || []).forEach(function (r) {
      var k = invoiceKey(r);
      if (k) ref[k] = r;
    });

    invoices.forEach(function (inv) {
      inv.duplicate = null;
      var k = invoiceKey(inv);
      if (!k) return;
      if (seen[k]) {
        inv.duplicate = { type: 'w-liscie', first: seen[k] };
        if (inv.status === 'ok') inv.status = 'review';
      } else {
        seen[k] = inv.id;
      }
      if (ref[k]) {
        inv.duplicate = { type: 'na-liscie', first: ref[k].id || ref[k].file || null };
        if (inv.status === 'ok') inv.status = 'review';
      }
    });
    return invoices;
  }

  /* ------------------------------------------------------------------ *
   * 12. Eksport i import
   * ------------------------------------------------------------------ */

  var CSV_COLUMNS = [
    { key: 'file', label: 'Plik' },
    { key: 'number', label: 'Numer faktury' },
    { key: 'issueDate', label: 'Data wystawienia' },
    { key: 'saleDate', label: 'Data sprzedaży' },
    { key: 'dueDate', label: 'Termin płatności' },
    { key: 'sellerName', label: 'Sprzedawca' },
    { key: 'sellerNIP', label: 'NIP sprzedawcy' },
    { key: 'buyerName', label: 'Nabywca' },
    { key: 'buyerNIP', label: 'NIP nabywcy' },
    { key: 'net', label: 'Netto' },
    { key: 'vat', label: 'VAT' },
    { key: 'gross', label: 'Brutto' },
    { key: 'currency', label: 'Waluta' },
    { key: 'statusLabel', label: 'Status' }
  ];

  function statusLabel(inv) {
    if (inv.duplicate) return 'duplikat';
    if (inv.status === 'ok') return 'pewne';
    if (inv.status === 'error') return 'błąd';
    return 'do sprawdzenia';
  }

  function csvCell(value, sep) {
    if (value == null) return '';
    var s = String(value);
    if (s.indexOf(sep) >= 0 || s.indexOf('"') >= 0 || /[\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  /** CSV pod Excel w polskiej lokalizacji: BOM, średnik, przecinek dziesiętny, CRLF. */
  function toCSV(invoices) {
    var sep = ';';
    var rows = [];
    rows.push(CSV_COLUMNS.map(function (c) { return csvCell(c.label, sep); }).join(sep));
    invoices.forEach(function (inv) {
      rows.push(CSV_COLUMNS.map(function (c) {
        var v;
        if (c.key === 'statusLabel') v = statusLabel(inv);
        else if (c.key === 'net' || c.key === 'vat' || c.key === 'gross') v = inv[c.key] == null ? '' : fmtMoney(inv[c.key]);
        else if (c.key === 'sellerNIP' || c.key === 'buyerNIP') v = inv[c.key] ? formatNIP(inv[c.key]) : '';
        else v = inv[c.key];
        return csvCell(v, sep);
      }).join(sep));
    });
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }

  function toJSON(invoices) {
    var payload = {
      generator: 'Ekstraktor faktur PDF',
      wygenerowano: new Date().toISOString(),
      liczbaFaktur: invoices.length,
      faktury: invoices.map(function (inv) {
        return {
          plik: inv.file,
          numer: inv.number,
          dataWystawienia: inv.issueDate,
          dataSprzedazy: inv.saleDate,
          terminPlatnosci: inv.dueDate,
          sprzedawca: inv.sellerName,
          nipSprzedawcy: inv.sellerNIP,
          nabywca: inv.buyerName,
          nipNabywcy: inv.buyerNIP,
          netto: inv.net,
          vat: inv.vat,
          brutto: inv.gross,
          waluta: inv.currency,
          stawkiVAT: inv.vatRates,
          pozycje: inv.items,
          status: statusLabel(inv),
          pewnosc: inv.confidence,
          ostrzezenia: inv.warnings.map(function (w) { return w.message; })
        };
      })
    };
    return JSON.stringify(payload, null, 2);
  }

  function parseReferenceList(text) {
    var trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!trimmed) return [];
    if (trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
      var data = JSON.parse(trimmed);
      var arr = Array.isArray(data) ? data : (data.faktury || []);
      return arr.map(function (o, idx) {
        return {
          id: 'ref-' + idx,
          file: o.plik || o.file || '',
          number: o.numer || o.number || null,
          sellerNIP: normalizeNIP(o.nipSprzedawcy || o.sellerNIP || ''),
          gross: o.brutto != null ? o.brutto : (o.gross != null ? o.gross : null)
        };
      });
    }
    var lines = trimmed.split(/\r?\n/);
    var head = splitCsvLine(lines[0]);
    var idxNum = indexOfHeader(head, ['Numer faktury', 'numer', 'number']);
    var idxNip = indexOfHeader(head, ['NIP sprzedawcy', 'nipSprzedawcy', 'sellerNIP']);
    var idxGross = indexOfHeader(head, ['Brutto', 'brutto', 'gross']);
    var out = [];
    for (var i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      var cells = splitCsvLine(lines[i]);
      out.push({
        id: 'ref-' + (i - 1),
        file: '',
        number: idxNum >= 0 ? cells[idxNum] : null,
        sellerNIP: idxNip >= 0 ? normalizeNIP(cells[idxNip]) : '',
        gross: idxGross >= 0 ? parseAmount(cells[idxGross]) : null
      });
    }
    return out;
  }

  function splitCsvLine(line) {
    var out = [];
    var cur = '';
    var inQ = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQ) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = false;
        } else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ';' || ch === ',') { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }

  function indexOfHeader(head, names) {
    for (var i = 0; i < head.length; i++) {
      var h = fold(head[i]).trim();
      for (var j = 0; j < names.length; j++) {
        if (h === fold(names[j])) return i;
      }
    }
    return -1;
  }

  /* ------------------------------------------------------------------ *
   * 13. Podsumowanie
   * ------------------------------------------------------------------ */

  function summarize(invoices) {
    var s = { count: invoices.length, ok: 0, review: 0, error: 0, duplicates: 0, totals: {}, warnings: 0 };
    invoices.forEach(function (inv) {
      if (inv.duplicate) s.duplicates++;
      if (inv.status === 'ok') s.ok++;
      else if (inv.status === 'error') s.error++;
      else s.review++;
      s.warnings += (inv.warnings || []).length;
      if (inv.gross != null && !inv.duplicate) {
        var c = inv.currency || 'PLN';
        s.totals[c] = round2((s.totals[c] || 0) + inv.gross);
      }
    });
    return s;
  }

  return {
    KEY_FIELDS: KEY_FIELDS,
    CSV_COLUMNS: CSV_COLUMNS,
    normalizeText: normalizeText,
    toLines: toLines,
    toRows: toRows,
    buildText: buildText,
    parseInvoiceFromItems: parseInvoiceFromItems,
    fold: fold,
    normalizeNIP: normalizeNIP,
    isValidNIP: isValidNIP,
    formatNIP: formatNIP,
    parseAmount: parseAmount,
    parseDate: parseDate,
    detectCurrency: detectCurrency,
    parseItemsFromRows: parseItemsFromRows,
    parseItemFromText: parseItemFromText,
    parseVatRatesFromRows: parseVatRatesFromRows,
    parseInvoiceText: parseInvoiceText,
    emptyInvoice: emptyInvoice,
    revalidate: revalidate,
    computeStatus: computeStatus,
    invoiceKey: invoiceKey,
    markDuplicates: markDuplicates,
    statusLabel: statusLabel,
    toCSV: toCSV,
    toJSON: toJSON,
    parseReferenceList: parseReferenceList,
    summarize: summarize,
    fmtMoney: fmtMoney
  };
});
