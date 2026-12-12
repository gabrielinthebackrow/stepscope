studenti = [
    {"nome": "Anna", "voti": {"mat": 8, "fis": 7}, "tag": ["erasmus"]},
    {"nome": "Bruno", "voti": {"mat": 6}, "tag": []},
]

def aggiungi_voto(studente, materia, voto):
    studente["voti"][materia] = voto

def media(studente):
    voti = list(studente["voti"].values())
    return sum(voti) / len(voti)

def indicizza(elenco):
    indice = {}
    for s in elenco:
        indice[s["nome"]] = {"media": media(s), "record": s}
    return indice

aggiungi_voto(studenti[1], "fis", 9)
studenti.append({"nome": "Carla", "voti": {}, "tag": ["nuova"]})
aggiungi_voto(studenti[2], "mat", 10)
indice = indicizza(studenti)
config = {"db": {"host": "localhost", "porte": [5432, 5433]}, "debug": True}
print(indice["Anna"]["media"], config["db"]["porte"])
