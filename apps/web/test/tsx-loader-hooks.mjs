// Node module hooks that let node:test render the real Lagrange components:
// "@/..." resolves like tsconfig's paths, extensionless relative imports
// resolve to .tsx/.ts, and .ts/.tsx are transpiled with the project's own
// TypeScript (react-jsx runtime). Test-only; Next's build never uses this.
import { readFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import ts from "typescript";

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CANDIDATES = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"];

function findSource(base) {
  for (const suffix of CANDIDATES) {
    const path = base + suffix;
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  const fromTs = /\.tsx?$/.test(context.parentURL ?? "");
  const base = specifier.startsWith("@/")
    ? join(WEB_ROOT, specifier.slice(2))
    : fromTs && (specifier.startsWith("./") || specifier.startsWith("../"))
      ? join(dirname(fileURLToPath(context.parentURL)), specifier)
      : null;
  const found = base && findSource(base);
  if (found) return { url: pathToFileURL(found).href, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith("file:") && /\.tsx?$/.test(url)) {
    const fileName = fileURLToPath(url);
    const { outputText } = ts.transpileModule(await readFile(fileName, "utf8"), {
      fileName,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
