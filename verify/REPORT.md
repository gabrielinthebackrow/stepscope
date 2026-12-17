# Stepscope contro Python reale: rapporto per Gabriele

Data 2026-12-17. Codice verificato: main 7f41f99 (nessun file del prodotto e' stato toccato).
I numeri dei passi sono quelli del tracer, da 0. Quello che vedi nella UI e' passo + 1 (passo 13 = "14/47").

## 1. Cosa e' stato controllato

- 38 programmi (corpus), 1095 passi di Stepscope, confrontati passo per passo con due riferimenti: il backend di Python Tutor (1000 passi) e un oracolo indipendente scritto qui (1096 passi). L'oracolo legge lo stato vero da Python con `sys.settrace` e non usa il codice di `tracer/`.
- Versione di Python: Stepscope, oracolo e backend di Python Tutor girano tutti su **CPython 3.13.18** (quello incluso nell'app). Il backend di Python Tutor e' la copia locale di `pg_logger.py` con 3 piccole correzioni per 3.13. Alcune immagini di Python Tutor (63 su 127) vengono dal sito pythontutor.com, che usa Python 3.11.
- Controllo di validita': l'oracolo trova nel programma di Gabriele (`trappole.py`) esattamente i 30 passi con i globali mancanti (13-15, 17-19, 22-45). Sui 26 programmi gia' presenti in `fixtures/traces` 17 sono identici all'oracolo a ogni passo, quindi l'oracolo e il confronto sono affidabili. `selftest_diff.py` controlla il motore del confronto con differenze iniettate.

## 2. Problemi per gravita'

Il bug che hai trovato e' confermato. Le due cose "mancanti" (default e variabili catturate) sono confermate e hanno la stessa radice: la funzione e' codificata solo con nome, parametri e riga.

### Gravita' 1: stato sbagliato

**P1. Una comprehension a livello modulo cancella tutti i globali (PEP 709).**
- Programmi: 01, 08, 09, 10, 13, 14, 20, 24 (comprehension nel modulo, circa 125 passi in tutto) e 12 (nel corpo di una classe, passi 7-9 e 12-13).
- Esempio: 01, passo 13 (riga 8, `[... for i in range(3)]`).
- Python ha: `aggiungi`, `r1`, `r2` e la lista [1, 2] ancora nei globali, accanto a `i`.
- Stepscope mostra: "Global frame" con solo `i = 0` e l'heap vuoto. Gli oggetti spariscono e tornano (stesso id) alla fine della comprehension.
- Conseguenza: al primo passo dopo la comprehension tutti gli oggetti che tornano lampeggiano in ambra come "cambiati", anche se non sono cambiati (01 passi 16, 20, 46; 09 passo 44; 13 passi 12, 30).
- Variante nel corpo di classe (12, passo 7): Python ha `base` e `valori` nello spazio dei nomi della classe, Stepscope mostra solo `Prova = {v: 1}`. Nel punto del NameError (passo 12) la figura fa pensare che `base` sia sparita. L'oracolo ha lo stesso punto cieco qui; ho verificato con una prova diretta su Python 3.13.18 (`verify/probe/visual3_classbody.py`).
- Causa: `tracer.py:360-368` usa `frame.f_locals`. Da Python 3.13 (PEP 667), mentre gira una comprehension inlined, `f_locals` del modulo contiene solo le variabili della comprehension. Misurato con `verify/probe/cls1_probe_comp_versions.py`: 3.13.18 e 3.14.10 hanno il bug, 3.12.16 no. `docs/known-issues.md:21` dice che da 3.12.10 in poi va bene: per i globali e' falso.
- Immagine: /root/.cache/stepscope-work/verify/shots/01_trappole_gabriele/st-step13.png (riferimento Python Tutor: /root/.cache/stepscope-work/verify/shots/01_trappole_gabriele/pt-step13.png). Classe: /root/.cache/stepscope-work/verify/shots/12_comprehension_classe/st-step7.png
- Test che doveva prenderlo: nessun test lo copre. Piu' vicini: `tracer/tests/test_state.py:1491 test_the_loop_variable_of_a_module_level_comprehension_is_never_shown_with_a_wrong_value` guarda lo stato giusto ma controlla solo `i`; `test_state.py:1454 test_a_comprehension_variable_gives_no_warning_and_the_right_output` controlla solo output e stderr (esegue anche il caso del corpo di classe). Le fixture `min_heap`, `banca`, `chiusure` contengono gia' il bug e `tracer/tests/test_fixtures.py::test_committed_fixture_is_what_the_tracer_produces` lo blocca come "corretto" (confronta il tracer con se stesso). Basta una asserzione "`g` e' ancora in frames[0]" per prenderlo.
- Regola violata: TDD 4.4 "Frame globale" (docs/TDD.md:121), PRD F24 e F25.

### Gravita' 2: informazione mancante che nasconde il punto del programma

**P2. I valori di default dei parametri non esistono (neanche come frecce).**
- Programmi: 01, 04, 05, 07, 08, 09, 30, 38 (39 differenze raggruppate).
- Esempio: 01, passo 20 (`print(r1, r2, r1 is r2)`, poi funcs). Python ha `aggiungi.__defaults__ = ([1, 2],)` e `funcs[k].__defaults__ = (k,)`.
- Stepscope mostra: la scheda `aggiungi(x, target)` senza `=[]` e senza freccia; le tre lambda `i=i` identiche tra loro e identiche alle tre lambda a late binding. In 04 e 05 non si capisce perche' `lista` contiene gia' "mela" o perche' `x` vale 5.
- Immagine: /root/.cache/stepscope-work/verify/shots/01_trappole_gabriele/st-step20.png
- Causa: `encoder.py:334-344` (`_function`) non legge `__defaults__` ne' `__kwdefaults__`. Il tipo in `src/trace/types.ts:89-97` non ha il campo.
- Test: nessun test lo copre. `test_state.py:239 test_instances_classes_functions` ha `k=1` nel programma ma controlla solo i parametri; `src/trace/types.contract.test.ts` blocca la forma attuale. Python Tutor li mostra ("default arguments").
- Regola: buco del TDD, non una scelta. TDD 4.4 riga "function" (docs/TDD.md:131) elenca solo nome, parametri, qualname. PRD F25/F26 chiedono gli oggetti raggiungibili. Per correggerlo serve cambiare il TDD.

**P2b. Conseguenza di P2: l'oggetto default sparisce tra una chiamata e l'altra e riappare "nuovo".**
- Programmi: 30 (memo di `fib`), 38 (`acc` di `raccogli`).
- Esempio: 30, passo 65. La console stampa la lunghezza 5 di un dizionario che nella figura non esiste (passi 2, 60, 65 senza il dizionario). Allo stesso modo in 38 passo 46 stampa `[3, 2, 1, 2, 1]` senza lista nell'heap. Quando l'oggetto riappare (30 passo 61, 38 passo 29) e' evidenziato come nuovo: sembra una lista fresca a ogni chiamata, il contrario della lezione.
- Immagine: /root/.cache/stepscope-work/verify/shots/30_ricorsione_fib/st-step65.png
- Test: stesso di P2, nessun test lo copre.

**P3. Le variabili catturate dalle chiusure (celle) non esistono, e nel frame una variabile libera sembra un parametro.**
- Programmi: 01, 02, 06, 07, 09 (24 differenze raggruppate).
- Esempio: 02, passo 32. `c1` e `c2` sono due schede identiche `incrementa(passo)`; Python ha due celle diverse (`valore` = 17 e 110). In 01 le tre lambda `funcs_bug` condividono una cella `i = 2`: e' il late binding, e non si vede. Quando la funzione che definisce la chiusura finisce, il valore catturato sparisce dalla figura (02 passo 12, 07 passo 29, 09 passo 14). Nel frame in esecuzione `i` o `totale` e' disegnata come un parametro (01 passo 34, 09 passo 15, 06 passo 12) e nessuna freccia dice quale scheda funzione sta girando (gravita' 3).
- Immagine: /root/.cache/stepscope-work/verify/shots/02_chiusura_contatori/st-step32.png
- Causa: stessa di P2, `__closure__` non letto (`encoder.py:334-344`). Anche l'impronta di cambio (`encoder.py:271-272`) non guarda celle ne' default.
- Test: nessun test lo copre. Piu' vicini: `test_state.py::test_function_qualnames` (L1383, nessuna variabile libera), `test_oid_survives_while_the_object_is_alive_but_not_displayed` (L485) controlla solo la variabile dentro il frame interno. `fixtures/programs/chiusure.py` ha chiusure, ma `test_fixtures.py` confronta il tracer con se stesso.

**P4. Le eccezioni non si vedono nel pannello della visualizzazione.**
- Programmi: 35 (passo 33, `raise` dentro `with`: il punto del programma), 29 (12, 19), 25 (4), 21 (28, 30), 06, 26, 27, 12, 16, 28, 32 (gravita' 3 negli ultimi).
- Python ha: un'eccezione in volo. Stepscope: il passo sembra una riga normale; il tipo e il messaggio sono solo nel tratteggio dell'editor (tooltip) e nel segno rosso della timeline.
- Immagine: /root/.cache/stepscope-work/verify/shots/35_with_contesto/st-step33.png
- Non e' classificato (a)/(b) dai confronti (l'oracolo ha solo il passo, non una "figura"). Il PRD F38 chiede riga sottolineata nell'editor e salto al passo, F17 indicatori sulla timeline; non dice nulla sul pannello. Probabilmente e' una scelta, da confermare. Nessun test verificato.

**P5. Le classi non mostrano i metodi dunder (`__init__`, `__enter__`, `__exit__`...).**
- Programmi: 03, 19, 20, 21, 29, 35.
- Esempio: 35, passo 33: la scheda `class Contesto` e' vuota, anche se il programma parla di `__enter__`/`__exit__`. Python Tutor li mostra. In 20 (`super()`) il metodo del trucco `__init__` non e' su nessuna scheda e i due frame si chiamano entrambi `__init__` senza classe (20#new2, categoria d).
- Immagine: /root/.cache/stepscope-work/verify/shots/35_with_contesto/st-step33.png
- Causa: `encoder.py:426-428` salta i dunder. TDD docs/TDD.md:130 dice "metodi e attributi di classe" senza escludere i dunder; l'esclusione dei dunder nel TDD vale solo per il frame globale (:121). Il codice cita `src/trace/types.ts:86` "Dunders excluded". Quindi e' una decisione del codice, non del TDD: e' uno dei punti da decidere (vedi 3d). L'oracolo la copia, quindi il confronto non la vede.

**P6. Gli eventi `yield` sono scritti "Returns" come un vero return.**
- Programmi: 16 (passo 10), 17 (passi 8, 9, 13, 14, 20, 23, 25). Python Tutor ha lo stesso limite. Gravita' 2 in 17 perche' li' la differenza yield/return e' il punto.
- Immagine: /root/.cache/stepscope-work/verify/shots/16_generatore_send/st-step10.png
- Non classificato; nessun test verificato.

**P7. Cose che Python tiene solo sullo stack dell'interprete non esistono per nessuno dei tre (Stepscope, oracolo, Python Tutor).**
- 28 passo 9: il `return "try"` che aspetta mentre gira `finally` (e poi viene scartato da `return "finally"`). 32 passo 14: la copia `list(d)` che il `for` sta scorrendo. 16 passo 11: variabili locali di un generatore sospeso (vedi (b) sotto).
- Immagine: /root/.cache/stepscope-work/verify/shots/28_eccezioni_finally/st-step9.png
- Limite del modello "variabili + oggetti raggiungibili" (TDD 4.4); lo segnalo, non e' un bug.

**P8. (d) La variabile di una comprehension dentro una funzione e' mostrata come la `x` della funzione.**
- Programma: 11, passi 7-9. Python tiene due `x` (quella di `f` resta 100 per tutto il tempo; PEP 709 la salva e la ripristina). Stepscope mostra una `x`: 100 -> 1 -> 2 -> 3 -> 100, come se la comprehension avesse sovrascritto la variabile, il contrario di quello che dice il commento del programma. Stato giusto dello slot, spiegazione sbagliata. Nessun riferimento nel TDD/PRD sulle comprehension. Stessa radice di P1: il tracer non conosce lo scope inlined.
- Immagine: /root/.cache/stepscope-work/verify/shots/11_comprehension_funzione/st-step7.png

### Gravita' 3: presentazione che confonde

Elenco corto (dettagli in `verify/out/visual-*.json`, ogni voce ha il passo e l'immagine).
- Il passo 0 evidenzia la riga 1 anche quando e' un commento (tutti i programmi del corpus con un commento in prima riga). Immagine: /root/.cache/stepscope-work/verify/shots/01_trappole_gabriele/st-step0.png
- Frecce ambigue: il percorso di una variabile corre alla stessa altezza dell'ingresso di un'altra freccia e sembra puntare alla scheda sbagliata (03 passo 24, 19 passo 17, 35 passo 33, 29 passi 23-25 dove `causa` sembra puntare a `leggi`). Frecce da celle adiacenti verso la stessa scheda si fondono e nascondono l'aliasing (24 passo 2). Immagine: /root/.cache/stepscope-work/verify/shots/03_ciclo_nodi/st-step24.png
- Il layout riserva una colonna lontana per oggetti che non esistono ancora: zoom "Adatta" al 62-71% con 5-7 schede (01 passo 20 al 71%, 08, 09, 13, 23, 24, 31). Immagine: /root/.cache/stepscope-work/verify/shots/08_lambda_ciclo_late/st-step6.png
- Le variabili di una comprehension stanno in "Global frame" senza nessuna etichetta di scope (10, 13, 14, 11); i frame di corpo di classe sembrano frame di funzione (03, 12, 21); getter e setter hanno lo stesso titolo (21).
- Stringhe lunghe e repr di oggetti opachi vanno a capo in mezzo a una parola (06, 25, 36). Immagine: /root/.cache/stepscope-work/verify/shots/36_fstring/st-step8.png
- Le stringhe sono con "..." nella visualizzazione e con '...' nella console (25). `list.sort()` svuota la lista durante l'ordinamento (vero in CPython) senza spiegazione (37 passo 19).
- Nessun test verificato per queste voci (sono osservazioni dalle immagini, non differenze di stato).

## 3. Conteggi

Unita': differenze raggruppate su passi consecutivi (non passi). Totale 286 su 38 programmi, dopo la revisione a mano di ogni gruppo (`classified-*.json`).

| categoria | n | significato |
|---|---|---|
| a bug | 117 | Stepscope sbagliato o incompleto rispetto a Python. Gravita' 1: 54 (tutti P1), gravita' 2: 60 (P2, P3), gravita' 3: 3 (P3, prima comparsa di una cella) |
| b scelta di progetto | 12 | voluta, con regola del TDD/PRD (elenco sotto) |
| c limite di Python Tutor | 152 | l'oracolo e' d'accordo con Stepscope. Soprattutto: Python Tutor non ha il passo di chiamata del modulo ne' i passi dei corpi di classe; non mostra la variabile della comprehension; generatori, frozenset, deque come istanze senza struttura; eccezioni come testo; float a 4 cifre |
| d non chiaro | 5 | da decidere (elenco sotto) |

- 16 programmi su 38 hanno almeno un (a): 01, 02, 04, 05, 06, 07, 08, 09, 10, 12, 13, 14, 20, 24, 30, 38.
- I totali di `diffs-summary.md` (a 119, b 6, c 152, d 4 = 281) sono la prima passata automatica. La revisione a mano ha spostato alcuni gruppi (3 celle `__class__` da a a d, 4 da d a b) e ha aggiunto 5 voci che il confronto non puo' vedere perche' anche l'oracolo e' cieco (12#new1, 16#new1, 20#new1, 20#new2, 11#x1): 281 + 5 = 286.
- Le osservazioni solo visive (P4, P5, P6, P7 e la gravita' 3) non sono nei conteggi a/b/c/d. Nei 4 file `visual-*.json` ci sono 184 voci (gravita' 1: 21, 2: 64, 3: 99), molte ripetute tra passi e programmi; qui sopra sono unite.

### (b) scelte di progetto: elenco con la regola

Ogni voce e' una cosa che Stepscope fa apposta. Dimmi quali vuoi cambiare.

| # | Programma e passi | Cosa fa Stepscope | Regola |
|---|---|---|---|
| b1 | 17 (17#2) | Nessun passo "eccezione" per lo `StopIteration('fine')` con cui finisce un `yield from`: va dal return `'fine'` (18) a `r = 'fine'` (19), senza riga nei Problemi | Nessuna regola nel TDD/PRD. La lettera di TDD 4.3 (docs/TDD.md:109, "exception: eccezione sollevata in un frame utente") dice il contrario. La decisione e' in `docs/plan-next-steps.md` S8 (righe 1157-1161), test `test_exceptions.py:703` |
| b2 | 21 (21#9, 21#15) | `property` e' una scheda opaca `<property>` senza `fget`/`fset` | TDD 4.4 "Oggetti senza vista dedicata" (docs/TDD.md:144), PRD F29 |
| b3 | 29 passo 5, 20 passo 12 (29#5, 20#11) | Il corpo di una classe che usa `super()` restituisce una scheda opaca `<cell>` (il `__classcell__`) | TDD 4.4 (docs/TDD.md:144). Sorprende un principiante: si puo' nascondere o etichettare |
| b4 | 29 passi 15-24 (29#8-29#11) | Le istanze di eccezioni definite dall'utente mostrano solo `__dict__`: niente `args` ("manca b") ne' `__cause__`. Il `__cause__` (KeyError) e' il punto del programma e non c'e' ne' in Stepscope ne' nell'oracolo | TDD 4.4 riga "instance" (docs/TDD.md:129) e "nessun codice utente durante la codifica" (:142). Per le eccezioni di libreria `args` si legge gia' in modo sicuro (`viewers.py:32`): si potrebbe estendere |
| b5 | 35 passi 35-38 (35#8) | Il traceback e' una scheda opaca `<traceback>` senza `tb_lineno` | TDD 4.4 (docs/TDD.md:144), PRD F29 |
| b6 | 16 passo 11 (16#new1) | Un generatore sospeso mostra solo nome e stato, non le sue variabili (`totale`, `n`...) | TDD 4.4 riga generatore (docs/TDD.md:132: "nome, stato"), PRD F26 |
| b7 | 20 passo 30 (20#new1) | Una variabile globale che vale una classe non utente (`c = object`) sparisce del tutto, non solo i nomi importati | TDD 4.4 "Frame globale" (docs/TDD.md:121), PRD F35. Si puo' limitare ai nomi importati |

Il conteggio 12 = b1 (1) + b2 (2) + b3 (2) + b4 (4) + b5 (1) + b6 (1) + b7 (1).

### (d) non chiaro

- 11#x1 (11 passi 7-9): la variabile della comprehension in funzione (P8).
- 20#13, 20#18, 20#19 (20): la cella implicita `__class__` che Python crea per `super()` non e' mostrata. Se le celle si aggiungono (P3), va deciso se mostrare anche questa. TDD:131 non dice nulla.
- 20#new2 (20): nomi dei frame `__init__` senza classe e metodi dunder nascosti nelle schede di classe (P5).

## 4. Dove sta tutto

Tutto in `/root/.cache/stepscope-work/verify/wt/verify/` (branch `verify/oracle` da main 7f41f99, committato e pushato su origin), tranne le immagini.

| cosa | percorso |
|---|---|
| Corpus (38 programmi, incluso `01_trappole_gabriele` = il tuo `trappole.py`, e le chiusure e il ciclo ricostruiti dai tuoi screenshot) | `verify/corpus/*.py` |
| Tracce di Stepscope (stato completo a ogni passo) | `verify/traces/<nome>.json` |
| Riferimenti grezzi: oracolo e Python Tutor | `verify/out/raw/<nome>.oracle.json`, `verify/out/raw/<nome>.pt.json` |
| Codice dei riferimenti e formato comune | `verify/ref/` (`oracle.py`, `pt_trace.py`, `normalize.py`, `sanity_trappole.py`, `README.md`, copia patchata di Python Tutor in `ref/pt/`) |
| Differenze passo per passo | `verify/out/diffs.json`, `verify/out/diffs-summary.md` |
| Classificazione a/b/c/d con gravita', causa, test e regola | `verify/out/classified-0.json` ... `classified-3.json` (programmi 01,05,09,13,17,21,25,29,33,37 / 02,06,10,14,18,22,26,30,34,38 / 03,07,11,15,19,23,27,31,35 / 04,08,12,16,20,24,28,32,36) |
| Revisione visuale delle immagini | `verify/out/visual-0.json` ... `visual-3.json` (stessi gruppi di programmi) |
| Immagini: Stepscope `st-step<k>.png` (pannello) e `-full.png` (finestra 1400x1000), Python Tutor `pt-step<k>.png`; indice | `/root/.cache/stepscope-work/verify/shots/<programma>/`, `/root/.cache/stepscope-work/verify/shots/index.json` |
| Prove su CPython (versioni, corpo di classe, test esistente) | `verify/probe/` |
| Script immagini | `verify/shotscript/` (`plan.py`, `st_shots.mjs`, `pt_shots.mjs`) |
| Questo rapporto | `verify/REPORT.md` |

### Come rifare tutto

Dalla radice del worktree (`/root/.cache/stepscope-work/verify/wt`):

```
export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH TMPDIR=/var/tmp/verify-oracle PYTHONHASHSEED=0; mkdir -p $TMPDIR
PY="uv run --no-project --python 3.13 python"
$PY verify/st_trace.py                 # tracce di Stepscope -> verify/traces/
bash verify/out/run_refs.sh            # oracolo e Python Tutor -> verify/out/raw/
$PY verify/diff.py --no-run            # -> verify/out/diffs.json e diffs-summary.md (senza --no-run rifa anche i riferimenti)
$PY verify/selftest_diff.py            # prova del motore di confronto
$PY verify/ref/sanity_trappole.py      # controllo sul programma di Gabriele
$PY verify/probe/cls1_probe_comp_versions.py   # cosa vede il tracer in una comprehension (per confrontare le versioni: stesso comando con `--python 3.12` o `3.14`, se l'interprete e' disponibile)
```

- `diffs.json` e' automatico. I file `classified-*.json` e `visual-*.json` sono il risultato della revisione a mano (script usati per scriverli: `verify/out/cls2/build_classified2.py`, `verify/out/visual0/build.py`, `verify/out/visual3_build.py`, `verify/probe/classify1.py`): rifare `diff.py` non li aggiorna.
- Immagini: serve il bundle di prova `npx vite build --mode bench --outDir dist-bench` (la cartella `dist-bench/` del worktree e' non tracciata), poi `$PY verify/shotscript/plan.py`, `node verify/shotscript/st_shots.mjs` e `node verify/shotscript/pt_shots.mjs` (quest'ultimo usa pythontutor.com se c'e' rete, altrimenti la traccia locale).
- Per confrontare un solo programma: `$PY verify/ref/oracle.py prog.py o.json`, `$PY verify/ref/pt_trace.py prog.py pt.json`, `$PY verify/ref/stepscope_trace.py prog.py ss.json`.
- Limiti noti: il confronto non vede quello che sia Stepscope sia l'oracolo sbagliano allo stesso modo (corpo di classe, dunder, `__cause__`): quei casi sono stati trovati leggendo le immagini e le tracce, non dal confronto automatico. Le stringhe oltre 1000 caratteri e i repr di oggetti di libreria sono confrontati in modo piu' largo.
