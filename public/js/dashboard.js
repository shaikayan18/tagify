/* ==========================================================================
   TAGIFY CUSTOMER SAAS DASHBOARD CONTROLLER
   ========================================================================== */
(function () {
  'use strict';

  var currentUser = null;
  var allQRs = [];
  var qrPage = 1;
  var PAGE_SIZE = 9;
  var pendingDeleteQrId = null;
  var analyticsDays = '30';
  var createdQRId = null;
  var createdManageToken = null;

  var TAB_TITLES = {
    overview: 'Overview',
    qrcodes: 'My QR Codes',
    create: 'Create QR',
    analytics: 'Scan Analytics',
    settings: 'Account Settings'
  };

  function authHeaders(includeJson) {
    var h = {};
    if (includeJson !== false) h['Content-Type'] = 'application/json';
    var t = window.TagifyUI.getToken();
    if (t) h['Authorization'] = 'Bearer ' + t;
    return h;
  }

  async function api(method, path, body) {
    var opts = { method: method, headers: authHeaders(Boolean(body)), credentials: 'include' };
    if (body) opts.body = JSON.stringify(body);
    var res = await fetch('/api' + path, opts);
    var json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Request failed');
    return json.data;
  }

  function renderSvgBarChart(containerId, items, labelKey, emptyText) {
    var box = document.getElementById(containerId);
    if (!box) return;
    if (!items || !items.length) {
      box.innerHTML = '<p style="color:var(--text-secondary);font-size:0.875rem;padding:1.25rem 0;">' + window.TagifyUI.escHtml(emptyText || 'No scan activity recorded in this period.') + '</p>';
      return;
    }

    var w = Math.max(460, items.length * 36);
    var h = 170;
    var padB = 28;
    var padT = 16;
    var chartH = h - padB - padT;
    var max = Math.max.apply(null, items.map(function (i) { return Number(i.count) || 0; }).concat([1]));
    var step = w / items.length;
    var barW = Math.min(28, Math.max(10, step * 0.58));

    var bars = items.map(function (item, idx) {
      var val = Number(item.count) || 0;
      var bh = Math.max(val > 0 ? 6 : 2, Math.round((val / max) * chartH));
      var x = Math.round(idx * step + (step - barW) / 2);
      var y = padT + (chartH - bh);
      var rawLbl = String(item[labelKey] || '');
      var shortLbl = rawLbl.length >= 10 ? rawLbl.slice(5) : rawLbl;
      return (
        '<g>' +
        '<title>' + window.TagifyUI.escHtml(rawLbl + ': ' + val + ' scan(s)') + '</title>' +
        '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + bh + '" rx="4" fill="#3867FF" opacity="0.9"/>' +
        '<text x="' + (x + barW / 2) + '" y="' + (h - 8) + '" text-anchor="middle" font-size="10" fill="#94A3B8">' + window.TagifyUI.escHtml(shortLbl) + '</text>' +
        '</g>'
      );
    }).join('');

    box.innerHTML =
      '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" style="min-width:' + Math.min(w, 460) + 'px;height:170px;display:block;">' +
      '<line x1="0" y1="' + (padT + chartH) + '" x2="' + w + '" y2="' + (padT + chartH) + '" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>' +
      bars +
      '</svg>';
  }

  function renderDeviceBars(containerId, devices) {
    var box = document.getElementById(containerId);
    if (!box) return;
    if (!devices || !devices.length) {
      box.innerHTML = '<p style="color:var(--text-secondary);font-size:0.875rem;">No device scans recorded yet.</p>';
      return;
    }
    var max = Math.max.apply(null, devices.map(function (d) { return d.count; }).concat([1]));
    box.innerHTML = devices.map(function (d) {
      var pct = Math.round((d.count / max) * 100);
      return (
        '<div class="bar-row">' +
        '<span style="color:var(--text);font-weight:500;">' + window.TagifyUI.escHtml(d.device_category || 'Other') + '</span>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>' +
        '<span style="text-align:right;font-weight:700;color:#FFFFFF;">' + d.count + '</span>' +
        '</div>'
      );
    }).join('');
  }

  function renderScansTable(containerId, scans) {
    var box = document.getElementById(containerId);
    if (!box) return;
    if (!scans || !scans.length) {
      box.innerHTML = '<p style="padding:1.25rem;color:var(--text-secondary);font-size:0.875rem;">No scans recorded yet.</p>';
      return;
    }
    box.innerHTML =
      '<table class="tg-table"><thead><tr><th>QR Tag</th><th>Device Category</th><th>Scanned At</th></tr></thead><tbody>' +
      scans.map(function (s) {
        var label = s.vehicle_number || s.label || s.name || (s.token ? s.token.slice(0, 8) : '—');
        return '<tr><td><strong>' + window.TagifyUI.escHtml(label) + '</strong></td><td>' +
          window.TagifyUI.escHtml(s.device_category || 'Mobile') + '</td><td>' +
          window.TagifyUI.fmtTime(s.scanned_at) + '</td></tr>';
      }).join('') +
      '</tbody></table>';
  }

  function switchTab(name) {
    document.querySelectorAll('.dash-nav-btn[data-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === name);
    });
    document.querySelectorAll('.dash-panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'tab-' + name);
    });
    document.getElementById('topbar-title').textContent = TAB_TITLES[name] || 'Dashboard';
    closeSidebar();

    if (name === 'overview') loadOverview();
    if (name === 'qrcodes') loadQRCodes();
    if (name === 'orders') loadMyOrders();
    if (name === 'analytics') loadAnalytics();
    if (name === 'settings') loadSettings();
  }

  async function loadMyOrders() {
    var box = document.getElementById('dash-orders-list');
    if (!box) return;
    try {
      var orders = await api('GET', '/orders/my');
      if (!orders || !orders.length) {
        box.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--text-secondary);">You have not placed any sticker orders yet. <a href="/order" style="color:var(--accent);font-weight:600;">Order Now</a></div>';
        return;
      }
      box.innerHTML =
        '<table class="tg-table"><thead><tr><th>Order ID</th><th>Package</th><th>Amount</th><th>Payment</th><th>Status</th><th>Courier / Tracking</th><th>Date</th></tr></thead><tbody>' +
        orders.map(function (o) {
          var amt = '₹' + (Number(o.totalPaise || 0) / 100);
          var shipInfo = (o.courierName || o.trackingNumber)
            ? window.TagifyUI.escHtml((o.courierName || '') + (o.trackingNumber ? ' · ' + o.trackingNumber : ''))
            : '<span style="color:var(--text-secondary);">Pending</span>';
          return '<tr>' +
            '<td><strong>' + window.TagifyUI.escHtml(o.orderNumber) + '</strong></td>' +
            '<td><div>' + o.quantity + ' Pieces</div><div style="font-size:0.75rem;color:var(--text-secondary);">' + window.TagifyUI.escHtml(o.qrLabel || '') + '</div></td>' +
            '<td>' + amt + '</td>' +
            '<td><span class="tg-badge ' + (o.paymentStatus === 'PAID' ? 'tg-badge-success' : 'tg-badge-warning') + '">' + window.TagifyUI.escHtml(o.paymentStatus) + '</span></td>' +
            '<td><span class="tg-badge tg-badge-blue">' + window.TagifyUI.escHtml(o.orderStatus.replace(/_/g, ' ')) + '</span></td>' +
            '<td>' + shipInfo + '</td>' +
            '<td>' + window.TagifyUI.fmtDate(o.orderDate) + '</td>' +
            '</tr>';
        }).join('') +
        '</tbody></table>';
    } catch (err) {
      box.innerHTML = '<p style="padding:1.25rem;color:var(--error);">' + window.TagifyUI.escHtml(err.message) + '</p>';
    }
  }

  function closeSidebar() {
    document.getElementById('dash-sidebar').classList.remove('open');
    document.getElementById('sidebar-backdrop').classList.remove('open');
  }

  async function loadOverview() {
    try {
      var data = await api('GET', '/dashboard/overview');
      document.getElementById('overview-loading').style.display = 'none';
      document.getElementById('overview-content').style.display = 'block';

      var m = data.metrics || {};
      document.getElementById('overview-kpis').innerHTML =
        '<div class="tg-card kpi-card"><div class="kpi-label">Total QR Codes</div><div class="kpi-value">' + (m.total_qrs || 0) + '</div><div class="kpi-sub">All owned tags</div></div>' +
        '<div class="tg-card kpi-card"><div class="kpi-label">Active QR Codes</div><div class="kpi-value" style="color:var(--success);">' + (m.active_qrs || 0) + '</div><div class="kpi-sub">Ready for scanning</div></div>' +
        '<div class="tg-card kpi-card"><div class="kpi-label">Inactive QR Codes</div><div class="kpi-value" style="color:var(--warning);">' + (m.inactive_qrs || 0) + '</div><div class="kpi-sub">Temporarily paused</div></div>' +
        '<div class="tg-card kpi-card"><div class="kpi-label">Total Scans</div><div class="kpi-value" style="color:var(--highlight);">' + (m.total_scans || 0) + '</div><div class="kpi-sub">' + (m.today_scans || 0) + ' today</div></div>';

      renderSvgBarChart('overview-trend-chart', data.daily_trends, 'day', 'No scans in the last 14 days.');
      renderDeviceBars('overview-devices', data.device_breakdown);
      renderScansTable('overview-recent', data.recent_activity);
    } catch (err) {
      window.TagifyUI.toast(err.message, 'error');
    }
  }

  async function loadQRCodes() {
    var loading = document.getElementById('qr-loading');
    var grid = document.getElementById('qr-grid');
    loading.style.display = 'grid';
    grid.style.display = 'none';
    document.getElementById('qr-empty').style.display = 'none';
    try {
      allQRs = await api('GET', '/dashboard/qrs') || [];
      loading.style.display = 'none';
      qrPage = 1;
      renderFilteredQRs();
    } catch (err) {
      loading.style.display = 'none';
      window.TagifyUI.toast(err.message, 'error');
    }
  }

  function renderFilteredQRs() {
    var query = (document.getElementById('qr-search').value || '').toLowerCase().trim();
    var statusFilter = document.getElementById('qr-filter-status').value;
    var sortBy = document.getElementById('qr-sort').value;

    var list = allQRs.filter(function (qr) {
      if (statusFilter !== 'all' && qr.status !== statusFilter) return false;
      if (!query) return true;
      var hay = [qr.name, qr.label, qr.vehicle_number, qr.token].join(' ').toLowerCase();
      return hay.indexOf(query) !== -1;
    });

    list.sort(function (a, b) {
      if (sortBy === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      if (sortBy === 'scans') return (b.scan_count || 0) - (a.scan_count || 0);
      if (sortBy === 'name') return String(a.label || a.name || '').localeCompare(String(b.label || b.name || ''));
      return new Date(b.created_at) - new Date(a.created_at);
    });

    var grid = document.getElementById('qr-grid');
    var empty = document.getElementById('qr-empty');
    var pag = document.getElementById('qr-pagination');

    if (!list.length) {
      grid.style.display = 'none';
      pag.style.display = 'none';
      empty.style.display = 'block';
      document.getElementById('qr-empty-title').textContent = allQRs.length ? 'No matching QR codes' : 'No QR codes yet';
      document.getElementById('qr-empty-sub').textContent = allQRs.length ? 'Try adjusting your search or status filter.' : 'Create your first emergency QR code or claim an existing guest tag.';
      return;
    }

    empty.style.display = 'none';
    grid.style.display = 'grid';

    var totalPages = Math.ceil(list.length / PAGE_SIZE);
    if (qrPage > totalPages) qrPage = totalPages;
    var start = (qrPage - 1) * PAGE_SIZE;
    var slice = list.slice(start, start + PAGE_SIZE);

    grid.innerHTML = slice.map(function (qr) {
      var isAct = qr.status === 'active';
      var badge = isAct
        ? '<span class="tg-badge tg-badge-success"><span class="tg-dot"></span>Active</span>'
        : '<span class="tg-badge tg-badge-warning"><span class="tg-dot"></span>Inactive</span>';

      return (
        '<article class="tg-card qr-card" id="qrcard-' + qr.id + '">' +
        '<div class="qr-head">' +
        '<img class="qr-thumb" src="/api/dashboard/qrs/' + qr.id + '/qr/svg" alt="QR preview"/>' +
        '<div style="min-width:0;flex:1;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;">' +
        '<h3 style="font-size:0.98rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + window.TagifyUI.escHtml(qr.label || qr.name || 'QR Tag') + '</h3>' +
        badge +
        '</div>' +
        '<div style="font-size:0.85rem;font-weight:600;color:var(--accent);margin-top:0.2rem;">' + window.TagifyUI.escHtml(qr.vehicle_number || qr.name) + '</div>' +
        '<div style="font-size:0.78rem;color:var(--text-secondary);margin-top:0.25rem;">' +
        (qr.scan_count || 0) + ' scan' + ((qr.scan_count || 0) === 1 ? '' : 's') + ' &bull; ' + window.TagifyUI.fmtDate(qr.created_at) +
        '</div>' +
        '</div>' +
        '</div>' +
        '<div class="qr-actions">' +
        '<a class="tg-btn tg-btn-outline tg-btn-sm" href="/u/' + encodeURIComponent(qr.token) + '" target="_blank">View</a>' +
        '<button type="button" class="tg-btn tg-btn-outline tg-btn-sm" data-action="edit" data-id="' + qr.id + '">Edit</button>' +
        '<div class="dl-dropdown">' +
        '<button type="button" class="tg-btn tg-btn-outline tg-btn-sm" data-action="dl-toggle" data-id="' + qr.id + '">Download &#9662;</button>' +
        '<div class="dl-menu" id="dlmenu-' + qr.id + '">' +
        '<button type="button" data-action="download" data-id="' + qr.id + '" data-format="png">Standard PNG</button>' +
        '<button type="button" data-action="download" data-id="' + qr.id + '" data-format="highres">High-Res PNG (1200px)</button>' +
        '<button type="button" data-action="download" data-id="' + qr.id + '" data-format="svg">Vector SVG</button>' +
        '<a href="/print?token=' + encodeURIComponent(qr.token) + '" target="_blank">Print Sticker Card</a>' +
        '</div>' +
        '</div>' +
        '<button type="button" class="tg-btn tg-btn-outline tg-btn-sm" data-action="toggle" data-id="' + qr.id + '" data-status="' + qr.status + '">' + (isAct ? 'Deactivate' : 'Activate') + '</button>' +
        '<button type="button" class="tg-btn tg-btn-danger-outline tg-btn-sm" data-action="delete" data-id="' + qr.id + '" data-name="' + window.TagifyUI.escHtml(qr.vehicle_number || qr.label || qr.name) + '">Delete</button>' +
        '</div>' +
        '</article>'
      );
    }).join('');

    if (totalPages > 1) {
      pag.style.display = 'flex';
      pag.innerHTML =
        '<span>Showing ' + (start + 1) + '–' + Math.min(start + PAGE_SIZE, list.length) + ' of ' + list.length + '</span>' +
        '<div style="display:flex;gap:0.4rem;">' +
        '<button type="button" class="tg-btn tg-btn-outline tg-btn-sm" id="pg-prev" ' + (qrPage <= 1 ? 'disabled' : '') + '>Previous</button>' +
        '<button type="button" class="tg-btn tg-btn-outline tg-btn-sm" id="pg-next" ' + (qrPage >= totalPages ? 'disabled' : '') + '>Next</button>' +
        '</div>';
      document.getElementById('pg-prev').addEventListener('click', function () { qrPage--; renderFilteredQRs(); });
      document.getElementById('pg-next').addEventListener('click', function () { qrPage++; renderFilteredQRs(); });
    } else {
      pag.style.display = 'none';
    }
  }

  async function downloadQR(id, format) {
    try {
      var res = await fetch('/api/dashboard/qrs/' + id + '/qr/' + format, {
        headers: authHeaders(false),
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Download failed');
      var blob = await res.blob();
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'tagify-qr-' + id + (format === 'highres' ? '-1200px' : '') + '.' + (format === 'svg' ? 'svg' : 'png');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (err) {
      window.TagifyUI.toast(err.message, 'error');
    }
  }

  async function openEditModal(id) {
    try {
      var qr = await api('GET', '/dashboard/qrs/' + id);
      document.getElementById('e-id').value = id;
      document.getElementById('e-name').value = qr.name || '';
      document.getElementById('e-vehicle').value = qr.vehicle_number || '';
      document.getElementById('e-phone1').value = window.TagifyUI.normalizeIndianPhone(qr.phone1 || '');
      document.getElementById('e-phone2').value = window.TagifyUI.normalizeIndianPhone(qr.phone2 || '');
      document.getElementById('e-phone3').value = window.TagifyUI.normalizeIndianPhone(qr.phone3 || '');
      document.getElementById('e-label').value = qr.label || '';
      document.getElementById('e-email').value = qr.email || '';
      document.getElementById('edit-alert').classList.remove('show');
      window.TagifyUI.openModal('edit-modal');
    } catch (err) {
      window.TagifyUI.toast(err.message, 'error');
    }
  }

  async function loadAnalytics() {
    try {
      var data = await api('GET', '/dashboard/analytics?days=' + encodeURIComponent(analyticsDays));
      document.getElementById('analytics-kpis').innerHTML =
        '<div class="tg-card kpi-card"><div class="kpi-label">Total Scans</div><div class="kpi-value" style="color:var(--accent);">' + (data.total_scans || 0) + '</div><div class="kpi-sub">All time across your QRs</div></div>' +
        '<div class="tg-card kpi-card"><div class="kpi-label">Today</div><div class="kpi-value">' + (data.today_scans || 0) + '</div><div class="kpi-sub">Scans today</div></div>' +
        '<div class="tg-card kpi-card"><div class="kpi-label">Last 7 Days</div><div class="kpi-value">' + (data.week_scans || 0) + '</div><div class="kpi-sub">Rolling week</div></div>' +
        '<div class="tg-card kpi-card"><div class="kpi-label">Last 30 Days</div><div class="kpi-value">' + (data.month_scans || 0) + '</div><div class="kpi-sub">Rolling month</div></div>';

      renderSvgBarChart('analytics-daily-chart', data.daily_trends, 'day', 'No scans in selected daily window.');
      renderSvgBarChart('analytics-monthly-chart', data.monthly_trends, 'month', 'No monthly scan records yet.');
      renderDeviceBars('analytics-devices', data.device_breakdown);
      renderScansTable('analytics-recent-table', data.recent_scans);
    } catch (err) {
      window.TagifyUI.toast(err.message, 'error');
    }
  }

  function loadSettings() {
    if (!currentUser) return;
    document.getElementById('s-name').value = currentUser.name || '';
    document.getElementById('s-email').value = currentUser.email || '';
  }

  document.addEventListener('click', async function (e) {
    // Close open download dropdowns if clicking outside
    if (!e.target.closest('.dl-dropdown')) {
      document.querySelectorAll('.dl-menu.open').forEach(function (m) { m.classList.remove('open'); });
    }

    var navBtn = e.target.closest('.dash-nav-btn[data-tab]');
    if (navBtn) { switchTab(navBtn.getAttribute('data-tab')); return; }

    var switchBtn = e.target.closest('[data-switch-tab]');
    if (switchBtn) { switchTab(switchBtn.getAttribute('data-switch-tab')); return; }

    var copyBtn = e.target.closest('[data-copy-target]');
    if (copyBtn) {
      var input = document.getElementById(copyBtn.getAttribute('data-copy-target'));
      if (input) window.TagifyUI.copyText(input.value, 'Link');
      return;
    }

    var actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    var action = actionEl.getAttribute('data-action');
    var id = actionEl.getAttribute('data-id');

    if (action === 'dl-toggle') {
      var menu = document.getElementById('dlmenu-' + id);
      document.querySelectorAll('.dl-menu.open').forEach(function (m) { if (m !== menu) m.classList.remove('open'); });
      if (menu) menu.classList.toggle('open');
    } else if (action === 'download') {
      document.querySelectorAll('.dl-menu.open').forEach(function (m) { m.classList.remove('open'); });
      downloadQR(id, actionEl.getAttribute('data-format'));
    } else if (action === 'edit') {
      openEditModal(id);
    } else if (action === 'toggle') {
      var nextStatus = actionEl.getAttribute('data-status') === 'active' ? 'inactive' : 'active';
      try {
        await api('PATCH', '/dashboard/qrs/' + id + '/status', { status: nextStatus });
        window.TagifyUI.toast('QR ' + nextStatus, 'success');
        loadQRCodes();
      } catch (err) { window.TagifyUI.toast(err.message, 'error'); }
    } else if (action === 'delete') {
      pendingDeleteQrId = id;
      document.getElementById('del-qr-name').textContent = actionEl.getAttribute('data-name') || 'this QR';
      window.TagifyUI.openModal('delete-qr-modal');
    }
  });

  document.addEventListener('DOMContentLoaded', async function () {
    try {
      currentUser = await api('GET', '/auth/me');
      document.getElementById('user-name-display').textContent = currentUser.name || currentUser.email;
      document.getElementById('sidebar-user-email').textContent = currentUser.email;
      loadOverview();
    } catch (e) {
      window.TagifyUI.clearToken();
      window.location.href = '/login';
      return;
    }

    document.getElementById('sidebar-toggle-btn').addEventListener('click', function () {
      document.getElementById('dash-sidebar').classList.add('open');
      document.getElementById('sidebar-backdrop').classList.add('open');
    });
    document.getElementById('sidebar-backdrop').addEventListener('click', closeSidebar);

    document.getElementById('qr-search').addEventListener('input', function () { qrPage = 1; renderFilteredQRs(); });
    document.getElementById('qr-filter-status').addEventListener('change', function () { qrPage = 1; renderFilteredQRs(); });
    document.getElementById('qr-sort').addEventListener('change', function () { qrPage = 1; renderFilteredQRs(); });

    document.querySelectorAll('.range-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.range-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        analyticsDays = btn.getAttribute('data-days');
        loadAnalytics();
      });
    });

    document.getElementById('edit-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var id = document.getElementById('e-id').value;
      var btn = document.getElementById('e-save-btn');
      var alertBox = document.getElementById('edit-alert');
      alertBox.classList.remove('show');
      btn.disabled = true; btn.textContent = 'Saving…';
      var p1Raw = document.getElementById('e-phone1').value.trim();
      var p2Raw = document.getElementById('e-phone2').value.trim();
      var p3Raw = document.getElementById('e-phone3').value.trim();
      if (!window.TagifyUI.isValidIndianMobile(p1Raw) ||
          (p2Raw && !window.TagifyUI.isValidIndianMobile(p2Raw)) ||
          (p3Raw && !window.TagifyUI.isValidIndianMobile(p3Raw))) {
        alertBox.textContent = 'Please enter valid 10-digit Indian mobile numbers (starting with 6–9).';
        alertBox.classList.add('show');
        btn.disabled = false; btn.textContent = 'Save Changes';
        return;
      }
      try {
        await api('PUT', '/dashboard/qrs/' + id, {
          name: document.getElementById('e-name').value.trim(),
          vehicle_number: document.getElementById('e-vehicle').value.trim() || undefined,
          phone1: window.TagifyUI.formatIndianPhoneE164(p1Raw),
          phone2: p2Raw ? window.TagifyUI.formatIndianPhoneE164(p2Raw) : undefined,
          phone3: p3Raw ? window.TagifyUI.formatIndianPhoneE164(p3Raw) : undefined,
          label: document.getElementById('e-label').value.trim() || undefined,
          email: document.getElementById('e-email').value.trim() || undefined
        });
        window.TagifyUI.closeModal('edit-modal');
        window.TagifyUI.toast('QR profile updated', 'success');
        loadQRCodes();
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.add('show');
      } finally { btn.disabled = false; btn.textContent = 'Save Changes'; }
    });

    document.getElementById('del-qr-confirm').addEventListener('click', async function () {
      if (!pendingDeleteQrId) return;
      this.disabled = true; this.textContent = 'Deleting…';
      try {
        await api('DELETE', '/dashboard/qrs/' + pendingDeleteQrId);
        window.TagifyUI.closeModal('delete-qr-modal');
        window.TagifyUI.toast('QR code deleted', 'success');
        loadQRCodes();
      } catch (err) { window.TagifyUI.toast(err.message, 'error'); }
      finally { this.disabled = false; this.textContent = 'Delete QR'; pendingDeleteQrId = null; }
    });

    document.getElementById('create-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = document.getElementById('create-btn');
      var alertBox = document.getElementById('create-alert');
      alertBox.classList.remove('show');
      btn.disabled = true; btn.textContent = 'Generating…';
      try {
        var fd = new FormData(e.target);
        var body = {};
        fd.forEach(function (v, k) { if (v) body[k] = v; });
        if (!window.TagifyUI.isValidIndianMobile(body.phone1 || '') ||
            (body.phone2 && !window.TagifyUI.isValidIndianMobile(body.phone2)) ||
            (body.phone3 && !window.TagifyUI.isValidIndianMobile(body.phone3))) {
          throw new Error('Please enter valid 10-digit Indian mobile numbers (starting with 6–9).');
        }
        body.phone1 = window.TagifyUI.formatIndianPhoneE164(body.phone1);
        if (body.phone2) body.phone2 = window.TagifyUI.formatIndianPhoneE164(body.phone2);
        if (body.phone3) body.phone3 = window.TagifyUI.formatIndianPhoneE164(body.phone3);
        var result = await api('POST', '/register', body);
        createdQRId = result.id;
        createdManageToken = result.manageToken;
        document.getElementById('created-qr-img').src = result.qrCode;
        document.getElementById('create-result').style.display = 'block';
        e.target.reset();
        window.TagifyUI.toast('QR code created and linked to your account', 'success');
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.add('show');
      } finally { btn.disabled = false; btn.textContent = 'Generate QR Code'; }
    });

    document.getElementById('created-dl-png').addEventListener('click', function () {
      if (createdQRId) downloadQR(createdQRId, 'png');
    });
    document.getElementById('created-dl-highres').addEventListener('click', function () {
      if (createdQRId) downloadQR(createdQRId, 'highres');
    });
    document.getElementById('created-dl-svg').addEventListener('click', function () {
      if (createdQRId) downloadQR(createdQRId, 'svg');
    });

    document.getElementById('profile-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        var res = await api('PUT', '/auth/account', {
          name: document.getElementById('s-name').value.trim(),
          email: document.getElementById('s-email').value.trim()
        });
        currentUser = res.user;
        document.getElementById('user-name-display').textContent = currentUser.name || currentUser.email;
        document.getElementById('sidebar-user-email').textContent = currentUser.email;
        window.TagifyUI.toast('Account profile updated', 'success');
      } catch (err) { window.TagifyUI.toast(err.message, 'error'); }
    });

    document.getElementById('password-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await api('PUT', '/auth/account', {
          currentPassword: document.getElementById('s-cur-pwd').value,
          newPassword: document.getElementById('s-new-pwd').value
        });
        e.target.reset();
        window.TagifyUI.toast('Password updated successfully', 'success');
      } catch (err) { window.TagifyUI.toast(err.message, 'error'); }
    });

    document.getElementById('delete-account-open').addEventListener('click', function () {
      document.getElementById('del-acc-pwd').value = '';
      document.getElementById('del-acc-alert').classList.remove('show');
      window.TagifyUI.openModal('delete-account-modal');
    });
    document.getElementById('del-acc-confirm').addEventListener('click', async function () {
      var alertBox = document.getElementById('del-acc-alert');
      alertBox.classList.remove('show');
      this.disabled = true; this.textContent = 'Deleting…';
      try {
        await api('DELETE', '/auth/account', {
          password: document.getElementById('del-acc-pwd').value,
          qrAction: document.getElementById('del-qr-action').value
        });
        window.TagifyUI.clearToken();
        window.location.href = '/?deleted=1';
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.add('show');
        this.disabled = false; this.textContent = 'Delete Account Forever';
      }
    });

    document.getElementById('logout-btn').addEventListener('click', async function () {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      window.TagifyUI.clearToken();
      window.location.href = '/';
    });
  });
})();
