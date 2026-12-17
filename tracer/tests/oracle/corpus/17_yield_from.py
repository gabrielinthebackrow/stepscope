# trappola: yield from delegates and returns a value; trap: r = yield from interno() receives 'fine'
def interno():
    yield 1
    yield 2
    return "fine"

def esterno():
    r = yield from interno()
    yield r
    yield from [10, 20]

print(list(esterno()))
# ruff: noqa
