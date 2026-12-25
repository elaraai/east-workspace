/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* What llm_common.h makes of a model's text, with no model: a reply split into
 * its reasoning and its answer, and an answer decoded as a type. The python
 * twin of each case is in east-py-llm's tests/test_llm_answers.py. */
#include "llm_common.h"

#include <cstdio>
#include <optional>
#include <string>

namespace
{

int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            failures++;                                                                            \
            std::printf("FAIL %s:%d: ", __FILE__, __LINE__);                                       \
            std::printf(__VA_ARGS__);                                                              \
            std::printf("\n");                                                                     \
        }                                                                                          \
    } while (0)

struct Split {
    const char *raw;
    const char *protocol;
    bool opened;
    std::optional<std::string> reasoning;
    const char *answer;
};

void check_splits()
{
    const Split cases[] = {
        // The answer opened: what stood before it is the reasoning
        {"think<|eom|><|start|>assistant to=user<|message|>yes<|eot|>", "atem", true, "think",
         "yes"},
        // It never did: all of it is reasoning, however the reply ended
        {"still thinking", "atem", true, "still thinking", ""},
        {"done thinking<|eom|>", "atem", true, "done thinking", ""},
        {"stopped<|eot|>", "atem", true, "stopped", ""},
        {"  ", "atem", true, std::nullopt, ""},
        // No reasoning was opened: the reply is the answer
        {"yes<|eot|>", "atem", false, std::nullopt, "yes"},
        {"yes<|im_end|>", "chatml", false, std::nullopt, "yes"},
    };
    for (const Split &c : cases) {
        auto [reasoning, answer] = east_ds::llm::split_atem_output(c.raw, c.protocol, c.opened);
        CHECK(reasoning == c.reasoning, "reasoning of '%s' is '%s'", c.raw,
              reasoning ? reasoning->c_str() : "(none)");
        CHECK(answer == c.answer, "answer of '%s' is '%s'", c.raw, answer.c_str());
    }
    CHECK(east_ds::llm::opens_reasoning("atem", "low"), "atem with an effort opens reasoning");
    CHECK(!east_ds::llm::opens_reasoning("atem", "none"), "atem with none does not");
    CHECK(!east_ds::llm::opens_reasoning("chatml", "low"), "chatml has none to open");
}

void check_decodes()
{
    for (const char *whole : {"true", " true\n"}) {
        auto got = east_ds::llm::decode_east_json_strict(&east_boolean_type, whole);
        CHECK(got.ok && got.value.get(), "'%s' is an answer: %s", whole, got.parse_error.c_str());
    }
    for (const char *more : {"true and then prose", "true false", "true}", "", "tru"}) {
        auto got = east_ds::llm::decode_east_json_strict(&east_boolean_type, more);
        CHECK(!got.ok && !got.value.get(), "'%s' is no answer", more);
        CHECK(!got.parse_error.empty(), "'%s' is refused with no reason", more);
    }
}

} // namespace

int main()
{
    check_splits();
    check_decodes();
    if (failures == 0) std::printf("llm_common: all checks hold\n");
    return failures == 0 ? 0 : 1;
}
