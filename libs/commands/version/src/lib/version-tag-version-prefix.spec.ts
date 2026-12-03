import { output as _output } from "@lerna/core";
import { commandRunner, gitAdd, gitCommit, gitTag, initFixtureFactory } from "@lerna/test-helpers";
import fs from "fs-extra";
import path from "path";
import versionCommand from "../command";

vi.mock("@lerna/core", async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const realCore = (await vi.importActual("@lerna/core")) as any;
  const mockCore = await import("@lerna/test-helpers/__mocks__/@lerna/core");
  return {
    ...realCore,
    ...mockCore,
    // we're actually testing integration with git
    checkWorkingTree: realCore.checkWorkingTree,
    collectProjectUpdates: realCore.collectProjectUpdates,
  };
});

// The mocked version isn't the same as the real one
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const output = _output as any;

const initFixture = initFixtureFactory(__dirname);

// file under test
const lernaVersion = commandRunner(versionCommand);

async function commitChange(cwd: string, packageName: string) {
  await fs.outputFile(path.join(cwd, "packages", packageName, "random-file"), "change");
  await gitAdd(cwd, "-A");
  await gitCommit(cwd, `Change ${packageName}`);
}

describe("version release tag detection", () => {
  it("ignores an unrelated tag on the current commit", async () => {
    const cwd = await initFixture("basic");
    await gitTag(cwd, "v1.0.0");
    await commitChange(cwd, "package-4");
    await gitTag(cwd, "h1.0.0");

    await lernaVersion(cwd)("--no-push");

    expect(output.logged()).toContain("package-4: 1.0.0 => 1.0.1");
  });

  it("includes changes made before and after an unrelated tag", async () => {
    const cwd = await initFixture("basic");
    await gitTag(cwd, "v1.0.0");
    await commitChange(cwd, "package-4");
    await gitTag(cwd, "c1.0.0");
    await commitChange(cwd, "package-2");

    await lernaVersion(cwd)("--no-git-tag-version");

    expect(output.logged()).toContain("package-4: 1.0.0 => 1.0.1");
    expect(output.logged()).toContain("package-2: 1.0.0 => 1.0.1");
    expect(output.logged()).not.toContain("package-1:");
  });

  it("uses the custom prefix to find the last release", async () => {
    const cwd = await initFixture("basic");
    await gitTag(cwd, "release/1.0.0");
    await commitChange(cwd, "package-4");
    await gitTag(cwd, "v1.0.0");

    await lernaVersion(cwd)("--no-push", "--tag-version-prefix", "release/");

    expect(output.logged()).toContain("package-4: 1.0.0 => 1.0.1");
    expect(output.logged()).not.toContain("package-1:");
  });

  it("assumes all packages changed when only unrelated tags exist", async () => {
    const cwd = await initFixture("basic");
    await gitTag(cwd, "h1.0.0");
    await commitChange(cwd, "package-4");

    await lernaVersion(cwd)("--no-git-tag-version");

    expect(output.logged()).toContain("package-1: 1.0.0 => 1.0.1");
    expect(output.logged()).toContain("package-4: 1.0.0 => 1.0.1");
  });

  it("does not version a commit that is already released", async () => {
    const cwd = await initFixture("basic");
    await commitChange(cwd, "package-4");
    await gitTag(cwd, "v1.0.0");

    await lernaVersion(cwd)("--no-push");

    expect(output.logged()).toBe("");
  });

  it("does not filter tags by prefix in independent mode", async () => {
    const cwd = await initFixture("independent");
    await gitTag(cwd, "package-1@1.0.0");
    await commitChange(cwd, "package-5");

    await lernaVersion(cwd)("patch", "--no-git-tag-version", "--tag-version-prefix", "release/");

    expect(output.logged()).toContain("package-5: 5.0.0 => 5.0.1");
    expect(output.logged()).not.toContain("package-1:");
  });
});
