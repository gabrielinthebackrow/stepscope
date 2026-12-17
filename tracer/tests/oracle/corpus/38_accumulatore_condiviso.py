# trappola: recursion with a shared accumulator via default argument and a global counter; trap: second call to raccogli keeps the old items
visitati = []
chiamate = 0

def raccogli(n, acc=[]):
    global chiamate
    chiamate += 1
    if n == 0:
        return acc
    acc.append(n)
    return raccogli(n - 1, acc)

print(raccogli(3))
print(raccogli(2), chiamate)
# ruff: noqa
