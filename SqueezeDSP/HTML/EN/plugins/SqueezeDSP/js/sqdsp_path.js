/*---------------------------------------------------
The Signal tab: what the player's stream goes through, from squeezedsp.status, in words (drawn by
live/sqdsp_live.js renderStatus). One row per stage, only the ones in use; the DSP row lists the parts that are on;
Stages is on the Debug tab. L: the page's strings (Page.pm %LABELS), with an English default for any missing.
-----------------------------------------------------*/
var SqdspPath = (function () {
    'use strict';

    function fmt(s, v) { return String(s == null ? '' : s).replace('%s', v); }
    function num(v, d) { var n = Number(v); return (v === '' || v === null || v === undefined || !isFinite(n)) ? d : n; }
    function rate(hz) {
        hz = num(hz, 0);
        if (!hz) { return ''; }
        if (hz >= 1000000) { return (Math.round(hz / 10000) / 100) + ' MHz'; }
        return (Math.round(hz / 100) / 10) + ' kHz';
    }
    function speedText(n) { n = num(n, 0); return n >= 100 ? String(Math.round(n)) : n.toFixed(1); }
    // a gain in words, empty at 0 dB: '-6.0 dB', '+1.5 dB', ''
    function gainText(v) { v = num(v, 0); return Math.abs(v) < 0.05 ? '' : (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'; }
    // a stream in words, for Source and Output alike: format, rate (DSD by name), then depth, bitrate or quality:
    // 'FLAC · 96 kHz · 24-bit', 'DSF · DSD64 · 1-bit', 'Opus · 48 kHz · 256 kbps'
    function streamText(format, hz, depth) {
        return [format, hz ? DSD_RATE_NAMES[hz] || rate(hz) : '', depth].filter(Boolean).join(' · ');
    }

    var DSD_RATE_NAMES = { 2822400: 'DSD64', 5644800: 'DSD128', 11289600: 'DSD256', 22579200: 'DSD512' };
    // the engine's filters (Upsample.pm @FILTERS) in the engine's order: [value, family, length, phase]. Each length's
    // phases run linear to minimum, with the linear-leaning intermediates (80% and 70%) between
    var FILTERS = (function () {
        var out = [];
        [['', 'kaiser', ['short', 'long', 'xlong']], ['gauss-', 'gauss', ['short', 'medium', 'long']],
         ['halfband-', 'halfband', ['']], ['slow-', 'slow', ['']]].forEach(function (f) {
            f[2].forEach(function (l) {
                ['lin', 'int80', 'int70', 'int', 'min'].forEach(function (p) { out.push([f[0] + (l ? l + '-' : '') + p, f[1], l, p]); });
            });
        });
        out.push(['nonring', 'nonring', '', '']);
        return out;
    })();
    var FILTER_PHASE_NAMES = { lin: 'Linear', int80: 'Intermediate 80%', int70: 'Intermediate 70%', int: 'Intermediate', min: 'Minimum' };
    var PHASE_NAMES = { linear: 'Linear', intermediate: 'Intermediate', minimum: 'Minimum' };
    var ROLE_NAMES = { 'flac-dec': 'FLAC decode', 'flac-enc': 'FLAC encode', soxr: 'soxr', soxrate: 'SoX rate',
                       level: 'level', dsp: 'DSP', sox: 'SoX', ffmpeg: 'ffmpeg', wavlength: 'WAV length', dsd: 'DSD decode',
                       'mp3-enc': 'MP3 encode', 'opus-enc': 'Opus encode', 'ogg-enc': 'Vorbis encode' };
    var CODECS = { flc: 'FLAC', alc: 'ALAC', aif: 'AIFF', wav: 'WAV', mp3: 'MP3', aac: 'AAC', mp4: 'AAC', ogg: 'Ogg Vorbis',
                   ops: 'Opus', dsf: 'DSF', dff: 'DFF', wvp: 'WavPack', ape: 'APE', wma: 'WMA', mpc: 'Musepack',
                   alcx: 'ALAC', mp4x: 'AAC', ogf: 'Ogg FLAC', wmal: 'WMA Lossless', wmap: 'WMA Pro', wvpx: 'WavPack', hls: 'HLS', sls: 'MPEG-4 SLS',
                   mov: 'QuickTime', spt: 'Spotify', soc: 'Spotify', sof: 'Spotify', son: 'Spotify', smp: 'Spotify' };

    function familyName(f, L) {
        return { kaiser: L.filterKaiser || 'Kaiser', gauss: L.filterGauss || 'Gaussian', halfband: L.filterHalfBand || 'Half-band',
                 slow: L.filterSlow || 'Slow roll-off', nonring: L.filterNonRinging || 'Non-ringing' }[f] || f;
    }
    // a filter as the page names it: "Kaiser · Short · Linear", "Non-ringing"
    function filterName(v, L) {
        for (var i = 0; i < FILTERS.length; i++) {
            var f = FILTERS[i];
            if (f[0] !== v) { continue; }
            var len = { short: L.filterShort || 'Short', medium: L.filterMedium || 'Medium', long: L.filterLong || 'Long',
                        xlong: L.filterXLong || 'Extra-long' }[f[2]];
            return [familyName(f[1], L), len, FILTER_PHASE_NAMES[f[3]]].filter(Boolean).join(' · ');
        }
        return v;
    }
    function integratorName(i, L) {
        return { lin: L.dsdIntLin || 'Linear', int: L.dsdIntInt || 'Intermediate', min: L.dsdIntMin || 'Minimum',
                 nonring: L.filterNonRinging || 'Non-ringing' }[i] || i;
    }

    // the Signal tab's rows, in order: [key, label] (Stages is the Debug tab's row)
    function rowNames(L) {
        return [['source', L.source || 'Source'], ['up', L.tabSrc || 'SRC'], ['dsp', L.dsp || 'DSP'],
                ['out', L.output || 'Output']];
    }

    // squeezedsp.status's answer (null: none yet) in words: { state, title, artist, speed, speedNone,
    // rows: { source, up, dsp, out, stages } }, a row '' where it has nothing to say (the page hides it).
    // parts(track, dsp): the DSP row's lines, the parts that are on, in the engine's order
    function view(STATUS, L, parts) {
        L = L || {};
        var st = STATUS || {}, now = st.now || {}, p = st.pipeline || {};
        var mode = now.mode || 'stop', playing = mode === 'play';
        var out = { state: playing ? '' : mode === 'buffering' ? (L.buffering || 'Buffering')
                                  : (mode === 'pause' ? (L.paused || 'Paused') : (L.stopped || 'Not playing')),
                    title: now.title || '', artist: now.artist || '', speed: '-', speedNone: true, rows: {} };
        function row(name, text) { out.rows[name] = text || ''; }
        // a pipeline runs while LMS streams its track, so near a track's end it has finished and the server keeps its
        // last figures (finished). The rows stay the playing track's until the track changes

        // SRC, DSP and Output come from the playing track's command, whether its pipeline still runs or not; none for a
        // track not streamed through us. Stages and the speed only from a running or finished pipeline
        var live = !!(STATUS && (p.running || p.finished));
        var figures = !!(STATUS && p.output);
        // the engine's own speed: how many times faster than real time it works, its waits left out. Only while
        // playing: none when paused, stopped or buffering
        var real = !!(STATUS && (p.running || p.finished)) && p.realtime !== undefined && p.realtime !== null;
        if (playing && real) {
            out.speed = fmt(L.realtime || '%sx realtime', speedText(p.realtime));
            out.speedNone = false;
        } else if (playing && p.running) {
            out.speed = L.measuring || 'Measuring...';
        }

        var track = now;
        row('source', (mode !== 'stop' || p.running) ? streamText(track.type ? CODECS[track.type] || String(track.type).toUpperCase() : '',
                                                                  track.rate, track.bits ? track.bits + '-bit' : '') : '');

        if (figures) {
            var r = p.resampler;
            if (r && r.tool === 'rate') {
                // the source's rate is more than the player or the format takes, or another was chosen (the Output tab)
                row('up', rate(r.from) + ' → ' + rate(r.target));
            } else if (r && r.tool === 'engine') {
                // the converter to DSD: the engine upsampled the track itself, with the filter for its rate
                row('up', filterName(r.filter, L) + ' → ' + rate(r.target));
            } else if (r && r.tool === 'decoder') {
                // our engine's own DSD decode: its low-pass and gain
                var dd = [L.dsdDecoder || 'Our decoder'];
                if (r.cutoff) { dd.push(fmt(L.dsdLowpass || '%s low-pass', rate(r.cutoff))); }
                var dg = gainText(r.gain);       // written as every gain on the tab, none at 0 dB
                if (dg) { dd.push(dg); }
                // native DSD: its integrator, and the DSD rate it stays at
                if (r.native) { dd.splice(1, 0, L.dsdNative || 'Native', integratorName(r.integrator, L)); }
                row('up', fmt(L.dsdUp || 'DSD: %s', dd.join(' · ') + ' → ' + (r.native && DSD_RATE_NAMES[r.target] || rate(r.target))));
            } else if (r) {
                var u = [PHASE_NAMES[r.phase] || r.phase];
                if (r.precision) { u.push(r.precision + '-bit'); }
                if (r.passband) { u.push((Math.round(r.passband * 1000) / 10) + '%'); }
                if (r.steep) { u.push(L.steep || 'steep'); }
                var upText = u.join(' · ') + ' → ' + rate(r.target) + ' (' + (r.tool === 'sox' ? 'SoX' : 'soxr') + ')';
                // DSD's own rule resamples through soxr, Upsample on or off: labelled as DSD, not as Upsample
                row('up', r.dsd ? fmt(L.dsdUp || 'DSD: %s', upText) : upText);
            } else {
                // SRC off, or the track already at its target: no SRC row
                row('up', '');
            }
            // the DSP parts that are on, one per line (none: no DSP row)
            row('dsp', (typeof parts === 'function' ? parts(track, p.dsp || {}) : []).join('\n'));
            var o = p.output || {};
            if (o.format === 'DSF') {
                // native DSD out: the engine writes the DSF, at the DSD rate and with the modulator it took
                var mods = { standard: L.dsdOutStandard || 'Standard', clans: 'CLANS', adaptive: L.dsdOutAdaptive || 'Adaptive' };
                // no level shown: PCM's -6 dB going in is DSD's 0 dB, so the two never added up for the reader
                row('out', [streamText('DSF', o.dsd, '1-bit'), o.mod ? fmt(L.dsdOutModulator || '%s modulator', mods[o.mod] || o.mod) : '']
                            .filter(Boolean).join(' · '));
            } else {
                // a reduced stream's encoder states a bitrate or a quality, not a depth
                var oq = o.kbps ? o.kbps + ' kbps' : (o.quality !== undefined && o.quality !== null ? 'q' + o.quality : (o.bits || 24) + '-bit');
                row('out', o.format ? streamText(o.format, o.rate, oq) : '');
            }
        } else {
            ['up', 'dsp', 'out'].forEach(function (n) { row(n, ''); });
        }
        if (live && p.stages) {
            // each stage's cost as a share of the server's whole CPU (every core) at real time; none without the audio
            // or the core count (no /proc: macOS, Windows). Never shown as an 'x', which would read as a second speed
            var cores = num(p.cores, 0), share = num(p.audio, 0) > 0 && cores > 0;
            var stages = share ? (p.stages || []).map(function (s) {
                return (ROLE_NAMES[s.role] || s.role) + ' ' + (100 * num(s.cpu, 0) / num(p.audio, 1) / cores).toFixed(1) + '%';
            }).join(' · ') : '';
            row('stages', stages ? stages + ' ' + (L.totalCpu || 'of total CPU at real time') : '');
        } else {
            row('stages', '');
        }
        return out;
    }

    return { fmt: fmt, num: num, rate: rate, gainText: gainText, DSD_RATE_NAMES: DSD_RATE_NAMES, FILTERS: FILTERS,
             familyName: familyName, filterName: filterName, integratorName: integratorName, rowNames: rowNames, view: view };
})();
