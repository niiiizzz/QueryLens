// A PostgreSQL data directory includes repeated catalog pages and large empty
// regions. Store each distinct tar block once, even across gzip windows.
const blockSize = 512;
const maxBytes = 128 * 1024 * 1024;

export function packArchive(bytes) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  if (!bytes.length || bytes.length % blockSize || bytes.length > maxBytes)
    throw Error("Invalid demo tar size");
  const count = bytes.length / blockSize;
  const ids = new Map();
  const header = new DataView(new ArrayBuffer(4 * (count + 1)));
  header.setUint32(0, count);
  const blocks = [new Uint8Array(header.buffer)];
  for (let i = 0; i < count; i++) {
    const block = bytes.subarray(i * blockSize, (i + 1) * blockSize);
    const key = block.toString("latin1");
    if (!ids.has(key)) {
      ids.set(key, ids.size);
      blocks.push(block);
    }
    header.setUint32(4 * (i + 1), ids.get(key));
  }
  return Buffer.concat(blocks);
}

export function unpackArchive(buffer) {
  const header = new DataView(buffer);
  const count = header.getUint32(0);
  const offset = 4 * (count + 1);
  if (
    !count ||
    count * blockSize > maxBytes ||
    offset >= buffer.byteLength ||
    (buffer.byteLength - offset) % blockSize
  )
    throw Error("Invalid demo archive");
  const blocks = new Uint8Array(buffer, offset);
  const result = new Uint8Array(count * blockSize);
  for (let i = 0; i < count; i++) {
    const start = header.getUint32(4 * (i + 1)) * blockSize;
    if (start >= blocks.length) throw Error("Invalid demo block");
    result.set(blocks.subarray(start, start + blockSize), i * blockSize);
  }
  return result;
}
