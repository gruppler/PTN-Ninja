// Unit tests for the images of a chat message. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  galleryOf,
  sourceOf,
  textWithoutImages,
  thumbSize,
} from "../../src/utils/chatImages.js";

const size = (width, height) => ({ width, height });

test("a thumbnail fits its box and is never enlarged", () => {
  assert.deepEqual(thumbSize(size(1600, 1200)), size(320, 240));
  assert.deepEqual(thumbSize(size(1000, 2000)), size(120, 240));
  assert.deepEqual(thumbSize(size(100, 50)), size(100, 50));
  // Whole pixels
  assert.deepEqual(thumbSize(size(1000, 333)), size(320, 107));
});

test("a sliver can still be pressed", () => {
  assert.deepEqual(thumbSize(size(20, 2000)), size(48, 240));
  assert.deepEqual(thumbSize(size(2000, 20)), size(320, 48));
  assert.deepEqual(thumbSize(size(1, 1)), size(48, 48));
});

test("the plain text leaves out the images' addresses, and only those", () => {
  const link = "https://cdn.discordapp.com/attachments/1/2/a.png?ex=1";
  const other = "https://cdn.discordapp.com/attachments/1/3/b.pdf";
  const images = [{ link }, { link: null }];
  assert.equal(
    textWithoutImages({
      text: `Look:\n\n${link}\nat ${link}\n${link}&is=2\n${other}`,
      images,
    }),
    `Look:\n\nat ${link}\n${link}&is=2\n${other}`
  );
  assert.equal(textWithoutImages({ text: link, images }), "");
  assert.equal(textWithoutImages({ text: link, images: [] }), link);
  assert.equal(textWithoutImages({ images }), "");
});

test("an image is fetched from an https address alone", () => {
  assert.equal(sourceOf({ url: "https://a.b/c" }), "https://a.b/c");
  for (const url of [
    null,
    "",
    "http://a.b/c",
    "javascript:alert(1)//https://a.b",
    "data:image/png;base64,AA",
    "//a.b/c",
  ]) {
    assert.equal(sourceOf({ url }), null);
  }
});

test("the gallery is what can be shown, in the chat's order", () => {
  const image = (id, data) => ({
    id,
    name: `${id}.png`,
    url: `https://a.b/${id}`,
    spoiler: false,
    ...data,
  });
  const messages = [
    { images: [image("copied"), image("not copied", { url: null })] },
    { images: [] },
    {
      images: [
        image("unsafe", { url: "http://a.b/c" }),
        image("broken"),
        image("covered", { spoiler: true }),
        image("uncovered", { spoiler: true }),
      ],
    },
  ];
  assert.deepEqual(
    galleryOf(messages, {
      revealed: { uncovered: true },
      broken: { broken: true },
    }),
    [
      { id: "copied", src: "https://a.b/copied", title: "copied.png" },
      { id: "uncovered", src: "https://a.b/uncovered", title: "uncovered.png" },
    ]
  );
});
