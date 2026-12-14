// A standalone Python 3.8+ script (standard library only) that applies the same configuration with the same secret
// and writes the same masked files. The secret is read from the MASK_SECRET environment variable, never written into
// the script. Checked against the tool's own output on the example (see tests/data-masking.test.ts). Pure.
import type { Config } from './mask';
import { DEFAULT, FIRST, LAST, STREETS } from './mask';

export type FileFormat = { delimiter: string; header: boolean; json: boolean };

export function pythonScript(config: Config, formats: FileFormat[]): string {
  const cfg = {
    files: config.files.map((f, i) => ({ name: f.name, ...formats[i], columns: f.columns })),
    first: FIRST, last: LAST, streets: STREETS, pct: DEFAULT.pct, days: DEFAULT.days,
  };
  return `#!/usr/bin/env python3
"""Masks files exactly as the DataEngTools Data Masking Studio did, given the same secret.

Usage:  MASK_SECRET='...' python3 mask.py <the ${config.files.length} input file(s), in the order shown when run without them>
Writes masked_<name> next to each input. Python 3.8+, standard library only.
Pseudonymized, not anonymized: other columns may still identify people.
"""
import datetime, hashlib, hmac, json, math, os, re, sys

CONFIG = json.loads(${JSON.stringify(JSON.stringify(cfg))})

if sys.version_info < (3, 8):
    sys.exit("Python 3.8 or newer is needed.")
SECRET = os.environ.get("MASK_SECRET", "")
if not SECRET:
    sys.exit("Set MASK_SECRET to the secret used in the browser.")
KEY = SECRET.encode("utf-8")
B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
NUM = re.compile(r"-?\\d+(\\.\\d+)?")
ISO = re.compile(r"\\d{4}-\\d{2}-\\d{2}([ T]\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,9})?)?(Z|[+-]\\d{2}:?\\d{2})?)?")


def keyed(purpose, domain, value):
    return hmac.new(KEY, f"{purpose}\\x1f{domain}\\x1f{value}".encode("utf-8"), hashlib.sha256).digest()


def u32(d, at=0):
    return int.from_bytes(d[at:at + 4], "big")


def base32(d, n):
    x = int.from_bytes(d, "big")
    return "".join(B32[(x >> (256 - 5 * (i + 1))) & 31] for i in range(n))


def empty(v):
    return v is None or v == ""


def is_number(v):
    return NUM.fullmatch(v) is not None


def is_date(v):
    if not ISO.fullmatch(v):
        return False
    try:
        datetime.date(int(v[0:4]), int(v[5:7]), int(v[8:10]))
        return True
    except ValueError:
        return False


def to_fixed(x, decimals):
    return f"{x:.{decimals}f}"


def parse_csv(text, delim):
    # Quote-aware, like the browser: an unquoted empty field is None (NULL), a quoted one is "".
    rows, row, field, quoted, in_q, i, n = [], [], [], False, False, 0, len(text)

    def end_field():
        v = "".join(field)
        row.append(v if quoted or v != "" else None)

    while i < n:
        ch = text[i]
        if in_q:
            if ch == '"' and i + 1 < n and text[i + 1] == '"':
                field.append('"')
                i += 2
                continue
            if ch == '"':
                in_q = False
            else:
                field.append(ch)
            i += 1
            continue
        if ch == '"' and not field and not quoted:
            in_q = quoted = True
        elif ch == delim:
            end_field()
            field, quoted = [], False
        elif ch in "\\r\\n":
            end_field()
            rows.append(row)
            row, field, quoted = [], [], False
            if ch == "\\r" and i + 1 < n and text[i + 1] == "\\n":
                i += 1
        else:
            field.append(ch)
        i += 1
    if field or row or quoted:
        end_field()
        rows.append(row)
    return rows


def read(path, f):
    with open(path, encoding="utf-8-sig", newline="") as fh:
        text = fh.read()
    if f["json"]:
        body = text.strip()
        if body.startswith("["):
            records = json.loads(body, parse_float=str, parse_int=str)
        else:
            try:
                whole = json.loads(body, parse_float=str, parse_int=str) if body.startswith("{") else None
            except ValueError:
                whole = None
            records = [whole] if isinstance(whole, dict) else None
        if records is None:
            records = [json.loads(l, parse_float=str, parse_int=str) for l in body.splitlines() if l.strip()]
        columns = []
        for r in records:
            if not isinstance(r, dict) or any(isinstance(v, (dict, list)) for v in r.values()):
                sys.exit(f"{path}: nested JSON is not supported by this script; mask it in the browser.")
            for k in r:
                if k not in columns:
                    columns.append(k)
        cell = lambda v: None if v is None else ("true" if v is True else "false" if v is False else str(v))
        return columns, [[cell(r.get(c)) for r in records] for c in columns]
    rows = parse_csv(text, f["delimiter"])
    rows = [r for r in rows if not all(v is None for v in r)]
    if not rows:
        sys.exit(f"{path}: the file is empty")
    if f["header"]:
        header = [(h or "").strip() or f"column_{j + 1}" for j, h in enumerate(rows[0])]
        rows = rows[1:]
    else:
        header = [f"column_{j + 1}" for j in range(len(rows[0]))]
    good = [r for r in rows if len(r) == len(header)]
    if len(good) != len(rows):
        print(f"{path}: {len(rows) - len(good)} malformed row(s) skipped, as in the browser.", file=sys.stderr)
    return header, [[r[j] for r in good] for j in range(len(header))]


def main(paths):
    files = CONFIG["files"]
    if len(paths) != len(files):
        sys.exit(f"Give the {len(files)} input file(s) in this order: " + ", ".join(f["name"] for f in files))
    tables = [read(p, f) for p, f in zip(paths, files)]
    rule = lambda i, c: files[i]["columns"].get(c, {"method": "keep", "domain": c})

    token_len, by_domain = {}, {}
    for i, (cols, data) in enumerate(tables):
        for c, col in zip(cols, data):
            r = rule(i, c)
            if r["method"] == "token":
                s = by_domain.setdefault(r["domain"], [])
                for v in col:
                    if not empty(v) and v not in s:
                        s.append(v)
    for domain, values in by_domain.items():
        digests = [keyed("token", domain, v) for v in values]
        n = 6
        while n < 50 and len({base32(d, n) for d in digests}) < len(digests):
            n += 2
        token_len[domain] = n
    email_no = {}
    for i, (cols, data) in enumerate(tables):
        for c, col in zip(cols, data):
            r = rule(i, c)
            if r["method"] == "email":
                m = email_no.setdefault(r["domain"], {})
                for v in col:
                    if not empty(v) and v not in m:
                        m[v] = len(m) + 1

    for i, ((cols, data), f, path) in enumerate(zip(tables, files, paths)):
        out_cols, out_data = [], []
        for c, col in zip(cols, data):
            r = rule(i, c)
            m, dom = r["method"], r["domain"]
            if m == "drop":
                continue
            each = lambda fn: [v if empty(v) else fn(v) for v in col]
            if m == "keep":
                res = list(col)
            elif m == "redact":
                res = each(lambda v: "REDACTED")
            elif m == "partial":
                res = each(lambda v: "*" * len(v) if len(v) <= 4 else "*" * (len(v) - 4) + v[-4:])
            elif m == "synthetic":
                def syn(v):
                    d = keyed("name", dom, v)
                    if r.get("category") == "address":
                        return f"{1 + u32(d) % 999} {CONFIG['streets'][u32(d, 4) % len(CONFIG['streets'])]}"
                    first = CONFIG["first"][u32(d) % len(CONFIG["first"])]
                    return f"{first} {CONFIG['last'][u32(d, 4) % len(CONFIG['last'])]}" if re.search(r"\\s", v.strip()) else first
                res = each(syn)
            elif m == "token":
                res = each(lambda v: "TOKEN_" + base32(keyed("token", dom, v), token_len[dom]))
            elif m == "hmac":
                res = each(lambda v: keyed("hash", dom, v).hex())
            elif m == "email":
                nums = email_no[dom]
                pad = max(3, len(str(len(nums))))
                res = each(lambda v: f"user{str(nums[v]).zfill(pad)}@example.com")
            elif m == "bucket":
                w = int(r["width"]) if r.get("width") and r["width"] >= 1 else None
                if w is None:
                    mx = max([abs(float(v)) for v in col if not empty(v) and is_number(v)] or [0])
                    w = 10 ** math.floor(math.log10(mx)) if mx >= 1 else 1
                res = each(lambda v: f"{math.floor(float(v) / w) * w}\\u2013{math.floor(float(v) / w) * w + w}" if is_number(v) else "REDACTED")
            elif m == "perturb":
                pct = r.get("pct", CONFIG["pct"])
                def noise(v):
                    if not is_number(v):
                        return "REDACTED"
                    u = u32(keyed("noise", dom, v)) / 2 ** 32
                    dec = len(v) - v.index(".") - 1 if "." in v else 0
                    return to_fixed(float(v) * (1 + (2 * u - 1) * pct / 100), dec)
                res = each(noise)
            elif m == "shift":
                days = r.get("days", CONFIG["days"])
                n = u32(keyed("shift", dom, "")) % (2 * days)
                off = n - days + 1 if n - days >= 0 else n - days
                res = each(lambda v: (datetime.date(int(v[0:4]), int(v[5:7]), int(v[8:10])) + datetime.timedelta(days=off)).isoformat() + v[10:] if is_date(v) else "REDACTED")
            elif m == "generalize":
                res = each(lambda v: v[:7] if is_date(v) else "REDACTED")
            elif m == "shuffle":
                at = [k for k, v in enumerate(col) if not empty(v)]
                keys = [keyed("shuffle", dom, f"{i}:{c}:{k}").hex() for k in at]
                order = sorted(range(len(at)), key=lambda k: keys[k])
                res = list(col)
                for k, pos in enumerate(at):
                    res[pos] = col[at[order[k]]]
            elif m == "null":
                res = [None] * len(col)
            else:
                sys.exit(f"Unknown method {m}")
            out_cols.append(c)
            out_data.append(res)
        write(os.path.join(os.path.dirname(path), "masked_" + os.path.basename(path)), out_cols, out_data, f["json"])


def csv_cell(v):
    if v is None:
        return ""
    if v == "" or re.search(r'[",\\r\\n]|^\\s|\\s$', v):
        return '"' + v.replace('"', '""') + '"'
    return v


def write(path, cols, data, as_json):
    n = len(data[0]) if data else 0
    with open(path, "w", encoding="utf-8", newline="") as fh:
        if as_json:
            numeric = [all(empty(v) or is_number(v) for v in col) and any(not empty(v) for v in col) for col in data]
            rows = []
            for r in range(n):
                parts = []
                for c, col, num in zip(cols, data, numeric):
                    v = col[r]
                    parts.append(json.dumps(c, ensure_ascii=False) + ":" + ("null" if v is None else v if num and is_number(v) else json.dumps(v, ensure_ascii=False)))
                rows.append("{" + ",".join(parts) + "}")
            fh.write("[\\n" + ",\\n".join(rows) + "\\n]\\n")
        else:
            fh.write(",".join(csv_cell(c) for c in cols) + "\\n")
            for r in range(n):
                fh.write(",".join(csv_cell(col[r]) for col in data) + "\\n")
    print(f"wrote {path}")


if __name__ == "__main__":
    main(sys.argv[1:])
`;
}
