import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "quantum-hub",
    entrypoint,
    compatibilityDate: "2026-12-27",
    compatibilityFlags: ["nodejs_compat"],
    domains: ["quantum-hub.vepner.com"],
    assets: {
      htmlHandling: "auto-trailing-slash",
      runWorkerFirst: ["/news/news.json", "/events/events.json", "/api/*"],
    },
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
    env: {
      ASSETS: bindings.assets(),
      QUANTUM_DATA: bindings.kv({ id: "84a8193bb4134d679a0d95cfe4343dec" }),
    },
    exports: {
      RefreshFeedsWorkflow: exports.workflow({
        name: "quantum-hub-refresh",
        schedules: ["17 5 * * *", "47 5 * * *"],
      }),
    },
  },
});
