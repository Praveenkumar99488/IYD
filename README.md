# Ramayana Fact Checker

A website that checks statements about the Valmiki Ramayana against the text itself.
Each statement is compared by meaning (SBERT `paraphrase-MiniLM-L6-v2`, cosine similarity)
with every translated verse. The closest verse decides the label:

| Best similarity | Label | Meaning |
|---|---|---|
| ≥ 0.7 | **True** | strong match; the source verse is shown |
| 0.4 – 0.7 | **False** | weak or partial match |
| < 0.4 | **None** | no match |

You can change both thresholds on the page.

## Run it

```bash
pip install -r requirements.txt

# 1. build the dataset once (scrapes valmikiramayan.net, ~35 min) -> All_Kandas.csv
python ramayana_verses.py
#    or a few kandas at a time, then merge:
#    python ramayana_verses.py Bala Sundara  ...  python ramayana_verses.py --merge

# 2. start the website
python app.py
```

Open http://127.0.0.1:5000.

On the first start the app encodes every verse and saves the result to `verse_embeddings.npz`.
Later starts load that file and take a few seconds. The cache rebuilds itself if `All_Kandas.csv` changes.

## Features

- **Fact check**: the prediction (True / False / None), the cosine score on a threshold gauge, the closest verse (Kanda · Sarga · Shloka) and the next 4 closest.
  It also gives the verse's rank, its lead over the next verse, and a link to the original sarga on valmikiramayan.net.
  A link such as `/?q=Hanuman was the son of Ravana` runs the check directly, and recent checks are kept in your browser.
- **Inside SBERT**: shows how each prediction was made, using live values from the model:
  1. WordPiece tokens
  2. the 384-dimensional embedding of the statement and of the best verse, plus their cell-by-cell agreement
  3. the spread of similarity scores across all 18k verses
  4. the top-5 scores against the thresholds
  It also shows which words drive the match (leave-one-word-out) and the best verse in each Kanda.
- **Live thresholds**: moving the sliders updates every prediction, chart and batch result at once.
- **Similarity lab**: compare any two sentences. The presets show a paraphrase, negation, swapped roles and an unrelated pair.
- **Batch evaluation**: upload a CSV with a `statement` column and an optional `truth_value` column (True/False/None).
  You get accuracy, a confusion matrix, a score strip, an All / Correct / Wrong filter and a CSV download.
  `sample_statements.csv` holds the 20 labelled test statements from `sbert.py`.
- **How SBERT works**: an explainer page covering the model, cosine similarity, the decision rule and its limits.
- Dark mode, keyboard shortcut (Ctrl+Enter), and a table view for each chart.

## Dataset

`All_Kandas.csv` has one row per verse block, with these columns: `Kanda/Book`, `Sarga/Chapter`, `Shloka/Verse`, `English Translation`.
When a block covers several verses or half-verses, `Shloka/Verse` lists them all, e.g. `18b,19` or `8,9,10,11`.
The scraper takes the number from the first of these that the site provides:
the `[1-18-18b, 19]` reference at the end of the translation, the number before the word-by-word meaning,
the Devanagari reference in the Sanskrit verse, or the verse's anchor on the page.
Translator commentary between verses is left out.

## API

```
POST /api/verify        {"statement": "...", "threshold_true": 0.7, "threshold_none": 0.4}   (+ tokens, embeddings, histogram, word influence)
POST /api/compare       {"a": "...", "b": "..."}   -> cosine similarity, tokens, embeddings
POST /api/verify-batch  multipart form: file=<csv>, threshold_true, threshold_none
```

## Tests

With the website running (`python app.py`), run from this folder:

```bash
python -m unittest discover -s tests -v
```

The 41 tests in `tests/test_site.py` cover five areas:
- **Scraper parsing:** verse-number sources, site typos, commentary skipping and order repair.
- **Dataset:** all 534 sargas present, number format, numbers in order, no references left in the text.
- **Prediction logic:** checked against an independent SBERT computation done the same way as `sbert.py`.
- **API:** every endpoint, including bad input.
- **Browser UI:** every view, live thresholds, batch evaluation, escaping of HTML input, dark mode and the mobile layout.

The browser tests need Playwright's Chromium (`python -m playwright install chromium`) and are skipped without it.

## Files

| File | Purpose |
|---|---|
| `app.py` | Flask server and matching logic |
| `app_urls.py` | links from a verse to its page on valmikiramayan.net |
| `tests/test_site.py` | end-to-end test suite |
| `templates/index.html`, `static/` | front end |
| `ramayana_verses.py` | scraper that builds `All_Kandas.csv` |
| `sbert.py`, `none,_true.py` | original Colab experiments |

Note: a high similarity means a verse says something close in meaning to the statement.
It does not prove the statement is correct, so read the verse shown.
