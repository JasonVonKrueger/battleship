'use strict';

// Service workers need https (or localhost), so this is skipped when opened from disk.
if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js');
}
