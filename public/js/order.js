/* ==========================================================================
   TAGIFY ORDER NOW & RAZORPAY CHECKOUT CONTROLLER
   ========================================================================== */
(function () {
  'use strict';

  var MOBILE_RE = /^(?:\+91[\-\s]?)?[6-9]\d{9}$/;
  var PIN_RE = /^[1-9]\d{5}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  var catalog = null;
  var selectedPackageId = null;
  var selectedStickerType = 'Vehicle';
  var currentUser = null;
  var selectedQrToken = '';
  var selectedQrLabel = '';

  var STICKER_IMAGES = {
    Vehicle: '/images/demo-vehicle.jpg',
    Helmet: '/images/demo-helmet.jpg',
    Luggage: '/images/demo-luggage.jpg'
  };

  async function updateStickerPreview() {
    var imgEl = document.getElementById('prod-img');
    var badgeEl = document.getElementById('prev-sticker-type-badge');
    var metaType = document.getElementById('prev-meta-type');
    var metaQty = document.getElementById('prev-meta-qty');
    var metaPrice = document.getElementById('prev-meta-price');
    var sumType = document.getElementById('sum-sticker-type');
    var inlineConf = document.getElementById('conf-preview-inline');

    if (imgEl && STICKER_IMAGES[selectedStickerType]) {
      imgEl.src = STICKER_IMAGES[selectedStickerType];
      imgEl.alt = selectedStickerType + ' QR Safety Sticker Preview';
    }
    if (badgeEl) badgeEl.textContent = selectedStickerType + ' Sticker';
    if (metaType) metaType.textContent = selectedStickerType;
    if (sumType) sumType.textContent = selectedStickerType + ' Sticker';
    if (inlineConf) inlineConf.textContent = selectedStickerType + ' Sticker';

    var pkg = catalog && catalog.packages
      ? catalog.packages.find(function (p) { return p.id === selectedPackageId; })
      : null;
    if (pkg) {
      if (metaQty) metaQty.textContent = pkg.quantity + ' Pieces';
      if (metaPrice) metaPrice.textContent = formatInr(pkg.price_paise);
    }

    var qrHolder = document.getElementById('sticker-preview-qr');
    if (qrHolder) {
      try {
        var qrUrl = selectedQrToken
          ? ('/api/u/' + encodeURIComponent(selectedQrToken) + '/qr/svg')
          : '/api/demo/qr';
        var res = await fetch(qrUrl);
        if (res.ok) {
          qrHolder.innerHTML = await res.text();
        }
      } catch (e) {}
    }
  }

  function updateContinueState() {
    var btn = document.getElementById('btn-continue-checkout');
    if (btn) btn.disabled = !(selectedPackageId && selectedQrToken);
  }

  async function verifyActiveQr(tk) {
    if (!tk) return null;
    try {
      var res = await fetch('/api/u/' + encodeURIComponent(tk));
      var json = await res.json();
      if (!res.ok || !json.data || json.data.status !== 'active') return null;
      var p = json.data;
      var lbl = [p.vehicle_number, p.label, p.name].filter(Boolean).join(' — ') || tk;
      selectedQrToken = tk;
      selectedQrLabel = lbl;
      var chip = document.getElementById('qr-selected-chip');
      if (chip) {
        chip.textContent = '✓ Active QR Selected: ' + lbl;
        chip.style.display = 'block';
      }
      var emptyPrompt = document.getElementById('qr-empty-prompt');
      if (emptyPrompt) emptyPrompt.style.display = 'none';
      updateContinueState();
      updateStickerPreview();
      return { token: tk, label: lbl };
    } catch (e) {
      return null;
    }
  }

  function formatInr(paise) {
    var val = Number(paise || 0) / 100;
    return '₹' + (Number.isInteger(val) ? val : val.toFixed(2));
  }

  function setErr(id, show) {
    var input = document.getElementById(id);
    var err = document.getElementById('err-' + id);
    if (input) {
      input.classList.toggle('invalid', show);
      var grp = input.closest('.tg-phone-group');
      if (grp) grp.classList.toggle('invalid', show);
    }
    if (err) err.classList.toggle('visible', show);
  }

  function setStage(stageNum) {
    document.getElementById('stage-product').style.display = stageNum === 1 ? 'block' : 'none';
    document.getElementById('stage-checkout').style.display = stageNum === 2 ? 'block' : 'none';
    document.getElementById('stage-confirm').style.display = stageNum === 3 ? 'block' : 'none';

    for (var i = 1; i <= 3; i++) {
      var pill = document.getElementById('pill-step-' + i);
      if (!pill) continue;
      pill.classList.remove('active', 'done');
      if (i < stageNum) pill.classList.add('done');
      if (i === stageNum) pill.classList.add('active');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderPackages() {
    var grid = document.getElementById('pkg-grid');
    if (!catalog || !catalog.packages.length) {
      grid.innerHTML = '<p style="color:var(--text-secondary);">No sticker packages are currently available.</p>';
      return;
    }

    grid.innerHTML = catalog.packages.map(function (pkg, idx) {
      var perPiece = formatInr(Math.round(pkg.price_paise / pkg.quantity));
      var selected = selectedPackageId ? pkg.id === selectedPackageId : idx === 0;
      if (selected && !selectedPackageId) selectedPackageId = pkg.id;

      return (
        '<button type="button" class="pkg-card' + (selected ? ' selected' : '') + '" data-pkg-id="' + pkg.id + '">' +
          (pkg.badge_text ? '<span class="tg-badge tg-badge-blue" style="margin-bottom:0.45rem;">' + window.TagifyUI.escHtml(pkg.badge_text) + '</span>' : '') +
          '<div style="font-weight:700;font-size:1rem;color:#FFFFFF;">' + pkg.quantity + ' Pieces</div>' +
          '<div class="pkg-price">' + formatInr(pkg.price_paise) + '</div>' +
          '<div style="font-size:0.8rem;color:var(--text-secondary);">' + perPiece + ' per sticker</div>' +
        '</button>'
      );
    }).join('');

    updateContinueState();
    updateStickerPreview();
  }

  async function refreshBackendSummary() {
    if (!selectedPackageId) return;
    var res = await fetch('/api/orders/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packageId: selectedPackageId })
    });
    var json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not calculate order summary');
    var s = json.data;
    document.getElementById('sum-product').textContent = s.productName;
    document.getElementById('sum-qr').textContent = selectedQrLabel || 'Standard Tagify QR Stickers';
    document.getElementById('sum-package').textContent = s.packageName;
    document.getElementById('sum-qty').textContent = s.quantity + ' Pieces';
    document.getElementById('sum-subtotal').textContent = formatInr(s.subtotalPaise);
    document.getElementById('sum-delivery').textContent = s.deliveryPaise === 0 ? 'Free' : formatInr(s.deliveryPaise);
    document.getElementById('sum-tax').textContent = formatInr(s.taxPaise);
    document.getElementById('sum-total').textContent = formatInr(s.totalPaise);
  }

  function validateCheckoutForm() {
    var ok = true;
    var checks = [
      ['o-name', document.getElementById('o-name').value.trim().length >= 2],
      ['o-mobile', window.TagifyUI.isValidIndianMobile(document.getElementById('o-mobile').value)],
      ['o-email', EMAIL_RE.test(document.getElementById('o-email').value.trim())],
      ['o-house', document.getElementById('o-house').value.trim().length >= 2],
      ['o-street', document.getElementById('o-street').value.trim().length >= 2],
      ['o-city', document.getElementById('o-city').value.trim().length >= 2],
      ['o-state', document.getElementById('o-state').value.trim().length >= 2],
      ['o-pin', PIN_RE.test(document.getElementById('o-pin').value.trim())]
    ];
    checks.forEach(function (pair) {
      setErr(pair[0], !pair[1]);
      if (!pair[1]) ok = false;
    });
    return ok;
  }

  function showConfirmation(conf, trackingSecret) {
    document.getElementById('conf-order-id').textContent = conf.orderNumber;
    document.getElementById('conf-pay-status').textContent = conf.paymentStatus;
    document.getElementById('conf-product').textContent = conf.productName;
    document.getElementById('conf-qr').textContent = conf.qrLabel || selectedQrLabel || 'Standard Tagify QR Stickers';
    document.getElementById('conf-qty').textContent = conf.quantity + ' Pieces';
    document.getElementById('conf-amount').textContent = formatInr(conf.totalPaise);
    document.getElementById('conf-date').textContent = window.TagifyUI.fmtDate(conf.orderDate);

    var a = conf.address || {};
    var addrLine = [a.fullName, a.houseBuilding, a.streetArea, a.landmark, a.city, a.state, a.pinCode].filter(Boolean).join(', ');
    document.getElementById('conf-address').textContent = addrLine;

    var trackUrl = '/track-order?order=' + encodeURIComponent(conf.orderNumber);
    if (trackingSecret) trackUrl += '&key=' + encodeURIComponent(trackingSecret);
    document.getElementById('btn-view-order-details').href = trackUrl;

    setStage(3);
    window.TagifyUI.toast('Order confirmed!', 'success');
  }

  async function init() {
    currentUser = await window.TagifyUI.syncNavAuth();
    if (currentUser) {
      if (currentUser.name) document.getElementById('o-name').value = currentUser.name;
      if (currentUser.email) document.getElementById('o-email').value = currentUser.email;

      try {
        var headers = {};
        var authTk = window.TagifyUI.getToken();
        if (authTk) headers['Authorization'] = 'Bearer ' + authTk;
        var qRes = await fetch('/api/dashboard/qrs', { headers: headers, credentials: 'include' });
        if (qRes.ok) {
          var qJson = await qRes.json();
          var qrs = ((qJson && qJson.data) || []).filter(function (q) { return q.status === 'active'; });
          if (qrs.length > 0) {
            var sel = document.getElementById('qr-account-select');
            sel.innerHTML = qrs.map(function (q) {
              var lbl = [q.vehicle_number, q.label, q.name].filter(Boolean).join(' — ') || q.token;
              return '<option value="' + window.TagifyUI.escHtml(q.token) + '" data-lbl="' + window.TagifyUI.escHtml(lbl) + '">' + window.TagifyUI.escHtml(lbl) + '</option>';
            }).join('');
            document.getElementById('qr-account-wrap').style.display = 'block';
            selectedQrToken = sel.options[0].value;
            selectedQrLabel = sel.options[0].getAttribute('data-lbl');

            sel.addEventListener('change', function () {
              selectedQrToken = sel.value;
              selectedQrLabel = sel.options[sel.selectedIndex].getAttribute('data-lbl');
              updateContinueState();
              updateStickerPreview();
            });
          }
        }
      } catch (e) {}
    }

    var urlParams = new URLSearchParams(window.location.search);
    var preQr = urlParams.get('qr');
    if (preQr) {
      var acctSel = document.getElementById('qr-account-select');
      var acctWrap = document.getElementById('qr-account-wrap');
      if (acctWrap && acctWrap.style.display !== 'none' && acctSel) {
        var matchedOpt = Array.from(acctSel.options).find(function (opt) { return opt.value === preQr; });
        if (matchedOpt) {
          acctSel.value = preQr;
          acctSel.dispatchEvent(new Event('change'));
        } else {
          await verifyActiveQr(preQr);
        }
      } else {
        await verifyActiveQr(preQr);
      }
    }

    if (!selectedQrToken) {
      var emptyPrompt = document.getElementById('qr-empty-prompt');
      if (emptyPrompt) emptyPrompt.style.display = 'block';
    }

    try {
      var res = await fetch('/api/orders/catalog');
      var json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Catalog unavailable');
      catalog = json.data;
      if (!catalog || catalog.available === false || !catalog.product || !catalog.packages || !catalog.packages.length) {
        document.getElementById('stage-product').style.display = 'none';
        document.getElementById('catalog-unavailable').style.display = 'block';
        return;
      }
      document.getElementById('prod-name').textContent = catalog.product.name;
      document.getElementById('prod-desc').textContent = catalog.product.description;
      if (catalog.product.image_url) document.getElementById('prod-img').src = catalog.product.image_url;
      renderPackages();
    } catch (err) {
      var alertBox = document.getElementById('order-page-alert');
      alertBox.textContent = err.message;
      alertBox.classList.add('show');
    }

    document.querySelectorAll('.sticker-type-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.sticker-type-btn').forEach(function (b) {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        selectedStickerType = btn.getAttribute('data-sticker-type') || 'Vehicle';
        updateStickerPreview();
      });
    });

    document.getElementById('pkg-grid').addEventListener('click', function (e) {
      var card = e.target.closest('.pkg-card');
      if (!card) return;
      selectedPackageId = Number(card.getAttribute('data-pkg-id'));
      renderPackages();
    });

    document.getElementById('btn-continue-checkout').addEventListener('click', async function () {
      try {
        if (!selectedQrToken) {
          window.TagifyUI.toast('Please select or create an active QR code first.', 'error');
          return;
        }
        await refreshBackendSummary();
        setStage(2);
      } catch (err) {
        window.TagifyUI.toast(err.message, 'error');
      }
    });

    document.getElementById('btn-back-packages').addEventListener('click', function () {
      setStage(1);
    });

    ['o-name', 'o-mobile', 'o-email', 'o-house', 'o-street', 'o-city', 'o-state', 'o-pin'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('blur', validateCheckoutForm);
    });

    document.getElementById('checkout-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var alertBox = document.getElementById('checkout-alert');
      alertBox.classList.remove('show');

      if (!validateCheckoutForm()) {
        alertBox.textContent = 'Please fix the highlighted delivery fields before proceeding to payment.';
        alertBox.classList.add('show');
        return;
      }

      var previewConfirm = document.getElementById('confirm-sticker-preview');
      if (previewConfirm && !previewConfirm.checked) {
        alertBox.textContent = 'Please confirm the sticker preview, quantity, and price before proceeding to payment.';
        alertBox.classList.add('show');
        return;
      }

      if (typeof window.Razorpay === 'undefined') {
        alertBox.textContent = 'Razorpay Checkout script failed to load. Please check your internet connection and refresh.';
        alertBox.classList.add('show');
        return;
      }

      var payBtn = document.getElementById('btn-pay-now');
      payBtn.disabled = true;
      payBtn.innerHTML = '<span class="tg-spinner"></span> Preparing Payment…';

      try {
        var headers = { 'Content-Type': 'application/json' };
        var tk = window.TagifyUI.getToken();
        if (tk) headers['Authorization'] = 'Bearer ' + tk;

        var res = await fetch('/api/orders/checkout', {
          method: 'POST',
          headers: headers,
          credentials: 'include',
          body: JSON.stringify({
            packageId: selectedPackageId,
            qrToken: selectedQrToken || undefined,
            fullName: document.getElementById('o-name').value.trim(),
            mobile: window.TagifyUI.normalizeIndianPhone(document.getElementById('o-mobile').value),
            email: document.getElementById('o-email').value.trim(),
            houseBuilding: document.getElementById('o-house').value.trim(),
            streetArea: document.getElementById('o-street').value.trim(),
            landmark: document.getElementById('o-landmark').value.trim(),
            city: document.getElementById('o-city').value.trim(),
            state: document.getElementById('o-state').value.trim(),
            pinCode: document.getElementById('o-pin').value.trim()
          })
        });
        var json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not initiate order');

        var orderData = json.data;
        var rzp = new window.Razorpay({
          key: orderData.keyId,
          amount: orderData.amountPaise,
          currency: orderData.currency,
          name: 'Tagify',
          description: orderData.summary.productName + ' (' + orderData.summary.quantity + ' Pieces)',
          order_id: orderData.razorpayOrderId,
          prefill: orderData.prefill,
          theme: { color: '#3867FF' },
          handler: async function (response) {
            payBtn.innerHTML = '<span class="tg-spinner"></span> Verifying Payment…';
            try {
              var vRes = await fetch('/api/orders/verify-payment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  orderNumber: orderData.orderNumber,
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature
                })
              });
              var vJson = await vRes.json();
              if (!vRes.ok) throw new Error(vJson.error || 'Payment verification failed');
              showConfirmation(vJson.data, orderData.trackingSecret);
            } catch (verErr) {
              alertBox.textContent = verErr.message;
              alertBox.classList.add('show');
              payBtn.disabled = false;
              payBtn.textContent = 'Pay Now →';
            }
          },
          modal: {
            ondismiss: async function () {
              await fetch('/api/orders/payment-failed', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  orderNumber: orderData.orderNumber,
                  razorpay_order_id: orderData.razorpayOrderId,
                  status: 'CANCELLED',
                  reason: 'Checkout closed by customer'
                })
              }).catch(function () {});
              alertBox.textContent = 'Payment was cancelled. You can review your details and try again.';
              alertBox.classList.add('show');
              payBtn.disabled = false;
              payBtn.textContent = 'Pay Now →';
            }
          }
        });

        rzp.on('payment.failed', async function (resp) {
          var reason = (resp.error && resp.error.description) || 'Payment failed';
          await fetch('/api/orders/payment-failed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderNumber: orderData.orderNumber,
              razorpay_order_id: orderData.razorpayOrderId,
              status: 'PAYMENT_FAILED',
              reason: reason
            })
          }).catch(function () {});
          alertBox.textContent = 'Payment failed: ' + reason + '. Please retry.';
          alertBox.classList.add('show');
          payBtn.disabled = false;
          payBtn.textContent = 'Pay Now →';
        });

        rzp.open();
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.add('show');
        payBtn.disabled = false;
        payBtn.textContent = 'Pay Now →';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
