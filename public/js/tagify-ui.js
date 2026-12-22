/* ==========================================================================
   TAGIFY SHARED UI UTILITIES (CSP-compliant, zero inline handlers)
   ========================================================================== */
(function (window) {
  'use strict';

  function escHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function getStoredToken() {
    var t = localStorage.getItem('customer_token') || sessionStorage.getItem('customer_token');
    if (!t || t === 'null' || t === 'undefined') return null;
    return t;
  }

  function setStoredToken(token, remember) {
    localStorage.removeItem('customer_token');
    sessionStorage.removeItem('customer_token');
    if (!token) return;
    if (remember === false) {
      sessionStorage.setItem('customer_token', token);
    } else {
      localStorage.setItem('customer_token', token);
    }
  }

  function clearStoredToken() {
    localStorage.removeItem('customer_token');
    sessionStorage.removeItem('customer_token');
  }

  function getToastContainer() {
    var c = document.getElementById('tg-toast-container');
    if (!c) {
      c = document.createElement('div');
      c.id = 'tg-toast-container';
      c.className = 'tg-toast-container';
      c.setAttribute('aria-live', 'polite');
      document.body.appendChild(c);
    }
    return c;
  }

  function toast(message, type) {
    var container = getToastContainer();
    var el = document.createElement('div');
    el.className = 'tg-toast ' + (type || 'info');
    el.setAttribute('role', 'status');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 200ms ease';
      setTimeout(function () { el.remove(); }, 220);
    }, 3600);
  }

  function copyText(text, label) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast((label || 'Copied') + ' to clipboard', 'success');
      }).catch(function () {
        fallbackCopy(text, label);
      });
    } else {
      fallbackCopy(text, label);
    }
  }

  function fallbackCopy(text, label) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast((label || 'Copied') + ' to clipboard', 'success'); }
    catch (e) { toast('Copy failed — please select manually', 'error'); }
    ta.remove();
  }

  function openModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
    var firstInput = el.querySelector('input:not([type="hidden"]), select, textarea, button');
    if (firstInput) setTimeout(function () { firstInput.focus(); }, 40);
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
  }

  function initModals() {
    document.addEventListener('click', function (e) {
      var closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.getAttribute('data-close-modal'));
        return;
      }
      var openBtn = e.target.closest('[data-open-modal]');
      if (openBtn) {
        openModal(openBtn.getAttribute('data-open-modal'));
        return;
      }
      if (e.target.classList && e.target.classList.contains('tg-modal-backdrop')) {
        closeModal(e.target.id);
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.tg-modal-backdrop.open').forEach(function (m) {
          closeModal(m.id);
        });
      }
    });
  }

  function initNavbar() {
    var nav = document.querySelector('.tg-nav');
    var toggle = document.getElementById('tg-mobile-toggle');
    var drawer = document.getElementById('tg-mobile-drawer');

    if (nav) {
      window.addEventListener('scroll', function () {
        nav.classList.toggle('scrolled', window.scrollY > 8);
      }, { passive: true });
    }

    if (toggle && drawer) {
      toggle.addEventListener('click', function () {
        var isOpen = drawer.classList.toggle('open');
        toggle.setAttribute('aria-expanded', String(isOpen));
      });
      drawer.querySelectorAll('a').forEach(function (a) {
        a.addEventListener('click', function () {
          drawer.classList.remove('open');
          toggle.setAttribute('aria-expanded', 'false');
        });
      });
    }
  }

  function initReveal() {
    var els = document.querySelectorAll('.tg-reveal');
    if (!els.length) return;
    if (!('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('visible'); });
      return;
    }
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    els.forEach(function (el) { obs.observe(el); });
  }

  function normalizeIndianPhone(raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    while (digits.length > 10 && digits.indexOf('91') === 0) {
      digits = digits.slice(2);
    }
    if (digits.length > 10 && digits.charAt(0) === '0') {
      digits = digits.slice(1);
    }
    return digits.slice(0, 10);
  }

  function isValidIndianMobile(raw) {
    return /^[6-9]\d{9}$/.test(normalizeIndianPhone(raw));
  }

  function formatIndianPhoneE164(raw) {
    var d = normalizeIndianPhone(raw);
    return d ? '+91' + d : '';
  }

  function initIndianPhoneInputs() {
    document.querySelectorAll('[data-indian-phone="true"]').forEach(function (input) {
      if (input.dataset.phoneBound) return;
      input.dataset.phoneBound = '1';
      input.addEventListener('input', function () {
        var clean = normalizeIndianPhone(input.value);
        if (input.value !== clean) input.value = clean;
        var grp = input.closest('.tg-phone-group');
        if (grp) grp.classList.remove('invalid');
      });
    });
  }

  async function syncNavAuth() {
    var token = getStoredToken();
    var headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    try {
      var res = await fetch('/api/auth/me', { headers: headers, credentials: 'include' });
      if (!res.ok) {
        if (token) clearStoredToken();
        document.querySelectorAll('[data-auth="guest"]').forEach(function (el) { el.style.display = ''; });
        document.querySelectorAll('[data-auth="user"]').forEach(function (el) { el.style.display = 'none'; });
        return null;
      }
      var json = await res.json();
      document.querySelectorAll('[data-auth="guest"]').forEach(function (el) { el.style.display = 'none'; });
      document.querySelectorAll('[data-auth="user"]').forEach(function (el) { el.style.display = ''; });
      return json.data;
    } catch (e) {
      document.querySelectorAll('[data-auth="guest"]').forEach(function (el) { el.style.display = ''; });
      document.querySelectorAll('[data-auth="user"]').forEach(function (el) { el.style.display = 'none'; });
      return null;
    }
  }

  function fmtDate(d) {
    if (!d) return '—';
    return new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function fmtTime(d) {
    if (!d) return '—';
    return new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  window.TagifyUI = {
    escHtml: escHtml,
    getToken: getStoredToken,
    setToken: setStoredToken,
    clearToken: clearStoredToken,
    toast: toast,
    copyText: copyText,
    openModal: openModal,
    closeModal: closeModal,
    initModals: initModals,
    initNavbar: initNavbar,
    initReveal: initReveal,
    syncNavAuth: syncNavAuth,
    normalizeIndianPhone: normalizeIndianPhone,
    isValidIndianMobile: isValidIndianMobile,
    formatIndianPhoneE164: formatIndianPhoneE164,
    fmtDate: fmtDate,
    fmtTime: fmtTime
  };

  document.addEventListener('DOMContentLoaded', function () {
    initNavbar();
    initModals();
    initReveal();
    initIndianPhoneInputs();
  });
})(window);
