// Preflight for the isolated test backend (D2-2-A). Run by hand, in the TEST project only:
//   bun run test:backend-preflight
// It reads the environment of this process, checks settings, prints codes and variable names, and
// exits 1 on any refusal. It opens no connection: no database, sign-in, network, RPC or AI call.
// Nothing in the app or the server start-up imports or runs it.
import { formatTestBackendPreflight, runTestBackendPreflight } from "../src/lib/test-backend-guard";

const result = runTestBackendPreflight(process.env);
console.log(formatTestBackendPreflight(result));
process.exit(result.ok ? 0 : 1);
