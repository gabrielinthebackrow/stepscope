# trappola: closures made in a function share one free variable each, state in a list of closures; trap: the call of moltiplicatori[0](10)
def fabbrica(fattori):
    risultato = []
    for f in fattori:
        def molt(x, k=f):
            return x * k
        risultato.append(molt)
    return risultato

moltiplicatori = fabbrica([2, 3, 4])
print(moltiplicatori[0](10), moltiplicatori[2](10))
def somma_a(n):
    return lambda x: x + n
add5 = somma_a(5)
print(add5(1))
# ruff: noqa
