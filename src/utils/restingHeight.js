// The window's height with no on-screen keyboard up.
//
// The page is resized for the keyboard (index.template.html's
// interactive-widget=resizes-content), so its height drops while a text
// field has focus on a phone. What a dialog decides from the height of the
// screen, to fill it or not, must not change as the keyboard opens and
// closes: it goes by this height instead.
//
// A window that gets shorter at the same width while a text field has focus
// is taken as the keyboard opening, and the height from before is kept. Any
// other change (a turn, a resized window, the keyboard closing) is the
// window's own.

import Vue from "vue";

const TEXT_INPUTS = ["INPUT", "TEXTAREA"];

export const isEditing = (element) =>
  Boolean(
    element &&
      (TEXT_INPUTS.includes(element.tagName) || element.isContentEditable)
  );

/** The resting height after the window has changed to `next` */
export function nextRestingHeight(previous, next, editing) {
  return editing && next.width === previous.width
    ? Math.max(previous.height, next.height)
    : next.height;
}

const resting = Vue.observable({ height: 0 });

if (typeof window !== "undefined") {
  let width = window.innerWidth;
  resting.height = window.innerHeight;
  window.addEventListener("resize", () => {
    resting.height = nextRestingHeight(
      { width, height: resting.height },
      { width: window.innerWidth, height: window.innerHeight },
      isEditing(document.activeElement)
    );
    width = window.innerWidth;
  });
}

export default resting;
