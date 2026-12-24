"use strict";

// Offline single-layer vector encoding based on MeerK40t's MIT-licensed RDJob.
// https://github.com/meerk40t/meerk40t/blob/main/meerk40t/ruida/rdjob.py
const RuidaExport = (() => {
  const corners = {
    "top-left": [false, false], "top-right": [true, false],
    "bottom-left": [false, true], "bottom-right": [true, true]
  };
  const MAX_VERTICES = 200000;
  const area = points => Math.abs(points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return sum + (x - points[0][0]) * (ny - points[0][1]) - (y - points[0][1]) * (nx - points[0][0]);
  }, 0));

  function settingsValid({ origin, speed, power, air }) {
    return Object.hasOwn(corners, origin) && Number.isFinite(speed) && speed >= 0.001 && speed <= 100000 &&
      Number.isFinite(power) && power >= 0 && power <= 100 && typeof air === "boolean";
  }

  function encode({ width, height, placed }, settings) {
    if (!settingsValid(settings)) throw new Error("Select a machine homing corner and enter valid cut settings.");
    if (![width, height].every(value => Number.isFinite(value) && value >= 0.01 && value <= 100000)) {
      throw new Error("Invalid workspace dimensions.");
    }
    const [flipX, flipY] = corners[settings.origin];
    const quantize = (value, limit) => {
      if (!Number.isFinite(value) || value < -1e-8 || value > limit + 1e-8) throw new Error("An outline is outside the workspace.");
      return Math.max(0, Math.min(Math.floor(limit * 1000 + 1e-8), Math.round(value * 1000)));
    };
    let vertexCount = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const paths = [];
    for (const { x, y, shape } of placed) {
      const contours = shape.loops.map(loop => {
        vertexCount += loop.length;
        if (vertexCount > MAX_VERTICES) throw new Error(`RD export supports at most ${MAX_VERTICES} outline vertices.`);
        const points = [];
        for (const p of loop) {
          const px = x + p.x, py = y + p.y;
          const xx = quantize(flipX ? width - px : px, width);
          const yy = quantize(flipY ? height - py : py, height);
          if (points.at(-1)?.[0] !== xx || points.at(-1)?.[1] !== yy) points.push([xx, yy]);
          minX = Math.min(minX, xx);
          minY = Math.min(minY, yy);
          maxX = Math.max(maxX, xx);
          maxY = Math.max(maxY, yy);
        }
        if (points.length > 1 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) points.pop();
        const size = area(points);
        if (points.length < 3 || !size) throw new Error("An outline collapses at the RD coordinate resolution of 0.001 mm.");
        return { points, size };
      });
      // Enclosed contours have smaller area than their enclosing loops.
      contours.sort((a, b) => a.size - b.size);
      for (const { points } of contours) paths.push(points);
    }
    if (!paths.length) throw new Error("There are no placed outlines to save.");

    const bytes = [];
    const write = (...data) => bytes.push(...data);
    const value = n => [28, 21, 14, 7, 0].map(shift => (n >>> shift) & 0x7f);
    const word = n => [(n >>> 7) & 0x7f, n & 0x7f];
    const xy = (x, y) => [...value(x), ...value(y)];
    const lo = xy(minX, minY), hi = xy(maxX, maxY), zero = value(0);
    const speed = value(Math.round(settings.speed * 1000));
    const power = word(Math.floor(settings.power * 0x3fff / 100));
    const once = [0, 1, 0, 1, ...new Array(10).fill(0)];

    write(0xd8, 0x10, 0xe6, 0x01, 0xf0, 0xf1, 0x02, 0, 0xd8, 0);
    write(0xe7, 0x06, ...zero, ...zero, 0xe7, 0x38, 0);
    for (const [tag, point] of [[0x03, lo], [0x07, hi], [0x50, lo], [0x51, hi]]) write(0xe7, tag, ...point);
    write(0xe7, 0x04, ...once, 0xe7, 0x05, 0, 0xc9, 0x04, 0, ...speed);
    write(0xc6, 0x31, 0, ...power, 0xc6, 0x32, 0, ...power);
    write(0xc6, 0x41, 0, 0, 0, 0xc6, 0x42, 0, 0, 0);
    write(0xca, 0x06, 0, ...value(255), 0xca, 0x41, 0, 0);
    for (const [tag, point] of [[0x52, lo], [0x53, hi], [0x61, lo], [0x62, hi]]) write(0xe7, tag, 0, ...point);
    write(0xca, 0x22, 0);
    for (const tag of [0x54, 0x55]) for (const axis of [0, 1]) write(0xe7, tag, axis, ...zero);
    write(0xf1, 0x03, ...zero, ...zero, 0xe7, 0x0a, ...zero);
    write(0xea, 0, 0xe7, 0x60, 0, 0xe7, 0x0b, 0, 0xe7, 0x13, ...lo, 0xe7, 0x17, ...hi);
    write(0xe7, 0x23, ...zero, ...zero, 0xe7, 0x24, 0, 0xe7, 0x08, ...once);
    write(0xca, 0x02, 0, 0xca, 0x01, 0x10, 0xca, 0x01, settings.air ? 0x13 : 0x12, 0xc9, 0x02, ...speed);
    write(0xc6, 0x12, ...zero, 0xc6, 0x13, ...zero, 0xc6, 0x01, ...power, 0xc6, 0x02, ...power);
    write(0xc6, 0x21, 0, 0, 0xc6, 0x22, 0, 0, 0xca, 0x03, 1);

    for (const points of paths) {
      write(0x88, ...xy(...points[0])); // Position with the beam off before each contour.
      for (let i = 1; i <= points.length; i++) write(0xa8, ...xy(...points[i % points.length]));
    }
    write(0xe7, 0, 0xca, 0x01, 0);
    write(0xe5, 0x05, ...value(bytes.reduce((sum, byte) => sum + byte, 0xd7)), 0xd7);
    return Uint8Array.from(bytes, byte => ((((byte & 0x7e) | ((byte & 1) << 7) | (byte >> 7)) ^ 0x88) + 1) & 0xff);
  }

  return { encode, settingsValid };
})();
