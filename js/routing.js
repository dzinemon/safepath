/* ========================================
   SafePath Analytics — Routing Module
   Multi-waypoint OSRM routing, markers,
   route display, alternative routes.
   ======================================== */

window.SafePath = window.SafePath || {};

window.SafePath.routing = (function () {
  'use strict';

  var OSRM_BASE = 'https://router.project-osrm.org/route/v1';

  var map = null;
  var waypoints = [];      // array of { lng, lat, marker }
  var routes = [];         // array of route GeoJSON LineStrings
  var activeRouteIndex = 0;
  var routeLayerIds = [];
  var routeSourceIds = [];
  var active = false;      // is route-placing mode on?

  // Rate limiting: max 1 OSRM request per second
  var lastRequestTime = 0;

  // Callback when route changes
  var onRouteChangeCallback = null;

  /* ---------- Initialize ---------- */
  function init(mapInstance) {
    map = mapInstance;
  }

  /* ---------- Mode ---------- */
  function startRouteMode() {
    active = true;
    map.getCanvas().style.cursor = 'crosshair';
    SafePath.ui.setInfoBox('route');
    updateWaypointList();
  }

  function stopRouteMode() {
    active = false;
    map.getCanvas().style.cursor = '';
    SafePath.ui.hideInfoBox();
  }

  function isActive() {
    return active;
  }

  /* ---------- Map click handler ---------- */
  function handleMapClick(e) {
    if (!active) return;
    addWaypoint(e.lngLat);
  }

  /* ---------- Waypoint management ---------- */
  function addWaypoint(lngLat) {
    var index = waypoints.length;
    var label = getWaypointLabel(index);

    var el = document.createElement('div');
    el.className = 'route-marker' + (index > 0 ? ' waypoint-mid' : '');
    el.textContent = label;
    el.title = 'ПКМ — видалити точку';

    var marker = new maplibregl.Marker({ element: el, draggable: true })
      .setLngLat([lngLat.lng, lngLat.lat])
      .addTo(map);

    var wp = { lng: lngLat.lng, lat: lngLat.lat, marker: marker };
    waypoints.push(wp);

    // Drag → re-route
    marker.on('dragend', function () {
      var pos = marker.getLngLat();
      wp.lng = pos.lng;
      wp.lat = pos.lat;
      if (waypoints.length >= 2) fetchRoute();
    });

    // Right-click on marker element → remove waypoint
    el.addEventListener('contextmenu', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      removeWaypointByRef(wp);
    });

    updateWaypointList();

    // Auto-fetch if we now have ≥2 points
    if (waypoints.length >= 2) {
      fetchRoute();
    }

    SafePath.ui.setRouteButtonEnabled(true);
  }

  function removeWaypointByRef(wp) {
    var idx = waypoints.indexOf(wp);
    if (idx === -1) return;
    removeWaypoint(idx);
  }

  function removeWaypoint(index) {
    if (index < 0 || index >= waypoints.length) return;

    waypoints[index].marker.remove();
    waypoints.splice(index, 1);

    // Re-label remaining markers
    relabelMarkers();
    updateWaypointList();

    if (waypoints.length >= 2) {
      fetchRoute();
    } else {
      clearRouteLayers();
      clearDangerLayers();
      routes = [];
      activeRouteIndex = 0;
      SafePath.ui.hideAnalysis();
      triggerRouteChange();
    }

    if (waypoints.length === 0) {
      SafePath.ui.setRouteButtonEnabled(false);
    }
  }

  function removeLastWaypoint() {
    if (waypoints.length > 0) {
      removeWaypoint(waypoints.length - 1);
    }
  }

  function getWaypointLabel(index) {
    var labels = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
    return index < labels.length ? labels[index] : (index + 1).toString();
  }

  function relabelMarkers() {
    waypoints.forEach(function (wp, i) {
      var el = wp.marker.getElement();
      el.textContent = getWaypointLabel(i);
      // First marker = origin, last = destination, middle = intermediate
      if (waypoints.length <= 1) {
        el.className = 'route-marker';
      } else if (i === 0) {
        el.className = 'route-marker';
      } else if (i === waypoints.length - 1) {
        el.className = 'route-marker destination';
      } else {
        el.className = 'route-marker waypoint-mid';
      }
    });
  }

  /* ---------- Fetch route from OSRM ---------- */
  function fetchRoute() {
    if (waypoints.length < 2) return;

    var now = Date.now();
    var delay = Math.max(0, 1000 - (now - lastRequestTime));

    SafePath.ui.showLoading();

    setTimeout(function () {
      lastRequestTime = Date.now();
      var profile = SafePath.ui.getRouteProfile();

      // Build coordinate string: lng1,lat1;lng2,lat2;...
      var coords = waypoints.map(function (wp) {
        return wp.lng + ',' + wp.lat;
      }).join(';');

      // Alternatives only work with exactly 2 waypoints
      var altParam = waypoints.length === 2 ? 'true' : 'false';

      var url = OSRM_BASE + '/' + profile + '/' + coords +
        '?geometries=geojson&alternatives=' + altParam +
        '&overview=full&steps=false';

      fetch(url)
        .then(function (res) {
          if (!res.ok) throw new Error('OSRM HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          SafePath.ui.hideLoading();
          if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
            throw new Error('Маршрут не знайдено');
          }
          displayRoutes(data.routes);
        })
        .catch(function (err) {
          SafePath.ui.hideLoading();
          SafePath.ui.toast('Помилка маршруту: ' + err.message, 'error');
          console.error('OSRM error:', err);
        });
    }, delay);
  }

  /* ---------- Display routes on map ---------- */
  function displayRoutes(osrmRoutes) {
    clearRouteLayers();

    routes = [];
    activeRouteIndex = 0;

    osrmRoutes.forEach(function (route, i) {
      var geojson = {
        type: 'Feature',
        properties: {
          distance: route.distance,
          duration: route.duration,
          index: i,
        },
        geometry: route.geometry,
      };
      routes.push(geojson);

      var sourceId = 'route-source-' + i;
      var layerId = 'route-layer-' + i;

      map.addSource(sourceId, {
        type: 'geojson',
        data: geojson,
      });

      var isActive = (i === 0);
      map.addLayer({
        id: layerId,
        type: 'line',
        source: sourceId,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': isActive ? '#3b82f6' : '#94a3b8',
          'line-width': isActive ? 5 : 3,
          'line-opacity': isActive ? 1 : 0.6,
          'line-dasharray': isActive ? [1] : [4, 3],
        },
      });

      routeSourceIds.push(sourceId);
      routeLayerIds.push(layerId);

      if (!isActive) {
        map.on('click', layerId, function () {
          setActiveRoute(i);
        });
        map.on('mouseenter', layerId, function () {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', layerId, function () {
          map.getCanvas().style.cursor = active ? 'crosshair' : '';
        });
      }
    });

    relabelMarkers();
    triggerRouteChange();
  }

  /* ---------- Switch active route ---------- */
  function setActiveRoute(index) {
    if (index < 0 || index >= routes.length) return;
    activeRouteIndex = index;

    routeLayerIds.forEach(function (layerId, i) {
      var isActive = (i === index);
      map.setPaintProperty(layerId, 'line-color', isActive ? '#3b82f6' : '#94a3b8');
      map.setPaintProperty(layerId, 'line-width', isActive ? 5 : 3);
      map.setPaintProperty(layerId, 'line-opacity', isActive ? 1 : 0.6);
      map.setPaintProperty(layerId, 'line-dasharray', isActive ? [1] : [4, 3]);
    });

    triggerRouteChange();
  }

  /* ---------- Get active route ---------- */
  function getActiveRoute() {
    if (routes.length === 0) return null;
    return routes[activeRouteIndex];
  }

  function getAllRoutes() {
    return routes;
  }

  /* ---------- Clear everything ---------- */
  function clearRoute() {
    clearRouteLayers();
    clearDangerLayers();

    routes = [];
    activeRouteIndex = 0;

    waypoints.forEach(function (wp) { wp.marker.remove(); });
    waypoints = [];

    stopRouteMode();
    updateWaypointList();
    SafePath.ui.setRouteButtonEnabled(false);
    SafePath.ui.hideAnalysis();
  }

  function clearRouteLayers() {
    routeLayerIds.forEach(function (id) {
      if (map.getLayer(id)) map.removeLayer(id);
    });
    routeSourceIds.forEach(function (id) {
      if (map.getSource(id)) map.removeSource(id);
    });
    routeLayerIds = [];
    routeSourceIds = [];
  }

  /* ---------- Danger segment layers ---------- */
  var dangerLayerIds = [];
  var dangerSourceIds = [];

  function displayDangerSegments(segments) {
    clearDangerLayers();

    segments.forEach(function (seg, i) {
      var sourceId = 'danger-seg-source-' + i;
      var layerId = 'danger-seg-layer-' + i;

      map.addSource(sourceId, {
        type: 'geojson',
        data: seg.feature,
      });

      var color = '#dc2626';
      if (seg.riskLevel === 'medium') color = '#ea580c';
      if (seg.riskLevel === 'low') color = '#eab308';

      map.addLayer({
        id: layerId,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': color,
          'line-width': 7,
          'line-opacity': 0.85,
        },
      });

      dangerSourceIds.push(sourceId);
      dangerLayerIds.push(layerId);
    });
  }

  function clearDangerLayers() {
    dangerLayerIds.forEach(function (id) {
      if (map.getLayer(id)) map.removeLayer(id);
    });
    dangerSourceIds.forEach(function (id) {
      if (map.getSource(id)) map.removeSource(id);
    });
    dangerLayerIds = [];
    dangerSourceIds = [];
  }

  /* ---------- Waypoint list for sidebar ---------- */
  function updateWaypointList() {
    var container = document.getElementById('waypoint-list');
    if (!container) return;

    container.innerHTML = '';

    if (waypoints.length === 0) {
      container.innerHTML = '<p class="hint">Точок немає</p>';
      return;
    }

    waypoints.forEach(function (wp, i) {
      var row = document.createElement('div');
      row.className = 'waypoint-row';

      var label = document.createElement('span');
      label.className = 'waypoint-label';
      label.textContent = getWaypointLabel(i);

      var coords = document.createElement('span');
      coords.className = 'waypoint-coords';
      coords.textContent = wp.lat.toFixed(4) + ', ' + wp.lng.toFixed(4);

      var removeBtn = document.createElement('button');
      removeBtn.className = 'waypoint-remove';
      removeBtn.textContent = '✕';
      removeBtn.title = 'Видалити точку';
      removeBtn.addEventListener('click', function () {
        removeWaypoint(i);
      });

      row.appendChild(label);
      row.appendChild(coords);
      row.appendChild(removeBtn);
      container.appendChild(row);
    });
  }

  /* ---------- Route change callback ---------- */
  function onRouteChange(cb) {
    onRouteChangeCallback = cb;
  }

  function triggerRouteChange() {
    if (typeof onRouteChangeCallback === 'function') {
      onRouteChangeCallback();
    }
  }

  function hasRoute() {
    return routes.length > 0;
  }

  function getWaypointCount() {
    return waypoints.length;
  }

  /* ---------- Public API ---------- */
  return {
    init: init,
    startRouteMode: startRouteMode,
    stopRouteMode: stopRouteMode,
    isActive: isActive,
    handleMapClick: handleMapClick,
    addWaypoint: addWaypoint,
    removeWaypoint: removeWaypoint,
    removeLastWaypoint: removeLastWaypoint,
    fetchRoute: fetchRoute,
    getActiveRoute: getActiveRoute,
    getAllRoutes: getAllRoutes,
    clearRoute: clearRoute,
    displayDangerSegments: displayDangerSegments,
    clearDangerLayers: clearDangerLayers,
    onRouteChange: onRouteChange,
    hasRoute: hasRoute,
    getWaypointCount: getWaypointCount,
  };
})();
