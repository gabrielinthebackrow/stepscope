# trappola: is vs ==; small int/str identity is an implementation detail of CPython (interning, cache of -5..256), do not rely on it; trap: the is on equal lists is False
a = [1, 2]
b = [1, 2]
c = a
x = 256
y = 256
s1 = "ciao"
s2 = "ci" + "ao"
print(a == b, a is b, a is c)
print(x is y, s1 == s2, None is None)
# ruff: noqa
