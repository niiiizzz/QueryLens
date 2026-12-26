import test from "node:test";
import assert from "node:assert/strict";
import { packArchive, unpackArchive } from "../server/demo-archive.js";

test("demo archive restores every byte including repeated and empty blocks", () => {
  const page = Uint8Array.from({ length: 512 }, (_, i) => i % 256);
  const source = Buffer.concat([
    page,
    Buffer.alloc(512),
    page,
    Buffer.alloc(512, 255),
    page,
  ]);
  const packed = packArchive(source);
  const buffer = Uint8Array.from(packed).buffer;
  assert.ok(buffer.byteLength < source.length);
  assert.deepEqual(unpackArchive(buffer), new Uint8Array(source));
  assert.throws(() => unpackArchive(buffer.slice(0, -1)));
  new DataView(buffer).setUint32(4, 9999);
  assert.throws(() => unpackArchive(buffer));
  new DataView(buffer).setUint32(0, 0xffffffff);
  assert.throws(() => unpackArchive(buffer));
});
