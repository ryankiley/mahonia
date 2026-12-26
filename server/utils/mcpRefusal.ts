// A tool call the connector turns down: a sentence the model can read and act on. It is
// thrown from wherever the problem is found, however deep in the planning, and callTool
// (mcp.ts) answers it as the call's result, so nothing between has to pass it along.
// Refusing undoes nothing: a call is refused before it writes, and the one that can't be
// (verify_catalog_item, when the link to a piece fails) says what was already written.
// edit_my_gear answers per piece, so it catches each piece's own.

export class Refusal extends Error {}

export function refuse(text: string): never {
  throw new Refusal(text);
}

/** What a reader that answers with a sentence instead of a value found, or the refusal. */
export function orRefuse<T>(answer: T | string): T {
  return typeof answer === "string" ? refuse(answer) : answer;
}

/** Why a call or a piece was refused, from what was caught; anything else goes on up. */
export function reasonOf(e: unknown): string {
  if (e instanceof Refusal) return e.message;
  throw e;
}

/** the fields a call sent that aren't among those a thing takes, quoted for the refusal; "" when all are */
export const strayFields = (sent: object, takes: readonly string[]): string =>
  Object.keys(sent).filter((k) => !takes.includes(k)).map((k) => `"${k}"`).join(", ");
