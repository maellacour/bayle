import { GenericContainer, Wait } from 'testcontainers';

// One MongoDB and one Redis for the run, the versions of production. Each
// test file works in its own database; Redis keys are per email, and each
// test uses its own emails.
export default async function globalSetup() {
  const [mongo, redis] = await Promise.all([
    new GenericContainer('mongo:7')
      .withExposedPorts(27017)
      .withWaitStrategy(Wait.forLogMessage(/Waiting for connections/))
      .start(),
    new GenericContainer('redis:7.4')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start()
  ]);
  // read by the test workers, which start after this
  process.env.IT_MONGO_URL = `mongodb://${mongo.getHost()}:${mongo.getMappedPort(27017)}`;
  process.env.IT_REDIS_URL = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
  process.env.LOGGER_LEVEL = process.env.LOGGER_LEVEL || 'error';

  // teardown
  return async () => {
    await Promise.all([mongo.stop(), redis.stop()]);
  };
}
