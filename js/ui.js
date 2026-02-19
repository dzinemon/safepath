/* ========================================
   SafePath Analytics — UI Module
   Handles sidebar, toasts, loading spinner,
   and DOM interactions.
   ======================================== */

window.SafePath = window.SafePath || {};

window.SafePath.ui = (function () {
  'use strict';

  /* ---------- DOM refs ---------- */
  const $ = (sel) => document.querySelector(sel);

  const els = {
    sidebar:        $('#sidebar'),
    sidebarToggle:  $('#sidebar-toggle'),
    bufferRadius:   $('#buffer-radius'),
    radiusValue:    $('#radius-value'),
    riskLevel:      $('#risk-level'),
    routeProfile:   $('#route-profile'),
    btnDrawPolygon: $('#btn-draw-polygon'),
    btnDrawPoint:   $('#btn-draw-point'),
    btnDeleteZone:  $('#btn-delete-zone'),
    btnDeleteAll:   $('#btn-delete-all-zones'),
    btnRouteMode:   $('#btn-route-mode'),
    btnRouteDone:   $('#btn-route-done'),
    btnUndoWaypoint:$('#btn-undo-waypoint'),
    btnClearRoute:  $('#btn-clear-route'),
    btnExport:      $('#btn-export'),
    btnImport:      $('#btn-import'),
    analysisPanel:  $('#analysis-panel'),
    statTotalDist:  $('#stat-total-dist'),
    statHigh:       $('#stat-high'),
    statMedium:     $('#stat-medium'),
    statLow:        $('#stat-low'),
    statVerdict:    $('#stat-verdict'),
    loading:        $('#loading'),
    toastContainer: $('#toast-container'),
    infoBox:        $('#info-box'),
    infoBoxText:    $('#info-box-text'),
    infoBoxClose:   $('#info-box-close'),
  };

  /* ---------- Sidebar toggle ---------- */
  function initSidebar() {
    var floatBtn = document.getElementById('sidebar-toggle-float');
    var mapEl = document.getElementById('map');

    // Resize map after sidebar transition ends
    function resizeMap() {
      mapEl.addEventListener('transitionend', function handler() {
        mapEl.removeEventListener('transitionend', handler);
        if (window._safepathMap) window._safepathMap.resize();
      });
      // Fallback in case transitionend doesn't fire
      setTimeout(function () {
        if (window._safepathMap) window._safepathMap.resize();
      }, 350);
    }

    els.sidebarToggle.addEventListener('click', () => {
      els.sidebar.classList.add('collapsed');
      resizeMap();
    });

    if (floatBtn) {
      floatBtn.addEventListener('click', () => {
        els.sidebar.classList.remove('collapsed');
        resizeMap();
      });
    }
  }

  /* ---------- Radius slider ---------- */
  function initRadiusSlider() {
    els.bufferRadius.addEventListener('input', () => {
      els.radiusValue.textContent = els.bufferRadius.value;
    });
  }

  function getBufferRadius() {
    return parseInt(els.bufferRadius.value, 10);
  }

  function setBufferRadius(val) {
    els.bufferRadius.value = val;
    els.radiusValue.textContent = val;
  }

  function setBufferRadiusHint(text) {
    var hint = document.getElementById('buffer-radius-hint');
    if (hint) hint.textContent = text;
  }

  function getRiskLevel() {
    return els.riskLevel.value;
  }

  function getRouteProfile() {
    return els.routeProfile.value;
  }

  /* ---------- Info Box ---------- */
  var infoBoxMessages = {
    route: '📍 Виберіть точку для маршруту. Клікніть на карту, щоб додати точку.',
    polygon: '▰ Виберіть точку зони небезпеки, клікніть два рази щоб завершити.',
    buffer: '● Клікніть на карту, щоб поставити точку буфера.',
  };

  function setInfoBox(mode) {
    var msg = infoBoxMessages[mode] || mode;
    els.infoBoxText.textContent = msg;
    els.infoBox.style.display = 'flex';
    els.infoBox.className = 'info-box info-box-' + mode;
  }

  function hideInfoBox() {
    els.infoBox.style.display = 'none';
  }

  function initInfoBox() {
    if (els.infoBoxClose) {
      els.infoBoxClose.addEventListener('click', function () {
        hideInfoBox();
        // Also cancel any active mode
        if (SafePath.routing && SafePath.routing.isActive()) {
          SafePath.routing.stopRouteMode();
          setRouteModeButton(false);
        }
      });
    }
  }

  /* ---------- Route mode button state ---------- */
  function setRouteModeButton(active) {
    if (els.btnRouteMode) {
      if (active) {
        els.btnRouteMode.classList.add('active');
        els.btnRouteMode.textContent = '📍 Додавання точок...';
        els.btnRouteDone.style.display = '';
      } else {
        els.btnRouteMode.classList.remove('active');
        els.btnRouteMode.textContent = '📍 Прокласти маршрут';
        els.btnRouteDone.style.display = 'none';
      }
    }
  }

  function setUndoEnabled(enabled) {
    if (els.btnUndoWaypoint) {
      els.btnUndoWaypoint.disabled = !enabled;
    }
  }

  /* ---------- Route Hint (legacy compat) ---------- */
  function setRouteHint(text) {
    // no-op now, replaced by info box
  }

  function setRouteButtonEnabled(enabled) {
    els.btnClearRoute.disabled = !enabled;
  }

  /* ---------- Analysis Panel ---------- */
  function showAnalysis(data) {
    els.analysisPanel.style.display = 'block';
    els.statTotalDist.textContent = formatMeters(data.totalDistance);
    els.statHigh.textContent = formatMeters(data.highExposure);
    els.statMedium.textContent = formatMeters(data.mediumExposure);
    els.statLow.textContent = formatMeters(data.lowExposure);

    const totalExposure = data.highExposure + data.mediumExposure + data.lowExposure;
    const pct = data.totalDistance > 0
      ? Math.round((totalExposure / data.totalDistance) * 100)
      : 0;

    let verdictText, verdictClass;
    if (data.highExposure > 0) {
      verdictText = `Небезпечний: ${formatMeters(totalExposure)} у зонах ризику (${pct}%)`;
      verdictClass = 'verdict-danger';
    } else if (data.mediumExposure > 0) {
      verdictText = `Увага: ${formatMeters(totalExposure)} у зонах ризику (${pct}%)`;
      verdictClass = 'verdict-warning';
    } else if (data.lowExposure > 0) {
      verdictText = `Обережно: ${formatMeters(totalExposure)} у зонах ризику (${pct}%)`;
      verdictClass = 'verdict-warning';
    } else {
      verdictText = 'Маршрут безпечний ✓';
      verdictClass = 'verdict-safe';
    }

    els.statVerdict.textContent = verdictText;
    els.statVerdict.className = 'stat-value ' + verdictClass;
  }

  function hideAnalysis() {
    els.analysisPanel.style.display = 'none';
  }

  /* ---------- Loading spinner ---------- */
  function showLoading() {
    els.loading.style.display = 'flex';
  }

  function hideLoading() {
    els.loading.style.display = 'none';
  }

  /* ---------- Toast notifications ---------- */
  function toast(message, type) {
    type = type || 'info';
    var el = document.createElement('div');
    el.className = 'toast toast-' + type;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.3s';
      setTimeout(function () { el.remove(); }, 300);
    }, 3000);
  }

  /* ---------- Helpers ---------- */
  function formatMeters(m) {
    if (m >= 1000) {
      return (m / 1000).toFixed(2) + ' км';
    }
    return Math.round(m) + ' м';
  }

  /* ---------- Event binding helper ---------- */
  function on(elementKey, event, handler) {
    if (els[elementKey]) {
      els[elementKey].addEventListener(event, handler);
    }
  }

  /* ---------- Init ---------- */
  function init() {
    initSidebar();
    initRadiusSlider();
    initInfoBox();
  }

  return {
    init: init,
    els: els,
    on: on,
    getBufferRadius: getBufferRadius,
    setBufferRadius: setBufferRadius,
    setBufferRadiusHint: setBufferRadiusHint,
    getRiskLevel: getRiskLevel,
    getRouteProfile: getRouteProfile,
    setRouteHint: setRouteHint,
    setRouteButtonEnabled: setRouteButtonEnabled,
    setRouteModeButton: setRouteModeButton,
    setUndoEnabled: setUndoEnabled,
    setInfoBox: setInfoBox,
    hideInfoBox: hideInfoBox,
    showAnalysis: showAnalysis,
    hideAnalysis: hideAnalysis,
    showLoading: showLoading,
    hideLoading: hideLoading,
    toast: toast,
    formatMeters: formatMeters,
  };
})();
