"use client";

import { memo, useMemo } from "react";

const WIDTH = 88;
const HEIGHT = 34;
const PAD_X = 2;
const PAD_TOP = 4;
const PAD_BOTTOM = 2;

export const KpiSparkline = memo(function KpiSparkline({
  values,
  fillVar,
  label,
}: {
  values: number[];
  fillVar: string;
  label: string;
}) {
  const { areaPath, linePath, hasNonZero } = useMemo(() => {
    const raw = values.map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0));
    const pts =
      raw.length === 0 ? [0, 0] : raw.length === 1 ? [0, raw[0]] : raw;
    const maxVal = Math.max(...pts, 0);
    const nonZero = maxVal > 0;
    const usableW = WIDTH - PAD_X * 2;
    const usableH = HEIGHT - PAD_TOP - PAD_BOTTOM;
    const stepX = pts.length > 1 ? usableW / (pts.length - 1) : usableW;
    const baseY = HEIGHT - PAD_BOTTOM;

    const coords = pts.map((v, i) => {
      const x = +(PAD_X + i * stepX).toFixed(2);
      const y = nonZero
        ? +(PAD_TOP + usableH * (1 - v / maxVal)).toFixed(2)
        : baseY;
      return [x, y] as const;
    });

    const line = coords
      .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`)
      .join(" ");
    const firstX = coords[0][0];
    const lastX = coords[coords.length - 1][0];
    const area = `${line} L${lastX},${baseY} L${firstX},${baseY} Z`;

    return { areaPath: area, linePath: line, hasNonZero: nonZero };
  }, [values]);

  return (
    <div
      role="img"
      aria-label={label}
      className="neo-spark-reveal h-9 w-[88px] shrink-0 overflow-hidden"
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width={WIDTH}
        height={HEIGHT}
        className="block h-full w-full"
        aria-hidden="true"
      >
        <path
          d={areaPath}
          fill={hasNonZero ? fillVar : "var(--muted)"}
        />
        <path
          d={linePath}
          fill="none"
          stroke="var(--border)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <line
          x1={PAD_X}
          y1={HEIGHT - PAD_BOTTOM}
          x2={WIDTH - PAD_X}
          y2={HEIGHT - PAD_BOTTOM}
          stroke="var(--border)"
          strokeWidth="2"
        />
      </svg>
    </div>
  );
});
