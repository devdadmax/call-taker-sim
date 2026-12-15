import type { D1Migration } from "cloudflare:test";
import type { ScenarioInput } from "../../src/core/scenario";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      TEST_SCENARIOS: (ScenarioInput & { contentHash: string })[];
    }
  }
}
