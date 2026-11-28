/* Options page: Vira's address, the pairing token, the last pass. */
"use strict";

const $ = (id) => document.getElementById(id);

function show(report) {
  if (!report) { $("last").textContent = "none yet"; return; }
  if (report.error) { $("last").textContent = `${report.at}\nProblem: ${report.error}`; return; }
  $("last").textContent = [
    `${report.at} (${report.reason || "timer"})`,
    `${report.unread} unread on the Chrome reading list`,
    `${report.sent} pages read and sent to Vira, ${report.failed} could not be read`,
    `${report.marked} marked read and ${report.removed} removed because Vira saved them`,
    `${report.skipped} more waiting for a later pass`,
  ].join("\n");
}

async function load() {
  const o = await chrome.storage.local.get(["base", "token", "lastPass"]);
  $("base").value = o.base || "";
  $("token").value = o.token || "";
  show(o.lastPass);
}

$("save").onclick = async () => {
  await chrome.storage.local.set({ base: $("base").value.trim(), token: $("token").value.trim() });
  $("saved").textContent = "Saved.";
};

$("now").onclick = async () => {
  $("saved").textContent = "Checking...";
  const report = await chrome.runtime.sendMessage({ type: "pass-now" });
  $("saved").textContent = report ? "Done." : "A pass is already running.";
  show(report || (await chrome.storage.local.get("lastPass")).lastPass);
};

load();
