# SPDX-License-Identifier: MIT
# Counts tokens of the outputs compare.mjs stored. Tokenizer: tiktoken o200k_base. Usage: python count-tokens.py OUT_DIR
import json, pathlib, sys
import tiktoken

enc = tiktoken.get_encoding("o200k_base")
out = pathlib.Path(sys.argv[1])
n = lambda name: len(enc.encode((out / name).read_text(encoding="utf-8", errors="replace"), disallowed_special=()))
rows = []
for f in sorted(out.glob("index-*.json")):
    for r in json.loads(f.read_text(encoding="utf-8")):
        for s in r["today"].values():
            s["tokens"] = n(s["file"])
        r["pack"]["tokens"] = n(r["pack"]["file"])
        r["pack"]["wireTokens"] = n(r["pack"]["wire"])
        rows.append(r)
(out / "counted.json").write_text(json.dumps(rows, indent=1), encoding="utf-8")
for r in rows:
    w = r["pack"]["wireTokens"]
    print(r["group"], "|", r["name"], "|", " | ".join(f"{k} {v['calls']}c {v['tokens']}t {v['ms']}ms {round(100 * (w / max(1, v['tokens']) - 1))}%" for k, v in r["today"].items()), "| pack", f"{r['pack']['calls']}c {r['pack']['tokens']}t wire {w}t {r['pack']['ms']}ms")
