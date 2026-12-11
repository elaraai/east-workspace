/*
 * IANA TZif (zoneinfo) reader. See tzfile.h. Format per RFC 8536.
 *
 * Every size is worked out in 64 bits from the file's 32-bit counts and held
 * to the bytes that remain before a pointer is formed, so counts of any size
 * read nothing outside the data.
 */
#include "tzfile.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifndef EAST_TZDATA_EMBEDDED
#include <sys/stat.h>
#endif

static uint32_t rd_u32(const unsigned char *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}
static int32_t rd_i32(const unsigned char *p)
{
    return (int32_t)rd_u32(p);
}
static int64_t rd_i64(const unsigned char *p)
{
    uint64_t v = 0;
    for (int i = 0; i < 8; i++)
        v = (v << 8) | p[i];
    return (int64_t)v;
}

bool east_tzfile_name_ok(const char *name, size_t len)
{
    if (!name || len == 0 || memchr(name, '\0', len)) return false;
    if (name[0] == '/' || name[0] == ':') return false;
    for (size_t i = 0; i + 1 < len; i++)
        if (name[i] == '.' && name[i + 1] == '.') return false;
    return true;
}

/* The six 32-bit counts that follow a 44-byte TZif header. */
typedef struct {
    uint32_t isutcnt, isstdcnt, leapcnt, timecnt, typecnt, charcnt;
} tz_counts;

/* The counts of the header at p, which has `avail` bytes after it. */
static int read_counts(const unsigned char *p, size_t avail, tz_counts *c)
{
    if (avail < 44 || memcmp(p, "TZif", 4) != 0) return -1;
    c->isutcnt = rd_u32(p + 20);
    c->isstdcnt = rd_u32(p + 24);
    c->leapcnt = rd_u32(p + 28);
    c->timecnt = rd_u32(p + 32);
    c->typecnt = rd_u32(p + 36);
    c->charcnt = rd_u32(p + 40);
    return 0;
}

/* Bytes occupied by the data block after a header, given the transition-time
 * width (4 for the v1 block, 8 for the v2/v3 block). Six counts below 2^32
 * times widths below 16 always fit 64 bits. */
static uint64_t block_size(tz_counts c, unsigned timew)
{
    return (uint64_t)c.timecnt * timew + c.timecnt + (uint64_t)c.typecnt * 6 + c.charcnt +
           (uint64_t)c.leapcnt * (timew + 4) + c.isstdcnt + c.isutcnt;
}

/* Find the offset (seconds east of UTC) applicable at `epoch` in the block at
 * `blk`, which has `avail` bytes, whose transition times are `timew` bytes
 * wide. */
static int lookup_in_block(const unsigned char *blk, size_t avail, tz_counts c, unsigned timew,
                           int64_t epoch, int32_t *out_utoff)
{
    uint64_t types_at = (uint64_t)c.timecnt * timew;
    uint64_t ttinfo_at = types_at + c.timecnt;
    if (c.typecnt == 0 || ttinfo_at + (uint64_t)c.typecnt * 6 > avail) return -1;
    const unsigned char *trans = blk;
    const unsigned char *types = blk + types_at;
    const unsigned char *ttinfo = blk + ttinfo_at;

    /* Last transition with time <= epoch (transitions are ascending). */
    int64_t found = -1, lo = 0, hi = (int64_t)c.timecnt - 1;
    while (lo <= hi) {
        int64_t mid = lo + (hi - lo) / 2;
        int64_t t = (timew == 8) ? rd_i64(trans + (size_t)mid * 8)
                                 : (int64_t)rd_i32(trans + (size_t)mid * 4);
        if (t <= epoch) {
            found = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    size_t typeidx;
    if (found >= 0) {
        typeidx = types[found];
    } else {
        /* Before the first transition: use the first non-DST type (RFC 8536). */
        typeidx = 0;
        for (size_t i = 0; i < c.typecnt; i++) {
            if (ttinfo[i * 6 + 4] == 0) {
                typeidx = i;
                break;
            }
        }
    }
    if (typeidx >= c.typecnt) return -1;
    *out_utoff = rd_i32(ttinfo + typeidx * 6);
    return 0;
}

static int parse_offset(const unsigned char *buf, size_t sz, int64_t epoch, int64_t *out_minutes)
{
    tz_counts c1;
    if (read_counts(buf, sz, &c1)) return -1;

    char version = (char)buf[4];
    int32_t utoff;

    if (version == '2' || version == '3') {
        /* Prefer the 64-bit v2/v3 block that follows the v1 block. */
        uint64_t v1 = block_size(c1, 4);
        if (v1 > sz - 44) return -1;
        size_t h2 = 44 + (size_t)v1;
        tz_counts c2;
        if (read_counts(buf + h2, sz - h2, &c2)) return -1;
        if (lookup_in_block(buf + h2 + 44, sz - h2 - 44, c2, 8, epoch, &utoff)) return -1;
    } else {
        if (lookup_in_block(buf + 44, sz - 44, c1, 4, epoch, &utoff)) return -1;
    }

    *out_minutes = utoff / 60;
    return 0;
}

#ifdef EAST_TZDATA_EMBEDDED
/* The vendored tz database, embedded as a generated C byte array
 * (tzdata_embed.c from tzdata.blob; see east-c-std/CMakeLists.txt). Format:
 * u32 count, then count × { u32 name_len, name, u32 data_len, TZif } — all u32
 * big-endian, like TZif itself. */
extern const unsigned char east_tzdata_blob[];
extern const unsigned int east_tzdata_blob_len;

static int lookup_embedded(const char *zone, int64_t epoch, int64_t *out)
{
    const unsigned char *p = east_tzdata_blob;
    size_t left = east_tzdata_blob_len;
    if (left < 4) return -1;
    uint32_t count = rd_u32(p);
    p += 4;
    left -= 4;
    size_t zlen = strlen(zone);
    for (uint32_t i = 0; i < count; i++) {
        if (left < 4) return -1;
        uint32_t nlen = rd_u32(p);
        p += 4;
        left -= 4;
        if ((uint64_t)nlen + 4 > left) return -1;
        const unsigned char *name = p;
        p += nlen;
        left -= nlen;
        uint32_t dlen = rd_u32(p);
        p += 4;
        left -= 4;
        if (dlen > left) return -1;
        const unsigned char *data = p;
        p += dlen;
        left -= dlen;
        if (nlen == zlen && memcmp(name, zone, zlen) == 0) {
            return parse_offset(data, dlen, epoch, out);
        }
    }
    return -1;
}
#endif /* EAST_TZDATA_EMBEDDED */

int east_tzfile_offset_minutes(const char *zone_name, int64_t epoch_sec, int64_t *out_minutes)
{
    if (!zone_name || !east_tzfile_name_ok(zone_name, strlen(zone_name))) return -1;

#ifdef EAST_TZDATA_EMBEDDED
    return lookup_embedded(zone_name, epoch_sec, out_minutes);
#else
    const char *base = getenv("TZDIR");
    if (!base || !*base) base = "/usr/share/zoneinfo";

    char path[1024];
    if (snprintf(path, sizeof(path), "%s/%s", base, zone_name) >= (int)sizeof(path)) return -1;

    FILE *f = fopen(path, "rb");
    if (!f) {
        struct stat st;
        return stat(base, &st) == 0 && (st.st_mode & S_IFMT) == S_IFDIR ? -1
                                                                        : EAST_TZFILE_NO_DATABASE;
    }
    long sz = -1;
    if (fseek(f, 0, SEEK_END) == 0) sz = ftell(f);
    if (sz < 44 || fseek(f, 0, SEEK_SET) != 0) {
        fclose(f);
        return -1;
    }
    unsigned char *buf = malloc((size_t)sz);
    if (!buf) {
        fclose(f);
        return -1;
    }
    int rc = -1;
    if (fread(buf, 1, (size_t)sz, f) == (size_t)sz) {
        rc = parse_offset(buf, (size_t)sz, epoch_sec, out_minutes);
    }
    free(buf);
    fclose(f);
    return rc;
#endif /* EAST_TZDATA_EMBEDDED */
}
