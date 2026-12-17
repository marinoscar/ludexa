// Fixture: the exception covers fetch only, never another network API.
export function open(url: string): void {
  const socket = new WebSocket(url);
  void socket;
}
