"""End-to-end tests for the Ramayana Fact Checker.

Start the website first (python app.py), then from the IYD folder run:

    python -m unittest discover -s tests -v

Set SITE_URL to test another address (default http://127.0.0.1:5000).
UI tests need Playwright's Chromium (python -m playwright install chromium) and are skipped without it.
"""

import io
import json
import os
import re
import sys
import unittest
import urllib.error
import urllib.request

import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
BASE = os.environ.get("SITE_URL", "http://127.0.0.1:5000")
CSV = os.path.join(ROOT, "All_Kandas.csv")
SAMPLE = os.path.join(ROOT, "sample_statements.csv")
NUMBER_FORMAT = r"^\d+[a-z]?(?:,(?:\d+[a-z]?|[a-z]))*$"


# ------------------------------------------------------------------ helpers

def http(method, path, body=None, headers=None, timeout=120):
    req = urllib.request.Request(BASE + path, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def post_json(path, payload):
    status, raw = http("POST", path, json.dumps(payload).encode(), {"Content-Type": "application/json"})
    return status, json.loads(raw)


def post_csv(path, content, filename="test.csv", fields=None):
    boundary = "----testboundary7f3a"
    parts = []
    for k, v in (fields or {}).items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
                 f"Content-Type: text/csv\r\n\r\n".encode() + content + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    status, raw = http("POST", path, b"".join(parts), {"Content-Type": f"multipart/form-data; boundary={boundary}"})
    return status, json.loads(raw)


def server_up():
    try:
        return http("GET", "/", timeout=5)[0] == 200
    except Exception:
        return False


# ------------------------------------------------------------------ 1. scraper parsing rules (no network)

class TestScraperParsing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import ramayana_verses as rv
        cls.rv = rv

    def strip_refs(self, text):
        rv, num, first = self.rv, None, True
        while (m := rv.TAT_REF.search(text)):
            if first and rv.VALID_NUMBER.match(rv.clean_number(m.group(1))):
                num = rv.clean_number(m.group(1))
            first = False
            text = text[:m.start()].rstrip()
        return num, text

    def test_clean_number(self):
        c = self.rv.clean_number
        cases = {"18b, 19": "18b,19", "7b-8": "7b,8", "12-15": "12,13,14,15", "8, 9, 10, 11": "8,9,10,11",
                 "33b. 34": "33b,34", "9 b, 10a": "9b,10a", "58b, c": "58b,c", "3": "3"}
        for raw, want in cases.items():
            self.assertEqual(c(raw), want, raw)

    def test_reference_typos_on_the_site(self):
        cases = [
            ("fine. [1-18-18b, 19]", "18b,19"),
            ("Sagara. [1-38-13]]", "13"),            # doubled bracket
            ("others... [3-5-22, 23", "22,23"),      # missing bracket
            ("Prajapati. [3-14-9] [3-14-7]", "7"),   # two refs: the last is right
            ("Sugreeva. [4-12-40] n", "40"),         # stray letter after
            ("it. [1-53-14b 15a]", "14b,15a"),       # space separator
            ("wife... [4-5-2b, 26a5]", None),        # garbled: stripped, not trusted
            ("words. [3-47-b, 14a]", None),          # no leading number: not trusted
        ]
        for text, want in cases:
            num, rest = self.strip_refs(text)
            self.assertEqual(num, want, text)
            self.assertNotRegex(rest, r"\[\d+-\d+-", text)

    def test_reference_in_mid_sentence_is_kept(self):
        num, rest = self.strip_refs("see verse [1-2-3] for more about this matter")
        self.assertIsNone(num)
        self.assertIn("[1-2-3]", rest)

    def test_parse_blocks_and_skip_commentary(self):
        html = """<p class="txt">intro</p>
        <p class="verloc"><a name="Verse1">Verse Locator</a></p><p class="SanSloka">॥ १-१-१ ॥</p>
        <p class="pratipada">1. a = b</p><p class="tat">First verse. [1-1-1]</p>
        <p class="verloc"><a name="Verse2">Verse Locator</a></p><p class="SanSloka">x</p>
        <p class="pratipada">2. x</p><p class="pratipada">more gloss</p><p class="tat">Second, part one</p><p class="tat">part two.</p>
        <p class="verloc"><a name="Verse3">Verse Locator</a></p><p class="SanSloka">॥ १-१-३ ॥</p>
        <p class="pratipada">. gloss without number</p><p class="tat">Third, numbered only in Sanskrit.</p>
        <p class="verloc">.</p><p class="tat">A translator's note, not a verse.</p>
        <p class="verloc"><a name="Verse4">Verse Locator</a></p><p class="tat">Fourth, numbered only by anchor.</p>"""
        got = self.rv.parse_sarga_html(html)
        self.assertEqual(got, [("1", "First verse."), ("2", "Second, part one part two."),
                               ("3", "Third, numbered only in Sanskrit."), ("4", "Fourth, numbered only by anchor.")])

    def test_commentary_quoting_verses_is_skipped(self):
        html = """<p class="verloc"><a name="Verse1">Verse Locator</a></p><p class="pratipada">1. a</p><p class="tat">Verse. [1-1-1]</p>
        <p class="verloc">.</p><p class="SanSloka">॥ १-१-२४ ॥ ॥ १-१-१२ ॥</p><p class="tat">An essay quoting verses 24 and 12.</p>"""
        self.assertEqual(self.rv.parse_sarga_html(html), [("1", "Verse.")])

    def test_out_of_order_typos_use_the_anchor(self):
        fix = self.rv.fix_out_of_order
        rows = lambda pairs: [[n, "t", a] for n, a in pairs]
        nums = lambda out: [n for n, _ in out]
        self.assertEqual(nums(fix(rows([("13", "13"), ("4", "14"), ("15", "15")]))), ["13", "14", "15"])       # dropped digit
        self.assertEqual(nums(fix(rows([("52", "52"), ("58", "53"), ("55", "55")]))), ["52", "53", "55"])      # jump ahead
        self.assertEqual(nums(fix(rows([("19b,20a", "19"), ("2b,21", "20"), ("22", "22")]))), ["19b,20a", "20b,21", "22"])
        self.assertEqual(nums(fix(rows([("1", "1"), ("2", "5"), ("3", "3")]))), ["1", "2", "3"])              # in order: anchor ignored
        self.assertEqual(nums(fix(rows([("13", "13"), ("4", "2"), ("15", "15")]))), ["13", "4", "15"])        # anchor doesn't fit: unchanged


# ------------------------------------------------------------------ 2. dataset

class TestDataset(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.path.exists(CSV):
            raise unittest.SkipTest("All_Kandas.csv not built")
        cls.df = pd.read_csv(CSV, dtype=str)

    def test_columns(self):
        self.assertEqual(list(self.df.columns), ["Kanda/Book", "Sarga/Chapter", "Shloka/Verse", "English Translation"])

    def test_every_sarga_present(self):
        expected = {"Bala": 77, "Ayodhya": 119, "Aranya": 75, "Kishkindha": 67, "Sundara": 68, "Yuddha": 128}
        got = self.df.groupby("Kanda/Book")["Sarga/Chapter"].nunique().to_dict()
        self.assertEqual(got, expected)
        for k, n in expected.items():
            sargas = set(self.df.loc[self.df["Kanda/Book"] == k, "Sarga/Chapter"].astype(int))
            self.assertEqual(sargas, set(range(1, n + 1)), k)

    def test_no_missing_values(self):
        self.assertEqual(int(self.df.isna().sum().sum()), 0)

    def test_shloka_number_format(self):
        bad = self.df[~self.df["Shloka/Verse"].str.match(NUMBER_FORMAT)]
        self.assertEqual(len(bad), 0, bad.head().to_string())

    def test_no_references_left_in_text(self):
        self.assertEqual(int(self.df["English Translation"].str.contains(r"\[\d+-\d+-", regex=True).sum()), 0)

    def test_previously_wrong_number_is_fixed(self):
        row = self.df[self.df["English Translation"].str.contains("eldest one Rama is like a flagstaff", regex=False)]
        self.assertEqual(row["Shloka/Verse"].tolist(), ["24b,25a"])

    def test_verse_numbers_never_go_backwards(self):
        first = self.df["Shloka/Verse"].str.extract(r"^(\d+)")[0].astype(int)
        bad = []
        for (k, s), g in self.df.groupby(["Kanda/Book", "Sarga/Chapter"], sort=False):
            idx = list(g.index)
            bad += [(k, s, self.df.at[a, "Shloka/Verse"], self.df.at[b, "Shloka/Verse"])
                    for a, b in zip(idx, idx[1:]) if first[b] < first[a]]
        self.assertEqual(bad, [])

    def test_size(self):
        self.assertGreater(len(self.df), 18000)


# ------------------------------------------------------------------ 3. API

@unittest.skipUnless(server_up(), f"website not running at {BASE}")
class TestAPI(unittest.TestCase):
    TRUE_STMT = "Rama is the eldest son of King Dasharatha."

    def test_home_page(self):
        status, raw = http("GET", "/")
        self.assertEqual(status, 200)
        html = raw.decode()
        self.assertIn("Ramayana", html)
        n = len(pd.read_csv(CSV)) if os.path.exists(CSV) else None
        if n:
            self.assertIn(f"{n:,}", html)

    def test_static_assets(self):
        for path in ["/static/style.css", "/static/app.js", "/static/sample_statements.csv"]:
            self.assertEqual(http("GET", path)[0], 200, path)

    def test_verify_true_statement(self):
        status, d = post_json("/api/verify", {"statement": self.TRUE_STMT})
        self.assertEqual(status, 200)
        self.assertIs(d["result"], True)
        self.assertGreaterEqual(d["similarity"], 0.7)
        self.assertEqual(d["source"]["kanda"], d["closest"][0]["kanda"])
        self.assertTrue(d["source"]["url"].startswith("https://www.valmikiramayan.net/utf8/"))

    def test_verify_response_shape(self):
        _, d = post_json("/api/verify", {"statement": self.TRUE_STMT})
        self.assertEqual(d["dims"], 384)
        self.assertEqual(len(d["embedding"]), 384)
        self.assertEqual(len(d["best_embedding"]), 384)
        self.assertEqual(sum(d["histogram"]["counts"]), d["total_verses"])
        self.assertEqual(len(d["histogram"]["edges"]), len(d["histogram"]["counts"]) + 1)
        self.assertEqual(sum(d["above"].values()), d["total_verses"])
        self.assertEqual(len(d["kanda_best"]), 6)
        self.assertEqual(len(d["closest"]), 5)
        sims = [v["similarity"] for v in d["closest"]]
        self.assertEqual(sims, sorted(sims, reverse=True))
        self.assertEqual(max(v["similarity"] for v in d["kanda_best"]), d["similarity"])
        self.assertEqual([w["word"] for w in d["influence"]], self.TRUE_STMT.split())
        self.assertIn("##arat", d["tokens"])

    def test_embeddings_are_unit_vectors_and_dot_equals_score(self):
        _, d = post_json("/api/verify", {"statement": self.TRUE_STMT})
        a, b = np.array(d["embedding"]), np.array(d["best_embedding"])
        self.assertAlmostEqual(float(np.linalg.norm(a)), 1.0, places=2)
        self.assertAlmostEqual(float(a @ b), d["similarity"], places=2)

    def test_matches_independent_sbert_computation(self):
        """Recompute the best match locally with sentence-transformers, as sbert.py does."""
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError:
            self.skipTest("sentence-transformers not installed")
        cache = os.path.splitext(CSV)[0] + "_embeddings.npz"
        if not os.path.exists(cache):
            self.skipTest("embedding cache not built")
        emb = np.load(cache)["emb"]
        model = SentenceTransformer("paraphrase-MiniLM-L6-v2")
        for stmt in [self.TRUE_STMT, "Hanuman was the son of Ravana.", "The stock market fell sharply today."]:
            q = model.encode(stmt)
            sims = emb @ q / (np.linalg.norm(emb, axis=1) * np.linalg.norm(q))   # plain cosine, like sbert.py
            _, d = post_json("/api/verify", {"statement": stmt})
            self.assertAlmostEqual(float(sims.max()), d["similarity"], places=3, msg=stmt)
            want = True if sims.max() >= 0.7 else (False if sims.max() >= 0.4 else None)
            self.assertIs(d["result"], want, stmt)

    def test_thresholds_change_verdict(self):
        _, d = post_json("/api/verify", {"statement": self.TRUE_STMT, "threshold_true": 0.9, "threshold_none": 0.4})
        self.assertIs(d["result"], False)
        self.assertIsNone(d["source"])
        _, d = post_json("/api/verify", {"statement": self.TRUE_STMT, "threshold_true": 0.95, "threshold_none": 0.9})
        self.assertIsNone(d["result"])

    def test_unrelated_statement_scores_low(self):
        _, d = post_json("/api/verify", {"statement": "The stock market fell sharply today."})
        self.assertLess(d["similarity"], 0.5)
        self.assertIsNot(d["result"], True)

    def test_verify_bad_input(self):
        for payload, why in [({"statement": ""}, "empty"), ({"statement": "   "}, "blank"), ({}, "missing"),
                             ({"statement": "x" * 1001}, "too long"),
                             ({"statement": "Rama", "threshold_true": 0.3, "threshold_none": 0.5}, "none > true"),
                             ({"statement": "Rama", "threshold_true": "abc"}, "not a number"),
                             ({"statement": "Rama", "threshold_true": 1.5}, "out of range")]:
            status, d = post_json("/api/verify", payload)
            self.assertEqual(status, 400, why)
            self.assertIn("error", d, why)
        status, _ = http("POST", "/api/verify", b"not json", {"Content-Type": "application/json"})
        self.assertEqual(status, 400)

    def test_verse_of_day(self):
        status, raw = http("GET", "/api/verse-of-day")
        self.assertEqual(status, 200)
        v = json.loads(raw)
        self.assertTrue(v["text"] and v["kanda"] and v["url"])
        self.assertEqual(json.loads(http("GET", "/api/verse-of-day")[1])["text"], v["text"])      # same all day
        self.assertNotEqual(json.loads(http("GET", "/api/verse-of-day?n=1")[1])["text"], v["text"])
        self.assertEqual(http("GET", "/api/verse-of-day?n=abc")[0], 200)                            # bad n falls back

    def test_compare(self):
        status, d = post_json("/api/compare", {"a": "Hanuman leapt across the ocean to Lanka.", "b": "Hanuman leapt across the ocean to Lanka."})
        self.assertEqual(status, 200)
        self.assertAlmostEqual(d["similarity"], 1.0, places=3)
        _, para = post_json("/api/compare", {"a": "Hanuman leapt across the ocean to Lanka.", "b": "Hanuman jumped over the sea to reach Lanka."})
        _, unrel = post_json("/api/compare", {"a": "Hanuman leapt across the ocean to Lanka.", "b": "The stock market fell sharply today."})
        self.assertGreater(para["similarity"], 0.7)
        self.assertLess(unrel["similarity"], 0.3)
        self.assertEqual(len(para["embedding_a"]), 384)
        self.assertEqual(post_json("/api/compare", {"a": "only one"})[0], 400)

    def test_batch_sample(self):
        with open(SAMPLE, "rb") as f:
            status, d = post_csv("/api/verify-batch", f.read(), "sample_statements.csv")
        self.assertEqual(status, 200)
        s = d["summary"]
        self.assertEqual((s["total"], s["labelled"]), (20, 20))
        self.assertEqual(s["true"] + s["false"] + s["none"], 20)
        correct = sum(r["expected"] == r["result"] for r in d["results"])
        self.assertAlmostEqual(s["accuracy"], correct / 20, places=3)
        self.assertTrue(all(r["source"] and r["source"]["url"] for r in d["results"]))

    def test_batch_variants(self):
        # column names are case-insensitive; blank truth is unlabelled; "truth" also accepted
        csv = b"Statement,Truth\nRama is the eldest son of King Dasharatha.,TRUE\nHanuman was the son of Ravana.,\n"
        status, d = post_csv("/api/verify-batch", csv)
        self.assertEqual(status, 200)
        self.assertEqual(d["summary"]["labelled"], 1)
        self.assertEqual(d["results"][1]["expected"], "unknown")
        # no truth column at all
        status, d = post_csv("/api/verify-batch", b"statement\nRama killed Ravana.\n")
        self.assertEqual(status, 200)
        self.assertIsNone(d["summary"]["accuracy"])
        # capped at 500 rows
        big = "statement\n" + "\n".join(f"Rama went to the forest {i}." for i in range(520))
        status, d = post_csv("/api/verify-batch", big.encode())
        self.assertEqual(d["summary"]["total"], 500)

    def test_batch_bad_input(self):
        self.assertEqual(post_csv("/api/verify-batch", b"text,label\nhello,True\n")[0], 400)      # no statement column
        self.assertEqual(post_csv("/api/verify-batch", b"statement\n")[0], 400)                    # no rows
        self.assertEqual(post_csv("/api/verify-batch", b"\x00\x01\x02\xff")[0], 400)               # not CSV
        self.assertEqual(post_csv("/api/verify-batch", b"statement\nx\n", fields={"threshold_true": "2"})[0], 400)
        status, _ = http("POST", "/api/verify-batch", b"", {"Content-Type": "multipart/form-data; boundary=x"})
        self.assertEqual(status, 400)

    def test_source_url_scheme(self):
        import app_urls
        self.assertEqual(app_urls.source_url("Bala", 25), "https://www.valmikiramayan.net/utf8/baala/sarga25/bala_5F25_frame.htm")
        self.assertEqual(app_urls.source_url("Kishkindha", 5), "https://www.valmikiramayan.net/utf8/kish/sarga5/kishkindha_5_frame.htm")
        self.assertIsNone(app_urls.source_url("Unknown", 1))

    def test_source_link_opens(self):
        _, d = post_json("/api/verify", {"statement": self.TRUE_STMT})
        try:
            with urllib.request.urlopen(d["source"]["url"], timeout=20) as r:
                self.assertEqual(r.status, 200)
        except urllib.error.URLError as e:
            self.skipTest(f"valmikiramayan.net not reachable: {e}")


# ------------------------------------------------------------------ 4. browser UI

def _playwright():
    try:
        from playwright.sync_api import sync_playwright
        p = sync_playwright().start()
        b = p.chromium.launch()
        return p, b
    except Exception:
        return None, None


@unittest.skipUnless(server_up(), f"website not running at {BASE}")
class TestUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw, cls.browser = _playwright()
        if not cls.browser:
            raise unittest.SkipTest("Playwright Chromium not available")

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def page(self, width=1280, height=900, path="/"):
        ctx = self.browser.new_context(viewport={"width": width, "height": height})
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
        pg = ctx.new_page()
        pg.errors = []
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and pg.errors.append(m.text))
        pg.goto(BASE + path)
        self.addCleanup(ctx.close)
        return pg

    def wait_result(self, pg):
        pg.wait_for_selector("#results:not(.hidden) #hist svg", timeout=60000)

    def test_check_flow(self):
        pg = self.page()
        self.assertTrue(pg.is_visible("#empty-state"))
        pg.fill("#statement", "Rama is the eldest son of King Dasharatha.")
        pg.click("#check-btn")
        self.wait_result(pg)
        self.assertEqual(pg.text_content("#v-label"), "True")
        self.assertIn("is-true", pg.get_attribute("#verdict-card", "class"))
        pg.wait_for_function("document.querySelector('#v-score').textContent === '0.773'", timeout=5000)  # score counts up
        self.assertIn("Kishkindha", pg.text_content("#evidence"))
        self.assertEqual(pg.locator("#near li").count(), 4)
        self.assertGreater(pg.locator("#tokens .tok").count(), 5)
        self.assertEqual(pg.locator("#fp-check .fp-row").count(), 3)
        self.assertEqual(pg.locator("#fp-check svg").first.locator("rect").count(), 384)
        self.assertEqual(pg.locator("#kanda-chart g[data-tip]").count(), 6)
        self.assertEqual(pg.locator("#influence .word").count(), 8)
        self.assertEqual(pg.locator(".ibars .ibar:not(.axis)").count(), 8)
        self.assertTrue(pg.is_hidden("#empty-state"))
        self.assertIn("?q=", pg.url)
        self.assertEqual(pg.errors, [])

    def test_example_chip_and_keyboard(self):
        pg = self.page()
        pg.click("#view-check .examples .chip >> nth=4")          # "Hanuman was the son of Ravana."
        self.wait_result(pg)
        self.assertEqual(pg.text_content("#v-label"), "False")
        pg.fill("#statement", "The stock market fell sharply today.")
        pg.press("#statement", "Control+Enter")
        pg.wait_for_function("document.querySelector('#v-asked').textContent.includes('stock market')", timeout=60000)
        self.assertIn(pg.text_content("#v-label"), ["False", "None"])
        self.assertEqual(pg.errors, [])

    def test_empty_submit_shows_error(self):
        pg = self.page()
        pg.click("#check-btn")
        self.assertIn("Please write a statement", pg.text_content("#check-status"))
        self.assertTrue(pg.is_hidden("#results"))

    def test_live_thresholds(self):
        pg = self.page(path="/?q=Rama%20is%20the%20eldest%20son%20of%20King%20Dasharatha.")
        self.wait_result(pg)
        pg.click(".thresholds summary")
        pg.fill("#t-true", "0.8")
        self.assertEqual(pg.text_content("#v-label"), "False")
        self.assertEqual(pg.text_content("#tt-out"), "0.80")
        pg.fill("#t-none", "0.9")                       # pushing None above True drags True up too
        self.assertEqual(pg.input_value("#t-true"), "0.9")
        self.assertEqual(pg.text_content("#v-label"), "None")
        pg.click("#reset-t")
        self.assertEqual(pg.text_content("#v-label"), "True")
        self.assertEqual(pg.errors, [])

    def test_share_link_copy_and_recent(self):
        pg = self.page(path="/?q=Hanuman%20was%20the%20best%20minister%20of%20Sugreeva.")
        self.wait_result(pg)
        self.assertIn("Hanuman was the best minister", pg.text_content("#v-asked"))
        pg.click("#copy-link")
        self.assertIn("?q=Hanuman", pg.evaluate("navigator.clipboard.readText()"))
        self.assertTrue(pg.is_visible(".toast"))
        self.assertIn("Hanuman was the best minister", pg.text_content("#recent-list"))
        pg.click("#again")
        self.assertEqual(pg.input_value("#statement"), "")
        self.assertEqual(pg.errors, [])

    def test_html_is_escaped(self):
        evil = '<img src=x onerror="window.__pwned=1">Rama <b>bold</b>'
        pg = self.page()
        pg.fill("#statement", evil)
        pg.click("#check-btn")
        self.wait_result(pg)
        self.assertIsNone(pg.evaluate("window.__pwned"))
        self.assertIn("<img", pg.text_content("#v-asked"))
        self.assertEqual(pg.locator("#v-asked img, #influence img, #recent-list img").count(), 0)

    def test_tooltips(self):
        pg = self.page(path="/?q=Rama%20is%20the%20eldest%20son%20of%20King%20Dasharatha.")
        self.wait_result(pg)
        pg.wait_for_timeout(1200)                                  # let the smooth scroll to the results finish
        target = pg.locator("#kanda-chart g[data-tip] >> nth=3")
        target.scroll_into_view_if_needed()
        box = target.bounding_box()
        pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        pg.mouse.move(box["x"] + box["width"] / 2 + 2, box["y"] + box["height"] / 2)
        self.assertTrue(pg.is_visible("#tip"))
        self.assertIn("Kishkindha", pg.text_content("#tip"))
        fp = pg.locator("#fp-check svg >> nth=0")
        fp.scroll_into_view_if_needed()
        box = fp.bounding_box()
        pg.mouse.move(box["x"] + 50, box["y"] + 5)
        pg.mouse.move(box["x"] + 52, box["y"] + 5)
        self.assertIn("Dimension", pg.text_content("#tip"))

    def test_similarity_lab(self):
        pg = self.page()
        pg.click(".nav-btn[data-view=lab]")
        self.assertTrue(pg.is_visible("#view-lab"))
        self.assertTrue(pg.is_hidden("#view-check"))
        pg.click("#presets .chip >> nth=1")               # Negation
        pg.wait_for_selector("#fp-lab .fp-row", timeout=30000)
        self.assertEqual(pg.text_content(".lab-score .big"), "0.668")
        self.assertEqual(pg.locator("#fp-lab .fp-row").count(), 3)
        pg.fill("#lab-b", "")
        pg.click("#lab-btn")
        self.assertIn("Enter both sentences", pg.text_content("#lab-result"))
        self.assertEqual(pg.errors, [])

    def test_batch(self):
        pg = self.page()
        pg.click(".nav-btn[data-view=batch]")
        pg.click("#batch-btn")
        self.assertIn("Choose a CSV", pg.text_content("#batch-result"))
        pg.set_input_files("#batch-file", SAMPLE)
        self.assertIn("sample_statements.csv", pg.text_content("#drop-text"))
        pg.click("#batch-btn")
        pg.wait_for_selector(".confusion", timeout=60000)
        self.assertIn("80.0%", pg.text_content(".hero-stat"))
        cells = [int(t) for t in pg.locator(".confusion td").all_text_contents()]
        self.assertEqual(sum(cells), 20)
        self.assertEqual(pg.locator("#batch-result .table-wrap tbody tr").count(), 20)
        pg.click("#seg button[data-f=wrong]")
        wrong = 20 - (cells[0] + cells[4] + cells[8])
        self.assertEqual(pg.locator("#batch-result .table-wrap tbody tr").count(), wrong)
        with pg.expect_download() as dl:
            pg.click("#dl-csv")
        with open(dl.value.path(), encoding="utf-8-sig") as f:
            text = f.read()
        self.assertTrue(text.startswith("statement,expected,predicted"))
        # linked slider re-scores live
        slider = pg.locator("#batch-result [data-link=t-true]")
        slider.fill("0.6")
        slider.dispatch_event("change")
        self.assertNotIn("80.0%", pg.text_content(".hero-stat"))
        self.assertEqual(pg.errors, [])

    def test_devotional_elements(self):
        pg = self.page()
        self.assertIn("श्री राम जय राम", pg.text_content(".mantra"))
        pg.wait_for_function("document.querySelector('#sotd-text').textContent.length > 20", timeout=30000)
        first = pg.text_content("#sotd-text")
        pg.click("#sotd-next")
        pg.wait_for_function(f"document.querySelector('#sotd-text').textContent !== {json.dumps(first)}", timeout=30000)
        self.assertIn("valmikiramayan.net", pg.get_attribute("#sotd-src", "href"))
        self.assertIn("Aranya Kanda 37.13", pg.text_content(".footer-dev"))
        self.assertEqual(pg.errors, [])

    def test_japa_bell_and_animations(self):
        pg = self.page()
        self.assertEqual(pg.locator("#mala circle[data-i]").count(), 108)
        self.assertGreater(pg.locator("#toran circle").count(), 20)            # marigold garland drawn
        self.assertEqual(pg.locator(".mantra-track [lang=sa]").count(), 12)   # marquee is duplicated for a seamless loop
        pg.wait_for_selector("#darshan.gone", state="attached", timeout=5000)  # intro curtains get out of the way
        for _ in range(3):
            pg.click("#japa-btn")
        self.assertEqual(pg.text_content("#japa-count"), "3 / 108")
        self.assertEqual(pg.locator("#mala circle.lit").count(), 3)
        pg.reload()                                                            # count kept in this browser
        self.assertEqual(pg.text_content("#japa-count"), "3 / 108")
        pg.evaluate("localStorage.setItem('japaN', '107')"); pg.reload()
        pg.click("#japa-btn")                                                  # 108th bead completes a mala
        self.assertEqual(pg.text_content("#japa-malas"), "1")
        self.assertEqual(pg.text_content("#japa-count"), "0 / 108")
        self.assertIn("show", pg.get_attribute("#jai", "class"))
        pg.click("#japa-reset")
        self.assertEqual(pg.text_content("#japa-malas"), "0")
        pg.click("#bell-btn")
        self.assertIn("ring", pg.get_attribute("#bell-btn", "class"))
        self.assertEqual(pg.errors, [])

    def test_character_tags(self):
        pg = self.page()
        self.assertEqual(pg.locator(".tag-kanda").count(), 6)
        pg.click(".tag-char[data-char=Hanuman]")
        self.assertTrue(pg.is_visible("#char-panel"))
        self.assertIn("Hanuman", pg.text_content("#char-panel h3"))
        self.assertGreaterEqual(pg.locator("#char-panel li").count(), 2)
        pg.click(".tag-char[data-char=Hanuman]")                    # click again closes
        self.assertTrue(pg.is_hidden("#char-panel"))
        pg.click(".tag-char[data-char=Rama]")
        pg.click("#char-panel li button >> nth=0")                  # "Rama is the eldest son..." -> True
        pg.wait_for_selector(".banner.is-true", timeout=60000)
        self.assertGreater(pg.locator(".petal").count(), 0)         # marigold petals on a True verdict
        self.assertEqual(pg.errors, [])

    def test_how_page_and_hash_routing(self):
        pg = self.page(path="/#how")
        self.assertTrue(pg.is_visible("#view-how"))
        self.assertIn("Cosine similarity", pg.text_content("#view-how"))

    def test_dark_mode_persists(self):
        pg = self.page()
        pg.click("#theme-btn")
        theme = pg.evaluate("document.documentElement.dataset.theme")
        pg.reload()
        self.assertEqual(pg.evaluate("document.documentElement.dataset.theme"), theme)
        bg = pg.evaluate("getComputedStyle(document.body).backgroundColor")
        self.assertIn(bg, ["rgb(18, 17, 16)", "rgb(247, 244, 238)"])

    def test_mobile_layout(self):
        pg = self.page(width=390, height=844, path="/?q=Hanuman%20was%20the%20son%20of%20Ravana.")
        self.wait_result(pg)
        no_hscroll = pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        self.assertTrue(no_hscroll, "page scrolls sideways on a phone")
        for v in ["check", "lab", "batch", "how"]:
            btn = pg.locator(f".nav-btn[data-view={v}]")
            btn.scroll_into_view_if_needed()
            self.assertTrue(btn.is_visible(), v)
        font = pg.evaluate("getComputedStyle(document.querySelector('#hist text')).fontSize")
        self.assertEqual(font, "11px")
        self.assertEqual(pg.errors, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
