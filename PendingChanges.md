# Pending changes

## Warn about subsonic or ultrasonic boost when a FIR filter is selected

**Status:** not started. The analysis code below was prototyped and run on real impulses; the Perl, Ajax and HTML code has not been run in LMS.
**Added:** 2027-01-01

### Why

Some impulse files boost content below 20 Hz or above 20 kHz relative to the audible range. Turning the volume up to compensate can push a woofer or tweeter hard with signal nobody hears. Ported speakers are most at risk, because the cone is not controlled below the port tuning. The plugin already has High Pass and Low Pass filter types, so the user only needs to be told when one is worth adding.

### What it should do

- When a filter is chosen in the FIR dropdown, and when saved settings are displayed, show a short note beside the dropdown if the file exceeds a threshold.
- Clear the note when the filter is changed to one that is fine, or to None.
- Advise only. Never block Apply, and do not add a high-pass by default: it changes audible bass and phase, and headphones and many subs do not need it.

### Design

Analyse the file in the browser. The user sees the note before pressing Apply, and the server only has to send the file, which matters on a Raspberry Pi 3B. The Go engine is the wrong place: it loads the filter at playback and can only write to the log.

| Check | Range measured | Compared with | Warn above |
|---|---|---|---|
| Subsonic | 5-18 Hz, highest point | 200-2000 Hz average | +8 dB |
| Ultrasonic | 20.5 kHz to 95% of Nyquist, highest point | Loudest point, 2-18 kHz | +3 dB |

The thresholds come from the 47 WAV files in the development machine's Impulses folder:

- Headphone filters reach +7.4 dB below 20 Hz from ordinary bass shelves, so a subsonic limit under 8 dB would flag them.
- Comparing ultrasonics with the midrange wrongly flagged `Cavern4Iloud.wav` (+7.2 dB), whose treble is flat. Against the audible treble it reads 0 dB.

### Steps

**1. `SqueezeDSP/Plugin.pm`**: register the query next to `.importwav` in `initPlugin`.

```perl
Slim::Control::Request::addDispatch([$thistag . '.readwav'], [1, 1, 1, \&Plugins::SqueezeDSP::UI_Functions::readwavQuery]);
```

**2. `SqueezeDSP/UI_Functions.pm`**: add the handler. `MIME::Base64` is already loaded there.

```perl
sub readwavQuery {
    my $request = shift;
    my $name = $request->getParam('_p0') || '';
    $name =~ s/.*[\\\/]//;    # file name only, so nothing outside Impulses can be read
    my $path = catfile($Plugins::SqueezeDSP::Plugin::pluginImpulsesDataDir, $name);
    if ($name !~ /\.wav$/i || !-f $path || -s $path > 10_000_000) {
        return $request->setStatusBadParams("Cannot read impulse");
    }
    open(my $fh, '<', $path) or return $request->setStatusBadParams("Cannot read impulse");
    binmode $fh;
    local $/;
    $request->addResult('data', encode_base64(<$fh>, ''));
    close $fh;
    $request->setStatusDone();
}
```

**3. `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/js/sqdsp_fircheck.js`**: create this file.

```javascript
// WAV bytes -> { rate, channels: [Float64Array] }. PCM 16/24/32 and float 32/64.
function parseWav(buffer) {
    const v = new DataView(buffer);
    const tag = (p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
    let fmt = null;
    for (let p = 12; p + 8 <= v.byteLength;) {
        const id = tag(p), start = p + 8, size = v.getUint32(p + 4, true);
        if (id === 'fmt ') {
            fmt = { type: v.getUint16(start, true), ch: v.getUint16(start + 2, true),
                    rate: v.getUint32(start + 4, true), bits: v.getUint16(start + 14, true) };
            if (fmt.type === 0xFFFE) fmt.type = v.getUint16(start + 24, true); // extensible
        } else if (id === 'data' && fmt) {
            const bytes = fmt.bits / 8;
            const read = {
                '1/16': (q) => v.getInt16(q, true) / 32768,
                '1/24': (q) => (v.getUint16(q, true) | (v.getInt8(q + 2) << 16)) / 8388608,
                '1/32': (q) => v.getInt32(q, true) / 2147483648,
                '3/32': (q) => v.getFloat32(q, true),
                '3/64': (q) => v.getFloat64(q, true)
            }[fmt.type + '/' + fmt.bits];
            if (!read) throw new Error('Unsupported WAV format ' + fmt.type + '/' + fmt.bits);
            const frames = Math.floor(Math.min(size, v.byteLength - start) / (bytes * fmt.ch));
            const channels = [];
            for (let c = 0; c < fmt.ch; c++) {
                const x = new Float64Array(frames);
                for (let i = 0; i < frames; i++) x[i] = read(start + (i * fmt.ch + c) * bytes);
                channels.push(x);
            }
            return { rate: fmt.rate, channels: channels };
        }
        p = start + size + (size & 1);
    }
    throw new Error('Not a usable WAV file');
}

// Exact gain in dB of an impulse at one frequency.
function gainDB(x, rate, hz) {
    const w = 2 * Math.PI * hz / rate, cw = Math.cos(w), sw = Math.sin(w);
    let c = 1, s = 0, re = 0, im = 0;
    for (let i = 0; i < x.length; i++) {
        re += x[i] * c; im -= x[i] * s;
        const t = c * cw - s * sw; s = s * cw + c * sw; c = t;
    }
    return 10 * Math.log10(re * re + im * im + 1e-30);
}

// Highest gain below 20 Hz and above 20 kHz, worst channel, in dB. Bass is relative to the
// 200-2000 Hz average, ultrasonic to the loudest point from 2 to 18 kHz.
function checkImpulse(wav) {
    const spread = (lo, hi, n) => Array.from({ length: n }, (_, i) => lo * Math.pow(hi / lo, i / (n - 1)));
    const top = 0.95 * wav.rate / 2;
    const result = { sub: -Infinity, ultra: -Infinity };
    wav.channels.forEach((x) => {
        const gains = (list) => list.map((hz) => gainDB(x, wav.rate, hz));
        const mid = gains(spread(200, 2000, 24)).reduce((a, b) => a + b, 0) / 24;
        if (mid < -100) return; // silent channel
        result.sub = Math.max(result.sub, Math.max(...gains(spread(5, 18, 8))) - mid);
        if (top > 20500) result.ultra = Math.max(result.ultra,
            Math.max(...gains(spread(20500, top, 16))) - Math.max(...gains(spread(2000, 18000, 24))));
    });
    return result;
}

// Shows a note beside the FIR dropdown if the chosen file boosts below 20 Hz or above 20 kHz.
function checkFIRFile(sel) {
    const out = document.getElementById('fir_warning'), name = sel.value;
    out.textContent = '';
    if (!name || name === '-') return;
    new Ajax.Request('/jsonrpc.js', {
        method: 'post',
        postBody: Object.toJSON({ id: 1, method: 'slim.request',
            params: [getCurrentPlayer(), ['squeezedsp.readwav', '_p0:' + name]] }),
        onSuccess: (response) => {
            if (sel.value !== name) return; // another filter was picked meanwhile
            try {
                const data = response.responseText.evalJSON().result.data;
                const r = checkImpulse(parseWav(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer));
                const msg = [];
                if (r.sub > 8) msg.push('Boosts below 20 Hz (+' + r.sub.toFixed(0) + ' dB): consider a High Pass');
                if (r.ultra > 3) msg.push('Boosts above 20 kHz (+' + r.ultra.toFixed(0) + ' dB): consider a Low Pass');
                out.textContent = msg.join('. ');
            } catch (e) { console.warn('FIR check skipped:', e); }
        }
    });
}
```

**4. `SqueezeDSP/Page.pm`**: load `sqdsp_fircheck.js` with the other `sqdsp_*.js` scripts, including the `?v=@@V@@` suffix.

**5. `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/live/sqdsp_live.js`**

- Add a note to the `UI.fir` control, after `UI.firSel`, with the id `fir_warning`.
- Call `checkFIRFile(UI.firSel)` in the `change` handler of `UI.firSel`, and where the redraw sets the select to the saved filter.

**6. `SqueezeDSP/strings.txt`**: move the two messages here so they can be translated, and add them to `%LABELS` in `Page.pm`, which passes them to the script.

### How to check it

Select each file and compare the note:

| File | Below 20 Hz | Above 20 kHz | Expected note |
|---|---|---|---|
| `StudyDaytonAt90.wav` | +9.0 dB | 0.0 dB | Subsonic |
| `iLoudSub-Woofer-REW-Cleaned.wav` | +7.3 dB | +4.6 dB | Ultrasonic |
| `Iloud44100MINIMAL.wav` | +28.0 dB | +17.6 dB | Both |
| `Cavern4Iloud.wav` | -17.0 dB | 0.0 dB | None |
| `HIFIMAN_Edition_XS_oratory1990_over-ear.wav` | +4.9 dB | -14.6 dB | None |

Also check that:

- The note appears when the page opens on a player with a saved filter, and clears on None.
- Switching quickly between filters leaves the note for the last one chosen.
- A missing file, a file over 10 MB or an unsupported format shows no note and causes no script error.
- A `_p0` containing a path, such as `../Settings/x.wav`, cannot read outside the Impulses folder.
- The `.pm` files pass `perl -c` (this may need the LMS libraries on the path).

### Known limits

- Only the FIR file is checked. The note still appears if the user has already added a High Pass, and boost from PEQ bands is not seen.
- Files at 44.1 kHz only have content up to 22.05 kHz, so the ultrasonic check covers a narrow range there.
- Recordings that are not filters, such as reverbs and test tones, can trigger the subsonic note.

## Bring over the remaining changes from Simon Arnold's fork

**Status:** in progress. P0 to P8, E1, E3, G1, G2 and N1 are done, and the fork's settings page has replaced ours. The rest is not started. P1 to P5 were merged on 2027-01-01 in pull request #27.

**Live checks so far:** one Windows player with C-3PO installed. Synced players and the Pi are not tested, including the Pi's CPU use with E1, G1 and G2. On the Pi, check that LMS can write to the plugin folder, as the conf is now replaced and not edited in place.

**Added:** 2027-01-01
**Compared:** fork `9c9ab1d` (0.1.72.83) with this working tree, foxAudioLib `33d01f2` and foxLyrionDSP `fb4e039`. Source: [FORK-CHANGES.md](https://github.com/SimonArnold002/SqueezeDSP/blob/main/FORK-CHANGES.md).

Work from top to bottom. Tick a slice when it is verified, and commit each one separately.

### Set up once per PowerShell session

Run from `E:\GitHub\SqueezeDSP`. The second line lets git here read the two Go repos without changing them.

```powershell
git fetch --no-tags https://github.com/SimonArnold002/SqueezeDSP.git "+refs/heads/*:refs/remotes/simon/*"
$env:GIT_ALTERNATE_OBJECT_DIRECTORIES = "C:/Users/jonat/go/dev/foxAudioLib/.git/objects;C:/Users/jonat/go/dev/foxLyrionDSP/.git/objects"
```

Paths starting `SqueezeDSP/` are in this repo. `foxAudioLib/` and `foxLyrionDSP/` are the Go repos; the fork keeps its copies under `engine/`.

### Rules for every slice

- **Port by hand, do not `git apply`.** The fork's commits are large and the local code has moved on. Take only what the slice names.
- **Names differ:** the fork's `gipsyUpsampler` is `foxStreamResampler` here, `ap.Upsampler` is `ap.Resampler`, `gipsyGains.go` is `trackGains.go`.
- **Version numbers to raise:** `get_config_revision` (now 0.2.09) when a rule changes, `savedFilterVersion` (now -4) when a saved filter value changes meaning, `CACHE_VERSION` (now 8) when the track-to-track state changes.
- **Engine and plugin ship together.** The engine rejects options it does not know, so rebuild with `Build-All.bat` and copy to `SqueezeDSP/Bin` whenever a slice adds one.
- **Use the named tests, not `go test ./...`.** Before any of this work, `foxAudioDecoder` and `foxWavReader` tests do not compile and `TestPEQConvolveVsImpulse` panics.
- **Perl:** `perl -c` passes for `TemplateConfig.pm` anywhere. Modules that load LMS code need LMS: restart it and check `server.log` for errors.

### Already here, do not port again

ReplayGain on the command line and its peak cap, `--skip`, WAV read to its end, header notes kept out of the audio, impulse gain at any rate, mono balance, whole-filter `MaxGain`, exact convolver hand-over between tracks, AVX2/NEON loops, the 16384-point FFT plan, and the resampler.

Kept different on purpose: the engine makes FLAC through sox at level 0, where the fork goes back to LMS's `flac`. Revisit only if Qobuz static returns.

Decided against: the fork's larger convolver partitions at 176.4 kHz and up, and the FFT plans above 16384 points that only they need. Latency comes first, and throughput only has to be fast enough. At 192 kHz a block would grow from 43 to 85 ms. Keep 8192, and do not take `partitionSize` when porting other convolver changes.

### Known bugs in the current code

Found by reading the code while comparing it with the fork; not reproduced in LMS. The last three rows were reproduced by running the code. Tick each one when its slice is verified.

| Done | Bug | Where | Fixed in |
|---|---|---|---|
| [x] | The plugin sends `--replaygain`, which none of the binaries in `Bin` accepts: tracks fail to start with ReplayGain on | `SqueezeDSP/Bin/publish*/` | P0 |
| [x] | Files played from LMS's Music Folder menu never got album gain: LMS calls them remote, so their album was not looked up | `Utils.pm` | P0 |
| [x] | Players without FLAC get the MP3 rules twice and no WAV rules: `template()` has no `WAV16` case | `Configuration.pm` | P1 |
| [x] | Conf section markers are written blank: `$confBegin` and `$confEnd` are `my`, so `Configuration.pm` cannot see them | `Plugin.pm` | P1 |
| [x] | HLS says it can seek but ignores the position: `$START$` is missing from all three rules | `TemplateConfig.pm` | P2 |
| [x] | AAC stored at 24 kHz or under plays at half speed (reported by the fork) | `TemplateConfig.pm` | P2 |
| [x] | An empty fixed gain makes the engine drop all ReplayGain settings (reported by the fork) | `sqdsp_peq_ctl.js` | P5 |
| [x] | Plugin clean-up never runs: LMS calls `shutdownPlugin`, not `shutdown` | `Plugin.pm` | P7 |
| [x] | Spotty is silent with the DSP on: it writes its login folder into LMS's rules, where ours no longer are since `0a601e5` | `Configuration.pm` | P3 |
| [x] | With ReplayGain on and a filter loaded, the level rises with the sample rate | `foxConvolverPartition.go` | E1 |
| [x] | `--trackURL=` is lower-cased; harmless today, but it would stop gapless matching | `LyrionDSPSettings.go` | G1 |
| [x] | The end of the filter's decay is cut off when no track follows | `LyrionDSPProcessAudio.go` | G1 |
| [x] | At a gapless join, the last track's decay plays at the next track's gain | `LyrionDSPProcessAudio.go` | G2 |
| [x] | 32-bit whole-number audio is read as floating point and plays as loud noise: raw input, 32-bit FLAC (decoded to raw) and WAV files with an extensible header. 64-bit float WAV with that header is silent | `foxAudioDecoder.go`, `foxWavReader.go` | E3 |
| [ ] | A command-line option the engine cannot read crashes it, and its help text goes to stdout, where it plays as a burst of noise. `main` uses the log before checking the start-up error, and `displayUsage` should write to stderr. Seen with `--replaygain=rubbish`; the plugin never sends a bad value | `foxLyrionDSP.go`, `LyrionDSPSettings.go` | no slice yet |
| [ ] | `foxAudioDecoder` and `foxWavReader` tests do not compile; `TestPEQConvolveVsImpulse` panics | foxAudioLib | no slice yet |

### Baseline: Pi 3B, 192 kHz with a FIR

Measured by hand on 2027-01-01. Compare engine changes (E1, F1, F2, G1, G2, U1, X1) against the revised code.

| Version | Engine CPU at start | Engine CPU once settled |
|---|---|---|
| Live version, before the fixes | 40% | 17% |
| Revised code under test | 25% | under 14% (range 9-16%) |

- There were some dropouts on the first track, straight after restarting LMS, and none since. The cause is not confirmed; LMS start-up work is the likely one. To check, restart LMS, wait for it to go idle, then play; repeat without waiting.
- The table is the engine alone. sox adds 2.2% and flac 0.7%, so the revised code totals about 17% once settled.
- Filter: the cleaned cavern4iloud, 50,865 samples after upsampling to 192 kHz (about 265 ms).
- Output is FLAC. Figures are from Linux `top` on the Pi, where 100% is one core by default, so the settled total is about 17% of one core, or 4% of the whole Pi.

### Order

| Slice | What | Needs |
|---|---|---|
| P0 | Commit current work, ship the matching engine | - |
| P1 | Safer writing of `custom-convert.conf` | P0 |
| P2 | Fix transcoding rules | P0 |
| P3 | Rules per player, LMS's own rules left alone | P1, P2 |
| P4 | Saving settings re-opens any source | P3 |
| P5 | Validate number boxes | P0 |
| P6 | REW and AutoEQ import | P0 |
| P7 | Small plugin fixes | P0 |
| P8 | Output tab: format, bit depth and sample rate per player (ours) | P3 |
| E1 | ReplayGain level measured over the audio band | P0 |
| E3 | Read 32-bit whole-number audio, drop sox from the SpotOn rules (ours) | P0, P2 |
| F1 | Built-in FLAC encoder, replacing sox (ours) | P0 |
| F2 | Built-in MP3 encoder, replacing LAME (ours) | F1 |
| G1 | Gapless note, filter tails played out | P0 |
| G2 | Each track keeps its own gain at a join | G1 |
| N1 | Show the applied ReplayGain in Now Playing | G1 |
| S1 | The fork's settings page in place of ours | P5, P6, P7 |
| U1 | Upsampling option | P3, G1 |
| X1 | Exact length for WAV output | P8, G2 |

The FIR boost warning above is independent.

### Plugin slices

#### [x] P0. Commit current work and ship the matching engine

- **Files:** `SqueezeDSP/Binary.pm`, `SqueezeDSP/Plugin.pm`, `SqueezeDSP/TemplateConfig.pm`, `SqueezeDSP/Utils.pm`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/index.html`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/js/sqdsp_file.js`, `SqueezeDSP/Bin/publish*/`
- **Diff:**
  ```powershell
  git diff -- SqueezeDSP
  ```
- **Depends on:** nothing
- **Status:** in `main` since 2027-01-01. All six programs in `Bin` accept `--replaygain`. Track gain, album gain and the fixed gain were all seen in LMS on one Windows player, and both engine test packages pass.
- **Change:** the plugin sends `--replaygain`, which the earlier programs did not accept, so a track would fail to start with ReplayGain on. Raise `$binversion` if installed copies must be replaced.
- **Verify:** `go test ./LyrionDSPProcessAudio/ ./LyrionDSPSettings/` in foxLyrionDSP. Play a track with ReplayGain on; the debug log shows `Resolved ReplayGain` with a track or album gain.

#### [x] P1. Safer writing of custom-convert.conf

- **Files:** `SqueezeDSP/Configuration.pm`, `SqueezeDSP/Plugin.pm`
- **Diff:**
  ```powershell
  git diff 0aa01d2 10ef466 -- SqueezeDSP/Configuration.pm
  git diff 1487b51 0aa01d2 -- SqueezeDSP/Plugin.pm
  ```
- **Depends on:** P0
- **Status:** done, merged on 2027-01-01. Tested against LMS's own `TranscodingHelper.pm` and in LMS on one player. Players without FLAC were only tested outside LMS. Two additions:
  - A player that is not connected during a rewrite is left out, and gets its rules when it connects. Before, it was written as a player without FLAC and stayed on MP3.
  - `reloadOwnRules` loads our rules again after each rewrite. LMS only adds to its table, so the old rules stayed first until a restart.
- **Limit:** the WAV rules only reach players that list `wav`. A player listing `aif` or `pcm` but not FLAC gets MP3 through the DSP since P3: LMS would announce our 16-bit WAV at the track's own depth, so 24-bit tracks would play as noise.
- **Change:** take only these parts:
  - Write to a temporary file, then rename it (`$_confWrites`).
  - Write a player listed twice only once (`@twice`).
  - Declare `$confBegin` and `$confEnd` with `our`. They were `my`, so the markers were written blank.
  - Choose the template with `TemplateConfig->can("template_$format")`. `WAV16` fell through to MP3, so players without FLAC got the MP3 rules twice.
- **Verify:** restart LMS. The conf has one section per player, markers containing `SqueezeDSP#begin`, and `wav` rules for a player without FLAC. A second restart does not rewrite it.

#### [x] P2. Fix transcoding rules

- **Files:** `SqueezeDSP/TemplateConfig.pm`
- **Diff:** use the fork's `@INPUTS` table as the reference; keep the local rule layout.
  ```powershell
  git diff -U0 18701f2^ 18701f2 -- SqueezeDSP/TemplateConfig.pm | Select-String faad
  git diff 1487b51 9c9ab1d -- SqueezeDSP/TemplateConfig.pm
  ```
- **Depends on:** P0
- **Status:** merged on 2027-01-01. Tested with test tones, LMS's Windows decoders and the engine; and in LMS on one Windows player. `sls` is not tested. Also changed:
  - HLS is now read as the 24-bit audio ffmpeg writes. It was read at the track's depth, so 16-bit streams played as noise.
  - The WAV rules keep to the player's sample rate, and MP3 is resampled where the player needs it.
- **Limits:** an HLS seek can land up to a segment early. A WAV or AIFF cue track starts in the right place but plays on to the end of the file, as the engine has no `--until`.
- **Change:** in the MP3, WAV16 and FLAC24 templates:
  - AAC: `faad -f 1` and no raw PCM arguments, so the engine reads the real rate. AAC stored at 24 kHz or under plays at half speed today.
  - HLS: add the missing `$START$`; the rule claims to seek but ignores the position.
  - FLAC, Ogg, Opus, WAV and AIFF: a file-only (`F`) rule before the stream (`I`) rule. The fork measured 6 to 20 s starts for files with cover art when LMS feeds them.
  - WAV and AIFF: seek with the engine's `--skip`. Ogg and Opus: seek with sox `trim`.
  - Add `sls` and `wvpx`, and let WMA read from stdin.
- **Verify:** `perl -c SqueezeDSP/TemplateConfig.pm`. Play and seek one file of each type, a low-rate AAC radio stream, and a FLAC with large cover art.

#### [x] P3. Rules per player, LMS's own rules left alone

- **Files:** `SqueezeDSP/Configuration.pm`, `SqueezeDSP/Plugin.pm`, `SqueezeDSP/UI_Functions.pm`, `SqueezeDSP/Utils.pm`, `SqueezeDSP/TemplateConfig.pm`
- **Diff:** this commit has the feature before upsampling and DSD were mixed in.
  ```powershell
  git diff 1487b51 0aa01d2 -- SqueezeDSP/Configuration.pm SqueezeDSP/Plugin.pm SqueezeDSP/UI_Functions.pm SqueezeDSP/Utils.pm
  ```
- **Depends on:** P1, P2
- **Status:** done, merged on 2027-01-01. Tested against LMS's own rule picker with six kinds of player, and in LMS on one player: switching during SpotOn and Qobuz FLAC tracks, with C-3PO installed. Synced players are not tested in LMS.
- **Done differently from the fork:** `installRuleHook` wraps LMS's `getConvertCommand2`. Where a player has our rule for a source, LMS is offered only our rules. The fork reorders `myFormats` instead, which Squeezebox 2, 3, Boom and Transporter do not have, so some sources would skip the DSP there. So `applyFormatOrder`, `coveredFormats`, `nativeFormats`, `applyClientState` and `$MODEL$` are not needed, and were not ported.
- **Our rules are not in LMS's table:** they are lent to it for each pick. C-3PO skips its copy of an LMS rule where the player has one already, so switching the DSP off left FLAC with no rule. They no longer show on LMS's File Types page.
- **No usable rule:** if none of our rules can take a stream (remote ALAC or DSD), LMS's rule is used and a warning is logged.
- **SpotOn's `son`:** now has rules. It is Ogg that SpotOn passes straight to any player listing `ogg`, so it skipped the DSP.
- **Conf edits:** the conf file is checked each time a stream opens, and our rules are loaded again if it changed. Only rules that run our engine are taken. The plugin still overwrites hand edits when it rewrites the file.
- **Formats:** FLAC if the whole sync group takes it, then WAV, then MP3.
- **Change:** a player with the DSP off gets no rules and plays as if the plugin were absent. `clientState` decides, and `warnMixedSync` logs a sync group with mixed settings. `removeNativeConversion` and `removeUnwantedConversion` are gone.
- **Decided:** players without FLAC keep the DSP, where the fork turns it off. They get `WAV16` and `MP3` rules.
- **Verify:** with two players, one on and one off: the "off" player streams natively, the "on" player uses the engine, and switching either takes effect without a restart. A player without FLAC still plays through the engine. Repeat with LMS's "Prefer native format" on, after a preset load, and after a player reconnects.

#### [x] P4. Saving settings re-opens any source

- **Files:** `SqueezeDSP/UI_Functions.pm`
- **Diff:**
  ```powershell
  git diff 139171a^ 139171a -- SqueezeDSP/UI_Functions.pm
  ```
- **Depends on:** P3 (`isOn` skips players with the DSP off)
- **Status:** done with P3, merged on 2027-01-01. Tested outside LMS with 32 cases, and in LMS on one player.
- **Change:** `restartStream` opens the playing stream again for every source that can seek, SpotOn and WMA included. Live stations are played again. A paused track uses the new settings when resumed, and a paused live station is stopped.
- **Done differently from the fork:** a track that cannot seek changes at the next track, where the fork restarts it from the beginning. So do Spotify Connect and AirPlay, as another device controls them.
- **Verify:** press Apply while playing FLAC, WMA, APE and radio, while paused, and in a track's last second.

#### [x] P5. Validate number boxes

- **Files:** `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/index.html`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/js/sqdsp_peq_ctl.js`
- **Diff:**
  ```powershell
  git diff 9a81dcc^ 9a81dcc -- SqueezeDSP/HTML
  ```
- **Depends on:** P0
- **Status:** merged on 2027-01-01. Tested in Edge with 32 entries. In LMS, the saved player JSON has both gains and FIR Strength as numbers. A FIR Strength of 0 now shows as 0, and an empty gain saved earlier is replaced when the page loads.
- **Change:** an empty or invalid entry returns to the last value. ReplayGain and FIR Strength are saved as numbers; an empty fixed gain saved as text makes the engine drop all ReplayGain settings.
- **Verify:** try blank, `-`, letters and out-of-range values in each box, then check the saved player JSON. Balance still reaches +/-40.

#### [x] P6. REW and AutoEQ import

- **Files:** `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/js/sqdsp_peq_lib.js` and `sqdsp_autoeq.js`; the import itself is in `live/sqdsp_live.js`
- **Status:** done with S1 on 2027-01-01. Tested in Edge against a test LMS.
- **Change:** `parseEQText` reads files by keyword, not position, and an import leaves FIR, loudness and the other settings alone. `fetchBest` downloads headphone files directly, avoiding GitHub's limit of 60 API calls an hour. Q and Slope convert exactly, within the page's Slope limit of 1.2: a steeper shelf is held there.
- **Differs from our old page:** an import sets Preamp to 0 and does not use the file's Preamp line. The engine already lowers the level by the bands' largest boost.
- **Checked:** one file mixing REW, AutoEQ and Equalizer APO lines, with OFF and `None` filters, a bandwidth in octaves, and a shelf without a Q. An HD 650 search, download and load, with no call to `api.github.com`.

#### [x] P7. Small plugin fixes

- **Files:** `SqueezeDSP/Plugin.pm`, `SqueezeDSP/Binary.pm`, `SqueezeDSP/Gapless.pm`, `SqueezeDSP/Utils.pm`, `SqueezeDSP/UI_Functions.pm`
- **Status:** done on 2027-01-01, tested in a test LMS.
- **Change:**
  - A debug log switch (`setDebug`, `squeezedsp.debuglog`), on the page's Debug tab.
  - `debugOnce`, so a missing file is logged once.
  - A deleted preset no longer stays selected.
  - `postinitPlugin` adds an entry to Material's player menu. `shutdownPlugin` unsubscribes the client, sync and gapless events.
  - Ours: `logsummaryQuery` reads only the last 1 MB of the log, as the page asks for it every 15 seconds.
- **Checked:** the switch changes `SqueezeDSP_config.json` both ways; deleting the active preset clears it; Material 6.6.0 lists the entry; the server stops without errors. Not clicked in Material itself.

#### [x] P8. Output tab: format, bit depth and sample rate per player

Our own addition, not from the fork, so there is no diff.

- **Files:** `SqueezeDSP/Output.pm` (new), `SqueezeDSP/Configuration.pm`, `SqueezeDSP/TemplateConfig.pm`, `SqueezeDSP/Plugin.pm`, `SqueezeDSP/Status.pm`, `SqueezeDSP/UI_Functions.pm`, `SqueezeDSP/Utils.pm`, `SqueezeDSP/Page.pm`, `SqueezeDSP/strings.txt`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/live/sqdsp_live.js`, `foxLyrionDSP/LyrionDSPProcessAudio/resample.go`, `LyrionDSPProcessAudio.go` and `SqueezeDSP/Bin/publish*/`
- **Depends on:** P3
- **Status:** done on 2027-01-01. Tested against a separate LMS 9.0.3 on Windows with simulated players, and in Edge. Not tested on a real player, the Pi, or a UPnP bridge.
- **Settings:** in the player's settings file, beside `Client`, and not part of a preset:
  ```json
  "Environment": { "OutputFormat": "auto", "BitDepth": 24, "RateMode": "match", "SampleRate": 0 }
  ```
  - `OutputFormat` is `auto`, `FLAC`, `WAV` or `MP3`. `auto` is the first of FLAC, WAV and MP3 that the player takes, and is used if the player cannot take the chosen one.
  - `RateMode` is `match`, `highest` or `fixed`. `match` keeps the track's rate if the player and format take it. `highest` raises each track to the highest multiple of 44.1 or 48 kHz in its own family that they take. `fixed` resamples every track to `SampleRate`.
  - The page offers only the rates that the player and format both take. A fixed rate that no longer fits, as in a sync group, drops to the highest in its family that does.
  - The engine gets `--maxSampleRate` with `--ratemode`, so the plugin and engine must ship together.
- **Cost:** convolution runs at the output rate. CPU seconds per minute of music on the Windows PC, 265 ms FIR, WAV output: 44.1 kHz unchanged 0.33, to 88.2 kHz 1.0, to 176.4 kHz 1.9, to 192 kHz 2.2, to 768 kHz 8.2. Not measured on the Pi 3B.
- **Limits by format:** FLAC 352.8/384 kHz, WAV 705.6/768 kHz, MP3 44.1/48 kHz. A track over the limit goes to the highest rate in its own family, so 705.6 kHz to FLAC is 352.8, not 384 kHz as before.
- **Player limits:** read from LMS each time, for the whole sync group, and not saved. LMS is not told a player's bit depth, so the user chooses; only the first Squeezebox and the SliMP3 are held to 16 bit.
- **Rules:** each player has rules for every format it takes. Depth and rate are put into the command as a stream starts, so changing them does not rewrite the conf.
- **WAV announcement:** LMS tells the player the track's own depth, rate and byte order, not those of our stream, which plays as noise on a player that goes by them. `installAnnounceHook` corrects the message. LMS has no code above 384 kHz, so higher rates depend on the player reading the WAV header.
- **PCM:** offered in place of WAV to players that list `pcm` but not `wav`. It keeps the input's depth, up to 384 kHz, and is never chosen automatically.
- **Changed for players without FLAC:** their WAV is now 24 bit by default. It was 16.

### Engine slices

#### [x] E1. ReplayGain level measured over the audio band

- **Files:** `foxAudioLib/foxConvolverPartition/foxConvolverPartition.go`, `foxAudioLib/foxConvolverPartition/rmsgain_test.go` (new)
- **Diff:**
  ```powershell
  git diff --ignore-space-at-eol 3a6d5cd:foxConvolverPartition/foxConvolverPartition.go 10ef466:engine/foxAudioLib/foxConvolverPartition/foxConvolverPartition.go
  git diff 1487b51 9c9ab1d -- engine/foxAudioLib/foxConvolverPartition/rmsgain_test.go
  ```
- **Depends on:** P0
- **Change:** `RMSGainInBand` measures 20 Hz to 20 kHz. Today the filter's average includes everything up to Nyquist, so with ReplayGain on, the level rises with the sample rate. Raise `savedFilterVersion`.
- **Status:** done. With the same filter at -3 dB, the program shipped before this plays 2.2 dB louder at 192 kHz than at 44.1 kHz. The new one logs `convolverRMSGain` 0.5459 at 44.1, 96 and 192 kHz. Saved filters are rebuilt once.
- **Cost:** one extra FFT per channel, only when a filter is built: 3.2 ms and 3.2 MB for 50,865 samples at 192 kHz on the PC, not measured on the Pi. Nothing per block.
- **Verify:** `go test -run RMSGain ./foxConvolverPartition/`. Play one track at 96 and 192 kHz with the same FIR and ReplayGain on: `convolverRMSGain` in the log matches.

#### [x] E3. Read 32-bit whole-number audio, drop sox from the SpotOn rules

Our own addition, not from the fork, so there is no diff.

- **Files:** `foxAudioLib/foxAudioDecoder/foxAudioDecoder.go`, `foxAudioLib/foxAudioDecoder/foxWavReader/foxWavReader.go`, `foxAudioLib/foxAudioDecoder/formatTest/format_test.go` (new), `SqueezeDSP/TemplateConfig.pm`, `SqueezeDSP/Bin/publish*/`
- **Depends on:** P0; P2 (same rules file)
- **Status:** the engine change is in foxAudioLib `5cf736f`, and the six programs built with it are in `Bin` since `9cc6c24`. The five SpotOn rules no longer use sox (config revision 0.2.09). Old and new rules were compared through the shipped Windows engine with 16, 24 and 32-bit tones at 44.1 and 96 kHz: 16 and 24-bit output is identical, and 32-bit differs by at most one 24-bit step. In LMS on the Windows player, 32-bit WAVs with both kinds of header play as a clean low tone; the 32-bit FLAC does not play, as expected (see Verify). SpotOn plays normally with the new rules. Also available for high-rate checks: `Music\Formats\test_768k_24bit.wav`, a 30-second 1 kHz test tone (768 kHz, 24-bit, mono, peak -18 dB).
- **Change, engine:** two small faults sent 32-bit whole numbers down the floating-point path in `convert32Bit`, which already handles both.
  - Raw input: the `"PCM"` case in `Initialise` never sets the format. Add `myDecoder.WavDecoder.AudioFormat = foxWavReader.PCM`.
  - WAV with an extensible header: the format ID never matches, as its first bytes are stored in the opposite order to the constants (and `waveFormatExPCM` is the wrong ID). Right after `w.formatEx` is set from `guidBytes`, add `w.audioFormat = mapUint16ToWaveFormat(binary.LittleEndian.Uint16(guidBytes))`. Correcting the constant alone does not fix it.
- **Change, rules:** once the new engine is in `Bin`, remove the sox step from the five SpotOn rules (`soc` to mp3, wav and flc, `smp` to mp3, `sof` to flc) and pass `--bitsin=$SAMPLESIZE$`, as the Spotty rules do. Raise the config revision. Never ship these rules with an older engine: any 32-bit audio sent to them would play as loud noise.
- **Cost:** nothing per block in the engine. Saves one sox process per SpotOn track; not measured.
- **Verify:** `go test ./foxAudioDecoder/formatTest/` in foxAudioLib (four of its 12 cases fail without the fix). Play a 32-bit WAV with each kind of header, starting at low volume. A 32-bit FLAC cannot be checked with the `flac` 1.3.4 that LMS includes on Windows: it stops with "bits per sample is 32, must be 4-24", and 32-bit needs `flac` 1.4 or later. After the rule change, play SpotOn, skip a track, and try Spotify Connect. SpotOn 2.3.18 sets no sample size, so LMS passes 16 bits; no 32-bit SpotOn source is known.

#### [ ] F1. Built-in FLAC encoder, replacing sox

Our own addition, not from the fork, so there is no diff.

- **Files:** `foxAudioLib/foxAudioEncoder/foxFlacEncoder/` (new), `foxAudioLib/foxAudioEncoder/foxAudioEncoder.go`, `foxLyrionDSP/LyrionDSPProcessAudio/LyrionDSPProcessAudio.go`, `foxAudioLib/go.mod`
- **Depends on:** P0
- **Change:** resampling now happens before the DSP, so sox only packs the audio. Encode in the engine behind the existing `EncoderInterface`, and use its `Closer` to write the last block.
  - It must be pure Go, as builds use `CGO_ENABLED=0`, and it must build for ARMv7.
  - Keep today's output: 24-bit, up to 384 kHz, left and right stored separately. Level 0 was chosen because storing the difference needs 25 bits and may trip some players.
  - sox adds dither by default when it reduces 32 bits to 24. Decide whether to keep that.
  - Look at [tphakala/go-flac](https://pkg.go.dev/github.com/tphakala/go-flac) first (pure Go, streaming, up to 24-bit); its compression and licence are not checked yet. A small encoder of our own is the alternative.
  - Keep sox as a fallback until this is proven on real players. The transcoding rules still use sox to decode some formats.
- **Cost:** saves starting one process per track and a pipe copy; encoding moves into the engine. Not measured. Record start time, CPU and allocations before and after, on the PC and the Pi 3B at 24/192 with a FIR (see the baseline above). There, sox costs 2.2%, so that is the most CPU this can save: the built-in encoder should add no more than that to the engine.
- **Verify:** unit tests that encode, then decode with `flac -d` and compare every sample, at 16 and 24 bits, mono and stereo, 44.1 to 384 kHz, with a short last block. `flac -t` passes. Then play on each type of player, with seek, skip and a gapless album, including Qobuz, which had static after an earlier encoder change.

#### [ ] F2. Built-in MP3 encoder, replacing LAME

Our own addition, not from the fork, so there is no diff.

- **Files:** `foxAudioLib/foxAudioEncoder/foxMp3Encoder/` (new), `foxAudioLib/foxAudioEncoder/foxAudioEncoder.go`, `foxLyrionDSP/LyrionDSPProcessAudio/LyrionDSPProcessAudio.go`, `foxLyrionDSP/LyrionDSPProcessAudio/resample.go`, `foxAudioLib/go.mod`
- **Depends on:** F1 (the same wiring)
- **Change:** MP3 output uses LAME today, not sox, at 320 kbps. The engine already resamples to 44.1 or 48 kHz first. Move `MP3SampleRate` out of `foxAdapterEncoder`, as `resample.go` needs it.
  - Candidates, all pure Go: [tphakala/go-mp3](https://pkg.go.dev/github.com/tphakala/go-mp3) (MIT, 320 kbps, described by its author as new and little tuned) and [braheezy/shine-mp3](https://github.com/braheezy/shine-mp3) (fixed-point; licence and 320 kbps not checked).
  - **Risk:** LAME is likely to sound better. Compare by ear and by measurement, and keep LAME if the difference is audible. MP3 is only the fallback format, so this matters less than F1.
- **Cost:** as F1, not measured.
- **Verify:** unit tests decode the output and check length, level and frequency response at 44.1 and 48 kHz, mono and stereo. Play on a player limited to MP3, with seek and skip.

### Gapless and stream-start slices

#### [x] G1. Gapless note, filter tails played out

- **Files:** `SqueezeDSP/Gapless.pm` (new), `SqueezeDSP/Plugin.pm`, `SqueezeDSP/Utils.pm`, `foxLyrionDSP/LyrionDSPProcessAudio/gapless.go` (new), `foxLyrionDSP/LyrionDSPProcessAudio/gapless_test.go` (new), `foxLyrionDSP/LyrionDSPProcessAudio/LyrionDSPProcessAudio.go`, `foxLyrionDSP/LyrionDSPProcessAudio/resample.go`, `foxLyrionDSP/LyrionDSPSettings/LyrionDSPSettings.go`
- **Diff:** this commit has the first, simplest version.
  ```powershell
  git diff 0c2dcd0^ 0c2dcd0 -- SqueezeDSP/Gapless.pm engine/foxLyrionDSP/LyrionDSPProcessAudio/gapless.go engine/foxLyrionDSP/LyrionDSPProcessAudio/gapless_test.go
  git diff 0c2dcd0^ 0c2dcd0 -- engine/foxLyrionDSP/LyrionDSPProcessAudio/LyrionDSPProcessAudio.go
  git diff --ignore-space-at-eol a11e1c9:LyrionDSPSettings/LyrionDSPSettings.go 9c9ab1d:engine/foxLyrionDSP/LyrionDSPSettings/LyrionDSPSettings.go
  ```
- **Depends on:** P0
- **Status:** done, signed off on 2027-01-01 after light testing in LMS on the Windows player: a gapless join between two 96 kHz Qobuz tracks, and seeks, which start clean. Not checked in LMS: a long reverb tail, shuffle, and removing the next track. In tests that run whole tracks through the engine, three gapless tracks match one long track, resampled or not. The Windows program also gives identical FLAC output. `Gapless.pm` was tested with stand-ins for the LMS modules.
- **Different from the fork:** player ids with dots (IP addresses) also find their note; the old note is removed first, so a failure never leaves a wrong one; the resampler is emptied with its own `Flush`. Tracks at different source rates that go out at the same rate are joined too.
- **Change:** the plugin writes a small file per player saying whether this track continues the last one and what follows. The engine uses the saved state only when it does, and otherwise plays each filter out to its end, which is cut off today. Skip everything to do with DSD.
  - From the settings diff take only `raw`. `--trackURL=` is lower-cased today, so the previous track would never match.
  - Turn `installReplayGainHook` into one stream-start hook that calls each feature in turn. N1, U1 and X1 join it, so LMS is wrapped only once.
  - Add `Gains []float64` to `DSPResidualsCache` now, so G2 does not change the format again. Raise `CACHE_VERSION`.
- **Cost:** one small file read at each end of a track; the stream gets longer by the filter's length when nothing follows.
- **Verify:** `go test ./LyrionDSPProcessAudio/`. Play a gapless album, then seek, skip, shuffle, and remove the next track: no click, and no leftover sound from an earlier track. A long reverb impulse decays fully after the last track.

#### [x] G2. Each track keeps its own gain at a join

- **Files:** `foxLyrionDSP/LyrionDSPProcessAudio/joingain.go` and `joingain_test.go` (new), `foxLyrionDSP/LyrionDSPProcessAudio/LyrionDSPProcessAudio.go`, `foxLyrionDSP/LyrionDSPProcessAudio/gapless.go`, `foxAudioLib/foxConvolverPartition/foxConvolverPartition.go`, `foxAudioLib/foxConvolverPartition/joingain_test.go` and `junction_test.go` (new)
- **Diff:**
  ```powershell
  git diff 72303ff^ 72303ff -- engine/foxLyrionDSP engine/foxAudioLib/foxConvolverPartition
  git diff 0c2dcd0^ 0c2dcd0 -- engine/foxAudioLib/foxConvolverPartition/junction_test.go
  ```
- **Depends on:** G1
- **Status:** done, signed off on 2027-01-01 with G1. Playlists with different gains or mixed sample rates were not checked in LMS. In the tests each track and its decay match the track played alone at its own gain, including 96 to 192 kHz on a 48 kHz player. With `joinGain` turned off the same tests fail.
- **Different from the fork:** there is no silence between tracks when the source rate changes. `restoreResampler` sends the last track's final samples first, and its filter decay carries on under the next track. There is no separate `playOutLast`.
- **Change:** the last track's filter decay currently plays at the next track's ReplayGain. `joinGain` scales the carried state with `ScaleState`; `foxStreamResampler` already has `Scale`. The same commit has `playOutLast`, which finishes the last track properly when the source rate changes. Leave out its `length.go` part until X1.
- **Cost:** one pass over the saved state at the start, only when the gain differs.
- **Verify:** `go test -run JoinGain ./foxConvolverPartition/` and `go test -run Join ./LyrionDSPProcessAudio/`. Play a playlist with very different track gains and a long FIR, and one mixing 44.1 and 96 kHz.

#### [x] N1. Show the applied ReplayGain in Now Playing

- **Files:** `SqueezeDSP/Utils.pm`
- **Status:** done on 2027-01-01.
- **Change:** LMS shows no gain when its own ReplayGain is off. `_showGain` stores what the engine applies, after LMS has sent its own gain to the player, so the player never gets ours as well. `_pickGain` must stay the same as the Go `pickReplayGain`, which uses the fixed gain for an album without an album gain.
- **Limit:** LMS's `status` query reports the track's own tag where there is one, so a player screen or app that uses it can show the tag and not the peak-limited gain.
- **Checked:** the 31 cases of the engine's `replayGain_test.go`. In a test LMS, the stored gain equals the level change in the engine's log for track, smart and fixed gains, and with ReplayGain off none is stored. Album gain is checked live with Qobuz. The Spotify gain is checked with stand-ins for Spotty and SpotOn, whose plugins report a gain of 0 when LMS's ReplayGain is off: that no longer hides ours, and SpotOn's `spoton://` tracks now get the Spotify gain.

### Settings page

#### [x] S1. The fork's settings page in place of ours

- **Files:** `SqueezeDSP/Page.pm`, `SqueezeDSP/Status.pm` (ours, smaller than the fork's), `SqueezeDSP/strings.txt`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/live/` and the `sqdsp_*.js` files in `js/`. The old `index.html`, `restart.html`, `css/sqdsp_all.css`, their scripts and the unused `Settings.pm` are removed.
- **Status:** done on 2027-01-01. Tested in Edge, wide and phone-sized, against a test LMS with two stand-in players. Not tested: Firefox, Safari, real phones, inside Material, Linux.
- **Hidden until the engine supports them:** the Upsampling and DSD tabs (`HIDDEN_TABS` in `sqdsp_live.js`), and the Processing speed and Exact length rows. Show each again with its slice: U1 and X1, or the parked items.
- **Kept ours:** Balance reaches +/-40 (the fork stops at 12), the number checks from P5, the plugin name, the wiki and Ko-fi links. Left out: the filter guide (`filters.html`), and the fork's raw log and benchmark pages.
- **Import tab (ours):** the AutoEQ search and the file drop area have their own tab, as the fork's PEQ tab cut them off in narrow windows. A headphone is loaded as a FIR file, or as PEQ bands if the box is ticked. PEQ bands open the PEQ tab and wait for Save. The prompt names the FIR file it replaces.
- **Signal path:** `Status.pm` reads the source, output and resampling from the command LMS builds at stream start. It has no real output rate for LMS 9.2's Now Playing; that is still parked.

### Larger features

#### [ ] U1. Upsampling option

- **Files:** `SqueezeDSP/Upsample.pm` (new), `SqueezeDSP/Configuration.pm`, `SqueezeDSP/TemplateConfig.pm`, `SqueezeDSP/UI_Functions.pm`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/live/sqdsp_live.js` (the hidden `src` tab), `foxLyrionDSP/LyrionDSPSettings/LyrionDSPSettings.go`, `foxLyrionDSP/LyrionDSPProcessAudio/resample.go`
- **Diff:** read `upsampleSpec` and `_upsample`; skip DSD.
  ```powershell
  git diff 1487b51 9c9ab1d -- SqueezeDSP/Upsample.pm
  git diff 0aa01d2 9c9ab1d -- SqueezeDSP/Configuration.pm SqueezeDSP/TemplateConfig.pm
  git diff --ignore-space-at-eol a11e1c9:LyrionDSPSettings/LyrionDSPSettings.go 9c9ab1d:engine/foxLyrionDSP/LyrionDSPSettings/LyrionDSPSettings.go
  ```
- **Depends on:** P3, G1
- **Partly done:** P8 raises tracks to the player's highest rate or to a fixed one, with the filter already in the engine. What is left is the choice of filter.
- **Change:** `--upsample` and `--upfilter` take each track to the player's best rate with a chosen filter. The resampler is already here; this adds the options, rules and controls. Keep FLAC at 384 kHz or below. Off by default.
- **Cost:** convolution then runs at the higher rate. Measure 44.1 to 176.4 kHz with a FIR on the Pi 3B before offering it there.
- **Verify:** `go test ./LyrionDSPSettings/ ./LyrionDSPProcessAudio/`. Play 44.1, 48 and 96 kHz tracks and check the rate in the log and a gapless join. For the filters, `go test ./foxStreamResampler/` takes several minutes; `-run 'ParseChoice|SineExact|State'` is the quick check.

#### [ ] X1. Exact length for WAV output

- **Files:** `SqueezeDSP/WavLength.pm` (new), `SqueezeDSP/TemplateConfig.pm`, `SqueezeDSP/Configuration.pm`, `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/live/sqdsp_live.js` (the hidden `pcm` tab and Exact length row), `foxLyrionDSP/LyrionDSPProcessAudio/length.go`, `flacseek.go` and `tail.go` (new), `foxLyrionDSP/LyrionDSPProcessAudio/LyrionDSPProcessAudio.go`, `foxLyrionDSP/LyrionDSPSettings/LyrionDSPSettings.go`
- **Diff:**
  ```powershell
  git diff 1487b51 0aa01d2 -- SqueezeDSP/TemplateConfig.pm
  git diff 94b90ce^ 94b90ce -- SqueezeDSP/WavLength.pm engine/foxLyrionDSP
  git diff 72303ff^ 72303ff -- engine/foxLyrionDSP/LyrionDSPProcessAudio/length.go
  ```
- **Depends on:** P8, G2
- **Change:** 24-bit WAV itself came with P8. What is left is stating the true length in the header where the engine does not know it, as for most piped sources, for players that stick at the end of a track. Start with `--wavlength`; add `--insamples`, `--flacseek` and `--tail` only if needed.
- **Verify:** `go test ./LyrionDSPProcessAudio/ ./LyrionDSPSettings/`. Play to the end of local, Qobuz and radio sources on squeezelite `-W` and a UPnP player, including after a seek.

### Parked: decide whether you want these first

Each is big enough to need its own plan. None blocks the slices above.

| Item | Files | Diff | Needs |
|---|---|---|---|
| MP3 at LMS's Bitrate Limiting | `Configuration.pm`, `Plugin.pm` | `git diff 0aa01d2 10ef466 -- SqueezeDSP/Configuration.pm SqueezeDSP/Plugin.pm` | P3 |
| DSD decoding in the engine | `gipsyDSDReader/`, `foxAudioDecoder.go` | `git diff 1487b51 9c9ab1d -- engine/foxAudioLib/foxAudioDecoder/gipsyDSDReader` | P3, G2 |
| DSD output, PEQ at DSD rates | `gipsyDSDEncoder/`, `foxAudioEncoder.go`, `foxPEQ.go` | `git diff 1487b51 9c9ab1d -- engine/foxAudioLib/foxAudioEncoder/gipsyDSDEncoder` | DSD decoding, U1, X1 |
| Processing speed | `gipsySpeed/`, `Status.pm` | `git diff 1487b51 9c9ab1d -- engine/foxAudioLib/gipsySpeed SqueezeDSP/Status.pm` | G1 |
| Real output rate in LMS 9.2's Now Playing | `NowPlaying.pm`, `Status.pm` | `git diff 1487b51 9c9ab1d -- SqueezeDSP/NowPlaying.pm` | S1 |
| Filter guide for the settings page | `filters.html` | `git show 9c9ab1d:SqueezeDSP/HTML/EN/plugins/SqueezeDSP/filters.html` | U1 |
| Remove unused packages | see "Removed" in FORK-CHANGES.md | none: delete by hand, last | all |
