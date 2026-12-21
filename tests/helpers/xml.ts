import { Window } from "happy-dom";

const parser = new (new Window().DOMParser)();

/** A map file's text as the browser's parser reads it, in a test that runs without a DOM. */
export const parseXml = (text: string) => parser.parseFromString(text, "application/xml") as unknown as Document;
