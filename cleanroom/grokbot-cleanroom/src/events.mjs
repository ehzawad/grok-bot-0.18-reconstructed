import { nowIso } from './util.mjs';

export class EventBus {
  constructor({ logger } = {}) {
    this.logger = logger;
    this.clients = new Set();
    this.sequence = 0;
  }

  addClient(response) {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    response.write(`event: ready\ndata: ${JSON.stringify({ at: nowIso() })}\n\n`);
    const client = { response, heartbeat: null };
    client.heartbeat = setInterval(() => {
      try { response.write(`: heartbeat ${Date.now()}\n\n`); } catch {}
    }, 20_000);
    this.clients.add(client);
    response.on('close', () => this.removeClient(client));
    response.on('error', () => this.removeClient(client));
  }

  removeClient(client) {
    if (!this.clients.delete(client)) return;
    clearInterval(client.heartbeat);
    try { client.response.end(); } catch {}
  }

  publish(type, data = {}) {
    const event = {
      id: ++this.sequence,
      type,
      at: nowIso(),
      data,
    };
    const encoded = `id: ${event.id}\nevent: ${type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of [...this.clients]) {
      try { client.response.write(encoded); } catch { this.removeClient(client); }
    }
    this.logger?.debug('Event published', { type, data });
    return event;
  }

  close() {
    for (const client of [...this.clients]) this.removeClient(client);
  }
}
