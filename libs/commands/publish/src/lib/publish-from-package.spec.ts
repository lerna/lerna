import type { MockedFunction } from "vitest";
import {
  npmPublish as _npmPublish,
  output as _output,
  promptConfirmation as _promptConfirmation,
  throwIfUncommitted as _throwIfUncommitted,
  writePackage as _writePackage,
} from "@lerna/core";
import { commandRunner, initFixtureFactory, loggingOutput } from "@lerna/test-helpers";
import fs from "fs-extra";
import path from "path";

vi.mock("@lerna/core", async () => ({
  ...(await vi.importActual("@lerna/core")),
  ...(await import("@lerna/test-helpers/__mocks__/@lerna/core")),
  gitCheckout: (await vi.importActual("@lerna/core")).gitCheckout,
}));

// lerna publish mocks
vi.mock("./get-packages-without-license", async () => ({
  getPackagesWithoutLicense: vi.fn().mockResolvedValue([]),
}));
vi.mock("./verify-npm-package-access", async () => ({
  verifyNpmPackageAccess: vi.fn(() => Promise.resolve()),
}));
vi.mock("./get-npm-username", async () => ({
  getNpmUsername: vi.fn(() => Promise.resolve("lerna-test")),
}));
vi.mock("./get-two-factor-auth-required");
vi.mock("./get-projects-with-unpublished-packages", async () => ({
  getProjectsWithUnpublishedPackages: vi.fn(() => Promise.resolve([])),
}));

// lerna version mocks
vi.mock("@lerna/commands/version/lib/git-push");
vi.mock("@lerna/commands/version/lib/is-anything-committed", async () => ({
  isAnythingCommitted: vi.fn().mockResolvedValue(true),
}));
vi.mock("@lerna/commands/version/lib/is-behind-upstream");
vi.mock("@lerna/commands/version/lib/remote-branch-exists", async () => ({
  remoteBranchExists: vi.fn().mockResolvedValue(true),
}));

import { getProjectsWithUnpublishedPackages as _getProjectsWithUnpublishedPackages } from "./get-projects-with-unpublished-packages";
const getProjectsWithUnpublishedPackages = _getProjectsWithUnpublishedPackages as MockedFunction<
  typeof _getProjectsWithUnpublishedPackages
>;

const promptConfirmation = vi.mocked(_promptConfirmation);
const throwIfUncommitted = vi.mocked(_throwIfUncommitted);

// The mock differs from the real thing
const npmPublish = _npmPublish as MockedFunction<typeof _npmPublish> & { order: () => string[] };
const writePackage = _writePackage as MockedFunction<typeof _writePackage> & {
  updatedManifest: (name: string) => { gitHead?: string };
};
const output = _output as MockedFunction<typeof _output> & { logged: () => string[] };

const initFixture = initFixtureFactory(__dirname);

// file under test

import command from "../command";

const lernaPublish = commandRunner(command);

describe("publish from-package", () => {
  it("publishes unpublished packages", async () => {
    const cwd = await initFixture("normal");

    getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) => {
      return Promise.resolve(nodes.slice(1, 3));
    });

    await lernaPublish(cwd)("from-package");

    expect(promptConfirmation).toHaveBeenLastCalledWith("Are you sure you want to publish these packages?");
    expect(output.logged()).toMatch("Found 2 packages to publish:");
    expect(npmPublish.order()).toEqual(["package-2", "package-3"]);
  });

  it("publishes unpublished independent packages", async () => {
    const cwd = await initFixture("independent");

    getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) => Promise.resolve(nodes));

    await lernaPublish(cwd)("from-package");

    expect(npmPublish.order()).toEqual([
      "package-1",
      "package-4",
      "package-6",
      "package-2",
      "package-3",
      // package-5 is private
    ]);
  });

  it("publishes unpublished independent packages, lexically sorted when --no-sort is present", async () => {
    const cwd = await initFixture("independent");

    getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) => Promise.resolve(nodes));

    await lernaPublish(cwd)("from-package", "--no-sort");

    expect(npmPublish.order()).toEqual([
      "package-1",
      "package-2",
      "package-3",
      "package-4",
      // package-5 is private
      "package-6",
    ]);
  });

  it("logs the name of the package that fails to be published", async () => {
    const cwd = await initFixture("independent");

    getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) => Promise.resolve(nodes));

    npmPublish.mockImplementation(async (pkg) => {
      if (pkg.name === "package-2") {
        throw new Error("some-error");
      }
    });

    try {
      await lernaPublish(cwd)("from-package");
    } catch {
      // ignore error
    }

    const logMessages = loggingOutput("notice");
    expect(logMessages).toContain("Package failed to publish: package-2");
  });

  it("exits early when all packages are published", async () => {
    const cwd = await initFixture("normal");

    await lernaPublish(cwd)("from-package");

    expect(npmPublish).not.toHaveBeenCalled();

    const logMessages = loggingOutput("notice");
    expect(logMessages).toContain("No unpublished release found");
  });

  it("throws an error when uncommitted changes are present", async () => {
    throwIfUncommitted.mockImplementationOnce(() => {
      throw new Error("uncommitted");
    });

    const cwd = await initFixture("normal");
    const command = lernaPublish(cwd)("from-package");

    await expect(command).rejects.toThrow("uncommitted");
    // notably different than the actual message, but good enough here
  });

  describe("--skip-check-working-tree", () => {
    const setup = async () => {
      getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) =>
        Promise.resolve([nodes.find((node) => node.name === "package-1")])
      );

      const cwd = await initFixture("normal");
      const rootManifest = path.join(cwd, "package.json");
      const leafManifest = path.join(cwd, "packages/package-1/package.json");

      // the indentation differs from what lerna writes, to notice any change to the files
      const rootContent = JSON.stringify(
        { ...(await fs.readJSON(rootManifest)), description: "root" },
        null,
        4
      );
      const leafContent = JSON.stringify({ ...(await fs.readJSON(leafManifest)), version: "9.9.9" }, null, 4);
      await fs.writeFile(rootManifest, rootContent);
      await fs.writeFile(leafManifest, leafContent);

      return { cwd, rootManifest, rootContent, leafManifest, leafContent };
    };

    it("publishes uncommitted changes", async () => {
      const { cwd } = await setup();

      await lernaPublish(cwd)("from-package", "--skip-check-working-tree");

      expect(throwIfUncommitted).not.toHaveBeenCalled();
      expect(npmPublish).toHaveBeenCalledTimes(1);
      expect(writePackage.updatedManifest("package-1")).toMatchObject({
        version: "9.9.9",
        gitHead: expect.any(String),
      });

      const logMessages = loggingOutput("warn");
      expect(logMessages).toContain("Skipping working tree validation, proceed at your own risk");
    });

    it.each([[[]], [["--no-granular-pathspec"]]])(
      "keeps uncommitted changes when resetting the working tree %j",
      async (args: string[]) => {
        const { cwd, rootManifest, rootContent, leafManifest, leafContent } = await setup();
        const lernaJson = path.join(cwd, "lerna.json");
        const lernaJsonContent = `${await fs.readFile(lernaJson, "utf8")}\n\n`;
        await fs.writeFile(lernaJson, lernaJsonContent);

        await lernaPublish(cwd)("from-package", "--skip-check-working-tree", ...args);

        expect(npmPublish).toHaveBeenCalled();
        expect(await fs.readFile(rootManifest, "utf8")).toBe(rootContent);
        expect(await fs.readFile(leafManifest, "utf8")).toBe(leafContent);
        expect(await fs.readFile(lernaJson, "utf8")).toBe(lernaJsonContent);
      }
    );

    it("keeps uncommitted changes when publishing fails", async () => {
      const { cwd, rootManifest, rootContent, leafManifest, leafContent } = await setup();
      let publishedContent: string | undefined;

      npmPublish.mockImplementationOnce(async () => {
        publishedContent = await fs.readFile(leafManifest, "utf8");
        throw new Error("some-error");
      });

      await expect(lernaPublish(cwd)("from-package", "--skip-check-working-tree")).rejects.toThrow(
        "some-error"
      );

      expect(publishedContent).toContain("gitHead");
      expect(await fs.readFile(rootManifest, "utf8")).toBe(rootContent);
      expect(await fs.readFile(leafManifest, "utf8")).toBe(leafContent);
    });

    it("does not reset the published manifests with --no-git-reset", async () => {
      const { cwd, leafManifest } = await setup();

      await lernaPublish(cwd)("from-package", "--skip-check-working-tree", "--no-git-reset");

      expect(await fs.readJSON(leafManifest)).toMatchObject({
        version: "9.9.9",
        gitHead: expect.any(String),
      });
    });
  });

  it("does not require a git repo", async () => {
    getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) =>
      Promise.resolve([nodes.find((node) => node.name === "package-1")])
    );

    const cwd = await initFixture("independent");

    // nuke the git repo first
    await fs.remove(path.join(cwd, ".git"));
    await lernaPublish(cwd)("from-package");

    expect(npmPublish).toHaveBeenCalled();
    expect(writePackage.updatedManifest("package-1")).not.toHaveProperty("gitHead");

    const logMessages = loggingOutput("notice");
    expect(logMessages).toContain("Unable to verify working tree, proceed at your own risk");
    expect(logMessages).toContain(
      "Unable to set temporary gitHead property, it will be missing from registry metadata"
    );
    expect(logMessages).toContain("Unable to reset working tree changes, this probably isn't a git repo.");
  });

  it("accepts --git-head override", async () => {
    getProjectsWithUnpublishedPackages.mockImplementationOnce((nodes) =>
      Promise.resolve([nodes.find((node) => node.name === "package-1")])
    );

    const cwd = await initFixture("independent");

    await lernaPublish(cwd)("from-package", "--git-head", "deadbeef");

    expect(npmPublish).toHaveBeenCalled();
    expect(writePackage.updatedManifest("package-1").gitHead).toBe("deadbeef");
  });
});
