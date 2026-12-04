import { beforeEach, expect, test, vi } from "vitest";
import { command } from "@/trace/client";

beforeEach(() => vi.clearAllMocks());

// test-setup.ts replaces "@/fs" for the UI tests; this is the real one.
const { writeTextFileAtomic } = await vi.importActual<typeof import("./fs")>("./fs");

test("a save goes through our atomic command, never through the plugin's truncating write", async () => {
  await writeTextFileAtomic("/p/main.py", "x = 1\n");
  expect(command).toHaveBeenCalledExactlyOnceWith("write_text_file_atomic", { path: "/p/main.py", text: "x = 1\n" });
});

test("a failure of the command rejects with its text", async () => {
  vi.mocked(command).mockRejectedValueOnce("cannot write /p/main.py: disk full");
  await expect(writeTextFileAtomic("/p/main.py", "")).rejects.toBe("cannot write /p/main.py: disk full");
});
