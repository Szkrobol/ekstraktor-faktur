#!/usr/bin/env python3
"""
Generator testowych faktur PDF.

Tworzy 5 faktur PDF + 1 skan (obraz w PDF) do testu OCR.
Wszystko bez zewnętrznych bibliotek: własny zapis PDF, font TrueType
z repo (vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf) osadzany
jako Type0/Identity-H z tablicą ToUnicode, żeby pdf.js odczytał polskie znaki.

Uruchomienie:
    python3 tests/generate_faktury.py

Wynik:
    tests/faktury/*.pdf
    tests/faktury/expected.json   - oczekiwane wartości pól kluczowych
"""

import json
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "faktury")
FONT_PATH = os.path.join(HERE, "..", "vendor", "pdfjs", "standard_fonts", "LiberationSans-Regular.ttf")
FONT_BOLD_PATH = os.path.join(HERE, "..", "vendor", "pdfjs", "standard_fonts", "LiberationSans-Bold.ttf")

NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7]


def make_nip(base9):
    """Dziewięć cyfr -> poprawny NIP z sumą kontrolną."""
    digits = [int(c) for c in base9]
    s = sum(d * w for d, w in zip(digits, NIP_WEIGHTS))
    check = s % 11
    if check == 10:
        raise ValueError("zły base")
    return base9 + str(check)


# --------------------------------------------------------------------------
# Minimalny parser TrueType: cmap (format 4), hmtx, head, hhea
# --------------------------------------------------------------------------

class TTF:
    def __init__(self, path):
        with open(path, "rb") as fh:
            self.data = fh.read()
        data = self.data
        num_tables = struct.unpack(">H", data[4:6])[0]
        self.tables = {}
        for i in range(num_tables):
            off = 12 + i * 16
            tag = data[off:off + 4].decode("latin-1")
            table_off, table_len = struct.unpack(">II", data[off + 8:off + 16])
            self.tables[tag] = (table_off, table_len)

        head = self.tables["head"][0]
        self.units_per_em = struct.unpack(">H", data[head + 18:head + 20])[0]
        self.bbox = struct.unpack(">hhhh", data[head + 36:head + 44])
        self.index_to_loc = struct.unpack(">h", data[head + 50:head + 52])[0]

        hhea = self.tables["hhea"][0]
        self.ascender = struct.unpack(">h", data[hhea + 4:hhea + 6])[0]
        self.descender = struct.unpack(">h", data[hhea + 6:hhea + 8])[0]
        self.num_hmetrics = struct.unpack(">H", data[hhea + 34:hhea + 36])[0]

        self.cmap = self._parse_cmap()
        self.widths = self._parse_widths()

    def _parse_cmap(self):
        data = self.data
        cmap_off = self.tables["cmap"][0]
        num = struct.unpack(">H", data[cmap_off + 2:cmap_off + 4])[0]
        best = None
        for i in range(num):
            rec = cmap_off + 4 + i * 8
            plat, enc, sub = struct.unpack(">HHI", data[rec:rec + 8])
            if (plat, enc) in ((3, 1), (0, 3), (0, 4)) and best is None:
                best = cmap_off + sub
        if best is None:
            raise RuntimeError("brak cmap format 4")
        fmt = struct.unpack(">H", data[best:best + 2])[0]
        if fmt != 4:
            raise RuntimeError("oczekiwano cmap format 4, jest %d" % fmt)
        seg_x2 = struct.unpack(">H", data[best + 6:best + 8])[0]
        seg = seg_x2 // 2
        ends = struct.unpack(">%dH" % seg, data[best + 14:best + 14 + seg_x2])
        starts_off = best + 16 + seg_x2
        starts = struct.unpack(">%dH" % seg, data[starts_off:starts_off + seg_x2])
        deltas_off = starts_off + seg_x2
        deltas = struct.unpack(">%dh" % seg, data[deltas_off:deltas_off + seg_x2])
        ranges_off = deltas_off + seg_x2
        ranges = struct.unpack(">%dH" % seg, data[ranges_off:ranges_off + seg_x2])

        mapping = {}
        for i in range(seg):
            start, end = starts[i], ends[i]
            if start == 0xFFFF:
                continue
            for code in range(start, min(end, 0xFFFF) + 1):
                if ranges[i] == 0:
                    gid = (code + deltas[i]) & 0xFFFF
                else:
                    addr = ranges_off + i * 2 + ranges[i] + (code - start) * 2
                    if addr + 2 > len(data):
                        continue
                    gid = struct.unpack(">H", data[addr:addr + 2])[0]
                    if gid:
                        gid = (gid + deltas[i]) & 0xFFFF
                if gid:
                    mapping[code] = gid
        return mapping

    def _parse_widths(self):
        data = self.data
        hmtx = self.tables["hmtx"][0]
        widths = []
        for gid in range(self.num_hmetrics):
            adv = struct.unpack(">H", data[hmtx + gid * 4:hmtx + gid * 4 + 2])[0]
            widths.append(adv)
        return widths

    def gid(self, ch):
        return self.cmap.get(ord(ch), 0)

    def width(self, gid):
        if gid < len(self.widths):
            return self.widths[gid]
        return self.widths[-1] if self.widths else 500

    def text_width(self, text, size):
        return sum(self.width(self.gid(c)) for c in text) / float(self.units_per_em) * size


# --------------------------------------------------------------------------
# Minimalny zapis PDF
# --------------------------------------------------------------------------

class PDF:
    def __init__(self):
        self.objects = [None]  # numeracja od 1

    def add(self, payload):
        self.objects.append(payload)
        return len(self.objects) - 1

    def set(self, num, payload):
        self.objects[num] = payload

    def write(self, path, root_num):
        out = bytearray()
        out += b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"
        offsets = [0] * len(self.objects)
        for num in range(1, len(self.objects)):
            payload = self.objects[num]
            if payload is None:
                payload = b"<<>>"
            offsets[num] = len(out)
            out += ("%d 0 obj\n" % num).encode("latin-1")
            out += payload
            out += b"\nendobj\n"
        xref_off = len(out)
        out += ("xref\n0 %d\n" % len(self.objects)).encode("latin-1")
        out += b"0000000000 65535 f \n"
        for num in range(1, len(self.objects)):
            out += ("%010d 00000 n \n" % offsets[num]).encode("latin-1")
        out += ("trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n"
                % (len(self.objects), root_num, xref_off)).encode("latin-1")
        with open(path, "wb") as fh:
            fh.write(out)


def pdf_stream(dict_body, data, compress=True):
    if compress:
        packed = zlib.compress(data)
        dict_body = dict_body + " /Filter /FlateDecode /Length %d" % len(packed)
        return ("<< " + dict_body + " >>\nstream\n").encode("latin-1") + packed + b"\nendstream"
    dict_body = dict_body + " /Length %d" % len(data)
    return ("<< " + dict_body + " >>\nstream\n").encode("latin-1") + data + b"\nendstream"


def build_to_unicode(gid_to_char):
    lines = [
        "/CIDInit /ProcSet findresource begin",
        "12 dict begin",
        "begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /Adobe-Identity-UCS def",
        "/CMapType 2 def",
        "1 begincodespacerange",
        "<0000> <FFFF>",
        "endcodespacerange",
    ]
    items = sorted(gid_to_char.items())
    for i in range(0, len(items), 100):
        chunk = items[i:i + 100]
        lines.append("%d beginbfchar" % len(chunk))
        for gid, ch in chunk:
            lines.append("<%04X> <%s>" % (gid, ch.encode("utf-16-be").hex().upper()))
        lines.append("endbfchar")
    lines += ["endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end"]
    return "\n".join(lines).encode("latin-1")


class Page:
    """Płótno A4 z metodami do pisania tekstu i tabel."""

    A4 = (595.276, 841.890)

    def __init__(self, font, font_bold):
        self.font = font
        self.font_bold = font_bold
        self.ops = []

    def _show(self, x, y, text, size, font_key, bold=False):
        font = self.font_bold if bold else self.font
        gids = [font.gid(c) for c in text]
        hexstr = "".join("%04X" % g for g in gids)
        self.ops.append("BT /%s %s Tf 1 0 0 1 %.2f %.2f Tm <%s> Tj ET"
                        % (font_key, size, x, y, hexstr))

    def text(self, x, y, text, size=10, bold=False):
        self._show(x, y, text, size, "F2" if bold else "F1", bold)

    def right(self, x_right, y, text, size=10, bold=False):
        font = self.font_bold if bold else self.font
        w = font.text_width(text, size)
        self._show(x_right - w, y, text, size, "F2" if bold else "F1", bold)

    def line(self, x1, y1, x2, y2, width=0.7):
        self.ops.append("%.2f w %.2f %.2f m %.2f %.2f l S" % (width, x1, y1, x2, y2))

    def rect(self, x, y, w, h, width=0.7):
        self.ops.append("%.2f w %.2f %.2f %.2f %.2f re S" % (width, x, y, w, h))

    def content(self):
        return "\n".join(self.ops).encode("latin-1")


class InvoiceDoc:
    """Buduje dokument PDF z jedną lub kilkoma stronami."""

    def __init__(self, font, font_bold):
        self.font = font
        self.font_bold = font_bold
        self.pages = []

    def new_page(self):
        page = Page(self.font, self.font_bold)
        self.pages.append(page)
        return page

    def save(self, path):
        pdf = PDF()
        chars = {}
        for page in self.pages:
            for op in page.ops:
                for gid_hex in _extract_hex(op):
                    gid = int(gid_hex, 16)
                    if gid and gid not in chars:
                        chars[gid] = _reverse_lookup(self.font, gid)
        used = sorted(chars)

        fontfile = pdf.add(pdf_stream(
            "/Length1 %d" % len(self.font.data), self.font.data))
        descriptor = pdf.add((
            "<< /Type /FontDescriptor /FontName /LiberationSans /Flags 32 "
            "/FontBBox [%d %d %d %d] /ItalicAngle 0 /Ascent %d /Descent %d "
            "/CapHeight 1409 /StemV 80 /FontFile2 %d 0 R >>"
            % (self.font.bbox[0], self.font.bbox[1], self.font.bbox[2], self.font.bbox[3],
               self.font.ascender, self.font.descender, fontfile)).encode("latin-1"))

        # /W podaje szerokości w tysięcznych em, nie w jednostkach fontu.
        w_parts = []
        for gid in used:
            w1000 = int(round(self.font.width(gid) * 1000.0 / self.font.units_per_em))
            w_parts.append("%d [%d]" % (gid, w1000))
        cidfont = pdf.add((
            "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /LiberationSans "
            "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> "
            "/FontDescriptor %d 0 R /DW 500 /W [%s] /CIDToGIDMap /Identity >>"
            % (descriptor, " ".join(w_parts))).encode("latin-1"))

        tounicode = pdf.add(pdf_stream("", build_to_unicode(chars)))
        font_num = pdf.add((
            "<< /Type /Font /Subtype /Type0 /BaseFont /LiberationSans "
            "/Encoding /Identity-H /DescendantFonts [%d 0 R] /ToUnicode %d 0 R >>"
            % (cidfont, tounicode)).encode("latin-1"))

        pages_num = pdf.add(b"<< >>")
        kids = []
        for page in self.pages:
            content_num = pdf.add(pdf_stream("", page.content()))
            page_num = pdf.add((
                "<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.2f %.2f] "
                "/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>"
                % (pages_num, Page.A4[0], Page.A4[1], font_num, font_num, content_num)).encode("latin-1"))
            kids.append(page_num)
        pdf.set(pages_num, ("<< /Type /Pages /Count %d /Kids [%s] >>"
                            % (len(kids), " ".join("%d 0 R" % k for k in kids))).encode("latin-1"))
        catalog = pdf.add(("<< /Type /Catalog /Pages %d 0 R >>" % pages_num).encode("latin-1"))
        pdf.write(path, catalog)


def _extract_hex(op):
    start = op.find("<")
    end = op.find(">")
    if start < 0 or end < 0:
        return []
    hexstr = op[start + 1:end]
    return [hexstr[i:i + 4] for i in range(0, len(hexstr), 4)]


def _reverse_lookup(font, gid):
    for code, g in font.cmap.items():
        if g == gid:
            try:
                return chr(code)
            except ValueError:
                continue
    return "?"


# --------------------------------------------------------------------------
# Treść faktur
# --------------------------------------------------------------------------

def invoice_classic(doc, data):
    """Klasyczny polski układ: sprzedawca po lewej, nabywca po prawej."""
    p = doc.new_page()
    p.text(56, 800, "FAKTURA VAT nr " + data["number"], 17, bold=True)
    p.text(56, 780, "Oryginał", 9)
    p.line(56, 770, 539, 770)

    p.text(56, 745, "SPRZEDAWCA", 9, bold=True)
    y = 728
    for ln in data["seller_lines"]:
        p.text(56, y, ln, 10)
        y -= 13
    p.text(56, y - 2, "NIP: " + data["seller_nip_pretty"], 10)

    p.text(320, 745, "NABYWCA", 9, bold=True)
    y2 = 728
    for ln in data["buyer_lines"]:
        p.text(320, y2, ln, 10)
        y2 -= 13
    p.text(320, y2 - 2, "NIP: " + data["buyer_nip_pretty"], 10)

    p.line(56, 640, 539, 640)
    p.text(56, 624, "Data wystawienia", 9, bold=True)
    p.text(56, 611, data["issue_date"], 10)
    p.text(220, 624, "Data sprzedaży", 9, bold=True)
    p.text(220, 611, data["sale_date"], 10)
    p.text(380, 624, "Termin płatności", 9, bold=True)
    p.text(380, 611, data["due_date"], 10)
    p.line(56, 600, 539, 600)

    # Tabela pozycji
    cols = [(56, 60, "Lp."), (120, 200, "Nazwa towaru / usługi"), (320, 45, "Ilość"),
            (370, 40, "J.m."), (415, 55, "Cena"), (475, 45, "VAT"), (520, 60, "Netto")]
    p.text(56, 584, cols[0][2], 8, bold=True)
    p.text(120, 584, cols[1][2], 8, bold=True)
    p.text(320, 584, cols[2][2], 8, bold=True)
    p.text(370, 584, cols[3][2], 8, bold=True)
    p.text(415, 584, cols[4][2], 8, bold=True)
    p.text(475, 584, cols[5][2], 8, bold=True)
    p.text(510, 584, cols[6][2], 8, bold=True)
    p.line(56, 578, 539, 578)

    y = 562
    for idx, item in enumerate(data["items"], start=1):
        p.text(56, y, str(idx), 9)
        p.text(120, y, item["name"], 9)
        p.right(360, y, item["qty"], 9)
        p.text(370, y, item["unit"], 9)
        p.right(465, y, item["price"], 9)
        p.text(475, y, item["rate"], 9)
        p.right(539, y, item["net"], 9)
        y -= 16
    p.line(56, y + 6, 539, y + 6)

    # Tabela stawek VAT
    y -= 12
    p.text(300, y, "Stawka", 8, bold=True)
    p.text(370, y, "Netto", 8, bold=True)
    p.text(440, y, "VAT", 8, bold=True)
    p.text(510, y, "Brutto", 8, bold=True)
    y -= 14
    for row in data["vat_rows"]:
        p.text(300, y, row[0], 9)
        p.right(420, y, row[1], 9)
        p.right(485, y, row[2], 9)
        p.right(539, y, row[3], 9)
        y -= 14

    y -= 10
    p.line(300, y + 6, 539, y + 6)
    p.text(300, y - 6, "Razem", 10, bold=True)
    p.right(420, y - 6, data["net"], 10, bold=True)
    p.right(485, y - 6, data["vat"], 10, bold=True)
    p.right(539, y - 6, data["gross"], 10, bold=True)

    y -= 40
    p.text(56, y, "Razem do zapłaty: " + data["gross"] + " " + data["currency"], 13, bold=True)
    p.text(56, y - 18, "Słownie: " + data["words"], 9)
    p.text(56, y - 40, "Forma płatności: przelew. Rachunek: 12 1140 2004 0000 3802 1234 5678", 9)
    p.text(56, y - 54, "Faktura wystawiona elektronicznie, nie wymaga podpisu.", 8)
    return p


def invoice_services(doc, data):
    """Inny układ: Wystawca/Odbiorca, kwoty w bloku po prawej, faktura bez pozycji."""
    p = doc.new_page()
    p.rect(56, 720, 483, 70)
    p.text(66, 772, data["seller_lines"][0], 14, bold=True)
    for i, ln in enumerate(data["seller_lines"][1:]):
        p.text(66, 756 - i * 12, ln, 9)

    p.text(56, 700, "Faktura nr " + data["number"], 15, bold=True)
    p.text(56, 683, "Data wystawienia: " + data["issue_date"], 10)
    p.text(56, 669, "Data sprzedaży: " + data["sale_date"], 10)
    p.text(56, 655, "Termin zapłaty: " + data["due_date"], 10)

    p.text(56, 620, "Wystawca", 9, bold=True)
    y = 606
    for ln in data["seller_lines"]:
        p.text(56, y, ln, 9)
        y -= 12
    p.text(56, y - 2, "NIP: " + data["seller_nip_pretty"], 9)

    p.text(320, 620, "Odbiorca", 9, bold=True)
    y2 = 606
    for ln in data["buyer_lines"]:
        p.text(320, y2, ln, 9)
        y2 -= 12
    p.text(320, y2 - 2, "NIP: " + data["buyer_nip_pretty"], 9)

    p.line(56, 500, 539, 500)
    p.text(56, 484, "Opis", 9, bold=True)
    p.text(56, 470, data["description"], 9)

    p.line(56, 440, 539, 440)
    p.text(340, 424, "Wartość netto", 10)
    p.right(539, 424, data["net"] + " " + data["currency"], 10)
    p.text(340, 408, "Wartość VAT 23%", 10)
    p.right(539, 408, data["vat"] + " " + data["currency"], 10)
    p.line(340, 400, 539, 400)
    p.text(340, 384, "Wartość brutto", 11, bold=True)
    p.right(539, 384, data["gross"] + " " + data["currency"], 11, bold=True)

    p.text(56, 340, "Do zapłaty: " + data["gross"] + " " + data["currency"], 14, bold=True)
    p.text(56, 320, "Płatne do: " + data["due_date"], 10)
    p.text(56, 300, "Nr konta: PL61 1090 1014 0000 0712 1981 2874", 9)
    return p


def invoice_compact(doc, data):
    """Zwarty układ: etykiety i wartości w jednej linii, tabela pozycji bez nagłówków."""
    p = doc.new_page()
    p.text(56, 790, data["seller_lines"][0], 13, bold=True)
    p.text(56, 775, data["seller_lines"][1], 9)
    p.text(56, 762, "NIP " + data["seller_nip_pretty"], 9)

    p.text(300, 790, "FAKTURA NR " + data["number"], 12, bold=True)
    p.text(300, 775, "Data wystawienia: " + data["issue_date"], 9)
    p.text(300, 762, "Data dostawy: " + data["sale_date"], 9)
    p.text(300, 749, "Termin płatności: " + data["due_date"], 9)

    p.line(56, 735, 539, 735)
    p.text(56, 720, "Nabywca:", 9, bold=True)
    y = 706
    for ln in data["buyer_lines"]:
        p.text(56, y, ln, 9)
        y -= 12
    p.text(56, y - 2, "NIP nabywcy: " + data["buyer_nip_pretty"], 9)

    y = 640
    for idx, item in enumerate(data["items"], start=1):
        p.text(56, y, "%d. %s" % (idx, item["name"]), 9)
        p.right(400, y, item["qty"] + " " + item["unit"], 9)
        p.right(470, y, item["price"], 9)
        p.right(539, y, item["net"], 9)
        y -= 15

    p.line(56, y + 8, 539, y + 8)
    y -= 8
    p.text(56, y, "Suma netto", 9)
    p.right(539, y, data["net"] + " " + data["currency"], 9)
    y -= 14
    p.text(56, y, "Kwota VAT", 9)
    p.right(539, y, data["vat"] + " " + data["currency"], 9)
    y -= 14
    p.text(56, y, "Razem brutto", 10, bold=True)
    p.right(539, y, data["gross"] + " " + data["currency"], 10, bold=True)
    y -= 26
    p.text(56, y, "Do zapłaty: " + data["gross"] + " " + data["currency"], 12, bold=True)
    p.text(56, y - 16, "Zapłacono przelewem do " + data["due_date"], 9)
    return p


def scan_pdf(pil_image, path):
    """Skan: jedna strona A4 z obrazem JPEG, bez warstwy tekstowej (dla testu OCR)."""
    from io import BytesIO
    buf = BytesIO()
    pil_image.save(buf, format="JPEG", quality=80)
    jpeg = buf.getvalue()
    w, h = pil_image.size

    pdf = PDF()
    image_num = pdf.add(pdf_stream(
        "/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB "
        "/BitsPerComponent 8 /Filter /DCTDecode" % (w, h), jpeg, compress=False))
    content = ("q 595.276 0 0 841.890 0 0 cm /Im0 Do Q").encode("latin-1")
    content_num = pdf.add(pdf_stream("", content))
    pages_num = pdf.add(b"<< >>")
    page_num = pdf.add((
        "<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595.276 841.890] "
        "/Resources << /XObject << /Im0 %d 0 R >> >> /Contents %d 0 R >>"
        % (pages_num, image_num, content_num)).encode("latin-1"))
    pdf.set(pages_num, ("<< /Type /Pages /Count 1 /Kids [%d 0 R] >>" % page_num).encode("latin-1"))
    catalog = pdf.add(("<< /Type /Catalog /Pages %d 0 R >>" % pages_num).encode("latin-1"))
    pdf.write(path, catalog)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    font = TTF(FONT_PATH)
    font_bold = TTF(FONT_BOLD_PATH)

    seller_nip = make_nip("526104082")
    buyer_nip = make_nip("521301357")
    buyer_nip_2 = make_nip("675100892")
    bad_nip = make_nip("526104082")[:-1] + str((int(make_nip("526104082")[-1]) + 3) % 10)

    def pretty(nip):
        return "%s-%s-%s-%s" % (nip[:3], nip[3:6], nip[6:8], nip[8:])

    expected = {}

    # --- F1: klasyczna, dwie stawki VAT, poprawna suma ---
    d1 = {
        "number": "FV/2026/12/001",
        "seller_lines": ["Nordwind Serwis Sp. z o.o.", "ul. Fabryczna 12/3", "43-300 Bielsko-Biała"],
        "buyer_lines": ["Zakład Produkcyjny Kowalczyk", "ul. Przemysłowa 8", "33-100 Tarnów"],
        "seller_nip_pretty": pretty(seller_nip),
        "buyer_nip_pretty": pretty(buyer_nip),
        "issue_date": "01.12.2026",
        "sale_date": "01.12.2026",
        "due_date": "15.12.2026",
        "items": [
            {"name": "Przegląd serwisowy linii produkcyjnej", "qty": "1", "unit": "usł.", "price": "1 800,00", "rate": "23%", "net": "1 800,00"},
            {"name": "Filtr powietrza F-220", "qty": "4", "unit": "szt.", "price": "125,00", "rate": "23%", "net": "500,00"},
            {"name": "Szkolenie operatorów (8 h)", "qty": "8", "unit": "godz.", "price": "150,00", "rate": "8%", "net": "1 200,00"},
        ],
        "vat_rows": [["23%", "2 300,00", "529,00", "2 829,00"], ["8%", "1 200,00", "96,00", "1 296,00"]],
        "net": "3 500,00",
        "vat": "625,00",
        "gross": "4 125,00",
        "currency": "PLN",
        "words": "cztery tysiące sto dwadzieścia pięć złotych 00/100",
    }
    doc = InvoiceDoc(font, font_bold)
    invoice_classic(doc, d1)
    doc.save(os.path.join(OUT_DIR, "faktura-01-klasyczna.pdf"))
    expected["faktura-01-klasyczna.pdf"] = {
        "number": "FV/2026/12/001", "issueDate": "2026-12-01", "sellerNIP": seller_nip,
        "buyerNIP": buyer_nip, "net": 3500.00, "vat": 625.00, "gross": 4125.00, "currency": "PLN",
        "sellerName": "Nordwind Serwis Sp. z o.o.", "buyerName": "Zakład Produkcyjny Kowalczyk",
        "dueDate": "2026-12-15",
    }

    # --- F2: usługi, układ Wystawca/Odbiorca, jedna stawka ---
    d2 = {
        "number": "2026/0456",
        "seller_lines": ["Studio Projektowe Lemańska", "ul. Krótka 4", "00-950 Warszawa"],
        "buyer_lines": ["Gmina Miejska Wisła", "Plac Bogumiła Hoffa 3", "43-460 Wisła"],
        "seller_nip_pretty": pretty(buyer_nip_2),
        "buyer_nip_pretty": pretty(buyer_nip),
        "issue_date": "2026-11-20",
        "sale_date": "2026-11-18",
        "due_date": "2026-12-04",
        "description": "Projekt koncepcyjny strony internetowej, etap I",
        "net": "6 400,00",
        "vat": "1 472,00",
        "gross": "7 872,00",
        "currency": "PLN",
    }
    doc = InvoiceDoc(font, font_bold)
    invoice_services(doc, d2)
    doc.save(os.path.join(OUT_DIR, "faktura-02-uslugi.pdf"))
    expected["faktura-02-uslugi.pdf"] = {
        "number": "2026/0456", "issueDate": "2026-11-20", "sellerNIP": buyer_nip_2,
        "buyerNIP": buyer_nip, "net": 6400.00, "vat": 1472.00, "gross": 7872.00, "currency": "PLN",
        "sellerName": "Studio Projektowe Lemańska", "buyerName": "Gmina Miejska Wisła",
        "dueDate": "2026-12-04",
    }

    # --- F3: zwarty układ, trzy pozycje ---
    d3 = {
        "number": "FA/2026/11/118",
        "seller_lines": ["Hurtownia Elektryczna Iskra Sp. J.", "ul. Lipowa 22"],
        "buyer_lines": ["Elektro-Montaż Wiśniewski", "ul. Polna 15/2", "32-600 Oświęcim"],
        "seller_nip_pretty": pretty(seller_nip),
        "buyer_nip_pretty": pretty(buyer_nip_2),
        "issue_date": "2026-11-28",
        "sale_date": "2026-11-28",
        "due_date": "2026-12-12",
        "items": [
            {"name": "Przewód YDY 3x2,5 (100 m)", "qty": "2", "unit": "szt.", "price": "389,00", "net": "778,00"},
            {"name": "Wyłącznik nadprądowy B16", "qty": "12", "unit": "szt.", "price": "34,50", "net": "414,00"},
            {"name": "Rozdzielnica 24-modułowa", "qty": "1", "unit": "szt.", "price": "268,00", "net": "268,00"},
        ],
        "net": "1 460,00",
        "vat": "335,80",
        "gross": "1 795,80",
        "currency": "PLN",
    }
    doc = InvoiceDoc(font, font_bold)
    invoice_compact(doc, d3)
    doc.save(os.path.join(OUT_DIR, "faktura-03-hurt.pdf"))
    expected["faktura-03-hurt.pdf"] = {
        "number": "FA/2026/11/118", "issueDate": "2026-11-28", "sellerNIP": seller_nip,
        "buyerNIP": buyer_nip_2, "net": 1460.00, "vat": 335.80, "gross": 1795.80, "currency": "PLN",
        "sellerName": "Hurtownia Elektryczna Iskra Sp. J.", "buyerName": "Elektro-Montaż Wiśniewski",
        "dueDate": "2026-12-12",
    }

    # --- F4: NIP sprzedawcy z błędną sumą kontrolną ---
    d4 = {
        "number": "FV/2026/12/007",
        "seller_lines": ["Pracownia Stolarska Dąbrowski", "ul. Cieszyńska 40", "43-400 Cieszyn"],
        "buyer_lines": ["Restauracja Pod Lipą", "Rynek 12", "43-300 Bielsko-Biała"],
        "seller_nip_pretty": pretty(bad_nip),
        "buyer_nip_pretty": pretty(buyer_nip),
        "issue_date": "03.12.2026",
        "sale_date": "03.12.2026",
        "due_date": "17.12.2026",
        "items": [
            {"name": "Blat dębowy 240x80 cm", "qty": "1", "unit": "szt.", "price": "2 100,00", "rate": "23%", "net": "2 100,00"},
            {"name": "Montaż i transport", "qty": "1", "unit": "usł.", "price": "400,00", "rate": "23%", "net": "400,00"},
        ],
        "vat_rows": [["23%", "2 500,00", "575,00", "3 075,00"]],
        "net": "2 500,00",
        "vat": "575,00",
        "gross": "3 075,00",
        "currency": "PLN",
        "words": "trzy tysiące siedemdziesiąt pięć złotych 00/100",
    }
    doc = InvoiceDoc(font, font_bold)
    invoice_classic(doc, d4)
    doc.save(os.path.join(OUT_DIR, "faktura-04-bledy-nip.pdf"))
    expected["faktura-04-bledy-nip.pdf"] = {
        "number": "FV/2026/12/007", "issueDate": "2026-12-03", "sellerNIP": bad_nip,
        "buyerNIP": buyer_nip, "net": 2500.00, "vat": 575.00, "gross": 3075.00, "currency": "PLN",
        "sellerName": "Pracownia Stolarska Dąbrowski", "buyerName": "Restauracja Pod Lipą",
        "dueDate": "2026-12-17",
        "_expectWarning": "nip_sprzedawcy_bledny",
    }

    # --- F5: suma pozycji nie zgadza się z netto (rabat nieujęty w tabeli) ---
    d5 = {
        "number": "FV 2026 12 009",
        "seller_lines": ["Drukarnia Offsetowa Kolor-Print", "ul. Przemysłowa 3", "44-100 Gliwice"],
        "buyer_lines": ["Agencja Reklamowa Piksel", "ul. 3 Maja 9", "43-300 Bielsko-Biała"],
        "seller_nip_pretty": pretty(seller_nip),
        "buyer_nip_pretty": pretty(buyer_nip_2),
        "issue_date": "05.12.2026",
        "sale_date": "05.12.2026",
        "due_date": "19.12.2026",
        "items": [
            {"name": "Ulotki A5, kreda 135 g, 5000 szt.", "qty": "5000", "unit": "szt.", "price": "0,32", "rate": "23%", "net": "1 600,00"},
            {"name": "Plakaty B1, 100 szt.", "qty": "100", "unit": "szt.", "price": "9,00", "rate": "23%", "net": "900,00"},
        ],
        "vat_rows": [["23%", "2 000,00", "460,00", "2 460,00"]],
        "net": "2 000,00",
        "vat": "460,00",
        "gross": "2 460,00",
        "currency": "PLN",
        "words": "dwa tysiące czterysta sześćdziesiąt złotych 00/100",
    }
    doc = InvoiceDoc(font, font_bold)
    invoice_classic(doc, d5)
    doc.save(os.path.join(OUT_DIR, "faktura-05-niezgodna-suma.pdf"))
    expected["faktura-05-niezgodna-suma.pdf"] = {
        "number": "FV 2026 12 009", "issueDate": "2026-12-05", "sellerNIP": seller_nip,
        "buyerNIP": buyer_nip_2, "net": 2000.00, "vat": 460.00, "gross": 2460.00, "currency": "PLN",
        "sellerName": "Drukarnia Offsetowa Kolor-Print", "buyerName": "Agencja Reklamowa Piksel",
        "dueDate": "2026-12-19",
        "_expectWarning": "suma_pozycji",
    }

    # --- Skan (obraz, bez warstwy tekstowej) do testu OCR ---
    try:
        from PIL import Image, ImageDraw, ImageFont
        img = Image.new("RGB", (1654, 2339), "white")
        draw = ImageDraw.Draw(img)
        f_reg = ImageFont.truetype(FONT_PATH, 30)
        f_bold = ImageFont.truetype(FONT_BOLD_PATH, 40)
        draw.text((160, 180), "FAKTURA VAT nr FV/2026/12/021", font=f_bold, fill="black")
        draw.text((160, 260), "Sprzedawca: Termo-Instal Nowak", font=f_reg, fill="black")
        draw.text((160, 310), "ul. Grunwaldzka 5, 43-300 Bielsko-Biała", font=f_reg, fill="black")
        draw.text((160, 360), "NIP: " + pretty(seller_nip), font=f_reg, fill="black")
        draw.text((160, 440), "Nabywca: Wspólnota Mieszkaniowa Słoneczna", font=f_reg, fill="black")
        draw.text((160, 490), "ul. Słoneczna 18, 43-460 Wisła", font=f_reg, fill="black")
        draw.text((160, 540), "NIP: " + pretty(buyer_nip), font=f_reg, fill="black")
        draw.text((160, 620), "Data wystawienia: 08.12.2026", font=f_reg, fill="black")
        draw.text((160, 670), "Data sprzedaży: 08.12.2026", font=f_reg, fill="black")
        draw.text((160, 720), "Termin płatności: 22.12.2026", font=f_reg, fill="black")
        draw.text((160, 800), "Nazwa", font=f_reg, fill="black")
        draw.text((1000, 800), "Ilosc", font=f_reg, fill="black")
        draw.text((1200, 800), "Cena", font=f_reg, fill="black")
        draw.text((1450, 800), "Netto", font=f_reg, fill="black")
        rows = [("Wymiana pompy obiegowej", "1", "1 250,00", "1 250,00"),
                ("Rury i kształtki", "1", "320,00", "320,00")]
        y = 860
        for r in rows:
            draw.text((160, y), r[0], font=f_reg, fill="black")
            draw.text((1000, y), r[1], font=f_reg, fill="black")
            draw.text((1200, y), r[2], font=f_reg, fill="black")
            draw.text((1450, y), r[3], font=f_reg, fill="black")
            y += 60
        draw.text((1000, y + 60), "Razem netto", font=f_reg, fill="black")
        draw.text((1400, y + 60), "1 570,00 PLN", font=f_reg, fill="black")
        draw.text((1000, y + 110), "Kwota VAT 23%", font=f_reg, fill="black")
        draw.text((1400, y + 110), "361,10 PLN", font=f_reg, fill="black")
        draw.text((1000, y + 170), "Razem brutto", font=f_bold, fill="black")
        draw.text((1400, y + 170), "1 931,10 PLN", font=f_bold, fill="black")
        draw.text((160, y + 260), "Razem do zapłaty: 1 931,10 PLN", font=f_bold, fill="black")
        scan_pdf(img, os.path.join(OUT_DIR, "skan-01-ocr.pdf"))
        expected["skan-01-ocr.pdf"] = {
            "number": "FV/2026/12/021", "issueDate": "2026-12-08", "sellerNIP": seller_nip,
            "buyerNIP": buyer_nip, "net": 1570.00, "vat": 361.10, "gross": 1931.10, "currency": "PLN",
            "_ocr": True,
        }
    except ImportError:
        print("PIL niedostępny - pomijam skan OCR")

    with open(os.path.join(OUT_DIR, "expected.json"), "w", encoding="utf-8") as fh:
        json.dump(expected, fh, ensure_ascii=False, indent=2)

    print("Zapisano do", OUT_DIR)
    for name in sorted(expected):
        print(" -", name)


if __name__ == "__main__":
    main()
