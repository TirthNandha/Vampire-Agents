// Stands in for npm, npx mocha, gh and git push in the keyless demo.
// usage: node fake-tool.mjs <demo folder> <step ms> <command> <args...>
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const [dir, stepMs, command, ...args] = process.argv.slice(2);
const line = args.join(" ");
const print = (value) => process.stdout.write(JSON.stringify(value, null, 2));
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const option = (name) => args[args.indexOf(name) + 1];

const worldFile = join(dir, "world.json");
const world = readJson(worldFile);
const save = () => {
  writeFileSync(`${worldFile}.tmp`, JSON.stringify(world));
  renameSync(`${worldFile}.tmp`, worldFile);
};
const dependencies = () => readJson("package.json").dependencies;

async function npm() {
  if (args[0] === "install") {
    await sleep(Number(stepMs));
    const packages = Object.fromEntries(
      Object.entries(dependencies()).map(([name, version]) => [`node_modules/${name}`, { version }])
    );
    writeFileSync("package-lock.json", JSON.stringify({ packages }));
  } else if (args[0] === "audit") {
    const entry = (name) => ({
      severity: "high",
      isDirect: true,
      via: [{ title: "Demo advisory", url: "https://example.invalid", severity: "high", range: "<1.0.1" }],
      nodes: [`node_modules/${name}`]
    });
    print({ vulnerabilities: Object.fromEntries(Object.keys(dependencies()).map((name) => [name, entry(name)])) });
  } else if (args[0] === "outdated") {
    print({});
  } else if (args[0] === "ls") {
    print({ name: "demo", dependencies: Object.fromEntries(Object.keys(dependencies()).map((name) => [name, {}])) });
  } else if (args[2] === "versions") {
    print(["1.0.0", "1.0.1"]);
  }
}

// Every third upgrade breaks a test until lib/compat.js mentions the package
async function mocha() {
  await sleep(Number(stepMs));
  const compat = existsSync("lib/compat.js") ? readFileSync("lib/compat.js", "utf8") : "";
  const broken = Object.entries(dependencies()).filter(
    ([name, version]) => version !== "1.0.0" && Number(name.slice(-2)) % 3 === 0 && !compat.includes(name)
  );
  print({
    stats: { tests: 10, passes: 10 - broken.length, pending: 0, failures: broken.length },
    failures: broken.map(([name]) => ({ fullTitle: `${name} still works`, err: { message: "changed API" } }))
  });
}

async function push() {
  await sleep(Number(stepMs));
  const [branch] = args.at(-1).replace("refs/heads/", "").split(":");
  world.branches[branch] = execFileSync("git", ["rev-parse", branch], { encoding: "utf8" }).trim();
  save();
}

function gh() {
  const pull = () => world.pulls.find((entry) => String(entry.number) === args[2]);
  if (line.startsWith("pr list")) {
    print(world.pulls.filter((entry) => entry.headRefName === option("--head")));
  } else if (line.startsWith("pr create")) {
    const number = world.pulls.length + 1;
    const url = `demo://pull/${number}`;
    world.pulls.push({ number, url, headRefName: option("--head"), state: "OPEN", isDraft: true, comments: [] });
    save();
  } else if (line.startsWith("pr ready")) {
    pull().isDraft = false;
    save();
  } else if (line.startsWith("pr view")) {
    print({ comments: pull().comments });
  } else if (line.startsWith("pr comment")) {
    pull().comments.push({ body: option("--body") });
    save();
  } else if (line.startsWith("run list")) {
    print([{ status: "completed", conclusion: "success" }]);
  }
}

if (command === "npm") await npm();
else if (command === "npx") await mocha();
else if (command === "git") await push();
else gh();
