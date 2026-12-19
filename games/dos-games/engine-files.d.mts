export declare const ENGINE_VERSION: string;
export declare const ENGINE_DIR: string;
export declare function patchEmulators(source: string): string;
export declare function engineFiles(root?: string): { name: string; bytes: Uint8Array }[];
