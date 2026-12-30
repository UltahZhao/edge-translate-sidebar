"""Generate tests/fixtures/sample-text.pdf (2 pages, selectable text layer).

The PDF is intentionally tiny and hand-built so the repository needs no PDF
library: standard Helvetica text items on two pages. Lines are emitted as
separate Tj items so PDF.js creates a separate text-layer span per line, which
lets the E2E test check newline/hyphen normalisation of a PDF selection.
"""

import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sample-text.pdf")

PAGE_W, PAGE_H = 612, 792

PAGES = [
    [
        (18, 720, "Translation sidebar reads PDF files."),
        (18, 692, "Select this sentence to translate it."),
        (18, 664, "PDF hyphen-"),
        (18, 640, "ation joins words."),
        (18, 612, "Last line on the first page."),
    ],
    [
        (18, 720, "Second page of the PDF reader test."),
        (18, 692, "Scroll fallback checks this page."),
    ],
]


def content_stream(lines):
    out = ["BT"]
    first = True
    for size, y, text in lines:
        if first:
            out.append(f"/F1 {size} Tf")
            out.append(f"72 {y} Td")
            first = False
        else:
            out.append(f"0 {y - prev_y} Td")
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        out.append(f"({safe}) Tj")
        prev_y = y
    out.append("ET")
    return "\n".join(out).encode("ascii")


def build():
    objects = []  # 1-based object bodies (bytes)

    def add(body):
        objects.append(body if isinstance(body, bytes) else body.encode("ascii"))
        return len(objects)

    # Reserve 1 = Catalog, 2 = Pages; children filled after pages exist.
    catalog = add(b"")
    pages = add(b"")
    font = add(
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    )
    page_ids = []
    for index, lines in enumerate(PAGES):
        stream = content_stream(lines)
        content_id = add(
            b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream"
        )
        page_id = add(
            f"<< /Type /Page /Parent {pages} 0 R /MediaBox [0 0 {PAGE_W} {PAGE_H}] "
            f"/Resources << /Font << /F1 {font} 0 R >> >> /Contents {content_id} 0 R >>".encode("ascii")
        )
        page_ids.append(page_id)

    objects[catalog - 1] = b"<< /Type /Catalog /Pages %d 0 R >>" % pages
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages - 1] = f"<< /Type /Pages /Count {len(page_ids)} /Kids [{kids}] >>".encode("ascii")

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for index, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{index} 0 obj\n".encode("ascii") + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode("ascii")
    out += b"0000000000 65535 f \n"
    for offset in offsets[1:]:
        out += f"{offset:010d} 00000 n \n".encode("ascii")
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog} 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    ).encode("ascii")
    return bytes(out)


if __name__ == "__main__":
    data = build()
    with open(OUT, "wb") as handle:
        handle.write(data)
    print("wrote", OUT, len(data), "bytes")
