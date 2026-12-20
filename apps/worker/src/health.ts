import http from "node:http";
import { APP_NAME, QUEUE_NAMES } from "@flowforge/shared";

export interface WorkerHealthState {
  workerId: string;
  queueName: string;
  checkRedis: () => Promise<boolean>;
}

export function createWorkerHealthServer(state: WorkerHealthState): http.Server {
  return http.createServer(async (req, res) => {
    const url = req.url ?? "/";

    if (req.method === "GET" && url === "/health/live") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          service: `${APP_NAME.toLowerCase()}-worker`,
          workerId: state.workerId,
          queue: state.queueName || QUEUE_NAMES.workflowExecution,
          timestamp: new Date().toISOString(),
        }),
      );
      return;
    }

    if (req.method === "GET" && url === "/health/ready") {
      const redisUp = await state.checkRedis();
      res.writeHead(redisUp ? 200 : 503, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          status: redisUp ? "ready" : "not_ready",
          service: `${APP_NAME.toLowerCase()}-worker`,
          workerId: state.workerId,
          timestamp: new Date().toISOString(),
          checks: {
            redis: { status: redisUp ? "up" : "down" },
          },
        }),
      );
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Route not found" } }));
  });
}
