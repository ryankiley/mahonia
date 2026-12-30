import { defineEventHandler } from "h3";
import { bumpUsage } from "../../utils/catalog";
import { useDb } from "../../utils/db";
import { arrayOf, readJsonBodyCapped, setNoIndex } from "../../utils/http";
import { isCatalogId } from "../../../shared/ops";
import { overPairLimit, rateLimit } from "../../utils/rateLimit";

/** The editor sends the one row just picked; a few at once is room to spare. */
const MAX_IDS = 10;

// Bump usage_count when catalog items are added to a list, so autocomplete
// ranking improves with real use. Best-effort, rate-limited, ids capped, and a row
// counted once an hour for any one address: the count is a rank everyone sees.
export default defineEventHandler(async (event) => {
  setNoIndex(event);
  await rateLimit(event, "catalog-use");
  const body = await readJsonBodyCapped<{ ids?: unknown }>(event, 8_000);
  const ids = [...new Set(arrayOf(body?.ids, (n): n is number => typeof n === "number").filter(isCatalogId))].slice(0, MAX_IDS);
  const fresh: number[] = [];
  // a limiter that can't be reached counts nothing, as it lets nothing else through
  for (const id of ids) if (!(await overPairLimit(event, "catalog-use-row", String(id)).catch(() => true))) fresh.push(id);
  if (!fresh.length) return { ok: true };
  const db = await useDb();
  await bumpUsage(db, fresh);
  return { ok: true };
});
