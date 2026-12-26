/*
 * IANA TZif (zoneinfo) reader. See tzfile.h. Format per RFC 9636.
 *
 * Every size is worked out in 64 bits from the file's 32-bit counts and held
 * to the bytes that remain before a pointer is formed, so counts of any size
 * read nothing outside the data.
 */
#include "tzfile.h"

#include <east/compat.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifndef _WIN32
#include <dirent.h>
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

static char lower(char c)
{
    return c >= 'A' && c <= 'Z' ? (char)(c + 32) : c;
}

/* Whether `a` starts with `b`, whatever the case of either's letters. */
static bool starts(const char *a, const char *b)
{
    for (; *b; a++, b++)
        if (lower(*a) != lower(*b)) return false;
    return true;
}

static bool same_name(const char *a, const char *b)
{
    return starts(a, b) && a[strlen(b)] == '\0';
}

bool east_tzfile_name_ok(const char *name, size_t len)
{
    if (!name || len == 0 || memchr(name, '\0', len)) return false;
    if (name[0] == '/' || name[0] == ':') return false;
    for (size_t i = 0; i + 1 < len; i++)
        if (name[i] == '.' && name[i + 1] == '.') return false;
    /* What the tree holds beside the zones. */
    return !starts(name, "posix/") && !starts(name, "right/") && !same_name(name, "posixrules") &&
           !same_name(name, "localtime") && !same_name(name, "Factory");
}

/* The names tzdata keeps for zones it has renamed (its `backward` file), with
 * the zone each now is: Debian and Ubuntu ship their files in a package of
 * their own, tzdata-legacy, which a system need not have. */
static const char *const renamed[][2] = {
    {"Africa/Asmera", "Africa/Nairobi"},
    {"America/Argentina/ComodRivadavia", "America/Argentina/Catamarca"},
    {"America/Buenos_Aires", "America/Argentina/Buenos_Aires"},
    {"America/Catamarca", "America/Argentina/Catamarca"},
    {"America/Cordoba", "America/Argentina/Cordoba"},
    {"America/Fort_Wayne", "America/Indiana/Indianapolis"},
    {"America/Godthab", "America/Nuuk"},
    {"America/Indianapolis", "America/Indiana/Indianapolis"},
    {"America/Jujuy", "America/Argentina/Jujuy"},
    {"America/Knox_IN", "America/Indiana/Knox"},
    {"America/Louisville", "America/Kentucky/Louisville"},
    {"America/Mendoza", "America/Argentina/Mendoza"},
    {"America/Rosario", "America/Argentina/Cordoba"},
    {"Antarctica/South_Pole", "Pacific/Auckland"},
    {"Asia/Ashkhabad", "Asia/Ashgabat"},
    {"Asia/Calcutta", "Asia/Kolkata"},
    {"Asia/Chungking", "Asia/Shanghai"},
    {"Asia/Dacca", "Asia/Dhaka"},
    {"Asia/Katmandu", "Asia/Kathmandu"},
    {"Asia/Macao", "Asia/Macau"},
    {"Asia/Rangoon", "Asia/Yangon"},
    {"Asia/Saigon", "Asia/Ho_Chi_Minh"},
    {"Asia/Thimbu", "Asia/Thimphu"},
    {"Asia/Ujung_Pandang", "Asia/Makassar"},
    {"Asia/Ulan_Bator", "Asia/Ulaanbaatar"},
    {"Atlantic/Faeroe", "Atlantic/Faroe"},
    {"Australia/ACT", "Australia/Sydney"},
    {"Australia/LHI", "Australia/Lord_Howe"},
    {"Australia/NSW", "Australia/Sydney"},
    {"Australia/North", "Australia/Darwin"},
    {"Australia/Queensland", "Australia/Brisbane"},
    {"Australia/South", "Australia/Adelaide"},
    {"Australia/Tasmania", "Australia/Hobart"},
    {"Australia/Victoria", "Australia/Melbourne"},
    {"Australia/West", "Australia/Perth"},
    {"Brazil/Acre", "America/Rio_Branco"},
    {"Brazil/DeNoronha", "America/Noronha"},
    {"Brazil/East", "America/Sao_Paulo"},
    {"Brazil/West", "America/Manaus"},
    {"Canada/Atlantic", "America/Halifax"},
    {"Canada/Central", "America/Winnipeg"},
    {"Canada/Eastern", "America/Toronto"},
    {"Canada/Mountain", "America/Edmonton"},
    {"Canada/Newfoundland", "America/St_Johns"},
    {"Canada/Pacific", "America/Vancouver"},
    {"Canada/Saskatchewan", "America/Regina"},
    {"Canada/Yukon", "America/Whitehorse"},
    {"Chile/Continental", "America/Santiago"},
    {"Chile/EasterIsland", "Pacific/Easter"},
    {"Cuba", "America/Havana"},
    {"Egypt", "Africa/Cairo"},
    {"Eire", "Europe/Dublin"},
    {"Europe/Kiev", "Europe/Kyiv"},
    {"Europe/Uzhgorod", "Europe/Kyiv"},
    {"Europe/Zaporozhye", "Europe/Kyiv"},
    {"GB", "Europe/London"},
    {"GB-Eire", "Europe/London"},
    {"GMT+0", "Etc/GMT"},
    {"GMT-0", "Etc/GMT"},
    {"GMT0", "Etc/GMT"},
    {"Greenwich", "Etc/GMT"},
    {"Hongkong", "Asia/Hong_Kong"},
    {"Iceland", "Africa/Abidjan"},
    {"Iran", "Asia/Tehran"},
    {"Israel", "Asia/Jerusalem"},
    {"Jamaica", "America/Jamaica"},
    {"Japan", "Asia/Tokyo"},
    {"Kwajalein", "Pacific/Kwajalein"},
    {"Libya", "Africa/Tripoli"},
    {"Mexico/BajaNorte", "America/Tijuana"},
    {"Mexico/BajaSur", "America/Mazatlan"},
    {"Mexico/General", "America/Mexico_City"},
    {"NZ", "Pacific/Auckland"},
    {"NZ-CHAT", "Pacific/Chatham"},
    {"Navajo", "America/Denver"},
    {"PRC", "Asia/Shanghai"},
    {"Pacific/Enderbury", "Pacific/Kanton"},
    {"Pacific/Ponape", "Pacific/Guadalcanal"},
    {"Pacific/Truk", "Pacific/Port_Moresby"},
    {"Poland", "Europe/Warsaw"},
    {"Portugal", "Europe/Lisbon"},
    {"ROC", "Asia/Taipei"},
    {"ROK", "Asia/Seoul"},
    {"Singapore", "Asia/Singapore"},
    {"Turkey", "Europe/Istanbul"},
    {"UCT", "Etc/UTC"},
    {"US/Alaska", "America/Anchorage"},
    {"US/Aleutian", "America/Adak"},
    {"US/Arizona", "America/Phoenix"},
    {"US/Central", "America/Chicago"},
    {"US/East-Indiana", "America/Indiana/Indianapolis"},
    {"US/Eastern", "America/New_York"},
    {"US/Hawaii", "Pacific/Honolulu"},
    {"US/Indiana-Starke", "America/Indiana/Knox"},
    {"US/Michigan", "America/Detroit"},
    {"US/Mountain", "America/Denver"},
    {"US/Pacific", "America/Los_Angeles"},
    {"US/Samoa", "Pacific/Pago_Pago"},
    {"Universal", "Etc/UTC"},
    {"W-SU", "Europe/Moscow"},
    {"Zulu", "Etc/UTC"},
};

/* The zone that `name`, an older name, now is, or NULL when it is none. */
static const char *renamed_to(const char *name)
{
    for (size_t i = 0; i < sizeof renamed / sizeof renamed[0]; i++)
        if (same_name(name, renamed[i][0])) return renamed[i][1];
    return NULL;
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
 * width (4 for the v1 block, 8 for the v2+ block). Six counts below 2^32
 * times widths below 16 always fit 64 bits. */
static uint64_t block_size(tz_counts c, unsigned timew)
{
    return (uint64_t)c.timecnt * timew + c.timecnt + (uint64_t)c.typecnt * 6 + c.charcnt +
           (uint64_t)c.leapcnt * (timew + 4) + c.isstdcnt + c.isutcnt;
}

/* Find the offset (seconds east of UTC) applicable at `epoch` in the block at
 * `blk`, which has `avail` bytes, whose transition times are `timew` bytes
 * wide. *after_last is whether no transition of the block comes after it. */
static int lookup_in_block(const unsigned char *blk, size_t avail, tz_counts c, unsigned timew,
                           int64_t epoch, int32_t *out_utoff, bool *after_last)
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
    *after_last = found == (int64_t)c.timecnt - 1;

    size_t typeidx;
    if (found >= 0) {
        typeidx = types[found];
    } else {
        /* Before the first transition: use the first non-DST type. */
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

/* ---- the footer: the rule that holds after a file's last transition ---- */

/* A POSIX TZ string being read; `ok` goes false at the first thing that is
 * not one, and everything after it reads nothing. */
typedef struct {
    const char *p, *end;
    bool ok;
} TzText;

static bool at_char(TzText *t, char c)
{
    if (!t->ok || t->p == t->end || *t->p != c) return false;
    t->p++;
    return true;
}

/* A number of one digit at least, from `min` to `max`. */
static int number(TzText *t, int min, int max)
{
    int v = 0;
    const char *from = t->p;
    while (t->ok && t->p < t->end && *t->p >= '0' && *t->p <= '9') {
        v = v * 10 + (*t->p++ - '0');
        if (v > max) t->ok = false;
    }
    if (t->p == from || v < min) t->ok = false;
    return v;
}

/* [+-]hh[:mm[:ss]], in seconds. */
static int32_t clock_seconds(TzText *t)
{
    bool minus = at_char(t, '-');
    if (!minus) at_char(t, '+');
    int32_t s = number(t, 0, 167) * 3600;
    if (at_char(t, ':')) s += number(t, 0, 59) * 60;
    if (at_char(t, ':')) s += number(t, 0, 59);
    return minus ? -s : s;
}

/* An abbreviation, `EST` or `<+0330>`, which is not kept. */
static void abbreviation(TzText *t)
{
    bool quoted = at_char(t, '<');
    const char *from = t->p;
    while (t->p < t->end && (quoted ? *t->p != '>' : lower(*t->p) >= 'a' && lower(*t->p) <= 'z'))
        t->p++;
    if (t->p == from || (quoted && !at_char(t, '>'))) t->ok = false;
}

/* The days from 1970-01-01 to `year`-01-01 (proleptic Gregorian). */
static int64_t days_to_year(int64_t year)
{
    int64_t y = year - 1;
    int64_t leaps = (y >= 0 ? y / 4 : (y - 3) / 4) - (y >= 0 ? y / 100 : (y - 99) / 100) +
                    (y >= 0 ? y / 400 : (y - 399) / 400);
    return y * 365 + leaps - 719162;
}

static bool leap_year(int64_t y)
{
    return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
}

/* When a year's change to or from daylight saving comes. */
typedef struct {
    char form; /* 'M': m.w.d; 'J': day 1 to 365, no 29 February; 'D': day 0 to 365 */
    int month, week, day;
    int32_t time; /* seconds after that day's midnight, on the clock before it */
} TzRule;

static TzRule rule(TzText *t)
{
    TzRule r = {'D', 0, 0, 0, 7200};
    if (at_char(t, 'M')) {
        r.form = 'M';
        r.month = number(t, 1, 12);
        if (!at_char(t, '.')) t->ok = false;
        r.week = number(t, 1, 5);
        if (!at_char(t, '.')) t->ok = false;
        r.day = number(t, 0, 6);
    } else {
        if (at_char(t, 'J')) r.form = 'J';
        r.day = number(t, r.form == 'J' ? 1 : 0, 365);
    }
    if (at_char(t, '/')) r.time = clock_seconds(t);
    return r;
}

/* The second of `year` the rule names, as though its clock were UTC. */
static int64_t rule_second(TzRule r, int64_t year)
{
    int64_t day = days_to_year(year);
    if (r.form == 'D') {
        day += r.day;
    } else if (r.form == 'J') {
        day += r.day - 1 + (r.day >= 60 && leap_year(year) ? 1 : 0);
    } else {
        static const int before[13] = {0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365};
        int64_t leap = leap_year(year) ? 1 : 0;
        int64_t first = day + before[r.month - 1] + (r.month > 2 ? leap : 0);
        int64_t next = day + before[r.month] + (r.month > 1 ? leap : 0);
        int64_t weekday = ((first + 4) % 7 + 7) % 7; /* 1970-01-01 was a Thursday */
        day = first + (r.day - weekday + 7) % 7 + (int64_t)(r.week - 1) * 7;
        while (day >= next) /* week 5 is the last one there is */
            day -= 7;
    }
    return day * 86400 + r.time;
}

/* The offset at `epoch` by the TZ string of `len` bytes at `text`. False when
 * it is not one. */
static bool footer_offset(const char *text, size_t len, int64_t epoch, int32_t *out_utoff)
{
    TzText t = {text, text + len, true};
    abbreviation(&t);
    int32_t standard = -clock_seconds(&t); /* POSIX counts westwards */
    if (!t.ok) return false;
    if (t.p == t.end) {
        *out_utoff = standard;
        return true;
    }
    abbreviation(&t);
    int32_t daylight = standard + 3600;
    if (t.p < t.end && *t.p != ',') daylight = -clock_seconds(&t);
    if (!at_char(&t, ',')) return false;
    TzRule start = rule(&t);
    if (!at_char(&t, ',')) return false;
    TzRule end = rule(&t);
    if (!t.ok || t.p != t.end) return false;

    /* The last change at or before `epoch`. A rule's day can fall in the year
     * beside its own, so three years are asked; two changes at one second are
     * a year's end and the next one's start, which stands. */
    if (epoch > INT64_MAX / 2 || epoch < INT64_MIN / 2) return false;
    int64_t year = 1970 + epoch / 31556952;
    int64_t last = INT64_MIN;
    int32_t offset = standard;
    for (int64_t y = year - 2; y <= year + 2; y++) {
        int64_t on = rule_second(start, y) - standard;
        int64_t off = rule_second(end, y) - daylight;
        if (on <= epoch && on >= last) {
            last = on;
            offset = daylight;
        }
        if (off <= epoch && off > last) {
            last = off;
            offset = standard;
        }
    }
    *out_utoff = offset;
    return true;
}

static int parse_offset(const unsigned char *buf, size_t sz, int64_t epoch, int64_t *out_minutes)
{
    tz_counts c1;
    if (read_counts(buf, sz, &c1)) return -1;

    int32_t utoff;
    bool after_last;
    if (buf[4] >= '2') {
        /* The 64-bit block that follows the v1 block. */
        uint64_t v1 = block_size(c1, 4);
        if (v1 > sz - 44) return -1;
        size_t h2 = 44 + (size_t)v1;
        tz_counts c2;
        if (read_counts(buf + h2, sz - h2, &c2)) return -1;
        size_t left = sz - h2 - 44;
        const unsigned char *block = buf + h2 + 44;
        if (lookup_in_block(block, left, c2, 8, epoch, &utoff, &after_last)) return -1;
        /* After its last transition the zone goes by the rule between the two
         * line ends that follow the block; without one, by that transition. */
        uint64_t v2 = block_size(c2, 8);
        if (after_last && v2 < left && block[v2] == '\n') {
            const char *text = (const char *)block + v2 + 1;
            const char *stop = memchr(text, '\n', left - (size_t)v2 - 1);
            if (stop) footer_offset(text, (size_t)(stop - text), epoch, &utoff);
        }
    } else {
        if (lookup_in_block(buf + 44, sz - 44, c1, 4, epoch, &utoff, &after_last)) return -1;
    }

    *out_minutes = utoff / 60;
    return 0;
}

/* The vendored tz database, embedded as a generated C byte array
 * (tzdata_embed.c from tzdata.blob; see east-c-std/CMakeLists.txt). Format:
 * u32 count, then count × { u32 name_len, name, u32 data_len, TZif } — all u32
 * big-endian, like TZif itself. */
extern const unsigned char east_tzdata_blob[];
extern const unsigned int east_tzdata_blob_len;

static bool same_bytes_any_case(const unsigned char *a, const char *b, size_t len)
{
    for (size_t i = 0; i < len; i++)
        if (lower((char)a[i]) != lower(b[i])) return false;
    return true;
}

/* The offset by the database built in; -1 when it has no such zone. */
static int built_in_lookup(const char *zone, int64_t epoch, int64_t *out)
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
        if (nlen == zlen && same_bytes_any_case(name, zone, zlen)) {
            return parse_offset(data, dlen, epoch, out);
        }
    }
    return -1;
}

#ifdef _WIN32
/* Windows keeps no tz tree. */
static int system_lookup(const char *zone, int64_t epoch, int64_t *out)
{
    (void)zone;
    (void)epoch;
    (void)out;
    return -1;
}
#else
/* Turns the zone name that `path` ends with, from `at` on, into the name the
 * tree has it under, whatever the case of its letters. False when it has none. */
static bool spell_as_tree(char *path, size_t at)
{
    while (path[at]) {
        size_t n = strcspn(path + at, "/");
        char after = path[at + n];
        path[at - 1] = '\0'; /* the directory this part of the name is in */
        path[at + n] = '\0';
        DIR *dir = opendir(path);
        path[at - 1] = '/';
        struct dirent *entry = NULL;
        while (dir && (entry = readdir(dir)) != NULL && !same_name(entry->d_name, path + at)) {}
        if (entry) memcpy(path + at, entry->d_name, n);
        if (dir) closedir(dir);
        if (!entry) return false;
        path[at + n] = after;
        at += n + (after ? 1 : 0);
    }
    return true;
}

/* The offset by the system's tz tree; -1 when it is not there, or has no such
 * zone in a TZif file. */
static int system_lookup(const char *zone, int64_t epoch, int64_t *out)
{
    const char *base = getenv("TZDIR");
    if (!base || !*base) base = "/usr/share/zoneinfo";

    char path[1024];
    if (snprintf(path, sizeof(path), "%s/%s", base, zone) >= (int)sizeof(path)) return -1;

    FILE *f = fopen(path, "rb");
    if (!f && spell_as_tree(path, strlen(base) + 1)) f = fopen(path, "rb");
    if (!f) return -1;
    struct stat st;
    long sz = -1;
    if (stat(path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFREG && fseek(f, 0, SEEK_END) == 0)
        sz = ftell(f);
    if (sz < 44 || fseek(f, 0, SEEK_SET) != 0) {
        fclose(f);
        return -1;
    }
    unsigned char *buf = malloc((size_t)sz);
    if (!buf) {
        fclose(f);
        return EAST_TZFILE_NO_MEMORY;
    }
    int rc = -1;
    if (fread(buf, 1, (size_t)sz, f) == (size_t)sz) {
        rc = parse_offset(buf, (size_t)sz, epoch, out);
    }
    free(buf);
    fclose(f);
    return rc;
}
#endif /* _WIN32 */

int east_tzfile_offset_minutes(const char *zone_name, int64_t epoch_sec, int64_t *out_minutes)
{
    if (!zone_name || !east_tzfile_name_ok(zone_name, strlen(zone_name))) return -1;
    /* The system's tree, which its updates keep, by either name of the zone;
     * then the one built in. */
    const char *now = renamed_to(zone_name);
    int rc = system_lookup(zone_name, epoch_sec, out_minutes);
    if (rc == -1 && now) rc = system_lookup(now, epoch_sec, out_minutes);
    if (rc == -1) rc = built_in_lookup(zone_name, epoch_sec, out_minutes);
    if (rc == -1 && now) rc = built_in_lookup(now, epoch_sec, out_minutes);
    return rc;
}
