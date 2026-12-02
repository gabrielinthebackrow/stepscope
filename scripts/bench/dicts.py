words = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta"]
counts = {}
index = {}
for i in range(20_000):
    w = words[i % len(words)]
    counts[w] = counts.get(w, 0) + 1
    index.setdefault(w, {"hits": 0, "last": None})
    index[w]["hits"] += 1
    index[w]["last"] = i
    if i % 100 == 0:
        counts["k%d" % (i // 100)] = [i, w]
print(len(counts), index["alpha"])
