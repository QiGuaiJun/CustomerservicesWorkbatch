import { app } from "./app";
import { dbPath } from "./db/client";
import { migrate } from "./db/migrate";

migrate();

const port = Number(process.env.PORT ?? 5181);

app.listen(port, "0.0.0.0", () => {
  console.log(`[csw-server] listening on http://127.0.0.1:${port}`);
  console.log(`[csw-server] db: ${dbPath}`);
});
