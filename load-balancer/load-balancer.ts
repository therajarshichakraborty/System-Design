import http, { IncomingMessage, ServerResponse } from "node:http";

type Strategy = "round-robin" | "least-connections";

interface Backend {
  url: URL;
  healthy: boolean;
  active: number; 
}

const PORT = Number(process.env.PORT ?? 8080);
const STRATEGY = (process.env.STRATEGY ?? "round-robin") as Strategy;
const HEALTH_INTERVAL_MS = 5000;
const HEALTH_TIMEOUT_MS = 1000;

const backends: Backend[] = (
  process.env.BACKENDS ??
  "http://localhost:3001,http://localhost:3002,http://localhost:3003"
)
  .split(",")
  .map((u) => ({ url: new URL(u), healthy: true, active: 0 }));


let rrIndex = 0;

function pickBackend(): Backend | undefined {
  const pool = backends.filter((b) => b.healthy);
  if (pool.length === 0) return undefined;

  if (STRATEGY === "least-connections") {
    return pool.reduce((best, b) => (b.active < best.active ? b : best));
  }
  return pool[rrIndex++ % pool.length];
}

function handle(req: IncomingMessage, res: ServerResponse) {
  if (req.url === "/__lb/status") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(
      JSON.stringify(
        backends.map((b) => ({
          url: b.url.href,
          healthy: b.healthy,
          active: b.active,
        })),
        null,
        2
      )
    );
  }

  const target = pickBackend();
  if (!target) {
    res.writeHead(503);
    return res.end("no healthy backends\n");
  }

  target.active++;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      target.active--;
    }
  };
  res.on("close", release);

  const upstream = http.request(
    {
      hostname: target.url.hostname,
      port: target.url.port,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        "x-forwarded-for": req.socket.remoteAddress ?? "",
      },
    },
    (upRes) => {
      res.writeHead(upRes.statusCode ?? 502, upRes.headers);
      upRes.pipe(res);
    }
  );

  upstream.on("error", () => {
    release();
    if (!res.headersSent) {
      res.writeHead(502);
      res.end("bad gateway\n");
    } else {
      res.destroy();
    }
  });

  req.pipe(upstream);
}


function checkHealth(b: Backend) {
  const req = http.get(
    {
      hostname: b.url.hostname,
      port: b.url.port,
      path: "/health",
      timeout: HEALTH_TIMEOUT_MS,
    },
    (res) => {
      const ok = res.statusCode === 200;
      if (ok !== b.healthy) {
        console.log(`${b.url.href} -> ${ok ? "UP" : "DOWN"}`);
      }
      b.healthy = ok;
      res.resume();
    }
  );
  const fail = () => {
    if (b.healthy) console.log(`${b.url.href} -> DOWN`);
    b.healthy = false;
  };
  req.on("timeout", () => {
    req.destroy();
    fail();
  });
  req.on("error", fail);
}

setInterval(() => backends.forEach(checkHealth), HEALTH_INTERVAL_MS);


http.createServer(handle).listen(PORT, () => {
  console.log(`LB on :${PORT} using ${STRATEGY}`);
  backends.forEach((b) => console.log(`  -> ${b.url.href}`));
});