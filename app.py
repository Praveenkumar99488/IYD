"""Ramayana Fact Checker - web app.

Serves a website on top of the SBERT matching logic from sbert.py:
a statement is embedded with paraphrase-MiniLM-L6-v2 and compared (cosine
similarity) with every verse translation in All_Kandas.csv.

    similarity >= 0.7        -> True  (strong match, verse returned as source)
    0.4 <= similarity < 0.7  -> False (weak / partial match)
    similarity < 0.4         -> None  (no match)

Run:  python app.py     then open http://127.0.0.1:5000
"""

import io
import os
import re
import time

import numpy as np
import pandas as pd
from flask import Flask, jsonify, render_template, request
from sentence_transformers import SentenceTransformer

from app_urls import source_url

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.environ.get("VERSES_CSV", os.path.join(BASE_DIR, "All_Kandas.csv"))
CACHE_PATH = os.path.splitext(CSV_PATH)[0] + "_embeddings.npz"
MODEL_NAME = "paraphrase-MiniLM-L6-v2"

THRESHOLD_TRUE = 0.7
THRESHOLD_NONE = 0.4
MAX_STATEMENT_CHARS = 1000
MAX_BATCH_ROWS = 500

KANDA_ORDER = ["Bala", "Ayodhya", "Aranya", "Kishkindha", "Sundara", "Yuddha"]

# Sample statements taken from the test set in sbert.py
EXAMPLES = [
    "Rama is the eldest son of King Dasharatha.",
    "Hanuman was the best minister of Sugreeva.",
    "On seeing Hanuman, Sita lost her consciousness for a long time.",
    "Nala constructed a bridge for Rama to cross over to Lanka.",
    "Hanuman was the son of Ravana.",
    "Sita herself built the bridge to Lanka with the help of the monkey army.",
    "Rama's journey to Lanka was undertaken in a hot air balloon.",
]


# Character tags: each opens example statements from the sbert.py test set
CHARACTERS = {
    "Rama": ["Rama is the eldest son of King Dasharatha.", "Rama breaks Shiva's bow to win Sita's hand in marriage.",
             "Rama kills the demoness Tataka in the forest.", "Rama was born in Lanka and later moved to Ayodhya."],
    "Sita": ["Sita was discovered by King Janaka in a furrow during ploughing and was later adopted by him.",
             "Sita accompanied Rama into exile, symbolizing her unwavering loyalty.", "Sita was the biological daughter of Ravana."],
    "Lakshmana": ["Lakshmana, Rama's devoted younger brother, accompanied him into exile.",
                  "Shurpanakha tries to seduce Rama and Lakshmana but is disfigured by Lakshmana.",
                  "Lakshmana refused to accompany Rama into exile and stayed in Ayodhya."],
    "Hanuman": ["Hanuman was the best minister of Sugreeva.", "On seeing Hanuman, Sita lost her consciousness for a long time.",
                "Demoness Simhika tries to capture Hanuman during his flight but is killed by him.", "Hanuman was the son of Ravana."],
    "Bharata": ["Bharata, another brother of Rama, revered him and ruled as regent in his absence.",
                "Bharata declared war on Rama immediately after his exile."],
    "Dasharatha": ["Dasharatha performs a Putrakameshti yajna to beget sons.",
                   "Dasaratha was still alive when Rama returned to Ayodhya after the exile."],
    "Ravana": ["Ravana, the demon king of Lanka, abducted Sita, setting in motion the events of the epic.",
               "Ravana's son Indrajit uses magical weapons in battle.", "Ravana voluntarily returned Sita to Rama out of sudden remorse without any conflict."],
    "Sugriva": ["Sugriva becomes king of Kishkindha with Rama's help.", "Vali is killed by Rama from behind while fighting Sugriva."],
    "Vibhishana": ["Vibhishana, Ravana's brother, defected to Rama's side due to his commitment to righteousness.",
                   "Vibhisana was killed in the war between Rama and Ravana."],
    "Jatayu": ["Jatayu tries to rescue Sita from Ravana and is mortally wounded.",
               "Jatayu survived after fighting Ravana and later guided Rama to Sita."],
    "Nala": ["Nala constructed a bridge for Rama to cross over to Lanka.",
             "The monkey warrior Nala was an architect who helped build the Rama Setu (bridge)."],
    "Kumbhakarna": ["Kumbhakarna sleeps for six months at a time.", "Kumbhakarna was Ravana's father."],
}


# ---------------------------------------------------------------- data + model

def load_verses():
    if not os.path.exists(CSV_PATH):
        raise SystemExit(
            f"Dataset not found: {CSV_PATH}\n"
            "Run `python ramayana_verses.py` first to scrape the verses."
        )
    df = pd.read_csv(CSV_PATH)
    df["English Translation"] = (
        df["English Translation"].astype(str).str.replace(r"\s+", " ", regex=True).str.strip()
    )
    df = df[df["English Translation"].str.len() > 0].reset_index(drop=True)
    return df


def load_embeddings(model, df):
    """Encode every verse once and cache the result next to the CSV."""
    stamp = f"{os.path.getmtime(CSV_PATH)}:{len(df)}:{MODEL_NAME}"
    if os.path.exists(CACHE_PATH):
        cached = np.load(CACHE_PATH, allow_pickle=False)
        if str(cached["stamp"]) == stamp:
            print(f"Loaded cached embeddings for {len(df)} verses.")
            return cached["emb"]
    print(f"Encoding {len(df)} verses (first run only, takes a few minutes)...")
    emb = model.encode(
        df["English Translation"].tolist(),
        batch_size=128,
        show_progress_bar=True,
        convert_to_numpy=True,
        normalize_embeddings=True,  # unit vectors: dot product == cosine similarity
    ).astype(np.float32)
    np.savez(CACHE_PATH, emb=emb, stamp=np.array(stamp))
    return emb


print("Loading model and verses...")
model = SentenceTransformer(MODEL_NAME)
verses = load_verses()
verse_emb = load_embeddings(model, verses)
# verses of a readable length for "Shloka of the day"
_len = verses["English Translation"].str.len()
verse_pool = np.flatnonzero(((_len > 70) & (_len < 260)).values)
kanda_index = {k: np.flatnonzero(verses["Kanda/Book"].values == k) for k in KANDA_ORDER}
print("Ready.")


# --------------------------------------------------------------- matching

def verse_dict(idx, score):
    row = verses.iloc[idx]
    return {
        "url": source_url(str(row["Kanda/Book"]), row["Sarga/Chapter"]),
        "kanda": str(row["Kanda/Book"]),
        "sarga": int(row["Sarga/Chapter"]) if str(row["Sarga/Chapter"]).isdigit() else str(row["Sarga/Chapter"]),
        "shloka": str(row["Shloka/Verse"]),
        "text": str(row["English Translation"]),
        "similarity": round(float(score), 3),
    }


def classify(score, t_true, t_none):
    if score >= t_true:
        return True
    if score >= t_none:
        return False
    return None


def match_many(statements, t_true=THRESHOLD_TRUE, t_none=THRESHOLD_NONE, top_k=3):
    q = model.encode(statements, convert_to_numpy=True, normalize_embeddings=True)
    sims = q @ verse_emb.T  # (n_statements, n_verses)
    out = []
    for i, s in enumerate(statements):
        row = sims[i]
        top = np.argsort(-row)[:top_k]
        best = float(row[top[0]])
        result = classify(best, t_true, t_none)
        out.append({
            "statement": s,
            "result": result,
            "similarity": round(best, 3),
            # mirrors sbert.py: the source verse is reported only for a True match
            "source": verse_dict(top[0], best) if result is True else None,
            "closest": [verse_dict(j, row[j]) for j in top],
        })
    return out


# ------------------------------------------------- "inside SBERT" explanations

HIST_LO, HIST_HI, HIST_STEP = -0.2, 1.0, 0.025
HIST_EDGES = np.round(np.arange(HIST_LO, HIST_HI + HIST_STEP / 2, HIST_STEP), 3)


def vec(v):
    return [round(float(x), 4) for x in v]


def explain(statement, t_true, t_none):
    """Everything the page needs to show how SBERT reached its verdict."""
    t0 = time.perf_counter()
    q = model.encode([statement], convert_to_numpy=True, normalize_embeddings=True)[0]
    sims = verse_emb @ q                                   # cosine with every verse (unit vectors)
    order = np.argsort(-sims)
    best_i = int(order[0])
    best = float(sims[best_i])
    result = classify(best, t_true, t_none)

    # where this statement sits among all verses
    counts, _ = np.histogram(np.clip(sims, HIST_LO, HIST_HI - 1e-9), bins=HIST_EDGES)

    # best verse per kanda
    kanda_best = []
    for k in KANDA_ORDER:
        idx = kanda_index.get(k)
        if idx is None or not len(idx):
            continue
        j = int(idx[np.argmax(sims[idx])])
        kanda_best.append(verse_dict(j, sims[j]))

    # word influence: drop each word, re-encode, see how the match with the best verse changes
    words = re.findall(r"\S+", statement)[:40]
    influence = []
    if len(words) > 1:
        variants = [" ".join(words[:i] + words[i + 1:]) for i in range(len(words))]
        ve = model.encode(variants, convert_to_numpy=True, normalize_embeddings=True)
        drops = best - ve @ verse_emb[best_i]
        influence = [{"word": w, "delta": round(float(d), 4)} for w, d in zip(words, drops)]

    tokens = model.tokenizer.tokenize(statement)
    return {
        "statement": statement,
        "result": result,
        "similarity": round(best, 3),
        "source": verse_dict(best_i, best) if result is True else None,
        "closest": [verse_dict(int(j), sims[j]) for j in order[:5]],
        "tokens": tokens[:120],
        "token_count": len(tokens),
        "dims": int(q.shape[0]),
        "embedding": vec(q),
        "best_embedding": vec(verse_emb[best_i]),
        "histogram": {"edges": HIST_EDGES.tolist(), "counts": counts.tolist()},
        "above": {"true": int((sims >= t_true).sum()), "false": int(((sims >= t_none) & (sims < t_true)).sum()),
                  "none": int((sims < t_none).sum())},
        "kanda_best": kanda_best,
        "influence": influence,
        "total_verses": int(len(sims)),
        "elapsed_ms": round((time.perf_counter() - t0) * 1000),
    }


def read_thresholds(data):
    try:
        t_true = float(data.get("threshold_true", THRESHOLD_TRUE))
        t_none = float(data.get("threshold_none", THRESHOLD_NONE))
    except (TypeError, ValueError):
        raise ValueError("Thresholds must be numbers.")
    if not (0 <= t_none <= t_true <= 1):
        raise ValueError("Thresholds must satisfy 0 <= none-threshold <= true-threshold <= 1.")
    return t_true, t_none


def normalize_truth(value):
    v = str(value).strip().lower()
    if v in ("true", "1", "yes"):
        return True
    if v in ("false", "0", "no"):
        return False
    if v in ("none", "null", ""):
        return None
    return "unknown"


# ----------------------------------------------------------------- web app

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024  # 2 MB uploads


@app.get("/")
def index():
    counts = verses["Kanda/Book"].value_counts().to_dict()
    kandas = [(k, counts.get(k, 0)) for k in KANDA_ORDER if k in counts]
    return render_template(
        "index.html",
        total=len(verses),
        kandas=kandas,
        examples=EXAMPLES,
        t_true=THRESHOLD_TRUE,
        t_none=THRESHOLD_NONE,
        model_name=MODEL_NAME,
        characters=CHARACTERS,
        dims=int(verse_emb.shape[1]),
    )


@app.get("/api/verse-of-day")
def api_verse_of_day():
    """A verse for today (same for everyone on a given date); ?n=1,2,... gives the next ones."""
    import datetime
    try:
        n = max(0, min(int(request.args.get("n", 0)), 10_000))
    except ValueError:
        n = 0
    day = datetime.date.today().toordinal()
    pool = verse_pool
    j = int(pool[(day * 7919 + n * 104729) % len(pool)])
    return jsonify({**verse_dict(j, 1.0), "date": datetime.date.today().isoformat(), "n": n})


@app.post("/api/verify")
def api_verify():
    data = request.get_json(silent=True) or {}
    statement = str(data.get("statement", "")).strip()
    if not statement:
        return jsonify(error="Please enter a statement."), 400
    if len(statement) > MAX_STATEMENT_CHARS:
        return jsonify(error=f"Statement is too long (max {MAX_STATEMENT_CHARS} characters)."), 400
    try:
        t_true, t_none = read_thresholds(data)
    except ValueError as e:
        return jsonify(error=str(e)), 400
    return jsonify(explain(statement, t_true, t_none))


@app.post("/api/compare")
def api_compare():
    data = request.get_json(silent=True) or {}
    a, b = str(data.get("a", "")).strip(), str(data.get("b", "")).strip()
    if not a or not b:
        return jsonify(error="Enter both sentences."), 400
    if max(len(a), len(b)) > MAX_STATEMENT_CHARS:
        return jsonify(error=f"Sentences are limited to {MAX_STATEMENT_CHARS} characters."), 400
    ea, eb = model.encode([a, b], convert_to_numpy=True, normalize_embeddings=True)
    return jsonify(
        similarity=round(float(ea @ eb), 4),
        tokens_a=model.tokenizer.tokenize(a)[:120],
        tokens_b=model.tokenizer.tokenize(b)[:120],
        embedding_a=vec(ea),
        embedding_b=vec(eb),
        dims=int(ea.shape[0]),
    )


@app.post("/api/verify-batch")
def api_verify_batch():
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify(error="Please choose a CSV file."), 400
    try:
        df = pd.read_csv(io.BytesIO(file.read()))
    except Exception:
        return jsonify(error="Could not read that file as CSV."), 400

    cols = {c.lower().strip(): c for c in df.columns}
    stmt_col = cols.get("statement")
    truth_col = cols.get("truth_value") or cols.get("truth")
    if not stmt_col:
        return jsonify(error="CSV needs a 'statement' column (optional: 'truth_value')."), 400

    df = df[df[stmt_col].notna()].head(MAX_BATCH_ROWS)
    statements = [str(s).strip()[:MAX_STATEMENT_CHARS] for s in df[stmt_col]]
    if not statements:
        return jsonify(error="No statements found in the file."), 400
    try:
        t_true, t_none = read_thresholds(request.form)
    except ValueError as e:
        return jsonify(error=str(e)), 400

    results = match_many(statements, t_true, t_none, top_k=1)
    labelled = correct = 0
    for r, (_, row) in zip(results, df.iterrows()):
        r["source"] = r.pop("closest")[0]   # always send the closest verse; the page re-applies thresholds live
        if truth_col:
            expected = normalize_truth(row[truth_col]) if pd.notna(row[truth_col]) else "unknown"
            r["expected"] = expected
            if expected != "unknown":
                labelled += 1
                correct += int(expected == r["result"])

    summary = {
        "total": len(results),
        "true": sum(r["result"] is True for r in results),
        "false": sum(r["result"] is False for r in results),
        "none": sum(r["result"] is None for r in results),
        "labelled": labelled,
        "accuracy": round(correct / labelled, 3) if labelled else None,
    }
    return jsonify(summary=summary, results=results)


@app.errorhandler(413)
def too_large(_):
    return jsonify(error="File is too large (max 2 MB)."), 413


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="127.0.0.1", port=port, debug=False)
