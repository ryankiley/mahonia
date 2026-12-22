import type { InjectionKey } from "vue";

// The editor's toast, by inject, for the parts of it that have something to SAY: a row's save
// to My Gear that didn't land, a trail link copied. It was an event relayed up through the
// nested row, the folder's rows and the folder, four components that had nothing to add to
// it. A file of its own, not ItemRow's: whatever says something would otherwise bring the
// gear row and its styles with it (3 KB of the first load, by way of the link card).
export const ROW_FLASH: InjectionKey<(message: string) => void> = Symbol("flash");
