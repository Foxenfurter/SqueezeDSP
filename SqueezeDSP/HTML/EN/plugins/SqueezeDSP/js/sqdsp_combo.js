// The preset name box: a text box over a native select of the presets' names, so it looks like the page's other lists.
// Typing goes in the box; the select's arrow opens the system's own list (a phone's picker), and a pick puts that name
// in the box. Load, Delete and Save act on the name in the box.
//
// SqdspCombo.attach(input, opts): opts.names() gives the names to list; opts.label names the list; opts.onPick(name).
// Returns { refresh }: reads the names again, marks the box's name, and greys the list while there are none.
//
// The box covers all but the select's arrow. The select's own text lies under the box (the box's background inside its
// 1px edge); a transparent text would hide the arrow, which is drawn in the text's colour. A pick doesn't focus the box,
// so a phone's keyboard stays down.
var SqdspCombo = (function () {
    var CSS = '.sqdsp-combo{position:relative;display:inline-flex;align-items:center;max-width:100%;box-sizing:border-box}'
        + '.sqdsp-combo>.sqdsp-combo-sel{position:absolute;left:0;top:0;width:100%;height:100%;margin:0;box-sizing:border-box}'
        + '.sqdsp-combo>input{position:relative;z-index:1;flex:0 0 auto!important;min-width:0;box-sizing:border-box;width:calc(100% - 34px)!important;'
        + 'padding-right:8px!important;border-color:transparent!important;border-right-width:0!important;background-clip:padding-box!important}';
    var started = false;
    function start() {
        if (started) return;
        started = true;
        var st = document.createElement('style');
        st.textContent = CSS;
        (document.head || document.documentElement).appendChild(st);
    }
    function attach(input, opts) {
        start();
        opts = opts || {};
        var wrap = document.createElement('span');
        wrap.className = 'sqdsp-combo';
        input.parentNode.insertBefore(wrap, input);
        wrap.appendChild(input);
        // a plain text box to assistive tech (its own label is the page's): the list is the native select, a combobox
        // of its own; ARIA's combobox role would need a listbox popup the box controls, which there isn't
        input.setAttribute('autocomplete', 'off');
        var sel = document.createElement('select');
        sel.className = 'sqdsp-combo-sel';
        sel.tabIndex = -1;
        sel.setAttribute('aria-label', opts.label || 'Presets');
        wrap.insertBefore(sel, input);
        function fill() {
            var names = (typeof opts.names === 'function' ? opts.names() : []) || [], cur = input.value.trim();
            // rebuild the options only when the names change: the page re-reads the settings every few seconds, and a
            // rebuild closes an open list
            var sig = JSON.stringify(names);
            if (sel.sqdspNames !== sig) {
                sel.sqdspNames = sig;
                sel.textContent = '';
                var none = sel.appendChild(document.createElement('option'));
                none.value = '';
                none.disabled = none.hidden = true;
                names.forEach(function (n) { var o = sel.appendChild(document.createElement('option')); o.value = o.textContent = n; });
            }
            sel.value = names.indexOf(cur) >= 0 ? cur : '';
            sel.disabled = !names.length;
        }
        // not the mousedown Firefox sends from the picked option: refilling then would undo the pick
        ['mousedown', 'touchstart', 'focus'].forEach(function (ev) {
            sel.addEventListener(ev, function (e) { if (e.target === sel) fill(); }, { passive: true });
        });
        input.addEventListener('input', function () { if (document.activeElement !== sel) fill(); });
        sel.addEventListener('change', function () {
            var name = sel.value;
            if (!name) return;
            input.value = name;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            if (typeof opts.onPick === 'function') opts.onPick(name);
        });
        input.addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowDown' || !sel.showPicker) return;
            fill();
            if (sel.disabled) return;
            e.preventDefault();
            try { sel.showPicker(); } catch (x) { sel.focus(); }
        });
        fill();
        return { refresh: fill };
    }
    return { attach: attach };
})();
