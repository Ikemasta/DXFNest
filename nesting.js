(function (root) {
  "use strict";

  const JOIN = 1e-6;
  const CURVE_ERROR = 0.05;
  const MAX_VERTICES = 10000;
  const UNIT_MM = { 0: 1, 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1000000, 8: 0.0000254, 9: 0.0254, 10: 914.4, 11: 1e-7, 12: 1e-6, 13: 0.001, 14: 100, 15: 10000, 16: 100000, 17: 1e12, 18: 149597870700000, 19: 9.4607304725808e18, 20: 3.0856775814914e19, 21: 1200000 / 3937, 22: 100000 / 3937, 23: 3600000 / 3937, 24: 6336000000 / 3937 };
  const ANNOTATIONS = new Set(["TEXT", "MTEXT", "DIMENSION", "LEADER", "MLEADER", "POINT", "HATCH", "VIEWPORT"]);
  const TAU = Math.PI * 2;
  const point = (x, y) => ({ x, y });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function bounds(points) {
    const box = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    for (const { x, y } of points) {
      box.l = Math.min(box.l, x);
      box.t = Math.min(box.t, y);
      box.r = Math.max(box.r, x);
      box.b = Math.max(box.b, y);
    }
    return box;
  }

  function number(fields, code, fallback) {
    const raw = fields.find(entry => entry[0] === code)?.[1];
    if (raw === undefined && fallback !== undefined) return fallback;
    const value = raw ? Number(raw) : NaN;
    if (!Number.isFinite(value)) throw new Error(`Invalid or missing DXF group ${code}.`);
    return value;
  }

  function circlePoints(center, radius, start, sweep) {
    if (!(radius > 0) || !Number.isFinite(radius) || !Number.isFinite(sweep)) {
      throw new Error("Invalid DXF curve.");
    }
    const angleLimit = Math.min(Math.PI / 4, 4 * Math.asin(Math.sqrt(Math.min(1, CURVE_ERROR / (2 * radius)))));
    const cuts = [0, 1];
    // Include cardinal extrema so the reported dimensions also bound the original curves.
    for (let q = -4; q <= 8; q++) {
      const fraction = (q * Math.PI / 2 - start) / sweep;
      if (fraction > 0 && fraction < 1) cuts.push(fraction);
    }
    cuts.sort((a, b) => a - b);
    const at = (u) => point(center.x + radius * Math.cos(start + sweep * u), center.y + radius * Math.sin(start + sweep * u));
    const points = [at(0)];
    for (let i = 1; i < cuts.length; i++) {
      const count = Math.ceil(Math.abs(sweep * (cuts[i] - cuts[i - 1])) / angleLimit);
      if (points.length + count > MAX_VERTICES) throw new Error("DXF curve is too large to preview at this precision.");
      for (let j = 1; j <= count; j++) points.push(at(cuts[i - 1] + (cuts[i] - cuts[i - 1]) * j / count));
    }
    return points;
  }

  function parseDxf(text) {
    const lines = text.replace(/^\uFEFF/, "").trimEnd().split(/\r\n|\n|\r/);
    const pairs = [];
    if (lines.length % 2) throw new Error("Expected an ASCII DXF with complete group-code pairs.");
    for (let i = 0; i < lines.length; i += 2) {
      if (!/^\d+$/.test(lines[i].trim())) throw new Error("Expected an ASCII DXF; binary DXF is not supported.");
      pairs.push([Number(lines[i]), lines[i + 1].trim()]);
    }
    const section = (name) => {
      const start = pairs.findIndex(([code, value], i) => code === 0 && value === "SECTION" &&
        pairs[i + 1]?.[0] === 2 && pairs[i + 1][1] === name);
      if (start < 0) return [];
      const end = pairs.findIndex(([code, value], i) => i > start && code === 0 && value === "ENDSEC");
      if (end < 0) throw new Error(`Unterminated DXF ${name} section.`);
      return pairs.slice(start + 2, end);
    };
    const header = section("HEADER");
    const unitIndex = header.findIndex(([code, value]) => code === 9 && value === "$INSUNITS");
    const nextVariable = header.findIndex(([code], i) => i > unitIndex && code === 9);
    const unit = unitIndex < 0 ? 0 : number(header.slice(unitIndex + 1, nextVariable < 0 ? header.length : nextVariable), 70);
    const scale = UNIT_MM[unit];
    if (!scale) throw new Error(`Unsupported DXF unit code ${unit}.`);
    const entities = [];
    for (const pair of section("ENTITIES")) {
      if (pair[0] === 0) entities.push({ type: pair[1], fields: [] });
      else if (entities.length) entities[entities.length - 1].fields.push(pair);
    }

    const loops = [], open = [];
    let curveError = 0, vertexCount = 0;
    const xy = (fields, code) => point(number(fields, code) * scale, number(fields, code + 10) * scale);
    const checkPlane = (fields) => {
      if (number(fields, 210, 0) !== 0 || number(fields, 220, 0) !== 0 || number(fields, 230, 1) !== 1) {
        throw new Error("Only flat XY geometry with the default +Z orientation is supported.");
      }
    };
    const add = (path, closed) => {
      if (path.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error("DXF coordinates exceed the supported range.");
      vertexCount += path.length;
      if (vertexCount > MAX_VERTICES) throw new Error(`DXF exceeds ${MAX_VERTICES} outline vertices.`);
      if (closed || distance(path[0], path[path.length - 1]) <= JOIN) {
        if (distance(path[0], path[path.length - 1]) <= JOIN) path.pop();
        loops.push(path);
      } else open.push(path);
    };
    function addPolyline(vertices, closed) {
      if (vertices.length < 2) throw new Error("DXF polyline needs at least two vertices.");
      const path = [vertices[0].p];
      for (let i = 0; i < vertices.length - Number(!closed); i++) {
        const { p: a, bulge } = vertices[i];
        const b = vertices[(i + 1) % vertices.length].p;
        if (!bulge || distance(a, b) <= JOIN) path.push(b);
        else {
          const factor = (1 / bulge - bulge) / 4;
          const center = point((a.x + b.x) / 2 - (b.y - a.y) * factor, (a.y + b.y) / 2 + (b.x - a.x) * factor);
          const start = Math.atan2(a.y - center.y, a.x - center.x);
          const arc = circlePoints(center, distance(center, a), start, 4 * Math.atan(bulge));
          curveError = CURVE_ERROR;
          path.push(...arc.slice(1, -1), b);
        }
        if (path.length > MAX_VERTICES) throw new Error(`DXF exceeds ${MAX_VERTICES} outline vertices.`);
      }
      add(path, closed);
    }

    for (let i = 0; i < entities.length; i++) {
      const { type, fields } = entities[i];
      let vertices;
      if (type === "POLYLINE") {
        vertices = [];
        while (entities[i + 1]?.type === "VERTEX") vertices.push(entities[++i].fields);
        if (entities[i + 1]?.type !== "SEQEND") throw new Error("DXF POLYLINE has no SEQEND.");
        i++;
      }
      const layout = fields.find(([code]) => code === 410)?.[1];
      if (number(fields, 67, 0) !== 0 || (layout && layout.toUpperCase() !== "MODEL") || ANNOTATIONS.has(type)) continue;
      checkPlane(fields);
      if (type === "LINE") {
        if (number(fields, 30, 0) !== number(fields, 31, 0)) throw new Error("A DXF line is not parallel to the XY plane.");
        add([xy(fields, 10), xy(fields, 11)], false);
      } else if (type === "ARC" || type === "CIRCLE") {
        const start = type === "CIRCLE" ? 0 : ((number(fields, 50) % 360 + 360) % 360) * Math.PI / 180;
        const end = type === "CIRCLE" ? TAU : ((number(fields, 51) % 360 + 360) % 360) * Math.PI / 180;
        const sweep = type === "CIRCLE" ? TAU : (end - start + TAU) % TAU;
        if (!sweep) throw new Error("DXF ARC has zero angular length.");
        add(circlePoints(xy(fields, 10), number(fields, 40) * scale, start, sweep), type === "CIRCLE");
        curveError = CURVE_ERROR;
      } else if (type === "LWPOLYLINE") {
        const groups = [];
        for (const entry of fields) {
          if (entry[0] === 10) groups.push([]);
          if (groups.length) groups[groups.length - 1].push(entry);
        }
        addPolyline(groups.map(group => ({ p: xy(group, 10), bulge: number(group, 42, 0) })), !!(number(fields, 70, 0) & 1));
      } else if (type === "POLYLINE") {
        const flags = number(fields, 70, 0);
        if (flags & 126 || vertices.some(v => number(v, 70, 0) & 255)) throw new Error("Only straight/bulged 2D POLYLINE entities are supported.");
        addPolyline(vertices.map(v => ({ p: xy(v, 10), bulge: number(v, 42, 0) })), !!(flags & 1));
      } else {
        throw new Error(`Unsupported DXF entity: ${type}. Flatten blocks and convert unsupported curves to 2D polylines before exporting.`);
      }
    }

    while (open.length) {
      const path = open.pop();
      while (distance(path[0], path[path.length - 1]) > JOIN) {
        const end = path[path.length - 1];
        const index = open.findIndex(p => distance(end, p[0]) <= JOIN || distance(end, p[p.length - 1]) <= JOIN);
        if (index < 0) throw new Error("An outline is open. Join or close all cut contours before exporting.");
        const [next] = open.splice(index, 1);
        if (distance(end, next[0]) > JOIN) next.reverse();
        path.push(...next.slice(1));
      }
      path.pop();
      loops.push(path);
    }
    if (!loops.length) throw new Error("No supported model-space outlines were found.");
    let clean = loops.map(loop => loop.filter((p, i) => distance(p, loop[(i + loop.length - 1) % loop.length]) > JOIN));
    const extent = bounds(clean.flat());
    clean = clean.map(loop => loop.map(p => point(p.x - extent.l, extent.b - p.y)));
    for (const loop of clean) {
      const twiceArea = loop.reduce((area, a, i) => {
        const b = loop[(i + 1) % loop.length];
        return area + a.x * b.y - a.y * b.x;
      }, 0);
      if (loop.length < 3 || !Number.isFinite(twiceArea) || Math.abs(twiceArea) <= JOIN * JOIN) {
        throw new Error("A closed contour has no usable area.");
      }
    }
    validateLoops(clean);
    return { loops: clean, width: extent.r - extent.l, height: extent.b - extent.t, curveError, unitless: unit === 0 };
  }

  function sortedEdges(loops) {
    return loops.flatMap((loop, k) => loop.map((a, j) => {
      const end = loop[(j + 1) % loop.length];
      return { a, end, ...bounds([a, end]), k, j, count: loop.length };
    })).sort((a, b) => a.l - b.l);
  }

  function validateLoops(loops) {
    const edges = sortedEdges(loops);
    for (let i = 0; i < edges.length; i++) {
      const a = edges[i];
      for (let j = i + 1; j < edges.length && edges[j].l <= a.r; j++) {
        const b = edges[j];
        if (a.t > b.b || b.t > a.b) continue;
        if (a.k === b.k && ((a.j + 1) % a.count === b.j || (b.j + 1) % b.count === a.j)) {
          const [first, second] = (a.j + 1) % a.count === b.j ? [a, b] : [b, a];
          const p = first.end, s = first.a, t = second.end;
          if (cross(s, p, t) !== 0 || (s.x - p.x) * (t.x - p.x) + (s.y - p.y) * (t.y - p.y) <= 0) continue;
        } else if (!straddles(a.a, a.end, b.a, b.end) || !straddles(b.a, b.end, a.a, a.end)) continue;
        throw new Error("Contours cross, touch or double back. Clean up the outline before exporting.");
      }
    }
  }

  function orientations(part) {
    const turns = [(x, y) => point(x, y), (x, y) => point(part.height - y, x),
      (x, y) => point(part.width - x, part.height - y), (x, y) => point(y, part.width - x)];
    const seen = new Set();
    return turns.flatMap((turn, i) => {
      const loops = part.loops.map(loop => loop.map(p => turn(p.x, p.y)));
      const size = i % 2 ? [part.height, part.width] : [part.width, part.height];
      const edges = sortedEdges(loops);
      const keyPoint = p => `${p.x.toFixed(7)},${p.y.toFixed(7)}`;
      const key = edges.map(({ a, end }) => [keyPoint(a), keyPoint(end)].sort().join(":")).sort().join(";");
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ loops, edges, width: size[0], height: size[1], angle: i * 90, curveError: part.curveError }];
    });
  }

  function cross(a, b, p) {
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  }

  function straddles(a, b, p, q) {
    const c = cross(a, b, p), d = cross(a, b, q);
    return !c || !d || (c > 0) !== (d > 0);
  }

  function segmentDistanceSquared(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
  }

  function inside(p, loop) {
    let result = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y)) result = !result;
    }
    return result;
  }

  function collides(shape, x, y, other, gap) {
    const dx = other.x - x, dy = other.y - y;
    const target = other.shape;
    const clear = Math.max(JOIN, gap) + shape.curveError + target.curveError - JOIN / 10;
    if (shape.width + clear <= dx || target.width + clear <= -dx ||
        shape.height + clear <= dy || target.height + clear <= -dy) return false;
    const limit = clear * clear;
    for (const a of shape.edges) {
      for (const b of target.edges) {
        if (a.r + clear <= b.l + dx) break;
        if (b.r + dx + clear <= a.l || a.b + clear <= b.t + dy || b.b + dy + clear <= a.t) continue;
        const c = point(b.a.x + dx, b.a.y + dy), d = point(b.end.x + dx, b.end.y + dy);
        if ((cross(a.a, a.end, c) > 0) !== (cross(a.a, a.end, d) > 0) &&
            (cross(c, d, a.a) > 0) !== (cross(c, d, a.end) > 0)) return true;
        if (segmentDistanceSquared(c, a.a, a.end) < limit || segmentDistanceSquared(d, a.a, a.end) < limit ||
            segmentDistanceSquared(a.a, c, d) < limit || segmentDistanceSquared(a.end, c, d) < limit) return true;
      }
    }
    // Treat internal contours as filled for nesting: no parts are placed inside holes.
    return shape.loops.some(([p]) => target.loops.some(loop => inside(point(p.x - dx, p.y - dy), loop))) ||
      target.loops.some(([p]) => shape.loops.some(loop => inside(point(p.x + dx, p.y + dy), loop)));
  }

  function axisCandidates(length, size, anchors) {
    const end = Math.max(0, length - size);
    const coords = new Set([0, end]);
    for (let i = 1; end > 0 && i < 65; i++) coords.add(end * i / 65);
    for (const value of anchors) {
      if (value >= 0 && value <= end) coords.add(value);
    }
    return [...coords].sort((a, b) => a - b);
  }

  async function nest(parts, width, height, gap, inset = 0) {
    const availableWidth = width - inset, availableHeight = height - inset;
    const placed = [], unplaced = [];
    const pending = parts.map(part => ({ part, shapes: orientations(part) }))
      .sort((a, b) => b.part.width * b.part.height - a.part.width * a.part.height);
    let lastYield = Date.now();
    for (const { part, shapes } of pending) {
      for (let copy = 0; copy < part.quantity; copy++) {
        let best;
        for (const shape of shapes) {
          if (shape.width > availableWidth || shape.height > availableHeight) continue;
          const xAnchors = [], yAnchors = [];
          for (const other of placed) {
            const clear = Math.max(JOIN, gap) + shape.curveError + other.shape.curveError;
            xAnchors.push(other.x, other.x + other.shape.width + clear, other.x - shape.width - clear);
            yAnchors.push(other.y, other.y + other.shape.height + clear, other.y - shape.height - clear);
          }
          const xs = axisCandidates(availableWidth, shape.width, xAnchors);
          const ys = axisCandidates(availableHeight, shape.height, yAnchors);
          search: for (const y of ys) {
            if (best && y > best.y) break;
            for (const x of xs) {
              if (best && y === best.y && x >= best.x) break;
              if (!placed.some(other => collides(shape, x, y, other, gap))) {
                best = { x, y, shape, part };
                break search;
              }
              if (Date.now() - lastYield > 24) {
                await new Promise(resolve => setTimeout(resolve, 0));
                lastYield = Date.now();
              }
            }
          }
        }
        if (!best) {
          unplaced.push({ part, quantity: part.quantity - copy });
          break;
        }
        placed.push(best);
      }
    }
    if (!placed.length) return { placed, unplaced };
    const right = Math.max(...placed.map(({ x, shape }) => x + shape.width));
    const top = Math.min(...placed.map(({ y }) => y));
    const dx = Math.max(0, availableWidth - right);
    return { placed: placed.map(p => ({ ...p, x: p.x + dx, y: p.y - top + inset })), unplaced };
  }

  function exportDxf({ height, placed }) {
    const chunks = [];
    const write = (...fields) => chunks.push(fields.join("\r\n") + "\r\n");
    const section = name => write(0, "SECTION", 2, name);
    const table = (name, handle, count) => write(0, "TABLE", 2, name, 5, handle, 330, 0, 100, "AcDbSymbolTable", 70, count);
    const record = (type, handle, owner, subclass, ...fields) =>
      write(0, type, 5, handle, 330, owner, 100, "AcDbSymbolTableRecord", 100, subclass, ...fields);
    const partsLayer = "PART_OUTLINES";
    const spaces = [["*Model_Space", "8", "A", "B"], ["*Paper_Space", "9", "C", "D"]];
    const nextHandle = n => n.toString(16).toUpperCase();
    const firstEntity = 16;
    const entityCount = placed.reduce((count, { shape }) => count + shape.loops.length, 0);
    section("HEADER");
    write(9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 4, 9, "$HANDSEED", 5, nextHandle(firstEntity + entityCount), 0, "ENDSEC");

    section("TABLES");
    table("LTYPE", "1", 1);
    record("LTYPE", "2", "1", "AcDbLinetypeTableRecord", 2, "Continuous", 70, 0, 3, "Solid line", 72, 65, 73, 0, 40, 0);
    write(0, "ENDTAB");
    table("LAYER", "3", 2);
    for (const [name, id] of [["0", "4"], [partsLayer, "6"]]) {
      record("LAYER", id, "3", "AcDbLayerTableRecord", 2, name, 70, 0, 62, 7, 6, "Continuous");
    }
    write(0, "ENDTAB");
    table("BLOCK_RECORD", "7", spaces.length);
    for (const [name, id] of spaces) record("BLOCK_RECORD", id, "7", "AcDbBlockTableRecord", 2, name);
    write(0, "ENDTAB", 0, "ENDSEC");

    section("BLOCKS");
    for (const [name, owner, start, end] of spaces) {
      write(0, "BLOCK", 5, start, 330, owner, 100, "AcDbEntity", 8, 0, 100, "AcDbBlockBegin",
        2, name, 70, 0, 10, 0, 20, 0, 30, 0, 3, name, 1, "");
      write(0, "ENDBLK", 5, end, 330, owner, 100, "AcDbEntity", 8, 0, 100, "AcDbBlockEnd");
    }
    write(0, "ENDSEC");

    section("ENTITIES");
    let handle = firstEntity;
    const polyline = (loop, x, y) => {
      write(0, "LWPOLYLINE", 5, nextHandle(handle++), 330, "8", 100, "AcDbEntity", 8, partsLayer,
        100, "AcDbPolyline", 90, loop.length, 70, 1);
      // The preview's Y axis points down; CAD uses Y up from the sheet's lower left.
      const vertices = [];
      for (const p of loop) vertices.push(10, x + p.x, 20, height - (y + p.y));
      write(...vertices);
    };
    for (const { x, y, shape } of placed) for (const loop of shape.loops) polyline(loop, x, y);
    write(0, "ENDSEC", 0, "EOF");
    return chunks.join("");
  }

  const api = { parseDxf, nest, exportDxf };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Nesting = api;
})(globalThis);
