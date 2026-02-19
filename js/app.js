/* ========================================
   SafePath Analytics — App Entry Point
   Wires together all modules, initializes
   map, binds UI events to module actions.
   ======================================== */

(function () {
  'use strict';

  var SP = window.SafePath;

  /* ---------- Initialize map ---------- */
  var map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        'osm-tiles': {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        },
      },
      layers: [
        {
          id: 'osm-tiles-layer',
          type: 'raster',
          source: 'osm-tiles',
          minzoom: 0,
          maxzoom: 19,
        },
      ],
    },
    center: [30.52, 50.45], // Kyiv
    zoom: 11,
    maxZoom: 18,
  });

  // Navigation controls
  map.addControl(new maplibregl.NavigationControl(), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

  // Expose map for resize on sidebar toggle
  window._safepathMap = map;

  /* ---------- On map load ---------- */
  map.on('load', function () {
    // Initialize modules
    SP.ui.init();
    SP.dangerZones.init(map);
    SP.routing.init(map);

    // Wire up events
    bindDrawEvents();
    bindUIEvents();
    bindMapEvents();
    bindRouteChangeEvents();

    SP.ui.toast('SafePath Analytics готовий до роботи', 'info');
  });

  /* ---------- Draw events ---------- */
  function bindDrawEvents() {
    map.on('draw.create', SP.dangerZones.onDrawCreate);
    map.on('draw.update', SP.dangerZones.onDrawUpdate);
    map.on('draw.delete', SP.dangerZones.onDrawDelete);
    map.on('draw.selectionchange', SP.dangerZones.onDrawSelectionChange);
  }

  /* ---------- UI button bindings ---------- */
  function bindUIEvents() {
    // Zone drawing — enter mode with info box
    SP.ui.on('btnDrawPolygon', 'click', function () {
      if (SP.routing.isActive()) SP.routing.stopRouteMode();
      SP.dangerZones.startDrawPolygon();
      SP.ui.setInfoBox('polygon');
      map.getContainer().classList.add('map-cursor-crosshair');
      document.getElementById('buffer-radius-group').classList.remove('active');
    });

    SP.ui.on('btnDrawPoint', 'click', function () {
      if (SP.routing.isActive()) SP.routing.stopRouteMode();
      SP.dangerZones.startDrawPoint();
      SP.ui.setInfoBox('buffer');
      map.getContainer().classList.add('map-cursor-crosshair');
      document.getElementById('buffer-radius-group').classList.add('active');
    });

    // Zone management
    SP.ui.on('btnDeleteZone', 'click', SP.dangerZones.deleteSelected);
    SP.ui.on('btnDeleteAll', 'click', function () {
      if (confirm('Видалити всі зони небезпеки?')) {
        SP.dangerZones.deleteAll();
      }
    });

    // Risk level change updates selected zone
    SP.ui.on('riskLevel', 'change', function (e) {
      SP.dangerZones.updateSelectedRiskLevel(e.target.value);
    });

    // Buffer radius slider — resize selected buffer zone in real time
    SP.ui.on('bufferRadius', 'input', function () {
      SP.dangerZones.resizeSelectedBuffer(SP.ui.getBufferRadius());
    });

    // Route mode toggle
    SP.ui.on('btnRouteMode', 'click', function () {
      if (SP.routing.isActive()) {
        SP.routing.stopRouteMode();
        SP.ui.setRouteModeButton(false);
        SP.ui.hideInfoBox();
        map.getContainer().classList.remove('map-cursor-crosshair');
      } else {
        SP.routing.startRouteMode();
        SP.ui.setRouteModeButton(true);
        SP.ui.setInfoBox('route');
        map.getContainer().classList.add('map-cursor-crosshair');
      }
    });

    // Route done
    SP.ui.on('btnRouteDone', 'click', function () {
      SP.routing.stopRouteMode();
      SP.ui.setRouteModeButton(false);
      SP.ui.hideInfoBox();
      map.getContainer().classList.remove('map-cursor-crosshair');
    });

    // Undo last waypoint
    SP.ui.on('btnUndoWaypoint', 'click', function () {
      SP.routing.removeLastWaypoint();
      SP.ui.setUndoEnabled(SP.routing.getWaypointCount() > 0);
    });

    // Clear route
    SP.ui.on('btnClearRoute', 'click', function () {
      SP.routing.clearRoute();
      SP.ui.setRouteModeButton(false);
      SP.ui.hideInfoBox();
      SP.ui.setUndoEnabled(false);
      map.getContainer().classList.remove('map-cursor-crosshair');
    });

    // Route profile change re-fetches route
    SP.ui.on('routeProfile', 'change', function () {
      if (SP.routing.hasRoute()) {
        SP.routing.fetchRoute();
      }
    });

    // Data I/O
    SP.ui.on('btnExport', 'click', SP.dangerZones.exportGeoJSON);
    SP.ui.on('btnImport', 'change', function (e) {
      if (e.target.files && e.target.files[0]) {
        SP.dangerZones.importGeoJSON(e.target.files[0]);
        e.target.value = ''; // reset so same file can be imported again
      }
    });
  }

  /* ---------- Map click for routing ---------- */
  function bindMapEvents() {
    map.on('click', function (e) {
      // Only handle click if routing mode is active and not drawing zones
      if (SP.dangerZones.isDrawing()) return;
      if (!SP.routing.isActive()) return;
      SP.routing.handleMapClick(e);
      SP.ui.setUndoEnabled(SP.routing.getWaypointCount() > 0);
      SP.ui.setRouteButtonEnabled(SP.routing.getWaypointCount() >= 2);
    });

    // Clear cursor class when draw finishes
    map.on('draw.create', function () {
      map.getContainer().classList.remove('map-cursor-crosshair');
      document.getElementById('buffer-radius-group').classList.remove('active');
      SP.ui.hideInfoBox();
    });
  }

  /* ---------- Route & zone change → re-analyze ---------- */
  function bindRouteChangeEvents() {
    // When route changes, run analysis
    SP.routing.onRouteChange(runAnalysis);

    // When danger zones change, re-analyze if route exists
    SP.dangerZones.onChange(function () {
      if (SP.routing.hasRoute()) {
        runAnalysis();
      }
    });
  }

  function runAnalysis() {
    var route = SP.routing.getActiveRoute();
    if (!route) {
      SP.ui.hideAnalysis();
      SP.routing.clearDangerLayers();
      return;
    }

    var zones = SP.dangerZones.getAll();
    var result = SP.riskEngine.analyzeRoute(route, zones);

    // Display danger segments on map
    SP.routing.displayDangerSegments(result.segments);

    // Update sidebar analysis panel
    SP.ui.showAnalysis(result);
  }
})();
