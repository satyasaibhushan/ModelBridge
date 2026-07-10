import { expect, test } from "bun:test";
import { runProcess, SerialQueue } from "../src/process";

test("runProcess captures output", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "console.log('hello')"],
    cwd: process.cwd(),
    timeoutMs: 1_000,
  });

  expect(result).toMatchObject({ exitCode: 0, stdout: "hello\n" });
});

test("SerialQueue runs one job at a time", async () => {
  const queue = new SerialQueue();
  const events: string[] = [];
  const first = queue.run(async () => {
    events.push("first:start");
    await Bun.sleep(10);
    events.push("first:end");
  });
  const second = queue.run(async () => {
    events.push("second:start");
  });

  await Promise.all([first, second]);
  expect(events).toEqual(["first:start", "first:end", "second:start"]);
});
