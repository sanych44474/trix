// A small YAML reader for packages/contracts/openapi.yaml only (the repo has no YAML dependency).
// Supports what that file uses: block maps and sequences (a sequence may sit at its key's indent),
// flow maps and sequences, plain / single / double quoted scalars, folded (>-, >) and literal (|)
// block scalars, comments. Not a general YAML parser: no anchors, tags or multi-document streams.
// test/mini-yaml.test.ts pins its behaviour; if the spec grows a construct it does not read, that
// test (or the spec tests) fail loudly instead of the spec being half-read.

function scalar(text) {
  const t = text.trim();
  if (t === "") return null;
  if (t[0] === "'" && t.endsWith("'") && t.length > 1) return t.slice(1, -1).replaceAll("''", "'");
  if (t[0] === '"' && t.endsWith('"') && t.length > 1) return JSON.parse(t);
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null" || t === "~") return null;
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(t)) return Number(t);
  return t;
}

/** Split `a, b: {c, d}, [e]` on top-level commas, quote and bracket aware. */
function splitTop(s) {
  const out = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"') cur += s[++i];
      else if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"') { quote = c; cur += c; continue; }
    if (c === "{" || c === "[") depth++;
    if (c === "}" || c === "]") depth--;
    if (c === "," && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim() !== "") out.push(cur);
  return out;
}

/** Index of the `:` that ends a map key in `s` (followed by space or end), or -1. */
function keyColon(s) {
  let quote = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if ((c === "'" || c === '"') && i === 0) { quote = c; continue; }
    if (i === 0 && (c === "{" || c === "[")) return -1;
    if (c === ":" && (i === s.length - 1 || s[i + 1] === " ")) return i;
  }
  return -1;
}

function flow(text) {
  const t = text.trim();
  if (t[0] === "{" && t.endsWith("}")) {
    const out = {};
    for (const part of splitTop(t.slice(1, -1))) {
      const i = keyColon(part.trim());
      if (i < 0) { out[String(scalar(part))] = null; continue; }
      const p = part.trim();
      out[String(scalar(p.slice(0, i)))] = flow(p.slice(i + 1));
    }
    return out;
  }
  if (t[0] === "[" && t.endsWith("]")) return splitTop(t.slice(1, -1)).map(flow);
  return scalar(t);
}

function stripComment(line) {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if ((c === "'" || c === '"') && (i === 0 || /[\s:[{,]/.test(line[i - 1]))) { quote = c; continue; }
    if (c === "#" && (i === 0 || line[i - 1] === " ")) return line.slice(0, i).trimEnd();
  }
  return line.trimEnd();
}

export function parseYaml(source) {
  const raw = source.replaceAll("\r\n", "\n").split("\n");
  const lines = []; // { indent, text, raw }
  for (const r of raw) {
    const text = stripComment(r);
    if (text.trim() === "") { lines.push({ blank: true, raw: r }); continue; }
    lines.push({ indent: text.length - text.trimStart().length, text: text.trim(), raw: r });
  }
  let pos = 0;
  const skipBlank = () => { while (pos < lines.length && lines[pos].blank) pos++; };

  function blockScalar(parentIndent, style) {
    const parts = [];
    let indent = -1;
    while (pos < lines.length) {
      const l = lines[pos];
      if (l.blank) { parts.push(""); pos++; continue; }
      const ind = l.raw.length - l.raw.trimStart().length;
      if (ind <= parentIndent) break;
      if (indent < 0) indent = ind;
      parts.push(l.raw.slice(indent));
      pos++;
    }
    while (parts.length && parts[parts.length - 1] === "") parts.pop();
    return style.startsWith(">") ? parts.join(" ").replace(/ {2,}/g, " ") : parts.join("\n");
  }

  function value(rest, parentIndent) {
    const t = rest.trim();
    if (t === "") {
      skipBlank();
      if (pos >= lines.length) return null;
      const next = lines[pos];
      // A sequence may sit at the same indent as its parent key.
      if (next.indent > parentIndent || (next.indent === parentIndent && next.text.startsWith("- "))) return node(next.indent);
      return null;
    }
    if (t[0] === ">" || t[0] === "|") return blockScalar(parentIndent, t);
    if (t[0] === "{" || t[0] === "[") {
      // A flow collection may span lines: keep joining until its brackets balance.
      let s = t;
      const open = () => (s.match(/[[{]/g) ?? []).length - (s.match(/[\]}]/g) ?? []).length;
      while (open() > 0 && pos < lines.length) {
        if (!lines[pos].blank) s += ` ${lines[pos].text}`;
        pos++;
      }
      return flow(s);
    }
    // A plain scalar may continue on more-indented lines.
    let s = t;
    if (t[0] !== "'" && t[0] !== '"') {
      while (pos < lines.length && !lines[pos].blank && lines[pos].indent > parentIndent && keyColon(lines[pos].text) < 0 && !lines[pos].text.startsWith("- ")) {
        s += ` ${lines[pos].text}`;
        pos++;
      }
    }
    return scalar(s);
  }

  function node(indent) {
    skipBlank();
    const first = lines[pos];
    if (first.text.startsWith("- ") || first.text === "-") {
      const out = [];
      while (pos < lines.length) {
        skipBlank();
        const l = lines[pos];
        if (!l || l.indent !== indent || !(l.text.startsWith("- ") || l.text === "-")) break;
        const rest = l.text === "-" ? "" : l.text.slice(2);
        pos++;
        if (rest !== "" && keyColon(rest) >= 0 && rest[0] !== "{" && rest[0] !== "[") {
          // `- key: value` opens a map whose later keys sit two columns in.
          const childIndent = indent + 2;
          lines.splice(pos, 0, { indent: childIndent, text: rest, raw: " ".repeat(childIndent) + rest });
          out.push(node(childIndent));
        } else out.push(value(rest, indent));
      }
      return out;
    }
    const out = {};
    while (pos < lines.length) {
      skipBlank();
      const l = lines[pos];
      if (!l || l.indent !== indent || l.text.startsWith("- ")) break;
      const i = keyColon(l.text);
      if (i < 0) throw new Error(`miniYaml: cannot read line ${pos + 1}: ${l.text}`);
      const key = String(scalar(l.text.slice(0, i)));
      pos++;
      out[key] = value(l.text.slice(i + 1), indent);
    }
    return out;
  }

  skipBlank();
  return pos < lines.length ? node(lines[pos].indent) : null;
}
