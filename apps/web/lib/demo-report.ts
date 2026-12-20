// The public demo report: a static, synthetic HTML file produced offline by
// core/demo/samplebrand-demo.js (scripts/build-demo-report.mjs, run at image
// build). Serving it never touches Core, the auth DB or any provider.
//
// The file is copied into the image explicitly (Dockerfile), so the build's
// file tracer is told to ignore this runtime path instead of bundling the
// whole project into the standalone output.
import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

export function demoReportFile(): string {
  const configured = process.env.LAGRANGE_DEMO_REPORT_PATH;
  return configured
    ? path.resolve(/* turbopackIgnore: true */ configured)
    : path.join(/* turbopackIgnore: true */ process.cwd(), "demo-assets", "samplebrand-demo-report.tr.html");
}

export async function readDemoReport(): Promise<string | null> {
  try {
    const html = await fs.readFile(/* turbopackIgnore: true */ demoReportFile(), "utf8");
    // Only ever serve the synthetic report the demo generator produces.
    return html.includes("DEMO / SYNTHETIC") ? html : null;
  } catch {
    return null;
  }
}
