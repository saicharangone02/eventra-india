import mongoose from 'mongoose';

let replicaSetSupported = null;

function isNoTransactionSupportError(err) {
  const msg = String(err?.message || '');
  return (
    err?.code === 20 ||
    err?.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    msg.includes('sessions are not supported') ||
    msg.includes('does not support transactions')
  );
}

/**
 * Executes `work(session)` inside a MongoDB ACID transaction when supported (replica set / Atlas).
 * Falls back cleanly on standalone single-node local mongod instances without masking business/API errors.
 */
export async function runWithTransaction(work) {
  if (replicaSetSupported === false) {
    return work(null);
  }

  let session = null;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    replicaSetSupported = true;
    return result;
  } catch (err) {
    if (isNoTransactionSupportError(err)) {
      replicaSetSupported = false;
      return work(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}

export function resetTransactionSupportCacheForTests() {
  replicaSetSupported = null;
}
