import { EditorContent, useEditor, type Editor as TiptapEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCursor from "@tiptap/extension-collaboration-cursor";
import type * as Y from "yjs";
import type { WebsocketProvider } from "y-websocket";
import type { PresenceUser } from "@collab/shared";

interface EditorProps {
  ydoc: Y.Doc;
  provider: WebsocketProvider;
  user: PresenceUser;
}

export function Editor({ ydoc, provider, user }: EditorProps) {
  const editor = useEditor(
    {
      extensions: [
        // Yjs keeps its own undo history, so turn off ProseMirror's.
        StarterKit.configure({ history: false }),
        Collaboration.configure({ document: ydoc }),
        CollaborationCursor.configure({ provider, user }),
      ],
      editorProps: { attributes: { class: "prose", "aria-label": "Document" } },
    },
    [ydoc, provider],
  );

  if (!editor) return null;
  return (
    <div className="editor">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: TiptapEditor }) {
  const buttons = [
    { label: "B", title: "Bold", run: () => editor.chain().focus().toggleBold().run(), active: editor.isActive("bold") },
    { label: "I", title: "Italic", run: () => editor.chain().focus().toggleItalic().run(), active: editor.isActive("italic") },
    { label: "H1", title: "Heading 1", run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(), active: editor.isActive("heading", { level: 1 }) },
    { label: "H2", title: "Heading 2", run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(), active: editor.isActive("heading", { level: 2 }) },
    { label: "• List", title: "Bullet list", run: () => editor.chain().focus().toggleBulletList().run(), active: editor.isActive("bulletList") },
    { label: "Code", title: "Code block", run: () => editor.chain().focus().toggleCodeBlock().run(), active: editor.isActive("codeBlock") },
  ];
  return (
    <div className="toolbar" role="toolbar">
      {buttons.map((b) => (
        <button
          key={b.title}
          type="button"
          title={b.title}
          aria-pressed={b.active}
          className={b.active ? "active" : undefined}
          onClick={b.run}
        >
          {b.label}
        </button>
      ))}
    </div>
  );
}
