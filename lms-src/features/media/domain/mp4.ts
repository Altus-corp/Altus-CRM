/**
 * Read an MP4's duration from its `moov/mvhd` box (F1.03: length read from the file and
 * confirmed server-side). Only box headers and the mvhd payload are read, through a
 * range reader, so a large file is never downloaded whole.
 */

export type RangeReader = (start: number, length: number) => Promise<Uint8Array>;

const textDecoder = new TextDecoder("latin1");

function u32(b: Uint8Array, o: number): number {
  return (
    ((b[o] ?? 0) * 2 ** 24 + ((b[o + 1] ?? 0) << 16) + ((b[o + 2] ?? 0) << 8) + (b[o + 3] ?? 0)) >>>
    0
  );
}
function u64(b: Uint8Array, o: number): number {
  return u32(b, o) * 2 ** 32 + u32(b, o + 4);
}

async function findBox(
  read: RangeReader,
  start: number,
  end: number,
  type: string,
): Promise<{ start: number; size: number; header: number } | null> {
  let offset = start;
  for (let guard = 0; guard < 10_000 && offset + 8 <= end; guard += 1) {
    const head = await read(offset, 16);
    if (head.length < 8) return null;
    let size = u32(head, 0);
    const boxType = textDecoder.decode(head.subarray(4, 8));
    let header = 8;
    if (size === 1) {
      size = u64(head, 8);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header) return null;
    if (boxType === type) return { start: offset, size, header };
    offset += size;
  }
  return null;
}

/** Duration in whole seconds (rounded), or null if this isn't a readable MP4. */
export async function readMp4Duration(read: RangeReader, fileSize: number): Promise<number | null> {
  const moov = await findBox(read, 0, fileSize, "moov");
  if (!moov) return null;
  const mvhd = await findBox(read, moov.start + moov.header, moov.start + moov.size, "mvhd");
  if (!mvhd) return null;
  const body = await read(mvhd.start + mvhd.header, 32);
  const version = body[0] ?? 0;
  const timescale = version === 1 ? u32(body, 20) : u32(body, 12);
  const duration = version === 1 ? u64(body, 24) : u32(body, 16);
  if (!timescale || !duration) return null;
  return Math.max(1, Math.round(duration / timescale));
}
