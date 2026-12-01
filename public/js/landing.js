/* ==========================================================================
   TAGIFY LANDING PAGE INTERACTIONS
   ========================================================================== */
(function () {
  'use strict';

  var DEMO_PROFILES = {
    vehicle: {
      badge: 'Vehicle Sticker',
      cat: 'Front Windshield',
      title: 'MH 02 CD 1234',
      owner: 'Alex Morgan'
    },
    helmet: {
      badge: 'Helmet Tag',
      cat: 'Motorcycle Helmet',
      title: 'KA 05 MN 8821',
      owner: 'Priya Nair'
    },
    luggage: {
      badge: 'Luggage Tag',
      cat: 'Travel Backpack',
      title: 'Cabin Carry-On',
      owner: 'Daniel Brooks'
    }
  };

  async function loadDemoQR() {
    var holder = document.getElementById('demo-qr-holder');
    if (!holder) return;
    try {
      var res = await fetch('/api/demo/qr');
      if (!res.ok) throw new Error('QR unavailable');
      var svgText = await res.text();
      holder.innerHTML = svgText;
    } catch (e) {
      holder.innerHTML = '<img src="/images/tagify-logo.svg" alt="Tagify QR preview" style="padding:18px;"/>';
    }
  }

  function initDemoSwitcher() {
    var pills = document.querySelectorAll('.demo-pill');
    var frame = document.getElementById('demo-qr-frame');
    var scanBtn = document.getElementById('demo-scan-btn');

    pills.forEach(function (pill) {
      pill.addEventListener('click', function () {
        pills.forEach(function (p) { p.classList.remove('active'); });
        pill.classList.add('active');
        var data = DEMO_PROFILES[pill.getAttribute('data-demo')] || DEMO_PROFILES.vehicle;
        document.getElementById('demo-card-badge').textContent = data.badge;
        document.getElementById('demo-profile-cat').textContent = data.cat;
        document.getElementById('demo-profile-title').textContent = data.title;
        document.getElementById('demo-profile-owner').textContent = data.owner;
      });
    });

    if (scanBtn && frame) {
      scanBtn.addEventListener('click', function () {
        frame.classList.add('scanning');
        scanBtn.disabled = true;
        scanBtn.textContent = 'Scanning…';
        setTimeout(function () {
          frame.classList.remove('scanning');
          scanBtn.disabled = false;
          scanBtn.textContent = 'Simulate Scan';
          window.TagifyUI.toast('Emergency profile loaded in mobile preview', 'success');
        }, 1250);
      });
    }

    document.querySelectorAll('[data-demo-call]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var label = btn.getAttribute('data-demo-call');
        var owner = document.getElementById('demo-profile-owner').textContent;
        document.getElementById('demo-call-body').textContent =
          'In a live Tagify scan, tapping "' + label + '" sends a request to /api/call/:token/:index, which verifies the tag is active and redirects straight to the phone dialer for ' + owner + ' without exposing the phone number in public HTML or JSON.';
        window.TagifyUI.openModal('demo-call-modal');
      });
    });
  }

  function initScrollSpy() {
    var links = document.querySelectorAll('#nav-scroll-links .tg-nav-link');
    if (!links.length || !('IntersectionObserver' in window)) return;

    var sections = Array.from(links).map(function (l) {
      return document.getElementById(l.getAttribute('data-section'));
    }).filter(Boolean);

    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          var id = entry.target.id;
          links.forEach(function (l) {
            l.classList.toggle('active', l.getAttribute('data-section') === id);
          });
        }
      });
    }, { rootMargin: '-35% 0px -55% 0px' });

    sections.forEach(function (s) { obs.observe(s); });
  }

  function initFaq() {
    document.querySelectorAll('.faq-trigger').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var item = btn.closest('.faq-item');
        var isOpen = item.classList.toggle('open');
        btn.setAttribute('aria-expanded', String(isOpen));
      });
    });
  }

  function initSupportForm() {
    var form = document.getElementById('support-form');
    var alertBox = document.getElementById('support-alert');
    var btn = document.getElementById('sup-submit');
    if (!form) return;

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      alertBox.className = 'tg-alert';
      alertBox.textContent = '';

      var payload = {
        name: document.getElementById('sup-name').value.trim(),
        email: document.getElementById('sup-email').value.trim(),
        subject: document.getElementById('sup-subject').value.trim(),
        message: document.getElementById('sup-message').value.trim()
      };

      btn.disabled = true;
      btn.textContent = 'Sending…';
      try {
        var res = await fetch('/api/support', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not send message');
        alertBox.className = 'tg-alert tg-alert-success show';
        alertBox.textContent = json.data.message || 'Thank you! Your inquiry has been received.';
        form.reset();
        window.TagifyUI.toast('Support message sent', 'success');
      } catch (err) {
        alertBox.className = 'tg-alert tg-alert-error show';
        alertBox.textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Message';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    window.TagifyUI.syncNavAuth();
    loadDemoQR();
    initDemoSwitcher();
    initScrollSpy();
    initFaq();
    initSupportForm();
  });
})();
