// Readalong: small view checks shared by the narration hooks.

// Following the voice turns the page, and a page turn closes the note popup
// (#6837). The view holds still while a marked note editor has focus; the next
// mark catches up once it loses focus. The Notebook is left unmarked: it stays
// open beside the page, so the page keeps up with the voice (#7663).
export const isTypingNote = () => !!document.activeElement?.hasAttribute('data-note-editor');

// Text the book hides is still read aloud: a display:none long description
// next to a figure, or screen-reader text off the left edge. It has no box on
// the page, and foliate settles a box-less anchor on the section start (#7153),
// so the view holds still until the voice reaches text that is shown. Same
// test as the rect foliate's scrollToAnchor picks.
export const isRendered = (range: Range) =>
  Array.from(range.getClientRects()).some(
    (r) => r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0,
  );
