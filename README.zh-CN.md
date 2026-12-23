<div align="center">

# PressPlot

**零依赖、确定性的出版级图表与高阶信息图引擎（纯静态 SVG 与自包含交互 HTML）。**

[English](README.md) · [简体中文](README.zh-CN.md) · [在线演练场](https://tony-sha.github.io/pressplot/)

[![npm version](https://img.shields.io/npm/v/pressplot.svg?color=b8292f)](https://www.npmjs.com/package/pressplot)
[![Agent Skill on skills.sh](https://img.shields.io/badge/Agent_Skill-skills.sh-1a1918.svg)](https://skills.sh/tony-sha/pressplot/pressplot)
[![Glama MCP server](https://glama.ai/mcp/servers/tony-sha/pressplot/badges/score.svg)](https://glama.ai/mcp/servers/tony-sha/pressplot)
[![Zero runtime dependencies](https://img.shields.io/badge/dependencies-0-266a47.svg)](package.json)
[![17 Charts x 9 Art Systems](https://img.shields.io/badge/charts-17%20%C3%97%209%20art%20systems-1a1918.svg)](#17-类图型总表)
[![CI](https://github.com/tony-sha/pressplot/actions/workflows/ci.yml/badge.svg)](https://github.com/tony-sha/pressplot/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-4a453f.svg)](LICENSE)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-tony-sha-pressplot-5a6a3ac9/badge.svg)](https://www.tensorblock.co/mcp/servers/github-tony-sha-pressplot-5a6a3ac9)

</div>

PressPlot 将扁平的 JSON 或 CSV 表格直接渲染为 **8 类核心统计图**与 **9 类高阶定制信息图**，覆盖 **9 套独立艺术设计体系**。零运行时依赖、无需 Chromium/无头浏览器、跨平台逐字节确定性输出，并通过同一个包提供 **CLI**、**MCP Server**、**通用 Agent Skill**、**Pi Coding Agent 原生扩展** 以及 **零后端浏览器实时演练场**。

```bash
# 通用 Agent Skill (Claude Code / Codex / Cursor / Gemini CLI / Windsurf / Antigravity)
npx skills add tony-sha/pressplot

# Claude Code 原生插件市场: /plugin marketplace add tony-sha/pressplot && /plugin install pressplot@pressplot
# Pi Coding Agent: pi install npm:pressplot
# MCP Server: npx -y pressplot mcp
```

---

## 5 秒视觉对比：Before vs After

AI 编码助手直接生成的默认图表经常出现标签重叠、柱状图截断零基线、缺少单位与数据来源，以及在 GitHub 深色模式下变成刺眼白块。PressPlot 在纯 TypeScript 中以确定性算法一次解决版式、字体层级、碰撞避让与暗色适配。

| 典型默认 AI 图表输出 | PressPlot（`editorial` 浅色 / `instrument` 深色） |
| :---: | :---: |
| <img alt="典型默认图表，存在标签重叠与信息层级缺失" src="docs/assets/hero-before.svg" width="100%"> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-after-dark.svg"><img alt="PressPlot 出版级图表，具备精确避让端点直标与页脚来源" src="docs/assets/hero-after-light.svg" width="100%"></picture> |

以上图表均为纯静态确定性 SVG —— 无需无头浏览器、不依赖画布栅格化、渲染期零外网字体请求。

---

## 高阶信息图画廊（Bespoke Infographics）

以下每组作品均使用 GitHub 原生 `<picture>` 标签自动匹配浅色/深色外观（`editorial` / `kyoto` / `monocle` / `risograph` / `architect` / `botanical` 配对 `blueprint` / `instrument` / `phosphor`）。

<table>
  <tr>
    <td width="50%" align="center">
      <strong>焦点气泡星图（Focal Bubble）</strong> · <code>editorial</code> / <code>instrument</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/focal-bubble-dark.svg">
        <img alt="焦点气泡星图" src="docs/assets/focal-bubble-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>径向圆盘矩阵（Radial Matrix）</strong> · <code>kyoto</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/radial-matrix-dark.svg">
        <img alt="径向圆盘矩阵图" src="docs/assets/radial-matrix-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>桑基流向图（Sankey Flow）</strong> · <code>monocle</code> / <code>instrument</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sankey-dark.svg">
        <img alt="多阶段桑基流向图" src="docs/assets/sankey-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>多层旭日图（Sunburst）</strong> · <code>botanical</code> / <code>phosphor</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sunburst-dark.svg">
        <img alt="多层旭日层级分区图" src="docs/assets/sunburst-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>双边和弦图（Chord Diagram）</strong> · <code>architect</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/chord-dark.svg">
        <img alt="双边和弦图" src="docs/assets/chord-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>山脊密度分布（Ridgeline KDE）</strong> · <code>risograph</code> / <code>phosphor</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ridgeline-dark.svg">
        <img alt="山脊核密度分布图" src="docs/assets/ridgeline-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>排名变迁丝带（Bump Rank）</strong> · <code>kyoto</code> / <code>instrument</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bump-dark.svg">
        <img alt="排名变迁丝带图" src="docs/assets/bump-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>马赛克面积图（Marimekko）</strong> · <code>architect</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/marimekko-dark.svg">
        <img alt="二维面积比例马赛克图" src="docs/assets/marimekko-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>集合交集矩阵（UpSet Matrix）</strong> · <code>architect</code> / <code>blueprint</code><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/upset-dark.svg">
        <img alt="UpSet 集合交集矩阵图" src="docs/assets/upset-light.svg" width="76%">
      </picture>
    </td>
  </tr>
</table>

### 中英混排与避头尾排版基准（CJK Showcase）

内置等比拉丁/CJK/货币/Emoji 字宽估算器（预留 `1.08×` 跨平台安全余量）与中文禁则换行处理（kinsoku），确保标题、坐标轴、标签在 Linux / macOS / Windows 上都不溢出不重叠：

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cjk-benchmark-dark.svg">
    <img alt="PressPlot 中英混排哑铃基准图" src="docs/assets/cjk-benchmark-light.svg" width="84%">
  </picture>
</p>

### 核心统计图精选

<table>
  <tr>
    <td width="50%" align="center">
      <strong>折线图（1D PAV 精确避让）</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/line-dark.svg">
        <img alt="多序列折线图与 PAV 端点直标" src="docs/assets/line-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>哑铃对比图（Dumbbell）</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dumbbell-dark.svg">
        <img alt="前后基准哑铃对比图" src="docs/assets/dumbbell-light.svg" width="100%">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>瀑布拆解桥（Waterfall）</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/waterfall-dark.svg">
        <img alt="瀑布拆解桥图" src="docs/assets/waterfall-light.svg" width="100%">
      </picture>
    </td>
    <td width="50%" align="center">
      <strong>散点回归图（Scatter + OLS）</strong><br>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/scatter-dark.svg">
        <img alt="气泡散点与 OLS 趋势回归图" src="docs/assets/scatter-light.svg" width="100%">
      </picture>
    </td>
  </tr>
</table>

---

## 10 秒四端上手指南

免安装在线体验全部 17 类图型与 9 套艺术体系：**[tony-sha.github.io/pressplot](https://tony-sha.github.io/pressplot/)**

### 1. CLI（`npx pressplot`）

```bash
# 将 JSON ChartSpec 渲染为纯静态 SVG 或交互式 HTML
npx pressplot render spec.json --theme editorial -o chart.svg
npx pressplot render spec.json --theme auto --format html -o chart.html

# 从 CSV 自动推断推荐图型并出图
npx pressplot from-csv metrics.csv \
  --type auto --x quarter --y latency_ms \
  --title "连接池上线后尾延迟下降 61%" \
  --source "压测样本数据" \
  --theme kyoto -o latency.svg

# 执行 Anti-Slop 质量检查（--strict 在存在 error 时退出码为 2）
npx pressplot lint spec.json --json

# 查看全部 9 套艺术体系，或一键生成浅色/深色成对图库
npx pressplot themes
npx pressplot gallery --out ./docs/assets --pairs

# 编译多图出版级 HTML 报告（stdin/文件上限 4 MiB）
npx pressplot report report.json -o report.html --theme editorial --layout tabs --theme-switch pair --strict
```

### 多图出版报告（`renderReport()`）

将 **1–12 个章节**与 **1–24 幅图版**（含报头元信息、细线 KPI 条、重点评注框与页脚）打包为单文件、零外网依赖、可直接打印导出 PDF 的出版级 HTML 报告：
- **原汁原味的主题切换（`--theme-switch`）：** 默认 `pair` 预渲染主主题及其校准的深浅配对（如 `editorial` ↔ `instrument`、`architect` ↔ `blueprint`）；`none` 输出最精简的单主题版本；`all` 可选预渲染全部 9 套体系。
- **零 DOM ID 冲突：** 每幅图版注入确定性独立哈希种子，同一份报告内放置完全相同的 `ChartSpec` 也不会产生渐变/裁剪 ID 冲突。
- **无障碍与打印就绪：** 内置完整键盘导航 ARIA 杂志标签页（`ArrowLeft`/`ArrowRight`/`Home`/`End` + 全部展开切换）以及 `@media print` 样式（自动展开隐藏章节、隐藏交互条、保护图版不跨页断裂、保留纸张底色）。

完整合成 4 图 `ReportSpec` JSON 配方见 [`skills/pressplot/references/report-cookbook.md`](skills/pressplot/references/report-cookbook.md)。

### 2. MCP Server（Claude Desktop / Cursor / Codex）

支持标准 NDJSON 与 `Content-Length` 双帧 stdio 协议，内置 7 个精选工具：`pressplot_render`、`pressplot_from_data`、`pressplot_critique`、`pressplot_recommend`、`pressplot_themes`、`pressplot_examples`、`pressplot_report`。

```json
{
  "mcpServers": {
    "pressplot": {
      "command": "npx",
      "args": ["-y", "pressplot", "mcp", "--output-dir", "./charts"]
    }
  }
}
```

> **默认关闭写盘的安全沙箱（fail-closed）：** 未传 `--output-dir` 时拒绝一切文件写入（返回 `WRITE_DISABLED`）。启用 `--output-dir` 后，仅允许 `.svg`/`.html` 扩展名，拦截 `..`/符号链接/Windows 保留名，默认 `overwrite: false`，单文件上限 `10 MiB`，并通过 `O_NOFOLLOW` 原子校验真实目标目录。当内联返回值超过 `18 KiB` 时会给出精简提示，建议使用 `outputPath` 避免触发工具输出截断。

### 3. 通用 Agent Skill 与 Claude Code 原生插件（Claude Code / Cursor / Codex）

内置渐进式披露 Skill（`skills/pressplot/SKILL.md` + 17 类图型可直接照抄的最小配方 `skills/pressplot/references/chart-recipes.md`），并支持通过 Claude Code 插件市场一键安装 Skill + MCP Server：

```bash
# 通用 Agent Skill（Claude Code / Cursor / Codex）
npx skills add tony-sha/pressplot
```

```text
# Claude Code 原生插件市场（同时安装 Skill + MCP）
/plugin marketplace add tony-sha/pressplot
/plugin install pressplot@pressplot
```

### 4. Pi Coding Agent 原生扩展

支持 npm 与 GitHub 直接安装，注册 5 个精简工具（`pressplot_render`、`pressplot_from_data`、`pressplot_critique`、`pressplot_recommend`、`pressplot_report`）以及 `/pressplot-themes`、`/pressplot-lint` 斜杠命令。`pressplot_report` 写入 `.html` 文件前需显式设置 `PRESSPLOT_OUTPUT_DIR`（未设置时默认 fail-closed 返回 `WRITE_DISABLED`）：

```bash
pi install npm:pressplot
# 或直接从 GitHub 安装
pi install git:github.com/tony-sha/pressplot
```

---

## 17 类图型总表

所有图型均采用扁平表格字段驱动（JSON 行数组或 RFC 4180 CSV），无需手工构造深层嵌套树结构。

### 8 类核心统计图

| 图型 ID | 必填字段 | 核心确定性特性 |
| --- | --- | --- |
| `bar` | `x`, `y` | 强制零基线校验；`stacked` 正负分离累计；`percent` 拒绝负值并安全处理零和。 |
| `line` | `x`, `y` | 缺失值自动断线、可选 `yLow`/`yHigh` 置信带、`O(n)` PAV 精确避让端点直标与折线引线。 |
| `area` | `x`, `y` | 连续多边形分段、正负分离堆叠，或通过 `yStart` 绘制区间带（与 `stack` 互斥）。 |
| `scatter` | `x`, `y` | `sqrt` 面积比例气泡（`size`）、带守卫的 OLS 线性回归与 R²、2D 八方位避让标注并硬钳位到 viewBox。 |
| `dumbbell` | `x`, `yStart`, `y` | 水平前后对比，支持按 `end`/`start`/`gap`/`delta` 排序与带符号差值徽章。 |
| `waterfall` | `x`, `y`（`subtotal`/`total` 可省略） | 支持 `start`/`delta`/`subtotal`/`total`，自动校验累计平衡并可自动追加净总计柱。 |
| `slope` | `x`（精确 2 期）, `y`, `series` | 左右对称双侧 PAV 端点直标、显式时间顺序优先、`pp`/百分比/绝对差值徽章。 |
| `sparkgrid` | `x`, `y`, `series` | 小多图矩阵（`line`/`area`/`bar`），确定性列数与统一 X/Y 坐标刻度。 |

### 9 类高阶定制信息图

| 图型 ID | 必填字段 | 核心确定性特性 |
| --- | --- | --- |
| `focal-bubble` | `x`, `y`（或 `valueField`） | 核心节点双环聚焦 + 黄金角螺旋排布 + 60 轮确定性碰撞松弛 + 可选右侧指标栏。 |
| `radial-matrix` | `sectorField`（或 `x`）, `ringField`（或 `series`）, `y` | 极坐标同心环、72 刻度外圈仪表盘、气泡半径硬防重叠、支持 `highlightSectors` 高亮扇区。 |
| `sankey` | `sourceField`, `targetField`, `valueField`（或 `y`） | Kahn 拓扑检测环路、双遍重心排序降交叉、可变宽贝塞尔流带与纸色描边直标。 |
| `sunburst` | `pathField` 或 `levels`, `y`（或 `valueField`） | 前缀树圆弧分区（深度 1–4）、自动翻转正立 `<textPath>` 标签、窄切片 1D PAV 外引线标注。 |
| `chord` | `sourceField`, `targetField`, `valueField`（或 `y`） | 比例外弧、双边二次贝塞尔丝带按主导流向上色、右侧头部通道台账。 |
| `ridgeline` | `series`, `x`（原始样本或预分箱 `x`,`y`） | 确定性高斯 KDE（Silverman 带宽规则、96 网格点）、纸色遮罩叠层、P50 中位虚线与 P95 圆点。 |
| `bump` | `x`, `series`, `y` | 丝滑 S 型曲线丝带配纸色镂空描边、起止排名徽章与升降幅标记（支持 `valuesAreRanks`）。 |
| `marimekko` | `x`, `series`, `y` | 二维面积等比例马赛克（宽 = 类别总量、高 = 内部构成），小格子自动门控标签避免溢出。 |
| `upset` | `sets`（2–10 布尔列）或组合 `x`+`y` | 顶部交集柱 + 中部点阵连脊 + 左侧集合总量条三区联动，彻底替代难以阅读的多圆韦恩图。 |

---

## 9 套艺术设计体系总表

每套主题均为完整独立的视觉语法（底纸纹理/SVG 图案、框线图签、字体层级与独立标定的 WCAG AA 对比度：正文/刻度/注释 `>= 4.5:1`，大标题 `>= 3.0:1`）。

| 主题 ID | 类别 | 材质与 `<defs>` 工艺 | 框线与字体语法 | 默认深浅配对 |
| --- | --- | --- | --- | --- |
| `editorial` | 浅色 | 暖象牙纸纹理（`#F8F4EC`） | 顶部绛红导条与细线、衬线标题层级 | `instrument` |
| `kyoto` | 浅色 | 和纸微粒纹理（`#F7F2E7`） | 靛蓝双顶线 + 朱砂印章（`図譜`）、明朝衬线 | `blueprint` |
| `monocle` | 浅色 | 香槟纸纹理（`#F5F2EB`） | `0.8px` 暖金细线、宽字距大写眉题、高对比衬线 | `instrument` |
| `risograph` | 浅色 | 暖印纸底（`#F4F0E6`），叠印混合模式 | `3.5px` 粗黑顶栏、`PLATE` 徽章、几何无衬线 | `phosphor` |
| `architect` | 浅色 | 绘图白纸（`#FCFBF9`）+ 5 种剖面/点阵 `<pattern>` | 工程图框 + `SPEC SHEET / SCALE 1:1` 图签块、单朱红强调 | `blueprint` |
| `botanical` | 浅色 | 羊皮纸纹理（`#FAF6EE`） | 双细铜版框 + 斜体 `PLATE` 编号、矿物色盘 | `phosphor` |
| `blueprint` | 深色 | 普鲁士蓝（`#0D2D59`）+ 主次工程方格 `<pattern>` | 双青色图框 + `DWG` 图签块、等宽字体与琥珀聚焦 | `architect` |
| `instrument` | 深色 | 深空径向渐变 + 点阵背景 + 柔和辉光 | 四角定位角标、青/紫/翡翠精密发光层级 | `editorial` |
| `phosphor` | 深色 | 纯黑（`#0A0D0C`）+ `4px` 扫描线 + 荧光辉光 | 航电角标框、全等宽琥珀与雷达绿遥测风 | `botanical` |
| `auto` | 自适应 | XML 属性固定静态色 + 作用域 `@media (prefers-color-scheme: dark)` | 兼容严格 SVG 查看器与深色网页内嵌 | `instrument` |

---

## 工程取舍、安全性与诚实局限

- **为什么运行时依赖保持为 0（`dependencies: {}`）？** 在默认依赖里塞入 Chromium、Playwright 或原生图形绑定会让安装体积暴涨 100 MB+ 并引入跨平台编译风险。PressPlot 运行时只用纯 TypeScript/ESM（典型 SVG 渲染 `< 50 ms`），本地无头 Chrome 仅作为离线开发与 CI 的视觉量化验收工具。
- **v0.1 明确边界：** 不包含 3D WebGL、GeoJSON/填色地图、非确定性力导向物理仿真、渲染期外网字体请求或运行时 PNG 栅格化。
- **跨平台字宽估算说明：** SVG 最终依赖观看端本机已安装字体，PressPlot 通过内置等比拉丁/CJK/Emoji 宽度表叠加 `1.08×` 保守余量与中文禁则换行避免裁剪与重叠；不同操作系统的字距细节仍可能存在细微差异。
- **确定性与 SVG 兼容：** 纯 UTC ISO-8601 时间解析、纯 JS 区域无关数字格式化、坐标 `-0 → 0` 规整、纯 JS 哈希前缀（`pp-<hash8>-...`）隔离多图 ID，XML 属性中禁止使用 `var()`。
- **安全加固：** `sanitizeXmlText()` 清除 C0 控制字符、XML 非法字符与孤立代理项；零正则 `O(n)` RFC 4180 CSV 解析器全程使用 `Object.create(null)` 与 `Map`/`Set`；交互式 HTML 启用严格 CSP 且零 `innerHTML`；在线演练场通过 `DOMParser('image/svg+xml')` 清洗后安全挂载 SVG。

---

## 相关开源工具

- **[riglint](https://github.com/tony-sha/riglint)** — 零依赖 AI 编程代理配置静态审计工具：量化 Context Tax、检测 Skill 触发冲突与跨代理漂移。

---

## 开源协议

MIT — Copyright (c) 2026 [tony-sha](https://github.com/tony-sha)。详见 [LICENSE](LICENSE) 与 [CHANGELOG.md](CHANGELOG.md)。
