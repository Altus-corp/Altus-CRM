if (process.env.SEND_MODE === "live" || process.env.LIVE_SEND_APPROVED === "yes") {
  console.error("Phase 1 worker is disabled. Altus OS Campaigns is read-only.");
  process.exitCode = 1;
} else {
  console.log("Phase 1 tracker has no background sending or inbox jobs.");
}
