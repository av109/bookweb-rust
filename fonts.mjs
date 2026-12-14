import { cpSync } from "node:fs";
for (const name of ["standard_fonts", "cmaps", "iccs"]) {
  cpSync("node_modules/pdfjs-dist/" + name, "dist/pdf/" + name, {
    recursive: true,
  });
}
