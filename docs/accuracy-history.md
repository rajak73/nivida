# Accuracy history (reader of GeM bid PDFs)

"Clean" = a set of public bids downloaded after the rules were written, labelled independently, scored once before any
rule change. Every later change made from a set's misses turns that set into a development ("dev") set.

| Round | Set | Bids | Fields | ATC surfaced | Mandatory missed | Status |
|---|---|---|---|---|---|---|
| 1 | holdout (first run) | 51 | 97.1% | 72.3% | 26 / 99 | clean |
| 1 | holdout after tuning | 51 | 98.3% | 98.6% | 1 / 99 | dev |
| 2 | fresh (first run) | 40 | 97.4% | **80.2%** | 35 / 164 | clean |
| 2 | fresh after tuning | 40 | 97.4% | 94.0% | 11 / 164 | dev |
| 2 | holdout re-check | 51 | 98.3% | 98.6% | 1 / 99 | dev (no regression) |
| 3 | fresh2 (first run) | 30 | 96.5% | **88.8%** | 18 / 158 | **clean — latest clean number** (11 of 19 misses from one NTPC checklist bid) |
| 3 | fresh2 after tuning | 30 | 98.4% | 90.6% | 16 / 158 | dev |
| 3 | fresh / holdout re-check | 40 / 51 | 98.3% / 99.2% | 94.0% / 98.6% | 11 / 1 | dev (no regression) |

**Launch recommendation.** The clean trend (72% → 80% → 89%) is rising but below the 95% gate. Before charging customers:
1. turn on the AI pass (AI_ATC_ENABLED=1 with an Anthropic key) — it reads the long tail of buyer wording the rules miss;
2. spot-check ~10 real bids with a consultant against Nivida's checklist;
3. run clean round 4, AI on. **Note (2026-11-15):** GeM now returns an empty file (Content-Length 0) to scripted
   downloads, so `scripts/dev/fetch-bids.sh` no longer works. Round 4 is prepared but needs the bids downloaded by hand:
   - in a browser, open ~55 recent bids on bidplus.gem.gov.in (different ministries, goods and services) and click
     "Bid document"; save the PDFs as `<bid-id>.pdf` in `~/nivida-corpus/fresh3/raw/`;
   - `node scripts/dev/extract-corpus.js ~/nivida-corpus/fresh3` then `node scripts/dev/plain-corpus.js ~/nivida-corpus/fresh3`;
   - label with `~/nivida-corpus/fresh3/LABELING.md` (two independent labellers, or a consultant), then
     `npm run backtest -- ~/nivida-corpus/fresh3` ONCE and record the result here as clean round 4.
   Nivida itself is not affected: users upload the bid PDFs they download.

Panel gate (N15): ≥95% on a clean set of ≥50 bids before charging. **Not met yet** (clean trend 72% → 80% → 89%) — the next clean set is round 4.
Meanwhile every item carries page citations and the "verify before you submit" banner, and the optional AI pass
(AI_ATC_ENABLED=1) adds a second reader over the ATC.

Labels are AI-made (independent agents reading only the text); a human spot-check of ~10 bids is a launch item.
Re-run: `npm run backtest -- ~/nivida-corpus/<set>`.
