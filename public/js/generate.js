/* ==========================================================================
   TAGIFY QR GENERATION PAGE CONTROLLER
   ========================================================================== */
(function () {
  'use strict';

  var PHONE_RE = /^\+?[\d\s\-]{7,20}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var generatedData = null;
  var isAuthenticated = false;
  var verificationToken = null;
  var verifiedEmail = null;
  var isSubmitting = false;
  var otpCooldownTimer = null;

  async function loadPreviewQR() {
    var holder = document.getElementById('prev-qr-holder');
    if (!holder) return;
    try {
      var res = await fetch('/api/demo/qr');
      if (!res.ok) throw new Error('Preview unavailable');
      holder.innerHTML = await res.text();
    } catch (e) {
      holder.innerHTML = '<img src="/images/new-logo.png" alt="Tagify logo" style="padding:20px;max-width:100%;max-height:100%;object-fit:contain;"/>';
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
    if (input) {
      input.classList.toggle('invalid', show);
      var grp = input.closest('.tg-phone-group');
      if (grp) grp.classList.toggle('invalid', show);
    }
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

    var badP1 = !window.TagifyUI.isValidIndianMobile(phone1);
    setFieldError('phone1', badP1);
    if (badP1) ok = false;

    var badP2 = phone2.length > 0 && !window.TagifyUI.isValidIndianMobile(phone2);
    setFieldError('phone2', badP2);
    if (badP2) ok = false;

    var badP3 = phone3.length > 0 && !window.TagifyUI.isValidIndianMobile(phone3);
    setFieldError('phone3', badP3);
    if (badP3) ok = false;

    var badEmail = isAuthenticated
      ? (email.length > 0 && !EMAIL_RE.test(email))
      : !EMAIL_RE.test(email);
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
    document.getElementById('manage-url-input').value = data.manageUrl;
    document.getElementById('btn-open-manage').href = data.manageUrl;
    document.getElementById('btn-print-card').href = '/print?token=' + encodeURIComponent(data.token);

    var orderBtn = document.getElementById('btn-order-stickers');
    if (orderBtn && data.token) {
      orderBtn.href = '/order?qr=' + encodeURIComponent(data.token);
    }

    var recoveryCard = document.getElementById('guest-recovery-card');
    var goDashBtn = document.getElementById('btn-go-dash');
    if (isLoggedIn) {
      if (recoveryCard) recoveryCard.style.display = 'none';
      if (goDashBtn) goDashBtn.style.display = 'inline-flex';
    } else {
      if (recoveryCard) recoveryCard.style.display = 'block';
      if (goDashBtn) goDashBtn.style.display = 'none';
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
    window.TagifyUI.toast('Branded QR tag created!', 'success');
  }

  function resetToForm() {
    document.getElementById('result-section').style.display = 'none';
    document.getElementById('form-section').style.display = 'grid';
    document.getElementById('register-form').reset();
    verificationToken = null;
    verifiedEmail = null;
    var otpBox = document.getElementById('guest-otp-box');
    var verifiedBanner = document.getElementById('email-verified-banner');
    var otpInput = document.getElementById('otp-input');
    if (otpBox) otpBox.style.display = 'none';
    if (verifiedBanner) verifiedBanner.style.display = 'none';
    if (otpInput) otpInput.value = '';
    ['name', 'phone1', 'phone2', 'phone3', 'email'].forEach(function (id) { setFieldError(id, false); });
    updateLivePreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.addEventListener('DOMContentLoaded', async function () {
    loadPreviewQR();
    var user = await window.TagifyUI.syncNavAuth();
    var isLoggedIn = Boolean(user);
    isAuthenticated = isLoggedIn;

    var sendOtpBtn = document.getElementById('btn-send-otp');
    var otpBox = document.getElementById('guest-otp-box');
    var otpInput = document.getElementById('otp-input');
    var verifyOtpBtn = document.getElementById('btn-verify-otp');
    var otpStatusMsg = document.getElementById('otp-status-msg');
    var verifiedBanner = document.getElementById('email-verified-banner');
    var limitAlert = document.getElementById('guest-limit-alert');
    var registeredAlert = document.getElementById('registered-email-alert');
    var emailInput = document.getElementById('email');

    if (user) {
      document.getElementById('auth-context-text').innerHTML =
        'Signed in as <strong>' + window.TagifyUI.escHtml(user.name || user.email) + '</strong> — unlimited QR generation linked directly to your dashboard.';
      if (sendOtpBtn) sendOtpBtn.style.display = 'none';
      if (otpBox) otpBox.style.display = 'none';
      document.getElementById('email-req-star').style.display = 'none';
      document.getElementById('email-req-badge').textContent = 'Optional (Account Linked)';
      if (user.email && emailInput && !emailInput.value) emailInput.value = user.email;
    }

    if (emailInput) {
      emailInput.addEventListener('input', function () {
        if (verifiedEmail && emailInput.value.trim().toLowerCase() !== verifiedEmail) {
          verificationToken = null;
          verifiedEmail = null;
          if (verifiedBanner) verifiedBanner.style.display = 'none';
        }
        if (limitAlert) limitAlert.style.display = 'none';
        if (registeredAlert) registeredAlert.style.display = 'none';
      });
    }

    function startOtpCooldown(seconds) {
      if (!sendOtpBtn) return;
      if (otpCooldownTimer) clearInterval(otpCooldownTimer);
      var remaining = seconds;
      sendOtpBtn.disabled = true;
      sendOtpBtn.textContent = 'Resend OTP (' + remaining + 's)';
      otpCooldownTimer = setInterval(function () {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(otpCooldownTimer);
          otpCooldownTimer = null;
          sendOtpBtn.disabled = false;
          sendOtpBtn.textContent = 'Resend OTP';
        } else {
          sendOtpBtn.textContent = 'Resend OTP (' + remaining + 's)';
        }
      }, 1000);
    }

    async function requestGuestOtp(emailVal) {
      var res = await fetch('/api/guest/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailVal })
      });
      var json = await res.json();
      if (!res.ok) {
        if (json.code === 'EMAIL_ALREADY_REGISTERED' || (json.error && json.error.indexOf('already registered') !== -1)) {
          var modalMsg = document.getElementById('registered-modal-msg');
          if (modalMsg) modalMsg.textContent = 'This email is already registered. Please log in to continue.';
          var loginBtn = document.getElementById('registered-modal-login-btn');
          if (loginBtn) {
            loginBtn.href = '/login?redirect=' + encodeURIComponent('/generate') + '&email=' + encodeURIComponent(emailVal);
          }
          window.TagifyUI.openModal('registered-modal');
          return { alreadyRegistered: true };
        }
        throw new Error(json.error || 'Could not send verification code');
      }
      otpBox.style.display = 'block';
      otpInput.value = '';
      otpStatusMsg.style.color = '#93C5FD';
      otpStatusMsg.textContent = '6-digit OTP sent to ' + emailVal + ' (valid for 5 minutes). Check your Inbox or Spam folder.';
      otpBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      otpInput.focus();
      startOtpCooldown(60);
      window.TagifyUI.toast('OTP sent to your email', 'success');
      return { sent: true };
    }

    if (sendOtpBtn) {
      sendOtpBtn.addEventListener('click', async function () {
        var emailVal = emailInput.value.trim();
        if (!EMAIL_RE.test(emailVal)) {
          setFieldError('email', true);
          window.TagifyUI.toast('Please enter a valid email address first.', 'error');
          return;
        }
        setFieldError('email', false);
        sendOtpBtn.disabled = true;
        sendOtpBtn.textContent = 'Sending OTP…';
        try {
          var res = await requestGuestOtp(emailVal);
          if (res && res.alreadyRegistered) {
            sendOtpBtn.disabled = false;
            sendOtpBtn.textContent = 'Send OTP';
          }
        } catch (err) {
          otpBox.style.display = 'block';
          otpStatusMsg.style.color = '#FCA5A5';
          otpStatusMsg.textContent = err.message;
          window.TagifyUI.toast(err.message, 'error');
          sendOtpBtn.disabled = false;
          sendOtpBtn.textContent = 'Send OTP';
        }
      });
    }

    if (verifyOtpBtn) {
      verifyOtpBtn.addEventListener('click', async function () {
        var emailVal = emailInput.value.trim();
        var otpVal = otpInput.value.trim();
        if (!/^\d{6}$/.test(otpVal)) {
          otpStatusMsg.style.color = '#FCA5A5';
          otpStatusMsg.textContent = 'Please enter the 6-digit OTP from your email.';
          return;
        }
        verifyOtpBtn.disabled = true;
        verifyOtpBtn.textContent = 'Verifying…';
        try {
          var res = await fetch('/api/guest/verify-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: emailVal, otp: otpVal })
          });
          var json = await res.json();
          if (!res.ok) throw new Error(json.error || 'Verification failed');
          verificationToken = json.data.verificationToken;
          verifiedEmail = emailVal.toLowerCase();
          otpBox.style.display = 'none';
          verifiedBanner.style.display = 'block';
          window.TagifyUI.toast('Email verified!', 'success');
        } catch (err) {
          otpStatusMsg.style.color = '#FCA5A5';
          otpStatusMsg.textContent = err.message;
          window.TagifyUI.toast(err.message, 'error');
        } finally {
          verifyOtpBtn.disabled = false;
          verifyOtpBtn.textContent = 'Verify OTP';
        }
      });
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

    document.getElementById('copy-manage-btn').addEventListener('click', function () {
      if (generatedData) window.TagifyUI.copyText(generatedData.manageUrl, 'Recovery URL');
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
      if (isSubmitting) return;
      var alertBox = document.getElementById('form-error-alert');
      alertBox.classList.remove('show');
      if (limitAlert) limitAlert.style.display = 'none';
      if (registeredAlert) registeredAlert.style.display = 'none';
      if (!validateForm()) {
        alertBox.textContent = 'Please fix the highlighted fields before generating.';
        alertBox.classList.add('show');
        return;
      }

      if (!isAuthenticated && !verificationToken) {
        var submitBtn = document.getElementById('submit-btn');
        var origBtnText = submitBtn.textContent;
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="tg-spinner"></span> Checking email…';
        try {
          var otpCheck = await requestGuestOtp(document.getElementById('email').value.trim());
          if (otpCheck && otpCheck.sent) {
            alertBox.textContent = 'Please enter the 6-digit verification code sent to your email, then click Generate Branded QR Code.';
            alertBox.classList.add('show');
          }
        } catch (err) {
          alertBox.textContent = err.message;
          alertBox.classList.add('show');
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = origBtnText;
        }
        return;
      }

      var btn = document.getElementById('submit-btn');
      var prog = document.getElementById('gen-progress');
      var fill = document.getElementById('gen-progress-fill');
      isSubmitting = true;
      btn.disabled = true;
      btn.innerHTML = '<span class="tg-spinner"></span> Generating Branded QR…';
      prog.style.display = 'block';
      fill.style.width = '45%';

      try {
        var payload = {
          name: document.getElementById('name').value.trim(),
          vehicle_number: document.getElementById('vehicle_number').value.trim() || undefined,
          label: buildLabelValue(),
          phone1: window.TagifyUI.formatIndianPhoneE164(document.getElementById('phone1').value),
          phone2: document.getElementById('phone2').value.trim() ? window.TagifyUI.formatIndianPhoneE164(document.getElementById('phone2').value) : undefined,
          phone3: document.getElementById('phone3').value.trim() ? window.TagifyUI.formatIndianPhoneE164(document.getElementById('phone3').value) : undefined,
          email: document.getElementById('email').value.trim() || undefined,
          verificationToken: !isAuthenticated ? verificationToken : undefined,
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
        if (!res.ok) {
          if (json.code === 'EMAIL_ALREADY_REGISTERED' || (res.status === 403 && json.error && json.error.indexOf('already registered with Tagify') !== -1)) {
            var modalMsg = document.getElementById('registered-modal-msg');
            if (modalMsg && json.error) modalMsg.textContent = json.error;
            window.TagifyUI.openModal('registered-modal');
            return;
          }
          if (json.code === 'GUEST_LIMIT_REACHED' || (res.status === 403 && json.error && json.error.indexOf('3 free QR codes') !== -1)) {
            if (limitAlert) {
              document.getElementById('guest-limit-msg').textContent = json.error;
              limitAlert.style.display = 'flex';
            }
            window.TagifyUI.openModal('limit-reached-modal');
            return;
          }
          throw new Error(json.error || 'Could not generate QR code');
        }

        fill.style.width = '100%';
        generatedData = json.data;
        showSuccess(generatedData, isLoggedIn);
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.add('show');
      } finally {
        isSubmitting = false;
        btn.disabled = false;
        btn.textContent = 'Generate Branded QR Code';
        setTimeout(function () { prog.style.display = 'none'; fill.style.width = '0%'; }, 300);
      }
    });

    updateLivePreview();
  });
})();
