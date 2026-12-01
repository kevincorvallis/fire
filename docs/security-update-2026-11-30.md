# Security update

This update restricts export sessions to the window that starts them. The main process now creates random names for temporary exports.

The editor and recorder HUD use the app's loopback server with browser security enabled. They stop if that server fails. Media URLs require a process-local token and an approved file. Other origins cannot read those files.

Custom Whisper runtimes need approval through the executable picker in Caption settings. Pick a saved custom runtime once after this update. The app checks its path and file hash. Approval lasts for the session when secure storage is unavailable.

Caption work uses a private temporary directory. Caption and cursor sidecar writes replace existing symlinks rather than follow them. Cursor edits require an approved media file.

Announcements stay on HTTPS through redirects. Downloads have a stream size limit and a redirect limit.

Export diagnostics retain a fixed tail. Structured child output stops at 16 MiB and reports an error rather than parse partial data.

## Codec requirement

Fire requires FFmpeg and ffprobe 9.0.3 or later before it processes media. This conservative minimum follows the reviewed stable releases. Older maintained branches need a separate review.

Mac packages no longer include the obsolete static codecs. Install current FFmpeg and ffprobe through your normal package manager, then restart Fire. The app shows an error when it cannot find supported tools. It does not update system tools itself.

The source guard also checks codec versions on Windows and Linux. Those platforms still need native build and media tests.

## Release status

The local Mac review package is unsigned and has not been notarized. It is not an installed update. Native media features remain blocked on a Mac with FFmpeg 9.0.2.

The locked runtime is Electron 43.8.13, with Chromium 150.0.7871.250. The reviewed Electron notes do not establish coverage for CVE-2026-134401. No native browser clearance is claimed.

This security branch preserves the original checkout and its uncommitted design edits. Those edits are not part of this package.
