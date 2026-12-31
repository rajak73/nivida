# What the 88.8% figure was measured on

Written on 2026-12-31 for the founders, so that a person can settle the accuracy line. This is not customer text.
Until a person signs the line off, `[ACCURACY LINE]` stays a placeholder and no accuracy figure goes on any page.

**How this note was made.** It is put together from what is written in this repository: the four accuracy
documents in `docs/`, the lines in `README.md` and `GO-LIVE.md` that mention the figure, and the scripts that
made the reports. Every figure below is copied from those documents. Nothing was run again and nothing was
measured for this note. The test set itself was **not opened**: it is kept outside this repository
(`~/nivida-corpus`), so this note cannot confirm what is in it. It can only say what the documents say.

## The short answer

| Question | What the documents say |
|---|---|
| The figure | "ATC requirements surfaced (understood, or flagged on that page to read) \| 151 / 170 = **88.8%**" (`docs/accuracy-round3.md`) |
| How many bids | 30 |
| Where they came from | Public GeM bids, downloaded after the rules were written. The files are in a folder outside this repository. |
| Who made the answer keys | AI. No document records a check by a person. |
| What was read | The bid document of each bid, by the fixed rules alone. No AI model, no attached file. |
| Real bids or made-up data | Every accuracy document here says public GeM bids. None says made-up data. This note could not check the files. |

The rest of this note gives the exact words, what was not measured, and where the documents do not agree.

## 1. The figure

`docs/accuracy-round3.md` is the report of the run. Its title is:

> Clean held-out accuracy — round 3 (30 bids, run once before any tuning)

Its summary table:

> | Bid-table fields correct | 474 / 491 = **96.5%** |
> | ATC requirements surfaced (understood, or flagged on that page to read) | 151 / 170 = **88.8%** |
> | ATC requirements understood (right document type) | 147 / 170 = 86.5% |
> | Mandatory ATC requirements missed entirely | 18 / 158 |
> | ATC items Nivida listed that the labeller did not (review these) | 19 |

`docs/accuracy-history.md` has the same run as one row and calls it the latest clean number:

> | 3 | fresh2 (first run) | 30 | 96.5% | **88.8%** | 18 / 158 | **clean — latest clean number** (11 of 19 misses from one NTPC checklist bid) |

"ATC" is the buyer's added terms: what the offer calls special terms.

## 2. How many bids

30. The report says:

> Run on 2026-11-14 against 30 public GeM bids labelled independently by reading the text (/Users/rajakumar/nivida-corpus/fresh2).

The team's own gate asks for more bids than that. `docs/accuracy-history.md`:

> Panel gate (N15): ≥95% on a clean set of ≥50 bids before charging. **Not met yet** (clean trend 72% → 80% → 89%) — the next clean set is round 4.

So the 88.8% set is below the gate on the percentage and also on the number of bids.

The misses are not spread evenly. The report lists the requirements that were not surfaced: 19 lines, and 11 of
them are under one bid (9475991).

## 3. Where the bids came from

The documents say public GeM bids, downloaded after the rules were written. `docs/accuracy-history.md`:

> "Clean" = a set of public bids downloaded after the rules were written, labelled independently, scored once before any
> rule change. Every later change made from a set's misses turns that set into a development ("dev") set.

How they were downloaded: the repository has a script for it, `scripts/dev/fetch-bids.sh`. Its first comment line is
"Dev tool: download N public GeM bid documents not already in the corpus (for parser work and back-tests)." It asks
the GeM portal for bid documents by bid id, and it skips ids that are already in any earlier set. The history says of
this script, on 2026-11-15, that GeM "now returns an empty file (Content-Length 0) to scripted downloads", so it "no
longer works". No document says in so many words that the 30 bids of round 3 were fetched with this script.

What this means for the test: the set is one bid document per bid, picked by bid id. It is not a set of bids that a
consultant chose or worked on, and the documents give no list of categories, ministries or buyers for the 30 bids.

## 4. Who made the answer keys

AI made them. `docs/accuracy-history.md`:

> Labels are AI-made (independent agents reading only the text); a human spot-check of ~10 bids is a launch item.

No document records that this spot-check was done. For the next round the same file asks for something stronger:
"two independent labellers, or a consultant".

The round 3 report itself does not say who made the labels. It says only "labelled independently by reading the text".
`README.md` says "independently labelled public bids". A reader of those two alone would not learn that the answer
keys are AI-made.

How many labellers the round 3 set had is not written anywhere. "Two" is written only for the earlier round 2 set
(`docs/accuracy-fresh.md`: "labelled by two independent AI reviewers from the text alone"). Which AI model made the
labels, and what was done when two labels disagreed, is not written anywhere either.

The labellers read English text only. The script that prepares their text (`scripts/dev/plain-corpus.js`) describes
it as "the English-only plain text that labelling agents read", with the "Hindi halves already removed".

## 5. What was measured

The report was made by `scripts/backtest.js` (`npm run backtest`). From the report and that script:

- **One PDF per bid: the bid document.** The script reads one file for each bid id. It reads no attached file.
- **The fixed rules alone.** The script runs the rule reader and nothing else. `GO-LIVE.md` says the same: "on the
  latest clean set the rules alone surfaced 88.8% of them". No AI model was part of the measured reader.
- **Bid-table fields.** The fields named in the report (bid number, dates, turnover, experience, EMD and so on) are
  compared with the label, field by field.
- **Special-terms (ATC) requirements.** For each bid the script takes the requirements in the answer key that have a
  document type, leaving out those labelled "other", and counts each document type once per bid. A requirement is
  "understood" when the reader produced a line of that document type. It is "surfaced" when it was understood, **or**
  when the reader put any review line (a line that tells the user to read something) that cites the same page. So
  part of the 88.8% is lines that only tell the user to read a page. The stricter figure in the same report is "147 / 170 = 86.5%".
- **Extra items** (the reader listed something the answer key did not) are counted, not judged right or wrong. The
  report says "(review these)".

## 6. What was not measured

None of this is in any accuracy document:

- **Go, Check or No-go.** The test scored whether a requirement was found. It did not score any verdict against a
  seller's documents. There is no figure for how often a Go or a No-go was wrong.
- **Attached files.** The buyer's separate ATC document, specification, scope of work or BOQ files were not read and
  not scored. A special term that is only in an attached file was outside this test.
- **Scanned pages.** The answer keys were made "from the text alone" and the reader works on the same text. A
  requirement on a scanned page is in neither. The documents do not say whether any page of the 30 bids was a scan.
- **Hindi-only text.** The labellers read English text only (section 4).
- **Corrigenda.** No amended bid and no corrigendum notice was part of the test.
- **The AI reader.** It was off. The history lists turning it on as a step for the next round ("run clean round 4, AI on").
- **Whether the answer keys are right.** No document records a check by a person.
- **The reader as it is today.** The rules were changed after this run, using its misses. The history marks the later
  result on the same 30 bids as a development score, not a clean one ("fresh2 after tuning | 30 | 98.4% | 90.6% |
  16 / 158 | dev"). No clean set has been run since.
- **Real work.** No consultant's bid, no client's documents and no filed bid were part of the test.

## 7. Where the documents disagree or do not line up

1. **Real bids or made-up data.** The founder plan (`round6/plans/nivida.json`, kept outside this repository) says:
   "The team's notes say 'clean test set of real public bids' in one place and 'made-up data, never run on real
   bids' in another." In this repository every accuracy document says public GeM bids, and **no document says the
   test used made-up data.** The note that says "made-up data" is not in this repository and was not found. This
   note cannot say which is true, because the test set is outside the repository and was not opened.
   One thing here *is* made up: the small PDFs that the test suite builds for `npm test` (`test/pdfgen.js`:
   "Everything in them is made up"). They were added for the trial build, the back-test does not use them, and they
   are not the 88.8% set.
2. **Who made the answer keys** is written in the history file only. The report of the 88.8% run and the README say
   "independently" and leave out that the labellers were AI (section 4).
3. **The words on the offer card shown to the panel** do not match the documents (section 8).
4. **Several figures have the same name.** "ATC surfaced" appears in the history as 72.3%, 80.2% and 88.8% (first
   runs, clean) and as 98.6%, 94.0% and 90.6% (after tuning, development scores). `README.md` points to
   `docs/accuracy.md` as "the latest back-test report"; that file is a development score (its title says so) and
   shows "139 / 141 = **98.6%**". Only a first-run figure may be described as a result on unseen bids.
5. **"18 / 158" and "11 of 19 misses"** sit in the same history row and are different counts. 18 of 158 is mandatory
   requirements missed. 19 is all requirements not surfaced (the report lists 19). They do not contradict each other,
   but they are easy to mix up.
6. **"one NTPC checklist bid".** The history says 11 of the 19 misses come from one NTPC bid. The report shows 11
   lines under bid 9475991 and does not name the buyer.
7. **The last history row** gives bid-table fields for the 51-bid set as 99.2%. `docs/accuracy.md`, which the README
   calls the latest report, gives "810 / 824 = **98.3%**" for that set. One of the two is not the latest run. Both are
   development scores, so this does not touch the 88.8%.
8. **The order of events cannot be checked here.** That the bids were "downloaded after the rules were written" and
   that the set was "run once before any tuning" rests on the documents alone: all four accuracy documents came into
   this repository in one commit.

## 8. The offer card shown to the panel, against the documents

The card's limits text (in the founder plan) said:

> An AI model reads the PDF. It makes mistakes. In our own test it found 88.8% of the special-terms items, about 89 in 100. It missed about 11 in 100. Our own target is 95 and we have not reached it.

> Our test used clean bid PDFs. We have not measured scanned or poor-quality PDFs.

Against the documents:

- "An AI model reads the PDF", then the figure. The figure is for the fixed rules alone. The AI reader was off.
- "found". The measure counts a requirement as surfaced when it was understood **or** when the page was flagged to
  read. Understood alone is 86.5% in the same report.
- "clean bid PDFs". In the documents "clean" says how the set was used: scored once, before any rule was changed
  from its misses. It says nothing about the quality of the PDFs.
- Left out: that it was 30 bids, that the answer keys were made by AI with no recorded check by a person, and that
  only the bid document was read, not the buyer's attached files.

## 9. What a person must do to settle it

- [ ] Open `~/nivida-corpus/fresh2`. Are there 30 bid PDFs and 30 answer keys? Open several PDFs: are they real bid
      documents, with bid numbers that exist on the portal? This answers "real bids or made-up data".
- [ ] Find the note that says "made-up data, never run on real bids" and read what it is about.
- [ ] Write down who made the answer keys for these 30 bids: which AI model, how many labellers, and what was done
      when they disagreed.
- [ ] Have a person who knows GeM bids check the answer keys of about ten of the 30 bids against the PDFs.
- [ ] Decide one of two things. Either show no figure until the new test on real bid packs is done (the plan's
      accuracy line is meant to be filled from that test), or show the old figure with every point below.

If the old figure is shown at all, the documents support it only with all of these said next to it:

- it is from one test on 30 public GeM bid documents;
- the answer keys were made by AI, and whether a person has checked them (today: no check is recorded);
- only the bid document was read, not the buyer's attached files, and scanned pages were not tested;
- the reader was the fixed rules alone, and the rules have been changed since;
- "found" includes lines that only tell the user to read a page;
- it says nothing about how often a Go or a No-go is wrong;
- the team's own target was not reached.

Settled by: [NAME], on [DATE]. Decision: [NO FIGURE UNTIL THE NEW TEST / OLD FIGURE WITH THE FULL DESCRIPTION].
