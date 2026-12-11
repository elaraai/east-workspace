/*
 * libFuzzer target: the input bytes are a beast2 blob, decoded by an entry
 * that reads the type from the blob's own header.
 *
 *   FUZZ_MODE 0  east_beast2_decode_auto — a value of any type
 *   FUZZ_MODE 1  east_beast2_decode_ir   — a program: its IR and source map
 */
#include <east/east.h>
#include <east/type_of_type.h>
#include <stddef.h>
#include <stdint.h>

int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size)
{
#if FUZZ_MODE == 0
    EastValue *v = east_beast2_decode_auto(data, size);
    if (v) east_value_release(v);
#else
    EastValue *ir_value = NULL;
    EastSourceMap *sm = NULL;
    IRNode *node = east_beast2_decode_ir(data, size, &ir_value, &sm);
    if (node) ir_node_release(node);
    if (ir_value) east_value_release(ir_value);
    if (sm) east_source_map_release(sm);
#endif
    east_type_registry_clear();
    return 0;
}
