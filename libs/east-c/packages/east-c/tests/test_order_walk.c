/*
 * Gate: a walk of a Set or a Dict in order costs what it reads.
 *
 * A Set or Dict past EAST_SMALL_COLLECTION_MAX is a tree, with its elements in
 * order collected into flat arrays for whoever reads it by position. Every
 * change marked those stale, and every loop collected them whole before its
 * first step: a program that inserts, loops and leaves the loop at once was
 * quadratic, and so was a loop over a Dict that updates the entries it visits,
 * which collected them again at every step. Asserted here, on the
 * representation, so it is the same on every machine:
 *
 *   1. a walk gives every entry, in order, once, of a collection of any size,
 *      its caches stale or not;
 *   2. a walk over a changed collection that stops early leaves its caches
 *      uncollected, and one that goes on collects them once;
 *   3. an entry replaced while the Dict is walked is replaced in the caches,
 *      which stay in step with the tree, and what it replaced is let go of;
 *   4. an entry replaced while the walk still reads the tree is read as it
 *      stands at its step, the key the walk came from among them.
 */
#include <east/values.h>

#include <stdint.h>
#include <stdio.h>
#include <string.h>

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

/* The numbers 0 to n - 1 in an order that is not theirs: 7919 is prime, and
 * shares no factor with any n used here. */
static int64_t mixed(int64_t i, int64_t n)
{
    return (i * 7919) % n;
}

/* A Set of 0 to n - 1, or a Dict of each to ten times itself. */
static EastValue *collection(bool dict, int64_t n)
{
    EastType *it = &east_integer_type;
    EastValue *c = dict ? east_dict_new(it, it) : east_set_new(it);
    for (int64_t i = 0; i < n; i++) {
        EastValue *key = east_integer(mixed(i, n));
        EastValue *val = east_integer(10 * mixed(i, n));
        if (dict)
            east_dict_set(c, key, val);
        else
            east_set_insert(c, key);
        east_value_release(key);
        east_value_release(val);
    }
    return c;
}

static bool stale(const EastValue *c)
{
    return c->kind == EAST_VAL_DICT ? c->data.dict.dirty : c->data.set.dirty;
}

static void replace(EastValue *dict, int64_t key, int64_t val)
{
    EastValue *k = east_integer(key);
    EastValue *v = east_integer(val);
    east_dict_set(dict, k, v);
    east_value_release(k);
    east_value_release(v);
}

/* ---- 1 ------------------------------------------------------------------ */

static void walk_whole(EastValue *c, bool dict, int64_t n, const char *how)
{
    EastOrderWalk walk = {.of = c};
    EastValue *key, *val;
    int64_t at = 0;
    while (east_order_walk_next(&walk, &key, &val)) {
        bool right = key->data.integer == at && (dict ? val && val->data.integer == 10 * at : !val);
        CHECK(right, "%s of %lld, %s: step %lld gives %lld", dict ? "a Dict" : "a Set",
              (long long)n, how, (long long)at, (long long)key->data.integer);
        if (!right) break;
        at++;
    }
    CHECK(!east_order_walk_next(&walk, &key, NULL), "a walk that has ended has no next step");
    east_order_walk_end(&walk);
    CHECK(at == n, "%s of %lld, %s: %lld steps", dict ? "a Dict" : "a Set", (long long)n, how,
          (long long)at);
}

static void test_whole_walks(void)
{
    static const int64_t sizes[] = {0, 1, 2, 255, 256, 257, 300, 4096, 10000};
    for (size_t i = 0; i < sizeof sizes / sizeof sizes[0]; i++) {
        for (int dict = 0; dict < 2; dict++) {
            int64_t n = sizes[i];
            EastValue *c = collection(dict, n);
            CHECK(stale(c) == (n > EAST_SMALL_COLLECTION_MAX), "only a tree's caches go stale");
            walk_whole(c, dict, n, "changed");
            CHECK(!stale(c), "a whole walk collects the caches");
            walk_whole(c, dict, n, "collected");
            east_value_release(c);
        }
    }
}

/* ---- 2 ------------------------------------------------------------------ */

static void test_early_ends(void)
{
    enum { N = 10000 };
    for (int dict = 0; dict < 2; dict++) {
        EastValue *c = collection(dict, N);
        const size_t cap = dict ? c->data.dict.cap : c->data.set.cap;
        for (int steps = 1; steps <= 100; steps += 33) {
            EastOrderWalk walk = {.of = c};
            EastValue *key;
            for (int i = 0; i < steps; i++)
                CHECK(east_order_walk_next(&walk, &key, NULL) && key->data.integer == i, "step %d",
                      i);
            east_order_walk_end(&walk);
            CHECK(stale(c), "%d steps of %d collect nothing", steps, N);
        }
        CHECK((dict ? c->data.dict.cap : c->data.set.cap) == cap, "nor make room to");

        EastOrderWalk walk = {.of = c};
        EastValue *key;
        for (int i = 0; i < N / 2; i++)
            CHECK(east_order_walk_next(&walk, &key, NULL) && key->data.integer == i, "step %d", i);
        CHECK(!stale(c), "half of it does");
        east_order_walk_end(&walk);
        east_value_release(c);
    }
}

/* ---- 3 ------------------------------------------------------------------ */

static void test_replaced_in_the_caches(void)
{
    enum { N = 3000 };
    EastValue *d = collection(true, N);
    CHECK(east_dict_sync(d), "the caches are had");

    EastValue *watched = east_integer(-1);
    EastValue *key = east_integer(N - 1);
    east_value_iter_lock(d);
    east_dict_set(d, key, watched);
    CHECK(watched->ref_count == 2, "the dict holds what it is given once (%d)", watched->ref_count);
    CHECK(east_dict_key_at(d, N - 1) == key && east_dict_val_at(d, N - 1) == watched,
          "the caches hold the entry the tree does");

    EastOrderWalk walk = {.of = d};
    EastValue *k, *v;
    int64_t at = 0;
    while (east_order_walk_next(&walk, &k, &v)) {
        int64_t want = at == N - 1 ? -2 : at >= 5 ? 7 * at : 10 * at;
        CHECK(k->data.integer == at && v->data.integer == want, "step %lld reads %lld, not %lld",
              (long long)at, (long long)v->data.integer, (long long)want);
        replace(d, at, 0);
        if (at + 5 < N) replace(d, at + 5, at + 5 == N - 1 ? -2 : 7 * (at + 5));
        CHECK(!stale(d), "step %lld leaves the caches in step", (long long)at);
        at++;
        if (failures > 5) break;
    }
    east_order_walk_end(&walk);
    east_value_iter_unlock(d);
    CHECK(at == N, "every entry is visited (%lld)", (long long)at);
    CHECK(watched->ref_count == 1, "what was replaced is let go of (%d)", watched->ref_count);
    CHECK(key->ref_count == 1, "its key too (%d)", key->ref_count);
    for (size_t i = 0; i < N; i++) {
        EastValue *in_tree = NULL;
        EastValue *cached = east_dict_val_at(d, i);
        CHECK(east_dict_find(d, east_dict_key_at(d, i), &in_tree) && in_tree == cached &&
                  cached->data.integer == 0,
              "entry %zu is the tree's", i);
    }

    /* A key it does not have, and a change made while no one walks it, are
     * collected at the next read, as ever. */
    replace(d, 5, 1);
    CHECK(stale(d), "a replacement outside a walk leaves the caches stale");
    CHECK(east_dict_sync(d) && east_dict_val_at(d, 5)->data.integer == 1, "until they are read");
    east_value_iter_lock(d);
    replace(d, N, 1);
    east_value_iter_unlock(d);
    CHECK(stale(d) && east_dict_len(d) == N + 1, "a new key makes them stale");
    CHECK(east_dict_val_at(d, N) && east_dict_val_at(d, N)->data.integer == 1, "and is read");

    east_value_release(watched);
    east_value_release(key);
    east_value_release(d);
}

/* ---- 4 ------------------------------------------------------------------ */

static void test_replaced_under_a_search(void)
{
    enum { N = 100000, STEPS = 1000 };
    EastValue *d = collection(true, N);
    east_value_iter_lock(d);
    EastOrderWalk walk = {.of = d};
    EastValue *k, *v;
    for (int64_t at = 0; at < STEPS; at++) {
        if (!east_order_walk_next(&walk, &k, &v)) {
            CHECK(false, "step %lld is there", (long long)at);
            break;
        }
        CHECK(k->data.integer == at && v->data.integer == (at == 0 ? 0 : -at),
              "step %lld reads what the step before put there", (long long)at);
        /* The entry just read, its key with it, and the next. */
        replace(d, at, 1);
        replace(d, at + 1, -(at + 1));
    }
    CHECK(stale(d), "%d steps of %d collect nothing", STEPS, N);
    east_order_walk_end(&walk);
    east_value_iter_unlock(d);
    east_value_release(d);
}

int main(void)
{
    test_whole_walks();
    test_early_ends();
    test_replaced_in_the_caches();
    test_replaced_under_a_search();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("order walk gate: all checks passed\n");
    return 0;
}
