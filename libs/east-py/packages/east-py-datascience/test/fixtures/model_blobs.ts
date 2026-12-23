/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Model blob bytes for the specs that hand a reader a blob whose fields
 * contradict each other, in the portable form both runners read
 * (`east_py_datascience/_blob_codec.py` ↔ `east-c-datascience/src/blob_codec.h`).
 * Bytes are data: they are built here and baked into the IR as Blob constants.
 */

/** A little-endian u64. */
const u64 = (v: number): Uint8Array => {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(v), true);
    return bytes;
};

const concat = (parts: readonly Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
};

/** A LightGBM blob's native model text (`E3LGB001`: kind, class labels, text). */
export const lightgbmModelText = (blob: Uint8Array): string => {
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    let at = 8 + 1;
    const n_classes = Number(view.getBigUint64(at, true));
    at += 8 + 8 * n_classes;
    const length = Number(view.getBigUint64(at, true));
    at += 8;
    return new TextDecoder().decode(blob.subarray(at, at + length));
};

/** A LightGBM regressor blob (`E3LGB001`, kind 0, no class labels) holding the model `text`. */
export const lightgbmRegressorBlob = (text: string): Uint8Array => {
    const encoded = new TextEncoder().encode(text);
    return concat([new TextEncoder().encode("E3LGB001"), Uint8Array.of(0), u64(0), u64(encoded.length), encoded]);
};
