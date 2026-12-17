import { Aggregate, MongooseQueryMiddleware, Query, Schema } from 'mongoose';

/**
 * Defense in depth for ARCHITECTURE §6: every query on an owned collection must
 * filter by the owner path (`userId` or `meta.userId`). Queries that legitimately
 * work across users (redirect lookup by code, click worker, nightly rollup, admin)
 * must opt out explicitly with `systemScope(...)`, which makes them easy to find in review.
 */
export const OWNER_SCOPE_OPTION = 'ownerScope';
export const SYSTEM_SCOPE = 'system';

export class MissingOwnerScopeError extends Error {
  constructor(model: string, op: string) {
    super(`${model}.${op}() without owner filter. Use OwnedRepository or systemScope().`);
    this.name = 'MissingOwnerScopeError';
  }
}

const QUERY_OPS = [
  'find',
  'findOne',
  'countDocuments',
  'distinct',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
] as const;

function hasOwner(filter: Record<string, unknown> | undefined, ownerPath: string): boolean {
  if (!filter) return false;
  const v = filter[ownerPath];
  return (
    v !== undefined && v !== null && !(typeof v === 'object' && !('_bsontype' in (v as object)))
  );
}

export function ownerScopePlugin(schema: Schema, opts: { ownerPath: string }): void {
  const { ownerPath } = opts;

  schema.pre(
    QUERY_OPS as unknown as MongooseQueryMiddleware[],
    function (this: Query<unknown, unknown>) {
      const options = this.getOptions() as Record<string, unknown>;
      if (options[OWNER_SCOPE_OPTION] === SYSTEM_SCOPE) return;
      if (!hasOwner(this.getFilter() as Record<string, unknown>, ownerPath)) {
        const op = (this as unknown as { op?: string }).op ?? 'query';
        throw new MissingOwnerScopeError(this.model.modelName, op);
      }
    },
  );

  schema.pre('aggregate', function (this: Aggregate<unknown>) {
    if ((this.options as Record<string, unknown>)[OWNER_SCOPE_OPTION] === SYSTEM_SCOPE) return;
    const first = this.pipeline()[0] as { $match?: Record<string, unknown> } | undefined;
    if (!first?.$match || !hasOwner(first.$match, ownerPath)) {
      throw new MissingOwnerScopeError(this.model()?.modelName ?? 'unknown', 'aggregate');
    }
  });
}

type ScopedOp = { setOptions?: (o: Record<string, unknown>) => unknown };

/** Explicitly allow a cross-user query/aggregate. Only for redirect, workers, jobs and admin code. */
export function systemScope<Q extends object>(q: Q): Q {
  if (q instanceof Aggregate) {
    q.option({ [OWNER_SCOPE_OPTION]: SYSTEM_SCOPE } as Record<string, unknown>);
  } else if (q instanceof Query) {
    (q as ScopedOp).setOptions!({ [OWNER_SCOPE_OPTION]: SYSTEM_SCOPE });
  } else {
    throw new TypeError('systemScope expects a Mongoose Query or Aggregate');
  }
  return q;
}
