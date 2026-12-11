/*
 * BEAST2 v2 String Table
 *
 * Encode side: open-addressing hash map from string content → index
 * with deduplication.  Decode side: simple array of (string, length).
 */

#include "../internal.h"

/* ================================================================== */
/*  Beast2 v2 String Table                                             */
/* ================================================================== */

void string_table_enc_init(Beast2StringTableEnc *t)
{
    t->mask = 255;
    t->count = 0;
    t->slots = calloc(256, sizeof(Beast2StrEncSlot));
    t->ordered_count = 0;
    t->ordered_cap = 64;
    t->strings = malloc(64 * sizeof(char *));
    t->lens = malloc(64 * sizeof(size_t));
    t->failed = !t->slots || !t->strings || !t->lens;
}

void string_table_enc_free(Beast2StringTableEnc *t)
{
    free(t->slots);
    for (size_t i = 0; i < t->ordered_count; i++)
        free(t->strings[i]);
    free(t->strings);
    free(t->lens);
}

static uint32_t hash_string_bytes(const char *str, size_t len)
{
    uint32_t h = 0x811c9dc5;
    for (size_t i = 0; i < len; i++) {
        h ^= (uint8_t)str[i];
        h *= 0x01000193;
    }
    return h ? h : 1; /* 0 reserved for empty slot */
}

/* Doubles the slots; false, the table failed and as it was, when memory
 * cannot be had. */
static bool string_table_enc_grow(Beast2StringTableEnc *t)
{
    int old_cap = t->mask + 1;
    int new_cap = old_cap * 2;
    int new_mask = new_cap - 1;
    Beast2StrEncSlot *new_slots = calloc((size_t)new_cap, sizeof(Beast2StrEncSlot));
    if (!new_slots) {
        t->failed = true;
        return false;
    }
    for (int i = 0; i < old_cap; i++) {
        if (t->slots[i].hash != 0) {
            uint32_t h = t->slots[i].hash & (uint32_t)new_mask;
            while (new_slots[h].hash != 0)
                h = (h + 1) & (uint32_t)new_mask;
            new_slots[h] = t->slots[i];
        }
    }
    free(t->slots);
    t->slots = new_slots;
    t->mask = new_mask;
    return true;
}

/* Add a string, returns its index. Deduplicates by content. A table that
 * cannot take it is marked failed, and 0 returned. */
size_t string_table_enc_add(Beast2StringTableEnc *t, const char *str, size_t len)
{
    if (t->failed) return 0;
    uint32_t hash = hash_string_bytes(str, len);
    uint32_t h = hash & (uint32_t)t->mask;
    for (;;) {
        if (t->slots[h].hash == 0) break; /* not found */
        if (t->slots[h].hash == hash) {
            size_t idx = t->slots[h].idx;
            if (t->lens[idx] == len && memcmp(t->strings[idx], str, len) == 0)
                return idx; /* already in table */
        }
        h = (h + 1) & (uint32_t)t->mask;
    }
    /* Add new entry */
    if (t->count * 10 >= (t->mask + 1) * 7) {
        if (!string_table_enc_grow(t)) return 0;
        /* Re-find empty slot after grow */
        h = hash & (uint32_t)t->mask;
        while (t->slots[h].hash != 0)
            h = (h + 1) & (uint32_t)t->mask;
    }
    size_t idx = t->ordered_count;
    if (idx >= t->ordered_cap) {
        size_t cap = t->ordered_cap * 2;
        char **strings = realloc(t->strings, cap * sizeof(char *));
        if (strings) t->strings = strings;
        size_t *lens = strings ? realloc(t->lens, cap * sizeof(size_t)) : NULL;
        if (lens) t->lens = lens;
        if (!strings || !lens) {
            t->failed = true;
            return 0;
        }
        t->ordered_cap = cap;
    }
    char *copy = malloc(len + 1);
    if (!copy) {
        t->failed = true;
        return 0;
    }
    t->strings[idx] = copy;
    memcpy(t->strings[idx], str, len);
    t->strings[idx][len] = '\0';
    t->lens[idx] = len;
    t->ordered_count++;
    t->slots[h].hash = hash;
    t->slots[h].idx = idx;
    t->count++;
    return idx;
}

/* Write string table section: [varint header_len] [varint count] [entries...].
 * A failed table, or one memory cannot be had to write, writes nothing and
 * stays (or is marked) failed. */
void write_string_table_section(Beast2StringTableEnc *t, ByteBuffer *buf)
{
    ByteBuffer *hdr = t->failed ? NULL : byte_buffer_new(256);
    if (!hdr) {
        t->failed = true;
        return;
    }
    write_varint(hdr, t->ordered_count);
    for (size_t i = 0; i < t->ordered_count; i++) {
        write_varint(hdr, t->lens[i]);
        byte_buffer_write_bytes(hdr, (const uint8_t *)t->strings[i], t->lens[i]);
    }
    if (byte_buffer_failed(hdr)) {
        t->failed = true;
        byte_buffer_free(hdr);
        return;
    }
    write_varint(buf, hdr->len);
    byte_buffer_write_bytes(buf, hdr->data, hdr->len);
    byte_buffer_free(hdr);
}

/* Posts TypeScript's refusal of a string table section its strings do not
 * fill. Out of line, so the reader's loop carries none of it. */
static EAST_COLD_PATH void string_table_size_mismatch(size_t expected, size_t got)
{
    char msg[96];
    snprintf(msg, sizeof msg, "String table size mismatch: expected offset %zu, got %zu", expected,
             got);
    east_builtin_error(msg);
}

/* Read string table section from data. Caller must call string_table_dec_free.
 * Input bytes are untrusted: all reads are bounds-checked, the declared count
 * is bounded by the bytes remaining in the section, and the strings fill the
 * section exactly — bytes left over are refused in TypeScript's words. On
 * malformed input, returns an empty table marked failed and clamps *offset to
 * len so later reads fail fast. */
Beast2StringTableDec read_string_table_section(const uint8_t *data, size_t len, size_t *offset)
{
    Beast2StringTableDec t = {NULL, NULL, 0, false};
    uint64_t header_byte_length;
    if (!read_varint_checked(data, len, offset, &header_byte_length)) goto fail;
    if (header_byte_length > len - *offset) goto fail;
    size_t header_end = *offset + (size_t)header_byte_length;
    uint64_t count;
    if (!read_varint_checked(data, header_end, offset, &count)) goto fail;
    /* Each string needs at least its 1-byte length varint */
    if (count > header_end - *offset) goto fail;
    if (count > 0) {
        t.strings = calloc((size_t)count, sizeof(char *));
        t.lens = calloc((size_t)count, sizeof(size_t));
        if (!t.strings || !t.lens) goto fail;
        t.count = (size_t)count;
        /* Each string's length is read straight into its slot, and the loop
         * walks the two arrays by pointer: every value it needs then stays in
         * a register across the read, with the section's end live after it
         * for the check below. */
        size_t *lens = t.lens;
        for (char **s = t.strings, **end = s + t.count; s < end; s++, lens++) {
            *s = b2_read_string_varint(data, header_end, offset, lens);
            if (!*s) goto fail;
        }
    }
    if (*offset != header_end) {
        string_table_size_mismatch(header_end, *offset);
        goto fail;
    }
    return t;

fail:
    string_table_dec_free(&t);
    *offset = len;
    return (Beast2StringTableDec){NULL, NULL, 0, true};
}

void string_table_dec_free(Beast2StringTableDec *t)
{
    for (size_t i = 0; i < t->count; i++)
        free(t->strings[i]);
    free(t->strings);
    free(t->lens);
}
