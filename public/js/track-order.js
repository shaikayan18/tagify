/* ==========================================================================
   TAGIFY ORDER TRACKING CONTROLLER
   ========================================================================== */
(function () {
  'use strict';

  var STEPS = [
    { key: 'PAID', aliases: ['PAID'], label: 'Order Placed' },
    { key: 'CONFIRMED', aliases: ['CONFIRMED', 'PROCESSING'], label: 'Confirmed' },
    { key: 'SHIPPING', aliases: ['SHIPPING'], label: 'Shipping' },
    { key: 'SHIPPED', aliases: ['SHIPPED', 'OUT_FOR_DELIVERY'], label: 'Shipped' },
    { key: 'DELIVERED', aliases: ['DELIVERED'], label: 'Delivered' }
  ];

  var STATUS_LABELS = {
    PENDING_PAYMENT: 'Pending Payment',
    PAID: 'Order Placed',
    CONFIRMED: 'Confirmed',
    PROCESSING: 'Confirmed',
    SHIPPING: 'Shipping',
    SHIPPED: 'Shipped',
    OUT_FOR_DELIVERY: 'Shipped',
    DELIVERED: 'Delivered',
    CANCELLED: 'Cancelled',
    REFUNDED: 'Refunded',
    PAYMENT_FAILED: 'Payment Failed'
  };

  function formatInr(paise) {
    var v = Number(paise || 0) / 100;
    return '₹' + (Number.isInteger(v) ? v : v.toFixed(2));
  }

  function findStepTimestamp(step, d) {
    var hist = Array.isArray(d.statusHistory) ? d.statusHistory : [];
    for (var i = hist.length - 1; i >= 0; i--) {
      if (step.aliases.indexOf(hist[i].status) !== -1) {
        return hist[i].createdAt;
      }
    }
    var ship = d.shipment || {};
    if (step.key === 'PAID') return d.orderDate;
    if (step.key === 'SHIPPED') return ship.shippedAt || null;
    if (step.key === 'DELIVERED') return ship.deliveredAt || null;
    return null;
  }

  function renderOrder(d) {
    document.getElementById('res-order-id').textContent = d.orderNumber;
    document.getElementById('res-order-status').textContent = STATUS_LABELS[d.orderStatus] || d.orderStatus.replace(/_/g, ' ');
    document.getElementById('res-pay-status').textContent = 'Payment: ' + d.paymentStatus;
    document.getElementById('res-prod-qty').textContent = d.productName + ' (' + d.quantity + ' Pieces)';
    document.getElementById('res-date-total').textContent = window.TagifyUI.fmtDate(d.orderDate) + ' · ' + formatInr(d.totalPaise);

    var ship = d.shipment || {};
    document.getElementById('res-courier').textContent = ship.courierName || 'Not assigned yet';
    document.getElementById('res-tracking').textContent = ship.trackingNumber || 'Not assigned yet';

    var a = d.address || {};
    document.getElementById('res-address').textContent =
      [a.fullName, a.houseBuilding, a.streetArea, a.landmark, a.city, a.state, a.pinCode].filter(Boolean).join(', ');

    var idx = STEPS.findIndex(function (s) { return s.aliases.indexOf(d.orderStatus) !== -1; });
    var stepper = document.getElementById('trk-stepper');
    if (d.orderStatus === 'CANCELLED' || d.orderStatus === 'REFUNDED' || d.orderStatus === 'PAYMENT_FAILED' || d.orderStatus === 'PENDING_PAYMENT') {
      stepper.innerHTML =
        '<div class="trk-step current" style="grid-column:1 / -1;">Current Status: ' +
        window.TagifyUI.escHtml(STATUS_LABELS[d.orderStatus] || d.orderStatus.replace(/_/g, ' ')) + '</div>';
    } else {
      stepper.innerHTML = STEPS.map(function (st, i) {
        var isDone = i < idx || (i === idx && d.orderStatus === 'DELIVERED');
        var isCurrent = i === idx && d.orderStatus !== 'DELIVERED';
        var cls = 'trk-step' + (isDone ? ' done' : (isCurrent ? ' current' : ''));
        var ts = (i <= idx) ? findStepTimestamp(st, d) : null;
        var prefix = isDone ? '&#10003; ' : (i + 1) + '. ';
        var timeHtml = ts
          ? '<div style="font-size:0.68rem;font-weight:500;opacity:0.85;margin-top:0.2rem;">' + window.TagifyUI.escHtml(window.TagifyUI.fmtDate(ts)) + '</div>'
          : '<div style="font-size:0.68rem;font-weight:500;opacity:0.55;margin-top:0.2rem;">Pending</div>';
        return '<div class="' + cls + '">' + prefix + st.label + timeHtml + '</div>';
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
