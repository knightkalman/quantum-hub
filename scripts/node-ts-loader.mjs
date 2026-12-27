import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

if (!process.features.typescript) {
  registerHooks({
    load(url, context, nextLoad) {
      const cleanUrl = url.split("?")[0];
      if (cleanUrl.startsWith("file://") && cleanUrl.endsWith(".ts")) {
        const source = readFileSync(fileURLToPath(cleanUrl), "utf8");
        const { outputText } = ts.transpileModule(source, {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
            verbatimModuleSyntax: true,
          },
          fileName: fileURLToPath(cleanUrl),
        });
        return { format: "module", source: outputText, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}
