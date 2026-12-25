import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "path";
import { writePackage } from "../write-package";

async function createTempDir(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "write-package-test-"));
}

describe("writePackage", () => {
  it("sorts dependency keys alphabetically", async () => {
    const dir = await createTempDir();
    const filePath = path.join(dir, "package.json");

    await writePackage(filePath, {
      name: "test",
      scripts: { b: "1", a: "1" },
      dependencies: { foo: "1.0.0", bar: "1.0.0" },
      devDependencies: { foo: "1.0.0", bar: "1.0.0" },
      optionalDependencies: { foo: "1.0.0", bar: "1.0.0" },
      peerDependencies: { foo: "1.0.0", bar: "1.0.0" },
    });

    const result = JSON.parse(await readFile(filePath, "utf8"));
    // scripts should NOT be sorted
    expect(Object.keys(result.scripts)).toEqual(["b", "a"]);
    // dependency keys should be sorted
    expect(Object.keys(result.dependencies)).toEqual(["bar", "foo"]);
    expect(Object.keys(result.devDependencies)).toEqual(["bar", "foo"]);
    expect(Object.keys(result.optionalDependencies)).toEqual(["bar", "foo"]);
    expect(Object.keys(result.peerDependencies)).toEqual(["bar", "foo"]);
  });

  it("detects tab indent from existing file", async () => {
    const dir = await createTempDir();
    const filePath = path.join(dir, "package.json");

    // Write a file with tab indent first
    await writeFile(filePath, '{\n\t"name": "test"\n}\n');

    await writePackage(filePath, { name: "test", version: "1.0.0" });

    const content = await readFile(filePath, "utf8");
    expect(content).toBe('{\n\t"name": "test",\n\t"version": "1.0.0"\n}\n');
  });

  it("detects 2-space indent from existing file", async () => {
    const dir = await createTempDir();
    const filePath = path.join(dir, "package.json");

    // Write a file with 2-space indent first
    await writeFile(filePath, '{\n  "name": "test"\n}\n');

    await writePackage(filePath, { name: "test", version: "1.0.0" });

    const content = await readFile(filePath, "utf8");
    expect(content).toBe('{\n  "name": "test",\n  "version": "1.0.0"\n}\n');
  });

  it("defaults to 2-space indent when file does not exist", async () => {
    const dir = await createTempDir();
    const filePath = path.join(dir, "package.json");

    await writePackage(filePath, { name: "test", version: "1.0.0" });

    const content = await readFile(filePath, "utf8");
    expect(content).toBe('{\n  "name": "test",\n  "version": "1.0.0"\n}\n');
  });

  it("appends package.json to directory paths", async () => {
    const dir = await createTempDir();

    await writePackage(dir, { name: "test", version: "1.0.0" });

    const content = await readFile(path.join(dir, "package.json"), "utf8");
    expect(content).toBe('{\n  "name": "test",\n  "version": "1.0.0"\n}\n');
  });

  it("preserves empty dependency objects", async () => {
    const dir = await createTempDir();
    const filePath = path.join(dir, "package.json");

    await writePackage(filePath, {
      name: "test",
      dependencies: {},
      devDependencies: {},
    });

    const result = JSON.parse(await readFile(filePath, "utf8"));
    expect(result.dependencies).toEqual({});
    expect(result.devDependencies).toEqual({});
  });

  it("writes with trailing newline", async () => {
    const dir = await createTempDir();
    const filePath = path.join(dir, "package.json");

    await writePackage(filePath, { name: "test" });

    const content = await readFile(filePath, "utf8");
    expect(content.endsWith("\n")).toBe(true);
    expect(content.endsWith("\n\n")).toBe(false);
  });

  describe("with an existing manifest", () => {
    // writes `original`, applies `change` to its parsed form and returns the new file contents
    async function rewrite(original: string, change: (data: any) => void): Promise<string> {
      const filePath = path.join(await createTempDir(), "package.json");
      await writeFile(filePath, original);

      const data = JSON.parse(original);
      change(data);
      await writePackage(filePath, data);

      return readFile(filePath, "utf8");
    }

    const original = `{
  "name": "test",
  "version": "1.0.0",
  "keywords": ["first", "last"],
  "engines": { "node": ">=22" },
  "dependencies": {
    "a": "^1.0.0",
    "b": "^1.0.0"
  }
}
`;

    it("changes only the updated values", async () => {
      const content = await rewrite(original, (data) => {
        data.version = "1.0.1";
        data.dependencies.b = "^1.0.1";
      });

      expect(content).toBe(
        original.replace(`"version": "1.0.0"`, `"version": "1.0.1"`).replace(`"b": "^1.0.0"`, `"b": "^1.0.1"`)
      );
    });

    it("keeps formatting of untouched values when keys are added or removed", async () => {
      const content = await rewrite(original, (data) => {
        delete data.engines;
        data.gitHead = "abc123";
      });

      expect(content).toBe(`{
  "name": "test",
  "version": "1.0.0",
  "keywords": ["first", "last"],
  "dependencies": {
    "a": "^1.0.0",
    "b": "^1.0.0"
  },
  "gitHead": "abc123"
}
`);
    });

    it("sorts dependency keys without reformatting other values", async () => {
      const content = await rewrite(
        `{
  "keywords": ["first", "last"],
  "devDependencies": {
    "b": "1.0.0",
    "a": "1.0.0"
  }
}
`,
        () => {}
      );

      expect(content).toBe(`{
  "keywords": ["first", "last"],
  "devDependencies": {
    "a": "1.0.0",
    "b": "1.0.0"
  }
}
`);
    });

    it("keeps CRLF line endings and a missing final newline", async () => {
      const content = await rewrite(`{\r\n\t"version": "1.0.0",\r\n\t"files": ["dist"]\r\n}`, (data) => {
        data.version = "1.0.1";
        data.gitHead = "abc123";
      });

      expect(content).toBe(
        `{\r\n\t"version": "1.0.1",\r\n\t"files": ["dist"],\r\n\t"gitHead": "abc123"\r\n}`
      );
    });

    it("writes valid JSON when the original repeats a key", async () => {
      const content = await rewrite(`{"version":"1.0.0","private":true,"version":"1.0.0"}\n`, (data) => {
        data.version = "1.0.1";
      });

      expect(JSON.parse(content)).toEqual({ version: "1.0.1", private: true });
    });

    it("handles strings containing JSON punctuation", async () => {
      const minified = `{"scripts":{"echo":"echo \\"{[,:]}\\" \\\\"},"version":"1.0.0"}\n`;

      const content = await rewrite(minified, (data) => {
        data.version = "1.0.1";
      });

      expect(content).toBe(minified.replace("1.0.0", "1.0.1"));
    });
  });
});
