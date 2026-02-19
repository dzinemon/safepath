/* ========================================
   SafePath Analytics — Risk Engine Module
   Intersection detection, exposure
   calculation, segment classification.
   ======================================== */

window.SafePath = window.SafePath || {};

window.SafePath.riskEngine = (function () {
  'use strict';

  /**
   * Analyze a route against all danger zones.
   *
   * @param {Feature<LineString>} routeFeature - The active route GeoJSON
   * @param {FeatureCollection<Polygon>} dangerZones - All danger zone polygons
   * @returns {Object} { totalDistance, highExposure, mediumExposure, lowExposure, segments }
   */
  function analyzeRoute(routeFeature, dangerZones) {
    var result = {
      totalDistance: 0,
      highExposure: 0,
      mediumExposure: 0,
      lowExposure: 0,
      segments: [],  // { feature, riskLevel, length }
    };

    if (!routeFeature || !routeFeature.geometry) return result;

    // Total route distance in meters
    result.totalDistance = turf.length(routeFeature, { units: 'meters' });

    if (!dangerZones || !dangerZones.features || dangerZones.features.length === 0) {
      return result;
    }

    // Group zones by risk level to avoid double-counting within same level
    var zonesByLevel = { high: [], medium: [], low: [] };

    dangerZones.features.forEach(function (zone) {
      var level = zone.properties.riskLevel ||
                  zone.properties.user_riskLevel ||
                  'high';
      if (zonesByLevel[level]) {
        zonesByLevel[level].push(zone);
      } else {
        zonesByLevel.high.push(zone);
      }
    });

    // For each risk level, calculate exposure
    ['high', 'medium', 'low'].forEach(function (level) {
      var zones = zonesByLevel[level];
      if (zones.length === 0) return;

      // Merge overlapping zones of same level to avoid double-counting
      var merged = mergePolygons(zones);
      if (!merged) return;

      // Wrap in array if single feature
      var mergedZones = merged.type === 'FeatureCollection'
        ? merged.features
        : [merged];

      mergedZones.forEach(function (zone) {
        var exposure = calculateExposure(routeFeature, zone);
        if (exposure.length > 0) {
          result[level + 'Exposure'] += exposure.totalMeters;
          exposure.segments.forEach(function (seg) {
            result.segments.push({
              feature: seg,
              riskLevel: level,
              length: turf.length(seg, { units: 'meters' }),
            });
          });
        }
      });
    });

    return result;
  }

  /**
   * Calculate how much of a route passes through a single polygon.
   *
   * Strategy:
   * 1. Split the route at the polygon boundary using turf.lineSplit
   * 2. For each resulting segment, check if its midpoint is inside the polygon
   * 3. Sum the lengths of "inside" segments
   *
   * @param {Feature<LineString>} route
   * @param {Feature<Polygon>} polygon
   * @returns {Object} { totalMeters, segments (array of inside LineString features), length }
   */
  function calculateExposure(route, polygon) {
    var result = { totalMeters: 0, segments: [], length: 0 };

    if (!route || !polygon) return result;

    // Quick check: does the route interact with this polygon at all?
    try {
      var bbox1 = turf.bbox(route);
      var bbox2 = turf.bbox(polygon);
      if (!bboxOverlap(bbox1, bbox2)) return result;
    } catch (e) {
      // If bbox fails, continue with full analysis
    }

    try {
      var splitResult = turf.lineSplit(route, polygon);
      var segments;

      if (!splitResult || !splitResult.features || splitResult.features.length === 0) {
        // lineSplit returned nothing — route doesn't cross the polygon boundary.
        // Check if the entire route is inside the polygon.
        segments = [route];
      } else {
        segments = splitResult.features;
      }

      segments.forEach(function (segment) {
        if (isSegmentInside(segment, polygon)) {
          var len = turf.length(segment, { units: 'meters' });
          result.totalMeters += len;
          result.segments.push(segment);
        }
      });

      result.length = result.segments.length;
    } catch (err) {
      console.warn('Exposure calculation error:', err);
      // Fallback: use point sampling along the route
      result = fallbackExposure(route, polygon);
    }

    return result;
  }

  /**
   * Check if a line segment is inside a polygon by testing its midpoint.
   */
  function isSegmentInside(segment, polygon) {
    try {
      var len = turf.length(segment, { units: 'meters' });
      if (len < 0.1) return false; // Tiny segment, skip

      var midpoint = turf.along(segment, len / 2, { units: 'meters' });
      return turf.booleanPointInPolygon(midpoint, polygon);
    } catch (e) {
      return false;
    }
  }

  /**
   * Fallback exposure calculation using point sampling.
   * Sample points along the route every ~50m and check if inside polygon.
   */
  function fallbackExposure(route, polygon) {
    var result = { totalMeters: 0, segments: [], length: 0 };
    var totalLen = turf.length(route, { units: 'meters' });
    var step = Math.min(50, totalLen / 20); // ~50m or at least 20 samples
    if (step < 1) step = 1;

    var insideStart = null;
    var coords = route.geometry.coordinates;

    for (var d = 0; d <= totalLen; d += step) {
      var pt = turf.along(route, d, { units: 'meters' });
      var inside = turf.booleanPointInPolygon(pt, polygon);

      if (inside) {
        if (insideStart === null) insideStart = d;
      } else {
        if (insideStart !== null) {
          result.totalMeters += (d - insideStart);
          // Create a segment for visualization
          try {
            var startPt = turf.along(route, insideStart, { units: 'meters' });
            var endPt = turf.along(route, d, { units: 'meters' });
            var seg = turf.lineSlice(startPt, endPt, route);
            result.segments.push(seg);
          } catch (e) {
            // skip segment visualization
          }
          insideStart = null;
        }
      }
    }

    // Handle route ending inside polygon
    if (insideStart !== null) {
      result.totalMeters += (totalLen - insideStart);
      try {
        var startPt2 = turf.along(route, insideStart, { units: 'meters' });
        var endCoord = coords[coords.length - 1];
        var endPt2 = turf.point(endCoord);
        var seg2 = turf.lineSlice(startPt2, endPt2, route);
        result.segments.push(seg2);
      } catch (e) {
        // skip
      }
    }

    result.length = result.segments.length;
    return result;
  }

  /**
   * Merge an array of polygon features into a single (Multi)Polygon
   * to avoid double-counting overlapping zones.
   */
  function mergePolygons(polygons) {
    if (polygons.length === 0) return null;
    if (polygons.length === 1) return polygons[0];

    try {
      var merged = polygons[0];
      for (var i = 1; i < polygons.length; i++) {
        merged = turf.union(
          turf.featureCollection([merged, polygons[i]])
        );
        if (!merged) return polygons[0]; // union failed, use first
      }
      return merged;
    } catch (e) {
      console.warn('Polygon merge failed, analyzing separately:', e);
      // Return as feature collection if merge fails
      return {
        type: 'FeatureCollection',
        features: polygons,
      };
    }
  }

  /**
   * Check if two bounding boxes overlap.
   */
  function bboxOverlap(a, b) {
    // [minX, minY, maxX, maxY]
    return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
  }

  /* ---------- Public API ---------- */
  return {
    analyzeRoute: analyzeRoute,
    calculateExposure: calculateExposure,
  };
})();
