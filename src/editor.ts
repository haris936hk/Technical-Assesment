import StarterKit from '@tiptap/starter-kit';

// The API schema, authoring editor, and reader must agree on supported content.
export function documentExtensions() {
  return [StarterKit.configure({
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    link: false,
    strike: false,
    heading: { levels: [1, 2, 3] },
  })];
}
