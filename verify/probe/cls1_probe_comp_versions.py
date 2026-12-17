"""What frame.f_locals of a module frame holds while an inlined (PEP 709) comprehension runs."""
import sys
voti = [7, 5]
nome = "Anna"
out = []
def tr(frame, ev, arg):
    if frame.f_code.co_filename == __file__ and frame.f_code.co_name == "<module>" and ev == "line" and frame.f_lineno == 12:
        fl = frame.f_locals
        out.append((type(fl).__name__, sorted(k for k in fl if not k.startswith("__")), fl is frame.f_globals))
    return tr
sys.settrace(tr); sys._getframe().f_trace = tr
q = [v * v for v in voti]
sys.settrace(None)
print(sys.version.split()[0], out)
