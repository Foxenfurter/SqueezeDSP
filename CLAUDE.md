# SqueezeDSP (Multi-Repo Workspace)

- DSP plugin for Lyrion Music Server (LMS). 
- Audio processing is written in Go, 
- Runs in the Lyrion Music Server Transcoding chain
- Has its own transcoding setup consisting of source converter DSP and output to PCM, WAV or FLAC and MP3 via Sox embedded converter (no PulseAudio/PipeWire/local audio hardware).
- Plugin glue and web UI are Perl, javascript + HTML. Settings are in JSON format amended in the front end and saved to the Server
- Goals are to support supplied input formats
- Allow gain management, balance, delay, HRTF functions, user defined parametric EQ, FIR filters both applied via a convolver. gapless playback, replay gain/smartgain
- Maintain source sample rate and stretch goal allow resampling within player capability 
- Low latency


## Repository Layout
- `E:\GitHub\SqueezeDSP` — LMS plugin (Perl backend, HTML/JS web UI; no React).
- `C:\Users\jonat\go\dev\foxAudioLib` — Generic reusable Go audio/DSP library (keep LMS-agnostic).
- `C:\Users\jonat\go\dev\foxLyrionDSP` — LMS-specific Go DSP engine consuming `foxAudioLib`.

## Build, Test & Verify
- Go library tests/bench: `go test ./...` and `go test -bench=. -benchmem ./...` (run inside `foxAudioLib` or `foxLyrionDSP`).
- Profile hot paths: pass `-cpuprofile` / `-memprofile` and inspect with `go tool pprof -top`.
- Primary focus areas: startup timing and partitioned FFT convolution hot paths.
- perl -c <file>

## Hard Constraints
- Target platforms: Windows 11 (dev) and Linux (headless LMS media server), OSX. Keep file paths and process spawning cross-platform.
- run 24/192 convolution on a raspberry pi 3B. the ARMv7/ARM64 (Raspberry Pi 3B, 1 GB RAM, Cortex-A53)
- Do not put LMS-specific logic into `foxAudioLib`.
- Do not introduce React or C++/JUCE dependencies.
- Keep edits minimal and scoped strictly to the requested files/functions; do not refactor unrelated code.
- Always state expected ms or allocation impact before editing convolution/startup hot paths.