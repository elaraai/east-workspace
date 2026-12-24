/*
 * JavaScript's regular expressions over PCRE2.
 *
 * A pattern is read by JavaScript's grammar (ECMA-262 22.2.1, with the web's
 * extensions of Annex B.1.2) into a tree, and the tree is written as the PCRE2
 * pattern that means the same. Handing the pattern to PCRE2 as it stands reads
 * it by Perl's rules, which look alike and are not: `$` also matches before a
 * last newline, `\w` and `\d` may be Unicode-wide, `a{,2}` repeats, `\u0061`
 * is an error and `(?i)` is not (#2108). What JavaScript refuses is refused.
 *
 * Two of JavaScript's rules PCRE2 has no syntax for, and they are held by
 * callouts, points in the pattern where the matcher asks on_callout:
 *
 *   - a round of a repeat past its least count that matches nothing fails, so
 *     `(|a)+` goes on to the `a`; PCRE2 takes the empty round and stops;
 *   - a group forgets what it caught when the repeat it stands in starts a
 *     round, so in `(?:(a)|b)*` over "ab" it caught nothing; PCRE2 keeps "a".
 *
 * Each such round starts by catching its own place, in an empty group (its
 * `epoch`), and a catch from before that place is an earlier round's. A repeat
 * whose rounds may match nothing is written twice, its least rounds and then
 * the others, so one group of JavaScript's may be several of PCRE2's
 * (`copies`), of which the last fresh one is what it caught.
 *
 * A thread keeps the last few patterns it used (`s_kept`), since a program asks
 * the same one of each row. Each is kept in memory that is the thread's own,
 * PCRE2's code for it too, so nothing is left behind when the thread ends; one
 * too large for that is made for the call and let go.
 *
 * One difference is meant: a character is a code point, an emoji one and not
 * two halves, as it is everywhere else in East. So `^.$` matches one emoji. A
 * half written `\ud83d` alone is no character and matches nothing, but two
 * halves side by side are the character they make, in a class each too: the
 * usual `[\ud800-\udbff][\udc00-\udfff]` matches an emoji.
 *
 * What cannot be written for PCRE2 is refused with the reason, never matched
 * by another rule: a lookbehind of no fixed length that catches groups or
 * refers to them, one of no bound at all, a group in a lookahead that one
 * round of a repeat may catch and the next not, and the `v` flag. And one thing
 * is PCRE2's still: a reference under `i` pairs the few letters of CASE_APART as
 * PCRE2 does, so `(.)\1` takes an omega and an ohm sign for the same.
 */
#define PCRE2_CODE_UNIT_WIDTH 8

#include "regex_js.h"

#include "../serialization/hex_digit.h"
#include "../text_buf.h"
#include "../utf8.h"
#include "east/arena.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/eval_result.h"

#include <pcre2.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* The groups and assertions a pattern may nest, PCRE2's own default. */
#define REGEX_MAX_DEPTH 250

/* The most PCRE2 takes as a repeat's count. */
#define REGEX_MAX_REPEAT 65535u

#define REPEAT_NO_END UINT32_MAX

/* ================================================================== */
/*  The tree                                                           */
/* ================================================================== */

typedef enum {
    NODE_SEQ,      /* its children, one after another */
    NODE_ALT,      /* one of its children, each a NODE_SEQ */
    NODE_CHAR,     /* the code point `cp` */
    NODE_ANY,      /* `.` */
    NODE_CLASS,    /* one of `items`, or none of them */
    NODE_NEVER,    /* what no text matches */
    NODE_START,    /* `^` */
    NODE_END,      /* `$` */
    NODE_BOUNDARY, /* `\b`, `\B` */
    NODE_GROUP,    /* a group that catches, number `group` */
    NODE_PLAIN,    /* one that does not */
    NODE_LOOK,     /* a lookahead or lookbehind */
    NODE_REF,      /* a reference to group `group`, or to those named `name` */
    NODE_REPEAT,   /* its one child, `min` to `max` times */
} NodeKind;

/* A class's member: the range `lo` to `hi`; the set an escape names, by its
 * letter; or, for 'p' and 'P', a Unicode property as PCRE2 spells it. */
typedef struct ClassItem {
    struct ClassItem *next;
    char set; /* 0 for a range */
    uint32_t lo, hi;
    const char *property;
} ClassItem;

typedef struct Name {
    struct Name *next;
    const char *text;
    size_t len;
    const struct Node *node; /* the group so named; NULL in a reference */
    uint32_t group;          /* its number */
} Name;

typedef struct Node {
    NodeKind kind;
    bool negated;   /* CLASS, BOUNDARY, LOOK */
    bool behind;    /* LOOK */
    bool lazy;      /* REPEAT */
    bool icase;     /* under the `i` flag */
    bool all;       /* ANY: line ends too; START, END: at each line; PLAIN: `i` in it */
    bool nullable;  /* may match nothing */
    uint32_t cp;    /* CHAR */
    uint32_t min;   /* REPEAT */
    uint32_t max;   /* REPEAT; REPEAT_NO_END for no most */
    uint32_t group; /* GROUP, REF */
    uint32_t order; /* where it starts, counted in nodes */
    uint32_t groups_from, groups_to; /* the groups in it: after `from`, up to `to` */
    size_t mark;                     /* SEQ: the copies there were when it was last written */
    ClassItem *items;
    const Name *name; /* REF by name */
    struct Node *parent, *child, *last, *next;
} Node;

/* The round of a repeat a group stands in, and those around it. */
typedef struct Round {
    const struct Round *outer;
    uint32_t epoch; /* the group that catches where the round starts */
    uint32_t later; /* the epoch of the rounds that come after these, or 0 */
} Round;

/* One of PCRE2's groups, and the group of JavaScript's it stands for. */
typedef struct {
    uint32_t group;
    uint32_t number; /* PCRE2's */
    const Round *round;
} Copy;

/* The copies a reference may mean. */
typedef struct {
    size_t *copies;
    size_t count;
} RefCopies;

/* Memory given out piece by piece and let go all at once: from a block it is
 * handed, and past that from the heap. */
typedef struct Chunk {
    struct Chunk *next;
    size_t used, cap;
} Chunk;

typedef struct {
    unsigned char *block;
    size_t used, cap;
    Chunk *chunks;
} Arena;

#define ARENA_ALIGN ((size_t)8)
#define ARENA_ROUND(size) (((size) + ARENA_ALIGN - 1) / ARENA_ALIGN * ARENA_ALIGN)
#define CHUNK_HEAD ARENA_ROUND(sizeof(Chunk))

/* `size` bytes of the arena's block, or NULL when it has not so many left. */
static void *arena_from_block(Arena *a, size_t size)
{
    if (size > a->cap - a->used || ARENA_ROUND(size) > a->cap - a->used) return NULL;
    void *piece = a->block + a->used;
    a->used += ARENA_ROUND(size);
    return piece;
}

/* `size` bytes, zeroed. */
static void *arena_alloc(Arena *a, size_t size)
{
    void *piece = arena_from_block(a, size);
    if (!piece) {
        size = ARENA_ROUND(size);
        Chunk *chunk = a->chunks;
        if (!chunk || chunk->cap - chunk->used < size) {
            size_t cap = size > 4000 ? size : 4000;
            chunk = malloc(CHUNK_HEAD + cap);
            if (!chunk) return NULL;
            chunk->next = a->chunks;
            chunk->used = 0;
            chunk->cap = cap;
            a->chunks = chunk;
        }
        piece = (unsigned char *)chunk + CHUNK_HEAD + chunk->used;
        chunk->used += size;
    }
    memset(piece, 0, size);
    return piece;
}

/* Lets go of what came from the heap. */
static void arena_drop_chunks(Arena *a)
{
    while (a->chunks) {
        Chunk *next = a->chunks->next;
        free(a->chunks);
        a->chunks = next;
    }
}

/* Room in `list`, of `count` elements of `size` bytes, for one more: the list,
 * or a copy of it twice as long; NULL when out of memory. */
static void *arena_room(Arena *a, void *list, size_t count, size_t *cap, size_t size)
{
    if (count < *cap) return list;
    size_t more = *cap ? *cap * 2 : 4;
    void *grown = arena_alloc(a, more * size);
    if (!grown) return NULL;
    if (count > 0) memcpy(grown, list, count * size);
    *cap = more;
    return grown;
}

/* The patterns a thread keeps, and the memory each has to be kept in: room for
 * all but long ones, PCRE2's code being a few hundred bytes. */
#define REGEX_KEPT 8
#define REGEX_KEPT_BYTES 2048

struct EastRegex {
    Arena arena;     /* what outlives the making of it, over `bytes` */
    size_t outside;  /* PCRE2's allocations that did not fit there */
    bool busy;       /* a caller has it */
    const char *key; /* the pattern and its flags; NULL when none is kept here */
    size_t pattern_len, flags_len;
    bool groups;
    pcre2_general_context *memory; /* PCRE2's way to the arena */
    pcre2_code *code;
    pcre2_match_data *data;       /* while a caller has it */
    pcre2_match_context *context; /* NULL when the pattern has no callout */
    uint32_t options;             /* of every match */
    uint32_t group_count;
    Name *names;
    Copy *copies;
    size_t copy_count, copy_cap;
    RefCopies *refs;
    size_t ref_count, ref_cap;
    const char *checked; /* the text last found to be UTF-8 */
    size_t checked_len;
    union {
        uint64_t align;
        unsigned char bytes[REGEX_KEPT_BYTES];
    } block;
};

static _Thread_local EastRegex s_kept[REGEX_KEPT];
static _Thread_local unsigned s_next = 0; /* the one to make way for another */

static void *pcre2_alloc(size_t size, void *data)
{
    EastRegex *re = data;
    void *piece = arena_from_block(&re->arena, size);
    if (piece) return piece;
    piece = malloc(size);
    if (piece) re->outside++;
    return piece;
}

static void pcre2_release(void *piece, void *data)
{
    EastRegex *re = data;
    uintptr_t at = (uintptr_t)piece, from = (uintptr_t)re->block.bytes;
    if (!piece || (at >= from && at < from + REGEX_KEPT_BYTES)) return;
    free(piece);
    re->outside--;
}

/* Forgets the pattern kept here. */
static void regex_clear(EastRegex *re)
{
    pcre2_match_context_free(re->context);
    pcre2_code_free(re->code);
    pcre2_general_context_free(re->memory);
    arena_drop_chunks(&re->arena);
    memset(re, 0, offsetof(EastRegex, block));
    re->arena.block = re->block.bytes;
    re->arena.cap = REGEX_KEPT_BYTES;
}

/* ================================================================== */
/*  Reading a pattern                                                  */
/* ================================================================== */

typedef struct {
    EastRegex *re;
    Arena *tree; /* what is let go once the pattern is written */
    const char *src;
    size_t len;
    size_t pos;
    const char *error; /* the first thing wrong, as V8 words it */
    bool unicode;      /* the `u` flag: the grammar without Annex B */
    bool icase, multiline, dotall;
    bool any_icase; /* somewhere in the pattern */
    bool has_names;
    bool has_refs;
    unsigned depth;
    uint32_t group_total; /* the groups the whole pattern has */
    uint32_t groups;      /* those opened so far */
    uint32_t order;
} Reader;

static const char OUT_OF_MEMORY[] = "out of memory";

static Node *fail(Reader *r, const char *why)
{
    if (!r->error) r->error = why;
    return NULL;
}

static Node *node_new(Reader *r, NodeKind kind)
{
    Node *n = arena_alloc(r->tree, sizeof(Node));
    if (!n) return fail(r, OUT_OF_MEMORY);
    n->kind = kind;
    n->icase = r->icase;
    n->order = r->order++;
    n->groups_from = n->groups_to = r->groups;
    return n;
}

static void node_add(Node *parent, Node *child)
{
    child->parent = parent;
    if (parent->last)
        parent->last->next = child;
    else
        parent->child = child;
    parent->last = child;
}

static bool class_add(Reader *r, Node *n, char set, uint32_t lo, uint32_t hi)
{
    ClassItem *item = arena_alloc(r->tree, sizeof(ClassItem));
    if (!item) return fail(r, OUT_OF_MEMORY) != NULL;
    item->set = set;
    item->lo = lo;
    item->hi = hi;
    item->next = n->items;
    n->items = item;
    return true;
}

/* The byte `ahead` of the cursor, 0 past the end; at() tells a NUL from it. */
static char peek(const Reader *r, size_t ahead)
{
    return ahead < r->len - r->pos ? r->src[r->pos + ahead] : '\0';
}

static bool at(const Reader *r, char c)
{
    return r->pos < r->len && r->src[r->pos] == c;
}

static bool take(Reader *r, char c)
{
    if (!at(r, c)) return false;
    r->pos++;
    return true;
}

static bool is_digit(char c)
{
    return c >= '0' && c <= '9';
}

static bool is_letter(char c)
{
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

static bool is_high_half(uint32_t cp)
{
    return cp >= 0xD800 && cp <= 0xDBFF;
}

static bool is_low_half(uint32_t cp)
{
    return cp >= 0xDC00 && cp <= 0xDFFF;
}

static uint32_t join_halves(uint32_t high, uint32_t low)
{
    return 0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00);
}

/* The character at the cursor, passed over. */
static bool read_char(Reader *r, uint32_t *cp)
{
    size_t n = utf8_valid_len(r->src + r->pos, r->len - r->pos);
    if (n == 0) return fail(r, "the pattern is not valid UTF-8") != NULL;
    size_t advance;
    const unsigned char *u = (const unsigned char *)r->src;
    *cp = utf8_decode_cp(u + r->pos, u + r->len, &advance);
    r->pos += n;
    return true;
}

/* `count` hex digits `ahead` of the cursor. */
static bool peek_hex(const Reader *r, size_t ahead, int count, uint32_t *value)
{
    uint32_t v = 0;
    for (int i = 0; i < count; i++) {
        int digit = east_hex_digit(peek(r, ahead + (size_t)i));
        if (digit < 0) return false;
        v = v << 4 | (uint32_t)digit;
    }
    *value = v;
    return true;
}

/* What follows `\u`, the cursor past the `u`: four hex digits, two halves of a
 * character joined, or, where `braces` allows, `{` hex digits `}`. The cursor
 * stays where it is when it is none of them. */
static bool read_unicode_escape(Reader *r, bool braces, uint32_t *cp)
{
    uint32_t low;
    if (peek_hex(r, 0, 4, cp)) {
        r->pos += 4;
        if (is_high_half(*cp) && peek(r, 0) == '\\' && peek(r, 1) == 'u' &&
            peek_hex(r, 2, 4, &low) && is_low_half(low)) {
            *cp = join_halves(*cp, low);
            r->pos += 6;
        }
        return true;
    }
    if (!braces || !at(r, '{')) return false;
    size_t i = 1;
    uint32_t value = 0, digit;
    while (peek_hex(r, i, 1, &digit)) {
        value = value << 4 | digit;
        if (value > 0x10FFFF) return false;
        i++;
    }
    if (i == 1 || peek(r, i) != '}') return false;
    r->pos += i + 1;
    *cp = value;
    return true;
}

/* The one character an escape stands for, the cursor past its backslash. */
static bool read_char_escape(Reader *r, bool in_class, uint32_t *cp)
{
    char c = peek(r, 0);
    char next = peek(r, 1);
    switch (c) {
    case 't':
        *cp = '\t';
        break;
    case 'n':
        *cp = '\n';
        break;
    case 'v':
        *cp = '\v';
        break;
    case 'f':
        *cp = '\f';
        break;
    case 'r':
        *cp = '\r';
        break;
    case 'c':
        if (is_letter(next) || (in_class && !r->unicode && (is_digit(next) || next == '_'))) {
            *cp = (uint32_t)next & 31;
            r->pos += 2;
            return true;
        }
        if (r->unicode) return fail(r, "Invalid unicode escape") != NULL;
        *cp = '\\'; /* the backslash itself; the `c` is read next */
        return true;
    case 'x':
        if (peek_hex(r, 1, 2, cp)) {
            r->pos += 3;
            return true;
        }
        if (r->unicode) return fail(r, "Invalid escape") != NULL;
        *cp = 'x';
        break;
    case 'u':
        r->pos++;
        if (read_unicode_escape(r, r->unicode, cp)) return true;
        if (r->unicode) return fail(r, "Invalid Unicode escape") != NULL;
        *cp = 'u';
        return true;
    default:
        if (is_digit(c)) {
            if (c == '0' && !is_digit(next)) {
                *cp = 0;
                break;
            }
            if (r->unicode)
                return fail(r, in_class ? "Invalid class escape" : "Invalid decimal escape") !=
                       NULL;
            if (c >= '8') {
                *cp = (uint32_t)c;
                break;
            }
            uint32_t value = 0; /* octal, up to 0377 */
            for (int i = 0; i < 3 && peek(r, 0) >= '0' && peek(r, 0) <= '7'; i++) {
                uint32_t more = value * 8 + (uint32_t)(peek(r, 0) - '0');
                if (more > 0xFF) break;
                value = more;
                r->pos++;
            }
            *cp = value;
            return true;
        }
        if (r->unicode) {
            if (c == '\0' || (!strchr("^$\\.*+?()[]{}|/", c) && !(in_class && c == '-')))
                return fail(r, "Invalid escape") != NULL;
        } else if (c == 'k' && r->has_names) {
            return fail(r, in_class ? "Invalid escape" : "Invalid named reference") != NULL;
        }
        return read_char(r, cp);
    }
    r->pos++;
    return true;
}

/* The long names of the general categories, which PCRE2 knows by their short
 * ones alone. */
static const struct {
    const char *name, *code;
} CATEGORIES[] = {
    {"Letter", "L"},
    {"Cased_Letter", "L&"},
    {"LC", "L&"},
    {"Uppercase_Letter", "Lu"},
    {"Lowercase_Letter", "Ll"},
    {"Titlecase_Letter", "Lt"},
    {"Modifier_Letter", "Lm"},
    {"Other_Letter", "Lo"},
    {"Mark", "M"},
    {"Combining_Mark", "M"},
    {"Nonspacing_Mark", "Mn"},
    {"Spacing_Mark", "Mc"},
    {"Enclosing_Mark", "Me"},
    {"Number", "N"},
    {"Decimal_Number", "Nd"},
    {"digit", "Nd"},
    {"Letter_Number", "Nl"},
    {"Other_Number", "No"},
    {"Punctuation", "P"},
    {"punct", "P"},
    {"Connector_Punctuation", "Pc"},
    {"Dash_Punctuation", "Pd"},
    {"Open_Punctuation", "Ps"},
    {"Close_Punctuation", "Pe"},
    {"Initial_Punctuation", "Pi"},
    {"Final_Punctuation", "Pf"},
    {"Other_Punctuation", "Po"},
    {"Symbol", "S"},
    {"Math_Symbol", "Sm"},
    {"Currency_Symbol", "Sc"},
    {"Modifier_Symbol", "Sk"},
    {"Other_Symbol", "So"},
    {"Separator", "Z"},
    {"Space_Separator", "Zs"},
    {"Line_Separator", "Zl"},
    {"Paragraph_Separator", "Zp"},
    {"Other", "C"},
    {"Control", "Cc"},
    {"cntrl", "Cc"},
    {"Format", "Cf"},
    {"Surrogate", "Cs"},
    {"Private_Use", "Co"},
    {"Unassigned", "Cn"},
};

/* `{name}` or `{name=value}` after `\p`, as an item of class `n`. */
static bool read_property(Reader *r, Node *n, char set)
{
    static const char why[] = "Invalid property name";
    if (!take(r, '{')) return fail(r, why) != NULL;
    size_t from = r->pos;
    size_t equals = 0;
    while (r->pos < r->len && !at(r, '}')) {
        char c = peek(r, 0);
        if (c == '=' && equals == 0)
            equals = r->pos;
        else if (!is_letter(c) && !is_digit(c) && c != '_')
            return fail(r, why) != NULL;
        r->pos++;
    }
    size_t to = r->pos;
    if (!take(r, '}') || to == from) return fail(r, why) != NULL;
    size_t value = equals ? equals + 1 : from;
    const char *kind = "";
    if (equals) {
        size_t key_len = equals - from;
        const char *key = r->src + from;
        if ((key_len == 6 && memcmp(key, "Script", 6) == 0) ||
            (key_len == 2 && memcmp(key, "sc", 2) == 0))
            kind = "sc:";
        else if ((key_len == 17 && memcmp(key, "Script_Extensions", 17) == 0) ||
                 (key_len == 3 && memcmp(key, "scx", 3) == 0))
            kind = "scx:";
        else if (!(key_len == 16 && memcmp(key, "General_Category", 16) == 0) &&
                 !(key_len == 2 && memcmp(key, "gc", 2) == 0))
            return fail(r, why) != NULL;
    }
    const char *name = r->src + value;
    size_t name_len = to - value;
    for (size_t i = 0; !*kind && i < sizeof CATEGORIES / sizeof CATEGORIES[0]; i++) {
        if (strlen(CATEGORIES[i].name) != name_len ||
            memcmp(CATEGORIES[i].name, name, name_len) != 0)
            continue;
        name = CATEGORIES[i].code;
        name_len = strlen(name);
        break;
    }
    size_t kind_len = strlen(kind);
    char *text = arena_alloc(r->tree, kind_len + name_len + 1);
    if (!text || !class_add(r, n, set, 0, 0)) return fail(r, OUT_OF_MEMORY) != NULL;
    memcpy(text, kind, kind_len);
    memcpy(text + kind_len, name, name_len);
    n->items->property = text;
    return true;
}

/* A class's next atom, the character *cp, or the set of characters it names,
 * added to the class, *is_set saying which. */
static bool read_class_atom(Reader *r, Node *n, uint32_t *cp, bool *is_set)
{
    *is_set = false;
    if (!take(r, '\\')) return read_char(r, cp);
    if (r->pos >= r->len) return fail(r, "\\ at end of pattern") != NULL;
    char c = peek(r, 0);
    if (c != '\0' && strchr("dDsSwW", c)) {
        r->pos++;
        *is_set = true;
        return class_add(r, n, c, 0, 0);
    }
    if (r->unicode && (c == 'p' || c == 'P')) {
        r->pos++;
        *is_set = true;
        return read_property(r, n, c);
    }
    if (c == 'b') {
        r->pos++;
        *cp = '\b';
        return true;
    }
    return read_char_escape(r, true, cp);
}

/* `[...]`, the cursor past its bracket. */
static Node *read_class(Reader *r)
{
    static const char open[] = "Unterminated character class";
    Node *n = node_new(r, NODE_CLASS);
    if (!n) return NULL;
    n->negated = take(r, '^');
    while (!take(r, ']')) {
        if (r->pos >= r->len) return fail(r, open);
        uint32_t lo, hi;
        bool lo_set, hi_set;
        if (!read_class_atom(r, n, &lo, &lo_set)) return NULL;
        if (at(r, '-') && r->pos + 1 < r->len && peek(r, 1) != ']') {
            r->pos++;
            if (!read_class_atom(r, n, &hi, &hi_set)) return NULL;
            if (!lo_set && !hi_set) {
                if (lo > hi) return fail(r, "Range out of order in character class");
                if (!class_add(r, n, 0, lo, hi)) return NULL;
                continue;
            }
            /* No range: a set, a `-` and another atom */
            if (r->unicode) return fail(r, "Invalid character class");
            if (!class_add(r, n, 0, '-', '-')) return NULL;
            if (!hi_set && !class_add(r, n, 0, hi, hi)) return NULL;
        }
        if (!lo_set && !class_add(r, n, 0, lo, lo)) return NULL;
    }
    return n;
}

/* A group's name and its `>`, the cursor past its `<`. A letter past ASCII is
 * taken without asking Unicode whether an identifier may hold it. */
static Name *read_name(Reader *r)
{
    static const char why[] = "Invalid capture group name";
    Name *name = arena_alloc(&r->re->arena, sizeof(Name));
    /* No escape is shorter than what it stands for */
    const char *close = memchr(r->src + r->pos, '>', r->len - r->pos);
    if (!close) {
        fail(r, why);
        return NULL;
    }
    size_t room = (size_t)(close - r->src) - r->pos;
    char *text = name ? arena_alloc(&r->re->arena, room + 1) : NULL;
    if (!text) {
        fail(r, OUT_OF_MEMORY);
        return NULL;
    }
    size_t len = 0;
    while (!at(r, '>')) {
        uint32_t cp;
        if (peek(r, 0) == '\\' && peek(r, 1) == 'u') {
            r->pos += 2;
            if (!read_unicode_escape(r, true, &cp)) {
                fail(r, "Invalid Unicode escape");
                return NULL;
            }
        } else if (!read_char(r, &cp)) {
            return NULL;
        }
        bool digit = cp >= '0' && cp <= '9';
        if (cp < 0x80 && !is_letter((char)cp) && cp != '_' && cp != '$' && !(digit && len > 0)) {
            fail(r, why);
            return NULL;
        }
        len += utf8_encode_cp(cp, text + len);
    }
    r->pos++;
    if (len == 0) {
        fail(r, why);
        return NULL;
    }
    name->text = text;
    name->len = len;
    return name;
}

static bool same_name(const Name *a, const char *text, size_t len)
{
    return a->len == len && memcmp(a->text, text, len) == 0;
}

/* `\k` or a backslash and a number, the cursor past the backslash, when it is
 * a reference; *is_ref false, the cursor unmoved, when it is not. */
static Node *read_reference(Reader *r, bool *is_ref)
{
    char c = peek(r, 0);
    *is_ref = false;
    if (c == 'k' && (r->unicode || r->has_names)) {
        *is_ref = true;
        r->pos++;
        if (!take(r, '<')) return fail(r, "Invalid named reference");
        Name *name = read_name(r);
        if (!name) {
            r->error = r->error == OUT_OF_MEMORY ? r->error : "Invalid named reference";
            return NULL;
        }
        Node *n = node_new(r, NODE_REF);
        if (n) n->name = name;
        r->has_refs = true;
        return n;
    }
    if (c < '1' || c > '9') return NULL;
    uint32_t value = 0;
    size_t digits = 0;
    while (is_digit(peek(r, digits)) && value <= r->group_total)
        value = value * 10 + (uint32_t)(peek(r, digits++) - '0');
    if (value > r->group_total) return NULL; /* an octal escape, or a digit */
    *is_ref = true;
    r->pos += digits;
    r->has_refs = true;
    Node *n = node_new(r, NODE_REF);
    if (n) n->group = value;
    return n;
}

static Node *read_escape(Reader *r)
{
    if (r->pos >= r->len) return fail(r, "\\ at end of pattern");
    char c = peek(r, 0);
    if (c == 'b' || c == 'B') {
        r->pos++;
        Node *n = node_new(r, NODE_BOUNDARY);
        if (n) n->negated = c == 'B';
        return n;
    }
    if ((c != '\0' && strchr("dDsSwW", c)) || (r->unicode && (c == 'p' || c == 'P'))) {
        r->pos++;
        Node *n = node_new(r, NODE_CLASS);
        if (!n) return NULL;
        bool ok = c == 'p' || c == 'P' ? read_property(r, n, c) : class_add(r, n, c, 0, 0);
        return ok ? n : NULL;
    }
    bool is_ref;
    Node *ref = read_reference(r, &is_ref);
    if (is_ref) return ref;
    uint32_t cp;
    if (!read_char_escape(r, false, &cp)) return NULL;
    Node *n = node_new(r, NODE_CHAR);
    if (n) n->cp = cp;
    return n;
}

static Node *read_alternatives(Reader *r);

/* `ims-ims:` after `(?`: the flags a group turns on and off. */
static bool read_modifiers(Reader *r)
{
    unsigned seen = 0;
    bool on = true, any = false;
    for (;; r->pos++) {
        char c = peek(r, 0);
        unsigned bit = c == 'i' ? 1 : c == 'm' ? 2 : c == 's' ? 4 : 0;
        if (bit) {
            if (seen & bit) break;
            seen |= bit;
            any = true;
            if (c == 'i') r->icase = on;
            r->any_icase = r->any_icase || r->icase;
            if (c == 'm') r->multiline = on;
            if (c == 's') r->dotall = on;
        } else if (c == '-' && on) {
            on = false;
        } else if (c == ':' && any) {
            r->pos++;
            return true;
        } else {
            break;
        }
    }
    return fail(r, "Invalid group") != NULL;
}

/* `(...)`, the cursor past its bracket. */
static Node *read_group(Reader *r)
{
    if (r->depth >= REGEX_MAX_DEPTH) return fail(r, "the groups are nested too deeply");
    Node *n = node_new(r, NODE_PLAIN);
    if (!n) return NULL;
    bool icase = r->icase, multiline = r->multiline, dotall = r->dotall;
    Name *name = NULL;
    if (!take(r, '?')) {
        n->kind = NODE_GROUP;
    } else if (take(r, ':')) {
        /* a plain one */
    } else if (at(r, '=') || at(r, '!')) {
        n->kind = NODE_LOOK;
        n->negated = peek(r, 0) == '!';
        r->pos++;
    } else if (at(r, '<') && (peek(r, 1) == '=' || peek(r, 1) == '!')) {
        n->kind = NODE_LOOK;
        n->behind = true;
        n->negated = peek(r, 1) == '!';
        r->pos += 2;
    } else if (take(r, '<')) {
        n->kind = NODE_GROUP;
        name = read_name(r);
        if (!name) return NULL;
    } else if (!read_modifiers(r)) {
        return NULL;
    }
    n->all = r->icase;
    if (n->kind == NODE_GROUP) n->group = ++r->groups;
    if (name) {
        name->node = n;
        name->group = n->group;
        name->next = r->re->names;
        r->re->names = name;
    }
    r->depth++;
    Node *body = read_alternatives(r);
    r->depth--;
    if (!body) return NULL;
    if (!take(r, ')')) return fail(r, "Unterminated group");
    node_add(n, body);
    n->groups_to = r->groups;
    n->nullable = n->kind == NODE_LOOK || body->nullable;
    r->icase = icase;
    r->multiline = multiline;
    r->dotall = dotall;
    return n;
}

/* A repeat's counts at the cursor, passed over: *is_repeat false when there is
 * none. */
static bool read_repeat(Reader *r, bool *is_repeat, uint32_t *min, uint32_t *max, bool *lazy)
{
    *is_repeat = true;
    *min = 0;
    *max = REPEAT_NO_END;
    size_t start = r->pos;
    if (take(r, '*')) {
        /* any number */
    } else if (take(r, '+')) {
        *min = 1;
    } else if (take(r, '?')) {
        *max = 1;
    } else if (take(r, '{')) {
        uint64_t counts[2] = {0, 0};
        int which = 0;
        size_t digits[2] = {0, 0};
        for (; !at(r, '}'); r->pos++) {
            char c = peek(r, 0);
            if (is_digit(c)) {
                counts[which] = counts[which] * 10 + (uint64_t)(c - '0');
                if (counts[which] > REPEAT_NO_END) counts[which] = REPEAT_NO_END;
                digits[which]++;
            } else if (c == ',' && which == 0) {
                which = 1;
            } else {
                digits[0] = 0;
                break;
            }
        }
        if (digits[0] == 0 || !take(r, '}')) {
            /* No counts: the bracket is a character */
            r->pos = start;
            *is_repeat = false;
            return r->unicode ? fail(r, "Incomplete quantifier") != NULL : true;
        }
        *min = (uint32_t)counts[0];
        *max = which == 0 ? *min : digits[1] ? (uint32_t)counts[1] : REPEAT_NO_END;
        if (*max < *min) return fail(r, "numbers out of order in {} quantifier") != NULL;
    } else {
        *is_repeat = false;
        return true;
    }
    *lazy = take(r, '?');
    return true;
}

/* Whether a node is halves of characters alone, all high or all low. */
static bool all_halves(const Node *n, bool (*is_half)(uint32_t))
{
    if (n->kind == NODE_CHAR) return is_half(n->cp);
    if (n->kind != NODE_CLASS || n->negated || !n->items) return false;
    for (const ClassItem *item = n->items; item; item = item->next)
        if (item->set || !is_half(item->lo) || !is_half(item->hi)) return false;
    return true;
}

/* The characters made of a half `high` matches and one `low` does, as a class
 * in place of `high`. */
static bool join_half_nodes(Reader *r, Node *high, const Node *low)
{
    ClassItem one_high = {NULL, 0, high->cp, high->cp, NULL};
    ClassItem one_low = {NULL, 0, low->cp, low->cp, NULL};
    const ClassItem *highs = high->kind == NODE_CHAR ? &one_high : high->items;
    const ClassItem *lows = low->kind == NODE_CHAR ? &one_low : low->items;
    high->kind = NODE_CLASS;
    high->items = NULL;
    for (const ClassItem *h = highs; h; h = h->next) {
        for (const ClassItem *l = lows; l; l = l->next) {
            bool whole = l->lo == 0xDC00 && l->hi == 0xDFFF;
            for (uint32_t from = h->lo; from <= h->hi; from++) {
                uint32_t to = whole ? h->hi : from;
                if (!class_add(r, high, 0, join_halves(from, l->lo), join_halves(to, l->hi)))
                    return false;
                from = to;
            }
        }
    }
    return true;
}

/* The next thing of a sequence, and its repeat, added to `seq`. */
static bool read_term(Reader *r, Node *seq)
{
    static const char nothing[] = "Nothing to repeat";
    uint32_t min, max;
    bool lazy = false, repeats;
    uint32_t groups_from = r->groups;
    char c = peek(r, 0);
    Node *n;
    if (c == '(') {
        r->pos++;
        n = read_group(r);
    } else if (c == '[') {
        r->pos++;
        n = read_class(r);
    } else if (c == '\\') {
        r->pos++;
        n = read_escape(r);
    } else if (c == '.') {
        r->pos++;
        n = node_new(r, NODE_ANY);
        if (n) n->all = r->dotall;
    } else if (c == '^' || c == '$') {
        r->pos++;
        n = node_new(r, c == '^' ? NODE_START : NODE_END);
        if (n) n->all = r->multiline;
    } else if (c == '*' || c == '+' || c == '?') {
        return fail(r, nothing) != NULL;
    } else {
        if (c == '{') {
            size_t start = r->pos;
            if (!read_repeat(r, &repeats, &min, &max, &lazy)) return false;
            if (repeats) return fail(r, nothing) != NULL;
            r->pos = start;
        } else if (r->unicode && (c == '}' || c == ']')) {
            return fail(r, "Lone quantifier brackets") != NULL;
        }
        n = node_new(r, NODE_CHAR);
        if (n && !read_char(r, &n->cp)) return false;
    }
    if (!n) return false;
    if (n->kind == NODE_START || n->kind == NODE_END || n->kind == NODE_BOUNDARY) {
        n->nullable = true;
        node_add(seq, n);
        return true; /* a repeat after it has nothing to repeat */
    }
    if (n->kind == NODE_REF) n->nullable = true;

    /* Two halves of a character side by side are the character: the repeat
     * after them is of its low half, of which there is one. */
    bool joined = seq->last && all_halves(seq->last, is_high_half) && all_halves(n, is_low_half);
    if (!read_repeat(r, &repeats, &min, &max, &lazy)) return false;
    if (joined) {
        if (repeats && (min > 1 || max == 0)) {
            seq->last->kind = NODE_NEVER;
            return true;
        }
        return join_half_nodes(r, seq->last, n);
    }
    if (!repeats) {
        node_add(seq, n);
        return true;
    }
    if (n->kind == NODE_LOOK && (n->behind || r->unicode))
        return fail(r, "Invalid quantifier") != NULL;
    Node *repeat = node_new(r, NODE_REPEAT);
    if (!repeat) return false;
    repeat->min = min;
    repeat->max = max;
    repeat->lazy = lazy;
    repeat->groups_from = groups_from;
    repeat->nullable = min == 0 || n->nullable;
    node_add(repeat, n);
    node_add(seq, repeat);
    return true;
}

/* What stands between two brackets, or in the whole pattern. */
static Node *read_alternatives(Reader *r)
{
    Node *alt = NULL;
    for (;;) {
        Node *seq = node_new(r, NODE_SEQ);
        if (!seq) return NULL;
        while (r->pos < r->len && !at(r, '|') && !at(r, ')'))
            if (!read_term(r, seq)) return NULL;
        seq->groups_to = r->groups;
        seq->nullable = true;
        for (const Node *n = seq->child; n; n = n->next)
            seq->nullable = seq->nullable && n->nullable;
        bool more = take(r, '|');
        if (!alt && !more) return seq;
        if (!alt) {
            alt = node_new(r, NODE_ALT);
            if (!alt) return NULL;
            alt->groups_from = seq->groups_from;
        }
        node_add(alt, seq);
        alt->nullable = alt->nullable || seq->nullable;
        alt->groups_to = r->groups;
        if (!more) return alt;
    }
}

/* Counts the groups ahead of reading: whether `\2` is a reference and `\k` a
 * letter depends on the whole pattern. */
static void count_groups(Reader *r)
{
    bool in_class = false;
    for (size_t i = 0; i < r->len; i++) {
        char c = r->src[i];
        if (c == '\\')
            i++;
        else if (in_class)
            in_class = c != ']';
        else if (c == '[')
            in_class = true;
        else if (c == '(' && (i + 1 >= r->len || r->src[i + 1] != '?'))
            r->group_total++;
        else if (c == '(' && i + 3 < r->len && r->src[i + 2] == '<' && r->src[i + 3] != '=' &&
                 r->src[i + 3] != '!') {
            r->group_total++;
            r->has_names = true;
        }
    }
}

/* ================================================================== */
/*  What a tree says of its groups                                     */
/* ================================================================== */

static bool is_under(const Node *n, const Node *ancestor)
{
    while (n && n != ancestor)
        n = n->parent;
    return n != NULL;
}

/* The lowest node that holds both. */
static const Node *common_parent(const Node *a, const Node *b)
{
    while (!is_under(b, a))
        a = a->parent;
    return a;
}

/* Whether `group` always catches when what stands under `top`, a node around
 * it, is matched. */
static bool always_catches(const Node *group, const Node *top)
{
    for (const Node *n = group->parent; n != top; n = n->parent) {
        if (n->kind == NODE_ALT || (n->kind == NODE_REPEAT && n->min == 0) ||
            (n->kind == NODE_LOOK && n->negated))
            return false;
    }
    return true;
}

static const Node *find_group(const Node *n, uint32_t group)
{
    while (n) {
        if (n->kind == NODE_GROUP && n->group == group) return n;
        if (n->groups_from < group && group <= n->groups_to)
            n = n->child;
        else
            n = n->next;
    }
    return NULL;
}

/* The characters a node matches, when it is always as many; else -1. */
static long fixed_width(const Node *n)
{
    long width = 0;
    switch (n->kind) {
    case NODE_CHAR:
    case NODE_ANY:
    case NODE_CLASS:
        return 1;
    case NODE_NEVER:
    case NODE_START:
    case NODE_END:
    case NODE_BOUNDARY:
    case NODE_LOOK:
        return 0;
    case NODE_REF:
        return -1;
    case NODE_REPEAT:
        width = fixed_width(n->child);
        if (width == 0) return 0;
        return width < 0 || n->min != n->max || n->min > REGEX_MAX_REPEAT ? -1
                                                                          : width * (long)n->min;
    case NODE_GROUP:
    case NODE_PLAIN:
        return fixed_width(n->child);
    case NODE_SEQ:
        for (n = n->child; n; n = n->next) {
            long one = fixed_width(n);
            if (one < 0 || width > INT32_MAX / 2 || one > INT32_MAX / 2) return -1;
            width += one;
        }
        return width;
    case NODE_ALT:
        n = n->child;
        width = fixed_width(n);
        for (n = n->next; n; n = n->next)
            if (fixed_width(n) != width) return -1;
        return width;
    }
    return -1;
}

static bool holds_kind(const Node *n, NodeKind kind)
{
    if (n->kind == kind) return true;
    for (const Node *c = n->child; c; c = c->next)
        if (holds_kind(c, kind)) return true;
    return false;
}

/* Whether the groups and references of the tree can be kept as JavaScript
 * keeps them (the header above says which cannot). */
static bool groups_can_be_kept(Reader *r, const Node *root, const Node *n)
{
    bool catches = n->groups_to > n->groups_from;
    if (n->kind == NODE_LOOK && n->behind) {
        if (holds_kind(n, NODE_REF))
            return fail(r, "east-c cannot match a reference in a lookbehind") != NULL;
        bool repeated = false;
        for (const Node *p = n->parent; p; p = p->parent)
            repeated = repeated || p->kind == NODE_REPEAT;
        if (catches && (repeated || fixed_width(n->child) < 0 || holds_kind(n, NODE_REPEAT)))
            return fail(r, "east-c cannot match a group in a lookbehind that repeats or varies in "
                           "length") != NULL;
    }
    if (n->kind == NODE_REPEAT) {
        for (uint32_t g = n->groups_from + 1; catches && g <= n->groups_to; g++) {
            const Node *group = find_group(root, g);
            if (always_catches(group, n)) continue;
            for (const Node *p = group->parent; p != n; p = p->parent)
                if (p->kind == NODE_LOOK)
                    return fail(r, "east-c cannot match a group in a lookahead that a repeat may "
                                   "pass over") != NULL;
        }
    }
    for (const Node *c = n->child; c; c = c->next)
        if (!groups_can_be_kept(r, root, c)) return false;
    return true;
}

/* ================================================================== */
/*  Upper and lower case                                               */
/* ================================================================== */

/* The characters JavaScript's `i` pairs otherwise than PCRE2's caseless match,
 * which PCRE2_EXTRA_CASELESS_RESTRICT keeps from pairing a letter of ASCII with
 * one past it, as JavaScript does. JavaScript asks which characters have one
 * upper case, so a letter whose upper case is two (U+1F80) pairs with none, and
 * a sign that is a capital already (U+2126, the ohm) with no letter; and its
 * Unicode is later than PCRE2 10.44's. Each run's characters pair with the one
 * `other` away and the one `third` away, 0 for none. Made by asking both engines
 * of every cased character: Node 22 (Unicode 17) and PCRE2 10.44. */
static const struct {
    uint32_t first, last;
    int32_t other, third;
} CASE_APART[] = {
    {0xC5, 0xC5, 0x20, 0},        {0xDF, 0xDF, 0, 0},           {0xE5, 0xE5, -0x20, 0},
    {0x19B, 0x19B, 0xA641, 0},    {0x264, 0x264, 0xA567, 0},    {0x398, 0x398, 0x20, 0x39},
    {0x3A9, 0x3A9, 0x20, 0},      {0x3B8, 0x3B8, -0x20, 0x19},  {0x3C9, 0x3C9, -0x20, 0},
    {0x3D1, 0x3D1, -0x39, -0x19}, {0x3F4, 0x3F4, 0, 0},         {0x1C89, 0x1C89, 1, 0},
    {0x1C8A, 0x1C8A, -1, 0},      {0x1E9E, 0x1E9E, 0, 0},       {0x1F80, 0x1FAF, 0, 0},
    {0x1FB3, 0x1FB3, 0, 0},       {0x1FBC, 0x1FBC, 0, 0},       {0x1FC3, 0x1FC3, 0, 0},
    {0x1FCC, 0x1FCC, 0, 0},       {0x1FF3, 0x1FF3, 0, 0},       {0x1FFC, 0x1FFC, 0, 0},
    {0x2126, 0x2126, 0, 0},       {0x212B, 0x212B, 0, 0},       {0xA7CB, 0xA7CB, -0xA567, 0},
    {0xA7CC, 0xA7CC, 1, 0},       {0xA7CD, 0xA7CD, -1, 0},      {0xA7CE, 0xA7CE, 1, 0},
    {0xA7CF, 0xA7CF, -1, 0},      {0xA7D2, 0xA7D2, 1, 0},       {0xA7D3, 0xA7D3, -1, 0},
    {0xA7D4, 0xA7D4, 1, 0},       {0xA7D5, 0xA7D5, -1, 0},      {0xA7DA, 0xA7DA, 1, 0},
    {0xA7DB, 0xA7DB, -1, 0},      {0xA7DC, 0xA7DC, -0xA641, 0}, {0x10D50, 0x10D65, 0x20, 0},
    {0x10D70, 0x10D85, -0x20, 0}, {0x16EA0, 0x16EB8, 0x1B, 0},  {0x16EBB, 0x16ED3, -0x1B, 0},
};
#define CASE_APART_COUNT (sizeof CASE_APART / sizeof CASE_APART[0])

/* The characters `cp` of run `run` pairs with, itself the first. */
static int case_partners(size_t run, uint32_t cp, uint32_t out[3])
{
    int n = 0;
    out[n++] = cp;
    if (CASE_APART[run].other) out[n++] = (uint32_t)((int32_t)cp + CASE_APART[run].other);
    if (CASE_APART[run].third) out[n++] = (uint32_t)((int32_t)cp + CASE_APART[run].third);
    return n;
}

/* ================================================================== */
/*  Writing it for PCRE2                                               */
/* ================================================================== */

typedef struct {
    EastRegex *re;
    Arena *tree;
    TextBuf out;
    const Node *root;
    const char *error;
    bool ok;         /* no allocation has failed */
    bool unicode;    /* the `u` flag */
    bool keep;       /* the groups are kept */
    bool behind;     /* in a lookbehind */
    bool callouts;   /* one has been written */
    uint32_t groups; /* PCRE2's, so far */
    const Round *round;
} Writer;

static void put(Writer *w, const char *text)
{
    /* Repeats in repeats may be written twice each: a pattern PCRE2 could not
     * take anyway is given up before it has grown further */
    if (w->out.len > 1u << 20) w->error = "the pattern is too large";
    if (w->error) return;
    w->ok = w->ok && text_buf_append(&w->out, text, strlen(text));
}

static void put_number(Writer *w, const char *before, size_t n, const char *after)
{
    char text[48];
    snprintf(text, sizeof text, "%s%zu%s", before, n, after);
    put(w, text);
}

/* A character that stands for itself, in a class or out of one. */
static void put_char(Writer *w, uint32_t cp)
{
    char text[5];
    size_t n = 0;
    if (cp > 0 && cp < 0x80 && strchr("\\^$.[]|()?*+{}-", (int)cp)) text[n++] = '\\';
    n += utf8_encode_cp(cp, text + n);
    w->ok = w->ok && text_buf_append(&w->out, text, n);
}

static void put_range(Writer *w, uint32_t lo, uint32_t hi)
{
    put_char(w, lo);
    if (lo == hi) return;
    put(w, "-");
    put_char(w, hi);
}

/* A class's range without the halves of characters in it, which no text has;
 * false when nothing is left. */
static bool whole_characters(const ClassItem *item, uint32_t *lo, uint32_t *hi)
{
    *lo = item->lo >= 0xD800 && item->lo <= 0xDFFF ? 0xE000 : item->lo;
    *hi = item->hi >= 0xD800 && item->hi <= 0xDFFF ? 0xD7FF : item->hi;
    return *lo <= *hi;
}

/* JavaScript's white space (js_space.h), and all but it. */
static const char SPACE[] = "\\t-\\r \\x{a0}\\x{1680}\\x{2000}-\\x{200a}\\x{2028}\\x{2029}\\x{202f}"
                            "\\x{205f}\\x{3000}\\x{feff}";
static const char NOT_SPACE[] =
    "\\x{0}-\\x{8}\\x{e}-\\x{1f}!-\\x{9f}\\x{a1}-\\x{167f}\\x{1681}-\\x{1fff}\\x{200b}-\\x{2027}"
    "\\x{202a}-\\x{202e}\\x{2030}-\\x{205e}\\x{2060}-\\x{2fff}\\x{3001}-\\x{fefe}\\x{ff00}-"
    "\\x{10ffff}";

/* A class's members between brackets, by PCRE2's idea of case. */
static void put_members(Writer *w, const Node *n)
{
    put(w, n->negated ? "[^" : "[");
    for (const ClassItem *item = n->items; item; item = item->next) {
        uint32_t lo, hi;
        char set[3] = {'\\', item->set, '\0'};
        if (!item->set) {
            if (whole_characters(item, &lo, &hi)) put_range(w, lo, hi);
        } else if (item->property) {
            put(w, set);
            put(w, "{");
            put(w, item->property);
            put(w, "}");
        } else if (item->set == 's' || item->set == 'S') {
            put(w, item->set == 's' ? SPACE : NOT_SPACE);
        } else {
            put(w, set);
        }
    }
    put(w, "]");
}

/* Whether a range of the class holds `cp`, as written: what no set of an
 * escape does of a letter past ASCII. */
static bool range_holds(const Node *n, uint32_t cp)
{
    for (const ClassItem *item = n->items; item; item = item->next)
        if (!item->set && item->lo <= cp && cp <= item->hi) return true;
    return false;
}

static void put_class(Writer *w, const Node *n)
{
    bool some = false, past_ascii = false, all_letters = false, spaces = false;
    for (const ClassItem *item = n->items; item; item = item->next) {
        uint32_t lo, hi;
        some = some || item->set || whole_characters(item, &lo, &hi);
        past_ascii = past_ascii || (!item->set && item->hi >= 0x80);
        all_letters = all_letters || (item->set && strchr("DWS", item->set));
        spaces = spaces || item->set == 'S';
    }
    if (!some) {
        put(w, n->negated ? "." : "(?:(?!))");
        return;
    }
    /* All but white space holds every letter, whatever its case; and to say
     * so of each would take PCRE2 through all of Unicode. */
    if (n->icase && spaces) {
        put(w, "(?-i:");
        put_members(w, n);
        put(w, ")");
        return;
    }
    if (!n->icase || w->unicode || !past_ascii || all_letters) {
        put_members(w, n);
        return;
    }
    /* A letter the two engines pair otherwise is looked for by JavaScript's
     * pairs, and every other character by PCRE2's. */
    put(w, "(?:(?-i:[");
    size_t empty = w->out.len;
    for (size_t run = 0; run < CASE_APART_COUNT; run++) {
        for (uint32_t cp = CASE_APART[run].first; cp <= CASE_APART[run].last; cp++) {
            uint32_t partners[3];
            int count = case_partners(run, cp, partners);
            bool held = false;
            for (int i = 0; i < count; i++)
                held = held || range_holds(n, partners[i]);
            if (held != n->negated) put_char(w, cp);
        }
    }
    if (w->ok && w->out.len == empty)
        text_buf_cut(&w->out, empty - strlen("(?-i:["));
    else
        put(w, "])|");
    put(w, "(?![");
    for (size_t run = 0; run < CASE_APART_COUNT; run++)
        put_range(w, CASE_APART[run].first, CASE_APART[run].last);
    put(w, "])");
    put_members(w, n);
    put(w, ")");
}

static void put_letter(Writer *w, const Node *n)
{
    if (is_high_half(n->cp) || is_low_half(n->cp)) {
        put(w, "(?:(?!))"); /* a half alone is in no text */
        return;
    }
    for (size_t run = 0; n->icase && !w->unicode && n->cp >= 0x80 && run < CASE_APART_COUNT;
         run++) {
        if (n->cp < CASE_APART[run].first || n->cp > CASE_APART[run].last) continue;
        uint32_t partners[3];
        int count = case_partners(run, n->cp, partners);
        put(w, "(?-i:[");
        for (int i = 0; i < count; i++)
            put_char(w, partners[i]);
        put(w, "])");
        return;
    }
    put_char(w, n->cp);
}

static void put_node(Writer *w, Node *n);

/* Starts a round that keeps its place: its epoch, caught by an empty group. */
static Round *open_round(Writer *w)
{
    Round *round = arena_alloc(&w->re->arena, sizeof(Round));
    if (!round) {
        w->ok = false;
        return NULL;
    }
    round->outer = w->round;
    round->epoch = ++w->groups;
    w->round = round;
    put(w, "(?:()");
    return round;
}

static void put_counts(Writer *w, uint32_t min, uint32_t max, bool lazy)
{
    if (min == 0 && max == REPEAT_NO_END)
        put(w, "*");
    else if (min == 1 && max == REPEAT_NO_END)
        put(w, "+");
    else if (min == 0 && max == 1)
        put(w, "?");
    else {
        put_number(w, "{", min, "");
        if (max == REPEAT_NO_END)
            put(w, ",");
        else if (max != min)
            put_number(w, ",", max, "");
        put(w, "}");
    }
    if (lazy) put(w, "?");
}

static void put_repeat(Writer *w, const Node *n)
{
    /* Repeated no times, it is nothing. PCRE2 10.44 takes it for that too, but
     * may still hold a text to be as long as what is in it: `(?:x|(?=2)y){0}`
     * is then found in none. */
    if (n->max == 0) {
        put(w, "(?:)");
        return;
    }
    Node *body = n->child;
    bool catches = w->keep && body->groups_to > n->groups_from;
    bool forgets = false; /* a round may leave a group as an earlier one had it */
    for (uint32_t g = n->groups_from + 1; catches && g <= n->groups_to; g++)
        forgets = forgets || !always_catches(find_group(w->root, g), n);

    uint32_t min = n->min, max = n->max;
    if (w->behind || (!body->nullable && !forgets)) {
        /* A count past what PCRE2 takes is written in parts */
        for (int parts = 0;
             min > REGEX_MAX_REPEAT || (max != REPEAT_NO_END && max > REGEX_MAX_REPEAT); parts++) {
            if (catches || parts == 64) {
                w->error = "a repeat of so many is too large";
                return;
            }
            uint32_t least = min < REGEX_MAX_REPEAT ? min : REGEX_MAX_REPEAT;
            put_node(w, body);
            put_counts(w, least, REGEX_MAX_REPEAT, n->lazy);
            min -= least;
            if (max != REPEAT_NO_END) max -= REGEX_MAX_REPEAT;
        }
        put_node(w, body);
        put_counts(w, min, max, n->lazy);
        return;
    }
    if (min > REGEX_MAX_REPEAT || (max != REPEAT_NO_END && max > REGEX_MAX_REPEAT)) {
        w->error = "a repeat of so many is too large";
        return;
    }
    const Round *outer = w->round;
    if (!body->nullable) {
        open_round(w);
        put_node(w, body);
        put(w, ")");
        w->round = outer;
        put_counts(w, min, max, n->lazy);
        return;
    }
    /* The least rounds, which may match nothing */
    Round *first = NULL;
    if (min > 0) {
        if (catches)
            first = open_round(w);
        else
            put(w, "(?:");
        put_node(w, body);
        put(w, ")");
        if (min > 1) put_counts(w, min, min, false);
        w->round = outer;
    }
    /* Those after them, which may not: an assertion never could */
    if (max > min && body->kind != NODE_LOOK) {
        Round *rest = open_round(w);
        if (!rest) return;
        if (first) first->later = rest->epoch;
        put_node(w, body);
        put_number(w, "(?C\"e", rest->epoch, "\"))");
        w->callouts = true;
        w->round = outer;
        put_counts(w, 0, max == REPEAT_NO_END ? max : max - min, n->lazy);
    } else if (min == 0) {
        put(w, "(?:)");
    }
}

/* A copy of `group` the reference may mean: one written since the sequence
 * that holds them both began, or all that came before is another round's. */
static bool put_reference(Writer *w, const Node *n)
{
    size_t *found = NULL;
    size_t count = 0;
    size_t cap = 0;
    bool plain = true;
    const Name *name = n->name ? w->re->names : NULL;
    const Node *group = n->name ? NULL : find_group(w->root, n->group);
    for (;;) {
        if (n->name) {
            while (name && !same_name(name, n->name->text, n->name->len))
                name = name->next;
            if (!name) break;
            group = name->node;
            name = name->next;
        }
        /* In its own group, before it or in another alternative, the
         * reference is to a group that has caught nothing. */
        const Node *both = common_parent(group, n);
        bool caught = both != group && both->kind != NODE_ALT && group->order < n->order;
        for (const Node *p = group->parent; caught && p != both; p = p->parent)
            if (p->kind == NODE_LOOK && p->negated) caught = false;
        bool repeated = false;
        for (const Node *p = group->parent; p; p = p->parent)
            repeated = repeated || p->kind == NODE_REPEAT;
        for (size_t i = caught ? both->mark : w->re->copy_count; i < w->re->copy_count; i++) {
            if (w->re->copies[i].group != group->group) continue;
            found = arena_room(w->tree, found, count, &cap, sizeof(size_t));
            if (!found) return false;
            found[count++] = i;
            plain = plain && count == 1 && (!repeated || always_catches(group, both));
        }
        if (!n->name) break;
    }
    if (count == 0) {
        put(w, "(?:)");
        return true;
    }
    if (plain) {
        put_number(w, "\\g{", w->re->copies[found[0]].number, "}");
        return true;
    }
    Arena *kept = &w->re->arena;
    RefCopies ref = {arena_alloc(kept, count * sizeof(size_t)), count};
    RefCopies *refs =
        arena_room(kept, w->re->refs, w->re->ref_count, &w->re->ref_cap, sizeof(RefCopies));
    if (!ref.copies || !refs) return false;
    memcpy(ref.copies, found, count * sizeof(size_t));
    w->re->refs = refs;
    w->re->refs[w->re->ref_count] = ref;
    put(w, "(?:");
    for (size_t i = 0; i < count; i++) {
        put_number(w, "(?C\"f", ref.copies[i], "\")");
        put_number(w, "\\g{", w->re->copies[ref.copies[i]].number, "}|");
    }
    put_number(w, "(?C\"n", w->re->ref_count++, "\"))");
    w->callouts = true;
    return true;
}

static void put_group(Writer *w, const Node *n)
{
    if (!w->keep) {
        put(w, "(?:");
    } else {
        Copy *copies = arena_room(&w->re->arena, w->re->copies, w->re->copy_count, &w->re->copy_cap,
                                  sizeof(Copy));
        if (!copies) {
            w->ok = false;
            return;
        }
        w->re->copies = copies;
        w->re->copies[w->re->copy_count++] = (Copy){n->group, ++w->groups, w->round};
        put(w, "(");
    }
    put_node(w, n->child);
    put(w, ")");
}

static void put_node(Writer *w, Node *n)
{
    if (!w->ok || w->error) return;
    switch (n->kind) {
    case NODE_SEQ:
        n->mark = w->re->copy_count;
        for (Node *c = n->child; c; c = c->next)
            put_node(w, c);
        break;
    case NODE_ALT:
        for (Node *c = n->child; c; c = c->next) {
            if (c != n->child) put(w, "|");
            put_node(w, c);
        }
        break;
    case NODE_CHAR:
        put_letter(w, n);
        break;
    case NODE_ANY:
        put(w, n->all ? "." : "[^\\n\\r\\x{2028}\\x{2029}]");
        break;
    case NODE_CLASS:
        put_class(w, n);
        break;
    case NODE_NEVER:
        put(w, "(?:(?!))");
        break;
    case NODE_START:
        put(w, n->all ? "(?<![^\\n\\r\\x{2028}\\x{2029}])" : "^");
        break;
    case NODE_END:
        put(w, n->all ? "(?![^\\n\\r\\x{2028}\\x{2029}])" : "\\z");
        break;
    case NODE_BOUNDARY:
        put(w, n->negated ? "\\B" : "\\b");
        break;
    case NODE_GROUP:
        put_group(w, n);
        break;
    case NODE_PLAIN:
        /* Its own flags: `m` and `s` are in its nodes already */
        put(w, n->all == n->icase ? "(?:" : n->all ? "(?i:" : "(?-i:");
        put_node(w, n->child);
        put(w, ")");
        break;
    case NODE_LOOK: {
        bool behind = w->behind;
        w->behind = behind || n->behind;
        put(w, n->behind ? "(?:(?<" : "(?:(?");
        put(w, n->negated ? "!" : "=");
        put_node(w, n->child);
        put(w, "))");
        w->behind = behind;
        break;
    }
    case NODE_REF:
        if (!put_reference(w, n)) w->ok = false;
        break;
    case NODE_REPEAT:
        put_repeat(w, n);
        break;
    }
}

/* ================================================================== */
/*  Matching                                                           */
/* ================================================================== */

/* Whether copy `c` holds what its group caught, given the first `top` of
 * PCRE2's groups: it caught, and in the last round of every repeat around it. */
static bool copy_is_fresh(const Copy *c, const PCRE2_SIZE *caught, size_t top)
{
    if (c->number >= top || caught[2 * (size_t)c->number] == PCRE2_UNSET) return false;
    PCRE2_SIZE start = caught[2 * (size_t)c->number];
    for (const Round *round = c->round; round; round = round->outer) {
        PCRE2_SIZE epoch = round->epoch < top ? caught[2 * (size_t)round->epoch] : PCRE2_UNSET;
        if (epoch == PCRE2_UNSET || start < epoch) return false;
        if (round->later && round->later < top && caught[2 * (size_t)round->later] != PCRE2_UNSET &&
            caught[2 * (size_t)round->later] >= epoch)
            return false;
    }
    return true;
}

/* Asked at each callout whether the match may go on: 0 for yes. */
static int on_callout(pcre2_callout_block *block, void *data)
{
    const EastRegex *re = data;
    const char *text = (const char *)block->callout_string;
    if (!text) return 0;
    size_t n = 0;
    for (size_t i = 1; i < block->callout_string_length; i++)
        n = n * 10 + (size_t)(text[i] - '0');
    const PCRE2_SIZE *caught = block->offset_vector;
    size_t top = block->capture_top;
    switch (text[0]) {
    case 'e': /* the round that began at epoch `n` has matched something */
        return n < top && caught[2 * n] == block->current_position;
    case 'f': /* copy `n` is what its group caught */
        return !copy_is_fresh(&re->copies[n], caught, top);
    default: /* no copy of reference `n` is */
        for (size_t i = 0; i < re->refs[n].count; i++)
            if (copy_is_fresh(&re->copies[re->refs[n].copies[i]], caught, top)) return 1;
        return 0;
    }
}

EastRegexResult east_regex_match(EastRegex *re, const char *text, size_t len, size_t from,
                                 size_t *start, size_t *end)
{
    uint32_t options = re->options;
    if (re->checked == text && re->checked_len == len) options |= PCRE2_NO_UTF_CHECK;
    int rc = pcre2_match(re->code, (PCRE2_SPTR)text, len, from, options, re->data, re->context);
    if (rc >= 0 || rc == PCRE2_ERROR_NOMATCH) {
        if (from == 0) {
            re->checked = text;
            re->checked_len = len;
        }
        if (rc < 0) return EAST_REGEX_NONE;
        const PCRE2_SIZE *caught = pcre2_get_ovector_pointer(re->data);
        *start = caught[0];
        *end = caught[1];
        return EAST_REGEX_FOUND;
    }
    PCRE2_UCHAR why[256];
    if (pcre2_get_error_message(rc, why, sizeof why) < 0) why[0] = 0;
    char *msg = east_strfmt("Regular expression match failed: %s", (const char *)why);
    east_builtin_error(msg ? msg : "Regular expression match failed");
    east_free(msg);
    return EAST_REGEX_FAILED;
}

bool east_regex_group(const EastRegex *re, size_t group, size_t *start, size_t *end)
{
    const PCRE2_SIZE *caught = pcre2_get_ovector_pointer(re->data);
    size_t top = pcre2_get_ovector_count(re->data);
    for (size_t i = 0; i < re->copy_count; i++) {
        const Copy *c = &re->copies[i];
        if (c->group != group || !copy_is_fresh(c, caught, top)) continue;
        *start = caught[2 * (size_t)c->number];
        *end = caught[2 * (size_t)c->number + 1];
        return true;
    }
    return false;
}

bool east_regex_named(const EastRegex *re, const char *name, size_t len, size_t *start, size_t *end)
{
    for (const Name *n = re->names; n; n = n->next)
        if (same_name(n, name, len) && east_regex_group(re, n->group, start, end)) return true;
    return false;
}

size_t east_regex_group_count(const EastRegex *re)
{
    return re->group_count;
}

bool east_regex_has_names(const EastRegex *re)
{
    return re->names != NULL;
}

/* ================================================================== */
/*  Making one                                                         */
/* ================================================================== */

/* The names of a pattern: each reference to one there is, and a name given
 * twice only where but one of the two can match, as ES2025 has it. */
static bool names_hold(Reader *r, const Node *n)
{
    if (n->kind == NODE_REF && n->name) {
        const Name *name = r->re->names;
        while (name && !same_name(name, n->name->text, n->name->len))
            name = name->next;
        if (!name) return fail(r, "Invalid named capture referenced") != NULL;
    }
    for (const Node *c = n->child; c; c = c->next)
        if (!names_hold(r, c)) return false;
    if (n->parent) return true;
    for (const Name *a = r->re->names; a; a = a->next)
        for (const Name *b = a->next; b; b = b->next)
            if (same_name(a, b->text, b->len) && common_parent(a->node, b->node)->kind != NODE_ALT)
                return fail(r, "Duplicate capture group name") != NULL;
    return true;
}

/* The pattern of `w` given to PCRE2; false when it will not have it, the
 * reason in `why`. */
static bool compile(Writer *w, bool icase, bool any_icase, PCRE2_UCHAR *why, size_t why_size)
{
    EastRegex *re = w->re;
    uint32_t options = PCRE2_UTF | PCRE2_DOTALL | PCRE2_MATCH_UNSET_BACKREF;
    pcre2_compile_context *context = pcre2_compile_context_create(re->memory);
    if (!context) return false;
    if (icase) options |= PCRE2_CASELESS;
    if (any_icase && !w->unicode)
        pcre2_set_compile_extra_options(context, PCRE2_EXTRA_CASELESS_RESTRICT);
    if (w->callouts) options |= PCRE2_NO_AUTO_POSSESS;
    int error = 0;
    PCRE2_SIZE offset;
    re->code = pcre2_compile((PCRE2_SPTR)(w->out.data ? w->out.data : ""), w->out.len, options,
                             &error, &offset, context);
    pcre2_compile_context_free(context);
    if (!re->code) {
        pcre2_get_error_message(error, why, why_size);
        return false;
    }
    if (w->callouts) {
        re->context = pcre2_match_context_create(re->memory);
        if (re->context) pcre2_set_callout(re->context, on_callout, re);
    }
    return re->context || !w->callouts;
}

/* Reads the flags into *seen, a bit for each of FLAGS; false, the reason posted,
 * for one JavaScript has not, or has here already. */
static const char FLAGS[] = "dgimsuy";

static bool read_flags(const char *flags, size_t len, unsigned *seen)
{
    *seen = 0;
    for (size_t i = 0; i < len; i++) {
        const char *flag = flags[i] ? strchr(FLAGS, flags[i]) : NULL;
        unsigned bit = flag ? 1u << (flag - FLAGS) : 0;
        if (bit && !(*seen & bit)) {
            *seen |= bit;
            continue;
        }
        if (flags[i] == 'v') {
            east_builtin_error("Invalid regular expression: east-c has no `v` flag");
            return false;
        }
        char *shown = east_error_message(flags, len);
        char *msg =
            shown ? east_strfmt("Invalid flags supplied to RegExp constructor '%s'", shown) : NULL;
        east_builtin_error(msg ? msg : OUT_OF_MEMORY);
        east_free(msg);
        free(shown);
        return false;
    }
    return true;
}

static bool has_flag(unsigned seen, char flag)
{
    return (seen & 1u << (strchr(FLAGS, flag) - FLAGS)) != 0;
}

/* Makes the pattern in `re`, which holds none; false, the reason posted. */
static bool regex_make(EastRegex *re, const char *pattern, size_t len, const char *flags,
                       size_t flags_len, bool groups)
{
    unsigned seen;
    if (!read_flags(flags, flags_len, &seen)) return false;
    uint64_t block[512]; /* the tree of all but a long pattern */
    Arena tree = {(unsigned char *)block, 0, sizeof block, NULL};
    Reader r = {.re = re,
                .tree = &tree,
                .src = pattern,
                .len = len,
                .unicode = has_flag(seen, 'u'),
                .icase = has_flag(seen, 'i'),
                .any_icase = has_flag(seen, 'i'),
                .multiline = has_flag(seen, 'm'),
                .dotall = has_flag(seen, 's')};
    bool icase = r.icase;
    if (has_flag(seen, 'y')) re->options |= PCRE2_ANCHORED;
    count_groups(&r);
    re->group_count = r.group_total;
    Node *root = read_alternatives(&r);
    if (root && r.pos < r.len) fail(&r, "Unmatched ')'");
    bool keep = groups || r.has_refs;
    if (!r.error && names_hold(&r, root) && keep) groups_can_be_kept(&r, root, root);

    const char *why = r.error;
    PCRE2_UCHAR refusal[256] = "out of memory";
    if (!why) {
        Writer w = {
            .re = re, .tree = &tree, .root = root, .ok = true, .unicode = r.unicode, .keep = keep};
        put_node(&w, root);
        re->memory = pcre2_general_context_create(pcre2_alloc, pcre2_release, re);
        if (w.error)
            why = w.error;
        else if (!w.ok || !re->memory || !compile(&w, icase, r.any_icase, refusal, sizeof refusal))
            why = (const char *)refusal;
        text_buf_free(&w.out);
    }
    arena_drop_chunks(&tree);
    if (!why) return true;
    char *shown = east_error_message(pattern, len);
    char *msg = shown ? east_strfmt("Invalid regular expression: /%s/%.*s: %s", shown,
                                    (int)flags_len, flags, why)
                      : NULL;
    east_builtin_error(msg ? msg : OUT_OF_MEMORY);
    east_free(msg);
    free(shown);
    return false;
}

/* Whether `re` keeps this very pattern. */
static bool regex_is(const EastRegex *re, const char *pattern, size_t len, const char *flags,
                     size_t flags_len, bool groups)
{
    return re->key && !re->busy && re->pattern_len == len && re->flags_len == flags_len &&
           re->groups == groups && memcmp(re->key, pattern, len) == 0 &&
           memcmp(re->key + len, flags, flags_len) == 0;
}

EastRegex *east_regex_take(const char *pattern, size_t len, const char *flags, size_t flags_len,
                           bool groups)
{
    EastRegex *re = NULL;
    for (int i = 0; i < REGEX_KEPT && !re; i++)
        if (regex_is(&s_kept[i], pattern, len, flags, flags_len, groups)) re = &s_kept[i];
    if (!re) {
        for (int i = 0; i < REGEX_KEPT && (!re || re->busy); i++)
            re = &s_kept[s_next++ % REGEX_KEPT];
        if (re->busy) {
            east_builtin_error("too many regular expressions at once");
            return NULL;
        }
        regex_clear(re);
        char *key = arena_alloc(&re->arena, len + flags_len + 1);
        if (!key) {
            east_builtin_error(OUT_OF_MEMORY);
            return NULL;
        }
        memcpy(key, pattern, len);
        memcpy(key + len, flags, flags_len);
        if (!regex_make(re, pattern, len, flags, flags_len, groups)) {
            regex_clear(re);
            return NULL;
        }
        re->key = key;
        re->pattern_len = len;
        re->flags_len = flags_len;
        re->groups = groups;
    }
    re->data = pcre2_match_data_create_from_pattern(re->code, NULL);
    if (!re->data) {
        east_builtin_error(OUT_OF_MEMORY);
        return NULL;
    }
    re->busy = true;
    return re;
}

void east_regex_give_back(EastRegex *re)
{
    if (!re) return;
    pcre2_match_data_free(re->data);
    re->data = NULL;
    re->checked = NULL;
    re->busy = false;
    /* What it has of the heap would be lost with the thread */
    if (re->arena.chunks || re->outside > 0) regex_clear(re);
}
