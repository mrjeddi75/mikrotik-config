/*
 * multiwan.js — مدل داده و اعتبارسنجی مستقل Multi-WAN / Failover
 * این مرحله فقط طرح را اعتبارسنجی می‌کند؛ هنوز هیچ دستور Failover تولید نمی‌شود.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.MikroTikMultiWan = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_WANS = 4;
  var IFACE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,30}$/;
  var USER_RE = /^[A-Za-z0-9._@+-]{1,64}$/;

  function isIPv4(value) {
    if (typeof value !== 'string' || !/^\d{1,3}(\.\d{1,3}){3}$/.test(value.trim())) return false;
    var parts = value.trim().split('.');
    return parts.every(function (part) {
      return !(part.length > 1 && part.charAt(0) === '0') && Number(part) >= 0 && Number(part) <= 255;
    });
  }

  function ipNumber(value) {
    if (!isIPv4(value)) return null;
    return value.split('.').reduce(function (n, part) { return n * 256 + Number(part); }, 0);
  }

  function parseCidr(value) {
    var match = String(value || '').trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!match || !isIPv4(match[1])) return null;
    var prefix = Number(match[2]), ip = ipNumber(match[1]);
    if (prefix < 1 || prefix > 32) return null;
    var size = Math.pow(2, 32 - prefix);
    var network = Math.floor(ip / size) * size;
    return { ip: ip, prefix: prefix, network: network, broadcast: network + size - 1 };
  }

  function defaultPlan() {
    return {
      enabled: false,
      mode: 'failover',
      healthCheck: { method: 'ping', interval: '10s', timeout: '1s' },
      connections: [
        { id: 'wan1', interface: '', name: 'wan1', type: 'dhcp', priority: 1, checkTarget: '1.1.1.1', usePeerDns: true, ip: '', gateway: '', pppoeUser: '', pppoeService: '' },
        { id: 'wan2', interface: '', name: 'wan2', type: 'dhcp', priority: 2, checkTarget: '8.8.8.8', usePeerDns: true, ip: '', gateway: '', pppoeUser: '', pppoeService: '' }
      ]
    };
  }

  function validate(plan, routerosVersion) {
    var p = plan && typeof plan === 'object' ? plan : {};
    var issues = [];
    function error(field, message) { issues.push({ level: 'error', field: field, message: message }); }
    function warning(field, message) { issues.push({ level: 'warning', field: field, message: message }); }

    if (p.enabled !== true) return issues;
    if (routerosVersion !== '6' && routerosVersion !== '7') {
      error('multiWan.routerosVersion', 'نسخه RouterOS باید ۶ یا ۷ باشد.');
    }
    if (p.mode !== 'failover') error('multiWan.mode', 'در این مرحله فقط حالت Failover پشتیبانی می‌شود؛ Load Balancing خارج از محدوده است.');

    var list = Array.isArray(p.connections) ? p.connections : [];
    if (list.length < 2) error('multiWan.connections', 'برای Failover دست‌کم دو اتصال اینترنت لازم است.');
    if (list.length > MAX_WANS) error('multiWan.connections', 'در این نسخه حداکثر چهار اتصال WAN قابل تعریف است.');

    var ids = {}, interfaces = {}, names = {}, targets = {}, priorities = {};
    list.forEach(function (wan, index) {
      var row = 'multiWan.connections.' + index;
      if (!wan || typeof wan !== 'object') {
        error(row, 'ساختار اتصال WAN نامعتبر است.');
        return;
      }
      var id = String(wan.id || '').trim();
      var iface = String(wan.interface || '').trim();
      var name = String(wan.name || '').trim();
      if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,15}$/.test(id)) error(row + '.id', 'شناسه WAN باید با حرف شروع شود و فقط شامل حروف، عدد، خط تیره یا زیرخط باشد.');
      else if (ids[id]) error(row + '.id', 'شناسه اتصال WAN تکراری است: ' + id);
      ids[id] = true;
      if (!iface) error(row + '.interface', 'برای هر WAN یک اینترفیس فیزیکی از پروفایل سخت‌افزار انتخاب کنید.');
      else if (!IFACE_RE.test(iface)) error(row + '.interface', 'نام اینترفیس فیزیکی نامعتبر است.');
      else if (interfaces[iface]) error(row + '.interface', 'یک اینترفیس فیزیکی نمی‌تواند برای دو WAN استفاده شود: ' + iface);
      interfaces[iface] = true;
      if (!IFACE_RE.test(name)) error(row + '.name', 'نام منطقی WAN نامعتبر است.');
      else if (names[name]) error(row + '.name', 'نام منطقی WAN تکراری است: ' + name);
      names[name] = true;

      if (['dhcp', 'static', 'pppoe'].indexOf(wan.type) === -1) error(row + '.type', 'نوع اتصال باید DHCP، Static یا PPPoE باشد.');
      var priority = Number(wan.priority);
      if (!Number.isInteger(priority) || priority < 1 || priority > MAX_WANS) error(row + '.priority', 'اولویت WAN باید عدد صحیح بین ۱ تا ۴ باشد.');
      else if (priorities[priority]) error(row + '.priority', 'اولویت اتصال WAN تکراری است: ' + priority);
      priorities[priority] = true;

      var target = String(wan.checkTarget || '').trim();
      if (!isIPv4(target) || ipNumber(target) === 0 || ipNumber(target) >= 3758096384) {
        error(row + '.checkTarget', 'آدرس مقصد بررسی سلامت باید یک IPv4 معتبر و Unicast باشد.');
      } else if (targets[target]) {
        error(row + '.checkTarget', 'برای هر WAN یک مقصد بررسی سلامت یکتا تعیین کنید.');
      }
      targets[target] = true;

      if (wan.type === 'static') {
        var cidr = parseCidr(wan.ip);
        if (!cidr) error(row + '.ip', 'IP ثابت باید همراه Prefix معتبر باشد؛ نمونه: 203.0.113.2/24.');
        else if (cidr.prefix <= 30 && (cidr.ip === cidr.network || cidr.ip === cidr.broadcast)) error(row + '.ip', 'آدرس IP ثابت نباید آدرس Network یا Broadcast زیرشبکه باشد.');
        if (!isIPv4(String(wan.gateway || ''))) error(row + '.gateway', 'Gateway اتصال Static باید IPv4 معتبر باشد.');
        else if (cidr) {
          var gw = ipNumber(String(wan.gateway));
          if (gw === cidr.ip || gw < cidr.network || gw > cidr.broadcast || (cidr.prefix <= 30 && (gw === cidr.network || gw === cidr.broadcast))) {
            error(row + '.gateway', 'Gateway باید آدرسی قابل استفاده و متفاوت از IP روتر در همان زیرشبکه باشد.');
          }
        }
      }
      if (wan.type === 'pppoe' && !USER_RE.test(String(wan.pppoeUser || ''))) {
        error(row + '.pppoeUser', 'نام کاربری PPPoE خالی یا نامعتبر است؛ رمز عبور در این ابزار دریافت نمی‌شود.');
      }
      if (wan.type !== 'static' && (wan.ip || wan.gateway)) warning(row, 'فیلدهای IP ثابت و Gateway برای این نوع اتصال استفاده نمی‌شوند.');
      if (wan.type !== 'pppoe' && (wan.pppoeUser || wan.pppoeService)) warning(row, 'فیلدهای PPPoE برای این نوع اتصال استفاده نمی‌شوند.');
      if (wan.usePeerDns !== undefined && typeof wan.usePeerDns !== 'boolean') error(row + '.usePeerDns', 'گزینه دریافت DNS باید روشن یا خاموش باشد.');
    });

    for (var n = 1; n <= list.length && n <= MAX_WANS; n++) {
      if (!priorities[n]) error('multiWan.connections', 'ترتیب اولویت‌ها باید پیوسته و از ۱ شروع شود؛ اولویت ' + n + ' وجود ندارد.');
    }

    var health = p.healthCheck || {};
    if (health.method !== 'ping') error('multiWan.healthCheck.method', 'در این مرحله بررسی سلامت فقط با Ping پشتیبانی می‌شود.');
    function durationMs(value) {
      var match = String(value || '').match(/^([1-9]\d*)(ms|s)$/);
      if (!match) return null;
      return Number(match[1]) * (match[2] === 's' ? 1000 : 1);
    }
    var intervalMs = durationMs(health.interval);
    var timeoutMs = durationMs(health.timeout);
    if (intervalMs === null || intervalMs < 100 || intervalMs > 600000) error('multiWan.healthCheck.interval', 'فاصله بررسی باید بین 100ms تا 10m باشد؛ نمونه: 10s.');
    if (timeoutMs === null || timeoutMs < 1 || timeoutMs > 1000) error('multiWan.healthCheck.timeout', 'مهلت پاسخ باید بین 1ms تا 1s باشد؛ نمونه: 500ms یا 1s.');
    warning('multiWan.healthCheck', 'تشخیص قطعی با Ping به پاسخ‌گویی مقصدهای بررسی وابسته است؛ پیش از استفاده عملی باید مقصدهای قابل‌دسترسی اپراتور آزمایش شوند.');
    if (routerosVersion === '7') warning('multiWan.healthCheck.global', 'تنظیم interval/timeout در RouterOS v7 سراسری است و زمان بررسی سایر Routeهای دارای check-gateway=ping را نیز تغییر می‌دهد.');
    warning('multiWan.runtime', 'Failover به‌صورت مسیر‌یابی بازگشتی تولید می‌شود؛ پیش از استفاده واقعی، مسیرهای هر WAN و پاسخ‌گویی مقصدهای Ping را در CHR یا محیط آزمایشی بررسی کنید.');
    if (routerosVersion === '6') warning('multiWan.healthCheck.compatibility', 'RouterOS v6 زمان‌بندی Ping مسیر را با مقادیر داخلی خود مدیریت می‌کند؛ interval و timeout سفارشی فقط در v7 اعمال می‌شوند.');
    return issues;
  }

  return { MAX_WANS: MAX_WANS, defaultPlan: defaultPlan, validate: validate, isIPv4: isIPv4, parseCidr: parseCidr };
});
