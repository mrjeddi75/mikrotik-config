/* main.js — راه‌اندازی اولیه‌ی ابزار */
(function () {
  'use strict';
  function boot() {
    window.MikroTikUI.init();
    if (window.MikroTikVpnWizard) window.MikroTikVpnWizard.init();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
