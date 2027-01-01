// Keeps the page the same width whether it scrolls or not. In Material's frame a change that made the page taller or
// shorter than the frame added or removed a 10px scrollbar, and every row moved sideways. Neither scrollbar-gutter nor
// overflow-y: scroll keeps that room in Material's frame, so the scrollbar is measured and the page is always that much
// narrower (--sqdsp-sb). A scrollbar that floats over the page measures 0. Measured at load and whenever a stylesheet
// is added (Material adds its own after the load). A touch screen holds back nothing: its scrollbar floats, though
// Material's scrollbar style made the measure say 10px.
(function () {
    var root = document.documentElement;
    function measure() {
        var touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        var x = document.createElement('div');
        x.style.cssText = 'position:absolute;top:-9999px;left:0;width:100px;height:50px;overflow-y:scroll;visibility:hidden';
        (document.body || root).appendChild(x);
        var sb = touch ? 0 : Math.max(0, x.offsetWidth - x.clientWidth);
        x.remove();
        if (root.style.getPropertyValue('--sqdsp-sb') !== sb + 'px') root.style.setProperty('--sqdsp-sb', sb + 'px');
    }
    measure();
    window.addEventListener('load', function () { measure(); setTimeout(measure, 600); });
    if (window.matchMedia) {
        var mq = window.matchMedia('(pointer: coarse)');
        if (mq.addEventListener) mq.addEventListener('change', measure); else if (mq.addListener) mq.addListener(measure);
    }
    if (window.MutationObserver) {
        new MutationObserver(measure).observe(document.head || root, { childList: true });
    }
}());

// Makes the open tab's card reach down to 12px above the pinned links (or the window's foot), growing past it with its
// content (its min-height). SqdspFill.start(get): get() returns the card shown. Fitted again on a resize, a tab change
// (SqdspFill.fit()) and whenever the page's height changes.
var SqdspFill = (function () {
    var get = null, last = null;
    function fit() {
        if (!get) return;
        var el = get();
        if (last && last !== el) last.style.minHeight = '';
        last = el;
        if (!el) return;
        var foot = document.querySelector('.support');
        var fr = foot && foot.getBoundingClientRect();
        var floor = (fr && fr.height && getComputedStyle(foot).position === 'fixed') ? fr.top : window.innerHeight;
        var want = Math.floor(floor - 12 - el.getBoundingClientRect().top);
        var now = parseFloat(el.style.minHeight) || 0;
        if (want > 0 && Math.abs(want - now) > 1) el.style.minHeight = want + 'px';
        else if (want <= 0 && now) el.style.minHeight = '';
    }
    function start(g) {
        get = g;
        window.addEventListener('resize', fit);
        window.addEventListener('load', fit);
        if (window.ResizeObserver) { var t = 0; new ResizeObserver(function () { cancelAnimationFrame(t); t = requestAnimationFrame(fit); }).observe(document.body); }
        fit();
    }
    return { start: start, fit: fit };
})();

// Shows there are more tabs off the edge: SqdspMore.wrap(bar) puts the tab row in a box (.tabwrap) that fades and
// shows an arrow at an end it runs past (classes tabmore l / r; the box more-l / more-r), until scrolled there. The
// arrow moves the row most of a screen. Returns the box.
var SqdspMore = (function () {
    function wrap(bar) {
        var box = document.createElement('div');
        box.className = 'tabwrap';
        bar.parentNode && bar.parentNode.insertBefore(box, bar);
        box.appendChild(bar);
        ['l', 'r'].forEach(function (side) {
            var a = box.appendChild(document.createElement('button'));
            a.className = 'tabmore ' + side;
            a.type = 'button';
            a.tabIndex = -1;
            a.setAttribute('aria-hidden', 'true');
            a.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="'
                + (side === 'l' ? 'M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z' : 'M8.59 16.59 10 18l6-6-6-6-1.41 1.41L13.17 12z') + '"/></svg>';
            // scroll to a place inside the row, never past its ends (WebKit's smooth scroll by an amount ran into the
            // bounce past the start and stayed there)
            a.addEventListener('click', function () {
                var by = Math.max(80, bar.clientWidth * 0.7) * (side === 'l' ? -1 : 1);
                var to = Math.max(0, Math.min(bar.scrollWidth - bar.clientWidth, bar.scrollLeft + by));
                if (bar.scroll) bar.scroll({ left: to, behavior: 'smooth' }); else bar.scrollLeft = to;
            });
        });
        function mark() {
            var over = bar.scrollWidth - bar.clientWidth;
            box.classList.toggle('more-l', over > 1 && bar.scrollLeft > 1);
            box.classList.toggle('more-r', over > 1 && bar.scrollLeft < over - 1);
        }
        bar.addEventListener('scroll', mark, { passive: true });
        window.addEventListener('resize', mark);
        setTimeout(mark, 0);
        return box;
    }
    // scrolls a tab into view in its row
    function inView(el) {
        var row = el && el.parentNode;
        if (!row || row.scrollWidth <= row.clientWidth) return;
        var r = el.getBoundingClientRect(), pr = row.getBoundingClientRect();
        var to = row.scrollLeft + (r.left - pr.left) - (row.clientWidth - r.width) / 2;
        row.scrollLeft = Math.max(0, Math.min(row.scrollWidth - row.clientWidth, to));
    }
    return { wrap: wrap, inView: inView };
})();

// Keeps the box being typed in visible. In Material's frame on a phone the keyboard covers the frame's lower part and
// nothing scrolls the page. When a text or number box takes focus, and again as the keyboard settles, the frame's
// visible part is worked out from the top window's visualViewport; a box outside it is brought to a third of the way
// down. Room is added under the page's end while the box has focus (so a box near the end can go up), and removed when
// it loses it. A box already visible is left alone (a desktop).
var SqdspType = (function () {
    var KIND = /^(text|search|number|email|url|tel|password)$/;
    var box = null, room = false, timers = [];
    function typing(el) {
        return !!el && ((el.tagName === 'INPUT' && KIND.test(el.type)) || el.tagName === 'TEXTAREA') && !el.readOnly && !el.disabled;
    }
    // the visible part of this window, in its own coordinates: [top, bottom]
    function visible() {
        var top = 0, bottom = window.innerHeight, w = window, y = 0, vv = null;
        try {
            while (w !== w.parent && w.frameElement) { y += w.frameElement.getBoundingClientRect().top; w = w.parent; }
            vv = w.visualViewport;
        } catch (e) { y = 0; vv = window.visualViewport; }
        if (vv) { top = Math.max(top, vv.offsetTop - y); bottom = Math.min(bottom, vv.offsetTop + vv.height - y); }
        return [top, bottom];
    }
    function reveal() {
        if (!box || document.activeElement !== box) return;
        var v = visible(), r = box.getBoundingClientRect();
        if (v[1] - v[0] < 40) return;
        if (r.top >= v[0] + 8 && r.bottom <= v[1] - 8) return;
        var under = Math.max(0, window.innerHeight - v[1]) + Math.ceil(window.innerHeight / 3);
        document.documentElement.style.paddingBottom = under + 'px';
        room = true;
        window.scrollBy(0, r.top - (v[0] + (v[1] - v[0]) / 3));
    }
    function later() {
        timers.forEach(clearTimeout);
        timers = [80, 350, 700].map(function (ms) { return setTimeout(reveal, ms); });
    }
    function start() {
        document.addEventListener('focusin', function (e) {
            if (!typing(e.target)) return;
            box = e.target;
            later();
        });
        document.addEventListener('focusout', function (e) {
            if (e.target !== box) return;
            setTimeout(function () {
                if (typing(document.activeElement)) return;
                box = null;
                if (room) { document.documentElement.style.paddingBottom = ''; room = false; }
            }, 300);
        });
        var vv = null;
        try { var w = window; while (w !== w.parent && w.frameElement) w = w.parent; vv = w.visualViewport; } catch (e) { vv = window.visualViewport; }
        if (vv) vv.addEventListener('resize', function () { if (box) later(); });
    }
    start();
    return { reveal: reveal };
})();
