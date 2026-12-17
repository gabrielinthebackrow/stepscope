# trappola: finally runs even on return, and its return overrides; trap: f(0) returns "finally" not "try"
def f(n):
    try:
        return "try"
    finally:
        if n == 0:
            return "finally"

def g(n):
    try:
        return 10 // n
    except ZeroDivisionError:
        return -1
    else:
        return 0
    finally:
        print("fine g", n)

print(f(0), f(1), g(0), g(5))
# ruff: noqa
