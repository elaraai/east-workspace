import { IntegerType, OptionType, variant, type ValueTypeOf } from "@elaraai/east";

const MaybeInt = OptionType(IntegerType);
type Maybe = ValueTypeOf<typeof MaybeInt>;

export const a: Maybe = variant("some", 1n);
export const b: Maybe = variant("none", null);
export const c: Maybe[] = [variant("some", 2n), variant("none", null)];
export const d = variant("some", variant("some", 3n));
export const kept = variant("other", 4n);
