/* The SqueezeDSP page: one player's signal path, its processing speed and its controls.
   Page.pm serves the document (with window.SQDSP: the labels and the version); this builds it.
   From Simon Arnold's fork, https://github.com/SimonArnold002/SqueezeDSP (MIT licence, as this plugin).

   PLAYER: ?player=<id> (Material's menu entry passes it), else the player Material has selected, else the first.
   The Player dropdown picks another and puts it in the address, so a reload keeps it.

   POLLING: one request at a time, each turn a gap after the last one settled. LMS allows a browser about six
   connections and Material's own Now Playing needs one, so overlapping polls would starve it. Each turn reads whatever
   else is due (players every 30 s, settings every 10 s, presets every minute), then the status, so the status keeps its
   2 s. It never stops; a failure is shown and the next turn tries again.

   SAVING: squeezedsp.saveall writes the player's whole settings file, so the page keeps the whole file it read (unknown
   fields included) and changes only the fields it shows. Switches and choices save at once; sliders, number boxes, the
   equaliser's bands, Reset and a filter file's import wait for Save (PENDING), because every save restarts the playing
   stream and a slider moves many times.

   Every setting has its help on hover. */
(function () {
    'use strict';

    var CFG = window.SQDSP || {};
    var L = CFG.strings || {};
    var PERIOD = 2000;

    // ---------------------------------------------------------------- helpers
    function $(id) { return document.getElementById(id); }
    // the Signal tab's words and names come from js/sqdsp_path.js
    function fmt(s, v) { return SqdspPath.fmt(s, v); }
    function num(v, d) { return SqdspPath.num(v, d); }
    function make(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined && text !== null) { e.textContent = text; }
        return e;
    }
    // an element's hover help (none when empty), shown by js/sqdsp_tip.js; a <BR> in the text is a line break
    function tip(el, text) { window.SqdspTip.set(el, text); }
    function tipRefresh() { window.SqdspTip.refresh(); }
    function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
    function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
    function truthy(v) { return /^(1|on|true)$/i.test(String(v)); }
    // a setting by its path in the player's settings ('Preamp', 'Delay.delay', 'ReplayGain.mode')
    function getPath(o, path) {
        var parts = String(path).split('.');
        for (var i = 0; i < parts.length; i++) {
            if (o === null || o === undefined || typeof o !== 'object') { return undefined; }
            o = o[parts[i]];
        }
        return o;
    }
    function setPath(o, path, v) {
        var parts = String(path).split('.');
        for (var i = 0; i < parts.length - 1; i++) {
            if (o[parts[i]] === null || typeof o[parts[i]] !== 'object' || Array.isArray(o[parts[i]])) { o[parts[i]] = {}; }
            o = o[parts[i]];
        }
        o[parts[parts.length - 1]] = v;
    }
    // a file's name from its path, either separator
    function baseName(p) { return String(p).split(/[\\/]/).pop(); }
    // a label without its trailing colon ("PEQ Bands:" -> "PEQ Bands")
    function noColon(s) { return String(s == null ? '' : s).replace(/\s*:\s*$/, ''); }
    function rate(hz) { return SqdspPath.rate(hz); }

    // one JSON-RPC request; resolves with its result, rejects with an Error saying why
    function rpc(player, cmd, ms) {
        return new Promise(function (resolve, reject) {
            var x = new XMLHttpRequest();
            x.open('POST', '/jsonrpc.js', true);
            x.setRequestHeader('Content-Type', 'application/json');
            x.timeout = ms || 8000;
            x.onload = function () {
                var r = null;
                try { r = JSON.parse(x.responseText); } catch (e) { r = null; }
                if (!r || r.error || !r.result) {
                    reject(new Error((r && r.error && (r.error.message || r.error)) || ('no result (HTTP ' + x.status + ')')));
                    return;
                }
                resolve(r.result);
            };
            x.onerror = function () { reject(new Error('request failed')); };
            x.ontimeout = function () { reject(new Error('request timed out')); };
            // handle every ending: a request the browser stops (Safari freezing the page) ends in 'abort' alone, and
            // unanswered it left the poller and the saves waiting for good
            x.onabort = function () { reject(new Error('request stopped')); };
            x.send(JSON.stringify({ id: 1, method: 'slim.request', params: [player || '', cmd] }));
        });
    }

    // The defaults for a player with no settings yet. Nothing for the hidden controls (HIDDEN_TABS), so that no settings
    // file gets values for features this engine doesn't have.
    function defaults() {
        return {
            Bypass: 1, Preamp: 0, Balance: 0, Width: 0,
            Delay: { delay: 0 }, Loudness: { enabled: 0, listening_level: 85 }, Filters: [],
            FIRWavFile: '-', Last_preset: '', Preset: 'None', FIRStrength: 100, Crossfeed: 'off',
            ReplayGain: { enabled: 0, mode: 3, fixed_gain: -6.0, spotify_gain: -4.0 }
        };
    }
    // the source's values over the target's: objects merged, arrays replaced
    function merge(target, source) {
        var out = {}, k;
        for (k in target) { if (Object.prototype.hasOwnProperty.call(target, k)) { out[k] = target[k]; } }
        for (k in source) {
            if (!Object.prototype.hasOwnProperty.call(source, k)) { continue; }
            var s = source[k], t = target[k];
            if (s !== null && typeof s === 'object' && !Array.isArray(s) && t !== null && typeof t === 'object' && !Array.isArray(t)) {
                out[k] = merge(t, s);
            } else if (s !== undefined) {
                out[k] = s;
            }
        }
        return out;
    }
    // A player's settings or a preset as read: over a new player's defaults, old equaliser keys turned into bands
    function settingsFrom(read) {
        var d = merge({ Client: defaults() }, read);
        if (d.Client) { oldBands(d.Client); plainNumbers(d.Client); }
        return d;
    }
    // Numbers saved as text, as older pages did: an empty ReplayGain gain makes the engine drop every ReplayGain setting
    function plainNumbers(c) {
        var d = defaults();
        ['Preamp', 'Balance', 'Width', 'FIRStrength', 'Delay.delay', 'Loudness.listening_level',
         'ReplayGain.mode', 'ReplayGain.fixed_gain', 'ReplayGain.spotify_gain'].forEach(function (k) {
            setPath(c, k, num(getPath(c, k), getPath(d, k)));
        });
    }
    // The old equaliser keys (EQBand_<n>, Lowshelf, Highshelf, Lowpass, Highpass; before v0.1.30) as Filters, each as
    // the engine plays it (translateLegacyFilters), so what is heard, shown and saved match: every EQBand_ whatever
    // EQBands says, and a shelf's number as a Q. A band with no frequency is left out.
    function oldBands(c) {
        if (!Array.isArray(c.Filters)) { c.Filters = []; }
        function take(key, type, q) {
            var o = c[key];
            delete c[key];
            if (!o || !(num(o.freq, 0) > 0) || (type !== 'peak' && String(o.enabled) !== '1')) { return; }
            c.Filters.push({ FilterType: type, Frequency: num(o.freq, 0), Gain: /pass$/.test(type) ? 0 : num(o.gain, 0), SlopeType: 'Q', Slope: num(o[q], 0) });
        }
        Object.keys(c).filter(function (k) { return /^EQBand_\d+$/.test(k); })
            .sort(function (a, b) { return a.slice(7) - b.slice(7); })
            .forEach(function (k) { take(k, 'peak', 'q'); });
        delete c.EQBands;
        take('Lowshelf', 'lowshelf', 'slope');
        take('Highshelf', 'highshelf', 'slope');
        take('Lowpass', 'lowpass', 'q');
        take('Highpass', 'highpass', 'q');
    }

    // ---------------------------------------------------------------- state
    var PLAYERS = [];       // [{ id, name, connected }]
    var PID = null;         // the player shown
    var CAN = null;         // what it can take (readclientSettings)
    var DATA = null;        // its whole settings file, over the defaults
    var STATUS = null;      // squeezedsp.status
    var PRESETS = [];       // [{ path, name }]
    var PENDING = {};       // changes waiting for Save, by settings path ('Preamp', 'Delay.delay', 'Filters')
    var FIRS = [];          // the impulse files on the server [{ path, file }]
    var BAND = null;        // the equaliser band the graph draws on its own
    var FIR_PICK = null;    // a FIR just imported from AutoEQ, to select once the server's list holds it
    var GEN = 0;            // bumped by every local change, so a settings read sent before one is ignored
    var NEED = { players: true, settings: true, presets: true, logs: true };
    var T = { players: 0, settings: 0, presets: 0, logs: 0 };
    // (null: this player's log not read yet, after another player was picked)
    var PEAKS = [];         // the player's last tracks' output peaks, oldest first (squeezedsp.logsummary): { v: dBFS,
                            // dsd: DSF out, held: its samples held at the limit }
    var DSD_0DB = 6.02;     // DSD's 0 dB (50% modulation) over its full swing
    var UI = null;          // the built controls

    // a DSF on our engine's own decoder: its low-pass (Hz, 0 none) and gain (dB)
    var DSD_CUTOFFS = [24000, 30000, 50000, 0];
    var DSD_GAINS = [0, 6];
    // DSD out: the converter's DSD rates (UpsampleDSDRate; DSD to DSD keeps the source's rate), the modulators
    // (DSDOutMod) and the DSP's rate in between (DSDOutDSP)
    var DSD_RATES = [2822400, 5644800, 11289600, 22579200];
    var DSD_RATE_NAMES = SqdspPath.DSD_RATE_NAMES;
    // what the converter to DSD does with a DSD file: to its DSD rate, at the file's own, or left untouched
    var DSD_SOURCES = ['upsample', 'source', 'untouched'];
    var DSD_MODS = ['standard', 'clans', 'adaptive'];
    // the engine's resampling filters, [value, family, length, phase] in the engine's order (js/sqdsp_path.js)
    var FILTERS = SqdspPath.FILTERS;
    var FILTER_DEFAULTS = { UpsampleFilterCD: 'short-int80', UpsampleFilterHiRes: 'short-lin',
                            UpsamplePCMFilterCD: 'short-int80', UpsamplePCMFilterHiRes: 'short-lin' };
    // the tabs, in order
    var TABS = ['signal', 'presets', 'dsp', 'src', 'dsd', 'peq', 'conv', 'xfeed', 'import', 'pcm', 'debug'];
    // tabs for what this engine can't do yet: upsampling, native DSD. Built, as the rest of the
    // page expects them, but never shown
    var HIDDEN_TABS = ['src', 'dsd'];
    // the Output tab's sample rates
    var OUTPUT_RATES = [44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000, 705600, 768000];
    var TAB = null;         // the tab shown
    // DSD out's DSP rate (DSDOutDSP): DXD, 176.4k, or native (a DSF's own DSD rate); native's integrator
    // (DSDIntegrator), as the engine names them
    var DSD_DSP_RATES = ['352800', '176400', 'native'];
    var DSD_INTEGRATORS = ['lin', 'int', 'min', 'nonring'];
    var TARGETS = ['family', 'fixed'];
    var TARGET_NAMES = { family: 'Per family', fixed: 'Player max' };
    var MAXRATES = [0, 768000, 384000, 192000, 96000];   // 0: the player's own top rate
    // the equaliser's band types, and crossfeed's settings
    var PEQ_TYPES = ['peak', 'lowshelf', 'highshelf', 'lowpass', 'highpass'];
    var XFEEDS = ['off', 'light', 'medium', 'strong', 'bonkers'];
    var XFEED_NAMES = { off: 'Off', light: 'Light', medium: 'Medium', strong: 'Strong', bonkers: 'Bonkers' };
    // what Reset keeps: how the player is fed, not its DSP
    var RESET_KEEP = ['OutputFormat', 'Upsample', 'UpsamplePCMFilterCD', 'UpsamplePCMFilterHiRes', 'UpsampleTarget', 'UpsampleMax',
                      'UpsampleDSDRate', 'UpsampleDSDSource', 'UpsampleFilterCD', 'UpsampleFilterHiRes', 'DSDCutoff', 'DSDGain', 'DSDOut', 'DSDOutMod',
                      'DSDOutDSP', 'DSDIntegrator', 'ExactLength'];

    function client() { return DATA ? DATA.Client : null; }
    function dirty() { return Object.keys(PENDING).length > 0; }
    // the player's settings as the page shows them: what is stored, with what waits for Save over it
    function view() {
        var c = client();
        if (!c || !dirty()) { return c; }
        var v = clone(c);
        Object.keys(PENDING).forEach(function (k) { setPath(v, k, clone(PENDING[k])); });
        return v;
    }

    // ---------------------------------------------------------------- the player
    function param(name) {
        try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; }
    }
    function find(id) {
        if (!id) { return null; }
        id = String(id).toLowerCase();
        for (var i = 0; i < PLAYERS.length; i++) { if (PLAYERS[i].id.toLowerCase() === id) { return PLAYERS[i].id; } }
        return null;
    }
    function wanted() {
        var m = null;
        try { m = window.localStorage.getItem('lms-material::player'); } catch (e) { m = null; }
        return find(param('player')) || find(m) || (PLAYERS[0] ? PLAYERS[0].id : null);
    }
    function select(id, remember) {
        if (id === PID) { return; }
        PID = id; CAN = null; DATA = null; STATUS = null; PRESETS = []; PENDING = {};
        // the Clipping card stays as it is until this player's log is read, so nothing under it jumps
        PEAKS = PEAKS && !PEAKS.length ? [] : null;
        if (UI && UI.presetName) { delete UI.presetName.dataset.typed; }   // another player: its own current preset
        NEED.settings = true; NEED.presets = true; NEED.logs = true;
        if (remember && !materialExtras() && window.history && window.history.replaceState) {
            try { window.history.replaceState(null, '', '?player=' + encodeURIComponent(id)); } catch (e) {}
        }
        build();
        renderPick();
    }

    // ---------------------------------------------------------------- loading
    // players by name: LMS lists them in no order. Any case, numbers as numbers (Kitchen 9 before Kitchen 10), then by
    // id so two of one name keep one order
    function byName(a, b) {
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }
    function loadPlayers() {
        return rpc('', ['players', 0, 100]).then(function (r) {
            PLAYERS = (r.players_loop || []).filter(function (p) {
                return p.playerid && (p.isplayer === undefined || num(p.isplayer, 1) !== 0);
            }).map(function (p) {
                return { id: String(p.playerid), name: p.name || String(p.playerid), connected: num(p.connected, 1) === 1 };
            }).sort(byName);
            var keep = find(PID);
            if (!keep) { select(wanted(), false); } else { renderPick(); }
            if (!PID) { build(); }
        });
    }

    function loadSettings() {
        var pid = PID, gen = GEN;
        return rpc(pid, ['squeezedsp.readclientSettings']).then(function (r) {
            if (pid !== PID) { return; }
            CAN = {
                dspOk: num(r.dsp_ok, 1) !== 0,
                wavOk: num(r.wav_ok, 0) === 1,
                upOk: num(r.up_ok, 0) === 1,
                upWhy: r.up_why || '',
                upTargets: r.up_targets || '',
                upFixed: r.up_fixed || '',
                upLimits: r.up_limits || '',
                // a reduced stream (MP3, OPS, OGG), and the MP3 bitrate limit (0: an app's 320 kbps)
                outReduced: r.out_reduced || '',
                outKbps: num(r.out_kbps, 0),
                // native DSD out: the player lists dsf itself and its output isn't reduced (older server: none)
                dsdOutOk: num(r.dsd_out_ok, 0) === 1,
                // the converter to DSD: DSD out and the resampler available (older server: none)
                upDsdOk: num(r.up_dsd_ok, 0) === 1,
                // LMS's "Prefer native format", which SqueezeDSP needs off (older server: none)
                preferNative: num(r.prefer_native, 0) === 1,
                // the engine's debug log, for every player (older server: none)
                debugLog: num(r.debug_log, 0) === 1,
                // what the player, or its sync group, takes (Output.pm; older server: none)
                output: r.output || null
            };
            renderNative();
            // a change of ours went out after this was asked for, or is still going out: ignore this read
            if (gen !== GEN || SAVE.busy) { renderControls(); return; }
            var server = {};
            try { server = r.json ? JSON.parse(r.json) : {}; } catch (e) { server = {}; }
            if (!server || typeof server !== 'object') { server = {}; }
            DATA = settingsFrom(server);
            DATA.ClientName = r.clientName || DATA.ClientName;
            DATA.Revision = r.revision || DATA.Revision || 1;
            delete DATA.fresh_player;
            renderControls();
            renderPresets();
        });
    }

    // the engine's end-of-track lines for this player (up to 10, oldest first): each finished track's output peak, for
    // the clipping row
    function loadLogs() {
        var pid = PID;
        return rpc(pid, ['squeezedsp.logsummary']).then(function (r) {
            if (pid !== PID) { return; }
            var n = num(r.trackcount, 0), out = [];
            for (var i = 1; i <= n; i++) {
                var v = num(r['peakdBfs_' + i], NaN);
                if (!isFinite(v)) { continue; }
                // a DSF track's peak is against DSD's full swing: read it against DSD's 0 dB (50%, where PCM full scale
                // goes), as the same track on PCM out would read
                var dsd = /^dsf$/i.test(String(r['outtype_' + i] || ''));
                out.push({ v: dsd ? v + DSD_0DB : v, dsd: dsd, held: dsd ? num(r['held_' + i], 0) : 0,
                           pre: r['preamp_' + i], gain: r['internalgain_' + i], rate: r['outputrate_' + i], inp: r['inputpeak_' + i] });
            }
            PEAKS = out;
            renderStatus();
        });
    }

    function loadPresets() {
        var pid = PID;
        return rpc(pid, ['squeezedsp.filters']).then(function (r) {
            if (pid !== PID) { return; }
            PRESETS = (r.Preset_loop || []).map(function (p) {
                var path = String(p[0] !== undefined ? p[0] : p);
                var name = path.split(/[\\/]/).pop().replace(/\.preset\.json$/i, '');
                return { path: path, name: name };
            });
            // and the impulse files, from the same answer
            FIRS = (r.FIRWavFile_loop || []).map(function (p) {
                var path = String(p[0] !== undefined ? p[0] : p);
                return { path: path, file: baseName(path) };
            });
            renderPresets();
            renderFirs();
            // a FIR just imported from AutoEQ: selected for this player once the list holds it
            if (FIR_PICK && FIR_PICK.pid === pid) {
                var want = FIR_PICK.file.toLowerCase(), hit = null;
                FIRS.forEach(function (f) { if (f.file.toLowerCase() === want) { hit = f; } });
                if (hit) { FIR_PICK = null; change('FIRWavFile', hit.path); }
            }
        });
    }

    function loadStatus() {
        var pid = PID;
        return rpc(pid, ['squeezedsp.status']).then(function (r) {
            if (pid !== PID) { return; }
            STATUS = r.status || null;
            renderStatus();
        });
    }

    // ---------------------------------------------------------------- the poller
    var timer = null, inFlight = false;

    function schedule(ms) {
        if (timer) { clearTimeout(timer); }
        timer = setTimeout(poll, ms === undefined ? PERIOD : ms);
    }

    // Before the status, whatever else is due: what's needed now (the first load, after a preset action) one after
    // another, else at most one periodic re-read. A step that fails is put back for the next turn. Still one request at
    // a time.
    var STEPS = [['players', 30000, function () { return loadPlayers(); }],
                 ['settings', 10000, function () { return loadSettings(); }],
                 ['presets', 60000, function () { return loadPresets(); }],
                 ['logs', 15000, function () { return loadLogs(); }]];

    function housekeeping(periodicDone) {
        var now = Date.now();
        for (var i = 0; i < STEPS.length; i++) {
            var name = STEPS[i][0];
            if (name !== 'players' && !PID) { continue; }
            var due = NEED[name] || (!periodicDone && now - T[name] > STEPS[i][1]);
            if (!due) { continue; }
            var needed = NEED[name];
            NEED[name] = false;
            T[name] = now;
            return STEPS[i][2]().then(function () {
                return housekeeping(periodicDone || !needed);
            }, function (e) {
                NEED[name] = true;
                throw e;
            });
        }
        return Promise.resolve();
    }

    // The first round loads the players, then the player's settings, presets, log and status all at once, since the
    // page shows only when all are in; later rounds go one request at a time. A step that fails is put back for the
    // next round.
    var FIRST_ROUND = true;
    function firstRound() {
        var now = Date.now();
        function step(name) {
            for (var i = 0; i < STEPS.length; i++) {
                if (STEPS[i][0] !== name) { continue; }
                NEED[name] = false;
                T[name] = now;
                return STEPS[i][2]().then(null, function (e) { NEED[name] = true; throw e; });
            }
            return Promise.resolve();
        }
        return step('players').then(function () {
            if (!PID) { return null; }
            var problem = null;
            function keep(e) { if (!problem) { problem = e; } }
            return Promise.all([step('settings').catch(keep), step('presets').catch(keep), step('logs').catch(keep), loadStatus().catch(keep)])
                .then(function () { if (problem) { throw problem; } });
        });
    }

    function poll() {
        if (inFlight) { schedule(); return; }
        inFlight = true;
        var problem = null;
        if (FIRST_ROUND) {
            FIRST_ROUND = false;
            firstRound().then(function () { done(true); }, function (e) { done(false, e && e.message); });
            return;
        }
        Promise.resolve().then(function () { return housekeeping(false); })
            .catch(function (e) { problem = e; })
            .then(function () { return PID ? loadStatus() : null; })
            .then(function () { done(!problem, problem && problem.message); },
                  function (e) { done(false, e && e.message); });
    }

    function done(ok, msg) {
        inFlight = false;
        document.documentElement.classList.remove('sqdsp-wait');   // the first round drawn: show the page
        stamp(ok, msg);
        schedule();
    }

    function stamp(ok, msg) {
        var d = $('dot'), e = $('err');
        // 'down', not 'err': the error line's rules would hide the dot
        if (d) { d.className = 'dot ' + (ok ? 'live' : 'down'); }
        if (e) { e.textContent = ok ? '' : (msg || ''); }
    }

    var flashTimer = null;
    function flash(text) {
        var f = $('flash');
        if (!f) { return; }
        f.textContent = text;
        if (flashTimer) { clearTimeout(flashTimer); }
        flashTimer = setTimeout(function () { f.textContent = ''; }, 2000);
    }

    // ---------------------------------------------------------------- saving
    // One save at a time. A change made while one is out is sent after it, as the whole file. A waiting save holds its
    // player and that player's file, so picking another player before it goes out neither drops it nor sends it to the
    // wrong player.
    var SAVE = { busy: false, queue: [] };   // [{ pid, data, waiters }], one per player

    function save() {
        var pid = PID, data = DATA;
        return new Promise(function (resolve) {
            if (!pid || !data) { resolve(false); return; }
            var job = null;
            SAVE.queue.forEach(function (j) { if (j.pid === pid) { job = j; } });
            if (!job) { job = { pid: pid, waiters: [] }; SAVE.queue.push(job); }
            job.data = data;   // a preset load replaces the whole file
            job.waiters.push(resolve);
            if (!SAVE.busy) { runSave(); }
        });
    }

    function runSave() {
        var job = SAVE.queue.shift();
        if (!job) { return; }
        // a save for a player no longer shown says whose it was
        var who = function () { return job.pid === PID ? '' : nameOf(job.pid) + ': '; };
        SAVE.busy = true;
        rpc(job.pid, ['squeezedsp.saveall', 'val:' + JSON.stringify(job.data)], 15000).then(function (r) {
            if (!r || !r._done) { throw new Error('the server did not confirm the save'); }
            flash(who() + (L.saved || 'Saved'));
            return true;
        }).catch(function (e) {
            var el = $('err');
            if (el) { el.textContent = who() + fmt(L.saveFailed || 'Not saved: %s', e.message); }
            return false;
        }).then(function (ok) {
            SAVE.busy = false;
            job.waiters.forEach(function (w) { w(ok); });
            runSave();
            // a player picked while this was out had its first settings read held back (loadSettings)
            if (!DATA) { NEED.settings = true; }
            // the stream restarted with the new settings: look at it soon
            schedule(600);
        });
    }

    // Save: what waits goes into the file and the file is saved. Resolves true once saved (or nothing waited), false if
    // the save failed (its error shown). Used by every Save button and before leaving the page.
    function applyPending() {
        var c = client();
        if (!c || !dirty()) { return Promise.resolve(true); }
        var was = clone(PENDING), pid = PID;
        Object.keys(PENDING).forEach(function (k) { setPath(c, k, clone(PENDING[k])); });
        PENDING = {};
        GEN++;
        renderControls();
        return save().then(function (ok) {
            // not saved: the changes wait again, said so, with Save to retry. A value changed since keeps its newer
            // value; if another player was picked meanwhile, nothing is put back
            if (!ok && PID === pid) {
                Object.keys(was).forEach(function (k) { if (!has(PENDING, k)) { PENDING[k] = was[k]; } });
                GEN++;
                renderControls();
            }
            return ok;
        });
    }

    // The page's own question, drawn on the page because the browser's shows nothing in some apps (LyrPlay). Resolves
    // with the pressed button's value; Escape or a press beside the box is the last one (Cancel). Inside Material, its
    // own dialog instead (js/sqdsp_ask.js).
    function ask(text, choices) {
        return window.SqdspAsk ? window.SqdspAsk.ask(text, choices, ownAsk) : ownAsk(text, choices);
    }
    function ownAsk(text, choices) {
        return new Promise(function (resolve) {
            var back = document.body.appendChild(make('div', 'askback'));
            var box = back.appendChild(make('div', 'askbox'));
            box.setAttribute('role', 'alertdialog');
            box.setAttribute('aria-modal', 'true');
            box.appendChild(make('p', 'askmsg', text));
            var row = box.appendChild(make('div', 'askbtns'));
            var last = choices[choices.length - 1][0];
            function key(e) { if (e.key === 'Escape') { e.preventDefault(); done(last); } }
            function done(v) {
                document.removeEventListener('keydown', key, true);
                if (back.parentNode) { back.parentNode.removeChild(back); }
                resolve(v);
            }
            choices.forEach(function (c, i) {
                var b = row.appendChild(make('button', 'btn ' + (c[2] || (i === 0 ? 'primary' : '')), c[1]));
                b.type = 'button';
                b.dataset.v = c[0];
                b.addEventListener('click', function () { done(c[0]); });
            });
            back.addEventListener('click', function (e) { if (e.target === back) { done(last); } });
            document.addEventListener('keydown', key, true);
            row.firstChild.focus();
        });
    }

    // Leaving by one of the page's own ways out (the filter guide, Back) with unsaved settings: asks first, with Save,
    // Don't save and Cancel. go() runs at once if nothing waits, once saved, or on Don't save; Cancel or a failed save
    // stays. LEAVING marks a leave already answered, so the browser's own question (beforeunload) isn't asked on top.
    var LEAVING = false, ASKING = false;
    // stay(): Cancel, or the save failed (the Player dropdown put back)
    function leaveGuard(go, stay) {
        if (ASKING) { if (stay) { stay(); } return; }
        if (!dirty()) { go(); return; }
        ASKING = true;
        ask(L.leaveAsk || 'Your settings are not saved and will be lost.',
            [['save', L.apply || 'Save', 'save'], ['lose', L.dontSave || "Don't save"], ['cancel', L.cancel || 'Cancel']]).then(function (v) {
            if (v === 'save') {
                return applyPending().then(function (ok) { ASKING = false; if (ok) { go(); } else if (stay) { stay(); } });
            }
            ASKING = false;
            if (v === 'lose') { LEAVING = true; go(); } else if (stay) { stay(); }
        });
    }

    // Material's own close question (back, close, Home) while settings wait for Save, its Save sending them
    // (SqdspAsk.track): kept in step after every change and redraw
    var NOTE = function () {};
    function trackForMaterial() {
        if (!window.SqdspAsk) { return; }
        NOTE = window.SqdspAsk.track(dirty, function () {
            if (!dirty() || !PID || !DATA) { return null; }
            var d = clone(DATA);
            d.Client = view();
            return JSON.stringify({ id: 1, method: 'slim.request', params: [PID, ['squeezedsp.saveall', 'val:' + JSON.stringify(d)]] });
        });
        // Material's own player switch asks first too (Don't save sets LEAVING, so the browser's question isn't added)
        window.SqdspAsk.guardPlayer(dirty, function (go) { leaveGuard(go); });
        window.SqdspAsk.placePlayerMenu();      // keeps that switch's menu clear of a phone's status bar
        ['change', 'input', 'click', 'keyup'].forEach(function (t) {
            document.addEventListener(t, function () { setTimeout(function () { NOTE(); }, 0); }, true);
        });
        NOTE();
    }

    // a switch or a choice: saved at once (key: its settings path), dropping anything waiting under that path
    function change(key, value) {
        var c = client();
        if (!c) { return; }
        setPath(c, key, value);
        delete PENDING[key];
        GEN++;
        renderControls();
        save();
    }

    // the same for the Output tab, whose settings are beside Client, as a preset does not hold them (Output.pm).
    // fixedRate: also saved, if given
    function changeOutput(key, value, fixedRate) {
        if (!client()) { return; }
        if (!DATA.Environment || typeof DATA.Environment !== 'object') { DATA.Environment = {}; }
        DATA.Environment[key] = value;
        if (fixedRate) { DATA.Environment.SampleRate = fixedRate; }
        GEN++;
        renderControls();
        save();
    }

    // ---------------------------------------------------------------- building the page
    function build() {
        var app = $('app');
        if (!app) { return; }
        app.textContent = '';
        UI = null;
        if (!PID) {
            app.appendChild(make('div', 'card note', L.noPlayer || 'No player is connected.'));
            return;
        }
        UI = {};

        // LMS's "Prefer native format" on: a red bar above everything, on every tab, with a button that turns it off
        // through LMS's own `pref` command; shown only while the server says it's on
        UI.native = make('div', 'card nativebar hide');
        UI.native.appendChild(make('span', 'nativebar-t', L.preferNative || '"Prefer native format" is on in LMS\'s File Types settings. SqueezeDSP needs it off.'));
        UI.nativeOff = UI.native.appendChild(make('button', 'btn nativebar-b', L.preferNativeOff || 'Turn it off'));
        UI.nativeOff.type = 'button';
        UI.nativeOff.addEventListener('click', nativeOff);
        app.appendChild(UI.native);

        // DSP on or off, at the top so every tab has it; its settings are on the DSP tab
        var db = make('div', 'card dspbar');
        // the switches' row, its own card: DSP Engine alone (Debug and Exact length are on the Debug tab)
        UI.swRow = db.appendChild(make('div', 'swrow'));
        db = UI.swRow;
        UI.dsp = control(db, 'dsp', L.dspEngine || 'DSP Engine', L.dspHelp);
        UI.dspSw = UI.dsp.c.appendChild(switchButton(function (on) { change('Bypass', on ? 0 : 1); }));
        UI.dsp.row.classList.add('sw-row');
        db = db.parentNode;
        // Reset, at the top bar's right on every tab: every DSP setting back to a new player's (#topacts is emptied
        // first, as each build makes its own). The Save for anything no tab's own Save holds sits under the switches,
        // shown only while something waits
        var topActs = $('topacts');
        if (topActs) { topActs.textContent = ''; }
        UI.reset = (topActs || db).appendChild(make('button', 'btn danger', L.reset || 'Reset'));
        UI.reset.type = 'button';
        UI.reset.addEventListener('click', resetAll);
        var acts = db.appendChild(make('div', 'dspacts hide'));   // hidden until it has a Save to show (empty, it moved the tabs while settings were read)
        UI.dspActs = acts;
        UI.saveRows = {};
        saveRow(acts, 'top');
        app.appendChild(db);

        // Clipping, its own card above the tabs; the rest of the signal path is on the Signal tab
        UI.rows = {};
        var cl = UI.clipCard = make('div', 'card clipcard');
        var clRows = cl.appendChild(make('div', 'rows'));
        function pathRow(parent, key, label) {
            var row = make('div', 'row hide');
            row.appendChild(make('div', 'k', label));
            var v = row.appendChild(make('div', 'v'));
            parent.appendChild(row);
            UI.rows[key] = { row: row, v: v };
        }
        pathRow(clRows, 'clip', L.clipping || 'Clipping');
        app.appendChild(cl);
        // portrait: Clipping first, DSP Engine under it; the landscape layout places each by its grid area
        app.insertBefore(cl, UI.swRow.parentNode);

        // the settings, a tab per category; the last one used comes back
        var bar = make('div', 'tabs');
        bar.setAttribute('role', 'tablist');
        UI.tabs = {};
        UI.panes = {};
        var names = { signal: L.tabSignal || 'Signal', presets: L.presets || 'Presets', dsp: L.tabDsp || 'DSP', src: L.tabSrc || 'SRC', pcm: L.tabPcm || 'Output',
                      dsd: L.tabDsd || 'DSD', peq: L.tabPeq || 'PEQ', conv: L.tabConv || 'Convolution', xfeed: L.tabXfeed || 'Crossfeed', 'import': L.tabImport || 'Import', debug: L.debugLog || 'Debug' };
        // each tab's full name and help, on hover
        function both(name, help) { return [name, help].filter(Boolean).join('\n'); }
        var titles = { signal: L.path || 'Signal path', dsp: L.dspHelp, src: both(L.src, L.srcHelp), pcm: both(L.pcmProc, L.pcmProcHelp),
                       dsd: both(L.dsdProc, L.dsdProcHelp), peq: L.peqHelp, conv: L.firHelp, xfeed: L.crossfeedHelp, 'import': L.importHelp,
                       debug: L.debugLogHelp };
        // PEQ: the PEQ Bands help
        TABS.forEach(function (t) {
            var b = make('button', 'tab', names[t]);
            b.type = 'button';
            b.setAttribute('role', 'tab');
            b.dataset.t = t;
            tip(b, titles[t]);
            b.classList.toggle('hide', HIDDEN_TABS.indexOf(t) >= 0);
            b.addEventListener('click', function () { showTab(t); });
            bar.appendChild(b);
            UI.tabs[t] = b;
        });
        app.appendChild(moreTabs(bar));
        // no heading under the tab buttons: it repeated the button; its help is on the tab button
        function pane(key) {
            var p = make('div', 'card tabpane');
            p.dataset.t = key;
            app.appendChild(p);
            UI.panes[key] = p;
            return p;
        }

        // Signal, the first tab: what the stream goes through, and its speed (renderStatus, words from
        // js/sqdsp_path.js). With the DSP off, only "DSP is off for this player.", as every other tab
        var sg = pane('signal');
        sg.classList.add('signalpane');
        UI.sgOffNote = sg.appendChild(make('div', 'note dspoffnote'));
        var np = make('div', 'np');
        UI.npState = np.appendChild(make('span', 'np-state'));
        UI.npTitle = np.appendChild(make('span', 'np-title'));
        UI.npArtist = np.appendChild(make('span', 'np-artist'));
        sg.appendChild(np);
        var sp = make('div', 'speed hide');      // hidden: this engine doesn't report its speed
        sp.appendChild(make('span', 'speed-k', L.speed || 'Processing speed'));
        UI.speed = sp.appendChild(make('span', 'speed-v none', '-'));
        sg.appendChild(sp);
        var sgRows = UI.pathRows = sg.appendChild(make('div', 'rows'));
        SqdspPath.rowNames(L).forEach(function (r) { pathRow(sgRows, r[0], r[1]); });

        // Presets
        var pc = pane('presets');
        pc.classList.add('presets');
        // One row for presets: the name box with the presets' list (js/sqdsp_combo.js), showing the player's current
        // preset. Load and Delete act on the preset named there; Save saves it (asking first over an existing one) or
        // makes a new one. No row label: the buttons say what each does.
        var ps = control(pc, 'preset', '');
        UI.presetName = ps.c.appendChild(make('input'));
        UI.presetName.type = 'text';
        UI.presetName.placeholder = L.presetName || 'Preset name';
        UI.presetName.setAttribute('aria-label', L.presetName || 'Preset name');
        UI.presetLoad = ps.c.appendChild(make('button', 'btn', L.load || 'Load'));
        UI.presetDel = ps.c.appendChild(make('button', 'btn', L.del || 'Delete'));
        UI.presetSave = ps.c.appendChild(make('button', 'btn', L.apply || 'Save'));
        UI.presetLoad.type = UI.presetDel.type = UI.presetSave.type = 'button';
        UI.presetNote = pc.appendChild(make('div', 'note'));
        if (window.SqdspCombo) {
            // its list a native select, like every other list on the page
            UI.presetList = window.SqdspCombo.attach(UI.presetName, { names: function () { return PRESETS.map(function (p) { return p.name; }); },
                label: L.presets || 'Presets',
                onPick: function () { UI.presetName.dataset.typed = '1'; presetButtons(); } });
        }
        UI.presetName.addEventListener('input', function (e) { if (e.isTrusted) { UI.presetName.dataset.typed = '1'; } presetButtons(); });
        UI.presetLoad.addEventListener('click', loadPreset);
        UI.presetDel.addEventListener('click', deletePreset);
        UI.presetSave.addEventListener('click', savePreset);
        // stop this Enter here: Save's question over an existing preset takes focus at once, and the same press would
        // go on to its Update button
        UI.presetName.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.defaultPrevented) { e.preventDefault(); savePreset(); } });
        tip(UI.presetName.closest('.sqdsp-combo') || UI.presetName, L.presetHelp);

        // DSP: preamp, ReplayGain (its mode and gains shown while on), delay, balance, width, loudness (its level shown
        // while on); on/off is at the top
        var cc = pane('dsp');
        cc.classList.add('controls');
        UI.dspOffNote = cc.appendChild(make('div', 'note dspoffnote'));
        UI.sliders = {};
        UI.numbers = {};
        slider(cc, 'Preamp', L.preamp || 'Preamp (dB)', L.preampHelp, -30, 0, 0.1, ' dB', 0, false);
        UI.rg = control(cc, 'replaygain', L.replayGain || 'Replay Gain', L.replayGainHelp);
        UI.rgSw = UI.rg.c.appendChild(switchButton(function (on) { change('ReplayGain.enabled', on ? 1 : 0); }));
        UI.rg.row.classList.add('sw-row');
        UI.rgOpts = cc.appendChild(make('div', 'opts'));
        UI.rgMode = control(UI.rgOpts, 'rgmode', L.rgMode || 'Mode', L.rgModeHelp, true);
        UI.rgModeSeg = segment(UI.rgMode.c, [['3', L.rgSmart || 'Smart'], ['1', L.rgTrack || 'Track only'], ['2', L.rgAlbum || 'Album only']],
                               function (v) { change('ReplayGain.mode', Number(v)); });
        numberBox(UI.rgOpts, 'ReplayGain.fixed_gain', L.rgFixed || 'Fixed fallback gain (dB)', null, -20, 0, 0.1, -6);
        numberBox(UI.rgOpts, 'ReplayGain.spotify_gain', L.spotifyGain || 'Spotify Gain (dB)', L.spotifyGainHelp, -20, 0, 0.1, -4);
        // a double click puts delay, balance and width back to centre
        slider(cc, 'Delay.delay', L.delay || 'Delay (ms)', L.delayHelp, -20, 20, 0.1, '', 0, true);
        slider(cc, 'Balance', L.balance || 'Balance', L.balanceHelp, -40, 40, 0.1, '', 0, true);
        slider(cc, 'Width', L.width || 'Width', L.widthHelp, -12, 12, 0.1, '', 0, true);
        UI.loud = control(cc, 'loudness', L.loudness || 'Loudness', L.loudnessHelp);
        UI.loudSw = UI.loud.c.appendChild(switchButton(function (on) { change('Loudness.enabled', on ? 1 : 0); }));
        UI.loud.row.classList.add('sw-row');
        UI.loudOpts = cc.appendChild(make('div', 'opts'));
        slider(UI.loudOpts, 'Loudness.listening_level', L.loudLevel || 'Listening Level', L.loudLevelHelp, 50, 85, 0.1, '', 85, false, true);
        saveRow(cc, 'dsp');

        // Sample Rate Converter: off, PCM (its target and max rate) or DSD (its rate)
        var sc = pane('src');
        sc.classList.add('controls');
        UI.srcOffNote = sc.appendChild(make('div', 'note dspoffnote'));
        UI.src = control(sc, 'src', L.convertTo || 'Convert to', L.srcHelp);
        UI.srcSeg = segment(UI.src.c, [['off', L.off || 'Off'], ['pcm', 'PCM'], ['dsd', 'DSD']], function (v) {
            change('Upsample', v === 'pcm' ? 'on' : v);
        });
        UI.upOpts = sc.appendChild(make('div', 'upopts'));
        UI.target = control(UI.upOpts, 'target', L.target || 'Target rate', L.upTargetHelp, true);
        UI.targetSeg = segment(UI.target.c, TARGETS.map(function (t) { return [t, TARGET_NAMES[t]]; }),
                               function (v) { change('UpsampleTarget', v); });
        UI.max = control(UI.upOpts, 'max', L.max || 'Max rate', L.upMaxHelp, true);
        UI.maxSeg = segment(UI.max.c, MAXRATES.map(function (m) { return [String(m), m ? rate(m) : (L.maxNone || 'DAC max')]; }),
                            function (v) { change('UpsampleMax', Number(v)); });
        // PCM's filters: the engine takes every track to its target itself, up or down, with the one for the track's
        // rate
        UI.filters = {};
        filterGroups(UI.upOpts, [['UpsamplePCMFilterCD', L.filterCd || 'Filter, 44.1/48 kHz', L.filterCdHelp],
                                 ['UpsamplePCMFilterHiRes', L.filterHiRes || 'Filter, HiRes', L.filterHiResHelp]], true);
        UI.dsdOpts = sc.appendChild(make('div', 'dsdopts'));
        UI.dsdRate = control(UI.dsdOpts, 'dsdrate', L.dsdRate || 'DSD rate', L.upDsdRateHelp, true);
        UI.dsdRateSeg = segment(UI.dsdRate.c, DSD_RATES.map(function (r) { return [String(r), DSD_RATE_NAMES[r]]; }),
                                function (v) { change('UpsampleDSDRate', Number(v)); });
        UI.dsdSrc = control(UI.dsdOpts, 'dsdsource', L.dsdSource || 'DSD sources', L.dsdSourceHelp, true);
        UI.dsdSrcSeg = segment(UI.dsdSrc.c, [['upsample', L.dsdSourceUp || 'Upsample'], ['source', L.dsdSourceOwn || 'Source rate'],
                                             ['untouched', L.dsdSourceLeave || 'Untouched']],
                               function (v) { change('UpsampleDSDSource', v); });
        // what each choice does, on its own button; the row's help keeps the DSF caveat
        tip(UI.dsdSrcSeg.upsample, L.dsdSourceUpHelp);
        tip(UI.dsdSrcSeg.source, L.dsdSourceOwnHelp);
        tip(UI.dsdSrcSeg.untouched, L.dsdSourceLeaveHelp);
        // DSD's filters: the engine takes every PCM track to 705.6k itself, with the one for the track's rate
        filterGroups(UI.dsdOpts, [['UpsampleFilterCD', L.filterCd || 'Filter, 44.1/48 kHz', L.filterCdHelp],
                                  ['UpsampleFilterHiRes', L.filterHiRes || 'Filter, HiRes', L.filterHiResHelp]], true);

        // Output: the format, bit depth and highest sample rate sent to the player. Only what it takes is offered
        var pp = pane('pcm');
        pp.classList.add('controls');
        UI.pcmOffNote = pp.appendChild(make('div', 'note dspoffnote'));
        UI.out = control(pp, 'output', L.output || 'Format', L.outputHelp);
        UI.outSeg = segment(UI.out.c, [['FLAC', 'FLAC'], ['WAV', 'WAV'], ['MP3', 'MP3']],
                            function (v) { changeOutput('OutputFormat', v); });
        UI.outBits = control(pp, 'outputbits', L.outputBits || 'Bit depth', L.outputBitsHelp);
        UI.outBitsSeg = segment(UI.outBits.c, [['16', '16-bit'], ['24', '24-bit']],
                                function (v) { changeOutput('BitDepth', Number(v)); });
        UI.outMode = control(pp, 'outputmode', L.outputMode || 'Sample rate', L.outputModeHelp);
        UI.outModeSeg = segment(UI.outMode.c, [['match', L.outputMatch || 'Match input'], ['highest', L.outputHighest || 'Highest'],
                                               ['fixed', L.outputFixed || 'Fixed']],
                                function (v) { changeOutput('RateMode', v, v === 'fixed' ? Number(UI.outRateSel.value) : 0); });
        UI.outRate = control(pp, 'outputrate', L.outputRate || 'Fixed rate', L.outputRateHelp);
        UI.outRateSel = UI.outRate.c.appendChild(make('select', 'filter'));
        UI.outRateSel.setAttribute('aria-label', L.outputRate || 'Fixed rate');
        UI.outRateSel.addEventListener('change', function () { changeOutput('RateMode', 'fixed', Number(UI.outRateSel.value)); });
        UI.outNote = pp.appendChild(make('div', 'note'));

        // DSD Processing: the output (with the converter off), the decoder, the encoder
        var dp = pane('dsd');
        dp.classList.add('controls');
        UI.dsdOffNote = dp.appendChild(make('div', 'note dspoffnote'));
        UI.dsdOutput = control(dp, 'dsdoutput', L.output || 'Output', L.dsdOutHelp);
        UI.dsdOutputSeg = segment(UI.dsdOutput.c, [['pcm', L.dsdToPcm || 'DSD to PCM'], ['dsd', L.dsdToDsd || 'DSD to DSD']],
                                  function (v) { change('DSDOut', v === 'dsd' ? 1 : 0); });
        dp.appendChild(make('div', 'grp', L.decoder || 'Decoder'));
        UI.dsdCut = control(dp, 'dsdcutoff', L.dsdCutoff || 'Low-pass', L.dsdCutoffHelp);
        UI.dsdCutSeg = segment(UI.dsdCut.c, DSD_CUTOFFS.map(function (h) { return [String(h), h ? rate(h) : (L.dsdNone || 'None')]; }),
                               function (v) { change('DSDCutoff', Number(v)); });
        UI.dsdGain = control(dp, 'dsdgain', L.dsdGain || 'Gain', L.dsdGainHelp);
        UI.dsdGainSeg = segment(UI.dsdGain.c, DSD_GAINS.map(function (g) { return [String(g), (g > 0 ? '+' : '') + g + ' dB']; }),
                                function (v) { change('DSDGain', Number(v)); });
        UI.dsdInt = control(dp, 'dsdintegrator', L.dsdIntegrator || 'Integrator', L.dsdIntegratorHelp);
        UI.dsdIntSeg = segment(UI.dsdInt.c, DSD_INTEGRATORS.map(function (i) { return [i, integratorName(i)]; }),
                               function (v) { change('DSDIntegrator', v); });
        dp.appendChild(make('div', 'grp', L.encoder || 'Encoder'));
        UI.dsdMod = control(dp, 'dsdoutmod', L.dsdOutMod || 'Modulator', L.dsdModHelp);
        UI.dsdModSeg = segment(UI.dsdMod.c, [['standard', L.dsdOutStandard || 'Standard'], ['clans', 'CLANS'],
                                             ['adaptive', L.dsdOutAdaptive || 'Adaptive']],
                               function (v) { change('DSDOutMod', v); });
        UI.dsdDsp = control(dp, 'dsdoutdsp', L.dsdOutDsp || 'DSP rate', L.dsdDspHelp);
        UI.dsdDspSeg = segment(UI.dsdDsp.c, DSD_DSP_RATES.map(function (r) {
                                   return [r, r === '352800' ? 'DXD' : r === 'native' ? (L.dsdNative || 'Native') : rate(r)];   // "DXD" for 352.8k
                               }), function (v) { change('DSDOutDSP', v === 'native' ? v : Number(v)); });

        // PEQ: the response graph (Fox's plotter and filter maths, sqdsp_graph.js and sqdsp_peq_lib.js), Add, the
        // bands, a filter file's import and AutoEQ's headphone search
        var pq = pane('peq');
        pq.classList.add('controls', 'peq');
        UI.peqOffNote = pq.appendChild(make('div', 'note dspoffnote'));
        UI.graphBox = pq.appendChild(make('div', 'graph hide'));
        UI.graphBox.id = 'peqGraphContainer';     // the plotter reads its theme from this element ('dark')
        // check for 'lt' in the class list: the root holds other classes too
        UI.graphBox.classList.toggle('dark', !document.documentElement.classList.contains('lt'));
        UI.graph = UI.graphBox.appendChild(make('div'));
        UI.graph.id = 'peqGraph';
        // PEQ Bands' help includes each type's
        var add = control(pq, 'peqadd', noColon(L.peqBands || 'PEQ Bands'),
                          [L.peqHelp].concat(PEQ_TYPES.map(typeHelp)).filter(Boolean).join('\n\n'));
        // Add makes a peak; each band's own buttons change its type
        UI.addBtn = add.c.appendChild(make('button', 'btn', L.add || 'Add'));
        UI.addBtn.type = 'button';
        UI.addBtn.addEventListener('click', addBand);
        UI.bands = pq.appendChild(make('div', 'bands'));
        UI.peqNote = pq.appendChild(make('div', 'note filenote'));   // what an import just loaded
        saveRow(pq, 'peq');   // under the bands; an import's bands wait here too

        // Convolution: the room-correction impulse (saves at once) and its strength
        var cv = pane('conv');
        cv.classList.add('controls');
        UI.convOffNote = cv.appendChild(make('div', 'note dspoffnote'));
        UI.fir = control(cv, 'fir', noColon(L.firFile || 'Load FIR File'), L.firHelp);
        UI.firSel = UI.fir.c.appendChild(make('select', 'filter'));
        UI.firSel.setAttribute('aria-label', noColon(L.firFile || 'Load FIR File'));
        UI.firSel.addEventListener('change', function () { change('FIRWavFile', UI.firSel.value); });
        slider(cv, 'FIRStrength', L.firStrength || 'FIR Strength', L.firStrengthHelp, 0, 100, 1, '', 100, false);
        saveRow(cv, 'conv');

        // Crossfeed: saves at once
        var xf = pane('xfeed');
        xf.classList.add('controls');
        UI.xfOffNote = xf.appendChild(make('div', 'note dspoffnote'));
        // "Crossfeed Levels" as the row's label with the five buttons beside it; where they don't fit (a phone, a
        // 1024px landscape tablet), its dropdown instead (fitRows)
        UI.xf = control(xf, 'crossfeed', L.xfeedSettings || 'Crossfeed Levels', L.crossfeedHelp);
        UI.xfSeg = segment(UI.xf.c, XFEEDS.map(function (x) { return [x, XFEED_NAMES[x]]; }), function (v) { change('Crossfeed', v); }, true);
        UI.xfSel = UI.xf.c.appendChild(make('select', 'xfsel'));
        UI.xfSel.setAttribute('aria-label', L.crossfeed || 'Crossfeed');
        XFEEDS.forEach(function (x) { var o = UI.xfSel.appendChild(make('option', null, XFEED_NAMES[x])); o.value = x; });
        UI.xfSel.addEventListener('change', function () { change('Crossfeed', UI.xfSel.value); });

        // Import: a headphone's AutoEQ filter, or a filter file. PEQ bands open the PEQ tab, waiting for its Save; a FIR
        // file goes to the Convolution tab's list
        var im = pane('import');
        im.classList.add('controls', 'importpane');
        UI.imOffNote = im.appendChild(make('div', 'note dspoffnote'));
        UI.fileNote = im.appendChild(make('div', 'note filenote'));
        var aeqName = L.aeqTitle || 'Headphone EQ (AutoEQ)';
        UI.aeq = control(im, 'autoeq', aeqName, L.headphoneEqHelp);
        UI.aeqInput = UI.aeq.c.appendChild(make('input', 'aeq'));
        UI.aeqInput.type = 'text';
        UI.aeqInput.autocomplete = 'off';
        UI.aeqInput.spellcheck = false;
        UI.aeqInput.placeholder = L.headphoneEqFind || 'Type headphone name (min. 2 chars)...';
        UI.aeqInput.setAttribute('aria-label', aeqName);
        UI.aeqList = im.appendChild(make('div', 'aeqlist hide'));
        // off, the default: the headphone's FIR file; on: its parametric EQ, as PEQ bands
        var usePeq = im.appendChild(make('label', 'aeqpeq'));
        UI.aeqPeq = usePeq.appendChild(make('input'));
        UI.aeqPeq.type = 'checkbox';
        usePeq.appendChild(make('span', null, L.aeqUsePeq || 'Use PEQ bands instead of a FIR file'));
        UI.aeqInput.addEventListener('focus', function () { aeqIndex(); });
        UI.aeqInput.addEventListener('input', aeqSearchSoon);
        // the arrow keys go through the list; Enter takes the headphone, Escape closes the list
        im.addEventListener('keydown', function (e) {
            var at = document.activeElement, list = Array.prototype.slice.call(UI.aeqList.children), i = list.indexOf(at);
            if (at !== UI.aeqInput && i < 0) { return; }
            if (e.key === 'Escape') { aeqShow([]); UI.aeqInput.focus(); return; }
            if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !list.length) { return; }
            e.preventDefault();
            i += e.key === 'ArrowDown' ? 1 : -1;
            (i < 0 ? UI.aeqInput : list[Math.min(i, list.length - 1)]).focus();
        });
        UI.drop = im.appendChild(make('div', 'drop'));
        UI.drop.appendChild(make('span', 'drop-t', L.dropZone || 'Drop a REW or FIR WAV file here'));
        UI.filePick = UI.drop.appendChild(make('input', 'hide'));
        UI.filePick.type = 'file';
        UI.filePick.accept = '.txt,.wav,text/plain,audio/wav';
        var choose = UI.drop.appendChild(make('button', 'btn', L.chooseFile || 'Choose file'));
        choose.type = 'button';
        choose.addEventListener('click', function () { UI.filePick.click(); });
        UI.filePick.addEventListener('change', function () {
            var files = UI.filePick.files;
            if (files && files.length > 1) { fileNote(L.fileOne || 'One file at a time'); }
            else if (files && files.length) { importFile(files[0]); }
            UI.filePick.value = '';
        });
        ['dragenter', 'dragover'].forEach(function (ev) {
            UI.drop.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); UI.drop.classList.add('over'); });
        });
        UI.drop.addEventListener('dragleave', function () { UI.drop.classList.remove('over'); });
        UI.drop.addEventListener('drop', function (e) {
            e.preventDefault();
            e.stopPropagation();
            UI.drop.classList.remove('over');
            var files = e.dataTransfer && e.dataTransfer.files;
            if (files && files.length > 1) { fileNote(L.fileOne || 'One file at a time'); }
            else if (files && files.length) { importFile(files[0]); }
        });

        // support: a plain link, no outside script
        var sup = make('div', 'support');
        [['https://ko-fi.com/Y8Y31UOE3D', 'Support me on Ko-fi']].forEach(function (l) {
            var a = sup.appendChild(make('a', 'btn', l[1]));
            a.href = l[0];
            a.target = '_blank';
            a.rel = 'noopener';
        });
        app.appendChild(sup);

        // Debug, the last tab: the engine's debug log (every player's, saved at once) and the player's Exact length (on
        // by default; dimmed while the DSP is off)
        var dbg = pane('debug');
        dbg.classList.add('controls');
        UI.debug = control(dbg, 'debuglog', L.debugLog || 'Debug', L.debugLogHelp);
        UI.debugSw = UI.debug.c.appendChild(switchButton(setDebug));
        UI.debug.row.classList.add('sw-row');
        // empties the engine's log, for every player; Clipping reads its peaks from it, so they start again
        UI.log = control(dbg, 'clearlog', L.logFile || 'Log file', L.clearLogHelp);
        UI.clearLog = UI.log.c.appendChild(make('button', 'btn', L.clearLog || 'Clear log'));
        UI.clearLog.type = 'button';
        UI.clearLog.addEventListener('click', clearLog);
        UI.exact = control(dbg, 'exact', L.exact || 'Exact length', L.exactHelp);
        UI.exactSw = UI.exact.c.appendChild(switchButton(function (on) { change('ExactLength', on ? 1 : 0); }));
        UI.exact.row.classList.add('sw-row', 'hide');   // hidden: this engine doesn't state a stream's length
        // Stages: each stage's share of the CPU, from /proc (Linux), hidden where there's none; filled by renderStatus
        pathRow(dbg.appendChild(make('div', 'rows stagerows')), 'stages', L.stages || 'Stages');

        var saved = null;
        try { saved = window.localStorage.getItem('sqdsp-tab'); } catch (e) { saved = null; }
        showTab(TAB || saved || 'signal');
        renderControls();
        renderPresets();
        renderStatus();
    }

    // A filter choice per group (the engine's --upfilter): one dropdown of the filters, grouped by family, labelled by
    // the group. sub: the rows as sub-rows (the converter's options).
    function filterGroups(parent, groups, sub) {
        groups.forEach(function (g) {
            var key = g[0], row = control(parent, key, g[1], g[2] || null, sub), sel = row.c.appendChild(make('select', 'filter'));
            var group = null;
            sel.setAttribute('aria-label', g[1]);
            FILTERS.forEach(function (f) {
                if (!group || group.dataset.f !== f[1]) {
                    group = sel.appendChild(make('optgroup'));
                    group.dataset.f = f[1];
                    group.label = familyName(f[1]);
                }
                var o = group.appendChild(make('option', null, filterName(f[0])));
                o.value = f[0];
            });
            sel.addEventListener('change', function () { change(key, sel.value); });
            UI.filters[key] = sel;
        });
    }

    // whether the page is inside another page's frame (Material's dialog); a frame of another origin counts too
    function inFrame() {
        try { return window.top !== window.self; } catch (e) { return true; }
    }

    // Whether the page was opened from Material's Extras or player menu: Material then draws its own player switch in
    // the title, which reloads this page with the player swapped in the address, so the page draws no player dropdown.
    function materialExtras() {
        try {
            if (!window.frameElement || window.frameElement.id !== 'embeddedIframe') { return false; }
            var dlg = window.parent.document.getElementById('iframe-page');
            if (dlg && dlg.__vue__ && dlg.__vue__.page) { return dlg.__vue__.page === 'extras'; }
            return !!window.parent.document.querySelector('#iframe-toolbar .v-toolbar__title.pointer');
        } catch (e) { return false; }
    }

    function familyName(f) { return SqdspPath.familyName(f, L); }

    function filterName(v) { return SqdspPath.filterName(v, L); }

    function nameOf(id) {
        for (var i = 0; i < PLAYERS.length; i++) { if (PLAYERS[i].id === id) { return PLAYERS[i].name; } }
        return id;
    }

    // shows one tab, remembering the last one used in this browser
    // more tabs off the edge: where the tab row is wider than the screen, the end it runs past fades and shows an arrow
    // (js/sqdsp_width.js SqdspMore)
    function moreTabs(bar) {
        var holder = document.createElement('div');
        holder.appendChild(bar);
        return window.SqdspMore.wrap(bar);
    }

    // (js/sqdsp_width.js SqdspMore.inView)
    function inView(el) {
        if (window.SqdspMore) { window.SqdspMore.inView(el); }
    }

    function showTab(key) {
        if (!UI || !UI.panes[key] || HIDDEN_TABS.indexOf(key) >= 0) { key = 'signal'; }
        TAB = key;
        if (key === 'presets') { showCurrentPreset(); }   // the Presets tab opens on the player's current preset
        if (window.SqdspFill) { setTimeout(window.SqdspFill.fit, 0); }   // the new tab's card down to the support links
        Object.keys(UI.panes).forEach(function (k) {
            UI.panes[k].classList.toggle('on', k === key);
            UI.tabs[k].setAttribute('aria-selected', k === key ? 'true' : 'false');
        });
        fitRowsNow();   // measure its rows now they show, before it's painted
        try { window.localStorage.setItem('sqdsp-tab', key); } catch (e) {}
        inView(UI.tabs[key]);
        if (key === 'peq') { drawGraphSoon(); }    // the graph has a size only while its tab shows
    }

    // a slider with its number box, both waiting for Save. key: its settings path; dflt: its value when the settings
    // hold none; centre: a double click puts it back to 0; sub: a sub-row
    function slider(parent, key, label, help, min, max, step, unit, dflt, centre, sub) {
        var ctl = control(parent, key, label, help, sub);
        var range = make('input', 'range');
        range.type = 'range'; range.min = min; range.max = max; range.step = String(step);
        range.setAttribute('aria-label', label);
        var val = make('span', 'val');
        var box = val.appendChild(make('input', 'num'));
        box.type = 'number'; box.min = min; box.max = max; box.step = String(step);
        box.setAttribute('aria-label', label);
        if (unit) { val.appendChild(make('span', 'unit', unit)); }
        ctl.c.appendChild(range);
        ctl.c.appendChild(val);
        var s = { ctl: ctl, range: range, val: val, box: box, unit: unit, min: min, max: max, step: step, dflt: dflt };
        function pend(v) {
            PENDING[key] = clampStep(v, s);
            renderSliders();
            if (key === 'Loudness.listening_level') { drawGraphSoon(); }
        }
        range.addEventListener('input', function () { pend(range.value); });
        // a typed value, once committed, shown as kept (held to its range and step) while the box still has focus
        box.addEventListener('change', function () {
            if (box.value === '') {
                var was = has(PENDING, key) ? PENDING[key] : num(getPath(client() || {}, key), dflt);
                box.value = Number(was).toFixed(decimals(step));
                return;
            }
            pend(box.value);
            box.value = PENDING[key].toFixed(decimals(step));
        });
        if (centre) { range.addEventListener('dblclick', function () { range.value = 0; pend(0); }); }
        UI.sliders[key] = s;
        return s;
    }

    // a number box alone (ReplayGain's gains), waiting for Save
    function numberBox(parent, key, label, help, min, max, step, dflt) {
        var ctl = control(parent, key, label, help, true);
        var val = ctl.c.appendChild(make('span', 'val'));
        var box = val.appendChild(make('input', 'num'));
        box.type = 'number'; box.min = min; box.max = max; box.step = String(step);
        box.setAttribute('aria-label', label);
        var s = { ctl: ctl, val: val, box: box, min: min, max: max, step: step, dflt: dflt };
        box.addEventListener('change', function () {
            if (box.value === '') {
                var was = has(PENDING, key) ? PENDING[key] : num(getPath(client() || {}, key), dflt);
                box.value = Number(was).toFixed(decimals(step));
                return;
            }
            PENDING[key] = clampStep(box.value, s);
            renderSliders();
            box.value = PENDING[key].toFixed(decimals(step));
        });
        UI.numbers[key] = s;
        return s;
    }

    function decimals(step) { var t = String(step); return t.indexOf('.') < 0 ? 0 : t.length - t.indexOf('.') - 1; }
    // a value held inside its range, on its step
    function clampStep(v, s) {
        var n = Number(v);
        if (!isFinite(n)) { n = s.dflt; }
        n = Math.min(s.max, Math.max(s.min, n));
        var f = Math.pow(10, decimals(s.step));
        return Math.round(n * f) / f;
    }

    function control(parent, key, label, help, sub) {
        var row = make('div', 'ctl' + (sub ? ' sub-ctl' : ''));
        row.dataset.k = key;
        var k = row.appendChild(make('div', 'k', label));
        tip(k, help);
        var c = row.appendChild(make('div', 'c'));
        var note = row.appendChild(make('div', 'note'));
        parent.appendChild(row);
        return { row: row, c: c, note: note };
    }

    // a switch: its row keeps label and switch on one line at any width (.sw-row)
    function switchButton(onToggle) {
        var b = make('button', 'sw');
        b.type = 'button';
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-checked', 'false');
        b.addEventListener('click', function () {
            if (b.disabled) { return; }
            onToggle(b.getAttribute('aria-checked') !== 'true');
        });
        return b;
    }

    function setSwitch(b, on, disabled) {
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.disabled = !!disabled;
    }

    // A row of choices, every button one size. More than three also get a dropdown, the row's form on a phone
    // (noSelect: a row with its own already, Crossfeed's and a PEQ band's type)
    function segment(parent, options, onPick, noSelect) {
        var seg = make('div', 'seg' + (options.length > 3 && !noSelect ? ' many' : ''));
        seg.setAttribute('role', 'radiogroup');
        var buttons = {};
        options.forEach(function (o) {
            var b = make('button', null, o[1]);
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', 'false');
            b.dataset.value = o[0];
            b.addEventListener('click', function () {
                if (b.disabled || b.getAttribute('aria-checked') === 'true') { return; }
                onPick(o[0]);
            });
            buttons[o[0]] = b;
            seg.appendChild(b);
        });
        parent.appendChild(seg);
        if (options.length > 3 && !noSelect) {
            var sel = parent.appendChild(make('select', 'segsel'));
            options.forEach(function (o) { var op = sel.appendChild(make('option', null, o[1])); op.value = o[0]; });
            sel.addEventListener('change', function () { onPick(sel.value); });
            seg.sqdspSel = sel;
        }
        return buttons;
    }

    function setSegment(buttons, value, disabledValues) {
        Object.keys(buttons).forEach(function (v) {
            buttons[v].setAttribute('aria-checked', v === String(value) ? 'true' : 'false');
            buttons[v].disabled = !!(disabledValues && disabledValues.indexOf(v) >= 0);
        });
        // the phone's dropdown for the same row
        var first = buttons[Object.keys(buttons)[0]], sel = first && first.parentNode && first.parentNode.sqdspSel;
        if (sel) {
            sel.value = String(value);
            [].forEach.call(sel.options, function (o) { o.disabled = !!(disabledValues && disabledValues.indexOf(o.value) >= 0); });
        }
    }

    // ---------------------------------------------------------------- rendering
    // A player's MAC address on a long hover: the mouse held on the Player dropdown for 0.6 s shows the chosen player's
    // address under it (settings are saved per MAC address). Never on touch.

    // The player dropdown (the name cut short, never wrapped). Only where nothing else picks the player: in Material
    // its own switch in the title does (materialExtras).
    function renderPick() {
        var none = PLAYERS.length < 2 || materialExtras();
        var card = $('pickcard');
        if (card) { card.classList.toggle('hide', none); }
        document.documentElement.classList.toggle('sqdsp-nopick', none);   // (sqdsp_live.css: the sections straight under DSP Engine)
        var pick = $('pick');
        if (!pick) { return; }
        if (none) { pick.textContent = ''; return; }
        var sel = pick.querySelector('select');
        if (!sel) {
            pick.textContent = '';
            sel = pick.appendChild(make('select', 'picksel'));
            sel.setAttribute('aria-label', L.player || 'Player');
            // unsaved changes asked about first (leaveGuard); Cancel puts the dropdown back
            sel.addEventListener('change', function () {
                var to = sel.value;
                // the page stays, so a later way out asks the browser's question again
                leaveGuard(function () { LEAVING = false; select(to, true); schedule(0); }, function () { sel.value = PID || ''; });
            });
            window.SqdspTip.set(sel, function () { return PID || ''; }, 600);
        }
        sel.textContent = '';
        PLAYERS.forEach(function (p) {
            var o = make('option', p.connected ? '' : 'off', p.name);
            o.value = p.id;
            sel.appendChild(o);
        });
        sel.value = PID || '';
    }

    // what the server will actually do with a stored value (Upsample::options, Configuration.pm)
    function effective(c, can) {
        var tg = String(c.UpsampleTarget || '').toLowerCase();
        if (TARGETS.indexOf(tg) < 0) { tg = 'family'; }
        // the converter's mode as stored ('on' PCM, 'dsd' DSD, else off) and as the server runs it: PCM needs the
        // stream-start hook and the player's top rate, DSD needs the player's DSD and the hook; and its DSD rate (one
        // of the four, else DSD64)
        var want = converter(c);
        var mode = (want === 'pcm' && can.upOk) ? 'pcm' : (want === 'dsd' && can.upDsdOk) ? 'dsd' : 'off';
        var dr = /^\d+$/.test(String(c.UpsampleDSDRate)) ? Number(c.UpsampleDSDRate) : 2822400;
        if (DSD_RATES.indexOf(dr) < 0) { dr = 2822400; }
        // the max rate: one the server knows, at or below the player's top rate for its output (FLAC or WAV); above it,
        // the player's own
        var limits = String(can.upLimits || '').split(',');
        var limit = num(c.OutputFormat === 'PCM' && can.wavOk ? limits[1] : limits[0], 0);
        var mx = num(c.UpsampleMax, 0);
        if (MAXRATES.indexOf(mx) < 0 || (limit && mx > limit)) { mx = 0; }
        return { target: tg, max: mx, limit: limit, want: want, mode: mode, dsdrate: dr };
    }

    // an engine filter as the plugin reads it: one of FILTERS, any case, else its default
    function filterOf(c, key) {
        var v = String(c && c[key] != null ? c[key] : '').toLowerCase();
        return FILTERS.some(function (f) { return f[0] === v; }) ? v : FILTER_DEFAULTS[key];
    }

    // the Sample Rate Converter's mode, as the plugin reads the player's Upsample
    function converter(c) {
        var v = String(c.Upsample == null ? '' : c.Upsample).toLowerCase();
        return v === 'on' ? 'pcm' : v === 'dsd' ? 'dsd' : 'off';
    }

    function whyNoUpsample(can) {
        if (can.upWhy === 'reduced') { return L.noUpReduced || ''; }
        if (can.upWhy === 'nomax') { return L.noMax || ''; }
        if (can.upWhy === 'hook') { return L.noHook || ''; }
        return '';
    }

    // the red bar: shown while the server reports "Prefer native format" on
    function renderNative() {
        if (!UI || !UI.native) { return; }
        UI.native.classList.toggle('hide', !(CAN && CAN.preferNative));
        // a class on the root while the red bar shows (sqdsp_live.css lines the player dropdown up with it in
        // landscape); a class, not a :has() rule, which would re-test on every change in the page
        document.documentElement.classList.toggle('sqdsp-native', !!(CAN && CAN.preferNative));
        UI.nativeOff.disabled = false;
    }

    // its button: LMS's own `pref` command, then the settings read again, so the bar goes once it's off
    function nativeOff() {
        if (!UI || !UI.nativeOff) { return; }
        UI.nativeOff.disabled = true;
        rpc('', ['pref', 'prioritizeNative', '0']).then(function () { return loadSettings(); },
            function () { return loadSettings(); }).then(renderNative, renderNative);
    }

    // The Output tab. can: what the player takes, { formats: 'flc,wav,mp3', auto, bits, rate, max_flc ... }
    function renderOutput(can) {
        [UI.out, UI.outBits, UI.outMode, UI.outRate].forEach(function (x) { x.row.classList.toggle('hide', !can); });
        UI.outNote.textContent = '';
        if (!can) { return; }
        var env = DATA.Environment || {}, takes = String(can.formats || '').split(',');
        // PCM is a WAV without its header, for the few players that take only that: one choice, by the name that fits
        var wav = takes.indexOf('pcm') >= 0 ? 'pcm' : 'wav';
        var codes = { FLAC: 'flc', WAV: wav, MP3: 'mp3' };
        var code = codes[String(env.OutputFormat || '').toUpperCase()];
        if (takes.indexOf(code) < 0) { code = can.auto; }
        var format = Object.keys(codes).filter(function (f) { return codes[f] === code; })[0];
        setSegment(UI.outSeg, format);
        Object.keys(codes).forEach(function (f) { UI.outSeg[f].classList.toggle('hide', takes.indexOf(codes[f]) < 0); });
        UI.outSeg.WAV.textContent = wav.toUpperCase();

        // PCM goes out at the source's own depth, as that is what LMS tells the player to expect
        var top = num(can.bits, 24), pcm = code === 'pcm';
        UI.outBits.row.classList.toggle('hide', code === 'mp3');
        UI.outBitsSeg['24'].classList.toggle('hide', top < 24);
        setSegment(UI.outBitsSeg, pcm ? '' : Math.min(top, num(env.BitDepth, 24) === 16 ? 16 : 24), pcm ? ['16', '24'] : []);
        UI.outBits.note.textContent = pcm ? (L.outputBitsPcm || 'PCM matches the input.') : '';

        // only the rates that the player and the format both take
        var limit = num(can['max_' + code], 48000), chosen = num(env.SampleRate, 0);
        var rates = OUTPUT_RATES.filter(function (r) { return r <= limit; });
        var mode = env.RateMode === 'highest' || (env.RateMode === 'fixed' && chosen) ? env.RateMode : 'match';
        setSegment(UI.outModeSeg, mode);
        // one chosen for another format, or before a sync, shows as what it becomes: the highest it can be in its family.
        // None chosen yet: 96 kHz, as higher ones are a lot of work for a small server
        if (OUTPUT_RATES.indexOf(chosen) < 0) { chosen = 96000; }
        while (chosen > limit && chosen > 48000) { chosen /= 2; }
        if (rates.indexOf(chosen) < 0) { chosen = rates[rates.length - 1]; }
        var sel = UI.outRateSel;
        if (document.activeElement !== sel || sel.dataset.rates !== rates.join()) {
            sel.textContent = '';
            rates.forEach(function (r) { sel.appendChild(make('option', null, rate(r))).value = String(r); });
            sel.dataset.rates = rates.join();
        }
        sel.value = String(chosen);
        sel.disabled = mode !== 'fixed';

        var names = { flc: 'FLAC', wav: 'WAV', pcm: 'PCM', mp3: 'MP3' };
        UI.outNote.textContent = fmt(L.outputPlayer || 'This player takes: %s', takes.map(function (t) { return names[t]; })
            .concat(num(can.rate, 0) ? fmt(L.outputUpTo || 'up to %s', rate(num(can.rate, 0))) : []).join(', '));
    }

    function renderControls() {
        NOTE();
        if (!UI) { return; }
        renderNative();
        // what is stored, with what waits for Save over it
        var c = view(), can = CAN;
        var ready = !!(c && can);
        Object.keys(UI.panes).forEach(function (k) { if (k !== 'presets') { UI.panes[k].classList.toggle('dimmed', !ready); } });
        if (!ready) {
            UI.dspSw.disabled = true;
            UI.exactSw.disabled = true;
            UI.debugSw.disabled = true;
            UI.reset.disabled = true;
            return;
        }
        var dspOn = String(c.Bypass) === '0';
        setSwitch(UI.dspSw, dspOn && can.dspOk, !can.dspOk);
        setSwitch(UI.exactSw, String(c.ExactLength) === '1', !can.dspOk);
        UI.exact.row.classList.toggle('dimmed', !(dspOn && can.dspOk));

        // the converter as the server runs it (effective): one it can't run shows as off
        var e = effective(c, can);
        var want = e.want, mode = e.mode;
        var noDsd = !can.dsdOutOk ? (can.outReduced ? (L.dsdOutNoReduced || '') : (L.dsdOutNoDsf || '')) : whyNoUpsample(can);
        setSegment(UI.srcSeg, mode, [].concat(can.upOk ? [] : ['pcm'], can.upDsdOk ? [] : ['dsd']));
        tip(UI.srcSeg.pcm, can.upOk ? '' : whyNoUpsample(can));
        tip(UI.srcSeg.dsd, can.upDsdOk ? '' : noDsd);
        UI.upOpts.classList.toggle('hide', mode !== 'pcm');
        UI.dsdOpts.classList.toggle('hide', mode !== 'dsd');
        // no text explaining why a control is greyed; a greyed converter button gives its reason on hover
        setSegment(UI.targetSeg, e.target);
        setSegment(UI.maxSeg, String(e.max), MAXRATES.filter(function (m) { return m && e.limit && m > e.limit; }).map(String));
        setSegment(UI.dsdRateSeg, String(e.dsdrate));
        setSegment(UI.dsdSrcSeg, dsdSource(c));
        Object.keys(UI.filters).forEach(function (key) {
            if (document.activeElement !== UI.filters[key]) { UI.filters[key].value = filterOf(c, key); }
        });

        renderOutput(can.output);

        // DSD processing: the output, only with the converter off; a player that can't take DSD gets PCM; the decoder;
        // the encoder
        var dsdOutOn = can.dsdOutOk && dsdOut(c);
        setSegment(UI.dsdOutputSeg, dsdOutOn ? 'dsd' : 'pcm', can.dsdOutOk ? [] : ['dsd']);
        UI.dsdOutput.row.classList.toggle('overridden', mode !== 'off');
        setSegment(UI.dsdCutSeg, String(dsdCutoff(c)));
        setSegment(UI.dsdGainSeg, String(dsdGain(c)));
        setSegment(UI.dsdModSeg, dsdOutMod(c));
        setSegment(UI.dsdDspSeg, String(dsdOutDsp(c)));
        // the integrator: native's only, greyed (still editable) on the other DSP rates
        var native = dsdOutDsp(c) === 'native';
        setSegment(UI.dsdIntSeg, dsdIntegrator(c));
        UI.dsdInt.row.classList.toggle('dimmed', !native);
        // the decoder and the DSP rate apply to DSD files only: shown overridden, still editable, while the converter
        // leaves them untouched (the modulator is for PCM tracks too)
        var leave = mode === 'dsd' && dsdSource(c) === 'untouched';
        [UI.dsdCut, UI.dsdGain, UI.dsdInt, UI.dsdDsp].forEach(function (r) { r.row.classList.toggle('overridden', leave); });

        // dimmed while the DSP is off, still editable
        // DSP tab: ReplayGain and loudness, their options shown only while they're on
        var rg = c.ReplayGain || {}, rgOn = truthy(rg.enabled);
        setSwitch(UI.rgSw, rgOn, false);
        UI.rgOpts.classList.toggle('hide', !rgOn);
        var mode = String(num(rg.mode, 3));
        setSegment(UI.rgModeSeg, ['1', '2', '3'].indexOf(mode) >= 0 ? mode : '3');
        var loudOn = truthy((c.Loudness || {}).enabled);
        setSwitch(UI.loudSw, loudOn, false);
        UI.loudOpts.classList.toggle('hide', !loudOn);
        // Crossfeed as the engine takes it (any case), else off
        var xv = String(c.Crossfeed == null ? '' : c.Crossfeed).toLowerCase();
        setSegment(UI.xfSeg, XFEEDS.indexOf(xv) >= 0 ? xv : 'off');
        UI.xfSel.value = XFEEDS.indexOf(xv) >= 0 ? xv : 'off';
        // the engine's debug log, for every player
        setSwitch(UI.debugSw, !!can.debugLog, false);
        UI.reset.disabled = false;

        // with the DSP off, every tab but Presets and Debug shows only "DSP is off for this player."
        ['signal', 'dsp', 'src', 'pcm', 'dsd', 'peq', 'conv', 'xfeed', 'import'].forEach(function (k) { UI.panes[k].classList.toggle('dspoff', !dspOn); });
        [UI.sgOffNote, UI.dspOffNote, UI.srcOffNote, UI.pcmOffNote, UI.dsdOffNote, UI.peqOffNote, UI.convOffNote, UI.xfOffNote, UI.imOffNote].forEach(function (n) {
            n.textContent = dspOn ? '' : (L.dspOffTab || '');
        });
        Object.keys(UI.sliders).forEach(function (k) { UI.sliders[k].ctl.row.classList.toggle('dimmed', !dspOn); });
        renderSliders();
        renderFirs();
        renderPEQ();
        // redraw the Signal tab with the settings: Clipping judges a peak against the player's ReplayGain, and the DSP
        // row lists the parts that are on. The first round's reads go together, so the status may have drawn first
        renderStatus();
        tipRefresh();   // a greyed button's reason may have changed, and the clipping dots are new elements
        fitRows();
    }

    // Rows that don't fit: a row of choice buttons wider than its card takes its narrow form at any width (more than
    // three choices, or Crossfeed's five: the dropdown; two or three: the row's width shared). The phone rules (<=600,
    // <=560, <=389) stay as they are. A hidden tab's rows are measured when it's shown.
    var FIT_RAF = null;
    function fitRows() {
        if (FIT_RAF) { return; }
        FIT_RAF = (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () {
            FIT_RAF = null;
            fitRowsNow();
        });
    }
    var LANDSCAPE_Q = window.matchMedia ? '(orientation: landscape) and (min-width: 900px) and (min-height: 500px)' : null;
    function fitRowsNow() {
        var cs = getComputedStyle(document.documentElement);
        var small = parseFloat(cs.getPropertyValue('--sqdsp-btn-s')) || 106;
        // measure every shown row first, then mark each: marking between measures made the browser lay out again per
        // row
        var marks = [], land = LANDSCAPE_Q && window.matchMedia(LANDSCAPE_Q).matches;
        Array.prototype.forEach.call(document.querySelectorAll('.tabpane.on .seg, .card .seg'), function (seg) {
            var c = seg.parentNode;
            if (!c) { return; }
            // a band's type: its dropdown where the five buttons don't fit the band, measured whether the buttons show
            // or not. Landscape has its own (.band-h has no box there), so the mark is cleared first
            var band = c.classList.contains('band-h');
            if (band && land) { marks.push([seg, false, c]); return; }
            if (!c.getClientRects().length) { return; }   // hidden: measured later
            var pc = getComputedStyle(c), room = c.clientWidth - (parseFloat(pc.paddingLeft) || 0) - (parseFloat(pc.paddingRight) || 0);
            var n = seg.children.length;
            if (room <= 0 || !n) { return; }
            marks.push([seg, n * small + (n - 1) * 8 > room + 0.5, band ? c : null]);
        });
        marks.forEach(function (m) {
            if (m[2]) { m[2].classList.toggle('narrowtype', m[1]); return; }
            m[0].classList.toggle('narrow', m[1]);
            var ctl = m[0].closest('.ctl');
            if (ctl && ctl.dataset.k === 'crossfeed') { ctl.classList.toggle('narrow', m[1]); }
        });
    }

    // the DSD settings as the engine takes them: unset or out of range, its default
    function dsdCutoff(c) { var v = num(c.DSDCutoff, NaN); return (v === 0 || (v > 20000 && v <= 60000)) ? v : 30000; }
    function dsdGain(c) { var v = num(c.DSDGain, NaN); return (v >= -24 && v <= 12) ? v : 0; }
    // what the converter to DSD does with a DSD file, as the plugin reads UpsampleDSDSource (trimmed, any case), else
    // upsample
    function dsdSource(c) {
        var v = String(c.UpsampleDSDSource == null ? '' : c.UpsampleDSDSource).replace(/^[ "]+|[ "]+$/g, '').toLowerCase();
        return DSD_SOURCES.indexOf(v) >= 0 ? v : 'upsample';
    }
    // DSD out as the plugin reads it (1, on or true; the DSP rate DXD unless 176400) and the modulator as the engine
    // does (standard, clans or adaptive, trimmed, else standard)
    function dsdOut(c) { return /^(?:1|on|true)$/i.test(String(c.DSDOut)); }
    function dsdOutMod(c) {
        var v = String(c.DSDOutMod == null ? '' : c.DSDOutMod).replace(/^[ "]+|[ "]+$/g, '').toLowerCase();
        return DSD_MODS.indexOf(v) >= 0 ? v : 'standard';
    }
    function dsdOutDsp(c) {
        return /^[ "]*native[ "]*$/i.test(String(c.DSDOutDSP)) ? 'native' : String(c.DSDOutDSP) === '176400' ? 176400 : 352800;
    }
    // native's integrator as the engine reads DSDIntegrator: lin unless int, min or nonring (trimmed, any case)
    function dsdIntegrator(c) {
        var v = String(c.DSDIntegrator == null ? '' : c.DSDIntegrator).replace(/^[ "]+|[ "]+$/g, '').toLowerCase();
        return DSD_INTEGRATORS.indexOf(v) >= 0 ? v : 'lin';
    }
    function integratorName(i) { return SqdspPath.integratorName(i, L); }

    function renderSliders() {
        if (!UI) { return; }
        var c = client() || {};
        function shown(s, k) {
            var pending = has(PENDING, k);
            var v = pending ? PENDING[k] : num(getPath(c, k), s.dflt);
            // never move a slider the user is holding, nor a number being typed
            if (s.range && (document.activeElement !== s.range || !pending)) { s.range.value = v; }
            if (document.activeElement !== s.box) { s.box.value = v.toFixed(decimals(s.step)); }
            if (s.range) { s.range.disabled = !DATA; }
            s.box.disabled = !DATA;
            s.val.classList.toggle('pending', pending);
        }
        Object.keys(UI.sliders).forEach(function (k) { shown(UI.sliders[k], k); });
        Object.keys(UI.numbers).forEach(function (k) { shown(UI.numbers[k], k); });
        renderSave();
    }

    // Save beside what waits: a row at the foot of each tab whose controls wait (DSP, PEQ under its bands,
    // Convolution), and one beside Reset for anything no tab's row holds. Each shows, red, only while one of its own
    // settings waits, and each saves everything that waits
    function saveRow(parent, area) {
        var r = parent.appendChild(make('div', 'applyrow hide'));
        r.dataset.area = area;
        // say plainly that unsaved settings will be lost
        r.appendChild(make('span', 'unsaved', L.unsaved || 'Not saved: settings will be lost unless you save now.'));
        var b = r.appendChild(make('button', 'btn save', L.apply || 'Save'));
        b.type = 'button';
        b.disabled = true;
        b.addEventListener('click', function () { applyPending(); });
        UI.saveRows[area] = r;
        return r;
    }
    // which Save row a waiting setting shows in: its control's tab (the bands: PEQ's), else beside Reset
    function areaOf(k) {
        if (k === 'Filters') { return 'peq'; }
        var s = UI.sliders[k] || UI.numbers[k];
        var p = s ? s.ctl.row.closest('.tabpane') : null;
        return p && UI.saveRows[p.dataset.t] ? p.dataset.t : 'top';
    }
    function renderSave() {
        var want = {};
        Object.keys(PENDING).forEach(function (k) { want[areaOf(k)] = true; });
        Object.keys(UI.saveRows).forEach(function (a) {
            UI.saveRows[a].classList.toggle('hide', !want[a]);
            UI.saveRows[a].lastChild.disabled = !want[a];
        });
        if (!want.peq) { UI.peqNote.textContent = ''; }   // an import's "press Save" is done with
        // Reset's row under the switches: only while its Save shows
        if (UI.dspActs) {
            UI.dspActs.classList.toggle('hide', !want.top);
            UI.dspActs.parentNode.classList.toggle('acts', !!want.top);   // its card grows to hold it (sqdsp_live.css .acts)
        }
    }

    // Reset: every DSP setting back to a new player's, saved at once; how the player is fed is kept (RESET_KEEP) and
    // the DSP stays on. Anything else waiting goes in the same save; if it fails, it all waits, with Save beside Reset
    function resetAll() {
        if (!client()) { return; }
        var d = defaults();
        d.Bypass = 0;
        Object.keys(d).forEach(function (k) {
            if (RESET_KEEP.indexOf(k) >= 0) { return; }
            var v = d[k];
            if (v && typeof v === 'object' && !Array.isArray(v)) {
                Object.keys(v).forEach(function (sub) { PENDING[k + '.' + sub] = v[sub]; });
            } else {
                PENDING[k] = clone(v);
            }
        });
        BAND = null;
        applyPending();
    }

    // Clear: empties the engine's log (every player's), then reads the peaks again
    function clearLog() {
        var pid = PID;
        UI.log.note.textContent = '';
        rpc(pid, ['squeezedsp.clearlog']).then(function (r) {
            if (r && r._success !== undefined && num(r._success, 0) !== 1) { throw new Error(r._message || 'not cleared'); }
            UI.log.note.textContent = L.logCleared || 'Log cleared';
            if (pid !== PID) { return; }
            PEAKS = [];
            NEED.logs = true;
            renderStatus();
        }).catch(function (e) {
            var el = $('err');
            if (el) { el.textContent = e.message; }
        });
    }

    // the engine's debug log, on or off for every player, saved at once
    function setDebug(on) {
        if (!UI || !CAN) { return; }
        UI.debugSw.disabled = true;
        rpc('', ['squeezedsp.debuglog', 'set:' + (on ? 1 : 0)]).then(function (r) {
            if (CAN) { CAN.debugLog = num(r.debug, 0) === 1; }
            flash(L.saved || 'Saved');
        }, function (e) {
            var el = $('err');
            if (el) { el.textContent = fmt(L.saveFailed || 'Not saved: %s', e.message); }
        }).then(renderControls);
    }

    // ---------------------------------------------------------------- Convolution
    // The impulse files as a dropdown, None first. The stored one is matched by its path, else by its file name, else
    // shown by its name. Rebuilt only when its options change.
    function renderFirs() {
        if (!UI || !UI.firSel) { return; }
        var c = view() || {};
        var stored = String(c.FIRWavFile == null || c.FIRWavFile === '' ? '-' : c.FIRWavFile);
        var cur = firValue(stored);
        var opts = [['-', L.firNone || 'None']].concat(FIRS.map(function (f) { return [f.path, f.file]; }));
        if (cur !== '-' && !opts.some(function (o) { return o[0] === cur; })) { opts.push([cur, baseName(cur)]); }
        var sig = JSON.stringify(opts);
        if (sig !== UI.firSig) {
            UI.firSig = sig;
            UI.firSel.textContent = '';
            opts.forEach(function (o) {
                var e = UI.firSel.appendChild(make('option', null, o[1]));
                e.value = o[0];
            });
        }
        if (document.activeElement !== UI.firSel) { UI.firSel.value = cur; }
        UI.firSel.disabled = !DATA;
    }
    function firValue(stored) {
        if (!stored || stored === '-') { return '-'; }
        var norm = function (p) { return String(p).replace(/\\/g, '/'); };
        var stem = function (p) { return baseName(p).split('.')[0]; };
        var i;
        for (i = 0; i < FIRS.length; i++) { if (norm(FIRS[i].path) === norm(stored)) { return FIRS[i].path; } }
        for (i = 0; i < FIRS.length; i++) { if (stem(FIRS[i].path) === stem(stored)) { return FIRS[i].path; } }
        return stored;
    }

    // ---------------------------------------------------------------- the equaliser
    function typeName(t) {
        return { peak: L.peak || 'Peak', lowshelf: L.lowShelf || 'Low Shelf', highshelf: L.highShelf || 'High Shelf',
                 lowpass: L.lowPass || 'Low Pass', highpass: L.highPass || 'High Pass' }[t] || t;
    }
    function typeHelp(t) {
        return { peak: L.peakHelp, lowshelf: L.lowShelfHelp, highshelf: L.highShelfHelp, lowpass: L.lowPassHelp, highpass: L.highPassHelp }[t];
    }
    function bandsOf(c) { return Array.isArray(c && c.Filters) ? c.Filters : []; }
    // a band that changes the sound: a low or high pass, or a peak or shelf with a gain (0 dB is flat)
    function peqActs(f) {
        var t = String((f && f.FilterType) || 'peak').toLowerCase();
        return t === 'lowpass' || t === 'highpass' || Math.abs(num(f && f.Gain, 0)) >= 0.05;
    }
    // the bands to change: those waiting for Save, else a copy of the stored ones, which then wait
    function editBands() {
        if (!has(PENDING, 'Filters')) { PENDING.Filters = clone(bandsOf(client())); }
        return PENDING.Filters;
    }
    // a new band, as Add makes it (PEQ_BAND_DEFAULTS, sqdsp_peq_lib.js)
    function addBand() {
        if (!client() || typeof PEQ_BAND_DEFAULTS === 'undefined') { return; }
        var list = editBands(), d = PEQ_BAND_DEFAULTS.peak;
        list.push({ FilterType: 'peak', Frequency: d.Frequency, Gain: d.Gain, Slope: d.Slope, SlopeType: d.SlopeType });
        BAND = list.length - 1;
        renderControls();
        graphToTop();
    }
    // after Add, scrolls the graph to the top, as far as the page goes. The frame's own page only: scrollIntoView would
    // move Material's too. Done in the next frame, once drawGraphSoon has shown and sized the graph
    function graphToTop() {
        (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () {
            var g = UI.graphBox;
            if (!g || !g.offsetHeight) { return; }
            window.scrollTo({ top: Math.max(0, window.pageYOffset + g.getBoundingClientRect().top - 8), behavior: 'smooth' });
        });
    }
    function removeBand(i) {
        var list = editBands();
        if (i < 0 || i >= list.length) { return; }
        list.splice(i, 1);
        BAND = null;
        renderControls();
    }
    // a band's type: between peak and shelf, Q and Slope convert exactly at its gain; a shelf holding a Q keeps it
    function bandType(i, t) {
        var list = editBands(), f = list[i];
        if (!f) { return; }
        var wasShelf = /shelf/.test(String(f.FilterType).toLowerCase()), isShelf = /shelf/.test(t);
        var took = typeof peqTakeDefaults === 'function' && peqTakeDefaults(f, t);   // still at Add's values: take the new type's
        f.FilterType = t;
        if (!took && wasShelf !== isShelf && typeof peqShelfQToSlope === 'function') {
            if (isShelf && f.SlopeType === 'Q') { f.SlopeType = 'slope'; f.Slope = peqShelfQToSlope(f.Slope, f.Gain); }
            else if (!isShelf && f.SlopeType === 'slope') { f.SlopeType = 'Q'; f.Slope = peqShelfSlopeToQ(f.Slope, f.Gain); }
        }
        BAND = i;
        renderControls();
    }
    // the frequency slider's position, log scaled from 20 Hz to 20 kHz, and back
    function freqToPos(f) {
        var lo = Math.log10(20), hi = Math.log10(20000);
        return Math.max(0, Math.min(100, (Math.log10(Math.max(1, Number(f) || 1000)) - lo) / (hi - lo) * 100));
    }
    function posToFreq(p) {
        var lo = Math.log10(20), hi = Math.log10(20000);
        var f = Math.round(Math.pow(10, lo + (hi - lo) * Number(p) / 100));
        var r = f > 12000 ? 1000 : f >= 5000 ? 100 : f >= 1000 ? 10 : f > 30 ? 5 : 1;
        return Math.round(f / r) * r;
    }

    // The bands, rebuilt only when they change from outside their own rows (a settings read, Add, a type, a file). A
    // band's own slider or number changes only its values, so a slider in use is never replaced
    function renderPEQ() {
        if (!UI || !UI.bands) { return; }
        var list = bandsOf(view() || {});
        var sig = JSON.stringify(list);
        var busy = UI.bands.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
        if (sig !== UI.bandSig && !busy) {
            UI.bandSig = sig;
            UI.bands.textContent = '';
            list.forEach(function (f, i) { UI.bands.appendChild(bandCard(f, i)); });
            fitRowsNow();   // a new band's type row fitted at once
        }
        var waiting = has(PENDING, 'Filters');
        Array.prototype.forEach.call(UI.bands.querySelectorAll('.val'), function (v) { v.classList.toggle('pending', waiting); });
        Array.prototype.forEach.call(UI.bands.querySelectorAll('input, select'), function (e) { e.disabled = !DATA; });
        drawGraphSoon();
    }

    function bandCard(f, i) {
        var card = make('div', 'band');
        card.dataset.i = i;
        var head = card.appendChild(make('div', 'band-h'));
        head.appendChild(make('span', 'band-n', fmt(L.band || 'Band %s', i + 1)));
        var type = String(f.FilterType || 'peak').toLowerCase();
        if (PEQ_TYPES.indexOf(type) < 0) { type = 'peak'; }
        var seg = segment(head, PEQ_TYPES.map(function (t) { return [t, typeName(t)]; }), function (v) { bandType(i, v); }, true);
        PEQ_TYPES.forEach(function (t) { tip(seg[t], typeHelp(t)); });
        setSegment(seg, type);
        // a phone: the type as a dropdown, the buttons hidden; the types' help is on PEQ Bands
        var sel = head.appendChild(make('select', 'peqtype'));
        sel.setAttribute('aria-label', fmt(L.band || 'Band %s', i + 1));
        PEQ_TYPES.forEach(function (t) { var o = sel.appendChild(make('option', null, typeName(t))); o.value = t; });
        sel.value = type;
        sel.addEventListener('change', function () { bandType(i, sel.value); });
        // Remove: a Small button with its word
        var x = head.appendChild(make('button', 'btn x', L.remove || 'Remove'));
        x.type = 'button';
        x.setAttribute('aria-label', fmt(L.band || 'Band %s', i + 1) + ': ' + (L.remove || 'Remove'));
        x.addEventListener('click', function () { removeBand(i); });
        var pass = type === 'lowpass' || type === 'highpass', slope = f.SlopeType === 'slope';
        bandRow(card, f, i, 'Frequency', L.freq || 'Frequency', null, 20, 20000, 1, true);
        if (!pass) { bandRow(card, f, i, 'Gain', L.gain || 'Gain', null, -25, 15, 0.1, false); }
        bandRow(card, f, i, 'Slope', slope ? 'Slope' : 'Q', slope ? L.slopeHelp : L.qHelp, slope ? 0.05 : 0.1, slope ? 1.2 : 20, 0.01, false);
        card.addEventListener('pointerdown', function () { if (BAND !== i) { BAND = i; drawGraphSoon(); } });
        card.addEventListener('focusin', function () { if (BAND !== i) { BAND = i; drawGraphSoon(); } });
        return card;
    }

    // one of a band's values: a slider (log scaled for the frequency) and its number box, both waiting for Save; a
    // double click puts the gain back to 0
    function bandRow(card, f, i, prop, label, help, min, max, step, log) {
        var ctl = control(card, 'band' + i + prop, label, help, true);
        var range = make('input', 'range');
        range.type = 'range';
        if (log) { range.min = 0; range.max = 100; range.step = '0.01'; } else { range.min = min; range.max = max; range.step = String(step); }
        range.setAttribute('aria-label', fmt(L.band || 'Band %s', i + 1) + ' ' + label);
        var val = make('span', 'val');
        var box = val.appendChild(make('input', 'num'));
        box.type = 'number'; box.min = min; box.max = max; box.step = String(step);
        box.setAttribute('aria-label', fmt(L.band || 'Band %s', i + 1) + ' ' + label);
        ctl.c.appendChild(range);
        ctl.c.appendChild(val);
        var lim = { min: min, max: max, step: step, dflt: num(f[prop], min) };
        function show(v) {
            if (document.activeElement !== range) { range.value = log ? freqToPos(v) : v; }
            if (document.activeElement !== box) { box.value = Number(v).toFixed(decimals(step)); }
        }
        show(clampStep(f[prop], lim));
        function set(v) {
            var list = editBands();
            if (!list[i]) { return; }
            v = clampStep(v, lim);
            list[i][prop] = v;
            UI.bandSig = JSON.stringify(list);    // its rows already show it: no rebuild
            BAND = i;
            show(v);
            renderSliders();                      // PEQ's Save shows
            renderPEQ();
        }
        range.addEventListener('input', function () { set(log ? posToFreq(range.value) : range.value); });
        // a typed value, once committed, shown as kept (held to the range and step) while the box still has focus
        box.addEventListener('change', function () {
            if (box.value !== '') { set(box.value); }
            var b = bandsOf(view() || {})[i];
            if (b) { box.value = clampStep(b[prop], lim).toFixed(decimals(step)); }
        });
        if (prop === 'Gain') { range.addEventListener('dblclick', function () { set(0); }); }
    }

    // The graph (Fox's FrequencyResponsePlotter): loudness, all the bands, the band in use, and everything together.
    // Shown while loudness is on or there is a band; drawn at the card's width (the plotter's least is 300px, scaled
    // down to fit by CSS); at most once a frame
    var GRAPH_RAF = null;
    function drawGraphSoon() {
        if (GRAPH_RAF !== null) { return; }
        GRAPH_RAF = (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () { GRAPH_RAF = null; drawGraph(); });
    }
    function drawGraph() {
        if (!UI || !UI.graph) { return; }
        var c = view() || {}, list = bandsOf(c), loud = c.Loudness || {}, loudOn = truthy(loud.enabled);
        UI.graphBox.classList.toggle('hide', !(loudOn || list.length));
        if (!(loudOn || list.length) || TAB !== 'peq') { return; }
        if (typeof FrequencyResponsePlotter !== 'function' || typeof SqueezeDSPHelper !== 'function') { return; }
        var w = UI.graphBox.clientWidth;
        if (!w) { return; }
        try {
            // wider than a phone: 24% of the window, 200 to 300px, so the graph and a band fit on a desktop's screen;
            // the landscape / desktop layout: 33% of the window, 200 to 460px
            var gh = window.matchMedia('(orientation: landscape) and (min-width: 900px) and (min-height: 500px)').matches
                ? Math.round(Math.max(200, Math.min(460, window.innerHeight * 0.33)))
                : window.innerWidth > 600 ? Math.round(Math.max(200, Math.min(300, window.innerHeight * 0.24))) : Math.round(Math.max(200, Math.min(320, w * 0.45)));
            var plotter = new FrequencyResponsePlotter(w, gh);
            var responses = [], labels = [], data = { Client: { Filters: list } }, lr = null, pr = null;
            if (loudOn && typeof generateLoudnessCoefficients === 'function') {
                lr = generateLoudnessCoefficients(num(loud.listening_level, 85));
                if (lr && lr.coefficients.length) {
                    responses.push(plotter.calculateCombinedResponse(lr.coefficients.map(function (x) { return x.coefficients; }), 48000));
                    labels.push('Loudness');
                }
            }
            if (list.length) {
                pr = SqueezeDSPHelper.generateFromAllFilters(data, 48000);
                if (pr.coefficients.length) {
                    responses.push(plotter.calculateCombinedResponse(pr.coefficients.map(function (x) { return x.coefficients; }), 48000));
                    labels.push('All Bands');
                    if (BAND !== null && BAND >= 0 && BAND < list.length) {
                        try {
                            var one = SqueezeDSPHelper.generateFromFilterIndex(data, BAND, 48000);
                            responses.push(plotter.calculateFrequencyResponse(one.coefficients, 48000));
                            labels.push('Band ' + (BAND + 1));
                        } catch (e) { /* a band the maths refuses: drawn with the rest only */ }
                    }
                    if (lr && lr.coefficients.length) {
                        var all = lr.coefficients.map(function (x) { return x.coefficients; }).concat(pr.coefficients.map(function (x) { return x.coefficients; }));
                        responses.push(plotter.calculateCombinedResponse(all, 48000));
                        labels.push('Everything');
                    }
                }
            }
            UI.graph.innerHTML = responses.length ? plotter.generateSVGPlot(responses, labels, '') : '';
        } catch (e) {
            UI.graph.textContent = '';
        }
    }

    // ---------------------------------------------------------------- filter files and AutoEQ
    // on the Import tab; peq: on the PEQ tab, where an import's bands are
    function fileNote(text, peq) {
        if (!UI || !UI.fileNote) { return; }
        UI.fileNote.textContent = peq ? '' : text || '';
        UI.peqNote.textContent = peq ? text || '' : '';
    }

    // A dropped or chosen file: a .txt is REW's or AutoEQ's filter text, its bands (Preamp to 0) then waiting for Save;
    // a .wav goes to the server's impulse folder (the FIR list)
    function importFile(file) {
        if (!file || !PID) { return; }
        var ext = String(file.name).split('.').pop().toLowerCase();
        var rd = new FileReader();
        if (ext === 'txt') {
            rd.onload = function () { loadEQText(String(rd.result || ''), file.name); };
            rd.readAsText(file);
        } else if (ext === 'wav') {
            ask((L.wavAsk || 'Import the filter impulse response file:') + '\n' + file.name,
                [['load', L.load || 'Load'], ['cancel', L.cancel || 'Cancel']]).then(function (v) {
                if (v !== 'load') { return; }
                rd.onload = function () { uploadWav(file.name, String(rd.result || '').split(',')[1] || '', false); };
                rd.readAsDataURL(file);
            });
        } else {
            fileNote(L.fileType || 'Only a .txt (REW) or .wav (FIR) file');
        }
    }

    // a filter file's text (parseEQText, sqdsp_peq_lib.js): asks first, showing the text; its bands replace the
    // player's and Preamp goes to 0, waiting for Save; nothing else changes
    function loadEQText(text, name) {
        if (typeof parseEQText !== 'function' || !client()) { return; }
        var parsed = parseEQText(text);
        if (!parsed.filters.length) { fileNote(fmt(L.fileNoFilters || '%s holds no filters', name)); return; }
        var pid = PID;
        ask((L.rewAsk || 'Load the settings:') + '\n' + text, [['load', L.load || 'Load'], ['cancel', L.cancel || 'Cancel']]).then(function (v) {
            if (v === 'load' && pid === PID && client()) { useEQText(parsed, name); }
        });
    }
    // The file's Preamp line isn't used; Preamp goes to 0. The engine already lowers the level by the bands' largest
    // boost, so a negative preamp would cut twice, and it holds a positive one at 0
    function useEQText(parsed, name) {
        PENDING.Filters = parsed.filters;
        PENDING.Preamp = 0;
        BAND = null;
        fileNote(fmt(L.fileLoaded || '%s loaded. Check the bands, then press Save.', name), true);
        renderControls();
        showTab('peq');
    }

    // a WAV to the impulse folder (the server cleans its name); the FIR list is then read again, and with pick, that
    // file is selected for this player once the list holds it (AutoEQ's)
    function uploadWav(name, b64, pick) {
        var pid = PID;
        var file = String(name).replace(/.*[\\\/]/, '').replace(/[^\w.\-]/g, '').replace(/\.wav$/i, '') + '.wav';
        if (file === '.wav') { file = 'audio_import.wav'; }
        return rpc(pid, ['squeezedsp.importwav', '_p0:' + name, '_p1:' + b64], 60000).then(function (r) {
            if (!r || num(r._success, 0) !== 1) { throw new Error('not imported'); }
            fileNote(fmt(pick ? L.firLoaded || '%s imported and in use. Change it on the Convolution tab.'
                              : L.fileImported || '%s imported. Choose it on the Convolution tab.', file));
            if (pick) { FIR_PICK = { pid: pid, file: file }; }
            NEED.presets = true;
            schedule(0);
        }).catch(function () {
            fileNote(fmt(L.fileFailed || '%s not imported', name));
        });
    }

    // AutoEQ's headphone list (sqdsp_autoeq.js), read from GitHub when the search box is first used
    var AEQ = { timer: null, state: 'none' };
    function aeqIndex(then) {
        if (typeof AutoEQIndex === 'undefined') { return; }
        if (AEQ.state === 'ready') { if (then) { then(); } return; }
        AEQ.state = 'loading';
        AutoEQIndex.loadIndex(function (entries) {
            AEQ.state = entries ? 'ready' : 'none';
            if (!entries && UI && UI.aeq) { UI.aeq.note.textContent = L.aeqIndexFailed || 'The AutoEQ list could not be read'; }
            if (entries && then) { then(); }
        });
    }
    function aeqSearchSoon() {
        clearTimeout(AEQ.timer);
        var q = UI.aeqInput.value.trim();
        if (q.length < 2) { aeqShow([]); return; }
        AEQ.timer = setTimeout(function () {
            aeqIndex(function () { aeqShow(AutoEQIndex.search(UI.aeqInput.value.trim())); });
        }, 250);
    }
    function aeqShow(list) {
        UI.aeqList.textContent = '';
        UI.aeqList.classList.toggle('hide', !list.length);
        list.forEach(function (e) {
            var b = UI.aeqList.appendChild(make('button', 'aeq-o'));
            b.type = 'button';
            b.appendChild(make('span', 'aeq-n', e.name));
            b.appendChild(make('span', 'aeq-s', e.source));
            b.addEventListener('click', function () { UI.aeqInput.value = ''; aeqShow([]); aeqPick(e); });
        });
    }
    // a headphone picked: its FIR WAV (48k, then 44.1k) is loaded for this player in place of the FIR there, and kept
    // in the FIR folder to swap back; its ParametricEQ.txt when PEQ is ticked, or when it has no WAV
    function aeqPick(e) {
        if (typeof AutoEQIndex === 'undefined' || !AutoEQIndex.fetchBest) { return; }
        var note = UI.aeq.note;
        note.textContent = fmt(L.aeqFetch || 'Downloading %s', e.name);
        AutoEQIndex.fetchBest(e, UI.aeqPeq.checked).then(function (best) {
            if (!best) { note.textContent = fmt(L.aeqNone || 'No filter found for %s', e.name); return; }
            note.textContent = '';
            var name = AutoEQIndex.fileName(e, best.type === 'wav' ? 'wav' : 'txt');
            if (best.type === 'wav') {
                var now = firValue(String((client() || {}).FIRWavFile || '-'));
                ask((L.wavAsk || 'Import the filter impulse response file:') + '\n' + name
                    + (now === '-' ? '' : '\n\n' + fmt(L.firReplaces || 'It replaces the filter in use: %s', baseName(now))),
                    [['load', L.load || 'Load'], ['cancel', L.cancel || 'Cancel']]).then(function (v) {
                    if (v !== 'load') { return; }
                    var rd = new FileReader();
                    rd.onload = function () { uploadWav(name, String(rd.result || '').split(',')[1] || '', true); };
                    rd.readAsDataURL(best.blob);
                });
            } else {
                best.blob.text().then(function (t) { loadEQText(t, name); });
            }
        }, function () {
            note.textContent = fmt(L.aeqFailed || '%s: download failed', e.name);
        });
    }

    // The options are rebuilt only when the list changes: this runs after every settings read, and rebuilding a
    // select's options closes it if the user has it open.
    function renderPresets() {
        if (!UI) { return; }
        var none = PRESETS.length === 0;
        showCurrentPreset();
        if (UI.presetList && UI.presetList.refresh) { UI.presetList.refresh(); }   // the box's list (greyed while it was empty)
        UI.presetNote.textContent = none ? (L.noPresets || '') : '';
    }

    // the Signal tab, in js/sqdsp_path.js's words
    function renderStatus() {
        if (!UI) { return; }
        var v = SqdspPath.view(STATUS, L, dspParts);
        UI.npState.textContent = v.state;
        UI.npTitle.textContent = v.title;
        UI.npArtist.textContent = v.artist;
        renderClip();
        tipRefresh();   // the clipping dots are new elements
        UI.speed.textContent = v.speed;
        UI.speed.className = v.speedNone ? 'speed-v none' : 'speed-v';
        Object.keys(v.rows).forEach(function (name) {
            UI.rows[name].v.textContent = v.rows[name];
            UI.rows[name].row.classList.toggle('hide', !v.rows[name]);
        });
        // nothing to say (nothing playing): no empty block, no line under the speed
        UI.pathRows.classList.toggle('hide', !SqdspPath.rowNames(L).some(function (r) { return v.rows[r[0]]; }));
    }

    // The Signal tab's DSP row: the parts that are on, in the engine's order, from the settings as stored (a slider or
    // band waiting for Save isn't in the stream yet). Gains with their value, none at 0 dB; the Preamp is called
    // Headroom; Replay Gain is the playing track's. Balance, Width and Crossfeed aren't listed on a mono track: the
    // engine skips them
    function dspParts(track, dsp) {
        var c = client() || {}, out = [], stereo = num((dsp || {}).channels, 2) !== 1;
        function name(s, d) { return String(s || d).replace(/\s*\(.*\)\s*$/, ''); }   // 'Delay (ms)' -> 'Delay'
        function gain(n, v) { var g = SqdspPath.gainText(v); if (g) { out.push(n + ' ' + g); } }
        if (num(getPath(c, 'Delay.delay'), 0)) { out.push(name(L.delay, 'Delay')); }
        var fir = String(c.FIRWavFile == null ? '' : c.FIRWavFile);
        if (fir && fir !== '-' && num(c.FIRStrength, 100) > 0) { out.push(L.tabConv || 'Convolution'); }
        if (truthy((c.Loudness || {}).enabled)) { out.push(name(L.loudness, 'Loudness')); }
        if (bandsOf(c).some(peqActs)) { out.push(L.tabPeq || 'PEQ'); }
        gain(L.headroom || 'Headroom', num(c.Preamp, 0));
        // Replay Gain as LMS writes one: two decimals, no plus sign; none at 0 dB
        var rgv = truthy((c.ReplayGain || {}).enabled) ? num((track || {}).replay_gain, 0) : 0;
        if (Math.abs(rgv) >= 0.005) { out.push(name(L.replayGain, 'Replay Gain') + ' ' + rgv.toFixed(2) + ' dB'); }
        var bal = num(c.Balance, 0), bg = SqdspPath.gainText(-Math.abs(bal));
        if (bg && stereo) { out.push(fmt(bal > 0 ? (L.balanceLeft || 'Balance: left %s') : (L.balanceRight || 'Balance: right %s'), bg)); }
        if (num(c.Width, 0) && stereo) { out.push(name(L.width, 'Width')); }
        var xv = String(c.Crossfeed == null ? '' : c.Crossfeed).toLowerCase();
        if (XFEEDS.indexOf(xv) > 0 && stereo) { out.push(L.tabXfeed || 'Crossfeed'); }
        return out;
    }

    // The clipping row's colours for a track's output peak (dBFS). ReplayGain on: under -12 too low, under -8 a bit
    // low, under -3 fine, up to 0 high. Off: under -5 too low, under -1 fine, up to 0 high. Over 0 is always clipped:
    // the engine holds those samples at full scale
    function peakClass(v, rg) {
        if (v > 0) { return 'clip'; }
        if (rg) { return v < -12 ? 'low' : v < -8 ? 'bitlow' : v < -3 ? 'ok' : 'high'; }
        return v < -5 ? 'low' : v < -1 ? 'ok' : 'high';
    }
    // a track's colour: PCM's from peakClass; a DSD track over its 0 dB is high, not clipped (the engine takes PCM up
    // to 2 dB past it), and clipped only where the engine held samples at its limit
    function trackClass(p, rg) {
        var cls = peakClass(p.v, rg);
        if (!p.dsd) { return cls; }
        return p.held > 0 ? 'clip' : cls === 'clip' ? 'high' : cls;
    }
    // a level to d decimals, never '-0.00'
    function fixed(n, d) { var t = n.toFixed(d); return Number(t) ? t : t.replace('-', ''); }
    function renderClip() {
        var r = UI.rows.clip;
        r.v.textContent = '';
        var none = !!PEAKS && !PEAKS.length;
        r.row.classList.toggle('hide', none);
        // the card sizes to what it holds: nothing logged, no card
        UI.clipCard.classList.toggle('hide', none);
        if (none) { return; }
        if (!PEAKS) {   // not read yet: a dash where the verdict goes, its dot's place kept, so the card is as tall as with one
            var w = r.v.appendChild(make('span', 'clipwait'));
            w.appendChild(make('span', 'pk'));
            w.appendChild(make('span', null, '-'));
            return;
        }
        var c = client() || {};
        var rg = /^(1|on|true)$/i.test(String((c.ReplayGain || {}).enabled));
        var last = PEAKS[PEAKS.length - 1], cls = trackClass(last, rg);
        var box = r.v.appendChild(make('span', 'clip'));
        box.appendChild(make('span', 'pk ' + cls));
        var db = (last.v > 0 ? '+' : '') + fixed(last.v, 1) + ' dBFS';
        box.appendChild(make('span', null, fmt(cls === 'clip' ? (L.clipYes || 'Clipped: peak %s')
                                                              : (L.clipNone || 'None: peak %s'), db)));
        var hist = box.appendChild(make('span', 'pkhist'));
        tip(hist, L.clipHistory);
        PEAKS.forEach(function (p) {
            var d = hist.appendChild(make('span', 'pk ' + trackClass(p, rg)));
            tip(d, peakTip(p));
        });
    }

    // a peak dot's help: the track's gains and levels, the peak as the dot reads it (a DSF track's against DSD's 0 dB);
    // a value the log doesn't have, its line left out
    function peakTip(p) {
        function db(x, unit) { var n = num(x, NaN); return isFinite(n) ? (n > 0 ? '+' : '') + fixed(n, 1) + ' ' + unit : ''; }
        var hz = num(String(p.rate == null ? '' : p.rate).split('/').pop(), NaN);
        // the internal gain to two decimals, as LMS writes a Replay Gain (so -8.46 and -8.52 don't both read -8.5)
        var ig = num(p.gain, NaN);
        return [[L.peakPreamp || 'Preamp gain', db(p.pre, 'dB')], [L.peakInternal || 'Internal gain', isFinite(ig) ? fixed(ig, 2) + ' dB' : ''],
                [L.peakRate || 'Sample rate', hz > 0 ? rate(hz) : ''],
                // a DSF track: the rate above is the PCM going into DSD, the peak below against DSD's 0 dB
                [L.peakOutput || 'Output', p.dsd ? 'DSD' : ''], [L.peakLevel || 'Peak level', db(p.v, 'dBFS')],
                [L.peakInput || 'Input peak', db(p.inp, 'dBFS')]]
            .filter(function (x) { return x[1]; }).map(function (x) { return x[0] + ': ' + x[1]; }).join('\n');
    }

    // ---------------------------------------------------------------- presets
    // the preset named in the box, or null for a name that isn't a preset
    function selectedPreset() {
        var v = UI && UI.presetName ? UI.presetName.value.trim() : '';
        for (var i = 0; i < PRESETS.length; i++) { if (PRESETS[i].name === v) { return PRESETS[i]; } }
        return null;
    }

    function loadPreset() {
        var p = selectedPreset(), pid = PID;
        if (!p || !pid) { return; }
        rpc(pid, ['squeezedsp.readpresetSettings', 'presetFileName:' + p.path], 15000).then(function (r) {
            if (pid !== PID) { return; }
            var loaded = {};
            try { loaded = JSON.parse(r.json || '{}'); } catch (e) { loaded = {}; }
            DATA = settingsFrom(loaded);
            DATA.ClientName = r.clientName || DATA.ClientName;
            DATA.Revision = r.revision || DATA.Revision || 1;
            PENDING = {};
            // remember it, and save, which restarts the stream with it
            change('Last_preset', p.path);
            if (UI && UI.presetName) { UI.presetName.value = p.name; delete UI.presetName.dataset.typed; presetButtons(); }
        }).catch(function (e) {
            var el = $('err');
            if (el) { el.textContent = e.message; }
        });
    }

    // The player's current preset by name (Last_preset: a path after a Load, a name after a Save; else Preset), shown
    // in the name box unless a name is being typed there; never "<name>.preset.json"
    function presetNameOf(v) { return String(v || '').split(/[\\/]/).pop().replace(/\.preset\.json$/i, ''); }
    function currentPreset() {
        var c = client() || {}, v = String(c.Last_preset || c.Preset || '');
        return /^(none|-)?$/i.test(v) ? '' : presetNameOf(v);
    }
    function showCurrentPreset() {
        if (!UI || !UI.presetName) { return; }
        var box = UI.presetName;
        if (!box.dataset.typed && document.activeElement !== box) { box.value = currentPreset(); }
        presetButtons();
    }
    // Load and Delete for an existing preset, Save for any name
    function presetButtons() {
        if (!UI || !UI.presetName) { return; }
        var name = UI.presetName.value.trim();
        UI.presetLoad.disabled = UI.presetDel.disabled = !selectedPreset();
        UI.presetSave.disabled = !name;
    }

    // Save, a new preset or an existing one: over an existing one, asks first (Update / Cancel)
    function savePreset() {
        var name = UI ? UI.presetName.value.trim() : '';
        if (!name || /[\\/]/.test(name) || !PID || !DATA) { if (UI) { UI.presetName.focus(); } return; }
        // a name in other capitals is that preset: on a Mac or Windows server the two are one file
        var low = name.toLowerCase(), there = null;
        PRESETS.forEach(function (p) { if (p.name === name || (!there && p.name.toLowerCase() === low)) { there = p.name; } });
        if (!there) { savePresetNow(name); return; }
        ask(fmt(L.updateAsk || 'Update the preset %s?', there), [['update', L.update || 'Update'], ['cancel', L.cancel || 'Cancel']]).then(function (v) {
            if (v === 'update') { savePresetNow(there); }
        });
    }
    function savePresetNow(name) {
        var pid = PID;
        if (!pid || !DATA) { return; }
        DATA.Client.Last_preset = name;
        GEN++;
        save().then(function (ok) {
            if (!ok || pid !== PID) { return; }
            return rpc(pid, ['squeezedsp.saveas', 'preset:' + name]).then(function () {
                delete UI.presetName.dataset.typed;
                UI.presetName.value = name;
                NEED.presets = true;
                NEED.settings = true;
                schedule(0);
            });
        }).catch(function (e) {
            var el = $('err');
            if (el) { el.textContent = e.message; }
        });
    }

    function deletePreset() {
        var p = selectedPreset(), pid = PID;
        if (!p || !pid) { return; }
        ask(fmt(L.delAsk || 'Delete the preset %s?', p.name), [['del', L.del || 'Delete', 'danger'], ['cancel', L.cancel || 'Cancel']]).then(function (v) {
            if (v === 'del' && pid === PID) { removePreset(p, pid); }
        });
    }
    function removePreset(p, pid) {
        rpc(pid, ['squeezedsp.deletepreset', 'preset:' + p.path]).then(function () {
            // the current preset deleted: the server forgets it, and so does the name box
            if (UI && UI.presetName && UI.presetName.value.trim() === p.name) { UI.presetName.value = ''; delete UI.presetName.dataset.typed; }
            NEED.presets = true;
            NEED.settings = true;
            schedule(0);
        }).catch(function (e) {
            var el = $('err');
            if (el) { el.textContent = e.message; }
        });
    }

    // ---------------------------------------------------------------- help on hover
    // the page's own help box (js/sqdsp_tip.js) on elements with data-tip (tip()): the browser's own title tooltip
    // never showed inside Material's frame

    // ---------------------------------------------------------------- start
    // Back: to LMS, and only when standalone. Inside Material its dialog has its own close, and the only way out of a
    // frame (window.top.location) would throw the whole app away.
    var back = $('back');
    var framed = inFrame();
    if (back) {
        if (framed) {
            back.parentNode.removeChild(back);
        } else {
            back.textContent = L.back || 'Back';
            // unsaved settings: asked first (leaveGuard)
            back.addEventListener('click', function () {
                leaveGuard(function () {
                    window.close();
                    setTimeout(function () { window.location.href = '/'; }, 80);
                });
            });
        }
    }

    // the wiki: Material's info icon at the top bar's right
    var wiki = $('wiki');
    if (wiki) {
        tip(wiki, L.wiki || 'Help');
        wiki.setAttribute('aria-label', L.wiki || 'Help');
        wiki.addEventListener('click', function () { window.open('https://github.com/Foxenfurter/SqueezeDSP/wiki', '_blank'); });
    }
    // any other way out with unsaved settings (Material's back arrow, a reload, the window closed): the browser's own
    // question. Material's close and Home remove the frame without asking.
    window.addEventListener('beforeunload', function (e) {
        if (!dirty() || LEAVING) { return; }
        e.preventDefault();
        e.returnValue = '';
    });
    window.addEventListener('resize', function () { drawGraphSoon(); fitRows(); });
    // a page the browser kept and shows again (Safari's back-forward cache) comes back as it was left, a button greyed
    // by a request it never heard back from included: reload it instead
    window.addEventListener('pageshow', function (e) { if (e.persisted) { window.location.reload(); } });

    window.SqdspTip.start();
    trackForMaterial();
    // the open tab's card down to the support links (js/sqdsp_width.js SqdspFill)
    if (window.SqdspFill) { window.SqdspFill.start(function () { return document.querySelector('.tabpane.on'); }); }
    build();
    poll();

    // for the test harness only: what the page holds
    window.__sqdsp = function () {
        return { pid: PID, players: PLAYERS, can: CAN, data: DATA, status: STATUS, presets: PRESETS, pending: PENDING, gen: GEN,
                 firs: FIRS, band: BAND };
    };
}());
