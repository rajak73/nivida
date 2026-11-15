// Progressive enhancement only: every page works without JavaScript.
(function () {
  'use strict';
  document.addEventListener('submit', function (e) {
    var f = e.target;
    var msg = f.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) { e.preventDefault(); return; }
    var file = f.querySelector('input[type=file]');
    if (file && file.files && file.files[0] && file.files[0].size > 20 * 1024 * 1024) {
      e.preventDefault();
      window.alert('This file is larger than 20 MB. Please upload a smaller file.');
      return;
    }
    if (f.getAttribute('enctype') === 'multipart/form-data') {
      var b = f.querySelector('button[type=submit]');
      if (b) {
        b.setAttribute('data-label', b.textContent);
        b.disabled = true;
        // Reading a bid PDF takes a few seconds; say so, so nobody taps twice.
        b.textContent = /\/bids\//.test(f.getAttribute('action') || '') ? 'Uploading and reading…' : 'Uploading…';
      }
    }
  }, true);
  // Coming back with the browser's Back button can restore the page as it was: re-enable upload buttons.
  window.addEventListener('pageshow', function () {
    var busy = document.querySelectorAll('button[data-label][disabled]');
    for (var i = 0; i < busy.length; i++) { busy[i].disabled = false; busy[i].textContent = busy[i].getAttribute('data-label'); }
  });
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-copy],[data-print],.nav-toggle') : null;
    if (!t) return;
    if (t.hasAttribute('data-print')) { window.print(); return; }
    if (t.classList.contains('nav-toggle')) {
      var nav = document.getElementById('mainnav');
      var open = nav.classList.toggle('open');
      t.setAttribute('aria-expanded', open ? 'true' : 'false');
      return;
    }
    var text = t.getAttribute('data-copy');
    var done = function () {
      var old = t.textContent;
      t.textContent = t.getAttribute('data-copied') || 'Copied';
      setTimeout(function () { t.textContent = old; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { window.prompt('Copy this:', text); });
    else window.prompt('Copy this:', text);
  });
  // Escape closes the phone menu.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var nav = document.getElementById('mainnav');
    var btn = document.querySelector('.nav-toggle');
    if (nav && btn && nav.classList.contains('open')) { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
  });
})();
