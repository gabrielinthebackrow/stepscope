# trappola: recursion with memo dict as default argument (shared on purpose); trap: calls fib(3) hit the memo filled by fib(4)
def fib(n, memo={}):
    if n in memo:
        return memo[n]
    if n < 2:
        return n
    memo[n] = fib(n - 1) + fib(n - 2)
    return memo[n]

print(fib(6))
print(fib(4), len(fib.__defaults__[0]))
# ruff: noqa
