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

**4. `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/index.html`**

- Load `sqdsp_fircheck.js` with the other `sqdsp_*.js` scripts, including the `?v=[% cacheBust %]` suffix.
- In the `control_FIRWavFile` row, change the dropdown's handler to `onchange="NewFieldValue('FIRWavFile', this, false); checkFIRFile(this)"`.
- Put `<span id="fir_warning"></span>` in that row's empty `rowSuffix` cell.

**5. `SqueezeDSP/HTML/EN/plugins/SqueezeDSP/js/sqdsp_core.js`**: after `highlightMatchingOption('sel_FIRWavFile', firPath);`, add:

```javascript
checkFIRFile(document.getElementById('sel_FIRWavFile'));
```

**6. `SqueezeDSP/strings.txt`**: move the two messages here so they can be translated, passing them to the script the way `HighPass_Help` is passed in `index.html`.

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
