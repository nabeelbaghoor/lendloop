#!/usr/bin/env node
// Sanity checks for the exported n8n workflows in n8n/workflows:
//  - valid JSON with nodes, connections and settings
//  - every connection points at a node that exists
//  - settings.errorWorkflow points at a workflow in the same folder
//  - no embedded credentials and nothing that looks like a secret
//  - $env is only used for the documented variables

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../n8n/workflows/", import.meta.url));
const ALLOWED_ENV = new Set(["LENDLOOP_WEBHOOK_SECRET", "CONVEX_SITE_URL"]);
const SECRET_PATTERNS = [
  [/\b[0-9a-f]{32,}\b/i, "long hex string"],
  [/\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}/, "API key"],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JWT"],
  [/Bearer\s+[A-Za-z0-9._-]{16,}/, "bearer token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/(password|passwd|api[_-]?key|secret)\s*[:=]\s*["'][^"'$]{6,}["']/i, "hard-coded secret"],
];

const files = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort();
const workflows = files.map((file) => {
  const text = readFileSync(join(DIR, file), "utf8");
  return { file, text, json: JSON.parse(text) };
});
const ids = new Set(workflows.map((w) => w.json.id));
const problems = [];

for (const { file, text, json } of workflows) {
  const fail = (message) => problems.push(`${file}: ${message}`);

  if (!Array.isArray(json.nodes) || json.nodes.length === 0) fail("no nodes");
  if (typeof json.connections !== "object") fail("no connections object");
  if (typeof json.settings !== "object") fail("no settings object");
  if (typeof json.name !== "string") fail("no name");

  const names = new Set((json.nodes ?? []).map((n) => n.name));
  for (const node of json.nodes ?? []) {
    for (const key of ["id", "name", "type", "typeVersion", "position"]) {
      if (node[key] === undefined) fail(`node "${node.name}" is missing ${key}`);
    }
    if (node.credentials) fail(`node "${node.name}" embeds credentials`);
  }
  for (const [from, outputs] of Object.entries(json.connections ?? {})) {
    if (!names.has(from)) fail(`connection from unknown node "${from}"`);
    for (const branch of outputs.main ?? []) {
      for (const target of branch ?? []) {
        if (!names.has(target.node)) fail(`connection to unknown node "${target.node}"`);
      }
    }
  }

  const errorWorkflow = json.settings?.errorWorkflow;
  if (errorWorkflow && !ids.has(errorWorkflow)) {
    fail(`errorWorkflow "${errorWorkflow}" is not in ${DIR}`);
  }

  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(text)) fail(`contains something that looks like a ${label}`);
  }
  for (const [, name] of text.matchAll(/\$env\.([A-Z0-9_]+)/g)) {
    if (!ALLOWED_ENV.has(name)) fail(`uses undocumented $env.${name}`);
  }
}

const handlers = workflows.filter((w) =>
  w.json.nodes.some((n) => n.type === "n8n-nodes-base.errorTrigger"),
);
if (handlers.length === 0) problems.push("no error workflow (Error Trigger) found");
for (const { file, json } of workflows) {
  const isHandler = handlers.some((h) => h.file === file);
  if (!isHandler && !json.settings?.errorWorkflow) {
    problems.push(`${file}: settings.errorWorkflow is not set`);
  }
}

if (problems.length > 0) {
  console.error(problems.map((p) => `x ${p}`).join("\n"));
  process.exit(1);
}
for (const { file, json } of workflows) {
  console.log(`ok ${file} (${json.nodes.length} nodes): ${json.name}`);
}
