import { LanguageDescription, type LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

/** Syntax highlighting for a file name, loaded lazily (each language is its own chunk). */
export async function languageFor(path: string): Promise<LanguageSupport | null> {
  const name = path.split("/").pop() ?? path;
  const match = LanguageDescription.matchFilename(languages, name);
  return match ? match.load() : null;
}
