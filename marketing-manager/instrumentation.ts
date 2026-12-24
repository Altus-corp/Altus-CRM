export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Online copy: no background re-import or send engine (Kartik does that and pushes the data up).
  if (process.env.MM_HOSTED === "1") return;
  const { appDb } = await import("./lib/app.ts");
  const { startReimportTimer } = await import("./lib/reimport.ts");
  startReimportTimer(appDb);
  const { startEngineTimer } = await import("./lib/engine.ts");
  startEngineTimer(appDb);
}
