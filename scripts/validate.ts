import path from "node:path";
import { loadCatalogue } from "../src/lib/loader.js";

const coresDir = path.resolve(process.argv[2] ?? "cores");
const { catalogue, issues } = loadCatalogue(coresDir);

if (issues.length > 0) {
  console.error(`Validation failed with ${issues.length} error(s):`);
  for (const issue of issues) {
    console.error(`  - ${issue.file} [${issue.field}]: ${issue.message}`);
  }
  process.exit(1);
}

console.log(
  `Validated ${catalogue.cores.length} core(s) across ${catalogue.releases.length} release(s) in ${coresDir} with 0 errors.`,
);
