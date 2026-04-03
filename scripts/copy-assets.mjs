import { cp, mkdir } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const from = path.join(root, "src", "electron", "renderer");
const to = path.join(root, "dist", "electron", "renderer");

await mkdir(to, { recursive: true });
await cp(from, to, { recursive: true });
