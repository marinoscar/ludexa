/**
 * The import's checks off the main thread (#96): the archive arrives as a
 * transferred buffer, `validatePackArchive` reads it, and the files go back as
 * transferred buffers. The worker reads nothing else, stores nothing and has
 * no network use; it is same-origin, as the Content Security Policy requires.
 */
import { PackImportError, validatePackArchive } from './import';

interface Request {
  readonly archive: ArrayBuffer;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  void validatePackArchive(new Uint8Array(event.data.archive), { onProgress: (progress) => scope.postMessage({ type: 'progress', progress }) }).then(
    ({ manifest, files }) => {
      const entries = [...files].map(([path, bytes]) => [path, bytes.slice().buffer] as const);
      scope.postMessage({ type: 'done', manifest, entries }, entries.map(([, b]) => b));
    },
    (error: unknown) => {
      const e = error instanceof PackImportError ? error : new PackImportError('corrupt', String(error));
      scope.postMessage({ type: 'error', code: e.code, detail: e.detail });
    },
  );
};
