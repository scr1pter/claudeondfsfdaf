export type UnifiedDiffHunk = {
    id: string;
    filePath: string;
    header: string;
    lines: string[];
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
};
export type UnifiedDiffFile = {
    path: string;
    headers: string[];
    hunks: UnifiedDiffHunk[];
    raw: string;
    binary: boolean;
    supportsHunks: boolean;
};
export type UnifiedDiffSelection = {
    hunkIds?: string[];
    files?: string[];
};
export declare function parseUnifiedDiff(diff: string): UnifiedDiffFile[];
export declare function selectUnifiedDiff(diff: string, selection: UnifiedDiffSelection): string;
