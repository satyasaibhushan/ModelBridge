import { expect, test } from "bun:test";
import { createCodexCliProvider } from "../src/providers";

test("command failures omit warning noise and retain the final error", async () => {
  const provider = createCodexCliProvider(
    async () => ({
      exitCode: 1,
      stdout: "",
      stderr: [
        "2026-07-10T19:04:44Z WARN module: harmless warning",
        "2026-07-10T19:04:45Z WARN module: another warning",
        "ERROR: authentication expired",
      ].join("\n"),
    }),
    (command) => command,
  );

  await expect(provider.generate({ prompt: "Hello" })).rejects.toThrow(
    "authentication expired",
  );
});
