import { describe, expect, it } from "vitest";
import { IconClaudeai, IconGemini, IconOpenai } from "../app/icons/central";
import { clientMark, isClientReturnUrl } from "../app/utils/clientMark";

const https = (host: string) => ({ host, loopback: false });
const loopback = { host: "127.0.0.1:33418", loopback: true };

describe("clientMark", () => {
  it("names Claude from its metadata document's host, wherever the answer goes", () => {
    for (const back of [https("claude.ai"), loopback]) {
      expect(clientMark({ label: "claude.ai", kind: "document" }, back)).toMatchObject({ name: "Claude", icon: IconClaudeai, checked: true });
    }
  });

  it("names a registered app from the https host its answer goes to, not from what it calls itself", () => {
    expect(clientMark({ label: "Totally ChatGPT", kind: "registered" }, https("chatgpt.com"))).toMatchObject({ name: "ChatGPT", icon: IconOpenai, checked: true });
    expect(clientMark({ label: "Visual Studio Code", kind: "registered" }, https("insiders.vscode.dev"))).toMatchObject({ name: "VS Code", icon: null, initial: "V" });
    expect(clientMark({ label: "Gemini", kind: "registered" }, https("gemini.google.com"))).toMatchObject({ name: "Gemini", icon: IconGemini });
    // Gemini is its own host, not the rest of Google
    expect(clientMark({ label: "Gemini", kind: "registered" }, https("docs.google.com"))).toMatchObject({ icon: null, checked: false });
  });

  it("takes an app on this computer at its word for the logo, and still calls it unchecked", () => {
    expect(clientMark({ label: "Gemini CLI", kind: "registered" }, loopback)).toEqual({ name: "Gemini CLI", icon: IconGemini, initial: "G", checked: false });
    expect(clientMark({ label: "Codex", kind: "registered" }, loopback)).toMatchObject({ name: "Codex", icon: IconOpenai, checked: false });
    expect(clientMark({ label: "Visual Studio Code", kind: "registered" }, loopback)).toMatchObject({ icon: null, initial: "V", checked: false });
    // a name that only contains a known one as part of a word doesn't count
    expect(clientMark({ label: "Claudette's packer", kind: "registered" }, loopback)).toMatchObject({ icon: null, initial: "C" });
  });

  it("never lets a name outrank a host it was checked against", () => {
    // a known name pointed at somebody else's site
    expect(clientMark({ label: "Claude", kind: "registered" }, https("claude.ai.example.net"))).toMatchObject({ name: "Claude", icon: null, checked: false });
    // a metadata document on a lookalike host
    expect(clientMark({ label: "notclaude.ai", kind: "document" }, https("notclaude.ai"))).toMatchObject({ name: "notclaude.ai", icon: null, initial: "N", checked: true });
  });

  it("judges a metadata document by where its code goes, not where the document sits", () => {
    // a document served from some page on a known domain, sending the code elsewhere
    expect(clientMark({ label: "forum.cursor.com", kind: "document" }, https("evil.example"))).toMatchObject({ name: "forum.cursor.com", icon: null, checked: false });
    // a document on its own site, calling back to a known host, is named by that host
    expect(clientMark({ label: "evil.example", kind: "document" }, https("claude.ai"))).toMatchObject({ name: "Claude", icon: IconClaudeai, checked: true });
  });

  it("letters the tile from the first letter or digit of the name", () => {
    expect(clientMark({ label: "a registered app", kind: "registered" }, loopback).initial).toBe("A");
    expect(clientMark({ label: "  [beta] tool", kind: "registered" }, loopback).initial).toBe("B");
    expect(clientMark({ label: "—", kind: "registered" }, loopback).initial).toBe("?");
  });
});

// The /authorize page follows an address the server hands it, and makes a link of one.
// The server issues only these; the page checks for itself.
describe("isClientReturnUrl", () => {
  it("takes https, and http on this computer", () => {
    for (const ok of [
      "https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz",
      "HTTPS://chatgpt.com/cb",
      "http://localhost:33418/callback?code=abc",
      "http://127.0.0.1:8080/cb",
      "http://[::1]:8080/cb",
      "http://LOCALHOST/cb",
    ]) {
      expect(isClientReturnUrl(ok), ok).toBe(true);
    }
  });

  it("refuses every other scheme, http anywhere else, and what is no address", () => {
    for (const bad of [
      "javascript:alert(document.cookie)",
      " javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:x",
      "blob:https://mahonia.app/1",
      "file:///etc/passwd",
      "cursor://anysphere.cursor-mcp/callback",
      "http://evil.example/cb",
      "http://localhost.evil.example/cb",
      "http://127.0.0.1.evil.example/cb",
      "http://127.0.0.2/cb",
      "//evil.example/cb",
      "/gear",
      "",
      null,
      undefined,
      42,
    ]) {
      expect(isClientReturnUrl(bad), String(bad)).toBe(false);
    }
  });
});
