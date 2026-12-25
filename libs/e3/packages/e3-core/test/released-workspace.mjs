/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * The package of the workspace a released e3 leaves, for every later e3 to work
 * as it is and deploy over. `generate-deployed-workspace-fixture.mjs` builds its
 * 1.0.0 and 2.0.0 with the release's SDK; `src/deploy-over-release.spec.ts`
 * builds a 3.0.0 with this build's.
 *
 * 2.0.0 holds one of each thing a package's objects say: a record with a
 * mutation, an index and a migration; a task that reads it; a function that
 * reads an input; and, of a release that has them, a composite record with a
 * source the dataflow feeds, one loaded by hand and one its mutation writes.
 */

/**
 * The package at a version.
 *
 * @param sdk - The `east` to build it with, and the `e3` SDK, as their packages export them
 * @param version - `1.0.0`, whose orders have no status and which holds nothing else but an input; or a later one,
 *   which has it all
 * @returns The package, for the SDK to export
 */
export function ordersPackage({ east, e3 }, version) {
  const { DictType, East, IntegerType, NullType, StringType, StructType, variant } = east;
  // 1.0.0: an order is an item and a quantity
  const OrderV1 = StructType({ item: StringType, qty: IntegerType });
  const OrdersV1 = DictType(StringType, OrderV1);
  const note = e3.input('note', StringType, variant('value', 'as the package gives it'));
  if (version === '1.0.0') {
    return e3.package('orders', version, note, e3.record('orders', OrdersV1, {
      initial: new Map([['o-1', { item: 'bolts', qty: 10n }], ['o-2', { item: 'nuts', qty: 20n }]]),
      mutations: (mutation) => ({
        place: mutation.reduce(East.function([OrdersV1, StringType, OrderV1], OrdersV1, ($, all, id, order) => {
          const next = $.let(all.copy());
          $(next.insertOrUpdate(id, order));
          return next;
        })),
      }),
    }));
  }

  // 2.0.0: and a status, which a migration gives each row
  const Order = StructType({ item: StringType, qty: IntegerType, status: StringType });
  const Orders = DictType(StringType, Order);
  const orders = e3.record('orders', Orders, {
    initial: new Map(),
    indexes: (index) => ({
      by_status: index.key(East.function([StringType, Order], StringType, ($, _id, order) => order.status)),
    }),
    mutations: (mutation) => ({
      approve: mutation.reduce(East.function([Orders, StringType], Orders, ($, all, id) => {
        const next = $.let(all.copy());
        $.if(next.has(id), ($) => {
          const order = $.let(next.get(id));
          $(next.update(id, { item: order.item, qty: order.qty, status: 'approved' }));
        });
        return next;
      })),
    }),
    migrations: (migration) => [
      migration.rows('add_status', East.function([StringType, OrderV1], Order, ($, _id, order) => ({ item: order.item, qty: order.qty, status: 'open' }))),
    ],
  });
  const approved = e3.task('approved', [orders], East.function([Orders], IntegerType, ($, orders) => {
    const total = $.let(0n);
    $.for(orders, ($, order) => {
      $.if(East.equal(order.status, 'approved'), ($) => { $.assign(total, total.add(order.qty)); });
    });
    return total;
  }));
  const price = e3.input('price', IntegerType, variant('value', 3n));
  const worth = e3.function('worth', { inputs: [price], args: [IntegerType], output: IntegerType }, ($, price, qty) => price.multiply(qty));
  if (!('recordComposite' in e3)) return e3.package('orders', version, note, orders, approved, worth);

  const Counts = DictType(StringType, IntegerType);
  const Stock = StructType({ item: StringType, count: IntegerType });
  const counts = e3.input('counts', Counts, variant('value', new Map([['bolts', 5n], ['nuts', 7n]])));
  const stock = e3.recordComposite('stock', Stock, {
    sources: (source) => ({
      fed: source.loadDiff(StringType, counts, ($, delivery, emit) => {
        $.for(delivery, ($, count, item) => { $(emit(item, { item, count })); });
      }),
      loaded: source.load(StringType, Counts, ($, delivery, _current, emit) => {
        $.for(delivery, ($, count, item) => { $(emit.set(item, { item, count })); });
      }),
      own: source.mutations(StringType),
    }),
    indexes: (index) => ({ by_item: index.on(['item']) }),
    mutations: (mutation, { state, edit }) => ({
      count: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, _state, item, count, emit) => {
        $(emit.set(variant('own', item), { item, count }));
      })),
    }),
  });
  return e3.package('orders', version, note, orders, approved, worth, stock);
}
