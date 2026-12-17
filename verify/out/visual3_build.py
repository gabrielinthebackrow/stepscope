# Builds verify/out/visual-3.json (visual review of the shots of 9 corpus programs). Data written by hand after viewing each shot.
import json, os
S = "/root/.cache/stepscope-work/verify/shots/"
OUT = os.path.join(os.path.dirname(__file__), "visual-3.json")

def yn(v, why): return {"value": v, "why": why}
def shot(prog, step, true_state, trap, confusing, new, pt=True, full=False):
    d = {"step": step, "image": f"{S}{prog}/st-step{step}.png", "image_full": f"{S}{prog}/st-step{step}-full.png"}
    if pt: d["pt_image"] = f"{S}{prog}/pt-step{step}.png"
    d.update({"true_state": true_state, "trap_understandable": trap, "confusing": confusing,
              "new_problems": [{"severity": s, "text": t} for s, t in new]})
    return d

STEP0 = (3, "Step 0 is the module 'call' event, reported on line 1, which is the comment '# trappola: ...': the editor highlights a comment and the empty Global frame says 'line 1' although nothing runs there (every program; cosmetic).")
FLASH = "Objects that come back after an inlined comprehension flash amber as changed. src/viz/diff.ts:39 counts an object that is new compared to the previous step as changed, so the whole heap is reported as changed, although Python changed nothing. This is a secondary symptom of the comprehension bug (tracer.py FrameEntry.variables) and goes away with that fix; no separate fix is needed, but a test of the fix should check that no flash happens."
EXC = "A caught exception at its own step appears only as a dashed underline in the editor (its text is in a hover tooltip) and a red tick on the timeline. The viz pane shows nothing, so a screenshot or a quick look does not show which exception was raised or its message."

programs = {}

p = "04_default_mutabile"
programs[p] = {"trap": "mutable default argument shared between calls; trap: second call of aggiungi (lista already holds 'mela')", "shots": [
 shot(p, 0, yn("yes", "module call event, no variables yet; oracle identical."),
      yn("n/a", "nothing defined yet."), [], [STEP0], pt=False),
 shot(p, 2, yn("no", "Python holds aggiungi.__defaults__ = ([],): the default list already exists and is reachable from the function (oracle: function defaults {lista: ->list []}). Stepscope shows only the function card 'aggiungi(elemento, lista)' and no list (04#2)."),
      yn("no", "Nothing in the picture says a list was created once at def time. PT shows 'default arguments: lista -> empty list'."),
      ["function card signature 'aggiungi(elemento, lista)' drops '=[]': lista reads like a required parameter"],
      [(2, "Function card has no defaults (04#2, encoder.py _function never reads __defaults__)."),
       (3, "The signature on the card does not mark which parameters have a default (not even 'lista=…'), so the card gives no hint that a default object exists.")]),
 shot(p, 7, yn("no", "the list ['mela'] is referenced by a AND by aggiungi.__defaults__[0]; Stepscope draws only a -> list (oracle has the function -> list edge)."),
      yn("no", "the reference that makes the next call reuse the list (function -> default) is missing, so the student cannot predict step 8. PT draws both arrows into the list."),
      ["list card 'len 1 \"mela\"' looks owned by a alone"],
      [(2, "Missing function -> default-list arrow (04#2).")]),
 shot(p, 8, yn("no", "frame aggiungi {elemento='pera', lista -> same list as a} is right, but the default edge from aggiungi to the list is missing (04#2)."),
      yn("partly", "the surprise is visible (lista and a converge on the same ['mela'] list), but not its cause: the call is aggiungi(\"pera\") with no list argument, and nothing shows lista came from the default. A learner could think lista is bound to a."),
      ["the aggiungi frame header 'line 2' (call event on the def line)", "lista's arrow joins a's arrow with no hint that it is the default value"],
      [(2, "Origin of lista invisible: no default on the function card (04#2)."),
       (3, "A parameter bound from its default is drawn exactly like one bound from an argument.")]),
 shot(p, 19, yn("no", "a, b -> same list ['mela','pera'], c -> ['kiwi'], Returns None: correct; the default edge aggiungi -> ['mela','pera'] is still missing (04#2)."),
      yn("partly", "aliasing a/b is visible (two arrows into one card), but the console line '([\"mela\", \"pera\"],)' (aggiungi.__defaults__) prints a value that the picture never linked to the function."),
      ["'Returns None' row on the Global frame (module return) looks like a function return", "console shows __defaults__, card does not"],
      [(2, "Same as 04#2: the last line prints state the picture never showed.")]),
]}

p = "08_lambda_ciclo_late"
programs[p] = {"trap": "lambda in a loop, late binding (free i is 2 for all) vs default i=i; trap: the print line, tardi gives [2, 2, 2]", "shots": [
 shot(p, 0, yn("yes", "module call event; oracle identical."), yn("n/a", "nothing defined yet."), [], [STEP0], pt=False),
 shot(p, 6, yn("no", "subito[0] holds the default i=0 (oracle defaults {i: 0}); Stepscope's card is '<lambda>(i)' with no value. tardi[0] '<lambda>()' is right (no default, no cell: module-level i is a global)."),
      yn("no", "the difference between the two lambdas is reduced to '()' vs '(i)'; the value 0 captured by i=i is invisible. PT shows 'default arguments: i 0'."),
      ["lambda cards sit in a far-right column, ~400 px of empty grid away from their lists at 71% Fit, joined by long curves", "cards say only 'lambda line 5' / 'lambda line 6'"],
      [(2, "No default i=0 on subito[0] (08#2)."),
       (3, "Column 2 of the layout starts ~970 px from the left (at 100%) even for tiny heaps, so Fit drops to 62-71% and text becomes ~7 px (also 24; Gabriele saw 54% on trappole).")]),
 shot(p, 13, yn("no", "i=2, tardi/subito and six lambdas are right, but subito's defaults 0, 1, 2 are missing (08#2-4)."),
      yn("no", "three '<lambda>()' and three identical '<lambda>(i)': nothing says subito[k] will return k while tardi[k] returns the global i. This is the last step before the trap and the information that decides it is not shown."),
      ["lambdas are stacked in creation order, interleaving tardi/subito (line 5, 6, 5, 6, 5, 6), so the six arrows from the two lists cross each other; ownership can only be read from the line badge"],
      [(2, "Defaults 0/1/2 missing: the three subito cards are indistinguishable (08#2-4)."),
       (3, "Children of two sibling lists are interleaved in one column instead of grouped per list, which produces six crossing arrows.")]),
 shot(p, 15, yn("no", "Python's module namespace still holds tardi, subito, i=2 and the comprehension variable f (oracle; PT shows tardi, subito, i=2). Stepscope's Global frame shows only f and the heap has 1 lambda instead of 8 (08#6-8, steps 14-25)."),
      yn("no", "this is the moment the lambda reads the global i=2, and i is shown nowhere: not in the Global frame (dropped) and not in the '<lambda>' frame (empty, correctly). The late-binding explanation is unreadable."),
      ["empty '<lambda>' frame with no link to the function object it runs", "f -> lambda card routed far right over the top", "nothing says f is tardi[0]"],
      [(1, "Globals dropped during a module-level inlined comprehension (08#6-8)."),
       (3, "A frame is not linked to the function object it executes (no arrow or highlight from '<lambda>' frame to f's card).")]),
 shot(p, 26, yn("no", "globals back and correct (i=2, [2,2,2] printed); subito defaults still missing (08#9-11)."),
      yn("partly", "console '[2, 2, 2]' next to i=2 explains tardi; subito's coming [0, 1, 2] is not predictable from the cards."),
      ["6 of 7 cards and the value of i flash amber as changed; only tardi[2] (held by f during the comprehension) stays plain. Nothing changed in Python between steps 25 and 26"],
      [(3, FLASH), (2, "Defaults missing (08#9-11).")]),
 shot(p, 28, yn("no", "Global frame shows only f (oracle: tardi, subito, i=2, f); subito[0]'s default i=0 missing. Frame '<lambda>' {i: 0} is right."),
      yn("partly", "the frame shows parameter i=0, so subito[0] returning 0 is visible, but the contrast that is the point (local parameter i=0 vs global i=2) is lost because the global i is hidden, and the 0 has no visible origin."),
      ["the frame title '<lambda>' is the same as for the tardi lambdas; only 'line 6' tells them apart", "f's card '<lambda>(i)' shows no default"],
      [(1, "Globals dropped (08#13-16)."), (2, "Default missing (08#13-16).")]),
 shot(p, 43, yn("no", "i=50, '<lambda>' frame Returns 50: correct; subito defaults missing (08#17-19)."),
      yn("yes", "for tardi: 'Returns 50' next to global i=50 shows late binding. The coming subito[0]() -> 0 is not predictable from its card."),
      ["the '<lambda>' frame does not say which lambda (tardi[0]) runs", "71% Fit: the return value is ~7 px"],
      [(2, "Defaults missing (08#17-19).")]),
 shot(p, 47, yn("no", "final state correct except subito defaults (08#17-19)."),
      yn("partly", "console '50 0'; the 50 matches i=50 on screen, the 0 is unexplained by the picture."),
      ["six cards differ only by the line badge", "crossing arrows (see step 13)"],
      [(2, "Defaults missing.")]),
]}

p = "12_comprehension_classe"
programs[p] = {"trap": "comprehension in a class body cannot see class variables (except the first iterable); trap: line with lista2, NameError caught", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 6, yn("yes", "class body namespace {base: 10, valori: [1,2,3]} (dunders __module__, __qualname__, __firstlineno__ hidden, as designed); oracle identical; checked by probe (verify/probe/visual3_classbody.py)."),
      yn("n/a", "before the trap."),
      ["the class-body frame is titled 'Prova' like a function call; nothing says it is the namespace that will become the class"],
      [(3, "Class-body frames are not marked as such (e.g. 'class Prova (body)').")], pt=False),
 shot(p, 7, yn("no", "the class namespace still holds base=10 and valori (probe on 3.13.18: f_locals is a FrameLocalsProxy with only 'v' during the inlined comprehension; the namespace dict keeps base, valori). Stepscope shows Prova = {v: 1} and the list valori leaves the heap while being iterated. The oracle has the same blind spot (12#new1)."),
      yn("no", "worse than missing: v appears as a variable of Prova, which suggests the comprehension runs inside the class namespace, the opposite of the real rule. base disappears."),
      ["'v' listed in the Prova frame as if it were a class attribute", "the list valori that the comprehension iterates over vanishes"],
      [(1, "Class-body frame replaced by the comprehension's fast locals (12#new1, steps 7-9 and 12-13).")], pt=False),
 shot(p, 11, yn("yes", "Prova {base: 10, valori, ok: [2,3,4]}; oracle identical."),
      yn("yes", "base=10 is visibly in Prova right before line 7, which sets up the surprise."), [], [], pt=False),
 shot(p, 12, yn("no", "at the NameError the namespace still holds base, valori, ok; Stepscope shows Prova = {v: 1} and an empty heap (12#new1)."),
      yn("no", "misleading: the picture says 'base is gone, hence NameError', while the real reason is that the comprehension scope cannot see the class scope although base IS there. The exception text itself is not in the viz pane."),
      ["only a dashed underline on line 7 and a red timeline tick mark the NameError; its message is a hover tooltip"],
      [(1, "Same as step 7 (12#new1): the state shown supports the wrong explanation."), (3, EXC)], pt=False),
 shot(p, 15, yn("yes", "Prova {base, valori, ok, e -> NameError(\"name 'base' is not defined\")}; oracle identical."),
      yn("yes", "the NameError card says base is not defined while base=10 is two rows above in the same frame: the paradox is visible."), [], [], pt=False),
 shot(p, 18, yn("yes", "Prova class {base: 10, valori, ok, lista2: 'NameError'}; e deleted at the end of except (correct). PT's __exception__ and dunders are PT noise."),
      yn("yes", "lista2 = \"NameError\" on the class card."),
      ["the class card sits below the two lists it references; its arrows go right and loop back up into the lists"],
      [(3, "Back-looping orthogonal arrows from a class card to cards placed above it.")]),
]}

p = "16_generatore_send"
programs[p] = {"trap": "generator send() and state; trap: the line g.send(10), the yield expression receives 10", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 3, yn("yes", "media function, g generator 'created'; oracle identical (PT shows only 'generator instance')."),
      yn("n/a", "before next(g)."),
      ["the function card 'media()' does not say it is a generator function", "three different things are called 'media': the function, the generator card, and later a local variable"],
      [(3, "Function cards do not mark generator functions.")]),
 shot(p, 10, yn("yes", "frame media {totale 0, n 0, media None}, yield value None, g suspended; oracle identical."),
      yn("partly", "the value given by the first yield (None) is shown, but under the label 'Returns'."),
      ["'Returns None' on a yield: the frame is suspended, not finished", "the media frame is not linked to g's card"],
      [(3, "The return-event row is labelled 'Returns' also for a yield (the generator card already knows it is 'suspended')."),
       (3, "A generator's frame is not linked to its generator object.")]),
 shot(p, 11, yn("yes", "matches the oracle model (name + state). Python itself also holds g.gi_frame with totale=0, n=0, media=None, paused at line 7 (16#new1)."),
      yn("no", "at g.send(10) the card says only 'suspended': not where it is paused nor its running total. The only cue is a faint previous-line marker on line 7 in the editor."),
      ["generator card 'media / suspended' with no locals and no paused line"],
      [(2, "Suspended generator locals and paused line not shown (16#new1). Classified as sev 3 in classified-3.json; for this program it hides the point (what send() resumes), so 2 here.")]),
 shot(p, 13, yn("yes", "x=10 just received, g running; oracle identical."),
      yn("yes", "x = 10 flashes in the media frame right after g.send(10)."), ["frame still not linked to g"], []),
 shot(p, 18, yn("yes", "totale 10, n 1, media 10.0, x 10, yield 10.0, suspended; oracle identical."),
      yn("yes", "10.0 is the value of the yield."), ["'Returns 10.0' label on a yield again"], []),
 shot(p, 29, yn("yes", "GeneratorExit raised at line 7 by g.close(); g 'running' (close throws into the frame); oracle identical."),
      yn("n/a", "after the trap."),
      ["GeneratorExit visible only as a dashed underline on line 7 + red tick"], [(3, EXC)]),
 shot(p, 31, yn("yes", "g finished; oracle identical."), yn("yes", ""), [], []),
]}

p = "20_ereditarieta_super"
INIT = "Class cards hide __init__ and every other dunder method: encoder.py:427 (_class) filters is_dunder(k). TDD 4.4 (docs/TDD.md:130) says the class card lists 'metodi e attributi di classe'; TDD:121 excludes dunder names only for the Global frame. In this program the method the trap is about (super().__init__) is on neither card, and an overridden __init__/__str__/__eq__ is invisible in any OOP program. classified-3.json files it under 20#new2 as (d) design; I rate it 2 for this program."
programs[p] = {"trap": "super() and method resolution order; trap: inside Figlio.__init__ after super().__init__ (dict of the instance)", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 12, yn("yes", "class body Figlio {descrivi} returns its __classcell__ (oracle repr '<cell: empty>'; Stepscope '<cell>'). Base card {descrivi} lacks __init__ (see new problem)."),
      yn("n/a", "class definitions."),
      ["an opaque 'cell <cell>' card as the Returns of the class body: an implementation detail of super() with no meaning for a learner"],
      [(3, "20#11: class body return value shown as an opaque cell."), (2, INIT)], pt=False),
 shot(p, 13, yn("partly", "Base, Figlio(Base), their descrivi are right; Python's Base.__dict__ and Figlio.__dict__ also hold __init__ (hidden), and Figlio.descrivi has a __class__ cell (20#13, d)."),
      yn("no", "neither class card has an __init__, so the learner cannot see that Figlio overrides __init__ and that super() will reach Base's. PT shows both __init__ (with noise __firstlineno__, __static_attributes__)."),
      ["inheritance is only the text '(Base)' on the Figlio card, no link to the Base card"],
      [(2, INIT)]),
 shot(p, 17, yn("yes", "two frames: Figlio.__init__ {self, x 1, y 2} and Base.__init__ {self, x 1}, both self -> the empty Figlio instance; oracle identical."),
      yn("partly", "shared self is visible, but both frames are titled '__init__': which class each belongs to is readable only from line badges 10 and 4 (qualnames Figlio.__init__/Base.__init__ exist)."),
      ["two identical '__init__' frame titles", "the two self arrows run along the same vertical trunk to the instance"],
      [(3, "20#new2: frames named by co_name without class (use qualname)."), (2, INIT)]),
 shot(p, 19, yn("yes", "back in Figlio.__init__ at line 11, self = Figlio instance {x: 1}; oracle identical."),
      yn("yes", "x=1 is on the instance although Figlio.__init__ has not set anything yet: Base.__init__ did it via super()."),
      ["frame title '__init__' still without class"], []),
 shot(p, 28, yn("no", "Global frame shows only c -> Figlio; Python still holds Base, Figlio, f (oracle; PT shows them) (20#14/15/17)."),
      yn("no", "f and Base vanish during the MRO comprehension."),
      ["Figlio's card stays at its old slot with empty grid above it where Base and its method were"],
      [(1, "Globals dropped during a module-level inlined comprehension (20#14/15/17).")]),
 shot(p, 30, yn("no", "Global frame completely empty; Python holds Base, Figlio, f and the comprehension variable c = object (20#14/15/17 + 20#new1: c hidden by the library-class rule)."),
      yn("no", "the picture says the program has no state at all while it prints the MRO."),
      ["empty Global frame with only 'line 16'"],
      [(1, "Same root cause as step 28."),
       (3, "A variable whose value is a hidden library object (object) disappears entirely: no row with a placeholder.")]),
 shot(p, 31, yn("yes", "Base, Figlio, f {x 1, y 2}, Returns None; only the d-class __class__ cell differs from the oracle."),
      yn("partly", "the instance with x and y is clear; the MRO is only in the console."),
      ["every card flashes amber as changed after the comprehension", "the Figlio and f arrows share one vertical trunk at the same x, so it is hard to tell which ends at the class and which at the instance"],
      [(3, FLASH), (3, "Arrows from different variables to different cards share a vertical trunk.")]),
]}

p = "24_lista_per_n"
programs[p] = {"trap": "[[0]*3]*3 repeats the same inner list; trap: griglia[0][0] = 1 changes all rows", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 2, yn("yes", "griglia -> outer list with three references to one inner list [0,0,0]; oracle identical."),
      yn("partly", "there is correctly one inner card, but the three arrows from cells 0, 1, 2 overlap into what looks like one thick curve, so 'three references to the same list' must be guessed. PT draws three distinct arrows converging."),
      ["arrows from the 3 cells merge into one stroke", "inner list ~580 px (at 100%) right of the outer list with empty grid between; Fit gives 62%, digits ~7 px"],
      [(3, "Several arrows from adjacent cells to the same card are drawn as near-identical curves (no fan-out), which hides the aliasing that is the point of the program."),
       (3, "Wide column gap forces a low Fit zoom (see 08 step 6).")]),
 shot(p, 3, yn("no", "Global frame shows only _ = 0; Python still holds griglia and both lists (oracle; PT shows griglia) (24#3, steps 3-5)."),
      yn("no", "the object of the trap disappears for three steps."), ["empty heap"],
      [(1, "Globals dropped during a module-level inlined comprehension (24#3).")]),
 shot(p, 6, yn("yes", "griglia (one shared inner list) and giusta (three distinct inner lists); oracle identical."),
      yn("partly", "the contrast is there (1 card with merged arrows vs 3 cards with fanning arrows) but tiny at 62%."),
      ["all six cards flash amber: giusta's lists are new, but griglia's two lists existed unchanged since step 2"],
      [(3, FLASH)]),
 shot(p, 7, yn("yes", "shared inner list is now [1,0,0] (flashed); oracle identical."),
      yn("partly", "one card changes; 'all rows show 1' needs the three references, which look like one arrow."),
      ["merged arrows", "62% zoom"], []),
 shot(p, 9, yn("yes", "final state, Returns None; oracle identical."),
      yn("partly", "griglia's single [1,0,0] vs giusta's [1,0,0],[0,0,0],[0,0,0]; the console prints the full result."),
      ["merged arrows"], []),
]}

p = "28_eccezioni_finally"
PENDING = "The pending return value is invisible: after 'return \"try\"' (line 4) the frame jumps into finally with \"try\" waiting on the value stack, and in f(0) it is discarded by 'return \"finally\"'. Neither Stepscope, the oracle nor PT shows this (sys.settrace state has no access to it), but the trace could derive it (a line event on a return statement followed by a jump into finally), for example as a 'pending return' row. Without it the override, which is the trap, is only inferred."
programs[p] = {"trap": "finally runs even on return, and its return overrides; trap: f(0) returns 'finally' not 'try'", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 6, yn("yes", "frame f {n: 0} at line 4 'return \"try\"'; oracle identical."), yn("n/a", "before the jump into finally."), [], [], pt=False),
 shot(p, 9, yn("yes", "f {n: 0} Returns 'finally' at line 7; oracle identical."),
      yn("partly", "'finally' is the return value, but nothing on screen shows that 'try' was pending and was overridden."),
      [], [(2, PENDING)], pt=False),
 shot(p, 14, yn("yes", "f {n: 1} Returns 'try'; return event on line 6 (last line run in finally); oracle identical."),
      yn("yes", "the contrast with step 9 ('try' this time) is visible."),
      ["'Returns \"try\"' is shown while line 6 'if n == 0:' is highlighted: it looks as if line 6 produced 'try' (it came from line 4)"],
      [(3, "The return value is shown against the line of the return event, which after a finally is not the return statement that produced the value.")], pt=False),
 shot(p, 18, yn("yes", "ZeroDivisionError at line 11 in g {n: 0}; oracle identical."),
      yn("n/a", ""), ["the error is only a dashed underline + red tick; the viz shows a normal frame"], [(3, EXC)], pt=False),
 shot(p, 22, yn("yes", "g Returns -1 at line 17; console 'fine g 0'; oracle identical."),
      yn("yes", "finally ran (console) and the except's -1 is kept."),
      ["'Returns -1' against the highlighted print line 17 (value from line 13)"], [], pt=False),
 shot(p, 28, yn("yes", "f, g, Returns None; console 'finally try -1 2'; oracle identical."),
      yn("yes", "via the console."), [], [], pt=False),
]}

p = "32_dict_set_iterazione"
ITER = "The for loop's hidden iterable is not shown: list(d) at line 9 is a temporary copy held only on the value stack, and the dict iterator of line 4 is what raises. Neither the oracle nor PT shows it (it is outside the variables + reachable objects model of TDD 4.4), but the trap says 'iterate over a copy instead', and the copy is never on screen."
programs[p] = {"trap": "modifying a dict while iterating raises RuntimeError; iterate over a copy instead; trap: the first del inside the for over d", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 7, yn("yes", "d {a:1,b:2,c:3}, k='b', about to run line 6; oracle identical."), yn("n/a", ""), [], [], pt=False),
 shot(p, 9, yn("yes", "RuntimeError at line 4; d now has z:0 (len 4), k='b'; oracle identical."),
      yn("partly", "d len 4 with the new 'z' is visible, but the exception itself is not in the viz pane, and the z entry no longer flashes (it was added at step 8)."),
      ["exception only as a dashed underline on 'for k in d' + red tick"], [(3, EXC)], pt=False),
 shot(p, 11, yn("yes", "e -> RuntimeError('dictionary changed size during iteration') card (repr; PT shows str, 32#2); oracle identical."),
      yn("yes", "the message is readable in the card."), [], [], pt=False),
 shot(p, 14, yn("yes", "d 4 entries, k='a', errore='RuntimeError', at 'del d[k]'; oracle identical."),
      yn("partly", "the picture cannot explain why deleting now is safe: the copy list(d) being iterated is not shown."),
      [], [(2, ITER)], pt=False),
 shot(p, 26, yn("yes", "d {b:2, c:3}, s {1,2,3}, k='z' (left over from the loop), Returns None; oracle identical."),
      yn("yes", "d len 2."), [], [], pt=False),
]}

p = "36_fstring"
programs[p] = {"trap": "f-string evaluates at that moment, later rebinding does not change it; trap: msg keeps the old nome", "shots": [
 shot(p, 0, yn("yes", "module call event."), yn("n/a", ""), [], [STEP0], pt=False),
 shot(p, 4, yn("yes", "nome 'Anna', eta 20, msg 'Anna ha 20 anni' (flashed); oracle identical."), yn("n/a", ""), [], [], pt=False),
 shot(p, 5, yn("yes", "nome 'Luca' (flashed), msg unchanged; oracle identical."),
      yn("yes", "nome changes, msg does not: exactly the trap."), [], [], pt=False),
 shot(p, 8, yn("yes", "msg2 \"  'Luca' 0021 3.14 nome='Luca'\", modello 'Luca e 20', Returns None; oracle identical."),
      yn("yes", ""),
      ["msg2 wraps mid-token ('nome=\\'L' / 'uca\\''), although there is room to the right", "the two leading spaces from :>8 padding are hard to see after the opening quote"],
      [(3, "Long string values in a frame row wrap at a character boundary inside a token instead of widening the frame or eliding.")], pt=False),
]}

summary = {
 "note": "Visual review of the Stepscope shots (and PT shots when present) of 9 programs. true_state is checked against verify/out/raw/<name>.oracle.json and, where the oracle shares the blind spot (12), against a CPython 3.13.18 probe (verify/probe/visual3_classbody.py). Severity: 1 wrong state, 2 missing information that hides the point of the program, 3 confusing presentation. The Fit zoom differs between shots because the shot script (verify/shotscript/st_shots.mjs:41) presses Fit for every shot, so zoom jumps between shots are not an app problem. The low Fit values are an app problem: they come from the layout.",
 "main_findings": [
  "Wrong state (sev 1), comprehension bug: confirmed in 08 (steps 14-25, 27-38), 20 (28-30), 24 (3-5) and in a class body in 12 (7-9, 12-13). In 12 the oracle shares the blind spot, so the diff missed it. In 12 the picture also suggests the wrong explanation of the trap (Prova = {v} at the NameError).",
  "Secondary symptom of the same bug: after the comprehension every returning object flashes amber as 'changed' (08 step 26, 20 step 31, 24 step 6), a false change cue (diff.ts:39 'new = changed').",
  "Missing defaults (sev 2): 04 and 08 are unreadable. In 04 nothing explains why lista already holds 'mela'. In 08 the three subito lambdas are identical cards. PT shows them in both.",
  "NEW sev 2: class cards hide __init__ and all dunder methods (encoder.py:427 is_dunder in _class), against TDD 4.4 'metodi e attributi di classe'. In 20 the method the trap is about is on no card; classified-3 filed it as design (20#new2).",
  "NEW sev 2 (model limitation, PT and oracle blind too): invisible interpreter temporaries that are the point of the program: the pending return 'try' overridden by finally (28) and the list(d) copy being iterated (32). The suspended generator's locals (16#new1) rise to sev 2 for 16.",
  "NEW sev 3: a caught exception at its step appears only as a dashed underline (message in a hover) and a timeline tick; the viz pane shows nothing (12, 16, 28, 32).",
  "NEW sev 3: frames are not linked to what they execute: '<lambda>' frames (08), the generator frame vs g (16), two '__init__' frames without class (20). 'Returns' is also used for a yield (16) and shown against the finally line rather than the return statement (28).",
  "NEW sev 3 layout: column 2 starts far right, so Fit goes to 62-71% for 5-7 small cards (08, 24). Arrows from adjacent cells to one card merge into one stroke, which hides the 3-way aliasing that is the point of 24. Children of sibling lists are interleaved in one column with crossing arrows (08). Long strings wrap mid-token (36).",
  "Programs whose picture is right and readable at the trap: 12 at steps 15/18, 16 at 13/18, 20 at 19, 28 at 9/14, 32 at 11, 36 at 5."
 ]}

out = {"summary": summary, "programs": programs}
with open(OUT, "w") as f:
    json.dump(out, f, indent=1, ensure_ascii=False)
n = sum(len(v["shots"]) for v in programs.values())
missing = [s[k] for v in programs.values() for s in v["shots"] for k in ("image", "image_full", "pt_image") if k in s and not os.path.exists(s[k])]
print("shots", n, "missing files", missing)
