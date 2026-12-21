import type { ThemeTokens } from "./theme.js";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export type TextAnchor = "start" | "middle" | "end";

export type FontKind = "sans" | "serif" | "mono";

export interface TextStyle {
  fontSize: number;
  fontWeight?: number;
  fontFamily?: string;
  fontKind?: FontKind;
  lineHeight?: number;
  letterSpacing?: number;
  italic?: boolean;
  fill?: string;
  anchor?: TextAnchor;
  dominantBaseline?:
    | "auto"
    | "middle"
    | "hanging"
    | "central"
    | "text-before-edge";
}

export interface WrappedText {
  lines: string[];
  width: number;
  height: number;
  lineHeight: number;
  truncated: boolean;
}

export interface FrameBoxes {
  width: number;
  height: number;
  outerPad: number;
  topRule: Rect;
  headerBox: Rect;
  legendBox: Rect;
  plotBox: Rect;
  rightGutter: Rect;
  sidebarBox: Rect;
  footerBox: Rect;
  contentBox: Rect;
}

export interface Label1DInput {
  id: string;
  text: string;
  anchorY: number;
  height: number;
  priority?: number;
  color?: string;
  subtext?: string;
  width?: number;
}

export interface Label1DPlaced {
  id: string;
  text: string;
  anchorY: number;
  y: number;
  height: number;
  width: number;
  displaced: boolean;
  elbowNeeded: boolean;
  color?: string;
  subtext?: string;
}

export type Annotation2DAnchor =
  | "NE"
  | "NW"
  | "SE"
  | "SW"
  | "N"
  | "S"
  | "E"
  | "W";

export interface Annotation2DInput {
  id: string;
  anchorX: number;
  anchorY: number;
  text: string;
  subtext?: string;
  fontSize?: number;
  width?: number;
  height?: number;
  priority?: number;
  kind?: "callout" | "label" | "badge";
  emphasis?: "accent" | "muted" | "alert";
  preferredAnchor?: Annotation2DAnchor;
}

export interface Annotation2DPlaced {
  id: string;
  anchorX: number;
  anchorY: number;
  box: Rect;
  textX: number;
  textY: number;
  textAnchor: TextAnchor;
  lines: string[];
  subtextLines?: string[];
  lineHeight: number;
  anchor: Annotation2DAnchor;
  leaderPath: string;
  emphasis?: "accent" | "muted" | "alert";
  dropped: boolean;
}

export interface ThemeFrameResult {
  svgPrefix: string;
  defsSvg: string;
  backdropSvg: string;
  chromeFrontSvg: string;
  headerSvg: string;
  footerSvg: string;
  styleCss: string;
  rootClass: string;
  idPrefix: string;
  boxes: FrameBoxes;
  theme: ThemeTokens;
  adaptiveDark: boolean;
  darkTheme?: ThemeTokens;
  legendMode?: "top" | "inline" | "none";
}
