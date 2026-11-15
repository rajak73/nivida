#!/bin/bash
# Dev tool: download N public GeM bid documents not already in the corpus (for parser work and back-tests).
# Usage: bash scripts/dev/fetch-bids.sh <outdir> <count> <seed> [minId] [maxId]
# NOTE 2026-11-15: GeM now answers scripted requests with an empty PDF (Content-Length 0); download by hand instead
# (see docs/accuracy-history.md, round 4).
out="$1/raw"; want="${2:-40}"; seed="${3:-1}"; lo="${4:-9300000}"; hi="${5:-10280000}"
mkdir -p "$out"
n=0
python3 - "$seed" "$lo" "$hi" > "$1/ids.txt" <<'PY'
import random, os, sys
seed, lo, hi = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
seen = set()
root = os.path.expanduser('~/nivida-corpus')
# every corpus set (raw, holdout, fresh, fresh2, ...) so a new clean set never repeats a bid
for base, dirs, files in os.walk(root):
    seen |= {int(f[:-4]) for f in files if f.endswith('.pdf') and f[:-4].isdigit()}
random.seed(seed)
print('\n'.join(str(i) for i in random.sample(range(lo, hi), 200) if i not in seen))
PY
while read -r id; do
  [ "$n" -ge "$want" ] && break
  f="$out/$id.pdf"
  code=$(curl -sS -m 30 -o "$f" -w "%{http_code}" "https://bidplus.gem.gov.in/showbidDocument/$id")
  if [ "$code" = "200" ] && [ "$(head -c 4 "$f")" = "%PDF" ]; then n=$((n+1)); else rm -f "$f"; fi
  sleep 1.5
done < "$1/ids.txt"
echo "downloaded $n into $out"
