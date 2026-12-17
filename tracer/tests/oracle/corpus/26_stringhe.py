# trappola: strings are immutable, methods return new strings; trap: s.upper() without assignment leaves s unchanged
s = "ciao"
s.upper()
t = s.upper()
u = s
s += "!"
try:
    s[0] = "C"
except TypeError as e:
    err = "immutabile"
print(s, t, u, err)
# ruff: noqa
