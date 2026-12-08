/**
 * Context compressor for devjournal.
 * Condenses verbose timeline entries into a ultra-compact (~500 token) snapshot.
 */

import fs from "fs/promises";
import path from "path";

/**
 * Compress journal entries for a project into a dense markdown summary block.
 * `journalDir` may be the project journal dir itself (containing
 * journal.jsonl) or the journal root containing <projectSlug>/journal.jsonl.
 */
export async function compressJournalEntries(journalDir, projectSlug, { limit = 50, maxTokens = 500 } = {}) {
  const candidates = [
    path.join(journalDir, "journal.jsonl"),
    path.join(journalDir, projectSlug, "journal.jsonl"),
    path.join(journalDir, "log.jsonl"),
    path.join(journalDir, projectSlug, "log.jsonl"),
  ];
  let raw = null;
  for (const file of candidates) {
    try { raw = await fs.readFile(file, "utf8"); break; } catch { /* try next */ }
  }
  if (raw === null) {
    return {
      projectSlug,
      compressedText: `# Compressed Journal Snapshot: ${projectSlug}\nNo log entries found.`,
      entriesCount: 0,
      estimatedTokenCount: 15,
    };
  }

  const entries = raw.split("\n").filter((l) => l.trim())
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean)
    .map((e) => ({
      ts: e.ts || e.timestamp || "",
      type: e.type || e.entryType || (e.tags?.includes("decision") ? "decision" : e.tags?.includes("blocker") ? "blocker" : "note"),
      title: e.title || e.text || e.summary || "(untitled)",
      body: e.body || "",
      files: e.files || (e.file ? [e.file] : []),
    }))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
    .slice(0, Math.max(1, limit));

  const decisions = entries.filter((e) => e.type === "decision").map((e) => e.title);
  const blockers = entries.filter((e) => e.type === "blocker").map((e) => e.title);
  const done = entries.filter((e) => e.type === "done").map((e) => e.title);
  const filesTouched = new Set(entries.flatMap((e) => e.files));

  let resultText = [
    `# Compressed Journal Snapshot: ${projectSlug}`,
    `Generated: ${new Date().toISOString()}`,
    `Entries Processed: ${entries.length}`,
    ``,
    `## Key Decisions (${decisions.length})`,
    ...(decisions.length ? decisions.slice(0, 10).map((d) => `- ${d}`) : ["- None recorded"]),
    ``,
    `## Blockers (${blockers.length})`,
    ...(blockers.length ? blockers.slice(0, 10).map((d) => `- ${d}`) : ["- None"]),
    ``,
    `## Done (${done.length})`,
    ...(done.length ? done.slice(0, 10).map((d) => `- ${d}`) : ["- None"]),
    ``,
    `## Files Touched (${filesTouched.size})`,
    ...(filesTouched.size ? Array.from(filesTouched).slice(0, 15).map((x) => `- \`${x}\``) : ["- None"]),
    ``,
    `## Latest Entry`,
    entries[0] ? `> ${entries[0].title} (${entries[0].ts})` : "No entries.",
  ].join("\n");

  const maxChars = Math.max(200, (Number(maxTokens) || 500) * 4);
  if (resultText.length > maxChars) resultText = resultText.slice(0, maxChars) + "\n...(truncated)";

  return {
    projectSlug,
    compressedText: resultText,
    entriesCount: entries.length,
    estimatedTokenCount: Math.ceil(resultText.length / 4),
  };
}
