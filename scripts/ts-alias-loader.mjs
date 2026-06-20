// Module resolve hook: maps the project's "@/..." path alias to ./src/... and
// appends a .ts extension when none is given, so Node (with its built-in
// TypeScript type-stripping) can run scripts that reuse the app's libs without
// any extra dependency. Used only by the local import:recorded CLI.
import { pathToFileURL } from "node:url";
import { resolve as resolvePath, extname } from "node:path";

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    let full = resolvePath(process.cwd(), "src", specifier.slice(2));
    if (!extname(full)) full += ".ts";
    return nextResolve(pathToFileURL(full).href, context);
  }
  return nextResolve(specifier, context);
}
