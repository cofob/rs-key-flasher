import { describe, expect, it } from "vitest";
import { sealUf2 } from "../lib/picobin";
import { generateSecureBootKey } from "../lib/secure-boot-key";
import { contiguousUf2Data, encodeUf2, parseUf2, type Uf2Image } from "../lib/uf2";

function sourceImage(): Uint8Array {
  const data = new Uint8Array(512);
  const view = new DataView(data.buffer);
  view.setUint32(0, 0x2002a4a0, true);
  view.setUint32(4, 0x10000081, true);
  view.setUint32(0x100, 0xffffded3, true);
  view.setUint32(0x104, 0x10210142, true);
  view.setUint32(0x108, 0x000001ff, true);
  view.setUint32(0x10c, 0, true);
  view.setUint32(0x110, 0xab123579, true);
  const image: Uf2Image = {
    familyId: 0xe48bff59,
    familyName: "RP2350 Arm Secure",
    productId: 0x000f,
    segments: [{ address: 0x10000000, data }],
    totalBytes: data.length,
  };
  return encodeUf2(image);
}

function findLastMarker(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let found = -1;
  for (let offset = 0; offset + 4 <= data.length; offset += 4) {
    if (view.getUint32(offset, true) === 0xffffded3) found = offset;
  }
  return found;
}

describe("RP2350 picobin sealing", () => {
  it("appends signed metadata and produces a valid UF2", async () => {
    const key = await generateSecureBootKey();
    const sealed = await sealUf2(sourceImage(), key);
    const parsed = parseUf2(sealed.bytes);
    const binary = contiguousUf2Data(parsed).data;
    expect(binary).toHaveLength(768);
    const marker = findLastMarker(binary);
    expect(marker).toBe(512);
    const words = new DataView(binary.buffer, binary.byteOffset + marker, binary.byteLength - marker);
    expect(words.getUint32(4, true) & 0x08000000).not.toBe(0);
    expect(Array.from(binary.slice(marker, marker + 256))).toContain(0x09);
    expect(sealed.signature).toHaveLength(64);
  });

  it("adds rollback rows and ignores the old IMAGE_DEF", async () => {
    const key = await generateSecureBootKey();
    const sealed = await sealUf2(sourceImage(), key, 1);
    const binary = contiguousUf2Data(parseUf2(sealed.bytes)).data;
    expect(binary[0x104]).toBe(0x7e);
    const marker = findLastMarker(binary);
    const metadata = binary.slice(marker, marker + 256);
    const view = new DataView(metadata.buffer, metadata.byteOffset, metadata.byteLength);
    let hasRollback = false;
    for (let offset = 4; offset + 16 <= metadata.length; offset += 4) {
      if ((view.getUint32(offset, true) & 0xff) === 0x48) {
        hasRollback = view.getUint32(offset + 8, true) === 0x004e0001 && view.getUint32(offset + 12, true) === 0x51;
        break;
      }
    }
    expect(hasRollback).toBe(true);
  });

  it("signs three separate flash ranges and links the partition table across a gap", async () => {
    const image = parseUf2(sourceImage());
    const first = image.segments[0];
    const middle = { address: 0x100b8000, data: new Uint8Array(256).fill(0x55) };
    const tail = { address: 0x100ef000, data: new Uint8Array(256).fill(0xaa) };
    image.segments.push(middle, tail);
    const firstBlock = first.address + 0x100;
    const table = tail.address + 0x80;
    new DataView(first.data.buffer).setUint32(0x10c, table - firstBlock, true);
    const partition = new DataView(tail.data.buffer, 0x80);
    [0xffffded3, 0x10a, 0x1ff, firstBlock - table, 0xab123579].forEach((word, i) =>
      partition.setUint32(i * 4, word, true));

    const key = await generateSecureBootKey();
    const sealed = await sealUf2(encodeUf2(image), key, 1);
    const parsed = parseUf2(sealed.bytes);
    expect(parsed.totalBytes).toBe(1280);
    expect(parsed.segments.map((part) => part.address)).toEqual(image.segments.map((part) => part.address));
    const [head, body, end] = parsed.segments;
    expect(head.data[0x104]).toBe(0x7e);
    expect(body.data).toEqual(middle.data);
    expect(end.data[0x84]).toBe(0x0a);
    expect(new DataView(end.data.buffer).getUint32(0x8c, true)).toBe(0x80);

    const metadata = new DataView(end.data.buffer, 256);
    // Marker, IMAGE_TYPE, VERSION, VECTOR_TABLE and ENTRY_POINT precede the load map.
    const mapOffset = 44;
    expect(metadata.getUint32(mapOffset, true)).toBe(0x03000a06);
    image.segments.forEach(({ address, data }, i) => {
      const offset = mapOffset + 4 + i * 12;
      expect(metadata.getInt32(offset, true) + tail.address + 256 + mapOffset).toBe(address);
      expect(metadata.getUint32(offset + 4, true)).toBe(address);
      expect(metadata.getUint32(offset + 8, true)).toBe(data.length);
    });
    const hashedSize = mapOffset + 40 + 8;
    const input = new Uint8Array(1024 + hashedSize);
    input.set(head.data);
    input.set(body.data, 512);
    input.set(end.data.subarray(0, 256 + hashedSize), 768);
    expect(sealed.digest).toEqual(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));

    const resealed = await sealUf2(sealed.bytes, key, 1);
    expect(resealed.image.segments.map((part) => part.address)).toEqual([first.address, middle.address, tail.address]);
    // Extending the first mapping into the gap must fail before signing.
    metadata.setUint32(mapOffset + 12, 768, true);
    await expect(sealUf2(encodeUf2(parsed), key)).rejects.toThrow(/load map range/);
  });

  it("rejects a metadata link into a gap", async () => {
    const image = parseUf2(sourceImage());
    new DataView(image.segments[0].data.buffer).setUint32(0x10c, 0x1000, true);
    image.segments.push({ address: 0x1026f000, data: new Uint8Array(256) });
    await expect(sealUf2(encodeUf2(image), await generateSecureBootKey())).rejects.toThrow(/outside the UF2/);
  });

  it("can replace the signature of an already sealed image", async () => {
    const first = await sealUf2(sourceImage(), await generateSecureBootKey());
    const second = await sealUf2(first.bytes, await generateSecureBootKey());
    expect(parseUf2(second.bytes).totalBytes).toBeGreaterThan(parseUf2(first.bytes).totalBytes);
  });
});
