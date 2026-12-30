import { BUILD_ID } from "./build";
import { startServer } from "./server";

const port = Number(process.env.PORT ?? 8080);

// ALLOWED_ORIGINS: comma-separated pages allowed to connect (set on the hub). Unset, any page can.
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const maxRooms = Number(process.env.MAX_ROOMS) || undefined;

const server = await startServer({ port, log: true, allowedOrigins, maxRooms });
console.log(`RTS server build ${BUILD_ID} listening on :${server.port}`);

const shutdown = () => {
  void server.close().then(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
