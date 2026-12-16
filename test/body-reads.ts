// Scanner behind test/body-validation.test.ts: finds JSON bodies read in src/webapp without a validator.
const VALIDATORS = ["validateBody(", "readBody(", "validateSaveBody("];

/** Problems found in one source file: unvalidated reads and casts of a body. */
export function bodyReadProblems(file: string, text: string): string[] {
  const out: string[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, "");
    if (/\b(?:req|request)\.json\(\)/.test(code)) out.push(`${file}:${i + 1} reads a body with req.json(); use readBody(req, schema)`);
    if (/\b(?:parsed\w*|body\w*)\.body\s+as\s/.test(code) || /\(\s*parsed\w*\.body(?:\s*\?\?\s*\{\})?\s*\)\s+as\s/.test(code)) out.push(`${file}:${i + 1} casts a parsed body; validate it with a schema`);
    if (/\breadAuthJson\(/.test(code) && !/^\s*(?:export\s+)?(?:async\s+)?function\b/.test(code) && !code.includes("import ")) {
      out.push(`${file}:${i + 1} readAuthJson without a schema`);
    }
    if (/\breadJsonBody\(/.test(code) && !/^\s*(?:export\s+)?(?:async\s+)?function\b/.test(code) && !code.includes("import ")) {
      const next = lines.slice(i, i + 7).join("\n");
      if (!VALIDATORS.some((v) => next.includes(v))) out.push(`${file}:${i + 1} readJsonBody result is not validated within 6 lines`);
    }
  });
  return out;
}

