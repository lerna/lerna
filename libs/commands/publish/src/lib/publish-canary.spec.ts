import {
  npmPublish as _npmPublish,
  promptConfirmation as _promptConfirmation,
  throwIfUncommitted as _throwIfUncommitted,
  writePackage as _writePackage,
} from "@lerna/core";
import {
  commandRunner,
  gitAdd,
  gitCommit,
  gitSHASerializer,
  gitTag,
  initFixtureFactory,
  loggingOutput,
} from "@lerna/test-helpers";
import fs from "fs-extra";
import path from "path";
import semver from "semver";

import * as childProcess from "@lerna/child-process";

// local modules _must_ be explicitly mocked
vi.mock("./get-packages-without-license", async () => {
  return {
    getPackagesWithoutLicense: vi.fn().mockResolvedValue([]),
  };
});
vi.mock("./verify-npm-package-access");
vi.mock("./get-npm-username");
vi.mock("./get-two-factor-auth-required");

const initFixture = initFixtureFactory(__dirname);

vi.mock("@lerna/core", async () => {
  const actual = (await vi.importActual("@lerna/core")) as any;
  return {
    ...actual,
    ...(await import("@lerna/test-helpers/__mocks__/@lerna/core")),
    // we're actually testing integration with git
    collectProjectUpdates: actual.collectProjectUpdates,
    gitCheckout: actual.gitCheckout,
  };
});

const promptConfirmation = vi.mocked(_promptConfirmation);
const throwIfUncommitted = vi.mocked(_throwIfUncommitted);

// The mock differs from the real thing
const npmPublish = _npmPublish as any;
const writePackage = _writePackage as any;

// file under test

import command from "../command";

const lernaPublish = commandRunner(command);

// stabilize commit SHA
expect.addSnapshotSerializer(gitSHASerializer);

async function initTaggedFixture(fixtureName, tagVersionPrefix = "v") {
  const cwd = await initFixture(fixtureName);

  if (fixtureName.indexOf("independent") > -1) {
    await Promise.all([
      gitTag(cwd, "package-1@1.0.0"),
      gitTag(cwd, "package-2@2.0.0"),
      gitTag(cwd, "package-3@3.0.0"),
      gitTag(cwd, "package-4@4.0.0"),
      gitTag(cwd, "package-5@5.0.0"),
    ]);
  } else {
    await gitTag(cwd, `${tagVersionPrefix}1.0.0`);
  }

  return cwd;
}

/**
 * ALL canary tests _require_ an actual commit _past_ the original tag,
 * as a canary release on the same commit as a tagged release is non-sensical.
 *
 * @param {String} cwd Current working directory
 * @param {Array[String]..} tuples Any number of [filePath, fileContent] configs
 */
async function setupChanges(cwd, ...tuples) {
  await Promise.all(
    tuples.map(([filePath, content]) => fs.outputFile(path.join(cwd, filePath), content, "utf8"))
  );
  await gitAdd(cwd, ".");
  await gitCommit(cwd, "setup");
}

describe("publish canary", () => {
  test("publish --canary", async () => {
    const cwd = await initTaggedFixture("normal");

    await setupChanges(
      cwd,
      ["packages/package-1/all-your-base.js", "belong to us"],
      ["packages/package-4/non-matching-semver.js", "senpai noticed me"]
    );
    await lernaPublish(cwd)("--canary");

    expect(promptConfirmation).toHaveBeenLastCalledWith("Are you sure you want to publish these packages?");
    expect(npmPublish.registry).toMatchInlineSnapshot(`
Map {
  "package-1" => "canary",
  "package-4" => "canary",
  "package-2" => "canary",
  "package-3" => "canary",
}
`);
    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
  "package-4": 1.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary --preid beta", async () => {
    const cwd = await initTaggedFixture("normal");

    await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
    await lernaPublish(cwd)("--canary", "--preid", "beta");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-beta.0.sha-SHA,
  "package-2": 1.0.1-beta.0.sha-SHA,
  "package-3": 1.0.1-beta.0.sha-SHA,
}
`);
  });

  test("publish --canary --tag-version-prefix='abc'", async () => {
    const cwd = await initTaggedFixture("normal", "abc");

    await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
    await lernaPublish(cwd)("--canary", "--tag-version-prefix", "abc");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary ignores an unrelated tag on the current commit", async () => {
    const cwd = await initTaggedFixture("normal");

    await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
    await gitTag(cwd, "h1.0.0");
    await lernaPublish(cwd)("--canary");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary --tag-version-prefix ignores an unrelated tag on the current commit", async () => {
    const cwd = await initTaggedFixture("normal", "abc");

    await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
    await gitTag(cwd, "v9.9.9");
    await lernaPublish(cwd)("--canary", "--tag-version-prefix", "abc");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary <semver>", async () => {
    const cwd = await initTaggedFixture("normal");

    await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
    await lernaPublish(cwd)("--canary", "prerelease");
    // prerelease === prepatch, which is the default

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary --independent", async () => {
    const cwd = await initTaggedFixture("independent");

    await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
    await lernaPublish(cwd)("--canary", "preminor");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.1.0-alpha.0.sha-SHA,
  "package-2": 2.1.0-alpha.0.sha-SHA,
  "package-3": 3.1.0-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary addresses unpublished package", async () => {
    const cwd = await initTaggedFixture("independent");

    await setupChanges(
      cwd,
      [
        "packages/package-6/package.json",
        JSON.stringify({
          name: "package-6",
          // npm init starts at 1.0.0,
          // but an unpublished 1.0.0 should be 1.0.0-alpha.0, n'est-ce pas?
          version: "0.1.0",
        }),
      ],
      ["packages/package-6/new-kids.js", "on the block"]
    );
    await lernaPublish(cwd)("--canary", "premajor");

    // there have been two commits since the beginning of the repo
    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-6": 1.0.0-alpha.1.sha-SHA,
}
`);
  });

  describe("publish --canary differential", () => {
    test("source", async () => {
      const cwd = await initTaggedFixture("snake-graph");

      await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
      await lernaPublish(cwd)("--canary", "patch");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
  "package-4": 1.0.1-alpha.0.sha-SHA,
  "package-5": 1.0.1-alpha.0.sha-SHA,
}
`);
    });

    test("internal", async () => {
      const cwd = await initTaggedFixture("snake-graph");

      await setupChanges(cwd, ["packages/package-3/malcolm.js", "in the middle"]);
      await lernaPublish(cwd)("--canary", "minor");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-3": 1.1.0-alpha.0.sha-SHA,
  "package-4": 1.1.0-alpha.0.sha-SHA,
  "package-5": 1.1.0-alpha.0.sha-SHA,
}
`);
    });

    test("pendant", async () => {
      const cwd = await initTaggedFixture("snake-graph");

      await setupChanges(cwd, ["packages/package-5/celine-dion.js", "all by myself"]);
      await lernaPublish(cwd)("--canary", "major");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-5": 2.0.0-alpha.0.sha-SHA,
}
`);
    });
  });

  describe("publish --canary sequential", () => {
    let cwd;

    beforeAll(async () => {
      cwd = await initTaggedFixture("snake-independent");
    });

    test("1. pendant", async () => {
      await setupChanges(cwd, ["packages/package-5/celine-dion.js", "all by myself"]);
      await lernaPublish(cwd)("--canary");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-5": 5.0.1-alpha.0.sha-SHA,
}
`);
    });

    test("2. internal", async () => {
      await setupChanges(cwd, ["packages/package-3/malcolm.js", "in the middle"]);
      await lernaPublish(cwd)("--canary");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-3": 3.0.1-alpha.1.sha-SHA,
  "package-4": 4.0.1-alpha.1.sha-SHA,
  "package-5": 5.0.1-alpha.1.sha-SHA,
}
`);
    });

    test("3. source", async () => {
      await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
      await lernaPublish(cwd)("--canary");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.2.sha-SHA,
  "package-2": 2.0.1-alpha.2.sha-SHA,
  "package-3": 3.0.1-alpha.2.sha-SHA,
  "package-4": 4.0.1-alpha.2.sha-SHA,
  "package-5": 5.0.1-alpha.2.sha-SHA,
}
`);
    });

    test("4. internal", async () => {
      await setupChanges(cwd, ["packages/package-3/malcolm.js", "tucker"]);
      await lernaPublish(cwd)("--canary");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-3": 3.0.1-alpha.3.sha-SHA,
  "package-4": 4.0.1-alpha.3.sha-SHA,
  "package-5": 5.0.1-alpha.3.sha-SHA,
}
`);
    });

    test("5. pendant", async () => {
      await setupChanges(cwd, ["packages/package-5/celine-dion.js", "my heart will go on"]);
      await lernaPublish(cwd)("--canary");

      expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-5": 5.0.1-alpha.4.sha-SHA,
}
`);
    });
  });

  describe("publish --canary dependency ranges", () => {
    test("writes parseable caret ranges pointing at canary versions", async () => {
      const cwd = await initTaggedFixture("normal");

      await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
      await lernaPublish(cwd)("--canary");

      const canaryVersion = writePackage.updatedManifest("package-1").version;
      const spec = writePackage.updatedManifest("package-2").dependencies["package-1"];

      expect(spec).toMatch(/^\^\d+\.\d+\.\d+-alpha\.\d+\.sha-[0-9a-f]+$/);
      expect(() => new semver.Range(spec)).not.toThrow();
      expect(semver.satisfies(canaryVersion, spec, { includePrerelease: true })).toBe(true);
    });

    test("writes parseable exact ranges pointing at canary versions with --exact", async () => {
      const cwd = await initTaggedFixture("normal");

      await setupChanges(cwd, ["packages/package-1/all-your-base.js", "belong to us"]);
      await lernaPublish(cwd)("--canary", "--exact");

      const canaryVersion = writePackage.updatedManifest("package-1").version;
      const spec = writePackage.updatedManifest("package-2").dependencies["package-1"];

      expect(spec).toMatch(/^\d+\.\d+\.\d+-alpha\.\d+\.sha-[0-9a-f]+$/);
      // an exact pin on a canary version must remain a valid comparator,
      // otherwise sibling packages are published uninstallable
      expect(() => new semver.Range(spec)).not.toThrow();
      expect(semver.satisfies(canaryVersion, spec, { includePrerelease: true })).toBe(true);
    });
  });

  test("publish --canary on tagged release exits early", async () => {
    const cwd = await initTaggedFixture("normal");

    await lernaPublish(cwd)("--canary");

    const logMessages = loggingOutput("success");
    expect(logMessages).toContain("Current HEAD is already released, skipping change detection.");
    expect(logMessages).toContain("No changed packages to publish");
  });

  test("publish --canary --force-publish on tagged release avoids early exit", async () => {
    const cwd = await initTaggedFixture("normal");

    await lernaPublish(cwd)("--canary", "--force-publish");

    const logMessages = loggingOutput("warn");
    expect(logMessages).toContain("all packages");
    // lerna WARN force-publish all packages

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-1": 1.0.1-alpha.0.sha-SHA,
  "package-2": 1.0.1-alpha.0.sha-SHA,
  "package-3": 1.0.1-alpha.0.sha-SHA,
  "package-4": 1.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary --force-publish <arg> on tagged release avoids early exit", async () => {
    const cwd = await initTaggedFixture("independent");

    // canary committish needs to have a parent, but still tagged on same revision
    await setupChanges(cwd, ["packages/package-5/arbitrary.js", "change"]);
    await gitTag(cwd, "package-5@5.0.1");

    // there are no _actual_ changes to package-2 or any of its dependencies
    await lernaPublish(cwd)("--canary", "--force-publish", "package-2");

    const logMessages = loggingOutput("warn");
    expect(logMessages).toContain("package-2");
    // lerna WARN force-publish package-2

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
Object {
  "package-2": 2.0.1-alpha.0.sha-SHA,
  "package-3": 3.0.1-alpha.0.sha-SHA,
}
`);
  });

  test("publish --canary with dirty tree throws error", async () => {
    throwIfUncommitted.mockImplementationOnce(() => {
      throw new Error("uncommitted");
    });

    const cwd = await initTaggedFixture("normal");
    const command = lernaPublish(cwd)("--canary");

    await expect(command).rejects.toThrow("uncommitted");
    // notably different than the actual message, but good enough here
  });

  test("publish --canary --git-head <sha> throws an error", async () => {
    const cwd = await initFixture("normal");
    const command = lernaPublish(cwd)("--canary", "--git-head", "deadbeef");

    await expect(command).rejects.toThrow(
      expect.objectContaining({
        prefix: "EGITHEAD",
      })
    );
  });

  test("publish --canary --include-merged-tags calls git describe correctly", async () => {
    const spy = vi.spyOn(childProcess, "exec");
    const cwd = await initTaggedFixture("normal");

    await lernaPublish(cwd)("--canary", "--include-merged-tags");

    expect(spy).toHaveBeenCalledWith(
      "git",
      // notably lacking "--first-parent"
      ["describe", "--always", "--long", "--dirty", "--match", "v*.*.*"],
      expect.objectContaining({ cwd })
    );
  });

  test("publish --canary without _any_ tags", async () => {
    const cwd = await initFixture("normal");
    await lernaPublish(cwd)("--canary");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
    Object {
      "package-1": 1.0.1-alpha.0.sha-SHA,
      "package-2": 1.0.1-alpha.0.sha-SHA,
      "package-3": 1.0.1-alpha.0.sha-SHA,
      "package-4": 1.0.1-alpha.0.sha-SHA,
    }
  `);
  });

  test("publish --canary without _any_ tags (independent)", async () => {
    const cwd = await initFixture("independent");
    await lernaPublish(cwd)("--canary");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
    Object {
      "package-1": 1.0.1-alpha.0.sha-SHA,
      "package-2": 2.0.1-alpha.0.sha-SHA,
      "package-3": 3.0.1-alpha.0.sha-SHA,
      "package-4": 4.0.1-alpha.0.sha-SHA,
      "package-6": 0.1.1-alpha.0.sha-SHA,
    }
  `);
  });

  test("publish --canary --no-private", async () => {
    // mostly to say, "yay you didn't explode!"
    // publish always skips private packages already
    const cwd = await initTaggedFixture("independent");
    await setupChanges(
      cwd,
      ["packages/package-1/all-your-base.js", "belong to us"],
      [
        "packages/package-3/package.json",
        JSON.stringify({
          name: "package-3",
          version: "3.0.0",
          private: true,
        }),
      ]
    );

    await lernaPublish(cwd)("--canary", "--no-private");

    expect(writePackage.updatedVersions()).toMatchInlineSnapshot(`
    Object {
      "package-1": 1.0.1-alpha.0.sha-SHA,
      "package-2": 2.0.1-alpha.0.sha-SHA,
    }
  `);
  });

  test("publish throws error when --build-metadata and --canary are both applied", async () => {
    const cwd = await initFixture("independent");
    await expect(() => lernaPublish(cwd)("--build-metadata", "001", "--canary")).rejects.toThrow(
      expect.objectContaining({
        name: "ValidationError",
        message: "Cannot use --build-metadata in conjunction with --canary option.",
      })
    );
  });
});
