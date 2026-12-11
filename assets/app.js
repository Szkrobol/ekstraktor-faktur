/* app.js - interfejs ekstraktora. Cała logika rozpoznawania siedzi w core.js. */
(function () {
  'use strict';

  var C = window.FakturyCore;
  var PDFJS_PATH = 'vendor/pdfjs/pdf.min.js';
  var PDFJS_WORKER = 'vendor/pdfjs/pdf.worker.min.js';
  var STANDARD_FONTS = 'vendor/pdfjs/standard_fonts/';

  var state = {
    invoices: [],
    filter: 'all',
    search: '',
    ocr: false,
    activeId: null,
    previewPage: 1,
    refList: []
  };

  var pdfjsLib = null;
  var pdfDocs = {};       // id -> PDFDocumentProxy
  var ocrWorker = null;
  var seq = 0;

  /* ---------------- pomocnicze ---------------- */

  function $(sel) { return document.querySelector(sel); }
  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === 'class') node.className = props[k];
      else if (k === 'text') node.textContent = props[k];
      else if (k === 'html') node.innerHTML = props[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), props[k]);
      else if (props[k] != null && props[k] !== false) node.setAttribute(k, props[k] === true ? '' : props[k]);
    });
    (children || []).forEach(function (ch) { if (ch) node.appendChild(ch); });
    return node;
  }

  function live(msg) {
    var node = $('#live');
    if (node) node.textContent = msg;
  }

  function formatDatePl(iso) {
    if (!iso) return '';
    var p = iso.split('-');
    if (p.length !== 3) return iso;
    return p[2] + '.' + p[1] + '.' + p[0];
  }

  function money(n, currency) {
    if (n == null) return '';
    var s = n.toFixed(2).replace('.', ',');
    var parts = s.split(',');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return parts.join(',') + (currency ? ' ' + currency : '');
  }

  function download(name, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  /* ---------------- ładowanie pdf.js ---------------- */

  function loadPdfjs() {
    if (pdfjsLib) return Promise.resolve(pdfjsLib);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = PDFJS_PATH;
      s.async = true;
      s.onload = function () {
        pdfjsLib = window.pdfjsLib;
        if (!pdfjsLib) { reject(new Error('pdf.js nie wystartował')); return; }
        pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        resolve(pdfjsLib);
      };
      s.onerror = function () { reject(new Error('Nie udało się wczytać pdf.js z vendor/')); };
      document.head.appendChild(s);
    });
  }

  function openPdf(buffer) {
    return loadPdfjs().then(function (lib) {
      return lib.getDocument({
        data: new Uint8Array(buffer),
        standardFontDataUrl: STANDARD_FONTS,
        isEvalSupported: false
      }).promise;
    });
  }

  /* ---------------- OCR ---------------- */

  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'vendor/tesseract/tesseract.min.js';
      s.async = true;
      s.onload = function () {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error('tesseract.js nie wystartował'));
      };
      s.onerror = function () { reject(new Error('Nie udało się wczytać tesseract.js z vendor/')); };
      document.head.appendChild(s);
    });
  }

  function ensureOcrWorker() {
    if (ocrWorker) return Promise.resolve(ocrWorker);
    return loadTesseract().then(function (T) {
      return T.createWorker('pol', 1, {
        workerPath: 'vendor/tesseract/worker.min.js',
        corePath: 'vendor/tesseract',
        langPath: 'vendor/tesseract/lang',
        gzip: true,
        logger: function (m) {
          if (m && m.status && m.progress != null) {
            live('OCR: ' + m.status + ' ' + Math.round(m.progress * 100) + '%');
          }
        }
      });
    }).then(function (w) {
      ocrWorker = w;
      return w;
    });
  }

  function ocrPdf(doc, onProgress) {
    return ensureOcrWorker().then(function (worker) {
      var text = '';
      var pageNo = 0;
      function next() {
        pageNo++;
        if (pageNo > doc.numPages) return Promise.resolve(text);
        if (onProgress) onProgress(pageNo, doc.numPages);
        return doc.getPage(pageNo).then(function (page) {
          var vp = page.getViewport({ scale: 2 });
          var canvas = document.createElement('canvas');
          canvas.width = Math.floor(vp.width);
          canvas.height = Math.floor(vp.height);
          var ctx = canvas.getContext('2d');
          return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
            return worker.recognize(canvas);
          }).then(function (res) {
            text += (res.data && res.data.text ? res.data.text : '') + '\n';
            return next();
          });
        });
      }
      return next();
    });
  }

  /* ---------------- przetwarzanie plików ---------------- */

  function queueItem(file) {
    var id = 'inv-' + (++seq);
    var li = el('li', { id: 'q-' + id }, [
      el('span', { class: 'q-name', text: file.name }),
      el('span', { class: 'q-status', text: 'w kolejce' }),
      el('span', { class: 'q-bar' }, [el('span')])
    ]);
    $('#queue-panel').hidden = false;
    $('#queue').appendChild(li);
    return { id: id, li: li };
  }

  function setQueue(q, status, cls, pct) {
    var s = q.li.querySelector('.q-status');
    s.textContent = status;
    s.className = 'q-status' + (cls ? ' ' + cls : '');
    var bar = q.li.querySelector('.q-bar > span');
    if (pct != null) bar.style.width = Math.round(pct * 100) + '%';
  }

  function processFile(file) {
    var q = queueItem(file);
    setQueue(q, 'odczyt PDF', null, 0.05);
    return file.arrayBuffer().then(function (buf) {
      return openPdf(buf);
    }).then(function (doc) {
      pdfDocs[q.id] = doc;
      var allItems = [];
      var pageNo = 0;
      function nextPage() {
        pageNo++;
        if (pageNo > doc.numPages) return Promise.resolve(allItems);
        setQueue(q, 'tekst: strona ' + pageNo + '/' + doc.numPages, null, pageNo / (doc.numPages + 1));
        return doc.getPage(pageNo).then(function (page) {
          return page.getTextContent({ disableCombineTextItems: true });
        }).then(function (tc) {
          allItems = allItems.concat(tc.items);
          return nextPage();
        });
      }
      return nextPage();
    }).then(function (items) {
      var text = C.buildText(items);
      var inv = C.parseInvoiceText(text);
      var needsOcr = inv.status === 'error' && /brak_tekstu/.test(JSON.stringify(inv.warnings));

      if (needsOcr && state.ocr) {
        setQueue(q, 'OCR (eksperymentalny)', null, 0.2);
        return ocrPdf(pdfDocs[q.id], function (p, total) {
          setQueue(q, 'OCR: strona ' + p + '/' + total, null, 0.2 + 0.7 * (p / total));
        }).then(function (ocrText) {
          var inv2 = C.parseInvoiceText(ocrText);
          inv2.source = 'ocr';
          inv2.raw = ocrText;
          return inv2;
        });
      }

      if (needsOcr) {
        inv.source = 'brak-tekstu';
        inv.warnings.push({
          code: 'sugestia_ocr',
          message: 'Ten PDF nie ma warstwy tekstowej (skan). Włącz tryb OCR i wczytaj go ponownie.',
          field: null
        });
      }
      inv.raw = text;
      return inv;
    }).then(function (inv) {
      inv.id = q.id;
      inv.file = file.name;
      inv.pages = pdfDocs[q.id] ? pdfDocs[q.id].numPages : 1;
      inv.size = file.size;
      state.invoices.push(inv);
      setQueue(q, 'gotowe: ' + C.statusLabel(inv), 'done', 1);
      live(file.name + ': ' + C.statusLabel(inv));
      render();
      return inv;
    }).catch(function (err) {
      setQueue(q, 'błąd: ' + (err && err.message ? err.message : 'nie udało się odczytać'), 'err', 1);
      var bad = C.emptyInvoice();
      bad.id = q.id;
      bad.file = file.name;
      bad.status = 'error';
      bad.raw = '';
      bad.warnings.push({ code: 'blad_pliku', message: 'Nie udało się odczytać pliku: ' + (err && err.message ? err.message : 'nieznany błąd'), field: null });
      state.invoices.push(bad);
      render();
    });
  }

  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return f && (/pdf$/i.test(f.name) || f.type === 'application/pdf');
    });
    if (!files.length) {
      live('To nie są pliki PDF.');
      return Promise.resolve();
    }
    var chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () { return processFile(f); });
    });
    return chain.then(function () { markDuplicates(); render(); });
  }

  /* ---------------- duplikaty i podsumowanie ---------------- */

  function markDuplicates() {
    C.markDuplicates(state.invoices, state.refList);
  }

  function summarizeNow() {
    var s = C.summarize(state.invoices);
    $('#summary-panel').hidden = state.invoices.length === 0;
    $('#results-panel').hidden = state.invoices.length === 0;
    $('#sum-count').textContent = s.count;
    $('#sum-ok').textContent = s.ok;
    $('#sum-review').textContent = s.review;
    $('#sum-error').textContent = s.error;
    $('#sum-dup').textContent = s.duplicates;

    var totals = Object.keys(s.totals).sort();
    $('#sum-gross').textContent = totals.length
      ? totals.map(function (c) { return money(s.totals[c], c); }).join('  ·  ')
      : '—';

    $('#n-all').textContent = s.count;
    $('#n-review').textContent = s.review;
    $('#n-error').textContent = s.error;
    $('#n-dup').textContent = s.duplicates;
    return s;
  }

  /* ---------------- widok ---------------- */

  var COLUMNS = [
    { key: 'number', label: 'Numer', type: 'text', cls: 'cell' },
    { key: 'issueDate', label: 'Data wyst.', type: 'date', cls: 'cell' },
    { key: 'sellerName', label: 'Sprzedawca', type: 'text', cls: 'cell cell-name' },
    { key: 'sellerNIP', label: 'NIP sprzed.', type: 'nip', cls: 'cell nip' },
    { key: 'buyerName', label: 'Nabywca', type: 'text', cls: 'cell cell-name' },
    { key: 'buyerNIP', label: 'NIP nabyw.', type: 'nip', cls: 'cell nip' },
    { key: 'net', label: 'Netto', type: 'amount', cls: 'cell num' },
    { key: 'vat', label: 'VAT', type: 'amount', cls: 'cell num' },
    { key: 'gross', label: 'Brutto', type: 'amount', cls: 'cell num' },
    { key: 'dueDate', label: 'Termin', type: 'date', cls: 'cell' }
  ];

  function statusBadge(inv) {
    var label = C.statusLabel(inv);
    var cls = 'status ';
    if (inv.duplicate) cls += 'info';
    else if (inv.status === 'ok') cls += 'ok';
    else if (inv.status === 'error') cls += 'danger';
    else cls += 'warn';
    return el('span', { class: cls, text: label });
  }

  function rowClass(inv) {
    var c = '';
    if (inv.duplicate) c += ' is-dup';
    else if (inv.status === 'error') c += ' is-error';
    else if (inv.status === 'review') c += ' is-review';
    if (inv.id === state.activeId) c += ' is-active';
    return c;
  }

  function inputValue(inv, col) {
    var v = inv[col.key];
    if (v == null) return '';
    if (col.type === 'amount') return v.toFixed(2).replace('.', ',');
    if (col.type === 'date') return formatDatePl(v);
    if (col.type === 'nip') return C.formatNIP(v);
    return String(v);
  }

  function makeInput(inv, col, idPrefix) {
    var input = el('input', {
      type: 'text',
      class: col.cls,
      id: idPrefix + '-' + col.key,
      'aria-label': col.label + ' — ' + (inv.file || 'faktura'),
      inputmode: col.type === 'amount' ? 'decimal' : 'text',
      autocomplete: 'off'
    });
    input.value = inputValue(inv, col);
    var conf = inv.confidence && inv.confidence[col.key];
    if (conf === 'low') input.classList.add('uncertain');
    if (conf === 'missing') input.classList.add('uncertain');
    if (col.type === 'nip' && inv[col.key] && !C.isValidNIP(inv[col.key])) input.classList.add('invalid');

    input.addEventListener('change', function () { applyEdit(inv.id, col.key, input.value, col.type); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    });
    return input;
  }

  function applyEdit(id, key, raw, type) {
    var inv = state.invoices.filter(function (i) { return i.id === id; })[0];
    if (!inv) return;
    var value = raw.trim();
    var parsed;
    if (type === 'amount') parsed = value === '' ? null : C.parseAmount(value);
    else if (type === 'date') parsed = value === '' ? null : C.parseDate(value);
    else if (type === 'nip') parsed = value === '' ? null : C.normalizeNIP(value);
    else parsed = value === '' ? null : value;

    if (parsed === null && value !== '') {
      // Nie udało się sparsować: zostaw wpisany tekst, oznacz do sprawdzenia.
      inv[key] = value;
      if (!inv.confidence) inv.confidence = {};
      inv.confidence[key] = 'low';
    } else {
      inv[key] = parsed;
      if (inv.confidence) inv.confidence[key] = parsed == null ? 'missing' : 'high';
    }

    var updated = C.revalidate(inv);
    ['id', 'file', 'raw', 'pages', 'size', 'source', 'duplicate'].forEach(function (k) {
      if (inv[k] !== undefined) updated[k] = inv[k];
    });
    var idx = state.invoices.indexOf(inv);
    state.invoices[idx] = updated;
    markDuplicates();
    render();
    live('Zapisano zmianę: ' + key);
  }

  function filtered() {
    var q = state.search.trim().toLowerCase();
    return state.invoices.filter(function (inv) {
      if (state.filter === 'review' && inv.status !== 'review') return false;
      if (state.filter === 'error' && inv.status !== 'error') return false;
      if (state.filter === 'dup' && !inv.duplicate) return false;
      if (!q) return true;
      var hay = [inv.file, inv.number, inv.sellerName, inv.buyerName, inv.sellerNIP, inv.buyerNIP]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function render() {
    var focused = document.activeElement;
    var focusId = focused && focused.id ? focused.id : null;
    var selStart = focused && focused.selectionStart != null ? focused.selectionStart : null;

    summarizeNow();
    var list = filtered();

    var wrap = $('#results-table-wrap');
    var cards = $('#results-cards');
    var narrow = window.matchMedia('(max-width: 760px)').matches;

    wrap.innerHTML = '';
    cards.innerHTML = '';

    if (!list.length) {
      $('#no-results').hidden = state.invoices.length === 0;
      wrap.hidden = true;
      cards.hidden = true;
      return;
    }
    $('#no-results').hidden = true;

    if (narrow) {
      cards.hidden = false;
      wrap.hidden = true;
      list.forEach(function (inv) { cards.appendChild(buildCard(inv)); });
    } else {
      wrap.hidden = false;
      cards.hidden = true;
      wrap.appendChild(buildTable(list));
    }

    if (focusId) {
      var again = document.getElementById(focusId);
      if (again) {
        again.focus();
        try { again.setSelectionRange(selStart, selStart); } catch (e) { /* pole typu date */ }
      }
    }
  }

  function buildTable(list) {
    var thead = el('thead', null, [
      el('tr', null, [el('th', { scope: 'col', text: 'Plik' })]
        .concat(COLUMNS.map(function (c) { return el('th', { scope: 'col', text: c.label }); }))
        .concat([el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Akcje' })]))
    ]);

    var tbody = el('tbody');
    list.forEach(function (inv) {
      var tr = el('tr', { class: rowClass(inv).trim() });
      tr.appendChild(el('td', { class: 'cell-file', text: inv.file || '—' }));
      COLUMNS.forEach(function (col) {
        var td = el('td');
        td.appendChild(makeInput(inv, col, 'f-' + inv.id));
        tr.appendChild(td);
      });
      var st = el('td');
      st.appendChild(statusBadge(inv));
      tr.appendChild(st);
      var act = el('td');
      act.appendChild(el('div', { class: 'row-actions' }, [
        el('button', {
          type: 'button',
          class: 'btn ghost small',
          text: 'Podgląd',
          onclick: function () { openPreview(inv.id); }
        })
      ]));
      tr.appendChild(act);
      tbody.appendChild(tr);
    });

    var table = el('table', null, [thead, tbody]);
    table.setAttribute('aria-label', 'Wyciągnięte dane z faktur');
    return table;
  }

  function buildCard(inv) {
    var li = el('li', { class: rowClass(inv).trim() });
    li.appendChild(el('div', { class: 'card-top' }, [
      el('div', null, [
        el('div', { class: 'card-file', text: inv.file || '—' }),
        el('div', null, [statusBadge(inv)])
      ]),
      el('button', {
        type: 'button',
        class: 'btn ghost small',
        text: 'Podgląd',
        onclick: function () { openPreview(inv.id); }
      })
    ]));

    var grid = el('div', { class: 'card-grid' });
    COLUMNS.forEach(function (col) {
      var field = el('div', { class: 'card-field' + (col.key === 'sellerName' || col.key === 'buyerName' ? ' full' : '') });
      field.appendChild(el('label', { class: 'card-label', for: 'c-' + inv.id + '-' + col.key, text: col.label }));
      field.appendChild(makeInput(inv, col, 'c-' + inv.id));
      grid.appendChild(field);
    });
    li.appendChild(grid);

    if (inv.warnings && inv.warnings.length) {
      var ul = el('ul', { class: 'card-warn' });
      inv.warnings.forEach(function (w) { ul.appendChild(el('li', { text: w.message })); });
      li.appendChild(ul);
    }
    return li;
  }

  /* ---------------- podgląd ---------------- */

  function openPreview(id) {
    state.activeId = id;
    state.previewPage = 1;
    var inv = state.invoices.filter(function (i) { return i.id === id; })[0];
    if (!inv) return;
    $('#preview').hidden = false;
    renderPreviewFields(inv);
    renderPreviewPage(inv);
    render();
    var close = $('#preview-close');
    if (close) close.focus();
  }

  function renderPreviewFields(inv) {
    var dl = $('#preview-list');
    dl.innerHTML = '';
    var rows = [
      ['Plik', inv.file || '—'],
      ['Numer', inv.number || '—'],
      ['Data wystawienia', formatDatePl(inv.issueDate) || '—'],
      ['Data sprzedaży', formatDatePl(inv.saleDate) || '—'],
      ['Termin płatności', formatDatePl(inv.dueDate) || '—'],
      ['Sprzedawca', inv.sellerName || '—'],
      ['NIP sprzedawcy', inv.sellerNIP ? C.formatNIP(inv.sellerNIP) : '—'],
      ['Nabywca', inv.buyerName || '—'],
      ['NIP nabywcy', inv.buyerNIP ? C.formatNIP(inv.buyerNIP) : '—'],
      ['Netto', money(inv.net, inv.currency) || '—'],
      ['VAT', money(inv.vat, inv.currency) || '—'],
      ['Brutto', money(inv.gross, inv.currency) || '—'],
      ['Pozycje', inv.items && inv.items.length ? String(inv.items.length) : '0'],
      ['Źródło', inv.source === 'ocr' ? 'OCR (eksperymentalny)' : (inv.source === 'brak-tekstu' ? 'brak warstwy tekstowej' : 'warstwa tekstowa PDF')]
    ];
    rows.forEach(function (r) {
      dl.appendChild(el('dt', { text: r[0] }));
      dl.appendChild(el('dd', { text: r[1] }));
    });

    var warn = $('#preview-warnings');
    warn.innerHTML = '';
    (inv.warnings || []).forEach(function (w) {
      warn.appendChild(el('li', { text: w.message }));
    });

    var pre = $('#raw-text');
    pre.textContent = inv.raw ? inv.raw.slice(0, 20000) : '(brak tekstu)';
  }

  function renderPreviewPage(inv) {
    var doc = pdfDocs[inv.id];
    var canvas = $('#preview-canvas');
    var label = $('#page-label');
    var pages = doc ? doc.numPages : 1;
    state.previewPage = Math.min(Math.max(1, state.previewPage), pages);
    label.textContent = state.previewPage + ' / ' + pages;

    if (!doc) {
      canvas.width = 10; canvas.height = 10;
      var ctx0 = canvas.getContext('2d');
      ctx0.fillStyle = '#fff';
      ctx0.fillRect(0, 0, 10, 10);
      return;
    }
    doc.getPage(state.previewPage).then(function (page) {
      var base = page.getViewport({ scale: 1 });
      var targetW = Math.min(520, canvas.parentElement.clientWidth || 420);
      var scale = Math.max(0.5, Math.min(2, targetW / base.width));
      var vp = page.getViewport({ scale: scale });
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      page.render({ canvasContext: ctx, viewport: vp }).promise.catch(function () {
        /* brak standardowych fontów nie blokuje podglądu */
      });
    }).catch(function () { /* podgląd jest dodatkiem, nie blokuje pracy */ });
  }

  /* ---------------- eksport ---------------- */

  function ensureNotEmpty() {
    if (!state.invoices.length) {
      live('Najpierw wczytaj faktury.');
      return false;
    }
    return true;
  }

  function initExport() {
    $('#export-json').addEventListener('click', function () {
      if (!ensureNotEmpty()) return;
      download('faktury-' + stamp() + '.json', C.toJSON(state.invoices), 'application/json;charset=utf-8');
      live('Pobrano JSON.');
    });

    $('#export-csv').addEventListener('click', function () {
      if (!ensureNotEmpty()) return;
      download('faktury-' + stamp() + '.csv', C.toCSV(state.invoices), 'text/csv;charset=utf-8');
      live('Pobrano CSV.');
    });

    $('#copy-json').addEventListener('click', function () {
      if (!ensureNotEmpty()) return;
      var text = C.toJSON(state.invoices);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          live('JSON skopiowany do schowka.');
          $('#copy-json').textContent = 'Skopiowano';
          setTimeout(function () { $('#copy-json').textContent = 'Kopiuj JSON'; }, 1500);
        }, function () { live('Schowek zablokowany przez przeglądarkę.'); });
      } else {
        live('Ta przeglądarka nie daje dostępu do schowka.');
      }
    });

    $('#ref-input').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      file.text().then(function (txt) {
        try {
          state.refList = C.parseReferenceList(txt);
          markDuplicates();
          render();
          $('#ref-status').textContent = 'Wczytano ' + state.refList.length + ' pozycji z listy porównawczej.';
          live('Lista porównawcza: ' + state.refList.length + ' pozycji.');
        } catch (err) {
          $('#ref-status').textContent = 'Nie udało się odczytać pliku: ' + (err && err.message ? err.message : 'błąd');
        }
      });
    });
  }

  /* ---------------- wejście plików ---------------- */

  function initDrop() {
    var dz = $('#dropzone');
    var input = $('#file-input');

    dz.addEventListener('click', function () { input.click(); });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', function () {
      handleFiles(input.files);
      input.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) {
        e.preventDefault();
        dz.classList.add('is-over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) {
        e.preventDefault();
        dz.classList.remove('is-over');
      });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });

    // Wrzucenie plików poza strefą nie może otworzyć PDF-a w karcie.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    $('#ocr-toggle').addEventListener('change', function (e) {
      state.ocr = e.target.checked;
      live(state.ocr ? 'Tryb OCR włączony.' : 'Tryb OCR wyłączony.');
    });

    $('#sample-btn').addEventListener('click', function () {
      var files = ['faktura-01-klasyczna.pdf', 'faktura-02-uslugi.pdf', 'faktura-03-hurt.pdf'];
      var btn = $('#sample-btn');
      btn.disabled = true;
      btn.textContent = 'Wczytuję…';
      Promise.all(files.map(function (name) {
        return fetch('tests/faktury/' + name).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.blob();
        }).then(function (blob) {
          return new File([blob], name, { type: 'application/pdf' });
        });
      })).then(function (list) {
        return handleFiles(list);
      }).then(function () {
        btn.disabled = false;
        btn.textContent = 'Wczytaj przykładowe faktury';
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'Wczytaj przykładowe faktury';
        live('Nie udało się pobrać przykładów: ' + (err && err.message ? err.message : 'błąd'));
      });
    });
  }

  function initFilters() {
    Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (chip) {
      chip.addEventListener('click', function () {
        document.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('is-active'); });
        chip.classList.add('is-active');
        state.filter = chip.getAttribute('data-filter');
        render();
      });
    });

    var search = $('#search');
    var timer = null;
    search.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        state.search = search.value;
        render();
      }, 150);
    });
  }

  function initPreview() {
    $('#preview-close').addEventListener('click', function () {
      $('#preview').hidden = true;
      state.activeId = null;
      render();
    });
    $('#page-prev').addEventListener('click', function () {
      var inv = state.invoices.filter(function (i) { return i.id === state.activeId; })[0];
      if (!inv) return;
      state.previewPage = Math.max(1, state.previewPage - 1);
      renderPreviewPage(inv);
    });
    $('#page-next').addEventListener('click', function () {
      var inv = state.invoices.filter(function (i) { return i.id === state.activeId; })[0];
      if (!inv) return;
      state.previewPage = state.previewPage + 1;
      renderPreviewPage(inv);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('#preview').hidden) {
        $('#preview').hidden = true;
        state.activeId = null;
        render();
      }
    });
  }

  function initResize() {
    var last = window.matchMedia('(max-width: 760px)').matches;
    window.addEventListener('resize', function () {
      var now = window.matchMedia('(max-width: 760px)').matches;
      if (now !== last) { last = now; render(); }
    });
  }

  function init() {
    if (!C) {
      live('Błąd: nie wczytał się core.js.');
      return;
    }
    initDrop();
    initExport();
    initFilters();
    initPreview();
    initResize();
    render();

    // Skrót do demo: ?przyklad=1 od razu wczytuje trzy przykładowe faktury.
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('przyklad') === '1') {
        setTimeout(function () { $('#sample-btn').click(); }, 200);
      }
    } catch (e) { /* starsze przeglądarki bez URLSearchParams */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
