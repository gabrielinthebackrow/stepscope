from collections import deque

grafo = {
    "A": ["B", "C"],
    "B": ["A", "D", "E"],
    "C": ["A", "F"],
    "D": ["B"],
    "E": ["B", "F"],
    "F": ["C", "E"],
}


def bfs(g, inizio):
    visitati = {inizio}
    coda = deque([inizio])
    ordine = []
    while coda:
        v = coda.popleft()
        ordine.append(v)
        for w in g[v]:
            if w not in visitati:
                visitati.add(w)
                coda.append(w)
    return ordine


def dfs(g, v, visitati=None):
    if visitati is None:
        visitati = []
    visitati.append(v)
    for w in g[v]:
        if w not in visitati:
            dfs(g, w, visitati)
    return visitati


print(bfs(grafo, "A"))
print(dfs(grafo, "A"))
