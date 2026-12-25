import { readFile, writeFile } from "node:fs/promises";
import path from "path";

const dependencyKeys = new Set([
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
]);

function sortObjectKeys(obj: Record<string, string>): Record<string, string> {
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(obj).sort()) {
    sorted[key] = obj[key];
  }
  return sorted;
}

function normalize(data: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const key of Object.keys(data)) {
    if (dependencyKeys.has(key) && data[key] && typeof data[key] === "object") {
      result[key] = sortObjectKeys(data[key]);
    } else {
      result[key] = data[key];
    }
  }
  return result;
}

function detectIndent(content: string): string {
  const match = content.match(/^[ \t]+/m);
  return match ? match[0] : "  ";
}

// a string, a structural character, or any other literal such as a number or true
const jsonTokens = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s"{}[\]:,]+/g;

// position of a value within the original file, plus those of its properties or elements
interface JsonNode {
  start: number;
  end: number;
  children: Map<string, JsonNode>;
}

function parseNodes(text: string): JsonNode {
  const tokens = text.matchAll(jsonTokens);
  const next = () => tokens.next().value as RegExpExecArray;

  const parseValue = (token: RegExpExecArray): JsonNode => {
    const children = new Map<string, JsonNode>();
    let last = token;
    if (token[0] === "{" || token[0] === "[") {
      const close = token[0] === "{" ? "}" : "]";
      for (last = next(); last[0] !== close; last = next()) {
        if (last[0] === ",") {
          continue;
        }
        let key = String(children.size);
        if (close === "}") {
          key = JSON.parse(last[0]);
          next(); // the colon
          last = next();
        }
        // a repeated key takes the position of its last value, which is the one JSON.parse keeps
        children.delete(key);
        children.set(key, parseValue(last));
      }
    }
    return { start: token.index, end: last.index + last[0].length, children };
  };

  return parseValue(next());
}

/**
 * Serialize `value`, reusing the original text of everything that has not changed.
 */
function stringifyValue(
  value: any,
  node: JsonNode | undefined,
  text: string,
  indent: string,
  eol: string,
  depth = 0
): string {
  const original = node && text.slice(node.start, node.end);
  if (original && JSON.stringify(JSON.parse(original)) === JSON.stringify(value)) {
    return original;
  }

  const isArray = Array.isArray(value);
  if (!node || !value || typeof value !== "object" || original![0] !== (isArray ? "[" : "{")) {
    return JSON.stringify(value, null, indent).replace(/\n/g, eol + indent.repeat(depth));
  }

  const keys = Object.keys(value);
  const stringifyChild = (key: string) =>
    stringifyValue(value[key], node.children.get(key), text, indent, eol, depth + 1);

  // same members in the same order: only replace the ones that changed
  if (JSON.stringify(keys) === JSON.stringify([...node.children.keys()])) {
    let result = "";
    let offset = node.start;
    for (const [key, child] of node.children) {
      result += text.slice(offset, child.start) + stringifyChild(key);
      offset = child.end;
    }
    return result + text.slice(offset, node.end);
  }

  // members were added, removed or reordered: lay this object or array out again
  const [open, close] = isArray ? ["[", "]"] : ["{", "}"];
  if (keys.length === 0) {
    return open + close;
  }
  const members = keys.map((key) => (isArray ? "" : `${JSON.stringify(key)}: `) + stringifyChild(key));
  const padding = eol + indent.repeat(depth + 1);
  return `${open}${padding}${members.join(`,${padding}`)}${eol}${indent.repeat(depth)}${close}`;
}

function stringifyManifest(data: Record<string, any>, existing: string): string {
  const indent = detectIndent(existing);
  let original: unknown;
  try {
    original = JSON.parse(existing);
  } catch {
    // nothing to preserve
  }
  if (!original) {
    return JSON.stringify(data, null, indent) + "\n";
  }

  const root = parseNodes(existing);
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  // drop anything JSON cannot represent, such as undefined values, before comparing
  const value = JSON.parse(JSON.stringify(data));

  return (
    existing.slice(0, root.start) +
    stringifyValue(value, root, existing, indent, eol) +
    existing.slice(root.end)
  );
}

export async function writePackage(filePath: string, data: Record<string, any>): Promise<void> {
  const resolvedPath =
    path.basename(filePath) === "package.json" ? filePath : path.join(filePath, "package.json");

  const normalized = normalize(data);

  let existing = "";
  try {
    existing = await readFile(resolvedPath, "utf8");
  } catch {
    // File doesn't exist yet
  }

  const json = stringifyManifest(normalized, existing);
  await writeFile(resolvedPath, json);
}
