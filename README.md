# Stepscope

Step-by-step Python execution visualizer for the desktop: frames, objects, references and output, forward and backward, with no step limits. Like Python Tutor, but local, fast and with libraries support.

Status: version 1.0.0, the first release. See [docs/PRD.md](docs/PRD.md) and [docs/TDD.md](docs/TDD.md).

## Download

Get the file for your system from the [latest release](https://github.com/gabrielinthebackrow/stepscope/releases/latest).

| System | File |
| --- | --- |
| Windows 10 or later | NSIS installer (`.exe`) |
| macOS 12 or later, Apple Silicon | DMG for Apple Silicon (`aarch64`) |
| macOS 12 or later, Intel | DMG for Intel (`x64`) |
| Linux x86_64 | `.AppImage` |
| Linux x86_64, Debian and Ubuntu | `.deb` |
| Linux x86_64, Fedora | `.rpm` |

On Linux the app needs glibc 2.35 or newer (Ubuntu 22.04, Debian 12, Fedora 36 and later), whichever file you choose.

You do not need to install Python: Stepscope includes its own Python 3.13. It can also use the Python you already have.

The licences of the fonts, the bundled Python and the other software inside Stepscope are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), which every installer also carries.

The builds are not signed with a paid certificate, so Windows and macOS warn you the first time. The steps below get past the warning.

## Windows

SmartScreen may show "Windows protected your PC" when you start the installer.

1. Click "More info".
2. Click "Run anyway".

## macOS

The app is signed ad hoc and not notarized, so the first open is blocked.

1. Open the app once and close the message.
2. Open System Settings > Privacy & Security.
3. Scroll to the Security section and click "Open Anyway" next to Stepscope.
4. Confirm. Later starts open normally.

## Linux

**AppImage.** Make it executable and run it:

```sh
chmod +x Stepscope*.AppImage
./Stepscope*.AppImage
```

An AppImage needs FUSE 2. On Ubuntu 24.04 install it with `sudo apt install libfuse2t64`. Without FUSE, run `./Stepscope*.AppImage --appimage-extract-and-run`.

**deb.** `sudo apt install ./Stepscope*.deb`

**rpm.** `sudo dnf install ./Stepscope*.rpm`

The deb and rpm packages are not updated by the app: install the new file the same way.

## Updates

An installed build checks for a new version once each time it starts, in the background. If you are offline, nothing is shown. When a new version exists, a badge in the top bar opens a dialog with the version, its notes and "Install and restart" (the Windows installer, the macOS app and the AppImage). For deb and rpm the dialog shows the address of the release page instead. This check is the only connection Stepscope makes by itself, and it sends no telemetry.

## Development

The Rust tests (`cd src-tauri && cargo test`) need about 1.5 GB free in the temp folder per run: `cargo test --test packages` alone copies the bundled Python 14 times. On a machine with a small RAM-backed `/tmp`, set `TMPDIR` to a folder on disk that every user can traverse (the `atomic_write` sticky-folder test drops to another uid), for example `TMPDIR=/var/tmp/stepscope cargo test`.

License: MIT
