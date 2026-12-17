# trappola: custom exception class, raise ... from keeps __cause__; trap: in except block e.__cause__ is the KeyError
class ErroreConfig(Exception):
    def __init__(self, chiave):
        super().__init__("manca " + chiave)
        self.chiave = chiave

def leggi(cfg, k):
    try:
        return cfg[k]
    except KeyError as e:
        raise ErroreConfig(k) from e

try:
    leggi({"a": 1}, "b")
except ErroreConfig as err:
    causa = err.__cause__
    print(err, err.chiave, type(causa).__name__)
# ruff: noqa
