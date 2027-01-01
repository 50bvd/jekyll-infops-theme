/**
 * modules/code-blocks.js — copy button of the code blocks.
 * The blocks are built with the site (_plugins/code_blocks.rb).
 */
'use strict';
document.addEventListener('click', function(e) {
  var btn  = e.target.closest && e.target.closest('.copy-btn');
  var code = btn && btn.closest('.code-block-wrapper').querySelector('code');
  if (!code) return;
  function show(label, ok) {
    btn.textContent = label; btn.classList.toggle('copied', ok);
    setTimeout(function() { btn.textContent = 'copy'; btn.classList.remove('copied'); }, 2000);
  }
  // copyText(): modules/notifications.js
  copyText(code.textContent).then(function() { show('copied!', true); }, function() { show('failed', false); });
});
