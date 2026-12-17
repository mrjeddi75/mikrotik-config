/*
 * storage.js — ذخیره/بازیابی پروژه فقط در مرورگر
 * localStorage + فایل JSON محلی — بدون هیچ حساب کاربری یا سرور.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikStorage = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PREFIX = 'mikrotik-config:';
  var hasLS = (function () {
    // برخی محیط‌ها (iframeهای ماسک‌دار) با پرتاب خطا دسترسی به localStorage را مسدود می‌کنند
    try { return typeof localStorage !== 'undefined' && localStorage !== null; } catch (e) { return false; }
  })();

  function saveSettings(settings) {
    if (!hasLS) return false;
    try {
      localStorage.setItem(PREFIX + 'settings', JSON.stringify(settings));
      return true;
    } catch (e) { return false; }
  }

  function loadSettings() {
    if (!hasLS) return null;
    try {
      return JSON.parse(localStorage.getItem(PREFIX + 'settings') || 'null');
    } catch (e) { return null; }
  }

  /** ذخیره‌ی خودکار وضعیت فعلی (برای از دست نرفتن فرم) */
  function autosave(cfg) {
    if (!hasLS) return false;
    try {
      localStorage.setItem(PREFIX + 'autosave', JSON.stringify({ savedAt: new Date().toISOString(), cfg: cfg }));
      return true;
    } catch (e) { return false; }
  }

  function loadAutosave() {
    if (!hasLS) return null;
    try {
      var d = JSON.parse(localStorage.getItem(PREFIX + 'autosave') || 'null');
      return d && d.cfg ? d : null;
    } catch (e) { return null; }
  }

  function clearAutosave() {
    if (!hasLS) return;
    try { localStorage.removeItem(PREFIX + 'autosave'); } catch (e) { /* ignore */ }
  }

  /** ذخیره‌ی پروژه‌ی نام‌دار */
  function saveProject(name, cfg) {
    if (!hasLS) return false;
    var key = PREFIX + 'project:' + name;
    try {
      localStorage.setItem(key, JSON.stringify({ name: name, savedAt: new Date().toISOString(), cfg: cfg }));
      var index = listProjects();
      if (index.indexOf(name) === -1) {
        index.push(name);
        localStorage.setItem(PREFIX + 'projects', JSON.stringify(index));
      }
      return true;
    } catch (e) { return false; }
  }

  function listProjects() {
    if (!hasLS) return [];
    try {
      return JSON.parse(localStorage.getItem(PREFIX + 'projects') || '[]');
    } catch (e) { return []; }
  }

  function loadProject(name) {
    if (!hasLS) return null;
    try {
      var d = JSON.parse(localStorage.getItem(PREFIX + 'project:' + name) || 'null');
      return d && d.cfg ? d : null;
    } catch (e) { return null; }
  }

  function deleteProject(name) {
    if (!hasLS) return;
    try {
      localStorage.removeItem(PREFIX + 'project:' + name);
      var index = listProjects().filter(function (n) { return n !== name; });
      localStorage.setItem(PREFIX + 'projects', JSON.stringify(index));
    } catch (e) { /* ignore */ }
  }

  /** دانلود فایل JSON محلی */
  function exportJSON(cfg, filename) {
    if (typeof document === 'undefined') return false;
    var data = {
      app: 'mikrotik-config',
      schema: 1,
      exportedAt: new Date().toISOString(),
      cfg: cfg,
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, filename || 'mikrotik-project.json');
    return true;
  }

  /** خواندن فایل JSON محلی — Promise<cfg> */
  function importJSON(file) {
    return new Promise(function (resolve, reject) {
      if (typeof FileReader === 'undefined') {
        reject(new Error('مرورگر از FileReader پشتیبانی نمی‌کند.'));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var data = JSON.parse(reader.result);
          var cfg = data && data.cfg ? data.cfg : data;
          if (!cfg || typeof cfg !== 'object' || !cfg.scenario) {
            reject(new Error('ساختار فایل JSON معتبر نیست.'));
            return;
          }
          resolve(cfg);
        } catch (e) {
          reject(new Error('فایل JSON خوانده نشد: ' + e.message));
        }
      };
      reader.onerror = function () { reject(new Error('خطا در خواندن فایل.')); };
      reader.readAsText(file, 'utf-8');
    });
  }

  /** دانلود متن (برای فایل .rsc) */
  function downloadText(text, filename, mime) {
    if (typeof document === 'undefined') return false;
    var blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
    downloadBlob(blob, filename);
    return true;
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  return {
    saveSettings: saveSettings,
    loadSettings: loadSettings,
    autosave: autosave,
    loadAutosave: loadAutosave,
    clearAutosave: clearAutosave,
    saveProject: saveProject,
    listProjects: listProjects,
    loadProject: loadProject,
    deleteProject: deleteProject,
    exportJSON: exportJSON,
    importJSON: importJSON,
    downloadText: downloadText,
    downloadBlob: downloadBlob,
  };
});
