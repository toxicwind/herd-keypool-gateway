export async function raceFirstValid({
  pool,
  candidates,
  executeRequest,
  timeoutMs = 180000,
}) {
  if (!candidates || candidates.length === 0) {
    return { status: 'failed', error: 'no candidate keys', tried: [] };
  }

  const controllers = new Map();
  const tried = [];
  let isSettled = false;

  const cancelAllExcept = (winnerKeyName = null) => {
    for (const [kname, ctrl] of controllers.entries()) {
      if (kname !== winnerKeyName) {
        try {
          ctrl.abort();
        } catch {}
      }
    }
  };

  return new Promise((resolve) => {
    let pendingCount = candidates.length;

    const timer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        cancelAllExcept(null);
        pool.recordRace(false);
        resolve({
          status: 'failed',
          error: `race timed out after ${timeoutMs}ms`,
          tried,
        });
      }
    }, timeoutMs);

    candidates.forEach((ks) => {
      const ctrl = new AbortController();
      controllers.set(ks.name, ctrl);
      tried.push(ks.name);

      const t0 = performance.now();
      executeRequest(ks, ctrl.signal)
        .then((resp) => {
          const ms = performance.now() - t0;
          if (isSettled) {
            if (resp && typeof resp.destroy === 'function') resp.destroy();
            return;
          }
          isSettled = true;
          clearTimeout(timer);
          cancelAllExcept(ks.name);
          pool.recordRace(true);
          ks.markHealthy(ms);
          resolve({
            status: 'winner',
            winnerKey: ks,
            response: resp,
            latencyMs: ms,
            tried,
          });
        })
        .catch((err) => {
          pendingCount--;
          const statusCode = Number(err.statusCode || (err.response && err.response.status) || 0);
          if (statusCode && pool.failStatus.has(statusCode)) {
            pool.markDown(ks, statusCode);
          }

          if (pendingCount <= 0 && !isSettled) {
            isSettled = true;
            clearTimeout(timer);
            cancelAllExcept(null);
            pool.recordRace(false);
            resolve({
              status: 'failed',
              error: err.message || `Upstream failure: HTTP ${statusCode || 502}`,
              statusCode: statusCode || 502,
              tried,
            });
          }
        });
    });
  });
}
