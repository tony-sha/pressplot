import type {
  ChartSpec,
  ChartType,
  ColumnRole,
  DataRow,
  RecommendItem,
  RecommendResult,
} from "../types/index.js";
import { PressPlotError } from "../types/index.js";
import { parseBooleanFlag, parseStrictNumber } from "../utils/number-format.js";
import { detectTimeColumn } from "../utils/time.js";

const STEP_TYPE_VALUES: ReadonlySet<string> = new Set([
  "start",
  "initial",
  "delta",
  "subtotal",
  "total",
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

interface ColumnProfile {
  name: string;
  role: ColumnRole;
  uniqueCount: number;
  nonNullCount: number;
  hasNegative: boolean;
  allPositive: boolean;
  hasAmpersand: boolean;
  sampleValues: string[];
}

function classifyColumn(name: string, rows: readonly DataRow[]): ColumnProfile {
  const rawValues: unknown[] = [];
  const uniqueSet = new Set<string>();
  const sampleValues: string[] = [];
  let nonNull = 0;
  let numOk = 0;
  let boolOk = 0;
  let stepOk = 0;
  let pathOk = 0;
  let hasAmpersand = false;
  let hasNegative = false;
  let allPositive = true;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !Object.prototype.hasOwnProperty.call(row, name)) continue;
    const v = row[name];
    rawValues.push(v);
    if (v === null || v === undefined || v === "") continue;
    nonNull++;
    const str = String(v).trim();
    if (str.length === 0) continue;
    if (!uniqueSet.has(str)) {
      uniqueSet.add(str);
      if (sampleValues.length < 6) sampleValues.push(str);
    }

    const n = parseStrictNumber(v);
    if (n !== null) {
      numOk++;
      if (n < 0) hasNegative = true;
      if (n <= 0) allPositive = false;
    }

    if (parseBooleanFlag(v) !== null) {
      boolOk++;
    }

    if (STEP_TYPE_VALUES.has(str.toLowerCase())) {
      stepOk++;
    }

    if (str.includes("/") && str.split("/").filter((s) => s.trim().length > 0).length >= 2) {
      pathOk++;
    }

    if (str.includes("&") && str.split("&").filter((s) => s.trim().length > 0).length >= 2) {
      hasAmpersand = true;
    }
  }

  let role: ColumnRole = "unknown";
  if (nonNull === 0) {
    role = "unknown";
  } else if (stepOk === nonNull && uniqueSet.size >= 2) {
    role = "stepType";
  } else if (
    boolOk === nonNull &&
    (uniqueSet.size <= 2 ||
      rawValues.some((v) => typeof v === "boolean") ||
      [...uniqueSet].every((s) => s === "0" || s === "1" || s === "true" || s === "false"))
  ) {
    // Distinguish genuine binary flags from generic numeric columns containing only 1/0
    const allExplicitBool = rawValues.every(
      (v) =>
        v === null ||
        v === undefined ||
        v === "" ||
        typeof v === "boolean" ||
        v === 0 ||
        v === 1 ||
        v === "0" ||
        v === "1" ||
        v === "true" ||
        v === "false",
    );
    role = allExplicitBool && nonNull >= 2 ? "boolean" : "numeric";
  } else {
    const timeInfo = detectTimeColumn(rawValues);
    const isLikelyYearTime =
      timeInfo.isTime &&
      (timeInfo.granularity !== "year" ||
        matchName(name, ["year", "yr", "date", "time", "period", "fy"]) ||
        (numOk === 0
          ? true
          : !matchName(name, [
              "val",
              "num",
              "count",
              "rev",
              "cost",
              "price",
              "score",
              "id",
              "ms",
              "qty",
              "size",
              "amount",
              "share",
              "total",
            ]) &&
            rawValues.every((v) => {
              if (v === null || v === undefined || v === "") return true;
              const n = Number(v);
              return n >= 1900 && n <= 2100;
            })));
    if (isLikelyYearTime) {
      role = "time";
    } else if (numOk === nonNull) {
      role = "numeric";
    } else if (pathOk >= Math.ceil(nonNull * 0.6)) {
      role = "path";
    } else {
      role = "category";
    }
  }

  return {
    name,
    role,
    uniqueCount: uniqueSet.size,
    nonNullCount: nonNull,
    hasNegative,
    allPositive,
    hasAmpersand,
    sampleValues,
  };
}

function matchName(name: string, patterns: readonly string[]): boolean {
  const lower = name.toLowerCase();
  for (let i = 0; i < patterns.length; i++) {
    if (lower.includes(patterns[i]!)) return true;
  }
  return false;
}

function matchIntent(intent: string, keywords: readonly string[]): boolean {
  if (!intent) return false;
  const lower = intent.toLowerCase();
  for (let i = 0; i < keywords.length; i++) {
    if (lower.includes(keywords[i]!)) return true;
  }
  return false;
}

function buildStarterSpec(
  type: ChartType,
  data: DataRow[],
  partial: Partial<ChartSpec>,
  defaultTitle: string,
): ChartSpec {
  return {
    schemaVersion: "1.0",
    type,
    title: defaultTitle,
    data,
    ...partial,
  };
}

function addCandidate(
  candidates: Map<ChartType, RecommendItem>,
  type: ChartType,
  score: number,
  rationale: string,
  spec: ChartSpec,
): void {
  const existing = candidates.get(type);
  if (!existing || score > existing.score) {
    candidates.set(type, {
      type,
      score: Math.max(0, Math.min(100, Math.round(score))),
      rationale,
      spec,
    });
  }
}

/**
 * Deterministic 17-chart-type recommender powered by column-role profiling
 * and optional natural-language intent hints. Returns top 2 recommendations
 * with scores, rationales, and directly renderable starter `ChartSpec`s.
 */
export function recommendChart(
  rows: DataRow[],
  intent = "",
): RecommendResult {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new PressPlotError(
      "EMPTY_DATA",
      "recommendChart requires non-empty tabular rows.",
      { field: "data" },
    );
  }

  // Collect ordered column names across sample (bounded scan up to 200 rows)
  const colOrder: string[] = [];
  const colSeen = new Set<string>();
  const scanLimit = Math.min(rows.length, 200);
  for (let i = 0; i < scanLimit; i++) {
    const row = rows[i];
    if (!row) continue;
    const keys = Object.keys(row);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k]!;
      if (FORBIDDEN_KEYS.has(key)) continue;
      if (!colSeen.has(key)) {
        colSeen.add(key);
        colOrder.push(key);
      }
    }
  }

  const profileMap = new Map<string, ColumnProfile>();
  const columnRolesOut: Record<string, ColumnRole> = Object.create(null) as Record<
    string,
    ColumnRole
  >;

  const numericCols: ColumnProfile[] = [];
  const timeCols: ColumnProfile[] = [];
  const boolCols: ColumnProfile[] = [];
  const catCols: ColumnProfile[] = [];
  const pathCols: ColumnProfile[] = [];
  const stepCols: ColumnProfile[] = [];

  for (let i = 0; i < colOrder.length; i++) {
    const col = colOrder[i]!;
    const prof = classifyColumn(col, rows);
    profileMap.set(col, prof);
    columnRolesOut[col] = prof.role;

    switch (prof.role) {
      case "numeric":
        numericCols.push(prof);
        break;
      case "time":
        timeCols.push(prof);
        break;
      case "boolean":
        boolCols.push(prof);
        break;
      case "path":
        pathCols.push(prof);
        break;
      case "stepType":
        stepCols.push(prof);
        break;
      case "category":
        catCols.push(prof);
        break;
      default:
        break;
    }
  }

  const sampleData = rows.slice(0, Math.min(rows.length, 10_000));
  const candidates = new Map<ChartType, RecommendItem>();

  const findByNames = (list: ColumnProfile[], names: readonly string[]) =>
    list.find((c) => matchName(c.name, names));

  // Detect flow / graph structure (source + target + value)
  const srcCol = findByNames(catCols, ["source", "from", "origin", "src", "sender"]);
  const tgtCol = findByNames(catCols, ["target", "to", "dest", "dst", "receiver"]);
  const valCol =
    findByNames(numericCols, ["value", "weight", "flow", "amount", "count", "volume", "share"]) ??
    numericCols[0];

  if (srcCol && tgtCol && srcCol.name !== tgtCol.name && valCol && valCol.allPositive) {
    // Detect whether graph is cyclic or reciprocal (favor chord) vs staged DAG (favor sankey)
    const pairs = new Set<string>();
    const entities = new Set<string>();
    let reciprocal = false;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r) continue;
      const s = String(r[srcCol.name] ?? "").trim();
      const t = String(r[tgtCol.name] ?? "").trim();
      if (!s || !t) continue;
      entities.add(s);
      entities.add(t);
      if (pairs.has(`${t}\0${s}`)) reciprocal = true;
      pairs.add(`${s}\0${t}`);
    }

    const chordIntent = matchIntent(intent, ["chord", "bilateral", "mutual", "relationship", "matrix", "和弦", "双向"]);
    const sankeyIntent = matchIntent(intent, ["sankey", "flow", "funnel", "stage", "conversion", "桑基", "流向", "转化"]);

    const sankeyScore = (reciprocal ? 72 : 92) + (sankeyIntent ? 14 : 0);
    const chordScore =
      (entities.size >= 2 && entities.size <= 14 ? (reciprocal ? 93 : 70) : 45) +
      (chordIntent ? 16 : 0);

    addCandidate(
      candidates,
      "sankey",
      sankeyScore,
      `Detected directed flow columns ("${srcCol.name}" → "${tgtCol.name}") weighted by "${valCol.name}".`,
      buildStarterSpec(
        "sankey",
        sampleData,
        {
          sourceField: srcCol.name,
          targetField: tgtCol.name,
          valueField: valCol.name,
          theme: "monocle",
        },
        `Flow from ${srcCol.name} to ${tgtCol.name}`,
      ),
    );

    if (entities.size >= 2 && entities.size <= 14) {
      addCandidate(
        candidates,
        "chord",
        chordScore,
        reciprocal
          ? `Detected bidirectional links among ${entities.size} entities ("${srcCol.name}" ⇄ "${tgtCol.name}").`
          : `Detected ${entities.size}-entity relationship matrix suitable for chord ribbons.`,
        buildStarterSpec(
          "chord",
          sampleData,
          {
            sourceField: srcCol.name,
            targetField: tgtCol.name,
            valueField: valCol.name,
            theme: "blueprint",
          },
          `Relationship flows across ${entities.size} entities`,
        ),
      );
    }
  }

  // Detect hierarchy (path column OR multi-level category columns)
  if (pathCols.length > 0 && valCol && valCol.allPositive) {
    const pCol = pathCols[0]!;
    addCandidate(
      candidates,
      "sunburst",
      94 + (matchIntent(intent, ["sunburst", "hierarchy", "tree", "breakdown", "旭日", "层级"]) ? 6 : 0),
      `Detected slash-delimited hierarchy column "${pCol.name}" with positive weight "${valCol.name}".`,
      buildStarterSpec(
        "sunburst",
        sampleData,
        {
          pathField: pCol.name,
          valueField: valCol.name,
          theme: "botanical",
        },
        `Hierarchical breakdown by ${pCol.name}`,
      ),
    );
  } else if (
    catCols.length >= 2 &&
    catCols.length <= 4 &&
    valCol &&
    valCol.allPositive &&
    (matchIntent(intent, ["sunburst", "hierarchy", "nested", "level", "旭日", "层级"]) ||
      catCols.every((c) => matchName(c.name, ["level", "cat", "group", "tier", "dept", "region", "sub", "item", "leaf"])))
  ) {
    const levels = catCols.slice(0, 4).map((c) => c.name);
    addCandidate(
      candidates,
      "sunburst",
      88,
      `Detected ${levels.length}-level hierarchical categories (${levels.join(" → ")}) with "${valCol.name}".`,
      buildStarterSpec(
        "sunburst",
        sampleData,
        {
          levels,
          valueField: valCol.name,
          theme: "botanical",
        },
        `Hierarchy across ${levels.join(" / ")}`,
      ),
    );
  }

  // Detect UpSet (multiple boolean columns OR "A&B" combo column)
  const comboCol = catCols.find((c) => c.hasAmpersand);
  if (boolCols.length >= 2 && boolCols.length <= 10) {
    const sets = boolCols.map((c) => c.name);
    addCandidate(
      candidates,
      "upset",
      91 + (matchIntent(intent, ["upset", "venn", "overlap", "intersection", "交集", "韦恩"]) ? 8 : 0),
      `Detected ${sets.length} binary set-membership columns (${sets.slice(0, 4).join(", ")}).`,
      buildStarterSpec(
        "upset",
        sampleData,
        {
          sets,
          theme: "phosphor",
        },
        `Multi-set intersections (${sets.length} sets)`,
      ),
    );
  } else if (comboCol && valCol && !valCol.hasNegative) {
    addCandidate(
      candidates,
      "upset",
      89,
      `Detected "&"-delimited intersection combinations in "${comboCol.name}".`,
      buildStarterSpec(
        "upset",
        sampleData,
        {
          x: comboCol.name,
          y: valCol.name,
          theme: "phosphor",
        },
        `Set intersection breakdown`,
      ),
    );
  }

  // Detect radial-matrix (ring + sector + value)
  const ringCol = findByNames(catCols, ["ring", "layer", "capability", "dimension", "track", "metric"]);
  const sectorCol =
    findByNames(catCols, ["sector", "month", "slice", "angle", "quarter", "hour", "day"]) ??
    timeCols[0];
  if (ringCol && sectorCol && ringCol.name !== sectorCol.name && valCol && !valCol.hasNegative) {
    addCandidate(
      candidates,
      "radial-matrix",
      88 + (matchIntent(intent, ["radial", "polar", "ring", "clock", "环形", "极坐标"]) ? 10 : 0),
      `Detected ring ("${ringCol.name}") × sector ("${sectorCol.name}") polar matrix with "${valCol.name}".`,
      buildStarterSpec(
        "radial-matrix",
        sampleData,
        {
          ringField: ringCol.name,
          sectorField: sectorCol.name,
          y: valCol.name,
          theme: "kyoto",
        },
        `${ringCol.name} by ${sectorCol.name}`,
      ),
    );
  }

  // Detect waterfall (stepType column)
  if (stepCols.length > 0 && catCols.length > 0 && valCol) {
    const xCol = catCols[0]!;
    addCandidate(
      candidates,
      "waterfall",
      95,
      `Detected waterfall role column "${stepCols[0]!.name}" alongside "${xCol.name}" and "${valCol.name}".`,
      buildStarterSpec(
        "waterfall",
        sampleData,
        {
          x: xCol.name,
          y: valCol.name,
          stepType: stepCols[0]!.name,
          theme: "editorial",
        },
        `Bridge breakdown of ${valCol.name}`,
      ),
    );
  }

  // Detect ridgeline (1 category/series + 1 numeric observation column with repeated groups)
  if (catCols.length >= 1 && numericCols.length >= 1) {
    const gCol = catCols[0]!;
    const nCol = numericCols[0]!;
    const avgPerGroup = rows.length / Math.max(1, gCol.uniqueCount);
    const ridgeIntent = matchIntent(intent, ["distribution", "density", "kde", "ridge", "joy", "spread", "分布", "密度", "脊线"]);
    if (
      gCol.uniqueCount >= 2 &&
      gCol.uniqueCount <= 16 &&
      (avgPerGroup >= 4 || ridgeIntent)
    ) {
      addCandidate(
        candidates,
        "ridgeline",
        (ridgeIntent ? 94 : 80) + (numericCols.length === 1 ? 6 : 0),
        `Detected ${gCol.uniqueCount} groups with repeated numeric observations in "${nCol.name}" (ideal for overlapping KDE ridges).`,
        buildStarterSpec(
          "ridgeline",
          sampleData,
          {
            series: gCol.name,
            x: nCol.name,
            theme: "risograph",
          },
          `Distribution of ${nCol.name} across ${gCol.name}`,
        ),
      );
    }
  }

  // Detect time-series charts: line, area, sparkgrid, slope, bump
  if (timeCols.length >= 1 && valCol) {
    const tCol = timeCols[0]!;
    const sCol = catCols[0];
    const periods = tCol.uniqueCount;
    const rankIntent = matchIntent(intent, ["rank", "bump", "position", "standing", "排名", "排位", "位次"]);
    const areaIntent = matchIntent(intent, ["area", "cumulative", "volume", "stack", "面积", "累计"]);
    const sparkIntent = matchIntent(intent, ["spark", "grid", "panel", "small multiple", "网格", "多面板"]);

    if (sCol && sCol.uniqueCount >= 2) {
      if (periods === 2) {
        addCandidate(
          candidates,
          "slope",
          90,
          `Detected exactly 2 time periods in "${tCol.name}" across ${sCol.uniqueCount} series.`,
          buildStarterSpec(
            "slope",
            sampleData,
            {
              x: tCol.name,
              series: sCol.name,
              y: valCol.name,
              theme: "editorial",
            },
            `Change in ${valCol.name} across ${tCol.name}`,
          ),
        );
      } else if (periods >= 3) {
        if (sCol.uniqueCount <= 12 && (rankIntent || matchName(valCol.name, ["rank", "pos", "order"]))) {
          addCandidate(
            candidates,
            "bump",
            93,
            `Detected ${periods} periods × ${sCol.uniqueCount} entities suited for rank-trajectory weaving.`,
            buildStarterSpec(
              "bump",
              sampleData,
              {
                x: tCol.name,
                series: sCol.name,
                y: valCol.name,
                valuesAreRanks: matchName(valCol.name, ["rank", "pos"]),
                theme: "instrument",
              },
              `Rank trajectories of ${sCol.name} over ${tCol.name}`,
            ),
          );
        }
        if (sCol.uniqueCount > 6 || sparkIntent) {
          addCandidate(
            candidates,
            "sparkgrid",
            sparkIntent ? 90 : 82,
            `${sCol.uniqueCount} series over "${tCol.name}" benefit from clean small-multiple panels.`,
            buildStarterSpec(
              "sparkgrid",
              sampleData,
              {
                x: tCol.name,
                series: sCol.name,
                y: valCol.name,
                theme: "editorial",
              },
              `${valCol.name} trends by ${sCol.name}`,
            ),
          );
        }
        addCandidate(
          candidates,
          areaIntent ? "area" : "line",
          areaIntent ? 85 : 86,
          `Detected time column "${tCol.name}" (${periods} periods) with numeric metric "${valCol.name}".`,
          buildStarterSpec(
            areaIntent ? "area" : "line",
            sampleData,
            {
              x: tCol.name,
              series: sCol.name,
              y: valCol.name,
              theme: "editorial",
            },
            `${valCol.name} over ${tCol.name}`,
          ),
        );
      }
    } else if (periods >= 2) {
      addCandidate(
        candidates,
        areaIntent ? "area" : "line",
        88,
        `Detected single time series "${tCol.name}" → "${valCol.name}".`,
        buildStarterSpec(
          areaIntent ? "area" : "line",
          sampleData,
          {
            x: tCol.name,
            y: valCol.name,
            theme: "editorial",
          },
          `${valCol.name} over ${tCol.name}`,
        ),
      );
    }
  }

  // Detect 2-category × 1 positive numeric -> marimekko
  if (catCols.length >= 2 && valCol && !valCol.hasNegative) {
    const c1 = catCols[0]!;
    const c2 = catCols[1]!;
    const mkIntent = matchIntent(intent, ["marimekko", "mosaic", "mekko", "share", "composition", "马赛克", "占比", "结构"]);
    if (
      c1.uniqueCount >= 2 &&
      c1.uniqueCount <= 10 &&
      c2.uniqueCount >= 2 &&
      c2.uniqueCount <= 8 &&
      c1.name !== srcCol?.name
    ) {
      addCandidate(
        candidates,
        "marimekko",
        mkIntent ? 93 : 74,
        `Detected 2D composition ("${c1.name}" × "${c2.name}") weighted by "${valCol.name}".`,
        buildStarterSpec(
          "marimekko",
          sampleData,
          {
            x: c1.name,
            series: c2.name,
            y: valCol.name,
            theme: "architect",
          },
          `${valCol.name} share by ${c1.name} and ${c2.name}`,
        ),
      );
    }
  }

  // Detect 2 numeric columns -> scatter (or dumbbell when 1 category + 2 numeric)
  if (numericCols.length >= 2) {
    const n1 = numericCols[0]!;
    const n2 = numericCols[1]!;
    const scatterIntent = matchIntent(intent, ["scatter", "correlation", "regression", "ols", "vs", "散点", "相关"]);
    const dumbbellIntent = matchIntent(intent, ["dumbbell", "gap", "before", "after", "compare", "哑铃", "对比", "差距"]);

    if (catCols.length >= 1 && catCols[0]!.uniqueCount >= 2 && catCols[0]!.uniqueCount <= 25) {
      const lbl = catCols[0]!;
      addCandidate(
        candidates,
        "dumbbell",
        (dumbbellIntent ? 93 : 76) + (matchName(n1.name, ["before", "start", "old", "prev", "base"]) ? 12 : 0),
        `Detected paired metrics ("${n1.name}" vs "${n2.name}") per "${lbl.name}".`,
        buildStarterSpec(
          "dumbbell",
          sampleData,
          {
            x: lbl.name,
            yStart: n1.name,
            y: n2.name,
            theme: "editorial",
          },
          `Gap between ${n1.name} and ${n2.name} by ${lbl.name}`,
        ),
      );
    }

    addCandidate(
      candidates,
      "scatter",
      scatterIntent ? 92 : 79,
      `Detected two continuous numeric columns ("${n1.name}" vs "${n2.name}").`,
      buildStarterSpec(
        "scatter",
        sampleData,
        {
          x: n1.name,
          y: n2.name,
          series: catCols[0]?.name,
          showTrendline: true,
          theme: "editorial",
        },
        `Relationship between ${n1.name} and ${n2.name}`,
      ),
    );
  }

  // Detect single category + positive numeric -> focal-bubble / bar
  if (catCols.length >= 1 && valCol) {
    const cCol = catCols[0]!;
    const bubbleIntent = matchIntent(intent, ["bubble", "focal", "pack", "share", "ecosystem", "气泡", "聚焦"]);
    const bumpIntent = matchIntent(intent, ["rank", "bump", "排名", "排位"]);
    if (valCol.allPositive && cCol.uniqueCount >= 3 && cCol.uniqueCount <= 60) {
      addCandidate(
        candidates,
        "focal-bubble",
        bubbleIntent ? 92 : cCol.uniqueCount >= 6 ? 71 : 60,
        `Detected ${cCol.uniqueCount} weighted entities with positive "${valCol.name}" (great for area-proportional focal packing).`,
        buildStarterSpec(
          "focal-bubble",
          sampleData,
          {
            x: cCol.name,
            y: valCol.name,
            theme: "editorial",
          },
          `Proportional landscape of ${valCol.name}`,
        ),
      );
    }
    if (catCols.length >= 2 && bumpIntent && catCols[0]!.uniqueCount >= 2) {
      addCandidate(
        candidates,
        "bump",
        89,
        `Intent favors rank trajectories across "${catCols[0]!.name}" for "${catCols[1]!.name}".`,
        buildStarterSpec(
          "bump",
          sampleData,
          {
            x: catCols[0]!.name,
            series: catCols[1]!.name,
            y: valCol.name,
            theme: "instrument",
          },
          `Rank evolution of ${catCols[1]!.name}`,
        ),
      );
    }
    addCandidate(
      candidates,
      "bar",
      cCol.uniqueCount <= 20 ? 73 : 62,
      `Clear categorical comparison of "${valCol.name}" across "${cCol.name}" (zero baseline enforced).`,
      buildStarterSpec(
        "bar",
        sampleData,
        {
          x: cCol.name,
          y: valCol.name,
          sort: "desc",
          theme: "editorial",
        },
        `${valCol.name} by ${cCol.name}`,
      ),
    );
  }

  // Fallback guarantees at least 2 recommendations when data is minimal
  if (candidates.size === 0) {
    const fallbackX = colOrder[0] ?? "x";
    const fallbackY = numericCols[0]?.name ?? colOrder[1] ?? colOrder[0] ?? "y";
    addCandidate(
      candidates,
      "bar",
      50,
      "Default ranked comparison chart with strict zero baseline.",
      buildStarterSpec(
        "bar",
        sampleData,
        { x: fallbackX, y: fallbackY, theme: "editorial" },
        `Comparison of ${fallbackY}`,
      ),
    );
    addCandidate(
      candidates,
      "line",
      42,
      "Sequential trend fallback across ordered records.",
      buildStarterSpec(
        "line",
        sampleData,
        { x: fallbackX, y: fallbackY, theme: "editorial" },
        `Trend of ${fallbackY}`,
      ),
    );
  } else if (candidates.size === 1) {
    const only = [...candidates.values()][0]!;
    const fallbackType: ChartType = only.type === "bar" ? "focal-bubble" : "bar";
    addCandidate(
      candidates,
      fallbackType,
      Math.max(30, only.score - 18),
      "Alternative direct-comparison view for the same dataset.",
      buildStarterSpec(
        fallbackType,
        sampleData,
        {
          x: only.spec.x ?? only.spec.sourceField ?? colOrder[0] ?? "x",
          y: only.spec.y ?? only.spec.valueField ?? valCol?.name ?? colOrder[1] ?? "y",
          theme: "editorial",
        },
        only.spec.title,
      ),
    );
  }

  const ranked = [...candidates.values()]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.type < b.type ? -1 : a.type > b.type ? 1 : 0;
    })
    .slice(0, 2);

  return {
    recommendations: ranked,
    columnRoles: columnRolesOut,
  };
}
