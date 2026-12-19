/**
 * Whether this page may run WebAssembly (#172, #170, #171). The engine is WebAssembly; a page whose
 * Content Security Policy lacks 'wasm-unsafe-eval' refuses to compile it. The web
 * server's policy comes from the platform, with Ludexa's WebAssembly opt-in (EnterpriseAppBase #1252, #204); the APK's is the
 * app's own. Compiling the smallest valid module answers it without loading the engine.
 */
const EMPTY_MODULE = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

export async function canRunWasm(wasm: Pick<typeof WebAssembly, 'compile'> | null = globalThis.WebAssembly ?? null): Promise<boolean> {
  if (!wasm) return false;
  try {
    await wasm.compile(EMPTY_MODULE);
    return true;
  } catch {
    return false;
  }
}
