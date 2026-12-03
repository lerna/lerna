import { Fixture } from "@lerna/e2e-utils";

describe("lerna-version-tag-version-prefix", () => {
  let fixture: Fixture;

  beforeEach(async () => {
    fixture = await Fixture.create({
      e2eRoot: process.env.E2E_ROOT,
      name: "lerna-version-tag-version-prefix",
      packageManager: "npm",
      initializeGit: true,
      lernaInit: { args: [`--packages="packages/*"`] },
      installDependencies: true,
    });
    await fixture.lerna("create package-a -y");
    await fixture.lerna("create package-b -y");
    await fixture.lerna("create package-c -y");
    await fixture.createInitialGitCommit();
    await fixture.exec("git push origin test-main");
  });
  afterEach(() => fixture.destroy());

  async function commitChange(packageName: string) {
    await fixture.updateJson(`packages/${packageName}/package.json`, (json) => ({
      ...json,
      description: `${json.description} with an update`,
    }));
    await fixture.exec(`git commit -am "fix: update ${packageName}"`);
    await fixture.exec("git push origin test-main");
  }

  it("should version a change when an unrelated tag is on the current commit", async () => {
    await fixture.lerna("version 3.3.3 -y");
    await commitChange("package-a");
    await fixture.exec("git tag -a h1.0.0 -m h1.0.0");

    const changed = await fixture.lerna("changed");
    expect(changed.combinedOutput).toContain("Looking for changed packages since v3.3.3");

    const version = await fixture.lerna("version patch -y");
    expect(version.combinedOutput).toContain("package-a: 3.3.3 => 3.3.4");
    expect(version.combinedOutput).not.toContain("package-b:");

    const remoteTag = await fixture.exec("git ls-remote origin refs/tags/v3.3.4");
    expect(remoteTag.combinedOutput).toContain("refs/tags/v3.3.4");
  });

  it("should version the changes made before and after an unrelated tag", async () => {
    await fixture.lerna("version 3.3.3 -y");
    await commitChange("package-a");
    await fixture.exec("git tag -a c1.0.0 -m c1.0.0");
    await commitChange("package-b");

    const version = await fixture.lerna("version patch -y");
    expect(version.combinedOutput).toContain("package-a: 3.3.3 => 3.3.4");
    expect(version.combinedOutput).toContain("package-b: 3.3.3 => 3.3.4");
    expect(version.combinedOutput).not.toContain("package-c:");
  });

  it("should only use tags with the custom prefix", async () => {
    await fixture.lerna("version 3.3.3 -y --tag-version-prefix=release/");
    await commitChange("package-a");
    await fixture.exec("git tag -a v9.9.9 -m v9.9.9");

    const changed = await fixture.lerna("changed --tag-version-prefix=release/");
    expect(changed.combinedOutput).toContain("Looking for changed packages since release/3.3.3");

    const version = await fixture.lerna("version patch -y --tag-version-prefix=release/");
    expect(version.combinedOutput).toContain("package-a: 3.3.3 => 3.3.4");
    expect(version.combinedOutput).not.toContain("package-b:");
  });
});
