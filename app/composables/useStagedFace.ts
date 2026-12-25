// The face a folder's rows wear (useEditorMode's rowFace), folder by folder.
//
// A switch between reading, editing and packing restyles every row it reaches, and the
// first one builds their other face. On a list of 149 rows that was 60ms in the one frame
// where everything starts to move, for the dozen rows on screen (Ryan, 2026-12-23: "a lot of
// micro stutter"). So the folders on screen, and near it, turn with the switch, and the
// others once it has settled, one a frame, nearest first; or as soon as you go to scroll.
import type { InjectionKey, Ref } from "vue";
import type { Turning } from "~/utils/keepPlace";

/** Which of a row's two faces its folder has needed: each is built then, and kept. And
 *  whether it's being packed. */
export interface RowFaces {
  everEdit: Readonly<Ref<boolean>>;
  everText: Readonly<Ref<boolean>>;
  packing: Readonly<Ref<boolean>>;
}
export const ROW_FACES: InjectionKey<RowFaces> = Symbol("row faces");

export function useStagedFace(el: Readonly<Ref<HTMLElement | null>>) {
  const mode = useEditorMode();
  const face = ref(mode.rowFace.value);
  const everEdit = ref(face.value === "edit");
  const everText = ref(face.value !== "edit");
  provide(ROW_FACES, { everEdit, everText, packing: computed(() => face.value === "pack") });

  // how far off screen it stands, in px; 0 on it. The hidden view's folders have no box and
  // so stand at 0: they turn under Trip's cover, or behind it.
  const distance = () => {
    const box = el.value?.getBoundingClientRect();
    return box ? Math.max(0, -box.bottom, box.top - window.innerHeight) : 0;
  };
  const me: Turning = {
    distance,
    turn() {
      face.value = mode.rowFace.value;
      (face.value === "edit" ? everEdit : everText).value = true;
    },
  };
  const near = () => distance() < window.innerHeight / 2;

  watch(mode.rowFace, () => {
    if (near()) me.turn();
    // (turned straight away if that chunk can't be had)
    else import("~/utils/keepPlace").then((k) => k.turnLater(me, () => mode.switching.value), me.turn);
  });
  // the fields of the first Edit, built a moment ahead of it (GearEditor's setEditing)
  watch(mode.everEdit, (needed) => {
    if (needed && near()) everEdit.value = true;
  });
  return face;
}
