import { LIST_CODE_HEADER, normalizeShareCode } from "~~/shared/links";
import { SESSION_HINT_COOKIE } from "~~/shared/session";
import type { ListSnapshot } from "~~/shared/types";

// THE LIST, ASKED FOR WHILE THE APP IS STILL DOWNLOADING. The editor used to ask for its
// list only once every script had arrived and run, so a list this browser hadn't opened
// before waited for the whole app and then for a round trip on top. But everything the
// request needs is in the address, so /e/{code} carries one small inline script that sends
// it from the <head>, and load() (useGearList) takes the answer instead of asking again.
//
// It only ever saves time. load() asks for itself whenever there is no answer to take: no
// script ran, the request failed (its own is what tells a dead link from a bad connection),
// or the answer is older than this device's copy.

/** What the inline script leaves on `window` for load() to find. */
interface HeadStart {
  /** whose request it was: the edit token, or the share code opened on the session */
  key: string;
  /** the readable cookies it went out under, so an answer for one session is never
   *  taken by another */
  cookie: string;
  answer: Promise<{ snapshot: ListSnapshot } | null>;
}
declare global {
  interface Window {
    __listHeadStart?: HeadStart;
  }
}

/**
 * The inline script. It reads the address by editorCapability's rule (app/utils/editorRoute):
 * the fragment is the edit token, and with none a share code counts only beside the
 * signed-in hint. A code it would have to fold first (typed by hand) is left to load().
 * The token goes where load() sends it, in a header to this site, and nowhere else.
 */
export const LIST_HEAD_START_SCRIPT = `(function(){try{
var t=decodeURIComponent(location.hash.slice(1)),c=location.pathname.split("/")[2]||"",k=document.cookie,h={};
if(t)h.Authorization="Bearer "+t;
else if(/^[0-9A-HJKMNP-TV-Z]{12}$/.test(c)&&k.split("; ").indexOf("${SESSION_HINT_COOKIE}=1")>=0)h["${LIST_CODE_HEADER}"]=c;
else return;
window.__listHeadStart={key:t||c,cookie:k,answer:fetch("/api/edit/list",{headers:h}).then(function(r){return r.ok?r.json():null}).catch(function(){return null})}
}catch(e){}})()`;

/** The answer already on its way for this list, once, or undefined. Whatever is there is
 *  let go either way: it was for the list the page opened on, and never for a later one. */
export function takeListHeadStart(cap: { token?: string; code?: string }): HeadStart["answer"] | undefined {
  if (typeof window === "undefined") return undefined;
  const held = window.__listHeadStart;
  window.__listHeadStart = undefined;
  const key = cap.token || normalizeShareCode(cap.code);
  return held && key && held.key === key && held.cookie === document.cookie ? held.answer : undefined;
}
