// Fixture: the one file allowed to read a bundled asset with fetch.
export async function readLocalAsset(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  return new Uint8Array(await response.arrayBuffer());
}
