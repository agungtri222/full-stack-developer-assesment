// The browser view loads the sample feed from /data; keep one copy in the repo.
import { cpSync } from "node:fs";
cpSync("data", "public/data", { recursive: true });
