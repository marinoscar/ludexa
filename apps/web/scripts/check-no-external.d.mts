export declare const SCANNED_EXTENSIONS: string[];
export declare const ALLOWED_HOSTS: string[];
export declare const REQUIRED_FONTS: string[];
export interface ExternalResource {
  kind: string;
  url: string;
}
export declare function findExternalResources(text: string, ext: string, allowedHosts?: readonly string[]): ExternalResource[];
export declare function scanBuild(
  dir: string,
  allowedHosts?: readonly string[],
): { files: number; fonts: string[]; findings: Array<ExternalResource & { file: string }> };
export declare function checkBuild(dir: string): string[];
