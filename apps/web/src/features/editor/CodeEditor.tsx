import { useEffect, useRef } from "react";
import { basicSetup } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { yCollab } from "y-codemirror.next";
import * as Y from "yjs";
import { FILE_TEXT_KEY } from "@collab/shared";
import type { FileRoom } from "./useFileRoom";
import { languageFor } from "./language";
import { editorTheme } from "./theme";

/**
 * CodeMirror 6 bound to the room's Y.Text. y-codemirror.next keeps the two in
 * sync, draws other people's cursors and selections from awareness, and gives
 * each person an undo history that only undoes their own edits.
 */
export function CodeEditor({ room, path }: { room: FileRoom; path: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ytext = room.ydoc.getText(FILE_TEXT_KEY);
    const undoManager = new Y.UndoManager(ytext);
    const language = new Compartment();

    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          language.of([]),
          editorTheme,
          yCollab(ytext, room.provider.awareness, { undoManager }),
        ],
      }),
    });

    let cancelled = false;
    void languageFor(path).then((support) => {
      if (!cancelled && support) view.dispatch({ effects: language.reconfigure(support) });
    });

    return () => {
      cancelled = true;
      view.destroy();
      undoManager.destroy();
    };
  }, [room, path]);

  return <div className="code-editor" ref={host} />;
}
