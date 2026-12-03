import { checkWorkingTree } from "./check-working-tree";
import { collectUncommitted as _collectUncommitted } from "./collect-uncommitted";
import { describeRef as _describeRef } from "./describe-ref";

vi.mock("./describe-ref");
vi.mock("./collect-uncommitted");

const describeRef = vi.mocked(_describeRef);
const collectUncommitted = vi.mocked(_collectUncommitted);

describe("check-working-tree", () => {
  it("resolves on a clean tree with no release tags", async () => {
    describeRef.mockResolvedValueOnce({ refCount: "1" } as any);

    const result = await checkWorkingTree({ cwd: "foo" });

    expect(result).toEqual({ refCount: "1" });
    expect(describeRef).toHaveBeenLastCalledWith({ cwd: "foo" });
  });

  it("only considers tags that match the provided pattern", async () => {
    describeRef.mockResolvedValueOnce({ refCount: "1" } as any);

    await checkWorkingTree({ cwd: "foo", match: "v*.*.*" });

    expect(describeRef).toHaveBeenLastCalledWith({ cwd: "foo", match: "v*.*.*" });
  });

  it("rejects when current commit has already been released", async () => {
    describeRef.mockResolvedValueOnce({ refCount: "0" } as any);

    await expect(checkWorkingTree()).rejects.toThrow("The current commit has already been released");
  });

  it("rejects when working tree has uncommitted changes", async () => {
    describeRef.mockResolvedValueOnce({ isDirty: true } as any);
    collectUncommitted.mockResolvedValueOnce(["AD file"]);

    await expect(checkWorkingTree()).rejects.toThrow("\nAD file");
  });

  it("passes cwd to collectUncommitted when working tree has uncommitted changes", async () => {
    describeRef.mockResolvedValueOnce({ isDirty: true } as any);
    collectUncommitted.mockResolvedValueOnce(["MM file"]);

    await expect(checkWorkingTree({ cwd: "foo" })).rejects.toThrow("Working tree has uncommitted changes");

    expect(collectUncommitted).toHaveBeenLastCalledWith({ cwd: "foo" });
  });
});
