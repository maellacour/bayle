import { GenericContainer, Wait } from 'testcontainers';

// One MongoDB for the run, the version and topology of production (a
// standalone mongo:7).
export default async function globalSetup() {
  const mongo = await new GenericContainer('mongo:7')
    .withExposedPorts(27017)
    .withWaitStrategy(Wait.forLogMessage(/Waiting for connections/))
    .start();
  // read by the test workers, which start after this
  process.env.IT_MONGO_URL = `mongodb://${mongo.getHost()}:${mongo.getMappedPort(27017)}`;

  // teardown
  return () => mongo.stop();
}
