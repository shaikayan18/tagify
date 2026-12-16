/* ==========================================================================
   TAGIFY LANDING PAGE INTERACTIONS
   ========================================================================== */
(function () {
  'use strict';

  var DEMO_PROFILES = {
    vehicle: {
      img: '/images/demo-vehicle.jpg',
      alt: 'Vehicle with Tagify QR sticker on windshield',
      badge: 'Vehicle Selected',
      placement: 'Windshield Sticker',
      verifiedBadge: 'Vehicle',
      cat: 'Vehicle Information (Sample Demo)',
      title: 'MH 02 CD 1234 (Demo)',
      owner: 'Alex Morgan (Demo)',
      detail: 'White Sedan \u00B7 Windshield Tag',
      hasBackup: true
    },
    helmet: {
      img: '/images/demo-helmet.jpg',
      alt: 'Motorcycle helmet with Tagify QR sticker',
      badge: 'Helmet Selected',
      placement: 'Helmet Rear Sticker',
      verifiedBadge: 'Helmet',
      cat: 'Helmet Owner Information (Sample Demo)',
      title: 'KA 05 MN 8821 (Demo)',
      owner: 'Priya Nair (Demo)',
      detail: 'Full-Face Touring Helmet \u00B7 Rider Emergency Tag',
      hasBackup: true
    },
    luggage: {
      img: '/images/demo-luggage.jpg',
      alt: 'Travel luggage with Tagify QR sticker',
      badge: 'Luggage Selected',
      placement: 'Suitcase Tag',
      verifiedBadge: 'Luggage',
      cat: 'Luggage Identification (Sample Demo)',
      title: 'BAG-TAG-042 (Demo)',
      owner: 'Daniel Brooks (Demo)',
      detail: 'Hard-Shell Carry-On \u00B7 Travel Recovery Tag',
      hasBackup: true
    }
  };

  var currentDemoKey = 'vehicle';
  var scanTimer = null;

  async function loadDemoQR() {
    var holder = document.getElementById('demo-qr-holder');
    if (!holder) return;
    try {
      var res = await fetch('/api/demo/qr');
      if (!res.ok) throw new Error('QR unavailable');
      holder.innerHTML = await res.text();
    } catch (e) {
      holder.innerHTML = '<img src="/images/new-logo.png" alt="Tagify QR preview" style="padding:14px;max-width:100%;max-height:100%;object-fit:contain;"/>';
    }
  }

  function applyDemoProfile(key) {
    currentDemoKey = DEMO_PROFILES[key] ? key : 'vehicle';
    var data = DEMO_PROFILES[currentDemoKey];

    var imgEl = document.getElementById('demo-cat-img');
    if (imgEl) {
      imgEl.src = data.img;
      imgEl.alt = data.alt;
    }
    var badgeEl = document.getElementById('demo-card-badge');
    if (badgeEl) badgeEl.textContent = data.badge;
    var placeEl = document.getElementById('demo-placement-label');
    if (placeEl) placeEl.textContent = data.placement;

    var vBadgeEl = document.getElementById('demo-verified-cat-badge');
    if (vBadgeEl) vBadgeEl.textContent = data.verifiedBadge;
    var catEl = document.getElementById('demo-profile-cat');
    if (catEl) catEl.textContent = data.cat;
    var titleEl = document.getElementById('demo-profile-title');
    if (titleEl) titleEl.textContent = data.title;
    var ownerEl = document.getElementById('demo-profile-owner');
    if (ownerEl) ownerEl.textContent = data.owner;
    var detailEl = document.getElementById('demo-profile-detail');
    if (detailEl) detailEl.textContent = data.detail;

    var backupBtn = document.getElementById('demo-backup-btn');
    if (backupBtn) backupBtn.hidden = !data.hasBackup;
  }

  function setDemoStep(stepName) {
    var steps = {
      select: document.getElementById('demo-step-select'),
      scanning: document.getElementById('demo-step-scanning'),
      verified: document.getElementById('demo-step-verified')
    };
    Object.keys(steps).forEach(function (name) {
      if (steps[name]) steps[name].hidden = name !== stepName;
    });
  }

  function initDemoSwitcher() {
    var tabs = document.querySelectorAll('.demo-tab');
    var scanBtn = document.getElementById('demo-scan-btn');
    var backBtn = document.getElementById('demo-back-btn');
    var tryAnotherBtn = document.getElementById('demo-try-another-btn');
    var scanningSub = document.getElementById('demo-scanning-sub');

    applyDemoProfile('vehicle');
    setDemoStep('select');

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        tabs.forEach(function (t) {
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('active');
        tab.setAttribute('aria-selected', 'true');
        applyDemoProfile(tab.getAttribute('data-demo'));
      });
    });

    if (scanBtn) {
      scanBtn.addEventListener('click', function () {
        if (scanTimer) clearTimeout(scanTimer);
        var data = DEMO_PROFILES[currentDemoKey] || DEMO_PROFILES.vehicle;
        if (scanningSub) {
          scanningSub.textContent = 'Verifying active ' + data.verifiedBadge.toLowerCase() + ' emergency profile';
        }
        setDemoStep('scanning');

        scanTimer = setTimeout(function () {
          setDemoStep('verified');
          window.TagifyUI.toast('Profile Verified (' + data.verifiedBadge + ' Demo)', 'success');
        }, 950);
      });
    }

    function resetToCategories() {
      if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = null;
      }
      setDemoStep('select');
    }

    if (backBtn) backBtn.addEventListener('click', resetToCategories);
    if (tryAnotherBtn) tryAnotherBtn.addEventListener('click', resetToCategories);

    document.querySelectorAll('[data-demo-call]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var label = btn.getAttribute('data-demo-call');
        var owner = document.getElementById('demo-profile-owner').textContent;
        document.getElementById('demo-call-body').textContent =
          'Sample Demo Interaction: Clicking "' + label + '" for ' + owner + ' illustrates how a real active Tagify QR resolves via /api/call/:token/:index without displaying personal phone numbers publicly. No real call or masked dialer session is triggered in this demonstration.';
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

  function initContactForm() {
    var form = document.getElementById('contact-form');
    var alertBox = document.getElementById('contact-alert');
    var btn = document.getElementById('contact-submit');
    var msgEl = document.getElementById('c-message');
    var countEl = document.getElementById('c-msg-count');
    if (!form) return;

    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    function setErr(id, show) {
      var input = document.getElementById(id);
      var err = document.getElementById('err-' + id);
      if (input) input.classList.toggle('invalid', show);
      if (err) err.classList.toggle('visible', show);
    }

    function validateContact() {
      var ok = true;
      var name = document.getElementById('c-name').value.trim();
      var email = document.getElementById('c-email').value.trim();
      var subject = document.getElementById('c-subject').value.trim();
      var message = msgEl.value.trim();

      var badName = name.length < 2;
      setErr('c-name', badName);
      if (badName) ok = false;

      var badEmail = !EMAIL_RE.test(email);
      setErr('c-email', badEmail);
      if (badEmail) ok = false;

      var badSubj = subject.length < 3;
      setErr('c-subject', badSubj);
      if (badSubj) ok = false;

      var categoryEl = document.getElementById('c-category');
      var category = categoryEl ? categoryEl.value.trim() : '';
      var badCat = !category;
      setErr('c-category', badCat);
      if (badCat) ok = false;

      var badMsg = message.length < 10;
      setErr('c-message', badMsg);
      if (badMsg) ok = false;

      return ok;
    }

    if (msgEl && countEl) {
      msgEl.addEventListener('input', function () {
        countEl.textContent = msgEl.value.length + '/2000';
      });
    }

    ['c-name', 'c-email', 'c-subject', 'c-category', 'c-message'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('blur', validateContact);
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      alertBox.className = 'tg-alert';
      alertBox.textContent = '';

      if (!validateContact()) {
        alertBox.className = 'tg-alert tg-alert-error show';
        alertBox.textContent = 'Please fix the highlighted fields before sending.';
        return;
      }

      var categoryEl = document.getElementById('c-category');
      var payload = {
        name: document.getElementById('c-name').value.trim(),
        email: document.getElementById('c-email').value.trim(),
        subject: document.getElementById('c-subject').value.trim(),
        category: categoryEl ? categoryEl.value.trim() : 'General Question',
        message: msgEl.value.trim(),
        website: document.getElementById('c-website').value
      };

      btn.disabled = true;
      btn.innerHTML = '<span class="tg-spinner"></span> Sending Message…';
      try {
        var res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not send your message. Please try again.');

        alertBox.className = 'tg-alert tg-alert-success show';
        alertBox.textContent = (json.data && json.data.message) || 'Thank you for contacting Tagify! Your message has been sent successfully.';
        form.reset();
        if (countEl) countEl.textContent = '0/2000';
        ['c-name', 'c-email', 'c-subject', 'c-category', 'c-message'].forEach(function (id) { setErr(id, false); });
        window.TagifyUI.toast('Message sent successfully', 'success');
      } catch (err) {
        alertBox.className = 'tg-alert tg-alert-error show';
        alertBox.textContent = err.message;
        window.TagifyUI.toast('Message could not be sent', 'error');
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
    initContactForm();
  });
})();
