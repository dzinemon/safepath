/* ========================================
   SafePath Analytics — Danger Zones Module
   CRUD for danger zone polygons, buffer
   generation, persistence (localStorage +
   GeoJSON export/import).
   ======================================== */

window.SafePath = window.SafePath || {};

window.SafePath.dangerZones = (function () {
  'use strict';

  var STORAGE_KEY = 'safepath_zones';
  var draw = null;
  var map = null;

  // Pending point for buffer conversion
  var pendingBufferPoint = null;

  // Currently selected buffer zone for radius editing
  var selectedBufferZoneId = null;

  // Guard flag to prevent selectionchange from clearing state during resize
  var _resizing = false;

  /**
   * Returns true if Draw is currently in a drawing mode
   * (not simple_select or direct_select).
   */
  function isDrawing() {
    if (!draw) return false;
    var mode = draw.getMode();
    return mode === 'draw_polygon' || mode === 'draw_point' || mode === 'draw_line_string';
  }

  /* ---------- Custom Draw styles (risk-level colors) ---------- */
  var drawStyles = [
    // Polygon fill — uses user property 'riskLevel'
    {
      id: 'gl-draw-polygon-fill-high',
      type: 'fill',
      filter: ['all',
        ['==', '$type', 'Polygon'],
        ['==', 'user_riskLevel', 'high']
      ],
      paint: {
        'fill-color': 'rgba(255, 0, 0, 0.25)',
        'fill-outline-color': 'rgba(255, 0, 0, 0.8)',
      }
    },
    {
      id: 'gl-draw-polygon-fill-medium',
      type: 'fill',
      filter: ['all',
        ['==', '$type', 'Polygon'],
        ['==', 'user_riskLevel', 'medium']
      ],
      paint: {
        'fill-color': 'rgba(255, 165, 0, 0.25)',
        'fill-outline-color': 'rgba(255, 165, 0, 0.8)',
      }
    },
    {
      id: 'gl-draw-polygon-fill-low',
      type: 'fill',
      filter: ['all',
        ['==', '$type', 'Polygon'],
        ['==', 'user_riskLevel', 'low']
      ],
      paint: {
        'fill-color': 'rgba(255, 255, 0, 0.25)',
        'fill-outline-color': 'rgba(200, 200, 0, 0.8)',
      }
    },
    // Default polygon fill (no riskLevel set yet)
    {
      id: 'gl-draw-polygon-fill-default',
      type: 'fill',
      filter: ['all',
        ['==', '$type', 'Polygon'],
        ['!has', 'user_riskLevel']
      ],
      paint: {
        'fill-color': 'rgba(255, 0, 0, 0.15)',
        'fill-outline-color': 'rgba(255, 0, 0, 0.5)',
      }
    },
    // Polygon stroke — high
    {
      id: 'gl-draw-polygon-stroke-high',
      type: 'line',
      filter: ['all', ['==', '$type', 'Polygon'], ['==', 'user_riskLevel', 'high']],
      paint: {
        'line-color': '#dc2626',
        'line-width': 2,
      }
    },
    // Polygon stroke — medium
    {
      id: 'gl-draw-polygon-stroke-medium',
      type: 'line',
      filter: ['all', ['==', '$type', 'Polygon'], ['==', 'user_riskLevel', 'medium']],
      paint: {
        'line-color': '#ea580c',
        'line-width': 2,
      }
    },
    // Polygon stroke — low
    {
      id: 'gl-draw-polygon-stroke-low',
      type: 'line',
      filter: ['all', ['==', '$type', 'Polygon'], ['==', 'user_riskLevel', 'low']],
      paint: {
        'line-color': '#ca8a04',
        'line-width': 2,
      }
    },
    // Polygon stroke — default (no risk level)
    {
      id: 'gl-draw-polygon-stroke-default',
      type: 'line',
      filter: ['all', ['==', '$type', 'Polygon'], ['!has', 'user_riskLevel']],
      paint: {
        'line-color': '#dc2626',
        'line-width': 2,
        'line-dasharray': [2, 2],
      }
    },
    // Vertex points (for editing)
    {
      id: 'gl-draw-polygon-and-line-vertex-active',
      type: 'circle',
      filter: ['all',
        ['==', 'meta', 'vertex'],
        ['==', '$type', 'Point']
      ],
      paint: {
        'circle-radius': 5,
        'circle-color': '#fff',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#3b82f6'
      }
    },
    // Midpoints
    {
      id: 'gl-draw-polygon-midpoint',
      type: 'circle',
      filter: ['all',
        ['==', 'meta', 'midpoint'],
        ['==', '$type', 'Point']
      ],
      paint: {
        'circle-radius': 3,
        'circle-color': '#3b82f6'
      }
    },
    // Points (standalone markers, briefly shown before buffer conversion)
    {
      id: 'gl-draw-point',
      type: 'circle',
      filter: ['all',
        ['==', '$type', 'Point'],
        ['==', 'meta', 'feature']
      ],
      paint: {
        'circle-radius': 6,
        'circle-color': '#ef4444',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff'
      }
    },
    // Line (for drawing polygon edges in progress)
    {
      id: 'gl-draw-line',
      type: 'line',
      filter: ['all', ['==', '$type', 'LineString']],
      paint: {
        'line-color': '#3b82f6',
        'line-width': 2,
        'line-dasharray': [2, 2]
      }
    }
  ];

  /* ---------- Initialize ---------- */
  function init(mapInstance) {
    map = mapInstance;

    draw = new MapboxDraw({
      displayControlsDefault: false,
      userProperties: true,
      styles: drawStyles
    });

    map.addControl(draw, 'top-right');
    loadFromStorage();
  }

  /* ---------- Drawing modes ---------- */
  function startDrawPolygon() {
    pendingBufferPoint = null;
    draw.changeMode('draw_polygon');
  }

  function startDrawPoint() {
    pendingBufferPoint = true;
    draw.changeMode('draw_point');
  }

  /* ---------- Handle draw events ---------- */
  function onDrawCreate(e) {
    var ui = SafePath.ui;
    var riskLevel = ui.getRiskLevel();

    e.features.forEach(function (feature) {
      if (feature.geometry.type === 'Point' && pendingBufferPoint) {
        // Convert point to buffer polygon
        var radius = ui.getBufferRadius();
        var center = feature.geometry.coordinates; // [lng, lat]
        var buffered = turf.buffer(feature, radius, { units: 'meters', steps: 64 });

        // Remove the original point
        draw.delete(feature.id);

        // Add the buffer polygon with center + radius stored
        buffered.properties = {
          riskLevel: riskLevel,
          bufferRadius: radius,
          bufferCenter: center,
        };
        var ids = draw.add(buffered);

        // Set user properties for styling
        if (ids && ids.length > 0) {
          draw.setFeatureProperty(ids[0], 'riskLevel', riskLevel);
          draw.setFeatureProperty(ids[0], 'bufferRadius', radius);
          draw.setFeatureProperty(ids[0], 'bufferCenter', center);
        }

        ui.toast('Зону буфера створено (' + radius + ' м)', 'success');

        // Auto-select the new buffer zone for immediate radius editing
        if (ids && ids.length > 0) {
          selectedBufferZoneId = ids[0];
          draw.changeMode('simple_select', { featureIds: [ids[0]] });
          document.getElementById('buffer-radius-group').classList.add('active');
          ui.setBufferRadiusHint('Радіус обраної зони. Перетягніть щоб змінити.');
        }
      } else if (feature.geometry.type === 'Polygon') {
        draw.setFeatureProperty(feature.id, 'riskLevel', riskLevel);
        ui.toast('Полігон зони створено', 'success');
      }
    });

    pendingBufferPoint = null;
    saveToStorage();
    triggerChange();
  }

  function onDrawUpdate() {
    saveToStorage();
    triggerChange();
  }

  function onDrawDelete() {
    saveToStorage();
    triggerChange();
  }

  function onDrawSelectionChange(e) {
    if (_resizing) return; // skip intermediate selection events during resize
    var ui = SafePath.ui;
    // When a feature is selected, update risk level dropdown to match
    if (e.features && e.features.length === 1) {
      var feat = e.features[0];
      var level = feat.properties.riskLevel || feat.properties.user_riskLevel;
      if (level) {
        ui.els.riskLevel.value = level;
      }

      // If this is a buffer zone, show its individual radius
      var bufRadius = feat.properties.bufferRadius || feat.properties.user_bufferRadius;
      if (bufRadius) {
        ui.setBufferRadius(bufRadius);
        ui.setBufferRadiusHint('Радіус обраної зони. Перетягніть щоб змінити.');
        document.getElementById('buffer-radius-group').classList.add('active');
        selectedBufferZoneId = feat.id;
      } else {
        ui.setBufferRadiusHint('Це полігон, не буфер. Радіус не застосовується.');
        document.getElementById('buffer-radius-group').classList.remove('active');
        selectedBufferZoneId = null;
      }
    } else {
      // Nothing selected or multi-select
      ui.setBufferRadiusHint('Кожна зона має власний радіус. Оберіть зону, щоб змінити.');
      document.getElementById('buffer-radius-group').classList.remove('active');
      selectedBufferZoneId = null;
    }
  }

  /* ---------- Resize selected buffer zone ---------- */
  function resizeSelectedBuffer(newRadius) {
    if (!selectedBufferZoneId) return;
    var feat = draw.get(selectedBufferZoneId);
    if (!feat) return;

    var center = feat.properties.bufferCenter || feat.properties.user_bufferCenter;
    if (!center) return;

    var riskLevel = feat.properties.riskLevel || feat.properties.user_riskLevel || 'high';

    _resizing = true; // prevent selectionchange from clearing selectedBufferZoneId

    // Build new buffer from stored center
    var pt = turf.point(center);
    var buffered = turf.buffer(pt, newRadius, { units: 'meters', steps: 64 });

    // Remove old, add new
    draw.delete(selectedBufferZoneId);
    buffered.properties = {
      riskLevel: riskLevel,
      bufferRadius: newRadius,
      bufferCenter: center,
    };
    var ids = draw.add(buffered);
    if (ids && ids.length > 0) {
      draw.setFeatureProperty(ids[0], 'riskLevel', riskLevel);
      draw.setFeatureProperty(ids[0], 'bufferRadius', newRadius);
      draw.setFeatureProperty(ids[0], 'bufferCenter', center);
      selectedBufferZoneId = ids[0];
      draw.changeMode('simple_select', { featureIds: [ids[0]] });
    }

    _resizing = false;

    saveToStorage();
    triggerChange();
  }

  /* ---------- Delete selected ---------- */
  function deleteSelected() {
    var selected = draw.getSelectedIds();
    if (selected.length === 0) {
      SafePath.ui.toast('Оберіть зону для видалення', 'info');
      return;
    }
    draw.delete(selected);
    saveToStorage();
    triggerChange();
    SafePath.ui.toast('Зону видалено', 'success');
  }

  function deleteAll() {
    draw.deleteAll();
    saveToStorage();
    triggerChange();
    SafePath.ui.toast('Усі зони видалено', 'success');
  }

  /* ---------- Update risk level of selected feature ---------- */
  function updateSelectedRiskLevel(level) {
    var selected = draw.getSelectedIds();
    selected.forEach(function (id) {
      draw.setFeatureProperty(id, 'riskLevel', level);
    });
    if (selected.length > 0) {
      // Force re-render by doing a set-back
      var all = draw.getAll();
      draw.set(all);
      saveToStorage();
      triggerChange();
    }
  }

  /* ---------- Get all danger zone polygons ---------- */
  function getAll() {
    if (!draw) return { type: 'FeatureCollection', features: [] };
    var all = draw.getAll();
    // Only return polygons (exclude any stray points/lines)
    return {
      type: 'FeatureCollection',
      features: all.features.filter(function (f) {
        return f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon';
      })
    };
  }

  /* ---------- Persistence ---------- */
  function saveToStorage() {
    try {
      var data = draw.getAll();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn('Failed to save zones:', err);
    }
  }

  function loadFromStorage() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var fc = JSON.parse(raw);
      if (fc && fc.type === 'FeatureCollection' && fc.features) {
        draw.set(fc);
        // Restore user properties for styling and buffer data
        fc.features.forEach(function (f) {
          if (f.id && f.properties) {
            if (f.properties.riskLevel) {
              draw.setFeatureProperty(f.id, 'riskLevel', f.properties.riskLevel);
            }
            if (f.properties.bufferRadius) {
              draw.setFeatureProperty(f.id, 'bufferRadius', f.properties.bufferRadius);
            }
            if (f.properties.bufferCenter) {
              draw.setFeatureProperty(f.id, 'bufferCenter', f.properties.bufferCenter);
            }
          }
        });
      }
    } catch (err) {
      console.warn('Failed to load zones:', err);
    }
  }

  /* ---------- GeoJSON Export / Import ---------- */
  function exportGeoJSON() {
    var fc = draw.getAll();
    var blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'safepath-zones.geojson';
    a.click();
    URL.revokeObjectURL(url);
    SafePath.ui.toast('Зони експортовано', 'success');
  }

  function importGeoJSON(file) {
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var parsed = JSON.parse(e.target.result);
        var fc;

        if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)) {
          // Already a FeatureCollection
          fc = parsed;
        } else if (parsed.type === 'Feature' && parsed.geometry) {
          // Single Feature — wrap in a FeatureCollection
          fc = { type: 'FeatureCollection', features: [parsed] };
        } else if (parsed.type && parsed.coordinates) {
          // Raw Geometry — wrap in Feature then FeatureCollection
          fc = {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', geometry: parsed, properties: {} }]
          };
        } else {
          throw new Error('Невідомий формат GeoJSON');
        }

        // Filter to only polygon-like geometries
        fc.features = fc.features.filter(function (f) {
          return f.geometry &&
            (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon');
        });

        if (fc.features.length === 0) {
          throw new Error('Файл не містить полігонів');
        }

        // Assign riskLevel if missing
        fc.features.forEach(function (f) {
          if (!f.properties) f.properties = {};
          if (!f.properties.riskLevel) {
            f.properties.riskLevel = SafePath.ui.getRiskLevel();
          }
        });

        // Add imported features to existing ones (don't replace)
        var existing = draw.getAll();
        fc.features.forEach(function (f) {
          var ids = draw.add(f);
          if (ids && ids.length > 0) {
            draw.setFeatureProperty(ids[0], 'riskLevel', f.properties.riskLevel);
          }
        });

        saveToStorage();
        triggerChange();
        SafePath.ui.toast('Зони імпортовано (' + fc.features.length + ')', 'success');
      } catch (err) {
        SafePath.ui.toast('Помилка імпорту: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
  }

  /* ---------- Change callback ---------- */
  var onChangeCallback = null;

  function onChange(cb) {
    onChangeCallback = cb;
  }

  function triggerChange() {
    if (typeof onChangeCallback === 'function') {
      onChangeCallback();
    }
  }

  /* ---------- Public API ---------- */
  return {
    init: init,
    startDrawPolygon: startDrawPolygon,
    startDrawPoint: startDrawPoint,
    onDrawCreate: onDrawCreate,
    onDrawUpdate: onDrawUpdate,
    onDrawDelete: onDrawDelete,
    onDrawSelectionChange: onDrawSelectionChange,
    deleteSelected: deleteSelected,
    deleteAll: deleteAll,
    updateSelectedRiskLevel: updateSelectedRiskLevel,
    resizeSelectedBuffer: resizeSelectedBuffer,
    getAll: getAll,
    exportGeoJSON: exportGeoJSON,
    importGeoJSON: importGeoJSON,
    onChange: onChange,
    isDrawing: isDrawing,
  };
})();
