export default async function globalTeardown() {
  await Promise.all(
    (globalThis.__CONTAINERS__ || []).map((container) => container.stop())
  );
}
