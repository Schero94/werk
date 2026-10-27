// Reference point for bench-memory: an empty Electron window, measured the same way.
const { app, BrowserWindow } = require("electron");

const mb = (kb) => Math.round(kb / 1024);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1200, height: 800, show: true });
  await win.loadURL("data:text/html,<p>bare</p>");
  await new Promise((r) => setTimeout(r, 3000));
  global.gc?.();
  const byType = {};
  for (const m of app.getAppMetrics()) byType[m.type] = (byType[m.type] || 0) + mb(m.memory.workingSetSize);
  const u = process.memoryUsage();
  console.log(
    "[bare]",
    JSON.stringify(byType),
    "rss",
    mb(u.rss / 1024),
    "heap",
    mb(u.heapUsed / 1024),
    "external",
    mb(u.external / 1024),
  );
  app.exit(0);
});
