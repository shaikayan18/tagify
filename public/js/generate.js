/* ==========================================================================
   TAGIFY QR GENERATION PAGE CONTROLLER
   ========================================================================== */
(function () {
  'use strict';

  var PHONE_RE = /^\+?[\d\s\-]{7,20}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var generatedData = null;

  async function loadPreviewQR() {
    var holder = document.getElementById('prev-qr-holder');
    if (!holder) return;
    try {
      var res = await fetch('/api/demo/qr');
      if (!res.ok) throw new Error('Preview unavailable');
      holder.innerHTML = await res.text();
    } catch (e) {
      holder.innerHTML = '<img src="/images/tagify-logo.svg" alt="Tagify logo" style="padding:28px;"/>';
    }
  }

  function updateLivePreview() {
    var name = document.getElementById('name').value.trim();
    var vehicle = document.getElementById('vehicle_number').value.trim();
    var category = document.getElementById('category').value;
    var label = document.getElementById('label').value.trim();

    document.getElementById('count-name').textContent = document.getElementById('name').value.length + '/100';
    document.getElementById('prev-category').textContent = label || category;
    document.getElementById('prev-title').textContent = vehicle || label || name || 'Your Vehicle / Tag';
    document.getElementById('prev-owner').textContent = 'Owner: ' + (name || 'Your Name');
  }

  function setFieldError(id, show) {
    var input = document.getElementById(id);
    var err = document.getElementById('err-' + id);
    if (input) input.classList.toggle('invalid', show);
    if (err) err.classList.toggle('visible', show);
  }

  function validateForm() {
    var ok = true;
    var name = document.getElementById('name').value.trim();
    var phone1 = document.getElementById('phone1').value.trim();
    var phone2 = document.getElementById('phone2').value.trim();
    var phone3 = document.getElementById('phone3').value.trim();
    var email = document.getElementById('email').value.trim();

    var badName = name.length === 0;
    setFieldError('name', badName);
    if (badName) ok = false;

    var badP1 = !PHONE_RE.test(phone1);
    setFieldError('phone1', badP1);
    if (badP1) ok = false;

    var badP2 = phone2.length > 0 && !PHONE_RE.test(phone2);
    setFieldError('phone2', badP2);
    if (badP2) ok = false;

    var badP3 = phone3.length > 0 && !PHONE_RE.test(phone3);
    setFieldError('phone3', badP3);
    if (badP3) ok = false;

    var badEmail = email.length > 0 && !EMAIL_RE.test(email);
    setFieldError('email', badEmail);
    if (badEmail) ok = false;

    return ok;
  }

  function buildLabelValue() {
    var category = document.getElementById('category').value;
    var customLabel = document.getElementById('label').value.trim();
    if (!customLabel) return category;
    return customLabel;
  }

  function showSuccess(data, isLoggedIn) {
    document.getElementById('form-section').style.display = 'none';
    document.getElementById('result-section').style.display = 'block';

    document.getElementById('res-qr-img').src = data.qrCode;
    document.getElementById('public-url-input').value = data.publicUrl;
    document.getElementById('btn-open-public').href = data.publicUrl;
    document.getElementById('manage-url-input').value = data.manageUrl;
    document.getElementById('btn-open-manage').href = data.manageUrl;
    document.getElementById('res-recovery-code').value = data.recoveryCode;
    document.getElementById('btn-print-card').href = '/print?token=' + encodeURIComponent(data.token);

    if (isLoggedIn) {
      document.getElementById('guest-save-prompt').style.display = 'none';
      document.getElementById('user-done-actions').style.display = 'flex';
    } else {
      document.getElementById('guest-save-prompt').style.display = 'block';
      document.getElementById('user-done-actions').style.display = 'none';
      document.getElementById('btn-claim-register').href = '/register?claim=' + encodeURIComponent(data.manageToken);
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
    window.TagifyUI.toast('Branded QR tag created!', 'success');
  }

  function resetToForm() {
    document.getElementById('result-section').style.display = 'none';
    document.getElementById('form-section').style.display = 'grid';
    document.getElementById('register-form').reset();
    ['name', 'phone1', 'phone2', 'phone3', 'email'].forEach(function (id) { setFieldError(id, false); });
    updateLivePreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.addEventListener('DOMContentLoaded', async function () {
    loadPreviewQR();
    var user = await window.TagifyUI.syncNavAuth();
    var isLoggedIn = Boolean(user);

    if (user) {
      document.getElementById('auth-context-text').innerHTML =
        'Signed in as <strong>' + window.TagifyUI.escHtml(user.name || user.email) + '</strong> — new QR tags are linked automatically to your dashboard.';
    }

    ['name', 'vehicle_number', 'category', 'label'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('input', updateLivePreview);
      if (el) el.addEventListener('change', updateLivePreview);
    });
    ['name', 'phone1', 'phone2', 'phone3', 'email'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('blur', validateForm);
    });

    document.getElementById('clear-form-btn').addEventListener('click', resetToForm);
    document.getElementById('btn-reset').addEventListener('click', resetToForm);
    document.getElementById('btn-reset-auth').addEventListener('click', resetToForm);

    document.getElementById('copy-public-btn').addEventListener('click', function () {
      if (generatedData) window.TagifyUI.copyText(generatedData.publicUrl, 'Public QR URL');
    });
    document.getElementById('copy-manage-btn').addEventListener('click', function () {
      if (generatedData) window.TagifyUI.copyText(generatedData.manageUrl, 'Private management link');
    });
    document.getElementById('copy-code-btn').addEventListener('click', function () {
      if (generatedData) window.TagifyUI.copyText(generatedData.recoveryCode, 'Recovery code');
    });

    document.getElementById('btn-dl-png').addEventListener('click', function () {
      if (generatedData) window.location.href = '/api/manage/' + encodeURIComponent(generatedData.manageToken) + '/qr/png';
    });
    document.getElementById('btn-dl-highres').addEventListener('click', function () {
      if (generatedData) window.location.href = '/api/manage/' + encodeURIComponent(generatedData.manageToken) + '/qr/highres';
    });
    document.getElementById('btn-dl-svg').addEventListener('click', function () {
      if (generatedData) window.location.href = '/api/manage/' + encodeURIComponent(generatedData.manageToken) + '/qr/svg';
    });

    document.getElementById('register-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var alertBox = document.getElementById('form-error-alert');
      alertBox.classList.remove('show');
      if (!validateForm()) {
        alertBox.textContent = 'Please fix the highlighted fields before generating.';
        alertBox.classList.add('show');
        return;
      }

      var btn = document.getElementById('submit-btn');
      var prog = document.getElementById('gen-progress');
      var fill = document.getElementById('gen-progress-fill');
      btn.disabled = true;
      btn.innerHTML = '<span class="tg-spinner"></span> Generating Branded QR…';
      prog.style.display = 'block';
      fill.style.width = '45%';

      try {
        var payload = {
          name: document.getElementById('name').value.trim(),
          vehicle_number: document.getElementById('vehicle_number').value.trim() || undefined,
          label: buildLabelValue(),
          phone1: document.getElementById('phone1').value.trim(),
          phone2: document.getElementById('phone2').value.trim() || undefined,
          phone3: document.getElementById('phone3').value.trim() || undefined,
          email: document.getElementById('email').value.trim() || undefined,
          notify_on_scan: document.getElementById('notify_on_scan').checked
        };

        var headers = { 'Content-Type': 'application/json' };
        var token = window.TagifyUI.getToken();
        if (token) headers['Authorization'] = 'Bearer ' + token;

        fill.style.width = '75%';
        var res = await fetch('/api/register', {
          method: 'POST',
          headers: headers,
          credentials: 'include',
          body: JSON.stringify(payload)
        });
        var json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not generate QR code');

        fill.style.width = '100%';
        generatedData = json.data;
        showSuccess(generatedData, isLoggedIn);
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.add('show');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Generate Branded QR Code';
        setTimeout(function () { prog.style.display = 'none'; fill.style.width = '0%'; }, 300);
      }
    });

    updateLivePreview();
  });
})();
