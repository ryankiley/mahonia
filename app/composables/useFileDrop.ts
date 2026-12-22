import { ref } from "vue";
import { useWindowEvent } from "~/composables/dom";

const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

/**
 * A FILE DRAGGED FROM THE DESKTOP, while the component is up. A drag the page `takes` is kept from
 * the browser wherever it's let go, which would open the file in place of the page, and `onFile`
 * has the file where it's let go `over` the target: the whole page, unless said. What's returned
 * says where such a drag is: over the target, elsewhere on the page, or, null, nowhere.
 */
export function useFileDrop(
  onFile: (file: File) => void,
  { takes = () => true, over = () => true, onEnter }: { takes?: (e: DragEvent) => boolean; over?: (e: DragEvent) => boolean; onEnter?: () => void } = {},
) {
  const dropping = ref<"page" | "target" | null>(null);
  const ours = (e: DragEvent) => carriesFiles(e) && takes(e);
  useWindowEvent("dragover", (e) => {
    if (!ours(e)) return void (dropping.value = null);
    e.preventDefault();
    if (!dropping.value) onEnter?.();
    dropping.value = over(e) ? "target" : "page";
    e.dataTransfer!.dropEffect = over(e) ? "copy" : "none";
  });
  useWindowEvent("dragleave", (e) => {
    // leaving the window, not crossing from one element to the next
    if (!e.relatedTarget) dropping.value = null;
  });
  useWindowEvent("drop", (e) => {
    dropping.value = null;
    if (!ours(e)) return;
    e.preventDefault();
    const file = e.dataTransfer?.files[0];
    if (file && over(e)) onFile(file);
  });
  return dropping;
}
