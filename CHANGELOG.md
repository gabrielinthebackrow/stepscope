# Changelog

All notable changes to Stepscope are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 1.0.0

First release.

### Added

- Run a Python program and step through it forward and backward, with no fixed limit on steps or code length. The trace streams in live: you can browse the recorded steps while the program is still running.
- Editor with Python highlighting, line numbers, search and undo; open and save `.py` files, recent files, several tabs, a project folder with a file tree, and imports between the files of the project, all traced.
- Breakpoints with a click in the margin; go to the next or previous breakpoint. The editor is read-only while a trace is shown.
- Run (Ctrl/Cmd+Enter) and Stop (Esc); Stop ends the process in under a second and keeps the trace so far. `input()` works through the console. Command-line arguments per file.
- A step limit (10,000 by default) that pauses the run and lets you continue or stop; it can be turned off.
- Timeline: first, last, previous and next step, go to a step, a draggable cursor with markers for exceptions, output, calls and breakpoints, a stack depth band, autoplay from 0.5x to 10x, step over and step out, and a click on a source line to jump to its next or previous execution. Keyboard shortcuts for every timeline action, listed in the settings.
- State view: the frame column with locals and return values, and the objects column with arrows for references; dedicated views for int, float, bool, None, str, list, tuple, set, frozenset, dict, class instances, classes, functions, lambdas, generators, range and bytes.
- numpy arrays as grids with shape and dtype (sections for more than two dimensions), pandas DataFrame and Series as tables, and an expandable card with the public attributes for objects of other libraries.
- Large containers show the first N items (100 by default) and the total length. Changed values are highlighted from one step to the next, and objects keep their position while they exist.
- Zoom, pan and Fit; click a variable to highlight its object and the path of its arrow. Options to show simple values inside frames or everything as objects, and to show imported modules and built-ins.
- Panels: the console with the output up to the current step, the call tree (click a call to jump to it), and errors with the traceback, the underlined line, and a jump to the step of the exception; caught and uncaught exceptions are told apart.
- Export of the current step as PNG or SVG.
- Its own Python 3.13 is included, so Python does not need to be installed. It detects the interpreters on the system (PATH, project venvs, conda) from Python 3.9 on, and accepts a custom path. Install packages with pip from the app and list the installed ones.
- Settings: language (English or Italian), light, dark or system theme, editor font size, and the options above. Open tabs and the project folder come back at the next start.
- Updates from GitHub releases, with your confirmation. The check runs once at start and sends no telemetry.
- Installers for Windows (NSIS), macOS (Intel and Apple Silicon DMG) and Linux (AppImage, deb, rpm). The builds are not signed: see the README for the first-open steps on Windows and macOS.
