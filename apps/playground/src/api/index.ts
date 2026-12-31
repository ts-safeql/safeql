import { CheckRunner } from "./check-runner";
import { createEndpoint } from "./endpoint";

export default { fetch: createEndpoint(new CheckRunner({ processes: 2 })) };
