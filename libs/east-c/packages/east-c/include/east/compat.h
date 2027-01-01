/*
 * Cross-platform compatibility shims.
 *
 * east-c is written against POSIX (gmtime_r, timegm, mkdir(path, mode),
 * clock_gettime, setenv, struct tm.tm_gmtoff). MinGW/Windows lacks several of
 * these, so this header provides equivalents under _WIN32 and thin pass-throughs
 * elsewhere. Include it wherever those APIs are used.
 */
#ifndef EAST_COMPAT_H
#define EAST_COMPAT_H

#ifdef _WIN32
/* Use the POSIX CRT names (strdup, etc.) without C4996 deprecation noise.
 * Must precede any CRT header include (this header is force-included first on
 * Windows via /FI from the east-c CMakeLists). */
#ifndef _CRT_NONSTDC_NO_WARNINGS
#define _CRT_NONSTDC_NO_WARNINGS
#endif
#ifndef _CRT_SECURE_NO_WARNINGS
#define _CRT_SECURE_NO_WARNINGS
#endif
#endif

#include <time.h>
#include <stdint.h>

/* printf-style format checking: kept on GCC/Clang, compiled out on MSVC. */
#if defined(__GNUC__) || defined(__clang__)
#define EAST_PRINTF_FMT(fmt_idx, va_idx) __attribute__((format(printf, fmt_idx, va_idx)))
#else
#define EAST_PRINTF_FMT(fmt_idx, va_idx)
#endif

#ifdef _WIN32

#include <windows.h>
#include <bcrypt.h>
#include <direct.h>
#include <stdlib.h>
#include <string.h>
#include <io.h>
#include <psapi.h>
#include <intrin.h> /* _InterlockedExchangeAdd, _umul128 */

/* GNU thread-local storage keyword -> MSVC. */
#define __thread __declspec(thread)

/* GCC/Clang atomic builtins. MinGW and clang have the real, width-generic
 * ones; MSVC has none, so the four the code base uses are mapped to
 * Interlocked operations here, for the widths it uses them on: the 32-bit
 * `int` reference counts (add, sub, load) and the 8-bit flags (load, store —
 * EastType::gc_can_cycle). `long` is 32 bits on Windows, so the `long`
 * Interlocked variants are the 32-bit ones. Each mapping dispatches on the
 * operand's width, and an operand of any other width does not compile
 * (EAST_ATOMIC_WIDTH_ check: a char array of negative size). _Interlocked*
 * are full barriers, so the memory-order argument is ignored.
 * __atomic_{add,sub}_fetch return the NEW value, while _InterlockedExchangeAdd
 * returns the OLD (hence the +/- val). */
#if !defined(__GNUC__) && !defined(__clang__)
#define __ATOMIC_RELAXED 0
#define __ATOMIC_CONSUME 1
#define __ATOMIC_ACQUIRE 2
#define __ATOMIC_RELEASE 3
#define __ATOMIC_ACQ_REL 4
#define __ATOMIC_SEQ_CST 5
/* Compiles to nothing when `ok`; refuses to compile otherwise. */
#define EAST_ATOMIC_WIDTH_(ok) ((void)sizeof(char[(ok) ? 1 : -1]))
#define EAST_ATOMIC_IS_32_(ptr) (sizeof(*(ptr)) == 4)
#define EAST_ATOMIC_IS_8_OR_32_(ptr) (sizeof(*(ptr)) == 1 || sizeof(*(ptr)) == 4)
#define __atomic_add_fetch(ptr, val, mo)                                                           \
    (EAST_ATOMIC_WIDTH_(EAST_ATOMIC_IS_32_(ptr)),                                                  \
     _InterlockedExchangeAdd((volatile long *)(ptr), (long)(val)) + (long)(val))
#define __atomic_sub_fetch(ptr, val, mo)                                                           \
    (EAST_ATOMIC_WIDTH_(EAST_ATOMIC_IS_32_(ptr)),                                                  \
     _InterlockedExchangeAdd((volatile long *)(ptr), -(long)(val)) - (long)(val))
/* The value at `ptr`, read at its own width: an 8-bit operand zero-extended,
 * a 32-bit one whole. */
#define __atomic_load_n(ptr, mo)                                                                   \
    (EAST_ATOMIC_WIDTH_(EAST_ATOMIC_IS_8_OR_32_(ptr)),                                             \
     sizeof(*(ptr)) == 1 ? (long)(unsigned char)_InterlockedOr8((volatile char *)(ptr), 0)         \
                         : _InterlockedOr((volatile long *)(ptr), 0))
#define __atomic_store_n(ptr, val, mo)                                                             \
    (EAST_ATOMIC_WIDTH_(EAST_ATOMIC_IS_8_OR_32_(ptr)),                                             \
     sizeof(*(ptr)) == 1 ? (void)_InterlockedExchange8((volatile char *)(ptr), (char)(val))        \
                         : (void)_InterlockedExchange((volatile long *)(ptr), (long)(val)))
#endif

/* Reentrant time conversions. MinGW does not declare gmtime_r/localtime_r;
 * gmtime/localtime use a static buffer (fine for east-c's single-threaded CLI
 * use), so copy out into the caller's struct. */
static inline struct tm *east_gmtime_r(const time_t *t, struct tm *out)
{
    struct tm *p = gmtime(t);
    if (!p) return NULL;
    *out = *p;
    return out;
}
static inline struct tm *east_localtime_r(const time_t *t, struct tm *out)
{
    struct tm *p = localtime(t);
    if (!p) return NULL;
    *out = *p;
    return out;
}
#define gmtime_r(t, out) east_gmtime_r((t), (out))
#define localtime_r(t, out) east_localtime_r((t), (out))

/* timegm -> MSVCRT _mkgmtime */
#define timegm _mkgmtime

/* setenv/unsetenv via _putenv_s */
static inline int east_setenv(const char *name, const char *value, int overwrite)
{
    (void)overwrite;
    return _putenv_s(name, value);
}
static inline int east_unsetenv(const char *name)
{
    return _putenv_s(name, "");
}
#define setenv(n, v, o) east_setenv((n), (v), (o))
#define unsetenv(n) east_unsetenv((n))

/* mkdir: POSIX 2-arg -> Windows 1-arg */
#define east_mkdir(path) _mkdir(path)

/* mkdtemp: fill the trailing XXXXXX with a unique name, then create the dir.
 * (Caller's template must be writable, ending in "XXXXXX".) */
static inline char *east_mkdtemp(char *tmpl)
{
    if (_mktemp_s(tmpl, strlen(tmpl) + 1) != 0) return NULL;
    if (_mkdir(tmpl) != 0) return NULL;
    return tmpl;
}
#define mkdtemp(tmpl) east_mkdtemp(tmpl)

/* Wall-clock milliseconds since the Unix epoch (replaces clock_gettime). */
static inline int64_t east_realtime_millis(void)
{
    FILETIME ft;
    GetSystemTimePreciseAsFileTime(&ft);
    uint64_t ticks = ((uint64_t)ft.dwHighDateTime << 32) | ft.dwLowDateTime;
    /* FILETIME is 100ns ticks since 1601-01-01; shift to the 1970 epoch. */
    ticks -= 11644473600ULL * 10000000ULL;
    return (int64_t)(ticks / 10000ULL);
}

/* Peak resident set size in KB (replaces getrusage RUSAGE_SELF ru_maxrss). */
static inline long east_peak_rss_kb(void)
{
    PROCESS_MEMORY_COUNTERS pmc;
    if (GetProcessMemoryInfo(GetCurrentProcess(), &pmc, sizeof(pmc)))
        return (long)(pmc.PeakWorkingSetSize / 1024);
    return 0;
}

/* A fault on Windows otherwise blocks on the Windows Error Reporting dialog,
 * which hangs headless CI indefinitely. Suppress the dialogs so a crash
 * terminates the process immediately (non-zero exit) and failures surface fast.
 * (_set_abort_behavior would also help but isn't in MinGW's msvcrt import lib.) */
static inline void east_init_crash_handling(void)
{
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
}

/* Cryptographically-strong random bytes. Windows has no /dev/urandom, so use
 * the system RNG. BCryptGenRandom takes a 32-bit count, so a request past it
 * is filled a chunk at a time: every byte is filled, or the call fails.
 * Returns 0 on success, -1 on failure. */
static inline int east_random_bytes(void *buf, size_t len)
{
    PUCHAR at = (PUCHAR)buf;
    while (len > 0) {
        ULONG chunk = len > (size_t)0x40000000u ? (ULONG)0x40000000u : (ULONG)len;
        if (!BCRYPT_SUCCESS(BCryptGenRandom(NULL, at, chunk, BCRYPT_USE_SYSTEM_PREFERRED_RNG)))
            return -1;
        at += chunk;
        len -= chunk;
    }
    return 0;
}

/* ================================================================== */
/*  POSIX shims for east-c-std + CLI. MinGW backfilled these; MSVC does */
/*  not. This header is force-included into every east-c/std/cli TU on  */
/*  Windows (see /FI in the east-c CMakeLists), so the mappings apply    */
/*  runtime-wide. A path is in the process's code page, here as in every */
/*  fopen(): UTF-8 in the CLI, whose manifest says so                   */
/*  (east-c-cli/src/windows.manifest), and otherwise the host program's. */
/* ================================================================== */

#include <stdio.h>
#include <sys/types.h>
#include <sys/stat.h>

/* <limits.h> on MSVC has no PATH_MAX. */
#ifndef PATH_MAX
#define PATH_MAX MAX_PATH
#endif

/* MSVC <sys/stat.h> provides struct stat / stat() but not the S_IS* macros. */
#ifndef S_ISREG
#define S_ISREG(m) (((m) & _S_IFMT) == _S_IFREG)
#endif
#ifndef S_ISDIR
#define S_ISDIR(m) (((m) & _S_IFMT) == _S_IFDIR)
#endif

/* POSIX names -> MSVCRT equivalents (declared in <io.h>/<direct.h> included
 * above, so these macros must follow those includes). */
#define unlink(p) _unlink(p)
#define rmdir(p) _rmdir(p)
#define getcwd(b, n) _getcwd((b), (int)(n))

/* ssize_t -> Win32 SSIZE_T (BaseTsd.h, via <windows.h>). */
#ifndef _SSIZE_T_DEFINED
#define _SSIZE_T_DEFINED
typedef SSIZE_T ssize_t;
#endif

/* usleep -> Sleep (millisecond granularity is sufficient for time.sleep). */
typedef unsigned long useconds_t;
static inline int east_usleep(useconds_t usec)
{
    Sleep((DWORD)(usec / 1000));
    return 0;
}
#define usleep(us) east_usleep((useconds_t)(us))

/* clock_gettime: MSVC's <time.h> declares struct timespec (C11) but not
 * clock_gettime / CLOCK_*. MONOTONIC -> QueryPerformanceCounter,
 * REALTIME -> GetSystemTimePreciseAsFileTime. */
#ifndef CLOCK_REALTIME
#define CLOCK_REALTIME 0
#endif
#ifndef CLOCK_MONOTONIC
#define CLOCK_MONOTONIC 1
#endif
static inline int east_clock_gettime(int clk, struct timespec *ts)
{
    if (clk == CLOCK_MONOTONIC) {
        LARGE_INTEGER freq, ctr;
        QueryPerformanceFrequency(&freq);
        QueryPerformanceCounter(&ctr);
        ts->tv_sec = (time_t)(ctr.QuadPart / freq.QuadPart);
        ts->tv_nsec = (long)(((ctr.QuadPart % freq.QuadPart) * 1000000000LL) / freq.QuadPart);
    } else {
        FILETIME ft;
        GetSystemTimePreciseAsFileTime(&ft);
        uint64_t t = ((uint64_t)ft.dwHighDateTime << 32) | ft.dwLowDateTime;
        t -= 11644473600ULL * 10000000ULL; /* 100ns ticks: 1601 -> 1970 epoch */
        ts->tv_sec = (time_t)(t / 10000000ULL);
        ts->tv_nsec = (long)((t % 10000000ULL) * 100);
    }
    return 0;
}
#define clock_gettime(clk, ts) east_clock_gettime((clk), (ts))

/* dirent shim over FindFirstFileA/FindNextFileA. Callers only read d_name. */
struct dirent {
    char d_name[MAX_PATH];
};
typedef struct east_DIR {
    HANDLE handle;
    WIN32_FIND_DATAA find;
    int first;
    struct dirent entry;
} east_DIR;
#define DIR east_DIR
static inline east_DIR *opendir(const char *path)
{
    east_DIR *d = (east_DIR *)calloc(1, sizeof(east_DIR));
    if (!d) return NULL;
    size_t plen = strlen(path);
    int has_sep = (plen > 0 && (path[plen - 1] == '/' || path[plen - 1] == '\\'));
    char *pattern = (char *)malloc(plen + 3);
    if (!pattern) {
        free(d);
        return NULL;
    }
    snprintf(pattern, plen + 3, "%s%s*", path, has_sep ? "" : "\\");
    d->handle = FindFirstFileA(pattern, &d->find);
    free(pattern);
    if (d->handle == INVALID_HANDLE_VALUE) {
        free(d);
        return NULL;
    }
    d->first = 1;
    return d;
}
static inline struct dirent *readdir(east_DIR *d)
{
    if (!d) return NULL;
    if (!d->first && !FindNextFileA(d->handle, &d->find)) return NULL;
    d->first = 0;
    snprintf(d->entry.d_name, sizeof(d->entry.d_name), "%s", d->find.cFileName);
    return &d->entry;
}
static inline int closedir(east_DIR *d)
{
    if (!d) return -1;
    if (d->handle != INVALID_HANDLE_VALUE) FindClose(d->handle);
    free(d);
    return 0;
}

#else /* !_WIN32 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <sys/stat.h>
#include <sys/resource.h>
#define east_mkdir(path) mkdir((path), 0755)

static inline int64_t east_realtime_millis(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    return (int64_t)ts.tv_sec * 1000 + (int64_t)ts.tv_nsec / 1000000;
}

/* Peak resident set size in KB of THIS process. On Linux ru_maxrss inherits
 * the parent's peak across fork + exec — a runner spawned from a large host
 * (an orchestrator) would report the host's peak, not its own — so the
 * mm-level high-water mark in /proc/self/status, which exec resets, is the
 * source there; ru_maxrss elsewhere. */
static inline long east_peak_rss_kb(void)
{
    FILE *status = fopen("/proc/self/status", "r");
    if (status) {
        char line[256];
        long hwm = -1;
        while (fgets(line, sizeof line, status)) {
            if (strncmp(line, "VmHWM:", 6) == 0) {
                hwm = strtol(line + 6, NULL, 10);
                break;
            }
        }
        fclose(status);
        if (hwm >= 0) return hwm;
    }
    struct rusage usage;
    getrusage(RUSAGE_SELF, &usage);
#ifdef __APPLE__
    return usage.ru_maxrss / 1024; /* Darwin reports bytes, not KB */
#else
    return usage.ru_maxrss;
#endif
}

static inline void east_init_crash_handling(void) {}

/* Cryptographically-strong random bytes from /dev/urandom. Returns 0 on
 * success, -1 on failure. */
static inline int east_random_bytes(void *buf, size_t len)
{
    FILE *f = fopen("/dev/urandom", "rb");
    if (!f) return -1;
    size_t n = fread(buf, 1, len, f);
    fclose(f);
    return (n == len) ? 0 : -1;
}

#endif /* _WIN32 */

/* ================================================================== */
/*  Threads — the minimum the beast2 frame pool needs (issue #763).     */
/*                                                                     */
/*  East VALUES never cross threads (the runtime's collector is per     */
/*  thread); only plain bytes do. So this is deliberately a byte-worker */
/*  shim — start/join/detach, one mutex, condition variables, a CPU     */
/*  count — not a general concurrency layer. POSIX threads everywhere   */
/*  but Windows, where the Win32 primitives map one to one.             */
/* ================================================================== */

#include <stdbool.h>

#ifdef _WIN32

typedef HANDLE EastThread;
typedef CRITICAL_SECTION EastMutex;
typedef CONDITION_VARIABLE EastCond;
/* A thread entry point: `EAST_THREAD_ENTRY name(void *arg)` returning
 * EAST_THREAD_DONE. The calling convention differs per platform. */
#define EAST_THREAD_ENTRY DWORD WINAPI
#define EAST_THREAD_DONE 0
typedef DWORD(WINAPI *EastThreadFn)(void *);

static inline bool east_thread_start(EastThread *t, EastThreadFn fn, void *arg)
{
    *t = CreateThread(NULL, 0, (LPTHREAD_START_ROUTINE)fn, arg, 0, NULL);
    return *t != NULL;
}
static inline void east_thread_join(EastThread t)
{
    WaitForSingleObject(t, INFINITE);
    CloseHandle(t);
}
/* Lets a started thread run on unjoined: the handle is closed, the thread
 * keeps running until it returns or the process ends. */
static inline void east_thread_detach(EastThread t)
{
    CloseHandle(t);
}
static inline void east_mutex_init(EastMutex *m)
{
    InitializeCriticalSection(m);
}
static inline void east_mutex_destroy(EastMutex *m)
{
    DeleteCriticalSection(m);
}
static inline void east_mutex_lock(EastMutex *m)
{
    EnterCriticalSection(m);
}
static inline void east_mutex_unlock(EastMutex *m)
{
    LeaveCriticalSection(m);
}
static inline void east_cond_init(EastCond *c)
{
    InitializeConditionVariable(c);
}
static inline void east_cond_destroy(EastCond *c)
{
    (void)c; /* Win32 condition variables need no teardown */
}
static inline void east_cond_wait(EastCond *c, EastMutex *m)
{
    SleepConditionVariableCS(c, m, INFINITE);
}
static inline void east_cond_signal(EastCond *c)
{
    WakeConditionVariable(c);
}
static inline void east_cond_broadcast(EastCond *c)
{
    WakeAllConditionVariable(c);
}

#else /* !_WIN32 */

#include <pthread.h>
#include <unistd.h>

typedef pthread_t EastThread;
typedef pthread_mutex_t EastMutex;
typedef pthread_cond_t EastCond;
#define EAST_THREAD_ENTRY void *
#define EAST_THREAD_DONE NULL
typedef void *(*EastThreadFn)(void *);

static inline bool east_thread_start(EastThread *t, EastThreadFn fn, void *arg)
{
    return pthread_create(t, NULL, fn, arg) == 0;
}
static inline void east_thread_join(EastThread t)
{
    pthread_join(t, NULL);
}
/* Lets a started thread run on unjoined: its resources are released when it
 * returns, and it keeps running until then or until the process ends. */
static inline void east_thread_detach(EastThread t)
{
    pthread_detach(t);
}
static inline void east_mutex_init(EastMutex *m)
{
    pthread_mutex_init(m, NULL);
}
static inline void east_mutex_destroy(EastMutex *m)
{
    pthread_mutex_destroy(m);
}
static inline void east_mutex_lock(EastMutex *m)
{
    pthread_mutex_lock(m);
}
static inline void east_mutex_unlock(EastMutex *m)
{
    pthread_mutex_unlock(m);
}
static inline void east_cond_init(EastCond *c)
{
    pthread_cond_init(c, NULL);
}
static inline void east_cond_destroy(EastCond *c)
{
    pthread_cond_destroy(c);
}
static inline void east_cond_wait(EastCond *c, EastMutex *m)
{
    pthread_cond_wait(c, m);
}
static inline void east_cond_signal(EastCond *c)
{
    pthread_cond_signal(c);
}
static inline void east_cond_broadcast(EastCond *c)
{
    pthread_cond_broadcast(c);
}

#endif /* _WIN32 */

/* The pointer at `at`, where `made` is put if there is none yet: of threads
 * that each made one, one is kept, and each is told which. A NULL `made` only
 * reads. What the pointer leads to is seen whole. */
static inline void *east_publish(void **at, void *made)
{
#if defined(__GNUC__) || defined(__clang__)
    void *there = __atomic_load_n(at, __ATOMIC_ACQUIRE);
    if (there || !made) return there;
    return __atomic_compare_exchange_n(at, &there, made, false, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE)
               ? made
               : there;
#else
    void *there = _InterlockedCompareExchangePointer(at, made, NULL);
    return there ? there : made;
#endif
}

/* How many CPUs this process may use, at least 1 — the count Node's
 * os.availableParallelism() reports, so east-c and the TypeScript runtime size
 * their worker pools alike: the scheduler affinity mask, capped on Linux by the
 * cgroup v2 CPU quota (src/cpu_count.c has the rules), and by the thread grant
 * east_set_thread_limit sets. */
int east_cpu_count(void);

/* Caps east_cpu_count() at `threads` — a runner's grant for the unit it runs —
 * so no pool the library starts from then on is wider than the grant, and a
 * grant of one starts none. 0 lifts the cap. */
void east_set_thread_limit(int threads);

/* This process's resident memory now, in KB (src/resident.c): the resident
 * pages on Linux, the task's resident size on macOS, the working set on
 * Windows; 0 where the platform does not say. What a whole decode added is
 * the difference across it. */
long east_resident_kb(void);

/* Opens the file at `path` for writing as fopen(path, mode) does — `mode` is
 * "w" or "a", with or without "b": truncated or appended to, and created when
 * it is not there — and on POSIX creates a new file with mode 0644, read and
 * write for its owner and read for everyone else, before the process's umask,
 * where fopen would create it with 0666 (src/file_create.c). A file already
 * there keeps its mode. On Windows it is fopen, which has no such modes. NULL
 * with errno set as fopen sets it, EINVAL for any other mode, and no
 * descriptor left open. Every file east-c creates is opened through it. */
FILE *east_fopen_write(const char *path, const char *mode);

/* Opens the file at `path` for reading, as fopen(path, "rb") does; NULL with
 * errno set as fopen sets it (src/file_create.c). It is for a file another
 * process places while this one runs. A host renames a segment into place
 * whole, and on Windows the rename still holds the file, with delete access,
 * for a moment after its new name can be seen: fopen, which shares no file with
 * such a holder, is refused with EACCES. This shares the file with every
 * holder, as POSIX always does. */
FILE *east_fopen_read(const char *path);

/* Run the program entry point. East evaluation can recurse deeply, so the
 * binary is linked with a large stack reserve (see -Wl,--stack in the east-c
 * CMakeLists); this simply invokes fn on that stack. A worker-thread variant
 * for runtime stack sizing was dropped: Windows did not honor the thread stack
 * reservation reliably, and the link-time reserve is the dependable mechanism. */
static inline int east_run_on_large_stack(int (*fn)(void *), void *arg)
{
    return fn(arg);
}

#endif /* EAST_COMPAT_H */
