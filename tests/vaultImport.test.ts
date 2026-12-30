// Putting gear back — the parse half, and the round trip it exists to close.
//
// The load-bearing claim is that a file /gear just handed you comes back in as the
// gear it left as. Both formats are tested against the EXPORTER rather than against
// hand-written fixtures, so the two can't drift apart without a failure here.

import { describe, expect, it } from "vitest";
import { vaultRow as row } from "./helpers/vault";
import { folder, item, snapshotFor } from "./helpers/list";
import { listToJson } from "../shared/exporters/json";
import { listToCsv } from "../shared/exporters/csv";
import { vaultToCsv, vaultToJson } from "../shared/exporters/vault";
import { parseVaultImport, vaultImportFromCsv, vaultImportFromJson } from "../shared/vaultImport";
import { MAX_CATALOG_ID, MAX_FOLDERS } from "../shared/ops";
import { VAULT_IMPORT_MAX } from "../shared/vault";

describe("vaultImportFromJson — our own backup, back", () => {
  const gear = {
    items: [
      row({
        name: "Duplex",
        brand: "Zpacks",
        commonName: "Tent",
        priceCents: 69_900,
        currency: "USD",
        productUrl: "https://example.com/tent",
        pinned: ["weight", "price"],
      }),
      row({ name: "Bar", classification: "consumable", kcal: 250, weightMg: 68_000 }),
    ],
  };

  // The file is anyone's to write. The class is one of three words, and anything else
  // a row says there is not carried in as if it were one.
  it("keeps a row's class only when it is one a row can have", () => {
    const file = (classification: unknown) => JSON.stringify({ items: [{ name: "Bar", weightMg: 68_000, classification }] });
    for (const real of ["base", "worn", "consumable"]) {
      expect(vaultImportFromJson(file(real))!.rows[0]!.classification, real).toBe(real);
    }
    for (const not of ["__proto__", "constructor", "Consumable", "", 1, null, ["worn"], { toString: "worn" }]) {
      const read = vaultImportFromJson(file(not))!.rows[0]!;
      expect(read.name).toBe("Bar");
      expect(read.classification, JSON.stringify(not)).toBeUndefined();
    }
  });

  it("carries every field the export wrote", () => {
    const back = vaultImportFromJson(vaultToJson(gear))!;
    expect(back.from).toBe("json");
    const tent = back.rows.find((r) => r.name === "Duplex")!;
    expect(tent.brand).toBe("Zpacks");
    expect(tent.commonName).toBe("Tent");
    expect(tent.weightMg).toBe(539_000);
    expect(tent.priceCents).toBe(69_900);
    expect(tent.currency).toBe("USD");
    expect(tent.productUrl).toBe("https://example.com/tent");
  });

  it("carries what only /gear writes: how many you own, a picked icon, the weight's unit", () => {
    const back = vaultImportFromJson(
      vaultToJson({ items: [row({ name: "NOBO Bottle", owned: 3, icon: "bottle", entryUnit: "oz" })] }),
    )!;
    expect(back.rows[0]).toMatchObject({ owned: 3, icon: "bottle", entryUnit: "oz" });
  });

  it("reads past an older backup's folders: My Gear groups by kind now", () => {
    const old = JSON.stringify({ folders: [{ id: 1, name: "Shelter" }], items: [{ ...row({ name: "Duplex" }), folderId: 1 }] });
    const back = vaultImportFromJson(old)!;
    expect(back.rows.map((r) => r.name)).toEqual(["Duplex"]);
    expect(back.rows[0]!.folder).toBeUndefined();
  });

  it("restores the pins — most of what makes a backup faithful", () => {
    const back = vaultImportFromJson(vaultToJson(gear))!;
    expect(back.rows.find((r) => r.name === "Duplex")!.pinned).toEqual(["weight", "price"]);
  });

  it("never trusts a normKey from a file", () => {
    // the identity is re-derived server-side from the spelling; a forged key could
    // otherwise collide two unrelated rows or dodge a tombstone
    const back = vaultImportFromJson(
      JSON.stringify({ folders: [], items: [{ name: "Duplex", normKey: "something else" }] }),
    )!;
    expect(back.rows[0]!.normKey).toBe("");
  });

  it("drops a catalog id outside the database range before showing the import preview", () => {
    const back = vaultImportFromJson(
      JSON.stringify({ folders: [], items: [{ name: "Duplex", catalogItemId: MAX_CATALOG_ID + 1 }] }),
    )!;
    expect(back.rows[0]!.catalogItemId).toBeUndefined();
  });

  it("drops a pin token that isn't one, and rows with no name", () => {
    const back = vaultImportFromJson(
      JSON.stringify({
        folders: [],
        items: [{ name: "Duplex", pinned: ["weight", "nonsense"] }, { name: "  " }, {}],
      }),
    )!;
    expect(back.rows).toHaveLength(1);
    expect(back.rows[0]!.pinned).toEqual(["weight"]);
  });

  it("returns null for JSON that isn't ours, so the caller can try CSV", () => {
    expect(vaultImportFromJson("{}")).toBeNull();
    expect(vaultImportFromJson("not json")).toBeNull();
  });
});

describe("vaultImportFromCsv — any spreadsheet, as gear", () => {
  it("reads back the CSV /gear just wrote", () => {
    const csv = vaultToCsv(
      {
        items: [
          row({ name: "Duplex", brand: "Zpacks", commonName: "Tent" }),
          row({ name: "Bar", classification: "consumable", kcal: 250, weightMg: 68_000 }),
        ],
      },
      "g",
    );
    const back = vaultImportFromCsv(csv);
    expect(back.from).toBe("csv");
    expect(back.rows.map((r) => r.name)).toEqual(["Duplex", "Bar"]);
    expect(back.rows[0]!.brand).toBe("Zpacks");
    expect(back.rows[0]!.weightMg).toBe(539_000);
    expect(back.rows[1]!.kcal).toBe(250);
  });

  it("reads the count you own back from the Qty column the CSV writes", () => {
    const csv = vaultToCsv({ items: [row({ name: "NOBO Bottle", owned: 3 }), row({ name: "Duplex" })] }, "g");
    const back = vaultImportFromCsv(csv);
    expect(back.rows.find((r) => r.name === "NOBO Bottle")!.owned).toBe(3);
    expect(back.rows.find((r) => r.name === "Duplex")!.owned).toBeUndefined();
  });

  it("keeps gear you own but haven't weighed", () => {
    // capture's worthiness rule would drop these — it exists to keep half-typed
    // rows out of a vault while you type, and nothing in a chosen file is half-typed
    const back = vaultImportFromCsv("Item Name,Weight\nMYOG quilt,\nTitanium spork,");
    expect(back.rows.map((r) => r.name)).toEqual(["MYOG quilt", "Titanium spork"]);
    expect(back.rows[0]!.weightMg).toBe(0);
  });

  it("states no pins — a CSV records values, not decisions", () => {
    const back = vaultImportFromCsv("Item Name,Weight,Unit\nDuplex,539,g");
    expect(back.rows[0]!.pinned).toBeUndefined();
  });

  it("keeps every row past a packing list's folder limit", () => {
    const csv = [
      "Category,Item Name,Weight,Unit",
      ...Array.from({ length: MAX_FOLDERS + 1 }, (_, i) => `Folder ${i},Item ${i},1,g`),
    ].join("\n");

    const back = vaultImportFromCsv(csv);
    expect(back.rows).toHaveLength(MAX_FOLDERS + 1);
    expect(back.rows.find((row) => row.name === `Item ${MAX_FOLDERS}`)).toBeDefined();
  });

  it("fills its own ceiling from the rows that are gear, past a packing list's item limit", () => {
    // a spreadsheet with weighted spacer rows and no names: a list keeps those as rows,
    // and a list-sized cap counted them, so the gear after row 1,000 never arrived
    // although the server takes VAULT_IMPORT_MAX pieces of real gear
    const csv = [
      "Item Name,Weight,Unit",
      ...Array.from({ length: 60 }, () => ",100,g"),
      ...Array.from({ length: VAULT_IMPORT_MAX }, (_, i) => `Item ${i},1,g`),
    ].join("\n");

    const back = vaultImportFromCsv(csv);
    expect(back.rows).toHaveLength(VAULT_IMPORT_MAX);
    expect(back.rows.at(-1)!.name).toBe(`Item ${VAULT_IMPORT_MAX - 1}`);
  });
});

describe("parseVaultImport — the sniff", () => {
  it("reads a JSON backup as JSON and anything else as CSV", () => {
    expect(parseVaultImport(vaultToJson({ items: [row()] })).from).toBe("json");
    expect(parseVaultImport("Item Name,Weight\nDuplex,539").from).toBe("csv");
  });

  it("reads JSON that isn't a gear backup as nothing, never as CSV", () => {
    expect(parseVaultImport('{"nope":1}').rows).toEqual([]);
    // pretty-printed, a CSV reading made a piece of every line
    expect(parseVaultImport(JSON.stringify({ nope: 1, more: [1, 2, 3] }, null, 2))).toEqual({ rows: [], from: "json" });
  });
});

// The two other files of ours a person might hand My Gear: the account export, which
// holds My Gear whole, and a list's own backup.
describe("parseVaultImport — the account export and a list's backup", () => {
  it("reads the gear out of an account export, as the browser saves it", () => {
    const gear = JSON.parse(vaultToJson({ items: [row({ name: "Duplex", brand: "Zpacks", weightMg: 510_000 })] }));
    const takeout = JSON.stringify({ format: "mahonia-account-export", version: 1, exportedAt: "x", lists: [{ title: "Trip", folders: [], items: [] }], gear }, null, 2);
    const back = parseVaultImport(takeout);
    expect(back.from).toBe("json");
    expect(back.rows.map((r) => [r.brand, r.name, r.weightMg])).toEqual([["Zpacks", "Duplex", 510_000]]);
  });

  it("reads a list's backup as the gear in it, weights included, its headings and water left out", () => {
    const list = snapshotFor({
      folders: [folder()],
      items: [
        item({ id: "t", name: "Duplex", brand: "Zpacks", unitWeightMg: 510_000 }),
        item({ id: "d", name: "Monday", sortOrder: 1 }),
        item({ id: "d1", parentId: "d", name: "Bloks", unitWeightMg: 60_000, qty: 3 }),
        item({ id: "w", name: "Water", unitWeightMg: 2_000_000, sortOrder: 2 }),
      ],
    });
    const back = parseVaultImport(listToJson(list));
    expect(back.from).toBe("json");
    expect(back.rows.map((r) => [r.name, r.weightMg, r.owned])).toEqual([["Duplex", 510_000, undefined], ["Bloks", 60_000, 3]]);
  });

  it("leaves a list CSV's headings out too, now that it says which rows are groups", () => {
    const list = snapshotFor({
      folders: [folder()],
      items: [item({ id: "d", name: "Monday" }), item({ id: "d1", parentId: "d", name: "Bloks", unitWeightMg: 60_000 })],
    });
    expect(parseVaultImport(listToCsv(list)).rows.map((r) => r.name)).toEqual(["Bloks"]);
  });
});
