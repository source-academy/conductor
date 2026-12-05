// This script removes dist before each build to prevent old chunks in the package.

import { rm } from "node:fs/promises";

await rm(new URL("../dist/", import.meta.url), {recursive: true, force: true});
