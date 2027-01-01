// Hover help: shows a moment after a mouse rests on an element that has some, under it (above it near the window's
// foot), inside the window, over everything. Gone when the pointer leaves, a button is pressed, the page scrolls or the
// window loses focus. Never on touch: a tap's mouse events are ignored, and nothing shows where the screen has no
// hover.
//
// SqdspTip.set(el, text, delay): el's help, a string or a function read when shown; empty removes it; delay in ms
// (default 200). SqdspTip.start() once; refresh() after a redraw.
var SqdspTip = (function () {
    var T = { box: null, el: null, quiet: null, x: -1, y: -1, timer: null, touchAt: 0, started: false };
    // its own look, held with !important over any other style on the page
    var CSS = '.sqdsp-tipbox{position:fixed!important;z-index:2147483000!important;display:none;left:0;top:0;'
        + 'max-width:min(340px,calc(100vw - 16px))!important;width:auto!important;height:auto!important;margin:0!important;'
        + 'box-sizing:border-box!important;padding:6px 10px!important;border:0!important;border-radius:4px!important;'
        + 'background:rgba(97,97,97,0.95)!important;color:#fff!important;'
        + 'font:400 13px/1.4 Roboto,"Segoe UI",Helvetica,Arial,sans-serif!important;letter-spacing:normal!important;'
        + 'text-align:left!important;text-transform:none!important;text-shadow:none!important;'
        + 'white-space:pre-line!important;overflow-wrap:anywhere;pointer-events:none!important;box-shadow:0 2px 6px rgba(0,0,0,0.35)!important}'
        + '.sqdsp-tipbox.on{display:block}';
    function hoverable() {
        return !(window.matchMedia && window.matchMedia('(hover: none)').matches);
    }
    function textOf(el) {
        if (!el) return '';
        if (typeof el.sqdspTip === 'function') { try { return String(el.sqdspTip() || ''); } catch (e) { return ''; } }
        if (el.dataset && el.dataset.tip) return el.dataset.tip;
        return '';
    }
    // elements with help: set by set()
    var SEL = '[data-tip], .sqdsp-hastip';
    function target(node, x, y) {
        if (!node || node.nodeType !== 1) return null;
        var el = node.closest(SEL);
        if (el) return el;
        // a greyed button takes no pointer, so its help is found among the children under the pointer
        var kids = node.querySelectorAll(SEL);
        for (var i = 0; i < kids.length; i++) {
            var r = kids[i].getBoundingClientRect();
            if (r.width && x >= r.left && x < r.right && y >= r.top && y < r.bottom) return kids[i];
        }
        return null;
    }
    function hide() {
        clearTimeout(T.timer);
        T.el = null;
        if (T.box) T.box.classList.remove('on');
    }
    function show(el) {
        var text = textOf(el);
        if (!text) { hide(); return; }
        var b = T.box, m = 8;
        T.el = el;
        b.textContent = text;
        b.classList.add('on');
        var r = el.getBoundingClientRect(), w = b.offsetWidth, h = b.offsetHeight;
        var top = r.bottom + 6;
        if (top + h > window.innerHeight - m) top = Math.max(m, r.top - h - 6);
        b.style.left = Math.max(m, Math.min(r.left, window.innerWidth - w - m)) + 'px';
        b.style.top = top + 'px';
    }
    function at(node, x, y) {
        T.x = x; T.y = y;
        var el = target(node, x, y);
        if (el !== T.quiet) T.quiet = null;
        if (el && el === T.quiet) return;
        if (el === T.el) return;
        hide();
        if (!el) return;
        T.el = el;
        var delay = Number(el.dataset && el.dataset.tipDelay) || 200;
        T.timer = setTimeout(function () { if (T.el === el && el.isConnected) show(el); }, delay);
    }
    function fromMouse(e) {
        // a tap makes mouse events too: ignore those, and anything where the screen has no hover
        if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return false;
        if (Date.now() - T.touchAt < 1500) return false;
        return hoverable();
    }
    function start() {
        if (T.started) return;
        T.started = true;
        var st = document.createElement('style');
        st.textContent = CSS;
        (document.head || document.documentElement).appendChild(st);
        T.box = document.createElement('div');
        T.box.className = 'sqdsp-tipbox';
        T.box.setAttribute('role', 'tooltip');
        document.body.appendChild(T.box);
        document.addEventListener('touchstart', function () { T.touchAt = Date.now(); hide(); }, { capture: true, passive: true });
        document.addEventListener('mouseover', function (e) { if (fromMouse(e)) at(e.target, e.clientX, e.clientY); });
        document.addEventListener('mousemove', function (e) { if (fromMouse(e)) at(e.target, e.clientX, e.clientY); });
        // pointer left the window
        document.addEventListener('mouseout', function (e) { if (!e.relatedTarget) { T.x = -1; T.quiet = null; hide(); } });
        // a press hides it until the pointer leaves that element
        document.addEventListener('mousedown', function (e) { T.quiet = target(e.target, e.clientX, e.clientY); hide(); }, true);
        window.addEventListener('scroll', hide, true);
        window.addEventListener('blur', hide);
    }
    // after a redraw: the element under the pointer, or its help, may have changed, so look again
    function refresh() {
        if (!T.box || T.x < 0) return;
        var on = T.box.classList.contains('on');
        var el = target(document.elementFromPoint(T.x, T.y), T.x, T.y);
        if (!el || el === T.quiet) { hide(); return; }
        if (on) { show(el); return; }
        if (el !== T.el) at(el, T.x, T.y);
    }
    function set(el, text, delay) {
        if (!el) return;
        el.sqdspTip = null;
        if (typeof text === 'function') {
            el.sqdspTip = text;
            el.classList.add('sqdsp-hastip');
            delete el.dataset.tip;
        } else if (text) {
            el.dataset.tip = String(text).replace(/<br\s*\/?>/gi, '\n');
            el.classList.remove('sqdsp-hastip');
        } else {
            delete el.dataset.tip;
            el.classList.remove('sqdsp-hastip');
        }
        if (delay) el.dataset.tipDelay = String(delay); else delete el.dataset.tipDelay;
    }
    return { set: set, start: start, refresh: refresh };
})();
