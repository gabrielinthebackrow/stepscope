# trappola: generator send() and state; trap: the line g.send(10), the yield expression receives 10
def media():
    totale = 0
    n = 0
    media = None
    while True:
        x = yield media
        totale += x
        n += 1
        media = totale / n

g = media()
next(g)
print(g.send(10))
print(g.send(20))
g.close()
# ruff: noqa
