import type {
  Annotation2DAnchor,
  Annotation2DInput,
  Annotation2DPlaced,
  FontKind,
  Point,
  Rect,
  TextAnchor,
} from "../types/index.js";
import { fmtCoord } from "../utils/number-format.js";
import { measureText, wrapText } from "../utils/text-metrics.js";

export interface ObstacleSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Solve2DOptions {
  bounds: Rect;
  reserved?: readonly Rect[];
  obstacles?: readonly Point[];
  segments?: readonly ObstacleSegment[];
  maxAutoLabels?: number;
  fontSize?: number;
  fontKind?: FontKind;
  maxLabelWidth?: number;
  radii?: readonly [number, number];
}

export interface Solve2DResult {
  placed: Annotation2DPlaced[];
  droppedCount: number;
}

const ANCHOR_ORDER: readonly Annotation2DAnchor[] = [
  "NE",
  "NW",
  "SE",
  "SW",
  "N",
  "S",
  "E",
  "W",
];

const MAX_SEGMENT_BUCKETS = 120;

function rectOverlapArea(a: Rect, b: Rect): number {
  const xOverlap = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  );
  if (xOverlap <= 0) return 0;
  const yOverlap = Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  );
  return xOverlap * yOverlap;
}

function inflateRect(r: Rect, pad: number): Rect {
  return {
    x: r.x - pad,
    y: r.y - pad,
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

function downsampleSegments(segments: readonly ObstacleSegment[]): Rect[] {
  if (segments.length === 0) return [];
  const stride = Math.max(1, Math.ceil(segments.length / MAX_SEGMENT_BUCKETS));
  const buckets: Rect[] = [];

  for (let i = 0; i < segments.length; i += stride) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const end = Math.min(segments.length, i + stride);
    for (let j = i; j < end; j++) {
      const s = segments[j]!;
      if (s.x1 < minX) minX = s.x1;
      if (s.x2 < minX) minX = s.x2;
      if (s.x1 > maxX) maxX = s.x1;
      if (s.x2 > maxX) maxX = s.x2;
      if (s.y1 < minY) minY = s.y1;
      if (s.y2 < minY) minY = s.y2;
      if (s.y1 > maxY) maxY = s.y1;
      if (s.y2 > maxY) maxY = s.y2;
    }
    buckets.push({
      x: minX - 2,
      y: minY - 2,
      width: Math.max(4, maxX - minX + 4),
      height: Math.max(4, maxY - minY + 4),
    });
  }

  return buckets;
}

function downsamplePoints(points: readonly Point[]): Rect[] {
  if (points.length === 0) return [];
  const maxPoints = 240;
  const stride = Math.max(1, Math.ceil(points.length / maxPoints));
  const out: Rect[] = [];
  for (let i = 0; i < points.length; i += stride) {
    const p = points[i]!;
    out.push({ x: p.x - 4, y: p.y - 4, width: 8, height: 8 });
  }
  return out;
}

function candidateGeometry(
  anchorX: number,
  anchorY: number,
  anchor: Annotation2DAnchor,
  radius: number,
  boxW: number,
  boxH: number,
): { box: Rect; textAnchor: TextAnchor; textX: number; textY: number } {
  const diag = radius * 0.78;
  let dx = 0;
  let dy = 0;
  let textAnchor: TextAnchor = "start";
  let bx = anchorX;
  let by = anchorY;

  switch (anchor) {
    case "NE":
      dx = diag;
      dy = -diag;
      textAnchor = "start";
      bx = anchorX + dx;
      by = anchorY + dy - boxH;
      break;
    case "NW":
      dx = -diag;
      dy = -diag;
      textAnchor = "end";
      bx = anchorX + dx - boxW;
      by = anchorY + dy - boxH;
      break;
    case "SE":
      dx = diag;
      dy = diag;
      textAnchor = "start";
      bx = anchorX + dx;
      by = anchorY + dy;
      break;
    case "SW":
      dx = -diag;
      dy = diag;
      textAnchor = "end";
      bx = anchorX + dx - boxW;
      by = anchorY + dy;
      break;
    case "N":
      dx = 0;
      dy = -radius;
      textAnchor = "middle";
      bx = anchorX - boxW / 2;
      by = anchorY + dy - boxH;
      break;
    case "S":
      dx = 0;
      dy = radius;
      textAnchor = "middle";
      bx = anchorX - boxW / 2;
      by = anchorY + dy;
      break;
    case "E":
      dx = radius;
      dy = 0;
      textAnchor = "start";
      bx = anchorX + dx;
      by = anchorY - boxH / 2;
      break;
    case "W":
      dx = -radius;
      dy = 0;
      textAnchor = "end";
      bx = anchorX + dx - boxW;
      by = anchorY - boxH / 2;
      break;
  }

  const textX =
    textAnchor === "start"
      ? bx
      : textAnchor === "end"
        ? bx + boxW
        : bx + boxW / 2;
  return {
    box: { x: bx, y: by, width: boxW, height: boxH },
    textAnchor,
    textX,
    textY: by,
  };
}

function clampBoxToBounds(box: Rect, bounds: Rect): Rect {
  const maxX = bounds.x + Math.max(0, bounds.width - box.width);
  const maxY = bounds.y + Math.max(0, bounds.height - box.height);
  return {
    x: Math.max(bounds.x, Math.min(maxX, box.x)),
    y: Math.max(bounds.y, Math.min(maxY, box.y)),
    width: Math.min(box.width, bounds.width),
    height: Math.min(box.height, bounds.height),
  };
}

function buildLeaderPath(anchorX: number, anchorY: number, box: Rect): string {
  const cx = Math.max(box.x, Math.min(box.x + box.width, anchorX));
  const cy = Math.max(box.y, Math.min(box.y + box.height, anchorY));
  const dist = Math.hypot(cx - anchorX, cy - anchorY);
  if (dist < 4) return "";
  return `M ${fmtCoord(anchorX)} ${fmtCoord(anchorY)} L ${fmtCoord(cx)} ${fmtCoord(cy)}`;
}

/**
 * 2D octant annotation & scatter label placer.
 * Evaluates 16 candidates (8 directions × 2 radii) with anchor-aligned bboxes,
 * downsampled obstacle buckets (<= 120), priority drop budget, and hard
 * viewBox clamping so no annotation ever escapes `opts.bounds`.
 */
export function solveLabels2D(
  inputs: readonly Annotation2DInput[],
  opts: Solve2DOptions,
): Solve2DResult {
  if (inputs.length === 0) {
    return { placed: [], droppedCount: 0 };
  }

  const bounds = opts.bounds;
  const maxAutoLabels = opts.maxAutoLabels ?? 25;
  const defaultFontSize = opts.fontSize ?? 11;
  const fontKind = opts.fontKind ?? "sans";
  const maxLabelWidth = opts.maxLabelWidth ?? 160;
  const radii: readonly [number, number] = opts.radii ?? [14, 28];

  const occupied: Rect[] = [];
  if (opts.reserved) {
    for (let i = 0; i < opts.reserved.length; i++) {
      occupied.push(opts.reserved[i]!);
    }
  }
  const segBuckets = opts.segments ? downsampleSegments(opts.segments) : [];
  const ptBuckets = opts.obstacles ? downsamplePoints(opts.obstacles) : [];

  // Sort deterministically: callouts first, then priority desc, then id asc
  const kindRank = (kind?: Annotation2DInput["kind"]): number =>
    kind === "callout" ? 2 : kind === "badge" ? 1 : 0;

  const sorted = [...inputs].sort((a, b) => {
    const ka = kindRank(a.kind);
    const kb = kindRank(b.kind);
    if (ka !== kb) return kb - ka;
    const pa = a.priority ?? 0;
    const pb = b.priority ?? 0;
    if (pa !== pb) return pb - pa;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const placed: Annotation2DPlaced[] = [];
  let autoCount = 0;
  let droppedCount = 0;

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i]!;
    const isExplicit = item.kind === "callout" || item.kind === "badge";
    const fontSize = item.fontSize ?? defaultFontSize;
    const lineHeight = Math.round(fontSize * 1.28);

    const wrapped = wrapText(item.text, maxLabelWidth, fontSize, {
      fontKind,
      lineHeight,
      maxLines: 3,
    });
    const subWrapped = item.subtext
      ? wrapText(item.subtext, maxLabelWidth, Math.max(9, fontSize - 1), {
          fontKind,
          lineHeight: Math.round(Math.max(9, fontSize - 1) * 1.25),
          maxLines: 2,
        })
      : undefined;

    const textW = Math.max(
      wrapped.width,
      subWrapped?.width ?? 0,
      measureText("aa", fontSize, { fontKind }),
    );
    const boxW = Math.min(bounds.width, item.width ?? textW + (isExplicit ? 8 : 2));
    const boxH = Math.min(
      bounds.height,
      item.height ?? wrapped.height + (subWrapped ? subWrapped.height + 2 : 0),
    );

    if (!isExplicit && autoCount >= maxAutoLabels) {
      droppedCount++;
      continue;
    }

    let bestScore = Infinity;
    let bestAnchor: Annotation2DAnchor = item.preferredAnchor ?? "NE";
    let bestBox: Rect = clampBoxToBounds(
      { x: item.anchorX + 8, y: item.anchorY - boxH - 8, width: boxW, height: boxH },
      bounds,
    );
    let bestTextAnchor: TextAnchor = "start";
    let bestHardOverlap = 0;

    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
      const radius = radii[rIdx]!;
      for (let aIdx = 0; aIdx < ANCHOR_ORDER.length; aIdx++) {
        const anchor = ANCHOR_ORDER[aIdx]!;
        const cand = candidateGeometry(
          item.anchorX,
          item.anchorY,
          anchor,
          radius,
          boxW,
          boxH,
        );

        let penalty = rIdx * 18 + aIdx * 0.5;
        if (item.preferredAnchor && anchor !== item.preferredAnchor) {
          penalty += 12;
        }

        // Penalize out-of-bounds before clamping
        const outLeft = Math.max(0, bounds.x - cand.box.x);
        const outTop = Math.max(0, bounds.y - cand.box.y);
        const outRight = Math.max(
          0,
          cand.box.x + cand.box.width - (bounds.x + bounds.width),
        );
        const outBottom = Math.max(
          0,
          cand.box.y + cand.box.height - (bounds.y + bounds.height),
        );
        const outDist = outLeft + outTop + outRight + outBottom;
        if (outDist > 0) {
          penalty += 250 + outDist * 4;
        }

        const clamped = clampBoxToBounds(cand.box, bounds);
        const padded = inflateRect(clamped, 3);

        let hardOverlap = 0;
        for (let k = 0; k < occupied.length; k++) {
          hardOverlap += rectOverlapArea(padded, occupied[k]!);
        }
        penalty += hardOverlap * 12;

        // Soft penalty for line/point obstacles
        for (let k = 0; k < segBuckets.length; k++) {
          penalty += rectOverlapArea(clamped, segBuckets[k]!) * 0.6;
        }
        for (let k = 0; k < ptBuckets.length; k++) {
          penalty += rectOverlapArea(clamped, ptBuckets[k]!) * 0.4;
        }

        if (penalty < bestScore) {
          bestScore = penalty;
          bestAnchor = anchor;
          bestBox = clamped;
          bestTextAnchor = cand.textAnchor;
          bestHardOverlap = hardOverlap;
        }
      }
    }

    // Drop colliding auto-labels; explicit callouts are always retained (clamped)
    if (!isExplicit && bestHardOverlap > 0) {
      droppedCount++;
      continue;
    }

    if (!isExplicit) {
      autoCount++;
    }

    occupied.push(inflateRect(bestBox, 2));

    const textX =
      bestTextAnchor === "start"
        ? bestBox.x + (isExplicit ? 4 : 0)
        : bestTextAnchor === "end"
          ? bestBox.x + bestBox.width - (isExplicit ? 4 : 0)
          : bestBox.x + bestBox.width / 2;

    placed.push({
      id: item.id,
      anchorX: item.anchorX,
      anchorY: item.anchorY,
      box: bestBox,
      textX,
      textY: bestBox.y + fontSize * 0.85,
      textAnchor: bestTextAnchor,
      lines: wrapped.lines,
      subtextLines: subWrapped?.lines,
      lineHeight,
      anchor: bestAnchor,
      leaderPath: buildLeaderPath(item.anchorX, item.anchorY, bestBox),
      emphasis: item.emphasis,
      dropped: false,
    });
  }

  return { placed, droppedCount };
}
