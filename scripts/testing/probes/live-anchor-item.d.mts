/** Types for live-anchor-item.mjs, so its test can read it. */
export interface LiveAnchorItem {
  id: string;
  anchored: string;
  line: string;
}

export declare const liveAnchorItems: (registerPath: string, count: number) => LiveAnchorItem[];
export declare const anchoredCountAboveFloor: (gateOutput: string) => number;
