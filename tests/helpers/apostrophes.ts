// Where a straight ' sits between two letters in text a person or an assistant reads: string
// literals, template literals, template text and attribute values. Comments, regular
// expressions, <code>/<pre> text, shader source and HTTP status lines are never read: code
// puts no ' between letters, a pattern that reads typed text has to take both marks, and a
// status line is ASCII only (h3 strips a ’ there).

import { parse as parseSfc } from "@vue/compiler-sfc";
import ts from "typescript";

const STRAIGHT = /(?<=[\p{L}\p{N}])'(?=\p{L})/gu;
const VERBATIM = new Set(["code", "pre", "kbd", "samp"]);
const STATUS_LINE = new Set(["statusMessage", "statusText"]);

/** Source offsets of each straight apostrophe in `src`'s text. */
export function straightApostrophes(file: string, src: string): number[] {
  const at: number[] = [];
  const scan = (text: string, start: number) => {
    for (const m of text.matchAll(STRAIGHT)) at.push(start + m.index);
  };

  const script = (code: string, offset: number, name: string) => {
    const sf = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
    const statusLine = (n: ts.Node) =>
      ts.isPropertyAssignment(n.parent) && STATUS_LINE.has(n.parent.name.getText(sf));
    const visit = (n: ts.Node): void => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
        if (!statusLine(n) && !n.text.startsWith("#version")) scan(n.getText(sf), offset + n.getStart(sf));
        return;
      }
      if (ts.isTemplateExpression(n)) {
        if (statusLine(n) || n.head.text.startsWith("#version")) return;
        scan(n.head.getText(sf), offset + n.head.getStart(sf));
        for (const s of n.templateSpans) {
          visit(s.expression);
          scan(s.literal.getText(sf), offset + s.literal.getStart(sf));
        }
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  };

  if (!file.endsWith(".vue")) {
    script(src, 0, file);
    return at;
  }
  const { descriptor } = parseSfc(src, { filename: file });
  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (block) script(block.content, block.loc.start.offset, `${file}.ts`);
  }
  type Node = { type: number; tag?: string; loc: { start: { offset: number }; source: string }; children?: Node[]; props?: Node[]; value?: Node; content?: Node | string; exp?: Node };
  const walk = (n: Node, verbatim: boolean) => {
    if (n.type === 2 && !verbatim) scan(n.loc.source, n.loc.start.offset); // text
    if (n.type === 6 && n.value) scan(n.value.loc.source, n.value.loc.start.offset); // static attribute
    const exp = n.type === 7 ? n.exp : n.type === 5 ? (n.content as Node) : undefined; // :attr, {{ }}
    if (exp) script(exp.loc.source, exp.loc.start.offset, `${file}.expr.ts`);
    for (const p of n.props ?? []) walk(p, verbatim);
    for (const c of n.children ?? []) walk(c, verbatim || VERBATIM.has(n.tag ?? ""));
  };
  if (descriptor.template?.ast) walk(descriptor.template.ast as unknown as Node, false);
  return at;
}
