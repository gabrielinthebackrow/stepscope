# Checks done by hand

CI runs the end-to-end specs (`npm run e2e`, WebdriverIO and tauri-driver) on Linux only. Windows is checked by hand before each
release (decision Q17), and macOS has no automated end-to-end at all (TDD 8). This list is what a tester follows: one section
per spec in `e2e/` (except the two isolation specs, below), with the steps and the expected result in plain English, then the
macOS list and the update check. After them come the acceptance criteria on a clean machine, the performance checks on the reference PC,
the native checks that CI cannot reach, a real library, and the table where the testers write their results.

Every spec opens its program from the Recent menu, because the specs cannot drive native dialogs. By hand, use "Open file"
instead: save the program under your home folder, open it, and the steps are the same. Start each section from a freshly
installed app with no open tabs. Note the result of each check (pass or fail) and the app version.

`isolation-a.spec.mjs` and `isolation-b.spec.mjs` only check that the test harness starts every spec with empty settings and
a kept Python environment. There is nothing to do by hand for them.

## Run and editor

### `main-flow.spec.mjs`: the main flow
1. Start the app. The sample program is open in a tab and the editor shows its text.
2. Save this program as `sample.py` under your home folder and open it:
   ```python
   def fact(n):
       if n <= 1:
           return 1
       return n * fact(n - 1)


   print(fact(5))
   ```
3. Press Run. The top bar ends at "Finished"; the trace has 24 steps.
4. Press the Right and Left arrow keys. The current step moves forward and back by one.
5. Go to step 4. Expected: the frames are "Global frame" and `fact`, and the frame of `fact` shows `n = 5`.
6. Expected: an arrow runs from the variable `fact` in the Global frame to the card of the function it refers to.

### `save-file.spec.mjs`: save a file
1. Save a file `double.py` with one line of code under your home folder and open it.
2. Type a new first line in the editor.
3. Expected: the tab shows the "Unsaved changes" dot, and the file on disk is still the old text.
4. Press Ctrl+S (Cmd+S on macOS).
5. Expected: the dot is gone and the file on disk holds the edited text.

### `stop-loop.spec.mjs`: Stop on an infinite loop
1. Open this program and press Run:
   ```python
   import time
   while True:
       time.sleep(0.01)
   ```
2. Expected: the step count in the top bar keeps growing (about 100 steps per second).
3. Press Stop.
4. Expected: the status says "Stopped".
5. Expected: no tracer process is left. On Windows open Task Manager and check that no `python.exe` of the app's
   environment is running. On macOS and Linux run `pgrep -fl tracer`, which lists nothing.
6. Go to the last step, then step back with Left, then go to the first step. The recorded steps can still be browsed.

### `export.spec.mjs`: export the current step
1. Open and run the `fact` program of the main flow, and stay on any step.
2. Press PNG and choose a file name in the save dialog.
3. Expected: the file exists, is not empty, opens in an image viewer as a picture of the step, and is a PNG.
4. Press SVG and choose a file name.
5. Expected: the file is not empty and opens in a browser as an SVG drawing of the step. Both buttons work again and no
   error is shown.

### `numpy-venv.spec.mjs`: numpy and pandas from a user venv (criterion 3)
Needs `uv`, or any Python 3.13 venv with numpy and pandas.
1. Make a venv with numpy and pandas (`uv venv --python 3.13`, then `uv pip install numpy pandas`), outside the app.
2. Save `ac3.py` with an ndarray and a DataFrame, for example `import numpy as np`, `import pandas as pd`,
   `a = np.arange(6).reshape(2, 3)`, `df = pd.DataFrame({"x": [1, 2], "y": [1.5, 2.5]})`, and open it.
3. Press the "Custom path..." button beside the interpreter menu and type the path of the python of the venv: `<venv>/bin/python`
   on macOS and Linux, `<venv>\Scripts\python.exe` on Windows.
4. Run and go to the last step.
5. Expected: `a` is an ndarray card with the chips `(2, 3)` and `int64` and the cells 0 to 5; `df` is a DataFrame card with
   the columns `x` (`int64`) and `y` (`float64`).
6. Negative control: choose the Stepscope environment and run again.
7. Expected: the run ends with `ModuleNotFoundError: No module named 'numpy'`.

### `criteria.spec.mjs`: criteria 6 and 7, and the CSP
1. Save this program as `shared.py` under your home folder, open it and press Run (it finishes):
   ```python
   a = [1, 2, 3]
   b = a
   b = a.copy()
   ```
2. Step through it. Expected: after `b = a` the variables `a` and `b` each have an arrow, both to one list card (one card, two
   arrows); after `b = a.copy()` there are two list cards and still one arrow per variable (criterion 7).
3. Save this program as `failing.py`, open it and press Run:
   ```python
   items = [1, 2, 3]
   print(items[5])
   ```
4. Expected (criterion 6): the top bar ends at "Raised an exception"; the timeline has a red bar with an outline at the end of the
   trace; the second line is underlined in red in the editor; the Problems tab lists the `IndexError`, and selecting it shows the
   traceback ending in `IndexError: list index out of range`.
5. Expected (CSP): the editor shows and edits the text, and the cards and arrows are drawn, as above. A script or worker blocked by the
   content security policy would show as an empty editor or a blank panel. Violations themselves are read by the spec only.

### `n2.spec.mjs`: a cached step in under 16 ms (N2)
On the reference PC the spec is the check: run `npm run e2e -- --spec e2e/n2.spec.mjs` with `STEPSCOPE_N2_SCALE` unset (budget 16 ms),
on Windows and on any other machine whose webview you want to know (the numbers are printed). By hand:
1. Save and open a program that builds 20 lists of 30 instances of a class (each instance with attributes that point to its
   neighbours and its list), then ends with a loop that sets a variable to another list at each pass. Run it.
2. Press End, then Fit to window: all 621 objects are in view.
3. Hold the left arrow key.
4. Expected: the steps follow the key without a visible stall, the arrow of the variable moves at every second step, and the
   timeline cursor keeps up with the key repeat.

### `startup.spec.mjs`: start time and idle memory (N3, N4)
The spec measures both on Linux (WebKitGTK, a debug build) and prints the numbers; the PRD figures (2 s, 250 MB) are checked on
the reference PC and on Windows and macOS by hand, with the release build, after the environment of Stepscope exists (run any
program once, then quit).
1. Quit the app. Start it again and time it from the click on its icon (or `stepscope` in a terminal) to the moment the top bar
   with Run is on screen.
2. Expected: under 2 seconds.
3. Leave it alone for 5 seconds, with no run and one empty tab.
4. Read the memory of the app and its web view: Task Manager (Details, add the Stepscope and WebView2 processes, working set or
   private bytes) on Windows, Activity Monitor (Memory, Stepscope and its WebKit processes) on macOS.
5. Expected: under 250 MB in total. A higher number is a finding to report, not a failure of the release by itself (decision Q26).
   The spec asserts the PRD figures times a loose scale for a shared CI runner (3 for both, so 2 s x 3 and 250 MB x 3). With the spec: `STEPSCOPE_N3_SCALE=1 STEPSCOPE_N4_SCALE=1 npm run e2e -- --spec e2e/startup.spec.mjs` applies the PRD figures.

### `project.spec.mjs`: two modules that import each other (criterion 4)
The spec cannot open a folder (a native dialog): it writes the session of the app with the folder open and `a.py` pinned as its
entry, and starts the app again. By hand, use "Open folder".
1. In a new folder under your home folder save `a.py`:
   ```python
   import b


   def ping(n):
       return n if n == 0 else b.pong(n - 1)


   if __name__ == "__main__":
       print(b.pong(3))
   ```
   and `b.py`:
   ```python
   import a


   def pong(n):
       return n if n == 0 else a.ping(n - 1)
   ```
2. Open the folder, set `a.py` as the entry (the flag beside it in the file list) and press Run.
3. Expected: the top bar ends at "Finished" and the console shows `0`.
4. Step through the trace. Expected: the editor shows `a.py` while a step is in `ping` and the read-only `b.py (trace)` tab while
   it is in `pong`, the frames are `a`, `ping`, `b`, `pong` as the calls nest, and the steps go from one file to the other and back.

## Top bar and updates

### `topbar.spec.mjs`: the top bar at 1000x640
1. Make the window 1000x640 (the smallest size). Save `boom.py` under your home folder with the line `raise ValueError('boom')`.
2. Open `boom.py`, open two more tabs with "New file", select `boom.py` and press Run.
3. Expected: the top bar ends with "Raised an exception".
4. Expected: "Save" and "Recent files" are visible and clickable, the bar itself does not scroll sideways (only the tab strip
   scrolls), and the Recent menu opens.

### `banner.spec.mjs`: the banner of a refused interpreter
1. Make the window 1000x640. Open a program that prints `1`.
2. Press the "Custom path..." button beside the interpreter menu and type a path of 200 characters that does not exist, for example
   `/nonexistent/` followed by a long run of `x` and ending in `/final-segment-python`. Press OK.
3. Press Run.
4. Expected: a banner shows the whole text of the refusal; nothing is cut at the right edge, the banner does not scroll
   sideways, and the end of the path (`final-segment-python`) is inside the banner and the window.

The update check below is by hand only.

### Update check (criterion 10, user action A6)
1. Install the build `0.0.1` of the throwaway test repository (it has its own key and endpoint) and start it.
2. Publish the release `0.0.2` of the same repository and start `0.0.1` again.
3. Expected: the app proposes `0.0.2`. Nothing is installed before you confirm.
4. With an unsaved tab open, expected: "Install and restart" is disabled and says "Save your files first". Save the tab.
5. Confirm. Expected: the app downloads `0.0.2`, installs it, restarts, and the version is now `0.0.2`.
6. On Windows the installer closes the app first: expected, the app is gone while the installer runs and starts again after.
7. On Windows, with a second Stepscope window open (started from the Start menu again, with some text typed in it), press
   "Install and restart" in the first window. Expected: the install is refused with "Close the other Stepscope windows first",
   the dialog stays usable, and the second window keeps its text. Close the second window, then Install works (SV1, Q33). On macOS
   and Linux there is no such refusal.
8. On Linux without FUSE (no `libfuse2t64`), start the old AppImage with `./Stepscope*.AppImage --appimage-extract-and-run` and press
   Install. Expected: the app comes back as the new version, started the same way (SV7).

## Console and panels

### `input.spec.mjs`: `input()` from the console
1. Open and run this program:
   ```python
   n = input("Name? ")
   print("Hi", n)
   ```
2. Expected: the run waits; the console shows a field labelled `Name? ` and the top bar does not say "Finished".
3. Type `Ada` and press Enter.
4. Expected: the run finishes and the field is gone.
5. Go to the last step. Expected: the console shows the echo of the reply `Ada` and the program's own output `Hi Ada`.

### `problems-layout.spec.mjs`: the traceback of a problem at the minimum panel height
1. Make the window small (1000x640) and drag the divider of the bottom panel to its minimum height.
2. Open and run this program (1,200 caught exceptions):
   ```python
   for i in range(1200):
       try:
           raise ValueError(i)
       except ValueError:
           pass
   ```
3. Open the Problems tab and select a problem.
4. Expected: the first line of its traceback is fully visible in the detail area and "Copy" is visible; the list is not
   scrolled by the selection.

### `prompt-keyboard.spec.mjs`: a long `input()` prompt with the keyboard
1. Make the window 1000x640 and drag the divider of the bottom panel to its minimum height.
2. Open and run a program that calls `input()` with a prompt of 30 lines (`Menu`, then `1) option number 1` to
   `30) option number 30`, then `Choice? `) and prints the reply.
3. Expected: the reply field has the focus when the program asks.
4. Press Shift+Tab, then PageDown until it stops moving. Expected: the prompt has the focus and scrolls to the last option, `30) option number 30`.
5. Press Tab, type `7` and press Enter. Expected: the field has the focus again, the run finishes and the console shows `got 7`.

### `syntax-error.spec.mjs`: a syntax error shows its message
1. Open and run a program whose first line is `def f(:`, with `    pass` below it.
2. Expected: the top bar ends at "Syntax error" (its tooltip is the SyntaxError line) and line 1 is underlined in red.
3. Open the Console tab. Expected: one red line `SyntaxError: <message> (line 1, column <C>)`, as Python reports it; Problems has no row.

### `packages.spec.mjs`: install a package
Needs a package you can install without the network, or a network; on a real machine use any small pure Python package.
1. Open the Packages tab. Expected: the list of installed packages loads.
2. Type the package name in "Package to install" and press Install.
3. Expected: the status says "Installed" and the list shows the package with its version.
4. Open a program that imports it and prints one of its values, choose the Stepscope interpreter, and press Run.
5. Expected: the run finishes and the console shows the value.

## macOS (before each release, TDD 8)

Run on Apple Silicon and on Intel. The app is signed ad hoc: the first start needs the approval in Privacy and Security.
1. Start the app and check that a run works (the bundled Python starts after the approval).
2. Cmd+Q with an unsaved tab: open a file, type a character, press Cmd+Q (also try the Quit item of the app menu).
   Expected: the window shows the "Unsaved changes" dialog (Save all, Don't save, Cancel). Cancel keeps the app open with
   the text. Pressing Cmd+Q again and choosing Don't save quits.
3. Dock Quit with an unsaved tab: repeat with a right-click on the Dock icon, then Quit. The platform ends the app without the
   close request, so the app quitting at once and losing the text is the expected result (TDD 5.3, and the known limit in
   `docs/known-issues.md`). Note what happens; it is not a failure.
4. A detached child and Stop: run this program (its child lives in its own session), then press Stop:
   ```python
   import subprocess, sys, time
   subprocess.Popen([sys.executable, "-c", "import time; time.sleep(300)"], start_new_session=True)
   time.sleep(300)
   ```
   Expected: within 1 second no `sleep` child of the program is left (`pgrep -fl 'time\.sleep\(300\)'` lists nothing). Repeat by closing
   the tab (Close) while the run is live.

## Acceptance criteria (before 1.0.0, PRD 10)

One tester per machine: Windows 11, macOS on Apple Silicon (and, for N8, Intel), and Ubuntu 24.04. Each machine is a clean one
without Python: `python --version` (Windows) or `python3 --version` (macOS, Linux) finds nothing, or only the system stub described
below. Use the installer of the dry run of the merged branch. On Ubuntu 24.04 use a minimal install or a VM where `python3` is not
installed; if the machine has `/usr/bin/python3` anyway, write it in the table, and start the app with `env PATH=/nonexistent` as
well, so that only the bundled Python can be used. The numbers below are those of the PRD, written here as "criterion N".

### Install, start and uninstall (criterion 9)
1. Follow the README for the machine, with the file downloaded by the browser (it carries the quarantine mark):
   - Windows 11: start `Stepscope_*-setup.exe`. SmartScreen shows "Windows protected your PC": click "More info", then "Run anyway".
   - macOS: open the app from the DMG (copy it to Applications first). It is blocked once: close the message, open System Settings,
     Privacy & Security, click "Open Anyway" next to Stepscope, confirm. Later starts open normally.
   - Ubuntu 24.04: `sudo apt install ./Stepscope*.deb`, or the AppImage (with `libfuse2t64`, or `--appimage-extract-and-run`).
2. Start Stepscope. Expected: the window opens with the sample program; no message about a missing Python.
3. Open Settings. Expected: the dialog ends with `Stepscope 1.0.0` (the version of the installer).
4. Press Run on the sample. The first run prepares the environment of Stepscope (a short wait); expected: it ends at "Finished"
   and the console shows the output.
5. Quit and start again. Expected: the second start is fast and the run works at once.
6. Uninstall: Windows, Settings > Apps > Installed apps > Stepscope > Uninstall; macOS, drag the app to the Trash; Ubuntu,
   `sudo apt remove stepscope` (deb) or delete the AppImage. Expected: the app is gone from the Start menu, Applications or the
   launcher, and no `stepscope` process remains. The user data folder (the environment under the app data folder of
   `io.github.gabrielinthebackrow.stepscope`) may stay: note whether it did.

### Criteria 1 to 8 on the clean machine
Use the sections above for the steps and do them in the installed app, with the Stepscope interpreter (there is no other Python).
1. criterion 1: save `fib.py` (`def fib(n)`, `if n < 2: return n`, `return fib(n - 1) + fib(n - 2)`, `print(fib(25))`) and run it.
   If the top bar shows fewer than 500,000 steps, raise the number. Expected: the run ends at "Finished"; drag the timeline cursor
   and press End, Home and the arrows: every step shows at once (under 100 ms, N1; the numbers are in "Performance").
2. criterion 2: `stop-loop.spec.mjs`. Expected: Stop ends the run in under 1 second (N6) and the partial trace can be browsed.
3. criterion 3: `numpy-venv.spec.mjs`. Needs a Python with numpy and pandas, so on the clean machine install `uv` or a Python from
   python.org after the checks above; the machine is not clean any more, so do this one last.
4. criterion 4: `project.spec.mjs`, with the folder of two modules that import each other.
5. criterion 5: `input.spec.mjs`.
6. criterion 6: `criteria.spec.mjs`, the `failing.py` part (timeline mark, red underline, Problems with the traceback).
7. criterion 7: `criteria.spec.mjs`, the `shared.py` part (two arrows to one list card, two cards after `.copy()`).
8. criterion 8: switch the language in Settings to Italian and walk the app: top bar, menus, Settings, the panels, the update dialog.
   Expected: no English text and no `key.name` text left, except Python's own output, tracebacks and pip output. Then do it in
   English. Check the messages that the app writes itself: a Python path that does not exist (Custom path...), an invalid package
   name in Packages (`-r x`), a save in a folder you cannot write, "Open folder" on a folder you cannot read. Expected: each is
   translated.
9. criterion 9: the install, start and uninstall list above.
10. criterion 10: "Update check" in "Top bar and updates", with the test repository (user action A6).

## Performance on the reference PC (N1 to N6, user action A3)

The reference PC is the machine of the PRD figures. The CI budgets are loose (N2 scale 6 on a shared server, N3 and N4 scale 3 in the
E2E); here every scale is 1. Do it on a fresh checkout, with Rust, Node 22, `uv` and Python 3.13 installed.
1. `npm ci`
2. `node scripts/fetch-python.mjs` and `node scripts/prepare-resources.mjs`
3. N2: `STEPSCOPE_N2_SCALE=1 npm run browser-check`. Expected: no line over 16 ms ("cached step updates in under 16 ms").
4. N5: `python scripts/bench/run_bench.py`. Expected: at least 10,000 steps per second on every program with the bundled Python 3.13.
5. N1: from `src-tauri`, `cargo test --release --test perf -- --ignored --nocapture` (1 to 2 minutes; a debug build is refused). Expected:
   every call under 100 ms. For comparison only, measured on the development server (main 0bdeabf, not the reference PC): worst
   `get_steps` 1.8 ms, step over the first call 35 ms, first `get_timeline` 81 ms.
6. N3 startup and N4 RAM, with the spec on Linux: `STEPSCOPE_N3_SCALE=1 STEPSCOPE_N4_SCALE=1 npm run e2e -- --spec e2e/startup.spec.mjs`
   (prints both numbers). On the development server WebKitGTK measured start under 1 s and about 500 MB of RAM (known-issues,
   "N4 on Linux is about 500 MB"; the PRD states that figure for Linux).
7. N3 and N4 with the release build, by hand, on Windows and macOS (the steps are in `startup.spec.mjs` above): startup from the
   click on the icon to the top bar, under 2 seconds; RAM after 5 idle seconds, Task Manager (Details, the Stepscope and WebView2
   processes, private bytes) on Windows and Activity Monitor (Memory, Stepscope and its WebKit processes) on macOS, total under
   250 MB. A number over 250 MB is a finding to report, not a failure of the release (decision Q26).
8. N6: the Stop check of `stop-loop.spec.mjs` with a stopwatch: the process is gone within 1 second.
9. N7: `npm run check-bundle` after `tauri build` (installer sizes).

Write the numbers in the results table.

## Native checks (what CI cannot reach)

1. Windows, conda activation: with Miniconda installed and an environment that has numpy, choose its `python.exe` in
   "Custom path..." and run `import numpy`. Expected: it works (the DLLs of `Library\bin` are found). Note if the environment
   shows in the interpreter menu when Stepscope is started from the Start menu (it may not: known-issues, conda).
2. Windows, `py -0p`: with Python from python.org installed, `py -0p` lists it; expected: the same Python is in the interpreter menu.
3. Windows, the WindowsApps alias: on a machine without Python, `python` in a terminal opens the Microsoft Store. Expected: no
   `...\WindowsApps\python.exe` entry in the menu, and the Stepscope interpreter runs.
4. macOS, `/usr/bin/python3`: on a Mac without the Command Line Tools, `python3` in a terminal asks to install them. Expected:
   Stepscope does not trigger that prompt when it starts, lists the interpreters, or runs with its own Python; if the prompt
   appears while the menu opens, write it down.
5. Linux, the AppImage mounted twice: start the same AppImage twice (two windows). Run a program in each. Expected: both runs finish;
   close one window while the other is running; the other run is not affected.
6. macOS, Gatekeeper on a quarantined download: download the DMG with a browser (not `curl`), install and open as in criterion 9.
   Expected: the "Open Anyway" path of the README works and the bundled Python then starts.
7. Copy in Problems, in each webview (WebView2, WKWebView, WebKitGTK): run `failing.py`, select the problem, press Copy and paste
   into an editor. Expected: the pasted text is the whole traceback.
8. WebView2, the interpreter select: focus the interpreter select (click, then Escape) and press ArrowDown 5 times. Expected:
   the selection moves through the list, and neither "Custom path..." nor "Refresh" is triggered by the arrow (only if the
   browser-check of IN1 could not reproduce it in Chromium and the point was dropped).

## Libraries (a real library, not only numpy and pandas)

Matplotlib is covered by its own checks. Do this with a library that has objects of its own classes, in a venv outside the app (as
in `numpy-venv.spec.mjs`): `uv pip install scikit-learn` (or `torch`, which is large).
1. Save `lib.py`:
   ```python
   from sklearn.linear_model import LinearRegression

   model = LinearRegression().fit([[0], [1], [2]], [0, 1, 2])
   print(model.coef_)
   ```
2. Choose the venv interpreter ("Custom path...") and run to the last step.
3. Expected: the run finishes; `model` is a card with the type `LinearRegression` and its attributes, which expand (for example
   `coef_`, as an array card); the app stays responsive. With torch, `t = torch.zeros(2, 3)` gives a card with the type `Tensor`.
4. A library that cannot be shown must still give a card with its type and a text, never a blank panel or an error in the console.

## Results

Fill in one row per check and machine. Result: pass or fail; for a fail, write what you saw (a screenshot helps).

| OS | App version | Check | Result (pass or fail) |
|---|---|---|---|
| Windows 11 | | Criterion 9: install, start, uninstall | |
| Windows 11 | | Criteria 1 to 8 | |
| Windows 11 | | Update (criterion 10), with a second window | |
| Windows 11 | | Native checks 1 to 3, 7, 8 | |
| Windows 11 | | Startup and RAM (N3, N4) | |
| macOS Apple Silicon | | Criterion 9: install, start, uninstall | |
| macOS Apple Silicon | | Criteria 1 to 8 | |
| macOS Apple Silicon | | Native checks 4, 6, 7 and the macOS list | |
| macOS Apple Silicon | | Startup and RAM (N3, N4) | |
| macOS Intel | | Criterion 9 and the macOS list | |
| Ubuntu 24.04 | | Criterion 9: install, start, uninstall (deb and AppImage) | |
| Ubuntu 24.04 | | Criteria 1 to 8 | |
| Ubuntu 24.04 | | Update without FUSE (`--appimage-extract-and-run`) | |
| Ubuntu 24.04 | | Native checks 5, 7 | |
| Reference PC | | Performance (N1, N2, N5, N6) | |
| Any | | Libraries | |
