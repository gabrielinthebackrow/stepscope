# Stepscope - Technical Design Document

Stato: bozza per revisione
Data: 2026-12-02
Riferimento: [PRD.md](PRD.md). I codici F* e N* rimandano ai requisiti del PRD.

## 1. Architettura

```
+--------------------------- Stepscope app (Tauri 2) ---------------------------+
|                                                                                |
|  WebView: React + TypeScript                Rust core                          |
|  - Editor (Monaco)          invoke()        - runner: avvia/ferma il tracer     |
|  - Visualizzazione    <---------------->    - trace: legge SQLite, decomprime   |
|  - Timeline, Console        Channel         - interpreters: scoperta Python     |
|  - Ricostruzione stato      (eventi)        - packages: pip nell'ambiente app   |
|                                                      |  spawn + pipe            |
+------------------------------------------------------|-------------------------+
                                                       v
                         Processo Python (interprete scelto)
                         stepscope_tracer -> esegue il codice utente
                         - sys.settrace sui soli file utente
                         - scrive la traccia in SQLite (WAL)
                         - canale di controllo JSON lines su pipe
```

Principi:
- Il tracer e' Python puro, solo libreria standard, compatibile 3.9-3.14: gira con qualsiasi interprete scelto dall'utente.
- La traccia vive su disco (SQLite) e non in RAM: la sua lunghezza e' limitata solo dallo spazio su disco.
- Rust non interpreta lo stato: fa da ponte tra processo, file di traccia e interfaccia.
- L'interfaccia ricostruisce lo stato di un passo a partire da keyframe e delta, con cache.

## 2. Struttura del repository

```
stepscope/
  docs/                     PRD.md, TDD.md
  tracer/
    run.py                  entry point invocato da Rust
    stepscope_tracer/       tracer.py, encoder.py, viewers.py, store.py, ipc.py
    tests/                  pytest
  src-tauri/
    Cargo.toml, tauri.conf.json, capabilities/
    src/                    lib.rs, runner.rs, trace.rs, interpreters.rs, packages.rs
    resources/              python/ (scaricato in build), tracer/ (copiato in build)
  src/                      frontend React
    editor/ viz/ timeline/ panels/ trace/ settings/ i18n/ lib/
  scripts/                  fetch-python.mjs, bench/
  e2e/                      WebdriverIO
  .github/workflows/        ci.yml, release.yml
```

## 3. Stack tecnologico

| Area | Scelta | Motivo |
|---|---|---|
| Shell desktop | Tauri 2 | Installer leggeri, WebView di sistema, updater e bundler multipiattaforma |
| Frontend | React 19, TypeScript, Vite | Ecosistema maturo per editor e componenti |
| UI | Tailwind CSS 4 (componenti scritti a mano), lucide-react | Componenti accessibili, stile neutro e moderno |
| Editor | monaco-editor via @monaco-editor/react, caricato in locale (no CDN) | Stesso editor di VS Code; funziona offline |
| Pannelli | react-resizable-panels | Separatori trascinabili |
| Stato UI | Zustand | Semplice, senza boilerplate |
| Liste lunghe | @tanstack/react-virtual | Albero delle chiamate (passo 4, da aggiungere con il pannello). La console usa una finestra propria |
| i18n | i18next + react-i18next | Standard de facto |
| Esportazione | html-to-image | PNG e SVG del canvas |
| Rust | rusqlite (feature bundled), flate2, serde_json, tokio | Lettura traccia e gestione processi |
| Plugin Tauri | dialog, fs, store, updater, process, os | File, impostazioni, aggiornamenti, lingua di sistema |
| Python incluso | python-build-standalone 3.13, `install_only_stripped` | Distribuzione Python portabile, include pip, ensurepip e venv |
| Test | pytest, cargo test, vitest, WebdriverIO + tauri-driver | Copertura per ogni livello |

## 4. Tracer Python

### 4.1 Avvio

Rust lancia:

```
<python> -X utf8 -u <resources>/tracer/run.py --db <run.sqlite> --root <dir progetto>
         --entry <file.py> --limit <N|0> --preview <N> --primitives inline|heap
         [--show-stdlib] [--exclude <dir>]... -- <argomenti utente>
```

`run.py`:
1. Aggiunge la propria cartella a `sys.path`, importa `stepscope_tracer`, poi imposta `sys.path[0]` alla cartella del file di avvio (come `python file.py`).
2. Imposta `sys.argv = [entry, *argomenti]`.
3. Prepara il canale di controllo (4.6), apre il database (4.7).
4. Compila il sorgente con `compile(src, entry, "exec")` ed esegue `exec` in un dizionario globals nuovo con `__name__ = "__main__"` e `__file__ = entry`, dopo `sys.settrace(global_trace)`.
5. Alla fine registra l'esito (ok, eccezione non catturata, limite) e chiude il database.

Gli errori di sintassi vengono rilevati da `compile` e restituiti come esito `syntax_error`, con riga e colonna, senza traccia.

### 4.2 Filtro dei file utente

Un frame e' "utente" se `realpath(co_filename)` sta sotto `--root` e non sotto le cartelle escluse. Le esclusioni predefinite sono `.venv`, `venv`, `env`, `site-packages`, `dist-packages`, `__pycache__` e quelle passate con `--exclude`. In modalita' file singolo, `--root` e' la cartella del file e viene tracciato solo quel file. L'esito del controllo viene messo in cache per `co_filename`.

- `global_trace(frame, "call", arg)` restituisce `local_trace` solo per i frame utente, altrimenti `None`. Il codice di libreria non viene tracciato e non costa nulla oltre alla chiamata iniziale.
- Le callback utente invocate da codice di libreria (per esempio `sorted(key=f)` o `map(f, ...)`) vengono tracciate, perche' il controllo e' per singolo frame.
- Durante l'esecuzione della funzione di trace CPython sospende il tracciamento: chiamare `repr` o metodi di numpy e pandas durante la codifica non genera passi.

### 4.3 Eventi e passi

Ogni evento registrato e' un passo:

| Evento | Quando | Dati extra |
|---|---|---|
| `call` | ingresso in una funzione utente | argomenti |
| `line` | prima dell'esecuzione di una riga | |
| `return` | uscita dalla funzione | valore di ritorno |
| `exception` | eccezione sollevata in un frame utente | tipo, messaggio |
| `uncaught` | passo finale se il programma termina con un'eccezione | traceback completo, senza i frame del tracer, con la catena di cause e contesti, le righe sorgente e, per un `ExceptionGroup` (3.11+, per esempio un `TaskGroup`), le sotto-eccezioni con il loro traceback (al piu' 10 per gruppo, 5 livelli, 50 in tutto; il resto e' contato). Si costruisce dai soli metadati incorporati di eccezioni e traceback (nessuna proprieta', `__str__` o hook del programma) e si scrive sul canale di cattura del tracer, non su `sys.stderr`: la diagnostica non puo' far perdere l'errore, i passi o `done` |

La profondita' (`depth`) e' il numero di frame utente nello stack, frame globale incluso. Conta le chiamate: il frame di scope di modulo (i globali del modulo di una funzione che non e' quello di ingresso, mostrato sotto la funzione) compare in `frames` ma non in `depth`, e non e' una riga di `calls`.

### 4.4 Modello dello stato

Lo stato di un passo e' formato da:
- `frames`: stack dei frame utente, dal globale al corrente. Per ogni frame: `fid`, nome della funzione, `file_id`, riga, variabili in ordine di definizione (mappa nome -> Value, poi quelle di una comprehension in corso, vedi sotto), eventuale `ret` ed eventuale `remembered` (i nomi delle variabili del frame condivise con una chiusura: `co_cellvars` e `co_freevars`, nell'ordine di `vars`; assente se non ce ne sono). Il frame le segnala con una piccola etichetta "ricordata" dopo il nome. Il corpo di una classe i cui metodi usano `super()` restituisce la cella `__class__`, un dettaglio di implementazione: il frame e la riga della chiamata mostrano `None`, come ogni altro corpo di classe, mai la cella (e la riga non e' `null`, che l'albero delle chiamate legge come una chiamata uscita per un'eccezione). Con `ret`, `yielded: true` dice che il passo `return` e' uno `yield` di un generatore (anche la sospensione di uno `yield from`) e `ret` e' il valore prodotto: il frame non e' finito. Il vero `return` di un generatore (che solleva `StopIteration`), l'uscita per un'eccezione (`close()` compreso) e il `return` di ogni altra funzione non hanno il flag. Lo si riconosce dal codice del frame e dall'istruzione a `f_lasti`, gli stessi che decidono se il generatore e' sospeso. Gli `yield` di una coroutine o di un generatore asincrono non sono riconosciuti: il passo e' un `return`.
- `heap`: mappa `oid -> HeapObject` degli oggetti raggiungibili dai frame.
- Value: `{"v": primitivo}` oppure `{"r": oid}`.
- `exc` di un frame (facoltativo): l'eccezione in volo nel frame, nel testo che `repr` ne darebbe (`KeyError('k')`: il tipo e gli argomenti, un valore semplice come lo scrive `repr`, ogni altro come `<Tipo>`, al piu' 10 argomenti e 200 caratteri), costruito dai soli campi incorporati: nessun `__repr__` o `__str__` del programma gira. Compare dal passo `exception` del frame (e dal passo `uncaught` sul frame globale) e resta finche' il frame non esegue una riga che non sta in un blocco `finally` ne' e' l'uscita di un `with` (la riga di una clausola `except` che l'ha catturata: una clausola che non le corrisponde la lascia, e con lei il `finally` che segue; la corrispondenza si decide sulla classe dell'eccezione come fa CPython, cercando i nomi della clausola nelle variabili locali e globali, nei builtin e negli attributi di moduli e classi senza eseguire codice del programma, e una clausola con un nome che non si trova conta come se catturasse; i blocchi si riconoscono dall'AST del file; da Python 3.12 la riga di una comprehension in linea, PEP 709, gira di nuovo subito dopo il passo `exception` che essa stessa ha sollevato (una volta per livello, se le comprehension sono annidate): in quei passi la riga dell'eccezione resta sulla card), o finche' il frame non termina. Il frame di ritorno dell'eccezione la riceve al proprio passo `exception`. Una `return` dentro un `finally` la scarta. Un'eccezione rilanciata con `raise` in una clausola `except` ricompare nel passo di ritorno del frame, se e' ancora viva.

Frame globale: si mostrano solo le variabili definite dal codice utente. Sono esclusi i nomi dunder, i moduli importati e le funzioni e classi provenienti da moduli non utente, salvo `--show-stdlib` (F35).

Comprehension: da Python 3.12 (PEP 709) una list, set o dict comprehension gira nel frame che la contiene, senza un frame `<listcomp>` (3.9-3.11 hanno ancora il frame proprio e non cambiano). Le sue variabili non sono variabili del frame: compaiono in `vars` dopo quelle del frame, con chiave `"comp:" + nome` (non e' un nome Python, quindi non incontra mai una variabile omonima), solo mentre la comprehension gira (il tracer lo sa dalla tabella delle eccezioni del codice: il blocco che salva e ripristina quei nomi). La scheda del frame le elenca dopo le variabili del frame, sotto una riga separatrice "comprehension". Le variabili della comprehension sono in un ordine deterministico, quello del codice (la variabile del ciclo piu' esterno per prima, poi le altre; una comprehension annidata dopo quella che la contiene), uguale su frame globale, di classe e di funzione e indipendente da `PYTHONHASHSEED`. Il frame globale mostra sempre i globali (con il filtro sopra), il corpo di una classe il proprio spazio dei nomi, una funzione le proprie variabili: se una variabile della funzione ha il nome di quella della comprehension (`x = 100` e `[x for x in ...]`), la `x` della funzione resta 100 per tutta la comprehension e quella della comprehension e' sotto la separatrice. Nessun oggetto ancora vivo esce dall'heap e nessun oggetto non modificato viene rimandato. Su CPython 3.12.0-3.12.9 le variabili della comprehension di un frame globale o di classe non si leggono (`docs/known-issues.md`).

Tipi di HeapObject (`k`):

| k | Contenuto |
|---|---|
| `list`, `tuple`, `set`, `frozenset` | `items: Value[]`, `len` |
| `dict` | `entries: [Value, Value][]`, `len` |
| `instance` | `cls`, `attrs` (da `__dict__` e `__slots__`). Se la classe e' un'eccezione definita dall'utente, prima degli attributi `args` (un riferimento alla tupla) e, dopo, `__cause__` e `__context__` (riferimenti agli oggetti eccezione) come li stampa Python: la causa se c'e' (`raise ... from e`), il contesto solo se non c'e' una causa e `__suppress_context__` e' falso (`raise ... from None` non mostra ne' l'una ne' l'altro). Si leggono con i descrittori di `BaseException`, mai con `getattr` sull'istanza: nessun codice utente. L'impronta di cambio comprende `args`, causa e contesto. Il dict dello spazio dei nomi di un corpo di classe non mostra la voce `__classcell__` (ne' `__classdictcell__` di 3.14), e `len` non la conta |
| `class` | `name`, `bases`, `attrs` (metodi e attributi di classe) |
| `function` | `name`, `params`, `qualname`, `defaults` (solo se ce ne sono: `__defaults__` e `__kwdefaults__` per nome del parametro, nell'ordine dei parametri, prima i posizionali poi i keyword-only, ognuno come `Value`: primitivo inline o riferimento); le lambda con la riga di definizione. La scheda li mostra in una sezione "valori predefiniti" ("default arguments"), una riga `param = valore` ciascuno, e un riferimento e' una freccia verso la scheda dell'oggetto. Gli oggetti default sono raggiungibili dalla funzione: restano nello heap tra una chiamata e l'altra. L'impronta di cambio della funzione comprende nome, codice e default. `cells` (solo se la funzione e' una chiusura): per nome della variabile libera (`co_freevars`, senza il `__class__` implicito di `super()`), un riferimento a un oggetto `cell`. La scheda mostra le celle in una sezione "variabili ricordate" ("remembered variables"), una riga `nome = valore` ciascuna. L'impronta della funzione non comprende le celle: quella della cella comprende il suo contenuto |
| `cell` | `value` (assente finche' la variabile non e' assegnata). E' l'identita' della chiusura: due funzioni che condividono una cella (due `nonlocal` sulla stessa variabile, lambda create nello stesso ciclo) ne hanno lo stesso oid, due chiusure della stessa funzione ne hanno due. L'app mostra una cella come scheda "cell" solo se piu' funzioni (o un altro oggetto o una variabile) la raggiungono, e le frecce delle righe puntano a quella scheda; la cella di una sola funzione e' il valore della sua riga (`non assegnata` se vuota) e non e' una scheda (`showCells`) |
| `generator` | `name`, stato (creato, sospeso, terminato) |
| `range`, `bytes` | rappresentazione compatta |
| `str`, `int`, `float` | solo in modalita' `--primitives heap` (F32) |
| `ndarray` | `shape`, `dtype`, `preview` (fino a 50x20 celle), `sliceable`; oltre 2 dimensioni anche `sections` (le sezioni 2D successive alla prima, 50x20 ciascuna, fino a 2048 celle in tutto) |
| `dataframe`, `series` | `shape`, `columns`, `dtypes`, `index`, `rows` (anteprima) |
| `opaque` | `type`, `repr` abbreviato, attributi pubblici di primo livello |

Regole di codifica:
- **Contenitori**: si codificano i primi `--preview` elementi (predefinito 100) piu' `len` (F30).
- **Primitivi in linea**: gli int oltre 2^53 e le stringhe oltre 1.000 caratteri sono troncati, con la lunghezza reale indicata. Nelle anteprime di `ndarray`, `dataframe` e `series` (celle, `sections`, `rows`, `index`) gli int oltre 2^53 arrivano come stringa di cifre decimali esatte, perche' `JSON.parse` li arrotonderebbe.
- **Nessun codice utente durante la codifica**: si leggono solo `__dict__` e gli slot tramite descrittore. Niente `getattr` sulle property e niente `repr` sulle istanze di classi utente. Un `__repr__` definito dall'utente potrebbe avere effetti collaterali o generare passi.
- **Oggetti di libreria**: per numpy e pandas si riconosce il tipo con `type(o).__module__` e il nome del tipo, senza importare le librerie. Le chiamate (`shape`, `ravel()[:n].tolist()`, `iloc[:r, :c]`) sono protette da try: in caso di errore l'oggetto diventa `opaque` con il solo tipo.
- **Oggetti senza vista dedicata** (torch, sklearn, `SimpleNamespace`, sottoclassi di `UserList`...): diventano `opaque` con il solo tipo e gli attributi pubblici. Il `repr` (limitato a 200 caratteri con `reprlib`) si mostra solo per i tipi esatti verificati di libreria: `Path`, `Fraction`, `Decimal`, `date`, `datetime`, `time`, `timedelta`, `timezone`, `UUID`, `complex`, `bytearray`, `array.array` e gli scalari numerici di numpy come `np.int64` (un `datetime` con `tzinfo` diverso da `timezone` o `ZoneInfo` mostra solo il tipo). Il `repr` generico di una libreria potrebbe leggere attributi o chiamare hook configurati dal programma (un formatter di numpy, una property di una sottoclasse di `UserList`), a qualsiasi profondita'. Un'eccezione di libreria e' `opaque` con `repr` che mostra i suoi `args` (testo breve); un'eccezione di una classe dell'utente e' invece un `instance` con `args`, causa e contesto (riga `instance` del 4.4).

### 4.5 Identita' degli oggetti

Lo stesso oggetto deve avere lo stesso `oid` per tutta la sua vita, e un oggetto nuovo non deve mai ereditare l'`oid` di uno morto. `id()` da solo non basta, perche' CPython riusa gli indirizzi.

Soluzione:
- Il tracer mantiene una tabella `id(obj) -> (oid, obj)` con riferimenti forti a tutti gli oggetti raggiungibili all'ultimo passo.
- A ogni passo calcola l'insieme raggiungibile, assegna `oid` crescenti ai nuovi oggetti e rilascia i riferimenti a quelli non piu' raggiungibili.
- Finche' il tracer tiene un riferimento, l'oggetto non puo' essere liberato e il suo indirizzo non puo' essere riusato. Quindi un nuovo `id` corrisponde sempre a un oggetto nuovo.

Effetto collaterale documentato: `__del__` e le callback dei weakref scattano con un passo di ritardo. Il ritardo vale quando a tenere l'oggetto era un oggetto della tabella appena liberato (contenitore, istanza, generatore, eccezione) o un frame appena morto. Se a tenerlo era qualcos'altro che muore piu' tardi, l'oggetto viene liberato da un controllo periodico a costo limitato per passo: il ritardo cresce con il numero di oggetti trattenuti (misurato: circa 150 passi con 1.000 oggetti). I cicli di garbage sono liberati con un limite di lavoro per controllo che raddoppia a ogni controllo fallito, fino a 2.000.000 di riferimenti; i contenitori oltre 10.000 elementi sono esaminati solo dal controllo periodico (fino a 1.000.000). Con altri oggetti trattenuti il ritardo cresce: misurato da circa 1.400 a 2.800 passi con 1.000 oggetti da liberare e 1.000 liste da 100 interi trattenute. A fine esecuzione un ultimo rilascio senza limite di lavoro libera gli oggetti trattenuti solo dal tracer, cosi' i `__del__` degli oggetti morti girano e il loro output finisce nella traccia. Quando un contenitore mostrato con piu' elementi dell'anteprima diventa piu' corto (`clear`, `pop`, `del`), cio' che teneva oltre l'anteprima puo' aver perso l'ultimo riferimento: alla fine di quel passo il tracer controlla fino a 5.000 oggetti trattenuti (solo il conteggio dei riferimenti, senza ricerca nel contenitore) e libera subito quelli che nessuno tiene, poi non rifa' il controllo per un numero di passi proporzionale (circa 32 oggetti per passo in media). Non costa nulla finche' il contenitore cresce. Resta al controllo periodico cio' che questo non copre: un'assegnazione oltre l'anteprima senza cambio di lunghezza, i cicli, oltre 5.000 oggetti trattenuti, un nuovo accorciamento durante l'attesa. Gli oggetti immutabili di libreria (`Path`, `Fraction`, `Decimal`, `date`, `datetime`, `time`, `timedelta`, `UUID`, `complex`) sono codificati una volta sola. I metadati delle classi (`__module__`, `__name__`, `__qualname__`, `__bases__`) si leggono dai descrittori di `type`: nessun codice di metaclasse gira durante la codifica.

### 4.6 Canale di controllo, output, input

- **All'avvio**:
  - `ctl_out = os.fdopen(os.dup(1), "w")` diventa il canale verso Rust.
  - `os.dup2(2, 1)`: l'output scritto a basso livello sul descrittore 1 (estensioni C, `os.write(1, ...)`) finisce su stderr.
  - `ctl_in = os.fdopen(os.dup(0), "r")` diventa il canale da Rust; `os.dup2(devnull, 0)` da' al programma il descrittore 0 a EOF (`/dev/null`): lo stdin grezzo non e' supportato (limite documentato in known-issues). Il tracer legge solo `ctl_in`.
  - Rust inoltra stderr alla console come output grezzo, non legato a un passo.
- **Output**: `sys.stdout` e `sys.stderr` sono sostituiti da scrittori che salvano ogni testo nella tabella `output` con il numero di passo corrente.
- **Input**:
  - `builtins.input` e `sys.stdin` sono sostituiti. Una lettura scrive il prompt nell'output, invia `{"t":"input_request","prompt":...}` su `ctl_out` e resta in attesa di una riga JSON su stdin.
  - Come in un terminale, la risposta digitata (non l'EOF) viene registrata nell'output come chunk stdout seguito da `\n`, sul passo del prompt (quello prima dell'input). Va solo nella tabella `output`: non viene scritta in `sys.stdout` del programma, e non c'e' un nuovo valore di stream.
  - Come l'`input()` nativo, `input()` svuota `sys.stdout` prima del prompt e prima della richiesta (anche uno stdout riassegnato), cosi' il testo va al passo dell'input. Le sostituzioni hanno `reconfigure()` senza effetto; `sys.stdout.fileno()` e `sys.stderr.fileno()` danno 1 e 2, mentre `sys.stdin.fileno()` (come `sys.stdin.buffer.fileno()` e `sys.__stdin__.fileno()`) solleva `io.UnsupportedOperation`: il descrittore 0 e' a EOF (non e' il canale di controllo, che e' privato). `open(0)` e `os.read(0, n)` restituiscono subito vuoto senza bloccarsi e senza leggere il protocollo; i dati non arrivano al programma (vedi known-issues).
  - Prima dell'invio il database viene committato, cosi' la UI vede tutti i passi fino alla richiesta.
- **Messaggi tracer -> Rust** (JSON lines):
  - `hello` (versione del protocollo, versione di Python)
  - `progress` (`steps`)
  - `input_request` (`id`, `prompt`: l'`id` e' unico nell'esecuzione, piu' thread possono attendere un input insieme)
  - `limit_reached` (`steps`)
  - `storage_error` (`steps` = passi dell'ultimo commit riuscito, `message`): inviato quando un commit fallisce o quando non si riesce a creare il database (`steps` 0), seguito da `done` con esito `error`
  - `done` (`status`: ok, exception, syntax_error, limit, error; `steps`)
- **Messaggi Rust -> tracer** (JSON lines su stdin):
  - `input` (`id` della richiesta, `value`)
  - `continue` (`limit`)
  - `stop`
- **Stop forzato**: Rust termina il processo (kill). Con WAL, i dati gia' committati restano validi.

Limite noto: un programma che legge direttamente dal descrittore 0 (`open(0)`, `os.read(0, n)`) trova EOF e non riceve l'input della console, che arriva solo a `input()` e `sys.stdin`. Viene segnalato in documentazione (known-issues), non gestito.

### 4.7 Archiviazione

Un file SQLite per esecuzione: `<app_cache>/runs/<run_id>.sqlite`, con `journal_mode=WAL` e `synchronous=OFF`.

```sql
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT, source TEXT);
CREATE TABLE steps(
  idx INTEGER PRIMARY KEY, event INTEGER, file_id INTEGER, line INTEGER,
  depth INTEGER, call_id INTEGER, keyframe INTEGER, data BLOB);
CREATE INDEX steps_line ON steps(file_id, line, idx);
CREATE TABLE output(step INTEGER, stream INTEGER, text TEXT);
CREATE INDEX output_step ON output(step);
CREATE TABLE calls(
  id INTEGER PRIMARY KEY, parent INTEGER, func TEXT, file_id INTEGER,
  line INTEGER, start_step INTEGER, end_step INTEGER, ret TEXT);
CREATE INDEX calls_parent ON calls(parent, id);
CREATE TABLE exceptions(
  step INTEGER, type TEXT, message TEXT, traceback TEXT, caught INTEGER, origin INTEGER);
CREATE INDEX exceptions_step ON exceptions(step);
CREATE INDEX exceptions_origin ON exceptions(origin);
```

Un passo puo' avere molte righe di `output`, ciascuna di al massimo `ROW_CHARS` (16 384) caratteri: il tracer accoda al testo dell'ultima riga dello stesso passo e flusso solo fino a quel limite e divide il resto in righe successive, nell'ordine di scrittura.

Il campo `exceptions.traceback` e' un testo intero oppure un segmento. Un **segmento** inizia con la riga marcatore `\x1eSEGMENT` (byte `0x1E`, il testo `SEGMENT`, `\n`) e contiene solo le righe di frame (`  File "...", line N, in f`, una per frame, senza collasso e senza sorgente) che sono nuove in quella riga, dal frame piu' esterno al piu' interno. Un testo che non inizia con il marcatore e' un traceback intero, come nelle tracce precedenti. Per leggere la riga `k` di un gruppo (righe con lo stesso `origin`), Rust parte dall'ultima riga del gruppo, con indice minore o uguale a `k`, salvata intera e antepone i segmenti successivi, dal piu' vecchio al piu' recente, ai suoi frame. Poi riscrive il collasso `[Previous line repeated N more times]` (dopo tre ripetizioni, come CPython) e lascia invariati intestazione e coda (riga dell'eccezione, concatenamento, sotto-eccezioni). `get_exceptions` e `get_traceback` restituiscono sempre il testo assemblato; una riga intera e' restituita byte per byte. Il tracer salva intera la prima riga di un gruppo e, per ogni riga successiva i cui frame proseguono quelli della riga precedente (stessa riga finale), solo i frame nuovi come segmento: il testo totale e' lineare nella profondita'. Una riga che non prosegue la precedente (o di cui il tracer non ricorda piu' il gruppo, ne tiene 64) e' salvata intera, come la riga finale di un'eccezione non catturata, che ha anche le righe di sorgente.

Formato di `steps.data` (JSON compresso con zlib):
- **Keyframe** ogni 200 passi, e sempre al passo 0: `{"frames": [...], "heap": {...}}` completi.
- **Delta** negli altri passi: `{"frames": <stack se cambiato>, "fset": {fid: frame cambiato}, "hset": {oid: obj cambiato}, "hdel": [oid]}`.

Rilevazione delle modifiche:
- Il tracer conserva la codifica JSON dell'ultimo passo per ogni oggetto e frame, e confronta le stringhe.
- Gli oggetti immutabili (tuple, str, bytes, frozenset, function, class, range) vengono codificati una sola volta per `oid`. Il loro contenuto (riferimenti compresi) non puo' cambiare.

Commit:
- ogni 250 passi o 100 ms, quale arriva prima;
- prima di ogni `input_request` e `limit_reached`;
- alla fine dell'esecuzione.

Dopo ogni commit il tracer invia `progress`: tutti i passi con indice minore di `steps` sono leggibili.

### 4.8 Soglia di passi (F11)

Al raggiungimento di `--limit` il tracer committa, invia `limit_reached` e resta in attesa:
- con `continue` riprende con la nuova soglia;
- con `stop` termina con esito `limit`.

Con `--limit 0` non c'e' soglia.

## 5. Rust core

### 5.1 Comandi (invoke)

| Comando | Descrizione |
|---|---|
| `start_run(cfg, channel) -> run_id` | Cancella la traccia precedente, avvia il tracer, inoltra gli eventi sul `Channel` |
| `stop_run(id)` | Registra lo stop, kill dell'albero di processi, attesa della fine del processo, conteggio dei passi letto dal database; esito `stopped` |
| `close_run(id)` | Chiusura del tab del run o scarto della traccia: kill dell'albero (anche dopo `done`), attesa della fine del processo e delle letture in corso, cancellazione della traccia. L'id non e' piu' valido e non parte nessun evento |
| `send_input(id, value)` / `continue_run(id, limit)` | Scrive sullo stdin del tracer |
| `get_steps(id, from, to) -> StepBatch` | Righe da `from` a `to` piu' il keyframe precedente e i delta intermedi, payload come JSON grezzo (`RawValue`, nessun doppio parsing) |
| `get_output(id, upto)` | Output fino al passo `upto`, paginato |
| `get_timeline(id, buckets, breakpoints?)` | Per ogni bucket: profondita' massima, flag di eccezione, output e chiamata, e con `breakpoints` anche se una riga indicata vi e' eseguita. Un riepilogo per passo, tenuto per esecuzione e esteso solo con i passi nuovi |
| `find_step(id, query)` | Ricerca: prossima o precedente esecuzione di una riga, prossimo breakpoint (insieme di righe), step over (`depth <= d`), step out (`depth < d`) |
| `get_calls(id, parent, offset, limit)` | Albero delle chiamate caricato a richiesta |
| `locate_call(id, call_id)` | Le chiamate dalla radice a `call_id`, ciascuna con la sua posizione tra i figli del genitore, per aprire l'albero fino a quella chiamata |
| `get_exceptions(id)` | Elenco delle eccezioni, ogni riga con il passo `origin` in cui l'eccezione e' stata sollevata |
| `get_exceptions_at(id, steps)` | Ultima riga di eccezione di ciascun passo richiesto, senza traceback: usata dal refresh live al posto di `get_exceptions` |
| `get_problems(id, offset, limit)` | Le eccezioni raggruppate per origine (una riga per propagazione), senza traceback, paginate, con il gruppo non catturato finale |
| `get_traceback(id, origin)` | Traceback completo del gruppo sollevato al passo `origin`, o `null` |
| `get_files(id)` | File della traccia (`file_id`, percorso, testo): da richiedere di nuovo dopo `progress` per i file importati piu' tardi |
| `cancel_start()` | Annulla gli `start_run` non ancora spawnati (Stop durante la preparazione del venv) |
| `get_app_interpreter()` | Percorso assoluto del Python dell'ambiente dell'app, l'interprete predefinito di `RunConfig.interpreter` |
| `list_project_files(root)` | File `.py` della cartella di progetto per la barra laterale: percorsi relativi ordinati, cartelle di ambienti e `.git` escluse, al massimo 5000 |
| `write_text_file_atomic(path, text)` | Salvataggio di un file dell'editor: file temporaneo sincronizzato e rename; un errore lascia il file com'era |
| `kv_read(name)` | I campi di `settings.json` o `session.json` (cartella dati dell'app), letti dal file in quel momento; un file mancante o che non e' un oggetto JSON e' vuoto |
| `kv_update(name, set, remove, merge?)` | Toglie i campi di `remove`, imposta quelli di `set` e unisce le voci di `merge` (campo -> oggetto di voci, `null` toglie la voce) negli oggetti salvati, voce per voce, nel file com'e' sul disco, con un lock esclusivo su `<name>.json.lock` e sostituzione intera del file: due finestre non si annullano le modifiche, e chiudere non scrive nulla |
| `get_update_status()` | Esito dell'unica verifica di aggiornamento all'avvio (solo build installate, mai in debug): le informazioni sulla versione nuova o `null` |
| `install_update()` | Scarica l'aggiornamento confermato, ne verifica la firma e lo installa; se il manifest ora offre un'altra versione non scarica nulla e restituisce la nuova offerta per una nuova conferma. Rifiutato con `run_active` o `install_running` se c'e' un run, un'installazione di pacchetti o un altro aggiornamento, con `update_not_installable` per deb e rpm, con `update_other_instances` su Windows se un'altra finestra di Stepscope e' aperta, con `update_failed` se il download o la firma falliscono |
| `list_interpreters(root)` | Interprete dell'app, PATH (`python3`, `python`, `py -0p` su Windows), `.venv`/`venv` di `root` (cartella assoluta del progetto, o `null`), ambienti conda (`conda env list --json`) |
| `pip_list()` / `pip_install(spec)` | Sull'ambiente dell'app, output in streaming sul Channel. `spec` e' un elenco di pacchetti PEP 508 separati da spazi (niente URL, percorsi, opzioni). Risultato `{status: ok \| failed \| cancelled, code, message}`; `message` e' l'ultima riga `ERROR:` di pip. Uno alla volta, mai durante un run (dettagli in `docs/ipc.md`) |
| `pip_cancel()` | Termina l'albero di processi dell'installazione in corso, che risolve `cancelled`; senza installazione non fa nulla |

La lettura del database avviene su un pool di connessioni in sola lettura (WAL permette letture concorrenti alla scrittura del tracer). Le query lunghe girano in `spawn_blocking`.

### 5.2 Ambiente Python dell'app

- **Inclusione**: python-build-standalone 3.13 `install_only_stripped` viene scaricato in build da `scripts/fetch-python.mjs` per il target corrente e incluso come risorsa Tauri (`resources/python`).
- **Ambiente dell'app**: al primo avvio Rust copia il Python incluso in `<app_data>/runtime/<versione>/python` (la versione si legge da `sys.version_info` del Python incluso; la copia va in una cartella temporanea accanto e poi `rename`, cosi' una copia a meta' non si usa mai) e crea un venv in `<app_data>/env` con `python -m venv` da quella copia. Cosi' il venv non dipende dal mount dell'AppImage, che cambia a ogni avvio. Un venv creato da una versione precedente direttamente dal bundle e' riportato una volta sulla copia con `venv --upgrade`, e i pacchetti restano. Le cartelle `runtime` di versioni vecchie restano dove sono. La copia del runtime e la creazione o riparazione del venv avvengono sotto un lock esclusivo su `<app_data>/env.lock` (`File::lock`, vale tra processi), cosi' due istanze dell'app che partono a freddo non si pestano; la prontezza si ricontrolla dopo aver preso il lock, e il lock si rilascia al ritorno di `ensure` (non resta preso durante esecuzioni o installazioni). Questo venv e' l'interprete "Stepscope (Python 3.13)" predefinito e la destinazione di `pip_install` (F15). Il venv non sta dentro il bundle, che su AppImage e macOS e' in sola lettura.
- **Pronto solo con pip** (dettaglio di implementazione): `pyenv::ensure` scrive `<env>/.stepscope-ready` solo dopo che il venv esiste e `python -m pip --version` riesce; l'ambiente e' pronto se l'interprete esiste, `pyvenv.cfg` dice che e' stato creato dal Python del bundle dov'e' ora, e il marker c'e'. Un venv con `pyvenv.cfg` ma senza marker (creazione interrotta, senza pip) non viene mai cancellato con `--clear`: si ripristina sul posto (`venv --upgrade` se l'interprete manca o il bundle si e' spostato), poi `python -m ensurepip --upgrade --default-pip` se pip manca, poi il marker. I pacchetti installati restano.
- **Versione minima**: `list_interpreters` interroga ogni candidato (in parallelo, 5 s ciascuno) con `-c "import sys, sqlite3; print(sys.version_info[:3], sys.prefix)"` e scarta quelli che falliscono o sono sotto la 3.9; la stessa sonda rifiuta `start_run` con un interprete mancante, inutilizzabile o troppo vecchio. I percorsi restano come trovati (mai canonicalizzati) e un candidato con lo stesso `(sys.prefix, versione)` di uno precedente e' scartato. L'interprete dell'app e' sempre primo, con la versione del Python incluso (si elenca anche mentre l'ambiente e' in preparazione).

### 5.3 Ciclo di vita

- **Una sola esecuzione attiva per volta.** Una nuova esecuzione o la chiusura della scheda cancellano la traccia precedente.
- **Pulizia**: all'avvio vengono cancellate le tracce rimaste in `runs/` da sessioni precedenti.
- **Quit (macOS)**: la voce Quit del menu e Cmd+Q sono sostituite da una voce nostra (`quit`, `CmdOrCtrl+Q`) che chiede `Window::close` invece di `terminate:`: la finestra riceve `CloseRequested` e l'intercettazione delle schede non salvate (Salva tutto, Non salvare, Annulla) vale anche per Quit. Il Quit del Dock e la chiusura della sessione dell'OS restano fuori (known-issues).
- **Chiusura dell'app**: kill del processo attivo e cancellazione delle tracce. Dopo la chiusura nessun `start_run` riesce, neppure uno gia' in preparazione.
- **Stato unico**: il flag di chiusura e l'esecuzione corrente stanno sotto lo stesso lock. `close_run` verifica l'id e toglie l'esecuzione in un solo passo; processo e pubblicazione dell'esecuzione avvengono sotto lo stesso lock.
- **Contenimento**: Linux, `killpg` piu' i processi con il tag `STEPSCOPE_RUN` nell'ambiente e i loro discendenti (anche con `start_new_session`). Windows: Job Object assegnato prima che il processo esegua (creato sospeso e ripreso dopo l'assegnazione); se il contenimento fallisce il processo e' ucciso e l'esecuzione termina con `error`. Altri Unix: solo il gruppo di processi.
- **Ritiro di un'esecuzione** (chiusura, sostituzione, uscita): kill, attesa della fine del processo, annullamento dei lettori delle pipe, attesa delle letture in corso e cancellazione di database, WAL e SHM con nuovi tentativi per 5 s (su Windows un file aperto non si cancella). Cio' che resta e' rimosso dalla pulizia all'avvio.

## 6. Frontend

### 6.1 Moduli

- **`trace/`**: client dei comandi Rust e ricostruzione dello stato.
  - Lo stato del passo `n` si ottiene applicando i delta dal keyframe `k <= n` fino a `n`.
  - Cache LRU di circa 2.000 stati ricostruiti; prefetch asincrono di 200 passi nella direzione di navigazione.
  - Lavoro limitato durante la navigazione veloce (trascinamento sulla timeline):
    - Un passo e il precedente (serve all'evidenziazione dei valori cambiati) arrivano da una sola chiamata `get_steps` `[n-1, n+1)`, perche' condividono il keyframe.
    - Un passo in cache si mostra subito. Un passo non in cache aspetta il suo turno: si carica una sola richiesta alla volta e, tra quelle in attesa, solo l'ultima intenzione. Un passo piu' vecchio della richiesta in volo non viene mai caricato.
    - Una sola prefetch alla volta. Una risposta arrivata dopo che il cursore si e' allontanato (o dopo una nuova intenzione) non viene ricostruita ne' messa in cache.
    - Ogni intenzione di navigazione (salto, passo successivo, step over, step out, riga, breakpoint) prende un numero di generazione prima della richiesta: una risposta di una generazione vecchia non sposta il cursore.
    - La riproduzione ha una generazione propria, ricontrollata dopo ogni attesa e prima di programmare il tick successivo: pausa e ripresa non lasciano due catene attive. La pausa annulla anche il passo che la riproduzione sta ancora caricando (se nessuna intenzione piu' recente l'ha sostituito): il cursore non si muove dopo la pausa.
  - Funzioni pure, testate con vitest.
- **`viz/`**: layout e rendering di frame e oggetti.
- **`timeline/`**: cursore, marcatori e fascia della profondita', disegnati su `<canvas>` a partire da `get_timeline` con un bucket per pixel. Riproduzione e controlli.
  - Una sola richiesta `get_timeline` alla volta, al massimo ogni 200 ms. La risposta si usa solo se corrisponde ancora all'esecuzione, alla larghezza e ai breakpoint di adesso, e una richiesta finale parte se nel frattempo sono arrivati passi. Cursore e scrubber usano la stessa scala (i passi leggibili di adesso): una risposta in ritardo copre solo la sua parte della fascia.
  - I marcatori dei breakpoint sono il flag `breakpoint` dei bucket (argomento `breakpoints` di `get_timeline`), non una scansione con `find_step`: un ciclo molto eseguito e' coperto su tutta l'esecuzione.
- **`editor/`**: Monaco, decorazioni della riga corrente e precedente, breakpoint nel margine, sola lettura durante la visualizzazione, sottolineatura delle eccezioni.
  - I breakpoint seguono il testo: la posizione delle decorazioni di Monaco e' la fonte, e a ogni modifica il negozio le rilegge. Le decorazioni non crescono scrivendo ai loro bordi (`NeverGrowsWhenTypingAtEdges`, Invio a colonna 1 le sposta con il codice), e la sostituzione dell'intero testo (ricarica da disco, anche con l'editor in sola lettura) non e' un movimento: le righe restano com'erano, limitate al nuovo numero di righe, e i glifi sono ridisegnati da esse.
  - Il passo 0 mostrato al primo `progress` o `done` e' solo un ripiego: non sostituisce una navigazione esplicita in attesa o in caricamento (per esempio Ultimo passo).
  - Ricaricare da disco la scheda a cui appartiene una traccia scarta prima la traccia (F6: traccia e testo mostrano lo stesso programma).
  - L'eccezione non catturata e' sottolineata dove e' stata sollevata (il passo `origin` dell'ultima riga `exceptions`, scritto dal tracer: `origin` e' l'id della prima riga della stessa propagazione e Rust lo espone come passo), non nella riga del chiamante dell'ultimo passo, e senza dedurlo da righe vicine, tipo e messaggio.
  - Un file in cui la traccia entra senza che abbia una scheda (o la cui scheda ha un testo diverso da `TraceFile.source`) si mostra in una scheda "(traccia)" di sola lettura, costruita da `TraceFile.source`: non e' mai salvata ne' sporca, e si chiude insieme alla traccia (scarto, nuovo Run, chiusura della scheda eseguita). Run da quella scheda esegue la scheda da cui viene la traccia.
  - Il passo corrente di un'eccezione e' sottolineato subito, anche mentre `get_exceptions_at` non ha risposto o se fallisce (testo ripiegato `editor.exception`). Se e' catturato, o `caught=false` in una traccia ancora in corso (provvisorio fino a `done`), ha la sottolineatura tratteggiata sottile (Q10, decorazione `exception-caught`); solo un passo non catturato di una traccia finita ha il marcatore d'errore pieno dell'origine.
- **File e finestra** (`controller.ts`, `components/`):
  - Ogni scheda ricorda il testo letto o scritto per ultimo (`disk`) e un numero di revisione (`rev`). Un salvataggio azzera `dirty` solo se non ci sono state modifiche dopo il testo scritto, e i salvataggi di una scheda sono in serie.
  - Esegui non riscrive una scheda pulita, salvo per ricreare un file che non esiste piu'; se il file non si puo' leggere (per esempio permesso negato) l'errore viene mostrato e non si avvia nulla. Se il file su disco e' diverso da `disk`, o non e' leggibile, ne' Esegui ne' Salva lo sovrascrivono (la bozza resta): la finestra di conflitto offre Ricarica, Sovrascrivi, Salva con nome, Annulla. Una Ricarica ha un id e vale solo se non e' stata annullata e la scheda (id, percorso, revisione) e' ancora quella di quando e' partita la lettura.
  - Un avvio appartiene alla scheda del programma dal primo `await` di Esegui (lettura o salvataggio del file inclusi, con un token di annullamento): Stop, Esc, chiusura della scheda o scarto lo annullano, e un Esegui piu' vecchio non parte dopo uno piu' nuovo. Se `start_run` e' gia' partito, `cancel_start` lo fa rifiutare da Rust prima dello spawn (controllo atomico sotto lo stesso lock della pubblicazione, anche per un avvio superato da uno piu' nuovo), e l'id che torna dopo viene comunque chiuso con `close_run`. Esegui toglie la corsa precedente dall'interfaccia ma ne tiene l'id: se l'avvio viene annullato prima di `start_run`, o `start_run` fallisce, la chiude con `close_run`.
  - La chiusura della finestra con schede non salvate e' intercettata (`onCloseRequested`): Salva tutto, Non salvare o Annulla. Se un salvataggio fallisce la finestra resta aperta. Annulla revoca il tentativo di chiusura (anche per la X di una scheda): una scrittura gia' partita puo' finire, ma poi la finestra o la scheda non vengono chiuse. Un errore di `destroy` viene mostrato. Nella finestra di conflitto di una scheda modificata il focus iniziale e' su Annulla (Ricarica scarterebbe le modifiche). Serve il permesso `core:window:allow-destroy`.
  - Un file recente fuori da `$HOME` non e' piu' leggibile dopo il riavvio (il permesso del selettore dura una sessione): il selettore si riapre nella sua cartella.
  - Le finestre di dialogo sono modali (`Modal`): solo la piu' recente gestisce Esc e Tab (pila di modali), Esc annulla, Tab resta dentro, il resto dell'app e' `inert` e senza scorciatoie, il focus torna dov'era.
- **`panels/`**: Console (finestra scorrevole, campo di input), Albero delle chiamate (virtualizzato, a richiesta), Problemi.
  - Console: le righe logiche nascono dai caratteri di newline, non dai confini dei chunk (`print('A', end='')` seguito da `print('B')` e' la riga `AB`). Il testo non terminato continua nel chunk e nella pagina successivi, la finestra comincia all'inizio di una riga (la parte della riga che sta nelle pagine prima della finestra e' riportata: si cercano all'indietro, fino a 50 pagine, e si caricano se mancano), e ogni tratto di testo conserva passo e stream (colore, evidenziazione).
  - Console: si uniscono solo chunk contigui (indici consecutivi). Una pagina non ancora arrivata nella finestra e' una riga "Caricamento" (`gap`): il testo prima e dopo non viene unito.
  - Console: non si dispone mai l'intero flusso (un elemento alto milioni di righe supera il limite di scorrimento del browser, circa 33 milioni di px in Chromium). Si mostra una finestra di 25 pagine da 200 chunk (5.000 chunk: un output ordinario di mille `print` sta intero e la barra di scorrimento raggiunge ogni riga) che scorre sul flusso quando l'utente arriva a un bordo, tenendo ferma la riga sotto il bordo superiore; la pagina oltre ciascun bordo e' caricata in anticipo. La cache delle pagine ha un budget di 4 milioni di caratteri (le pagine vicine alla finestra non si tolgono). Se la finestra non riempie il pannello (righe corte fatte di molti chunk, `print(c, end='')`) non puo' scorrere e nessun evento di scorrimento la sposterebbe: cresce di una pagina alla volta, quando la pagina accanto e' arrivata, finche' non supera l'altezza del pannello.
  - Console: una pagina letta a un passo successivo contiene anche output del futuro. Si mostrano solo i chunk con `step <= upto` del passo attuale subito, e finche' il conteggio non e' arrivato e non c'e' nulla da mostrare compare "Caricamento".
- **`settings/`**: finestra delle impostazioni salvate nella cartella dati con `kv_read`/`kv_update`, ripristino della sessione (F45).
- **`i18n/`**: `en.json` e `it.json`.

### 6.2 Layout della visualizzazione

Obiettivo: lo stesso aspetto e la stessa stabilita' di Python Tutor (F34).

1. **Colonna sinistra**: frame dal globale al corrente, uno sotto l'altro. I primitivi sono in linea; i riferimenti mostrano un punto da cui parte la freccia. Il frame in cui un'eccezione e' in volo (`exc`, 4.4) ha in fondo una riga rossa "Exception: Type('message')" (it: "Eccezione: Tipo('messaggio')"), a capo se e' lunga, dal passo dell'eccezione fino alla clausola `except` che la cattura o alla fine del frame; durante un `finally` che gira mentre l'eccezione si propaga la riga resta. E' una riga del frame: non cambia le schede degli oggetti ne' il loro posizionamento. Il frame di un passo `return` con `ret` ha una riga azzurra con il valore, etichettata "Returns" (it: "Restituisce") per un vero `return` e "Yield" (it: "Yield") se `yielded` e' vero (un generatore che produce un valore).
2. **Area destra**: oggetti su una griglia di celle di 48 x 28 px, 32 colonne (1.536 px al massimo).
   - Una scheda occupa un rettangolo di celle (`slot`) grande quanto il suo contenuto: la stima (`viz/size.ts`) parte dal solo contenuto, senza misurare il DOM, ed e' tarata in Chromium sugli oggetti delle fixture (non sotto-stima mai di piu' del margine di 16 x 12 px tra schede). Una scheda mostra tutto il contenuto, fino al limite dell'anteprima (F30): non ha una barra di scorrimento propria. Le tabelle di coppie (dizionari, attributi di istanze e classi) hanno le larghezze di colonna della stima (`pairColumns`): la colonna delle chiavi e' larga quanto la chiave piu' larga, al massimo meta' scheda, e le righe a capo di entrambe le colonne contano nell'altezza. Gli attributi di un oggetto opaco (F29) non stanno nella scheda e non contano nella stima: la scheda ha un pulsante "Attributi (n)" che li apre in un pannello (l'ispettore) in alto a destra della vista, scorrevole e fuori dal mondo (non si sposta con lo zoom): ce n'e' uno solo alla volta, quindi due elenchi aperti non si coprono, e nessuna scheda si muove. Si chiude con il suo pulsante, con un secondo clic sul pulsante della scheda o a ogni nuova esecuzione.
   - Una lista o un insieme riserva un po' di spazio per crescere a destra: almeno 240 px, oppure una volta e mezza la sua larghezza se e' piu' larga. Una lista o un insieme con oggetti riferiti (i figli stanno alla sua destra, vedi sotto) riserva la larghezza massima di una scheda (`BOX_MAX_W`, 12 colonne, 576 px), cosi' i suoi figli non la bloccano quando cresce, anche oltre l'ottavo riferimento: un `append` non la sposta piu' di 240 px. Una tupla e un frozenset non possono crescere e non riservano spazio: occupano il solo contenuto. Una lista, un insieme o un dizionario vuoto occupa lo spazio che avrebbe con un elemento, quindi il primo elemento non sposta nulla. Un `append` normale non urta l'oggetto accanto; se supera lo spazio riservato si sposta la sequenza, mai il vicino.
   - Si visitano le variabili in ordine (frame, poi variabili). Ogni oggetto non ancora posizionato che e' riferito direttamente da una variabile apre una riga nuova nella colonna 0 (come Python Tutor): le variabili si impilano verso il basso. Quando la corsia raggiunge 36 righe (circa 1.000 px, una dozzina di liste piccole), la variabile successiva apre una corsia a destra di tutto cio' che e' gia' posizionato e le seguenti si impilano in quella corsia, finche' non e' piena a sua volta. Se nessuna nuova corsia sta nelle 32 colonne, le variabili continuano a impilarsi nell'ultima corsia, sotto il suo fondo (anche oltre le 36 righe). Fino a una corsia, una freccia da una variabile al suo oggetto non attraversa altre schede. Le liste concatenate di istanze non fanno attraversare schede alle loro frecce, sia quando compaiono gia' collegate (una riga) sia quando i nodi sono impilati nella corsia (frecce dell'ultimo punto). Le frecce degli alberi possono attraversare altre schede, come in Python Tutor: la stabilita' vale piu' dell'assenza di incroci. Possono attraversarne anche una variabile che punta dentro una catena, le frecce verso corsie successive e quelle degli elementi di una sequenza o un dizionario con piu' di 8 oggetti riferiti (righe che vanno a capo).
   - Gli oggetti che raggiunge una lista, una tupla, un insieme o un dizionario con al massimo 8 oggetti riferiti diversi (decisione visualizzatore Q5) vanno nella colonna subito a destra del padre, uno sotto l'altro, nel primo posto libero alla sua riga o sotto (come per le istanze: mai a capo sulla colonna 0, e possono superare le 32 colonne): per `m = [[1,2],[3,4],[5,6]]` le tre righe stanno in colonna a destra di `m` e le frecce dei suoi elementi non attraversano le schede dei fratelli. Con piu' di 8 oggetti riferiti, gli oggetti che raggiunge in profondita' da una sequenza o un dizionario prendono il primo posto libero dopo il padre: a destra nella stessa riga e, finite le colonne, sulle righe sotto. Una struttura annidata non diventa una riga lunga chilometri e un heap tipico occupa poche righe. Un dizionario in colonna a cui si aggiunge una voce puo' urtare la scheda sotto di se': allora si sposta lui nel posto libero piu' vicino (regola 3, al massimo 240 px).
   - Gli oggetti riferiti dagli attributi di un'istanza o di una classe vanno nella colonna subito a destra del padre, nel primo posto libero alla sua riga o sotto (profondita' = colonna); possono superare le 32 colonne, una lista concatenata resta su una riga. Questo vale per gli oggetti che compaiono gia' raggiunti da un'istanza o una classe (per esempio saltando a un passo in cui la catena e' gia' collegata). Un oggetto che compare prima da una variabile (`n = Node(i)`, `self` in `__init__`, quindi ogni nodo costruito da un `__init__`) resta dove e' (F34) quando un'istanza lo referenzia dopo: scorrendo da zero, i nodi restano impilati nella corsia delle variabili (vedi il punto 4 per le loro frecce). Il posto non dipende dalle frecce: nessun corridoio e' cercato o riservato, e le frecce si calcolano dopo il layout, dalle posizioni misurate. Una struttura ramificata (un albero) puo' quindi avere frecce che attraversano schede. Le frecce dalle variabili verso una scheda di una corsia piu' a destra non attraversano schede: escono dal riquadro delle variabili, scendono nello spazio accanto allo heap, attraversano le corsie lungo uno spazio tra due righe senza schede e entrano dal corridoio a sinistra del bersaglio (se non c'e' un tale spazio, o se le tracce sono finite, restano curve). Una variabile che punta a una scheda della prima corsia la cui riga dista piu' di 3 righe della griglia dalla riga del suo punto scende (o sale) lungo lo spazio accanto allo heap e entra da sinistra, se c'e' una traccia libera: le frecce verso corsie piu' a destra scelgono le tracce prima. Le curve che restano (nessuna traccia libera) di variabili verso schede diverse di una stessa colonna oltre la prima corsia si discostano (quelle verso la prima corsia, corte, no: una curva piu' larga entrerebbe nelle tracce dello spazio accanto allo heap): la prima curva verso una colonna e' quella di sempre, la seconda ha il primo punto di controllo 32 px piu' avanti (12 px a meta' percorso), la terza 64 px (dalla quarta si ricomincia), cosi' non corrono insieme; frecce verso la stessa scheda hanno la stessa curva.
3. **Stabilita'**:
   - Per tutta la durata della traccia si memorizzano per `oid` gli slot avuti (angolo e dimensione). La memoria cresce con gli oggetti e con gli slot distinti, non con i passi, e non e' limitata: ricordare le posizioni per tutta la traccia e' il requisito (vedi known-issues).
   - Un oggetto gia' posizionato resta dove si trova finche' esiste. Se chiede piu' spazio lo prende dove e' libero; se qualcosa lo blocca si sposta lui, mai un altro, nel posto libero piu' vicino al suo (angolo piu' vicino entro 12 righe sopra, 24 sotto, 8 colonne a sinistra e 16 a destra, a parita' il primo in ordine di lettura; senza un posto libero nella finestra e' posizionato come un oggetto nuovo, regola 2; i buchi lasciati restano, F34); ogni slot avuto resta riservato finche' l'oggetto esiste (se due oggetti presenti ricordano posti che si sovrappongono vince, posto per posto, quello il cui posto e' stato ricordato per ultimo (la data di uno slot e' quella in cui l'oggetto l'ha ricordato la prima volta, mai quella dell'ultimo uso: altrimenti il disegno di un passo dipenderebbe dall'ordine delle visite, F34), a parita' l'oid minore: la scheda che ha preso il posto di un'altra lo tiene quando l'altra ritorna, anche se si era gia' spostata. Resta un caso, in known-issues: se B prende il posto di A mentre A e' assente, A ci torna e poi B ritorna mentre A e' in vista, B tiene il posto e A si sposta, perche' la memoria non distingue questo caso da quello risolto) e a ogni passo usa il primo libero e abbastanza grande, quindi tornando a un passo gia' visto torna dove era (una scheda la cui dimensione oscilla attraversando quella del suo posto salta a ogni passo che oscilla: vedi known-issues). Una crescita sul posto aggiunge uno slot (stesso angolo, dimensione maggiore): tornato alla dimensione piccola l'oggetto usa il vecchio, ma gli slot piu' grandi restano riservati (i piu' grandi per primi), quindi tornare a una dimensione gia' avuta non sposta mai un oggetto presente.
   - Un oggetto nuovo occupa il primo posto libero secondo la regola 2.
   - I pixel dipendono solo dallo slot (`x = colonna * 48`, `y = riga * 28`): un oggetto che muore o cresce senza urtare nessuno non sposta nessun altro, e tornare a un passo gia' visto da' lo stesso disegno. Lo slot di un oggetto nuovo dipende da quelli presenti e da quelli ricordati, quindi puo' dipendere dai passi visitati prima.
4. **Rendering**:
   - Riquadri come elementi DOM, cosi' testo e selezione sono nativi: il testo di una scheda o di un riquadro si seleziona con Maiusc+trascinamento (il trascinamento semplice sposta la vista, vedi Pan e zoom).
   - Frecce in un overlay SVG, calcolate dalle posizioni misurate con `ResizeObserver`: curve di Bezier, tranne da un'istanza o una classe verso un'altra scheda (anche a sinistra di quella di partenza), dove il percorso e' ortogonale se uno dei bordi delle due schede e' una linea verticale che nessuna scheda attraversa tra le righe delle due schede e senza altre schede, alle righe dove la freccia esce dalla partenza e entra nel bersaglio, tra queste e la linea: orizzontale fuori dal punto, verticale lungo la linea, orizzontale nel bersaglio dal lato della linea, con angoli arrotondati di 6 px. Le linee candidate sono i bordi delle schede tra le due righe: prima quelle a destra della partenza (i punti sono a destra della scheda), la piu' vicina per prima, anche se una a sinistra e' piu' vicina; una linea a sinistra solo se nessuna a destra e' libera, e allora la freccia esce dal punto a destra, scende o sale lungo lo spazio a destra della partenza fino allo spazio tra due righe sopra (bersaglio piu' in alto) o sotto la partenza, lo percorre fino alla linea e prosegue: mai sopra le righe della partenza, quindi mai sopra i suoi testi. Per la linea la scheda bersaglio e' larga quanto e' disegnata, non quanto il suo slot (una sequenza riserva spazio per crescere): la freccia entra da destra attraverso quello spazio. Cosi' una freccia scende accanto a una colonna di nodi impilati o di schede di metodi senza attraversarle. Una linea a destra della partenza non serve a una scheda bersaglio tutta a sinistra che occupa righe della partenza (il ritorno attraverserebbe la partenza): allora solo una linea a sinistra. La freccia entra da destra anche nella scheda a sinistra: per un bersaglio che inizia a sinistra della partenza si usa solo una linea a destra del suo bordo destro, altrimenti la curva. Senza una linea libera resta una curva, che puo' attraversare schede; una curva verso un bersaglio il cui bordo sinistro e' a piu' di 20 px a sinistra del punto entra dal bordo destro del bersaglio, e da un'istanza o una classe (o da una voce di un dict se il bordo destro della sua scheda e' a meno di 70 px dal punto) esce dal punto con un primo tratto che supera la scheda di partenza (piu' lungo per una salita ripida), cosi' non sale sopra la sua intestazione; da una voce di un dict piu' larga il primo tratto e' di 50 px, per non correre lungo gli altri elementi. Dai punti delle celle di una lista, tupla o insieme (in una riga, a 36 px l'uno dall'altro) la curva esce sempre prima di 30 px verso il basso, fuori dalla riga dei punti, e non corre sopra i punti delle celle vicine; le voci di un dict (punti uno sotto l'altro) escono di lato. Verso un bersaglio a destra allo stesso livello o piu' in alto la curva resta sotto la riga fino a poco prima del bersaglio; verso un bersaglio a sinistra allo stesso livello o piu' in alto esce sotto la riga, 120 px a destra del bersaglio, e poi sale, cosi' non passa sopra la scheda di partenza ne' sopra le schede sopra di essa. Verso un bersaglio molto piu' in alto (oltre 60 px) a destra la curva puo' risalire attraverso la riga dei punti della scheda di partenza (known-issues).
   - Tracce (un solo allocatore, dalle posizioni degli slot e dai riferimenti, mai dalle schede nel DOM: pan e zoom non cambiano nessun percorso). Ogni tratto di una freccia lungo una linea verticale (corridoio tra due colonne, spazio accanto allo heap) o lungo il confine tra due righe ha una traccia propria: le frecce verso schede diverse distano almeno 6 px (un corridoio di 16 px ha 2 tracce, a 5 px dalle schede; una terza traccia, a 2 px dalle schede, e' presa solo da una freccia che non ha un'altra linea libera, prima della curva; un confine di 12 px ha 2 tracce, lo spazio accanto allo heap 12 e parte a 15 px dallo heap per non toccare le punte; l'ultimo angolo di una freccia non supera mai la scheda di arrivo); frecce verso la stessa scheda, o con tratti lontani lungo la linea, possono condividere una traccia. Le frecce sono ordinate per oid di partenza e riga del punto; tra le tracce nuove di una linea la piu' lunga e' la piu' esterna. Una freccia che gira intorno alla partenza (linea a sinistra) ha una traccia per ognuno dei suoi tre tratti: lo spazio a destra della partenza, il confine tra due righe e la linea. Finite le tracce si prova la linea libera successiva (prima a destra, poi a sinistra), poi la curva.
   - Pan e zoom con trasformazione CSS sul contenitore. Un trascinamento sposta la vista da qualsiasi punto della visualizzazione (sfondo, scheda, riquadro, variabile), non da pulsanti e ispettore, e non con Maiusc premuto (allora la selezione e' quella nativa). Il puntatore e' catturato solo dopo 4 px di movimento, cosi' un clic su una variabile resta un clic (F33). Un pan non lascia testo selezionato e un doppio clic sullo sfondo non seleziona nulla: dalla pressione al rilascio `selectstart` e' annullato nella visualizzazione e la selezione precedente e' tolta, ma la pressione non e' bloccata (nessun `preventDefault` su pointerdown o mousedown), quindi il fuoco lascia l'editor (le frecce fanno i passi) e il menu Recenti si chiude. Nessun `user-select: none` globale. Un doppio clic su una scheda non seleziona piu' una parola. La vista non scorre mai: il contenitore ha `overflow: clip` (con `overflow: hidden` come ripiego per un WebKitGTK precedente alla 2.38, che non lo conosce, e un `scroll` riporta `scrollTop` e `scrollLeft` a 0) e un controllo di una scheda che prende il fuoco con Tab fuori dalla vista (il margine di 300 px del culling li tiene nel DOM) viene rivelato spostando la camera, cosi' il mondo e i pulsanti di zoom non si spostano.
5. **Valori cambiati**: confronto con lo stato del passo precedente (gia' in cache) ed evidenziazione ambra per 600 ms (F31).

Culling: N2 e' misurato in Chromium. Lo slot di ogni oggetto e' noto senza misurare. Nel DOM ci sono solo gli oggetti i cui slot toccano il viewport (piu' un margine di 300 px) e gli oggetti che ne riferiscono uno presente (cosi' ogni punto visibile ha la sua freccia). Una freccia verso una scheda fuori dal DOM finisce sul suo slot con l'ultima dimensione misurata della scheda (ricordata per oid nella run e valida finche' il contenuto dell'oggetto e' lo stesso, anche se un nuovo gruppo di passi lo ha decodificato di nuovo), o con la stima se la scheda non e' mai stata disegnata da quando e' cambiata, cosi' il percorso non dipende da quali schede sono nel DOM; senza dimensione nota del viewport si disegnano tutti. Non esiste una misura delle schede per il layout. Lo zoom minimo e' 5% e Adatta alla finestra lo raggiunge se serve: 621 oggetti (20 liste da 30 istanze) stanno nella finestra a circa l'8%, senza schede sovrapposte. `npm run browser-check` misura nel bundle di produzione (Chromium senza interfaccia) il passo in cache (key press fino al layout, p95 sotto 16 ms: N2, anche con i 621 oggetti in vista: le schede non cambiate non si ridisegnano, le frecce si misurano solo se qualcosa che le muove e' cambiato e il lampo ambra anima l'opacita' di un pseudo-elemento, perche' animare `background-color` faceva ricalcolare lo stile di tutto l'heap a ogni frame), le chiamate `get_steps` di un trascinamento, la console con 2.000.004 chunk (ultima riga raggiunta, DOM limitato) e con mille righe stampate (la prima riga con un solo trascinamento), una lista di 3.000 oggetti (passo in cache, p95 sotto 16 ms: il layout cerca da dove si e' fermato l'elemento precedente, e un passo che cambia solo variabili riusa il layout e le schede), i 621 oggetti con una variabile che cambia oggetto a ogni passo (freccia misurata di nuovo; la mediana dei p95 di 5 serie di 100 passi sta sotto 16 ms), una griglia di 30 x 40 dizionari (1.133 schede in vista) con una variabile che cambia oggetto a ogni passo (se nessuna scheda si sposta e nessun oggetto con riferimenti cambia, le frecce che partono dalle schede tengono il percorso misurato e si misurano solo quelle delle variabili; zero chiamate `get_steps`, mediana dei p95 di 3 serie di 100 passi sotto 16 ms), le frecce che seguono un riferimento spostato in una scheda della stessa dimensione e una scheda che cresce, un heap ordinario (schede intere, nessuna sovrapposizione) e da 5 a 12 variabili piccole (zoom da 80% a 50%, nessuna freccia sopra una scheda altrui), una lista concatenata di 15 istanze (nessuna sovrapposizione, nessuna freccia sopra una scheda altrui, anche per la variabile `cur` dentro la catena; Adatta alla finestra la mostra ad almeno il 30%, l'albero di profondita' 4 ad almeno il 55%) e alberi di profondita' da 2 a 4 (nessuna sovrapposizione; le frecce possono attraversare schede), un elenco di 14, 30 e 60 liste con nome (nessuna freccia di variabile sopra una scheda altrui, anche passo per passo avanti e indietro), un `SimpleNamespace` aperto accanto a una lista, e due `SimpleNamespace` aperti uno dopo l'altro in entrambi gli ordini (l'ispettore mostra tutte le righe raggiungibili, nessuna scheda si sposta), una lista concatenata costruita passo per passo da zero (nodi impilati nella corsia, nessuna freccia sopra una scheda), anche con le schede della classe e dei suoi metodi accanto, e un albero costruito allo stesso modo (nessuna sovrapposizione), un elenco di istanze (le frecce degli elementi restano curve) e una scheda spostata per crescere che torna al suo posto tornando al passo, e un dizionario di 5 e di 10 voci con chiavi descrittive seguito da un'altra scheda (nessuna sovrapposizione, Adatta alla finestra le contiene) e salti con Vai al passo tra passi uguali ai due lati di un valore che si allarga (la freccia parte dal punto del suo riferimento anche se la scheda non cambia dimensione).

### 6.3 Tema e stile

- **Token**: variabili CSS per i temi chiaro e scuro, con un solo colore d'accento.
- **Colori semantici**: rosso per le eccezioni, ambra per i valori cambiati.
- **Font**: Inter e JetBrains Mono, inclusi nell'app senza rete.
- **Temi Monaco**: derivati dagli stessi token.

### 6.4 Scorciatoie

| Azione | Tasto |
|---|---|
| Esegui / Stop | Ctrl/Cmd+Enter / Esc |
| Passo avanti / indietro | Freccia destra / sinistra |
| Step over / Step out | Alt+destra / Shift+Alt+destra |
| Primo / ultimo passo | Home / End |
| Riproduci / pausa | Spazio |
| Prossimo / precedente breakpoint | F8 / Shift+F8 |
| Vai al passo | Ctrl/Cmd+G |
| Salva | Ctrl/Cmd+S |

Le frecce controllano la timeline solo quando il focus non e' nell'editor.

## 7. Distribuzione

- **Bundle**:
  - Windows: NSIS (x64).
  - macOS: DMG (aarch64 e x86_64), firma ad hoc (`signingIdentity: "-"`).
  - Linux: AppImage, deb e rpm (x86_64).
- **CI** (`ci.yml`, a ogni push):
  - lint (ruff, eslint, clippy);
  - pytest su Python 3.9-3.14 x tre sistemi operativi;
  - cargo test, vitest;
  - e2e su Linux in CI (job `e2e` di `ci.yml`); su Windows a mano prima del rilascio, dalla lista scritta (`docs/manual-checks.md`).
- **Release** (`release.yml`, sui tag `v*`):
  - `tauri-action` (versione fissata) su quattro gambe con etichette esplicite, mai `-latest`: `windows-2025`, `macos-15` (aarch64, `--target aarch64-apple-darwin`), `macos-15-intel` (x86_64, costruito e avviato su Intel) e Linux in un container `ubuntu:22.04` su un host `ubuntu-24.04` (glibc 2.35 come minimo; il runner 22.04 viene ritirato in aprile 2027). Il job `version` controlla che il tag corrisponda alla versione dell'app (`scripts/check-version.mjs`); un push su `release-dry-run/**` e' una prova a vuoto che crea una bozza `dry-run-<id>` da cancellare;
  - per ogni target, `fetch-python.mjs` scarica l'archivio Python corrispondente;
  - dopo ogni `tauri build`, `scripts/check-bundle.mjs` apre ogni installer e fallisce se i file del tracer (`run.py` e `stepscope_tracer/*.py`) non hanno gli stessi nomi e lo stesso SHA-256 di `tracer/` (un installer costruito prima di una modifica del tracer non passa);
  - la release viene creata come bozza, con `latest.json` per l'updater.
- **Updater**:
  - `tauri-plugin-updater` con endpoint `https://github.com/<owner>/stepscope/releases/latest/download/latest.json`;
  - gli artefatti sono firmati con una chiave minisign gratuita (`tauri signer generate`), con la chiave privata nei secret di GitHub. Questa firma e' separata dalla firma del codice e non costa nulla;
  - con deb e rpm l'app mostra solo un avviso con il link alla release: il plugin potrebbe installarli, ma la scelta di mostrare l'avviso e' del prodotto.

## 8. Test

| Livello | Strumento | Casi principali |
|---|---|---|
| Tracer | pytest | aliasing e copia; stabilita' degli `oid` e nessun riuso; ricorsione profonda; generatori; eccezioni catturate e non; errori di sintassi; `input()`; output per passo; soglia e ripresa; progetto su piu' file; callback da codice di libreria; oggetti con `__repr__` e `__getattr__` ostili; `__slots__`; numpy e pandas (job con le librerie installate); primitivi in modalita' heap |
| Oracolo | pytest (`tracer/tests/test_oracle.py`, 3.9-3.14) | Ogni programma di `tracer/tests/oracle/corpus` (38, tra cui i casi di Gabriele: default mutabili, chiusure, comprehension a livello modulo) gira due volte con lo stesso interprete: sotto il tracer (stato di ogni passo ricostruito da keyframe e delta) e sotto un oracolo indipendente (`oracle/oracle.py`: `sys.settrace` che legge `f_locals`, `f_globals`, lo spazio dei nomi dei corpi di classe, i default e le celle delle funzioni, senza importare il tracer). L'oracolo non applica nessuna regola di Stepscope: riporta ogni nome che Python tiene (dunder, moduli importati, il `.0` di una generator expression, la cella `__class__` implicita), le locali di un generatore, lo stato che l'oggetto generatore dichiara, i campi `args`, `__cause__` e `__context__` delle eccezioni utente, e le variabili di una comprehension in linea (3.12+) come chiavi `comp:<nome>`. I due stati si confrontano passo per passo (frame, variabili, grafo dei riferimenti a meno di isomorfismo, contenuto degli oggetti con default e celle delle funzioni, valore di ritorno, stdout). Una differenza che non e' in `oracle/allowed.py` fa fallire il caso del programma, con programma, passo, riga e i due valori. `ALLOWED` elenca soltanto le differenze che restano per scelta di progetto (nomi dunder non mostrati, schede di classe senza dunder fino al giro del layout stile Python Tutor, locali di un generatore, moduli importati, la variabile di una funzione omonima di quella di una comprehension in linea (Python non la lascia leggere), StopIteration di fine `yield from`, `property` e traceback opachi, cella `__class__`, `__context__` come lo stampa Python, e su Python 3.12.0-3.12.9 le variabili di comprehension dei corpi di modulo e di classe: CPython riscrive `f_locals` dopo una chiamata di trace e sovrascriverebbe la variabile, quindi ne' il tracer ne' l'oracolo lo leggono e l'oracolo la segna come non leggibile, vedi docs/known-issues.md), ciascuna con la regola PRD/TDD, il programma, il tipo di differenza e, se serve, le versioni di Python (o l'intervallo di patch) a cui si applica. Una voce che non corrisponde a nessuna differenza di uno dei suoi programmi, sulle versioni a cui si applica, fa fallire il test (voce superata); non esiste un elenco di bachi da sistemare. Restano fuori, perche' nessuno dei due li legge: i valori che l'interprete tiene solo sul proprio stack (il valore di ritorno che attende un `finally`, la copia di lista che un `for` percorre) |
| Formato | pytest + vitest | Una traccia di riferimento generata dal tracer viene ricostruita sia in Python (helper di test) sia in TypeScript, con esito identico |
| Rust | cargo test | Query su database di esempio; `find_step` per riga, breakpoint, step over e step out; runner con processo reale: input, stop, limit, crash |
| Frontend | vitest + Testing Library | Ricostruzione e cache; stabilita' del layout tra passi; parita' delle chiavi `en`/`it`; scorciatoie |
| E2E | WebdriverIO + tauri-driver (Linux in CI; Windows a mano prima del rilascio) | Apri esempio, Esegui, naviga, verifica variabile e freccia; Stop su ciclo infinito; `input()` |
| Prestazioni | `scripts/bench` | Fibonacci ricorsivo (circa 1M passi), costruzione di una lista da 100k elementi, programma con dizionari; misura passi/s, dimensione del database, latenza di `get_steps` e di ricostruzione. I risultati verificano N1, N2 e N5 |

`npm run e2e` (cartella `e2e/`): `run.mjs` compila l'app in debug senza bundle (`tauri build --debug --no-bundle`) e lancia WebdriverIO (runner locale, mocha) con `wdio.conf.mjs`; su Linux senza display passa da `xvfb-run`. La configurazione avvia `tauri-driver` (`~/.cargo/bin`, che usa `WebKitWebDriver`) e lo ferma alla fine; `run.mjs` sceglie per ogni esecuzione due porte libere (`--port`, `--native-port`, passate con `STEPSCOPE_E2E_PORT` e `STEPSCOPE_E2E_NATIVE_PORT`) e serializza la compilazione con due file di lock (`node_modules/.e2e-build.lock` per la worktree, perche' vite non regge due build insieme; `<cartella target>/.stepscope-e2e.lock` per chi condivide `CARGO_TARGET_DIR`), cosi' piu' `npm run e2e` possono girare insieme (`node e2e/concurrent-check.mjs` ne lancia due). Dopo la build `run.mjs` legge la cartella target di Cargo da `cargo metadata` (rispetta `CARGO_TARGET_DIR`) e copia binario e `resources` in `<cartella temporanea>/target/debug/`, con un file `.cargo-lock` vuoto (Tauri cerca `resources` accanto al binario solo in una cartella di output di Cargo, altrimenti cerca in `/usr/lib/Stepscope`); `wdio.conf.mjs` avvia quella copia (`STEPSCOPE_E2E_APP`; senza, `src-tauri/target/debug/stepscope` per `wdio run` a mano), e la cartella temporanea e' quella creata da `run.mjs` (`STEPSCOPE_E2E_SCRATCH`); i dati dell'app (venv Python, tracce, storage di WebKit) stanno in una cartella temporanea, non in quella dell'utente. Ogni spec parte con impostazioni e sessione vuote: l'hook `beforeSession` di `wdio.conf.mjs` svuota, nelle cartelle dell'app sotto `data/` e `config/` della cartella temporanea (storage di WebKit e ogni file di store), tutto tranne `runtime/` e `env/` (la copia di Python da 110 MB si paga una volta per esecuzione). Le spec `isolation-a.spec.mjs` e `isolation-b.spec.mjs` lo verificano: la prima scrive `localStorage["stepscope.probe"]`, `probe.json` nella cartella di configurazione dell'app e un file `probe-kept` in `env/`, la seconda controlla che i primi due non ci siano piu' e che il terzo ci sia ancora. I dialoghi nativi non sono pilotabili: una spec apre il suo programma da un file scritto sotto `$HOME`, messo in `localStorage` (`stepscope.recent`) e aperto dal menu Recenti. Per lo stesso motivo la scheda di esempio (`untitled.py`, mai salvata) non si esegue nel test: Run aprirebbe il dialogo "Salva". La spec `stop-loop.spec.mjs` esegue `while True: time.sleep(0.01)`, preme Stop e verifica lo stato Stopped, che nessun processo con `STEPSCOPE_RUN=<cartella temporanea dell'esecuzione>/...` sia rimasto (scansione di `/proc`, solo Linux; `wdio.conf.mjs` passa la cartella con `STEPSCOPE_E2E_SCRATCH`) e che si possa tornare indietro sui passi registrati. `wdio.conf.mjs` passa a `tauri-driver` (e quindi all'app) `PIP_NO_INDEX=1` e `PIP_FIND_LINKS=<cartella temporanea>/wheels`: pip non raggiunge mai un indice di pacchetti. Le spec cercano testi inglesi ("Run", "Finished"): `driverEnv` (`e2e/env.mjs`, usata da `wdio.conf.mjs`) imposta nell'ambiente di `tauri-driver` `LANG=C.UTF-8`, `LC_ALL=C.UTF-8` e `LANGUAGE=en`, qualunque sia la lingua dell'host (`scripts/e2e-env.test.ts`). La spec `packages.spec.mjs` scrive in `before` la wheel `stepscope_probe-1.0-py3-none-any.whl` (un archivio zip senza compressione costruito a mano, con un modulo `VALUE`), apre la scheda Packages, scrive `stepscope-probe`, preme Install, attende "Installed", verifica che l'elenco contenga `stepscope-probe 1.0` ed esegue un file `import stepscope_probe; print(stepscope_probe.VALUE)` con l'interprete Stepscope: la console mostra il valore. La spec `main-flow.spec.mjs` verifica la scheda di esempio, poi esegue lo stesso programma da file, naviga con le frecce, legge il valore di una variabile a un passo scelto e la freccia da una variabile alla scheda del suo oggetto. La spec `numpy-venv.spec.mjs` (criterio 3 del PRD) richiede `uv` nel `PATH`: nel `before` (timeout 300 s) crea con `uv venv --python 3.13` un venv in una cartella temporanea sotto `$HOME` (`ac3.py` sta nella stessa cartella, fuori dal venv) e vi installa numpy e pandas con `uv pip install`; senza `uv` fallisce con un messaggio che lo dice. Apre `ac3.py` dal menu Recenti, sceglie "Custom path..." con il percorso del python del venv cosi' come creato, esegue, va all'ultimo passo e verifica la scheda ndarray (chip `(2, 3)` e `int64`, celle da 0 a 5) e quella DataFrame (colonne `x`/`int64` e `y`/`float64`); come controllo negativo sceglie la voce Stepscope e verifica che l'esecuzione finisca con `ModuleNotFoundError: No module named 'numpy'`. La spec `n2.spec.mjs` (N2 nell'app vera, WebKitGTK) misura il passo in cache con i 621 oggetti in vista: stampa il p95 di ogni serie e la mediana, e fallisce se la mediana non e' sotto `16 ms x STEPSCOPE_N2_SCALE`. Nel passo e2e di GitHub CI (`ci.yml`, scala 3) `STEPSCOPE_N2_REPORT=1` la fa stampare il p95 senza fallire per il budget, perche' i runner condivisi sono troppo instabili (la mediana dei p95 dello stesso commit andava da 32 a 114 ms contro 48); in locale e sulla macchina di riferimento fallisce come prima, e `npm run browser-check` tiene i suoi controlli N2 (`n2Failure` in `e2e/n2.spec.mjs`, `scripts/viz-geometry.test.ts`).

Su macOS l'e2e non e' automatizzato: tauri-driver supporta solo Linux e Windows. La verifica su macOS e' manuale prima di ogni release, con la checklist dei criteri di accettazione del PRD.

## 9. Verifiche iniziali

Ipotesi da confermare all'inizio dello sviluppo, prima di costruire sopra:

1. **Velocita' del tracer (N5)**: benchmark del prototipo `settrace` con delta.
   - Se e' sotto l'obiettivo, su Python 3.12+ si passa a `sys.monitoring`, mantenendo `settrace` per 3.9-3.11.
2. **macOS**: un'app firmata ad hoc che include Python nelle risorse puo' avviare `python3` dopo l'approvazione in Privacy e sicurezza, su Apple Silicon e su Intel.
3. **AppImage**: avvio del Python incluso dal mount in sola lettura e creazione del venv in `<app_data>`.
4. **Windows**: `os.dup2` e redirezione dei descrittori con l'interprete incluso e con quello di python.org.

## 10. Ordine di implementazione

Una sola release finale (1.0.0); l'ordine interno serve solo a costruire su basi verificate.

1. Tracer, formato e test pytest, benchmark (verifica 9.1).
2. Scheletro Tauri, runner, lettura della traccia, Python incluso (verifiche 9.2-9.4).
3. Editor, visualizzazione, timeline, ricostruzione dello stato.
4. Console, input, albero delle chiamate, problemi, breakpoint, navigazione avanzata.
5. Interpreti, pacchetti, viste numpy e pandas.
6. Impostazioni, i18n, temi, esportazione, ripristino della sessione.
7. CI, release, updater, README con istruzioni di installazione per app non firmate.
8. E2E, prestazioni, verifica dei criteri di accettazione su tutti e tre i sistemi.
