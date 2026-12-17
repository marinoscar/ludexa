// Fixture: a planted remote fetch outside the scoped reader.
export async function remote(): Promise<unknown> {
  return (await fetch('https://cdn.example.test/level.json')).json();
}
