export class HealthPoller {
  constructor(getPoolsFn, intervalMs = 10000) {
    this.getPools = getPoolsFn;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.running = false;
  }

  start(initialDelayMs = 500) {
    if (this.running) return;
    this.running = true;
    setTimeout(() => {
      if (this.running) {
        this.pollOnce();
        this.timer = setInterval(() => this.pollOnce(), this.intervalMs);
      }
    }, initialDelayMs);
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async pollOnce() {
    const pools = this.getPools();
    const now = Date.now() / 1000;
    for (const [pname, pool] of Object.entries(pools)) {
      for (const ks of pool.keys) {
        const shouldProbe = ks.state === 'unknown' || (ks.state === 'down' && now >= ks.downUntil);
        if (shouldProbe) {
          try {
            const passed = await pool.probeAndUpdate(ks);
            if (passed) {
              console.error(`[keypool] poller: ${pname}/${ks.name} PROACTIVELY RECOVERED (${Math.round(ks.latencyMs)}ms)`);
            }
          } catch (e) {
            console.error(`[keypool] poller error probing ${pname}/${ks.name}:`, e.message);
          }
        }
      }
    }
  }
}
