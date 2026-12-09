import assert from "node:assert/strict";
import test from "node:test";
import { buildActionableNotifications } from "./notifications";

test("buildActionableNotifications returns empty when all signals are clear", () => {
  const result = buildActionableNotifications({
    unimportedSlugs: [],
    failedJobsCount: 0,
    actionRequiredCount: 0,
    kitDriftCount: 0,
    reconnectAccounts: [],
    workerOnline: true,
    activeQueuedCount: 2,
  });

  assert.equal(result.totalCount, 0);
  assert.equal(result.workerOnline, true);
  assert.deepEqual(result.items, []);
});

test("buildActionableNotifications prioritizes errors, warnings, and actionable info items", () => {
  const result = buildActionableNotifications({
    unimportedSlugs: ["lf-04", "lf-05", "lf-06", "lf-07"],
    failedJobsCount: 2,
    actionRequiredCount: 1,
    kitDriftCount: 3,
    queuedKitDriftCount: 2,
    reconnectAccounts: [{ platform: "YOUTUBE", displayName: "Hubz Story" }],
    workerOnline: false,
    activeQueuedCount: 4,
  });

  assert.deepEqual(
    result.items.map((i) => i.category),
    [
      "account_reconnect",
      "failed_jobs",
      "action_required",
      "worker_standby",
      "unimported_projects",
      "kit_drift",
      "queued_kit_drift",
    ]
  );
  // 1 account + 2 failed + 1 action_required + 1 worker_standby + 4 unimported + 3 kit_drift + 2 queued_kit_drift = 14
  assert.equal(result.totalCount, 14);

  const queuedDrift = result.items.find((i) => i.category === "queued_kit_drift")!;
  assert.equal(queuedDrift.href, "/queue?filter=SCHEDULED");

  const unimported = result.items.find((i) => i.category === "unimported_projects")!;
  assert.equal(unimported.actionType, "import_projects");
  assert.deepEqual(unimported.slugs, ["lf-04", "lf-05", "lf-06", "lf-07"]);
  assert.equal(unimported.description, "lf-04, lf-05, lf-06, +1 more");

  const drift = result.items.find((i) => i.category === "kit_drift")!;
  assert.equal(drift.href, "/history?status=DRIFT");
});

test("buildActionableNotifications ignores standby worker when queue is empty", () => {
  const result = buildActionableNotifications({
    unimportedSlugs: [],
    failedJobsCount: 0,
    actionRequiredCount: 0,
    kitDriftCount: 0,
    reconnectAccounts: [],
    workerOnline: false,
    activeQueuedCount: 0,
  });

  assert.equal(result.totalCount, 0);
  assert.equal(result.workerOnline, false);
  assert.equal(result.items.length, 0);
});
