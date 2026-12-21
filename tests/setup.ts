// No test counts a page view. The app every *.nuxt.test.ts boots starts Vercel's counting once it is
// idle (plugins/analytics.client.ts), and in a short file that moment could come after the file's
// window was gone: "window is not defined", an error in no test that failed the whole run. A file
// about the counting puts its own mock over this one (analytics.nuxt.test.ts).
import { vi } from "vitest";

vi.mock("@vercel/analytics/nuxt/runtime", () => ({ injectAnalytics: () => {}, track: () => {} }));
