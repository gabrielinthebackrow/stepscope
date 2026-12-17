import sys
seen = []
def tr(frame, ev, arg):
    if frame.f_code.co_name == "Prova" and ev == "line":
        fl = frame.f_locals
        seen.append((frame.f_lineno, sorted(fl.keys()), type(fl).__name__))
    return tr
src = '''
class Prova:
    base = 10
    valori = [1, 2, 3]
    ok = [v + 1 for v in valori]
    try:
        lista2 = [v + base for v in valori]
    except NameError as e:
        lista2 = "NameError"
'''
sys.settrace(tr)
exec(compile(src, "<p>", "exec"), {})
sys.settrace(None)
for s in seen: print(s)
print(sys.version)
