import { defineEventHandler, getRequestURL, setHeader } from "h3";
import { setDailyEdgeCache } from "../utils/http";

// llms.txt — a plain-text map of the site for AI agents / LLM fetchers that would
// otherwise land on the client-rendered editor shell (/, /e) and read nothing. Points
// them at the server-rendered, human-readable surfaces. Host comes from the request so
// it works on any deploy domain (mirrors robots.txt / sitemap.xml).
//
// A map, not a gate: nothing here grants or refuses a fetch. What a fetcher MAY read
// is robots.txt's job, which is why the share views are named here (they are readable)
// and no longer disallowed there.
export default defineEventHandler((event) => {
  const origin = getRequestURL(event).origin;
  setHeader(event, "Content-Type", "text/plain; charset=utf-8");
  setDailyEdgeCache(event);
  return [
    "# Mahonia",
    "",
    "> An outdoor gear-list and pack-weight tracker for hiking, backpacking and",
    "> trail running. Make a list, see what it weighs, and share it. No login",
    "> needed, no app.",
    "",
    "The list editor (/e) is a client-rendered app whose data lives behind an edit",
    "token in the URL fragment, so it serves no readable HTML to a fetch. Use the",
    "server-rendered pages below instead.",
    "",
    "## Pages",
    "",
    `- [About](${origin}/about): what Mahonia is and why it exists`,
    `- [Help](${origin}/help): how links, weights, imports, trip planning, and the connector work`,
    `- [Make a video of your route in 3D](${origin}/trail-spin): a free tool that turns a GPX, KML, TCX or FIT file into a spinning 3D line saved as a video, made in the browser`,
    "- [What's new](https://github.com/ryankiley/mahonia/releases): a release per day that ships something",
    `- [Legal](${origin}/legal): privacy policy and terms of use`,
    "",
    "## Catalog",
    "",
    "Every product in the gear catalog has a page at /catalog/{brand}/{product}: each",
    "variant's cited weight in grams and ounces, the maker's own words for it and a link",
    "to the page they were read from. Every page is listed in the sitemap.",
    "",
    `- ${origin}/catalog/durston/x-mid-2: one product's page, for the shape`,
    "",
    "## Shared lists",
    "",
    "A share link (/s/{code}) is a read-only view of one list, rendered on the server",
    "with every row in the HTML, so it can be fetched and read as it is. It is listed",
    "nowhere and carries a noindex tag: readable by whoever holds the link, not",
    "discoverable.",
    "",
    `- ${origin}/s/{code}: the list as a page`,
    `- ${origin}/s/{code}.md: the same list as Markdown, served as plain text: one table`,
    "  per folder and a totals block, for pasting into a chat or a note",
    "",
    "## Connect an assistant",
    "",
    `Mahonia is a remote MCP server at ${origin}/mcp (Streamable HTTP, JSON-RPC over POST,`,
    "no sign-in). Added as a connector, an assistant has six tools. Four work from links: read a shared list by",
    "its share code or link, as data or Markdown; search the gear catalog, or fetch one",
    "product's variants with their cited weights; make a list; and, holding its edit link,",
    "change a list in one call: its title, dates and trail, its folders, new rows (into a",
    "folder or under a group), changes to the rows already there (fields, folder, place,",
    "group, catalog link), and removals. A share link is the permission to read and an edit",
    "link the permission to change, exactly as they are for a person; the edit link travels",
    "as an argument, never in the address. Signed in, the same tools reach an account: its",
    "filed lists, named by share code so one can be opened, and with read-and-change access",
    "changed, without a link; and the other two tools read and change its My Gear, catalog links",
    "included. The first call to one asks the",
    "person to sign in to Mahonia (OAuth 2.1, discovery under",
    `${origin}/.well-known), or the connector carries an access token made at`,
    `${origin}/account under Assistant access as an Authorization header.`,
    "",
    `- [MCP endpoint](${origin}/mcp): Streamable HTTP, JSON-RPC over POST, no sign-in`,
    "- Registry listing: app.mahonia/mahonia at https://registry.modelcontextprotocol.io",
    "",
  ].join("\n");
});
