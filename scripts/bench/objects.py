"""A few dozen live objects (30 words, 30 small dicts, a counts dict) over ~120k steps."""
words = ["w%d" % i for i in range(30)]
records = [{"id": i, "word": words[i], "n": 0} for i in range(30)]
counts = {}
for round in range(2000):
    for rec in records[:10]:
        rec["n"] += 1
        counts[rec["word"]] = counts.get(rec["word"], 0) + 1
