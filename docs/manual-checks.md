# Checks done by hand

CI runs the end-to-end specs (`npm run e2e`, WebdriverIO and tauri-driver) on Linux only. Windows is checked by hand before each
release (decision Q17), and macOS has no automated end-to-end at all (TDD 8). This list is what a tester follows: one section
per spec in `e2e/` (except the two isolation specs, below), with the steps and the expected result in plain English, then the
macOS list and the update check.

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
3. In the interpreter menu choose "Custom path..." and type the path of the python of the venv: `<venv>/bin/python` on
   macOS and Linux, `<venv>\Scripts\python.exe` on Windows.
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
2. In the interpreter menu choose "Custom path..." and type a path of 200 characters that does not exist, for example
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
