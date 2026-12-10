/* ==========================================================================
   TAGIFY ORDER TRACKING CONTROLLER
   ========================================================================== */
(function () {
  'use strict';

  var STEPS = [
    { key: 'PAID', label: 'Order Placed' },
    { key: 'PROCESSING', label: 'Processing' },
    { key: 'SHIPPED', label: 'Shipped' },
    { key: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
    { key: 'DELIVERED', label: 'Delivered' }
  ];

  function formatInr(paise) {
    var v = Number(paise || 0) / 100;
    return '₹' + (Number.isInteger(v) ? v : v.toFixed(2));
  }

  function renderOrder(d) {
    document.getElementById('res-order-id').textContent = d.orderNumber;
    document.getElementById('res-order-status').textContent = d.orderStatus.replace(/_/g, ' ');
    document.getElementById('res-pay-status').textContent = 'Payment: ' + d.paymentStatus;
    document.getElementById('res-prod-qty').textContent = d.productName + ' (' + d.quantity + ' Pieces)';
    document.getElementById('res-date-total').textContent = window.TagifyUI.fmtDate(d.orderDate) + ' · ' + formatInr(d.totalPaise);

    var ship = d.shipment || {};
    document.getElementById('res-courier').textContent = ship.courierName || 'Not assigned yet';
    document.getElementById('res-tracking').textContent = ship.trackingNumber || 'Not assigned yet';

    var a = d.address || {};
    document.getElementById('res-address').textContent =
      [a.fullName, a.houseBuilding, a.streetArea, a.landmark, a.city, a.state, a.pinCode].filter(Boolean).join(', ');

    var idx = STEPS.findIndex(function (s) { return s.key === d.orderStatus; });
    var stepper = document.getElementById('trk-stepper');
    if (d.orderStatus === 'CANCELLED' || d.orderStatus === 'REFUNDED' || d.orderStatus === 'PAYMENT_FAILED' || d.orderStatus === 'PENDING_PAYMENT') {
      stepper.innerHTML =
        '<div class="trk-step current" style="grid-column:1 / -1;">Current Status: ' +
        window.TagifyUI.escHtml(d.orderStatus.replace(/_/g, ' ')) + '</div>';
    } else {
      stepper.innerHTML = STEPS.map(function (st, i) {
        var cls = 'trk-step';
        if (i < idx) cls += ' done';
        else if (i === idx) cls += ' current';
        return '<div class="' + cls + '">' + (i + 1) + '. ' + st.label + '</div>';
      }).join('');
    }

    document.getElementById('trk-result').style.display = 'block';
  }

  async function lookupOrder(payload) {
    var alertBox = document.getElementById('trk-alert');
    alertBox.classList.remove('show');
    var res = await fetch('/api/orders/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    var json = await res.json();
    if (!res.ok) {
      document.getElementById('trk-result').style.display = 'none';
      alertBox.textContent = json.error || 'Order not found';
      alertBox.classList.add('show');
      return;
    }
    renderOrder(json.data);
  }

  document.addEventListener('DOMContentLoaded', async function () {
    await window.TagifyUI.syncNavAuth();
    var params = new URLSearchParams(window.location.search);
    var orderParam = params.get('order');
    var keyParam = params.get('key');

    if (orderParam) {
      document.getElementById('trk-order').value = orderParam;
      if (keyParam) {
        await lookupOrder({ orderNumber: orderParam, trackingSecret: keyParam });
      }
    }

    document.getElementById('track-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = document.getElementById('btn-track');
      btn.disabled = true;
      btn.textContent = 'Checking…';
      try {
        await lookupOrder({
          orderNumber: document.getElementById('trk-order').value.trim(),
          contact: document.getElementById('trk-contact').value.trim()
        });
      } finally {
        btn.disabled = false;
        btn.textContent = 'Track Order';
      }
    });
  });
})();
