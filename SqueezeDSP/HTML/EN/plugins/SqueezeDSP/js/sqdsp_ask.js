// Asks the user a question, in Material's own dialog where the page runs inside Material, else in the page's own box.
// The browser's confirm() is never used: where a browser doesn't show it, it answers Cancel at once.
//
// SqdspAsk.ask(text, choices, own): choices [[value, label, class], ...], the last one Cancel; returns a Promise of the
// chosen value. In Material: its window's confirm(text, yes, no, other), where Save = 1, Cancel = 0, the third button =
// 2 and a two-button yes = true. Escape or a tap beside it closes it with no answer, which counts as Cancel. Elsewhere:
// own(text, choices), the page's own box.
//
// SqdspAsk.track(isDirty, saveBody): makes Material's close, Home and back ask its own "Some settings were changed"
// while changes wait for a Save (note() keeps that in step). Material's Save there submits forms.settingsForm and
// removes the frame 100 ms later, so a form by that name sends saveBody() as a request that outlives the page (fetch
// keepalive). Outside Material: nothing.
var SqdspAsk = (function () {
    function material() {
        try {
            var p = window.parent;
            if (!p || p === window || !window.frameElement || window.frameElement.id !== 'embeddedIframe') return null;
            if (!p.bus || typeof p.confirm !== 'function' || p.confirm.length < 2) return null;
            return p;
        } catch (e) { return null; }
    }
    function dialogs(p) {
        try { return p.document.querySelectorAll('.v-dialog--active').length; } catch (e) { return 0; }
    }
    function ask(text, choices, own) {
        var p = material();
        if (!p || choices.length < 2 || choices.length > 3) return own(text, choices);
        var last = choices[choices.length - 1][0];
        return new Promise(function (resolve) {
            var over = false, before = dialogs(p), seen = false, watch = 0;
            function done(v) {
                if (over) return;
                over = true;
                clearInterval(watch);
                resolve(v);
            }
            var q;
            try {
                q = choices.length === 3 ? p.confirm(text, choices[0][1], choices[2][1], choices[1][1])
                                         : p.confirm(text, choices[0][1], choices[1][1]);
            } catch (e) { q = null; }
            if (!q || typeof q.then !== 'function') { over = true; own(text, choices).then(resolve); return; }
            q.then(function (r) {
                done(r === 1 || r === true ? choices[0][0] : (r === 2 && choices.length === 3 ? choices[1][0] : last));
            });
            // closed unanswered: Cancel (a button's answer arrives as the dialog closes, so wait a moment for it)
            watch = setInterval(function () {
                if (over) { clearInterval(watch); return; }
                if (dialogs(p) > before) { seen = true; return; }
                if (seen) { clearInterval(watch); setTimeout(function () { done(last); }, 300); }
            }, 100);
        });
    }
    function track(isDirty, saveBody) {
        var p = material();
        if (!p) return function () {};
        var f = document.createElement('form');
        f.name = 'settingsForm';
        f.style.display = 'none';
        f.submit = function () {
            var b = saveBody();
            if (!b) return;
            try {
                fetch('/jsonrpc.js', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: b });
            } catch (e) {}
        };
        (document.body || document.documentElement).appendChild(f);
        return function note() {
            try { if (p.iframeInfo) p.iframeInfo.settingModified = !!isDirty(); } catch (e) {}
        };
    }
    // SqdspAsk.guardPlayer(isDirty, leave): makes Material's player switch (its title bar menu) ask first while changes
    // wait for a Save. Material reloads the frame at the other player without asking, and an app's web view never shows
    // the browser's own question, so changes were lost. leave(go) asks the page's question; go() runs Material's
    // switch. The wrapper is made in Material's window, finds this page through a hook it keeps, and Material's own
    // method is put back when this page goes (pagehide). Anything not found: Material's switch as it is.
    // A switch must not count as a new page in Material's back list (back took two presses), so the new address is
    // loaded with Material's own replace (navigate(url, true)), and the old src is put back first, in the same turn.
    function guardPlayer(isDirty, leave) {
        var p = material();
        if (!p) return;
        try {
            var el = p.document.getElementById('iframe-page'), vm = el && el.__vue__;
            if (!vm || typeof vm.setPlayer !== 'function' || typeof p.eval !== 'function') return;
            var orig = vm.setPlayer.sqdspOrig || vm.setPlayer;
            var hook = { dirty: isDirty, leave: leave, win: window };
            var wrap = p.eval('(function (orig, hook) { var go = function (self, args) { var player = args[0], was = self.src,'
                + ' swap = !!(player && player.id !== self.playerId && typeof self.navigate === "function"), r = orig.apply(self, args), to = self.src;'
                + ' if (swap) { try { self.src = was; self.navigate(to, true); } catch (e) { self.src = to; } } return r; };'
                + ' var f = function (player) { var self = this, args = arguments, ask = false;'
                + ' try { ask = !!(player && player.id !== self.playerId && hook.win && !hook.win.closed && hook.win.document && hook.dirty()); } catch (e) { ask = false; }'
                + ' if (!ask) { return go(self, args); }'
                + ' try { self.choiceMenu = { show: false, x: self.choiceMenu ? self.choiceMenu.x : 0 }; } catch (e) {}'
                + ' try { hook.leave(function () { go(self, args); }); } catch (e) { return go(self, args); } };'
                + ' f.sqdspOrig = orig; return f; })')(orig, hook);
            vm.setPlayer = wrap;
            window.addEventListener('pagehide', function () {
                hook.win = null;
                try { if (vm.setPlayer === wrap) vm.setPlayer = orig; } catch (e) {}
            });
        } catch (e) {}
    }
    // SqdspAsk.placePlayerMenu(): opens Material's player menu below its bars. Material places it 10px from the
    // window's top, which on a phone is under the status bar, hiding the first player. As the title is pressed, the
    // menu is moved down by as much as the bars are, its list scrolling in the space left. Anything not found:
    // Material's own.
    function placePlayerMenu() {
        var p = material();
        if (!p) return;
        function place(e) {
            try {
                if (!e.target || !e.target.closest || !e.target.closest('#iframe-toolbar .v-toolbar__title')) return;
                var d = p.document, bar = d.querySelector('#iframe-toolbar .v-toolbar__content');
                var el = d.getElementById('iframe-page'), vm = el && el.__vue__;
                var menu = vm && vm.$children.filter(function (c) { return c.positionY === 10 && c.$refs && c.$refs.content; })[0];
                if (!bar || !menu) return;
                var down = Math.max(0, Math.round(bar.getBoundingClientRect().top)), st = menu.$refs.content.style;
                st.marginTop = down ? down + 'px' : '';
                st.maxHeight = down ? 'calc(100vh - ' + (down + 24) + 'px)' : '';
            } catch (err) {}
        }
        try {
            p.document.addEventListener('click', place, true);
            window.addEventListener('pagehide', function () {
                try { p.document.removeEventListener('click', place, true); } catch (e) {}
            });
            // (a page the browser kept and shows again)
            window.addEventListener('pageshow', function (e) {
                if (e.persisted) { try { p.document.addEventListener('click', place, true); } catch (err) {} }
            });
        } catch (e) {}
    }
    return { ask: ask, track: track, guardPlayer: guardPlayer, placePlayerMenu: placePlayerMenu };
})();
