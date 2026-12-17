/* main.js — راه‌اندازی اولیه‌ی ابزار */
(function () {
  'use strict';
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { window.MikroTikUI.init(); });
  } else {
    window.MikroTikUI.init();
  }
})();
