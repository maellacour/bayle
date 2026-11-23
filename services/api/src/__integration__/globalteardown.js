export default async function globalTeardown() {
  await globalThis.__MONGO_CONTAINER__?.stop();
}
