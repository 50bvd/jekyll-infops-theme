/**
 * modules/toc.js — table of contents: floating panel and current section.
 * The lists are built with the site (_plugins/toc.rb).
 */
'use strict';
(function() {
  var panel = document.querySelector('.floating-toc');
  var btn   = panel && panel.querySelector('.toc-toggle');

  function setOpen(open) {
    panel.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
  }
  if (btn) {
    btn.addEventListener('click', function() { setOpen(!panel.classList.contains('open')); });
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && panel.classList.contains('open')) { setOpen(false); btn.focus(); }
    });
    // Close once a section is picked: the panel covers the text on small screens
    panel.addEventListener('click', function(e) { if (e.target.closest('a')) setOpen(false); });
  }

  var links = Array.from(document.querySelectorAll('.toc-content a, .floating-toc-content a'));
  if (!links.length || !('IntersectionObserver' in window)) return;
  var observer = new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (!entry.isIntersecting) return;
      links.forEach(function(l) { l.classList.toggle('active', decodeURIComponent(l.hash.slice(1)) === entry.target.id); });
    });
  }, { rootMargin: '0px 0px -70% 0px' });
  document.querySelectorAll('.post-body h2, .post-body h3, .post-body h4').forEach(function(h) { observer.observe(h); });
})();
