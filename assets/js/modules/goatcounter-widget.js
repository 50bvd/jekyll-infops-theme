/**
 * modules/goatcounter-widget.js — "Visitors / month" stat (GoatCounter).
 * Refreshes the number written at build time (_plugins/goatcounter_stats.rb)
 * from GoatCounter's public visitor counter: whole site, last 30 days, cached
 * for up to 4 hours by GoatCounter. When it cannot be read (setting off,
 * blocker…) the build-time number stays.
 */
'use strict';
(function() {
  var el   = document.getElementById('stat-visitors');
  var code = el && el.getAttribute('data-goatcounter');
  if (!code || !/^[a-z0-9-]+$/i.test(code) || !window.fetch) return;

  fetch('https://' + code + '.goatcounter.com/counter/TOTAL.json?start=month')
    .then(function(r) {
      if (r.status === 403) throw new Error('enable "Allow adding visitor counts on your website" in the GoatCounter settings');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function(d) {
      var digits = String(d.count).replace(/\D/g, ''), n = parseInt(digits, 10);
      if (!digits) return;
      el.textContent = n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
    })
    .catch(function(e) { console.info('[infops] GoatCounter: ' + e.message); });
})();
